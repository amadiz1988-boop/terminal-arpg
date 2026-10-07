// Hunt Settings V3 model contract: defaults, round trip and executor admission.
import assert from 'node:assert/strict';
import { defaultCanonicalConfig, validateCanonicalConfig, clone } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { applyViewToConfig, viewFromConfig, defaultHuntView, KEEP_ALL, SLOT_TRIGGER_OFF } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true) };
const base = defaultCanonicalConfig(0);
let checks = 0;
const ok = (fn) => { fn(); checks++; };

// 1. Untouched defaults: the UI view equals the product defaults and saving it is a no-op.
ok(() => assert.deepEqual(viewFromConfig(base), defaultHuntView()));
ok(() => assert.deepEqual(applyViewToConfig(base, viewFromConfig(base)).config, base));

// 2. Defaults execute: native supply policy and farm profile accept them without edits.
const policy = nativeSupplyPolicy(base);
ok(() => assert.equal(policy.enabled, true));
ok(() => assert.equal(policy.sellEnabled, false));
ok(() => assert.equal(policy.storageEnabled, true));
ok(() => assert.equal(policy.weightTriggerPercent, 80));
ok(() => assert.deepEqual(policy.buyRules, [{ itemId: 501, minAmount: 10, maxAmount: 100 }]));
ok(() => assert.deepEqual(policy.itemRules.slice(0, 5).map((row) => [row.itemId, row.keepAmount, row.storage]),
  [[0, 0, true], [501, KEEP_ALL, false], [502, KEEP_ALL, false], [503, KEEP_ALL, false], [504, KEEP_ALL, false]]));
const profile = resolveFarmExecutionProfile(base, { survivalEnabled: true, skillEnabled: false });
ok(() => assert.equal(profile.ok, true, profile.reason));
ok(() => assert.deepEqual(profile.payload.hpPotionRules.map((rule) => [rule.itemId, rule.belowPercent]),
  [[501, 50], [502, 50], [503, 50], [504, 50]]));
ok(() => assert.deepEqual(validateCanonicalConfig(base), []));

// 3. Every player edit round-trips, validates, passes admission and reaches Native.
const view = defaultHuntView();
Object.assign(view.combat, { style: 'HYBRID_DAMAGE', potionHp: 35, potionOrder: 'strong', flySearch: false,
  attackSkills: [{ skillId: 5, level: 7, enabled: true, sp: 50 }],
  recoverySkills: [{ skillId: 28, level: 3, enabled: true, hp: 40 }] });
Object.assign(view.supply, { enabled: true, potionBelow: 20, weight: 70, storeLoot: true, keepExtra: [909, 4001],
  slotOn: false, buy: { 501: 200, 502: 0, 503: 0, 504: 50 } });
const edited = applyViewToConfig(base, view).config;
ok(() => assert.deepEqual(validateCanonicalConfig(edited), []));
ok(() => assert.deepEqual(viewFromConfig(edited), view));
ok(() => assert.deepEqual(configWriteAdmission(base, edited, execution), { ok: true, unsupportedPaths: [] }));
const editedPolicy = nativeSupplyPolicy(edited);
ok(() => assert.deepEqual(editedPolicy.buyRules, [{ itemId: 501, minAmount: 20, maxAmount: 200 }, { itemId: 504, minAmount: 20, maxAmount: 50 }]));
ok(() => assert.equal(editedPolicy.inventorySlotTrigger, SLOT_TRIGGER_OFF));
ok(() => assert.equal(editedPolicy.weightTriggerPercent, 70));
ok(() => assert.ok(editedPolicy.itemRules.some((row) => row.itemId === 4001 && row.keepAmount === KEEP_ALL && !row.storage)));
ok(() => assert.ok(editedPolicy.itemRules.every((row) => row.sell === false)));
const editedProfile = resolveFarmExecutionProfile(edited, { survivalEnabled: true, skillEnabled: true });
ok(() => assert.equal(editedProfile.ok, true, editedProfile.reason));
ok(() => assert.equal(editedProfile.payload.combatProfile, 'HYBRID_DAMAGE'));
ok(() => assert.equal(editedProfile.payload.huntRelocationEnabled, false));
ok(() => assert.deepEqual(editedProfile.payload.attackSkillSlots[0], { skillId: 5, level: 7, hpOperator: '', hpPercent: 0, spOperator: '>', spPercent: 50, timeoutMs: 0 }));
ok(() => assert.deepEqual(editedProfile.payload.hpPotionRules.map((rule) => rule.itemId), [504, 503, 502, 501]));

// 4. Removing a kept item hands it back to storage; skill styles without a skill fall back to melee.
const removed = applyViewToConfig(edited, { ...view, supply: { ...view.supply, keepExtra: [909] } }).config;
ok(() => assert.equal(removed.supply.itemRules.some((row) => String(row.item) === '4001'), false));
const noSkill = applyViewToConfig(base, { ...defaultHuntView(), combat: { ...defaultHuntView().combat, style: 'SKILL_CAST' } });
ok(() => assert.equal(noSkill.config.combat.profile, 'MELEE_DAMAGE'));
ok(() => assert.deepEqual(noSkill.notices, ['NO_ATTACK_SKILL_FALLBACK_MELEE']));

// 5. Legacy sell rules are switched off on the next save; unrelated rows survive.
const legacy = clone(base);
legacy.supply.services.sell.enabled = true;
legacy.supply.itemRules.push({ ...legacy.supply.itemRules[0], item: '909', keepAmount: 0, storage: false, sell: true });
const migrated = applyViewToConfig(legacy, viewFromConfig(legacy)).config;
ok(() => assert.equal(migrated.supply.services.sell.enabled, false));
ok(() => assert.deepEqual(migrated.supply.itemRules.find((row) => row.item === '909'), { ...legacy.supply.itemRules.at(-1), sell: false }));

console.log('HUNT_SETTINGS_MODEL_PASS checks=' + checks);

