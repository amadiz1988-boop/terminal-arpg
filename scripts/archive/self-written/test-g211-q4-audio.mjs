// G8L-211 Q4 (decision 11/12): sound follows roBrowserLegacy (RBL, 00018f7). Every expectation here is either the real RBL code run
// from the read-only snapshot (scripts/lib/q4-audio-legacy.mjs) or a number worked by hand from the RBL line named beside it.
//   distance   Audio/SoundManager.js:190-193 playPosition: dist = floor(vec2.dist(source, Session.Entity.position)),
//              vol = max(1 - |(dist - 1) * 0.99 / 24 + 0.01|, 0.1). A closed eye now takes its cells from the state push.
//   cloaking   Renderer/Entity/EntityState.js:460,476 Sound.play: a position is not a volume (SoundManager.js:123-125) -> no distance
//   defaults   Preferences/Audio.js:21,26 BGM.volume 0.5, Sound.volume 0.5
//   map music  DB/DBManager.js:560-566 + :4719-4749, Renderer/MapRenderer.js:596-607, Audio/BGM.js:93-119
// Q4_DIFF_LOG names a file that gets one line per compared pair.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createEffectSound, createSoundOutput, stateSoundView } from '../ops/ro-stack/dashboard/combat-audio.mjs';
import { audioPrefs } from '../ops/ro-stack/dashboard/audio-prefs.mjs';
import { OUTPUT_PATH, RECORD_PATH, SOURCE, bgmFileOf, generate, mapTracks, missingTracks, parseNameTable, readOutput, recordedBgmFiles,
  renderMapBgm, tableDigest, ADDED_RECORD_PATH, withAddedBgm } from './gen-map-bgm-table.mjs';
import { customData, mountFx, realData, settled, sprite } from './lib/odin-fx-fixture.mjs';
import { attachOdinApp } from './lib/odin-fx-app-fixture.mjs';
import { legacyAudioMissing, loadLegacyAudio } from './lib/q4-audio-legacy.mjs';
import { readDashboardTestFile } from './lib/dashboard-asset-version-test.mjs';
import { loadDashboardCore } from './lib/load-dashboard-core.mjs';
import { ITEM_ACTIONS } from '../ops/ro-stack/command-table.mjs';

await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');
await import('../ops/ro-stack/dashboard/odin-eye.js');

const repo = fileURLToPath(new URL('../', import.meta.url));
const product = readOutput(readFileSync(join(repo, OUTPUT_PATH), 'utf8'));
const diffLog = process.env.Q4_DIFF_LOG;
const logPair = line => { if (diffLog) appendFileSync(diffLog, line + '\n'); };
const near = (actual, expected, message) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-9, `${message ?? 'gain'}: ${actual} != ${expected}`);
const legacy = legacyAudioMissing ? null : await loadLegacyAudio();
// The differentials need the snapshot. A machine without it fails them: a skipped differential is not a pass.
const withLegacy = (name, options, run) => test(name, options, async t => { assert.equal(legacyAudioMissing, false, String(legacyAudioMissing)); await run(t); });

// ---- the output as app.js wires it: a sound's cell and the listener's are read from one view --------------------------------
const cellOf = (entity, view) => { const found = view?.entities.find(({ id }) => id === entity); return found ? [found.x, found.y] : null; };
function rig({ volume = .5, snapshot = () => null, stateView } = {}) {
  const started = [], diagnosed = [];
  const ctx = { state: 'running', currentTime: 5, destination: {},
    createGain: () => ({ gain: { value: 0 }, connect() {}, disconnect() {} }),
    createBufferSource: () => { const source = { connect(gain) { source.gain = gain; }, start() { started.push(source.gain.gain.value); } }; return source; } };
  const output = createSoundOutput({ context: () => ctx, now: () => 1000, volume: () => volume, snapshot, stateView,
    listener: view => cellOf(view?.selfId, view), loadBuffer: () => Promise.resolve({}), diagnose: (metric, count, detail) => diagnosed.push([metric, detail]) });
  return { output, started, diagnosed };
}
const SELF = 10, MOB = 20;
let fileSerial = 0;
const nextFile = () => `q4-${++fileSerial}.wav`; // one file per sound: the same-file 100 ms rule is not what is measured here

// ---- distance: the real SoundManager.playPosition against our output, pair by pair ------------------------------------------
const CELLS = [[0, 0], [1, 0], [0, 1], [1, 1], [3, 4], [5, 0], [7, 7.1], [3.5, 4.5], [.5, .5], [10, 0], [24, 0], [24.99, 0], [25, 0], [26, 0], [60, 0],
  [100, 100], [103, 104], [-3, -4], [170, 375], [175, 375], [170, 400], [399, 399], [12.999, 0], [0, 48.5]];
withLegacy('Legacy diff: a closed eye gives every source/listener pair the gain of the real SoundManager.playPosition', { timeout: 60000 }, async () => {
  let pairs = 0;
  for (const listener of CELLS) for (const source of CELLS) {
    const expected = await legacy.gainOf('playPosition', [...listener, 0], [...source, 0]);
    const live = { playerX: listener[0], playerY: listener[1], monsters: [{ id: MOB, x: source[0], y: source[1] }] };
    const r = rig({ volume: legacy.Sound.volume, stateView: () => stateSoundView(live, SELF) });
    r.output.playAt(nextFile(), 1000, view => cellOf(MOB, view)); await settled();
    logPair(`distance\tlistener=${JSON.stringify(listener)}\tsource=${JSON.stringify(source)}\tlegacy=${expected}\tours=${r.started[0]}`);
    near(r.started[0], expected, `listener ${JSON.stringify(listener)} source ${JSON.stringify(source)}`);
    assert.deepEqual(r.diagnosed, []);
    pairs++;
  }
  assert.equal(pairs, CELLS.length ** 2);
  assert.equal(legacy.Sound.volume, .5, 'the real default volume (Preferences/Audio.js:26) is what multiplied every pair');
});
withLegacy('Legacy diff: the same pairs through an open eye (the sight view) match too, and the state is not asked then', { timeout: 60000 }, async () => {
  for (const listener of CELLS.slice(0, 8)) for (const source of CELLS.slice(0, 8)) {
    const expected = await legacy.gainOf('playPosition', [...listener, 0], [...source, 0]);
    let asked = 0;
    const view = { selfId: SELF, entities: [{ id: SELF, x: listener[0], y: listener[1] }, { id: MOB, x: source[0], y: source[1] }] };
    const r = rig({ snapshot: () => view, stateView: () => { asked++; return stateSoundView({ playerX: 0, playerY: 0, monsters: [{ id: MOB, x: 60, y: 0 }] }, SELF); } });
    r.output.playAt(nextFile(), 1000, shot => cellOf(MOB, shot)); await settled();
    logPair(`distance-open\tlistener=${JSON.stringify(listener)}\tsource=${JSON.stringify(source)}\tlegacy=${expected}\tours=${r.started[0]}`);
    near(r.started[0], expected, `listener ${JSON.stringify(listener)} source ${JSON.stringify(source)}`);
    assert.equal(asked, 0, 'a view that answers is the only one read');
  }
});

