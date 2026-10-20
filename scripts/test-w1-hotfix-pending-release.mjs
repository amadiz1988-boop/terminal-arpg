// W1 熱修（上線後 smoke 失敗 ②）：被 Native 拒絕（REJECTED／FAILED／CANCELLED＝commandOutcome 的 REJECTED，或結果未定的關閉＝UNKNOWN_CLOSED）
// 的傳送／狩獵指令，一定從 pendingRelocations 釋放；客戶端回到可操作（原廠：伺服器的拒絕封包就是結果，客戶端解除鎖定）。
//   1. 推送路徑：跑 dashboard.mjs 真的 createCommandResultPush(...) 接線（原文切片）＋真的 command-result-push.mjs、真的 broker／viewer；
//      終態推送一到（onSettled）就釋放，不讀 DB、沒有計時器。
//   2. 每一種會卡住的 pending 階段 × 每一種拒絕終態；CONFIRMED 不在此釋放（行為不變）。
//   3. durable 意圖只清「同角色＋同地圖＋同種類」的；別人的不動；新的按壓已開始就不清。
//   4. 沒有觀看者（推送沒有 wake）的缺口由玩家下一次按壓的一次讀取補（test-town-relocation-clears.mjs 第 7 組）。
// 變異測試用 W1_HF_STACK 指到被改過的 ops/ro-stack 副本；工作樹不動。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { FakeTransport } from './g211-notify-fixtures.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const stack = process.env.W1_HF_STACK ? resolve(process.env.W1_HF_STACK) : join(root, 'ops/ro-stack');
const load = async (path) => { try { return await import(pathToFileURL(join(stack, path)).href); } catch (error) { return { missing: String(error?.message ?? error) }; } };
const releaseModule = await load('dashboard/pending-release.mjs');
const { createCommandResultPush, STATIC_RECEIPT_ACTIONS } = await load('command-result-push.mjs');
const { PaNotifyRelay } = await load('pa-notify-relay.mjs');
const { StateSseBroker } = await load('state-sse.mjs');
const { createFarmOperationLifecycle } = await load('dashboard/farm-operation-lifecycle.mjs');
const { commandOutcome, isTerminalOutcome } = await load('dashboard/command-outcome.mjs');
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replaceAll('\r\n', '\n');

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAR = 7, OTHER = 8;
// fix3: onSettled is the shared result entry settleCommandResult (Web push and Native command frames).
const settleEntry = (() => {
  const a = source.indexOf('function settleCommandResult(row) {');
  const b = source.indexOf('const commandResultPush = createCommandResultPush({', a);
  assert.ok(a > 0 && b > a, 'production seam: settleCommandResult');
  return source.slice(a, b);
})();
const wiring = (() => {
  const a = source.indexOf('const commandResultPush = createCommandResultPush({');
  const b = source.indexOf('persistentAgentResultWake.listen(', a);
  assert.ok(a > 0 && b > a, 'production seam: commandResultPush wiring');
  return source.slice(a, b);
})();

function fakeDb() {
  const rows = new Map();
  const sql = async (statement) => {
    const ids = [...statement.matchAll(/'([0-9a-f]{8}-[0-9a-f-]{27})'/g)].map((m) => m[1]);
    const cid = /c\.char_id=(\d+)/.exec(statement)?.[1];
    return ids.map((id) => rows.get(id)).filter((r) => r && (!cid || String(r.charId) === cid)).map((r) => [
      r.commandId, r.charId, r.action, r.expectedRevision ?? 1, r.status, r.reasonCode ?? '', r.resultingRevision ?? '',
      r.confirmedAt ?? '', Buffer.from(r.resultJson ?? '', 'utf8').toString('hex').toUpperCase(),
    ].join('\t')).join('\n');
  };
  return { rows, sql };
}

