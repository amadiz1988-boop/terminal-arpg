// The historical G8L-89 30-step route is a regression profile, not the full graph.
// Map IDs here preserve the recorded route; the graph still decides eligibility.
export const G8L89_TELEPORT_SMOKE_30 = Object.freeze([
  ['prontera', 'prt_fild08'],
  ['prt_fild08', 'prt_fild01'],
  ['prt_fild01', 'prt_fild01'],
  ['prt_fild01', 'prt_maze01'],
  ['prt_maze01', 'xmas_dun01'],
  ['xmas_dun01', 'gef_fild00'],
  ['gef_fild00', 'izlude'],
  ['izlude', 'geffen'],
  ['geffen', 'geffen'],
  ['geffen', 'prt_maze01'],
  ['prt_maze01', 'prontera'],
  ['prontera', 'service:KAFRA'],
  ['service:KAFRA', 'prt_fild08'],
  ['prt_fild08', 'prt_fild06', 'cooldown-reject'],
  ['prt_fild08', 'service:KAFRA'],
  ['service:KAFRA', 'payon'],
  ['payon', 'pay_fild01'],
  ['pay_fild01', 'prt_maze01'],
  ['prt_maze01', 'service:KAFRA'],
  ['service:KAFRA', 'prt_maze01'],
  ['prt_maze01', 'service:MERCHANT'],
  ['service:MERCHANT', 'service:REFINE'],
  ['service:REFINE', 'service:KAFRA'],
  ['service:KAFRA', 'prt_maze01'],
  ['prt_maze01', 'prt_maze01', 'use-fly-wing'],
  ['prt_maze01', 'service:REFINE'],
  ['service:REFINE', 'prt_fild08'],
  ['prt_fild08', 'prt_fild08', 'use-fly-wing'],
  ['prt_fild08', 'service:MERCHANT'],
  ['service:MERCHANT', 'prontera'],
]);

export function selectSmoke30(graph) {
  const byId = new Map(graph.edges.map((edge) => [edge.caseId, edge]));
  return G8L89_TELEPORT_SMOKE_30.map(([source, destination, override], index) => {
    const edge = byId.get(`${source}>${destination}`);
    const caseId = `G8L89_SMOKE_${String(index + 1).padStart(2, '0')}`;
    if (!edge) return { caseId, sourceMap: source, destinationMap: destination,
      action: null, expected: 'NOT_RUN', reason: 'DESTINATION_NOT_IN_CATALOG' };
    if (override === 'use-fly-wing') return { ...edge, caseId, action: override,
      expected: 'CONFIRMED', reason: null, expectedFee: 0 };
    if (override === 'cooldown-reject') return { ...edge, caseId, action: edge.action,
      expected: 'EXPECTED_REJECT', reason: 'WORLD_MAP_TELEPORT_COOLDOWN' };
    return { ...edge, caseId };
  });
}

export function selectWingCases(graph) {
  const sources = ['FIELD', 'DUNGEON'].map((mapClass) => graph.inventory
    .filter((row) => row.allowed && row.mapClass === mapClass)
    .sort((a, b) => a.requiredLevel - b.requiredLevel || a.mapId.localeCompare(b.mapId))[0])
    .filter(Boolean);
  return sources.flatMap((source) => [601, 602].map((itemId) => ({
    caseId: `WING_${itemId}_${source.mapId}`,
    sourceMap: source.mapId, sourceClass: source.mapClass,
    destinationMap: itemId === 601 ? source.mapId : '@authoritative-savepoint',
    destinationClass: itemId === 601 ? source.mapClass : 'TOWN',
    action: itemId === 601 ? 'use-fly-wing' : 'use-butterfly-wing',
    expected: 'CONFIRMED', reason: null, expectedFee: 0,
    expectedCooldownSeconds: 0,
  })));
}

export function selectUnknownMapCases(graph) {
  const unknown = 'g8l_invalid_teleport_test';
  if (graph.inventory.some((row) => row.mapId === unknown))
    throw new Error('INVALID_DESTINATION_SENTINEL_COLLISION');
  const classes = new Set();
  return graph.inventory.filter((row) => {
    if (!row.allowed || classes.has(row.mapClass)) return false;
    classes.add(row.mapClass);
    return true;
  }).map((source) => ({
    caseId: `INVALID:${source.mapId}>${unknown}`,
    sourceMap: source.mapId, sourceClass: source.mapClass,
    sourceMode: 'PERSISTENT_IDLE', destinationMap: unknown,
    destinationClass: 'OTHER', action: 'world-map-teleport',
    expected: 'EXPECTED_REJECT', reason: 'WORLD_MAP_DESTINATION_UNAVAILABLE',
    expectedFee: null, expectedCooldownSeconds: 0,
  }));
}
