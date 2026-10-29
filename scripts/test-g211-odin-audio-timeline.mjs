// G8L-211 odin-audio T1 (DESIGN §5): Native combat frames -> createCombatLog -> combat-timeline on a virtual clock.
// Three timed rows (LOG, sound cues, picture cues) are compared with zero tolerance to rows derived here from the
// roBrowserLegacy rules (b6ee6af5, src/Engine/MapEngine/Entity.js). This expectation never imports the product's
// expansion; its constants are the RBL values with their lines. Sound file names are W2 and Odin's Eye is W5, so the
// sound row records the cue the audio exit will get (swing / hit with its damage), not a file name.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCombatLog } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import { createCombatTimeline } from '../ops/ro-stack/dashboard/combat-timeline.mjs';
import { base, events, item, epoch, atMs as A } from './fixtures/g285-combat-frame.mjs';

const RBL = {
  MULTIHIT: 200, // Entity.js:96 C_MULTIHIT_DELAY
  DEATH_SYNC: 200, // Entity.js:97 C_DEATH_SYNC_OFFSET
  AVG_ATTACK: 432, // Entity.js:98
  AVG_ATTACKED: 288, // Entity.js:99
  MAX_ATTACK: 864, // Entity.js:100
  MOTION: 6, // DBManager.js getPCAttackMotion default
};
const PLAY_DELAY = 300; // decision q6
const HISTORY = 5000; // native-log-presentation.js:115 threshold, decision q2
const SELF = 2000001, MOB = 110000123, PORING = 1002, CID = 150001;
const monsterName = id => (id === PORING ? '波利' : '');

// ---- fixture builders (the N1 event shape of DESIGN §4.1 until Native lands) ----
let cs = 0;
const act = (at, facts, patch = {}) => item(++cs, { eventType: 'ATTACK_ACT', atMs: at,
  source: facts.skl > 0 ? 'rathena.clif.skill_damage' : 'rathena.clif.damage',
  facts: { s: SELF, t: MOB, sk: 'pc', tk: 'mob', sc: 0, tc: PORING, amo: 500, dmo: 300, dmg: 100, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 0, ...facts }, ...patch });
const kill = (at, patch = {}) => item(++cs, { eventType: 'MONSTER_KILL', atMs: at, source: 'rathena.mob.dead',
  facts: { mobId: PORING, entityId: MOB, attribution: 'RATHENA_FINAL_KILL_CREDIT', evidenceKind: 'MOB_DEAD_FINAL' }, ...patch });
// A frame flushed at server time ts reaches the page lag ms later on a page clock skewed by skew ms.
const send = (ts, ev, { lag = 40, skew = 0, frame = {} } = {}) => ({ local: ts + skew + lag, frame: events(ev, { ts, ...frame }) });
const opening = ({ skew = 0, lag = 20, replay = 0 } = {}) => { cs = 0; return { local: A + 100 + skew + lag, frame: base({ ts: A + 100, replay }) }; };

