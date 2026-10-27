import assert from 'node:assert/strict';
import { configCapability, M1_EXECUTOR_PATHS, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';

const attestedPaths = M1_EXECUTOR_PATHS.filter((path) => path.startsWith('supply.'));
assert.deepEqual(attestedPaths, [
  'supply.services.buy.enabled', 'supply.services.buy.rules',
  'supply.weightTriggerPercent', 'supply.inventorySlotTrigger',
  'supply.services.storage.enabled', 'supply.services.sell.enabled', 'supply.itemRules',
]);
const attestation = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true) };
for (const path of [
  'supply.weightTriggerPercent', 'supply.inventorySlotTrigger',
  'supply.services.storage.enabled', 'supply.services.sell.enabled', 'supply.itemRules',
]) assert.equal(configCapability(attestation, path), 'SUPPORTED', path);
for (const path of [
  'supply.services.storage.npc', 'supply.services.sell.npc',
  'supply.services.withdraw.enabled', 'supply.services.withdraw.rules',
]) assert.equal(configCapability(attestation, path), 'PARTIAL', path);

const config = defaultCanonicalConfig();
const policy = nativeSupplyPolicy(config);
assert.deepEqual([Object.hasOwn(policy, 'enabled'), policy.storageEnabled, policy.sellEnabled, policy.buyEnabled],
  [false, true, false, true]); // W2: no player supply switch, store only, never sell.
assert.equal(policy.weightTriggerPercent, 80);
assert.equal(policy.inventorySlotTrigger, 95);
assert.deepEqual(policy.itemRules[0], { itemId: 0, keepAmount: 0, storage: true, sell: false });
assert.deepEqual(policy.itemRules.find((row) => row.itemId === 501),
  { itemId: 501, keepAmount: 30000, storage: false, sell: false });
assert.deepEqual(policy.buyRules.map((row) => row.itemId), [501]);
config.supply.itemRules.push({ ...config.supply.itemRules[0], item: '909',
  keepAmount: 3, storage: false, sell: true });
assert.deepEqual(nativeSupplyPolicy(config).itemRules.find((row) => row.itemId === 909),
  { itemId: 909, keepAmount: 3, storage: false, sell: true });
const custom = config.supply.itemRules.at(-1);
custom.storage = true;
assert.deepEqual(nativeSupplyPolicy(config).itemRules.find((row) => row.itemId === 909),
  { itemId: 909, keepAmount: 3, storage: true, sell: true });
custom.storage = false;
custom.item = 'unknown';
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);
custom.item = '909';
config.supply.services.storage.enabled = false;
config.supply.services.sell.enabled = false;
config.supply.services.buy.enabled = false;
const disabledServices = nativeSupplyPolicy(config);
assert.deepEqual([Object.hasOwn(disabledServices, 'enabled'), disabledServices.storageEnabled,
  disabledServices.sellEnabled, disabledServices.buyEnabled], [false, false, false, false]);
assert.deepEqual(disabledServices.buyRules.map((row) => row.itemId), [501]);
config.supply.services.buy.enabled = 'false';
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);
config.supply.services.buy.enabled = false;
config.supply.itemRules.push({ ...config.supply.itemRules.at(-1) });
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);
config.supply.itemRules.pop();
config.supply.services.buy.rules[0].maxAmount = 0;
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);

