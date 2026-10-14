// G8L-222 supply potion weight allocation. Pure and browser-safe.
// Units are basis points of character max weight (1 bp = 0.01%, 80% = 8000),
// matching the server's integer validation in API_SPEC "總和與 UI 縮減".
export const BP_PER_PERCENT = 100;
export const CAP_LIMITS = Object.freeze([40, 88]);
export const MAX_RULES = 32;

export const toBp = (percent) => {
  const value = Math.round(Number(percent) * BP_PER_PERCENT);
  return Number.isFinite(value) && value > 0 ? value : 0;
};
export const fromBp = (bp) => Math.max(0, Math.trunc(bp)) / BP_PER_PERCENT;
export const sumBp = (weights) => Object.values(weights).reduce((total, bp) => total + bp, 0);

// Scale every entry to fit `budget`: floor each share, then hand the leftover
// bp to the largest remainders first; equal remainders go to the lower itemId.
function scale(weights, budget) {
  const total = sumBp(weights);
  if (total <= budget) return { ...weights };
  const rows = Object.entries(weights).map(([id, bp]) => ({ id, bp: Math.floor(bp * budget / total), rem: (bp * budget) % total }));
  let leftover = budget - rows.reduce((sum, row) => sum + row.bp, 0);
  for (const row of [...rows].filter((entry) => entry.rem > 0).sort((a, b) => b.rem - a.rem || Number(a.id) - Number(b.id))) {
    if (leftover <= 0) break;
    row.bp += 1; leftover -= 1;
  }
  return Object.fromEntries(rows.map((row) => [row.id, row.bp]));
}

// User ruling 22:13: carried + potions must stay strictly below the
// return-to-town threshold, so the highest allowed total is threshold - 1%.
export const maxTotalBp = (capPercent) =>
  Math.min(CAP_LIMITS[1], Math.max(CAP_LIMITS[0], Math.round(Number(capPercent)))) * BP_PER_PERCENT - BP_PER_PERCENT;

// Budget left for potions after the strict cap and the carried non-deposited weight.
export function budgetBp(capPercent, carriedBp = 0) {
  return Math.max(0, maxTotalBp(capPercent) - Math.max(0, Math.ceil(Number(carriedBp) || 0)));
}

// Estimated weight after buying: carried items plus every slider.
export const estimateBp = (weights, carriedBp = 0) => Math.max(0, Math.ceil(Number(carriedBp) || 0)) + sumBp(weights);

// Player sets one potion: keep the edited value (clamped to the budget) and
// shrink the others in proportion to their current share of what is left.
export function allocate(weights, itemId, valueBp, budget) {
  const key = String(itemId);
  const edited = Math.min(budget, Math.max(0, Math.round(Number(valueBp) || 0)));
  const others = Object.fromEntries(Object.entries(weights).filter(([id]) => id !== key));
  return { ...scale(others, budget - edited), [key]: edited };
}

// Cap lowered or bag got heavier: shrink everything proportionally.
export const fitToBudget = (weights, budget) => scale(weights, Math.max(0, budget));

// Reads config.supply.potionWeights into { itemId: bp }; null when absent.
export function weightsFromConfig(config) {
  const block = config?.supply?.potionWeights;
  if (!block || block.version !== 1 || !Array.isArray(block.rules)) return null;
  const weights = {};
  for (const rule of block.rules) {
    const id = Number(rule?.itemId);
    if (Number.isSafeInteger(id) && id > 0 && id <= 1_000_000) weights[id] = toBp(rule.weightPercent);
  }
  return weights;
}

// Writes the full rule list in ascending itemId, zeros included (zero = do not buy).
export function potionWeightsBlock(weights) {
  const rules = Object.entries(weights).map(([id, bp]) => ({ itemId: Number(id), weightPercent: fromBp(bp) }))
    .sort((a, b) => a.itemId - b.itemId).slice(0, MAX_RULES);
  return { version: 1, rules };
}

// Carried non-deposited weight (601, 602, ammo, equipment) as bp of max weight; null when unknown.
export function carriedBpFrom(carried) {
  const value = (field) => (typeof field === 'number' ? field : NaN); // Number(null) would read as 0.
  const current = value(carried?.carriedWeight); const max = value(carried?.maxWeight);
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0 || current < 0) return null;
  return Math.ceil(current * 10000 / max);
}

// Each potion is bought at exactly its slider share, never topped up to fill the cap:
// count = floor(share of max weight / unit weight). zenyShort when the plan costs more
// than the zeny on hand. null when max weight, unit weight or price is unknown.
export function purchasePlan(weights, { maxWeight, shop, zeny } = {}) {
  const max = Number(maxWeight);
  if (!Number.isFinite(max) || max <= 0 || !shop) return null;
  const counts = {}; let cost = 0;
  for (const [id, bp] of Object.entries(weights)) {
    if (bp <= 0) { counts[id] = 0; continue; }
    const unit = Number(shop[id]?.weight); const price = Number(shop[id]?.price);
    if (!(unit > 0) || !(price >= 0)) return null;
    counts[id] = Math.floor(bp * max / (10000 * unit));
    cost += counts[id] * price;
  }
  const cash = zeny === null || zeny === undefined ? NaN : Number(zeny);
  return { counts, cost, zeny: Number.isFinite(cash) ? cash : null, zenyShort: Number.isFinite(cash) && cost > cash };
}

// Legacy configs without potionWeights: seed sliders from Native's weightMigration proposal (unsaved).
export function migrationSeed(config, execution) {
  const migration = execution?.weightMigration;
  if (config?.supply?.potionWeights !== undefined || !migration) return null;
  if (migration.code === 'SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE') return { unavailable: true };
  const weights = weightsFromConfig({ supply: { potionWeights: migration.potionWeights } });
  return weights ? { weights, reduced: migration.reduced === true } : null;
}
