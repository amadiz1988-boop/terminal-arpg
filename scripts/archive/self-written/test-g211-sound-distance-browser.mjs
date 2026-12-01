/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f and roOdinEye are globals */
// G8L-211 S17 in real Chromium: the product app.js wiring (connectCombatCues, combatSoundBuffer, the eye mount's playEffect and
// soundCell lines), the real eye and FX engine, real combat-audio on a real AudioContext with real decodeAudioData. Only the sight
// session is a stand-in: a view() answering two cells, as S11-A's session.view(t) will. Every wait is a condition with an upper bound.
// Expected gains are worked by hand from RBL SoundManager.js:191-192 with the master at 0.5:
//   0 cells 0.96875 -> 0.484375   5 cells 0.825 -> 0.4125   25 cells 0.1 -> 0.05   no coordinate -> 0.5
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { chromium } from 'playwright';
import { WEAPON_HIT_SOUNDS } from '../ops/ro-stack/dashboard/combat-sound-tables.mjs';
import { closeSharedBrowser, mob, openSightPage } from './lib/odin-sight-browser.mjs';
import { pushCombat } from './lib/odin-sight-view-scenarios.mjs';

const DASHBOARD = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const ORIGIN = 'http://s17-audio.test';
const SCRIPTS = ['odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs', 'odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-eye.js'];
const WAIT = { timeout: 30000 };
const SELF = 10, MOB = 20;

