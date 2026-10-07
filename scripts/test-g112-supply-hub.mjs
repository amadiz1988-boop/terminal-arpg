import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { buildTerminalRoute, buildWarpGraph } from '../ops/ro-stack/persistent-agent/map-route.mjs';
import { SUPPLY_TOWN_SERVICES, SUPPLY_TOWN_STORAGE } from '../ops/ro-stack/persistent-agent/supply-town-services.mjs';

// Execute the actual Dashboard functions without starting services or writing fixtures.
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function buildCanonicalFarmRules(');
const end = source.indexOf('// True when the character is owned', start);
assert.ok(start > 0 && end > start);
const body = source.slice(start, end);
const merchant = JSON.parse(await readFile(new URL('../ops/ro-stack/world-tree-services/services/merchant.json', import.meta.url)));
const storage = JSON.parse(await readFile(new URL('../ops/ro-stack/world-tree-services/services/kafra.json', import.meta.url)));
const plain = value => JSON.parse(JSON.stringify(value));
function setup({ save = { map: 'payon' }, enabled = true, flag = true, graph = new Map(), failure } = {}) {
  let reads = 0;
  const api = runInNewContext(body + '\n({ buildCanonicalFarmRules, nativeSupplyServicePlan })', {
    Map, Number, Object, SUPPLY_TOWN_SERVICES, SUPPLY_TOWN_STORAGE, buildTerminalRoute,
    instancesRoot: 'unused', nativeSupplyPolicyCommandEnabled: flag,
    loadCanonicalConfig: async () => ({ config: { combat: { profile: 'NORMAL' } } }),
    resolveFarmExecutionProfile: () => ({ ok: true, payload: { skillEnabled: false } }),
    nativeSupplyPolicy: () => ({ enabled }),
    readCharacterSavePoint: async () => { reads++; if (failure === 'save') throw Error('save unavailable'); return save; },
    serverAgentWarpGraph: async () => { if (failure === 'graph') throw Error('graph unavailable'); return graph; },
    HttpError: class extends Error { constructor(status, message) { super(message); this.status = status; } },
    console: { warn() {} },
  });
  return { ...api, reads: () => reads };
}
const account = { accountId: 1, characterId: 2 };
function hub(plan) {
  assert.equal(plan.shopNpcName, merchant.npcId);
  assert.equal(plan.storageNpcName, storage.npcId);
  assert.equal(plan.storageMenuIndex, 1);
  assert.deepEqual(plain(plan.shopServiceRoute), [{ map: 'g8l_hub', x: merchant.position.approachX, y: merchant.position.approachY }]);
  assert.deepEqual(plain(plan.storageServiceRoute), [{ map: 'g8l_hub', x: storage.position.approachX, y: storage.position.approachY }]);
}
let checks = 0;
for (const options of [{}, { enabled: false }, { flag: false }, { save: null },
  { save: { map: 'unsupported' } }, { failure: 'save' }, { failure: 'graph' },
  { save: { map: 'prontera' } }]) {
  const api = setup(options);
  hub(await api.nativeSupplyServicePlan(account));
  assert.equal(api.reads(), 0, 'normal supply does not read the savepoint');
  const rules = await api.buildCanonicalFarmRules(account, { targetMap: 'prt_fild08', deathSupplyServicePlan: { spoofed: true } });
  hub(rules);
  assert.equal(rules.targetMap, 'prt_fild08');
  assert.deepEqual(plain(rules.supplyServiceRoute), plain(rules.shopServiceRoute));
  assert.equal(rules.supplyNpcName, merchant.npcId);
  if (options.save !== undefined || options.failure) {
    assert.equal(Object.hasOwn(rules, 'deathSupplyServicePlan'), false, 'unavailable death plan never blocks farm or preserves caller data');
  } else {
    const death = rules.deathSupplyServicePlan;
    assert.equal(death.shopNpcName, SUPPLY_TOWN_SERVICES.payon.npc);
    assert.equal(death.storageNpcName, SUPPLY_TOWN_STORAGE.payon.npc);
    assert.equal(death.storageMenuIndex, 2);
    assert.deepEqual(plain(death.shopServiceRoute), [{ map: 'payon', x: 159, y: 96 }]);
    assert.deepEqual(plain(death.supplyServiceRoute), plain(death.shopServiceRoute));
    assert.equal(death.supplyNpcName, death.shopNpcName);
  }
  checks++;
}
// A saved town with an indoor merchant retains its physical warp route.
const graph = buildWarpGraph([{ map: 'prontera', x: 100, y: 100, to: 'prt_in', toX: 1, toY: 1, name: 'fixture', xs: 1, ys: 1 }]);
const rules = await setup({ save: { map: 'prontera' }, graph }).buildCanonicalFarmRules(account, {});
hub(rules);
assert.deepEqual(plain(rules.deathSupplyServicePlan.shopServiceRoute), buildTerminalRoute(graph, 'prontera', 'prt_in', 126, 76));
assert.equal(rules.deathSupplyServicePlan.shopNpcName, SUPPLY_TOWN_SERVICES.prontera.npc);
assert.doesNotMatch(body, /SUPPLY_HOME_REQUIRED/);
console.log(`G112_SUPPLY_HUB_PASS scenarios=${checks + 1}`);
