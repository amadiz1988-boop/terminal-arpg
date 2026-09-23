import assert from 'node:assert/strict';
import { buildCanonicalGraph, CANONICAL_EDGE_TYPE as T } from './canonical-route-model.mjs';
import { createRouteRequirementContext } from './canonical-route-requirement-context.mjs';
import { solveCapabilityAwareRoute, createBoundedCanonicalReplan, NAVIGATION_ROUTE_ENGINE_COUNT } from './canonical-route-capability-filter.mjs';
import { classifyExecutionEdge, classifyExecutionFailure, EXECUTION_CLASS as C, canonicalCapabilityKey } from './canonical-route-execution-classification.mjs';

// All observations/proofs here are synthetic inputs, never live evidence.
const context = createRouteRequirementContext({ freshness: 'FRESH', quests: { locked: false }, items: { 602: 1 }, zeny: 5000, savePoint: 'goal' });
const portal = (from, to, source = from + '->' + to, cost = 20) => ({
  from, to, type: T.PORTAL, authority: 'rAthena', source, cost,
  metadata: { x: 1, y: 1, toX: 2, toY: 2, syntax: 'warp' },
});
const proof = {
  authority: 'rAthena', source: 'synthetic:audited-script', noUnsafeSideEffects: true,
  rejectionBeforeEffects: true, failureObservable: true, executor: 'PA',
  interactionEvidence: 'synthetic:bounded-cursor', maxInteractionSteps: 6,
  timeoutMs: 1000, maxAttempts: 2, suppressionTtlMs: 1000, canonicalReplan: true,
  suppressExactEdge: true, dialogueCloseSupported: true, selectorEvidence: 'synthetic:emitted-choice',
  retrySafeAfterSettled: true,
};
const npc = (source = 'npc-a', withProof = true) => ({
  from: 'start', to: 'goal', type: T.NPC_TRANSPORT, authority: 'rAthena', source,
  metadata: { npcName: 'Guide', interactionMode: 'DIALOGUE', ...(withProof ? { runtimeProbe: proof } : {}) },
});
const graph = buildCanonicalGraph({ edges: [
  portal('start', 'mid', 'primary', 10), portal('mid', 'goal', 'primary-end', 10),
  portal('start', 'alt', 'alternate', 20), portal('alt', 'goal', 'alternate-end', 20),
] });
const direct = portal('start', 'goal');
const parent = { kind: 'HUNT', target: 'goal', revision: 7 };
const fresh = (map = 'goal', at = 0) => ({ authority: 'rAthena', freshness: 'FRESH', observedAt: at, currentMap: map, x: 2, y: 2 });
const cases = [];
function check(name, run) { run(); cases.push(name); }
const solveStrict = (graph, source, target, options = {}) => solveCapabilityAwareRoute(graph, source, target, { ...options, executionAdmission: true });
function fixture(options = {}) {
  let at = 0;
  const policy = createBoundedCanonicalReplan({ now: () => at, parentIntent: parent, retryDelayMs: 10, suppressionTtlMs: 100, ...options });
  return { policy, advance: (value) => { at = value; } };
}
function start(policy, edge = direct, ctx = context) {
  const action = policy.beginAttempt({ edge, context: ctx });
  assert.equal(action.status, 'EXECUTE_EDGE');
  return action;
}

