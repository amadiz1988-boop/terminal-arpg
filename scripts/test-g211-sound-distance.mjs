// G8L-211 S17: distance volume through public entries only. Rule: a sound's gain is min(factor x master, 1); the factor is
// RBL SoundManager.js:191-192 when the listener and the source both have a cell in the one snapshot the sound takes when it is
// asked for (RBL computes the volume once, at playPosition, and decodes with it: SoundManager.js:190-193, :137-146), else 1 (PLAN D-a).
// Expected numbers are worked by hand from that line: factor(d) = max(1 - |(d - 1) x 0.99 / 24 + 0.01|, 0.1), d = floor(hypot).
//   0 -> 0.96875   1 -> 0.99   5 -> 0.825   10 -> 0.61875   25 and on -> 0.1
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCombatAudio, createEffectSound, createSoundOutput } from '../ops/ro-stack/dashboard/combat-audio.mjs';
import { mountFx, settled, deferred, customData, sprite, typedGl, image } from './lib/odin-fx-fixture.mjs';
import { attachOdinApp } from './lib/odin-fx-app-fixture.mjs';
import { CLOSED_VIEW } from '../ops/ro-stack/dashboard/rift-viewer/rift-core.js';

await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

const FACTOR = { 0: .96875, 1: .99, 5: .825, 10: .61875, 25: .1 };
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? 'gain'}: ${actual} != ${expected}`);

function rig({ volume = .5, state = 'running', contextReady = true, snapshot = () => SHOT, listener = () => [0, 0], load = () => Promise.resolve({}) } = {}) {
  const started = [], whens = [], sources = [], loads = [], diagnosed = [], clock = { now: 1000 }, master = { value: volume };
  const ctx = { state, currentTime: 5, destination: {},
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    createBufferSource: () => { const source = { connect(gain) { source.gain = gain; }, start(when) { whens.push(when); sources.push(source); started.push(source.gain.gain.value); } }; return source; } };
  const output = createSoundOutput({ context: () => contextReady ? ctx : null, now: () => clock.now, volume: () => master.value, snapshot, listener,
    loadBuffer: file => { loads.push(file); return load(file); }, diagnose: (metric, count, detail) => diagnosed.push([metric, detail]) });
  return { output, started, whens, sources, loads, diagnosed, clock, master, ctx };
}
const SHOT = Object.freeze({ fixture: 'snapshot' });
const counted = value => { const fn = () => { fn.reads++; return typeof value === 'function' ? value() : value; }; fn.reads = 0; return fn; };

// ---- the one rule, one row per kind of coordinate ------------------------------------------------------------------
const THROW = () => { throw new Error('fixture cell'); };
const rows = [
  ['fixed source and listener', [3, 4], () => [0, 0], FACTOR[5], 0],
  ['source is a function', () => [3, 4], () => [0, 0], FACTOR[5], 0],
  ['a diagonal floors down: hypot 9.97 is 9 cells', [7, 7.1], () => [0, 0], .66, 0],
  ['zero cells is not factor 1', [2, 2], () => [2, 2], FACTOR[0], 0],
  ['one cell', [1, 0], () => [0, 0], FACTOR[1], 0],
  ['far side of the floor', [60, 0], () => [0, 0], FACTOR[25], 0],
  ['interpolated cells', [3.5, 4.5], () => [.5, .5], FACTOR[5], 0],
  ['no source', null, () => [0, 0], 1, 0],
  ['source function returns null', () => null, () => [0, 0], 1, 0],
  ['no listener', [3, 4], () => null, 1, 0],
  ['source function throws', THROW, () => [0, 0], 1, 1],
  ['listener throws', [3, 4], THROW, 1, 1],
  ['source and listener are functions of the snapshot', shot => shot === SHOT ? [3, 4] : null, shot => shot === SHOT ? [0, 0] : null, FACTOR[5], 0],
  ['source x is NaN', [NaN, 4], () => [0, 0], 1, 0],
  ['source y is Infinity', [3, Infinity], () => [0, 0], 1, 0],
  ['listener y is NaN', [3, 4], () => [0, NaN], 1, 0],
  ['listener x is a string', [3, 4], () => ['0', 0], 1, 0],
  ['source is not a pair of cells', { x: 3, y: 4 }, () => [0, 0], 1, 0],
  ['source has one number', [3], () => [0, 0], 1, 0],
];
for (const [name, source, listener, factor, failures] of rows) {
  test(`gain rule: ${name}`, { timeout: 5000 }, async () => {
    const r = rig({ listener });
    r.output.playAt('a.wav', 1000, source); await settled();
    assert.equal(r.started.length, 1);
    near(r.started[0], factor * .5);
    assert.equal(r.diagnosed.filter(([metric]) => metric === 'combat_audio_position_failed').length, failures);
  });
}
test('gain rule: the master clamps the final gain to 1, not the factor', { timeout: 5000 }, async () => {
  const r = rig({ volume: 2 });
  r.output.playAt('a.wav', 1000, [1, 0]); await settled();
  assert.equal(r.started[0], 1);
  const quiet = rig({ volume: 2 });
  quiet.output.playAt('a.wav', 1000, [60, 0]); await settled();
  near(quiet.started[0], .2);
});

// ---- one snapshot per sound, taken when it is asked for (RBL SoundManager.js:190-193 reads both cells once, at playPosition) ---------
test('snapshot: one per sound, after the caller returns; source and listener both read it once, before the decode', { timeout: 5000 }, async () => {
  const held = deferred(), seen = []; let source = [13, 0], me = [10, 4];
  const shot = counted(() => SHOT), readSource = counted(() => source), readMe = counted(() => me);
  const r = rig({ snapshot: shot, listener: view => { seen.push(['listener', view]); return readMe(); }, load: () => held.promise });
  r.output.playAt('a.wav', 1000, view => { seen.push(['source', view]); return readSource(); });
  assert.deepEqual([shot.reads, readSource.reads, readMe.reads], [0, 0, 0], 'nothing is read inside the caller (a frame callback)');
  await settled();
  assert.deepEqual([shot.reads, readSource.reads, readMe.reads, r.started.length], [1, 1, 1, 0], 'one snapshot, each cell once, while the decode is pending');
  assert.deepEqual(seen, [['source', SHOT], ['listener', SHOT]], 'both from the same snapshot');
  source = [60, 0]; me = null; held.resolve({}); await settled();
  near(r.started[0], FACTOR[5] * .5, 'the volume of the ask, as RBL decodes with the vol playPosition computed');
  assert.deepEqual([shot.reads, readSource.reads, readMe.reads], [1, 1, 1], 'nothing more at the start');
});
test('snapshot: a fixed cell still reads the listener from the snapshot; no position takes none', { timeout: 5000 }, async () => {
  const shot = counted(() => SHOT), me = counted([0, 0]), r = rig({ snapshot: shot, listener: me });
  r.output.playAt('a.wav', 1000, [3, 4]); await settled();
  assert.deepEqual([shot.reads, me.reads], [1, 1]); near(r.started[0], FACTOR[5] * .5);
  r.output.playAt('b.wav', 1000, null); r.output.playAt('c.wav', 1000); await settled();
  assert.deepEqual([shot.reads, me.reads], [1, 1], 'a sound without a position asks nothing');
  assert.deepEqual(r.started.slice(1), [.5, .5]);
});
test('snapshot: one that throws or is null is factor 1; only a throw is one diagnostic for its sound', { timeout: 5000 }, async () => {
  for (const [name, snapshot, failures] of [['throws', THROW, 1], ['null', () => null, 0], ['undefined', () => undefined, 0]]) {
    const r = rig({ snapshot, listener: view => view === SHOT ? [0, 0] : null });
    r.output.playAt('a.wav', 1000, view => view === SHOT ? [3, 4] : null); await settled();
    assert.deepEqual(r.started, [.5], name);
    assert.equal(r.diagnosed.filter(([metric]) => metric === 'combat_audio_position_failed').length, failures, name);
  }
});
// #595 review R1 MINOR-2: the diagnostic of a failed read names the sound it belongs to (app.js hands the detail to the page telemetry as its context).
test('snapshot: a read that throws reports the file of its own sound, once each', { timeout: 5000 }, async () => {
  for (const [name, options, source] of [['snapshot', { snapshot: THROW }, [3, 4]], ['source', {}, THROW], ['listener', { listener: THROW }, [3, 4]]]) {
    const r = rig(options);
    r.output.playAt('first.wav', 1000, source); r.output.playAt('second.wav', 1000, source); r.output.playAt('quiet.wav', 1000, null); await settled();
    assert.deepEqual(r.diagnosed, [['combat_audio_position_failed', { file: 'first.wav' }], ['combat_audio_position_failed', { file: 'second.wav' }]], name);
    assert.deepEqual(r.started, [.5, .5, .5], name);
  }
});
test('snapshot: an output made without one (as before S17) is factor 1 for every cell, with no fault', { timeout: 5000 }, async () => {
  const r = rig(), diagnosed = [];
  const output = createSoundOutput({ context: () => r.ctx, now: () => r.clock.now, volume: () => .5, loadBuffer: () => Promise.resolve({}),
    diagnose: metric => diagnosed.push(metric) });
  output.playAt('a.wav', 1000, [3, 4]); output.playAt('b.wav', 1000, view => view ? [3, 4] : null); await settled();
  assert.deepEqual([r.started, diagnosed], [[.5, .5], []]);
});
// R1 point 4: RBL hands playPosition the entity's own position array (Damage.js:621, EntitySound.js:65); a removed entity's array
// still holds its last cell, so its sound is never louder for having left. Ours: the cell in the snapshot of the ask.
test('a source gone by the start keeps the cell it had when asked; one never seen is factor 1', { timeout: 5000 }, async () => {
  for (const [name, atAsk, factor] of [['left sight', [3, 4], FACTOR[5]], ['never seen', null, 1]]) {
    const held = deferred(); let cell = atAsk;
    const r = rig({ load: () => held.promise });
    r.output.playAt('a.wav', 1000, () => cell); await settled();
    cell = null; held.resolve({}); await settled();
    near(r.started[0], factor * .5, name);
  }
});
test('sounds of one file start in the order asked, with or without a position', { timeout: 5000 }, async () => {
  const r = rig();
  r.output.playAt('a.wav', 1000, [3, 4]); r.output.playAt('a.wav', 1200, null); r.output.playAt('a.wav', 1400, () => [10, 0]); await settled();
  assert.deepEqual(r.whens, [0, 5.2, 5.4]);
  near(r.started[0], FACTOR[5] * .5); assert.equal(r.started[1], .5); near(r.started[2], FACTOR[10] * .5);
});
test('D-b: a source without a cell does not read the listener', { timeout: 5000 }, async () => {
  const me = counted([0, 0]), r = rig({ listener: me });
  r.output.playAt('a.wav', 1000, () => null); await settled();
  assert.equal(me.reads, 0); near(r.started[0], .5);
});

// ---- M58: every async state of the exit x a sound that has cells ----------------------------------------------------
const states = [
  { name: 'decode pending then ready', load: () => Promise.resolve({}), started: 1, loads: 1 },
  { name: 'decode returns no buffer', load: () => Promise.resolve(null), started: 0, loads: 1 },
  { name: 'decode rejects', load: () => Promise.reject(new Error('bad wav')), started: 0, loads: 1 },
  { name: 'load throws synchronously', load: () => { throw new Error('404'); }, started: 0, loads: 1, syncThrow: true },
  { name: 'context missing (no gesture yet)', contextReady: false, started: 0, loads: 0 },
  { name: 'context suspended', state: 'suspended', started: 0, loads: 1, dropped: 1 },
  { name: 'context closed', state: 'closed', started: 0, loads: 1, dropped: 1 },
  { name: 'muted', volume: 0, started: 0, loads: 0 },
];
for (const s of states) {
  test(`async state: ${s.name}`, { timeout: 5000 }, async () => {
    const me = counted([0, 0]), source = counted([3, 4]);
    const r = rig({ ...s, listener: me });
    const play = () => r.output.playAt('a.wav', 1000, source);
    if (s.syncThrow) assert.throws(play, /404/, 'pre-existing contract: loadBuffer returns a promise'); else play();
    await settled();
    assert.equal(r.started.length, s.started);
    assert.equal(r.loads.length, s.loads);
    assert.equal(r.diagnosed.filter(([metric]) => metric === 'combat_audio_context_dropped').length, s.dropped ?? 0);
    const asked = s.loads && !s.syncThrow ? 1 : 0;
    assert.equal(source.reads, asked, 'a sound that gets as far as its load reads its source once, whatever the load does');
    assert.equal(me.reads, asked, 'and the listener once, from the same snapshot');
    if (s.started) near(r.started[0], FACTOR[5] * .5);
  });
}
test('async state: a failed load keeps the rule on the retry', { timeout: 5000 }, async () => {
  let fail = true;
  const r = rig({ load: () => fail ? Promise.reject(new Error('404')) : Promise.resolve({}) });
  r.output.playAt('a.wav', 1000, [3, 4]); await settled();
  assert.equal(r.started.length, 0);
  fail = false; r.output.playAt('a.wav', 1200, [3, 4]); await settled();
  near(r.started[0], FACTOR[5] * .5);
});
test('async state: the owner closing or the master muting during the decode starts nothing and reads nothing more', { timeout: 5000 }, async () => {
  for (const change of ['closed', 'muted']) {
    const held = deferred(), source = counted([3, 4]); let open = true;
    const r = rig({ load: () => held.promise });
    r.output.playAt('a.wav', 1000, source, null, () => open); await settled();
    if (change === 'closed') open = false; else r.master.value = 0;
    held.resolve({}); await settled();
    assert.equal(r.started.length, 0, change);
    if (change === 'closed') assert.equal(source.reads, 1, 'only the read when asked');
  }
});
test('async state: a late or invalid or nameless cue is refused before anything loads', { timeout: 5000 }, async () => {
  const source = counted([3, 4]), r = rig();
  r.clock.now = 7000;
  r.output.playAt('late.wav', 1000, source);
  r.output.playAt('closed.wav', 7000, source, null, () => false);
  r.output.playAt('', 7000, source);
  await settled();
  assert.deepEqual([r.loads.length, source.reads, r.started.length], [0, 0, 0]);
  assert.equal(r.diagnosed.filter(([metric]) => metric === 'combat_audio_cue_late').length, 1);
});
test('gain rule: the same-file limit and the instance cap still drop before a source is made', { timeout: 5000 }, async () => {
  const r = rig();
  r.output.playAt('a.wav', 1000, [3, 4]); r.output.playAt('a.wav', 1099, [3, 4]); await settled();
  assert.equal(r.started.length, 1);
  for (let n = 1; n <= 12; n++) r.output.playAt('a.wav', 1000 + n * 100, [3, 4]);
  await settled();
  assert.equal(r.started.length, 10, 'RBL SoundManager.js:22 cap');
});

test('exit limits: exactly 100 ms after the last start plays, exactly 5 s late still plays, 5 s + 1 does not', { timeout: 5000 }, async () => {
  const r = rig();
  r.output.playAt('a.wav', 1000); r.output.playAt('a.wav', 1100); await settled();
  assert.equal(r.started.length, 2, 'RBL SoundManager.js:155');
  r.clock.now = 6000; r.output.playAt('b.wav', 1000); await settled();
  assert.equal(r.started.length, 3);
  r.clock.now = 6001; r.output.playAt('c.wav', 1000); await settled();
  assert.equal(r.started.length, 3);
});
test('exit limits: a sound due now starts at 0, a future one at its context time, a past one at 0', { timeout: 5000 }, async () => {
  const r = rig();
  r.output.playAt('now.wav', 1000); r.output.playAt('next.wav', 1250); r.output.playAt('past.wav', 900); await settled();
  assert.deepEqual(r.whens, [0, 5.25, 0]);
});
test('exit limits: a finished instance frees exactly its slot, also when it reports twice', { timeout: 5000 }, async () => {
  const r = rig();
  for (let n = 0; n < 10; n++) r.output.playAt('a.wav', 1000 + n * 100);
  await settled();
  assert.equal(r.started.length, 10);
  r.sources[0].onended(); r.sources[0].onended(); // the second report must not free somebody else's slot
  r.output.playAt('a.wav', 2100); r.output.playAt('a.wav', 2200); await settled();
  assert.equal(r.started.length, 11);
});

// ---- createEffectSound ----------------------------------------------------------------------------------------------
const ASSETS = { 'data/wav/effect/ef_hit2.wav': '/ro/client/fx/wav/hit2.wav' };
test('createEffectSound: the cell it is given reaches the gain; no cell stays at the master', { timeout: 5000 }, async () => {
  const r = rig({ volume: .4 }), sound = createEffectSound({ output: r.output, assets: ASSETS });
  sound.play('effect\\EF_HIT2', 1000, () => true, [3, 4]);
  sound.play('effect/ef_hit2.wav', 1200, () => true, () => [10, 0]);
  sound.play('effect/ef_hit2', 1400, () => true);
  await settled();
  assert.deepEqual(r.loads, ['/ro/client/fx/wav/hit2.wav']);
  near(r.started[0], FACTOR[5] * .4); near(r.started[1], FACTOR[10] * .4); assert.equal(r.started[2], .4);
});
test('createEffectSound: an unknown wav never reaches the output', { timeout: 5000 }, () => {
  const calls = [];
  createEffectSound({ output: { playAt: (...args) => calls.push(args) }, assets: ASSETS }).play('effect/none', 1000, () => true, [3, 4]);
  assert.deepEqual(calls, []);
});
test('createEffectSound: an unknown wav plays nothing, the owner gate still holds', { timeout: 5000 }, async () => {
  const r = rig(), sound = createEffectSound({ output: r.output, assets: ASSETS });
  sound.play('effect/none', 1000, () => true, [3, 4]);
  sound.play('effect/ef_hit2', 1000, () => false, [3, 4]);
  await settled();
  assert.deepEqual([r.loads.length, r.started.length], [0, 0]);
  createEffectSound({ output: r.output }).play('effect/ef_hit2', 1000, () => true, [3, 4]);
  await settled();
  assert.equal(r.started.length, 0);
});

// ---- createCombatAudio ----------------------------------------------------------------------------------------------
const lookAsset = () => ({ valid: true, weaponType: 1 });
const hitCue = t => ({ kind: 'hit', t, entity: 20, damage: 9, facts: { s: 10, t: 20, sk: 'pc', tk: 'mob' } });
const soundCue = (t, entity = 20) => ({ kind: 'sound', t, motionAt: t, entity, file: 'mob.wav', action: 2, frame: 1 });
const audio = (r, positionOf) => createCombatAudio({ output: r.output, lookOf: () => ({ weapon: 1201, job: 6 }), lookAsset, positionOf, random: () => 0,
  diagnose: (metric, count, detail) => r.diagnosed.push([metric, detail]) });
test('createCombatAudio: a hit and an ACT sound take the cell of their own entity', { timeout: 5000 }, async () => {
  const r = rig(), asked = [], a = audio(r, id => { asked.push(id); return { 20: [3, 4], 21: [10, 0] }[id] ?? null; });
  a.onCue(hitCue(1000)); a.onCue(soundCue(1000, 21)); await settled();
  near(r.started[0], FACTOR[5] * .5); near(r.started[1], FACTOR[10] * .5);
  assert.deepEqual(asked, [20, 21], 'each once, when asked');
});
test('createCombatAudio: positionOf that throws or has no cell leaves the cue alive at factor 1', { timeout: 5000 }, async () => {
  for (const positionOf of [THROW, () => null, undefined]) {
    const r = rig(), a = audio(r, positionOf);
    assert.doesNotThrow(() => { a.onCue(hitCue(1000)); a.onCue(soundCue(1000)); });
    await settled();
    assert.deepEqual(r.started, [.5, .5]);
    assert.equal(r.diagnosed.filter(([metric]) => metric === 'combat_audio_position_failed').length, positionOf === THROW ? 2 : 0);
  }
});
test("createCombatAudio: positionOf gets the sound's snapshot, once, and a move during the decode changes nothing", { timeout: 5000 }, async () => {
  const held = deferred(), calls = []; let cell = [3, 4];
  const r = rig({ load: () => held.promise }), a = audio(r, (id, view) => { calls.push([id, view]); return cell; });
  a.onCue(soundCue(1000)); await settled();
  cell = [60, 0]; held.resolve({}); await settled();
  near(r.started[0], FACTOR[5] * .5);
  assert.deepEqual(calls, [[20, SHOT]]);
});

// ---- the real app.js wiring: timeline -> connectCombatCues -> real eye and FX engine -> real output ----------------------
const SELF = 10, MOB = 20;
// closed: the answer of a sight link whose session is gone (rift-core.js CLOSED_VIEW), or any other stand-in answer.
let framing = false; // set while a frame callback (the eye's or the timeline's) runs: the rAF probe
function fakeView(cells) {
  const view = t => {
    view.calls++; if (framing) view.inFrame++; view.times.push(t === view.clock());
    if (view.fail) throw new Error('fixture view');
    return view.closed !== undefined ? view.closed : { selfId: SELF, entities: Object.entries(view.cells).map(([id, [x, y]]) => ({ id: Number(id), x, y })) };
  };
  view.calls = view.inFrame = 0; view.times = []; view.cells = cells; view.clock = () => null; view.closed = undefined;
  return view;
}
function framed(h) { const step = h.step; h.step = ms => { framing = true; try { step(ms); } finally { framing = false; } }; }
const started = (app, match) => app.reports.filter(report => report.started && match(report));
const scene = (t, options = {}, appOptions = {}) => {
  const h = mountFx({ numbers: false, ...options });
  t.after(() => h.cleanup());
  const app = attachOdinApp(h, { look: { weapon: 1201, job: 6 }, lookAsset, ...appOptions });
  return { h, app, fx: report => report.key === app.fxUrl, weapon: report => report.key !== app.fxUrl };
};
async function attack(h, facts) { h.attack(facts); h.step(1); await settled(); h.step(1); await settled(); }

test('app wiring: no sight view yet is the shipped seam, every sound stays at the master', { timeout: 15000 }, async t => {
  const { h, app, fx, weapon } = scene(t);
  await attack(h, { ty: 10 });
  assert.equal(started(app, fx)[0].volume, .4);
  assert.equal(started(app, weapon)[0].volume, .4);
});
test('app wiring: an open eye turns the view into hit, F12 wav and swing gains', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app, fx } = scene(t, { attackSound: true }, { soundView: view });
  view.clock = h.now;
  await attack(h, { ty: 10 });
  near(started(app, fx)[0].volume, FACTOR[5] * .4, 'F12 ef_hit2 follows the target');
  near(started(app, r => r.key === '_hit_sword.wav')[0].volume, FACTOR[5] * .4, 'the hit sound follows the target');
  near(started(app, r => r.key === 'attack_short_sword.wav')[0].volume, FACTOR[0] * .4, 'the own swing is 0 cells');
  assert.ok(view.times.length > 0 && view.times.every(Boolean), 'the view is asked at the page clock');
});
test('app wiring: closing the eye returns the same hit to the master even if the view still answers', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app, weapon } = scene(t, {}, { soundView: view });
  await attack(h, {});
  near(started(app, weapon)[0].volume, FACTOR[5] * .4);
  h.eye.close(); const calls = view.calls;
  h.step(300); await attack(h, {});
  assert.equal(started(app, weapon).at(-1).volume, .4);
  assert.equal(started(app, weapon).length, 2);
  assert.equal(view.calls, calls, 'a closed eye does not ask the view');
});
// #595 review MINOR-3: the eye closing while the three buffers decode. Only the effect wav carries the eye's owner gate; the hit and the swing
// never followed the eye switch (the case above), so they start at the factor of the ask, as SoundManager.js:137-146 does not read again.
test('app wiring: closing the eye during the decode silences the effect wav; the hit and the swing keep the volume of the ask', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app, fx } = scene(t, { attackSound: true }, { soundView: view });
  const begun = () => started(app, () => true);
  h.attack({ ty: 10 }); h.step(1);
  await null; // the one microtask every sound takes its snapshot in; the three decodes are still pending
  assert.deepEqual([view.calls, app.urls.length, begun().length], [3, 3, 0], 'three sounds asked and snapshotted, none decoded yet');
  h.eye.close();
  await settled(); h.step(1); await settled();
  assert.equal(h.eye.isOpen(), false);
  assert.deepEqual(started(app, fx), [], 'F12 ef_hit2 belongs to the eye: closed before its decode, it does not start');
  near(started(app, r => r.key === '_hit_sword.wav')[0].volume, FACTOR[5] * .4, 'the hit keeps the 5 cells of the ask');
  near(started(app, r => r.key === 'attack_short_sword.wav')[0].volume, FACTOR[0] * .4, 'the own swing keeps the 0 cells of the ask');
  assert.equal(begun().length, 2);
  assert.equal(view.calls, 3, 'nothing is read again after the close');
});
for (const [name, patch] of [['throws', v => { v.fail = true; }], ['has no session (CLOSED_VIEW)', v => { v.closed = CLOSED_VIEW; }], ['answers null', v => { v.closed = null; }]]) {
  test(`app wiring: a view that ${name} leaves the page alive at the master`, { timeout: 15000 }, async t => {
    const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
    const { h, app, fx, weapon } = scene(t, {}, { soundView: view });
    patch(view);
    await attack(h, { ty: 10 });
    assert.equal(started(app, fx)[0].volume, .4);
    assert.equal(started(app, weapon)[0].volume, .4);
    assert.equal(h.eye.isOpen(), true);
    assert.equal(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed').length > 0, name === 'throws', 'only a throw is a fault');
  });
}
test('app wiring: without the listener or without the source the factor stays 1', { timeout: 15000 }, async t => {
  for (const cells of [{ [MOB]: [103, 104] }, { [SELF]: [100, 100] }]) {
    const { h, app, fx, weapon } = scene(t, {}, { soundView: fakeView(cells) });
    await attack(h, { ty: 10 });
    assert.equal(started(app, fx)[0].volume, .4);
    assert.equal(started(app, weapon)[0].volume, .4);
    assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), [], 'an entity out of sight is not a fault');
  }
});
test('app wiring: the sound switch and the mute both silence a sound that has cells', { timeout: 15000 }, async t => {
  for (const off of ['soundEnabled', 'muted']) {
    const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
    const { h, app } = scene(t, {}, { soundView: view });
    app.prefs[off] = off === 'muted';
    await attack(h, { ty: 10 });
    assert.deepEqual(started(app, () => true), [], off);
    assert.equal(view.calls, 0, off);
  }
});
test('app wiring: a look resolver that throws is a missing look, not a broken cue', { timeout: 15000 }, async t => {
  const { h, app } = scene(t, {}, { soundView: fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] }), lookAsset: () => { throw new Error('fixture look'); } });
  await attack(h, {});
  assert.deepEqual(started(app, () => true), []);
  assert.ok(app.records.some(([, metric]) => metric === 'combat_audio_look_missing'));
});
test('app wiring: only the own look is known, another player has no weapon sound', { timeout: 15000 }, async t => {
  const { h, app } = scene(t, {}, { soundView: fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] }) });
  await attack(h, { s: 11 });
  assert.deepEqual(started(app, () => true), []);
});
test('app wiring: a followed entity and a fixed ground cell each take one snapshot, the ground cell never asks the entity', { timeout: 15000 }, async t => {
  const data = customData({ 901: [sprite({ wav: 'effect/ef_hit2' })] });
  const view = fakeView({ [SELF]: [0, 0] });
  const { h, app } = scene(t, { data, preheat: [] }, { soundView: view });
  const wavStarts = () => started(app, r => r.key === app.fxUrl);
  assert.equal(h.eye.effect(901, null, h.now(), false, { x: 10, y: 0 }), 1); await settled();
  near(wavStarts()[0].volume, FACTOR[10] * .4, 'ground effect uses its own cell');
  assert.equal(view.calls, 1, 'one snapshot, for the listener');
  h.step(200); view.cells[MOB] = [3, 4];
  assert.equal(h.eye.effect(901, MOB, h.now()), 1); await settled();
  near(wavStarts()[1].volume, FACTOR[5] * .4, 'an entity effect follows the entity');
});

// Review R2 MAJOR-2: a ground cell is [x, y] from the eye (odin-eye-damage placeEffect), the listener comes from the view.
// Self (3, 9), ground (9, 3): hypot(6, 6) = 8.49, 8 cells -> 1 - (7 x 0.99 / 24 + 0.01) = 0.70125; read as (9, 3) it would be 0 cells.
test('app wiring: a ground cell against a listener whose x and y differ takes the distance between them as they are', { timeout: 15000 }, async t => {
  const data = customData({ 901: [sprite({ wav: 'effect/ef_hit2' })] }), view = fakeView({ [SELF]: [3, 9], [MOB]: [9, 3] });
  const { h, app } = scene(t, { data, preheat: [] }, { soundView: view });
  const wavStarts = () => started(app, r => r.key === app.fxUrl);
  assert.equal(h.eye.effect(901, null, h.now(), false, { x: 9, y: 3 }), 1); await settled();
  near(wavStarts()[0].volume, .70125 * .4, 'ground (9, 3) heard from (3, 9)');
  h.step(200);
  assert.equal(h.eye.effect(901, MOB, h.now()), 1); await settled();
  near(wavStarts()[1].volume, .70125 * .4, 'the monster standing on (9, 3)');
});
// Review R2 MAJOR-2: odin-eye.js not loaded (roOdinEye missing, onMount never called) is a closed eye, not a fault.
test('app wiring: a page without the eye plays every sound at the master, asks no view and reports no fault', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app, weapon } = scene(t, {}, { soundView: view, mounted: false });
  await attack(h, {});
  assert.equal(started(app, weapon)[0]?.volume, .4);
  assert.equal(view.calls, 0);
  assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), []);
});
// Review R2 MAJOR-3 (app-look-id-positive): before the bootstrap names the account, Number(null) is 0. Block id 0 never reaches
// lookOf (player-combat-event.mjs:21 takes positive s and t only), so no account id still means no own look and no weapon sound.
test('app wiring: with no account id yet, no attacker id gets the own look', { timeout: 15000 }, async t => {
  for (const accountId of [null, 0]) for (const s of [0, -1, 10]) {
    const { h, app } = scene(t, {}, { soundView: fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] }), accountId });
    await attack(h, { s });
    assert.deepEqual(started(app, () => true), [], `account ${accountId}, attacker ${s}`);
  }
});

test('app wiring: a ground cell with no sight session stays at the master without a fault', { timeout: 15000 }, async t => {
  // A ground cell needs only the listener, so the listener is the one read that sees these answers (CLOSED_VIEW, null, undefined).
  for (const answer of [CLOSED_VIEW, null, undefined]) {
    const data = customData({ 901: [sprite({ wav: 'effect/ef_hit2' })] });
    const { h, app } = scene(t, { data, preheat: [] }, { soundView: () => answer });
    assert.equal(h.eye.effect(901, null, h.now(), false, { x: 10, y: 0 }), 1); await settled();
    assert.equal(started(app, r => r.key === app.fxUrl)[0].volume, .4, String(answer));
    assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), [], String(answer));
  }
});

// ---- spawn and the eye's public effect entry: what a sound gets to know, and which spawns never reach the exit -----------
const wavData = (extra = {}) => customData({ 901: [sprite({ wav: 'effect/ef_hit2', ...extra })] });
function effectBench(t, options = {}) {
  const h = mountFx({ data: wavData(), preheat: [], numbers: false, ...options }), seen = [];
  t.after(() => h.cleanup());
  h.options.playEffect = (wav, when, valid, cell) => seen.push({ wav, when, valid, cell });
  return { h, seen };
}
test('spawn: a followed entity hands over a function and asks for nothing until it is called', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t), asked = [];
  let cell = [1, 1];
  h.options.soundCell = entity => { asked.push(entity); return cell; };
  assert.equal(h.eye.effect(901, MOB), 1);
  assert.deepEqual(asked, [], 'spawn reads no cell');
  cell = [2, 2];
  assert.deepEqual(seen[0].cell(), [2, 2]);
  assert.deepEqual(asked, [MOB]);
});
test('spawn: a ground cell goes through as it is, and an eye mounted without a seam answers null', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t);
  h.eye.effect(901, MOB, h.now(), false, { x: 7, y: 8 });
  assert.deepEqual(seen[0].cell, [7, 8]);
  h.eye.effect(901, MOB);
  assert.equal(seen[1].cell(), null);
});
test('spawn: a held effect (FX-HOOK { position, until }) sounds from its cell, one without a position follows the entity', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t);
  h.options.soundCell = entity => entity === MOB ? [3, 4] : null;
  assert.equal(h.eye.effect(901, MOB, h.now(), false, { position: { x: 7, y: 8 }, until: h.now() + 500 }).count, 1);
  assert.deepEqual(seen[0].cell, [7, 8]);
  assert.equal(h.eye.effect(901, MOB, h.now(), false, { until: h.now() + 500 }).count, 1);
  assert.deepEqual(seen[1].cell(), [3, 4]);
});
// #609 replays a looping row's wav every cycle (RBL EffectManager.js:286-298 re-spam); each replay sounds from the same source as the first.
for (const [name, last, read, wanted] of [['an entity', { persistent: true }, cell => cell(), [3, 4]], ['a ground cell', { position: { x: 7, y: 8 }, persistent: true }, cell => cell, [7, 8]]]) {
  test(`spawn: a looping held effect on ${name} replays its sound from the same source`, { timeout: 15000 }, t => {
    const { h, seen } = effectBench(t, { data: customData({ 906: [sprite({ wav: 'effect/ef_hit2', duration: 100 })] }) });
    h.options.soundCell = entity => entity === MOB ? [3, 4] : null;
    assert.equal(h.eye.effect(906, MOB, h.now(), false, last).count, 1);
    assert.equal(seen.length, 1);
    for (let n = 0; n < 15 && seen.length < 2; n++) h.step(16);
    assert.ok(seen.length >= 2, `replayed: ${seen.length}`);
    for (const row of seen) assert.deepEqual(read(row.cell), wanted);
  });
}
// odin-fx-engine.mjs create is a module entry of its own: a host that gives no soundCell gets sources that answer null, never a throw.
test('spawn: an FX engine made without a soundCell hands over sources that answer null, and a ground cell as it is', { timeout: 15000 }, async () => {
  const seen = [], gpu = typedGl();
  const fx = globalThis.roOdinFxEngine.create({ data: wavData(), now: () => 1000, random: () => .5, requestIdle: () => {}, selfId: () => SELF, cell: 16,
    makeCanvas: () => ({ width: 1, height: 1, getContext: kind => kind === 'webgl2' ? gpu.gl : null }), loadImage: url => image(url),
    project: entity => ({ x: 50, y: 50, held: { entity } }), playEffect: (wav, when, valid, cell) => seen.push(cell) });
  fx.preload(); await settled();
  assert.equal(fx.spawn(901, MOB, 1000), 1);
  assert.equal(fx.spawn(901, MOB, 1000, false, undefined, [7, 8]), 1);
  for (const view of [{ selfId: SELF, entities: [{ id: MOB, x: 3, y: 4 }] }, null, undefined]) assert.equal(seen[0](view), null);
  assert.deepEqual(seen[1], [7, 8]);
  fx.clear();
});
test('spawn: effects that cannot exist reach neither the exit nor a diagnostic', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t);
  assert.equal(h.eye.effect(901, MOB, NaN), 0, 'a tick that is no number');
  assert.equal(h.eye.effect(901, 999), 0, 'an entity that is not there');
  const before = h.diagnoses.length;
  assert.equal(h.eye.effect(987654, MOB, h.now() - 5000), 0, 'too old to even look up');
  assert.equal(h.diagnoses.length, before);
  assert.deepEqual(seen, []);
});
test('spawn: without WebGL there is no effect and no sound', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t, { webgl: false });
  assert.equal(h.eye.effect(901, MOB), 0);
  assert.deepEqual(seen, []);
});
// #609 (RBL EffectManager.js:725-742 plays the wav before the type switch at :791): a row that is not drawn, or whose window is
// already over, still sounds. S17 only adds that such a sound follows its entity like any other.
test('spawn: a row not drawn or already over still sounds, and its sound follows the entity', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t, { data: customData({ 903: [sprite({ type: '2D', wav: 'effect/ef_hit2' })], 904: [sprite({ wav: 'effect/ef_hit2', delayStart: 6000 })], 905: [sprite({ wav: 'effect/ef_hit2', duration: 100 })] }) });
  h.options.soundCell = entity => entity === MOB ? [3, 4] : null;
  for (const [call, why, drawn = 0] of [[() => h.eye.effect(903, MOB), 'K6a: a 2D row draws on any effect, and still sounds', 1], [() => h.eye.effect(904, MOB), 'starts past the five second cap'],
    [() => h.eye.effect(905, MOB, h.now() - 200), 'its 100 ms ended before it was asked']]) {
    const before = seen.length;
    assert.equal(call(), drawn, why);
    assert.equal(seen.length, before + 1, why);
    assert.deepEqual(seen.at(-1).cell(), [3, 4], why);
  }
});
test('eye: a page turned hidden before its event arrives already refuses effects and their sounds', { timeout: 15000 }, t => {
  const { h, seen } = effectBench(t);
  assert.equal(h.eye.effect(901, MOB), 1);
  assert.equal(seen[0].valid(), true);
  h.document.visibilityState = 'hidden';
  assert.equal(seen[0].valid(), false, 'the wav asked for while visible does not start');
  assert.equal(h.eye.effect(901, MOB), 0);
  assert.equal(h.eye.effect(901, null, h.now(), false, { x: 1, y: 1 }), 0, 'a ground effect is not saved by its given position');
  h.document.visibilityState = 'visible';
  assert.equal(seen[0].valid(), true);
});

// ---- no new per-frame work (PLAN §4.1 has no perf gate because of this) --------------------------------------------------
// Review R2 MAJOR-1: the rAF probe. A sound is asked for inside a frame callback (the timeline's dispatch, the FX engine's replay),
// but its one snapshot is taken after that callback has returned.
test('rAF probe: frames with no sound ask nothing; a hit dispatched in the timeline frame asks once per sound, outside the frame', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app } = scene(t, { attackSound: true }, { soundView: view });
  framed(h); view.clock = h.now;
  for (let n = 0; n < 300; n++) h.step(16);
  assert.equal(view.calls, 0, 'open eye, no sound, no view() call');
  await attack(h, { ty: 10 });
  const sounds = app.reports.filter(report => report.started).length;
  assert.equal(sounds, 3, 'F12 ef_hit2, the hit and the swing');
  assert.equal(view.inFrame, 0, 'no view() inside a frame callback');
  assert.equal(view.calls, sounds, 'one snapshot per sound');
  for (let n = 0; n < 300; n++) h.step(16);
  await settled();
  assert.equal(app.reports.filter(report => report.started).length, sounds);
  assert.equal(view.calls, sounds, 'frames after the sound add nothing');
});
test('rAF probe: a looping held effect replays its sound from the eye frame, each replay one snapshot outside the frame', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app } = scene(t, { data: customData({ 906: [sprite({ wav: 'effect/ef_hit2', duration: 100 })] }), preheat: [] }, { soundView: view });
  framed(h);
  let asked = 0; const play = h.options.playEffect;
  h.options.playEffect = (...args) => { asked++; return play(...args); };
  assert.equal(h.eye.effect(906, MOB, h.now(), false, { persistent: true }).count, 1);
  for (let n = 0; n < 40; n++) { h.step(16); await settled(); }
  assert.ok(asked >= 4, `replayed: ${asked}`);
  assert.equal(view.inFrame, 0, 'no view() inside the eye frame');
  assert.equal(view.calls, asked, 'one snapshot per sound asked for');
  near(app.fxStarts().at(-1).volume, FACTOR[5] * .4, 'the replay still follows the monster');
});
// ROBROWSER-MAP rule 4: a closed eye does no work. close() clears the effects and drops st.opened at once (odin-eye.js:723-734),
// the 0.9 s shatter tail keeps frames until finishClose; sounds asked for in that time take no snapshot.
test('closed eye: from close through the 0.9 s tail and after, no view() call, no replayed sound and no frame left', { timeout: 15000 }, async t => {
  const view = fakeView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app, weapon } = scene(t, { data: customData({ 906: [sprite({ wav: 'effect/ef_hit2', duration: 100 })] }), preheat: [] }, { soundView: view });
  app.prefs.damageFloatsEnabled = false; // the log's own damage floats animate in frames of their own; they are not the eye's
  assert.equal(h.eye.effect(906, MOB, h.now(), false, { persistent: true }).count, 1);
  for (let n = 0; n < 12; n++) { h.step(16); await settled(); }
  assert.ok(view.calls > 0, 'the open eye replays and asks');
  h.eye.close();
  const calls = view.calls, replays = app.fxStarts().length, closedAt = h.now();
  let tail = 0;
  while (h.frames.size > 0 && tail < 200) { // the tail's own frames, bounded
    h.step(16); tail++;
    if (tail % 10 === 0) await attack(h, {}); else await settled();
  }
  assert.equal(h.frames.size, 0, 'finishClose left no frame');
  assert.ok(h.now() - closedAt > 900 && tail > 40, `the 0.9 s tail ran its frames: ${tail}`);
  assert.ok(started(app, weapon).length > 0 && started(app, weapon).every(row => row.volume === .4), 'hits during the tail are at the master');
  for (let n = 0; n < 60; n++) h.step(16);
  await attack(h, {});
  assert.equal(h.frames.size, 0, 'no frame after it either');
  assert.equal(view.calls, calls, 'no view() call after close');
  assert.equal(app.fxStarts().length, replays, 'no replayed sound after close');
});
