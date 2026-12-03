import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { defaultCanonicalConfig as typedDefaultConfig, defaultConfigRow, validateCanonicalConfig } from '../../ops/ro-stack/dashboard/config-schema.mjs';
import { canonicalConfigPath, loadCanonicalConfig as typedLoadConfig, saveCanonicalConfig } from '../../ops/ro-stack/dashboard/config-storage.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../../ops/ro-stack/dashboard/config-capabilities.mjs';
import { carriedBasisPoints, migratePotionWeights as typedMigrate, supplyWeightDisplay, validatePotionWeights } from '../../ops/ro-stack/dashboard/supply-weight-policy.mjs';
import { nativeSupplyPolicy as typedNativePolicy } from '../../ops/ro-stack/persistent-agent/native-supply-policy.mjs';

// The .mjs modules infer narrow object types; these fixtures edit them freely.
// oxlint-disable-next-line no-explicit-any
const defaultCanonicalConfig: (...args: any[]) => any = typedDefaultConfig;
// oxlint-disable-next-line no-explicit-any
const loadCanonicalConfig: (...args: any[]) => Promise<any> = typedLoadConfig;
// oxlint-disable-next-line no-explicit-any
const migratePotionWeights: (...args: any[]) => any = typedMigrate;
// oxlint-disable-next-line no-explicit-any
const nativeSupplyPolicy: (...args: any[]) => any = typedNativePolicy;
const oldFlag = process.env.PA_SUPPLY_WEIGHT_V1_ENABLED;
afterEach(() => { if (oldFlag === undefined) delete process.env.PA_SUPPLY_WEIGHT_V1_ENABLED; else process.env.PA_SUPPLY_WEIGHT_V1_ENABLED = oldFlag; });
const weights = (...percentages: number[]) => ({ version: 1, rules: percentages.map((weightPercent, i) => ({ itemId: 501 + i, weightPercent })) });
const config = () => { const c = defaultCanonicalConfig(); c.supply.potionWeights = weights(20, 10); return c; };
const facts = { version: 1, maxWeight: 100000, carriedWeight: 5000, rules: [{ itemId: 501, itemWeight: 70, potion: true }, { itemId: 502, itemWeight: 100, potion: true }] };

