// W1 熱修 fix3（審查 review-sol 4 MAJOR）：pending 清理的競態。
// 原廠對照：roBrowser 以伺服器回來的結果封包為準解除「該請求」的鎖；請求有 id，只解自己的鎖。本專案照做：
//   M1 終態結果可能比 pending 先到 → 結果先記下，pending 建立（install）時立即套用；HTTP 受理回應本身是終態也走同一入口。
//   M2 durable 清理要在既有的 farmOperations 圍欄內做，且刪之前再比一次「是不是自己那筆」（角色＋地圖＋種類＋activation／requestId）。
//   M3 世界樹「保留 pending」入口：pending 的指令已被拒（玩家觸發的那一次讀取）就先釋放，不要先回 WORLD_MAP_BUSY；真的進行中照擋。
//   M4 只有 Native 的 command frame（commandSource=native）也走同一個清理入口。
// 全部跑 dashboard.mjs 的原文切片（vm）＋真的 pending-release／command-result-push／pa-notify-relay／state-sse／farm-operation-lifecycle。
// 不讀 DB、沒有計時器；變異測試用 W1_HF_STACK 指到被改過的 ops/ro-stack 副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { FakeTransport, full } from './g211-notify-fixtures.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const stack = process.env.W1_HF_STACK ? resolve(process.env.W1_HF_STACK) : join(root, 'ops/ro-stack');
const imp = (path) => import(pathToFileURL(join(stack, path)).href);
const { createPendingRelease, releasesPending } = await imp('dashboard/pending-release.mjs');
const { createCommandResultPush, STATIC_RECEIPT_ACTIONS } = await imp('command-result-push.mjs');
const { commandOutcome, isTerminalOutcome } = await imp('dashboard/command-outcome.mjs');
const { PaNotifyRelay } = await imp('pa-notify-relay.mjs');
const { StateSseBroker } = await imp('state-sse.mjs');
const { createFarmOperationLifecycle } = await imp('dashboard/farm-operation-lifecycle.mjs');
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replaceAll('\r\n', '\n');
const between = (start, end) => {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `production seam: ${start}`);
  return source.slice(a, b);
};

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAR = 7;
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
class HttpError extends Error {
  constructor(statusCode, message, _a, _b, admission) { super(message); this.statusCode = statusCode; this.admission = admission; }
}

