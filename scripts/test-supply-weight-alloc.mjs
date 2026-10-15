// G8L-222 supply weight allocation contract (API_SPEC "總和與 UI 縮減").
import assert from 'node:assert/strict';
import { migrationSeed, allocate, budgetBp, carriedBpFrom, estimateBp, fitToBudget, fromBp, maxTotalBp, potionWeightsBlock, purchasePlan, sumBp, toBp, weightsFromConfig } from '../ops/ro-stack/dashboard/supply-weight-alloc.mjs';
import { migratePotionWeights } from '../ops/ro-stack/dashboard/supply-weight-policy.mjs';
import { ConfigApiError, supplyFacts } from '../ops/ro-stack/dashboard/supply-weight-api.mjs';
import { createMockAdapter } from '../ops/ro-stack/dashboard/poc/supply-weight-v1/mock-adapter.mjs';
import { ZENY_SHORT_TIP, budgetText, estimateText, zenyText } from '../ops/ro-stack/dashboard/supply-weight-ui.mjs';

let checks = 0;
const ok = (fn) => { fn(); checks++; };

// 1. Units: 0.01% = 1 bp, 80% = 8000 bp.
ok(() => assert.equal(toBp(80), 8000));
ok(() => assert.equal(toBp(12.34), 1234));
ok(() => assert.equal(toBp(-3), 0));
ok(() => assert.equal(toBp('x'), 0));
ok(() => assert.equal(fromBp(1234), 12.34));
// G8L-257: replay the reported weights through the actual supply formatter.
ok(() => {
  const carriedBp = carriedBpFrom({ carriedWeight: 8100, maxWeight: 26300 });
  assert.equal(carriedBp, 3080);
  assert.match(budgetText({ carriedBp, weights: {}, budget: 5620, cap: 88 }), /^身上 30\.8%/);
});
ok(() => assert.equal(budgetBp(80), 7900)); // strictly below the threshold: 80% -> 79%
ok(() => assert.equal(budgetBp(99), 8700)); // cap clamps to 40..88, then -1%
ok(() => assert.equal(budgetBp(80, 1000.2), 6899)); // carried share rounds up, never under-counts
ok(() => assert.equal(budgetBp(40, 9000), 0));

// 2. Spec example: cap 80, red 50, raise orange to 50 -> red 30.
ok(() => assert.deepEqual(allocate({ 501: 5000, 502: 0 }, 502, 5000, 8000), { 501: 3000, 502: 5000 }));
// Others under the remaining budget stay as they are.
ok(() => assert.deepEqual(allocate({ 501: 2000, 502: 1000 }, 503, 1000, 8000), { 501: 2000, 502: 1000, 503: 1000 }));
// Edited value clamps to the budget and zeroes the rest.
ok(() => assert.deepEqual(allocate({ 501: 4000, 502: 4000 }, 501, 9999, 8000), { 501: 8000, 502: 0 }));

// 3. Proportional shrink by current share, floor + largest remainder, ties by itemId asc.
// remaining 1000 split over 1:1:1 -> 333.33 each, leftover 1 bp goes to the lowest itemId.
ok(() => assert.deepEqual(allocate({ 501: 1000, 502: 1000, 503: 1000, 504: 0 }, 504, 7000, 8000)[501], 334));
ok(() => {
  const next = allocate({ 501: 1000, 502: 1000, 503: 1000, 504: 0 }, 504, 7000, 8000);
  assert.deepEqual(next, { 501: 334, 502: 333, 503: 333, 504: 7000 });
  assert.equal(sumBp(next), 8000);
});
// Larger remainder wins over lower itemId.
ok(() => {
  // shares 1:2 of 1000 remaining -> 333.33 / 666.66: floors 333 + 666, leftover 1 to 502 (remainder .66).
  assert.deepEqual(allocate({ 501: 3000, 502: 6000, 645: 0 }, 645, 7000, 8000), { 501: 333, 502: 667, 645: 7000 });
});

