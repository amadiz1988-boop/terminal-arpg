// G8L-211 開眼換原版 BGM (user 11/30): while Legacy's screen is the eye's scene, Legacy's own BGM plays the map's original track (looped) and the lobby's music rests;
// when the eye stops showing it (close, pause, tab hidden, leaving the map) the original stops and the lobby's music comes back as it was. Volume and mute are the
// page's music setting (0 is silence); a map change changes the track as Legacy does. Expected values are Legacy's: MapRenderer.js:607 BGM.play((mapInfo && mapInfo.mp3) || '01.mp3')
// once a map has loaded, :183/:291 BGM.stop, Audio/BGM.js:46-49 loop, :84 Client.loadFile(`BGM/${filename}`), :129 Preferences.BGM.play; the track of a map is the client's data/mp3nametable.txt.
// Real Chromium, the vendored Legacy modules and the real tree server (rbl-client-static.mjs); the worker's map load is answered by the test (a map's data is not in CI),
// everything after it — onMapComplete, BGM.play, the file request, the <audio> element — is Legacy's. Each assertion has a mutant (the stage with one line changed): it must turn this red.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };
const sha = byte => String(byte).padStart(2, '0').repeat(32); // a test tree's content addresses; the bytes are not hashed here

// A silent MPEG-1 layer III stream: 128 kbit/s, 44.1 kHz, stereo, 417-byte frames of zeros (about 2.6 s for 100). Chromium plays it as it plays the client's BGM.
const mp3 = frames => Buffer.concat(Array.from({ length: frames }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)])));

// prt_fild08 plays 08.mp3 (a first-release file, 08-prontera.mp3 in the deployed folder) and pay_fild01 12.mp3 (12-streamside.mp3), as data/mp3nametable.txt says.
const TRACKS = { 'prt_fild08.rsw': '08.mp3', 'pay_fild01.rsw': '12.mp3' };
const DEPLOYED = { '08.mp3': '08-prontera.mp3', '12.mp3': '12-streamside.mp3', '01.mp3': '01-title.mp3' };