const app = readFileSync(new URL('app.js', DASHBOARD), 'utf8');
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
const mountLine = pattern => { const found = app.match(pattern); assert.ok(found, String(pattern)); return found[0]; };
// The page's own composition, with its host (preferences, asset read, bootstrap) given values and the timeline a one-subscriber stand-in.
const pageScript = `
  const officialCombatSoundRoot = '/ro/client/sfx/official';
  let combatAudioContext = null, combatCueSinks = null, odinDamageView = null, minimapLive = null; // minimapLive: no state push in this composition (Q4: a closed eye reads its cells)
  const audioPrefs = { soundEnabled: true, muted: false, soundVolume: 50, damageFloatsEnabled: false };
  const masterGain = () => 1;
  const gameEntryBootstrap = { character: { accountId: ${SELF} } }, lastState = { character: { look: { weapon: 1201, job: 6, sex: 1, shield: 0 } } };
  window.roAssetResolver = { lookAsset: () => ({ valid: true, weaponType: 1 }) };
  const $ = selector => document.querySelector(selector);
  function wavBytes() { // 50 ms of silence, 8 kHz mono 8 bit PCM
    const samples = 400, bytes = new Uint8Array(44 + samples).fill(128), view = new DataView(bytes.buffer);
    const text = (at, value) => [...value].forEach((c, n) => { bytes[at + n] = c.charCodeAt(0); });
    text(0, 'RIFF'); view.setUint32(4, 36 + samples, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); text(36, 'data'); view.setUint32(40, samples, true);
    return bytes;
  }
  // Fixture host: a file named in f.brokenFiles answers bytes that real decodeAudioData refuses; f.hold keeps the read pending.
  const readClassicAsset = async url => {
    f.reads++;
    await f.hold;
    return new Blob([f.brokenFiles.some(name => url.includes(name)) ? new Uint8Array(8) : wavBytes()]);
  };
  ${extract('reportCombatSound')}
  ${extract('combatSoundBuffer')}
  ${extract('connectCombatCues')}
  ${extract('presentCombatCue')}
  ${extract('playCombatSound')}
  // The interface sound host: one key, its decoded buffer ready, as prepareCombatAudio leaves it.
  const combatSounds = { flyWing: {} }, combatAudioBuffers = new Map();
  const prepareCombatAudio = async key => {
    combatAudioBuffers.set(key, await combatAudioContext.decodeAudioData(wavBytes().buffer));
    return {};
  };
  globalThis.playInterfaceSound = () => playCombatSound('flyWing', 0, '', 0, .72);
  const mountOptions = {
    ${mountLine(/^\s*onMount: .*$/m)}
    ${mountLine(/^\s*playEffect: .*$/m)}
    ${mountLine(/^\s*soundCell: .*$/m)}
  };
  globalThis.f = { hold: null, reads: 0, refused: 0, brokenFiles: [], gains: [], reports: [], diagnoses: [], cells: { [${SELF}]: [100, 100], [${MOB}]: [103, 104] }, viewCalls: 0, viewFails: false, viewNull: false,
    framing: 0, viewInFrame: 0, frames: 0,
    setContext(ctx) { combatAudioContext = ctx; },
    context: () => combatAudioContext };
  globalThis.playerWebObservability = { record: (...args) => f.diagnoses.push(args) };
  // The rAF probe: every frame callback on the page (the eye's, the bench's) runs with f.framing set.
  const realFrame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => realFrame(t => { f.framing++; f.frames++; try { callback(t); } finally { f.framing--; } });
  document.addEventListener('ro-combat-sound', event => { if (event.detail.started) f.reports.push(event.detail); });
  globalThis.startPage = async () => {
    const [audio, profile, damage] = await Promise.all(['/combat-audio.mjs', '/combat-act-profile.mjs', '/damage-fx-view.mjs'].map(url => import(url)));
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; };
    const loadImage = () => { const c = makeCanvas(16, 16); c.getContext('2d').fillRect(0, 0, 16, 16); return c; };
    f.eye = roOdinEye.mount({ document, window: document.querySelector('.combat-window'), log: document.querySelector('#log'), button: document.querySelector('#toggle'), storage: null,
      requestAnimationFrame: fn => requestAnimationFrame(fn), cancelAnimationFrame: id => cancelAnimationFrame(id), now: () => performance.now(), selfId: () => ${SELF}, makeCanvas,
      live: () => ({ map: 'prt_fild08', playerX: 100, playerY: 100, monsters: [{ id: ${MOB}, classId: 1002, x: 101, y: 101 }], players: [] }),
      fx: { loadImage }, ...mountOptions });
    const view = () => {
      f.viewCalls++; if (f.framing) f.viewInFrame++;
      if (f.viewFails) throw new Error('fixture view');
      return f.viewNull ? null : { selfId: ${SELF}, entities: Object.entries(f.cells).map(([id, [x, y]]) => ({ id: Number(id), x, y })) };
    };
    connectCombatCues({ subscribe(fn) { f.emit = fn; } }, audio, profile, damage, view);
    f.nextT = () => { f.lastT = Math.max(performance.now(), (f.lastT ?? 0) + 150); return f.lastT; }; // past the 100 ms same-file gate, no clock wait
    f.swing = () => { const t = f.nextT(); f.emit({ kind: 'sound', t, motionAt: t, entity: ${SELF}, file: 'atk', action: 5, frame: 0, facts: { s: ${SELF}, t: ${MOB}, sk: 'pc', tk: 'mob' } }); };
    f.mobSound = () => { const t = f.nextT(); f.emit({ kind: 'sound', t, motionAt: t, entity: ${MOB}, file: 'poring_attack.wav', action: 2, frame: 1 }); };
    f.hit = () => { const t = f.nextT(); f.emit({ kind: 'hit', t, entity: ${MOB}, damage: 9, facts: { s: ${SELF}, t: ${MOB}, sk: 'pc', tk: 'mob', ty: 0 } }); };
    f.effect = () => f.eye.effect(1, ${MOB}, f.nextT(), false);
    return true;
  };
`;

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // S17_CPU_THROTTLE: the load rerun of a timing test (CDP CPU slowdown, no busy loop on the shared machine).
  if (process.env.S17_CPU_THROTTLE) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.S17_CPU_THROTTLE) });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><section class="combat-window" style="position:relative"><button id="toggle"></button><div id="log" style="width:390px;height:410px"></div><div id="damageFloatLayer"></div></section>' });
    try { return route.fulfill({ contentType: 'text/javascript', body: readFileSync(new URL(`.${path}`, DASHBOARD)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`${ORIGIN}/`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const name of SCRIPTS) await page.addScriptTag({ content: readFileSync(new URL(name, DASHBOARD), 'utf8') });
  await page.addScriptTag({ content: pageScript });
  await page.evaluate(() => startPage());
  // Real gain nodes: the number read back is what the audio graph holds, not what the exit reported.
  await page.evaluate(async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const createGain = ctx.createGain.bind(ctx);
    ctx.createGain = () => { const node = createGain(); f.gains.push(node); return node; };
    const decode = ctx.decodeAudioData.bind(ctx);
    ctx.decodeAudioData = bytes => decode(bytes).catch(error => { f.refused++; throw error; });
    f.setContext(ctx);
  });
  await page.waitForFunction(() => f.context().state === 'running', null, WAIT);
  return { page, errors };
}
const openEye = async page => {
  await page.evaluate(() => f.eye.open(false));
  await page.waitForFunction(() => f.eye.isOpen() && f.eye.fxStats().enabled, null, WAIT);
};
const closeEye = async page => {
  await page.evaluate(() => f.eye.close());
  await page.waitForFunction(() => !f.eye.isOpen(), null, WAIT);
};
// The bench asks for sounds and waits until n have started; returns the last one's gain as the graph holds it and as reported.
async function played(page, call, count = 1) {
  const before = await page.evaluate(() => f.reports.length);
  await page.evaluate(call);
  await page.waitForFunction(n => f.reports.length >= n, before + count, WAIT);
  return page.evaluate(() => ({ graph: f.gains.at(-1).gain.value, report: f.reports.at(-1).volume, key: f.reports.at(-1).key }));
}
function assertGain(actual, expected, message) {
  assert.ok(Math.abs(actual.report - expected) < 1e-9, `${message} reported ${actual.report} != ${expected}`);
  assert.ok(Math.abs(actual.graph - expected) < 1e-6, `${message} graph ${actual.graph} != ${expected}`);
}
const withPage = (name, run) => void test(name, { timeout: 120000 }, async () => {
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const { page, errors } = await openPage(browser);
    await run(page);
    assert.deepEqual(errors, [], 'no page error');
  } finally { await browser.close(); }
});