// 4. Cap lowered: everything shrinks proportionally and never exceeds the budget.
ok(() => assert.deepEqual(fitToBudget({ 501: 5000, 502: 3000 }, 4000), { 501: 2500, 502: 1500 }));
ok(() => assert.deepEqual(fitToBudget({ 501: 1000 }, 4000), { 501: 1000 }));
ok(() => assert.deepEqual(fitToBudget({ 501: 1000, 502: 0 }, 0), { 501: 0, 502: 0 }));
// Randomised invariant: sum <= budget, no negatives, edited value preserved when within budget.
ok(() => {
  let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 2000; i++) {
    const weights = { 501: rnd(5000), 502: rnd(5000), 503: rnd(5000), 504: rnd(5000), 645: rnd(3000) };
    const budget = rnd(8801); const id = [501, 502, 503, 504, 645][rnd(5)]; const value = rnd(9000);
    const next = allocate(weights, id, value, budget);
    assert.ok(sumBp(next) <= budget, 'sum within budget');
    assert.ok(Object.values(next).every((bp) => Number.isInteger(bp) && bp >= 0));
    assert.equal(next[id], Math.min(value, budget));
    const others = sumBp(weights) - weights[id];
    if (others > budget - next[id]) assert.equal(sumBp(next), budget, 'shrink fills the budget exactly');
    const fitted = fitToBudget(weights, budget);
    assert.ok(sumBp(fitted) <= budget);
  }
});

// 5. Config round trip: ascending itemId, zeros kept, percent with two decimals.
ok(() => assert.deepEqual(potionWeightsBlock({ 504: 500, 501: 2000, 502: 0 }),
  { version: 1, rules: [{ itemId: 501, weightPercent: 20 }, { itemId: 502, weightPercent: 0 }, { itemId: 504, weightPercent: 5 }] }));
ok(() => assert.deepEqual(weightsFromConfig({ supply: { potionWeights: { version: 1, rules: [{ itemId: 501, weightPercent: 12.34 }, { itemId: 0, weightPercent: 1 }] } } }), { 501: 1234 }));
ok(() => assert.equal(weightsFromConfig({ supply: {} }), null));
ok(() => assert.equal(weightsFromConfig({ supply: { potionWeights: { version: 2, rules: [] } } }), null));
ok(() => assert.equal(carriedBpFrom({ carriedWeight: 240, maxWeight: 2400 }), 1000));
ok(() => assert.equal(carriedBpFrom({ carriedWeight: 1, maxWeight: 3 }), 3334));
ok(() => assert.equal(carriedBpFrom(null), null));
ok(() => assert.equal(carriedBpFrom({ carriedWeight: 5, maxWeight: 0 }), null));
ok(() => assert.equal(carriedBpFrom({ carriedWeight: null, maxWeight: 2400 }), null)); // null is unknown, not 0

// 6. Error mapping: details.code and top-level codes produce Chinese messages.
ok(() => {
  const error = new ConfigApiError(422, { error: '設定驗證失敗', details: [{ path: 'supply.potionWeights', code: 'SUPPLY_WEIGHT_SUM_EXCEEDED' }] });
  assert.equal(error.code, 'SUPPLY_WEIGHT_SUM_EXCEEDED'); assert.match(error.message, /必須低於回城負重/);
});
for (const code of ['SUPPLY_WEIGHT_INVALID', 'CONFIG_EXECUTOR_UNAVAILABLE', 'SUPPLY_WEIGHT_NATIVE_UNAVAILABLE', 'SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE'])
  ok(() => assert.match(new ConfigApiError(422, { error: code }).message, /[一-鿿]/));
ok(() => { const error = new ConfigApiError(409, { error: 'CONFIG_REVISION_CONFLICT' }); assert.equal(error.conflict, true); });
ok(() => assert.match(new ConfigApiError(409, { error: '角色尚未建立' }).message, /角色尚未建立/));
ok(() => assert.match(new ConfigApiError(500, { error: 'boom', details: [{ path: 'a.b' }] }).message, /boom（a\.b）/));

