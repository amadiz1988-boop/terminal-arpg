import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import test from 'node:test';
import {defaultCanonicalConfig, defaultConfigRow} from '../ops/ro-stack/dashboard/config-schema.mjs';
import {nativeSupplyPolicy} from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import {migratePotionWeights} from '../ops/ro-stack/dashboard/supply-weight-policy.mjs';

// Exercise the actual Dashboard function without executing its server/DB startup.
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const begin = source.indexOf('async function nativeSupplyConfigExecution(');
const end = source.indexOf('\nasync function configureSavedNativeSupplyPolicy(', begin);
assert.ok(begin >= 0 && end > begin);
const factory = new Function('deps', `const {nativeSupplyPolicyCommandEnabled,
  configOnlyExecution, readCharacterControllerStatus, SERVER_AGENT_OWNER,
  getOwnershipStatus, nativeSupplyPolicy, m1ConfigExecutionCapabilities, isDeepStrictEqual, migratePotionWeights} = deps;
  return (${source.slice(begin, end)});`);
const config = defaultCanonicalConfig();
config.supply.services.buy.rules.push({...defaultConfigRow('buy'), item:'502', minAmount:5, maxAmount:20});
const expected = nativeSupplyPolicy(config, {healTotal:true});
const sorted = value => Array.isArray(value) ? value.map(sorted) :
  value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])])) : value;
const run = (policy, overrides={}) => factory({
  nativeSupplyPolicyCommandEnabled:true,
  configOnlyExecution:()=>({applied:false,controller:'CONFIG_ONLY',reason:'CONFIG_ONLY_NO_EXECUTOR_COMMAND'}),
  readCharacterControllerStatus:async()=>({available:true,controller:'SERVER_AGENT'}),
  SERVER_AGENT_OWNER:'SERVER_AGENT',
  getOwnershipStatus:async()=>({agentMode:'AUTO_FARM',targetRules:{supplyPolicy:policy}}),
  nativeSupplyPolicy: c=>nativeSupplyPolicy(c,{healTotal:true}),
  m1ConfigExecutionCapabilities:()=>({}), isDeepStrictEqual, migratePotionWeights, ...overrides,
})({characterId:150105},config);

test('Native sorted object keys confirm the saved policy', async()=>{
  assert.notEqual(JSON.stringify(sorted(expected)),JSON.stringify(expected));
  const result=await run(sorted(expected));
  assert.equal(result.applied,true); assert.equal(result.reason,null);
});
for(const [name,mutate] of [
  ['value',p=>{p.weightTriggerPercent++;}],
  ['type',p=>{p.weightTriggerPercent=String(p.weightTriggerPercent);}],
  ['array order',p=>{p.buyRules.reverse();}],
  ['missing field',p=>{delete p.healTotalBelow;}],
  ['null field',p=>{p.healTotalBelow=null;}],
])test(`Different ${name} stays unconfirmed`,async()=>{
  const policy=structuredClone(expected);mutate(policy);
  const result=await run(policy);
  assert.equal(result.applied,false);assert.equal(result.reason,'POLICY_NOT_YET_CONFIRMED');
});
test('Missing active policy stays unconfirmed',async()=>{
  assert.equal((await run(null)).reason,'POLICY_NOT_YET_CONFIRMED');
});
test('Idle retains next-farm status even with matching stored rules',async()=>{
  const result=await run(expected,{getOwnershipStatus:async()=>({agentMode:'PERSISTENT_IDLE',targetRules:{supplyPolicy:expected}})});
  assert.equal(result.applied,false);assert.equal(result.reason,'SAVED_FOR_NEXT_FARM');
});
test('Disabled feature retains config-only guard',async()=>{
  assert.equal((await run(expected,{nativeSupplyPolicyCommandEnabled:false})).reason,'CONFIG_ONLY_NO_EXECUTOR_COMMAND');
});
for(const controller of [{available:false,controller:'SERVER_AGENT'},{available:true,controller:'OTHER'}])
  test(`Unavailable controller ${JSON.stringify(controller)} stays unavailable`,async()=>{
    assert.equal((await run(expected,{readCharacterControllerStatus:async()=>controller})).reason,'NATIVE_SUPPLY_POLICY_UNAVAILABLE');
  });
test('Missing ownership preserves unavailable reason',async()=>{
  assert.equal((await run(expected,{getOwnershipStatus:async()=>null})).reason,'SUPPLY_STATE_UNAVAILABLE');
});
test('Ownership read failure preserves unavailable reason',async()=>{
  assert.equal((await run(expected,{getOwnershipStatus:async()=>{throw Error('read failed');}})).reason,'SUPPLY_STATE_UNAVAILABLE');
});
