// G8L-211 安全網誤報修正（方案 B）：整合預演 r7 N1 的 1 筆 character.hp STATE_SSE_SAFETY_MISS 是 Web 誤報。
// 時序：受傷（hp 1400→1378）→ Native live export 恰好取樣寫入 DB（hp 1378）→ 約 60 ms 後喝藥補回 1400；
// 受傷的 VITALS 還在 coalesce 窗內，被 ITEM_USE 一起沖出，flush 時 hp=1400 等於上次送出的值 → delta 不帶 hp（對網頁 hp 沒變，正確）。
// mirror 一直是 1400（正確），DB 取到瞬間低點 1378、之後下一輪 export 追上 1400。
// 舊判定：confirmSafetyPending 只看 mirror，mirror 沒變＝「沒有新推送」＝漏推 → 誤報。
// 方案 B（中控裁定，0 額外 SQL）：mirror 沒變時不立刻報，列為可疑，等下一輪安全網取新 DB 樣本複核：
// 已追上 mirror → 清掉；仍不一致 → 報（真漏推不得被掩蓋）。
// PK-N5 2a（D1(b)）：live_status 只在狀態轉換時寫，hp 不再比；同一套可疑→複核機制改用轉換欄位 map 演同一時序
// （pay_dun01＝DB 取到的舊值、pay_dun00＝mirror），兩邊 revision 都是 9。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const T = new Date(2026, 9, 19, 5, 30, 42, 601).getTime(); // r7 N1 偵測時間（本機時間，與 DB 同機）
const pad = (n, w = 2) => String(n).padStart(w, '0');
const dbTime = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
const FIELDS = { rev: 9, mode: 'PERSISTENT_IDLE', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'pay_dun00', supply: { item: 501, amount: 12 }, hp: [1400, 2000], sp: [125, 200], zeny: 100, weight: [700, 2000] };
const fingerprint = (map) => `IDLE|PERSISTENT_IDLE|SERVER_AGENT|SERVER_AGENT|${map}|501|12|1400|125|100|700`;

function rig({ dbMap = 'pay_dun01', dbWrittenAt = T - 406 } = {}) {
  const now = { t: T - 35_000 };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now.t });
  transport.up(true);
  const db = { map: dbMap, updatedAt: dbTime(dbWrittenAt), reads: 0 };
  const logs = [];
  const broker = new StateSseBroker({
    relay, clock: () => now.t, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }),
    checkChanges: async (ids) => { db.reads += 1; return new Map(ids.map((id) => [id, { full: fingerprint(db.map), version: { revision: '9', updatedAt: db.updatedAt } }])); },
    log: (line) => logs.push(line),
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  broker.subscribe({ response: { writes: [], write() { return true; }, writeHead() {}, end() {}, once() {} }, accountId: 1, characterId: 7, optIn: true, token: 'tok-r7-aaaaaa' });
  const start = async () => {
    transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));   // −35 s：mirror map=pay_dun00；之後 map 從沒再出現在 delta
    await sleep(5);
    now.t = T - 20_000;
    transport.emit(delta(196, { x: 10, y: 11 }));              // 別格有推送（不影響 map 的 changedAt）
  };
  return { now, transport, relay, broker, db, logs, start, close: () => { for (const v of [...broker.viewers]) broker.close(v); } };
}

test('r7 N1 時序：DB 取到舊值 pay_dun01、mirror pay_dun00 正確、下一輪 DB 已追上 → 0 筆 SAFETY_MISS，且不多讀 SQL', async () => {
  const h = rig();
  try {
    await h.start();
    h.now.t = T;                                                   // 0：安全網比對 DB pay_dun01（406 ms 前寫入）vs mirror pay_dun00 → 可疑
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0);
    assert.equal(h.broker.safetyPending.size, 1, 'DB 剛寫入：先等下一輪');
    h.now.t = T + 1_500;                                           // 沒有新推送；確認輪（不讀 DB）
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, '只因「mirror 沒變」不能判成漏推：DB 可能只是取到瞬間值');
    assert.equal(h.db.reads, 1, '確認輪 0 SQL');
    h.db.map = 'pay_dun00';                                               // 下一輪 export 追上
    h.db.updatedAt = dbTime(T + 4_900);
    h.now.t = T + 5_000;                                           // 下一輪安全網：取新的 DB 樣本複核
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, `DB 已追上 mirror：誤報消失：${h.logs.join('\n')}`);
    assert.deepEqual(h.logs, []);
    assert.equal(h.db.reads, 2, '複核＝正常安全網輪的那 1 句，沒有額外讀');
    assert.equal(h.broker.safetyPending.size, 0);
    assert.equal(h.broker.safetySuspect.size, 0, '複核完就清掉，不留名單');
    for (const at of [T + 10_000, T + 15_000]) { h.now.t = at; await h.broker.tick(); }
    assert.equal(h.broker.metrics.safetyMisses, 0);
    assert.equal(h.db.reads, 4, '之後每輪仍只有 1 句');
  } finally { h.close(); }
});