function fakeDb() {
  const rows = new Map();
  const sql = async (statement) => {
    const ids = [...statement.matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map((m) => m[1]);
    const cid = /c\.char_id=(\d+)/.exec(statement)?.[1];
    return ids.map((id) => rows.get(id)).filter((r) => r && (!cid || String(r.charId) === cid)).map((r) => [
      r.commandId, r.charId, r.action, 1, r.status, r.reasonCode ?? '', '', '', '',
    ].join('\t')).join('\n');
  };
  return { rows, sql };
}

// 一個 dashboard：真的接線切片（settleCommandResult、commandResultPush、pendingRelease、relay onEvent）。
function rig({ commandSource = 'web', viewer = true, marker: initial = null, readGate = null } = {}) {
  const db = fakeDb();
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport, clock: () => 1_000_000, commandSource });
  transport.up();
  const stateSseBroker = new StateSseBroker({ relay, clock: () => 1_000_000, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => ({ status: 200, body: { character: { charId: CHAR } } }), log() {} });
  stateSseBroker.applySettings({ delta: true, safetyNetMs: 5000, commandSource });
  const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write() { return true; }, end() {} });
  if (viewer) stateSseBroker.subscribe({ response, accountId: 1, characterId: CHAR, optIn: true, token: 'page.f3', sessionHash: 's' });
  const state = { marker: initial, reads: 0, unlinks: 0 };
  const pendingRelocations = new Map(), relocationRequests = new Set();
  const farmOperations = createFarmOperationLifecycle();
  const context = vm.createContext({
    createCommandResultPush, STATIC_RECEIPT_ACTIONS, createPendingRelease, releasesPending, commandOutcome, isTerminalOutcome,
    sql: db.sql, stateSseBroker, persistentAgentResultWake: { listen() {} }, worldTree: { actions: [] }, HttpError,
    farmOperations, pendingRelocations, relocationRequests, console,
    pushReadModel: { accept() {} }, connectionChatCache: { accept() {} }, connectionObservationCache: { accept() {} },
    combatSseBroker: { publish() {} },
    // 真的 readFile 是讀的當下的檔案；之後的寫入不影響已讀到的內容
    readPersistedRelocation: async () => { state.reads++; const snapshot = state.marker; if (readGate) await readGate.promise; return snapshot; },
    clearPersistedRelocation: async () => { state.unlinks++; state.marker = null; },
  });
  // 改前的 dashboard 沒有 settleCommandResult／install／settle：以改前的真實行為代入（直接 set、onSettled），紅燈是行為斷言而不是缺函式。
  const settleFn = source.includes('function settleCommandResult(')
    ? between('function settleCommandResult(', 'const commandResultPush = createCommandResultPush({') : '';
  const wiring = between('const commandResultPush = createCommandResultPush({', 'persistentAgentResultWake.listen(');
  const releaseLine = between('const pendingRelease = createPendingRelease(', '\nasync function farmSelectionActivation(');
  const relayHook = between('stateSseBroker.relay?.onEvent((event) => {', '// PA_RESULT_V2');
  vm.runInContext(`${settleFn}\n${wiring}\n${releaseLine}\n${relayHook}\n
    globalThis.commandResultPush = commandResultPush; globalThis.pendingRelease = pendingRelease;`, context);
  const push = async (fields, id) => {
    context.commandResultPush.register(CHAR, id, fields.action ?? 'world_map_teleport');
    db.rows.set(id, { commandId: id, charId: CHAR, action: 'world_map_teleport', ...fields });
    await context.commandResultPush.wake({ characterId: CHAR });
    await tick();
  };
  const nativeFrame = async (fields, id) => {
    transport.emit({ v: 1, t: 'command', cid: CHAR, epoch: 'e1', ts: 1, mt: 1,
      command: { commandId: id, charId: CHAR, action: 'world_map_teleport', ...fields } });
    await tick();
  };
  const real = context.pendingRelease;
  const pendingRelease = {
    install: real.install ? real.install.bind(real) : async (charId, pending) => { pendingRelocations.set(charId, pending); },
    settle: real.settle ? real.settle.bind(real) : real.onSettled.bind(real),
  };
  return { context, pendingRelocations, relocationRequests, farmOperations, state, push, nativeFrame, transport, relay, pendingRelease,
    close() { for (const v of [...stateSseBroker.viewers]) stateSseBroker.close(v); relay.stop(); } };
}
const trip = (extra = {}) => ({ characterId: CHAR, targetMap: 'prt_fild08', kind: 'world-map-farm', activation: null, requestId: 'req-1', ...extra });
const pendingFor = (commandId, extra = {}) => ({ accountId: 1, charId: CHAR, kind: 'farm', stage: 'WAIT_WORLD_MAP_ARRIVAL',
  targetMap: 'prt_fild08', commandId, requestId: 'req-1', activation: null, deadline: 1, ...extra });

// ---------- M1：結果比 pending 先到 ----------
test('M1 推送比 pending 先到：結果先記下，install 時立即套用（pending 與自己的 durable 都清）', async () => {
  const h = rig({ marker: trip() });
  try {
    await h.push({ status: 'REJECTED', reasonCode: 'WORLD_MAP_TELEPORT_COOLDOWN' }, ID(1));
    assert.equal(h.pendingRelocations.size, 0, '前置：此時 pending 還不存在');
    await h.pendingRelease.install(CHAR, pendingFor(ID(1)));
    assert.equal(h.pendingRelocations.size, 0, '先到的拒絕必須在 pending 建立時套用，不得留下 pending');
    assert.equal(h.state.marker, null, '自己那筆 durable 意圖也清掉');
  } finally { h.close(); }
});

test('M1 HTTP 受理回應本身就是終態（重送已被拒的指令、沒有觀看者）：install 走同一入口立即釋放', async () => {
  const h = rig({ viewer: false, marker: trip() });
  try {
    await h.pendingRelease.install(CHAR, pendingFor(ID(1)), { commandId: ID(1), charId: CHAR, status: 'REJECTED', reasonCode: 'X' });
    assert.equal(h.pendingRelocations.size, 0);
    assert.equal(h.state.marker, null);
    await h.pendingRelease.install(CHAR, pendingFor(ID(2)), { commandId: ID(2), status: 'CANCELLED' }); // 回應列沒帶角色：就是這次建立的角色
    assert.equal(h.pendingRelocations.size, 0);
  } finally { h.close(); }
});