// 7. Mock adapter enforces revision and the sum rule like the spec.
const mock = createMockAdapter();
const { config } = await mock.getConfig();
ok(() => assert.deepEqual(weightsFromConfig(config), { 501: 5000 }));
config.supply.potionWeights = potionWeightsBlock({ 501: 5000, 502: 4000 });
await assert.rejects(mock.putConfig({ expectedRevision: config.revision, config }), (error) => error.code === 'SUPPLY_WEIGHT_SUM_EXCEEDED'); checks++;
// A total equal to the threshold is rejected (22:13 strict-below).
config.supply.potionWeights = potionWeightsBlock({ 501: 3000, 502: 5000 });
await assert.rejects(mock.putConfig({ expectedRevision: config.revision, config }), (error) => error.code === 'SUPPLY_WEIGHT_SUM_EXCEEDED'); checks++;
// Mock carries 240/2400 = 10%, so the budget is 79% - 10% = 69% (server rule).
config.supply.potionWeights = potionWeightsBlock(allocate({ 501: 5000, 502: 0 }, 502, 5000, budgetBp(80)));
await assert.rejects(mock.putConfig({ expectedRevision: config.revision, config }), (error) => error.code === 'SUPPLY_WEIGHT_SUM_EXCEEDED'); checks++;
config.supply.potionWeights = potionWeightsBlock(allocate({ 501: 5000, 502: 0 }, 502, 5000, budgetBp(80, 1000)));
const saved = await mock.putConfig({ expectedRevision: config.revision, config });
ok(() => assert.deepEqual(weightsFromConfig(saved.config), { 501: 1900, 502: 5000 }));
ok(() => assert.notEqual(saved.execution.applied, true));
await assert.rejects(mock.putConfig({ expectedRevision: config.revision, config }), (error) => error.conflict); checks++;

// 8. User ruling 22:08. The slider input handler steps from the current weights
// (no drag-start snapshot), so a gesture is a chain of allocate()/fitToBudget() calls.
const othersOf = (weights, id) => Object.fromEntries(Object.entries(weights).filter(([key]) => key !== String(id)));
const neverGrew = (before, after) => Object.entries(before).every(([id, bp]) => after[id] <= bp);
// Rule 1: dragging left never changes any other slider.
ok(() => {
  const start = { 501: 3000, 502: 2000, 503: 1000 };
  const next = allocate(start, 502, 500, 8000);
  assert.deepEqual(othersOf(next, 502), othersOf(start, 502));
});
// Rule 2: dragging right shrinks the others only once the total would pass the cap.
ok(() => {
  const start = { 501: 3000, 502: 2000, 503: 1000 };
  assert.deepEqual(othersOf(allocate(start, 502, 4000, 8000), 502), othersOf(start, 502)); // total 8000, at cap
  const over = allocate(start, 502, 6000, 8000);
  assert.deepEqual(over, { 501: 1500, 502: 6000, 503: 500 });
});
// Rule 3: a total below the cap stays below the cap.
ok(() => {
  const next = allocate({ 501: 2000, 502: 1000 }, 501, 3000, 8000);
  assert.deepEqual(next, { 501: 3000, 502: 1000 }); assert.equal(sumBp(next), 4000);
});
// Gesture: right over the cap, then back left. Others never increase at any step.
ok(() => {
  let weights = { 501: 3000, 502: 2000, 503: 1000 };
  for (const value of [3000, 5000, 7000, 7600, 6000, 3000, 1000, 0]) {
    const next = allocate(weights, 502, value, 8000);
    assert.ok(neverGrew(othersOf(weights, 502), othersOf(next, 502)), 'others never grow at ' + value);
    assert.ok(sumBp(next) <= 8000);
    weights = next;
  }
  assert.deepEqual(weights, { 501: 300, 502: 0, 503: 100 }); // shrunk others stay shrunk; total 400 below cap
});
// Cap slider gesture: lower then raise in one drag never regrows the potions.
ok(() => {
  let weights = { 501: 5000, 502: 3000 };
  for (const budget of [6000, 4000, 6000, 8800]) {
    const next = fitToBudget(weights, budget);
    assert.ok(neverGrew(weights, next)); weights = next;
  }
  assert.deepEqual(weights, { 501: 2500, 502: 1500 });
});

