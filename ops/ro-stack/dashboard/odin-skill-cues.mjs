// Skill cue data layer (S15-A): sight skill events -> descriptions of what to draw. Pure: no DOM, no engine, no timers.
// Rules follow roBrowserLegacy 00018f7 (Engine/MapEngine/Entity.js, Skill.js, Renderer/EffectManager.js); every table comes
// from odin-skill-tables.generated.js (scripts/generate-odin-skill-tables.mjs), nothing is copied by hand.
// Every cue has `draw`; draw:false carries a `reason` (never guessed, never replaced by another id).

// Entity.js:1624 SkillAction.SPLASH / SKILL (e_damage_type), used by the `ty` of a sight skl event.
const TYPE_SPLASH = 5;
const TYPE_SKILL = 6;
// Product decision (PLAN Q-a): Legacy shows 'Unknown Skill !!' (Entity.js:1447); players never see English.
const UNKNOWN_SKILL = '未知技能';

const asList = value => value === undefined || value === null ? [] : [value].flat();

function tablesOf(context) {
  const tables = context.tables ?? globalThis.roOdinSkillTables;
  if (!tables) throw new Error('odin-skill-cues: odin-skill-tables.generated.js is not loaded');
  return tables;
}

// Effect id gate: numeric, not a function result, and inside the approved FX scope.
function effectCue(base, raw, scope) {
  if (raw === '<function>') return { ...base, effectId: null, draw: false, reason: 'dynamic-effect' };
  if (typeof raw !== 'number') return { ...base, effectId: raw, draw: false, reason: 'non-numeric-effect' };
  if (!scope.has(String(raw))) return { ...base, effectId: raw, draw: false, reason: 'not-in-scope' };
  return { ...base, effectId: raw, draw: true };
}

function effectCues(base, raw, scope) {
  return asList(raw).map(value => effectCue(base, value, scope));
}

// One table slot, played on an owner that must exist (Legacy: ownerAID of EffectManager.spam).
function slotCues(entry, slot, owner, base, scope, extra = {}) {
  const raw = entry[slot];
  if (owner == null) return asList(raw).map(() => ({ ...base, slot, draw: false, reason: `${base.on}-missing` }));
  return effectCues({ ...base, slot, actor: owner, ...extra }, raw, scope);
}

function speech(tables, actor, kind, skillId) {
  const name = Object.hasOwn(tables.names, skillId) ? tables.names[skillId] : UNKNOWN_SKILL;
  return { kind: 'speech', actor, text: `${name} !!`, ms: tables.constants.dialogMs, draw: true, entityKind: kind };
}

// Entity.js:60-89 exclusion + player-class sources only (Entity.js:1436-1443, 1585-1595, 1829-1837; sight has pc/mob only).
function mayShout(tables, source, skillId) {
  return source.kd === 'pc' && !tables.exclude.includes(skillId);
}

// Entity.js:1454-1468 / 1600-1614: table action, else the per-job default; dead or sitting actors do nothing.
function actionCue(tables, context, actor, source, skillId) {
  if (source.action === 'die' || source.action === 'sit') return [];
  if (Object.hasOwn(tables.actions, skillId)) {
    const chain = tables.actions[skillId];
    return chain === false ? [] : [{ kind: 'action', actor, chain, source: 'table', draw: true }];
  }
  const job = context.jobKind ? context.jobKind(source.cls) : undefined;
  const key = job === 'doram' ? 'DEFAULT_DORAM' : job === 'monk' ? 'DEFAULT_MONK' : 'DEFAULT';
  return [{ kind: 'action', actor, chain: tables.actionDefaults[key], source: key, draw: true }];
}

