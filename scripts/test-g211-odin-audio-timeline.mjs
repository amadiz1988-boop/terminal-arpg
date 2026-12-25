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
const PLAY_DELAY = 200; // decision q6 (12/15: 300 -> 200)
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

// Same-time sounds of different layers have no order of their own (RBL plays them in one render frame).
const soundOrder = (a, b) => a[0] - b[0] || String(a).localeCompare(String(b));

// ---- independent expectation (RBL rules R15-R21, DESIGN §1.4) ----
function rblSegments(f, last, profile) {
  if (f.skl > 0) { // Entity.js:1544-1545 clamp, :1687-1691 one number per div at +200*i
    const mt = Math.max(1, Math.min(9999, f.amo));
    const shown = f.dmg && !(f.s === f.t && f.ty === 6);
    const segs = shown ? Array.from({ length: f.div }, (_, i) => [mt + RBL.MULTIHIT * i, Math.floor(f.dmg / f.div), 'right', f.t]) : [];
    const hurt = shown && ![4, 9, 11].includes(f.ty) ? Array.from({ length: f.div }, (_, i) => mt + RBL.MULTIHIT * i) : [];
    return { mt, speed: mt, segs, hurt, last: hurt.length ? mt + RBL.MULTIHIT * (f.div - 1) : null, motion: 'skill', attack: null };
  }
  const speed = Math.min(f.amo > 0 ? f.amo : last || RBL.AVG_ATTACK, RBL.MAX_ATTACK); // Entity.js:609-613
  const motion = profile?.attackMotion ?? RBL.MOTION;
  // Entity.js:658-671 bowAttackTiming: a bow's impact is release + 8 flight frames, replacing attackMT.
  const mt = profile?.bow ? (motion + 8 / (speed / RBL.AVG_ATTACK)) * (speed / RBL.AVG_ATTACK) * 24 : speed;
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
  // Entity.js:642, :832-848: the right hand of a PC runs at speed/motion, the left hand (ATTACK3) and others on the ACT delay.
  const attack = L ? { kind: 'attackLeft', action: 'attack3', speed: 0 }
    : { kind: 'attack', action: 'attack', speed: f.sk === 'pc' ? speed / motion : 0 };
  return { mt, speed, segs, hurt, last: hurts ? mt + (L ? 350 : 200) * (f.div - 1) : null, motion: 'attack',
    attack: { ...attack, attackSpeed: speed } };
}
// RBL EntityRender.js:918-1052 calcAnimation (no repeat) per layer + :779-780 / EntitySound.js:41-66 play-once per
// (frame, file) in one setAction. Returns [ms, layer, frame, file].
const LAYERS = ['body', 'head', 'accessory1', 'accessory2', 'accessory3', 'weapon', 'weapon_trail', 'shield', 'robe'];
function rblLayerSounds(look, { kind, action, speed = 0, attackSpeed = 0 }, entityKind) {
  if (!look?.layers || entityKind === 'pet') return [];
  const pick = look.motions?.[kind] ?? { action };
  const name = pick.action ?? action, start = pick.frame ?? 0;
  const delayOf = a => speed || (kind.startsWith('attack') // EntityRender.js:891-916
    ? (a.delayMs > 0 ? a.delayMs : attackSpeed ? Math.max(attackSpeed / a.frames, 100) : 150) : a.delayMs || 150);
  const body = look.layers.body?.[name];
  const bodyCount = body && (pick.length || body.frames);
  const freeze = body ? (bodyCount - 1) * delayOf(body) : Infinity;
  const out = [], heard = new Set();
  for (const layer of LAYERS) {
    const a = look.layers[layer]?.[name];
    if (!a) continue;
    const count = pick.length || a.frames, d = delayOf(a);
    for (let k = 0; k < count; k++) {
      let t = k * d, frame = (start + k) % a.frames;
      if (layer !== 'body' && t >= freeze) { t = freeze; frame = Math.min(start + bodyCount - 1, body.frames - 1) % a.frames; k = count; }
      for (const e of a.events) if (e.frame === frame && !heard.has(frame + '|' + e.file)) {
        heard.add(frame + '|' + e.file);
        out.push([t, layer, frame, e.file]);
      }
    }
  }
  return out;
}
function expectRows(arrivals, profile = () => null) {
  const rows = { log: [], sound: [], picture: [] };
  const voiced = []; // [t, entity, motion start, eventId, file]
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
        const text = f.sk === 'pc' && f.tk === 'mob' ? `${f.skl > 0 ? `技能 技能 Lv.${f.lv} ` : ''}攻擊 波利 (${f.t}) 造成 ${!parts.some(Boolean) ? 'Miss'
          : parts.length > 1 && parts.every(p => p === parts[0]) ? `${parts[0]}*${parts.length}` : parts.join(' + ')} 傷害` : null;
        if (historical) { if (text) rows.log.push([local, text]); continue; }
        const T0 = at + PLAY_DELAY;
        lastSpeed.set(f.s, plan.speed);
        if (plan.last !== null) sync.set(f.t, Math.max(sync.get(f.t) ?? 0, T0 + plan.last));
        if (text) rows.log.push([T0 + (plan.segs[0]?.[0] ?? plan.mt), text]);
        rows.picture.push([T0, f.s, plan.motion]);
        if (plan.attack) for (const [ms, , , file] of rblLayerSounds(profile(f.s, f), plan.attack, f.sk)) voiced.push([T0 + ms, f.s, T0, e.eventId, file]);
        for (const [ms, dmg, , on] of plan.segs) rows.sound.push([T0 + ms, 'hit', e.eventId, on, dmg]);
        for (const ms of plan.hurt) {
          rows.picture.push([T0 + ms, f.t, 'hurt']);
          for (const [d, , , file] of rblLayerSounds(profile(f.t, f), { kind: 'hurt', action: 'hurt' }, f.tk)) voiced.push([T0 + ms + d, f.t, T0 + ms, e.eventId, file]);
        }
      } else if (e.eventType === 'MONSTER_KILL') {
        if (historical) { rows.log.push([local, line]); continue; }
        const T = at + PLAY_DELAY, s = sync.get(f.entityId) ?? 0; // Entity.js:370-391
        sync.delete(f.entityId);
        const die = s > T ? s + RBL.DEATH_SYNC : T;
        rows.picture.push([die, f.entityId, 'die']);
        for (const [d, , , file] of rblLayerSounds(profile(f.entityId, f), { kind: 'die', action: 'die' }, 'mob')) voiced.push([die + d, f.entityId, die, e.eventId, file]);
        rows.log.push([die, line]); // W4: the kill row shows with the death, never before the killing number
      }
    }
  }
  // EntityAction.js:130-145: a later setAction of the same entity (picture row) cuts the sounds of the earlier one.
  for (const [t, who, start, id, file] of voiced)
    if (!rows.picture.some(([at, entity]) => entity === who && at > start && at <= t)) rows.sound.push([t, 'sound', id, who, file]);
  const order = (a, b) => a[0] - b[0];
  return { log: rows.log.sort(order), sound: rows.sound.sort(soundOrder), picture: rows.picture.sort(order) };
}

