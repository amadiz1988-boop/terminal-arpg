import { CONFIG_FORM_SCHEMA } from './config-schema.mjs';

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
  // G8L-93: Supply purchases are mandatory, so the purchase switch is hidden.
  return path !== 'combat.attack.routeToLock' && path !== 'supply.services.buy.enabled';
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
