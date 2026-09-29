// G8L-89 teleport receipt projection. Native owns every fact; the Dashboard
// only validates shape and forwards whitelisted fields. A malformed receipt is
// projected as null so callers fail closed.
const MAP = /^[a-z0-9_@-]{1,31}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const int = (value, min = Number.MIN_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min;
const intOrNull = (value, min) => value === null || int(value, min);
const status = (value) => value === 'CONFIRMED' || value === 'REJECTED';
const reason = (value) => value === null || (typeof value === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(value));

function pick(source, keys) {
  return Object.fromEntries(keys.filter((key) => key in source).map((key) => [key, source[key]]));
}

export function parseWorldMapTeleportReceipt(r) {
  if (!r || r.operation !== 'WORLD_MAP_TELEPORT' || !status(r.status) || r.result !== r.status ||
      !UUID.test(r.commandId ?? '') || !['town', 'farm'].includes(r.kind) ||
      !MAP.test(r.sourceMap ?? '') || !MAP.test(r.destinationMap ?? '') || r.targetMap !== r.destinationMap ||
      !int(r.sourceX, 0) || !int(r.sourceY, 0) || !int(r.characterLevel, 1) ||
      !intOrNull(r.requiredLevel, 1) || !intOrNull(r.fee, 0) || !int(r.zenyBefore, 0) || !int(r.zenyAfter, 0) ||
      !intOrNull(r.destinationX, 0) || !intOrNull(r.destinationY, 0) ||
      typeof r.cooldownApplied !== 'boolean' || !intOrNull(r.cooldownStart, 0) || !intOrNull(r.cooldownEnd, 0) ||
      !reason(r.reasonCode) || !int(r.resultingRevision, 0))
    return null;
  if (r.status === 'CONFIRMED' && (r.reasonCode !== null || !int(r.destinationX, 1) ||
      !int(r.destinationY, 1) || !int(r.fee, 0) || r.zenyBefore - r.zenyAfter !== r.fee))
    return null;
  if (r.status === 'REJECTED' && (r.reasonCode === null || r.zenyAfter !== r.zenyBefore || r.cooldownApplied))
    return null;
  return pick(r, ['operation', 'status', 'result', 'reasonCode', 'commandId', 'charId', 'kind',
    'sourceMap', 'sourceX', 'sourceY', 'destinationMap', 'targetMap', 'destinationX', 'destinationY',
    'characterLevel', 'requiredLevel', 'fee', 'zenyBefore', 'zenyAfter', 'fieldToTown',
    'cooldownApplied', 'cooldownStart', 'cooldownEnd', 'cooldownAvailableAtBefore',
    'cooldownRemainingSeconds', 'resultingRevision']);
}

export function parseTravelWingReceipt(r) {
  const fly = r?.operation === 'USE_FLY_WING';
  if (!r || (!fly && r.operation !== 'USE_BUTTERFLY_WING') || r.status !== 'CONFIRMED' ||
      r.result !== 'CONFIRMED' || r.reasonCode !== null || !UUID.test(r.commandId ?? '') ||
      r.itemId !== (fly ? 601 : 602) || !MAP.test(r.sourceMap ?? '') || !MAP.test(r.destinationMap ?? '') ||
      r.targetMap !== r.destinationMap || ![r.sourceX, r.sourceY, r.destinationX, r.destinationY].every((n) => int(n, 0)) ||
      !int(r.itemAmountBefore, 0) || !int(r.itemAmountAfter, 0) || !int(r.zenyBefore, 0) ||
      !int(r.zenyAfter, 0) || !int(r.resultingRevision, 1))
    return null;
  if (fly ? r.savePoint !== null : (!MAP.test(r.savePoint?.map ?? '') || !int(r.savePoint?.x, 0) || !int(r.savePoint?.y, 0)))
    return null;
  return pick(r, ['operation', 'status', 'result', 'reasonCode', 'commandId', 'charId', 'itemId',
    'sourceMap', 'sourceX', 'sourceY', 'destinationMap', 'targetMap', 'destinationX', 'destinationY',
    'savePoint', 'itemAmountBefore', 'itemAmountAfter', 'zenyBefore', 'zenyAfter', 'resultingRevision']);
}

export function parseWorldMapAdmissionProjection(r) {
  if (!r || r.operation !== 'WORLD_MAP_ADMISSION_PROJECTION' || r.status !== 'CONFIRMED' ||
      !UUID.test(r.commandId ?? '') || !Array.isArray(r.entries) || typeof r.policy !== 'object' ||
      !['freeFarmLevelMax', 'feePerRequiredLevel', 'townFee', 'townCooldownSeconds', 'farmCooldownSeconds',
        'fieldToTownCooldownSeconds'].every((key) => int(r.policy?.[key], 0)))
    return null;
  const entries = [];
  for (const e of r.entries) {
    if (!MAP.test(e?.mapId ?? '') || !['town', 'farm'].includes(e.kind) || typeof e.admitted !== 'boolean' ||
        !reason(e.reason) || !intOrNull(e.requiredLevel, 1) || !int(e.cooldownSeconds, 0))
      return null;
    entries.push(pick(e, ['mapId', 'kind', 'anchorX', 'anchorY', 'admitted', 'reason', 'requiredLevel',
      'cooldownSeconds', 'loaded', 'flags', 'habitat']));
  }
  const inventory = r.nativeInventory === null ? null : [];
  if (inventory) {
    if (!Array.isArray(r.nativeInventory)) return null;
    for (const e of r.nativeInventory) {
      if (!MAP.test(e?.mapId ?? '') || !intOrNull(e.farmMinLevel, 1)) return null;
      inventory.push(pick(e, ['mapId', 'farmMinLevel', 'flags', 'habitat']));
    }
  }
  return { operation: r.operation, status: r.status, commandId: r.commandId,
    policy: pick(r.policy, ['freeFarmLevelMax', 'feePerRequiredLevel', 'townFee', 'townCooldownSeconds',
      'farmCooldownSeconds', 'fieldToTownCooldownSeconds']),
    entries, nativeInventory: inventory, resultingRevision: r.resultingRevision };
}

export function parseTeleportFixtureReceipt(r) {
  if (!r || r.operation !== 'TELEPORT_TEST_FIXTURE' || !status(r.status) || !UUID.test(r.commandId ?? '') ||
      typeof r.profile !== 'string' || !/^TELEPORT_[A-Z_]+_V1$/.test(r.profile) ||
      typeof r.before !== 'object' || typeof r.after !== 'object')
    return null;
  return pick(r, ['operation', 'status', 'result', 'reasonCode', 'commandId', 'charId', 'profile',
    'targetValue', 'before', 'after', 'resultingRevision']);
}

export const TELEPORT_RECEIPT_PARSERS = Object.freeze({
  world_map_teleport: parseWorldMapTeleportReceipt,
  world_map_admission_probe: parseWorldMapAdmissionProjection,
  prepare_teleport_test_fixture: parseTeleportFixtureReceipt,
});