const PAGE = `<!doctype html><meta charset="utf-8"><body><div id="win"></div><audio id="bgm" loop src="/ro/client/bgm/lobby.mp3"></audio><script type="module">
const out = window.__out = { done: false };
const variant = new URLSearchParams(location.search).get('v');
const until = (test, what, ms = 20000) => new Promise((ok, fail) => { const t0 = performance.now(); (function tick() { if (test()) return ok(); if (performance.now() - t0 > ms) return fail(new Error('timeout: ' + what)); setTimeout(tick, 15); })(); });
try {
  const [{ createRblStage }, { default: Thread }, { default: BGM }, { default: Prefs }, { default: Client }] = await Promise.all(['/odin-rbl-stage.mjs', '/vendor/rbl/Core/Thread.js',
    '/vendor/rbl/Audio/BGM.js', '/vendor/rbl/Preferences/Audio.js', '/vendor/rbl/Core/Client.js'].map(url => import(url)));
  // Every BGM file Legacy asks the worker for (BGM.js:84): the ask is made inside BGM.play, so it is seen at once, not after some wait.
  const asked = [], loadFile = Client.loadFile;
  Client.loadFile = function (name, ...rest) { if (name.startsWith('BGM/')) asked.push(name); return loadFile.call(this, name, ...rest); };
  // The worker's map load is answered by hand (a map's data is not in CI); every other request (BGM files) goes to the real worker.
  let held = null;
  const send = Thread.send;
  Thread.send = (type, data, callback) => { if (type === 'LOAD_MAP') { held = { map: data, callback }; return 0; } return send(type, data, callback); };
  const loaded = async () => { const load = held; held = null; load.callback(true); return load.map; };
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const lobby = document.getElementById('bgm');
  out.canPlayMp3 = lobby.canPlayType('audio/mpeg');
  let page = { volume: 0.6 }; // the page's music setting as the stage reads it: 0 is off or muted
  const element = new Audio(); // the element the page unlocked in the open click (app.js primeOdinMusic)
  const stored = () => JSON.stringify(Object.entries(localStorage));
  const storedBefore = stored();
  if (variant === 'refused') { // the browser refuses the original (autoplay rules): the play() promise rejects
    const play = element.play;
    element.play = function () { if (!page.refuse) return play.call(this); page.refuseSeen = true; return Promise.reject(new DOMException('blocked', 'NotAllowedError')); };
    page.refuse = true;
  }
  if (variant === 'ios') Object.defineProperty(element, 'volume', { get: () => 1, set() {} }); // iOS Safari: HTMLMediaElement.volume cannot be set, only muted
  if (variant !== 'lobbyoff') await lobby.play();
  const stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }),
    music: { audio: () => element, track: name => (Object.hasOwn(index.tracks, name) ? index.tracks[name] : undefined), volume: () => page.volume, lobby: () => lobby,
      ...(variant === 'lobbyowns' ? { lobbyOwns: name => name === 'prt_fild08' } : {}) } }); // hub-bgm: a map of the lobby's own list (app.js userMapPlaylists)
  document.getElementById('win').append(stage.canvas);
  stage.size(760, 420, 1, 560, 110);
  const state = () => ({ lobbyPlaying: !lobby.paused, original: BGM.audio === element && !element.paused, file: BGM.filename, src: element.src.replace(location.origin, ''),
    loop: element.loop, muted: element.muted, sounding: element.muted ? 0 : element.volume, held: stage.lobbyHeld() });
  const base = map => ({ k: 'base', map, self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  const feed = stage.open();
  out.before = state();
  feed.feed(undefined, base('prt_fild08'));
  stage.music(true); // the eye shows Legacy's screen (odin-eye showLegacy)
  out.loading = state(); // the map is still loading: nothing of the original yet, the lobby's music goes on
  out.askedMap = held?.map;
  await loaded();
  if (variant === 'lobbyowns') { // hub-bgm: the eye open on a map of the lobby's own list, then off it, then back on it
    out.owned = { ...state(), asked: [...asked] };
    feed.feed(undefined, base('pay_fild01'));
    await loaded();
    await until(() => !element.paused && stage.lobbyHeld(), 'the original of the next map');
    out.other = state();
    feed.feed(undefined, base('prt_fild08'));
    await loaded();
    out.backAt = state();
    await until(() => !lobby.paused, 'the lobby again');
    out.back = state();
  } else {
  if (variant === 'refused') {
    await until(() => page.refuseSeen, 'the refusal');
    out.refused = state();
    page.refuse = false;
    stage.resumeMusic(); // the page's next gesture
  }
  await until(() => !element.paused && held === null && stage.lobbyHeld(), 'original playing');
  out.playing = state();
  if (variant === 'interrupted') { // bgm-loop R2: iOS pauses the original (a call, another app's sound); each tap of the page asks it to play again (app.js unlockAudio)
    let loads = 0; // src set anew (BGM.js:140): a new request of the track
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    Object.defineProperty(element, 'src', { configurable: true, get() { return src.get.call(this); }, set(value) { loads += 1; src.set.call(this, value); } });
    asked.length = 0;
    element.pause();
    for (let tap = 0; tap < 3; tap += 1) stage.resumeMusic();
    await until(() => !element.paused, 'the original again');
    out.resumed = { ...state(), asked: [...asked], loads };
    page.volume = 0; stage.syncVolume(); stage.resumeMusic(); // a tap while muted
    out.mutedTap = { ...state(), asked: [...asked], loads };
  }
  if (variant === 'main') {
    page.volume = 0; asked.length = 0; stage.syncVolume(); out.muted = { ...state(), asked: [...asked] }; // bgm-loop: muted, the original is stopped and no file asked
    { // g211-fps-main: the eye asks every frame; muted, one stop is enough. Anything that starts the track again, or takes the lobby's music, is still undone.
      const stop = BGM.stop; let stops = 0; BGM.stop = function (...args) { stops += 1; return stop.apply(this, args); };
      for (let i = 0; i < 5; i += 1) stage.syncVolume();
      out.hushed = { stops };
      element.play().catch(() => {}); stage.syncVolume(); out.hushed.stray = [stops, element.paused];
      element.dispatchEvent(new Event('playing')); out.hushed.late = [stage.lobbyHeld()]; stage.syncVolume(); out.hushed.late.push(stage.lobbyHeld());
      BGM.stop = stop;
    }
    page.volume = 0.3; stage.syncVolume(); await until(() => !element.paused && stage.lobbyHeld(), 'unmuted original'); out.unmuted = state();
    page.volume = 0.4; stage.syncVolume(); out.louder = state(); // the slider while it sounds
    stage.music(false); // closed, paused or the tab hidden
    out.stopped = state();
    feed.feed(undefined, base('pay_fild01')); // a new map while the eye is not showing it: Legacy asks BGM.play, nothing may sound
    asked.length = 0;
    await loaded();
    out.askedWhileOff = [...asked];
    out.mapWhileOff = state();
    stage.music(true);
    await until(() => !element.paused && BGM.filename === '12.mp3' && stage.lobbyHeld(), 'second map playing');
    out.changed = state();
    feed.close(); // leaving the map
    out.left = state();
    out.diagnostics = stage.diagnostics().music;
    out.storageUntouched = stored() === storedBefore;
    out.preferencesBgm = Prefs.BGM.play;
  }
  if (variant === 'lobbyoff') { stage.music(false); out.stopped = state(); }
  if (variant === 'ios') { page.volume = 0; stage.syncVolume(); out.muted = state(); page.volume = 0.6; stage.syncVolume(); await until(() => !element.paused, 'unmuted original'); out.unmuted = state(); }
  if (variant === 'refused') { out.sawRefusal = true; }
  }
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`);

