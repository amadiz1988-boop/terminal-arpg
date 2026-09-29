// G8L89_TELEPORT_SMOKE_30: the historical 30-step regression route. It is a
// smoke profile only; the full graph still decides every legal edge.
const T = (map) => `town:${map}`;
const S = (kind) => `service:${kind}`;
export const G8L89_TELEPORT_SMOKE_30 = Object.freeze([
  [T('prontera'), 'prt_fild08'], ['prt_fild08', 'prt_fild01'], ['prt_fild01', 'prt_fild01'],
  ['prt_fild01', 'prt_maze01'], ['prt_maze01', 'xmas_dun01'], ['xmas_dun01', 'gef_fild00'],
  ['gef_fild00', T('izlude')], [T('izlude'), T('geffen')], [T('geffen'), T('geffen')],
  [T('geffen'), 'prt_maze01'], ['prt_maze01', T('prontera')], [T('prontera'), S('KAFRA')],
  [S('KAFRA'), 'prt_fild08'], ['prt_fild08', 'prt_fild06', 'cooldown-reject'],
  ['prt_fild08', S('KAFRA')], [S('KAFRA'), T('payon')], [T('payon'), 'pay_fild01'],
  ['pay_fild01', 'prt_maze01'], ['prt_maze01', S('KAFRA')], [S('KAFRA'), 'prt_maze01'],
  ['prt_maze01', S('MERCHANT')], [S('MERCHANT'), S('REFINE')], [S('REFINE'), S('KAFRA')],
  [S('KAFRA'), 'prt_maze01'], ['prt_maze01', 'prt_maze01', 'use-fly-wing'],
  ['prt_maze01', S('REFINE')], [S('REFINE'), 'prt_fild08'],
  ['prt_fild08', 'prt_fild08', 'use-fly-wing'], ['prt_fild08', S('MERCHANT')], [S('MERCHANT'), T('prontera')],
]);

function wingEdge(source, itemId, caseId) {
  return { caseId, sourceKey: source.key, sourceMap: source.mapId, sourceKind: source.kind,
    sourceClass: source.mapClass, destinationKey: itemId === 601 ? source.key : '@savePoint',
    destinationMap: itemId === 601 ? source.mapId : '@savePoint', destinationKind: 'wing',
    destinationClass: itemId === 601 ? source.mapClass : 'TOWN', sourceMode: 'PERSISTENT_IDLE',
    action: itemId === 601 ? 'use-fly-wing' : 'use-butterfly-wing', expected: 'CONFIRMED',
    reason: null, expectedFee: 0, expectedCooldownSeconds: 0, animation: 'NONE' };
}

export function selectSmoke30(graph) {
  const byId = new Map(graph.edges.map((edge) => [edge.caseId, edge]));
  const inventory = new Map(graph.inventory.map((row) => [row.key, row]));
  return G8L89_TELEPORT_SMOKE_30.map(([source, destination, override], index) => {
    const caseId = `G8L89_SMOKE_${String(index + 1).padStart(2, '0')}`;
    if (override === 'use-fly-wing')
      return inventory.has(source) ? wingEdge(inventory.get(source), 601, caseId)
        : { caseId, sourceKey: source, destinationKey: destination, action: null,
          expected: 'NOT_RUN', reason: 'SOURCE_NOT_IN_WEB_LIST' };
    const edge = byId.get(`${source}>${destination}`);
    if (!edge) return { caseId, sourceKey: source, destinationKey: destination, action: null,
      expected: 'NOT_RUN', reason: 'EDGE_NOT_IN_WEB_LIST' };
    if (override === 'cooldown-reject')
      return { ...edge, caseId, expected: 'EXPECTED_REJECT', reason: 'WORLD_MAP_TELEPORT_COOLDOWN',
        requiresActiveCooldown: true };
    return { ...edge, caseId };
  });
}

export function selectWingCases(graph) {
  const sources = ['TOWN', 'FIELD', 'DUNGEON'].map((mapClass) => graph.inventory
    .filter((row) => row.allowed && row.mapClass === mapClass)
    .sort((a, b) => (a.requiredLevel ?? 0) - (b.requiredLevel ?? 0) || a.key.localeCompare(b.key))[0])
    .filter(Boolean);
  return sources.flatMap((source) => [601, 602].map((itemId) =>
    wingEdge(source, itemId, `WING_${itemId}_${source.key}`)));
}

export function selectUnknownMapCases(graph) {
  const unknown = 'g8l_invalid_teleport_test';
  if (graph.inventory.some((row) => row.mapId === unknown))
    throw new Error('INVALID_DESTINATION_SENTINEL_COLLISION');
  const seen = new Set();
  return graph.inventory.filter((row) => {
    if (!row.allowed || seen.has(row.mapClass)) return false;
    seen.add(row.mapClass);
    return true;
  }).map((source) => ({ caseId: `INVALID:${source.key}>${unknown}`, sourceKey: source.key,
    sourceMap: source.kind === 'service' || source.kind === 'hub' ? 'g8l_hub' : source.mapId,
    sourceKind: source.kind, sourceClass: source.mapClass, sourceMode: 'PERSISTENT_IDLE',
    destinationKey: unknown, destinationMap: unknown, destinationKind: 'town', destinationClass: 'OTHER',
    action: 'world-map-teleport', expected: 'EXPECTED_REJECT', reason: 'WORLD_MAP_DESTINATION_UNAVAILABLE',
    expectedFee: null, expectedCooldownSeconds: 0, animation: 'NONE' }));
}
