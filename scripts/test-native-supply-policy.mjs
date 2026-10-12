import assert from 'node:assert/strict';
import { configCapability, M1_EXECUTOR_PATHS, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';

const attestedPaths = M1_EXECUTOR_PATHS.filter((path) => path.startsWith('supply.'));
assert.deepEqual(attestedPaths, [
  'supply.enabled', 'supply.services.buy.enabled', 'supply.services.buy.rules',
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
assert.deepEqual([policy.enabled, policy.storageEnabled, policy.sellEnabled, policy.buyEnabled],
  [true, true, false, true]); // Hunt Settings V3: supply on, store only, never sell.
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
config.supply.enabled = true;
config.supply.services.storage.enabled = false;
config.supply.services.sell.enabled = false;
config.supply.services.buy.enabled = false;
const disabledServices = nativeSupplyPolicy(config);
assert.deepEqual([disabledServices.enabled, disabledServices.storageEnabled,
  disabledServices.sellEnabled, disabledServices.buyEnabled], [true, false, false, false]);
assert.deepEqual(disabledServices.buyRules.map((row) => row.itemId), [501]);
config.supply.services.buy.enabled = 'false';
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);
config.supply.services.buy.enabled = false;
config.supply.itemRules.push({ ...config.supply.itemRules.at(-1) });
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);
config.supply.itemRules.pop();
config.supply.services.buy.rules[0].maxAmount = 0;
assert.throws(() => nativeSupplyPolicy(config), /SUPPLY_POLICY_UNAVAILABLE/);
console.log('NATIVE_SUPPLY_POLICY_SOURCE_PASS cases=14');
