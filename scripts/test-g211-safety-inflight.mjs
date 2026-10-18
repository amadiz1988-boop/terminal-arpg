// G8L-211 W2 fix3（整合預演 r2 §2，必過 7）：R2 記到 1 筆 STATE_SSE_SAFETY_MISS（character.sp，DB 127／mirror 125）。
// 時序：換地圖 MAP full（mirror sp=125）→ 3 秒後 Native live export 寫 DB sp=127（updated_at 比比對早 31 ms）→ 安全網比對
// → 279 ms 後 Native 合併送出（coalesce_ms 300）的 VITALS delta 才帶 sp=127 到。舊判定只看 mirror 那格多久沒變（2 秒），
// 不看 DB 是不是剛被寫入，所以「DB 新、推送還在路上」被當成漏推。
// 修正：DB 列在 coalesce_ms＋網路餘裕內剛寫入時先不記，下一輪只用 mirror 確認（0 SQL）：那格追上抽樣 DB 值才排除；
// 沒推送或變成另一個錯值＝真漏推，照記。不放寬：DB 不是剛寫入的照舊立即記。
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
const FIELDS = { mode: 'PERSISTENT_IDLE', owner: 'SERVER_AGENT', own: 'SERVER_AGENT', map: 'pay_dun00', supply: { item: 501, amount: 12 }, hp: [400, 400], sp: [125, 200], zeny: 100, weight: [700, 2000] };
const fingerprint = (sp) => `IDLE|PERSISTENT_IDLE|SERVER_AGENT|SERVER_AGENT|pay_dun00|501|12|400|${sp}|100|700`;

function rig({ dbWrittenAt = T - 31 } = {}) {
  const now = { t: T - 3_028 };
  const transport = new FakeTransport();
  const relay = new PaNotifyRelay({ transport, clock: () => now.t });
  transport.up(true);
  const db = { sp: 127, updatedAt: dbTime(dbWrittenAt), reads: 0, loads: 0 };
  const response = { writes: [], write(frame) { this.writes.push(frame); return true; }, writeHead() {}, end() {}, once() {} };
  const logs = [];
  const broker = new StateSseBroker({
    relay, clock: () => now.t, heartbeatMs: 60_000, changeCheckMs: 60_000, refreshMs: 60_000, minimumLoadIntervalMs: 0,
    loadState: async () => { db.loads += 1; return { status: 200, body: { character: { charId: 7 } } }; },
    checkChanges: async (ids) => { db.reads += 1; return new Map(ids.map((id) => [id, { full: fingerprint(db.sp), version: { revision: '9', updatedAt: db.updatedAt } }])); },
    log: (line) => logs.push(line),
  });
  broker.applySettings({ delta: true, safetyNetMs: 5000 });
  broker.subscribe({ response, accountId: 1, characterId: 7, optIn: true, token: 'tok-r2-aaaaaa' });
  return { now, transport, relay, broker, db, logs, response, close: () => { for (const v of [...broker.viewers]) broker.close(v); } };
}

test('R2 時序：DB 剛被 live export 寫入（31 ms 前）、VITALS delta 279 ms 後才到 → 0 筆 SAFETY_MISS', async () => {
  const h = rig();
  try {
    h.transport.emit(full(195, { phase: 'IDLE', ...FIELDS }));     // −3,028 ms：換地圖 MAP full，mirror sp=125
    await sleep(5);
    h.now.t = T;                                                   // 0：安全網比對 DB 127 vs mirror 125
    await h.broker.tick();
    h.now.t = T + 279;                                             // +279 ms：合併送出的 VITALS delta 帶 sp
    h.transport.emit(delta(196, { sp: [127, 200] }));
    h.now.t = T + 5_000;                                           // 下一輪
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, `推送 310 ms 內就到了，不是漏推：${h.logs.join('\n')}`);
    assert.deepEqual(h.logs, []);
  } finally { h.close(); }
});

