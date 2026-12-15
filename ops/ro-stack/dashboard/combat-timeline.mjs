// G8L-211 W1: the one combat scheduler (odin-audio DESIGN §3). Native combat events become timed cues
// (logRow / sound / hit / motion); LOG, combat-audio and Odin's Eye subscribe and never keep their own timers.
// Rules are roBrowserLegacy b6ee6af5 (RBL) src/Engine/MapEngine/Entity.js. The single project-specific rule
// (DESIGN §7) is the time base: atMs + one-way minimum offset instead of RBL's "packet received now" (Entity.js:604-617),
// because events arrive batched through the Native ring, hub, relay and SSE.
import { attackActFacts } from './player-combat-event.mjs';

export const COMBAT_TIMELINE = Object.freeze({
  playbackDelayMs: 200, // decision q6 (was 300; 12/15 prod hunt: needed buffer p99 247 ms, jitter p99 200 ms). LOG, sound and the eye (rift-core createTimeline) all read this one value so the three stay in step.
  historyMs: 5000, // native-log-presentation.js historical threshold; also decision q2 (resume replays only 5 s)
  clockWindowMs: 30000, clockSamples: 400, // ST rift-core.js createServerClock (e4902ed21 :131-147)
});
const C_MULTIHIT_DELAY = 200; // RBL Entity.js:96 PLUSATTACKED_MOTIONTIME
const C_DEATH_SYNC_OFFSET = 200; // RBL Entity.js:97
const AVG_ATTACK_SPEED = 432; // RBL Entity.js:98
const AVG_ATTACKED_SPEED = 288; // RBL Entity.js:99
const MAX_ATTACKMT = AVG_ATTACK_SPEED * 2; // RBL Entity.js:100
const DEFAULT_ATTACK_MOTION = 6; // RBL DBManager.js getPCAttackMotion fallback
const ACT_TYPES = new Set([0, 4, 8, 9, 10, 11, 13]); // RBL Entity.js:588-604 damage cases of onEntityAction
const NO_HURT_TYPES = new Set([4, 9, 11]); // RBL Entity.js:2700 endure, multi-hit endure, lucky
const SKILL_ACTION_SKILL = 6; // RBL SkillAction.SKILL; self-cast does not show damage (Entity.js:1647)
// Layers whose ACT frame sounds RBL plays (EntityRender.js:340-550 renderElement -> :779-780 entity.sound.play).
export const ACT_SOUND_LAYERS = Object.freeze(['body', 'head', 'accessory1', 'accessory2', 'accessory3', 'weapon', 'weapon_trail', 'shield', 'robe']);
const ATTACK_MOTIONS = new Set(['attack', 'attackLeft']);
// setAction action of each motion when the look gives none: ACTION.ATTACK, the left hand's ATTACK3 (Entity.js:832-840),
// ACTION.HURT (Entity.js:2712), ACTION.DIE (Entity.js:470). A PC's ATTACK -> ATTACK1/2/3 with its slice frame/length
// (EntityAction.js:92-108, DB WeaponAction / getAttackSlice) and the Kagerou/Oboro left hand come in the look.
const DEFAULT_ACTION = { attack: 'attack', attackLeft: 'attack3', hurt: 'hurt', die: 'die' };

// ST rift-core createServerClock: the smallest (local arrival - server ts) seen in the window bounds skew plus
// transport delay, so server ordering and spacing are kept and only one constant shift is applied.
export function createServerClock({ windowMs = COMBAT_TIMELINE.clockWindowMs, maxSamples = COMBAT_TIMELINE.clockSamples } = {}) {
  const samples = [];
  let offset = null;
  return {
    observe(serverMs, localMs) {
      if (!Number.isFinite(serverMs) || !Number.isFinite(localMs)) return;
      samples.push({ at: localMs, lag: localMs - serverMs });
      while (samples.length > 1 && samples[0].at < localMs - windowMs) samples.shift();
      while (samples.length > maxSamples) samples.shift();
      offset = Math.min(...samples.map(sample => sample.lag));
    },
    toLocal: serverMs => offset === null ? null : serverMs + offset,
    offset: () => offset,
    reset() { samples.length = 0; offset = null; },
  };
}