// What each variant must show. `main`: the lobby plays; open -> original (08.mp3, looped, 0.6) and the lobby rests; mute -> 0; unmute -> 0.3; close -> the original stops and the
// lobby plays; a map that loads while closed is silent; shown again -> the new map's track (12.mp3); leaving the map -> the lobby plays and the original is stopped.
function checkMain(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.ok(out.canPlayMp3, 'this Chromium plays mp3');
  assert.equal(out.before.lobbyPlaying, true);
  assert.deepEqual([out.loading.original, out.loading.lobbyPlaying, out.loading.held], [false, true, false], 'while the map loads the lobby goes on');
  assert.equal(out.askedMap, 'prt_fild08.rsw'); // the worker's LOAD_MAP is asked with the .rsw (MapRenderer.js:213)
  assert.deepEqual(out.playing, { lobbyPlaying: false, original: true, file: '08.mp3', src: '/ro/client/rbl/BGM/08.mp3', loop: true, muted: false, sounding: out.playing.sounding, held: true },
    'open: the map\'s own track plays through the tree path Legacy asks, and loops; the lobby rests');
  near(out.playing.sounding, 0.6, 'the page\'s music volume');
  assert.equal(out.muted.sounding, 0, 'mute is silence');
  assert.deepEqual([out.muted.original, out.muted.asked], [false, []], 'bgm-loop: mute stops the track and asks no file (BGM.js:111 nothing is loaded while Preferences.BGM.play is off)');
  assert.deepEqual(out.hushed, { stops: 0, stray: [1, true], late: [true, false] }, 'muted: asked five times more, stopped no more; a stray play is stopped, a late start gives the lobby back');
  near(out.unmuted.sounding, 0.3, 'unmuted volume');
  near(out.louder.sounding, 0.4, 'a volume change while it plays');
  assert.deepEqual([out.stopped.original, out.stopped.lobbyPlaying, out.stopped.held], [false, true, false], 'closed: the original stops and the lobby\'s music is back');
  assert.deepEqual([out.mapWhileOff.original, out.mapWhileOff.lobbyPlaying], [false, true], 'a map that loads while the eye is not showing Legacy is silent');
  assert.equal(out.mapWhileOff.file, '12.mp3', 'Legacy still chose the new map\'s track');
  assert.deepEqual(out.askedWhileOff, [], 'Legacy asked for no file while the eye is not showing its screen (Preferences.BGM.play is off)');
  assert.deepEqual([out.changed.original, out.changed.file, out.changed.src, out.changed.lobbyPlaying], [true, '12.mp3', '/ro/client/rbl/BGM/12.mp3', false], 'a new map: its own track');
  assert.deepEqual([out.left.original, out.left.lobbyPlaying, out.left.held], [false, true, false], 'leaving the map: the lobby\'s music is back');
  // G8L-211 odin-smooth (12/05 R2b-A): the closed session's map is kept (ready stays true); its music has stopped and the lobby's is back.
  assert.deepEqual(out.diagnostics, { want: true, ready: true, file: '12.mp3', playing: false, lobbyHeld: false });
  assert.equal(out.storageUntouched, true, 'nothing of Legacy\'s preferences is saved');
}
// A lobby that was not playing (the player turned its music off) is not started by the eye closing.
function checkLobbyOff(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.equal(out.before.lobbyPlaying, false);
  assert.equal(out.playing.original, true);
  assert.deepEqual([out.stopped.original, out.stopped.lobbyPlaying], [false, false], 'the lobby stays as it was: not playing');
}
// The browser refuses the original: no page error, the lobby's music goes on (nothing rests for a track that does not sound); the next gesture plays it.
function checkRefused(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, [], 'a refused play is not a page error');
  assert.deepEqual([out.refused.original, out.refused.lobbyPlaying, out.refused.held], [false, true, false], 'refused: the lobby\'s music goes on');
  assert.deepEqual([out.playing.original, out.playing.lobbyPlaying, out.playing.file], [true, false, '08.mp3'], 'the gesture plays it');
}
// iOS Safari cannot set an element's volume: mute (the page's music off or muted) must still be silence, by `muted`, and the sound comes back with it.
function checkIos(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.equal(out.playing.original, true);
  assert.deepEqual([out.muted.muted, out.muted.sounding], [true, 0], 'mute is silence without a volume');
  assert.deepEqual([out.unmuted.muted, out.unmuted.original], [false, true]);
}
// hub-bgm (the user's 10/04 and 10/09 lists): on a map the lobby's own list owns, the eye does not take the music: Legacy asks no file, the lobby is not held and goes on;
// off it, the original plays and the lobby rests as on any map; back on it, the original stops and the lobby comes back.
function checkLobbyOwns(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual([out.owned.original, out.owned.lobbyPlaying, out.owned.held, out.owned.asked], [false, true, false, []], 'eye open on the list\'s map: the lobby\'s list goes on, no original asked');
  assert.deepEqual([out.other.original, out.other.file, out.other.lobbyPlaying, out.other.held], [true, '12.mp3', false, true], 'another map: its original, the lobby rests');
  assert.deepEqual([out.backAt.original, out.backAt.held], [false, false], 'back on the list\'s map: the original stops and the lobby is let go at once');
  assert.deepEqual([out.back.original, out.back.lobbyPlaying], [false, true], 'and the lobby\'s list plays again');
}
// bgm-loop R2 (Tokyo log: rbl/BGM/13.mp3 302 every 3 s): taps on a paused original play the element it has; the track is not asked or loaded again. Muted, a tap plays nothing.
function checkInterrupted(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual([out.resumed.original, out.resumed.file, out.resumed.src, out.resumed.held], [true, '08.mp3', '/ro/client/rbl/BGM/08.mp3', true], 'the tap plays the original again');
  assert.deepEqual([out.resumed.asked, out.resumed.loads], [[], 0], 'three taps: no file asked, the element not loaded again');
  assert.deepEqual([out.mutedTap.original, out.mutedTap.asked, out.mutedTap.loads], [false, [], 0], 'muted: a tap plays nothing');
}
const SCENARIOS = { interrupted: checkInterrupted, main: checkMain, lobbyoff: checkLobbyOff, refused: checkRefused, ios: checkIos, lobbyowns: checkLobbyOwns };

