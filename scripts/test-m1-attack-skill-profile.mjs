import assert from 'node:assert/strict';
import { defaultCanonicalConfig, defaultConfigRow } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { resolveAttackSkillProfile } from '../ops/ro-stack/dashboard/attack-skill-profile.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

import { ReasonText } from '../ops/ro-stack/dashboard/reason-text.generated.mjs';
for (const chain of ['huntButton','teleport']) {
  assert.match(ReasonText.text('ATTACK_SKILL_MONSTERS_CONDITION_UNSUPPORTED', chain), /怪物數.*不限隻數/);
  assert.match(ReasonText.text('ATTACK_SKILL_SLOTS_REQUIRE_SKILL_ENABLED', chain), /只用普攻/);
  assert.match(ReasonText.text('FARM_INTENT_INVALID', chain), /技能.*重選地圖/);
}
const config = defaultCanonicalConfig();
config.combat.itemUse = []; // Isolate from Hunt Settings V3 default HP potion rules.
assert.deepEqual(resolveAttackSkillProfile(config), { ok: true, slots: [] });
const first = defaultConfigRow('attackSkill');
first.skill = '5';
first.level = 3;
first.conditions.hp = '< 60%';
first.conditions.timeout = 2;
const second = defaultConfigRow('attackSkill');
second.skill = '46';
second.conditions.sp = '> 20%';
config.combat.skills.attackSlots = [first, second];
assert.deepEqual(resolveAttackSkillProfile(config), {
  ok: true,
  slots: [
    { skillId: 5, level: 3, hpOperator: '<', hpPercent: 60, spOperator: '', spPercent: 0, timeoutMs: 2000 },
    { skillId: 46, level: 1, hpOperator: '', hpPercent: 0, spOperator: '>', spPercent: 20, timeoutMs: 0 },
  ],
});
const remembered = structuredClone(config.combat.skills.attackSlots);
const melee = resolveFarmExecutionProfile(config, { skillEnabled: false });
assert.equal(melee.ok, true);
assert.ok(!('attackSkillSlots' in melee.payload) && !('skillId' in melee.payload));
assert.deepEqual(config.combat.skills.attackSlots, remembered);
const hybrid = structuredClone(config);
hybrid.combat.profile = 'HYBRID_DAMAGE';
assert.equal(resolveFarmExecutionProfile(hybrid, { skillEnabled: false }).reason, 'PROFILE_HYBRID_REQUIRES_BOTH');
assert.equal(resolveFarmExecutionProfile(hybrid, { skillEnabled: true }).payload.attackSkillSlots.length, 2);
const farm = resolveFarmExecutionProfile(config, { skillEnabled: true });
assert.equal(farm.ok, true);
assert.equal(farm.payload.skillId, 5);
assert.equal(farm.payload.attackSkillSlots.length, 2);
first.conditions.whenStatusActive = 'Blessing';
assert.deepEqual(resolveAttackSkillProfile(config), {
  ok: false, reason: 'ATTACK_SKILL_CONDITION_UNSUPPORTED', index: 0, key: 'conditions.whenStatusActive',
});
first.conditions.whenStatusActive = '';
first.conditions.hp = '<= 60%';
assert.equal(resolveAttackSkillProfile(config).reason, 'ATTACK_SKILL_PERCENT_CONDITION_UNSUPPORTED');
first.conditions.hp = '< 60%';
first.disabled = true;
assert.equal(resolveAttackSkillProfile(config).slots[0].skillId, 46);
const selfConfig = defaultCanonicalConfig();
const selfRow = defaultConfigRow('attackSkill');
Object.assign(selfRow, { skill: '516', level: 10, isSelfSkill: true });
selfConfig.combat.skills.attackSlots = [selfRow];
const before = JSON.stringify(selfConfig);
assert.equal(resolveAttackSkillProfile(selfConfig).slots[0].skillId, 516);
assert.equal(resolveAttackSkillProfile(selfConfig).slots[0].level, 10);
assert.equal(JSON.stringify(selfConfig), before, 'self-target player intent is preserved');
selfRow.skill = '5';
assert.equal(resolveAttackSkillProfile(selfConfig).reason, 'ATTACK_SKILL_CONDITION_UNSUPPORTED');
selfRow.skill = '516';
selfRow.conditions.whenStatusActive = 'Blessing';
assert.equal(resolveAttackSkillProfile(selfConfig).key, 'conditions.whenStatusActive');

const rangeConfig = defaultCanonicalConfig();
const rangeRow = defaultConfigRow('attackSkill');
rangeConfig.combat.skills.attackSlots = [rangeRow];
for (const [skill, level, dist, maxDist] of [['46', 2, '15', '15'], ['52', 2, '2', '2']]) {
  Object.assign(rangeRow, { skill, level, dist, maxDist });
  const original = JSON.stringify(rangeConfig);
  const slot = resolveAttackSkillProfile(rangeConfig).slots[0];
  assert.equal(slot.distance, Number(dist));
  assert.equal(slot.maxDistance, Number(maxDist));
  assert.equal(slot.level, level);
  assert.equal(JSON.stringify(rangeConfig), original, 'range adaptation never mutates saved config');
}
Object.assign(rangeRow, { dist: '4', maxDist: '2' });
assert.equal(resolveAttackSkillProfile(rangeConfig).slots[0].maxDistance, 4, 'upstream max below desired normalizes');
Object.assign(rangeRow, { dist: '1', maxDist: '1' });
assert.equal(Object.hasOwn(resolveAttackSkillProfile(rangeConfig).slots[0], 'distance'), false, 'legacy default preserves native range');
for (const value of ['', '-1', '0', '31', '2.5', 'NaN', 'Infinity', null, false, {}, [], NaN, Infinity]) {
  for (const key of ['dist', 'maxDist']) {
    Object.assign(rangeRow, { dist: '2', maxDist: '2', [key]: value });
    assert.equal(resolveAttackSkillProfile(rangeConfig).reason, 'ATTACK_SKILL_RANGE_INVALID');
  }
}
console.log('M1_ATTACK_SKILL_PROFILE_PASS range_cases=30 retained_selfskill=PASS');