// One ATTACK_ACT as RBL draws it, in ms after the packet would have been received (RBL Renderer.tick).
// profile (W2/W3, optional): the attacker's look; attackMotion and bow are DB.getPCAttackMotion / DB.isBow.
// Without it the attacker is treated like RBL's srcEntity.weapon = 0: motion 6, no bow.
export function expandAttackAct(facts, { lastAttackSpeed = 0, profile = null } = {}) {
  const f = facts, left = f.dmg2 || 0, pc = f.sk === 'pc';
  const hits = [], hurts = [];
  const hit = (damage, at, hand, on) => { if (damage >= 0) hits.push({ at, damage: Math.floor(damage), hand, on }); };
  let attackMT, attackedMT, animSpeed = 0, delayTime, motion, lastHitDelay = null;
  const willBeHit = (count, leftDamage) => { // RBL Entity.js:2698-2758 onEntityWillBeHitSub
    if (!((f.dmg > 0 || leftDamage > 0) && !NO_HURT_TYPES.has(f.ty))) return;
    lastHitDelay = attackMT + C_MULTIHIT_DELAY * (leftDamage ? 1.75 : 1) * (count - 1);
    for (let i = 0; i < count; i++) {
      if (f.dmg) hurts.push({ at: attackMT + C_MULTIHIT_DELAY * i, entity: f.t, next: attackedMT });
      if (leftDamage) hurts.push({ at: attackMT + C_MULTIHIT_DELAY * 1.75 * i, entity: f.t, next: attackedMT });
      // each hurt is its own setAction; READYFIGHT follows after attackedMT (Entity.js:2712-2724)
    }
  };
  if (f.skl > 0) { // ZC_NOTIFY_SKILL, RBL Entity.js:1540-1691
    attackMT = Math.max(1, Math.min(9999, f.amo));
    attackedMT = f.dmo;
    const count = f.div;
    motion = { entity: f.s, action: 'skill', skill: f.skl, at: 0 };
    if (f.dmg && !(f.s === f.t && f.ty === SKILL_ACTION_SKILL)) {
      willBeHit(count, 0);
      for (let i = 0; i < count; i++) hit(f.dmg / count, attackMT + C_MULTIHIT_DELAY * i, 'right', f.t);
    }
    return { attackMT, hits, hurts, motion, lastHitDelay };
  }
  if (!ACT_TYPES.has(f.ty)) return null;
  // ZC_NOTIFY_ACT, RBL Entity.js:604-866
  const base = Math.min(f.amo > 0 ? f.amo : lastAttackSpeed || AVG_ATTACK_SPEED, MAX_ATTACKMT);
  attackMT = base;
  attackedMT = f.dmo > 0 ? f.dmo : AVG_ATTACKED_SPEED;
  delayTime = base; // Entity.js:619
  if (pc) {
    const attackMotion = profile?.attackMotion > 0 ? profile.attackMotion : DEFAULT_ATTACK_MOTION;
    const motionSpeed = base / AVG_ATTACK_SPEED;
    delayTime = attackMotion * motionSpeed * 24.0; // Entity.js:641
    animSpeed = base / attackMotion; // Entity.js:642
    if (profile?.bow) { // Entity.js:645-647 arrow flight
      delayTime = (attackMotion + 8 / motionSpeed) * motionSpeed * 24.0;
      attackMT = delayTime; // Entity.js:658-671 bowAttackTiming: the release + 8-frame flight REPLACES attackMT (ArrowFlight.js:63-65)
    }
  }
  const count = f.div > 0 ? f.div : 1;
  willBeHit(count, left);
  const on = f.dmg ? f.t : f.s; // Entity.js:705 a miss is drawn on the attacker
  if (f.ty === 0 || f.ty === 4 || f.ty === 10) { // Entity.js:720-735
    hit(f.dmg, attackMT, 'right', on);
    if (left) hit(left, attackMT + C_MULTIHIT_DELAY * 1.75, 'left', on);
  } else if (f.ty === 8 || f.ty === 9 || f.ty === 13) { // Entity.js:785-814; COMBO totals (741-783) make no sound
    let div = 1;
    if (f.dmg > 1) { div = 2; hit(f.dmg / div, attackMT, 'right', on); }
    if (left) {
      hit(f.dmg / div, attackMT + C_MULTIHIT_DELAY / 2, 'right', on);
      hit(left, attackMT + C_MULTIHIT_DELAY * 1.75, 'left', on);
    } else hit(f.dmg / div, attackMT + C_MULTIHIT_DELAY, 'right', on);
  }
  // Entity.js:832-868: the left hand has no speed override (ACT delay) and turns to READYFIGHT at attackMT + delayTime;
  // the right hand runs at animSpeed and turns at attackMT.
  motion = { entity: f.s, action: 'attack', hand: left ? 'left' : 'right', at: 0, speed: left ? 0 : animSpeed,
    until: left ? attackMT + delayTime : attackMT };
  return { attackMT: base, hits, hurts, motion, lastHitDelay };
}

