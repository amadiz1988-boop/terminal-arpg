// G8L-211 W2 fix3（整合預演 r2 §2，必過 7）：R2 記到 1 筆 STATE_SSE_SAFETY_MISS（character.sp，DB 127／mirror 125）。
// 時序：換地圖 MAP full（mirror sp=125）→ 3 秒後 Native live export 寫 DB sp=127（updated_at 比比對早 31 ms）→ 安全網比對
// → 279 ms 後 Native 合併送出（coalesce_ms 300）的 VITALS delta 才帶 sp=127 到。舊判定只看 mirror 那格多久沒變（2 秒），
// 不看 DB 是不是剛被寫入，所以「DB 新、推送還在路上」被當成漏推。
// 修正：DB 列在 coalesce_ms＋網路餘裕內剛寫入時先不記，下一輪只用 mirror 確認（0 SQL）：這段期間那格有推送到＝不是漏推；
// 沒有任何推送＝真漏推，照記。不放寬：DB 不是剛寫入的照舊立即記。
// PK-N5 2a（D1(b)）：live_status 只在狀態轉換時寫，sp 不再比；同一套在途判定改用轉換欄位 map 演同一時序
// （DB pay_dun01、mirror pay_dun00），兩邊 revision 都是 9。
import assert from 'node:assert/strict';
import test from 'node:test';
import { PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';
import { FakeTransport, full, delta } from './g211-notify-fixtures.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const T = new Date(2026, 9, 18, 4, 46, 16, 546).getTime(); // R2 偵測時間（本機時間，與 DB 同機）
const pad = (n, w = 2) => String(n).padStart(w, '0');
// MariaDB datetime(3) 的文字格式（mysql -B 輸出），本機時間。
const dbTime = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
const FIELDS = { rev: 9, mode: 'PERSISTENT_IDLE', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'pay_dun00', supply: { item: 501, amount: 12 }, hp: [400, 400], sp: [125, 200], zeny: 100, weight: [700, 2000] };
const fingerprint = (map) => `IDLE|PERSISTENT_IDLE|SERVER_AGENT|SERVER_AGENT|${map}|501|12|400|125|100|700`;

function rig({ dbWrittenAt = T - 31 } = {}) {
  const now = { t: T - 3_028 };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now.t });
  transport.up(true);
  const db = { map: 'pay_dun01', updatedAt: dbTime(dbWrittenAt), reads: 0 };
  const logs = [];
  const broker = new StateSseBroker({
    relay, clock: () => now.t, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => ({ status: 200, body: { character: { charId: 7 } } }),
    checkChanges: async (ids) => { db.reads += 1; return new Map(ids.map((id) => [id, { full: fingerprint(db.map), version: { revision: '9', updatedAt: db.updatedAt } }])); },
    log: (line) => logs.push(line),
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  broker.subscribe({ response: { writes: [], write() { return true; }, writeHead() {}, end() {}, once() {} }, accountId: 1, characterId: 7, optIn: true, token: 'tok-r2-aaaaaa' });
  return { now, transport, relay, broker, db, logs, close: () => { for (const v of [...broker.viewers]) broker.close(v); } };
}

test('R2 時序：DB 剛被 live export 寫入（31 ms 前）、map delta 279 ms 後才到 → 0 筆 SAFETY_MISS', async () => {
  const h = rig();
  try {
    h.transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));     // −3,028 ms：MAP full，mirror map=pay_dun00
    await sleep(5);
    h.now.t = T;                                                   // 0：安全網比對 DB pay_dun01 vs mirror pay_dun00
    await h.broker.tick();
    h.now.t = T + 279;                                             // +279 ms：delta 帶 map
    h.transport.emit(delta(196, { map: 'pay_dun01' }));
    h.now.t = T + 5_000;                                           // 下一輪
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, `推送 310 ms 內就到了，不是漏推：${h.logs.join('\n')}`);
    assert.deepEqual(h.logs, []);
  } finally { h.close(); }
});

test('真漏推不被掩蓋：DB 剛寫入、之後那格一直沒有推送 → 下一輪照記 character.map，而且只記一次', async () => {
  const h = rig();
  try {
    h.transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));
    await sleep(5);
    h.now.t = T;
    await h.broker.tick();
    h.now.t = T + 279;
    h.transport.emit(delta(196, { x: 10, y: 11 }));               // 別格（座標）有推送不算數
    const readsBefore = h.db.reads;
    h.now.t = T + 5_000;
    // DB 每輪看起來都是「剛寫入」（例如又有一次轉換寫入），不能因此一直延後。
    h.db.updatedAt = dbTime(h.now.t - 20);
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1, '那格沒有任何推送＝漏推');
    const lines = h.logs.map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((l) => [l.field, l.serverValue, l.nativeValue]), [['character.map', 'pay_dun01', 'pay_dun00']]);
    assert.equal(h.db.reads - readsBefore, 1, '確認只看 mirror：這一輪仍然只有原本那 1 句');
    h.now.t = T + 10_000;
    h.db.updatedAt = dbTime(h.now.t - 20);
    await h.broker.tick();
    h.now.t = T + 15_000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1, '同一筆只記一次');
  } finally { h.close(); }
});

test('不放寬：DB 不是剛寫入（3 秒前）時 mismatch 照舊當輪就記', async () => {
  const h = rig({ dbWrittenAt: T - 3_000 });
  try {
    h.transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));
    await sleep(5);
    h.now.t = T;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1);
    assert.equal(JSON.parse(h.logs[0]).field, 'character.map');
  } finally { h.close(); }
});

test('沒有 updatedAt（舊格式樣本）時照舊當輪就記；等待確認的名單隨最後一個 viewer 離開清掉', async () => {
  const h = rig({ dbWrittenAt: T - 31 });
  try {
    h.transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));
    await sleep(5);
    h.now.t = T;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0);
    assert.equal(h.broker.safetyPending.size, 1, 'DB 剛寫入：先等下一輪確認');
    h.broker.subscribe({ response: { writes: [], write() { return true; }, writeHead() {}, end() {}, once() {} }, accountId: 2, characterId: 8, optIn: true, token: 'tok-r2-bbbbbb' });
    for (const v of [...h.broker.viewers]) if (v.characterId === 7) h.broker.close(v);
    assert.equal(h.broker.safetyPending.size, 0, '這個角色沒人看就不留（別的角色還有人看）');
  } finally { h.close(); }
  const old = rig();
  try {
    old.db.updatedAt = undefined;
    old.transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));
    await sleep(5);
    old.now.t = T;
    await old.broker.tick();
    assert.equal(old.broker.metrics.safetyMisses, 1);
  } finally { old.close(); }
});
