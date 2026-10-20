// W1 熱修 fix5（審查 fix4 R1／R2 MAJOR）。原廠對照：請求送出後一定等到伺服器結果才解鎖；只有「確定沒送出」才撤回；清理工作與發起者綁在一起。
//   R1 受理回應的 callback 開始的 durable 清理，發起者（角色圍欄的那一代）結束後被較新的取消取代：舊清理不得刪掉新的取消標記。
//   R2 dispatch 例外分兩種：寫入指令列之前（確定沒送出）才撤回 pending；寫入之後（已寫入／已喚醒 Native、受理讀失敗或讀不到）＝結果未定，
//      pending 與原 commandId 保留，之後由推送結案；呼叫者也不清 durable、不回復目標。
// 跑真的 pending-release／farm-operation-lifecycle／command-result-push，加 dashboard.mjs 原文切片（vm）；只有 SQL／檔案邊界是替身。
// 讀取完成次序用 gate 控制，不用 sleep／計時器。變異測試用 W1_HF_STACK 指到被改過的 ops/ro-stack 副本。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const stack = process.env.W1_HF_STACK ? resolve(process.env.W1_HF_STACK) : join(root, 'ops/ro-stack');
const imp = (path) => import(pathToFileURL(join(stack, path)).href);
const { createPendingRelease } = await imp('dashboard/pending-release.mjs');
const { createFarmOperationLifecycle } = await imp('dashboard/farm-operation-lifecycle.mjs');
const { createCommandResultPush } = await imp('command-result-push.mjs');
const { commandOutcome, isTerminalOutcome } = await imp('dashboard/command-outcome.mjs');
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replaceAll('\r\n', '\n');
const slice = (a, b) => { const x = source.indexOf(a), y = source.indexOf(b, x); assert.ok(x >= 0 && y > x, `production seam: ${a}`); return source.slice(x, y); };
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CHAR = 7;
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }

// 真的 lifecycle 圍欄＋真的 pending-release＋dashboard 的 settleCommandResult 原文；durable 讀取可用 gate 卡住。
function rig() {
  const farmOperations = createFarmOperationLifecycle(), pendingRelocations = new Map(), relocationRequests = new Map();
  const old = { characterId: CHAR, targetMap: 'prt_fild08', kind: 'world-map-farm', requestId: 'old' };
  const s = { marker: old, old, newer: { ...old, requestId: 'new', cancelled: true }, unlinks: 0, reading: 0, gate: null };
  const pendingRelease = createPendingRelease({ pendingRelocations, relocationRequests,
    readPersistedRelocation: async () => { const snapshot = s.marker; s.reading += 1; if (s.gate) await s.gate.promise; return snapshot; },
    clearPersistedRelocation: async () => { s.unlinks += 1; s.marker = null; },
    serialize: (cid, work) => farmOperations.run(cid, work, { allowStopped: true }) });
  const onSettled = vm.runInNewContext(`${slice('function settleCommandResult(', 'const commandResultPush = createCommandResultPush({')}\nsettleCommandResult`,
    { farmOperations, pendingRelease, commandOutcome, isTerminalOutcome });
  const hold = () => { let open; s.gate = { promise: new Promise((r) => { open = r; }) }; return () => { s.gate = null; open(); }; };
  return { s, farmOperations, pendingRelocations, relocationRequests, pendingRelease, onSettled, hold };
}
const pendingOf = (id) => ({ accountId: 1, charId: CHAR, commandId: id, targetMap: 'prt_fild08', kind: 'farm', requestId: 'old' });

test('R1 受理 callback 開始的清理：發起者結束後較新的取消寫入新標記，舊清理不得刪掉它（審查反例）', async () => {
  const r = rig(), id = ID(1), open = r.hold();
  const push = createCommandResultPush({ sql: async () => [id, CHAR, 'world_map_teleport', 1, 'REJECTED', 'X', '', '', '', 'hash', 1].join('\t'),
    broker: { viewers: new Set(), relay: {}, clearWake() {} }, onSettled: r.onSettled });
  await r.farmOperations.run(CHAR, async () => {
    const token = {}; r.relocationRequests.set(CHAR, token);
    try { await r.pendingRelease.send(CHAR, pendingOf(id), () => push.readAdmission({ accountId: 1 }, CHAR, id, 'hash'), token); }
    finally { r.relocationRequests.delete(CHAR); }
  });
  assert.equal(r.s.reading, 1, '舊 durable 讀取真的開始了');
  assert.equal(r.pendingRelocations.size, 0, '記憶體 pending 已同步釋放（被拒後立刻再按不會 409）');
  await r.farmOperations.cancel(CHAR, async () => { r.s.marker = r.s.newer; });
  open(); await flush();
  assert.equal(r.s.marker, r.s.newer, '舊清理不得刪掉新的取消標記');
  assert.equal(r.s.unlinks, 0);
});

