import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  CHARACTER_HEALTH_RANK,
  characterHealthRank,
  compareCharacterHealth,
  CHARACTER_STATUS,
  STATUS_TONE_RANK,
  RESCUE_PLAN,
  RESCUE_TOOLS_PLAN,
  RESCUE_ERROR_TEXT,
  RESCUE_API_PENDING_REASON,
  controlMode,
  characterStatus,
  isAbnormal,
  compareCharactersAbnormalFirst,
  matchesStatusChip,
  matchesCharacterQuery,
  statusChipCounts,
  rescueDecision,
  rescueErrorText,
} from '../ops/ro-stack/dashboard/admin/server-ops-sort.mjs';
import {
  RESCUE_ACTIONS,
  RESCUE_PATHS,
  buildRescueBody,
  classifyRescueResult,
  createRescueApi,
  newRequestId,
  normalizeRescueState,
  resolveRescuePath,
} from '../ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs';
import {
  AGENT_PHASE,
  FARM_DECISION,
  decideActivation,
  decideFarmStart,
  isServerAgentResident,
} from '../ops/ro-stack/admin-agent-control.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const serverOpsJs = await readFile(
  join(here, '..', 'ops', 'ro-stack', 'dashboard', 'admin', 'server-ops.js'),
  'utf8',
);
const dashboardMjs = await readFile(
  join(here, '..', 'ops', 'ro-stack', 'dashboard.mjs'),
  'utf8',
);

const tests = [];
async function test(name, callback) {
  try {
    await callback();
    tests.push({ name, status: 'PASS' });
  } catch (error) {
    tests.push({ name, status: 'FAIL', error: error.stack ?? String(error) });
  }
}

function sortByHealth(list, direction) {
  return [...list].sort((a, b) => compareCharacterHealth(a, b, direction));
}

const HEALTHY = { health: 'HEALTHY', charId: 3, name: 'c' };
const HEALTHY_2 = { health: 'HEALTHY', charId: 1, name: 'a' };
const DEGRADED = { health: 'DEGRADED', charId: 2, name: 'b' };
const DOWN = { health: 'DOWN', charId: 4, name: 'd' };
const OFFLINE = { health: 'OFFLINE', charId: 5, name: 'e' };
const UNKNOWN = { health: 'UNKNOWN', charId: 6, name: 'f' };

/* ---- HEALTH SORT ---- */

await test('character health rank is explicit and monotonic', () => {
  assert.equal(CHARACTER_HEALTH_RANK.HEALTHY, 0);
  assert.ok(CHARACTER_HEALTH_RANK.HEALTHY < CHARACTER_HEALTH_RANK.DEGRADED);
  assert.ok(CHARACTER_HEALTH_RANK.DEGRADED < CHARACTER_HEALTH_RANK.DOWN);
  assert.ok(CHARACTER_HEALTH_RANK.DOWN < CHARACTER_HEALTH_RANK.OFFLINE);
  assert.ok(CHARACTER_HEALTH_RANK.OFFLINE < CHARACTER_HEALTH_RANK.UNKNOWN);
  assert.equal(characterHealthRank('bogus'), CHARACTER_HEALTH_RANK.UNKNOWN);
});

await test('unknown/shuffled input sorts every HEALTHY row into one contiguous block', () => {
  const rows = [OFFLINE, HEALTHY, DEGRADED, HEALTHY_2, DOWN, UNKNOWN];
  const asc = sortByHealth(rows, 1);
  const keys = asc.map((row) => row.health);
  assert.deepEqual(keys, ['HEALTHY', 'HEALTHY', 'DEGRADED', 'DOWN', 'OFFLINE', 'UNKNOWN']);
  const healthyIndices = asc
    .map((row, index) => (row.health === 'HEALTHY' ? index : -1))
    .filter((index) => index >= 0);
  assert.deepEqual(healthyIndices, [0, 1]);
});

await test('reverse sort is the exact reverse rank order', () => {
  const rows = [OFFLINE, HEALTHY, DEGRADED, HEALTHY_2, DOWN, UNKNOWN];
  const desc = sortByHealth(rows, -1);
  assert.deepEqual(
    desc.map((row) => row.health),
    ['UNKNOWN', 'OFFLINE', 'DOWN', 'DEGRADED', 'HEALTHY', 'HEALTHY'],
  );
});

