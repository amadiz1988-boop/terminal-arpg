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
  createRescueApi,
  isRescueMockEnabled,
  resolveRescuePath,
  validateRescueFields,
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

const EXISTING_ONLY = (id) => Boolean(RESCUE_ACTIONS[id]?.available);
const ALL = () => true;

await test('rescue decision: plan per status, pending APIs disabled with reason', () => {
  const q = rescueDecision(QUAR, { isAvailable: EXISTING_ONLY });
  assert.equal(q.show, true);
  assert.equal(q.enabled, true);
  assert.equal(q.recommended, 'liftQuarantine');
  assert.deepEqual(q.actions.map((a) => [a.id, a.enabled]), [['liftQuarantine', true]]);
  const qOnline = rescueDecision({ ...QUAR, online: true }, { isAvailable: ALL });
  assert.equal(qOnline.enabled, false);
  assert.match(qOnline.reason, /遊戲中/);
  assert.equal(rescueDecision({ ...QUAR, runtimeState: 'ACTIVE' }, { isAvailable: ALL }).enabled, false);
  const na = rescueDecision(NOT_ACT, { isAvailable: EXISTING_ONLY });
  assert.equal(na.enabled, true);
  assert.equal(na.recommended, 'activateAgent');
  assert.equal(rescueDecision({ ...NOT_ACT, online: true }, { isAvailable: ALL }).enabled, false);
  // SERVICE_FAILED: stop AFK recommended, overweight deposit and supplies offered.
  const svc = rescueDecision(SVC_FAIL, { isAvailable: EXISTING_ONLY });
  assert.deepEqual(svc.actions.map((a) => a.id), ['stopAfk', 'overweightDeposit', 'changeSupplies']);
  assert.equal(svc.show, true);
  assert.equal(svc.enabled, false, 'pending backend APIs are never enabled');
  assert.ok(svc.actions.every((a) => a.reason === RESCUE_API_PENDING_REASON));
  assert.match(svc.reason, /停止掛機/);
  assert.equal(rescueDecision(SVC_FAIL, { isAvailable: ALL }).enabled, true);
  const route = rescueDecision(ch(32, { agentMode: 'ROUTE_FAILED' }), { isAvailable: ALL });
  assert.deepEqual(route.actions.map((a) => a.id), ['setFarmMap', 'stopAfk']);
  for (const c of [STALE_ROW, RECOVERING, ch(33, { agentMode: 'DEAD' })]) {
    const d = rescueDecision(c, { isAvailable: ALL });
    assert.equal(d.show, true);
    assert.equal(d.enabled, false);
    assert.equal(d.actions.length, 0);
    assert.ok(d.reason.length > 0);
  }
  for (const c of [IDLE, FARMING, OFFLINE_SA]) assert.equal(rescueDecision(c, { isAvailable: ALL }).show, false);
  assert.equal(rescueDecision(QUAR, { busy: true, isAvailable: ALL }).enabled, false);
  // Every action in the plan is configured in the API layer.
  for (const ids of Object.values(RESCUE_PLAN)) for (const id of ids) assert.ok(RESCUE_ACTIONS[id], id);
});

await test('rescue API layer: config, existing routes, pending routes never sent, mock is local-only', async () => {
  // Existing routes match the dashboard; pending ones are flagged, not sent.
  assert.equal(RESCUE_ACTIONS.liftQuarantine.available, true);
  assert.equal(RESCUE_ACTIONS.activateAgent.available, true);
  assert.ok(dashboardMjs.includes('quarantine-recovery(?:'));
  assert.ok(dashboardMjs.includes('\\/agent\\/(autonomy|farm)$'));
  for (const id of ['stopAfk', 'setFarmMap', 'changeSupplies', 'overweightDeposit'])
    assert.equal(RESCUE_ACTIONS[id].available, false, `${id} pending spec`);
  assert.equal(resolveRescuePath(RESCUE_ACTIONS.liftQuarantine.path, { charId: 150003 }), '/api/admin/characters/150003/quarantine-recovery');
  assert.throws(() => resolveRescuePath('/x/:charId', {}));
  const calls = [];
  const fetchImpl = async (path, init) => { calls.push({ path, init }); return { ok: true, status: 202, text: async () => '{"ok":true,"commandId":"c1"}' }; };
  const live = createRescueApi({ fetchImpl });
  const sent = await live.submit('liftQuarantine', 150003);
  assert.equal(sent.ok, true);
  assert.equal(calls[0].path, '/api/admin/characters/150003/quarantine-recovery');
  assert.equal(calls[0].init.method, 'POST');
  const pending = await live.submit('stopAfk', 150002);
  assert.equal(pending.ok, false);
  assert.equal(pending.code, 'api_not_available');
  assert.equal(calls.length, 1, 'pending action never hits the network');
  const bad = await live.submit('setFarmMap', 150011, { mapId: 'Bad Map!' });
  assert.equal(bad.code, 'invalid_input');
  assert.equal(validateRescueFields(RESCUE_ACTIONS.changeSupplies, { itemId: '501', quantity: '50' }), null);
  const mock = createRescueApi({ fetchImpl, mock: true });
  assert.equal(mock.isAvailable('stopAfk'), true);
  const mocked = await mock.submit('stopAfk', 150002);
  assert.equal(mocked.ok, true);
  assert.equal(mocked.mock, true);
  assert.equal(calls.length, 1, 'mock never hits the network');
  assert.equal(isRescueMockEnabled({ hostname: '127.0.0.1', search: '?rescue-mock' }), true);
  assert.equal(isRescueMockEnabled({ hostname: 'admin.g8land.com', search: '?rescue-mock' }), false);
  assert.equal(isRescueMockEnabled({ hostname: '127.0.0.1', search: '' }), false);
});

await test('rescue errors are translated and the UI wires confirm → API layer → result', () => {
  assert.match(rescueErrorText('RECOVERY_PRECONDITION_BLOCKED'), /前置條件/);
  assert.match(rescueErrorText('api_not_available'), /尚未提供/);
  assert.equal(rescueErrorText('weird_code'), 'weird_code');
  assert.ok(serverOpsJs.includes("from './server-ops-rescue-api.mjs'"));
  assert.ok(serverOpsJs.includes('function confirmRescue(charId)'));
  assert.ok(serverOpsJs.includes('確定執行'));
  assert.ok(serverOpsJs.includes('救援成功') && serverOpsJs.includes('救援失敗'));
  assert.ok(serverOpsJs.includes("rescueApi.submit('liftQuarantine', charId)"));
  assert.ok(!serverOpsJs.includes('/quarantine-recovery`'), 'rescue paths come only from the API layer');
  assert.ok(serverOpsJs.includes('data-status-chip') && serverOpsJs.includes('id="charSearch"'));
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