test('R1 推送路徑（不在發起者圍欄內）：清理排進角色圍欄後，讀取途中被取消取代 → 不刪；沒被取代 → 照刪自己那筆', async () => {
  const r = rig(), id = ID(2);
  r.pendingRelocations.set(CHAR, pendingOf(id));
  const open = r.hold();
  const cleanup = r.onSettled({ charId: CHAR, commandId: id, action: 'world_map_teleport', status: 'REJECTED' });
  await flush();
  assert.equal(r.s.reading, 1);
  const cancelled = r.farmOperations.cancel(CHAR, async () => { r.s.marker = r.s.newer; });
  open();
  const outcome = await cleanup.then((value) => value, (error) => error);
  await cancelled; await flush();
  assert.equal(outcome, true, '被較新一代取代：清理靜默結束，不把 farm_intent_cancelled 丟給 await 它的呼叫者');
  assert.equal(r.s.marker, r.s.newer, '取消後才回來的舊讀取不刪新標記');
  assert.equal(r.s.unlinks, 0);
  // 對照：同樣的推送、沒有取消 → 自己那筆 durable 照清（圍欄不是把清理全部擋掉）
  const r2 = rig();
  r2.pendingRelocations.set(CHAR, pendingOf(id));
  await r2.onSettled({ charId: CHAR, commandId: id, action: 'world_map_teleport', status: 'REJECTED' });
  assert.equal(r2.s.unlinks, 1);
  assert.equal(r2.s.marker, null);
});

test('R1 settleCommandResult 回傳清理 promise（呼叫者可 await），終態推送才有；非終態／別人的 id 沒有清理', async () => {
  const r = rig(), id = ID(3);
  r.pendingRelocations.set(CHAR, pendingOf(id));
  assert.equal(r.onSettled({ charId: CHAR, commandId: id, status: 'ACCEPTED' }), undefined);
  assert.equal(r.onSettled({ charId: CHAR, commandId: ID(99), status: 'REJECTED' }), undefined);
  const cleanup = r.onSettled({ charId: CHAR, commandId: id, status: 'REJECTED' });
  assert.ok(cleanup && typeof cleanup.then === 'function', '回傳的是清理本身');
  assert.equal(await cleanup, true);
  assert.equal(r.s.unlinks, 1);
});

// queueOwnershipCommand 的真實尾段（assertCurrent → INSERT → 喚醒 → 受理讀）原文，SQL／受理讀可換。
function tail({ insert = async () => '1', admission = async () => null } = {}) {
  const t = { inserted: false, woke: false, unregistered: 0 };
  const farmOperations = createFarmOperationLifecycle();
  const body = slice("  farmOperations.assertCurrent();\n  if (action === 'start_farm') farmOperations.recordActivation", '\n// P2I canonical job-commit transport.');
  t.dispatch = vm.runInNewContext(`async function dispatch(){${body}\ndispatch`, {
    farmOperations, action: 'world_map_teleport', charId: CHAR, commandId: ID(10), account: { accountId: 1 }, payload: '{}', payloadHash: 'hash',
    expectedRevision: 1, HttpError,
    commandResultPush: { has: () => false, register() {}, unregister() { t.unregistered += 1; }, readAdmission: admission },
    sql: async () => { const out = await insert(); t.inserted = true; return out; }, buildAgentCommandInsertSql: () => 'insert',
    stateSseBroker: { expectWake() {} }, notifyPersistentAgentCommand: () => { t.woke = true; }, ownershipCommandReadback: (_a, _c, row) => row,
    recordRolloutEvent: async () => {},
  });
  t.farmOperations = farmOperations;
  return t;
}
const release = (pendingRelocations) => createPendingRelease({ pendingRelocations, relocationRequests: new Map(),
  readPersistedRelocation: async () => null, clearPersistedRelocation: async () => {} });