// ---- independent expectation (RBL rules R15-R21, DESIGN §1.4) ----
function rblSegments(f, last, profile) {
  if (f.skl > 0) { // Entity.js:1544-1545 clamp, :1687-1691 one number per div at +200*i
    const mt = Math.max(1, Math.min(9999, f.amo));
    const shown = f.dmg && !(f.s === f.t && f.ty === 6);
    const segs = shown ? Array.from({ length: f.div }, (_, i) => [mt + RBL.MULTIHIT * i, Math.floor(f.dmg / f.div), 'right', f.t]) : [];
    const hurt = shown && ![4, 9, 11].includes(f.ty) ? Array.from({ length: f.div }, (_, i) => mt + RBL.MULTIHIT * i) : [];
    return { mt, speed: mt, segs, hurt, last: hurt.length ? mt + RBL.MULTIHIT * (f.div - 1) : null, motion: 'skill', swing: null };
  }
  const speed = Math.min(f.amo > 0 ? f.amo : last || RBL.AVG_ATTACK, RBL.MAX_ATTACK); // Entity.js:609-613
  const motion = profile?.attackMotion ?? RBL.MOTION;
  // Entity.js:645-647: a bow adds the arrow flight to every impact.
  const mt = profile?.bow ? speed + (motion + 8 / (speed / RBL.AVG_ATTACK)) * (speed / RBL.AVG_ATTACK) * 24 : speed;
  const on = f.dmg ? f.t : f.s; // Entity.js:705
  const L = f.dmg2;
  let shape = []; // [ms after mt, damage, hand]
  if ([0, 4, 10].includes(f.ty)) shape = [[0, f.dmg, 'right'], ...(L ? [[350, L, 'left']] : [])]; // Entity.js:720-735
  if ([8, 9, 13].includes(f.ty)) shape = f.dmg > 1 // Entity.js:785-814
    ? (L ? [[0, f.dmg / 2, 'right'], [100, f.dmg / 2, 'right'], [350, L, 'left']] : [[0, f.dmg / 2, 'right'], [200, f.dmg / 2, 'right']])
    : (L ? [[100, f.dmg, 'right'], [350, L, 'left']] : [[200, f.dmg, 'right']]);
  const segs = shape.map(([ms, dmg, hand]) => [mt + ms, Math.floor(dmg), hand, on]);
  const hurt = [];
  const hurts = (f.dmg > 0 || L > 0) && ![4, 9, 11].includes(f.ty); // Entity.js:2700
  if (hurts) for (let i = 0; i < f.div; i++) { // Entity.js:2745-2752
    if (f.dmg) hurt.push(mt + 200 * i);
    if (L) hurt.push(mt + 350 * i);
  }
  const frameMs = f.sk === 'pc' && !L ? speed / motion : profile?.actDelayMs; // Entity.js:642, :832-848
  const swing = Number.isInteger(profile?.swingFrame) && frameMs > 0 ? profile.swingFrame * frameMs : null;
  return { mt, speed, segs, hurt, last: hurts ? mt + (L ? 350 : 200) * (f.div - 1) : null, motion: 'attack', swing };
}
function expectRows(arrivals, profile = () => null) {
  const rows = { log: [], sound: [], picture: [] };
  const lags = [], lastSpeed = new Map(), sync = new Map();
  for (const { local, frame } of arrivals) {
    lags.push({ local, lag: local - frame.ts });
    const offset = Math.min(...lags.filter(s => s.local >= local - 30000).map(s => s.lag)); // ST createServerClock
    for (const e of frame.ev ?? []) {
      const f = e.facts, at = e.atMs + offset;
      const historical = e.replay === true || local - at > HISTORY;
      const line = e.eventType === 'MONSTER_KILL' ? `擊倒 波利 (${f.entityId})` : null;
      if (e.eventType === 'ATTACK_ACT') {
        const plan = rblSegments(f, lastSpeed.get(f.s), profile(f));
        const parts = plan.segs.map(s => s[1]);
        const text = f.sk === 'pc' && f.tk === 'mob' ? `攻擊 波利 (${f.t}) 造成 ${!parts.some(Boolean) ? 'Miss'
          : parts.length > 1 && parts.every(p => p === parts[0]) ? `${parts[0]}*${parts.length}` : parts.join(' + ')} 傷害` : null;
        if (historical) { if (text) rows.log.push([local, text]); continue; }
        const T0 = at + PLAY_DELAY;
        lastSpeed.set(f.s, plan.speed);
        if (plan.last !== null) sync.set(f.t, Math.max(sync.get(f.t) ?? 0, T0 + plan.last));
        if (text) rows.log.push([T0 + (plan.segs[0]?.[0] ?? plan.mt), text]);
        rows.picture.push([T0, f.s, plan.motion]);
        if (plan.swing !== null) rows.sound.push([T0 + plan.swing, 'swing', e.eventId, f.s, null]);
        for (const [ms, dmg, , on] of plan.segs) rows.sound.push([T0 + ms, 'hit', e.eventId, on, dmg]);
        for (const ms of plan.hurt) rows.picture.push([T0 + ms, f.t, 'hurt']);
      } else if (e.eventType === 'MONSTER_KILL') {
        if (historical) { rows.log.push([local, line]); continue; }
        const T = at + PLAY_DELAY, s = sync.get(f.entityId) ?? 0; // Entity.js:370-391
        sync.delete(f.entityId);
        rows.picture.push([s > T ? s + RBL.DEATH_SYNC : T, f.entityId, 'die']);
        rows.log.push([T, line]);
      }
    }
  }
  const order = (a, b) => a[0] - b[0];
  return { log: rows.log.sort(order), sound: rows.sound.sort(order), picture: rows.picture.sort(order) };
}

