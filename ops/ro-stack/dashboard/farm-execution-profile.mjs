// Thin command adapter. The persisted player config selects the already
// accepted GI profile; rAthena remains the skill and attack authority.
import { isDeepStrictEqual } from 'node:util';
import { resolveHpPotionProfile } from './hp-potion-profile.mjs';
import { huntSkillCatalog, resolveAttackSkillProfile } from './attack-skill-profile.mjs';
import { resolveSelfRecoverySkillProfile } from './self-recovery-skill-profile.mjs';
import { backupConflict, BACKUP_IDS, resolveHuntSafety } from './config-schema.mjs';
import { huntBackupEnabled, huntPriorityCommandEnabled, huntSafetyCommandEnabled } from './config-capabilities.mjs';

// HUNT_SETTINGS_V3 Native start_farm.huntSafety projection.
export function huntSafetyPayload(config, { priority = huntPriorityCommandEnabled() } = {}) {
  const value = resolveHuntSafety(config);
  return { butterflyBelowPercent: value.butterflyBelowPercent, mobbedEscapeCount: value.mobbedEscapeCount,
    mvpAvoid: value.mvpAvoid, buffItems: [...value.buffItems],
    ...(value.deathGuard ? { deathGuard: { count: value.deathGuard.count,
      windowMs: value.deathGuard.windowMinutes * 60000 } } : {}),
    ...(value.potions ? { potions: { ...value.potions } } : {}), // a Native without them ignores the key
    // Empty/missing list is today's behaviour, so it is left out (an older Native never sees the key).
    ...(value.avoidMobIds?.length ? { avoidMobIds: [...value.avoidMobIds] } : {}),
    // G8L-287: same rule; also never sent before the Native attests it (CONTRACT.md).
    ...(priority && value.priorityMobIds?.length ? { priorityMobIds: [...value.priorityMobIds] } : {}) };
}
// Minimal start_farm payload for a save while AUTO_FARM is running (Native REPORT §五): nothing but the map and the list.
export const avoidMobsEditPayload = (targetMap, avoidMobIds, priorityMobIds) => ({ targetMap, huntSafety: { avoidMobIds: [...avoidMobIds],
  ...(priorityMobIds ? { priorityMobIds: [...priorityMobIds] } : {}) } });
// Live edit for the saved lists, or null when Native already runs them. priorityMobIds rides along only when attested and
// non-empty on either side, so with an empty list the edit is byte-for-byte today's {avoidMobIds} (CONTRACT.md).
export function huntListEditRules(targetMap, saved, running, { priority = huntPriorityCommandEnabled() } = {}) {
  const avoid = saved?.avoidMobIds ?? [], ranked = saved?.priorityMobIds ?? [], nativeRanked = running?.priorityMobIds ?? [];
  const sendRanked = priority && (ranked.length > 0 || nativeRanked.length > 0);
  if (isDeepStrictEqual(avoid, running?.avoidMobIds ?? []) && (!sendRanked || isDeepStrictEqual(ranked, nativeRanked))) return null;
  return avoidMobsEditPayload(targetMap, avoid, sendRanked ? ranked : undefined);
}

// Pin once at Dashboard startup. No file read on the hunt button path.
const skillCatalog = huntSkillCatalog();
function backupFor(combat) {
  const id = combat?.skills?.backupId;
  return huntBackupEnabled() && !backupConflict(combat?.skills) && ['HYBRID_DAMAGE','SKILL_CAST'].includes(combat?.profile) &&
    BACKUP_IDS.includes(id) && skillCatalog?.attacks.has(id) ? id : 0;
}