test('R2 INSERT 成功、Native 已喚醒、受理讀不到列：不是「沒送出」→ pending 與原 commandId 保留（審查反例）', async () => {
  const t = tail(), map = new Map(), p = release(map);
  await assert.rejects(p.send(CHAR, { accountId: 1, charId: CHAR, commandId: ID(10) }, t.dispatch), /COMMAND_ADMISSION_UNKNOWN/);
  assert.ok(t.inserted && t.woke);
  assert.equal(map.get(CHAR)?.commandId, ID(10), '已寫入但結果未定：保留在途身分');
  // 之後推送帶來終態：同一個 settle 結案
  await p.settle({ charId: CHAR, commandId: ID(10), status: 'REJECTED' });
  assert.equal(map.size, 0, '晚到的終態照常放開');
});

test('R2 INSERT 成功後受理讀傳輸失敗（非 409）：結果未定，保留 pending；錯誤帶 admission unknown 給呼叫者判斷', async () => {
  const t = tail({ admission: async () => { throw new Error('ECONNRESET'); } }), map = new Map();
  const p = release(map);
  const error = await p.send(CHAR, { accountId: 1, charId: CHAR, commandId: ID(10) }, t.dispatch).catch((e) => e);
  assert.equal(error.message, 'ECONNRESET');
  assert.equal(error.admission, 'unknown');
  assert.equal(map.size, 1);
});

test('R2 INSERT 本身失敗（不知道有沒有寫進去）：結果未定，保留 pending（結果推送的觀察照既有契約撤掉，由 Native frame／下一按的讀取／停止結案）', async () => {
  const t = tail({ insert: async () => { throw new Error('mysql exited'); } }), map = new Map();
  const p = release(map);
  const error = await p.send(CHAR, { accountId: 1, charId: CHAR, commandId: ID(10) }, t.dispatch).catch((e) => e);
  assert.equal(error.admission, 'unknown');
  assert.equal(map.size, 1);
  assert.equal(t.unregistered, 1, '既有契約（test-pa-command-wakeup）：INSERT 失敗不留觀察者');
});

test('R2 確定沒送出才撤回：寫入前被取消（圍欄）、同 UUID 別人的列（409）', async () => {
  const conflict = tail({ insert: async () => '0', admission: async () => { throw new HttpError(409, 'idempotency_conflict'); } });
  const map = new Map(), p = release(map);
  const e1 = await p.send(CHAR, { accountId: 1, charId: CHAR, commandId: ID(10) }, conflict.dispatch).catch((e) => e);
  assert.equal(e1.statusCode, 409);
  assert.notEqual(e1.admission, 'unknown');
  assert.equal(map.size, 0, '409：這個 UUID 不是我們的指令，確定沒送出');
  const fenced = tail();
  let go, began; const ready = new Promise((r) => { go = r; }), started = new Promise((r) => { began = r; });
  const running = fenced.farmOperations.run(CHAR, async () => {
    began(); await ready;
    return p.send(CHAR, { accountId: 1, charId: CHAR, commandId: ID(10) }, fenced.dispatch).catch((e) => e);
  });
  await started;
  const stopped = fenced.farmOperations.cancel(CHAR, async () => {}); // 較新的停止：送出途中、寫入之前
  go();
  const e2 = await running; await stopped;
  assert.match(e2.message, /farm_intent_cancelled/);
  assert.equal(fenced.inserted, false);
  assert.equal(map.size, 0, '寫入前就失敗：撤回');
});

test('R2 接線：送出例外結果未定時，呼叫者不清 durable、不回復狩獵目標（世界地圖傳送與換掛機圖）', () => {
  const world = slice('async function queuePlayerWorldMapTeleport(', 'async function releaseSettledTownPending(');
  assert.match(world, /if \(!recovering && !sendUnknown\(error\)\) await clearPersistedRelocation\(account\);/);
  const prepared = slice('const dispatchWithIntent = async (action, persistRelocation) => {', "if (plan.mode === 'UNREACHABLE')");
  assert.match(prepared, /if \(sendUnknown\(error\)\) throw error;/);
  assert.ok(prepared.indexOf('if (sendUnknown(error)) throw error;') < prepared.indexOf('clearPersistedRelocation'), '先判斷結果未定，再做撤回');
});