check('DIRECT_PORTAL', () => {
  const route = solveStrict(buildCanonicalGraph({ edges: [direct] }), 'start', 'goal', { context });
  assert.equal(route.status, 'FOUND');
  const { policy } = fixture();
  const action = start(policy, route.edges[0]);
  assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh() }).status, 'EDGE_CONFIRMED');
});
check('MULTI_PORTAL', () => {
  const route = solveStrict(graph, 'start', 'goal', { context });
  assert.equal(route.totalCost, 20);
  assert.deepEqual(route.edges.map((edge) => edge.source), ['primary', 'primary-end']);
  const { policy } = fixture();
  for (const edge of route.edges) {
    const action = start(policy, edge);
    assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh(edge.to) }).status, 'EDGE_CONFIRMED');
  }
});
check('LONG_MULTI_MAP', () => {
  const edges = Array.from({ length: 20 }, (_, i) => portal('map' + i, 'map' + (i + 1)));
  const route = solveStrict(buildCanonicalGraph({ edges }), 'map0', 'map20', { context });
  assert.equal(route.edges.length, 20);
  const { policy } = fixture();
  for (const edge of route.edges) {
    const action = start(policy, edge);
    assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh(edge.to) }).status, 'EDGE_CONFIRMED');
  }
});
check('ALREADY_ON_TARGET', () => {
  const route = solveStrict(graph, 'goal', 'goal', { context });
  assert.equal(route.status, 'FOUND'); assert.deepEqual(route.edges, []);
});
check('BROKEN_PORTAL', () => {
  const { policy } = fixture();
  const action = start(policy);
  const response = policy.replan({ graph: buildCanonicalGraph({ edges: [direct] }), source: 'start', target: 'goal', context,
    executionAdmission: true, failure: { actionId: action.actionId, actionSettled: true, reason: 'PORTAL_MISSING' } });
  assert.equal(response.failureCode, 'PORTAL_MISSING');
  assert.equal(response.terminalFailure.code, 'NO_ROUTE_AFTER_REPLAN');
  assert.deepEqual(response.parentIntent, parent);
});
check('TRANSIENT_EDGE_FAILURE', () => {
  const { policy } = fixture();
  const action = start(policy);
  const response = policy.observeFailure({ actionId: action.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' });
  assert.equal(response.status, 'RETRY_SCHEDULED');
  assert.equal(policy.suppressionLedger.size, 0);
  assert.equal(policy.observeFailure({ actionId: action.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' }).status, 'STALE_ACTION');
});
check('EDGE_RETRY', () => {
  const { policy, advance } = fixture();
  const action = start(policy);
  assert.equal(policy.beginAttempt({ edge: direct, context }).status, 'ACTION_ACTIVE');
  policy.observeFailure({ actionId: action.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' });
  assert.equal(policy.beginAttempt({ edge: direct, context }).status, 'RETRY_WAIT');
  advance(9); assert.equal(policy.beginAttempt({ edge: direct, context }).status, 'RETRY_WAIT');
  advance(10); const retried = start(policy);
  assert.equal(policy.observeSuccess({ actionId: retried.actionId, observation: fresh('goal', 10) }).status, 'EDGE_CONFIRMED');
});
check('EDGE_SUPPRESSION', () => {
  const { policy, advance } = fixture();
  policy.observeFailure({ edge: direct, reason: 'PORTAL_MISSING' });
  assert.equal(classifyExecutionEdge(direct, { context, suppressedSources: policy.suppressedSources }).status, 'SUPPRESSED');
  assert.equal(classifyExecutionEdge({ ...direct, to: 'other' }, { context, suppressedSources: policy.suppressedSources }).executionClass, C.KNOWN_EXECUTABLE);
  const entry = [...policy.suppressionLedger.values()][0];
  for (const field of ['edgeKey', 'source', 'capability', 'failureReason', 'attempts', 'suppressedUntil']) assert.ok(entry[field]);
  advance(100); policy.cleanupExpired();
  assert.equal(policy.suppressedSources.size, 0);
});
check('CAPABILITY_SUPPRESSION', () => {
  const service = npc('shared-a');
  const related = { ...npc('shared-b'), to: 'other' };
  const unrelated = { ...npc('independent'), metadata: { ...npc().metadata, npcName: 'OtherGuide' } };
  const { policy, advance } = fixture();
  policy.observeFailure({ edge: service, reason: 'CAPABILITY_UNAVAILABLE', scope: 'CAPABILITY' });
  assert.ok(policy.suppressedCapabilities.has(canonicalCapabilityKey(service)));
  assert.equal(classifyExecutionEdge(related, { context, suppressedCapabilities: policy.suppressedCapabilities }).status, 'SUPPRESSED');
  assert.equal(classifyExecutionEdge(unrelated, { context, suppressedCapabilities: policy.suppressedCapabilities }).executionClass, C.SAFE_RUNTIME_PROBE);
  advance(100); policy.cleanupExpired(); assert.equal(policy.suppressedCapabilities.size, 0);
});
check('ALTERNATE_ROUTE_SELECTION', () => {
  const { policy } = fixture();
  const route = policy.replan({ graph, source: 'start', target: 'goal', context, executionAdmission: true, failure: { edge: graph.edges[0], reason: 'PORTAL_MISSING' } });
  assert.equal(route.route.status, 'FOUND');
  assert.equal(route.route.edges[0].source, 'alternate');
  assert.equal(route.route.totalCost, 40);
});
check('REPLAN_AFTER_FAILURE', () => {
  const { policy } = fixture();
  const response = policy.replan({ graph, source: 'start', target: 'goal', context, executionAdmission: true, failure: { edge: graph.edges[0], reason: 'PORTAL_MISSING' } });
  assert.equal(response.solver, 'canonical-weighted-solver');
  assert.equal(response.route.solver, response.solver);
  assert.equal(response.legacyFallbackInvocations, 0);
  assert.deepEqual(response.parentIntent, parent);
});
check('ARRIVAL_VALIDATION', () => {
  const { policy, advance } = fixture(); advance(10);
  const action = start(policy);
  for (const observation of [fresh('start', 10), { ...fresh('goal', 10), x: 9 }, fresh('goal', 9),
    { ...fresh('goal', 10), authority: 'UI' }, { ...fresh('goal', 10), freshness: 'STALE' }, {}]) {
    assert.equal(policy.observeSuccess({ actionId: action.actionId, observation }).status, 'ARRIVAL_REJECTED');
  }
  assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh('goal', 10) }).status, 'EDGE_CONFIRMED');
  assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh('goal', 10) }).status, 'STALE_ACTION');
});
check('MID_ROUTE_STATE_CHANGE', () => {
  const edge = { ...direct, requirements: { quest: 'gate' } };
  const allowed = createRouteRequirementContext({ freshness: 'FRESH', quests: { gate: true } });
  const locked = createRouteRequirementContext({ freshness: 'FRESH', quests: { gate: false } });
  assert.equal(solveStrict(buildCanonicalGraph({ edges: [edge] }), 'start', 'goal', { context: allowed }).status, 'FOUND');
  const { policy } = fixture();
  const action = policy.beginAttempt({ edge, context: locked });
  assert.equal(action.status, 'EDGE_BLOCKED'); assert.equal(action.failureCode, 'QUEST_LOCKED');
});
check('PA_INTERRUPT', () => {
  const { policy } = fixture();
  const action = start(policy);
  assert.deepEqual(policy.interrupt().parentIntent, parent);
  assert.equal(policy.beginAttempt({ edge: direct, context }).status, 'PA_INTERRUPTED');
  assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh() }).status, 'PA_INTERRUPTED');
  assert.equal(policy.resume().status, 'ACTION_ACTIVE');
});
check('PA_RESUME', () => {
  const { policy } = fixture(); const action = start(policy); policy.interrupt();
  assert.deepEqual(policy.resume({ actionSettled: true }).parentIntent, parent);
  assert.equal(policy.observeSuccess({ actionId: action.actionId, observation: fresh() }).status, 'STALE_ACTION');
  const next = start(policy);
  assert.notEqual(action.actionId, next.actionId);
  assert.equal(policy.observeSuccess({ actionId: next.actionId, observation: fresh() }).status, 'EDGE_CONFIRMED');
});
check('NO_INFINITE_RETRY', () => {
  const { policy, advance } = fixture({ maxAttempts: 2, maxTransientRetries: 1, maxElapsedMs: 150 });
  const deadline = policy.deadline;
  const action = start(policy);
  policy.observeFailure({ actionId: action.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' });
  advance(10); const next = start(policy);
  assert.equal(policy.observeFailure({ actionId: next.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' }).status, 'REPLAN_REQUIRED');
  policy.interrupt(); policy.resume();
  assert.equal(policy.deadline, deadline);
  advance(110); const last = start(policy);
  assert.equal(policy.observeFailure({ actionId: last.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' }).status, 'REPLAN_REQUIRED');
  assert.equal(policy.beginAttempt({ edge: direct, context }).status, 'BOUNDED_REPLAN_EXHAUSTED');
  const timed = fixture({ maxElapsedMs: 5 }); timed.advance(5);
  assert.equal(timed.policy.beginAttempt({ edge: direct, context }).status, 'BOUNDED_REPLAN_EXHAUSTED');
});
check('UNKNOWN_UNSAFE_AND_SAFE_PROBE', () => {
  assert.equal(classifyExecutionEdge(npc('bare', false), { context }).executionClass, C.UNKNOWN_UNSAFE);
  assert.equal(solveStrict(buildCanonicalGraph({ edges: [npc('bare', false)] }), 'start', 'goal', { context }).status, 'UNREACHABLE');
  for (const key of Object.keys(proof)) {
    if (key === 'retrySafeAfterSettled') continue;
    const bad = structuredClone(npc()); delete bad.metadata.runtimeProbe[key];
    assert.equal(classifyExecutionEdge(bad, { context }).executionClass, C.UNKNOWN_UNSAFE, key);
  }
  const unknownRequirement = { ...npc(), requirements: { quest: 'unobserved' } };
  const route = solveStrict(buildCanonicalGraph({ edges: [unknownRequirement] }), 'start', 'goal', { context });
  assert.equal(route.status, 'FOUND');
  assert.equal(route.edges[0].requirements.quest, 'unobserved');
  assert.equal(context.quests.unobserved, undefined);
  assert.equal(classifyExecutionEdge({ ...npc(), requirements: { quest: 'locked' } }, { context }).failureCode, 'QUEST_LOCKED');
  assert.equal(classifyExecutionEdge({ ...npc(), requirements: { allOf: [{ quest: 'unobserved' }, { quest: 'locked' }] } }, { context }).executionClass, C.UNKNOWN_UNSAFE);
});
check('DIALOGUE_CLEANUP_AND_TYPED_FAILURES', () => {
  const { policy } = fixture();
  const action = start(policy, npc());
  assert.equal(policy.observeFailure({ actionId: action.actionId, actionSettled: true, reason: 'NPC_NO_RESPONSE' }).status, 'DIALOGUE_CLEANUP_REQUIRED');
  const response = policy.observeFailure({ actionId: action.actionId, actionSettled: true, dialogueClosed: true, reason: 'NPC_NO_RESPONSE' });
  assert.equal(response.failureCode, 'NPC_NO_RESPONSE');
  for (const code of ['PORTAL_MISSING', 'NPC_NOT_FOUND', 'NPC_NO_RESPONSE', 'DIALOGUE_REJECTED', 'QUEST_LOCKED', 'ZENY_INSUFFICIENT', 'ITEM_MISSING', 'TRANSPORT_TIMEOUT', 'ARRIVAL_MISMATCH', 'CAPABILITY_UNAVAILABLE']) assert.equal(classifyExecutionFailure(code), code);
  assert.equal(classifyExecutionFailure('invented'), 'UNKNOWN_EXECUTION_FAILURE');
});
check('SOURCE_EXPIRY_AND_BOUNDS', () => {
  const { policy, advance } = fixture();
  policy.observeFailure({ edge: direct, reason: 'PORTAL_MISSING', scope: 'SOURCE' });
  advance(50);
  policy.observeFailure({ edge: { ...direct, to: 'other' }, reason: 'PORTAL_MISSING', scope: 'EDGE' });
  advance(100); policy.cleanupExpired();
  assert.equal(policy.suppressedSources.has(direct.source), false);
  assert.equal(policy.suppressedSources.size, 1);
  advance(150); policy.cleanupExpired(); assert.equal(policy.suppressedSources.size, 0);
  const zero = fixture({ maxTransientRetries: 0 });
  const action = start(zero.policy);
  assert.equal(zero.policy.observeFailure({ actionId: action.actionId, actionSettled: true, transient: true, reason: 'arrival_timeout' }).status, 'REPLAN_REQUIRED');
});
assert.equal(NAVIGATION_ROUTE_ENGINE_COUNT, 1);
console.log(JSON.stringify({ STANDARD_NAVIGATION_TESTS: cases.length + '/' + cases.length + ' PASS', cases,
  EVIDENCE_LEVEL: 'SYNTHETIC_COMPONENT_ONLY', OPENKORE_STANDARD_ROUTE_PARITY: 'LIVE_NOT_PROVEN', SECOND_ROUTE_ENGINE: 'NO' }, null, 2));