withPage('S17 open eye: a swing and a monster sound take the gain of the formula', async page => {
  await openEye(page);
  const swing = await played(page, () => f.swing());
  assert.equal(swing.key, 'attack_short_sword.wav');
  assertGain(swing, .484375, 'own swing at 0 cells');
  assertGain(await played(page, () => f.mobSound()), .4125, 'a monster 5 cells away');
  assertGain(await played(page, () => f.hit()), .4125, 'a hit on it');
});

withPage('S17 closed eye: the same sounds return to the master though the view still answers', async page => {
  await openEye(page);
  assertGain(await played(page, () => f.mobSound()), .4125, 'open');
  await closeEye(page);
  const calls = await page.evaluate(() => f.viewCalls);
  assertGain(await played(page, () => f.mobSound()), .5, 'closed');
  assertGain(await played(page, () => f.swing()), .5, 'closed swing');
  assert.equal(await page.evaluate(() => f.viewCalls), calls, 'a closed eye does not ask the view');
  await openEye(page);
  assertGain(await played(page, () => f.mobSound()), .4125, 'reopened');
});

withPage('S17 skill wav: ef_hit2 with a cell falls with distance', async page => {
  await openEye(page);
  const near = await played(page, () => f.effect());
  assert.match(near.key, /^\/ro\/client\/fx\/wav\//);
  assertGain(near, .4125, 'ef_hit2 at 5 cells');
  await page.evaluate(id => { f.cells[id] = [100, 125]; }, MOB);
  const far = await played(page, () => f.effect());
  assert.equal(far.key, near.key);
  assertGain(far, .05, 'ef_hit2 at 25 cells');
  assert.ok(far.report < near.report);
});

// RBL SoundManager.js:190-193 computes the volume once, when playPosition is called, and decodes with it (:137-146).
withPage('S17 decode: the one snapshot is taken when the sound is asked for; a move during the decode changes nothing', async page => {
  await openEye(page);
  await page.evaluate(() => { f.hold = new Promise(resolve => { f.release = resolve; }); f.cells[20] = [100, 125]; f.mobSound(); });
  await page.waitForFunction(() => f.reads === 1 && f.viewCalls === 1, null, WAIT);
  assert.equal(await page.evaluate(() => f.reports.length), 0, 'nothing started during the decode');
  await page.evaluate(() => { f.cells[20] = [103, 104]; f.release(); f.hold = null; });
  await page.waitForFunction(() => f.reports.length === 1, null, WAIT);
  assertGain(await page.evaluate(() => ({ graph: f.gains.at(-1).gain.value, report: f.reports.at(-1).volume })), .05, '25 cells when asked');
  assert.equal(await page.evaluate(() => f.viewCalls), 1, 'one snapshot for the sound');
});

// R1 point 4: RBL keeps a removed entity's position array (Damage.js:621, EntitySound.js:65): leaving sight never makes it loud.
withPage('S17 left sight: a monster gone from the view before its decoded sound starts keeps the cell it had when asked', async page => {
  await openEye(page);
  await page.evaluate(() => { f.hold = new Promise(resolve => { f.release = resolve; }); f.mobSound(); });
  await page.waitForFunction(() => f.reads === 1, null, WAIT);
  await page.evaluate(id => { delete f.cells[id]; f.release(); f.hold = null; }, MOB);
  await page.waitForFunction(() => f.reports.length === 1, null, WAIT);
  assertGain(await page.evaluate(() => ({ graph: f.gains.at(-1).gain.value, report: f.reports.at(-1).volume })), .4125, 'its last cell, 5 cells away');
  assertGain(await played(page, () => f.mobSound()), .5, 'a sound asked for after it left has no cell: factor 1');
});

withPage('S17 faults: real decode failure, a suspended context and a broken view neither crash nor lose the next sound', async page => {
  await openEye(page);
  // decodeAudioData refuses the bytes: no sound, and the same file plays once its bytes are good.
  await page.evaluate(() => { f.brokenFiles.push('poring_attack.wav'); f.mobSound(); });
  await page.waitForFunction(() => f.refused === 1, null, WAIT);
  assert.deepEqual(await page.evaluate(() => [f.reports.length, f.viewCalls]), [0, 1], 'a refused decode starts nothing; only the source was read when asked');
  await page.evaluate(() => { f.brokenFiles.length = 0; });
  assertGain(await played(page, () => f.mobSound()), .4125, 'retry after a refused decode');
  // A suspended context drops the sound with its diagnostic; only the source was read when asked, nothing at the start.
  // A suspended context drops the sound with its diagnostic and reads no cell.
  await page.evaluate(() => f.context().suspend());
  await page.waitForFunction(() => f.context().state === 'suspended', null, WAIT);
  const calls = await page.evaluate(() => f.viewCalls);
  await page.evaluate(() => f.mobSound());
  await page.waitForFunction(() => f.diagnoses.some(row => row[1] === 'combat_audio_context_dropped'), null, WAIT);
  assert.equal(await page.evaluate(() => f.viewCalls), calls + 1);
  await page.evaluate(() => f.context().resume());
  await page.waitForFunction(() => f.context().state === 'running', null, WAIT);

  // A view that throws or has no session is factor 1.
  await page.evaluate(() => { f.viewFails = true; });
  assertGain(await played(page, () => f.mobSound()), .5, 'view throws');
  await page.waitForFunction(() => f.diagnoses.some(row => row[1] === 'combat_audio_position_failed'), null, WAIT);
  await page.evaluate(() => { f.viewFails = false; f.viewNull = true; });
  assertGain(await played(page, () => f.mobSound()), .5, 'view null');
  await page.evaluate(() => { f.viewNull = false; });
  assertGain(await played(page, () => f.mobSound()), .4125, 'view back');
});

withPage('S17 interface sounds keep their fixed gain and never ask the view, with the eye open and closed', async page => {
  await openEye(page);
  const calls = await page.evaluate(() => f.viewCalls);
  assertGain(await played(page, () => playInterfaceSound()), .36, 'fly wing: volume 0.5 x its own 0.72, eye open');
  await closeEye(page);
  assertGain(await played(page, () => playInterfaceSound()), .36, 'eye closed');
  assert.equal(await page.evaluate(() => f.viewCalls), calls);
});

// Review R2 MAJOR-1, in real frames: sounds asked for inside a rAF callback take their snapshot after it, one each.
withPage('S17 rAF probe: no sound asks nothing; sounds asked inside a frame ask the view once each, outside every frame; a closing eye asks nothing', async page => {
  await openEye(page);
  await page.evaluate(() => new Promise(resolve => { let n = 0; const step = () => (++n >= 60 ? resolve() : requestAnimationFrame(step)); requestAnimationFrame(step); }));
  assert.deepEqual(await page.evaluate(() => [f.viewCalls, f.frames > 60]), [0, true], 'an open eye with no sound never asks the view across real frames');
  const before = await page.evaluate(() => f.reports.length);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => { f.swing(); f.mobSound(); f.hit(); f.effect(); resolve(); })));
  await page.waitForFunction(n => f.reports.length >= n, before + 4, WAIT);
  assert.deepEqual(await page.evaluate(() => [f.viewInFrame, f.viewCalls]), [0, 4], 'four sounds, four snapshots, none inside the frame');
  await page.evaluate(() => f.eye.close());
  const calls = await page.evaluate(() => f.viewCalls);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => { f.swing(); f.mobSound(); resolve(); })));
  await page.waitForFunction(n => f.reports.length >= n, before + 6, WAIT);
  assert.deepEqual(await page.evaluate(() => [f.viewCalls, f.reports.at(-1).volume]), [calls, .5], 'a closing eye (its 0.9 s tail) asks nothing, factor 1');
});

