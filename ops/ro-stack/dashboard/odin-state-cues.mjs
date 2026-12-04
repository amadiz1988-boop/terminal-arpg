// State cue data layer (S16-A): sight state events -> descriptions of what to start / stop / set. Pure: no DOM, no engine, no timers.
// Rules follow roBrowserLegacy 00018f7 (Renderer/Entity/EntityState.js, EntityAura.js, Engine/MapEngine/Entity.js); every table
// comes from odin-state-tables.generated.js (scripts/generate-odin-state-tables.mjs), nothing is copied by hand.
//
//   stateCues(event, prev, context) -> { state, cues }
//   event   a sight event: in | opt | sc | emo | act | (internal) lv | refresh
//   prev    state of the entity the event is about (event.id; for act the target event.t); initialState() for a known entity.
//           null/undefined = the entity is not in the table -> nothing happens (Legacy: EntityManager.get() fails), except for
//           in (the entity enters) and act (the attacker's attack_speed is still written, Entity.js:630).
//   context { tables, selfId, selfLv, intravision, assets: Set of attachment files that exist, known(id),
//             attackSpeedOf(id): the attacker's attack_speed the caller keeps (default Entity.prototype 300, Renderer/Entity/Entity.js:771) }
//
// in for a known entity (Entity.js:119-120 onEntitySpam: the entity exists, so only entity.set(pkt) runs and then aura.load, :285):
//   kept      statuses, loops, guards, flags (Camouflage ...), vals, aura (Aura.isLoaded)
//   replayed  body, health, effect/opt go through the setter transition from prev (thaw sound, tint, attachments),
//             virtue: in.virtue (N4, Native clif_sight.inc:151) is the whole opt3 mask, written through the setter as Legacy does from the
//             entry packet (PACKETVER 20211103: 0x9fd / 0x9fe / 0x9ff, PacketStructure.js:12776,12819,12862 readLong; Entity.js:756,
//             EntityState.js:597-601); sc then toggles single bits of it (:91-105)
//             lv (in.lv, or the caller's selfLv for the own character), the aura gate (EntityAura.js:66) against the kept flag
//   pose      the setter's action / animation cues do not survive: set() starts with IDLE and the state field comes after bodyState in the
//             packet (Renderer/Entity/Entity.js:234,315-323; 0x9ff NOTIFY_STANDENTRY11, PacketStructure.js:12841 bodyState, :12868 state), so in ends on the pose of st, play true
//             (NEWENTRY / MOVEENTRY have no state field; Native sends st 0 for them, clif_sight.inc:244,258: REPORT deviation 10)
//   absent    a field the packet lacks (N1: body, health; st; lv; virtue from a Native older than N4) is left alone
// An entity not in the table starts from initialState().
// act result: { state, cues, attackSpeed?: { id, value } }. attackSpeed is Legacy's srcEntity.attack_speed write (Entity.js:630); the
// caller stores it and answers attackSpeedOf with it. Not modelled: a PC with a bow replaces attackMT by the arrow hit time (:661-663),
// the weapon is not in the sight events.
//
// Every cue has op ('start' | 'stop' | 'set'), kind, actor, key, draw. draw:false carries a `reason`; nothing is guessed.
// A field the packet does not carry (undefined) never counts as 0: it leaves that part of the state alone (Native gaps N1, N2).

const WHITE = [1, 1, 1, 1];
// Renderer/Entity/Entity.js:316 actions[unit.state]
const POSES = ['IDLE', 'DIE', 'SIT'];

export function initialState() {
  return { body: 0, health: 0, effect: 0, virtue: 0, lv: null, aura: false, visible: true,
    statuses: {}, loops: [], guards: [], flags: { Camouflage: 0, Stealthfield: 0, Shadowform: 0 }, vals: {},
    layers: { body: WHITE, health: WHITE, effect: WHITE, virtue: WHITE } };
}

function tablesOf(context) {
  const tables = context.tables ?? globalThis.roOdinStateTables;
  if (!tables) throw new Error('odin-state-cues: odin-state-tables.generated.js is not loaded');
  return tables;
}

// the approved-effect set is built once per tables object (the tables are frozen)
const scopes = new WeakMap();
const scopeOf = tables => scopes.get(tables) ?? scopes.set(tables, new Set(tables.fxScope)).get(tables);