// ---- stateSoundView: what a closed eye has -----------------------------------------------------------------------------------
test('stateSoundView: the own cell and the listed monsters, in the sight view shape; ids arrive as numbers', () => {
  assert.deepEqual(stateSoundView({ playerX: 170, playerY: 375, monsters: [{ id: '110000123', x: 175, y: 375, hp: 9 }, { id: 110000124, x: 1, y: 2 }] }, 3),
    { selfId: 3, entities: [{ id: 3, x: 170, y: 375 }, { id: 110000123, x: 175, y: 375 }, { id: 110000124, x: 1, y: 2 }] });
});
// Every parameter with nothing, null, undefined, 0, '', false and the prototype keys (M70).
const NOTHINGS = [undefined, null, 0, '', false, NaN];
test('stateSoundView: no state is no view', () => {
  for (const live of NOTHINGS) assert.equal(stateSoundView(live, SELF), null, String(live));
  assert.equal(stateSoundView(), null);
});
test('stateSoundView: a state without a monster list is the own cell alone, whatever stands in for the list', () => {
  for (const monsters of [...NOTHINGS, 'poring', {}, { length: 1, 0: { id: MOB, x: 1, y: 1 } }, Reflect.get(Object.prototype, 'toString'), { __proto__: [{ id: MOB, x: 1, y: 1 }] }]) {
    const view = stateSoundView({ playerX: 5, playerY: 6, monsters }, SELF);
    assert.deepEqual(view, { selfId: SELF, entities: [{ id: SELF, x: 5, y: 6 }] }, JSON.stringify(monsters) ?? typeof monsters);
  }
  assert.deepEqual(stateSoundView({ playerX: 5, playerY: 6 }, SELF).entities.length, 1);
  assert.deepEqual(stateSoundView({ playerX: 5, playerY: 6, constructor: [], toString: [], monsters: [] }, SELF).entities.length, 1, 'prototype keys of the state are not lists');
});
test('closed eye: a cell that is not two finite numbers, an unlisted source or an unknown own id is no coordinate, factor 1, no fault', async () => {
  const cases = [
    ['own x missing', { playerY: 0, monsters: [{ id: MOB, x: 3, y: 4 }] }, SELF, MOB],
    ['own y null', { playerX: 0, playerY: null, monsters: [{ id: MOB, x: 3, y: 4 }] }, SELF, MOB],
    ['own x a string', { playerX: '0', playerY: 0, monsters: [{ id: MOB, x: 3, y: 4 }] }, SELF, MOB],
    ['monster x NaN', { playerX: 0, playerY: 0, monsters: [{ id: MOB, x: NaN, y: 4 }] }, SELF, MOB],
    ['monster y missing', { playerX: 0, playerY: 0, monsters: [{ id: MOB, x: 3 }] }, SELF, MOB],
    ['monster not listed', { playerX: 0, playerY: 0, monsters: [{ id: MOB + 1, x: 3, y: 4 }] }, SELF, MOB],
    ['no monsters at all', { playerX: 0, playerY: 0 }, SELF, MOB],
    ['own id unknown (NaN)', { playerX: 0, playerY: 0, monsters: [{ id: MOB, x: 3, y: 4 }] }, NaN, MOB],
    ['source id is a prototype key', { playerX: 0, playerY: 0, monsters: [{ id: MOB, x: 3, y: 4 }] }, SELF, 'constructor'],
    ['no state', null, SELF, MOB],
  ];
  for (const [name, live, selfId, source] of cases) {
    const r = rig({ stateView: () => stateSoundView(live, selfId) });
    r.output.playAt(nextFile(), 1000, view => cellOf(source, view)); await settled();
    assert.deepEqual([r.started, r.diagnosed], [[.5], []], name);
  }
});
test('closed eye: the own sound is 0 cells (0.96875), a monster with a string id is found, and each sound reads the state of its own moment', async () => {
  const live = { playerX: 100, playerY: 100, monsters: [{ id: String(MOB), x: 103, y: 104 }] };
  const r = rig({ stateView: () => stateSoundView(live, SELF) });
  r.output.playAt(nextFile(), 1000, view => cellOf(SELF, view)); await settled();
  near(r.started[0], .96875 * .5, 'SoundManager.js:192 with dist 0');
  r.output.playAt(nextFile(), 1000, view => cellOf(MOB, view)); await settled();
  near(r.started[1], .825 * .5, '5 cells');
  live.monsters = [{ id: MOB, x: 110, y: 100 }];
  r.output.playAt(nextFile(), 1000, view => cellOf(MOB, view)); await settled();
  near(r.started[2], .61875 * .5, '10 cells after the monster moved');
  r.output.playAt(nextFile(), 1000, null); await settled();
  assert.equal(r.started[3], .5, 'a sound without a position asks nothing');
});
test('createSoundOutput: without a stateView a missing snapshot is still factor 1; a stateView that throws is one diagnostic and factor 1', async () => {
  const plain = rig({});
  plain.output.playAt('a.wav', 1000, [3, 4]); await settled();
  assert.deepEqual([plain.started, plain.diagnosed], [[.5], []]);
  const broken = rig({ stateView: () => { throw new Error('fixture state'); } });
  broken.output.playAt('b.wav', 1000, [3, 4]); await settled();
  assert.deepEqual([broken.started, broken.diagnosed], [[.5], [['combat_audio_position_failed', { file: 'b.wav' }]]]);
});

// ---- the real app.js wiring: timeline -> connectCombatCues -> real eye -> real output ---------------------------------------
const lookAsset = () => ({ valid: true, weaponType: 1 });
const scene = (t, appOptions = {}, fxOptions = {}) => {
  const h = mountFx({ numbers: false, attackSound: true, ...fxOptions });
  t.after(() => h.cleanup());
  const app = attachOdinApp(h, { look: { weapon: 1201, job: 6 }, lookAsset, ...appOptions });
  return { h, app, hit: report => report.key === '_hit_sword.wav', swing: report => report.key === 'attack_short_sword.wav' };
};
const started = (app, match) => app.reports.filter(report => report.started && match(report));
async function attack(h, facts) { h.attack(facts); h.step(1); await settled(); h.step(1); await settled(); }
function countedView(cells) {
  const view = () => { view.calls++; return { selfId: SELF, entities: Object.entries(cells).map(([id, [x, y]]) => ({ id: Number(id), x, y })) }; };
  view.calls = 0;
  return view;
}
const MASTER = .4; // the fixture's 80% sound volume at a 0.5 master
test('app wiring: with the eye closed a hit takes the distance between the state cells, the own swing is 0 cells, and the sight view is not asked', { timeout: 15000 }, async t => {
  const view = countedView({ [SELF]: [0, 0], [MOB]: [60, 0] }), live = { playerX: 100, playerY: 100, monsters: [{ id: MOB, x: 103, y: 104 }] };
  const { h, app, hit, swing } = scene(t, { soundView: view, live });
  h.eye.close(); h.step(1000);
  const calls = view.calls;
  await attack(h, {});
  near(started(app, hit)[0].volume, .825 * MASTER, 'the hit, 5 cells by the state');
  near(started(app, swing)[0].volume, .96875 * MASTER, 'the own swing');
  assert.equal(view.calls, calls, 'a closed eye does not ask the sight view');
  assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), []);
});
test('app wiring: a page whose eye never mounted is a closed eye: state cells, and a monster the state does not list stays at the master', { timeout: 15000 }, async t => {
  const live = { playerX: 100, playerY: 100, monsters: [{ id: MOB, x: 110, y: 100 }] };
  const { h, app, hit } = scene(t, { mounted: false, live });
  await attack(h, {});
  near(started(app, hit)[0].volume, .61875 * MASTER, '10 cells');
  live.monsters = [];
  h.step(300); await attack(h, {});
  assert.equal(started(app, hit)[1].volume, MASTER, 'not listed: no coordinate');
  assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), []);
});
test('app wiring: an open eye reads the sight view and never the state, even for an entity only the state lists', { timeout: 15000 }, async t => {
  const view = countedView({ [SELF]: [100, 100], [MOB]: [103, 104] }), live = { playerX: 100, playerY: 100, monsters: [{ id: MOB, x: 160, y: 100 }, { id: 21, x: 160, y: 100 }] };
  const { h, app, hit } = scene(t, { soundView: view, live });
  await attack(h, {});
  near(started(app, hit)[0].volume, .825 * MASTER, 'the sight cell (5 cells), not the state cell (60 cells)');
  h.step(300); await attack(h, { t: 21 });
  assert.equal(started(app, hit)[1].volume, MASTER, 'out of sight with the eye open is no coordinate, as before');
});
test('app wiring: before any state arrives a closed eye plays at the master without a fault', { timeout: 15000 }, async t => {
  const { h, app, hit, swing } = scene(t, { mounted: false });
  await attack(h, {});
  assert.deepEqual([started(app, hit)[0].volume, started(app, swing)[0].volume], [MASTER, MASTER]);
  assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), []);
});