// Build a per-departure view only. Keep the strict row validators (also used by PUT).
// An invalid condition disqualifies the whole row, never just that condition.
// Keep Support targets off until the corresponding Native self-cast contract is live.
export function farmSkillPlan(config, { support = process.env.PA_HUNT_SUPPORT_V1_ENABLED === '1' } = {}) {
  const combat = config?.combat, skills = combat?.skills;
  const warnings = [];
  if (!Array.isArray(skills?.attackSlots) || !Array.isArray(skills?.selfSkills))
    return { config, warnings };
  const duplicate = huntBackupEnabled() && backupConflict(skills);
  if (duplicate) warnings.push('主力與備用技重複，已保留主力並停用該備用技。');
  if (!skills.attackSlots.length && !skills.selfSkills.length && combat.profile === 'MELEE_DAMAGE') return { config, warnings };
  const catalog = skillCatalog;
  function usable(key, resolve) {
    const attack = key === 'attackSlots';
    const kept = [];
    for (const [i, row] of skills[key].entries()) {
      if (row?.disabled === true) continue;
      const parsed = resolve({ combat: { skills: { [key]: [row] } } });
      const slot = parsed.slots?.[0];
      const skill = catalog?.all.get(slot?.skillId ?? Number(row?.skill));
      let why = '';
      if (!slot) {
        if (parsed.reason?.includes('MONSTERS')) why = '請重選怪物數門檻';
        else if (parsed.reason?.includes('PERCENT')) why = '請重選 HP 或 SP 門檻';
        else if (parsed.reason?.includes('RANGE')) why = '請重選施放距離';
        else if (parsed.reason?.includes('LEVEL')) why = '請重選技能等級';
        else why = '技能或施放條件無效，請重新選擇';
      } else if (skill?.maxLevel > 0 && slot.level > skill.maxLevel) why = '技能等級超過上限';
      else if (kept.length >= 8) why = '超過 8 格';
      else if (catalog && attack && !catalog.attacks.has(slot.skillId)) why = '不支援自動攻擊';
      else if (catalog && !attack && !['selfRecovery', 'selfBuff'].includes(skill?.automationMode)) why = '不支援自動輔助';
      else if (catalog && !attack && skill.targetType !== 'Self') {
        if (!support || skill?.targetType !== 'Support') why = '目前無法自動對自己施放';
        else if (slot.skillId === 28 ? slot.hpOperator !== '<' : !skill.automationStatus)
          why = slot.skillId === 28 ? '請設定血量低於多少時補血' : '不支援自動輔助';
      }
      if (!why) kept.push(row);
      else warnings.push((attack ? '攻擊' : '輔助') + '第 ' + (i + 1) + ' 格' +
        (skill?.name ? '「' + skill.name + '」' : '') + '暫停使用，' + why + '。');
    }
    return kept;
  }
  // Legacy migration used RANGED_DAMAGE for plain weapon attacks beyond two cells.
  // The current weapon profile carries distance separately; Native still caps it.
  const ranged = combat.profile === 'RANGED_DAMAGE' && combat.attack?.useWeapon === true && !skills.attackSlots.length;
  const attackSlots = combat.profile === 'MELEE_DAMAGE' ? [] : usable('attackSlots', resolveAttackSkillProfile);
  const selfSkills = usable('selfSkills', resolveSelfRecoverySkillProfile);
  const backup = backupFor(combat);
  const melee = !backup && combat.profile === 'HYBRID_DAMAGE' && combat.attack?.useWeapon === true && !attackSlots.length;
  const needsAttack = !backup && combat.profile === 'SKILL_CAST' && !attackSlots.length;
  if (melee) warnings.push('沒有可用的攻擊技能，本次先用普攻。');
  if (needsAttack) warnings.push('只用技能需要可用的攻擊技，請重選或改用普攻。');
  return { warnings, needsAttack, melee, config: { ...config, combat: { ...combat,
    profile: melee || ranged ? 'MELEE_DAMAGE' : combat.profile, skills: { ...skills, ...(duplicate ? {backupId:0} : {}), attackSlots, selfSkills } } } };
}

