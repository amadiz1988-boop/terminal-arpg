import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { farmTeleportCost, worldMapTeleportDecision } from '../../../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';
import { loadWorldMapTestCatalog } from '../world-map-test-catalog.mjs';

export const TELEPORT_TOOL_VERSION = 'TELEPORT_VALIDATION_SYSTEM_V1';
export const SERVICE_KINDS = Object.freeze(['MERCHANT', 'REFINE', 'KAFRA']);
export const MAP_CLASSES = Object.freeze(['TOWN', 'FIELD', 'DUNGEON', 'HUB', 'SERVICE', 'OTHER']);

function classFromEvidence(row, summary, source) {
  if (row.map === 'g8l_hub') return 'HUB';
  if (row.kind === 'town' || summary?.category === 'TOWN') return 'TOWN';
  const category = String(source?.category ?? summary?.category ?? '');
  if (category === 'NORMAL_DUNGEON') return 'DUNGEON';
  if (category === 'NORMAL_FIELD') return 'FIELD';
  const paths = [...(source?.monsters ?? []), ...(summary?.monsters ?? [])]
    .flatMap((monster) => monster.sourceFiles ?? []);
  const dungeon = paths.some((path) => /\/mobs\/dungeons\//.test(path));
  const field = paths.some((path) => /\/mobs\/fields\//.test(path));
  if (dungeon && !field) return 'DUNGEON';
  if (field && !dungeon) return 'FIELD';
  return 'OTHER';
}

export function buildDestinationInventory({ catalog, mapInfo, sourceIndex, baseLevel = null }) {
  const sourceRows = new Map((sourceIndex?.maps ?? []).map((row) => [row.map, row]));
  const rows = [...catalog.values()].map((row) => {
    const summary = mapInfo?.maps?.[row.map] ?? null;
    const source = sourceRows.get(row.map) ?? null;
    const mapClass = classFromEvidence(row, summary, source);
    const allowed = row.townTeleportAvailable === true || row.farmSelectionAvailable === true;
    const requiredLevel = row.kind === 'town' ? 1 : row.minLevel ?? null;
    const zenyCost = row.kind === 'town' ? 0 :
      Number.isSafeInteger(baseLevel) && Number.isSafeInteger(requiredLevel)
        ? farmTeleportCost(baseLevel, requiredLevel) : null;
    return {
      mapId: row.map, displayName: row.name ?? summary?.name ?? row.map,
      mapClass, gameplayClass: summary?.category ?? source?.category ?? null,
      serviceClassification: 'WORLD_MAP', kind: row.kind,
      requiredLevel, zenyCost, cooldownPolicy: row.kind === 'town' ? 'TOWN_30_OR_FIELD_RETURN_0' : 'FARM_60',
      allowed, disabled: !allowed,
      reason: allowed ? null : row.availabilityReason ?? 'MISSING_POLICY',
      landing: row.landing ? { x: row.landing.x, y: row.landing.y } : null,
    };
  });
  rows.push({ mapId: 'g8l_hub', displayName: '伊格德拉希爾', mapClass: 'HUB',
    gameplayClass: 'HUB', serviceClassification: 'SERVICE_HUB', kind: 'hub',
    requiredLevel: null, zenyCost: null, cooldownPolicy: 'SERVICE_ENTRY',
    allowed: true, disabled: false, reason: null, landing: null });
  for (const kind of SERVICE_KINDS)
    rows.push({ mapId: `service:${kind}`, displayName: kind, mapClass: 'SERVICE',
      gameplayClass: null, serviceClassification: kind, kind: 'service',
      requiredLevel: null, zenyCost: null, cooldownPolicy: 'SERVICE_ENTRY',
      allowed: true, disabled: false, reason: null, landing: null });
  return rows.sort((a, b) => a.mapId.localeCompare(b.mapId));
}

function edgeDecision(source, destination, { baseLevel, zeny, availableAt, nowSeconds }) {
  if (destination.kind === 'service') return { legal: true, reason: 'SERVICE_ENTRY', action: 'service_enter' };
  if (destination.kind === 'hub') return { legal: false, reason: 'SERVICE_KIND_REQUIRED', action: null };
  const action = destination.kind === 'town' ? 'world-map-teleport' : 'grind-target';
  if (!destination.allowed) return { legal: false, reason: destination.reason, action };
  if (source.mapId === destination.mapId)
    return { legal: false, reason: 'ALREADY_ON_TARGET_MAP', action };
  if (!Number.isSafeInteger(baseLevel) || !Number.isSafeInteger(zeny))
    return { legal: false, reason: 'PLAYER_FIXTURE_REQUIRED', action };
  const result = worldMapTeleportDecision({ kind: destination.kind,
    currentMap: source.kind === 'service' ? 'g8l_hub' : source.mapId,
    targetMap: destination.mapId, baseLevel,
    minLevel: destination.requiredLevel, zeny,
    currentIsTown: source.mapClass === 'TOWN', availableAt, nowSeconds });
  return { legal: result.allowed === true, reason: result.reason,
    action, cost: result.cost ?? destination.zenyCost,
    cooldownSeconds: result.cooldownSeconds ?? null };
}

export function buildTeleportGraph(inventory, options = {}) {
  const sources = inventory.filter((row) => row.kind === 'service' || row.kind === 'hub' || row.allowed);
  const destinations = inventory;
  const edges = [];
  const seen = new Set();
  const nowSeconds = options.nowSeconds ?? 0;
  for (const source of sources)
    for (const destination of destinations) {
      const caseId = `${source.mapId}>${destination.mapId}`;
      if (seen.has(caseId)) throw new Error(`DUPLICATE_EDGE:${caseId}`);
      seen.add(caseId);
      const decision = edgeDecision(source, destination, { ...options, nowSeconds,
        availableAt: options.availableAt ?? 0 });
      edges.push({ caseId, sourceMap: source.mapId, sourceClass: source.mapClass,
        destinationMap: destination.mapId, destinationClass: destination.mapClass,
        sourceMode: source.mapId === destination.mapId && destination.kind === 'farm'
          ? 'AUTO_FARM' : 'PERSISTENT_IDLE',
        expected: decision.legal ? 'CONFIRMED' : 'EXPECTED_REJECT',
        reason: decision.reason, action: decision.action,
        expectedFee: decision.cost ?? null,
        expectedCooldownSeconds: decision.cooldownSeconds ?? null });
    }
  const duplicates = inventory.map((row) => row.mapId)
    .filter((id, index, all) => all.indexOf(id) !== index);
  const unclassified = inventory.filter((row) => row.mapClass === 'OTHER').map((row) => row.mapId);
  const missingPolicy = inventory.filter((row) => row.reason === 'MISSING_POLICY' ||
    (row.allowed && row.kind === 'farm' && !Number.isSafeInteger(row.requiredLevel)))
    .map((row) => row.mapId);
  return { inventory, edges, summary: {
    TOTAL_DESTINATIONS: inventory.length, TOTAL_SOURCE_CLASSES: new Set(sources.map((row) => row.mapClass)).size,
    TOTAL_EDGES: edges.length, LEGAL_EDGES: edges.filter((edge) => edge.expected === 'CONFIRMED').length,
    REJECT_EDGES: edges.filter((edge) => edge.expected === 'EXPECTED_REJECT').length,
    UNCLASSIFIED_MAPS: unclassified, MISSING_POLICY: missingPolicy,
    DUPLICATE_DESTINATION: duplicates,
  } };
}

export async function loadCanonicalTeleportGraph(root, native, options = {}) {
  const loaded = await loadWorldMapTestCatalog(root, native);
  const details = await Promise.all(Object.entries(loaded.mapInfo.maps ?? {}).map(async ([mapId, summary]) => {
    if (!summary.detail) return [mapId, summary];
    try {
      const detail = JSON.parse(await readFile(join(root, 'public',
        String(summary.detail).replace(/^\//, '')), 'utf8'));
      return [mapId, { ...summary, monsters: detail.monsters ?? [] }];
    } catch {
      return [mapId, summary];
    }
  }));
  loaded.mapInfo = { ...loaded.mapInfo, maps: Object.fromEntries(details) };
  const inventory = buildDestinationInventory({ ...loaded, baseLevel: options.baseLevel ?? null });
  const graph = buildTeleportGraph(inventory, options);
  const nativeCommands = JSON.parse(await readFile(join(native, 'conf/persistent_agent_commands.json'), 'utf8'));
  const actions = new Set((nativeCommands.commands ?? nativeCommands.actions ?? [])
    .map((command) => command.action));
  const requiredActions = ['world_map_teleport', 'service_enter'];
  graph.authority = {
    WEB_ONLY: inventory.filter((row) => row.allowed && row.kind === 'farm' &&
      !loaded.sourceIndex.maps.some((source) => source.map === row.mapId)).map((row) => row.mapId),
    NATIVE_ONLY: loaded.sourceIndex.maps.filter((source) =>
      !inventory.some((row) => row.mapId === source.map)).map((row) => row.map),
    POLICY_ONLY: requiredActions.filter((action) => !actions.has(action)),
    UNRESOLVED: [...graph.summary.MISSING_POLICY,
      'NATIVE_PER_MAP_POLICY_RUNTIME_ONLY'],
    note: 'Native command schema lists actions, not destination map IDs; per-map Native parity requires runtime admission.',
  };
  return graph;
}