test('M1 圍欄：先到的結果只套用在同一個 commandId（或 activation.commandId）；別人的、CONFIRMED、還在進行中的不套用', async () => {
  const h = rig({ marker: trip() });
  try {
    await h.push({ status: 'REJECTED', reasonCode: 'X' }, ID(9));
    await h.push({ status: 'CONFIRMED' }, ID(2));
    await h.pendingRelease.install(CHAR, pendingFor(ID(1)));
    assert.equal(h.pendingRelocations.size, 1, '別的指令的拒絕不得解這筆');
    h.pendingRelocations.clear();
    await h.pendingRelease.install(CHAR, pendingFor(ID(2)));
    assert.equal(h.pendingRelocations.size, 1, 'CONFIRMED 行為不變');
    h.pendingRelocations.clear();
    await h.pendingRelease.install(CHAR, pendingFor(ID(3)), { commandId: ID(3), charId: CHAR, status: 'ACCEPTED' });
    assert.equal(h.pendingRelocations.size, 1, '受理中不是結果');
    h.pendingRelocations.clear();
    await h.pendingRelease.install(CHAR, pendingFor(ID(6)), { commandId: ID(66), charId: CHAR, status: 'REJECTED' });
    assert.equal(h.pendingRelocations.size, 1, '受理回應是別的指令就不套用');
    h.pendingRelocations.clear();
    h.pendingRelease.settle({ commandId: ID(10), charId: 8, status: 'REJECTED', reasonCode: 'X' });
    await h.pendingRelease.install(CHAR, pendingFor(ID(10)));
    assert.equal(h.pendingRelocations.size, 1, '別的角色的結果（即使 id 字串相同）不套用');
    h.pendingRelocations.clear();
    await h.push({ status: 'REJECTED', reasonCode: 'X', action: 'start_farm' }, ID(4));
    await h.pendingRelease.install(CHAR, pendingFor(ID(5), { stage: 'WAIT_FARM', activation: { commandId: ID(4) } }));
    assert.equal(h.pendingRelocations.size, 0, 'activation 的 start_farm 先被拒也算自己那筆');
  } finally { h.close(); }
});

test('M1 先記下的結果有上限（留最新丟最舊），不無限成長', async () => {
  const h = rig({ marker: trip() });
  try {
    await h.push({ status: 'REJECTED', reasonCode: 'X' }, ID(1));
    for (let n = 100; n < 100 + 300; n++) h.pendingRelease.settle({ commandId: ID(n), charId: CHAR, status: 'REJECTED', reasonCode: 'X' });
    await h.pendingRelease.install(CHAR, pendingFor(ID(1)));
    assert.equal(h.pendingRelocations.size, 1, '最舊的已被丟掉（有界）；缺口由下一次按壓的一次讀取補');
    h.pendingRelocations.clear();
    await h.pendingRelease.install(CHAR, pendingFor(ID(399)));
    assert.equal(h.pendingRelocations.size, 0, '最新的還在');
  } finally { h.close(); }
});

test('M1 接線：dashboard.mjs 每個建立 pending 的地方都走 await pendingRelease.install（並帶受理回應），沒有直接 set', () => {
  assert.equal([...source.matchAll(/pendingRelocations\.set\(/g)].length, 0, '直接 set 會漏掉先到的結果');
  const installs = [...source.matchAll(/await pendingRelease\.install\(/g)].length;
  assert.ok(installs >= 8, `8 個建立點都要 install（實際 ${installs}）`);
  assert.equal([...source.matchAll(/\n\s*\}, command\);/g)].length, installs, '每個 install 都帶這次的受理回應（HTTP 結果來源）');
});

// ---------- M2：沒有圍欄的 durable 清理 ----------
test('M2 清理讀檔途中來了新的停止（cancel 圍欄寫取消標記）：清理不得刪掉較新的標記', async () => {
  let open; const readGate = { promise: new Promise((r) => { open = r; }) };
  const h = rig({ marker: trip(), readGate });
  try {
    h.pendingRelocations.set(CHAR, pendingFor(ID(1)));
    h.pendingRelease.settle({ commandId: ID(1), charId: CHAR, status: 'REJECTED', reasonCode: 'X' });
    assert.equal(h.pendingRelocations.size, 0, '記憶體立即釋放');
    await tick(2);
    const cancelMarker = { cancelled: true, characterId: CHAR, createdAt: 2 };
    const stop = h.farmOperations.cancel(CHAR, async () => { h.state.marker = cancelMarker; });
    await tick(2);
    open(); await stop; await tick();
    assert.deepEqual(h.state.marker, cancelMarker, '停止寫的取消標記必須留著');
  } finally { h.close(); }
});

