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

// Budget left for potions after the cap and the current bag weight.
export function budgetBp(capPercent, bagBp = 0) {
  const cap = Math.min(CAP_LIMITS[1], Math.max(CAP_LIMITS[0], Math.round(Number(capPercent)))) * BP_PER_PERCENT;
  return Math.max(0, cap - Math.max(0, Math.ceil(Number(bagBp) || 0)));
}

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

// Bag weight as bp of max weight; null when the adapter has no character weight.
export function bagBpFrom(bag) {
  const current = Number(bag?.currentWeight); const max = Number(bag?.maxWeight);
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0 || current < 0) return null;
  return Math.ceil(current * 10000 / max);
}