// RBL EntityRender.js:891-916 getAnimationDelay for a non-walk action of one layer (act: that layer's ACT action).
function animationDelay(motionKind, act, attackSpeed) {
  if (ATTACK_MOTIONS.has(motionKind)) {
    if (act.delayMs > 0) return act.delayMs;
    if (attackSpeed && act.frames > 0) return Math.max(attackSpeed / act.frames, 100);
    return 150;
  }
  return act.delayMs || 150;
}

// Frames one layer draws for one setAction, as RBL calcAnimation's no-repeat branch (EntityRender.js:918-1052):
// index = (frame + min(floor(tick / delay), count - 1)) % size with delay = animation.speed or the ACT delay and
// count = animation.length or the layer's frame count. The body stops play at its last frame (:1044-1049), after which
// the other layers draw animation.frame (:965-971); next (READYFIGHT) is only taken there, so it cuts no frame. A later
// setAction on the same entity does (EntityAction.js:130-145); the timeline drops those sounds at dispatch.
function drawnFrames(m, act, body) {
  const size = act.frames, count = m.length || size;
  const delay = m.speed || animationDelay(m.motionKind, act, m.attackSpeed);
  const out = [];
  for (let k = 0; k < count; k++) {
    const ms = k * delay;
    if (body && ms >= body.freezeMs) { out.push({ ms: body.freezeMs, index: body.frozenFrame % size }); break; }
    out.push({ ms, index: (m.frame + k) % size });
  }
  return out;
}

// RBL EntityRender.js:779-780 + EntitySound.js:41-66: each drawn layer whose frame carries a sound plays it, once per
// (action, frame, file) within one setAction (sound.free() on every setAction, EntityAction.js:145); pets are silent
// (EntitySound.js:43). motion: { entity, at, motionKind, speed?, attackSpeed? }. look (W2/W3 data):
// { motions?: { [motionKind]: { action, frame?, length? } }, layers: { [layer]: { [action]: { frames, delayMs, events: [{ frame, file }] } } } }.
// The file goes out as is; 'atk' -> attackFile is the audio exit's (W2) job.
export function actSoundCues(motion, look, kind) {
  if (!look?.layers || kind === 'pet') return [];
  const pick = look.motions?.[motion.motionKind] ?? {};
  const action = pick.action ?? DEFAULT_ACTION[motion.motionKind];
  const m = { ...motion, frame: pick.frame || 0, length: pick.length || 0 };
  const bodyAct = look.layers.body?.[action];
  let body = null;
  if (bodyAct?.frames > 0) {
    const count = m.length || bodyAct.frames;
    body = { freezeMs: (count - 1) * (m.speed || animationDelay(m.motionKind, bodyAct, m.attackSpeed)),
      frozenFrame: Math.min(m.frame + count - 1, bodyAct.frames - 1) };
  }
  const played = new Set(), cues = [];
  for (const layer of ACT_SOUND_LAYERS) {
    const act = look.layers[layer]?.[action];
    if (!(act?.frames > 0) || !act.events?.length) continue;
    for (const { ms, index } of drawnFrames(m, act, layer === 'body' ? null : body)) {
      for (const event of act.events) {
        if (event.frame !== index || !event.file) continue;
        const key = `${index}|${event.file}`;
        if (played.has(key)) continue;
        played.add(key);
        cues.push({ kind: 'sound', at: m.at + ms, motionAt: m.at, entity: m.entity, layer, action, frame: index, file: event.file });
      }
    }
  }
  return cues;
}