// 一個角色的 pending（各階段）。accountId 1。
const STAGES = {
  townArrival: { kind: 'town', stage: 'WAIT_WORLD_MAP_ARRIVAL', targetMap: 'g8l_hub' },
  farmArrival: { kind: 'farm', stage: 'WAIT_WORLD_MAP_ARRIVAL', targetMap: 'prt_fild08' },
  mapIdle: { kind: 'farm', stage: 'WAIT_WORLD_MAP_IDLE', targetMap: 'prt_fild08' },
  preparedFarm: { stage: 'WAIT_PREPARED_FARM', targetMap: 'prt_fild08' },
  waitFarm: { stage: 'WAIT_FARM', targetMap: 'prt_fild08' },
  paidResume: { stage: 'WAIT_PAID_FARM_RESUME', targetMap: 'prt_fild08' },
  startFarm: { stage: 'WAIT_START_FARM', targetMap: 'prt_fild08' },
};
const durableKind = (stage) => stage.kind === 'town' ? 'world-map-town' : 'world-map-farm';

function rig({ stage = 'farmArrival', commandId = ID(1), viewer = true, durable = 'match' } = {}) {
  const now = { t: 1_000_000 };
  const db = fakeDb();
  const transport = new FakeTransport(), relay = new PaNotifyRelay({ transport, clock: () => now.t });
  transport.up();
  const stateSseBroker = new StateSseBroker({ relay, clock: () => now.t, heartbeatMs: 600000, changeCheckMs: 600000,
    loadState: async () => ({ status: 200, body: { character: { charId: CHAR } } }), log() {} });
  stateSseBroker.applySettings({ delta: true, safetyNetMs: 5000 });
  const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {}, write() { return true; }, end() {} });
  if (viewer) stateSseBroker.subscribe({ response, accountId: 1, characterId: CHAR, optIn: true, token: 'page.hf', sessionHash: 's' });
  const shape = STAGES[stage];
  const pendingRelocations = new Map([[CHAR, { accountId: 1, charId: CHAR, ...shape, commandId, deadline: now.t + 60_000 }]]);
  const relocationRequests = new Set();
  let marker = durable === 'match' ? { characterId: CHAR, targetMap: shape.targetMap, kind: durableKind(shape) }
    : durable === 'none' ? null : durable;
  const cleared = [];
  const farmOperations = createFarmOperationLifecycle();
  const pendingRelease = releaseModule.missing ? undefined : releaseModule.createPendingRelease({
    pendingRelocations, relocationRequests, readPersistedRelocation: async () => marker,
    clearPersistedRelocation: async (account) => { cleared.push(account.accountId); marker = null; } });
  const commandResultPush = vm.runInNewContext(`(() => { ${settleEntry}\n${wiring}\n return commandResultPush; })()`, {
    createCommandResultPush, commandOutcome, isTerminalOutcome, STATIC_RECEIPT_ACTIONS, sql: db.sql, stateSseBroker, persistentAgentResultWake: { listen() {} },
    worldTree: { actions: [] }, HttpError: class HttpError extends Error {}, farmOperations, pendingRelease, console });
  const settle = async (fields, id = commandId) => {
    commandResultPush.register(CHAR, id, fields.action ?? 'world_map_teleport');
    db.rows.set(id, { commandId: id, charId: CHAR, action: 'world_map_teleport', ...fields });
    await commandResultPush.wake({ characterId: CHAR });
    await new Promise((r) => setImmediate(r)); // durable 的清除是一次檔案讀寫，不是輪詢
  };
  return { pendingRelocations, relocationRequests, settle, marker: () => marker, cleared, farmOperations,
    close() { for (const v of [...stateSseBroker.viewers]) stateSseBroker.close(v); relay.stop(); } };
}

