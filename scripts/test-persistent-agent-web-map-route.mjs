// Deterministic source-level regression for the W4 SERVER_AGENT Web relocation
// adapter (`ops/ro-stack/persistent-agent/map-route.mjs`).
//
// No browser, no dashboard process, no database and no map server: this test
// freezes the accepted policy with the real rAthena Renewal warp definitions for
// Payon Cave (npc/warps/dungeons/pay_dun.txt), which is exactly the topology the
// accepted W4 runtime acceptance exercised end to end
// (`pay_dun01 -> pay_dun00`, mobile 390x844, hops=1, hubDetour=false).
//
// Assertions frozen here:
//   - same dungeon family + no service need => DIRECT
//   - HUB_DETOUR_USED = NO (no town / Kafra hub is ever touched)
//   - a real supply / service need is the only thing that can choose SERVICE
//   - the browser sends only `mapId`; it holds no route knowledge
//   - there is exactly one navigation route resolver (no duplicate engine)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildRouteSteps,
  buildWarpGraph,
  decideRelocationPolicy,
  findWarpPath,
  parseWarpConfPaths,
  parseWarpScripts,
  planWebRelocation,
} from '../ops/ro-stack/persistent-agent/map-route.mjs';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const [mapRouteSource, dashboardSource, appSource] = await Promise.all([
  readFile(
    join(repoRoot, 'ops', 'ro-stack', 'persistent-agent', 'map-route.mjs'),
    'utf8',
  ),
  readFile(join(repoRoot, 'ops', 'ro-stack', 'dashboard.mjs'), 'utf8'),
  readFile(join(repoRoot, 'ops', 'ro-stack', 'dashboard', 'app.js'), 'utf8'),
]);

// rAthena npc/warps/dungeons/pay_dun.txt (Renewal), the two physical walk warps
// between pay_dun01 and pay_dun00. Verbatim source lines.
const PAY_DUN_WARP_FIXTURE = [
  'pay_dun00,184,33,0\twarp\tpayd01\t2,7,pay_dun01,19,33',
  'pay_dun01,15,33,0\twarp\tpayd01-1\t2,6,pay_dun00,181,33',
].join('\n');

// Town / Kafra hubs that a DIRECT dungeon-floor change must never touch.
const HUBS = [
  'prontera',
  'geffen',
  'payon',
  'morocc',
  'izlude',
  'alberta',
  'comodo',
  'yuno',
  'aldebaran',
];

const checks = [];
function check(label, fn) {
  try {
    fn();
    checks.push({ label, ok: true });
    console.log(`PASS  ${label}`);
  } catch (error) {
    checks.push({ label, ok: false, error: error.message });
    console.log(`FAIL  ${label}: ${error.message}`);
  }
}

function routeMaps(route) {
  return route.flatMap((step) => [step.map, step.portalTo ?? null]).filter(Boolean);
}

function hubDetourUsed(route) {
  return routeMaps(route).some((mapId) => HUBS.includes(mapId));
}

check('the real pay_dun warp fixture parses into two physical walk warps', () => {
  const warps = parseWarpScripts(PAY_DUN_WARP_FIXTURE);
  assert.equal(warps.length, 2);
  assert.ok(
    warps.some(
      (warp) =>
        warp.map === 'pay_dun01' && warp.to === 'pay_dun00' && warp.toX === 181,
    ),
  );
  assert.ok(
    warps.some(
      (warp) =>
        warp.map === 'pay_dun00' && warp.to === 'pay_dun01' && warp.toX === 19,
    ),
  );
});

check('only rAthena warp confs are loaded (no OpenKore portal tables)', () => {
  const confs = parseWarpConfPaths(
    ['// pay_dun', 'npc: npc/warps/dungeons/pay_dun.txt', ''].join('\n'),
  );
  assert.deepEqual(confs, ['npc/warps/dungeons/pay_dun.txt']);
  assert.ok(mapRouteSource.includes("'npc/scripts_warps.conf'"));
  assert.ok(mapRouteSource.includes("'npc/re/scripts_warps.conf'"));
  assert.doesNotMatch(mapRouteSource, /portals\.txt|status\.json|\.cmd\b|openkore[\\/]/i);
});

check('same dungeon family with no service need is DIRECT', () => {
  assert.equal(decideRelocationPolicy({}), 'DIRECT');
  assert.equal(decideRelocationPolicy({ needsService: false }), 'DIRECT');
});

