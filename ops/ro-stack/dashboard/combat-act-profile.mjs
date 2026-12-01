// G8L-211 odin-audio W4: profile(entityId, facts) for combat-timeline, i.e. which ACT action every drawn layer of that
// entity plays, built the way roBrowserLegacy b6ee6af5 (RBL) chooses what it draws. Data is the generated copy of the W3
// ACT products (combat-act-data.generated.mjs); nothing here is a hand-written sound table.
//   PC ATTACK -> ATTACK1/2/3 by DB.getWeaponAction(weapon, job, sex), slice by DB.getAttackSlice (EntityAction.js:92-108)
//   PC speed: DB.getPCAttackMotion(job, sex, weapon, DB.isDualWeapon(...)), bow by DB.isBow (MapEngine/Entity.js:629-647)
//   left hand ATTACK3 (MapEngine/Entity.js:832-840), HURT 6, DIE 8 (EntityAction.js:159-174); monster 2 / 3 / 4 (:222-230)
//   ACT index = action * 8 + (Camera.direction + entity.direction) % 8 (EntityRender.js:768-769)
// Project rules RBL does not have (REPORT): a look that has not arrived gives no profile (decision q5), and the facing
// is RBL's initial one because ATTACK_ACT carries no positions.
import { COMBAT_ACT_DATA } from './combat-act-data.generated.mjs';

// RBL Renderer/Entity/Entity.js:227 set(): a new entity faces 4; Camera.direction starts at 0 (Camera.js:116).
export const DEFAULT_DIRECTION = 4;
const PC = { IDLE: 0, HURT: 6, DIE: 8, ATTACK2: 10, ATTACK3: 11, SKILL: 12 }; // EntityAction.js:159-174
// MapEngine/Entity.js:850-856: KAGEROU, OBORO swing ATTACK with the left hand, not ATTACK3.
const LEFT_ATTACK_JOBS = new Set([4211, 4212, 4223, 4224]);
// Default skill action, SkillAction.js:94-98 via MapEngine/Entity.js:1608-1612; DBManager.js:1193-1195 isDoram, :1269-1286 S_JOBS_MONK.
const MONK_JOBS = new Set([15, 4016, 4070, 4077, 4342, 4262, 4038, 4106, 4125, 4139, 4127, 4166, 4179, 4275]);
const skillAction = job => ((job >= 4217 && job <= 4220) || job === 4308 || job === 4315 ? PC.ATTACK2 : MONK_JOBS.has(job) ? PC.IDLE : PC.SKILL);
const ASSASSIN_JOBS_00018F7 = new Set([4334, 4267]); // the two assassin-line jobs 00018f7's S_JOBS_ASSASSIN has and the generated rows lack (see player())
const ASSASSIN_ROW_JOB = 12; // JobId.ASSASSIN: its row's weapon types are ASSASSIN_DUAL_WEAPON_TYPES (DBManager.js:62-70), already in the data
const BOW = 11; // WeaponType.BOW; DB.isBow (DBManager.js:2355) takes getWeaponType(weapon, true), so expansions are BOW too

// Which side of the event the entity is: ATTACK_ACT names both (s / t with sk / tk, sc / tc), MONSTER_KILL one monster.
export function combatSide(entityId, facts) {
  if (facts && 'sk' in facts) {
    if (entityId === facts.s) return { kind: facts.sk, mobId: facts.sc };
    if (entityId === facts.t) return { kind: facts.tk, mobId: facts.tc };
    return null;
  }
  return facts?.mobId > 0 && entityId === facts.entityId ? { kind: 'mob', mobId: facts.mobId } : null;
}