test('模組存在，且沒有計時器／迴圈／輪詢', () => {
  assert.equal(releaseModule.missing, undefined, `dashboard/pending-release.mjs：${releaseModule.missing}`);
  const text = readFileSync(join(stack, 'dashboard/pending-release.mjs'), 'utf8');
  assert.doesNotMatch(text, /setTimeout|setInterval|\bsleep\(|while\s*\(/);
  assert.doesNotMatch(text, /\bsql\(|SELECT /i, '熱路徑 0 SQL');
});

test('接線：dashboard 的 onSettled 呼叫 pendingRelease，且原本的 start_farm settleActivation 還在', () => {
  assert.match(wiring, /onSettled:\s*settleCommandResult\b/);
  assert.match(settleEntry, /pendingRelease\.settle\(row\)/);
  assert.match(settleEntry, /row\.action === 'start_farm'\) farmOperations\.settleActivation\(row\.charId, row\.commandId\)/);
});

const REJECTIONS = [
  ['REJECTED', 'INVENTORY_FULL_NOTHING_STORABLE'],
  ['REJECTED', 'WORLD_MAP_TELEPORT_COOLDOWN'],
  ['FAILED', null],
  ['CANCELLED', null],
  ['CANCELLED', 'RUNTIME_RESTARTED_RESULT_UNKNOWN'], // 結果未定的關閉（UNKNOWN_CLOSED）：Native 不會再處理這筆，也不能永遠擋著
];
for (const stage of Object.keys(STAGES)) {
  for (const [status, reasonCode] of REJECTIONS) {
    test(`${stage}：${status}${reasonCode ? `／${reasonCode}` : ''} 一到，pending 與 durable 意圖立刻釋放`, async () => {
      const h = rig({ stage });
      try {
        assert.equal(h.pendingRelocations.size, 1);
        await h.settle({ status, reasonCode });
        assert.equal(h.pendingRelocations.size, 0, '被拒的指令不得留下 pending（否則再按一律 409 farm_relocation_in_progress）');
        assert.equal(h.marker(), null, 'durable 意圖也清掉');
      } finally { h.close(); }
    });
  }
}

test('CONFIRMED 不在這裡釋放（行為不變：由停止／下一個流程處理）', async () => {
  for (const stage of ['farmArrival', 'mapIdle', 'waitFarm']) {
    const h = rig({ stage });
    try {
      await h.settle({ status: 'CONFIRMED', reasonCode: null, resultingRevision: 9, confirmedAt: 1 });
      assert.equal(h.pendingRelocations.size, 1, stage);
      assert.notEqual(h.marker(), null, stage);
    } finally { h.close(); }
  }
});

test('排隊中／受理中（還沒有結果）不釋放', async () => {
  for (const status of ['QUEUED', 'ACCEPTED']) {
    const h = rig({ stage: 'farmArrival' });
    try {
      await h.settle({ status, reasonCode: null });
      assert.equal(h.pendingRelocations.size, 1, status);
    } finally { h.close(); }
  }
});

test('別的指令被拒不影響這個 pending；只有 pending 自己的 commandId 或它的 activation.commandId 才釋放', async () => {
  const h = rig({ stage: 'farmArrival' });
  try {
    await h.settle({ status: 'REJECTED', reasonCode: 'X' }, ID(99));
    assert.equal(h.pendingRelocations.size, 1);
    h.pendingRelocations.get(CHAR).activation = { commandId: ID(2) };
    await h.settle({ status: 'REJECTED', reasonCode: 'STORAGE_FULL', action: 'start_farm' }, ID(2));
    assert.equal(h.pendingRelocations.size, 0, 'activation 的 start_farm 被拒也釋放');
  } finally { h.close(); }
});

test('已被新的 pending 取代：舊指令的拒絕不得釋放新的', async () => {
  const h = rig({ stage: 'farmArrival' });
  try {
    h.pendingRelocations.set(CHAR, { ...h.pendingRelocations.get(CHAR), commandId: ID(5) }); // 玩家又按了一次，新指令 ID(5)
    await h.settle({ status: 'REJECTED', reasonCode: 'STORAGE_FULL' }, ID(1));
    assert.equal(h.pendingRelocations.size, 1);
    assert.equal(h.pendingRelocations.get(CHAR).commandId, ID(5));
  } finally { h.close(); }
});

test('別的角色的 pending 不動', async () => {
  const h = rig({ stage: 'farmArrival' });
  try {
    h.pendingRelocations.set(OTHER, { accountId: 2, charId: OTHER, stage: 'WAIT_FARM', targetMap: 'prt_fild08', commandId: ID(1) });
    await h.settle({ status: 'REJECTED', reasonCode: 'STORAGE_FULL' });
    assert.equal(h.pendingRelocations.has(CHAR), false);
    assert.equal(h.pendingRelocations.has(OTHER), true, '同一個 commandId 字串也不能跨角色釋放');
  } finally { h.close(); }
});

test('durable 意圖：別的角色／別的地圖／別的種類的不清；新的按壓已開始（relocationRequests）就不清', async () => {
  for (const durable of [{ characterId: OTHER, targetMap: 'prt_fild08', kind: 'world-map-farm' },
    { characterId: CHAR, targetMap: 'prontera', kind: 'world-map-farm' }, { characterId: CHAR, targetMap: 'prt_fild08', kind: 'world-map-town' }]) {
    const h = rig({ stage: 'farmArrival', durable });
    try {
      await h.settle({ status: 'REJECTED', reasonCode: 'STORAGE_FULL' });
      assert.equal(h.pendingRelocations.size, 0, JSON.stringify(durable));
      assert.deepEqual(h.marker(), durable, JSON.stringify(durable));
    } finally { h.close(); }
  }
  const racing = rig({ stage: 'farmArrival' });
  try {
    racing.relocationRequests.add(CHAR); // 釋放的同時玩家已經再按了一次
    await racing.settle({ status: 'REJECTED', reasonCode: 'STORAGE_FULL' });
    assert.equal(racing.pendingRelocations.size, 0);
    assert.notEqual(racing.marker(), null, '新按壓可能剛寫了同一份意圖，不得清掉');
  } finally { racing.close(); }
});

test('沒有觀看者：推送沒有 wake，pending 不會被這條路徑釋放（缺口由下一次按壓的一次讀取補）', async () => {
  const h = rig({ stage: 'farmArrival', viewer: false });
  try {
    await h.settle({ status: 'REJECTED', reasonCode: 'STORAGE_FULL' });
    assert.equal(h.pendingRelocations.size, 1, '沒人看＝0 負擔，不為此讀 DB');
  } finally { h.close(); }
});

test('釋放是同步的：onSettled 回來的那一刻 pending 已經不在（玩家立刻再按不會 409），durable 檔案清除之後才完成', async () => {
  const pendingRelocations = new Map([[CHAR, { accountId: 1, charId: CHAR, stage: 'WAIT_FARM', targetMap: 'prt_fild08', commandId: ID(1) }]]);
  let release;
  const gate = new Promise((resolveGate) => { release = resolveGate; });
  let cleared = 0;
  const pendingRelease = releaseModule.createPendingRelease({ pendingRelocations, relocationRequests: new Set(),
    readPersistedRelocation: async () => { await gate; return { characterId: CHAR, targetMap: 'prt_fild08', kind: 'world-map-farm' }; },
    clearPersistedRelocation: async () => { cleared++; } });
  pendingRelease.onSettled({ charId: CHAR, commandId: ID(1), action: 'start_farm', status: 'REJECTED', reasonCode: 'STORAGE_FULL' });
  assert.equal(pendingRelocations.size, 0, '檔案還沒讀完，記憶體守門已經放開');
  assert.equal(cleared, 0);
  release(); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.equal(cleared, 1);
});

test('durable 檔案讀不到／清不掉：記憶體照樣釋放，不丟例外進推送', async () => {
  const pendingRelocations = new Map([[CHAR, { accountId: 1, charId: CHAR, stage: 'WAIT_FARM', targetMap: 'prt_fild08', commandId: ID(1) }]]);
  const pendingRelease = releaseModule.createPendingRelease({ pendingRelocations, relocationRequests: new Set(),
    readPersistedRelocation: async () => { throw new Error('disk'); }, clearPersistedRelocation: async () => {} });
  pendingRelease.onSettled({ charId: CHAR, commandId: ID(1), status: 'REJECTED' });
  await new Promise((r) => setImmediate(r));
  assert.equal(pendingRelocations.size, 0);
});
