// G8L-211 PR-W1: the player supply switch (supply.enabled) is removed. Supply is a fixed part of the farm loop
// (full bag -> town -> store -> buy -> back); "do not buy" is expressed as 0% potions. A character that had the
// switch OFF used to buy nothing, so the old value converts to "every consumable at 0%" (all of 501-504 and
// 645/656/657, not only the red potion), which keeps today's behaviour.
// Pure functions, no I/O: shared by the read-time guard (config-storage.mjs), the legacy OpenKore migration
// (config-schema.mjs) and the one-off script (ops/ro-stack/migrations/supply-switch-removal.mjs).
// Removal deadline of the read-time guard and of this module's callers other than the script: PR-W2, 2026-11-15
// (condition: the script's --target=config dry run reports 0 files to convert).
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const copy = (value) => JSON.parse(JSON.stringify(value));

// Marks every purchase / withdraw row disabled and every potion weight 0. Rows and amounts stay, so a rollback or
// a player who raises a percentage again finds the old numbers. Mutates `supply`; callers pass a copy.
export function zeroSupplyPurchases(supply) {
  for (const service of ['buy', 'withdraw']) {
    const rules = supply?.services?.[service]?.rules;
    if (Array.isArray(rules)) for (const row of rules) if (isRecord(row)) row.disabled = true;
  }
  const weights = supply?.potionWeights?.rules;
  if (Array.isArray(weights)) for (const row of weights) if (isRecord(row)) row.weightPercent = 0;
  return supply;
}

// config -> { config, changed, converted }. `enabled: false` converts to 0%; `true` (or any other value) only drops
// the key. Idempotent: a config without the key comes back unchanged (same object). The input is never mutated.
export function convertSupplySwitch(config, { at } = {}) {
  if (!isRecord(config?.supply) || !Object.hasOwn(config.supply, 'enabled')) return { config, changed: false, converted: false };
  const next = copy(config);
  const off = next.supply.enabled === false;
  delete next.supply.enabled;
  if (off) {
    zeroSupplyPurchases(next.supply);
    next.migration = { ...(isRecord(next.migration) ? next.migration : {}),
      supplySwitchRemoval: { ...(at ? { at } : {}), from: false } };
  }
  if (Number.isSafeInteger(next.revision)) next.revision += 1;
  return { config: next, changed: true, converted: off };
}
