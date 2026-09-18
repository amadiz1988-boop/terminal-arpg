import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertCanonicalEdenRoutes,
  buildEdenRouteContent,
} from '../../ops/ro-stack/quest-runtime/eden-route-content.mjs';

const contentPath = fileURLToPath(
  new URL(
    '../../ops/ro-stack/persistent-agent/quest-content/eden-26-40-routes.json',
    import.meta.url,
  ),
);

const committed = JSON.parse(await readFile(contentPath, 'utf8'));

function syntheticGraph() {
  const graph = new Map();
  const edge = (map, x, y, to, toX, toY) => {
    if (!graph.has(map)) graph.set(map, []);
    graph.get(map).push({ map, x, y, to, toX, toY, xs: 1, ys: 1 });
  };
  edge('payon', 228, 330, 'pay_arche', 81, 22);
  edge('pay_arche', 36, 131, 'pay_dun00', 21, 183);
  edge('pay_dun00', 21, 186, 'pay_arche', 39, 131);
  edge('pay_arche', 81, 18, 'payon', 228, 326);
  edge('geffen', 26, 119, 'gef_fild07', 40, 19);
  edge('gef_fild07', 40, 19, 'gef_fild13', 380, 56);
  edge('gef_fild13', 380, 56, 'gef_fild09', 225, 25);
  edge('gef_fild09', 225, 25, 'gef_fild10', 251, 368);
  edge('gef_fild10', 136, 331, 'in_orcs01', 122, 171);
  edge('in_orcs01', 108, 86, 'gef_fild10', 223, 203);
  edge('gef_fild10', 251, 371, 'gef_fild09', 23, 56);
  edge('gef_fild09', 23, 56, 'gef_fild13', 41, 373);
  edge('gef_fild13', 41, 373, 'gef_fild07', 339, 187);
  edge('gef_fild07', 339, 187, 'geffen', 29, 119);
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
    expect(committed.segments['40_geffen_to_gef_fild10'].hops).toBe(4);
  });
});