test('M2 刪之前比對身分：同角色同地圖同種類但不是自己那筆（requestId／activation 不同）就不刪', async () => {
  for (const [name, durable, pending] of [
    ['requestId', trip({ requestId: 'req-2' }), pendingFor(ID(1))],
    ['activation', trip({ activation: { commandId: ID(8) } }), pendingFor(ID(1), { stage: 'WAIT_FARM', activation: { commandId: ID(7) } })],
  ]) {
    const h = rig({ marker: durable });
    try {
      h.pendingRelocations.set(CHAR, pending);
      h.pendingRelease.settle({ commandId: ID(1), charId: CHAR, status: 'REJECTED', reasonCode: 'X' });
      await tick();
      assert.equal(h.pendingRelocations.size, 0, name);
      assert.deepEqual(h.state.marker, durable, `${name}：別人的意圖不刪`);
    } finally { h.close(); }
  }
});

test('M2 清理排在進行中的操作後面（同一條圍欄），不與寫入者交錯', async () => {
  const h = rig({ marker: trip() });
  try {
    let open; const gate = new Promise((r) => { open = r; });
    const newer = trip({ requestId: 'req-2', createdAt: 9 });
    const op = h.farmOperations.run(CHAR, async () => { await gate; h.state.marker = newer; }, { explicit: true });
    h.pendingRelocations.set(CHAR, pendingFor(ID(1)));
    h.pendingRelease.settle({ commandId: ID(1), charId: CHAR, status: 'REJECTED', reasonCode: 'X' });
    await tick();
    assert.equal(h.state.reads, 0, '圍欄裡的操作還沒結束，清理不得先讀');
    open(); await op; await tick();
    assert.deepEqual(h.state.marker, newer, '新的意圖不是自己那筆，不刪');
  } finally { h.close(); }
  // 同一按的重送（身分相同）在圍欄裡已重建 pending：清理排在它後面，看到 pending 就不刪
  const g = rig({ marker: null });
  try {
    let open; const gate = new Promise((r) => { open = r; });
    const op = g.farmOperations.run(CHAR, async () => { await gate; g.state.marker = trip(); g.pendingRelocations.set(CHAR, pendingFor(ID(2))); }, { explicit: true });
    g.pendingRelocations.set(CHAR, pendingFor(ID(1)));
    g.pendingRelease.settle({ commandId: ID(1), charId: CHAR, status: 'REJECTED', reasonCode: 'X' });
    open(); await op; await tick();
    assert.deepEqual(g.state.marker, trip(), '圍欄裡新建的 pending 正在用這份意圖，不刪');
  } finally { g.close(); }
});

// ---------- M3：世界樹保留 pending 入口 ----------
function preserveRig({ status, marker = trip() } = {}) {
  const h = rig({ viewer: false, marker });
  const reads = [];
  Object.assign(h.context, {
    manualRainbowAdmissions: new Map(),
    getOwnershipCommand: async (_account, charId, id) => { reads.push(id); return { commandId: id, charId, action: 'world_map_teleport', status }; },
    queueManualRainbowIntentPrepared: async () => ({ prepared: true, pendingAtPrepare: h.pendingRelocations.size, markerAtPrepare: h.state.marker }),
  });
  vm.runInContext(`${between('async function queueManualRainbowIntentOnce(', 'async function queueManualRainbowIntentPrepared(')}
    ${between('async function releaseSettledTownPending(', 'async function queueServerAgentRelocation(')}
    globalThis.queueManualRainbowIntentOnce = queueManualRainbowIntentOnce;`, h.context);
  h.pendingRelocations.set(CHAR, pendingFor(ID(1)));
  h.reads = reads;
  h.enter = (preserve = true) => h.context.queueManualRainbowIntentOnce({ accountId: 1, characterId: CHAR }, 'prt_fild08', 'farm', 'req-3', undefined, preserve);
  return h;
}