test('真漏推不被掩蓋：DB 剛寫入、之後那格一直沒有推送 → 下一輪照記 character.sp，而且只記一次', async () => {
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
    // Native 每 5 秒刷新內容沒變的列的 updated_at（N5-B 相容 touch）：DB 每輪看起來都是「剛寫入」，不能因此一直延後。
    h.db.updatedAt = dbTime(h.now.t - 20);
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1, '那格沒有任何推送＝漏推');
    const lines = h.logs.map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((l) => [l.field, l.serverValue, l.nativeValue]), [['character.sp', '127', '125']]);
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
    assert.equal(JSON.parse(h.logs[0]).field, 'character.sp');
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

// W2 fix6 m2：寬限不是「收到任何不同值就算修好」。只確認已抽到的同一格，不加 DB read／timer。
async function sample100(h, fields = {}) {
  h.db.sp = 100;
  h.transport.emit(full(195, { phase: 'IDLE', ...FIELDS, sp: [90, 200], ...fields }));
  await sleep(5); // 沿用既有 fixture：只讓 connect load 完成，不用實際等待 safety 寬限。
  h.now.t = T;
  await h.broker.tick();
  assert.equal(h.broker.safetyPending.size, 1);
  assert.equal(h.broker.metrics.safetyMisses, 0);
}

for (const value of [80, 95]) test(`fix6 m2：DB 100、mirror 90 → ${value}，寬限到仍記錯漏且帶目前 mirror 值／版本`, async () => {
  const h = rig();
  try {
    await sample100(h);
    h.now.t = T + 279;
    h.transport.emit(delta(196, { sp: [value, 200] }));
    const before = { reads: h.db.reads, loads: h.db.loads, writes: h.response.writes.length, snapshots: h.transport.snapshots.length, calls: h.transport.calls.length };
    h.now.t = T + 999;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 0, '寬限前不誤報');
    h.now.t = T + 1_000;
    await h.broker.tick();
    assert.equal(h.broker.metrics.safetyMisses, 1, '變了但仍與抽樣 DB 不符，不能當成修好');
    const line = JSON.parse(h.logs[0]);
    assert.deepEqual([line.field, line.serverValue, line.nativeValue, line.epoch, line.seq], ['character.sp', '100', String(value), 'e1', 196]);
    assert.deepEqual(line.serverVersion, { revision: '9', updatedAt: h.db.updatedAt });
    assert.deepEqual(line.nativeVersion, { epoch: 'e1', seq: 196 });
    assert.equal(h.broker.safetyPending.size, 0, '確認後釋放，不留下無限等待');
    assert.deepEqual({ reads: h.db.reads, loads: h.db.loads, writes: h.response.writes.length, snapshots: h.transport.snapshots.length, calls: h.transport.calls.length }, before, '確認只看 mirror：0 read／load／SSE／SNAP／SUB');
    h.now.t = T + 1_500;
    await h.broker.tick();
    assert.equal(h.logs.length, 1, '沒有新抽樣不重記');
    h.now.t = T + 5_000;
    h.db.updatedAt = dbTime(T - 3_000);
    await h.broker.tick();
    assert.equal(h.logs.length, 1, '後續抽樣同一 DB／目前 mirror 錯值也不重記');
    assert.equal(h.db.reads, before.reads + 1, '後續只用既有 safety cadence 的一次讀');
  } finally { h.close(); }
});

test('fix6 m2：錯值多次變動後在寬限內追上 DB 100，不誤記在途的正確推送', async () => {
  const h = rig();
  try {
    await sample100(h);
    h.now.t = T + 100;
    h.transport.emit(delta(196, { sp: [80, 200] }));
    h.now.t = T + 999;
    h.transport.emit(delta(197, { sp: [100, 200] }));
    const before = [h.db.reads, h.db.loads, h.response.writes.length];
    h.now.t = T + 1_000;
    await h.broker.tick();
    assert.deepEqual(h.logs, [], '寬限內追上抽樣值＝不是漏推');
    assert.equal(h.broker.safetyPending.size, 0);
    assert.deepEqual([h.db.reads, h.db.loads, h.response.writes.length], before, '不補讀、不改畫面');
  } finally { h.close(); }
});

