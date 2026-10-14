// G8L-222 supply weight allocation contract (API_SPEC "總和與 UI 縮減").
import assert from 'node:assert/strict';
import { allocate, bagBpFrom, budgetBp, fitToBudget, fromBp, potionWeightsBlock, sumBp, toBp, weightsFromConfig } from '../ops/ro-stack/dashboard/supply-weight-alloc.mjs';
import { ConfigApiError, createMockAdapter } from '../ops/ro-stack/dashboard/supply-weight-api.mjs';

let checks = 0;
const ok = (fn) => { fn(); checks++; };

// 1. Units: 0.01% = 1 bp, 80% = 8000 bp.
ok(() => assert.equal(toBp(80), 8000));
ok(() => assert.equal(toBp(12.34), 1234));
ok(() => assert.equal(toBp(-3), 0));
ok(() => assert.equal(toBp('x'), 0));
ok(() => assert.equal(fromBp(1234), 12.34));
ok(() => assert.equal(budgetBp(80), 8000));
ok(() => assert.equal(budgetBp(99), 8800)); // cap clamps to 40..88
ok(() => assert.equal(budgetBp(80, 1000.2), 6999)); // bag share rounds up, never under-counts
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
ok(() => assert.equal(bagBpFrom({ currentWeight: 240, maxWeight: 2400 }), 1000));
ok(() => assert.equal(bagBpFrom({ currentWeight: 1, maxWeight: 3 }), 3334));
ok(() => assert.equal(bagBpFrom(null), null));
ok(() => assert.equal(bagBpFrom({ currentWeight: 5, maxWeight: 0 }), null));

// 6. Error mapping: details.code and top-level codes produce Chinese messages.
ok(() => {
  const error = new ConfigApiError(422, { error: '設定驗證失敗', details: [{ path: 'supply.potionWeights', code: 'SUPPLY_WEIGHT_SUM_EXCEEDED' }] });
  assert.equal(error.code, 'SUPPLY_WEIGHT_SUM_EXCEEDED'); assert.match(error.message, /總和超過負重上限/);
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
config.supply.potionWeights = potionWeightsBlock(allocate({ 501: 5000, 502: 0 }, 502, 5000, 8000));
const saved = await mock.putConfig({ expectedRevision: config.revision, config });
ok(() => assert.deepEqual(weightsFromConfig(saved.config), { 501: 3000, 502: 5000 }));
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

console.log('supply weight alloc: '+ checks + ' checks passed');
