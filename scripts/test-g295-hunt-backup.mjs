import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultCanonicalConfig, defaultConfigRow, validateCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { m1ConfigExecutionCapabilities, configWriteAdmission } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { setBackupSkill, addAttackSkill, backupChoices, applyViewToConfig, viewFromConfig } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';
import { resolveFarmExecutionProfile, farmSkillPlan } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const execute = config => resolveFarmExecutionProfile(config, {
  skillEnabled: config.combat.profile !== 'MELEE_DAMAGE', survivalEnabled: true
}, { departure: true });
const execution = () => ({editable:true,capabilities:m1ConfigExecutionCapabilities(true,true)});
const equipped = id => {
  const base = defaultCanonicalConfig();
  const view = viewFromConfig(base);
  view.combat.style = 'SKILL_CAST';
  view.combat.backupId = id;
  return applyViewToConfig(base, view).config;
};
test('only learned first-job damage from own family', () => {
  const learned = [11,13,14,15,17,19,20,21,28,30,83,156].map(id => ({id,learned:1}));
  const allowed = job => backupChoices(job,learned).map(s => s.id);
  for (const job of [4,8,15,4005,4009,4016]) assert.deepEqual(allowed(job),[156]);
  for (const job of [2,9,16]) assert.deepEqual(allowed(job),[11,13,14,15,17,19,20,21]);
  assert.deepEqual(allowed(14),[]);
  assert.deepEqual(backupChoices(4,[{id:156,learned:0}]),[]);
});
test('old config stays valid, old Native never receives a backup or a paid substitute', () => {
  delete process.env.PA_HUNT_BACKUP_V1_ENABLED;
  const old = defaultCanonicalConfig();
  delete old.combat.skills.backupId;
  assert.deepEqual(validateCanonicalConfig(old),[]);
  const next = equipped(156);
  assert.equal(configWriteAdmission(old,next,execution()).ok,false);
  assert.equal(execute(next).ok,false);
  for (const id of [28,30,83,156.5,'156',-1]) {
    assert.ok(validateCanonicalConfig(equipped(id)).some(e => e.path === 'combat.skills.backupId'));
  }
});
test('dedicated ninth row keeps other primary levels and SP conditions', () => {
  process.env.PA_HUNT_BACKUP_V1_ENABLED='1';
  const c = equipped(156);
  assert.deepEqual(validateCanonicalConfig(c),[]);
  assert.deepEqual(configWriteAdmission(defaultCanonicalConfig(),c,execution()).unsupportedPaths,[]);
  assert.equal(viewFromConfig(c).combat.backupId,156);
  assert.equal(farmSkillPlan(c).needsAttack,false);
  assert.equal(execute(c).payload.backupSkillId,156);
  assert.equal(execute(c).payload.skillId,156);
  assert.equal(execute(c).payload.attackSkillSlots,undefined);
  c.combat.skills.attackSlots = [83,11,13,14,15,17,19,20].map(id => {
    const row = defaultConfigRow('attackSkill'); row.skill = String(id); row.conditions.sp = '> 50%'; return row;
  });
  const {payload} = execute(c);
  assert.equal(payload.attackSkillSlots.length,8);
  assert.equal(payload.attackSkillSlots[0].spPercent,50);
  assert.equal(payload.backupSkillId,156);
  c.combat.profile='MELEE_DAMAGE'; c.combat.attack.useWeapon=true;
  assert.equal(execute(c).payload.backupSkillId,undefined);
  const view = viewFromConfig(c); view.combat.backupId=0;
  assert.equal(applyViewToConfig(c,view).config.combat.skills.backupId,0);
});
test('mage primary runs first, no primary row is overwritten', () => {
  process.env.PA_HUNT_BACKUP_V1_ENABLED='1';
  for (const id of [11,13,14,15,17,19,20,21]) {
    const c = equipped(id);
    c.combat.skills.attackSlots = [{ ...defaultConfigRow('attackSkill'), skill:'83' }];
    const {payload} = execute(c);
    assert.equal(payload.skillId,83);
    assert.equal(payload.backupSkillId,id);
    assert.equal(payload.attackSkillSlots.length,1);
  }
});

test('last choice moves the skill both ways in a single save, even from a disabled row', () => {
  process.env.PA_HUNT_BACKUP_V1_ENABLED='1';
  for (const [id,job,handle] of [[156,4,'AL_HOLYLIGHT'],[19,2,'MG_FIREBOLT']]) {
    const skill = {id,handle,type:'Magic'};
    let c = defaultCanonicalConfig(), v = viewFromConfig(c);
    addAttackSkill(v.combat,skill,1,job);
    v.combat.attackSkills[0].enabled=false;
    setBackupSkill(v.combat,id);
    assert.equal(v.combat.attackSkills.length,0);
    const backup = applyViewToConfig(c,v).config;
    assert.equal(backup.combat.skills.backupId,id);
    assert.deepEqual(backup.combat.skills.attackSlots,[]);
    assert.equal(execute(backup).payload.backupSkillId,id);
    v = viewFromConfig(backup);
    addAttackSkill(v.combat,skill,1,job);
    assert.equal(v.combat.backupId,0);
    const main = applyViewToConfig(backup,v).config;
    assert.equal(execute(main).payload.backupSkillId,undefined);
    assert.deepEqual(execute(main).payload.attackSkillSlots.map(s=>s.skillId),[id]);
    assert.equal(configWriteAdmission(backup,main,execution()).ok,true);
    assert.equal(configWriteAdmission(main,backup,execution()).ok,true);
    const duplicate = structuredClone(main);
    duplicate.combat.skills.backupId = id;
    assert.equal(configWriteAdmission(main,duplicate,execution()).ok,false);
    assert.equal(execute(duplicate).payload.backupSkillId,undefined);
    assert.equal(viewFromConfig(duplicate).combat.backupId,0);
    assert.match(farmSkillPlan(duplicate).warnings.join(''),/重複/);
  }
});
test('keep remaining order, do not drop backup if the primary list is full', () => {
  const c = viewFromConfig(equipped(19)).combat;
  c.attackSkills = [11,13,14,15,17,20,21,83].map(skillId=>({skillId}));
  addAttackSkill(c,{id:19},1,2);
  assert.equal(c.backupId,19);
  setBackupSkill(c,14);
  assert.deepEqual(c.attackSkills.map(r=>r.skillId),[11,13,15,17,20,21,83]);
  assert.equal(c.backupId,14);
});
