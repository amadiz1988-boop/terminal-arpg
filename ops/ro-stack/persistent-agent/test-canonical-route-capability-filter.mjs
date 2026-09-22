import assert from 'node:assert/strict';
import { buildCanonicalGraph, CANONICAL_EDGE_TYPE as T } from './canonical-route-model.mjs';
import { createRouteRequirementContext } from './canonical-route-requirement-context.mjs';
import {
  CAPABILITY_STATUS,
  filterCanonicalEdges,
  solveCapabilityAwareRoute,
  createBoundedCanonicalReplan,
} from './canonical-route-capability-filter.mjs';

const context = createRouteRequirementContext({
  freshness: { overall: 'FRESH', domains: {
    quests: 'FRESH', instances: 'FRESH', events: 'FRESH', scriptConditions: 'FRESH',
    items: 'FRESH', zeny: 'FRESH', savePoint: 'FRESH', npcs: 'FRESH', character: 'FRESH', position: 'FRESH',
  } },
  items: { 602: 1 }, zeny: 5000, savePoint: 'town', npcs: { 'Kafra#town': true },
});
const graph = buildCanonicalGraph({ edges: [
  { from: 'field', to: 'town', type: T.PORTAL, metadata: { x: 1, y: 1, toX: 2, toY: 2 } },
  { from: 'town', to: 'goal', type: T.SCRIPTED_TRANSFER, metadata: { serverCommand: 'warp_to_map' } },
  { from: 'town', to: 'locked', type: T.SCRIPTED_TRANSFER, requirements: { scriptCondition: 'QUEST_OR_JOB_SCRIPT' } },
  { from: 'town', to: 'npc-goal', type: T.NPC_TRANSPORT },
  { from: 'unrelated', to: 'unrelated-goal', type: T.PORTAL, metadata: { x: 1, y: 1, toX: 2, toY: 2 } },
] });

const filtered = filterCanonicalEdges(graph, { context });
assert.equal(filtered.counts[CAPABILITY_STATUS.AVAILABLE], 3);
assert.equal(filtered.counts[CAPABILITY_STATUS.LOCKED_REQUIREMENT], 1);
assert.equal(filtered.counts[CAPABILITY_STATUS.MISSING_EXECUTION_SEAM], 1);
assert.equal(filtered.graph.adjacency.has('unrelated'), true);
const canonicalSuccess = solveCapabilityAwareRoute(graph, 'field', 'goal', { context });
assert.equal(canonicalSuccess.status, 'FOUND');
assert.equal(canonicalSuccess.legacyFallbackInvocations, 0);
const canonicalLocked = solveCapabilityAwareRoute(graph, 'field', 'locked', { context });
assert.equal(canonicalLocked.status, 'UNREACHABLE');
assert.equal(canonicalLocked.legacyFallbackInvocations, 0);
const canonicalMissing = solveCapabilityAwareRoute(graph, 'field', 'npc-goal', { context });
assert.equal(canonicalMissing.status, 'UNREACHABLE');
assert.equal(canonicalMissing.legacyFallbackInvocations, 0);

const replanner = createBoundedCanonicalReplan({ maxAttempts: 2 });
const edge = graph.edges[0];
const first = replanner.replan({ graph, source: 'field', target: 'goal', context, failure: { edge, reason: 'arrival_timeout' } });
assert.equal(first.status, 'REPLAN_REQUIRED');
assert.equal(first.solver, 'canonical-weighted-solver');
assert.equal(first.legacyFallbackInvocations, 0);
assert.equal(first.route.legacyFallbackInvocations, 0);
const second = replanner.replan({ graph, source: 'field', target: 'goal', context, failure: { edge: graph.edges[1], reason: 'command_failure' } });
assert.equal(second.status, 'REPLAN_REQUIRED');
assert.equal(replanner.replan({ graph, source: 'field', target: 'goal', context, failure: { edge: graph.edges[2], reason: 'third_failure' } }).status, 'BOUNDED_REPLAN_EXHAUSTED');
assert.equal(replanner.legacyFallbackInvocations, 0);

console.log('CANONICAL_ROUTE_CAPABILITY_FILTER_AND_REPLAN: 16/16 PASS');