test('fix6 review：寬限內追上 DB 100 後正常再推 101，不拿舊抽樣誤報', async () => {
  const h = rig();
  try {
    await sample100(h);
    h.now.t = T + 279;
    h.transport.emit(delta(196, { sp: [100, 200] }));
    h.now.t = T + 500;
    h.db.sp = 101;
    h.db.updatedAt = dbTime(h.now.t);
    h.transport.emit(delta(197, { sp: [101, 200] }));
    const before = [h.db.reads, h.db.loads, h.response.writes.length];
    h.now.t = T + 1_000;
    await h.broker.tick();
    assert.deepEqual(h.logs, [], '100 已正確推到，後續 101 不應與舊抽樣比較');
    assert.equal(h.broker.safetyPending.size, 0);
    assert.deepEqual([h.db.reads, h.db.loads, h.response.writes.length], before);
  } finally { h.close(); }
});

test('fix6 review：HP 追上後繼續變動不誤報，SP 仍錯則保留待確認', async () => {
  const h = rig();
  try {
    await sample100(h, { hp: [350, 400] });
    h.now.t = T + 279;
    h.transport.emit(delta(196, { hp: [400, 400] }));
    h.now.t = T + 500;
    h.transport.emit(delta(197, { hp: [399, 400], sp: [80, 200] }));
    h.now.t = T + 1_000;
    await h.broker.tick();
    assert.deepEqual(h.logs.map((text) => { const l = JSON.parse(text); return [l.field, l.serverValue, l.nativeValue]; }), [['character.sp', '100', '80']]);
    assert.equal(h.db.reads, 1);
  } finally { h.close(); }
});

test('fix6 m2：HP 已追上而 SP 變成另一錯值，只記仍錯的那一格', async () => {
  const h = rig();
  try {
    await sample100(h, { hp: [350, 400] });
    h.now.t = T + 279;
    h.transport.emit(delta(196, { hp: [400, 400], sp: [80, 200] }));
    h.now.t = T + 1_000;
    await h.broker.tick();
    assert.deepEqual(h.logs.map((text) => { const l = JSON.parse(text); return [l.field, l.serverValue, l.nativeValue]; }), [['character.sp', '100', '80']]);
    assert.equal(h.db.reads, 1, '多格確認仍 0 額外讀取');
  } finally { h.close(); }
});

test('fix6 lifecycle：只有 pending 時掛一個 observer；確認與最後 viewer close 即時卸載', async () => {
  const h = rig();
  const base = h.relay.listeners.size;
  try {
    await sample100(h);
    assert.equal(h.relay.listeners.size, base + 1, 'pending 共用一個觀察者');
    h.now.t = T + 279;
    h.transport.emit(delta(196, { sp: [80, 200] }));
    h.now.t = T + 1_000;
    await h.broker.tick();
    assert.equal(h.relay.listeners.size, base, '確認完立即卸載');
    h.now.t = T + 5_000;
    h.db.updatedAt = dbTime(h.now.t - 31);
    await h.broker.tick();
    assert.equal(h.relay.listeners.size, base + 1, '下一輪重掛但不累積');
    h.close();
    assert.equal(h.relay.listeners.size, base, 'close 當下卸載，不等下一個事件或 timer');
  } finally { h.close(); }
});

test('fix6 m2：最後 viewer 離開後即使錯值變了也不留 pending、不讀 DB、不記漏', async () => {
  const h = rig();
  try {
    await sample100(h);
    h.now.t = T + 279;
    h.transport.emit(delta(196, { sp: [80, 200] }));
    h.close();
    const reads = h.db.reads, loads = h.db.loads, writes = h.response.writes.length;
    h.now.t = T + 5_000;
    await h.broker.tick();
    assert.deepEqual([h.broker.safetyPending.size, h.db.reads, h.db.loads, h.response.writes.length], [0, reads, loads, writes]);
    assert.deepEqual(h.logs, []);
  } finally { h.close(); }
});