// ---- product run on a virtual page clock: animation frames every 16 ms, none while hidden ----
function runProduct(arrivals, { profile = () => null, hidden = [], subscriptions = null, end = 10000, legacySound } = {}) {
  const clock = { t: arrivals[0].local - 1, frames: [], now() { return this.t; }, requestFrame(cb) { this.frames.push(cb); } };
  const timeline = createCombatTimeline({ clock, profile, legacySound });
  const got = { log: [], sound: [], picture: [], cues: [], eye: [] };
  timeline.subscribe(cue => {
    got.cues.push(cue);
    if (cue.kind === 'sound') got.sound.push([cue.t, 'sound', cue.eventId, cue.entity, cue.file]);
    if (cue.kind === 'hit') got.sound.push([cue.t, 'hit', cue.eventId, cue.entity, cue.damage]);
  });
  const picture = cue => { got.eye.push(cue.t); if (['motion', 'hurt', 'die'].includes(cue.kind)) got.picture.push([cue.t, cue.entity, cue.action]); };
  let unsubscribe = subscriptions ? null : timeline.subscribe(picture);
  const legacy = [];
  // The LOG row is what the LOG renderer gets, when it gets it (createCombatLog's own logRow subscription).
  const log = createCombatLog({ renderBatch: batch => { legacy.push(...batch);
    for (const e of batch) if (e.kind === 'event') got.log.push([e.timed ? e.at : clock.t, e.row.line]); }, lineForEvent: (e) => combatLine(e), timeline });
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
  assert.deepEqual(got.sound.sort(soundOrder), want.sound, 'sound row');
  if (!options.subscriptions) assert.deepEqual(got.picture, want.picture, 'picture row');
  const keys = got.cues.map(c => `${c.eventId}#${c.cueIndex}`);
  assert.equal(new Set(keys).size, keys.length, 'every (eventId, cueIndex) is emitted exactly once');
  assert.equal(timeline.pendingCount(), 0, 'nothing left scheduled');
  assert.equal(legacy.filter(e => e.kind === 'event' && !e.timed).length, 0, 'every event row reaches the LOG only as a logRow cue (W4)');
  return { got, want };
}

