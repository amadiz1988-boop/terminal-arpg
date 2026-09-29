// G8L-89 release-line teleport graph. The Web destination list comes from the
// authenticated /api/farm-map-availability projection; Native admission comes
// from the read-only world_map_admission_probe receipt. Neither is copied here.
import { worldMapTeleportDecision, WORLD_MAP_FIELD_COOLDOWN_SECONDS, WORLD_MAP_TOWN_COOLDOWN_SECONDS,
  WORLD_MAP_FREE_FARM_LEVEL_MAX } from '../../../ops/ro-stack/persistent-agent/world-map-teleport-policy.mjs';

export const TELEPORT_TOOL_VERSION = 'TELEPORT_VALIDATION_SYSTEM_V1';
export const SERVICE_KINDS = Object.freeze(['MERCHANT', 'REFINE', 'KAFRA']);
export const SERVICE_HUB_MAP = 'g8l_hub';
export const MAP_CLASSES = Object.freeze(['TOWN', 'FIELD', 'DUNGEON', 'HUB', 'SERVICE', 'OTHER']);
export const WEB_POLICY = Object.freeze({ freeFarmLevelMax: WORLD_MAP_FREE_FARM_LEVEL_MAX,
  feePerRequiredLevel: 10, townFee: 0, townCooldownSeconds: WORLD_MAP_TOWN_COOLDOWN_SECONDS,
  farmCooldownSeconds: WORLD_MAP_FIELD_COOLDOWN_SECONDS, fieldToTownCooldownSeconds: 0 });

export function destinationKey(kind, mapId) {
  return kind === 'service' ? `service:${mapId}` : kind === 'town' ? `town:${mapId}` : mapId;
}

// Web list -> inventory. Farm class comes from the Web destination list tabs.
export function buildDestinationInventory(availability) {
  const wild = new Set((availability?.destinationList?.wild ?? []).map((row) => row.map));
  const caves = new Set((availability?.destinationList?.caves ?? []).map((row) => row.map));
  const rows = [];
  for (const town of availability?.towns ?? [])
    rows.push({ key: destinationKey('town', town.map), mapId: town.map, displayName: town.name ?? town.map,
      mapClass: 'TOWN', locationClass: town.locationClass ?? null, kind: 'town', requiredLevel: 1,
      zenyCost: 0, cooldownPolicy: 'TOWN_30_OR_FIELD_RETURN_0', allowed: true, disabled: false,
      reason: null, serviceClassification: 'WORLD_MAP' });
  for (const farm of availability?.maps ?? []) {
    const mapClass = wild.has(farm.map) ? 'FIELD' : caves.has(farm.map) ? 'DUNGEON' : 'OTHER';
    const allowed = farm.farmSelectionAvailable === true;
    rows.push({ key: destinationKey('farm', farm.map), mapId: farm.map, displayName: farm.name ?? farm.map,
      mapClass, locationClass: null, kind: 'farm', requiredLevel: farm.minLevel ?? null,
      zenyCost: null, cooldownPolicy: 'FARM_60', allowed, disabled: !allowed,
      reason: allowed ? null : farm.availabilityReason ?? 'MISSING_POLICY', serviceClassification: 'WORLD_MAP' });
  }
  rows.push({ key: SERVICE_HUB_MAP, mapId: SERVICE_HUB_MAP, displayName: '伊格德拉希爾', mapClass: 'HUB',
    locationClass: 'SERVICE_HUB', kind: 'hub', requiredLevel: null, zenyCost: 0, cooldownPolicy: 'SERVICE_ENTRY',
    allowed: true, disabled: false, reason: null, serviceClassification: 'SERVICE_HUB' });
  for (const kind of SERVICE_KINDS)
    rows.push({ key: destinationKey('service', kind), mapId: SERVICE_HUB_MAP, displayName: kind,
      mapClass: 'SERVICE', locationClass: 'SERVICE_HUB', kind: 'service', serviceKind: kind,
      requiredLevel: null, zenyCost: 0, cooldownPolicy: 'SERVICE_ENTRY', allowed: true, disabled: false,
      reason: null, serviceClassification: kind });
  return rows.sort((a, b) => a.key.localeCompare(b.key));
}