await test('same-health rows use char_id as a stable secondary sort', () => {
  const asc = sortByHealth([HEALTHY, HEALTHY_2], 1);
  assert.deepEqual(asc.map((row) => row.charId), [1, 3]);
  const desc = sortByHealth([HEALTHY, HEALTHY_2], -1);
  // Secondary key stays ascending even when the primary direction reverses.
  assert.deepEqual(desc.map((row) => row.charId), [1, 3]);
});

await test('offline and unknown rank after every other state', () => {
  const asc = sortByHealth([UNKNOWN, OFFLINE, DOWN, DEGRADED, HEALTHY], 1);
  assert.deepEqual(
    asc.map((row) => row.health),
    ['HEALTHY', 'DEGRADED', 'DOWN', 'OFFLINE', 'UNKNOWN'],
  );
});

await test('characters table ranks the rendered health key, not charSeverity', () => {
  assert.ok(serverOpsJs.includes("import { characterHealthRank, compareCharacterHealth }"));
  assert.ok(serverOpsJs.includes("if (k === 'health') return characterHealthRank(charHealthKey(c))"));
  assert.ok(serverOpsJs.includes('compareCharacterHealth(characterHealthRow(a), characterHealthRow(b), 1)'));
  assert.ok(!serverOpsJs.includes('function charSeverity('));
  assert.ok(!serverOpsJs.includes('charSeverity(c)'));
});

/* ---- ADMIN AUTONOMY ---- */

const residentRow = { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true };
const openKoreRow = { controlOwner: 'OPENKORE', ownershipState: 'OPENKORE', agentEnabled: false };

await test('online/live resident goes direct with no claim command', () => {
  assert.equal(isServerAgentResident(residentRow, { resident: true }), true);
  const decision = decideActivation({
    stateRow: residentRow,
    live: { resident: true },
    characterOnline: false,
  });
  assert.equal(decision.phase, AGENT_PHASE.RESIDENT);
  assert.equal(decision.blocker, null);
});

await test('offline non-resident queues the existing claim activation', () => {
  const decision = decideActivation({
    stateRow: openKoreRow,
    live: { resident: false },
    characterOnline: false,
  });
  assert.equal(decision.phase, AGENT_PHASE.CLAIM);
});

await test('activation fails closed when the character is online in-game', () => {
  const decision = decideActivation({
    stateRow: openKoreRow,
    live: { resident: false },
    characterOnline: true,
  });
  assert.equal(decision.phase, AGENT_PHASE.BLOCKED);
  assert.equal(decision.blocker, 'character_online');
});

await test('quarantined character is an explicit blocker', () => {
  const decision = decideActivation({
    stateRow: { controlOwner: 'SERVER_AGENT', ownershipState: 'QUARANTINED', agentEnabled: true },
    live: { resident: false },
  });
  assert.equal(decision.phase, AGENT_PHASE.BLOCKED);
  assert.equal(decision.blocker, 'agent_quarantined');
});

await test('in-flight claim waits instead of re-dispatching', () => {
  const decision = decideActivation({
    stateRow: { controlOwner: 'OPENKORE', ownershipState: 'CLAIMING_AGENT', agentEnabled: false },
    live: { resident: false },
  });
  assert.equal(decision.phase, AGENT_PHASE.WAIT);
});

await test('failed activation never starts farm', () => {
  const decision = decideFarmStart({
    resident: false,
    startFarmAllowed: false,
    startFarmBlocker: 'resident_not_confirmed',
    farmTarget: { targetMap: 'prt_fild08', mobId: 1002 },
  });
  assert.equal(decision.decision, FARM_DECISION.BLOCKED);
  assert.equal(decision.blocker, 'not_resident');
});

/* ---- ADMIN FARM ---- */

await test('resident character with a valid target starts farm', () => {
  const decision = decideFarmStart({
    resident: true,
    startFarmAllowed: true,
    startFarmBlocker: null,
    farmTarget: { targetMap: 'prt_fild08', mobId: 1002 },
  });
  assert.equal(decision.decision, FARM_DECISION.START);
});

await test('missing farm target is an explicit blocker, never a fallback', () => {
  const decision = decideFarmStart({
    resident: true,
    startFarmAllowed: false,
    startFarmBlocker: 'farm_target_unresolved',
    farmTarget: null,
  });
  assert.equal(decision.decision, FARM_DECISION.BLOCKED);
  assert.equal(decision.blocker, 'farm_target_unresolved');
});