const has = (object, key) => Object.hasOwn(object, key);
const copy = state => ({ ...state, statuses: { ...state.statuses }, loops: [...state.loops], guards: [...state.guards],
  flags: { ...state.flags }, vals: { ...state.vals }, layers: { ...state.layers } });

// Effect id gate (same reasons as the skill layer): numeric, not a name, inside the approved FX scope.
function effectCue(base, raw, scope) {
  if (typeof raw !== 'number') return { ...base, effectId: raw, draw: false, reason: 'non-numeric-effect' };
  if (!scope.has(String(raw))) return { ...base, effectId: raw, draw: false, reason: 'not-in-scope' };
  return { ...base, effectId: raw, draw: true };
}

const multiply = (a, b) => a.map((value, index) => value * b[index]);
const sameColor = (a, b) => a.every((value, index) => value === b[index]);

// log shape from the generator: sounds / attachments / actions / animationPlay -> cues. `adds` false drops the add / remove
// housekeeping Legacy repeats on every packet (it only matters on the matching transition).
function rowCues(row, actor, key, assets, direction) {
  const cues = row.sounds.map(sound => ({ op: 'start', kind: 'sound', actor, key: `${key}:${sound.file}`, file: sound.file, positional: sound.positional, draw: true }));
  for (const item of row.attachments) {
    if (item.op === 'remove') {
      if (direction === 'leave') cues.push({ op: 'stop', kind: 'attachment', actor, key: item.uid, draw: true });
    } else {
      const { op: _op, uid, file, ...props } = item;
      const shown = assets.has(file);
      cues.push({ op: 'start', kind: 'attachment', actor, key: uid, file, ...props, draw: shown, ...(shown ? {} : { reason: 'asset-missing' }) });
    }
  }
  for (const action of row.actions) cues.push({ op: 'set', kind: 'action', actor, key: `${key}:action`, ...action, draw: true });
  if (row.animationPlay !== null) cues.push({ op: 'set', kind: 'animation', actor, key: `${key}:animation`, play: row.animationPlay, draw: true });
  return cues;
}

function layerCue(actor, layer, color) {
  return { op: 'set', kind: 'tint', actor, key: `tint:${layer}`, layer, color, draw: true };
}

// EntityState.js:193 updateBodyState: one enum value; leave the old one, enter the new one, color comes from the new one only.
function bodyCues(next, value, tables, actor, assets) {
  if (value === next.body) return [];
  const t = tables.body;
  const old = next.body;
  const cues = [];
  if (has(t.leave, old)) cues.push(...rowCues(t.leave[old], actor, `body:${old}`, assets, 'leave'));
  if (has(t.enter, value)) cues.push(...rowCues(t.enter[value], actor, `body:${value}`, assets, 'enter'));
  const color = has(t.enter, value) ? t.enter[value].color : WHITE;
  next.body = value;
  next.layers.body = color;
  return [...cues, layerCue(actor, 'body', color)];
}

// :300 updateHealthState: bitmask; sounds / attachments only for a newly set bit, removals for a cleared one, color = product.
function healthCues(next, value, tables, actor, assets) {
  if (value === next.health) return [];
  const t = tables.health;
  const cues = [];
  let color = WHITE;
  for (const [name, bit] of Object.entries(t.bits)) {
    const was = (next.health & bit) !== 0;
    const now = (value & bit) !== 0;
    if (now) color = multiply(color, t.factors[name]);
    if (now && !was) cues.push(...rowCues(t.enter[name], actor, `health:${name}`, assets, 'enter'));
    if (!now && was) cues.push(...rowCues(t.leave[name], actor, `health:${name}`, assets, 'leave'));
  }
  next.health = value;
  next.layers.health = color;
  return [...cues, layerCue(actor, 'health', color)];
}

// :375 updateEffectState (colors, visibility via the generated combination table), EntityAura.js:66 gate uses the same visibility.
function visibilityKey(next, tables, intravision) {
  const e = tables.effect;
  const invisible = (next.effect & e.bits[e.invisibleBit]) !== 0;
  const hide = e.hideBits.some(name => (next.effect & e.bits[name]) !== 0);
  const camouflage = next.flags.Camouflage || next.flags.Stealthfield;
  return (invisible ? 1 : 0) | (hide ? 2 : 0) | (camouflage ? 4 : 0) | (next.flags.Shadowform ? 8 : 0) | (intravision ? 16 : 0);
}