// Entity.js:1742-1960 onEntityCastSkill.
function castCues(event, context, tables, scope) {
  const source = context.entity(event.s);
  if (!source) return [];
  const k = tables.constants;
  const entry = Object.hasOwn(tables.effects, event.sk) ? tables.effects[event.sk] : null;
  const cues = [];
  const timed = event.ms > 0;
  const actor = event.s;
  // :1776-1783 the bar only exists when the packet has a delay and the table does not hide it.
  const hideBar = entry !== null && entry.hideCastBar === true;
  if (timed) {
    cues.push(hideBar ? { kind: 'castBar', actor, ms: event.ms, draw: false, reason: 'hideCastBar' }
      : { kind: 'castBar', actor, ms: event.ms, color: k.castBar.color, width: k.castBar.width, height: k.castBar.height, draw: true });
  }
  // :1808-1810 Auto Counter never has a delay: fixed bar, set after (and over) the packet's own.
  if (event.sk === k.castBar.autoCounter.skillId) {
    cues.push({ kind: 'castBar', actor, ms: k.castBar.autoCounter.ms, color: k.castBar.color, width: k.castBar.width, height: k.castBar.height, draw: true });
  }
  if (source.kd === 'pc') cues.push({ kind: 'action', actor, chain: ['SKILL'], hold: timed, source: 'cast', draw: true });
  if (mayShout(tables, source, event.sk)) cues.push(speech(tables, actor, source.kd, event.sk));
  if (entry) cues.push(...slotCues(entry, 'beginCastEffectId', actor, { kind: 'effect', on: 'caster' }, scope));
  if (!timed) return cues;
  // :1848-1875 lock-on on a target other than the caster, otherwise the ground sample at x,y.
  const target = event.t === event.s ? null : context.entity(event.t);
  if (target) {
    cues.push(effectCue({ kind: 'lockon', actor: event.t, ms: event.ms }, k.lockOnEffectId, scope));
  } else if (event.x && event.y) {
    cues.push(effectCue({ kind: 'groundSample', actor, x: event.x, y: event.y, ms: event.ms }, k.groundSampleEffectId, scope));
  }
  // :1878-1880 hideCastAura, and CastAuraRule.js:21-28 for ids the official client gives no element aura.
  const noElementAura = k.noElementAuraRanges.some(([first, last]) => event.sk >= first && event.sk <= last);
  const own = entry !== null && Object.hasOwn(entry, 'castAuraEffectId') ? entry.castAuraEffectId : null;
  const hideAura = (entry !== null && entry.hideCastAura === true) || (noElementAura && !own);
  if (hideAura) {
    cues.push({ kind: 'ring', actor, ms: event.ms, draw: false, reason: 'hideCastAura' });
  } else if (own) {
    // :1926-1930 a skill's own aura replaces the element ring for the whole cast; a list plays each entry.
    cues.push(...effectCues({ kind: 'ring', actor, ms: event.ms, source: 'skill' }, own, scope));
  } else {
    // :1891-1921 element -> ring; any other value keeps the :1885 default.
    const ring = Object.hasOwn(tables.elements, event.el) ? tables.elements[event.el] : k.ringDefaultEffectId;
    cues.push(effectCue({ kind: 'ring', actor, ms: event.ms, source: 'element', element: event.el }, ring, scope));
  }
  return cues;
}

// Entity.js:1941-1946 onEntityCastCancel: the bar and every cast effect of that entity.
function cancelCues(event, context, tables) {
  if (!context.entity(event.id)) return [];
  return [{ kind: 'castClear', actor: event.id, effectIds: tables.constants.castCancelEffectIds, draw: true }];
}

// Entity.js:1436-1514 onEntityUseSkill.
function itemUseCues(event, context, tables, scope) {
  const source = context.entity(event.s);
  const target = context.entity(event.t);
  const entry = Object.hasOwn(tables.effects, event.sk) ? tables.effects[event.sk] : null;
  const cues = [];
  if (source) {
    if (mayShout(tables, source, event.sk)) cues.push(speech(tables, event.s, source.kd, event.sk));
    cues.push(...actionCue(tables, context, event.s, source, event.sk));
  }
  // :1473 if (dstEntity) wraps :1511 spamSkill and the success rows: no target in sight, no table effect on either end.
  if (entry && target) {
    // EffectManager.js:968-1036 spamSkill: effectId on the target, effectIdOnCaster on the caster.
    cues.push(...slotCues(entry, 'effectId', event.t, { kind: 'effect', on: 'target' }, scope));
    cues.push(...slotCues(entry, 'effectIdOnCaster', source && event.s, { kind: 'effect', on: 'caster' }, scope));
    // :1511-1514 success effects only when the packet says the skill worked.
    if (event.ok === 1) {
      cues.push(...slotCues(entry, 'successEffectId', event.t, { kind: 'effect', on: 'target' }, scope));
      cues.push(...slotCues(entry, 'successEffectIdOnCaster', source && event.s, { kind: 'effect', on: 'caster' }, scope));
    }
  }
  return cues;
}

// DB/Skills/SkillMotionEffect.js:376-422 getMotionEffect + motionEffectForPacket, over the generated tables.motion (the real module's exports).
const inRanges = (ranges, id) => ranges.some(([first, last]) => id >= first && id <= last);

