// Hunt Settings V3 model contract: defaults, round trip and executor admission.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultCanonicalConfig, validateCanonicalConfig, clone, validateHuntSafety, HUNT_SAFETY_DEFAULTS, resolveHuntSafety } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { applyViewToConfig, viewFromConfig, defaultHuntView, KEEP_ALL, SLOT_TRIGGER_OFF, addAttackSkill } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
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
ok(() => assert.equal(Object.hasOwn(policy, 'enabled'), false));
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
  attackSkills: [{ skillId: 5, level: 7, enabled: true, sp: 50, mobs: 1 }],
  recoverySkills: [{ skillId: 28, level: 3, enabled: true, hp: 40 }] });
Object.assign(view.supply, { potionBelow: 20, weight: 70, storeLoot: true, keepExtra: [909, 4001],
  slotOn: false, buy: { 501: 200, 502: 0, 503: 0, 504: 50, 645: 0, 656: 0, 657: 0 } });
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

// Support controls round-trip without inventing conditions on existing rows.
const support = clone(view);
support.combat.recoverySkills = [{ skillId: 28, level: 3, enabled: true, hp: 0, minSp: 50, interval: 10 }];
const supportConfig = applyViewToConfig(base, support).config;
ok(() => assert.deepEqual(validateCanonicalConfig(supportConfig), []));
ok(() => assert.deepEqual(viewFromConfig(supportConfig).combat.recoverySkills, support.combat.recoverySkills));
ok(() => assert.deepEqual(resolveFarmExecutionProfile(supportConfig, { survivalEnabled: true, skillEnabled: true })
  .payload.selfRecoverySkillSlots, [{ skillId: 28, level: 3, hpOperator: '', hpPercent: 0, spOperator: '>', spPercent: 50, timeoutMs: 10000 }]));
// 3b. Mage skills: big area magic waits for five monsters and half the SP, above the small ones; a mage starts on skills only.
const tree = JSON.parse(readFileSync(new URL('../public/ro/data/skill-trees.json', import.meta.url), 'utf8'));
const skillOf = (handle) => Object.values(tree.jobs).flatMap((job) => job.skills).find((skill) => skill.handle === handle);
const mage = defaultHuntView();
for (const handle of ['MG_FIREBOLT', 'WZ_STORMGUST', 'WZ_JUPITEL', 'MG_SOULSTRIKE', 'WZ_METEOR']) addAttackSkill(mage.combat, skillOf(handle), 10, 9);
ok(() => assert.deepEqual(mage.combat.attackSkills.map((skill) => [skill.skillId, skill.sp, skill.mobs]),
  [[89, 50, 5], [84, 50, 1], [83, 50, 5], [19, 10, 1], [13, 10, 1]]));
ok(() => assert.equal(mage.combat.style, 'SKILL_CAST'));
const mageConfig = applyViewToConfig(base, mage).config;
ok(() => assert.deepEqual(validateCanonicalConfig(mageConfig), []));
ok(() => assert.deepEqual(viewFromConfig(mageConfig), mage));
ok(() => assert.deepEqual(configWriteAdmission(base, mageConfig, execution), { ok: true, unsupportedPaths: [] }));
const mageProfile = resolveFarmExecutionProfile(mageConfig, { survivalEnabled: true, skillEnabled: true });
ok(() => assert.equal(mageProfile.payload.combatProfile, 'SKILL_CAST'));
ok(() => assert.deepEqual(mageProfile.payload.attackSkillSlots.map((slot) => [slot.skillId, slot.spPercent, slot.minMonsters]),
  [[89, 50, 5], [84, 50, undefined], [83, 50, 5], [19, 10, undefined], [13, 10, undefined]]));
// A saved row without the field stays as it is; an unusable condition is refused, not dropped.
ok(() => assert.equal(Object.hasOwn(edited.combat.skills.attackSlots[0].conditions, 'monstersCount'), false));
ok(() => assert.equal(resolveFarmExecutionProfile(edited, { survivalEnabled: true, skillEnabled: true }).payload.attackSkillSlots[0].minMonsters, undefined));
const odd = clone(mageConfig); odd.combat.skills.attackSlots[0].conditions.monstersCount = '< 5';
ok(() => assert.equal(resolveFarmExecutionProfile(odd, { survivalEnabled: true, skillEnabled: true }).ok, false));
// Other jobs keep today's defaults, and a mage's own choice of style is not touched again.
const knight = defaultHuntView(); addAttackSkill(knight.combat, skillOf('KN_BOWLINGBASH'), 10, 7);
ok(() => assert.deepEqual([knight.combat.style, knight.combat.attackSkills[0].sp, knight.combat.attackSkills[0].mobs], ['HYBRID_DAMAGE', 30, 1]));
const chosen = defaultHuntView(); chosen.combat.style = 'HYBRID_DAMAGE'; addAttackSkill(chosen.combat, skillOf('MG_FIREBOLT'), 10, 2);
ok(() => assert.equal(chosen.combat.style, 'HYBRID_DAMAGE'));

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