// 9. User ruling 22:13.
// Rule 1: carried + sliders strictly below the threshold; max = threshold - 1%, equality forbidden.
ok(() => assert.equal(maxTotalBp(80), 7900));
ok(() => assert.equal(budgetBp(80, 1000), 6900)); // (80% - 1%) - carried 10%
ok(() => {
  // Dragging to exactly the threshold share clamps to threshold - 1% - carried.
  const next = allocate({ 501: 0 }, 501, 7000, budgetBp(80, 1000));
  assert.equal(next[501], 6900); assert.equal(estimateBp(next, 1000), 7900);
  assert.ok(estimateBp(next, 1000) < 8000, 'never equal to the threshold');
});
ok(() => {
  let seed = 11; const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let i = 0; i < 2000; i++) {
    const cap = 40 + rnd(49); const carried = rnd(9000);
    const budget = budgetBp(cap, carried);
    const weights = allocate({ 501: rnd(6000), 502: rnd(6000), 503: rnd(6000) }, [501, 502, 503][rnd(3)], rnd(9000), budget);
    if (carried < cap * 100) assert.ok(estimateBp(fitToBudget(weights, budget), carried) < cap * 100, 'strictly below threshold');
    assert.ok(sumBp(fitToBudget(weights, budget)) <= budget);
  }
});
// Rule 2: bought at exactly the slider share, no top-up; the total may stay below the cap.
const SHOP = { 501: { weight: 7, price: 50 }, 502: { weight: 10, price: 200 }, 503: { weight: 13, price: 550 } };
ok(() => {
  // max 2400: red 10% = 240 -> 34 bottles (238), orange 5% = 120 -> 12 bottles; 503 at 0 buys none.
  const plan = purchasePlan({ 501: 1000, 502: 500, 503: 0 }, { maxWeight: 2400, shop: SHOP, zeny: 1e9 });
  assert.deepEqual(plan.counts, { 501: 34, 502: 12, 503: 0 });
  assert.equal(plan.cost, 34 * 50 + 12 * 200);
});
ok(() => {
  // Leftover room under the cap is not filled: each count depends only on its own slider.
  const low = purchasePlan({ 501: 1000, 502: 500 }, { maxWeight: 2400, shop: SHOP, zeny: 1e9 });
  const more = purchasePlan({ 501: 1000, 502: 500, 503: 5000 }, { maxWeight: 2400, shop: SHOP, zeny: 1e9 });
  assert.equal(low.counts[501], more.counts[501]); assert.equal(low.counts[502], more.counts[502]);
  const boughtBp = Object.entries(low.counts).reduce((t, [id, n]) => t + n * SHOP[id].weight * 10000 / 2400, 0);
  assert.ok(boughtBp <= 1500 && boughtBp < budgetBp(80, 1000), 'total stays below the cap, no top-up');
});
ok(() => assert.equal(purchasePlan({ 501: 1000 }, { maxWeight: null, shop: SHOP, zeny: 0 }), null)); // unknown max weight
ok(() => assert.equal(purchasePlan({ 645: 1000 }, { maxWeight: 2400, shop: SHOP, zeny: 0 }), null)); // unknown price
// Rule 3: 22:08 behaviour kept under the 22:13 budget.
ok(() => {
  const budget = budgetBp(80, 1000); const start = { 501: 3000, 502: 2000, 503: 1000 };
  assert.deepEqual(othersOf(allocate(start, 502, 500, budget), 502), othersOf(start, 502)); // left: others unchanged
  assert.deepEqual(othersOf(allocate(start, 502, 2900, budget), 502), othersOf(start, 502)); // right up to the cap: unchanged
  const over = allocate(start, 502, 5000, budget); // right past the cap: others shrink, total = 69%
  assert.deepEqual(over, { 501: 1425, 502: 5000, 503: 475 }); assert.equal(sumBp(over), budget);
});
// Rule 4: estimate text = carried + sliders.
ok(() => assert.equal(estimateText({ weights: { 501: 5000 }, carriedBp: 1000 }), '預估買完後負重 60%'));
ok(() => {
  const after = allocate({ 501: 5000, 502: 0 }, 502, 5000, budgetBp(80, 1000));
  assert.deepEqual(after, { 501: 1900, 502: 5000 });
  assert.equal(estimateText({ weights: after, carriedBp: 1000 }), '預估買完後負重 79%'); // max 79%, not 80%
});
// P2: unknown carried or max weight hides the estimate instead of guessing.
ok(() => assert.equal(estimateText({ weights: { 501: 1234 }, carriedBp: null }), ''));
ok(() => assert.match(budgetText({ weights: { 501: 5000 }, carriedBp: 1000, cap: 80, budget: budgetBp(80, 1000) }), /最多 79%（回城 80%）/));
// Rule 5: Zeny tip from zeny and prices.
ok(() => {
  const plan = purchasePlan({ 501: 5000 }, { maxWeight: 2400, shop: SHOP, zeny: 1000 }); // 171 x 50 = 8550 > 1000
  assert.equal(plan.cost, 8550); assert.equal(plan.zenyShort, true);
  assert.equal(zenyText({ plan }), ZENY_SHORT_TIP + '（需要 8,550，持有 1,000 Zeny）');
  assert.equal(ZENY_SHORT_TIP, 'Zeny 不足，實際購買量會少於設定');
});
ok(() => {
  const exact = purchasePlan({ 501: 5000 }, { maxWeight: 2400, shop: SHOP, zeny: 8550 });
  assert.equal(exact.zenyShort, false); assert.equal(zenyText({ plan: exact }), '');
  assert.equal(zenyText({ plan: null }), ''); // unknown zeny or prices: no tip
  assert.equal(purchasePlan({ 501: 5000 }, { maxWeight: 2400, shop: SHOP, zeny: null }).zenyShort, false);
});
// API layer: display fields come only from the GET /api/config payload; unknown stays null.
ok(() => {
  const empty = supplyFacts({ config: {} });
  assert.deepEqual(empty, { carriedWeight: null, maxWeight: null, zeny: null, supplyShop: {} });
  assert.equal(carriedBpFrom(empty), null);
  assert.equal(purchasePlan({ 501: 1000 }, { maxWeight: empty.maxWeight, shop: empty.supplyShop, zeny: empty.zeny }), null);
});
ok(() => {
  const facts = supplyFacts({ carriedWeight: 240, maxWeight: 2400, zeny: 99, supplyShop: { 501: { name: '紅色藥水', weight: 7, price: 50 }, 502: { name: 'x', weight: 0, price: 1 } } });
  assert.deepEqual(facts, { carriedWeight: 240, maxWeight: 2400, zeny: 99, supplyShop: { 501: { name: '紅色藥水', weight: 7, price: 50 } } });
  assert.equal(carriedBpFrom(facts), 1000);
});
ok(() => {
  // maxWeight null makes carriedWeight unusable; null fields never become 0.
  assert.equal(supplyFacts({ carriedWeight: 240, maxWeight: null }).carriedWeight, null);
  assert.equal(supplyFacts({ carriedWeight: null, maxWeight: 2400 }).carriedWeight, null);
  assert.equal(supplyFacts({ zeny: -1 }).zeny, null);
});
const mockFacts = supplyFacts(await createMockAdapter({ zeny: 1000 }).getConfig());
ok(() => {
  assert.equal(carriedBpFrom(mockFacts), 1000); assert.equal(mockFacts.zeny, 1000);
  assert.equal(purchasePlan({ 501: 5000 }, { maxWeight: mockFacts.maxWeight, shop: mockFacts.supplyShop, zeny: mockFacts.zeny }).zenyShort, true);
  assert.equal(carriedBpFrom(supplyFacts({ ...mockFacts, carriedWeight: null })), null);
});