const MUTANTS = {
  closeKeepsPlaying: ['    if (!sounds()) { BGM.stop(); holdLobby(false); return; }', '    if (!sounds()) { holdLobby(false); return; }', 'main'],
  closeKeepsLobbyResting: ['    if (!sounds()) { BGM.stop(); holdLobby(false); return; }', '    if (!sounds()) { BGM.stop(); return; }', 'main'],
  muteStillSounds: ['    const level = Math.max(0, Math.min(1, Number(music.volume()) || 0));', '    const level = 0.5;', 'main'],
  muteIsOnlyQuiet: ['    if (BGM.audio.muted !== (level === 0)) BGM.audio.muted = level === 0; // 0 is silence, not a whisper\n', '', 'ios'],
  volumeIgnored: ['    if (BGM.audio.volume !== level) BGM.audio.volume = level;\n', '', 'main'],
  volumeNotFollowed: ['      if (musicSet && want) musicPlayback(); // bgm-loop: unmuting loads the track, muting stops it\n', '', 'main'],
  // bgm-loop: muted, Legacy's switch is off (no file asked) and a mute or unmute reaches it.
  mutedStillLoads: ['  const sounds = () => want && !music.lobbyOwns?.(map) && (Number(music.volume()) || 0) > 0;', '  const sounds = () => want && !music.lobbyOwns?.(map);', 'main'],
  muteOnlyQuiets: ['      if (musicSet && want) musicPlayback(); // bgm-loop', '      if (musicSet && want) musicVolume(); // bgm-loop', 'main'],
  hushedEveryFrame: ['    if (hushed && !AudioPreferences.BGM.play && BGM.audio.paused && !held) return;\n', '', 'main'],
  strayPlayKept: ['BGM.audio.paused && !held) return;', '!held) return;', 'main'],
  lateStartKept: ['BGM.audio.paused && !held) return;', 'BGM.audio.paused) return;', 'main'],
  unmuteStaysHushed: ['if (hushed && !AudioPreferences.BGM.play && ', 'if (hushed && ', 'main'],
  lobbyKeepsPlaying: ['      if (element) { held = { element, was: !element.paused }; element.pause(); }', '      if (element) { held = { element, was: !element.paused }; }', 'main'],
  lobbyNotGivenBack: ['      if (was) element.play?.()?.catch?.(() => {}); // a browser', '      if (false) element.play?.()?.catch?.(() => {}); // a browser', 'main'],
  lobbyStartedAlways: ['      if (was) element.play?.()?.catch?.(() => {}); // a browser', '      element.play?.()?.catch?.(() => {}); // a browser', 'lobbyoff'],
  noMapTrack: ['      return mp3 ? { ...info, mp3 } : info;', '      return info;', 'main'],
  noLoop: ['    BGM.init(); // BGM.js:46-49: the element loops\n', '', 'main'],
  playsWhileHidden: ['    AudioPreferences.BGM.play = sounds();\n', '    AudioPreferences.BGM.play = true;\n', 'main'],
  leaveKeepsLobbyResting: ['    }\n    holdLobby(false);\n  }\n', '    }\n  }\n', 'main'], // odin-smooth R2b-A: leave() gives the lobby's music back on both ways out (map kept or freed)
  lobbyRestsBeforeItSounds: ["    BGM.audio.addEventListener('playing', () => { if (want) holdLobby(true); });", '    holdLobby(true);', 'refused'],
  // hub-bgm: each judgment of the list's map (the rule and the switch Legacy reads) has its mutant.
  ownedTakenByEye: ['  const sounds = () => want && !music.lobbyOwns?.(map) &&', '  const sounds = () => want &&', 'lobbyowns'],
  ownedOnAnyMap: ['  const sounds = () => want && !music.lobbyOwns?.(map) &&', "  const sounds = () => want && !music.lobbyOwns?.('prt_fild08') &&", 'lobbyowns'],
  ownedAsksFile: ['    AudioPreferences.BGM.play = sounds();\n', '    AudioPreferences.BGM.play = want;\n', 'lobbyowns'],
  // bgm-loop R2: a tap on a paused original never sets its src anew; muted, it plays nothing.
  resumeReloads: ['      if (BGM.audio.src.endsWith(`/BGM/${BGM.filename}`)) BGM.audio.play()?.catch?.(() => {});', '      if (false) BGM.audio.play()?.catch?.(() => {});', 'interrupted'],
  resumeWhileMuted: ['      if (!(musicSet && sounds() && ready && BGM.audio.paused) || BGM.audio.error) return;', '      if (!(musicSet && want && ready && BGM.audio.paused) || BGM.audio.error) return;', 'interrupted'],
};

