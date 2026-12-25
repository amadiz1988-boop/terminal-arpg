/* eslint-disable no-undef -- page.evaluate bodies run in the page, where app.js's globals live */
// G8L-211 hub-bgm on the shipped page in real Chromium (index.html and the whole app.js against odin-sight-browser's stand-in for Native's push).
// The user's own lists (South Gate 10/04, World Tree 10/09; docs/ro-user-map-music-g108.json playlists, PC9_WORLD_TREE_FIVE_TRACK_REPLACE_20261009):
// on prt_fild08 and g8l_hub the lobby's #bgm plays the list in order and around again, from the first track on each arrival; every other map keeps
// the client table's track (mp3nametable, #632). With the eye open the eye leaves these maps to the lobby (the stage side: test-g211-odin-rbl-music lobbyowns).
// Expected values come from the document, not from app.js. Every wait is a condition with an upper bound.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { closeSharedBrowser, openSightPage } from './lib/odin-sight-browser.mjs';
import { OUTPUT_PATH, readOutput } from './gen-map-bgm-table.mjs';

after(closeSharedBrowser);
const repo = new URL('../', import.meta.url);
const product = readOutput(readFileSync(new URL(OUTPUT_PATH, repo), 'utf8'));
const musicDoc = JSON.parse(readFileSync(new URL('docs/ro-user-map-music-g108.json', repo), 'utf8')), lists = musicDoc.playlists;
// tw-bgm (12/08 user, the document's immersivePlaylists): 沉浸模式 on the World Tree plays TalesWeaver 01, 04, 10; on another map the map's own music, then 08, 09.
const bgmUrl = file => `/ro/client/bgm/${file}`;
const tour = musicDoc.immersivePlaylists.g8l_hub.map(bgmUrl), huntAdded = musicDoc.immersivePlaylists.huntAfterMapMusic.map(bgmUrl);
const original = map => product.root + product.files[product.tracks[`${map}.rsw`]];
// The document names files; the South Gate's second is the map's own track of the client table (12.mp3, deployed as 12-streamside.mp3).
const expected = map => lists[map].map(file => (file === '12-streamside.mp3' ? original(map) : `/ro/client/bgm/${file}`));
// 30 s: a list plays with loop off, so a file shorter than a test step would end on its own and move the list.
function silentWav() {
  const samples = 8000 * 30, bytes = Buffer.alloc(44 + samples, 128);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28); bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples, 40);
  return bytes;
}
// A mutant: the shipped page with one line of one file changed (served in its place); the scenario it names must turn red.
const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const MUTANTS = {
  listNeverWraps: ['player-audio.js', '    musicPlaylistIndex = (musicPlaylistIndex + 1) % playlist.length;', '    musicPlaylistIndex += 1;', 'lists'],
  listNotRestarted: ['player-audio.js', '  if (key !== musicPlaylistKey) { musicPlaylistKey = key; musicPlaylistIndex = 0; }', '  if (key !== musicPlaylistKey) musicPlaylistKey = key;', 'lists'],
  listKeyWithoutMap: ['player-audio.js', 'gameEntryBootstrap?.character?.charId}:${context}:', 'gameEntryBootstrap?.character?.charId}:', 'lists'],
  listLooped: ['player-audio.js', '  bgm.loop = !playlist;', '  bgm.loop = true;', 'lists'],
  listOwnTrackDropped: ['player-tables.js', '.map(source => source ?? mapMusicSource(context))', '.map(source => source)', 'lists'],
  staleEndedAdvances: ['player-audio.js', '    if (musicPlaylistKey !== key) return;\n', '', 'stale'],
  listOnPrototypeKeys: ['player-tables.js', 'const ownMapPlaylist = context => (Object.hasOwn(userMapPlaylists, context) ?', 'const ownMapPlaylist = context => (userMapPlaylists[context] ?', 'stale'],
  eyeNotTold: ['app.js', 'lobbyOwns: map => musicImmersive || Object.hasOwn(userMapPlaylists, map) }', 'lobbyOwns: map => musicImmersive || false }', 'eye'],
  eyeToldPrototypeKeys: ['app.js', 'Object.hasOwn(userMapPlaylists, map) }', 'map in userMapPlaylists }', 'eye'],
  // tw-bgm 沉浸模式
  immersiveNeverOn: ['player-tables.js', '  musicImmersive = Boolean(on);\n', '  musicImmersive = false;\n', 'immersive'],
  immersiveOnTitle: ['player-tables.js', "if (!musicImmersive || context === 'title') return", 'if (!musicImmersive) return', 'immersive'],
  tourIsHunt: ['player-tables.js', "  if (context === 'g8l_hub') return [...IMMERSIVE_WORLD_TREE];\n", '', 'immersive'],
  huntWithoutMapMusic: ['player-tables.js', "return [...(ownMapPlaylist(context) ?? [mapMusicSource(context)]).filter(source => source !== null), ...IMMERSIVE_HUNT_ADDED];", 'return [...IMMERSIVE_HUNT_ADDED];', 'immersive'],
  huntWithoutOwnList: ['player-tables.js', '[...(ownMapPlaylist(context) ?? [mapMusicSource(context)])', '[...([mapMusicSource(context)])', 'immersive'],
  huntKeepsSilentTrack: ['player-tables.js', '.filter(source => source !== null), ...IMMERSIVE_HUNT_ADDED]', ', ...IMMERSIVE_HUNT_ADDED]', 'immersive'],
  immersiveKeyless: ['player-audio.js', '}:${context}:${musicImmersive}`;', '}:${context}`;', 'immersive'],
  immersiveStageNotAsked: ['player-tables.js', '  odinRblStage?.syncVolume?.(); // the stage', '  // the stage', 'immersive'],
  immersiveEyeNotTold: ['app.js', 'lobbyOwns: map => musicImmersive || ', 'lobbyOwns: map => ', 'immersive'],
  immersiveButtonUnwired: ['app.js', 'odinRblStage.immersive(on); setMusicImmersive(on); }', 'odinRblStage.immersive(on); }', 'immersive'],
  immersiveLeftKept: ['app.js', 'odinRblStage?.cameraReset?.(); setMusicImmersive(false); pageUncovered(); }', 'odinRblStage?.cameraReset?.(); pageUncovered(); }', 'immersive'],
};
async function open(before, mutant) {
  const s = await openSightPage();
  await s.page.route('**/ro/client/bgm/**', route => route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() })); // so #bgm really plays
  if (mutant) {
    const [file, from, to] = MUTANTS[mutant], source = readFileSync(new URL(file, DASH), 'utf8');
    assert.equal(source.split(from).length, 2, `mutation anchor ${mutant}`);
    await s.page.route(url => url.pathname === `/${file}`, route => route.fulfill({ status: 200, contentType: 'text/javascript', body: source.replace(from, () => to) }));
  }
  await before?.(s);
  try { await s.enter({}); } catch (error) { await s.close(); throw error; }
  return s;
}
const SCENARIOS = {};
async function runScenario(key, mutant) {
  const { run, before } = SCENARIOS[key], s = await open(before, mutant);
  // The stand-in sends no heartbeat: a frame every 5 s keeps the stream live (state-sse 15 s window), or the page reopens it and the stand-in's full puts it back on prt_fild08.
  const live = setInterval(() => s.delta({ hp: [100, 100] }), 5000);
  try { await run(s); assert.deepEqual(s.errors, [], 'no page error'); } finally { clearInterval(live); await s.close(); }
}
const page = (key, name, run, before) => { SCENARIOS[key] = { run, before }; test(name, { timeout: 400000 }, () => runScenario(key)); }; // bgm-loop: each end waits for the track's length; a loaded machine took over 180 s
const bgm = s => s.evaluate(() => ({ src: document.querySelector('#bgm').getAttribute('src'), loop: document.querySelector('#bgm').loop, onended: typeof document.querySelector('#bgm').onended }));
const playing = (s, src) => s.until(`#bgm plays ${src}`, () => s.evaluate(want => { const a = document.querySelector('#bgm'); return a.getAttribute('src') === want && !a.paused; }, src));
async function moveTo(s, map) {
  s.delta({ map, x: 10, y: 10 });
  await s.until(`the page is on ${map}`, () => s.evaluate(name => lastState?.character?.map === name, map));
  await s.settled();
  return bgm(s);
}
// The track ends (the element's own 'ended'; a list plays with loop off, so the browser sends it at the end of each file). bgm-loop: the end of the file
// itself (a seek to it), as an 'ended' before 10 s of the track is a cut stream, not its end (test-g211-bgm-loop-browser early).
async function ended(s) {
  if (!(await s.evaluate(() => document.querySelector('#bgm').loop))) await s.until('the track\'s length is known', () => s.evaluate(() => Number.isFinite(document.querySelector('#bgm').duration)));
  await s.evaluate(() => new Promise(resolve => {
    const a = document.querySelector('#bgm');
    if (a.loop) { a.dispatchEvent(new Event('ended')); return resolve(); } // looped: the browser never sends it; the handler is checked
    a.addEventListener('ended', () => resolve(), { once: true });
    a.currentTime = a.duration;
  }));
  return bgm(s);
}
// tw-bgm: the end without waiting the served file out (route responses do not seek: each real end costs its 30 s). The element reads 15 s in, past
// MUSIC_REAL_END_S, and sends its own 'ended' (as 'stale' does): the same handler a real end runs.
async function skip(s) {
  await s.evaluate(() => { const a = document.querySelector('#bgm'); Object.defineProperty(a, 'currentTime', { configurable: true, get: () => 15 });
    try { a.dispatchEvent(new Event('ended')); } finally { delete a.currentTime; } });
  return bgm(s);
}
async function walkList(s, map, want = expected(map), end = ended) {
  const first = await bgm(s);
  assert.deepEqual(first, { src: want[0], loop: false, onended: 'function' }, `${map}: the list's first track, not looped (the next comes on ended)`);
  await playing(s, want[0]);
  for (const next of [...want.slice(1), want[0]]) {
    const now = await end(s);
    assert.equal(now.src, next, `${map}: ended -> ${next}`);
    await playing(s, next);
  }
}