// Looks (W3 r2 shape: layer x action -> frames, ACT delay, [{frame, file}]); values are fixtures, not client data.
const layerAct = (frames, delayMs, ...events) => ({ frames, delayMs, events: events.map(([frame, file]) => ({ frame, file })) });
const THIEF = { attackMotion: 6, motions: { attack: { action: 'attack2' } }, layers: {
  body: { attack2: layerAct(8, 75, [2, 'atk'], [7, 'body_7.wav']), attack3: layerAct(6, 90, [2, 'atk']) },
  head: { attack2: layerAct(8, 75, [2, 'atk']) }, // same frame + same file as the body: played once
  weapon: { attack2: layerAct(8, 75, [4, '_hit_dagger.wav']) },
} };
const PORING_LOOK = { layers: { body: { hurt: layerAct(3, 100, [1, 'poring_damage.wav'], [2, 'poring_damage2.wav']),
  die: layerAct(4, 120, [0, 'poring_die.wav'], [3, 'poring_die3.wav']) } } };
const looks = (entity) => (entity === SELF ? THIEF : entity === MOB ? PORING_LOOK : null);

test('C1 thief dagger, body + head + weapon layers: each ACT frame sound at T0 + frame x amo/6, number at T0+amo', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 50, [act(at, { amo: 480, dmg: 77 })])], { profile: looks });
  const T0 = got.picture[0][0];
  assert.deepEqual(got.sound.map(r => [r[0] - T0, r[1], r[4]]), [[160, 'sound', 'atk'], [320, 'sound', '_hit_dagger.wav'],
    [480, 'hit', 77], [560, 'sound', 'body_7.wav'], [580, 'sound', 'poring_damage.wav'], [680, 'sound', 'poring_damage2.wav']]);
});

test('C1b bow impact is release + 8 frames, replacing attackMT (RBL Entity.js:658-671)', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 60, [act(at, { amo: 600, dmg: 40 })])], { profile: () => ({ bow: true }) });
  assert.equal(got.sound[0][0] - got.picture[0][0], 392); // 6*(600/432)*24 + 8*24; was 600 + 392 (flight added on the speed)
});