test('app wiring: an open eye whose sight view answers nothing does not fall back to the state', { timeout: 15000 }, async t => {
  const live = { playerX: 100, playerY: 100, monsters: [{ id: MOB, x: 110, y: 100 }] };
  const { h, app, hit, swing } = scene(t, { soundView: () => null, live });
  await attack(h, {});
  assert.deepEqual([started(app, hit)[0].volume, started(app, swing)[0].volume], [MASTER, MASTER], 'no view with the eye open is no coordinate, as before Q4');
  assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), []);
});
test('app wiring: the own id of a closed eye is the account id as a number, so the own swing finds the own cell whatever type the bootstrap gives', { timeout: 15000 }, async t => {
  for (const accountId of [10, '10', '010', ' 10']) {
    const { h, app, hit, swing } = scene(t, { mounted: false, accountId, live: { playerX: 100, playerY: 100, monsters: [{ id: MOB, x: 103, y: 104 }] } });
    await attack(h, {});
    near(started(app, swing)[0].volume, .96875 * MASTER, 'the own swing, account id ' + typeof accountId);
    near(started(app, hit)[0].volume, .825 * MASTER, 'the hit');
  }
});
test('app wiring: a closed eye before the game is entered (no bootstrap, or one without a character) has no own cell: the master, no fault', { timeout: 15000 }, async t => {
  for (const bootstrap of [null, {}, { character: null }, { character: {} }, { character: { accountId: undefined } }]) {
    const { h, app } = scene(t, { mounted: false, bootstrap, live: { playerX: 100, playerY: 100, monsters: [{ id: MOB, x: 103, y: 104 }] } });
    await attack(h, { sk: 'mob', sc: 1002, s: 30 }); // a monster hits the monster: the hit needs no look
    assert.deepEqual(started(app, () => true).map(report => report.volume), [MASTER], JSON.stringify(bootstrap));
    assert.deepEqual(app.records.filter(([, metric]) => metric === 'combat_audio_position_failed'), [], JSON.stringify(bootstrap));
  }
});
test('createSoundOutput: a snapshot that answers anything but null or undefined is the view; the state is asked only for those two', async () => {
  const state = () => stateSoundView({ playerX: 0, playerY: 0, monsters: [{ id: MOB, x: 3, y: 4 }] }, SELF);
  for (const [answer, asks] of [[null, 1], [undefined, 1], [0, 0], ['', 0], [false, 0], [{ selfId: SELF, entities: [] }, 0]]) {
    let asked = 0;
    const r = rig({ snapshot: () => answer, stateView: () => { asked++; return state(); } });
    r.output.playAt(nextFile(), 1000, view => view?.entities ? cellOf(MOB, view) : null); await settled();
    assert.equal(asked, asks, JSON.stringify(answer) ?? typeof answer);
    near(r.started[0], (asks ? .825 : 1) * .5, JSON.stringify(answer) ?? typeof answer);
  }
});

