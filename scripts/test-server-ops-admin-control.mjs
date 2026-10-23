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
  applySupplyEdits,
  buildRescueBody,
  classifyRescueResult,
  createRescueApi,
  newRequestId,
  normalizeRescueState,
  rescueActionForm,
  rescueStateBlocker,
  resolveRescuePath,
} from '../ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs';
import { defaultCanonicalConfig, defaultConfigRow } from '../ops/ro-stack/dashboard/config-schema.mjs';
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

await test('rescue API config matches the backend routes: 5 POSTs + 3 GETs', () => {
  const posts = Object.fromEntries(Object.entries(RESCUE_ACTIONS).map(([id, a]) => [id, `${a.method} ${a.path}`]));
  assert.equal(posts.stopAfk, 'POST /api/admin/characters/:charId/agent/stop');
  assert.equal(posts.setGrindTarget, 'POST /api/admin/characters/:charId/grind-target');
  assert.equal(posts.setSupplyRules, 'POST /api/admin/characters/:charId/supply-rules');
  assert.equal(posts.storageDeposit, 'POST /api/admin/characters/:charId/storage-deposit');
  assert.equal(posts.liftQuarantine, 'POST /api/admin/characters/:charId/quarantine-recovery');
  // admin-rescue.mjs:210 resultUrl and :293 transport.result({ requestId: id }) — keyed by requestId.
  assert.equal(RESCUE_PATHS.commandResult, '/api/admin/characters/:charId/rescue-commands/:requestId');
  assert.equal(RESCUE_ACTIONS.liftQuarantine.resultPath, '/api/admin/characters/:charId/quarantine-recovery/:commandId');
  assert.equal(RESCUE_PATHS.rescueState, '/api/admin/characters/:charId/rescue-state');
  assert.equal(resolveRescuePath(RESCUE_PATHS.commandResult, { charId: 7, requestId: 'abc' }), '/api/admin/characters/7/rescue-commands/abc');
  assert.throws(() => resolveRescuePath('/x/:charId', {}));
  assert.match(newRequestId(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

// Fixture mirrors the backend rescue-state body (admin-rescue.mjs:98-103):
// { ok, charId, accountId, online, state, live, config, kafra }.
const identity501 = { internalId: 1, itemId: 501, equip: 0, identify: 1, refine: 0, attribute: 0, expireTime: 0, favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0, uniqueId: '0', cards: [0, 0, 0, 0], options: [] };
const identity909 = { ...identity501, itemId: 909 };
const fullConfig = defaultCanonicalConfig(4);
fullConfig.supply.services.buy.rules = [{ ...defaultConfigRow('buy'), item: '501', minAmount: 10, maxAmount: 100, batchSize: 50, npc: 'prontera 73 134' }];
const RS_BODY = {
  ok: true, charId: 150002, accountId: 2150002, online: false,
  state: { charId: 150002, accountId: 2150002, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
    agentMode: 'PERSISTENT_IDLE', revision: 106, runtimeState: 'ACTIVE', taskType: null, taskPhase: null, targetMap: null,
    targetRules: null, lastCommandId: null, lastErrorCode: null },
  live: { available: true, fresh: true, stale: false, reason: null, resident: true, revision: 106, map: 'prontera' },
  config: fullConfig,
  kafra: { accountId: 2150002, charId: 150002, storId: 0, revision: 106, inventoryGeneration: 21, storageGeneration: 7,
    // storable comes from the backend (docs/admin-rescue-api.md): potions are false, Etc items true.
    inventory: [{ inventoryIndex: 0, itemId: 501, amount: 120, inventoryGeneration: 21, itemIdentity: identity501, name: '紅色藥水', storable: false },
      { inventoryIndex: 3, itemId: 909, amount: 120, inventoryGeneration: 21, itemIdentity: identity909, name: '杰勒比結晶', storable: true }],
    storage: [], capacity: 600, usedSlots: 0, map: 'prontera', consistent: true, available: true, reason: null },
};
const RS = normalizeRescueState(RS_BODY);
const withState = (patch) => normalizeRescueState({ ...RS_BODY, ...patch });
// admin-rescue.mjs:122-125: keys outside this list are rejected with 422 invalid_payload.
const BACKEND_KEYS = {
  stopAfk: ['requestId', 'expectedRevision'],
  setGrindTarget: ['requestId', 'expectedRevision', 'mapId'],
  setSupplyRules: ['requestId', 'expectedRevision', 'supply', 'configRevision'],
  storageDeposit: ['requestId', 'expectedRevision', 'itemId', 'inventoryIndex', 'inventoryGeneration', 'storageGeneration', 'quantity', 'itemIdentity'],
};

await test('rescue-state is read from the backend field names; admission blockers mirror submit()', () => {
  assert.equal(RS.revision, 106);
  assert.equal(RS.agentMode, 'PERSISTENT_IDLE');
  assert.equal(RS.serverAgent, true);
  assert.equal(RS.configRevision, 4);
  assert.deepEqual(RS.live, { fresh: true, resident: true, revision: 106, map: 'prontera' });
  assert.equal(RS.kafra.revision, 106);
  assert.equal(RS.kafra.items[0].name, '紅色藥水');
  // Guessed aliases from round 1 are gone.
  assert.equal(normalizeRescueState({ revision: 9, agentMode: 'PERSISTENT_IDLE' }).revision, null);
  assert.deepEqual(normalizeRescueState({ kafra: { items: [{ itemId: 1 }] } }).kafra.items, []);
  for (const id of ['stopAfk', 'setGrindTarget', 'setSupplyRules', 'storageDeposit']) assert.equal(rescueStateBlocker(id, RS), null, id);
  assert.equal(rescueStateBlocker('liftQuarantine', RS), null, 'quarantine has its own transport');
  assert.equal(rescueStateBlocker('stopAfk', withState({ state: { ...RS_BODY.state, ownershipState: 'QUARANTINED' } })), 'SERVER_AGENT_REQUIRED');
  assert.equal(rescueStateBlocker('stopAfk', withState({ live: { ...RS_BODY.live, fresh: false } })), 'agent_position_unavailable');
  assert.equal(rescueStateBlocker('stopAfk', withState({ live: { ...RS_BODY.live, revision: 105 } })), 'agent_position_unavailable');
  assert.equal(rescueStateBlocker('setSupplyRules', withState({ state: { ...RS_BODY.state, agentMode: 'SERVICE_FAILED' } })), 'SUPPLY_REQUIRES_SAFE_STOP');
  assert.equal(rescueStateBlocker('setSupplyRules', withState({ state: { ...RS_BODY.state, agentMode: 'AUTO_FARM' } })), null);
  assert.equal(rescueStateBlocker('storageDeposit', withState({ kafra: { ...RS_BODY.kafra, available: false, reason: 'KAFRA_SERVICE_UNAVAILABLE' } })), 'KAFRA_SERVICE_UNAVAILABLE');
  assert.equal(rescueStateBlocker('storageDeposit', withState({ kafra: { consistent: false, available: false, reason: 'KAFRA_READBACK_STALE' } })), 'KAFRA_READBACK_STALE');
  // SERVICE_FAILED: supply needs a safe stop first (admin-rescue.mjs:151).
  assert.equal(rescueDecision(SVC_FAIL, { isAvailable: ALL }).actions.find((a) => a.id === 'setSupplyRules').enabled, false);
  assert.equal(rescueDecision(FARMING, { isAvailable: ALL, manual: true }).actions.find((a) => a.id === 'setSupplyRules').enabled, true);
});

await test('request bodies only carry keys the backend accepts', () => {
  const keys = (id, values) => Object.keys(buildRescueBody(id, { requestId: 'r1', state: RS, values }).body).sort();
  assert.deepEqual(buildRescueBody('stopAfk', { requestId: 'r1', state: RS }).body, { requestId: 'r1', expectedRevision: 106 });
  assert.deepEqual(buildRescueBody('setGrindTarget', { requestId: 'r1', state: RS, values: { mapId: 'prt_fild08' } }).body, { requestId: 'r1', expectedRevision: 106, mapId: 'prt_fild08' });
  assert.equal(buildRescueBody('setGrindTarget', { requestId: 'r1', state: RS, values: { mapId: 'Bad Map' } }).error, 'invalid_map_id');
  const supply = applySupplyEdits(RS.supply, { fields: { weightTriggerPercent: '70' },
    rules: [{ item: '501', minAmount: '20', maxAmount: '90', disabled: false }, { item: '602', minAmount: '', maxAmount: '5', disabled: false }] });
  // Untouched rule fields survive the edit; a new row starts from the schema default row.
  assert.equal(supply.services.buy.rules[0].batchSize, 50);
  assert.equal(supply.services.buy.rules[0].npc, 'prontera 73 134');
  assert.equal(supply.services.buy.rules[0].minAmount, 20);
  assert.deepEqual(Object.keys(supply.services.buy.rules[1]).sort(), Object.keys(defaultConfigRow('buy')).sort());
  assert.equal(supply.services.buy.rules[1].minAmount, null);
  assert.equal(supply.weightTriggerPercent, 70);
  assert.equal(RS.supply.weightTriggerPercent, fullConfig.supply.weightTriggerPercent, 'rescue-state copy is not mutated');
  const sup = buildRescueBody('setSupplyRules', { requestId: 'r1', state: RS, values: { supply } }).body;
  assert.equal(sup.configRevision, 4);
  assert.equal(sup.supply.weightTriggerPercent, 70);
  // Same validator as the backend (validateCanonicalConfig): 95% is outside 40..88.
  const bad = buildRescueBody('setSupplyRules', { requestId: 'r1', state: RS, values: { supply: { ...supply, weightTriggerPercent: 95 } } });
  assert.equal(bad.error, 'invalid_supply');
  assert.match(bad.detail, /weightTriggerPercent/);
  const dep = buildRescueBody('storageDeposit', { requestId: 'r1', state: RS, values: { inventoryIndex: '3', quantity: '50' } }).body;
  assert.deepEqual([dep.itemId, dep.inventoryIndex, dep.inventoryGeneration, dep.storageGeneration, dep.quantity], [909, 3, 21, 7, 50]);
  assert.deepEqual(dep.itemIdentity, identity909);
  assert.equal(buildRescueBody('storageDeposit', { requestId: 'r1', state: RS, values: { inventoryIndex: '3', quantity: '121' } }).error, 'invalid_quantity');
  assert.equal(buildRescueBody('storageDeposit', { requestId: 'r1', state: withState({ kafra: { ...RS_BODY.kafra, revision: 105 } }), values: { inventoryIndex: '3', quantity: '1' } }).error, 'KAFRA_SELECTION_STALE');
  for (const [id, values] of [['stopAfk', {}], ['setGrindTarget', { mapId: 'prt_fild08' }], ['setSupplyRules', { supply }], ['storageDeposit', { inventoryIndex: '3', quantity: '1' }]])
    assert.deepEqual(keys(id, values), [...BACKEND_KEYS[id]].sort(), id);
  assert.equal(buildRescueBody('stopAfk', { requestId: 'r1', state: null }).error, 'rescue_state_unavailable');
  assert.deepEqual(buildRescueBody('liftQuarantine', { requestId: 'r1', state: null }).body, { requestId: 'r1' });
  assert.deepEqual(buildRescueBody('liftQuarantine', { requestId: 'r1', state: RS }).body, { requestId: 'r1', expectedRevision: 106 });
});

await test('kafra storable comes only from the backend boolean; non-storable items are never sent', async () => {
  const inv = (rows) => withState({ kafra: { ...RS_BODY.kafra, inventory: rows } });
  const row = (inventoryIndex, itemId, storable) => ({ inventoryIndex, itemId, amount: 5, itemIdentity: { ...identity501, itemId }, name: `#${itemId}`, ...(storable === undefined ? {} : { storable }) });
  const mixed = inv([row(0, 601, false), row(1, 602, false), row(2, 1750, false), row(4, 1201, false), row(5, 501, false),
    row(6, 909, true), row(7, 4001, 'true'), row(8, 7001)]);
  assert.deepEqual(mixed.kafra.items.map((it) => [it.itemId, it.storable, it.storableKnown]),
    [[601, false, true], [602, false, true], [1750, false, true], [1201, false, true], [501, false, true], [909, true, true], [4001, false, false], [7001, false, false]]);
  for (const idx of [0, 1, 2, 4, 5, 7, 8])
    assert.equal(buildRescueBody('storageDeposit', { requestId: 'r1', state: mixed, values: { inventoryIndex: String(idx), quantity: '1' } }).error, 'KAFRA_ITEM_NOT_STORABLE', `index ${idx}`);
  assert.equal(buildRescueBody('storageDeposit', { requestId: 'r1', state: mixed, values: { inventoryIndex: '6', quantity: '1' } }).body.itemId, 909);
  assert.equal(rescueStateBlocker('storageDeposit', mixed), null);
  assert.equal(rescueStateBlocker('storageDeposit', inv([row(0, 601, false), row(1, 909)])), 'KAFRA_NO_STORABLE_ITEM');
  assert.match(rescueErrorText('KAFRA_ITEM_NOT_STORABLE'), /不可存倉/);
  const html = rescueActionForm('storageDeposit', {}, mixed, (v) => String(v));
  const radios = [...html.matchAll(/<input type="radio"[^>]*value="(\d+)"[^>]*\/>/g)].map((m) => [Number(m[1]), / disabled/.test(m[0]), / checked/.test(m[0])]);
  assert.deepEqual(radios, [[0, true, false], [1, true, false], [2, true, false], [4, true, false], [5, true, false], [6, false, true], [7, true, false], [8, true, false]]);
  assert.equal((html.match(/不可存倉/g) ?? []).length, 7 + 1, 'seven rows labelled plus the rule note');
  assert.equal((html.match(/後端未提供 storable/g) ?? []).length, 2);
  assert.match(rescueActionForm('storageDeposit', {}, inv([row(0, 601, false)]), String), /沒有可存倉物品/);
  // No front-end guess list of item IDs: the API layer has no hard-coded non-storable IDs.
  assert.doesNotMatch((await readFile(join(here, '..', 'ops/ro-stack/dashboard/admin/server-ops-rescue-api.mjs'), 'utf8')).replace(/\/\/.*$/gm, '').replace(/<div class="status-desc">[^<]*<\/div>/g, ''), /60[12]|1750/);
});

await test('kafra item names are HTML-escaped and invalid numeric fields are never depositable', () => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const inv = (rows) => withState({ kafra: { ...RS_BODY.kafra, inventory: rows } });
  const base = { inventoryIndex: 2, itemId: 909, amount: 5, itemIdentity: identity909, storable: true };
  const nasty = inv([{ ...base, name: `<script>alert(1)</script>"dq" 'sq'` }]);
  const html = rescueActionForm('storageDeposit', {}, nasty, esc);
  assert.ok(!html.includes('<script>'), 'no raw script tag');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;&quot;dq&quot; &#39;sq&#39;'));
  const bad = inv([{ ...base, name: 'ok' }, { ...base, inventoryIndex: 1.5, name: 'a' }, { ...base, inventoryIndex: -1, name: 'b' }, { ...base, itemId: 0, name: 'c' },
    { ...base, itemId: '909', name: 'd' }, { ...base, amount: 0, name: 'e' }, { ...base, amount: 2 ** 60, name: 'f' }, { ...base, amount: NaN, name: 'g' },
    { ...base, inventoryIndex: '"><img src=x onerror=1>', name: 'h' }]);
  assert.deepEqual(bad.kafra.items.map((it) => it.storable), [true, false, false, false, false, false, false, false, false]);
  const badHtml = rescueActionForm('storageDeposit', {}, bad, esc);
  assert.ok(!badHtml.includes('<img'), 'numeric fields are escaped');
  for (const idx of [1.5, -1, '"><img src=x onerror=1>'])
    assert.ok(buildRescueBody('storageDeposit', { requestId: 'r1', state: bad, values: { inventoryIndex: String(idx), quantity: '1' } }).error);
  assert.equal(buildRescueBody('storageDeposit', { requestId: 'r1', state: bad, values: { inventoryIndex: '2', quantity: '1' } }).body.inventoryIndex, 2);
});

await test('kafra quantity input stays in sync with the selected item in the dialog code', () => {
  assert.ok(serverOpsJs.includes('syncKafraQuantity(true)') && serverOpsJs.includes("name=\"kafraItem\"]:checked") && /rescueAction"\]'\)\.forEach[\s\S]{0,300}syncKafraQuantity\(\)/.test(serverOpsJs));
});

await test('result classification follows the backend state field', () => {
  const ok = (body) => ({ ok: true, status: 200, body });
  const cmd = (status, extra = {}) => ({ commandId: 'c-1', charId: 1, action: 'stop_farm', expectedRevision: 106, status, reasonCode: null, resultingRevision: null, ...extra });
  // admin-rescue.mjs:251/256: state CONFIRMED|FAILED|PENDING|UNKNOWN, ok = readback.
  assert.equal(classifyRescueResult('command', ok({ ok: true, state: 'CONFIRMED', command: cmd('CONFIRMED', { resultingRevision: 107 }) })).phase, 'confirmed');
  assert.equal(classifyRescueResult('command', ok({ ok: false, state: 'PENDING', command: cmd('CONFIRMED') })).phase, 'pending', 'CONFIRMED command without readback is still pending');
  assert.equal(classifyRescueResult('command', ok({ ok: false, state: 'PENDING', command: cmd('ACCEPTED') })).status, 'ACCEPTED');
  assert.equal(classifyRescueResult('command', ok({ ok: false, state: 'PENDING', command: null })).status, 'PENDING');
  const rej = classifyRescueResult('command', ok({ ok: false, state: 'FAILED', command: cmd('REJECTED', { reasonCode: 'invalid_transition' }) }));
  assert.deepEqual([rej.phase, rej.code], ['failed', 'invalid_transition']);
  assert.deepEqual(classifyRescueResult('command', ok({ ok: false, state: 'UNKNOWN', command: null })), { phase: 'unknown', code: 'RESCUE_RESULT_UNKNOWN' });
  // admin-quarantine-recovery.mjs:194/200: state RECOVERED|FAILED|PENDING, commandStatus, reasonCode.
  const q = classifyRescueResult('quarantine', ok({ ok: true, state: 'RECOVERED', commandStatus: 'CONFIRMED', resultingRevision: 107 }));
  assert.deepEqual([q.phase, q.state], ['confirmed', 'RECOVERED']);
  assert.equal(classifyRescueResult('quarantine', ok({ ok: false, state: 'FAILED', commandStatus: 'REJECTED', reasonCode: 'invalid_transition' })).code, 'invalid_transition');
  assert.equal(classifyRescueResult('quarantine', ok({ ok: false, state: 'PENDING', commandStatus: 'ACCEPTED' })).status, 'ACCEPTED');
  assert.equal(classifyRescueResult('command', { ok: false, status: 503, body: { ok: false, error: 'rescue_unavailable' } }).phase, 'pending', '5xx is transient');
  assert.equal(classifyRescueResult('command', { ok: false, status: 404, body: { ok: false, error: 'command_not_found' } }).code, 'command_not_found');
});

// Fake clock + scripted server for one initial read and explicit same-ID continuation.
const RID = '12345678-1234-4234-8234-123456789abc';
function harness(script) {
  let t = 0;
  const calls = [];
  const fetchImpl = async (path, init = {}) => {
    calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    const [status, body] = script(path, init.method ?? 'GET', calls.length);
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
  const api = createRescueApi({ fetchImpl, sleep: async (ms) => { t += ms; }, now: () => t, intervalMs: 1000, requestId: () => RID });
  return { api, calls, elapsed: () => t };
}
// admin-rescue.mjs:208-210 (202 body).
const accepted = (charId, action, command, extra = {}) => [202, { ok: true, charId, action, state: 'QUEUED', requestId: RID,
  command, operation: null, backupId: RID, configRevision: null, resultUrl: `/api/admin/characters/${charId}/rescue-commands/${RID}`, ...extra }];

await test('same-ID continuation: QUEUED → PENDING → CONFIRMED needs one explicit action per result read', async () => {
  let reads = 0;
  const h = harness((path, method) => {
    if (method === 'POST') return accepted(150002, 'stop', { commandId: RID, charId: 150002, action: 'stop_farm', status: 'QUEUED', expectedRevision: 106 });
    reads += 1;
    return [200, reads < 3
      ? { ok: false, state: 'PENDING', requestId: RID, charId: 150002, command: { commandId: RID, charId: 150002, status: reads === 1 ? 'QUEUED' : 'ACCEPTED' }, backupId: RID }
      : { ok: true, state: 'CONFIRMED', requestId: RID, charId: 150002, command: { commandId: RID, charId: 150002, status: 'CONFIRMED', resultingRevision: 107 }, backupId: RID }];
  });
  const progress = [];
  const first = await h.api.run('stopAfk', 150002, { state: RS, onProgress: (p) => progress.push(p.phase) });
  assert.equal(first.phase, 'pending'); assert.equal(first.status, 'QUEUED'); assert.equal(reads, 1);
  const second = await h.api.readResult('stopAfk', 150002, first);
  assert.equal(second.phase, 'pending'); assert.equal(second.status, 'ACCEPTED'); assert.equal(reads, 2);
  const final = await h.api.readResult('stopAfk', 150002, second);
  assert.equal(final.phase, 'confirmed'); assert.equal(final.resultingRevision, 107); assert.equal(reads, 3);
  assert.equal(final.polls, 1);
  assert.deepEqual(progress, ['submitting', 'queued']);
  assert.equal(h.elapsed(), 0, 'no scheduled polling or fake completion delay');
  assert.equal(h.calls[0].path, '/api/admin/characters/150002/agent/stop');
  assert.deepEqual(h.calls[0].body, { requestId: RID, expectedRevision: 106 });
  assert.equal(h.calls.length, 4); assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
  for (const call of h.calls.slice(1)) {
    assert.equal(call.method, 'GET'); assert.equal(call.path, `/api/admin/characters/150002/rescue-commands/${RID}`);
  }
});

await test('single read: grind-target with command=null still reads its receipt; FAILED / UNKNOWN never re-submit', async () => {
  const h = harness((path, method) => (method === 'POST'
    ? accepted(150011, 'grind-target', null, { operation: { reason: 'WORLD_MAP_TELEPORT_QUEUED', targetMap: 'prt_fild08' } })
    : [200, { ok: false, state: 'FAILED', requestId: RID, charId: 150011, command: { commandId: 'c-2', charId: 150011, status: 'REJECTED', reasonCode: 'invalid_transition' } }]));
  const final = await h.api.run('setGrindTarget', 150011, { state: RS, values: { mapId: 'prt_fild08' } });
  assert.deepEqual([final.phase, final.code, final.commandId], ['failed', 'invalid_transition', null]);
  assert.equal(h.calls[0].path, '/api/admin/characters/150011/grind-target');
  assert.equal(h.calls[1].path, `/api/admin/characters/150011/rescue-commands/${RID}`);
  assert.equal(h.calls.filter((c) => c.method === 'POST').length, 1, 'never re-submits');
  const u = harness((path, method) => (method === 'POST' ? accepted(150002, 'stop', { commandId: RID, charId: 150002, status: 'QUEUED' })
    : [200, { ok: false, state: 'UNKNOWN', requestId: RID, charId: 150002, command: null }]));
  const unknown = await u.api.run('stopAfk', 150002, { state: RS });
  assert.deepEqual([unknown.phase, unknown.code], ['unknown', 'RESCUE_RESULT_UNKNOWN']);
  assert.equal(u.calls.filter((c) => c.method === 'POST').length, 1);
});

await test('single read: unconfirmed supply stays pending; saved configRevision is not Native confirmation', async () => {
  const h = harness((path, method) => (method === 'POST'
    ? accepted(150013, 'supply-rules', { commandId: RID, charId: 150013, action: 'configure_supply_policy', status: 'QUEUED' }, { configRevision: 5 })
    : [200, { ok: false, state: 'PENDING', requestId: RID, charId: 150013, command: { commandId: RID, charId: 150013, status: 'ACCEPTED' } }]));
  const progress = [];
  const supply = applySupplyEdits(RS.supply, { fields: {}, rules: [{ item: '501', minAmount: '10', maxAmount: '100', disabled: false }] });
  const final = await h.api.run('setSupplyRules', 150013, { state: RS, values: { supply }, onProgress: (p) => progress.push(p) });
  assert.equal(final.phase, 'pending'); assert.equal(final.status, 'ACCEPTED');
  assert.equal(final.code, undefined, 'a pending receipt is not confirmation_timeout');
  assert.equal(final.configRevision, 5);
  assert.equal(progress[1].phase, 'saved'); assert.equal(progress[1].configRevision, 5);
  assert.equal(h.elapsed(), 0); assert.equal(h.calls.length, 2);
  assert.equal(h.calls.filter((c) => c.method === 'POST').length, 1);
  const continued = await h.api.readResult('setSupplyRules', 150013, final);
  assert.equal(continued.phase, 'pending'); assert.equal(continued.configRevision, 5);
  assert.equal(h.calls.length, 3); assert.equal(h.calls[2].method, 'GET'); assert.equal(h.calls[2].path, final.resultUrl);
});

await test('manual quarantine continuation and idempotent replay keep one original ID; errors fail fast and foreign resultUrl is ignored', async () => {
  let n = 0;
  const h = harness((path, method) => {
    if (method === 'POST') return [202, { ok: true, charId: 150003, commandId: RID, requestId: RID, state: 'QUEUED', backupId: RID }];
    n += 1;
    return [200, n < 2 ? { ok: false, charId: 150003, commandId: RID, requestId: RID, state: 'PENDING', commandStatus: 'ACCEPTED' }
      : { ok: true, charId: 150003, commandId: RID, requestId: RID, state: 'RECOVERED', commandStatus: 'CONFIRMED', expectedRevision: 106, resultingRevision: 107 }];
  });
  const first = await h.api.run('liftQuarantine', 150003, { state: RS });
  assert.equal(first.phase, 'pending'); assert.equal(n, 1); assert.equal(h.calls.length, 2);
  const final = await h.api.readResult('liftQuarantine', 150003, first);
  assert.deepEqual([final.phase, final.state], ['confirmed', 'RECOVERED']);
  assert.equal(n, 2); assert.equal(h.calls.length, 3); assert.equal(h.calls[2].method, 'GET');
  assert.equal(h.calls[2].path, first.resultUrl); assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
  assert.deepEqual(h.calls[0].body, { requestId: RID, expectedRevision: 106 });
  assert.equal(h.calls[1].path, `/api/admin/characters/150003/quarantine-recovery/${RID}`);
  // admin-quarantine-recovery.mjs:97-99 replay: { ok:false, state:'PENDING', commandId, resultUrl }.
  const replay = harness((path, method) => (method === 'POST'
    ? [202, { ok: false, charId: 150003, commandId: RID, requestId: RID, state: 'PENDING', commandStatus: 'ACCEPTED', resultUrl: `/api/admin/characters/150003/quarantine-recovery/${RID}` }]
    : [200, { ok: true, charId: 150003, commandId: RID, state: 'RECOVERED', commandStatus: 'CONFIRMED' }]));
  assert.equal((await replay.api.run('liftQuarantine', 150003, { state: RS })).phase, 'confirmed');
  const stale = harness(() => [409, { ok: false, error: 'stale_revision', requestId: RID }]);
  const s = await stale.api.run('stopAfk', 150002, { state: RS });
  assert.deepEqual([s.phase, s.code], ['failed', 'stale_revision']);
  assert.equal(stale.calls.length, 1);
  const foreign = harness((path, method) => (method === 'POST'
    ? accepted(150002, 'stop', { commandId: RID, charId: 150002, status: 'QUEUED' }, { resultUrl: 'https://evil.example/x' })
    : [200, { ok: true, state: 'CONFIRMED', charId: 150002, requestId: RID, command: { commandId: RID, charId: 150002, status: 'CONFIRMED' } }]));
  assert.equal((await foreign.api.run('stopAfk', 150002, { state: RS })).phase, 'confirmed');
  assert.equal(foreign.calls[1].path, `/api/admin/characters/150002/rescue-commands/${RID}`);
});

await test('rescue-state: missing route means backend not deployed', async () => {
  const notDeployed = harness(() => [404, { error: 'not_found' }]);
  assert.equal((await notDeployed.api.readState(1)).deployed, false);
  const noChar = harness(() => [404, { ok: false, error: 'character_not_found' }]);
  assert.equal((await noChar.api.readState(1)).deployed, true);
  const live = harness(() => [200, RS_BODY]);
  const r = await live.api.readState(150002);
  assert.equal(r.state.revision, 106);
  assert.equal(live.calls[0].path, '/api/admin/characters/150002/rescue-state');
});

await test('rescue errors are translated and the UI wires scoped confirm → API layer → manual result continuation', () => {
  for (const code of ['stale_revision', 'CONFIG_REVISION_CONFLICT', 'KAFRA_SELECTION_STALE', 'RECOVERY_NATIVE_COMMAND_PENDING', 'CAPABILITY_NOT_NATIVE', 'BACKUP_FAILED', 'invalid_transition', 'confirmation_timeout', 'RESCUE_RESULT_UNKNOWN', 'SUPPLY_REQUIRES_SAFE_STOP', 'farm_activation_settling', 'KAFRA_READBACK_STALE'])
    assert.ok(RESCUE_ERROR_TEXT[code], code);
  assert.equal(rescueErrorText('weird_code'), 'weird_code');
  assert.ok(serverOpsJs.includes("from './server-ops-rescue-api.mjs'"));
  assert.ok(serverOpsJs.includes('async function confirmRescue(charId'));
  assert.ok(serverOpsJs.includes('rescueApi.readState(charId, scope)'));
  assert.ok(serverOpsJs.includes('確定執行'));
  assert.ok(serverOpsJs.includes('救援成功') && serverOpsJs.includes('救援失敗') && serverOpsJs.includes('救援結果確認中'));
  assert.ok(serverOpsJs.includes("['pending', 'timeout', 'unknown'].includes(final.phase)"));
  assert.ok(serverOpsJs.includes('請核對原單，勿重新送出') && serverOpsJs.includes('rescueApi.readResult(actionId, charId, continuation,'));
  assert.ok(serverOpsJs.includes('rescueStateBlocker(a.id, rs)'));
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