test('C2 double attack: two numbers 50 and 50 at T0+amo and +200, one LOG row 50*2', () => {
  const at = A + 1000;
  const { got } = check([opening(), send(at + 80, [act(at, { ty: 8, div: 2, dmg: 100, amo: 480 })])]);
  const T0 = got.picture[0][0];
  assert.deepEqual(got.sound.map(r => [r[0] - T0, r[4]]), [[480, 50], [680, 50]]);
  // The second hurt setAction at +680 frees the first one's sounds (EntityAction.js:130-145): its +680 frame is not heard twice.
  const looked = check([opening(), send(at + 80, [act(at + 10, { ty: 8, div: 2, dmg: 100, amo: 480 })])], { profile: looks }).got;
  const L0 = looked.picture[0][0];
  assert.deepEqual(looked.sound.filter(r => r[1] === 'sound' && r[3] === MOB).map(r => [r[0] - L0, r[4]]),
    [[580, 'poring_damage.wav'], [780, 'poring_damage.wav'], [880, 'poring_damage2.wav']]);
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
  // The left hand plays ATTACK3 on its ACT delay (Entity.js:832-848), not at amo/motion.
  const left = check([opening(), send(at + 40, [act(at, { dmg: 60, dmg2: 30, amo: 400 })])], { profile: e => (e === SELF ? THIEF : null) }).got;
  assert.deepEqual(left.sound.filter(r => r[1] === 'sound').map(r => [r[0] - left.picture[0][0], r[4]]), [[180, 'atk']]);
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
  // The monster's die ACT sounds start with the death (frames 0 and 3 x 120 ms).
  const { got } = check([opening(), send(at + 50, [act(at, { ty: 8, div: 2, dmg: 100, amo: 500 }), kill(at + 300)])], { profile: looks });
  const die = got.picture.find(r => r[2] === 'die')[0];
  assert.deepEqual(got.sound.filter(r => r[4]?.startsWith?.('poring_die')).map(r => [r[0] - die, r[4]]), [[0, 'poring_die.wav'], [360, 'poring_die3.wav']]);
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

test('q1 COMBAT_HIT draws no LOG row and gives the timeline no cue (hits come from ATTACK_ACT only)', () => {
  const at = A + 1000;
  const { got, legacy } = runProduct([opening(), send(at + 40, [item(++cs, { atMs: at })])]);
  assert.deepEqual(got.cues, []);
  assert.deepEqual(legacy.filter(e => e.kind === 'event'), []);
});

// G8L-211 18/21: while Legacy's screen is the scene, its EntitySound plays the ACT frames; the timeline keeps its own picture / number / LOG cues
// but builds no sound cue (no second schedule). Same event as C1, whose sound row is [atk, dagger, body, hurt x2] without it.
test('C1c Legacy owns the ACT frame sounds: no sound cue, number / motion / LOG rows unchanged', () => {
  const at = A + 1000, arrivals = [opening(), send(at + 50, [act(at, { amo: 480, dmg: 77 })])];
  const plain = runProduct(arrivals, { profile: looks });
  const owned = runProduct(arrivals, { profile: looks, legacySound: () => true });
  assert.ok(plain.got.cues.some(cue => cue.kind === 'sound'), 'control: without Legacy the same event has sound cues');
  assert.deepEqual(owned.got.cues.filter(cue => cue.kind === 'sound'), []);
  const rest = run => run.got.cues.filter(cue => cue.kind !== 'sound').map(cue => [cue.t, cue.kind, cue.entity ?? null]);
  assert.deepEqual(rest(owned), rest(plain));
});

test('C1d Legacy takes the scene while a sound cue waits: the late switch drops it too', () => {
  const at = A + 1000, arrivals = [opening(), send(at + 50, [act(at, { amo: 480, dmg: 77 })])];
  let legacy = false; // raised after ingest (sounds are built) and before the cues are due
  const clock = { t: arrivals[0].local - 1, frames: [], now() { return this.t; }, requestFrame(cb) { this.frames.push(cb); } };
  const timeline = createCombatTimeline({ clock, profile: looks, legacySound: () => legacy });
  const kinds = [];
  timeline.subscribe(cue => kinds.push(cue.kind));
  const log = createCombatLog({ renderBatch: () => {}, lineForEvent: e => combatLine(e), timeline });
  for (const { local, frame } of arrivals) { clock.t = local; log.handle(frame, { taken: false, characterId: CID, generation: 1 }); }
  legacy = true;
  while (clock.t < arrivals.at(-1).local + 10000) { clock.t += 16; for (const cb of clock.frames.splice(0)) cb(clock.t); }
  assert.ok(kinds.includes('hit') && kinds.includes('motion'));
  assert.ok(!kinds.includes('sound'));
});