// Every write of effectState plays the cloaking sound again (EntityState.js:460,476), so a repeat of the same packet sounds again.
function visibilityCues(next, tables, actor, context) {
  const row = tables.effect.visibility[visibilityKey(next, tables, Boolean(context.intravision))];
  const cues = row.sounds.map(sound => ({ op: 'start', kind: 'sound', actor, key: `visibility:${sound.file}`, file: sound.file, positional: sound.positional, draw: true }));
  if (!sameColor(row.color, next.layers.effect)) cues.push(layerCue(actor, 'effect', row.color));
  if (row.visible !== next.visible) cues.push({ op: 'set', kind: 'visibility', actor, key: 'visibility', visible: row.visible, draw: true });
  next.layers.effect = row.color;
  next.visible = row.visible;
  return cues;
}

// EntityAura.js:66: aura preference on, level >= threshold, and the entity visible. Simple effects below the /aura2 setting.
function auraCues(next, tables, actor, scope) {
  const a = tables.aura;
  const wanted = a.preference > 0 && Number.isFinite(next.lv) && next.lv >= a.defaultLv && next.visible;
  if (wanted === next.aura) return [];
  next.aura = wanted;
  const ids = a.preference < a.simpleBelow ? a.simpleEffects : a.normalEffects;
  const base = { op: wanted ? 'start' : 'stop', kind: 'effect', actor, source: 'aura99' };
  return ids.map(id => effectCue({ ...base, key: `aura:${id}` }, id, scope));
}

// Entity.js onEntityOptionChange addStateEffect: a Sight / Ruwach bit going from clear to set starts, set to clear stops.
function optionEffectCues(oldEffect, value, tables, actor, scope) {
  const cues = [];
  for (const on of tables.effect.onBits) {
    const was = (oldEffect & on.mask) !== 0;
    const now = (value & on.mask) !== 0;
    if (was === now) continue;
    cues.push(effectCue({ op: now ? 'start' : 'stop', kind: 'effect', actor, key: `option:${on.bit}`, source: `effectState:${on.bit}` }, on.effectId, scope));
  }
  return cues;
}

function applyEffect(next, value, tables, actor, context, scope, fresh) {
  const old = next.effect;
  next.effect = value;
  const cues = fresh ? [] : optionEffectCues(old, value, tables, actor, scope);
  return [...cues, ...visibilityCues(next, tables, actor, context)];
}

function enter(event, prev, context, tables, scope) {
  const actor = event.id;
  const next = prev === null || prev === undefined ? initialState() : copy(prev);
  const assets = context.assets ?? new Set();
  const self = actor === context.selfId && Number.isFinite(context.selfLv);
  // own level comes from state, everybody else from in.lv (PLAN 1.12); a missing level is not 0 and keeps the old one
  if (self) next.lv = context.selfLv;
  else if (Number.isFinite(event.lv)) next.lv = event.lv;
  const cues = [];
  // N1: the entry carries body / health only once Native sends them; absent means "unknown", not 0
  if (Number.isInteger(event.body)) cues.push(...bodyCues(next, event.body, tables, actor, assets));
  if (Number.isInteger(event.health)) cues.push(...healthCues(next, event.health, tables, actor, assets));
  if (Number.isInteger(event.opt)) cues.push(...applyEffect(next, event.opt, tables, actor, context, scope, true));
  if (Number.isInteger(event.virtue)) cues.push(...virtueCues(next, event.virtue, tables, actor));
  const kept = cues.filter(cue => cue.kind !== 'action' && cue.kind !== 'animation');
  const pose = Number.isInteger(event.st) ? POSES[event.st] : undefined;
  if (pose) kept.push({ op: 'set', kind: 'action', actor, key: 'pose:action', action: pose, frame: 0, repeat: event.st !== 1, play: true, draw: true });
  kept.push(...auraCues(next, tables, actor, scope));
  return { state: next, cues: kept };
}

function option(event, prev, context, tables, scope) {
  const actor = event.id;
  const next = copy(prev);
  const assets = context.assets ?? new Set();
  const cues = [];
  if (Number.isInteger(event.body)) cues.push(...bodyCues(next, event.body, tables, actor, assets));
  if (Number.isInteger(event.health)) cues.push(...healthCues(next, event.health, tables, actor, assets));
  if (Number.isInteger(event.effect)) cues.push(...applyEffect(next, event.effect, tables, actor, context, scope, false));
  cues.push(...auraCues(next, tables, actor, scope));
  return { state: next, cues };
}