const KIND_RANK = { motion: 0, sound: 1, hit: 2, combo: 2, lucky: 2, hurt: 3, die: 4, logRow: 5 };
// RBL Engine/MapEngine/Entity.js:87-94; DB/Skills/SkillConst.js skill ids.
const BLUE_COMBO_SKILLS = new Set([413, 415, 417, 419, 421, 2332]);
function numberTitleCues(f, plan, T0) {
  const out = [];
  const combo = (damage, at, final, blue = false) => out.push({ kind: 'combo', t: T0 + at,
    damage: Math.floor(damage), entity: f.t, final, blue, facts: f });
  if (f.skl > 0) {
    const blue = BLUE_COMBO_SKILLS.has(f.skl); // Entity.js:1652-1685
    if (f.tk !== 'pc' && f.div > 1) plan.hits.forEach((h, i) => combo(f.dmg / f.div * (i + 1), h.at, i + 1 === f.div, blue));
  } else if ([8, 9, 13].includes(f.ty) && f.tk === 'mob' && f.dmg > 0) { // Entity.js:741-783
    if (f.dmg > 1) combo(f.dmg / 2, plan.hits[0].at, false);
    if (f.dmg2) {
      combo(f.dmg, plan.hits.at(-2).at, false);
      combo(f.dmg + f.dmg2, plan.hits.at(-1).at, true);
    } else combo(f.dmg, plan.hits.at(-1).at, true);
  }
  if (!f.skl && f.ty === 11) out.push({ kind: 'lucky', t: T0, entity: f.t, facts: f }); // Entity.js:819-828
  return out;
}
const SET_ACTION = new Set(['motion', 'hurt', 'die']);
const byTime = (a, b) => a.t - b.t || KIND_RANK[a.kind] - KIND_RANK[b.kind];

// Cues of one event, sorted; cueIndex is the position in this order. T0 is the event's local play time.
// look(entityId): that entity's look (W2/W3) or null; its sounds come from the same ACT frames as its picture.
export function attackActCues(event, T0, { lastAttackSpeed = 0, look = () => null } = {}) {
  const facts = attackActFacts(event);
  const plan = facts && expandAttackAct(facts, { lastAttackSpeed, profile: look(facts.s) });
  if (!plan) return null;
  const cues = [{ kind: 'motion', t: T0 + plan.motion.at, ...plan.motion }];
  const sounds = (motion, entityLook, kind) => {
    for (const s of actSoundCues(motion, entityLook, kind)) cues.push({ ...s, t: T0 + s.at, motionAt: T0 + s.motionAt, facts });
  };
  if (plan.motion.action === 'attack') sounds({ ...plan.motion, motionKind: plan.motion.hand === 'left' ? 'attackLeft' : 'attack',
    attackSpeed: plan.attackMT }, look(facts.s), facts.sk);
  const targetLook = plan.hurts.length ? look(facts.t) : null;
  for (const h of plan.hurts) sounds({ entity: h.entity, at: h.at, motionKind: 'hurt' }, targetLook, facts.tk);
  const blue = facts.skl > 0 && BLUE_COMBO_SKILLS.has(facts.skl) && !(facts.tk !== 'pc' && facts.div > 1);
  plan.hits.forEach((h, segment) => cues.push({ kind: 'hit', t: T0 + h.at, segment, damage: h.damage, hand: h.hand, entity: h.on, facts,
    ...(blue ? { blue: true, final: segment + 1 === facts.div } : {}) }));
  cues.push(...numberTitleCues(facts, plan, T0));
  for (const h of plan.hurts) cues.push({ kind: 'hurt', t: T0 + h.at, entity: h.entity, action: 'hurt', next: h.next });
  // The LOG row lands with the first number (DESIGN §3.1); no number means the swing end.
  cues.push({ kind: 'logRow', t: plan.hits.length ? T0 + plan.hits[0].at : T0 + plan.attackMT, segments: plan.hits.length });
  for (const cue of cues) {
    delete cue.at;
    if (SET_ACTION.has(cue.kind) || cue.kind === 'hit' || cue.kind === 'combo' || cue.kind === 'lucky') {
      cue.facts = facts;
      cue.occurredAt = event.occurredAt ?? new Date(event.atMs).toISOString();
    }
  }
  return { cues: cues.sort(byTime), plan };
}