await test('already farming is reported without re-dispatching', () => {
  const decision = decideFarmStart({
    resident: true,
    startFarmAllowed: false,
    startFarmBlocker: 'task_already_active',
    farmTarget: { targetMap: 'prt_fild08', mobId: 1002 },
  });
  assert.equal(decision.decision, FARM_DECISION.ALREADY_FARMING);
});

/* ---- ADMIN GLUE WIRING / GUARDRAILS ---- */

await test('admin routes reuse the existing activation + automation surfaces', () => {
  assert.ok(dashboardMjs.includes('\\/agent\\/(autonomy|farm)$'));
  assert.ok(dashboardMjs.includes('bootstrapServerAgentOwnership(account, identity.charId)'));
  assert.ok(dashboardMjs.includes('queueCanaryAutomation(activation.account, controller'));
});

await test('admin glue disables double dispatch with a per-character lock', () => {
  assert.ok(dashboardMjs.includes('adminAgentOperationLocks'));
  assert.ok(dashboardMjs.includes("'operation_in_progress'"));
  assert.ok(serverOpsJs.includes("'activating'") && serverOpsJs.includes("'starting'"));
  assert.ok(serverOpsJs.includes("status: 'confirmed'") && serverOpsJs.includes("status: 'failed'"));
});

await test('UI keeps farm, removes the 啟動角色自主 button and disables actions while running (G8L-220)', () => {
  assert.ok(!serverOpsJs.includes('data-agent-autonomy'));
  assert.ok(!serverOpsJs.includes('啟動角色自主'));
  assert.ok(!/openkore/i.test(serverOpsJs), 'no OpenKore-based UI');
  assert.ok(serverOpsJs.includes('data-agent-farm'));
  assert.ok(serverOpsJs.includes('啟動掛機'));
  assert.ok(serverOpsJs.includes('agentBusy ? \' disabled\' : \'\''));
});

/* ---- G8L-220 STATUS / SORT / FILTER / RESCUE ---- */

const ch = (charId, extra = {}) => ({
  charId, name: `角色${charId}`, accountId: 2000000 + charId, accountName: `acct${charId}`,
  controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE',
  agentMode: 'PERSISTENT_IDLE', resident: true, online: false, freshness: 'LIVE', ...extra,
});
const QUAR = ch(11, { ownershipState: 'QUARANTINED', runtimeState: 'QUARANTINED', resident: false, freshness: 'OFFLINE' });
const SVC_FAIL = ch(12, { agentMode: 'SERVICE_FAILED' });
const RECOVERING = ch(13, { runtimePhase: 'RECOVERING' });
const IDLE = ch(14);
const FARMING = ch(15, { agentMode: 'AUTO_FARM' });
const OFFLINE_SA = ch(16, { agentMode: '', resident: false, freshness: 'OFFLINE' });
const STALE_ROW = ch(17, { agentMode: 'AUTO_FARM', freshness: 'STALE' });
const NOT_ACT = ch(18, { controlOwner: '', ownershipState: '', agentMode: '', resident: false, freshness: 'OFFLINE' });

await test('every status has a Chinese label, an explanation and a tone', () => {
  for (const [key, s] of Object.entries(CHARACTER_STATUS)) {
    assert.ok(/[一-鿿]/.test(s.label), `${key} label is Chinese`);
    assert.ok(s.desc && /[一-鿿]/.test(s.desc), `${key} has a Chinese explanation`);
    assert.ok(s.tone in STATUS_TONE_RANK, `${key} tone`);
  }
});