function motionEffectFor(motion, skillId, damageType, level, targetFound) {
  if (!motion.MOTION_DAMAGE_TYPES.includes(damageType)) return null;
  if (motion.SPLASH_DAMAGE_TYPES.includes(damageType)) {
    if (targetFound && !motion.SPLASH_AS_NORMAL.includes(skillId)) return null;
    const stops = Object.hasOwn(motion.SPLASH_STOP_WITHOUT_TARGET, skillId) ? motion.SPLASH_STOP_WITHOUT_TARGET[skillId] : null;
    if (!targetFound && stops && stops.includes(damageType)) return null;
  }
  if (level === -2 || inRanges(motion.NO_MOTION_EFFECT_RANGES, skillId)) return null;
  if (!(skillId > 0) || inRanges(motion.UNKNOWN_RANGES, skillId) || inRanges(motion.NONE_RANGES, skillId)) return null;
  for (const [effectId, ranges] of Object.entries(motion.MOTION_EFFECT_RANGES)) {
    if (inRanges(ranges, skillId)) return Number(effectId);
  }
  return motion.DEFAULT_MOTION_EFFECT;
}

// EffectManager.js:1289-1297 spamSkillMotion: the caster's motion effect, not replayed when the row's own damageEffectIdOnCaster already has that id.
function motionCues(event, tables, entry, caster, targetFound, scope) {
  const effectId = motionEffectFor(tables.motion, event.sk, event.ty, event.lv, targetFound);
  if (!event.s) return [];
  if (asList(entry.damageEffectIdOnCaster).includes(effectId)) return [];
  return slotCues({ motionEffect: effectId }, 'motionEffect', caster, { kind: 'effect', on: 'caster' }, scope);
}

// EffectManager.js:1253-1257 (spamSkillDamage play): entry.at(Math.floor(random() * entry.length)) for each list inside the row, in row order.
// A single id is returned as is; a list draws only for the lists inside it.
function pickOne(entry, slot, random) {
  const raw = entry[slot];
  if (!Array.isArray(raw)) return entry;
  return { [slot]: raw.map(item => Array.isArray(item) ? item.at(Math.floor(random() * item.length)) : item) };
}

// Entity.js:1585-1734 onEntityUseSkillToAttack.
function damageCues(event, context, tables, scope) {
  const source = context.entity(event.s);
  const target = context.entity(event.t);
  const entry = Object.hasOwn(tables.effects, event.sk) ? tables.effects[event.sk] : {};
  const cues = [];
  if (source) {
    if (mayShout(tables, source, event.sk) && !(event.lv < 0) && !(event.sk < 0)) cues.push(speech(tables, event.s, source.kd, event.sk));
    cues.push(...actionCue(tables, context, event.s, source, event.sk));
  }
  const on = { target: { kind: 'effect', on: 'target' }, caster: { kind: 'effect', on: 'caster' } };
  const owner = { target: target && event.t, caster: source && event.s };
  // Entity.js:1713 loops i < pkt.count: a packet with no hits plays no hit or before-hit effect.
  const hits = event.div;
  // EffectManager.js:1321 hitEffectOnce returns before every hit row (caster rows too) from the second hit on.
  const hitRows = entry.hitEffectOnce ? 1 : hits;
  // :1671-1684 hit and before-hit effects belong to a damaging (truthy, :1673), non-self skill packet.
  if (event.dmg && hits > 0 && target && !(event.s === event.t && event.ty === TYPE_SKILL)) {
    cues.push(...slotCues(entry, 'beforeHitEffectId', owner.target, on.target, scope, { count: hits }));
    cues.push(...slotCues(entry, 'beforeHitEffectIdOnCaster', owner.caster, on.caster, scope, { count: hits }));
    cues.push(...slotCues(entry, 'hitEffectId', owner.target, on.target, scope, { count: hitRows }));
    cues.push(...slotCues(entry, 'firstHitEffectId', owner.target, on.target, scope, { count: 1 }));
    cues.push(...slotCues(entry, 'hitEffectIdOnCaster', owner.caster, on.caster, scope, { count: hitRows }));
  }
  // :1728 spamSkillDamage: each damage packet. EffectManager.js:1253-1257: a list inside the row plays one of its effects, picked at random.
  const random = typeof context.random === 'function' ? context.random : Math.random;
  cues.push(...slotCues(pickOne(entry, 'damageEffectIdOnCaster', random), 'damageEffectIdOnCaster', owner.caster, on.caster, scope));
  cues.push(...slotCues(pickOne(entry, 'damageEffectIdOnTarget', random), 'damageEffectIdOnTarget', owner.target, on.target, scope));
  // :1729 spamSkillMotion: every packet, the target only has to be known or not.
  cues.push(...motionCues(event, tables, entry, owner.caster, Boolean(target), scope));
  // :1732-1735 release and the table effects, both ends present and not a splash packet.
  if (source && target && event.ty !== TYPE_SPLASH) {
    cues.push(...slotCues(entry, 'releaseEffectId', owner.target, on.target, scope));
    cues.push(...slotCues(entry, 'effectId', owner.target, on.target, scope));
    cues.push(...slotCues(entry, 'effectIdOnCaster', owner.caster, on.caster, scope));
  }
  return cues;
}

