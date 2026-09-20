import assert from 'node:assert/strict';
import {
  buildDiagnosticReport,
  classifyStatus,
  DIAGNOSTIC_STATUSES,
  FUNCTION_REGISTRY,
  redactDiagnostic,
  registryUsesExistingLabels,
} from '../web-diagnostic.mjs';

const requiredFunctions = [
  'CHARACTER_ENTRY', 'INVENTORY_LOAD', 'QUEST_OPEN', 'START_FARM', 'STOP_FARM',
  'CHANGE_FARM_MAP', 'USE_FLY_WING', 'USE_BUTTERFLY_WING', 'SUPPLY_RETURN',
  'COMBAT_TARGET', 'COMBAT_ATTACK', 'COMBAT_HIT', 'COMBAT_KILL', 'LOOT',
  'COMBAT_LOG', 'FARM_STATS', 'WORLD_MAP',
];
assert.deepEqual(FUNCTION_REGISTRY.map((entry) => entry.functionKey), requiredFunctions);
assert.equal(new Set(FUNCTION_REGISTRY.map((entry) => entry.functionKey)).size, requiredFunctions.length);
assert.equal(registryUsesExistingLabels(), true);
assert.deepEqual(DIAGNOSTIC_STATUSES, ['PASS', 'FAIL', 'PARTIAL', 'DEGRADED', 'BLOCKED', 'NO_EVIDENCE', 'STALE_EVIDENCE', 'NOT_SUPPORTED']);

assert.equal(classifyStatus(), 'NO_EVIDENCE');
assert.equal(classifyStatus({ success: true, ageMs: 1 }), 'PASS');
assert.equal(classifyStatus({ success: true, ageMs: 20, stalenessWindowMs: 10 }), 'STALE_EVIDENCE');
assert.equal(classifyStatus({ failure: { errorCode: 'x' } }), 'FAIL');
assert.equal(classifyStatus({ partial: true }), 'PARTIAL');
assert.equal(classifyStatus({ blocked: true }), 'BLOCKED');
assert.equal(classifyStatus({ notSupported: true }), 'NOT_SUPPORTED');
assert.equal(classifyStatus({ performanceStatus: 'DEGRADED' }), 'DEGRADED');

const redacted = redactDiagnostic({ password: 'one', nested: { authorization: 'two', safe: 'visible' }, sessionToken: 'three' });
assert.equal(redacted.password, '[REDACTED]');
assert.equal(redacted.nested.authorization, '[REDACTED]');
assert.equal(redacted.sessionToken, '[REDACTED]');
assert.equal(redacted.nested.safe, 'visible');

const report = buildDiagnosticReport({
  generatedAt: Date.UTC(2026, 8, 20, 0, 0, 0),
  telemetry: { actions: [] },
  recentFailures: [{
    charId: 150075,
    characterName: '蕭美琴',
    functionKey: 'START_FARM',
    action: 'start_farm',
    httpStatus: 409,
    errorCode: 'supply_route_unavailable',
    failureLayer: 'CONTROLLER',
    firstBrokenTransition: 'Dashboard queueCanaryAutomation → queueOwnershipCommand supply route precheck',
    evidenceSource: 'accepted authoritative task evidence',
    commandStatus: 'NOT_CREATED',
    controllerCommandCreated: false,
    nativeReceived: false,
  }],
  runtimeHealth: {
    services: ['Dashboard', 'DB', 'Login', 'Char', 'Map'].map((name, index) => ({ name, health: 'HEALTHY', pid: 100 + index, listenerCount: 1 })),
    openKoreCount: 0,
  },
  performance: { status: 'NO_EVIDENCE', webExperience: { status: 'NO_EVIDENCE' }, eventLoopP95: 3 },
  dbPool: { status: 'HEALTHY', active: 1, idle: 3, waiting: 0, limit: 4 },
  routeDiagnostics: [
    { sourceMap: 'moc_pryd01', targetMap: 'mjolnir_07', farmEligible: true, relocationSupported: false, routeFound: false, reason: 'NO_DIRECT_ROUTE' },
    { sourceMap: 'moc_pryd01', targetMap: 'pay_fild04', farmEligible: true, relocationSupported: false, routeFound: false, reason: 'NO_DIRECT_ROUTE' },
  ],
  dataQuality: { characterCount: 1, liveCount: 1, staleCount: 0, offlineCount: 0, unknownCount: 0, quarantinedCount: 0 },
  knownGaps: [{ code: 'TRACE_PROPAGATION_GAP', description: 'Trace 尚未完整接入' }],
  traceAdapterStatus: 'NOT_AVAILABLE',
  productionVersion: { acceptedDashboardCheckpoint: '68e7ce3badafb35c779f5168cff9c77ab718d815', nativeCandidateCommit: '5cfdca2c0e09005546b2e9a0cb7a14284f637e12', nativeCandidateDeployed: false, databasePassword: 'must-hide' },
});

const startFarm = report.functionMatrix.find((entry) => entry.functionKey === 'START_FARM');
assert.equal(startFarm.status, 'FAIL');
assert.equal(startFarm.character.name, '蕭美琴');
assert.equal(startFarm.character.charId, 150075);
assert.equal(startFarm.errorCode, 'supply_route_unavailable');
assert.equal(startFarm.failureLayer, 'CONTROLLER');
assert.equal(startFarm.firstBrokenTransition, 'Dashboard queueCanaryAutomation → queueOwnershipCommand supply route precheck');
assert.equal(startFarm.commandStatus, 'NOT_CREATED');
assert.equal(startFarm.controllerCommandCreated, false);
assert.equal(startFarm.nativeReceived, false);
assert.equal(report.recentErrors.at(-1).controllerCommandCreated, false);
assert.equal(report.recentErrors.at(-1).nativeReceived, false);
assert.equal(report.overall.status, 'FAIL');
assert.equal(report.readOnly, true);
assert.equal(report.runtimeHealth.openKoreCount, 0);
assert.equal(report.actionTraceSummary.message, 'Trace 尚未完整接入');
assert.equal(report.routeDiagnostic.length, 2);
assert.ok(report.routeDiagnostic.every((route) => route.farmEligible === true && route.routeFound === false && route.reason === 'NO_DIRECT_ROUTE'));
assert.equal(report.versionProvenance.databasePassword, '[REDACTED]');
assert.ok(report.markdown.includes('START_FARM'));
assert.ok(report.markdown.includes('supply_route_unavailable'));
assert.ok(report.markdown.includes('moc_pryd01 → mjolnir_07'));
assert.ok(report.markdown.length <= 40_000);
assert.equal(report.functionMatrix.filter((entry) => entry.status === 'PASS').length, 0, 'HTTP or service health must not manufacture function PASS');

console.log(`web diagnostic tests passed (${requiredFunctions.length} functions, ${report.functionMatrix.length} matrix rows)`);