// profile(entityId, facts): that entity's look (W2/W3) or null. clock: { now(): local ms, requestFrame(cb) }. Default
// is the page's performance clock and animation frame, the same per-frame check RBL's renderer does for numbers and sounds (Damage.js:550-622); a frame is only asked for
// while a cue is pending.
export function createCombatTimeline({ clock = defaultClock(), delayMs = COMBAT_TIMELINE.playbackDelayMs,
  historyMs = COMBAT_TIMELINE.historyMs, profile = () => null, diagnose = () => {}, legacySound = () => false } = {}) {
  const serverClock = createServerClock();
  const subscribers = new Set();
  const passEnds = new Set(); // called once after each dispatch pass, so a subscriber can draw that pass in one batch
  const seen = new Set();
  const attackSpeed = new Map(); // RBL srcEntity.attack_speed
  const deathSync = new Map(); // RBL dstEntity._deathSyncTick, local ms
  const actions = new Map(); // entity -> local times of its setAction cues (motion / hurt / die)
  let pending = [], sequence = 0, framePending = false;
  const emit = cue => { for (const fn of subscribers) fn(cue); };
  const queue = (eventId, cues, row) => {
    const order = sequence++;
    // Both callers hand off freshly built cues; finish their fields before enqueueing.
    for (let cueIndex = 0; cueIndex < cues.length; cueIndex++) {
      const cue = cues[cueIndex];
      if (cue.kind === 'logRow') cue.row = row;
      cue.eventId = eventId;
      cue.cueIndex = cueIndex;
      cue.order = order;
      pending.push(cue);
      if (!SET_ACTION.has(cue.kind)) continue;
      const times = actions.get(cue.entity) ?? [];
      times.push(cue.t);
      if (times.length > 64) times.shift();
      actions.set(cue.entity, times);
      if (actions.size > 5000) actions.delete(actions.keys().next().value);
    }
  };
  // A later setAction on the same entity replaces the animation and frees its sounds (EntityAction.js:130-145).
  // While Legacy's screen is the scene, its EntityRender/EntitySound own every ACT frame sound: a sound cue is dropped when due (project rule, REPORT 原廠對照).
  const cut = cue => cue.kind === 'sound' && (legacySound() || (actions.get(cue.entity) ?? []).some(t => t > cue.motionAt && t <= cue.t));
  function wake() {
    if (framePending || !pending.length) return;
    framePending = true;
    clock.requestFrame(() => { framePending = false; dispatch(); });
  }
  // Due cues in time order. A cue more than historyMs late (a hidden tab's frames stopped) is dropped, not
  // replayed (decision q2; RBL SoundManager.js:141-144 never defers); its LOG row is still shown.
  function dispatch(now = clock.now()) {
    const due = pending.filter(cue => cue.t <= now).sort((a, b) => a.t - b.t || a.order - b.order || a.cueIndex - b.cueIndex);
    pending = pending.filter(cue => cue.t > now);
    for (const cue of due) {
      const late = now - cue.t > historyMs;
      if (late && cue.kind !== 'logRow') { diagnose('combat_cue_late', 1, { eventId: cue.eventId, kind: cue.kind }); continue; }
      if (cut(cue)) continue;
      // One broken cue must not lose the rest of the batch or stop the next wake.
      try { emit(late ? { ...cue, late: true } : cue); } catch (error) { diagnose('combat_cue_failed', 1, { eventId: cue.eventId, kind: cue.kind, message: error?.message }); }
    }
    if (due.length) for (const fn of passEnds) fn();
    wake();
  }
  // Returns the eventIds whose LOG row now waits for a later logRow cue (the others were emitted at once or have none).
  function ingest({ frameTs, events, receivedAt = clock.now(), historical = false }) {
    serverClock.observe(frameTs, receivedAt);
    const waiting = new Set();
    for (const { event, row = null, replay = false } of events) {
      if (!event || seen.has(event.eventId)) continue;
      seen.add(event.eventId);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      if (event.eventType === 'COMBAT_HIT') continue; // decision q1: hits come from ATTACK_ACT only
      const local = serverClock.toLocal(event.atMs);
      // Historical as today (replay, reset, older than 5 s) but on the corrected clock.
      if (historical || replay || event.replay === true || receivedAt - local > historyMs) {
        if (row) emit({ kind: 'logRow', t: receivedAt, eventId: event.eventId, cueIndex: 0, row, historical: true });
        continue;
      }
      const T0 = local + delayMs;
      if (event.eventType === 'ATTACK_ACT') {
        const facts = attackActFacts(event);
        const built = facts && attackActCues(event, T0, { lastAttackSpeed: attackSpeed.get(facts.s) ?? 0, look: entity => profile(entity, facts) });
        if (!built) { diagnose('combat_attack_unexpanded', 1, { eventId: event.eventId }); continue; }
        attackSpeed.set(facts.s, built.plan.attackMT);
        if (built.plan.lastHitDelay !== null)
          deathSync.set(facts.t, Math.max(deathSync.get(facts.t) ?? 0, T0 + built.plan.lastHitDelay));
        queue(event.eventId, built.cues, row);
        if (row) waiting.add(event.eventId);
      } else {
        const cues = [];
        let rowAt = T0;
        if (event.eventType === 'MONSTER_KILL') { // RBL Entity.js:370-391 death lands with the killing hit
          const sync = deathSync.get(event.facts.entityId) ?? 0;
          deathSync.delete(event.facts.entityId);
          const t = sync > T0 ? sync + C_DEATH_SYNC_OFFSET : T0;
          cues.push({ kind: 'die', t, entity: event.facts.entityId, action: 'die', facts: event.facts,
            occurredAt: event.occurredAt ?? row?.occurredAt ?? new Date(event.atMs).toISOString() });
          const dieLook = profile(event.facts.entityId, event.facts);
          for (const s of actSoundCues({ entity: event.facts.entityId, at: 0, motionKind: 'die' }, dieLook, 'mob')) cues.push({ ...s, t: t + s.at, motionAt: t });
          rowAt = t; // W4: the kill row shows when the monster dies, not before the killing number
        }
        if (row) { cues.push({ kind: 'logRow', t: rowAt, row, segments: 0 }); waiting.add(event.eventId); }
        if (cues.length) queue(event.eventId, cues.sort(byTime), row);
      }
    }
    wake();
    return waiting;
  }
  return {
    ingest,
    subscribe(fn, passEnd) {
      subscribers.add(fn);
      if (passEnd) passEnds.add(passEnd);
      return () => { subscribers.delete(fn); passEnds.delete(passEnd); };
    },
    reset() { pending = []; seen.clear(); actions.clear(); attackSpeed.clear(); deathSync.clear(); serverClock.reset(); },
    offset: () => serverClock.offset(),
    pendingCount: () => pending.length,
  };
}

function defaultClock() {
  return { now: () => globalThis.performance.now(), requestFrame: callback => globalThis.requestAnimationFrame(callback) };
}