// Skill.js:136-142 onSkillToGround -> EffectManager.js:968-1036 spamSkill with a position and the packet level.
function groundCues(event, context, tables, scope) {
  const entry = Object.hasOwn(tables.effects, event.sk) ? tables.effects[event.sk] : null;
  if (!entry) return [];
  const source = context.entity(event.s);
  const ground = { kind: 'effect', on: 'ground', x: event.x, y: event.y };
  const cues = slotCues(entry, 'effectId', event.s, ground, scope);
  // :979-1000 groundEffectIdByLevel: index level-1, a level past the end plays the last.
  // A level below 1 or a missing row indexes nothing; a falsy file id is skipped (EffectManager.js:998 if (effectId)).
  const byLevel = asList(entry.groundEffectIdByLevel);
  const picked = byLevel[Math.min(event.lv, byLevel.length) - 1];
  if (picked) cues.push(...effectCues({ ...ground, slot: 'groundEffectIdByLevel', actor: event.s, level: event.lv }, picked, scope));
  cues.push(...slotCues(entry, 'effectIdOnCaster', source && event.s, { kind: 'effect', on: 'caster' }, scope));
  return cues;
}

// Entity.js:1524-1526 -> EffectManager.js:877-940 spamSkillZone: kind is the unit id; the older effect plays once when none is known.
function unitCues(event, tables, scope) {
  // EffectManager.js:931-932 skillLevel / unitRange travel with every row; the creator (otherAID) is the packet's src.
  const base = { kind: 'groundUnit', actor: event.id, x: event.x, y: event.y, unitKind: event.kind, src: event.src, level: event.lv, range: event.range };
  const listed = Object.hasOwn(tables.units, event.kind) ? tables.units[event.kind] : [];
  const primary = listed.map(value => effectCue({ ...base, persistent: true }, value, scope));
  if (primary.some(cue => cue.draw)) return primary;
  const older = Object.hasOwn(tables.unitFallback, event.kind) ? tables.unitFallback[event.kind] : [];
  const fallback = older.map(value => effectCue({ ...base, persistent: false }, value, scope));
  const all = [...primary, ...fallback];
  return all.length > 0 ? all : [{ ...base, effectId: null, draw: false, reason: 'unit-kind-unknown' }];
}

// The generated tables are deep-frozen (odin-skill-tables.generated.js freeze): a frozen list cannot change, so its Set is built once
// and every packet or hit reads that one (#634 review MINOR-1). A list that can still change (a caller's own scope) is read again each call.
const frozenScopes = new WeakMap();
function scopeOf(list) {
  if (typeof list !== 'object' || !Object.isFrozen(list)) return new Set(Array.from(list, String));
  let set = frozenScopes.get(list);
  if (set === undefined) {
    set = new Set(Array.from(list, String));
    frozenScopes.set(list, set);
  }
  return set;
}

/**
 * @param {object} event sight event (cast/cancel/use/skl/gnd/unit/unitdel/fx), fields as in PLAN §1.
 * @param {{entity:(id:number)=>?{kd:string,action?:string,cls?:number}, jobKind?:(cls:number)=>?string,
 *          tables?:object, scope?:Iterable<string|number>}} context
 * @returns {object[]} cues; draw:false entries carry a reason.
 */
export function skillCues(event, context) {
  const tables = tablesOf(context);
  const scope = scopeOf(context.scope ?? tables.fxScope);
  switch (event.e) {
    case 'cast': return castCues(event, context, tables, scope);
    case 'cancel': return cancelCues(event, context, tables);
    case 'use': return itemUseCues(event, context, tables, scope);
    case 'skl': return damageCues(event, context, tables, scope);
    case 'gnd': return groundCues(event, context, tables, scope);
    case 'unit': return unitCues(event, tables, scope);
    case 'unitdel': return [{ kind: 'groundUnitEnd', actor: event.id, draw: true }];
    case 'fx': {
      const owner = context.entity(event.id);
      return owner ? [effectCue({ kind: 'effect', slot: 'direct', on: 'target', actor: event.id }, event.ef, scope)]
        : [{ kind: 'effect', slot: 'direct', on: 'target', actor: event.id, effectId: event.ef, draw: false, reason: 'target-missing' }];
    }
    default: return [];
  }
}