// opt3 tint (EntityState.js:124 updateVirtue): each matching group writes its channels, later groups win.
function virtueColor(mask, tables) {
  const color = [...WHITE];
  for (const group of tables.virtue.order) {
    if (!group.masks.some(bit => (mask & bit) !== 0)) continue;
    for (const [channel, value] of group.writes) color[channel] = value;
  }
  return color;
}

// The virtue setter (EntityState.js:118-185,597-601): every opt3 bit is kept, only the tint groups have a color; one place for in and sc.
function virtueCues(next, mask, tables, actor) {
  if (mask === next.virtue) return [];
  next.virtue = mask;
  next.layers.virtue = virtueColor(mask, tables);
  return [layerCue(actor, 'virtue', next.layers.virtue)];
}

// Entity.js:1978 onEntityStatusChange (sc: id, type, on, optional ms and v1..v3).
function status(event, prev, context, tables, scope) {
  const actor = event.id;
  const type = event.type;
  const next = copy(prev);
  const sc = tables.sc;
  const assets = context.assets ?? new Set();
  const cues = [];
  const on = event.on === 1;
  // these read pkt.state as true / false, everything else compares it with 1 (Entity.js:2016,2971; EntityState.js:91 toggleOpt3)
  const truthy = Boolean(event.on);
  const name = sc.names[type];
  const base = { actor, source: `sc:${type}` };

  if (on) next.statuses[type] = 1; else delete next.statuses[type];

  // one-shot spawns (HIDING / RUN / TING / C_MARKER): the effect depends on the state, the call is not tied to on
  if (has(sc.spawn, type)) {
    const raw = on ? sc.spawn[type].on : sc.spawn[type].off;
    if (raw !== null) cues.push(effectCue({ ...base, op: 'start', kind: 'effect', key: `spawn:${type}`, oneShot: true }, raw, scope));
  }
  // attachment toggled by the status (STOP)
  if (has(sc.attachments, type)) {
    const item = sc.attachments[type];
    if (on) {
      const shown = assets.has(item.file);
      cues.push({ ...base, op: 'start', kind: 'attachment', key: item.uid, file: item.file, repeat: item.repeat, draw: shown, ...(shown ? {} : { reason: 'asset-missing' }) });
    } else cues.push({ ...base, op: 'stop', kind: 'attachment', key: item.uid, draw: true });
  }
  // opt3 tint
  if (sc.tint.includes(type)) {
    const bit = tables.virtue.statuses[type].bit;
    cues.push(...virtueCues(next, truthy ? next.virtue | bit : next.virtue & ~bit, tables, actor));
  }
  // camouflage / stealth field / shadow form: val is only read as true / false (PLAN 1.9), so on decides
  if (has(sc.truthOnly, type)) {
    next.flags[sc.truthOnly[type]] = on ? 1 : 0;
    // Legacy only rewrites effectState here (Entity.js:2238-2242, :2293-2297, :2303-2307); the aura waits for the next opt / in (:285, :2542)
    cues.push(...visibilityCues(next, tables, actor, context));
  }
  // value-dependent pictures (rolling cutter, warlock spheres, monster transform): never guessed (N2)
  if (has(sc.needsVal, type)) {
    const known = Number.isInteger(event.v1);
    if (on && known) next.vals[type] = event.v1; else delete next.vals[type];
    const reason = on && !known ? 'needs-val' : 'val-visual-pending';
    cues.push({ ...base, op: on ? 'start' : 'stop', kind: 'status', key: `val:${type}`, name, field: sc.needsVal[type], ...(on && known ? { value: event.v1 } : {}), draw: false, reason });
  }
  // StatusEffects.js:18 updateStatusEffects: state absent means on (the snapshot packets carry no state)
  if (has(sc.effects, type)) {
    const row = sc.effects[type];
    const state = event.on === undefined ? 1 : event.on;
    if (state === 1) {
      for (const raw of row.start) cues.push(effectCue({ ...base, op: 'start', kind: 'effect', key: `start:${type}:${raw}`, oneShot: true }, raw, scope));
      for (const raw of row.loop) {
        const key = `loop:${type}:${raw}`;
        if (next.loops.includes(key)) continue;
        next.loops.push(key);
        cues.push(effectCue({ ...base, op: 'start', kind: 'effect', key, persistent: true }, raw, scope));
      }
    } else if (state === 0) {
      for (const raw of row.loop) {
        const key = `loop:${type}:${raw}`;
        next.loops = next.loops.filter(item => item !== key);
        cues.push(effectCue({ ...base, op: 'stop', kind: 'effect', key }, raw, scope));
      }
    }
  }
  // Entity.js:2966 processBlockStatus (Kyrie / Auto Guard / Parrying): a falsy state removes
  if (tables.guard.statuses.includes(type)) {
    if (truthy && !next.guards.includes(type)) next.guards.push(type);
    else if (!truthy) next.guards = next.guards.filter(item => item !== type);
  }
  // viewer's own Clairvoyance flips every entity's color (Entity.js:2014-2022): the caller re-sends refresh with the new context
  if (name === 'CLAIRVOYANCE' && actor === context.selfId) cues.push({ ...base, op: 'set', kind: 'intravision', key: 'intravision', value: truthy, draw: true });
  return { state: next, cues };
}