// lookOf(entityId) -> raw look { job, sex, weapon, shield, ... } | null; weaponTypeOf(look) -> base weapon type | null
// (combat-audio.mjs createWeaponTypeOf, the RBL getWeaponType port).
export function createCombatActProfile({ data = COMBAT_ACT_DATA, lookOf, weaponTypeOf, direction = DEFAULT_DIRECTION, diagnose = () => {} }) {
  const index = action => action * 8 + direction;
  // One ACT action of one layer: the sound group that holds it, as combat-timeline's { frames, delayMs, events }.
  const layerAction = (groups, act) => {
    const group = groups?.find(g => g.actions.includes(act));
    return group && { frames: group.frames, delayMs: group.frameMs, events: group.events.map(([frame, file]) => ({ frame, file })) };
  };
  const layer = (sig, acts) => {
    const groups = sig && data.sigs[sig];
    const out = {};
    for (const act of acts) { const entry = layerAction(groups, act); if (entry) out[act] = entry; }
    return out;
  };

  function monster(mobId) {
    const mob = data.monsters[mobId];
    if (!mob) return null;
    const motions = {}, body = {};
    for (const kind of ['attack', 'hurt', 'die']) {
      const m = mob[kind];
      const act = index(data.mobMotions[kind]);
      motions[kind] = { action: act };
      const seen = m?.dirDiff?.[direction] ?? m; // the extraction keeps directions that differ apart
      if (seen) body[act] = { frames: seen.frames, delayMs: seen.frameMs, events: seen.events.map(([frame, file]) => ({ frame, file })) };
    }
    return { motions, layers: { body } };
  }

  function player(look) {
    if (!look || !Number.isInteger(look.job) || !Number.isInteger(look.sex)) return null;
    const type = weaponTypeOf(look);
    if (type === null) return null;
    const { job, sex } = look;
    const jobTable = data.weaponAction.jobs[job];
    const table = data.weaponAction.tables[Array.isArray(jobTable) ? jobTable[sex] : jobTable];
    const attack = [data.attackActions.ATTACK1, data.attackActions.ATTACK2, data.attackActions.ATTACK3][table?.[type] ?? 0];
    const slice = data.attackSlice[job]?.[type] ?? null;
    const dual = Boolean(data.dualWeapon[job]?.[sex]?.includes(type));
    const rowOf = d => data.pcAttackMotion.byJob[job]?.find(([s, rd, , types]) => s === sex && rd === d && (types === 'all' || types.includes(type)));
    // G8L-211 R2: roBrowserLegacy 00018f7 DB/DBManager.js:1862-1865 answers an assassin's katar / two-blade type 3.0 before it looks at
    // dual at all. The rows are b6ee6af5's, whose 3.0 is in the non-dual branch only though its isDualWeapon calls those types dual: a dual
    // look with no row of its own takes the non-dual 3.0 row of its type (in b6ee6af5 only the assassin branch answers 3.0).
    const row = rowOf(dual ? 1 : 0) ?? (dual && rowOf(0)?.[2] === 3 ? rowOf(0) : undefined);
    // G8L-211 R4: 00018f7 DBManager.js:1213-1230 S_JOBS_ASSASSIN also holds GUILLOTINE_CROSS_2ND (4334, :1218) and SHADOW_CROSS_RIDING (4267, :1229), which
    // b6ee6af5's rows (the generated data) do not carry; getPCAttackMotion answers 3.0 for them and the katar / two-blade types before looking at dual (:1862-1865).
    const assassinRow = ASSASSIN_JOBS_00018F7.has(job) && data.pcAttackMotion.byJob[ASSASSIN_ROW_JOB]?.[0]?.[3]?.includes(type) ? 3 : undefined;
    const swing = { action: index(attack), ...(slice ? { frame: slice.frame, length: slice.length } : {}) };
    const motions = {
      attack: swing,
      attackLeft: LEFT_ATTACK_JOBS.has(job) ? swing : { action: index(PC.ATTACK3) }, hurt: { action: index(PC.HURT) }, die: { action: index(PC.DIE) },
    };
    const acts = Object.values(motions).map(m => m.action);
    const layers = {
      body: layer(data.bodies[`${job}|${sex}`], acts),
      weapon: layer(data.weapons[`${job}|${sex}|${type}`], acts),
      weapon_trail: layer(data.trails[`${job}|${sex}|${type}`], acts),
      shield: layer(look.shield > 0 ? data.shields[`${job}|${sex}|${look.shield}`] : null, acts),
    };
    return { attackMotion: row ? row[2] : assassinRow ?? data.pcAttackMotion.default, bow: type === BOW, motions: { ...motions, skill: { action: index(skillAction(job)) } }, layers };
  }

  return function profile(entityId, facts) {
    const side = combatSide(entityId, facts);
    if (side?.kind === 'mob') return monster(side.mobId);
    if (side?.kind !== 'pc') return null;
    const look = lookOf(entityId);
    if (!look) { diagnose('combat_profile_look_missing', 1, { entity: entityId }); return null; } // decision q5
    return player(look);
  };
}