// fix5/fix6 (N1 runtime D2, N1 fix4 REPORT "給 W1 fix5"): a 0% / disabled consumable row is still sent, as a 0 row
// `{itemId, minAmount:0, maxAmount:0}` with NO `disabled` key (Native rejects the whole policy on a `disabled` key), so
// Native can keep it out of storage and not buy it. Enabled rows keep their exact old shape.
{
  const withRows = (rows, withdrawRows = []) => {
    const next = defaultCanonicalConfig();
    const base = next.supply.services.buy.rules[0];
    next.supply.services.buy.rules = rows.map(([item, disabled, minAmount, maxAmount]) => ({ ...base, item, disabled, minAmount, maxAmount }));
    next.supply.services.withdraw.rules = withdrawRows.map(([item, disabled, minAmount, maxAmount]) => ({ ...base, item, disabled, minAmount, maxAmount }));
    return next;
  };
  const mixed = nativeSupplyPolicy(withRows([['501', false, 10, 100], ['502', true, 5, 40], ['645', true, 0, 20]]));
  assert.deepEqual(mixed.buyRules, [
    { itemId: 501, minAmount: 10, maxAmount: 100 },
    { itemId: 502, minAmount: 0, maxAmount: 0 },
    { itemId: 645, minAmount: 0, maxAmount: 0 }], 'disabled rows are sent as 0 rows; no row has a disabled key');
  assert.equal(mixed.buyRules.some((row) => Object.hasOwn(row, 'disabled')), false);
  const allOff = nativeSupplyPolicy(withRows([['501', true, 10, 100]]));
  assert.deepEqual(allOff.buyRules, [{ itemId: 501, minAmount: 0, maxAmount: 0 }], 'the converted "all 0%" row is not dropped');
  // A disabled row never drives the combined healing threshold (it is not bought).
  assert.equal(nativeSupplyPolicy(withRows([['501', false, 10, 100], ['502', true, 90, 100]]), { healTotal: true }).healTotalBelow, 10);
  assert.equal(Object.hasOwn(nativeSupplyPolicy(withRows([['501', true, 10, 100]]), { healTotal: true }), 'healTotalBelow'), false);
  // Disabled rows still count toward the same validity limits as enabled ones.
  assert.throws(() => nativeSupplyPolicy(withRows([['501', true, 10, 0]])), /SUPPLY_POLICY_UNAVAILABLE/);
  assert.throws(() => nativeSupplyPolicy(withRows(Array.from({ length: 33 }, (_, index) => [String(500 + index), true, 1, 2]))), /SUPPLY_POLICY_UNAVAILABLE/);
  // Weight mode: buy and withdraw lists both keep the disabled rows (buy sorted by item id, withdraw as saved), weights stay as the player set them.
  const weighted = withRows([['645', true, 0, 20], ['501', false, 10, 100]], [['501', false, 0, 30], ['502', true, 5, 30]]);
  weighted.supply.services.withdraw.enabled = true;
  weighted.supply.potionWeights = { version: 1, rules: [{ itemId: 501, weightPercent: 30 }, { itemId: 502, weightPercent: 0 }, { itemId: 645, weightPercent: 0 }] };
  const weightPolicy = nativeSupplyPolicy(weighted, { weightSupported: true });
  assert.deepEqual(weightPolicy.buyRules, [
    { itemId: 501, minAmount: 10, maxAmount: 100 }, { itemId: 645, minAmount: 0, maxAmount: 0 }]);
  assert.deepEqual(weightPolicy.withdrawRules, [
    { itemId: 501, minAmount: 0, maxAmount: 30 }, { itemId: 502, minAmount: 0, maxAmount: 0 }]);
  // No row sent to Native, in any list, carries a disabled key (Native rejects the whole policy on one).
  for (const policy of [mixed, allOff, weightPolicy])
    for (const row of [...policy.buyRules, ...(policy.withdrawRules ?? [])])
      assert.equal(Object.hasOwn(row, 'disabled'), false, JSON.stringify(row));
  // A 0 row is always min 0 / max 0 (Native: max 0 pairs only with min 0), however large the saved disabled amounts were.
  for (const row of [...weightPolicy.buyRules, ...weightPolicy.withdrawRules].filter((r) => r.itemId === 502 || r.itemId === 645))
    assert.deepEqual([row.minAmount, row.maxAmount], [0, 0]);
  assert.deepEqual(weightPolicy.potionWeights.rules.filter((r) => r.weightPercent === 0).map((r) => r.itemId), [502, 645], 'weight-mode 0% rows are still sent');
  // The service-level buy switch (storage-only players) is unchanged: buyEnabled false, rows still listed.
  const noBuy = withRows([['501', false, 10, 100]]);
  noBuy.supply.services.buy.enabled = false;
  assert.deepEqual([nativeSupplyPolicy(noBuy).buyEnabled, nativeSupplyPolicy(noBuy).buyRules.length], [false, 1]);
}
console.log('NATIVE_SUPPLY_POLICY_SOURCE_PASS cases=23');