// ---- cloaking: EntityState.js:460,476 are Sound.play ----------------------------------------------------------------------
const CLOAK = 'effect/assasin_cloaking.wav', CLOAK_URL = realData.assets[`data/wav/${CLOAK}`];
withLegacy('Legacy diff: the cloaking sound has no distance (Sound.play with or without a position); every other state sound and the EffectManager wav keep it', { timeout: 30000 }, async () => {
  const assets = { [`data/wav/${CLOAK}`]: 'cloak.wav', 'data/wav/_stun.wav': 'stun.wav' };
  for (const [listener, source] of [[[0, 0], [3, 4]], [[0, 0], [60, 0]], [[100, 100], [100, 100]], [[5, 5], [30, 5]]]) {
    const view = { selfId: SELF, entities: [{ id: SELF, x: listener[0], y: listener[1] }, { id: MOB, x: source[0], y: source[1] }] };
    const play = async (method, wav) => {
      const r = rig({ volume: legacy.Sound.volume, snapshot: () => view });
      createEffectSound({ output: r.output, assets })[method](wav, 1000, () => true, shot => cellOf(MOB, shot)); await settled();
      return r.started[0];
    };
    const flat = await legacy.gainOf('play', [...listener, 0]), flatWithPosition = await legacy.gainOf('play', [...listener, 0], [...source, 0]);
    const positional = await legacy.gainOf('playPosition', [...listener, 0], [...source, 0]);
    assert.equal(flat, .5); assert.equal(flatWithPosition, .5, 'EntityState.js:476 passes this.position: not a number, so volume 1');
    const ours = { state: await play('playState', CLOAK), stun: await play('playState', '_stun.wav'), effect: await play('play', 'effect/assasin_cloaking') };
    logPair(`cloaking\tlistener=${JSON.stringify(listener)}\tsource=${JSON.stringify(source)}\tlegacyPlay=${flatWithPosition}\tours=${ours.state}\tlegacyPlayPosition=${positional}\toursStun=${ours.stun}\toursEffect=${ours.effect}`);
    near(ours.state, flatWithPosition, 'the state cloaking sound');
    near(ours.stun, positional, 'another state sound');
    near(ours.effect, positional, "EffectManager's wav of the same file");
  }
});
test('createEffectSound.playState: only the exact state file name is flat; an unknown file is silent; the owner gate is passed on', async () => {
  const assets = { [`data/wav/${CLOAK}`]: 'cloak.wav', 'data/wav/_stun.wav': 'stun.wav' }, calls = [];
  const sound = createEffectSound({ output: { playAt: (...args) => calls.push(args) }, assets }), valid = () => true, cell = [3, 4];
  sound.playState(CLOAK, 1000, valid, cell);
  sound.playState('_stun.wav', 1001, valid, cell);
  sound.playState('none.wav', 1002, valid, cell);
  sound.playState(CLOAK, 1003, valid);
  sound.playState('_stun.wav', 1004, valid);
  // M70: file names that are not the state table's string never count as the cloaking sound
  for (const wav of [undefined, null, 0, '', false, 'toString', '__proto__', 'constructor', 'effect/assasin_cloaking', 'EFFECT/ASSASIN_CLOAKING.WAV', ['effect/assasin_cloaking.wav']])
    assert.doesNotThrow(() => sound.playState(wav, 2000, valid, cell), String(wav));
  assert.deepEqual(calls.slice(0, 4), [['cloak.wav', 1000, null, null, valid], ['stun.wav', 1001, cell, null, valid], ['cloak.wav', 1003, null, null, valid], ['stun.wav', 1004, null, null, valid]]);
  // Other spellings of the file (EffectManager's, another case, a boxed string) reach the output with their cell: they are not the state table's string.
  assert.deepEqual(calls.slice(4), [['cloak.wav', 2000, cell, null, valid], ['cloak.wav', 2000, cell, null, valid], ['cloak.wav', 2000, cell, null, valid]]);
});
test('app wiring: the eye plays the cloaking state sound at the master and another state sound by distance', { timeout: 15000 }, async t => {
  const view = countedView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const { h, app } = scene(t, { soundView: view });
  h.eye.sound(CLOAK, MOB, h.now()); await settled(); await settled();
  h.eye.sound('effect/ef_hit2.wav', MOB, h.now()); await settled(); await settled();
  const cloak = started(app, report => report.key === CLOAK_URL), other = started(app, report => report.key === app.fxUrl);
  assert.equal(cloak.length, 1); assert.equal(other.length, 1);
  assert.equal(cloak[0].volume, MASTER, 'EntityState.js:460,476: Sound.play');
  near(other[0].volume, .825 * MASTER, 'EntityState.js playPosition: 5 cells');
});
test("app wiring: an effect's wav keeps its distance even when it is spelled like the state file (only the eye's state outlet is flat)", { timeout: 15000 }, async t => {
  const view = countedView({ [SELF]: [100, 100], [MOB]: [103, 104] });
  const data = customData({ 901: [sprite({ wav: CLOAK })], 902: [sprite({ wav: 'effect/assasin_cloaking' })] });
  const { h, app } = scene(t, { soundView: view }, { data, preheat: [] });
  const cloak = () => started(app, report => report.key === CLOAK_URL);
  assert.equal(h.eye.effect(901, MOB, h.now()), 1); await settled(); await settled();
  near(cloak()[0].volume, .825 * MASTER, 'EffectManager plays its wav with playPosition');
  h.step(300);
  assert.equal(h.eye.effect(902, MOB, h.now()), 1); await settled(); await settled();
  near(cloak()[1].volume, .825 * MASTER, 'as the effect table spells it');
  h.step(300);
  h.eye.sound(CLOAK, MOB, h.now()); await settled(); await settled();
  assert.equal(cloak()[2].volume, MASTER, 'the state outlet');
});

// ---- default volumes ------------------------------------------------------------------------------------------------------
function withStorage(value, run) {
  const hadWindow = Object.hasOwn(globalThis, 'window'), oldWindow = globalThis.window, hadStorage = Object.hasOwn(globalThis, 'localStorage'), oldStorage = globalThis.localStorage;
  globalThis.window = {};
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: key => key === 'ro-audio' ? value : null } });
  try { return run(); } finally {
    if (hadWindow) globalThis.window = oldWindow; else delete globalThis.window;
    if (hadStorage) Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: oldStorage }); else delete globalThis.localStorage;
  }
}
withLegacy('Legacy diff: a first visit has the volumes of the real Preferences/Audio.js (BGM 0.5, Sound 0.5)', { timeout: 5000 }, () => {
  const first = withStorage(null, () => audioPrefs());
  logPair(`defaults\tlegacyBgm=${legacy.Preferences.BGM.volume}\toursMusic=${first.musicVolume / 100}\tlegacySound=${legacy.Preferences.Sound.volume}\toursSound=${first.soundVolume / 100}`);
  assert.equal(first.soundVolume / 100, legacy.Preferences.Sound.volume);
  assert.equal(first.musicVolume / 100, legacy.Preferences.BGM.volume);
  assert.deepEqual([legacy.Preferences.Sound.volume, legacy.Preferences.BGM.volume, legacy.Preferences.Sound.play, legacy.Preferences.BGM.play], [.5, .5, true, true]);
  assert.deepEqual([first.soundEnabled, first.musicEnabled, first.muted, first.masterVolume], [true, true, false, 100]);
});
test('defaults: a stored preference keeps every value it has; only what it lacks is the default', () => {
  const rows = [
    ['{"musicVolume":40,"soundVolume":70}', 40, 70], // a player from before Q4
    ['{"soundVolume":70}', 50, 70], ['{"musicVolume":40}', 40, 50], ['{"musicVolume":0,"soundVolume":0}', 0, 0], ['{"musicVolume":100,"soundVolume":100}', 100, 100],
    ['{}', 50, 50], ['', 50, 50], ['not json', 50, 50], ['{"muted":true}', 50, 50],
  ];
  for (const [stored, music, sound] of rows) {
    const prefs = withStorage(stored, () => audioPrefs());
    assert.deepEqual([prefs.musicVolume, prefs.soundVolume], [music, sound], stored);
  }
  const page = withStorage(null, () => { globalThis.window.roAudio = { get: () => ({ soundVolume: 70 }) }; return audioPrefs(); });
  assert.deepEqual([page.musicVolume, page.soundVolume], [50, 70], "the page's own preference set wins over the default");
});

// ---- map music: the generator against the real loadTable / getMap / onMapComplete / BGM.play --------------------------------
// A table in the client's syntax that takes every branch: comments with LF and CRLF, a repeated map, an empty value, a value
// without .mp3, a value that is a bare file, upper case, spaces, map names with '-' and '@', and a last row with no '#' after it.
const SYNTHETIC = Buffer.from(['//-a header 11:16 2013-04-23', '//map.rsw#bgm\\\\number#', '', 'prontera.rsw#bgm\\\\08.mp3#', 'prt_in.rsw#bgm\\\\08.mp3#\r',
  '//prontera.rsw#bgm\\\\55.mp3#\r', 'geffen.rsw#bgm\\\\13.mp3#', ' payon.rsw # bgm\\\\14.mp3 #', 'geffen.rsw#bgm\\\\99.mp3#', 'niflxmas.rsw#bgm\\\\54#',
  'bare.rsw#77.mp3#', 'upper.rsw#BGM\\\\09.MP3#', 'empty.rsw##', 'geffen_in.rsw#bgm\\\\13.mp3#', 'geffen_in.rsw##', 'new_1-3.rsw#bgm\\\\30.mp3#',
  '1@tower.rsw#bgm\\\\101.mp3#', 'slash.rsw#bgm/21.mp3#', 'last.rsw#bgm\\\\22.mp3#', 'dropped.rsw#bgm\\\\23.mp3'].join('\n'), 'latin1');
