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
  RESCUE_API,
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

await test('rescue decision: only existing APIs, disabled with reason otherwise', () => {
  const q = rescueDecision(QUAR);
  assert.equal(q.show, true);
  assert.equal(q.enabled, true);
  assert.equal(q.kind, 'quarantine-recovery');
  assert.equal(q.api, RESCUE_API.QUARANTINE_RECOVERY);
  const qOnline = rescueDecision({ ...QUAR, online: true });
  assert.equal(qOnline.enabled, false);
  assert.match(qOnline.reason, /遊戲中/);
  const qPartial = rescueDecision({ ...QUAR, runtimeState: 'ACTIVE' });
  assert.equal(qPartial.enabled, false);
  const na = rescueDecision(NOT_ACT);
  assert.equal(na.enabled, true);
  assert.equal(na.kind, 'autonomy');
  assert.equal(na.api, RESCUE_API.AUTONOMY);
  assert.equal(rescueDecision({ ...NOT_ACT, online: true }).enabled, false);
  for (const failed of [SVC_FAIL, ch(30, { agentMode: 'NPC_FAILED' }), ch(31, { agentMode: 'QUEST_FAILED' })]) {
    const d = rescueDecision(failed);
    assert.equal(d.show, true);
    assert.equal(d.enabled, false);
    assert.ok(d.reason.length > 0);
    assert.equal(d.neededApi, 'POST /api/admin/characters/:charId/agent/stop');
  }
  for (const c of [STALE_ROW, RECOVERING]) {
    const d = rescueDecision(c);
    assert.equal(d.show, true);
    assert.equal(d.enabled, false);
    assert.ok(d.reason.length > 0);
  }
  for (const c of [IDLE, FARMING, OFFLINE_SA]) assert.equal(rescueDecision(c).show, false);
  assert.equal(rescueDecision(QUAR, { busy: true }).enabled, false);
  // Every enabled path is one of the dashboard routes that already exist.
  assert.ok(dashboardMjs.includes('quarantine-recovery(?:'));
  assert.ok(dashboardMjs.includes('\\/agent\\/(autonomy|farm)$'));
});

await test('rescue errors are translated and the UI wires confirm → existing API → result', () => {
  assert.match(rescueErrorText('RECOVERY_PRECONDITION_BLOCKED'), /前置條件/);
  assert.equal(rescueErrorText('weird_code'), 'weird_code');
  assert.ok(serverOpsJs.includes('function confirmRescue(charId)'));
  assert.ok(serverOpsJs.includes('確定要救援'));
  assert.ok(serverOpsJs.includes('救援成功') && serverOpsJs.includes('救援失敗'));
  assert.ok(serverOpsJs.includes('/api/admin/characters/${charId}/quarantine-recovery'));
  assert.ok(serverOpsJs.includes('/api/admin/characters/${charId}/agent/autonomy'));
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