async function runScenario(browser, server, variant, mutant) {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (mutant) {
      const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
      const [from, to] = MUTANTS[mutant];
      assert.equal(source.split(from).length, 2, `mutation anchor ${mutant}`);
      await page.route('**/odin-rbl-stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(from, () => to) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/?v=${variant}`);
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    return { out, errors };
  } finally { await page.close(); }
}

// 206 for ranges, as dashboard.mjs serveMediaRange does for the deployed /ro/client/bgm/ files.
function serveMp3(req, res, bytes) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  const headers = { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes' };
  if (!range) { res.writeHead(200, { ...headers, 'content-length': bytes.length }); res.end(bytes); return; }
  const start = range[1] ? Number(range[1]) : 0, end = range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
  res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-length': end - start + 1 });
  res.end(bytes.subarray(start, end + 1));
}

function treeServer(root) {
  const serveRbl = createRblClientStatic({ publicRoot: root });
  const lobbyBytes = mp3(100), trackBytes = mp3(100);
  const requests = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    requests.push(url.pathname);
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    if (url.pathname === '/ro/client/rbl/index.json') {
      const index = JSON.parse(readFileSync(join(root, 'ro/client/rbl/index.json')));
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ...index, tracks: TRACKS })); return;
    }
    const ours = await serveRbl(url.pathname, res, req, {});
    if (ours === false) { res.writeHead(404); res.end(); return; }
    if (ours) return;
    if (url.pathname === '/ro/client/bgm/lobby.mp3') { serveMp3(req, res, lobbyBytes); return; }
    if (url.pathname.startsWith('/ro/client/bgm/')) { serveMp3(req, res, trackBytes); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  return { server, requests };
}

// The tree as the generator writes it for the music: bgm/NN.mp3 rows are index.shared entries that point at the deployed /ro/client/bgm/ files.
function writeTree(root) {
  const files = { 'bgm/01.mp3': sha(1), 'bgm/08.mp3': sha(8), 'bgm/12.mp3': sha(12) };
  const shared = { [sha(1)]: '/ro/client/bgm/01-title.mp3', [sha(8)]: '/ro/client/bgm/08-prontera.mp3', [sha(12)]: '/ro/client/bgm/12-streamside.mp3' };
  const scope = { maps: ['prt_fild08', 'pay_fild01'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] };
  put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope, files, shared }));
}