test('反例：真的不一致（DB 一直 pay_dun01、mirror 一直 pay_dun00）持續兩輪 → 仍報 character.map，且只報一次', async () => {
  const h = rig();
  try {
    await h.start();
    h.now.t = T;
    await h.broker.tick();
    h.now.t = T + 1_500;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, '第一輪只是可疑，要等複核');
    h.db.updatedAt = dbTime(T + 4_980);                            // DB 每輪看起來都是「剛寫入」，不能因此一直延後
    h.now.t = T + 5_000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1, '複核仍不一致＝漏推，照記');
    const lines = h.logs.map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((l) => [l.field, l.serverValue, l.nativeValue]), [['character.map', 'pay_dun01', 'pay_dun00']]);
    assert.equal(h.db.reads, 2);
    for (const at of [T + 10_000, T + 15_000]) { h.db.updatedAt = dbTime(at - 20); h.now.t = at; await h.broker.tick(); }
    assert.equal(h.broker.metrics.safetyMisses, 1, '同一筆只記一次');
    assert.equal(h.logs.length, 1);
  } finally { h.close(); }
});

test('反例：複核時 DB 換成另一個仍不等於 mirror 的值（pay_dun02）→ 仍報（用複核當下的 DB 值）', async () => {
  const h = rig();
  try {
    await h.start();
    h.now.t = T;
    await h.broker.tick();
    h.db.map = 'pay_dun02';
    h.db.updatedAt = dbTime(T + 4_990);
    h.now.t = T + 5_000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1);
    assert.deepEqual(h.logs.map((line) => JSON.parse(line)).map((l) => [l.field, l.serverValue, l.nativeValue]), [['character.map', 'pay_dun02', 'pay_dun00']]);
  } finally { h.close(); }
});

test('可疑期間 map 有推送到（mirror 變了）→ 不是漏推，複核不報', async () => {
  const h = rig();
  try {
    await h.start();
    h.now.t = T;
    await h.broker.tick();
    h.now.t = T + 600;
    h.transport.emit(delta(197, { map: 'pay_dun01' }));            // 推送終於到：mirror 與 DB 一致
    h.now.t = T + 1_500;
    await h.broker.tick();
    assert.equal(h.broker.safetySuspect?.size ?? 0, 0, '推送已到：確認輪不留可疑');
    h.now.t = T + 5_000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0);
    assert.equal(h.broker.safetySuspect?.size ?? 0, 0);
  } finally { h.close(); }
});

test('不放寬：DB 不是剛寫入（3 秒前）的不一致照舊當輪就記，不進可疑名單', async () => {
  const h = rig({ dbWrittenAt: T - 3_000 });
  try {
    await h.start();
    h.now.t = T;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1);
    assert.equal(h.broker.safetyPending.size + (h.broker.safetySuspect?.size ?? 0), 0);
  } finally { h.close(); }
});

test('可疑名單有上限且隨最後一個 viewer 離開清掉（每角色最多 1 筆）', async () => {
  const h = rig();
  try {
    await h.start();
    h.now.t = T;
    await h.broker.tick();
    h.now.t = T + 1_500;
    await h.broker.tick();
    assert.equal(h.broker.safetySuspect.size, 1, '確認輪後轉為可疑，等下一輪複核');
    h.broker.subscribe({ response: { writes: [], write() { return true; }, writeHead() {}, end() {}, once() {} }, accountId: 2, characterId: 8, optIn: true, token: 'tok-r7-bbbbbb' });
    for (const v of [...h.broker.viewers]) if (v.characterId === 7) h.broker.close(v);
    assert.equal(h.broker.safetySuspect.size, 0, '這個角色沒人看就不留');
    assert.equal(h.broker.safetyPending.size, 0);
  } finally { h.close(); }
});

test('可疑期間 map 推送到另一個值（pay_dun02）而 DB 仍 pay_dun01：那是新的不一致，重新走自己的等待，不套用舊可疑名單', async () => {
  const h = rig();
  try {
    await h.start();
    h.now.t = T;
    await h.broker.tick();
    h.now.t = T + 1_500;
    await h.broker.tick();
    h.now.t = T + 1_600;
    h.transport.emit(delta(197, { map: 'pay_dun02' }));
    h.db.updatedAt = dbTime(T + 4_980);                            // DB 剛被寫入（但仍是 pay_dun01）
    h.now.t = T + 5_000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, '新值的不一致從頭等：mirror 才剛動過 3.4 秒、DB 剛寫入');
    assert.equal(h.broker.safetyPending.size, 1);
  } finally { h.close(); }
});
