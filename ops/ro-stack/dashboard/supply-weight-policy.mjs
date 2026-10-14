// Percentages use integer basis points; quantities remain Native authority.
export const supplyWeightCommandEnabled = () => process.env.PA_SUPPLY_WEIGHT_V1_ENABLED === '1';

// The sum plus the weight that is not deposited (601, 602, ammo, equipment) must stay
// strictly below the return-to-town threshold, so equality is rejected.
export function validatePotionWeights(weights, limit = 80, carriedPoints = 0) {
  if (weights === undefined) return [];
  const errors = [];
  const fail = (code, path = 'supply.potionWeights') => errors.push({ path, code, message: code });
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!record(weights) || Object.keys(weights).length !== 2 || weights.version !== 1 ||
      !Array.isArray(weights.rules) || weights.rules.length > 32) {
    fail('SUPPLY_WEIGHT_INVALID'); return errors;
  }
  let sum = 0;
  const ids = new Set();
  for (const [index, row] of weights.rules.entries()) {
    const points = row?.weightPercent * 100;
    if (!record(row) || Object.keys(row).length !== 2 || !Number.isSafeInteger(row.itemId) ||
        row.itemId < 1 || row.itemId > 1_000_000 || ids.has(row.itemId) ||
        typeof row.weightPercent !== 'number' || !Number.isFinite(points) ||
        points < 0 || points > 8800 || row.weightPercent !== Math.round(points) / 100) {
      fail('SUPPLY_WEIGHT_INVALID', `supply.potionWeights.rules[${index}]`); continue;
    }
    ids.add(row.itemId); sum += Math.round(points);
  }
  if (sum + carriedPoints >= limit * 100) fail('SUPPLY_WEIGHT_SUM_EXCEEDED');
  return errors;
}

// Called with facts written by configure_supply_policy; never uses browser weights.
export function migratePotionWeights(config, facts) {
  const unavailable = () => ({ code: 'SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE' });
  if (facts?.version !== 1 || !Number.isSafeInteger(facts.maxWeight) || facts.maxWeight <= 0 ||
      !Array.isArray(facts.rules)) return unavailable();
  const items = new Map(facts.rules.map(row => [row.itemId, row]));
  const rules = [];
  for (const row of config.supply.services.buy.rules) {
    const itemId = Number(row.item);
    if (row.disabled) { if (items.get(itemId)?.potion) rules.push({ itemId, points: 0 }); continue; }
    const item = items.get(itemId);
    if (!item) return unavailable();
    if (!item.potion) continue;
    if (!Number.isSafeInteger(item.itemWeight) || item.itemWeight <= 0) return unavailable();
    const points = row.disabled ? 0 : Number((BigInt(row.maxAmount) * BigInt(item.itemWeight) * 10000n +
      BigInt(facts.maxWeight) - 1n) / BigInt(facts.maxWeight));
    rules.push({ itemId, points });
  }
  rules.sort((a, b) => a.itemId - b.itemId);
  const sum = rules.reduce((total, row) => total + row.points, 0);
  const limit = config.supply.weightTriggerPercent * 100 - 100;
  const reduced = sum > limit;
  if (reduced) {
    const shares = rules.map(row => ({ ...row, remainder: row.points * limit % sum,
      points: Math.floor(row.points * limit / sum) }));
    const ranked = [...shares].sort((a, b) => b.remainder - a.remainder || a.itemId - b.itemId);
    let remaining = limit - shares.reduce((total, row) => total + row.points, 0);
    for (const row of ranked) { if (remaining-- <= 0) break; row.points++; }
    rules.splice(0, rules.length, ...shares);
  }
  return { source: 'NATIVE_SUPPLY_WEIGHT_FACTS_V1', reduced,
    potionWeights: { version: 1, rules: rules.map(row => ({ itemId: row.itemId, weightPercent: row.points / 100 })) } };
}

// Non-deposited carried weight as basis points of max weight, rounded up. null when unknown.
export function carriedBasisPoints(facts) {
  if (!Number.isSafeInteger(facts?.maxWeight) || facts.maxWeight <= 0 ||
      !Number.isSafeInteger(facts.carriedWeight) || facts.carriedWeight < 0) return null;
  return Math.ceil(facts.carriedWeight * 10000 / facts.maxWeight);
}

// GET /api/config display fields. Values come from Native item DB and shop data only;
// supplyShop lists potions that have a weight and a price. When Native facts are not
// confirmed, carried/max weight fall back to the fresh live-status view that feeds the
// character panel Weight line; unknown stays null.
export function supplyWeightDisplay(facts, zeny, live = null) {
  const confirmed = facts?.version === 1 && Number.isSafeInteger(facts.maxWeight) && facts.maxWeight > 0;
  const shop = {};
  if (confirmed) {
    for (const row of facts.rules ?? []) {
      if (row.potion && row.itemWeight > 0 && Number.isSafeInteger(row.price) && row.price >= 0 &&
          typeof row.name === 'string' && row.name)
        shop[row.itemId] = { name: row.name, weight: row.itemWeight, price: row.price };
    }
  }
  const panel = !confirmed && live?.available === true && live.fresh === true &&
    Number.isSafeInteger(live.maxWeight) && live.maxWeight > 0 &&
    Number.isSafeInteger(live.weight) && live.weight >= 0;
  return {
    carriedWeight: confirmed ? (Number.isSafeInteger(facts.carriedWeight) ? facts.carriedWeight : null)
      : panel ? live.weight : null,
    maxWeight: confirmed ? facts.maxWeight : panel ? live.maxWeight : null,
    zeny: Number.isSafeInteger(zeny) && zeny >= 0 ? zeny : null,
    supplyShop: shop,
  };
}