describe('G8L-222 percent policy', () => {
  it.each([weights(79.99), weights(0), weights(79.98, 0.01), weights(0.29), weights()])('accepts legal basis points %j', w => {
    expect(validatePotionWeights(w, 80)).toEqual([]);
  });
  it.each([weights(80), weights(80.01), weights(79.99, 0.01), weights(50, 30.01)])('rejects sum at or above the threshold without normalization %j', w => {
    expect(validatePotionWeights(w, 80)[0].code).toBe('SUPPLY_WEIGHT_SUM_EXCEEDED');
  });
  it.each([null, weights(-1), weights(0.001), weights(Infinity), { version: 2, rules: [] },
    { version: 1, rules: [{ itemId: 501, weightPercent: '20' }] },
    { version: 1, rules: [{ itemId: 501, weightPercent: 20, extra: true }] },
    { version: 1, rules: [{ itemId: 501, weightPercent: 20 }, { itemId: 501, weightPercent: 0 }] },
    { version: 1, rules: [{ itemId: 1_000_001, weightPercent: 0 }] },
    { version: 1, rules: Array.from({ length: 33 }, (_, i) => ({ itemId: i + 1, weightPercent: 0 })) }])('rejects malformed %j', w => {
    expect(validatePotionWeights(w, 80)[0].code).toBe('SUPPLY_WEIGHT_INVALID');
  });
  it('keeps sum plus non-deposited weight strictly below the threshold', () => {
    expect(validatePotionWeights(weights(60, 10), 80, 999)).toEqual([]);
    expect(validatePotionWeights(weights(60, 10), 80, 1000)[0].code).toBe('SUPPLY_WEIGHT_SUM_EXCEEDED');
    expect(carriedBasisPoints({ maxWeight: 2400, carriedWeight: 240 })).toBe(1000);
    expect(carriedBasisPoints({ maxWeight: 2400, carriedWeight: 241 })).toBe(1005);
    expect(carriedBasisPoints({ maxWeight: 0, carriedWeight: 1 })).toBeNull();
    expect(carriedBasisPoints({ maxWeight: 2400 })).toBeNull();
  });
  it('builds the GET /api/config display fields from Native facts only', () => {
    const native = { version: 1, maxWeight: 2400, carriedWeight: 240, rules: [
      { itemId: 501, itemWeight: 7, potion: true, name: 'Red Potion', price: 50 },
      { itemId: 502, itemWeight: 10, potion: true, name: 'Orange Potion' },
      { itemId: 909, itemWeight: 10, potion: false, name: 'Jellopy', price: 6 }] };
    expect(supplyWeightDisplay(native, 4200)).toEqual({ carriedWeight: 240, maxWeight: 2400, zeny: 4200,
      supplyShop: { 501: { name: 'Red Potion', weight: 7, price: 50 } } });
    expect(supplyWeightDisplay(null, null)).toEqual({ carriedWeight: null, maxWeight: null, zeny: null, supplyShop: {} });
  });
  it('falls back to the fresh live-status weight that feeds the character panel', () => {
    const live = { available: true, fresh: true, weight: 500, maxWeight: 20600 };
    expect(supplyWeightDisplay(null, 10, live as never)).toEqual({ carriedWeight: 500, maxWeight: 20600, zeny: 10, supplyShop: {} });
    const native = { version: 1, maxWeight: 2400, carriedWeight: 240, rules: [] };
    expect(supplyWeightDisplay(native, 10, live as never)).toMatchObject({ carriedWeight: 240, maxWeight: 2400 });
    for (const bad of [{ ...live, fresh: false }, { ...live, available: false }, { ...live, weight: null },
      { ...live, maxWeight: 0 }, { ...live, weight: -1 }, null])
      expect(supplyWeightDisplay(null, 10, bad as never)).toMatchObject({ carriedWeight: null, maxWeight: null });
  });
  it('validates the whole config including a lowered limit and preserves legacy mode', () => {
    expect(validateCanonicalConfig(defaultCanonicalConfig())).toEqual([]);
    const c = config(); c.supply.weightTriggerPercent = 40; c.supply.potionWeights = weights(30, 10);
    expect(validateCanonicalConfig(c).some(e => e.code === 'SUPPLY_WEIGHT_SUM_EXCEEDED')).toBe(true);
  });
  it('requires rollout plus matching Native attestation and preserves legacy command shape', () => {
    const old = defaultCanonicalConfig();
    expect(nativeSupplyPolicy(old)).not.toHaveProperty('potionWeights');
    expect(() => nativeSupplyPolicy(config(), { weightSupported: false })).toThrow('SUPPLY_WEIGHT_NATIVE_UNAVAILABLE');
    process.env.PA_SUPPLY_WEIGHT_V1_ENABLED = '1';
    const before = defaultCanonicalConfig(), after = config();
    const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, false, true) };
    expect(configWriteAdmission(before, after, execution).ok).toBe(true);
    expect(configWriteAdmission(before, after, { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true) }).ok).toBe(false);
    expect(configWriteAdmission(after, before, execution).ok).toBe(false);
    expect(nativeSupplyPolicy(after).potionWeights).toEqual(after.supply.potionWeights);
  });
  it('passes withdrawal through the same percentage contract', () => {
    process.env.PA_SUPPLY_WEIGHT_V1_ENABLED = '1';
    const c = config(); c.supply.services.withdraw.enabled = true;
    c.supply.services.withdraw.rules = [{ ...defaultConfigRow('withdraw'), item: '501', minAmount: 10, maxAmount: 100 }];
    expect(nativeSupplyPolicy(c).withdrawRules).toEqual([{ itemId: 501, minAmount: 10, maxAmount: 100 }]);
    const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, false, true) };
    expect(configWriteAdmission(defaultCanonicalConfig(), c, execution).ok).toBe(true);
    c.supply.services.withdraw.rules[0].passive = true;
    expect(configWriteAdmission(defaultCanonicalConfig(), c, execution).ok).toBe(false);
  });
  it('migrates from Native weights with ceiling and deterministic remainder allocation', () => {
    const c = defaultCanonicalConfig();
    expect(migratePotionWeights(c, facts).potionWeights).toEqual(weights(7));
    c.supply.services.buy.rules.push({ ...defaultConfigRow('buy'), item: '502', minAmount: 10, maxAmount: 10000 });
    c.supply.services.buy.rules[0].maxAmount = 10000;
    const m = migratePotionWeights(c, facts);
    expect(m.reduced).toBe(true);
    expect(m.potionWeights.rules).toEqual([{ itemId: 501, weightPercent: 32.53 }, { itemId: 502, weightPercent: 46.47 }]);
    expect(migratePotionWeights(c, null).code).toBe('SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE');
  });
  it('persists percent config per character and rejects stale revisions and invalid totals', async () => {
    const root = await mkdtemp(join(tmpdir(), 'g222-config-'));
    try {
      const c = config();
      await saveCanonicalConfig({ instancesRoot: root, accountId: 1, characterId: 2, config: c, expectedRevision: 0 });
      expect((await loadCanonicalConfig({ instancesRoot: root, accountId: 1, characterId: 2 })).config.supply.potionWeights).toEqual(c.supply.potionWeights);
      expect((await loadCanonicalConfig({ instancesRoot: root, accountId: 1, characterId: 3 })).config.supply.potionWeights).toBeUndefined();
      await expect(saveCanonicalConfig({ instancesRoot: root, accountId: 1, characterId: 2, config: c, expectedRevision: 0 })).rejects.toMatchObject({ code: 'CONFIG_REVISION_CONFLICT' });
      c.supply.potionWeights = weights(80);
      await expect(saveCanonicalConfig({ instancesRoot: root, accountId: 1, characterId: 2, config: c, expectedRevision: 1 })).rejects.toMatchObject({ code: 'CONFIG_VALIDATION_FAILED' });
      expect(JSON.parse(await readFile(canonicalConfigPath(root, 1, 2), 'utf8')).revision).toBe(1);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('executes the actual API save function and blocks unsupported Native before persistence', async () => {
    process.env.PA_SUPPLY_WEIGHT_V1_ENABLED = '1';
    const source = await readFile(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
    const functionText = source.slice(source.indexOf('async function savePlayerConfig('), source.indexOf('// SERVER_AGENT stat allocation:', source.indexOf('async function savePlayerConfig(')));
    const root = await mkdtemp(join(tmpdir(), 'g222-api-'));
    class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
    let ready = false;
    const context = vm.createContext({ HttpError, assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      validateCanonicalConfig, loadCanonicalConfig, saveCanonicalConfig,
      configWriteAdmission, nativeSupplyPolicy, nativeSupplyPolicyCommandEnabled: true, instancesRoot: root,
      supplyWeightCommandEnabled: () => true, validatePotionWeights, carriedBasisPoints,
      nativeSupplyConfigExecution: async () => ({ editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, false, ready), weightFacts: facts }),
      configureSavedNativeSupplyPolicy: async () => ({ applied: true }), queueActiveFarmAvoidUpdate: async () => null, canonicalToOpenKorePreview: () => ({ applied: false }) });
    const save = vm.runInContext(functionText + '\nsavePlayerConfig;', context);
    try {
      const account = { accountId: 1, characterId: 2 };
      const saved = (await loadCanonicalConfig({ instancesRoot: root, ...account })).config;
      saved.supply.potionWeights = weights(20, 10);
      await expect(save(account, { config: saved, expectedRevision: 0 })).rejects.toMatchObject({ status: 422, message: 'SUPPLY_WEIGHT_NATIVE_UNAVAILABLE' });
      ready = true;
      const invalid = config(); invalid.supply.potionWeights = weights(80.01);
      await expect(save(account, { config: invalid, expectedRevision: 0 })).rejects.toMatchObject({ status: 422, details: [{ code: 'SUPPLY_WEIGHT_SUM_EXCEEDED' }] });
      // 5% carried (601, 602, ammo, equipment): 75% of potions is exactly the threshold and must fail.
      const edge = structuredClone(saved); edge.supply.potionWeights = weights(70, 5);
      await expect(save(account, { config: edge, expectedRevision: 0 })).rejects.toMatchObject({ status: 422, details: [{ code: 'SUPPLY_WEIGHT_SUM_EXCEEDED' }] });
      const below = structuredClone(saved); below.supply.potionWeights = weights(70, 4.99);
      expect((await save(account, { config: below, expectedRevision: 0 })).config.revision).toBe(1);
      const result = await save(account, { config: saved, expectedRevision: 1 });
      expect(result.config.revision).toBe(2); expect(result.execution.applied).toBe(true);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it('GET /api/config returns carried weight, max weight, zeny and the priced shop', async () => {
    const source = await readFile(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
    const functionText = source.slice(source.indexOf('async function readCharacterZeny('), source.indexOf('async function savePlayerConfig('));
    class HttpError extends Error {}
    const native = { ...facts, rules: [{ itemId: 501, itemWeight: 70, potion: true, name: 'Red Potion', price: 50 }] };
    const context = vm.createContext({ HttpError, supplyWeightDisplay, instancesRoot: '', canonicalToOpenKorePreview: () => ({}),
      loadCanonicalConfig: async () => ({ config: defaultCanonicalConfig(), migration: null, source: 'test' }),
      nativeSupplyConfigExecution: async () => ({ weightFacts: native }), sql: async () => '123456',
      readPersistentAgentLiveStatusView: async () => ({ available: true, fresh: true, weight: 500, maxWeight: 20600 }) });
    const read = vm.runInContext(functionText + '\nreadPlayerConfig;', context);
    const body = await read({ accountId: 1, characterId: 2 });
    expect(body).toMatchObject({ carriedWeight: 5000, maxWeight: 100000, zeny: 123456,
      supplyShop: { 501: { name: 'Red Potion', weight: 70, price: 50 } } });
    // Native facts unavailable: same source as the character panel Weight line.
    context.nativeSupplyConfigExecution = async () => ({ weightFacts: null });
    expect(await read({ accountId: 1, characterId: 2 })).toMatchObject({ carriedWeight: 500, maxWeight: 20600 });
    context.readPersistentAgentLiveStatusView = async () => { throw new Error('db down'); };
    expect(await read({ accountId: 1, characterId: 2 })).toMatchObject({ carriedWeight: null, maxWeight: null });
  });
});
