// G8L-211 W1: the one combat scheduler (odin-audio DESIGN §3). Native combat events become timed cues
// (logRow / swing / hit / motion); LOG, combat-audio and Odin's Eye subscribe and never keep their own timers.
// Rules are roBrowserLegacy b6ee6af5 (RBL) src/Engine/MapEngine/Entity.js. The single project-specific rule
// (DESIGN §7) is the time base: atMs + one-way minimum offset instead of RBL's "packet received now" (Entity.js:604-617),
// because events arrive batched through the Native ring, hub, relay and SSE.
import { attackActFacts } from './player-combat-event.mjs';

export const COMBAT_TIMELINE = Object.freeze({
  playbackDelayMs: 300, // decision q6; equals Odin's Eye DESIGN §3.4 playback delay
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
// profile (W2/W3, optional): { attackMotion, bow, swingFrame, actDelayMs } of the attacker's current look.
// Without it the attacker is treated like RBL's srcEntity.weapon = 0: motion 6, no bow, no swing sound.
export function expandAttackAct(facts, { lastAttackSpeed = 0, profile = null } = {}) {
  const f = facts, left = f.dmg2 || 0, pc = f.sk === 'pc';
  const hits = [], hurts = [];
  const hit = (damage, at, hand, on) => { if (damage >= 0) hits.push({ at, damage: Math.floor(damage), hand, on }); };
  let attackMT, attackedMT, animSpeed = 0, motion, lastHitDelay = null;
  const willBeHit = (count, leftDamage) => { // RBL Entity.js:2698-2758 onEntityWillBeHitSub
    if (!((f.dmg > 0 || leftDamage > 0) && !NO_HURT_TYPES.has(f.ty))) return;
    lastHitDelay = attackMT + C_MULTIHIT_DELAY * (leftDamage ? 1.75 : 1) * (count - 1);
    for (let i = 0; i < count; i++) {
      if (f.dmg) hurts.push({ at: attackMT + C_MULTIHIT_DELAY * i, entity: f.t, next: attackedMT });
      if (leftDamage) hurts.push({ at: attackMT + C_MULTIHIT_DELAY * 1.75 * i, entity: f.t, next: attackedMT });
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
    return { attackMT, hits, hurts, motion, swing: null, lastHitDelay };
  }
  if (!ACT_TYPES.has(f.ty)) return null;
  // ZC_NOTIFY_ACT, RBL Entity.js:604-866
  const base = Math.min(f.amo > 0 ? f.amo : lastAttackSpeed || AVG_ATTACK_SPEED, MAX_ATTACKMT);
  attackMT = base;
  attackedMT = f.dmo > 0 ? f.dmo : AVG_ATTACKED_SPEED;
  if (pc) {
    const attackMotion = profile?.attackMotion > 0 ? profile.attackMotion : DEFAULT_ATTACK_MOTION;
    animSpeed = base / attackMotion; // Entity.js:642
    if (profile?.bow) { // Entity.js:645-647 arrow flight
      const motionSpeed = base / AVG_ATTACK_SPEED;
      attackMT += (attackMotion + 8 / motionSpeed) * motionSpeed * 24.0;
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
  // Entity.js:832-868: the left-hand swing has no speed override and runs on the ACT delay.
  motion = { entity: f.s, action: 'attack', hand: left ? 'left' : 'right', at: 0, speed: left ? 0 : animSpeed, until: attackMT };
  const frameDelay = pc && !left ? animSpeed : profile?.actDelayMs;
  const swing = Number.isSafeInteger(profile?.swingFrame) && profile.swingFrame >= 0 && frameDelay > 0
    ? { at: profile.swingFrame * frameDelay, entity: f.s } : null; // EntityRender.js:778-781 ACT `atk` frame
  return { attackMT: base, hits, hurts, motion, swing, lastHitDelay };
}

const KIND_RANK = { motion: 0, swing: 1, hit: 2, hurt: 3, die: 4, logRow: 5 };
const byTime = (a, b) => a.t - b.t || KIND_RANK[a.kind] - KIND_RANK[b.kind];

// Cues of one event, sorted; cueIndex is the position in this order. T0 is the event's local play time.
export function attackActCues(event, T0, options) {
  const facts = attackActFacts(event);
  const plan = facts && expandAttackAct(facts, options);
  if (!plan) return null;
  const cues = [{ kind: 'motion', t: T0 + plan.motion.at, ...plan.motion }];
  if (plan.swing) cues.push({ kind: 'swing', t: T0 + plan.swing.at, entity: plan.swing.entity, facts });
  plan.hits.forEach((h, segment) => cues.push({ kind: 'hit', t: T0 + h.at, segment, damage: h.damage, hand: h.hand, entity: h.on, facts }));
  for (const h of plan.hurts) cues.push({ kind: 'hurt', t: T0 + h.at, entity: h.entity, action: 'hurt', next: h.next });
  // The LOG row lands with the first number (DESIGN §3.1); no number means the swing end.
  cues.push({ kind: 'logRow', t: plan.hits.length ? T0 + plan.hits[0].at : T0 + plan.attackMT, segments: plan.hits.length });
  for (const cue of cues) delete cue.at;
  return { cues: cues.sort(byTime), plan };
}

// clock: { now(): local ms, requestFrame(cb) }. Default is the page's performance clock and animation frame, the
// same per-frame check RBL's renderer does for numbers and sounds (Damage.js:550-622); a frame is only asked for
// while a cue is pending.
export function createCombatTimeline({ clock = defaultClock(), delayMs = COMBAT_TIMELINE.playbackDelayMs,
  historyMs = COMBAT_TIMELINE.historyMs, profile = () => null, diagnose = () => {} } = {}) {
  const serverClock = createServerClock();
  const subscribers = new Set();
  const seen = new Set();
  const attackSpeed = new Map(); // RBL srcEntity.attack_speed
  const deathSync = new Map(); // RBL dstEntity._deathSyncTick, local ms
  let pending = [], sequence = 0, framePending = false;
  const emit = cue => { for (const fn of [...subscribers]) fn(cue); };
  const queue = (eventId, cues) => {
    const order = sequence++;
    cues.forEach((cue, cueIndex) => pending.push({ ...cue, eventId, cueIndex, order }));
  };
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
      emit(late ? { ...cue, late: true } : cue);
    }
    wake();
  }
  function ingest({ frameTs, events, receivedAt = clock.now(), historical = false }) {
    serverClock.observe(frameTs, receivedAt);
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
        const built = facts && attackActCues(event, T0, { lastAttackSpeed: attackSpeed.get(facts.s) ?? 0, profile: profile(facts) });
        if (!built) { diagnose('combat_attack_unexpanded', 1, { eventId: event.eventId }); continue; }
        attackSpeed.set(facts.s, built.plan.attackMT);
        if (built.plan.lastHitDelay !== null)
          deathSync.set(facts.t, Math.max(deathSync.get(facts.t) ?? 0, T0 + built.plan.lastHitDelay));
        queue(event.eventId, built.cues.map(cue => cue.kind === 'logRow' ? { ...cue, row } : cue));
      } else {
        const cues = [];
        if (event.eventType === 'MONSTER_KILL') { // RBL Entity.js:370-391 death lands with the killing hit
          const sync = deathSync.get(event.facts.entityId) ?? 0;
          deathSync.delete(event.facts.entityId);
          cues.push({ kind: 'die', t: sync > T0 ? sync + C_DEATH_SYNC_OFFSET : T0, entity: event.facts.entityId, action: 'die' });
        }
        if (row) cues.push({ kind: 'logRow', t: T0, row, segments: 0 });
        if (cues.length) queue(event.eventId, cues.sort(byTime));
      }
    }
    wake();
  }
  return {
    ingest,
    subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); },
    reset() { pending = []; seen.clear(); attackSpeed.clear(); deathSync.clear(); serverClock.reset(); },
    offset: () => serverClock.offset(),
    pendingCount: () => pending.length,
  };
}

function defaultClock() {
  return { now: () => globalThis.performance.now(), requestFrame: callback => globalThis.requestAnimationFrame(callback) };
}