// Entity.js:101 C_MULTIHIT_DELAY (PLUSATTACKED_MOTIONTIME), the same constant as combat-timeline.mjs.
const C_MULTIHIT_DELAY = 200;
// The rows Legacy spams once per ZC_NOTIFY_SKILL outside spamSkillHit, by slot, and when (ms after the packet's Renderer.tick):
//   Entity.js:1714 spamSkillBeforeHit  tick + C_MULTIHIT_DELAY * i for i < pkt.count, inside the damaging, non-self branch (:1671-1673)
//   Entity.js:1728 spamSkillDamage     tick, once (its hitCount is read only by FUNC effects: DB/Effects/EffectTable.js:1469,1585 BoltRain, SoulStrikeEffect.js:98; none is drawn here)
//   Entity.js:1733 spamSkillRelease    tick                (srcEntity && dstEntity && action != SPLASH, :1731)
//   Entity.js:1734 spamSkill           tick + pkt.attackMT (same condition; attackMT capped to 1..9999 at :1569-1570)
const PACKET_TIMING = Object.freeze({
  beforeHitEffectId: 'beforeHit', beforeHitEffectIdOnCaster: 'beforeHit',
  damageEffectIdOnCaster: 'damage', damageEffectIdOnTarget: 'damage',
  releaseEffectId: 'release', effectId: 'skill', effectIdOnCaster: 'skill' });

// One combat-timeline skill packet (its motion cue is the packet's Renderer.tick) -> the rows above, with their start offset.
// present(id): the actor is in sight (Legacy EntityManager.get); release / spamSkill need both ends, before-hit the target. Hit rows are
// combatSkillHitCues' (one call per hit): the two share no slot, so one packet never plays a row twice. null: the table is not loaded yet.
export function combatSkillPacketCues(facts, present, random = Math.random) {
  if (!(facts && facts.skl > 0)) return [];
  const loaded = globalThis.roOdinSkillTables;
  if (loaded === undefined || loaded === null) return null;
  const actorBody = { kd: 'pc', action: 'idle' };
  const known = typeof present === 'function' ? present : () => false;
  const packetCues = skillCues({
    e: 'skl', s: facts.s, t: facts.t, sk: facts.skl, lv: facts.lv, amo: facts.amo, dmo: facts.dmo,
    dmg: facts.dmg, div: facts.div, ty: facts.ty,
  }, { tables: loaded, entity: id => known(id) ? actorBody : null, random });
  const attackMT = Math.max(1, Math.min(9999, facts.amo));
  const out = [];
  for (const cue of packetCues) {
    if (cue.draw !== true) continue;
    const timing = PACKET_TIMING[cue.slot];
    if (timing === undefined) continue;
    out.push({ effectId: cue.effectId, actor: cue.actor, on: cue.on, slot: cue.slot, at: timing === 'skill' ? attackMT : 0,
      step: timing === 'beforeHit' ? C_MULTIHIT_DELAY : 0, count: cue.count > 0 ? cue.count : 1 });
  }
  return out;
}

// One combat-timeline hit (the timeline already split div into one cue per hit) -> spamSkillHit's rows only.
// EffectManager.js:1313-1376 plays hitEffectId on the target and hitEffectIdOnCaster on the caster; hitEffectOnce
// plays those rows on the first hit only. Motion stays out (spamSkillMotion is port P3).
export function combatSkillHitCues(facts, damage, segment = 0) {
  if (!facts || !(facts.skl > 0) || !(damage > 0)) return [];
  const tables = globalThis.roOdinSkillTables;
  if (!tables) return null;
  const skillId = facts.skl;
  const entry = Object.hasOwn(tables.effects, skillId) ? tables.effects[skillId] : null;
  if (segment > 0 && entry && entry.hitEffectOnce) return [];
  const body = { kd: 'pc', action: 'idle' };
  const cues = skillCues({
    e: 'skl', s: facts.s, t: facts.t, sk: skillId, lv: facts.lv, amo: facts.amo, dmo: facts.dmo,
    dmg: damage, div: 1, ty: facts.ty,
  }, { tables, entity: () => body });
  const rows = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    if (!cue.draw) continue;
    if (cue.slot !== 'hitEffectId' && cue.slot !== 'hitEffectIdOnCaster' && cue.slot !== 'firstHitEffectId') continue;
    if (cue.slot === 'firstHitEffectId' && segment > 0) continue;
    rows.push({ effectId: cue.effectId, on: cue.on, count: cue.count > 0 ? cue.count : 1 });
  }
  return rows;
}
