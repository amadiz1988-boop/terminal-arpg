// W3-HF exercises the real UI and server seams; only DOM, storage and transport are doubles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { defaultCanonicalConfig, validateCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { migratePotionWeights, supplyWeightCommandEnabled, validatePotionWeights } from '../ops/ro-stack/dashboard/supply-weight-policy.mjs';

const dashboard = readFileSync(process.env.W3_HF_DASHBOARD ?? new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const declaration = (name, next) => dashboard.slice(dashboard.indexOf(`async function ${name}(`), dashboard.indexOf(`\nasync function ${next}(`));
const facts = { version: 1, maxWeight: 20000, carriedWeight: 0,
  rules: [{ itemId: 501, potion: true, itemWeight: 70, price: 50 }] };
const legacy = () => {
  const config = defaultCanonicalConfig(2);
  config.supply.services.buy.rules[0].item = '501';
  config.supply.services.buy.rules[0].minAmount = 10;
  config.supply.services.buy.rules[0].maxAmount = 100;
  return config;
};
async function withFlag(flag, work) {
  const previous = process.env.PA_SUPPLY_WEIGHT_V1_ENABLED;
  process.env.PA_SUPPLY_WEIGHT_V1_ENABLED = flag;
  try { return await work(); }
  finally { if (previous === undefined) delete process.env.PA_SUPPLY_WEIGHT_V1_ENABLED; else process.env.PA_SUPPLY_WEIGHT_V1_ENABLED = previous; }
}
async function execution(config, ready = true) {
  const deps = { nativeSupplyPolicyCommandEnabled: true, configOnlyExecution: () => ({}),
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
    SERVER_AGENT_OWNER: 'SERVER_AGENT', getOwnershipStatus: async () => ({ agentMode: 'AUTO_FARM',
      targetRules: { supplyPolicy: nativeSupplyPolicy(config), supplyWeightContractVersion: ready ? 1 : 0, supplyWeightFacts: facts } }),
    nativeSupplyPolicy, m1ConfigExecutionCapabilities, isDeepStrictEqual, migratePotionWeights, supplyWeightCommandEnabled };
  const run = new Function('deps', `const {${Object.keys(deps).join(',')}} = deps; return (${declaration('nativeSupplyConfigExecution', 'configureSavedNativeSupplyPolicy')});`)(deps);
  return run({ characterId: 7 }, config);
}

let caseId = 0;
async function ui(config, exec) {
  const handlers = {}, requests = [];
  const root = { innerHTML: '', dataset: {}, addEventListener: (kind, handler) => { handlers[kind] = handler; },
    querySelectorAll: () => [], querySelector: () => null };
  globalThis.window = globalThis;
  globalThis.document = { createElement: () => ({ addEventListener() {}, innerHTML: '' }), body: { append() {} } };
  globalThis.fetch = async () => ({ ok: false });
  globalThis.dispatchEvent = () => true;
  const original = new URL('../ops/ro-stack/dashboard/hunt-settings.js', import.meta.url);
  const source = readFileSync(process.env.W3_HF_UI ?? original, 'utf8')
    .replace(/from '(\.\/[^']+)'/g, (_match, path) => `from '${new URL(path, original).href}'`);
  await import(`data:text/javascript;base64,${Buffer.from(source + `\n// case ${caseId++}`).toString('base64')}`);
  let complete;
  const saved = new Promise(resolve => { complete = resolve; });
  await globalThis.GhostIslandHuntSettings.mount(root, { adapter: {
    getConfig: async () => ({ config, execution: exec, maxWeight: facts.maxWeight, carriedWeight: 0 }),
    putConfig: async body => {
      requests.push(body);
      // Same schema/capability/policy validators as production. A bad request throws, it is not counted as confirmation.
      assert.deepEqual(validateCanonicalConfig(body.config), []);
      assert.equal(configWriteAdmission(config, body.config, exec).ok, true);
      if (body.config.supply.potionWeights !== undefined) {
        assert.equal(supplyWeightCommandEnabled(), true, 'production rejects weights while rollout is off');
        assert.deepEqual(validatePotionWeights(body.config.supply.potionWeights, body.config.supply.weightTriggerPercent), []);
      }
      const policy = nativeSupplyPolicy(body.config);
      assert.ok(Array.isArray(policy.buyRules));
      complete(body);
      return { config: body.config, execution: { ...exec, applied: true } };
    },
  } });
  const click = dataset => handlers.click({ target: { matches: () => false, closest: () => ({ dataset, disabled: false }) } });
  return { root, requests, click, saved, handlers };
}

for (const [flag, ready] of [['0', true], ['1', false], ['1', true]]) {
  test(`W3-HF server proposal flag=${flag}, Native ready=${ready}`, () => withFlag(flag, async () => {
    const result = await execution(legacy(), ready);
    if (flag === '1' && ready) assert.deepEqual(result.weightMigration, migratePotionWeights(legacy(), facts));
    else assert.equal(result.weightMigration, null, 'no percentage proposal without the attested capability');
  }));
}

for (const flag of ['0', '1']) {
  test(`W3-HF real supply UI load/edit/save flag=${flag}`, { timeout: 3000 }, () => withFlag(flag, async () => {
    const config = legacy();
    const exec = await execution(config);
    // An older server's proposal must not override the client's capability gate either.
    exec.weightMigration = migratePotionWeights(config, facts);
    const page = await ui(config, exec);
    page.click({ tab: 'supply' });
    if (flag === '0') {
      assert.doesNotMatch(page.root.innerHTML, /data-sw=|data-swn=|已由舊瓶數換算/);
      assert.match(page.root.innerHTML, /supply.buy.501/);
      page.click({ step: '10', k: 'supply.buy.501', min: '0', max: '500' });
    } else assert.match(page.root.innerHTML, /data-sw=/);
    page.click({ save: '' });
    const body = await page.saved;
    assert.equal(page.requests.length, 1);
    assert.equal(body.expectedRevision, 2);
    if (flag === '0') {
      assert.equal(Object.hasOwn(body.config.supply, 'potionWeights'), false, 'legacy PUT retains the old shape');
      assert.equal(body.config.supply.services.buy.rules.find(row => row.item === '501').maxAmount, 110);
    } else assert.deepEqual(body.config.supply.potionWeights.rules.find(row => row.itemId === 501), { itemId: 501, weightPercent: 35 });
  }));
}

test('W3-HF flag off reset/save never creates potionWeights', { timeout: 3000 }, () => withFlag('0', async () => {
  const config = legacy();
  const page = await ui(config, await execution(config));
  page.click({ reset: '' }); page.click({ save: '' });
  assert.equal(Object.hasOwn((await page.saved).config.supply, 'potionWeights'), false);
}));