// Legacy migration proposal seeds sliders; disabled non-potion rows create no rule.
ok(() => {
  const proposal = { reduced: true, potionWeights: { version: 1, rules: [{ itemId: 501, weightPercent: 12.5 }] } };
  assert.deepEqual(migrationSeed({ supply: {} }, { weightMigration: proposal }), { weights: { 501: 1250 }, reduced: true });
  assert.equal(migrationSeed({ supply: { potionWeights: { version: 1, rules: [] } } }, { weightMigration: proposal }), null);
  assert.equal(migrationSeed({ supply: {} }, {}), null);
  assert.deepEqual(migrationSeed({ supply: {} }, { weightMigration: { code: 'SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE' } }), { unavailable: true });
  const facts = { version: 1, maxWeight: 20000, rules: [{ itemId: 501, potion: true, itemWeight: 100 }, { itemId: 1750, potion: false, itemWeight: 1 }] };
  const config = { supply: { weightTriggerPercent: 80, services: { buy: { rules: [
    { item: '501', maxAmount: 10 }, { item: '1750', disabled: true, maxAmount: 0 }] } } } };
  assert.deepEqual(migratePotionWeights(config, facts).potionWeights.rules.map((r) => r.itemId), [501]);
});

console.log('supply weight alloc: '+ checks + ' checks passed');