check('pay_dun01 -> pay_dun00 resolves as DIRECT with one physical hop', () => {
  const graph = buildWarpGraph(parseWarpScripts(PAY_DUN_WARP_FIXTURE));
  const path = findWarpPath(graph, 'pay_dun01', 'pay_dun00');
  assert.equal(path.length, 1);
  const plan = planWebRelocation(graph, 'pay_dun01', 'pay_dun00');
  assert.equal(plan.policy, 'DIRECT');
  assert.equal(plan.reason, undefined);
  assert.equal(plan.hops, 1);
  assert.equal(plan.route.length, 2);
  assert.equal(plan.route[0].map, 'pay_dun01');
  assert.equal(plan.route[0].portalTo, 'pay_dun00');
  assert.equal(plan.route[plan.route.length - 1].map, 'pay_dun00');
  assert.equal(plan.route[plan.route.length - 1].x, 181);
  assert.equal(plan.route[plan.route.length - 1].y, 33);
});

check('HUB_DETOUR_USED = NO for pay_dun01 -> pay_dun00', () => {
  const graph = buildWarpGraph(parseWarpScripts(PAY_DUN_WARP_FIXTURE));
  const plan = planWebRelocation(graph, 'pay_dun01', 'pay_dun00');
  assert.equal(hubDetourUsed(plan.route), false, `route=${JSON.stringify(plan.route)}`);
});

check('the reverse floor change is DIRECT as well', () => {
  const graph = buildWarpGraph(parseWarpScripts(PAY_DUN_WARP_FIXTURE));
  const plan = planWebRelocation(graph, 'pay_dun00', 'pay_dun01');
  assert.equal(plan.policy, 'DIRECT');
  assert.equal(plan.hops, 1);
  assert.equal(hubDetourUsed(plan.route), false);
});

check('a real service need is the only path to SERVICE relocation', () => {
  assert.equal(decideRelocationPolicy({ needsService: true }), 'SERVICE');
  const graph = buildWarpGraph(parseWarpScripts(PAY_DUN_WARP_FIXTURE));
  const plan = planWebRelocation(graph, 'pay_dun01', 'pay_dun00', {
    needsService: true,
  });
  assert.equal(plan.policy, 'SERVICE');
  assert.equal(plan.route, null);
  assert.equal(plan.reason, 'service_relocation_required');
});

check('unreachable / degenerate destinations fail closed', () => {
  const graph = buildWarpGraph(parseWarpScripts(PAY_DUN_WARP_FIXTURE));
  assert.deepEqual(planWebRelocation(graph, 'pay_dun01', 'pay_dun01'), {
    policy: 'DIRECT',
    route: null,
    reason: 'already_at_destination',
    hops: 0,
  });
  const invalid = planWebRelocation(graph, 'pay_dun01', 'NOT A MAP');
  assert.equal(invalid.route, null);
  assert.equal(invalid.reason, 'invalid_target_map');
  const noRoute = planWebRelocation(graph, 'pay_dun01', 'prt_fild05');
  assert.equal(noRoute.route, null);
  assert.equal(noRoute.reason, 'no_direct_route');
});

check('route representation stays bounded', () => {
  assert.equal(buildRouteSteps([]), null);
  assert.equal(buildRouteSteps(new Array(16).fill({ map: 'a', x: 1, y: 1, to: 'b' })), null);
});

check('BROWSER_ROUTE_KNOWLEDGE = NO (browser sends only mapId)', () => {
  assert.ok(
    appSource.includes('body: JSON.stringify({ mapId })'),
    'world-map apply must send only mapId',
  );
  assert.equal(appSource.includes('portalTo'), false, 'no waypoint knowledge in the browser');
  assert.equal(appSource.includes('start_navigation'), false, 'browser never emits navigation');
  assert.ok(
    dashboardSource.includes(
      'await queueServerAgentRelocation(account, controllerStatus, body.mapId)',
    ),
    'dashboard resolves the route server-side from the semantic mapId',
  );
});

check('DUPLICATE_NAVIGATION_ENGINE = NO (one route resolver, server-owned)', () => {
  const callSites = dashboardSource.split('planWebRelocation(').length - 1;
  assert.equal(callSites, 1, 'exactly one Web relocation plan call site');
  assert.ok(
    dashboardSource.includes("from './persistent-agent/map-route.mjs'"),
    'dashboard imports the single route resolver',
  );
  // The resolver plans routes only; it never moves characters or runs warps.
  assert.doesNotMatch(mapRouteSource, /unitwalk|pc_setpos|map_addblock|npc_click/);
  assert.doesNotMatch(mapRouteSource, /function\s+(walk|move|execute)/);
  assert.ok(
    mapRouteSource.includes('export function planWebRelocation'),
    'the resolver exposes planning only',
  );
});

const failures = checks.filter((entry) => !entry.ok);
console.log(
  `\nW4 map-route policy: ${checks.length - failures.length}/${checks.length} passed`,
);
if (failures.length) {
  for (const failure of failures) console.log(` - ${failure.label}: ${failure.error}`);
  process.exitCode = 1;
}
