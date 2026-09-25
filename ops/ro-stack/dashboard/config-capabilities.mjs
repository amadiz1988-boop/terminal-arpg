import { CONFIG_FORM_SCHEMA, defaultConfigRow, getConfigPath } from './config-schema.mjs';

// UI metadata only. The server must explicitly attest each accepted executor
// capability before a stored configuration field can become interactive.
export const CONFIG_SECTIONS = Object.freeze([
  '掛機', '戰鬥', '技能', 'HP / SP', '補給', '蒼蠅翅膀',
  '蝴蝶翅膀 / 回城補給', '恢復', '進階功能 / 尚未支援',
]);

// c0450b1c excludes storage/sell, weight/slot-triggered Supply, and the
// associated item-disposal rows from the M1 executor contract.
const outsideM1SupplyPaths = new Set([
  'supply.weightTriggerPercent', 'supply.inventorySlotTrigger',
  'supply.services.storage.enabled', 'supply.services.sell.enabled',
  'supply.itemRules',
]);

export function configControlVisible(path) {
  // Cross-map travel is controlled by the World Map action, not Player
  // Navigation settings. Retain the stored schema field for migration only.
  return path !== 'combat.attack.routeToLock';
}

export function configSection(path) {
  if (path.startsWith('combat.follow.') || path === 'combat.skills.partySkills') return CONFIG_SECTIONS[8];
  if (path.startsWith('combat.travel.flyWing.') || path.startsWith('combat.travel.teleport.')) return CONFIG_SECTIONS[5];
  if (path.startsWith('supply.tools.butterflyWing.')) return CONFIG_SECTIONS[6];
  if (path === 'combat.skills.selfSkills') return CONFIG_SECTIONS[7];
  if (path === 'combat.itemUse') return CONFIG_SECTIONS[3];
  if (path === 'combat.skills.attackSlots') return CONFIG_SECTIONS[2];
  if (path === 'combat.profile') return CONFIG_SECTIONS[0];
  if (path.startsWith('combat.')) return CONFIG_SECTIONS[1];
  if (path.startsWith('supply.')) return CONFIG_SECTIONS[4];
  return CONFIG_SECTIONS[8];
}

export function configCapability(execution, path) {
  // These are outside the authorized first M1 core loop. The existing stored
  // values are preserved but the controls cannot send a new policy.
  if (path.startsWith('combat.follow.') || path === 'combat.skills.partySkills' ||
      outsideM1SupplyPaths.has(path)) return 'UNAVAILABLE';
  const attested = execution?.capabilities?.[path];
  if (attested === 'UNAVAILABLE') return 'UNAVAILABLE';
  if (attested === 'SUPPORTED' && (execution?.applied === true || execution?.editable === true)) return 'SUPPORTED';
  return 'PARTIAL';
}

export function configCapabilityCounts(execution) {
  const counts = { SUPPORTED: 0, PARTIAL: 0, UNAVAILABLE: 0 };
  for (const schema of Object.values(CONFIG_FORM_SCHEMA)) {
    for (const descriptor of [...schema.fields, ...(schema.arrays ?? [])]) {
      if (descriptor.fixed || !configControlVisible(descriptor.path)) continue;
      counts[configCapability(execution, descriptor.path)]++;
    }
  }
  return counts;
}

// The config document retains historical fields for migration. A Player write
// may change only fields that the current executor explicitly attests. Array
// admission is narrower than its top-level capability: unsupported row
// predicates remain visible as read-only historical values.
const supportedRowPaths = Object.freeze({
  buy: new Set(['item', 'disabled', 'minAmount', 'maxAmount']),
  attackSkill: new Set(['skill', 'level', 'disabled', 'conditions.hp',
    'conditions.sp', 'conditions.timeout']),
  itemUse: new Set(['item', 'disabled', 'conditions.hp', 'conditions.timeout']),
});

export function configRowFieldSupported(kind, path) {
  return supportedRowPaths[kind]?.has(path) === true;
}

function changedPaths(before, after, prefix = '') {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (Array.isArray(before) || Array.isArray(after) ||
      !before || !after || typeof before !== 'object' || typeof after !== 'object')
    return [prefix];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .flatMap((key) => changedPaths(before[key], after[key], prefix ? `${prefix}.${key}` : key));
}

function arrayRowChangesSupported(before, after, kind) {
  if (!supportedRowPaths[kind]) return false;
  if (!Array.isArray(before) || !Array.isArray(after)) return false;
  for (let index = 0; index < after.length; index++) {
    const baseline = before[index] ?? defaultConfigRow(kind);
    if (changedPaths(baseline, after[index]).some((path) => !configRowFieldSupported(kind, path)))
      return false;
  }
  return true;
}

export function configWriteAdmission(before, after, execution) {
  const arrays = new Map(Object.values(CONFIG_FORM_SCHEMA)
    .flatMap((schema) => schema.arrays ?? []).map((descriptor) => [descriptor.path, descriptor.kind]));
  const scalarPaths = new Set(Object.values(CONFIG_FORM_SCHEMA)
    .flatMap((schema) => schema.fields).map((descriptor) => descriptor.path));
  const errors = [];
  for (const path of changedPaths(before, after)) {
    if (path === 'revision' || path === 'version') continue;
    if (configCapability(execution, path) !== 'SUPPORTED' ||
        !(scalarPaths.has(path) || arrays.has(path))) {
      errors.push(path);
      continue;
    }
    const kind = arrays.get(path);
    if (kind && !arrayRowChangesSupported(getConfigPath(before, path),
      getConfigPath(after, path), kind)) errors.push(path);
  }
  return { ok: errors.length === 0, unsupportedPaths: errors };
}