for (const status of ['REJECTED', 'FAILED', 'CANCELLED']) {
  test(`M3 保留 pending 入口：pending 的指令已 ${status} → 先釋放（含自己的 durable）再往下走，不回 WORLD_MAP_BUSY`, async () => {
    const h = preserveRig({ status });
    try {
      const result = await h.enter();
      assert.equal(result?.prepared, true, '被拒的那趟不是進行中的工作');
      assert.equal(result.pendingAtPrepare, 0);
      assert.equal(result.markerAtPrepare, null, '被拒那趟的 durable 意圖在讀 durable 之前就清掉');
      assert.deepEqual(h.reads, [ID(1)], '玩家觸發的一次讀取，不是迴圈');
    } finally { h.close(); }
  });
}

test('M3 真的進行中（ACCEPTED／CONFIRMED 的農場傳送）照擋 WORLD_MAP_BUSY，pending 不動', async () => {
  for (const status of ['ACCEPTED', 'CONFIRMED']) {
    const h = preserveRig({ status });
    try {
      await assert.rejects(h.enter(), (error) => error.message === 'WORLD_MAP_BUSY', status);
      assert.equal(h.pendingRelocations.size, 1, status);
    } finally { h.close(); }
  }
  const plain = preserveRig({ status: 'REJECTED' });
  try {
    const result = await plain.enter(false);
    assert.equal(result?.prepared, true);
    assert.deepEqual(plain.reads, [], '不是保留 pending 的按壓：行為不變，不多讀（取消在圍欄裡做）');
  } finally { plain.close(); }
  const h = preserveRig({ status: 'REJECTED' });
  try {
    h.relocationRequests.add(CHAR); // 另一個按壓正在受理：不讀、照擋
    await assert.rejects(h.enter(), (error) => error.message === 'WORLD_MAP_BUSY');
    assert.deepEqual(h.reads, [], '進行中的請求不為此讀指令');
    assert.equal(h.pendingRelocations.size, 1);
  } finally { h.close(); }
});

// ---------- M4：只有 Native 的 command frame ----------
test('M4 commandSource=native：Native 推來的 REJECTED command frame 走同一個清理入口（pending 與 durable 都清）', async () => {
  const h = rig({ commandSource: 'native', marker: trip() });
  try {
    h.transport.emit(full(1, {}, 'e1', CHAR)); await tick();
    h.pendingRelocations.set(CHAR, pendingFor(ID(1)));
    await h.nativeFrame({ status: 'ACCEPTED' }, ID(1));
    assert.equal(h.pendingRelocations.size, 1, '受理中不釋放');
    await h.nativeFrame({ status: 'REJECTED', reasonCode: 'X' }, ID(2));
    assert.equal(h.pendingRelocations.size, 1, '別人的指令不釋放');
    await h.nativeFrame({ status: 'REJECTED', reasonCode: 'WORLD_MAP_TELEPORT_COOLDOWN' }, ID(1));
    assert.equal(h.pendingRelocations.size, 0, 'Native 拒絕必須釋放 pending');
    assert.equal(h.state.marker, null);
  } finally { h.close(); }
});

test('M4 Native frame 比 pending 先到，也在 install 時套用；start_farm 終態也結束 activation（與 Web 推送同一入口）', async () => {
  const h = rig({ commandSource: 'native', marker: trip() });
  try {
    h.transport.emit(full(1, {}, 'e1', CHAR)); await tick();
    await h.nativeFrame({ status: 'CANCELLED', reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' }, ID(1));
    await h.pendingRelease.install(CHAR, pendingFor(ID(1)));
    assert.equal(h.pendingRelocations.size, 0);
    h.farmOperations.recordActivation(CHAR, ID(5));
    await h.nativeFrame({ status: 'ACCEPTED', action: 'start_farm' }, ID(5));
    assert.equal(h.farmOperations.startSnapshot(CHAR).unsettled, true, '受理中的 frame 不是終態，開始仍在進行');
    await h.nativeFrame({ status: 'REJECTED', reasonCode: 'X', action: 'start_farm' }, ID(5));
    assert.equal(h.farmOperations.startSnapshot(CHAR).unsettled, false, 'start_farm 的終態 frame 結束 pendingStart');
  } finally { h.close(); }
});

test('M4 commandSource=web：Native frame 照舊被 relay 丟掉，不觸發清理（不重複來源）', async () => {
  const h = rig({ commandSource: 'web', marker: trip() });
  try {
    h.transport.emit(full(1, {}, 'e1', CHAR)); await tick();
    h.pendingRelocations.set(CHAR, pendingFor(ID(1)));
    await h.nativeFrame({ status: 'REJECTED', reasonCode: 'X' }, ID(1));
    assert.equal(h.pendingRelocations.size, 1);
  } finally { h.close(); }
});