await test('controlMode maps SERVICE_FAILED / recovering / idle / farm / quarantine / offline', () => {
  assert.equal(controlMode(SVC_FAIL).key, 'SERVICE_FAILED');
  assert.equal(controlMode(SVC_FAIL).label, '服務失敗');
  assert.equal(controlMode(RECOVERING).label, '恢復中');
  assert.equal(controlMode(IDLE).label, '待機');
  assert.equal(controlMode(FARMING).label, '指定掛機');
  assert.equal(controlMode(QUAR).label, '隔離');
  assert.equal(controlMode(OFFLINE_SA).label, '離線');
  assert.equal(controlMode(NOT_ACT).key, 'NOT_ACTIVATED');
  assert.equal(controlMode(ch(19, { agentMode: 'NPC_FAILED' })).key, 'NPC_FAILED');
  assert.equal(controlMode(ch(20, { agentMode: 'QUEST_FAILED' })).key, 'QUEST_FAILED');
  assert.equal(controlMode(ch(21, { agentMode: 'ROUTE_FAILED' })).key, 'ROUTE_FAILED');
  assert.equal(controlMode(ch(22, { agentMode: 'NAVIGATING' })).key, 'MOVE');
  // A failure mode is never hidden behind 玩家控制.
  assert.equal(controlMode(ch(23, { controlOwner: 'PLAYER', agentMode: 'SERVICE_FAILED' })).key, 'SERVICE_FAILED');
  assert.equal(controlMode(ch(24, { agentMode: 'WEIRD_MODE' })).label, 'WEIRD_MODE');
});

await test('stale live data overrides a normal mode, never a bad one', () => {
  assert.equal(characterStatus(STALE_ROW).key, 'STALE');
  assert.equal(characterStatus({ ...SVC_FAIL, freshness: 'STALE' }).key, 'SERVICE_FAILED');
  assert.equal(isAbnormal(STALE_ROW), true);
  assert.equal(isAbnormal(IDLE), false);
  assert.equal(isAbnormal(OFFLINE_SA), false);
});

await test('abnormal characters sort to the top, bad before warn, then by char_id', () => {
  const sorted = [IDLE, FARMING, OFFLINE_SA, STALE_ROW, RECOVERING, SVC_FAIL, QUAR, NOT_ACT]
    .sort(compareCharactersAbnormalFirst).map((c) => c.charId);
  assert.deepEqual(sorted.slice(0, 2), [11, 12]); // bad: quarantine, service failed
  assert.deepEqual(sorted.slice(2, 5), [13, 17, 18]); // warn: recovering, stale, not activated
  assert.deepEqual(sorted.slice(5), [15, 14, 16]); // ok, idle, offline
});

await test('status chip filter and name / CID / account search', () => {
  const list = [QUAR, SVC_FAIL, IDLE, FARMING];
  assert.deepEqual(list.filter((c) => matchesStatusChip(c, 'ABNORMAL')).map((c) => c.charId), [11, 12]);
  assert.deepEqual(list.filter((c) => matchesStatusChip(c, 'IDLE')).map((c) => c.charId), [14]);
  assert.equal(list.filter((c) => matchesStatusChip(c, 'ALL')).length, 4);
  assert.deepEqual(list.filter((c) => matchesCharacterQuery(c, '角色12')).map((c) => c.charId), [12]);
  assert.deepEqual(list.filter((c) => matchesCharacterQuery(c, '15')).map((c) => c.charId), [15]);
  assert.deepEqual(list.filter((c) => matchesCharacterQuery(c, 'ACCT14')).map((c) => c.charId), [14]);
  assert.deepEqual(list.filter((c) => matchesCharacterQuery(c, '2000011')).map((c) => c.charId), [11]);
  assert.equal(list.filter((c) => matchesCharacterQuery(c, '  ')).length, 4);
  const counts = statusChipCounts(list);
  assert.equal(counts.ALL, 4);
  assert.equal(counts.ABNORMAL, 2);
  assert.equal(counts.QUARANTINED, 1);
});

const ALL = () => true;
const NONE = () => false;

