import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildCanonicalGraph } from './canonical-route-model.mjs';
import {
  buildCanonicalStandardFarmGraph,
  loadCanonicalStandardFarmGraph,
  planCanonicalStandardFarmMapChange,
  STANDARD_FARM_ROUTE_ENGINE,
} from './canonical-standard-farm-route.mjs';

const portal = (from, to, cost, x = 10, y = 20, toX = 30, toY = 40) => ({
  from, to, type: 'PORTAL', cost, authority: 'rAthena',
  source: `npc/re/warps/fields/fixture.txt:${from}:${to}`,
  metadata: { x, y, toX, toY, syntax: 'warp' },
});
const bundle = { graph: buildCanonicalGraph({ edges: [
  portal('start', 'goal', 100), portal('start', 'mid', 20),
  portal('mid', 'goal', 20),
] }), sourceDigest: 'FIXTURE' };
const weighted = planCanonicalStandardFarmMapChange(bundle, 'start', 'goal');
assert.equal(weighted.mode, 'DIRECT');
assert.equal(weighted.routeEngine, STANDARD_FARM_ROUTE_ENGINE);
assert.equal(weighted.routeCost, 40);
assert.equal(weighted.legacyFallbackInvocations, 0);
assert.deepEqual(weighted.steps[0].route.map((step) => step.map), ['start', 'mid', 'goal']);
assert.equal(weighted.steps[1].kind, 'START_FARM');
assert.equal(planCanonicalStandardFarmMapChange(bundle, 'goal', 'goal').mode, 'ALREADY_AT_DESTINATION');
const absent = planCanonicalStandardFarmMapChange(bundle, 'start', 'missing');
assert.equal(absent.mode, 'UNREACHABLE');
assert.equal(absent.reason, 'canonical_route_unavailable');
assert.equal(absent.legacyFallbackInvocations, 0);

const safeLanding = planCanonicalStandardFarmMapChange({
  graph: buildCanonicalGraph({ edges: [portal('pay_arche', 'pay_dun00', 20, 36, 131, 21, 183)] }),
  sourceDigest: 'FIXTURE',
}, 'pay_arche', 'pay_dun00');
assert.deepEqual(safeLanding.steps[0].route.at(-1), { map: 'pay_dun00', x: 73, y: 78 });

const parsed = buildCanonicalStandardFarmGraph([{ path: 'npc/re/warps/fields/fixture.txt',
  text: 'start,10,20,0\twarp\tGate\t1,1,goal,30,40\n' }]);
assert.equal(parsed.edgeCount, 1);
assert.equal(planCanonicalStandardFarmMapChange(parsed, 'start', 'goal').mode, 'DIRECT');
assert.throws(() => buildCanonicalStandardFarmGraph([{ path: '../outside', text: '' }]),
  /CANONICAL_WARP_SOURCE_INVALID/);

if (process.argv[2]) {
  const liveBundle = await loadCanonicalStandardFarmGraph(process.argv[2]);
  const registry = JSON.parse(await readFile(new URL('./standard-farm-map-release-registry.json', import.meta.url), 'utf8'));
  assert.equal(registry.summary.standardFarmMapCount, 136);
  assert.equal(registry.summary.specialTransportHoldCount, 24);
  assert.equal(registry.summary.unsupportedUnknownCount, 161);
  const standard = registry.maps.filter((row) => row.farmSelectionAvailable);
  assert.equal(standard.length, 136);
  assert.ok(standard.every((row) => row.routeClass === 'STANDARD' && row.transportRequirement === 'PORTAL'));
  for (const row of standard) {
    const plan = planCanonicalStandardFarmMapChange(liveBundle, 'prontera', row.map);
    assert.equal(plan.mode, 'DIRECT', row.map);
    assert.ok(plan.steps[0].route.length <= 16, row.map);
    assert.equal(plan.routeEngine, STANDARD_FARM_ROUTE_ENGINE);
    assert.equal(plan.legacyFallbackInvocations, 0);
  }
  assert.equal(registry.maps.filter((row) => row.availabilityReason === 'SPECIAL_TRANSPORT_PENDING' && row.farmSelectionAvailable).length, 0);
  assert.equal(registry.maps.filter((row) => row.routeClass === 'UNKNOWN' && row.farmSelectionAvailable).length, 0);
  console.log(`STANDARD_FARM_WEIGHTED_RUNTIME_GRAPH=PASS 136/136 sources=${liveBundle.sourceFileCount} edges=${liveBundle.edgeCount}`);
}
console.log('CANONICAL_STANDARD_FARM_ROUTE_TEST=PASS');