// ---- product run on a virtual page clock: animation frames every 16 ms, none while hidden ----
function runProduct(arrivals, { profile = () => null, hidden = [], subscriptions = null, end = 10000 } = {}) {
  const clock = { t: arrivals[0].local - 1, frames: [], now() { return this.t; }, requestFrame(cb) { this.frames.push(cb); } };
  const timeline = createCombatTimeline({ clock, profile });
  const got = { log: [], sound: [], picture: [], cues: [], eye: [] };
  timeline.subscribe(cue => {
    got.cues.push(cue);
    if (cue.kind === 'logRow' && cue.row) got.log.push([cue.t, cue.row.line]);
    if (cue.kind === 'swing') got.sound.push([cue.t, 'swing', cue.eventId, cue.entity, null]);
    if (cue.kind === 'hit') got.sound.push([cue.t, 'hit', cue.eventId, cue.entity, cue.damage]);
  });
  const picture = cue => { got.eye.push(cue.t); if (['motion', 'hurt', 'die'].includes(cue.kind)) got.picture.push([cue.t, cue.entity, cue.action]); };
  let unsubscribe = subscriptions ? null : timeline.subscribe(picture);
  const legacy = [];
  const log = createCombatLog({ renderBatch: batch => legacy.push(...batch), lineForEvent: (e) => combatLine(e), timeline });
  const isHidden = t => hidden.some(([from, to]) => t >= from && t < to);
  const advance = to => {
    while (clock.t < to) {
      clock.t = Math.min(to, clock.t + 16);
      if (subscriptions) for (const [at, on] of subscriptions) if (at > clock.t - 16 && at <= clock.t) {
        if (on && !unsubscribe) unsubscribe = timeline.subscribe(picture);
        if (!on && unsubscribe) { unsubscribe(); unsubscribe = null; }
      }
      if (isHidden(clock.t)) continue;
      const due = clock.frames.splice(0);
      for (const cb of due) cb(clock.t);
    }
  };
  for (const { local, frame } of arrivals) {
    advance(local);
    assert.equal(log.handle(frame, { taken: false, characterId: CID, generation: 1 }), frame.k);
  }
  advance(arrivals.at(-1).local + end);
  return { got, legacy, timeline };
}
let combatLine;
{
  const { combatEventLine } = await import('../ops/ro-stack/dashboard/combat-log-push.mjs');
  combatLine = e => combatEventLine(e, { monsterName });
}

function check(arrivals, options = {}) {
  const { got, legacy, timeline } = runProduct(arrivals, options);
  const want = expectRows(arrivals, options.profile);
  assert.deepEqual(got.log, want.log, 'LOG row');
  assert.deepEqual(got.sound, want.sound, 'sound row');
  if (!options.subscriptions) assert.deepEqual(got.picture, want.picture, 'picture row');
  const keys = got.cues.map(c => `${c.eventId}#${c.cueIndex}`);
  assert.equal(new Set(keys).size, keys.length, 'every (eventId, cueIndex) is emitted exactly once');
  assert.equal(timeline.pendingCount(), 0, 'nothing left scheduled');
  assert.equal(legacy.filter(e => e.kind === 'event' && e.row.eventType === 'ATTACK_ACT').length, 0, 'ATTACK_ACT reaches the LOG only as a logRow cue (q1)');
  return { got, want };
}