// R1: the shipped page. index.html and the whole app.js (startCombatCues' own fifth argument, roOdinSight, odin-sight-link, rift-core)
// against odin-sight-browser's stand-in for Native's push: sight frames place the monsters, an ATTACK_ACT on the combat lane is the hit.
// The hit sounds from its target (RBL Damage.js:621 damage.entity.position). Self is at (10, 10), the attacker 2 cells away, the target 5:
//   5 cells -> 0.825 of the page's own master; 2 cells (the attacker, if the wrong entity were read) would be 0.94875.
after(closeSharedBrowser);
const POR = 110000123, TARGET = 110000124;
function silentWav() {
  const samples = 400, bytes = Buffer.alloc(44 + samples, 128);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28); bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples, 40);
  return bytes;
}
test('S17 shipped page: an open eye takes the hit target cell from the real sight view, a closed eye is factor 1', { timeout: 180000 }, async () => {
  const s = await openSightPage();
  try {
    await s.page.route('**/ro/client/sfx/official/**', route => route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() }));
    await s.page.addInitScript(() => {
      globalThis.__s17 = [];
      document.addEventListener('ro-combat-sound', event => { if (event.detail.started) globalThis.__s17.push(event.detail); });
    });
    await s.enter({});
    await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
    const master = await s.evaluate(() => Math.min(audioPrefs.soundVolume / 100 * masterGain(), 1));
    assert.ok(master > 0 && master < 1, `a master that shows the factor: ${master}`);
    const hitFiles = WEAPON_HIT_SOUNDS[0];
    const hit = async () => {
      const before = await s.evaluate(() => globalThis.__s17.length);
      pushCombat(s, { s: POR, t: TARGET, sk: 'mob', tk: 'mob', sc: 1002, tc: 1002 });
      const row = await s.until('the hit sound started', () => s.evaluate(([n, files]) => globalThis.__s17.slice(n).find(r => files.includes(r.key)) ?? null, [before, hitFiles]));
      await s.settled();
      return row.volume;
    };
    const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);

    near(await hit(), master, 'eye never opened');
    await s.openEye([{ ...mob(POR, 12) }, { ...mob(TARGET, 15) }]);
    await s.until('both monsters in the real view', () => s.evaluate(ids => {
      const view = globalThis.roOdinSight.view(performance.now());
      return ids.every(id => view.entities.some(entity => entity.id === id)) && view.entities.some(entity => entity.id === view.selfId);
    }, [POR, TARGET]));
    assert.equal(await s.evaluate(() => odinDamageView.isOpen()), true);
    near(await hit(), master * .825, 'open eye: the target 5 cells away');
    // Review R2: an open eye whose sight link is gone (no roOdinSight) has no cell, which is no fault.
    await s.evaluate(() => {
      const real = globalThis.playerWebObservability;
      globalThis.__s17Faults = [];
      globalThis.playerWebObservability = { record: (...args) => { if (args[1] === 'combat_audio_position_failed') globalThis.__s17Faults.push(args); return real?.record(...args); } };
      globalThis.__s17Sight = globalThis.roOdinSight; delete globalThis.roOdinSight;
    });
    near(await hit(), master, 'open eye, no sight link');
    assert.equal(await s.evaluate(() => globalThis.__s17Faults.length), 0, 'a missing sight link is not a fault');
    await s.evaluate(() => { globalThis.roOdinSight = globalThis.__s17Sight; });

    await s.click(); await s.click(); // 三段（12/01）：半開 → 全開 → 關，舊的「再按一次關」＝連按兩下
    await s.until('eye closed', () => s.evaluate(() => odinDamageView.isOpen() === false));
    near(await hit(), master, 'closed eye');
    assert.deepEqual(s.errors, []);
  } finally {
    await s.close();
  }
});
