import { HUNT_GROUND_IDENTITIES } from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';

function costByLevel(value, maxLevel) {
  if (Number.isFinite(Number(value)))
    return Array.from({ length: maxLevel }, () => Number(value));
  if (!Array.isArray(value)) return [];
  const costs = Array.from({ length: maxLevel }, () => 0);
  for (const entry of value) {
    const level = Number(entry?.Level),
      amount = Number(entry?.Amount);
    if (level >= 1 && level <= maxLevel && Number.isFinite(amount))
      costs[level - 1] = amount;
  }
  return costs;
}

function enabledKeys(value) {
  return Object.entries(value ?? {})
    .filter(([, enabled]) => enabled === true)
    .map(([name]) => name);
}

export function skillMetadata(skillDatabaseSource) {
  return new Map(
    (skillDatabaseSource?.Body ?? []).map((skill) => {
      const maxLevel = Number(skill.MaxLevel) || 1,
        requires = skill.Requires ?? {};
      return [
        skill.Name,
        {
          id: Number(skill.Id), maxLevel,
          handle: skill.Name,
          description: skill.Description ?? '',
          type: skill.Type ?? '',
          targetType: skill.TargetType ?? 'Passive',
          range: Number.isFinite(Number(skill.Range)) ? Number(skill.Range) : 0,
          splash: skill.DamageFlags?.Splash === true,
          noDamage: skill.DamageFlags?.NoDamage === true,
          splashArea: skill.SplashArea !== undefined,
          quest: skill.Flags?.IsQuest === true,
          resources: {
            spCostByLevel: costByLevel(requires.SpCost, maxLevel),
            zenyCostByLevel: costByLevel(requires.ZenyCost, maxLevel),
            weapons: enabledKeys(requires.Weapon),
            ammo: enabledKeys(requires.Ammo),
            ammoAmount: Number(requires.AmmoAmount) || 0,
          },
        },
      ];
    }),
  );
}


const self = [
  [254, 'CR_GRANDCROSS'], [527, 'NJ_TATAMIGAESHI'], [535, 'NJ_KAENSIN'],
  [539, 'NJ_HYOUSYOURAKU'], [5216, 'AG_RAIN_OF_CRYSTAL', '水晶雨'], [5486, 'SS_KUNAIKAITEN', '苦無旋轉'],
];

export function huntAttackRows(metadata, jobs, names, verifiedNames = new Map()) {
  const jobNames = new Map(Object.values(jobs).flatMap(job => job.skills.map(row => [row.handle, row.name])));
  const rows = (pairs, targetType, automationMode) => pairs.map(([id, handle, fallback]) => {
    const skill = metadata.get(handle);
    // These two ground skills deal damage through their native child attacks.
    if (skill?.id !== id || skill.targetType !== targetType ||
        (skill.noDamage && !(targetType === 'Ground' && (id === 2418 || id === 2483))))
      throw new Error(`Invalid hunt attack ${id} ${handle}`);
    const verified = verifiedNames.get(id);
    if (verified && verified.handle !== handle)
      throw new Error(`Invalid hunt name ${id} ${handle}`);
    const { type, range, resources, maxLevel } = skill;
    return { id, handle, name: verified?.name || fallback || names.get(handle) || jobNames.get(handle) || skill.description || handle,
      type, range, targetType, resources, maxLevel, automationMode, area: true };
  });
  return [...rows(HUNT_GROUND_IDENTITIES.map(([id, handle]) => [id, handle]), 'Ground', 'attackGround'), ...rows(self, 'Self', 'attackSelf')];
}
