// W3-HF exercises the real UI and server seams; only DOM, storage location and transport are doubles.
// W3-HF2 M2 (review-sol REVIEW.md M2): the PUT double runs the real savePlayerConfig cut out of dashboard.mjs (real schema,
// facts membership / potion / positive weight, carried basis, configWriteAdmission, nativeSupplyPolicy) over the real config
// storage in a temp dir, so a payload the production entry refuses can never count as saved. Native is not simulated: the
// configure_supply_policy command is only recorded as QUEUED, never CONFIRMED.
import test from 'node:test';
import { farmSkillPlan } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { canonicalToOpenKorePreview, defaultConfigRow, defaultCanonicalConfig, validateCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { loadCanonicalConfig, saveCanonicalConfig } from '../ops/ro-stack/dashboard/config-storage.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { carriedBasisPoints, migratePotionWeights, supplyWeightCommandEnabled, validatePotionWeights } from '../ops/ro-stack/dashboard/supply-weight-policy.mjs';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';

const dashboard = readFileSync(process.env.W3_HF_DASHBOARD ?? new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
// A top-level declaration ends at the first line that is exactly "}".
const topLevel = (head) => {
  const start = dashboard.indexOf(`\n${head}`);
  assert.ok(start >= 0, `declaration: ${head}`);
  return dashboard.slice(start + 1, dashboard.indexOf('\n}\n', start) + 2);
};
const between = (start, end) => {
  const a = dashboard.indexOf(start), b = dashboard.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `source seam: ${start}`);
  return dashboard.slice(a, b);
};
const HttpError = runInNewContext(between('class HttpError extends Error {', '\nconst serviceEntryAdmission') + '\nHttpError');

// Native b7ef86d5 configure_supply_policy (persistent_agent.cpp:13116-13144): facts = the buy rules' items plus every Hub merchant
// item with a weight that m1_combat_continuity_buy_item admits (IT_HEALING, not 601/602); weights and prices from item_db_usable.yml
// and g8l_service_hub_merchant.txt. 645/656/657 are IT_USABLE buff potions, so Native never lists them as potions.
const shop = [[501, 70, 10], [502, 100, 50], [503, 130, 180], [504, 150, 1200]];
const facts = { version: 1, maxWeight: 20000, carriedWeight: 0,
  rules: shop.map(([itemId, itemWeight, price]) => ({ itemId, itemWeight, potion: true, name: `item ${itemId}`, price })) };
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

// One character's server: the real nativeSupplyConfigExecution / configureSavedNativeSupplyPolicy / savePlayerConfig over the
// real config storage. Ownership reads return what Native last wrote (target_rules with the facts).
function server({ config = legacy(), ready = true, factsValue = facts } = {}) {
  const instancesRoot = mkdtempSync(join(tmpdir(), 'w3hf-supply-'));
  const account = { accountId: 3, characterId: 7 };
  const commands = [];
  let saved = config;
  const context = {
    HttpError, farmSkillPlan, validateCanonicalConfig, loadCanonicalConfig, saveCanonicalConfig, canonicalToOpenKorePreview, configWriteAdmission,
    m1ConfigExecutionCapabilities, nativeSupplyPolicy, migratePotionWeights, supplyWeightCommandEnabled, validatePotionWeights,
    carriedBasisPoints, isDeepStrictEqual, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit, instancesRoot,
    nativeSupplyPolicyCommandEnabled: true, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    queueActiveFarmAvoidUpdate: async () => null, // avoid-list apply is its own step after the save (G8L-211)
    readCharacterControllerStatus: async () => ({ available: true, controller: 'SERVER_AGENT' }),
    getOwnershipStatus: async () => ({ agentMode: 'AUTO_FARM', targetRules: { supplyPolicy: nativeSupplyPolicy(saved),
      supplyWeightContractVersion: ready ? 1 : 0, supplyWeightFacts: factsValue } }),
    readAgentStateRow: async () => ({ accountId: account.accountId, revision: 40 }),
    queueOwnershipCommand: async (_account, _charId, command) => {
      const row = { ...command, commandId: `cmd-${commands.length + 1}`, status: 'QUEUED' };
      commands.push(row);
      return row;
    },
    waitForResetCommand: async (_account, _charId, commandId) => commands.find(row => row.commandId === commandId),
  };
  const api = runInNewContext([
    between('const configOnlyExecution = ', '\n\nasync function nativeSupplyConfigExecution('),
    topLevel('async function nativeSupplyConfigExecution('),
    topLevel('async function configureSavedNativeSupplyPolicy('),
    topLevel('function farmSkillNotices('),
    topLevel('async function savePlayerConfig('),
    '({ nativeSupplyConfigExecution, savePlayerConfig })',
  ].join('\n'), context);
  return {
    account, commands, instancesRoot,
    async seed() {
      // the stored config the page loads (revision 2), written by the real storage
      const first = await saveCanonicalConfig({ instancesRoot, ...account, config: { ...config, revision: 0 }, expectedRevision: 0 });
      saved = (await saveCanonicalConfig({ instancesRoot, ...account, config: first.config, expectedRevision: 1 })).config;
      return saved;
    },
    execution: (current = saved) => api.nativeSupplyConfigExecution(account, current),
    async save(body) {
      const result = await api.savePlayerConfig(account, body);
      saved = result.config;
      return result;
    },
    done: () => rmSync(instancesRoot, { recursive: true, force: true }),
  };
}
const outcome = promise => promise.then(value => ({ value }), error => ({ error }));

let caseId = 0;
async function ui(config, exec, save) {
  const handlers = {}, requests = [];
  const root = { innerHTML: '', dataset: {}, addEventListener: (kind, handler) => { handlers[kind] = handler; },
    querySelectorAll: () => [], querySelector: () => null };
  const events = new EventTarget();
  globalThis.window = globalThis;
  globalThis.document = { createElement: () => ({ addEventListener() {}, innerHTML: '' }), body: { append() {} } };
  globalThis.fetch = async () => ({ ok: false });
  globalThis.addEventListener = events.addEventListener.bind(events);
  globalThis.removeEventListener = events.removeEventListener.bind(events);
  globalThis.dispatchEvent = events.dispatchEvent.bind(events);
  const original = new URL('../ops/ro-stack/dashboard/hunt-settings.js', import.meta.url);
  const source = readFileSync(process.env.W3_HF_UI ?? original, 'utf8')
    .replace(/from '(\.\/[^']+)'/g, (_match, path) => `from '${new URL(path, original).href}'`);
  await import(`data:text/javascript;base64,${Buffer.from(source + `\n// case ${caseId++}`).toString('base64')}`);
  let complete;
  const saved = new Promise(resolve => { complete = resolve; });
  await globalThis.GhostIslandHuntSettings.mount(root, { adapter: {
    getConfig: async () => ({ config, execution: exec, farmWarnings: farmSkillPlan(config).warnings, needsAttack: farmSkillPlan(config).needsAttack, maxWeight: facts.maxWeight, carriedWeight: 0 }),
    putConfig: async body => {
      requests.push(body);
      // the real production entry; a refusal reaches the page as the error it would get from the HTTP layer
      const result = await outcome(save(body));
      complete({ body, ...result });
      if (result.error) throw result.error;
      return result.value;
    },
  } });
  const click = dataset => handlers.click({ target: { matches: () => false, closest: () => ({ dataset, disabled: false }) } });
  return { root, requests, click, saved, handlers };
}

for (const [flag, ready] of [['0', true], ['1', false], ['1', true]]) {
  test(`W3-HF server proposal flag=${flag}, Native ready=${ready}`, () => withFlag(flag, async () => {
    const s = server({ ready });
    try {
      await s.seed();
      const result = await s.execution(legacy());
      if (flag === '1' && ready) assert.deepEqual(result.weightMigration, migratePotionWeights(legacy(), facts));
      else assert.equal(result.weightMigration, null, 'no percentage proposal without the attested capability');
    } finally { s.done(); }
  }));
}

test('W3-HF flag=0 real supply UI load/edit/save goes through the real savePlayerConfig and queues the Native policy', { timeout: 5000 }, () => withFlag('0', async () => {
  const s = server();
  try {
    const config = await s.seed();
    const exec = await s.execution();
    // An older server's proposal must not override the client's capability gate either.
    exec.weightMigration = migratePotionWeights(config, facts);
    const page = await ui(config, exec, body => s.save(body));
    page.click({ tab: 'supply' });
    assert.doesNotMatch(page.root.innerHTML, /data-sw=|data-swn=|已由舊瓶數換算/);
    assert.match(page.root.innerHTML, /supply.buy.501/);
    page.click({ step: '10', k: 'supply.buy.501', min: '0', max: '500' });
    page.click({ save: '' });
    const { body, value, error } = await page.saved;
    assert.equal(error, undefined, `real admission refused: ${error?.message} ${JSON.stringify(error?.details ?? '')}`);
    assert.equal(page.requests.length, 1);
    assert.equal(body.expectedRevision, 2);
    assert.equal(Object.hasOwn(body.config.supply, 'potionWeights'), false, 'legacy PUT retains the old shape');
    assert.equal(value.config.revision, 3, 'the real storage wrote it');
    assert.equal(value.config.supply.services.buy.rules.find(row => row.item === '501').maxAmount, 110);
    assert.deepEqual(s.commands.map(row => [row.action, row.status]), [['configure_supply_policy', 'QUEUED']]);
    assert.equal(value.execution.applied, false, 'QUEUED is not CONFIRMED; nothing here pretends Native applied it');
  } finally { s.done(); }
}));

// G8L-211: the weight system is retired (Native MaxWeight 100M), so with the flag on the supply page still shows only the
// bottle steppers: no potion-% sliders, no 0% buff rows (I-73's payload can no longer be produced), nothing mentions weight.
test('W3-HF flag=1 supply UI: bottle steppers only, no weight sliders or weight wording (G8L-211)', { timeout: 5000 }, () => withFlag('1', async () => {
  const s = server();
  try {
    const config = await s.seed();
    const exec = await s.execution();
    assert.equal(exec.capabilities['supply.potionWeights'], 'SUPPORTED', 'the capability itself is still there');
    const page = await ui(config, exec, body => s.save(body));
    page.click({ tab: 'supply' });
    assert.doesNotMatch(page.root.innerHTML, /data-sw=|data-swn=|sw-budget|負重|重量/);
    assert.match(page.root.innerHTML, /supply.buy.501/);
  } finally { s.done(); }
}));

const weights = rules => ({ version: 1, rules });
const savedWith = (s, base, potionWeights, extra = {}) => {
  const config = structuredClone(base);
  config.supply.potionWeights = potionWeights;
  Object.assign(config.supply, extra);
  return s.save({ config, expectedRevision: base.revision });
};
for (const [name, potionWeights, factsValue, code] of [
  ['unsupported item (not in Native facts)', weights([{ itemId: 501, weightPercent: 10 }, { itemId: 505, weightPercent: 5 }]), facts, 'SUPPLY_WEIGHT_INVALID'],
  ['zero-value row of an item Native does not list', weights([{ itemId: 501, weightPercent: 10 }, { itemId: 645, weightPercent: 0 }]), facts, 'SUPPLY_WEIGHT_INVALID'],
  ['item Native lists but not as a potion', weights([{ itemId: 501, weightPercent: 10 }]),
    { ...facts, rules: facts.rules.map(row => row.itemId === 501 ? { ...row, potion: false } : row) }, 'SUPPLY_WEIGHT_INVALID'],
  ['carried weight pushes the sum to the return threshold', weights([{ itemId: 501, weightPercent: 40 }, { itemId: 502, weightPercent: 20 }]),
    { ...facts, carriedWeight: 4000 }, 'SUPPLY_WEIGHT_SUM_EXCEEDED'],
  ['carried weight unknown', weights([{ itemId: 501, weightPercent: 10 }]), { ...facts, carriedWeight: null }, 'SUPPLY_WEIGHT_NATIVE_UNAVAILABLE'],
]) {
  test(`W3-HF2 M2 real savePlayerConfig refuses: ${name}`, () => withFlag('1', async () => {
    const s = server({ factsValue });
    try {
      const base = await s.seed();
      const result = await outcome(savedWith(s, base, potionWeights));
      assert.equal(result.error?.statusCode, 422, JSON.stringify(result.value?.execution ?? result.error?.message));
      assert.equal(result.error.message, code);
      assert.deepEqual(s.commands, []);
      const stored = await loadCanonicalConfig({ instancesRoot: s.instancesRoot, ...s.account, persistMigration: false });
      assert.equal(stored.config.revision, 2, 'nothing stored');
    } finally { s.done(); }
  }));
}

test('W3-HF2 M2 real savePlayerConfig accepts healing-only weights under the carried budget and queues (not confirms) the policy', () => withFlag('1', async () => {
  const s = server({ factsValue: { ...facts, carriedWeight: 2000 } });
  try {
    const base = await s.seed();
    // 10% carried + 69.99% < 80%: just under the threshold
    const result = await savedWith(s, base, weights([{ itemId: 501, weightPercent: 39.99 }, { itemId: 502, weightPercent: 30 }]));
    assert.equal(result.config.revision, 3);
    assert.deepEqual(result.config.supply.potionWeights.rules.map(row => row.itemId), [501, 502]);
    assert.deepEqual(s.commands.map(row => [row.action, row.status]), [['configure_supply_policy', 'QUEUED']]);
    assert.equal(result.execution.applied, false);
    const exact = await outcome(savedWith(s, result.config, weights([{ itemId: 501, weightPercent: 40 }, { itemId: 502, weightPercent: 30 }])));
    assert.equal(exact.error?.message, 'SUPPLY_WEIGHT_SUM_EXCEEDED', 'equality with the threshold is refused');
  } finally { s.done(); }
}));

test('W3-HF2 M2 real savePlayerConfig refuses weights while the rollout flag is off', () => withFlag('0', async () => {
  const s = server();
  try {
    const base = await s.seed();
    const result = await outcome(savedWith(s, base, weights([{ itemId: 501, weightPercent: 10 }])));
    assert.equal(result.error?.message, 'SUPPLY_WEIGHT_NATIVE_UNAVAILABLE');
    assert.deepEqual(s.commands, []);
  } finally { s.done(); }
}));

test('W3-HF flag off reset/save never creates potionWeights (real entry)', { timeout: 5000 }, () => withFlag('0', async () => {
  const s = server();
  try {
    const config = await s.seed();
    const page = await ui(config, await s.execution(), body => s.save(body));
    page.click({ reset: '' }); page.click({ save: '' });
    const { body, error } = await page.saved;
    assert.equal(Object.hasOwn(body.config.supply, 'potionWeights'), false);
    assert.equal(error, undefined, error?.message);
  } finally { s.done(); }
}));

test('G8L-295: unusable skill-only setup offers normal attacks without overwriting the rotation or supplies', { timeout: 5000 }, () => withFlag('0', async () => {
  const config = legacy();
  config.combat.profile = 'SKILL_CAST';
  config.combat.attack.useWeapon = false;
  const slot = defaultConfigRow('attackSkill');
  slot.skill = '19'; slot.conditions.monstersCount = '< 5';
  config.combat.skills.attackSlots = [slot];
  const s = server({config});
  try {
    const before = await s.seed();
    const page = await ui(before, await s.execution(), body => s.save(body));
    assert.match(page.root.innerHTML, /攻擊第 1 格/);
    assert.match(page.root.innerHTML, /data-basic-save/);
    assert.equal(page.requests.length, 0);
    page.click({ basicSave: '' });
    const { body, value, error } = await page.saved;
    assert.equal(error, undefined);
    assert.equal(body.expectedRevision, before.revision);
    assert.equal(value.config.combat.profile, 'MELEE_DAMAGE');
    assert.equal(value.config.combat.attack.useWeapon, true);
    assert.deepEqual(value.config.combat.skills, before.combat.skills);
    assert.deepEqual(value.config.supply, before.supply);
    assert.equal(page.requests.length, 1);
  } finally { s.done(); }
}));
