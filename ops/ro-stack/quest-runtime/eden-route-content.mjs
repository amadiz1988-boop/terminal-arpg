// Canonical Eden equipment26 / equipment40 cross-map route content.
//
// Route CONTENT only. Movement authority stays in the rAthena Persistent Agent
// (NAV4); NPC/quest authority stays in the native Eden scripts.
//
// Reuse order (no second navigation graph, no OpenKore at runtime):
//   1. `persistent-agent/map-route.mjs` derives every walk segment from the
//      rAthena-owned warp scripts (`npc/scripts_warps.conf`,
//      `npc/re/scripts_warps.conf` -> `npc/re/warps/**`). Coordinates are
//      computed, never hand-maintained.
//   2. Eden HQ <-> town is an rAthena NPC transport script (Eden Teleport
//      Officer entry; `#eden_out` menu exit), so it is represented as a
//      canonical transport descriptor with file:line provenance. It is not a
//      walk-warp edge and the walk graph correctly reports no route.
//
// Every segment carries provenance; a walk segment whose canonical route cannot
// be derived makes `buildEdenRouteContent` throw rather than emit a guessed
// coordinate.

import {
  buildRouteSteps,
  findWarpPath,
  listWarpCandidates,
} from '../persistent-agent/map-route.mjs';

const WALK_SOURCE =
  'npc/re/warps/** (rAthena) resolved by persistent-agent/map-route.mjs';
const NPC_TRANSPORT_SOURCE =
  'npc/re/quests/eden/eden_common.txt (rAthena NPC transport script)';

// Canonical rAthena NPC transports. Coordinates/identities are read from the
// script, not invented.
const HQ_ENTRY = Object.freeze({
  npcIdentity: 'Eden Teleport Officer#1',
  map: 'prontera',
  x: 124,
  y: 76,
  toMap: 'moc_para01',
  toX: 31,
  toY: 14,
  sourceRef: 'npc/re/quests/eden/eden_common.txt:233,241',
});

const HQ_EXIT_MENU = Object.freeze({
  npcIdentity: '#eden_out',
  map: 'moc_para01',
  x: 30,
  y: 10,
  sourceRef: 'npc/re/quests/eden/eden_common.txt:279-315',
});

const HQ_RETURN_OFFICERS = Object.freeze({
  payon: Object.freeze({
    npcIdentity: 'Eden Teleport Officer#12',
    map: 'payon',
    x: 177,
    y: 111,
    sourceRef: 'npc/re/quests/eden/eden_common.txt:252',
  }),
  geffen: Object.freeze({
    npcIdentity: 'Eden Teleport Officer#3',
    map: 'geffen',
    x: 132,
    y: 66,
    sourceRef: 'npc/re/quests/eden/eden_common.txt:243',
  }),
});

function walkSegment(id, chain, fromMap, toMap) {
  return {
    id,
    chain,
    kind: 'WALK',
    fromMap,
    toMap,
    routeSource: WALK_SOURCE,
    waypointSource: 'rAthena warp script trigger/destination cells',
    whyCanonical:
      'rAthena-owned physical warp definitions; coordinates computed by map-route.mjs',
    openKoreSourceRequiredAtRuntime: false,
  };
}

function transportSegment(id, chain, transport, toMap, toX, toY, menuCase) {
  return {
    id,
    chain,
    kind: 'NPC_TRANSPORT',
    fromMap: transport.map,
    toMap,
    routeSource: NPC_TRANSPORT_SOURCE,
    portalOrTransportIdentity: transport.npcIdentity,
    waypointSource: 'rAthena NPC transport script warp target',
    transport: {
      npcIdentity: transport.npcIdentity,
      map: transport.map,
      x: transport.x,
      y: transport.y,
      ...(menuCase ? { menuCase } : {}),
      toMap,
      toX,
      toY,
      sourceRef: transport.sourceRef,
    },
    whyCanonical:
      'native Eden script owns the warp and the menu; content only records the canonical target',
    openKoreSourceRequiredAtRuntime: false,
  };
}

// Eden equipment26 = Skeleton/Poporing in Payon Cave (pay_dun00), field mentor
// Eden Member Karl#para05 (pay_arche 41,136).
// Eden equipment40 = Orc Baby/Warrior/Lady in Orc Village (gef_fild10), field
// mentor Eden Member Hooksha (in_orcs01 38,175).
export const EDEN_ROUTE_SEGMENTS = Object.freeze([
  ['26_enter_hq', 'EDEN_26', 'TRANSPORT', HQ_ENTRY, 'moc_para01', 31, 14, null],
  ['26_hq_to_payon', 'EDEN_26', 'TRANSPORT', HQ_EXIT_MENU, 'payon', 161, 58, 12],
  ['26_payon_to_pay_arche', 'EDEN_26', 'WALK', null, 'pay_arche'],
  ['26_pay_arche_to_pay_dun00', 'EDEN_26', 'WALK', null, 'pay_dun00'],
  ['26_pay_dun00_to_pay_arche', 'EDEN_26', 'WALK', null, 'pay_arche'],
  ['26_pay_arche_to_payon', 'EDEN_26', 'WALK', null, 'payon'],
  ['26_return_hq', 'EDEN_26', 'TRANSPORT', HQ_RETURN_OFFICERS.payon, 'moc_para01', 31, 14, null],
  ['40_hq_to_geffen', 'EDEN_40', 'TRANSPORT', HQ_EXIT_MENU, 'geffen', 120, 39, 3],
  ['40_geffen_to_gef_fild10', 'EDEN_40', 'WALK', null, 'gef_fild10'],
  ['40_gef_fild10_to_in_orcs01', 'EDEN_40', 'WALK', null, 'in_orcs01'],
  ['40_in_orcs01_to_gef_fild10', 'EDEN_40', 'WALK', null, 'gef_fild10'],
  ['40_gef_fild10_to_geffen', 'EDEN_40', 'WALK', null, 'geffen'],
  ['40_return_hq', 'EDEN_40', 'TRANSPORT', HQ_RETURN_OFFICERS.geffen, 'moc_para01', 31, 14, null],
]);