await test('rescue decision: plan per status, guards and 救援工具 mode', () => {
  const q = rescueDecision(QUAR, { isAvailable: ALL });
  assert.equal(q.show, true);
  assert.equal(q.enabled, true);
  assert.equal(q.recommended, 'liftQuarantine');
  assert.deepEqual(q.actions.map((a) => a.id), ['liftQuarantine']);
  const qOnline = rescueDecision({ ...QUAR, online: true }, { isAvailable: ALL });
  assert.equal(qOnline.enabled, false);
  assert.match(qOnline.reason, /遊戲中/);
  assert.equal(rescueDecision({ ...QUAR, runtimeState: 'ACTIVE' }, { isAvailable: ALL }).enabled, false);
  assert.equal(rescueDecision(NOT_ACT, { isAvailable: ALL }).recommended, 'activateAgent');
  assert.equal(rescueDecision({ ...NOT_ACT, online: true }, { isAvailable: ALL }).enabled, false);
  const svc = rescueDecision(SVC_FAIL, { isAvailable: ALL });
  assert.deepEqual(svc.actions.map((a) => a.id), ['stopAfk', 'storageDeposit', 'setSupplyRules']);
  assert.equal(svc.actions.find((a) => a.id === 'storageDeposit').enabled, false, 'deposit needs PERSISTENT_IDLE first');
  assert.match(svc.actions.find((a) => a.id === 'storageDeposit').reason, /停止掛機/);
  const notDeployed = rescueDecision(SVC_FAIL, { isAvailable: NONE });
  assert.equal(notDeployed.enabled, false);
  assert.ok(notDeployed.actions.every((a) => a.reason === RESCUE_API_PENDING_REASON));
  assert.deepEqual(rescueDecision(ch(32, { agentMode: 'ROUTE_FAILED' }), { isAvailable: ALL }).actions.map((a) => a.id), ['setGrindTarget', 'stopAfk']);
  for (const c of [STALE_ROW, RECOVERING, ch(33, { agentMode: 'DEAD' })]) {
    const d = rescueDecision(c, { isAvailable: ALL });
    assert.equal(d.show, true);
    assert.equal(d.enabled, false);
    assert.ok(d.reason.length > 0);
  }
  for (const c of [IDLE, FARMING, OFFLINE_SA]) assert.equal(rescueDecision(c, { isAvailable: ALL }).show, false);
  // 救援工具 (drawer): every character gets the tool actions; deposit only when idle.
  const tools = rescueDecision(IDLE, { isAvailable: ALL, manual: true });
  assert.deepEqual(tools.actions.map((a) => a.id), RESCUE_TOOLS_PLAN);
  assert.equal(tools.actions.find((a) => a.id === 'storageDeposit').enabled, true);
  assert.equal(rescueDecision(FARMING, { isAvailable: ALL, manual: true }).actions.find((a) => a.id === 'storageDeposit').enabled, false);
  assert.deepEqual(rescueDecision(QUAR, { isAvailable: ALL, manual: true }).actions.map((a) => a.id), ['liftQuarantine']);
  assert.equal(rescueDecision(QUAR, { busy: true, isAvailable: ALL }).enabled, false);
  for (const ids of [...Object.values(RESCUE_PLAN), RESCUE_TOOLS_PLAN]) for (const id of ids) assert.ok(RESCUE_ACTIONS[id], id);
});