export function resolveFarmExecutionProfile(config, farmPayload, { huntSafety = huntSafetyCommandEnabled(), departure = false, support } = {}) {
  const plan = departure ? farmSkillPlan(config, { support }) : null;
  if (plan?.needsAttack) return { ok: false, reason: 'PROFILE_SKILL_ONLY_REQUIRES_SKILL' };
  const basic = plan?.melee && farmPayload.skillEnabled === true;
  const explicitRangedCast = config?.combat?.profile === 'RANGED_DAMAGE' && farmPayload.skillEnabled !== false;
  if (plan && !explicitRangedCast && (!plan.melee || basic)) config = plan.config;
  if (basic) farmPayload = { ...farmPayload, skillEnabled: false };
  const profile = config?.combat?.profile;
  const attackMode = config?.combat?.attack?.mode;
  const attackUseWeapon = config?.combat?.attack?.useWeapon;
  const huntRelocationEnabled = config?.combat?.travel?.flyWing?.enabled;
  const attackDistance = config?.combat?.attack?.distance;
  const attackMaxDistance = config?.combat?.attack?.maxDistance;
  if (!['MELEE_DAMAGE', 'RANGED_DAMAGE', 'SKILL_CAST', 'HYBRID_DAMAGE',
    'HEAL_SUPPORT', 'COMBAT_SUPPORT', 'FOLLOW_SUPPORT', 'PASSIVE_FOLLOW'].includes(profile))
    return { ok: false, reason: 'UNKNOWN_COMBAT_PROFILE' };
  if (!['MELEE_DAMAGE', 'SKILL_CAST', 'HYBRID_DAMAGE'].includes(profile))
    return { ok: false, reason: 'PROFILE_EXECUTOR_UNAVAILABLE' };
  if (attackMode !== 2)
    return { ok: false, reason: 'PROFILE_ATTACK_MODE_UNSUPPORTED' };
  if (typeof attackUseWeapon !== 'boolean')
    return { ok: false, reason: 'PROFILE_WEAPON_POLICY_INVALID' };
  if (typeof huntRelocationEnabled !== 'boolean')
    return { ok: false, reason: 'FARM_FLY_WING_POLICY_INVALID' };
  if (!Number.isInteger(attackDistance) || !Number.isInteger(attackMaxDistance) ||
      attackDistance < 1 || attackDistance > 30 ||
      attackMaxDistance < attackDistance || attackMaxDistance > 30)
    return { ok: false, reason: 'ATTACK_DISTANCE_CONTRACT_INVALID' };
  if (profile === 'SKILL_CAST' && (attackUseWeapon || farmPayload.skillEnabled !== true))
    return { ok: false, reason: 'PROFILE_SKILL_ONLY_REQUIRES_SKILL' };
  if (profile === 'HYBRID_DAMAGE' && (!attackUseWeapon || farmPayload.skillEnabled !== true))
    return { ok: false, reason: 'PROFILE_HYBRID_REQUIRES_BOTH' };
  if (profile === 'MELEE_DAMAGE' && !attackUseWeapon)
    return { ok: false, reason: 'PROFILE_NO_ATTACK_METHOD' };
  const hpPotion = resolveHpPotionProfile(config);
  if (!hpPotion.ok) return hpPotion;
  if (hpPotion.rules.length && farmPayload.survivalEnabled !== true)
    return { ok: false, reason: 'HP_POTION_REQUIRES_SURVIVAL' };
  // Normal attacks keep the player's rotation for later without activating it on hunt/travel.
  const attackSkills = profile === 'MELEE_DAMAGE' && farmPayload.skillEnabled === false
    ? { ok: true, slots: [] } : resolveAttackSkillProfile(config);
  if (!attackSkills.ok) return attackSkills;
  const backupSkillId = backupFor(config.combat);
  if (attackSkills.slots.length && farmPayload.skillEnabled !== true)
    return { ok: false, reason: 'ATTACK_SKILL_SLOTS_REQUIRE_SKILL_ENABLED' };
  const selfRecoverySkills = resolveSelfRecoverySkillProfile(config);
  if (!selfRecoverySkills.ok) return selfRecoverySkills;
  if (selfRecoverySkills.slots.length && farmPayload.survivalEnabled !== true)
    return { ok: false, reason: 'SELF_RECOVERY_SKILLS_REQUIRE_SURVIVAL' };
  return { ok: true, payload: {
    combatProfile: profile,
    ...(basic ? { skillEnabled: false, skillId: 0 } : {}),
    attackMode,
    attackUseWeapon,
    huntRelocationEnabled,
    attackDistance,
    attackMaxDistance,
    ...(hpPotion.rules.length ? { hpPotionRules: hpPotion.rules } : {}),
    ...(backupSkillId ? { skillId: backupSkillId, backupSkillId } : {}),
    ...(attackSkills.slots.length ? { skillId: attackSkills.slots[0].skillId, attackSkillSlots: attackSkills.slots } : {}),
    ...(selfRecoverySkills.slots.length ? { selfRecoverySkillSlots: selfRecoverySkills.slots } : {}),
    ...(huntSafety ? { huntSafety: huntSafetyPayload(config) } : {}),
  } };
}