page('lists', 'hub-bgm: the South Gate plays its two tracks in turn, the World Tree its seven (TalesWeaver 01, 04, then the five) in order and around; another map plays its own track; back on a list it starts again', async s => {
  assert.equal(await s.evaluate(() => lastState?.character?.map), 'prt_fild08', 'the page enters on the South Gate');
  assert.deepEqual(expected('prt_fild08'), ['/ro/client/bgm/g108-one-step-closer.mp3', '/ro/client/bgm/12-streamside.mp3']);
  await walkList(s, 'prt_fild08');
  await moveTo(s, 'g8l_hub');
  assert.deepEqual(expected('g8l_hub').slice(0, 2), ['/ro/client/bgm/tw-login_bgm.42813e54e4bff988.mp3', '/ro/client/bgm/tw-0002.ab78b80d81946e9c.mp3'], 'tw-bgm: TalesWeaver 01, then 04');
  assert.equal(expected('g8l_hub').length, 7, 'then the five of 10/09');
  await walkList(s, 'g8l_hub', expected('g8l_hub'), skip); // seven: their ends without waiting each file out (the South Gate's above are real ends)
  await ended(s); // mid-list (the second track) when the player leaves
  assert.deepEqual(await moveTo(s, 'prontera'), { src: original('prontera'), loop: true, onended: 'object' }, 'another map: its client-table track, looped, no list');
  assert.deepEqual(await ended(s), { src: original('prontera'), loop: true, onended: 'object' }, 'an ended there advances nothing');
  assert.deepEqual(await moveTo(s, 'g8l_hub'), { src: expected('g8l_hub')[0], loop: false, onended: 'function' }, 'back on the World Tree: its first track again');
  await ended(s);
  assert.deepEqual(await moveTo(s, 'prt_fild08'), { src: expected('prt_fild08')[0], loop: false, onended: 'function' }, 'the South Gate from the World Tree: its first track');
  assert.deepEqual(await moveTo(s, 'pay_fild01'), { src: original('pay_fild01'), loop: true, onended: 'object' }, 'a field without a list: its own track');
});
page('stale', 'hub-bgm: the same list map again keeps the track it is on; an ended of a list that was left does not move the new map\'s music', async s => {
  await moveTo(s, 'g8l_hub');
  await ended(s); await ended(s);
  const third = expected('g8l_hub')[2];
  assert.equal((await bgm(s)).src, third);
  await s.evaluate(() => setMusicContext('g8l_hub')); // a state push on the same map
  assert.equal((await bgm(s)).src, third, 'the same map: the track goes on');
  const stale = await s.evaluate(() => { globalThis.__stale = document.querySelector('#bgm').onended; return typeof globalThis.__stale; });
  assert.equal(stale, 'function');
  await moveTo(s, 'prt_fild08');
  await s.until('the track length is known', () => s.evaluate(() => Number.isFinite(document.querySelector('#bgm').duration)));
  await s.evaluate(() => { // the World Tree's ended handler, late, with the South Gate's track 15 s in (bgm-loop: past 10 s, as a real end; this served file does not seek)
    const a = document.querySelector('#bgm');
    Object.defineProperty(a, 'currentTime', { configurable: true, get: () => 15 });
    try { globalThis.__stale.call(a); } finally { delete a.currentTime; }
  });
  assert.equal((await bgm(s)).src, expected('prt_fild08')[0], 'a late ended of the World Tree list leaves the South Gate list where it is');
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) { // not maps: no list, the client table's answer (no row: 01)
    // set and read in one task of the page: a full (the stream reopened when the 5 s keep-alive came late under load) puts the music back on the state's map (app.js applyStateBody), and it landed between two evaluates
    const got = await s.evaluate(value => { setMusicContext(value); const a = document.querySelector('#bgm'); return { src: a.getAttribute('src'), loop: a.loop, onended: typeof a.onended }; }, name);
    assert.deepEqual(got, { src: product.root + product.files['01.mp3'], loop: true, onended: 'object' }, name);
  }
});
// The page hands the eye's stage which maps are the lobby's (loadOdinRblStage music.lobbyOwns). The stage module is replaced by a recorder of its options;
// what the real stage does with the answer is test-g211-odin-rbl-music.mjs (lobbyowns, real Legacy BGM).
page('eye', 'hub-bgm: the eye is told the World Tree and the South Gate are the lobby\'s music, and no other map or name', async s => {
  const options = await s.evaluate(async () => {
    await loadOdinRblStage();
    const owns = globalThis.__stageOptions?.music?.lobbyOwns;
    return typeof owns !== 'function' ? null : (['g8l_hub', 'prt_fild08', 'yggdrasil01', 'prontera', 'pay_fild01', 'title', '', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'G8L_HUB', 'g8l_hub.rsw']
      .map(name => [name, owns(name)]).concat([['null', owns(null)], ['undefined', owns(undefined)]])); // pairs: a __proto__ key does not survive an object
  });
  const no = ['yggdrasil01', 'prontera', 'pay_fild01', 'title', '', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'G8L_HUB', 'g8l_hub.rsw', 'null', 'undefined'];
  assert.deepEqual(options, [['g8l_hub', true], ['prt_fild08', true], ...no.map(name => [name, false])]);
}, async s => {
  await s.page.route(url => url.pathname === '/ro/client/rbl/scope.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ scope: { maps: [] } }) }));
  const recorder = `export function createRblStage(options) { globalThis.__stageOptions = options;
    return new Proxy({}, { get: (_, key) => (key === 'then' || key === 'canvas' ? undefined : () => undefined) }); }`;
  await s.page.route('**/odin-rbl-bundle/odin-rbl-stage.js', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: recorder }));
});