function physicalMap(source) {
  return source.kind === 'service' || source.kind === 'hub' ? SERVICE_HUB_MAP : source.mapId;
}

function edgeDecision(source, destination, player, townFlagMaps) {
  if (destination.kind === 'service')
    return { legal: true, reason: 'SERVICE_ENTRY', action: 'service_enter', cost: 0, cooldownSeconds: 0,
      animation: source.kind === 'service' || source.kind === 'hub' ? 'SUPPRESSED' : 'REQUIRED' };
  if (destination.kind === 'hub') return { legal: false, reason: 'SERVICE_KIND_REQUIRED', action: null };
  const action = destination.kind === 'town' ? 'world-map-teleport' : 'grind-target';
  if (!destination.allowed) return { legal: false, reason: destination.reason, action };
  const currentMap = physicalMap(source);
  if (!Number.isSafeInteger(player.baseLevel) || !Number.isSafeInteger(player.zeny))
    return { legal: false, reason: 'PLAYER_FIXTURE_REQUIRED', action };
  const result = worldMapTeleportDecision({ kind: destination.kind, currentMap, targetMap: destination.mapId,
    baseLevel: player.baseLevel, minLevel: destination.requiredLevel, zeny: player.zeny,
    currentIsTown: townFlagMaps.has(currentMap), availableAt: player.availableAt ?? 0,
    nowSeconds: player.nowSeconds ?? 0 });
  return { legal: result.allowed === true, reason: result.reason, action, cost: result.cost ?? null,
    cooldownSeconds: result.cooldownSeconds ?? null, animation: result.allowed ? 'REQUIRED' : 'NONE' };
}

// townFlagMaps: maps with rAthena MF_TOWN from the Native projection. Native and
// the Web decide the field-to-town cooldown exemption from this flag only.
export function nativeTownFlagMaps(projection) {
  return new Set((projection?.entries ?? []).filter((entry) => entry.flags?.town === true)
    .map((entry) => entry.mapId));
}

export function buildTeleportGraph(inventory, player = {}, townFlagMaps = new Set()) {
  const sources = inventory.filter((row) => row.allowed);
  const edges = [];
  const seen = new Set();
  for (const source of sources)
    for (const destination of inventory) {
      const caseId = `${source.key}>${destination.key}`;
      if (seen.has(caseId)) throw new Error(`DUPLICATE_EDGE:${caseId}`);
      seen.add(caseId);
      const decision = edgeDecision(source, destination, player, townFlagMaps);
      const sameFarm = source.kind === 'farm' && destination.key === source.key;
      edges.push({ caseId, sourceKey: source.key, sourceMap: physicalMap(source), sourceKind: source.kind,
        sourceClass: source.mapClass, sourceServiceKind: source.serviceKind ?? null,
        destinationKey: destination.key, destinationMap: destination.mapId, destinationKind: destination.kind,
        destinationClass: destination.mapClass, serviceKind: destination.serviceKind ?? null,
        sourceMode: sameFarm ? 'AUTO_FARM' : 'PERSISTENT_IDLE',
        expected: decision.legal ? 'CONFIRMED' : 'EXPECTED_REJECT', reason: decision.reason,
        action: decision.action, expectedFee: decision.cost ?? null,
        expectedCooldownSeconds: decision.cooldownSeconds ?? null, animation: decision.animation ?? 'NONE' });
    }
  const keys = inventory.map((row) => row.key);
  return { inventory, edges, player, townFlagMaps: [...townFlagMaps].sort(), summary: {
    TOTAL_DESTINATIONS: inventory.length,
    TOTAL_SOURCE_CLASSES: new Set(sources.map((row) => row.mapClass)).size,
    TOTAL_EDGES: edges.length,
    LEGAL_EDGES: edges.filter((edge) => edge.expected === 'CONFIRMED').length,
    REJECT_EDGES: edges.filter((edge) => edge.expected === 'EXPECTED_REJECT').length,
    UNCLASSIFIED_MAPS: inventory.filter((row) => row.mapClass === 'OTHER').map((row) => row.key),
    MISSING_POLICY: inventory.filter((row) => row.reason === 'MISSING_POLICY' ||
      (row.kind === 'farm' && row.allowed && !Number.isSafeInteger(row.requiredLevel))).map((row) => row.key),
    DUPLICATE_DESTINATION: keys.filter((key, index) => keys.indexOf(key) !== index),
  } };
}