test('C1 thief dagger single hit: swing at T0+atk frame x amo/6, number at T0+amo', () => {
  const at = A + 1000;
  const profile = f => (f.s === SELF ? { attackMotion: 6, swingFrame: 3 } : null);
  const { got } = check([opening(), send(at + 50, [act(at, { amo: 500, dmg: 77 })])], { profile });
  const T0 = got.picture[0][0];
  assert.deepEqual(got.sound.map(r => [r[0] - T0, r[1], r[4]]), [[250, 'swing', null], [500, 'hit', 77]]);
});

test('C1b bow adds the arrow flight to the impact (RBL Entity.js:645-647)', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 60, [act(at, { amo: 600, dmg: 40 })])], { profile: () => ({ bow: true }) });
  assert.equal(got.sound[0][0] - got.picture[0][0], 992);
});

test('C2 double attack: two numbers 50 and 50 at T0+amo and +200, one LOG row 50*2', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 80, [act(at, { ty: 8, div: 2, dmg: 100, amo: 480 })])]);
  const T0 = got.picture[0][0];
  assert.deepEqual(got.sound.map(r => [r[0] - T0, r[4]]), [[480, 50], [680, 50]]);
  assert.deepEqual(got.log.map(r => [r[0] - T0, r[1]]), [[480, '攻擊 波利 (110000123) 造成 50*2 傷害']]);
});

test('C2b damage 1 is not split: one number at +200 (RBL Entity.js:803-806)', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 40, [act(at, { ty: 8, div: 2, dmg: 1, amo: 400 })])]);
  assert.deepEqual(got.sound.map(r => r[0] - got.picture[0][0]), [600]);
});

test('C3 dual wield: left hand at +350; double attack with left at +0/+100/+350', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 40, [act(at, { dmg: 60, dmg2: 30, amo: 400 }),
    act(at + 2000, { ty: 8, div: 2, dmg: 60, dmg2: 30, amo: 400 })], { frame: {} }),
  ]);
  const T0 = got.picture[0][0];
  assert.deepEqual(got.sound.map(r => [r[0] - T0, r[4]]), [[400, 60], [750, 30], [2400, 30], [2500, 30], [2750, 30]]);
});

test('C4 monster hits the thief: number on the player at T0+amo; endure ty4 has no hurt motion', () => {
  const at = A + 1000;
  const mob = { s: MOB, t: SELF, sk: 'mob', tk: 'pc', sc: PORING, tc: 0, amo: 1872, dmo: 672 };
  const { got } = check([opening(), send(at + 40, [act(at, { ...mob, dmg: 12 }), act(at + 3000, { ...mob, dmg: 9, ty: 4 })])]);
  assert.deepEqual(got.picture.filter(r => r[2] === 'hurt').length, 1);
  assert.deepEqual(got.log, [], 'no existing grammar for being hit yet (W4)');
});

test('C5 player kills a monster: death lands 200 ms after the last hit when the kill arrives first', () => {
  const at = A + 1000;
  check([opening(), send(at + 50, [act(at, { ty: 8, div: 2, dmg: 100, amo: 500 }), kill(at + 300)])]);
  check([opening(), send(at + 50, [act(at, { amo: 300, dmg: 10 })]), send(at + 3050, [kill(at + 3000)])]);
});

test('C7 replay, and events older than 5 s on the corrected clock, give LOG rows only', () => {
  const at = A + 1000;
  const replayed = [opening({ replay: 2 }), send(at + 40, [act(at, {}, { replay: true }), act(at + 10, {}, { replay: true })])];
  const late = [opening(), send(at + 7000, [act(at, { dmg: 5 }), act(at + 6990, { dmg: 6 })])];
  for (const arrivals of [replayed, late]) {
    const { got } = check(arrivals);
    assert.ok(got.log.length >= 1);
  }
  const { got } = check(late);
  assert.deepEqual(got.sound.map(r => r[4]), [6], 'only the fresh event sounds');
});