// Entity.js:535 onEntityEmotion: a frame above the head, once. Unknown emotion ids are skipped by Legacy; here they say why.
// Parity reference only (test-g211-odin-state-cues-legacy compares it with Legacy's attachments.add): nothing draws this cue, Legacy draws the emotion itself.
function emotion(event, prev, context, tables) {
  const e = tables.emotions;
  const base = { op: 'start', kind: 'emotion', actor: event.id, key: 'emotion', once: true };
  if (!has(e.indexes, event.emo)) return { state: prev, cues: [{ ...base, draw: false, reason: 'unknown-emotion' }] };
  const shown = (context.assets ?? new Set()).has(e.file);
  return { state: prev, cues: [{ ...base, frame: e.indexes[event.emo], file: e.file, head: e.head, depth: e.depth, draw: shown, ...(shown ? {} : { reason: 'asset-missing' }) }] };
}

// Entity.js:706-709: a normal hit (action 0) with zero damage on both hands against a guarded target. prev = the target's state.
// Entity.js:595-630: no attacker, nothing; the attack actions fix attackMT (packet amo, else the attacker's attack_speed, else 432), cap it at
// 864 and store it back on the attacker. A missing left hand counts as 0 (:627).
function guard(event, prev, context, tables, scope) {
  const g = tables.guard;
  const known = context.known ?? (() => true);
  if (!known(event.s) || !g.attackActions.includes(event.ty)) return { state: prev, cues: [] };
  const own = context.attackSpeedOf?.(event.s) ?? g.defaultAttackSpeed;
  const motion = typeof event.amo === 'number' && event.amo > 0 ? event.amo : own || g.avgAttackSpeed;
  const delayMs = Math.min(motion, g.maxAttackMt);
  const result = { state: prev, cues: [], attackSpeed: { id: event.s, value: delayMs } };
  const left = typeof event.dmg2 === 'number' ? event.dmg2 : 0;
  if (event.ty !== g.action || event.dmg !== g.damage || left !== g.leftDamage) return result;
  if (prev === null || prev === undefined || prev.guards.length === 0) return result;
  result.cues.push(effectCue({ op: 'start', kind: 'effect', actor: event.t, key: 'guard', source: 'guard', oneShot: true, delayMs }, g.effectId, scope));
  return result;
}

export function stateCues(event, prev, context = {}) {
  const tables = tablesOf(context);
  const scope = scopeOf(tables);
  if (event.e === 'in') return enter(event, prev, context, tables, scope);
  if (event.e === 'act') return guard(event, prev, context, tables, scope);
  if (prev === null || prev === undefined) return { state: prev, cues: [] };
  switch (event.e) {
    case 'opt': return option(event, prev, context, tables, scope);
    case 'sc': return status(event, prev, context, tables, scope);
    case 'emo': return emotion(event, prev, context, tables);
    case 'lv': {
      const next = copy(prev);
      next.lv = Number.isFinite(event.lv) ? event.lv : null;
      return { state: next, cues: auraCues(next, tables, event.id, scope) };
    }
    case 'refresh': {
      const next = copy(prev);
      return { state: next, cues: visibilityCues(next, tables, event.id, context) };
    }
    default: return { state: prev, cues: [] };
  }
}