// 6. HUNT_SETTINGS_V3 Native safety, behind PA_HUNT_SAFETY_V1_ENABLED.
const safe = { huntSafety: true };
const safeExecution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true, true) };
ok(() => assert.deepEqual(base.combat.huntSafety, HUNT_SAFETY_DEFAULTS));
ok(() => assert.deepEqual(applyViewToConfig(base, viewFromConfig(base), safe).config, base));
ok(() => assert.equal(resolveFarmExecutionProfile(base, { survivalEnabled: true, skillEnabled: false }, { huntSafety: false }).payload.huntSafety, undefined));
ok(() => assert.deepEqual(resolveFarmExecutionProfile(base, { survivalEnabled: true, skillEnabled: false }, safe).payload.huntSafety,
  { butterflyBelowPercent: 20, mobbedEscapeCount: 3, mvpAvoid: 2, buffItems: [], deathGuard: { count: 3, windowMs: 600000 } }));
const safeView = viewFromConfig(base);
Object.assign(safeView.combat, { butterfly: { on: true, hp: 15 }, flyMob: { on: false, count: 3 }, mvpAvoid: false,
  deathGuard: { on: true, count: 4, window: 30 }, buffs: { 645: false, 656: true, 657: false } });
safeView.supply.buy[656] = 20;
safeView.supply.potionBelow = 20;
const safeEdited = applyViewToConfig(base, safeView, safe).config;
ok(() => assert.deepEqual(viewFromConfig(safeEdited), safeView));
ok(() => assert.deepEqual(validateCanonicalConfig(safeEdited), []));
ok(() => assert.equal(validateHuntSafety(safeEdited.combat.huntSafety), true));
ok(() => assert.deepEqual(configWriteAdmission(base, safeEdited, safeExecution), { ok: true, unsupportedPaths: [] }));
ok(() => assert.deepEqual(configWriteAdmission(base, safeEdited, execution).unsupportedPaths, ['combat.huntSafety']));
ok(() => assert.deepEqual(resolveFarmExecutionProfile(safeEdited, { survivalEnabled: true, skillEnabled: false }, safe).payload.huntSafety,
  { butterflyBelowPercent: 15, mobbedEscapeCount: 0, mvpAvoid: 0, buffItems: [656], deathGuard: { count: 4, windowMs: 1800000 } }));
const safePolicy = nativeSupplyPolicy(safeEdited, { healTotal: true });
ok(() => assert.equal(safePolicy.healTotalBelow, 20));
ok(() => assert.deepEqual(safePolicy.buyRules, [{ itemId: 501, minAmount: 20, maxAmount: 100 }, { itemId: 656, minAmount: 0, maxAmount: 20 }]));
ok(() => assert.ok(safePolicy.itemRules.some((row) => row.itemId === 656 && row.keepAmount === KEEP_ALL && !row.storage)));
ok(() => assert.equal('healTotalBelow' in nativeSupplyPolicy(safeEdited, { healTotal: false }), false));
// Without the flag the stored safety and buff rows are left exactly as they were.
const untouched = applyViewToConfig(safeEdited, viewFromConfig(safeEdited)).config;
ok(() => assert.deepEqual(untouched.combat.huntSafety, safeEdited.combat.huntSafety));
ok(() => assert.deepEqual(untouched.supply.services.buy.rules, safeEdited.supply.services.buy.rules));
// Malformed or missing stored safety falls back to the product defaults.
ok(() => assert.deepEqual(resolveHuntSafety({ combat: { huntSafety: { butterflyBelowPercent: 99 } } }), HUNT_SAFETY_DEFAULTS));
ok(() => assert.deepEqual(resolveHuntSafety({ combat: {} }), HUNT_SAFETY_DEFAULTS));
ok(() => assert.equal(validateHuntSafety({ ...HUNT_SAFETY_DEFAULTS, buffItems: [501] }), false));
ok(() => assert.equal(validateHuntSafety({ ...HUNT_SAFETY_DEFAULTS, deathGuard: { count: 3, windowMinutes: 7 } }), false));

console.log('HUNT_SETTINGS_MODEL_PASS checks=' + checks);
