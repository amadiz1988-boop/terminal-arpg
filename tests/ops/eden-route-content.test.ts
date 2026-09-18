import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertCanonicalEdenRoutes,
  buildEdenRouteContent,
} from '../../ops/ro-stack/quest-runtime/eden-route-content.mjs';
import { listWarpCandidates } from '../../ops/ro-stack/persistent-agent/map-route.mjs';

const contentPath = fileURLToPath(
  new URL(
    '../../ops/ro-stack/persistent-agent/quest-content/eden-26-40-routes.json',
    import.meta.url,
  ),
);

const committed = JSON.parse(await readFile(contentPath, 'utf8'));

function syntheticGraph() {
  const graph = new Map();
  const edge = (map, x, y, to, toX, toY, name = '') => {
    if (!graph.has(map)) graph.set(map, []);
    graph.get(map).push({ map, x, y, name, to, toX, toY, xs: 1, ys: 1 });
  };
  edge('payon', 228, 330, 'pay_arche', 81, 22, 'payon_arche');
  edge('pay_arche', 36, 131, 'pay_dun00', 21, 183, 'arche_dun');
  edge('pay_dun00', 21, 186, 'pay_arche', 39, 131, 'dun_arche');
  edge('pay_arche', 81, 18, 'payon', 228, 326, 'arche_payon');
  edge('geffen', 26, 119, 'gef_fild07', 40, 19, 'gef_07');
  edge('gef_fild07', 40, 19, 'gef_fild13', 380, 56, 'gef_13');
  edge('gef_fild13', 380, 56, 'gef_fild09', 225, 25, 'gef_09');
  edge('gef_fild09', 225, 25, 'gef_fild10', 251, 368, 'gef_10');
  // Two canonical warps to the same destination map (redundant pair).
  edge('gef_fild10', 136, 331, 'in_orcs01', 122, 171, 'gef018');
  edge('gef_fild10', 138, 284, 'in_orcs01', 29, 114, 'gef019');
  edge('in_orcs01', 108, 86, 'gef_fild10', 223, 203, 'orc001');
  edge('gef_fild10', 251, 371, 'gef_fild09', 23, 56, 'gef_09b');
  edge('gef_fild09', 23, 56, 'gef_fild13', 41, 373, 'gef_13b');
  edge('gef_fild13', 41, 373, 'gef_fild07', 339, 187, 'gef_07b');
  edge('gef_fild07', 339, 187, 'geffen', 29, 119, 'geffen_b');
  return graph;
}

describe('Eden 26/40 canonical route content', () => {
  it('derives walk routes and records HQ NPC transports with provenance', () => {
    const content = buildEdenRouteContent(syntheticGraph());
    expect(content.openKoreSourceRequiredAtRuntime).toBe(false);
    expect(assertCanonicalEdenRoutes(content)).toBe(true);
    expect(content.segments['26_pay_arche_to_pay_dun00'].kind).toBe('WALK');
    expect(content.segments['26_pay_arche_to_pay_dun00'].route.at(-1).map).toBe('pay_dun00');
    expect(content.segments['26_hq_to_payon'].kind).toBe('NPC_TRANSPORT');
    expect(content.segments['26_hq_to_payon'].portalOrTransportIdentity).toBe('#eden_out');
    expect(content.segments['26_hq_to_payon'].transport.menuCase).toBe(12);
    expect(content.segments['40_return_hq'].portalOrTransportIdentity).toBe(
      'Eden Teleport Officer#3',
    );
  });

  it('never guesses a walk route that the canonical graph cannot derive', () => {
    expect(() => buildEdenRouteContent(new Map())).toThrow(
      'EDEN_ROUTE_NOT_DERIVABLE',
    );
  });

  it('enumerates every canonical candidate for a redundant pair in stable order', () => {
    const graph = syntheticGraph();
    expect(listWarpCandidates(graph, 'payon', 'pay_arche')).toHaveLength(1);
    expect(
      listWarpCandidates(graph, 'gef_fild10', 'in_orcs01').map((c) => c.name),
    ).toEqual(['gef018', 'gef019']);
    expect(listWarpCandidates(graph, 'nowhere', 'payon')).toEqual([]);
  });

  it('records the canonical candidate count per walk segment', () => {
    const content = buildEdenRouteContent(syntheticGraph());
    expect(content.segments['26_payon_to_pay_arche'].candidateCount).toBe(1);
    expect(content.segments['40_gef_fild10_to_in_orcs01'].candidateCount).toBe(2);
  });

  it('rejects a segment without provenance or with an OpenKore runtime dependency', () => {
    const content = buildEdenRouteContent(syntheticGraph());
    const missing = structuredClone(content);
    delete missing.segments['26_payon_to_pay_arche'].routeSource;
    expect(() => assertCanonicalEdenRoutes(missing)).toThrow(
      'EDEN_ROUTE_PROVENANCE_MISSING',
    );
    const openKore = structuredClone(content);
    openKore.segments['26_payon_to_pay_arche'].openKoreSourceRequiredAtRuntime = true;
    expect(() => assertCanonicalEdenRoutes(openKore)).toThrow(
      'EDEN_ROUTE_OPENKORE_RUNTIME',
    );
  });

  it('ships the committed content with all segments and provenance', () => {
    expect(committed.contentId).toBe('eden_26_40_routes_v1');
    expect(assertCanonicalEdenRoutes(committed)).toBe(true);
    expect(Object.keys(committed.segments).length).toBe(13);
    expect(committed.segments['40_gef_fild10_to_in_orcs01'].route).toHaveLength(2);
    expect(committed.segments['40_gef_fild10_to_in_orcs01'].candidateCount).toBeGreaterThan(1);
    expect(committed.segments['26_payon_to_pay_arche'].candidateCount).toBe(1);
    expect(committed.segments['40_geffen_to_gef_fild10'].hops).toBe(4);
  });
});