const SOURCE_FILE = process.env.RO_MP3NAMETABLE || 'E:/codex-task-data/ro-client-full/extract/raw/data/data/mp3nametable.txt';
// What our table makes a map play, in BGM.play's own terms: the file it loads, or null when play() returns.
const oursPlays = (tracks, map) => Object.hasOwn(tracks, `${map}.rsw`) ? tracks[`${map}.rsw`] === null ? null : `BGM/${tracks[`${map}.rsw`]}` : 'BGM/01.mp3';
const PROBES = ['g8l_hub', 'title', 'no_such_map', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '', 'PRONTERA', 'prontera.rsw', 'dropped'];
function assertSameAsLegacy(bytes, label) {
  const table = legacy.mapTable(bytes), tracks = mapTracks(parseNameTable(bytes));
  const legacyKeys = Object.keys(table).filter(key => table[key].mp3).sort(), ourKeys = Object.keys(tracks).sort();
  assert.deepEqual(ourKeys, legacyKeys, `${label}: the maps with a track`);
  const maps = [...new Set([...Object.keys(table).map(key => key.replace(/\.rsw$/, '')), ...PROBES])];
  for (const map of maps) {
    const [expected] = legacy.bgmOf(table, [map]), actual = oursPlays(tracks, map); // a fresh player per map
    logPair(`map-bgm\t${label}\tmap=${JSON.stringify(map)}\tlegacy=${expected}\tours=${actual}`);
    assert.equal(actual, expected, `${label}: ${map}`);
  }
  return { maps: maps.length, tracks };
}
withLegacy('Legacy diff: a table with every syntax case plays, map by map, what the real loadTable -> getMap -> onMapComplete -> BGM.play loads', { timeout: 30000 }, () => {
  const { tracks } = assertSameAsLegacy(SYNTHETIC, 'synthetic');
  assert.deepEqual(tracks, { '1@tower.rsw': '101.mp3', 'bare.rsw': '77.mp3', 'geffen.rsw': '99.mp3', 'last.rsw': '22.mp3', 'new_1-3.rsw': '30.mp3', 'niflxmas.rsw': null,
    'payon.rsw': '14.mp3', 'prontera.rsw': '08.mp3', 'prt_in.rsw': '08.mp3', 'slash.rsw': '21.mp3', 'upper.rsw': '09.MP3' });
});
withLegacy('Legacy diff: the generated table is the pinned client file read by the real Legacy code (on a machine that has the client file)', { timeout: 60000 }, t => {
  const product = readOutput(readFileSync(join(repo, OUTPUT_PATH), 'utf8'));
  assert.equal(product.source.sha256, SOURCE.sha256);
  if (!existsSync(SOURCE_FILE)) { t.diagnostic(`client file not on this machine (${SOURCE_FILE}): the digest check below is what guards the table here`); return; }
  const bytes = readFileSync(SOURCE_FILE);
  const { maps, tracks } = assertSameAsLegacy(bytes, 'client');
  assert.deepEqual(product.tracks, tracks, 'the tracked output is this table');
  assert.equal(product.source.maps, Object.keys(tracks).length);
  t.diagnostic(`client table: ${maps} maps compared with Legacy`);
});
withLegacy('Legacy diff: a sequence of maps loads the same files in the same order (the same file keeps playing, BGM.js:99)', { timeout: 30000 }, () => {
  const table = legacy.mapTable(SYNTHETIC), tracks = mapTracks(parseNameTable(SYNTHETIC));
  const sequence = ['prontera', 'prt_in', 'geffen', 'niflxmas', 'no_such_map', 'empty', 'prontera', 'prontera', 'bare', 'upper', 'niflxmas', 'bare'];
  let playing = null;
  const ours = sequence.map(map => { const file = oursPlays(tracks, map); if (file === null || file === playing) return null; playing = file; return file; });
  assert.deepEqual(ours, legacy.bgmOf(table, sequence));
  assert.deepEqual(ours, ['BGM/08.mp3', null, 'BGM/99.mp3', null, 'BGM/01.mp3', null, 'BGM/08.mp3', null, 'BGM/77.mp3', 'BGM/09.MP3', null, 'BGM/77.mp3']);
});
test('generator: bgmFileOf is BGM.play\'s own narrowing (BGM.js:94-98)', () => {
  const rows = [['bgm\\\\08.mp3', '08.mp3'], ['BGM\\\\09.MP3', '09.MP3'], ['bgm/21.mp3', '21.mp3'], ['bgm\\\\54', null], ['bgm', null], ['77.mp3', '77.mp3'], ['song', 'song'],
    ['', null], [undefined, null], [null, null], ['xbgmx\\\\a b.mp3', 'b.mp3'], ['bgm\\\\08xmp3', null]];
  for (const [value, expected] of rows) assert.equal(bgmFileOf(value), expected, String(value));
});
test('generator: a key that is not a map name stops the run instead of reaching the table', () => {
  for (const text of ['prontera.rsw#bgm\\\\08.mp3#// tail\ngeffen.rsw#bgm\\\\13.mp3#x', 'prontera.gat#bgm\\\\08.mp3#x', '#bgm\\\\08.mp3#x', 'a b.rsw#bgm\\\\08.mp3#x', '__proto__#bgm\\\\08.mp3#x',
    'a.rsw.bak#bgm\\\\08.mp3#x', 'prontera_rsw#bgm\\\\08.mp3#x', 'prontera.rswx#bgm\\\\08.mp3#x', 'a/b.rsw#bgm\\\\08.mp3#x'])
    assert.throws(() => mapTracks(parseNameTable(Buffer.from(text))), /unexpected map key/, text);
  assert.deepEqual(mapTracks(parseNameTable(Buffer.from('a.rsw#bgm\\\\08.mp3#x'))), { 'a.rsw': '08.mp3' });
  assert.deepEqual(Object.keys(mapTracks([['b.rsw', '02.mp3'], ['a.rsw', '01.mp3'], ['1@c.rsw', '03.mp3'], ['B.rsw', '04.mp3']])), ['1@c.rsw', 'B.rsw', 'a.rsw', 'b.rsw'], 'byte order');
});
test('generator: a track that is not a .mp3 file name stops the run; a row without .mp3 after bgm is BGM.play returning', () => {
  for (const value of ['song', 'toString', '__proto__', 'constructor', '77.mp3x', 'a b.mp3', '../x.mp3', '08.mp3 ', '77xmp3'])
    assert.throws(() => mapTracks([['a.rsw', value]]), /unexpected track/, value);
  assert.deepEqual(mapTracks([['a.rsw', 'bgm\\\\54'], ['b.rsw', '77.mp3'], ['c.rsw', 'BGM\\\\09.MP3'], ['d.rsw', ''], ['e.rsw', undefined], ['f.rsw', null], ['g.rsw', 0], ['h.rsw', false]]),
    { 'a.rsw': null, 'b.rsw': '77.mp3', 'c.rsw': '09.MP3' });
});
const record = assets => ({ assets: assets.map(([relative_path, required = true]) => ({ relative_path, required_for_web_runtime: required })) });
test('generator: the files are the client BGM the asset record requires, keyed by track; anything else is not a BGM file', () => {
  const files = recordedBgmFiles(record([['public/ro/client/bgm/12-streamside.mp3'], ['public/ro/client/bgm/01-title.mp3'], ['public/ro/client/bgm/03.mp3'], ['public/ro/client/bgm/101.mp3'],
    ['public/ro/client/bgm/g108-one-step-closer.mp3'], ['public/ro/client/bgm/prontera.mp3'], ['public/ro/client/bgm/05.mp3', false], ['public/ro/client/bgm/07.wav'],
    ['public/ro/client/sfx/08.mp3'], ['public/ro/client/bgm/sub/09.mp3'], ['public/ro/client/bgm/10-Title.mp3'], [undefined]]));
  assert.deepEqual(files, { '01.mp3': '01-title.mp3', '03.mp3': '03.mp3', '12.mp3': '12-streamside.mp3', '101.mp3': '101.mp3' });
  assert.deepEqual(Object.keys(files), ['01.mp3', '03.mp3', '12.mp3', '101.mp3'], 'by track number');
  assert.throws(() => recordedBgmFiles(record([['public/ro/client/bgm/01-title.mp3'], ['public/ro/client/bgm/01.mp3']])), /two files for BGM 01\.mp3/);
  assert.throws(() => recordedBgmFiles(record([['public/ro/client/bgm/03.mp3']])), /01\.mp3 \(the fallback\) is missing/);
});
test('generator: the town-music record adds NN.mp3 tracks to the first release, once each, sorted by number', () => {
  assert.deepEqual(withAddedBgm({ '01.mp3': '01-title.mp3', '12.mp3': '12-streamside.mp3' }, { files: [{ path: '26.mp3' }, { path: '101.mp3' }, { path: '02.mp3' }] }),
    { '01.mp3': '01-title.mp3', '02.mp3': '02.mp3', '12.mp3': '12-streamside.mp3', '26.mp3': '26.mp3', '101.mp3': '101.mp3' });
  assert.throws(() => withAddedBgm({ '12.mp3': 'x' }, { files: [{ path: '12.mp3' }] }), /doubled/);
  assert.throws(() => withAddedBgm({}, { files: [{ path: '../12.mp3' }] }), /bad/);
  const added = JSON.parse(readFileSync(join(repo, ADDED_RECORD_PATH), 'utf8')), first = recordedBgmFiles(JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8')));
  assert.equal(added.fileCount, added.files.length);
  assert.equal(added.totalBytes, added.files.reduce((sum, file) => sum + file.bytes, 0));
  assert.ok(added.files.every(file => /^\d+\.mp3$/.test(file.path) && /^[0-9a-f]{64}$/.test(file.sha256) && !Object.hasOwn(first, file.path)), 'nothing the first release holds is recorded again');
  const product = readOutput(readFileSync(join(repo, OUTPUT_PATH), 'utf8'));
  for (const town of ['prontera', 'geffen', 'payon', 'morocc', 'izlude']) {
    const track = product.tracks[`${town}.rsw`];
    assert.ok(Object.hasOwn(product.files, track), `${town} plays ${track} from a recorded file, not the 01.mp3 fallback`);
  }
});
test('generator: missing lists each named track without a file once, by number; a null row names nothing', () => {
  const tracks = { 'a.rsw': '08.mp3', 'b.rsw': '101.mp3', 'c.rsw': '09.MP3', 'd.rsw': null, 'e.rsw': '02.mp3', 'f.rsw': '101.mp3', 'g.rsw': '01.mp3' };
  assert.deepEqual(missingTracks(tracks, { '01.mp3': '01-title.mp3', '08.mp3': '08-prontera.mp3' }), ['02.mp3', '09.MP3', '101.mp3']);
  assert.deepEqual(missingTracks(tracks, { '01.mp3': 'x', '08.mp3': 'x', '02.mp3': 'x', '09.MP3': 'x', '101.mp3': 'x', toString: 'x' }), []);
  assert.deepEqual(missingTracks({ 'a.rsw': 'toString', 'b.rsw': 'constructor' }, {}), ['constructor', 'toString'], 'a prototype key is not a file');
  assert.deepEqual(missingTracks({ 'a.rsw': '101.mp3', 'b.rsw': '09.mp3', 'c.rsw': '8.mp3', 'd.rsw': '09.MP3', 'e.rsw': '02.mp3' }, {}), ['02.mp3', '8.mp3', '09.MP3', '09.mp3', '101.mp3'],
    'by number, not by text; the same number by text');
});
test('generator: the files of the record come out by track number, and a name with anything after .mp3 is not one', () => {
  const files = recordedBgmFiles(record([['public/ro/client/bgm/101.mp3'], ['public/ro/client/bgm/12.mp3'], ['public/ro/client/bgm/01-title.mp3'], ['public/ro/client/bgm/8.mp3'],
    ['public/ro/client/bgm/03.mp3.bak'], ['public/ro/client/bgm/04.mp3x'], ['public/ro/client/bgm/05xmp3']]));
  assert.deepEqual(Object.keys(files), ['01.mp3', '8.mp3', '12.mp3', '101.mp3']);
});
test('generator: the tracked output is in step with the asset record and with its own digest', () => {
  const result = generate({ mode: '--check' });
  assert.equal(result.verified, 'digest');
  const product = readOutput(readFileSync(join(repo, OUTPUT_PATH), 'utf8'));
  assert.deepEqual([result.maps, result.files, result.missing], [Object.keys(product.tracks).length, Object.keys(product.files).length, product.missing.length]);
  assert.equal(product.files['01.mp3'], '01-title.mp3');
  assert.ok(product.missing.length > 0 && product.missing.every(track => !Object.hasOwn(product.files, track)));
  assert.deepEqual(readOutput(renderMapBgm({ sourceSha256: SOURCE.sha256, pairs: Array.from({ length: product.source.pairs }), files: product.files, tracks: product.tracks })), product,
    'rendering the same table again gives the same output');
});

test('generator: the shipped script publishes a deeply frozen table and preserves script-like metadata literally', () => {
  const scope = vm.createContext({});
  const text = renderMapBgm({ sourceSha256: '</script>', pairs: [], files: { '01.mp3': '01.mp3' }, tracks: { 'a.rsw': null, 'b.rsw': '01.mp3' } });
  vm.runInContext(text, scope);
  assert.equal(scope.roMapBgm.source.sha256, '</script>');
  assert.equal(text.includes('</script>'), false, 'safe if a consumer embeds the generated script');
  const walk = value => {
    if (value !== null && typeof value === 'object') {
      assert.equal(Object.isFrozen(value), true, 'each published object/array is immutable');
      for (const child of Object.values(value)) walk(child);
    }
  };
  walk(scope.roMapBgm);
  assert.equal(scope.roMapBgm.tracks['a.rsw'], null);
  assert.equal(scope.roMapBgm.tracks['b.rsw'], '01.mp3');
});

// generate() on a copy of the two files it reads, so the tree is never touched. SYNTHETIC with its own sha256 is the source here: the
// whole write and check path runs on every machine, not only where the client file is.
const SYNTHETIC_PIN = createHash('sha256').update(SYNTHETIC).digest('hex');
function sandbox(t, { withOutput = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'q4-map-bgm-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(dirname(join(root, RECORD_PATH)), { recursive: true }); cpSync(join(repo, RECORD_PATH), join(root, RECORD_PATH));
  writeFileSync(join(root, ADDED_RECORD_PATH), '{"files":[]}\n'); // the town-music record has its own test below; here only the first release files count
  mkdirSync(dirname(join(root, OUTPUT_PATH)), { recursive: true });
  const source = join(root, 'mp3nametable.txt'), output = join(root, OUTPUT_PATH);
  writeFileSync(source, SYNTHETIC);
  const run = (mode, extra = {}) => generate({ mode, repository: root, source, pin: SYNTHETIC_PIN, ...extra });
  if (withOutput) run('--write');
  const edit = (file, change) => { const path = join(root, file), before = readFileSync(path, 'utf8'); writeFileSync(path, change(before)); assert.notEqual(readFileSync(path, 'utf8'), before, 'the fixture edit applied'); };
  return { root, source, output, run, edit, read: () => readFileSync(output, 'utf8') };
}
test('generate: --write makes the output from the source and the record, --check then passes with and without the source', t => {
  const s = sandbox(t, { withOutput: false });
  assert.equal(existsSync(s.output), false);
  assert.deepEqual(s.run('--write'), { mode: '--write', verified: 'source', maps: 11, files: 19, missing: 5 });
  const data = readOutput(s.read());
  assert.deepEqual(data.source, { path: 'data/mp3nametable.txt', sha256: SYNTHETIC_PIN, pairs: 15, maps: 11 });
  assert.deepEqual(data.missing, ['09.MP3', '21.mp3', '77.mp3', '99.mp3', '101.mp3']);
  assert.equal(JSON.stringify(Object.keys(data.tracks)), JSON.stringify(Object.keys(data.tracks).toSorted()), 'maps in byte order, so the output does not depend on the row order');
  assert.deepEqual(s.run('--check'), { mode: '--check', verified: 'source', maps: 11, files: 19, missing: 5 });
  assert.deepEqual(s.run('--check', { source: null }), { mode: '--check', verified: 'digest', maps: 11, files: 19, missing: 5 });
  assert.deepEqual(s.run(undefined, { source: null }).mode, '--check', 'the default mode only reads');
});
test('generate: --write replaces an output that differs, and --check with the source refuses one', t => {
  const s = sandbox(t), original = s.read();
  s.edit(OUTPUT_PATH, text => text.replace('// tracks:', '//  tracks:'));
  assert.throws(() => s.run('--check'), /is out of date/);
  s.run('--write');
  assert.equal(s.read(), original);
  s.edit(OUTPUT_PATH, text => text.replaceAll('\n', '\r\n'));
  assert.doesNotThrow(() => s.run('--check'), 'a checkout with CRLF line ends is the same output');
  rmSync(s.output);
  assert.throws(() => s.run('--check'), /is out of date/);
  assert.throws(() => s.run('--check', { source: null }), /is missing/);
});
const stale = [
  ['a track edited by hand', OUTPUT_PATH, text => text.replace('"prontera.rsw": "08.mp3"', '"prontera.rsw": "55.mp3"'), /edited by hand/],
  ['a map added by hand', OUTPUT_PATH, text => text.replace('"prontera.rsw": "08.mp3"', '"prontera.rsw": "08.mp3",\n  "g8l_hub.rsw": "08.mp3"'), /edited by hand/],
  ['a missing entry removed by hand', OUTPUT_PATH, text => text.replace('  "21.mp3",\n', ''), /edited by hand/],
  ['a file name edited by hand', OUTPUT_PATH, text => text.replace('"08.mp3": "08-prontera.mp3"', '"08.mp3": "prontera.mp3"'), /edited by hand/],
  ['another source pin', OUTPUT_PATH, text => text.replace(SYNTHETIC_PIN, 'f'.repeat(64)), /not made from the pinned source/],
  ['no source pin', OUTPUT_PATH, text => text.replace(/ "source": \{[^}]+\},\n/, ''), /not made from the pinned source/],
  ['another schema', OUTPUT_PATH, text => text.replace('"schema": 1', '"schema": 2'), /has no table/],
  ['no table in the file', OUTPUT_PATH, () => '// empty\n', /has no table/],
  ['a record that gained a BGM file', RECORD_PATH, text => text.replace('"relative_path": "public/ro/client/bgm/03.mp3"', '"relative_path": "public/ro/client/bgm/02.mp3"'), /does not match the BGM files/],
];
for (const [name, file, change, message] of stale) {
  test(`generate: --check without the source refuses ${String(name)}`, t => {
    const s = sandbox(t);
    s.edit(file, change);
    assert.throws(() => s.run('--check', { source: null }), message);
  });
}
test('generate: a changed file list or missing list is refused even when the digest was recomputed with it', t => {
  const forge = change => {
    const s = sandbox(t), data = readOutput(s.read());
    change(data);
    data.digest = tableDigest(data);
    writeFileSync(s.output, `globalThis.roMapBgm = ${JSON.stringify(data)};\n`);
    return () => s.run('--check', { source: null });
  };
  assert.throws(forge(data => { data.files['02.mp3'] = '02.mp3'; }), /does not match the BGM files of the asset record/);
  assert.throws(forge(data => { data.missing = data.missing.slice(1); }), /wrong missing list/);
  assert.doesNotThrow(forge(() => {}), 'the forged file itself is readable: the two refusals above are the checks');
});
test('generate: an unknown mode, --write without the source and a source that is not the pinned file are refused, and nothing is written', t => {
  const s = sandbox(t), original = s.read();
  for (const mode of ['--verify', '', null, 0, false, 'check', 'toString', '__proto__', 'constructor']) assert.throws(() => s.run(mode), /Expected --write or --check/, String(mode));
  for (const source of [null, undefined, '', 0, false]) assert.throws(() => s.run('--write', { source }), /--write needs --source/, String(source));
  for (const mode of ['--write', '--check']) for (const pin of [SOURCE.sha256, '', null, 0, false, 'toString'])
    assert.throws(() => s.run(mode, { pin }), /is not the pinned/, `${mode} ${pin}`);
  assert.equal(s.read(), original);
  assert.throws(() => s.run('--check', { source: join(s.root, 'absent.txt') }), /ENOENT/);
});
// The command line itself, in a child that carries this process's loader arguments (so a mutant of the generator reaches it too).
function cli(root, args, env = {}) {
  const loader = process.execArgv.flatMap((arg, index, all) => arg === '--import' ? [arg, all[index + 1]] : arg.startsWith('--import=') ? [arg] : []);
  const childEnv = { ...process.env, ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  if (!Object.hasOwn(env, 'RO_MP3NAMETABLE')) delete childEnv.RO_MP3NAMETABLE;
  const child = spawnSync(process.execPath, [...loader, join(repo, 'scripts/gen-map-bgm-table.mjs'), ...args], { encoding: 'utf8', env: childEnv, windowsHide: true, timeout: 30000, cwd: root });
  return { rc: child.status, out: child.stdout + child.stderr };
}
test('generator CLI: the tree passes --check, which is also the default; --root and --source name another tree and the client file', { timeout: 60000 }, t => {
  for (const args of [['--check'], []]) {
    const result = cli(repo, args);
    assert.equal(result.rc, 0, result.out);
    assert.deepEqual(JSON.parse(result.out), { mode: '--check', verified: 'digest', maps: Object.keys(product.tracks).length, files: Object.keys(product.files).length, missing: product.missing.length });
  }
  const s = sandbox(t); // made from SYNTHETIC: the command line pins the client file, so this tree is not its output
  const other = cli(repo, ['--check', '--root', s.root]);
  assert.equal(other.rc, 1); assert.match(other.out, /was not made from the pinned source/);
  for (const args of [['--check', '--source', s.source, '--root', s.root], ['--write', '--source', s.source, '--root', s.root]]) {
    const refused = cli(repo, args);
    assert.equal(refused.rc, 1); assert.match(refused.out, /is not the pinned b2e6ba79/);
  }
  const byEnv = cli(repo, ['--check', '--root', s.root], { RO_MP3NAMETABLE: s.source });
  assert.equal(byEnv.rc, 1); assert.match(byEnv.out, /is not the pinned b2e6ba79/, 'RO_MP3NAMETABLE is the source when --source is not given');
  const noSource = cli(repo, ['--write', '--root', s.root]);
  assert.equal(noSource.rc, 1); assert.match(noSource.out, /--write needs --source/);
});
test('generator CLI: importing the generator runs nothing, whatever the arguments of the process that imports it', { timeout: 60000 }, () => {
  const loader = process.execArgv.flatMap((arg, index, all) => arg === '--import' ? [arg, all[index + 1]] : arg.startsWith('--import=') ? [arg] : []);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; delete env.RO_MP3NAMETABLE;
  const url = new URL('./gen-map-bgm-table.mjs', import.meta.url).href;
  const child = spawnSync(process.execPath, [...loader, '--input-type=module', '-e', `const m = await import(${JSON.stringify(url)}); console.log(typeof m.generate);`, '--', '--verify'],
    { encoding: 'utf8', env, windowsHide: true, timeout: 30000 });
  assert.deepEqual([child.status, child.stdout.trim(), child.stderr.trim()], [0, 'function', '']);
});
test('generator CLI: an argument it does not know, a second mode, and --root or --source without a value print the usage and fail', { timeout: 60000 }, () => {
  for (const args of [['--verify'], ['--check', '--write'], ['--write', '--check'], ['--check', '--root'], ['--check', '--source'], ['check'], ['--check', 'extra']]) {
    const result = cli(repo, args);
    assert.equal(result.rc, 1, args.join(' '));
    assert.match(result.out, /^Usage: gen-map-bgm-table\.mjs \[--check\|--write\] \[--source <mp3nametable\.txt>\] \[--root <repository>\]\s*$/, args.join(' '));
  }
});
test('generator CLI: with the client file, --check --source rebuilds every byte of the tracked output (on a machine that has the client file)', { timeout: 60000 }, t => {
  if (!existsSync(SOURCE_FILE)) { t.diagnostic(`client file not on this machine (${SOURCE_FILE})`); return; }
  const result = cli(repo, ['--check', '--source', SOURCE_FILE]);
  assert.equal(result.rc, 0, result.out);
  assert.equal(JSON.parse(result.out).verified, 'source');
});

// ---- the item double-click makes no sound (RBL has no Sound.play for equip, unequip, use or card) --------------------------------
// The real app.js dblclick handler, in the vm harness of scripts/test-item-action-optimistic.mjs taken from that file's own text (so
// the two cannot drift apart), with playCombatSound turned from a no-op into a recorder. Before Q4 equip and unequip played an
// equip sound and a potion its drink sound at this very line, before the command left.
function itemHarness(appText, soundLog) {
  const text = readDashboardTestFile(new URL('../scripts/test-item-action-optimistic.mjs', import.meta.url), 'utf8');
  const from = text.indexOf("const root = new URL('../', import.meta.url);"), tail = '  return { run };\n}', end = text.indexOf(tail);
  assert.ok(from > 0 && end > from, 'the optimistic-action harness is where this test expects it');
  const swaps = [["new URL('../', import.meta.url)", 'rootUrl'], ['playCombatSound = () => {}', 'playCombatSound = (...asked) => __sounds.push(asked[0])'],
    ['vm.createContext({ GhostIslandItemActions', 'vm.createContext({ __sounds: soundLog, GhostIslandItemActions'],
    ["name: '紅色藥水'", "name: item.displayName ?? '紅色藥水', category: before.category"], [tail, '  return { run, context };\n}']];
  let body = text.slice(from, end + tail.length);
  for (const [a, b] of swaps) { assert.equal(body.split(a).length, 2, `harness anchor: ${a}`); body = body.replace(a, () => b); }
  const make = new Function('assert', 'vm', 'loadDashboardCore', 'ITEM_ACTIONS', 'readFileSync', 'rootUrl', 'soundLog', `${body}\nreturn createHarness;`);
  return make(assert, vm, loadDashboardCore, ITEM_ACTIONS, readDashboardTestFile, new URL('../', import.meta.url), soundLog)(appText, { seed: 7 });
}
test('item double-click: equip, unequip, use (a potion and anything else) and card ask for no sound', { timeout: 60000 }, async () => {
  const appText = readFileSync(join(repo, 'ops', 'ro-stack', 'dashboard', 'app.js'), 'utf8');
  const sounds = [];
  const settle = (promise, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} did not settle`)), 20000).unref())]);
  const cases = [
    ['equip', { action: 'equip', item: { amount: 1 } }], ['unequip', { action: 'unequip', item: { amount: 1, equipped: true } }],
    ['use a potion', { action: 'use', item: { amount: 5, displayName: '紅色藥水' } }], ['use a potion by its English name', { action: 'use', item: { amount: 5, displayName: 'Red Potion' } }],
    ['use something that is not one', { action: 'use', item: { amount: 5, displayName: '蒼蠅翅膀' } }],
    ['card picked from the bag (opens the dialog)', { action: 'card', item: { amount: 1 }, opens: true }],
    ['card inserted into a piece of equipment', { action: 'equip', item: { amount: 1 }, card: true }],
  ];
  for (const [name, { card, opens, ...request }] of cases) {
    sounds.length = 0;
    const h = itemHarness(appText, sounds);
    let opened = 0, dialogReads = 0;
    h.context.openCardMergeDialog = () => { opened++; };
    if (card) {
      const side = (itemKey, itemId) => ({ itemId, binId: null, itemKey, inventoryIndex: null });
      h.context.selectedCardIdentity = () => ({ itemKey: 'card1', binId: null, inventoryIndex: null });
      h.context.cardPickerCurrent = () => true; h.context.closeCardMergeDialog = () => {};
      h.context.$ = selector => selector === '#cardMergeDialog' && ++dialogReads
        ? { cardIntent: { source: side('card1', 4001), target: side('k1', 1201), targetSeen: { refine: 0, cardIds: [], inventoryGeneration: 1 }, frozen: {} } } : { textContent: '' };
    }
    const result = await settle(h.run(request), name);
    assert.deepEqual(sounds, [], `${name}: no sound asked`);
    assert.equal(opened, opens ? 1 : 0, `${name}: the card dialog`);
    assert.equal(dialogReads, card ? 1 : 0, `${name}: the card path was (not) taken`);
    assert.ok(opens || result.calls.length === 1, `${name}: the command still goes out (${result.calls.length} calls)`);
    logPair(`item-dblclick\t${name}\tsounds=${sounds.length}\tcalls=${result.calls.length}`);
  }
});
