import { WEAPON_SPRITE as T } from './appearance-weapon-sprite.generated.mjs';

// Which weapon / weapon-trail / shield sprite a look draws. Legacy DB/DBManager.js getWeaponPath (:2494-2536), getWeaponTrail (:2543),
// getShieldPath (:2447-2460): <dir>/<class>/<class>_<sex><suffix>. The pack addresses a file by (shard key, suffix id):
//   weapon: job = `<h|d>-<class slug>` (h 인간족, d 도람족 = isDoram, :1193), id = suffix slug;   shield: job = class slug.
// Values below 103 (WeaponType.MAX) are the weapon type itself; a larger value is an item view, whose type the look API resolved.
const WEAPON_TYPE_MAX = 103;
const classSlug = job => T.classes[T.jobClass[job] ?? T.jobClass[0]]; // `WeaponJobTable[job] || WeaponJobTable[0]`

/** @param {{job:number, weapon?:{spriteId?:number, weaponType?:number}, left?:{spriteId?:number, weaponType?:number}|null}} input
 * @returns {{weapon:{kind:'weapon',job:string,id:string}|null, trail:{kind:'weapon',job:string,id:string}|null}} */
export function weaponSprites({ job, weapon, left }) {
  const typeOf = value => (value?.spriteId < WEAPON_TYPE_MAX ? value.spriteId : value?.weaponType);
  let type = typeOf(weapon);
  if (!Number.isSafeInteger(type) || type <= 0) return { weapon: null, trail: null };
  // getWeaponPath: knuckles are not drawn for the priest lines (PRIEST_KNUCKLE_INCOMPATIBLE_JOBS).
  if ((T.expansion[type] ?? type) === T.knuckleType && T.knuckleBlocked.includes(job)) return { weapon: null, trail: null };
  const leftType = typeOf(left);
  // `leftid`: a left-hand weapon turns the pair into its dual type (WeaponType[right + '_' + left]); with no such type the left one is not drawn.
  if (leftType > 0) type = T.dual[type]?.[leftType] ?? type;
  const dir = `${T.doram.includes(job) ? 'd' : 'h'}-${classSlug(job)}`;
  return {
    weapon: T.weapons[type] ? { kind: 'weapon', job: dir, id: T.weapons[type] } : null,
    trail: T.trails[type] ? { kind: 'weapon', job: dir, id: T.trails[type] } : null,
  };
}

/** Shield view 1-4 only (Native pushes views, never shield item ids). */
export function shieldSprite({ job, view }) {
  return T.shields[view] ? { kind: 'shield', job: classSlug(job), id: T.shields[view] } : null;
}
