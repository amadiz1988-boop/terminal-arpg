import assert from 'node:assert/strict';
import { defaultCanonicalConfig, defaultConfigRow } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { farmSkillPlan, resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const config = defaultCanonicalConfig();
config.combat.itemUse = []; // Isolate from Hunt Settings V3 default HP potion rules.
const farm = { skillEnabled: false };
assert.deepEqual(resolveFarmExecutionProfile(config, farm), {
  ok: true,
  payload: { combatProfile: 'MELEE_DAMAGE', attackMode: 2, attackUseWeapon: true,
    huntRelocationEnabled: true, attackDistance: 1, attackMaxDistance: 1 },
});
config.combat.travel.flyWing.enabled = false;
assert.equal(resolveFarmExecutionProfile(config, farm).payload.huntRelocationEnabled, false);
config.combat.travel.flyWing.enabled = 'false';
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'FARM_FLY_WING_POLICY_INVALID');
config.combat.travel.flyWing.enabled = true;
config.combat.profile = 'SKILL_CAST';
config.combat.attack.useWeapon = false;
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'PROFILE_SKILL_ONLY_REQUIRES_SKILL');
assert.equal(resolveFarmExecutionProfile(config, { skillEnabled: true }).payload.attackUseWeapon, false);
config.combat.profile = 'HYBRID_DAMAGE';
config.combat.attack.useWeapon = true;
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'PROFILE_HYBRID_REQUIRES_BOTH');
assert.equal(resolveFarmExecutionProfile(config, { skillEnabled: true }).ok, true);
config.combat.profile = 'RANGED_DAMAGE';
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'PROFILE_EXECUTOR_UNAVAILABLE');
const ranged = structuredClone(config);
ranged.combat.attack.distance = 6;
ranged.combat.attack.maxDistance = 9;
const weapon = resolveFarmExecutionProfile(ranged, farm, { departure: true }).payload;
assert.deepEqual([weapon.combatProfile, weapon.attackDistance, weapon.attackMaxDistance], ['MELEE_DAMAGE', 6, 9]);
assert.equal(ranged.combat.profile, 'RANGED_DAMAGE');
assert.equal(resolveFarmExecutionProfile(ranged, { skillEnabled: true }, { departure: true }).ok, false);
ranged.combat.attack.maxDistance = 3;
assert.equal(resolveFarmExecutionProfile(ranged, farm, { departure: true }).reason, 'ATTACK_DISTANCE_CONTRACT_INVALID');
ranged.combat.attack.useWeapon = false;
assert.equal(resolveFarmExecutionProfile(ranged, farm, { departure: true }).reason, 'PROFILE_EXECUTOR_UNAVAILABLE');
config.combat.profile = 'UNKNOWN';
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'UNKNOWN_COMBAT_PROFILE');
config.combat.profile = 'MELEE_DAMAGE';
config.combat.attack.mode = 1;
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'PROFILE_ATTACK_MODE_UNSUPPORTED');
config.combat.attack.mode = 2;
config.combat.attack.distance = 2;
config.combat.attack.maxDistance = 3;
assert.equal(resolveFarmExecutionProfile(config, farm).payload.attackMaxDistance, 3);
config.combat.attack.maxDistance = 1;
assert.equal(resolveFarmExecutionProfile(config, farm).reason, 'ATTACK_DISTANCE_CONTRACT_INVALID');
console.log('farm execution profile: PASS');

const hunter = defaultCanonicalConfig();
hunter.combat.profile = 'HYBRID_DAMAGE';
const row = (skill, kind = 'attackSkill') => ({ ...defaultConfigRow(kind), skill: String(skill) });
const bad = row(17); bad.conditions.monstersCount = '< 5';
const good = row(17); good.conditions.monstersCount = '>= 5'; good.conditions.sp = '>50%';
const heal = row(28, 'selfSkill'); heal.conditions.hp = '<60%'; heal.level = 10;
const aid = row(142, 'selfSkill'); aid.conditions.hp = '<40%';
const depart = (support = false) => resolveFarmExecutionProfile(hunter,
  { skillEnabled: true, survivalEnabled: true }, { departure: true, support, huntSafety: true });
hunter.combat.skills.attackSlots = [bad, good, row(19), row(65000)];
hunter.combat.skills.selfSkills = [heal, aid];
const before = structuredClone(hunter);
const mixed = depart().payload;
assert.deepEqual(mixed.attackSkillSlots.map(s => [s.skillId, s.minMonsters, s.spPercent]), [[17, 5, 50], [19, undefined, 0]]);
assert.equal(mixed.skillId, 17);
assert.deepEqual(mixed.selfRecoverySkillSlots.map(s => s.skillId), [142]);
assert.deepEqual(depart(true).payload.selfRecoverySkillSlots.map(s => s.skillId), [28, 142]);
assert.equal(depart(true).payload.selfRecoverySkillSlots[0].hpPercent, 60);
const notices = farmSkillPlan(hunter, { support: false }).warnings;
assert.equal(notices.length, 3);
assert.match(notices[0], /攻擊第 1 格.*怪物數門檻/);
assert.match(notices[2], /輔助第 1 格.*治癒術/);
assert.equal('warnings' in mixed, false);
assert.ok(mixed.huntSafety && mixed.hpPotionRules.length);
assert.deepEqual(hunter, before);
hunter.combat.skills.attackSlots = [bad, { ...good, disabled: true }, { ...good, level: 11 }];
assert.match(farmSkillPlan(hunter).warnings[1], /第 3 格.*超過上限/);
const basic = depart().payload;
assert.deepEqual([basic.combatProfile, basic.skillEnabled, basic.skillId, basic.attackUseWeapon], ['MELEE_DAMAGE', false, 0, true]);
assert.equal('attackSkillSlots' in basic, false);
hunter.combat.profile = 'SKILL_CAST'; hunter.combat.attack.useWeapon = false;
assert.equal(depart().reason, 'PROFILE_SKILL_ONLY_REQUIRES_SKILL');
hunter.combat.skills.attackSlots.push(row(19));
assert.equal(depart().payload.skillId, 19);
assert.equal(depart().payload.attackUseWeapon, false);
hunter.combat.attack.mode = -1;
assert.equal(depart().reason, 'PROFILE_ATTACK_MODE_UNSUPPORTED');
console.log('G8L-295 departure: PASS');