// Web list vs Native admission. CONFLICT covers any Web-offered destination that
// Native would refuse or price differently; Web-narrower gating is reported only.
export function compareAdmission(inventory, projection) {
  const result = { WEB_ONLY: [], NATIVE_ONLY: [], POLICY_ONLY: [], MISSING: [], DUPLICATE: [],
    UNCLASSIFIED: [], CONFLICT: [], NATIVE_ADMISSIBLE_WEB_GATED: [], COOLDOWN_CLASS_DIFFERENCES: [] };
  if (!projection) {
    result.CONFLICT.push({ key: '*', reason: 'NATIVE_PROJECTION_UNAVAILABLE' });
    return result;
  }
  for (const [key, value] of Object.entries(WEB_POLICY))
    if (projection.policy?.[key] !== value) {
      result.POLICY_ONLY.push({ key, web: value, native: projection.policy?.[key] ?? null });
      result.CONFLICT.push({ key: `policy:${key}`, reason: 'POLICY_CONSTANT_MISMATCH' });
    }
  const native = new Map();
  for (const entry of projection.entries ?? []) {
    const key = destinationKey(entry.kind, entry.mapId);
    if (native.has(key)) result.DUPLICATE.push(key);
    native.set(key, entry);
  }
  for (const row of inventory.filter((item) => item.kind === 'town' || item.kind === 'farm')) {
    if (row.mapClass === 'OTHER') result.UNCLASSIFIED.push(row.key);
    const entry = native.get(row.key);
    if (!entry) { result.MISSING.push(row.key); result.WEB_ONLY.push(row.key); continue; }
    if (row.allowed && !entry.admitted)
      result.CONFLICT.push({ key: row.key, reason: `NATIVE_REJECTS:${entry.reason}` });
    if (row.kind === 'farm' && row.allowed && entry.admitted && entry.requiredLevel !== row.requiredLevel)
      result.CONFLICT.push({ key: row.key, reason: 'REQUIRED_LEVEL_MISMATCH',
        web: row.requiredLevel, native: entry.requiredLevel });
    if (row.kind === 'farm' && entry.habitat && row.mapClass !== 'OTHER') {
      const nativeClass = entry.habitat.dungeonSpawnRows > 0 && entry.habitat.fieldSpawnRows === 0 ? 'DUNGEON'
        : entry.habitat.fieldSpawnRows > 0 && entry.habitat.dungeonSpawnRows === 0 ? 'FIELD' : 'MIXED';
      if (nativeClass !== 'MIXED' && nativeClass !== row.mapClass)
        result.CONFLICT.push({ key: row.key, reason: 'MAP_CLASS_MISMATCH', web: row.mapClass, native: nativeClass });
    }
    if (row.kind === 'town' && entry.flags && entry.flags.town !== true)
      result.COOLDOWN_CLASS_DIFFERENCES.push({ key: row.key, locationClass: row.locationClass,
        rule: 'NO_MF_TOWN_SOURCE_IS_FIELD_TO_TOWN' });
  }
  const webFarm = new Set(inventory.filter((row) => row.kind === 'farm').map((row) => row.mapId));
  for (const entry of projection.nativeInventory ?? [])
    if (entry.farmMinLevel !== null && !webFarm.has(entry.mapId)) {
      result.NATIVE_ONLY.push(entry.mapId);
      result.NATIVE_ADMISSIBLE_WEB_GATED.push(entry.mapId);
    }
  return result;
}