void test('the tree answers Legacy\'s BGM/<file> with the deployed file (a redirect, so its byte ranges are the owner\'s); unknown, other folders and traversal are not served', async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-music-tree-'));
  try {
    writeTree(root);
    const serve = createRblClientStatic({ publicRoot: root });
    const answer = async (pathname, method = 'GET') => {
      const heads = []; let ended = false;
      const response = { writeHead: (status, headers) => heads.push([status, headers]), end() { ended = true; } };
      const handled = await serve(pathname, response, { method, headers: {} }, { 'x-test': '1' });
      return { handled, heads, ended };
    };
    for (const [asked, owner] of [['/ro/client/rbl/BGM/08.mp3', '/ro/client/bgm/08-prontera.mp3'], ['/ro/client/rbl/BGM/12.mp3', '/ro/client/bgm/12-streamside.mp3'], ['/ro/client/rbl/BGM/01.mp3', '/ro/client/bgm/01-title.mp3']]) {
      const got = await answer(asked);
      assert.equal(got.handled, true);
      assert.deepEqual(got.heads.map(([status, headers]) => [status, headers.location, headers['x-test']]), [[302, owner, '1']], asked);
      assert.equal((await answer(asked, 'HEAD')).heads[0][0], 302);
      assert.equal((await answer(asked, 'POST')).handled, false, 'only GET and HEAD');
    }
    assert.equal((await answer('/ro/client/rbl/BGM/99.mp3')).handled, false, 'a track the tree does not hold is a 404, not another file');
    assert.equal((await answer('/ro/client/rbl/BGM/../index.json')).handled, false);
    assert.equal((await answer('/ro/client/rbl/bgm/08.mp3')).handled, null, 'only the folder name Legacy asks (BGM/) is this namespace');
    assert.equal((await answer('/ro/client/rbl/sound/08.mp3')).handled, null);
    assert.equal(rblKeyOfPath('/ro/client/rbl/BGM/08.mp3'), 'bgm/08.mp3');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

void test('browser: Legacy as the eye scene plays the map\'s original BGM and the lobby\'s music rests; close, mute, a new map and a refused play; each assertion has a mutant', { timeout: 900000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-music-'));
  const { server, requests } = treeServer(root);
  try {
    writeTree(root);
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      for (const [variant, check] of Object.entries(SCENARIOS)) {
        const real = await runScenario(browser, server, variant, null);
        check(real.out, real.errors);
      }
      assert.ok(requests.includes('/ro/client/rbl/BGM/08.mp3') && requests.includes('/ro/client/bgm/08-prontera.mp3'), 'the track came by the tree path and its redirect');
      assert.ok(!requests.includes('/ro/client/rbl/BGM/01.mp3'), 'the fallback track was never asked: the map has its own');
      for (const [mutant, [, , variant]] of Object.entries(MUTANTS)) {
        const run = await runScenario(browser, server, variant, mutant);
        assert.throws(() => SCENARIOS[variant](run.out, run.errors), `mutant ${mutant} must fail`);
      }
    } finally { await browser.close(); }
  } finally {
    await new Promise(ok => server.close(ok));
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- the eye hands the stage its turns: Legacy shown -> music(true); closed, paused (tab hidden), destroyed -> music(false) ---------------------------------------------
const fixtureModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(join(repo, 'tests/ops/odin-eye-fixture.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: fixtureModule.exports, module: fixtureModule });
await import('../ops/ro-stack/dashboard/odin-eye-post.js');
await import('../ops/ro-stack/dashboard/odin-eye-damage.js');
await import('../ops/ro-stack/dashboard/odin-eye-text.js');

const EYE_MUTANTS = {
  neverStarts: ['stage.music?.(true);', ''],
  closeKeepsPlaying: ['      st.rblShown = false;\n      safe(() => st.rblStage?.music?.(false));', '      st.rblShown = false;'],
  pauseKeepsPlaying: ['      hideLegacy(); // st.rblShown = false, and the music\n', '      st.rblShown = false;\n'],
  pauseKeepsDrawing: ['safe(() => options.legacyScene?.()?.away?.(true));', ''], // FPS-4 g：切到別頁，舞台要知道沒人看（一秒只畫一格）
};
// The eye as it is, or with one line changed (a mutant). The module sets globalThis.roOdinEye when it runs, so each variant runs fresh from its own source.
function eyeWith(mutant) {
  const source = readFileSync(join(DASH, 'odin-eye.js'), 'utf8');
  const [from, to] = mutant ? EYE_MUTANTS[mutant] : ['', ''];
  assert.ok(!mutant || source.split(from).length === 2, `eye mutation anchor ${mutant}`);
  vm.runInThisContext(mutant ? source.replace(from, () => to) : source, { filename: 'odin-eye.js' });
  return globalThis.roOdinEye;
}

async function eyeRun(mutant) {
  const p = fixtureModule.exports.fixture();
  Object.assign(globalThis, p.globals);
  const roOdinEye = eyeWith(mutant);
  const calls = [], canvas = p.element('canvas');
  let away = false; const stage = { canvas, active: () => true, size() { away = false; }, away(on) { away = on; }, syncVolume() {}, music: on => calls.push(on) }; // away、size：同 odin-rbl-stage.mjs
  const scene = { draw() {}, setActive() {}, presentSkillSight() {}, destroy() {} };
  const fxCanvas = p.element('canvas');
  globalThis.roOdinFxEngine = { create: () => new Proxy({}, { get: (_, k) => (k === 'canvas' ? fxCanvas : k === 'stats' ? () => ({ enabled: false, active: 0, dropped: 0 }) : () => (k === 'era' ? 0 : undefined)) }) };
  const eye = roOdinEye.mount({ ...p.options, scene: Promise.resolve(scene), legacyScene: () => stage });
  await Promise.resolve(); await Promise.resolve();
  const seen = {};
  try {
    eye.open(false); p.step(); p.step(); p.step();
    seen.shown = [...calls]; seen.away = [away];
    calls.length = 0;
    p.document.visibilityState = 'hidden'; p.step();
    seen.hidden = [...calls]; seen.away.push(away);
    calls.length = 0;
    p.document.visibilityState = 'visible'; p.listeners.get('visibilitychange')?.(); p.step(); p.step();
    seen.back = [...calls]; seen.away.push(away);
    calls.length = 0;
    eye.close();
    seen.closed = [...calls];
  } finally { eye.destroy(); delete globalThis.roOdinFxEngine; delete globalThis.roOdinEye; }
  return seen;
}
function checkEye(seen) {
  assert.ok(seen.shown.length > 0 && seen.shown.every(on => on === true), 'shown: the stage is told to play (every frame it shows, never off)');
  assert.equal(seen.hidden.at(-1), false, 'the page hidden pauses the eye: the original stops');
  assert.equal(seen.back.at(-1), true, 'shown again: it plays again');
  assert.deepEqual(seen.away, [false, true, false], 'FPS-4 g：看得到時照畫、切走時告訴舞台沒人看、回來第一格就收回');
  assert.equal(seen.closed.at(-1), false, 'closed: the original stops');
}

void test('the eye tells the stage to play while Legacy\'s screen shows and to stop when it closes or pauses (tab hidden); each has a mutant', async () => {
  checkEye(await eyeRun(null));
  for (const mutant of Object.keys(EYE_MUTANTS)) {
    const seen = await eyeRun(mutant);
    assert.throws(() => checkEye(seen), `eye mutant ${mutant} must fail`);
  }
});

// ---- the page (app.js): the element unlocked in the open click, and the lobby's music not restarted while the original holds it ---------------------------------------------
const APP = playerPageSource();
const APP_MUTANTS = {
  lobbyRestartsWhileHeld: ['currentMusic !== null && !odinRblStage?.lobbyHeld())', 'currentMusic !== null && true)'],
  playsWithoutTrack: ['currentMusic !== null && !odinRblStage?.lobbyHeld())', '!odinRblStage?.lobbyHeld())'], // bgm-loop: muted, the lobby has no track to play
  gestureDoesNotPrime: ['  primeOdinMusic(); loadNpcVoice();\n  odinRblStage?.resumeMusic();', '  loadNpcVoice();\n  odinRblStage?.resumeMusic();'],
  gestureDoesNotRetry: ['  primeOdinMusic(); loadNpcVoice();\n  odinRblStage?.resumeMusic();', '  primeOdinMusic(); loadNpcVoice();'],
  primesAfterTaken: ['  if (odinMusicPrimed || odinMusicTaken) return;', '  if (odinMusicPrimed) return;'],
};
function appPart(mutant) {
  const from = APP.indexOf('let odinMusicAudio = null'), end = APP.indexOf('\n}\n', APP.indexOf('function unlockAudio(')) + 3;
  assert.ok(from > 0 && end > from);
  let text = APP.slice(from, end);
  const [a, b] = mutant ? APP_MUTANTS[mutant] : ['', ''];
  assert.ok(!mutant || text.split(a).length === 2, `app mutation anchor ${mutant}`);
  if (mutant) text = text.replace(a, () => b);
  const log = { played: [], lobbyPlays: 0, srcs: [] };
  class FakeAudio {
    paused = true;
    set src(value) { log.srcs.push(value); this.url = value; }
    get src() { return this.url; }
    play() { log.played.push(this.url); this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const lobby = { play() { log.lobbyPlays++; return Promise.resolve(); } };
  const context = vm.createContext({ Audio: FakeAudio, Blob, URL: { createObjectURL: () => 'blob:silence' }, Uint8Array, DataView, window: {}, audioPrefs: { musicEnabled: true, musicVolume: 50 },
    worldMapTravelPresentation: null, $: () => lobby, currentMusic: '/ro/client/bgm/01-title.mp3' }); // a track is set (setMusicContext); null: muted
  vm.runInContext(`let odinRblStage = null; let combatAudioContext = null; const loadNpcVoice = () => {};\n${text}\nglobalThis.t = { unlock: unlockAudio, take() { odinMusicTaken = true; return odinMusicAudio; }, stage(s) { odinRblStage = s; }, primed: () => odinMusicPrimed };`, context);
  return { t: context.t, log, context };
}
async function checkApp(mutant) {
  // the open click: the element is made and played once on the silent clip; once unlocked a later gesture does not play it again
  const first = appPart(mutant);
  first.t.unlock(true);
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(first.log.played, ['blob:silence'], 'the gesture plays the element on the silent clip');
  assert.equal(first.t.primed(), true);
  first.t.unlock(true);
  assert.equal(first.log.played.length, 1, 'once unlocked it is not played again');
  // the stage takes the element: no gesture touches it any more
  const taken = appPart(mutant);
  taken.t.unlock(true);
  taken.t.take();
  const srcs = taken.log.srcs.length;
  taken.t.unlock(true);
  assert.equal(taken.log.srcs.length, srcs, 'the stage owns the element after it took it');
  // the lobby's own unlock plays, except while the original holds the music; a gesture lets the stage ask again for a track the browser refused
  const hold = appPart(mutant);
  let held = false, resumed = 0;
  hold.t.stage({ lobbyHeld: () => held, resumeMusic: () => { resumed++; } });
  hold.t.unlock(false);
  assert.equal(hold.log.lobbyPlays, 1, 'the lobby music plays');
  held = true;
  hold.t.unlock(false);
  assert.equal(hold.log.lobbyPlays, 1, 'not while the original holds it');
  hold.t.unlock(true);
  assert.equal(hold.log.lobbyPlays, 1);
  assert.equal(resumed, 1, 'a gesture lets the stage ask again');
  // bgm-loop: muted there is no track (setMusicContext leaves currentMusic null): an unlock plays nothing
  const none = appPart(mutant);
  none.context.currentMusic = null;
  none.t.unlock(false);
  assert.equal(none.log.lobbyPlays, 0, 'no track, nothing played');
}
void test('app.js: the open click unlocks the element handed to the stage, the lobby music is not restarted while the original holds it; each has a mutant', async () => {
  await checkApp(null);
  for (const mutant of Object.keys(APP_MUTANTS)) await assert.rejects(() => checkApp(mutant), `app mutant ${mutant} must fail`);
  // the open click and the stage's music option are wired
  assert.match(APP, /onIntent: on => \{ if \(on\) primeOdinMusic\(\); odinSightIntent\(on\); \},/);
  assert.match(APP, /music: \{ audio: \(\) => \{ odinMusicTaken = true; return odinMusicAudio; \},/);
  assert.match(APP, /volume: \(\) => \(audioPrefs\.musicEnabled && !audioPrefs\.muted && !serviceMusicActive \? audioPrefs\.musicVolume \/ 100 \* masterGain\(\) \* \(odinStrike\?\.hush\(\) \?\? 1\) : 0\), lobby: \(\) => \$\('#bgm'\)/); // 諸神黃昏斷界出招時壓低音樂；沒載＝乘 1
});

// ---- the record: the music of the covered maps, all shared with the deployed /ro/client/bgm/ files, no object of its own -------------------------------------------------
void test('the committed tree record holds the original track of every covered map (and the fallback) as shared rows only, byte for byte the deployed files', async () => {
  const { RECORD_PATH, payloadOf, verifyRecord } = await import('./lib/odin-rbl-assets.mjs');
  const { loadOwners } = await import('./lib/private-asset-owners.mjs');
  const record = JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'));
  const sandbox = vm.createContext({});
  vm.runInContext(readFileSync(join(DASH, 'map-bgm.generated.js'), 'utf8'), sandbox);
  const { tracks } = JSON.parse(JSON.stringify(vm.runInContext('globalThis.roMapBgm', sandbox)));
  // Expected by the page's own copy of data/mp3nametable.txt (map-bgm.generated.js): MapRenderer.js:607 plays mapInfo.mp3, or 01.mp3 for a map without one.
  const expected = new Set(['bgm/01.mp3']);
  // R3 (all Native maps, Taiwan and Korean clients): a map the table has no row for plays the fallback (MapRenderer.js:607), and a track that is only in
  // the Korean client, not in the deployed BGM library (/ro/client/bgm/), is listed outside it and stays out of the tree (the map plays nothing new).
  const outside = new Set(record.music.outsideLibrary ?? []);
  let withRow = 0;
  for (const map of record.scope.maps) {
    const track = tracks[`${map}.rsw`];
    if (!track) continue;
    withRow++;
    if (!outside.has(`bgm/${track}`)) expected.add(`bgm/${track}`);
  }
  assert.ok(withRow > 900, `most covered maps have their own row (${withRow})`);
  for (const key of outside) assert.match(key, /^bgm\/[^/]+\.mp3$/, key);
  const rows = record.files.filter(file => file.key.startsWith('bgm/'));
  assert.deepEqual(rows.map(file => file.key), [...expected].sort());
  assert.deepEqual(record.music.fromTables, rows.map(file => file.key));
  assert.deepEqual(record.music.absent, []);
  const owners = loadOwners(repo);
  for (const file of rows) {
    assert.equal(file.sha256, undefined, `${file.key}: no second copy`);
    const owner = [...owners].find(([, o]) => o.record === file.sharedFrom.record && o.path === file.sharedFrom.path);
    assert.ok(owner, `${file.key}: its owner row exists`);
    assert.equal(owner[1].bytes, file.bytes, `${file.key}: the owner's size`);
    assert.match(file.sharedFrom.path, /^\d+(-[a-z]+)?\.mp3$/);
  }
  const { index, objects } = payloadOf(record), parsed = JSON.parse(index);
  assert.equal(objects.length, record.objectCount);
  assert.ok(objects.every(file => !file.key.startsWith('bgm/')), 'no mp3 in obj/');
  assert.equal(parsed.shared[parsed.files['bgm/08.mp3']], '/ro/client/bgm/08-prontera.mp3');
  assert.equal(parsed.shared[parsed.files['bgm/01.mp3']], '/ro/client/bgm/01-title.mp3');
  // A music row with bytes of its own (a second copy) or a track the client lacks is refused.
  const own = { ...record, files: record.files.map(file => (file === rows[0] ? { key: file.key, path: file.path, source: file.source, bytes: file.bytes, sha256: 'a'.repeat(64) } : file)) };
  assert.ok(verifyRecord(own).some(problem => problem === `music is not shared: ${rows[0].key}`));
  assert.ok(verifyRecord({ ...record, music: { ...record.music, absent: ['bgm/99.mp3'] } }).some(problem => /music not in the client: bgm\/99.mp3/.test(problem)));
});