const WALK_FROM = Object.freeze({
  '26_payon_to_pay_arche': 'payon',
  '26_pay_arche_to_pay_dun00': 'pay_arche',
  '26_pay_dun00_to_pay_arche': 'pay_dun00',
  '26_pay_arche_to_payon': 'pay_arche',
  '40_geffen_to_gef_fild10': 'geffen',
  '40_gef_fild10_to_in_orcs01': 'gef_fild10',
  '40_in_orcs01_to_gef_fild10': 'in_orcs01',
  '40_gef_fild10_to_geffen': 'gef_fild10',
});

export function buildEdenRouteContent(graph) {
  const segments = {};
  for (const [id, chain, kind, transport, toMap, toX, toY, menuCase] of EDEN_ROUTE_SEGMENTS) {
    if (kind === 'WALK') {
      const fromMap = WALK_FROM[id];
      if (!fromMap) throw new Error(`EDEN_ROUTE_NO_FROM_MAP:${id}`);
      const path = findWarpPath(graph, fromMap, toMap);
      if (!path || path.length === 0)
        throw new Error(`EDEN_ROUTE_NOT_DERIVABLE:${id}:${fromMap}->${toMap}`);
      const route = buildRouteSteps(path);
      if (!route) throw new Error(`EDEN_ROUTE_UNREPRESENTABLE:${id}`);
      // Worst redundant-warp ambiguity across the segment's portal hops. The
      // Persistent Agent re-evaluates this per hop at runtime with native path
      // search; this value is provenance for the authored content.
      const candidateCount = route.reduce(
        (max, routeStep) =>
          routeStep.portalTo
            ? Math.max(
                max,
                listWarpCandidates(graph, routeStep.map, routeStep.portalTo).length,
              )
            : max,
        0,
      );
      segments[id] = {
        ...walkSegment(id, chain, fromMap, toMap),
        hops: path.length,
        candidateCount,
        route,
      };
    } else {
      segments[id] = transportSegment(id, chain, transport, toMap, toX, toY, menuCase);
    }
  }
  return {
    contentId: 'eden_26_40_routes_v1',
    authority:
      'rAthena warp scripts + rAthena Eden NPC transport scripts; no OpenKore at runtime',
    openKoreSourceRequiredAtRuntime: false,
    segments,
  };
}

export function assertCanonicalEdenRoutes(content) {
  for (const [id, segment] of Object.entries(content.segments)) {
    if (!segment.routeSource || !segment.whyCanonical)
      throw new Error(`EDEN_ROUTE_PROVENANCE_MISSING:${id}`);
    if (segment.openKoreSourceRequiredAtRuntime !== false)
      throw new Error(`EDEN_ROUTE_OPENKORE_RUNTIME:${id}`);
    if (segment.kind === 'WALK') {
      if (!Array.isArray(segment.route) || segment.route.length === 0)
        throw new Error(`EDEN_ROUTE_EMPTY:${id}`);
      const last = segment.route[segment.route.length - 1];
      if (segment.route.some((step) => !Number.isSafeInteger(step.x) || !Number.isSafeInteger(step.y)))
        throw new Error(`EDEN_ROUTE_NON_INTEGER:${id}`);
      if (last.map !== segment.toMap) throw new Error(`EDEN_ROUTE_TERMINUS:${id}`);
    } else if (segment.kind === 'NPC_TRANSPORT') {
      if (!segment.transport || !segment.portalOrTransportIdentity)
        throw new Error(`EDEN_ROUTE_TRANSPORT_PROVENANCE:${id}`);
    } else {
      throw new Error(`EDEN_ROUTE_UNKNOWN_KIND:${id}`);
    }
  }
  return true;
}

export const EDEN_HQ_TRANSPORT_SOURCES = Object.freeze({
  entry: HQ_ENTRY.sourceRef,
  exitMenu: HQ_EXIT_MENU.sourceRef,
  returnOfficers: Object.freeze({
    payon: HQ_RETURN_OFFICERS.payon.sourceRef,
    geffen: HQ_RETURN_OFFICERS.geffen.sourceRef,
  }),
});

// Deterministic generator: reads the canonical rAthena warp scripts under
// `<runtimeRoot>` and writes the route content JSON. Run from the Web stack:
//   node ops/ro-stack/quest-runtime/eden-route-content.mjs <runtimeRoot> <outPath>
if (process.argv[1] && process.argv[1].endsWith('eden-route-content.mjs')) {
  const [runtimeRoot, outPath] = process.argv.slice(2);
  if (!runtimeRoot || !outPath) {
    console.error('usage: eden-route-content.mjs <runtimeRoot> <outPath>');
    process.exit(2);
  }
  const { writeFile } = await import('node:fs/promises');
  const { loadWarpGraph } = await import('../persistent-agent/map-route.mjs');
  const graph = await loadWarpGraph(runtimeRoot);
  const content = buildEdenRouteContent(graph);
  assertCanonicalEdenRoutes(content);
  await writeFile(outPath, JSON.stringify(content, null, 2) + '\n', 'utf8');
  console.log(`EDEN_ROUTE_CONTENT_WRITTEN ${outPath} segments=${Object.keys(content.segments).length}`);
}