await test('rescue API config matches the spec: 5 POSTs + 3 GETs', () => {
  const posts = Object.fromEntries(Object.entries(RESCUE_ACTIONS).map(([id, a]) => [id, `${a.method} ${a.path}`]));
  assert.equal(posts.stopAfk, 'POST /api/admin/characters/:charId/agent/stop');
  assert.equal(posts.setGrindTarget, 'POST /api/admin/characters/:charId/grind-target');
  assert.equal(posts.setSupplyRules, 'POST /api/admin/characters/:charId/supply-rules');
  assert.equal(posts.storageDeposit, 'POST /api/admin/characters/:charId/storage-deposit');
  assert.equal(posts.liftQuarantine, 'POST /api/admin/characters/:charId/quarantine-recovery');
  assert.equal(RESCUE_PATHS.commandResult, '/api/admin/characters/:charId/rescue-commands/:commandId');
  assert.equal(RESCUE_ACTIONS.liftQuarantine.resultPath, '/api/admin/characters/:charId/quarantine-recovery/:commandId');
  assert.equal(RESCUE_PATHS.rescueState, '/api/admin/characters/:charId/rescue-state');
  assert.equal(resolveRescuePath(RESCUE_PATHS.commandResult, { charId: 7, commandId: 'abc' }), '/api/admin/characters/7/rescue-commands/abc');
  assert.throws(() => resolveRescuePath('/x/:charId', {}));
  assert.match(newRequestId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

const RS = normalizeRescueState({
  revision: 106, agentMode: 'PERSISTENT_IDLE',
  config: { revision: 4, supply: { enabled: true, weightTriggerPercent: 75, services: { buy: { enabled: true, rules: [{ item: '501', minAmount: 10, maxAmount: 100, disabled: false }] } } } },
  kafra: { inventoryGeneration: 21, storageGeneration: 7, items: [{ itemId: 501, name: '紅色藥水', amount: 120, inventoryIndex: 0, itemIdentity: { itemId: 501, uniqueId: '0' } }] },
});

await test('request bodies follow the spec (requestId, expectedRevision, per-action fields)', () => {
  assert.equal(RS.revision, 106);
  assert.equal(RS.configRevision, 4);
  assert.equal(RS.kafra.items.length, 1);
  assert.deepEqual(buildRescueBody('stopAfk', { requestId: 'r1', state: RS }).body, { requestId: 'r1', expectedRevision: 106 });
  assert.deepEqual(buildRescueBody('setGrindTarget', { requestId: 'r1', state: RS, values: { mapId: 'prt_fild08' } }).body, { requestId: 'r1', expectedRevision: 106, mapId: 'prt_fild08' });
  assert.equal(buildRescueBody('setGrindTarget', { requestId: 'r1', state: RS, values: { mapId: 'Bad Map' } }).error, 'invalid_map_id');
  const supply = { ...RS.supply, weightTriggerPercent: 70 };
  const sup = buildRescueBody('setSupplyRules', { requestId: 'r1', state: RS, values: { supply } }).body;
  assert.equal(sup.configRevision, 4);
  assert.equal(sup.expectedRevision, 106);
  assert.equal(sup.supply.weightTriggerPercent, 70);
  assert.equal(buildRescueBody('setSupplyRules', { requestId: 'r1', state: RS, values: { supply: { ...supply, services: { buy: { rules: [{ item: '501', minAmount: 9, maxAmount: 1 }] } } } } }).error, 'invalid_supply');
  const dep = buildRescueBody('storageDeposit', { requestId: 'r1', state: RS, values: { inventoryIndex: '0', quantity: '50' } }).body;
  assert.deepEqual(
    { itemId: dep.itemId, inventoryIndex: dep.inventoryIndex, inventoryGeneration: dep.inventoryGeneration, storageGeneration: dep.storageGeneration, quantity: dep.quantity },
    { itemId: 501, inventoryIndex: 0, inventoryGeneration: 21, storageGeneration: 7, quantity: 50 });
  assert.deepEqual(dep.itemIdentity, { itemId: 501, uniqueId: '0' });
  assert.equal(buildRescueBody('storageDeposit', { requestId: 'r1', state: RS, values: { inventoryIndex: '0', quantity: '121' } }).error, 'invalid_quantity');
  assert.equal(buildRescueBody('stopAfk', { requestId: 'r1', state: null }).error, 'rescue_state_unavailable');
  // Quarantine recovery stays usable on the existing route without rescue-state.
  assert.deepEqual(buildRescueBody('liftQuarantine', { requestId: 'r1', state: null }).body, { requestId: 'r1' });
  assert.deepEqual(buildRescueBody('liftQuarantine', { requestId: 'r1', state: RS }).body, { requestId: 'r1', expectedRevision: 106 });
});

await test('result classification: only CONFIRMED / RECOVERED+ok is success', () => {
  const ok = (body) => ({ ok: true, status: 200, body });
  assert.equal(classifyRescueResult('command', ok({ ok: true, command: { status: 'CONFIRMED', resultingRevision: 107 } })).phase, 'confirmed');
  assert.equal(classifyRescueResult('command', ok({ ok: false, command: { status: 'CONFIRMED' } })).code, 'readback_mismatch');
  for (const st of ['QUEUED', 'ACCEPTED']) assert.equal(classifyRescueResult('command', ok({ command: { status: st } })).phase, 'pending');
  const rej = classifyRescueResult('command', ok({ ok: false, command: { status: 'REJECTED', reasonCode: 'invalid_transition' } }));
  assert.deepEqual([rej.phase, rej.code], ['failed', 'invalid_transition']);
  assert.equal(classifyRescueResult('quarantine', ok({ ok: true, state: 'RECOVERED' })).phase, 'confirmed');
  assert.equal(classifyRescueResult('quarantine', ok({ ok: true, state: 'RECOVERED' })).state, 'RECOVERED');
  assert.equal(classifyRescueResult('quarantine', ok({ ok: false, state: 'RECOVERED' })).phase, 'failed');
  assert.equal(classifyRescueResult('quarantine', ok({ ok: false, state: 'FAILED', reasonCode: 'invalid_transition' })).code, 'invalid_transition');
  assert.equal(classifyRescueResult('quarantine', ok({ ok: false, state: 'PENDING' })).phase, 'pending');
  assert.equal(classifyRescueResult('command', { ok: false, status: 503, body: { error: 'rescue_unavailable' } }).phase, 'pending', '5xx is transient');
  assert.equal(classifyRescueResult('command', { ok: false, status: 404, body: { error: 'command_not_found' } }).code, 'command_not_found');
});

// Fake clock + scripted server for the polling state machine.
function harness(script) {
  let t = 0;
  const calls = [];
  const fetchImpl = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    const [status, body] = script(path, init.method ?? 'GET', calls.length);
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
  const api = createRescueApi({ fetchImpl, sleep: async (ms) => { t += ms; }, now: () => t, intervalMs: 1000, requestId: () => '12345678-1234-4234-8234-123456789abc' });
  return { api, calls, elapsed: () => t };
}

await test('polling: 202 QUEUED → ACCEPTED → CONFIRMED is the only success path', async () => {
  let polls = 0;
  const h = harness((path, method) => {
    if (method === 'POST') return [202, { ok: true, state: 'QUEUED', command: { commandId: 'c-1', status: 'QUEUED' } }];
    polls += 1;
    return [200, polls < 3 ? { ok: true, command: { status: polls === 1 ? 'QUEUED' : 'ACCEPTED' } } : { ok: true, command: { status: 'CONFIRMED', resultingRevision: 107 } }];
  });
  const progress = [];
  const final = await h.api.run('stopAfk', 150002, { state: RS, onProgress: (p) => progress.push(p.phase) });
  assert.equal(final.phase, 'confirmed');
  assert.equal(final.commandId, 'c-1');
  assert.equal(final.polls, 3);
  assert.deepEqual(progress, ['submitting', 'queued', 'pending', 'pending']);
  assert.equal(h.calls[0].path, '/api/admin/characters/150002/agent/stop');
  assert.deepEqual(h.calls[0].body, { requestId: '12345678-1234-4234-8234-123456789abc', expectedRevision: 106 });
  assert.equal(h.calls[1].path, '/api/admin/characters/150002/rescue-commands/c-1');
});

await test('polling: REJECTED result is a failure with the Native reason, no retry', async () => {
  const h = harness((path, method) => (method === 'POST'
    ? [202, { ok: true, state: 'QUEUED', operation: 'rainbow', command: { commandId: 'c-2', status: 'QUEUED' } }]
    : [200, { ok: false, command: { status: 'REJECTED', reasonCode: 'invalid_transition' } }]));
  const final = await h.api.run('setGrindTarget', 150011, { state: RS, values: { mapId: 'prt_fild08' } });
  assert.deepEqual([final.phase, final.code], ['failed', 'invalid_transition']);
  assert.equal(h.calls.filter((c) => c.method === 'POST').length, 1, 'never re-submits');
  assert.equal(h.calls[0].path, '/api/admin/characters/150011/grind-target');
});

await test('polling: never-confirmed command times out at the action deadline', async () => {
  const h = harness((path, method) => (method === 'POST'
    ? [202, { ok: true, state: 'QUEUED', configRevision: 5, command: { commandId: 'c-3', status: 'QUEUED' } }]
    : [200, { ok: true, command: { status: 'ACCEPTED' } }]));
  const progress = [];
  const final = await h.api.run('setSupplyRules', 150013, { state: RS, values: { supply: RS.supply }, onProgress: (p) => progress.push(p) });
  assert.equal(final.phase, 'timeout');
  assert.equal(final.code, 'confirmation_timeout');
  assert.equal(final.configRevision, 5);
  assert.equal(progress[1].phase, 'saved', 'saved config is reported separately from Native apply');
  assert.ok(h.elapsed() >= RESCUE_ACTIONS.setSupplyRules.timeoutMs);
  assert.equal(h.calls.filter((c) => c.method === 'POST').length, 1);
});

await test('polling: quarantine recovery succeeds only on RECOVERED + ok; HTTP errors fail fast', async () => {
  let n = 0;
  const h = harness((path, method) => {
    if (method === 'POST') return [202, { ok: true, commandId: 'q-1', state: 'QUEUED' }];
    n += 1;
    return [200, n < 2 ? { ok: false, state: 'PENDING' } : { ok: true, state: 'RECOVERED' }];
  });
  const final = await h.api.run('liftQuarantine', 150003, { state: RS });
  assert.deepEqual([final.phase, final.state], ['confirmed', 'RECOVERED']);
  assert.equal(h.calls[1].path, '/api/admin/characters/150003/quarantine-recovery/q-1');
  const stale = harness(() => [409, { ok: false, error: 'stale_revision' }]);
  const s = await stale.api.run('stopAfk', 150002, { state: RS });
  assert.deepEqual([s.phase, s.code], ['failed', 'stale_revision']);
  assert.equal(stale.calls.length, 1);
  const missing = harness((path, method) => (method === 'POST' ? [202, { ok: true, state: 'QUEUED' }] : [200, {}]));
  assert.equal((await missing.api.run('stopAfk', 1, { state: RS })).code, 'missing_command_id');
});

await test('rescue-state: missing route means backend not deployed', async () => {
  const notDeployed = harness(() => [404, { error: 'not_found' }]);
  assert.equal((await notDeployed.api.readState(1)).deployed, false);
  const noChar = harness(() => [404, { ok: false, error: 'character_not_found' }]);
  assert.equal((await noChar.api.readState(1)).deployed, true);
  const live = harness(() => [200, { revision: 9, agentMode: 'PERSISTENT_IDLE', config: { revision: 2, supply: {} } }]);
  const r = await live.api.readState(1);
  assert.equal(r.state.revision, 9);
  assert.equal(live.calls[0].path, '/api/admin/characters/1/rescue-state');
});

await test('rescue errors are translated and the UI wires confirm → API layer → polled result', () => {
  for (const code of ['stale_revision', 'CONFIG_REVISION_CONFLICT', 'KAFRA_SELECTION_STALE', 'RECOVERY_NATIVE_COMMAND_PENDING', 'CAPABILITY_NOT_NATIVE', 'BACKUP_FAILED', 'invalid_transition', 'confirmation_timeout'])
    assert.ok(RESCUE_ERROR_TEXT[code], code);
  assert.equal(rescueErrorText('weird_code'), 'weird_code');
  assert.ok(serverOpsJs.includes("from './server-ops-rescue-api.mjs'"));
  assert.ok(serverOpsJs.includes('async function confirmRescue(charId'));
  assert.ok(serverOpsJs.includes('rescueApi.readState(charId)'));
  assert.ok(serverOpsJs.includes('確定執行'));
  assert.ok(serverOpsJs.includes('救援成功') && serverOpsJs.includes('救援失敗') && serverOpsJs.includes('救援逾時'));
  assert.ok(serverOpsJs.includes("final.state === 'RECOVERED'"));
  assert.ok(!/\/api\/admin\/characters\/\$\{charId\}\/(quarantine-recovery|agent\/stop|grind-target|supply-rules|storage-deposit|rescue-)/.test(serverOpsJs), 'rescue paths come only from the API layer');
  assert.ok(serverOpsJs.includes('data-status-chip') && serverOpsJs.includes('id="charSearch"') && serverOpsJs.includes('data-rescue-tools'));
});

await test('admin control creates no player web session and no OpenKore worker', () => {
  const start = dashboardMjs.indexOf('// --- ADMIN character agent controls');
  const end = dashboardMjs.indexOf('// C3-OPS-CONTROL-PLANE: the ONLY lifecycle control path.');
  assert.ok(start > 0 && end > start, 'admin agent helper region not found');
  const region = dashboardMjs.slice(start, end);
  assert.ok(!/sessionCache\.set|createSession|sessionAccount\(/.test(region));
  assert.ok(!/openkore-instance|startWorker\(|spawnOpenKore/i.test(region));
  assert.ok(region.includes('allowFarmTargetFallback: false'));
});

const failed = tests.filter((entry) => entry.status === 'FAIL');
console.log(
  JSON.stringify(
    {
      result: failed.length ? 'SERVER_OPS_ADMIN_TEST_FAIL' : 'SERVER_OPS_ADMIN_TEST_PASS',
      total: tests.length,
      failed: failed.length,
      tests,
    },
    null,
    2,
  ),
);
if (failed.length) process.exitCode = 1;
