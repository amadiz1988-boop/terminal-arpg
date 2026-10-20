// Convert one character's saved configuration into the bounded native policy.
// Names are deliberately excluded: item identity must be a numeric rAthena ID.
// HUNT_SETTINGS_V3: with the matching Native, healing rows (501-504) share one
// combined threshold, the largest configured healing minimum.
const HEAL_TOTAL_ITEMS = new Set([501, 502, 503, 504]);
import { supplyWeightCommandEnabled, validatePotionWeights } from '../dashboard/supply-weight-policy.mjs';
export function nativeSupplyPolicy(config, { healTotal = typeof process !== 'undefined' &&
  process.env?.PA_HUNT_SAFETY_V1_ENABLED === '1', weightSupported = supplyWeightCommandEnabled() } = {}) {
  const supply = config?.supply;
  const storageEnabled = supply?.services?.storage?.enabled;
  const sellEnabled = supply?.services?.sell?.enabled;
  const buyEnabled = supply?.services?.buy?.enabled;
  const weightTriggerPercent = supply?.weightTriggerPercent;
  const inventorySlotTrigger = supply?.inventorySlotTrigger;
  if ([storageEnabled, sellEnabled, buyEnabled].some((value) => typeof value !== 'boolean') ||
      !Number.isSafeInteger(weightTriggerPercent) || weightTriggerPercent < 1 ||
      weightTriggerPercent > 89 || !Number.isSafeInteger(inventorySlotTrigger) ||
      inventorySlotTrigger < 1 || inventorySlotTrigger > 1000)
    throw new Error('SUPPLY_POLICY_UNAVAILABLE');
  const rows = Array.isArray(supply?.itemRules) ? supply.itemRules : [];
  if (rows.length > 256) throw new Error('SUPPLY_POLICY_UNAVAILABLE');
  const all = rows.find((row) => row.item === 'all') ??
    { item: 'all', keepAmount: 0, storage: true, sell: false };
  const itemRules = [all, ...rows.filter((row) => row.item !== 'all')]
    .map((row) => {
      const itemId = row.item === 'all' ? 0 : Number(row.item);
      const keepAmount = Number(row.keepAmount);
      if (!Number.isSafeInteger(itemId) || itemId < 0 || itemId > 1_000_000 ||
          !Number.isSafeInteger(keepAmount) || keepAmount < 0 ||
          keepAmount > 30_000 || typeof row.storage !== 'boolean' ||
          typeof row.sell !== 'boolean')
        throw new Error('SUPPLY_POLICY_UNAVAILABLE');
      return { itemId, keepAmount, storage: row.storage, sell: row.sell };
    });
  if (new Set(itemRules.map((row) => row.itemId)).size !== itemRules.length)
    throw new Error('SUPPLY_POLICY_UNAVAILABLE');
  // A 0% / disabled consumable row is still sent, as a 0 row `{itemId, minAmount:0, maxAmount:0}` (N1 fix4 format):
  // Native keeps every consumable on the supply list out of storage and never buys / withdraws a 0 row. No row ever
  // carries a `disabled` key: Native rejects the whole policy (SUPPLY_POLICY_UNAVAILABLE) when it sees one.
  // The saved amounts are still validated, then dropped for a disabled row. Rows that are on keep their old shape.
  const healMinimums = [];
  const buyRules = (supply.services?.buy?.rules ?? [])
    .map((row) => {
      const itemId = Number(row.item);
      const minAmount = Number(row.minAmount);
      const maxAmount = Number(row.maxAmount);
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || itemId > 1_000_000 ||
          !Number.isSafeInteger(minAmount) || minAmount < 0 ||
          !Number.isSafeInteger(maxAmount) || maxAmount === 0 || maxAmount < minAmount ||
          maxAmount > 30_000)
        throw new Error('SUPPLY_POLICY_UNAVAILABLE');
      if (row.disabled === true) return { itemId, minAmount: 0, maxAmount: 0 };
      if (HEAL_TOTAL_ITEMS.has(itemId)) healMinimums.push(minAmount);
      return { itemId, minAmount, maxAmount };
    });
  if (buyRules.length > 32) throw new Error('SUPPLY_POLICY_UNAVAILABLE');
  if (new Set(buyRules.map((row) => row.itemId)).size !== buyRules.length)
    throw new Error('SUPPLY_POLICY_UNAVAILABLE');
  let weightPolicy = {};
  if (supply.potionWeights !== undefined) {
    if (!weightSupported) throw new Error('SUPPLY_WEIGHT_NATIVE_UNAVAILABLE');
    const errors = validatePotionWeights(supply.potionWeights, weightTriggerPercent);
    if (errors.length) throw new Error(errors[0].code);
    const withdrawRules = (supply.services.withdraw.rules ?? []).map(row => {
      const itemId = Number(row.item), minAmount = row.minAmount, maxAmount = row.maxAmount;
      if (!Number.isSafeInteger(itemId) || itemId < 1 || itemId > 1_000_000 ||
          !Number.isSafeInteger(minAmount) || minAmount < 0 || !Number.isSafeInteger(maxAmount) ||
          maxAmount < Math.max(1, minAmount) || maxAmount > 30_000) throw new Error('SUPPLY_WEIGHT_INVALID');
      return row.disabled === true ? { itemId, minAmount: 0, maxAmount: 0 } : { itemId, minAmount, maxAmount };
    });
    if (withdrawRules.length > 32 || new Set(withdrawRules.map(row => row.itemId)).size !== withdrawRules.length ||
        typeof supply.services.withdraw.enabled !== 'boolean') throw new Error('SUPPLY_WEIGHT_INVALID');
    weightPolicy = { potionWeights: { version: 1, rules: [...supply.potionWeights.rules].sort((a, b) => a.itemId - b.itemId) },
      withdrawEnabled: supply.services.withdraw.enabled, withdrawRules };
    buyRules.sort((a, b) => a.itemId - b.itemId);
  }
  // G8L-211: the player switch is gone. Native from before PR-N1 still requires the key, so W1 sends a constant
  // true; PR-W2 stops sending it (deadline 2026-11-15, after PR-N1 is deployed).
  return { enabled: true, storageEnabled, sellEnabled, buyEnabled,
    weightTriggerPercent, inventorySlotTrigger, itemRules, buyRules,
    ...weightPolicy,
    ...(healTotal && healMinimums.length ? { healTotalBelow: Math.max(...healMinimums) } : {}) };
}