// tw-bgm: 沉浸模式 through full screen's own callbacks (app.js loadOdinExplore: immersive, left). Full screen, the explore layer and the stage are
// recorders here (the stage's answer to lobbyOwns is test-g211-odin-rbl-music lobbyowns; the button itself test-g211-odin-immersive-legacy).
page('immersive', 'tw-bgm: 沉浸模式 plays 01, 04, 10 on the World Tree, the map\'s own music then 08, 09 on a hunt, around; off gives the map its list again', async s => {
  const fs = await s.until('full screen is made', () => s.evaluate(async () => { await loadOdinRblStage(); loadOdinExplore(); return Boolean(globalThis.__fsOptions); }));
  assert.ok(fs);
  const toggle = async on => s.evaluate(value => { const before = globalThis.__stageCalls.filter(k => k === 'syncVolume').length;
    if (value) globalThis.__fsOptions.immersive(true); else globalThis.__fsOptions.left();
    return { asked: globalThis.__stageCalls.filter(k => k === 'syncVolume').length - before, owns: globalThis.__stageOptions.music.lobbyOwns('pay_fild01') }; }, on);
  assert.deepEqual(tour, ['/ro/client/bgm/tw-login_bgm.42813e54e4bff988.mp3', '/ro/client/bgm/tw-0002.ab78b80d81946e9c.mp3', '/ro/client/bgm/tw-0011.48f7f665091afe33.mp3']);
  assert.deepEqual(huntAdded, ['/ro/client/bgm/tw-0180.03ebe01a626d8f9d.mp3', '/ro/client/bgm/tw-0087.fdbf149a027b24a7.mp3']);
  assert.equal(await s.evaluate(() => lastState?.character?.map), 'prt_fild08');
  await skip(s); // the South Gate's second track when 沉浸模式 comes on
  assert.deepEqual(await toggle(true), { asked: 1, owns: true }, 'on: the stage asks again and every map is the lobby\'s');
  await walkList(s, 'prt_fild08', [...expected('prt_fild08'), ...huntAdded], skip); // a hunt on a map with its own list: that list, then 08, 09
  await moveTo(s, 'pay_fild01');
  await walkList(s, 'pay_fild01', [original('pay_fild01'), ...huntAdded], skip);
  assert.equal(product.tracks['niflxmas.rsw'], null, 'a map the client table leaves silent');
  await moveTo(s, 'niflxmas');
  await walkList(s, 'niflxmas', huntAdded, skip);
  await moveTo(s, 'g8l_hub');
  await walkList(s, 'g8l_hub', tour, skip);
  await skip(s); // 04
  const title = await s.evaluate(() => { setMusicContext('title'); const a = document.querySelector('#bgm'); return { src: a.getAttribute('src'), loop: a.loop }; });
  assert.deepEqual(title, { src: product.root + product.files['01.mp3'], loop: true }, 'the title screen keeps its own track');
  await s.evaluate(() => setMusicContext('g8l_hub'));
  assert.equal((await bgm(s)).src, tour[0]);
  await skip(s); // 04 when 沉浸模式 goes off
  assert.deepEqual(await toggle(false), { asked: 1, owns: false }, 'off (full screen left): the stage asks again, other maps are Legacy\'s again');
  assert.deepEqual(await bgm(s), { src: expected('g8l_hub')[0], loop: false, onended: 'function' }, 'off on the World Tree: its own list from TalesWeaver 01');
  await skip(s);
  await toggle(true);
  assert.deepEqual(await bgm(s), { src: tour[0], loop: false, onended: 'function' }, 'on again mid-list: the tour from 01');
}, async s => {
  await s.page.route(url => url.pathname === '/ro/client/rbl/scope.json', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ scope: { maps: [] } }) }));
  const stage = `export function createRblStage(options) { globalThis.__stageOptions = options; globalThis.__stageCalls = [];
    return new Proxy({}, { get: (_, key) => (key === 'then' || key === 'canvas' ? undefined : () => { globalThis.__stageCalls.push(String(key)); }) }); }`;
  await s.page.route('**/odin-rbl-bundle/odin-rbl-stage.js', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: stage }));
  await s.page.route('**/odin-fullscreen.mjs', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: 'export function createOdinFullscreen(options) { globalThis.__fsOptions = options; return {}; }' }));
  await s.page.route('**/odin-explore.mjs', route => route.fulfill({ status: 200, contentType: 'text/javascript',
    body: 'export function createOdinExplore() { return new Proxy({}, { get: (_, key) => (key === \'then\' ? undefined : () => undefined) }); }' }));
});

test('hub-bgm: each judgment of the lists has a mutant that turns its scenario red', { timeout: 1500000 }, async () => {
  for (const [mutant, [file, from, , key]] of Object.entries(MUTANTS)) {
    assert.equal(readFileSync(new URL(file, DASH), 'utf8').split(from).length, 2, `mutation anchor ${mutant}`); // a lost anchor is not a kill
    await assert.rejects(runScenario(key, mutant), error => { console.log(`mutant ${mutant} (${key}) killed: ${String(error.message).split('\n')[0]}`); return true; });
  }
});