test('C8 page clock 10 s ahead of the server: the offset absorbs it and every cue still plays', () => {
  const at = A + 1000, skew = 10_000;
  const { got } = check([opening({ skew }), send(at + 50, [act(at, { dmg: 70 })], { skew }), send(at + 1550, [act(at + 1500, { ty: 8, div: 2, dmg: 80 })], { skew })]);
  assert.deepEqual(got.sound.map(r => r[4]), [70, 40, 40]);
});

test('C9 miss on the attacker, critical once, skill with div 3 at +0/+200/+400', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 40, [act(at, { dmg: 0 }), act(at + 1500, { ty: 10, dmg: 250 }),
    act(at + 3000, { skl: 5, lv: 10, div: 3, dmg: 300, amo: 700, ty: 6 })])]);
  const misses = got.sound.filter(r => r[4] === 0);
  assert.deepEqual(misses.map(r => r[3]), [SELF], 'RBL draws a miss on the attacker');
  const skill = got.sound.filter(r => r[2].endsWith(':3'));
  assert.deepEqual(skill.map(r => [r[0] - skill[0][0], r[4]]), [[0, 100], [200, 100], [400, 100]]);
});

test('C10 two attacks in one frame 300 ms apart stay 300 ms apart', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 390, [act(at, { dmg: 11 }), act(at + 300, { dmg: 12 })])]);
  assert.deepEqual(got.sound.map(r => r[0] - got.sound[0][0]), [0, 300]);
});

test('C6 a picture subscriber joining and leaving never changes the sound row', () => {
  const at = A + 1000;
  const arrivals = [opening(), ...Array.from({ length: 10 }, (_, i) =>
    send(at + i * 900 + 50, [act(at + i * 900, i === 4 ? { ty: 8, div: 2, dmg: 90 } : { dmg: 20 + i })]))];
  const always = runProduct(arrivals).got;
  const t0 = arrivals[0].local;
  const windows = [[t0 + 2000, true], [t0 + 5000, false], [t0 + 7000, true]];
  const toggled = check(arrivals, { subscriptions: windows }).got;
  assert.deepEqual(toggled.sound, always.sound);
  assert.ok(toggled.picture.length > 0 && toggled.picture.length < always.picture.length);
  for (const t of toggled.eye) assert.ok((t >= t0 + 2000 - 16 && t <= t0 + 5000) || t >= t0 + 7000 - 16, `picture cue at ${t - t0}`);
});

test('q2 hidden tab: on return only cues within 5 s play; the LOG row still appears', () => {
  const at = A + 1000;
  const arrivals = [opening(), send(at + 50, [act(at, { dmg: 31 })]), send(at + 6050, [act(at + 6000, { dmg: 32 })])];
  const t0 = arrivals[0].local;
  const { got } = runProduct(arrivals, { hidden: [[t0 + 200, t0 + 8000]] });
  assert.deepEqual(got.sound.map(r => r[4]), [32], 'the hit 7 s late is dropped, the 1 s late one plays');
  assert.equal(got.log.length, 2);
  assert.equal(got.cues.find(c => c.kind === 'logRow' && c.row.facts.dmg === 31).late, true);
});

test('ATTACK_ACT projection rejects a source that does not match the packet kind', () => {
  const at = A + 1000;
  const bad = act(at, { dmg: 9 }, { source: 'rathena.clif.skill_damage' });
  const { got } = runProduct([opening(), send(at + 40, [bad])]);
  assert.deepEqual(got.sound, []);
  assert.equal(epoch.length, 36);
});

test('q1 COMBAT_HIT keeps its legacy LOG row and gives the timeline no cue', () => {
  const at = A + 1000;
  const { got, legacy } = runProduct([opening(), send(at + 40, [item(++cs, { atMs: at })])]);
  assert.deepEqual(got.cues, []);
  assert.deepEqual(legacy.filter(e => e.kind === 'event').map(e => e.row.line), ['攻擊 波利 (110000123) 造成 37 傷害']);
});
