import { WEAPON_ACTION } from './appearance-attack-group.generated.mjs';

// Which ACT attack group a PC plays for 'attack'. roBrowserLegacy EntityAction.js:94-112: ATTACK ->
// [ATTACK1, ATTACK2, ATTACK3][DB.getWeaponAction(weapon, job, sex)]; DBManager.js:2708-2725 reads the job's table
// (a [female, male] pair for some jobs), a type it does not list plays ATTACK1. Never READYFIGHT (action 4).
const GROUPS = ['attack', 'attack2', 'attack3'];
export function attackGroupFor({ job, sex, weaponType }) {
  const jobTable = WEAPON_ACTION.jobs[job];
  const table = WEAPON_ACTION.tables[Array.isArray(jobTable) ? jobTable[sex] : jobTable];
  return GROUPS[table?.[weaponType] ?? 0] ?? 'attack';
}
