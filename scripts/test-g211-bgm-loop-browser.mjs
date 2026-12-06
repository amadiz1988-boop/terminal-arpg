/* eslint-disable no-undef -- page.evaluate bodies run in the page, where app.js's globals live */
// G8L-211 bgm-loop on the shipped page in a real browser (index.html and the whole app.js against odin-sight-browser's stand-in for Native's push).
// 12/06 Tokyo log (g211-net-fixes meas/m7-*, repeat-fetch.txt): a muted iPhone fetched the South Gate's two tracks 76 times a minute and the World Tree's five
// 17-19 times each, because an 'ended' a moment after each load moved the list on at once; the player's own probe went to 484-758 ms.
// Rules (Legacy Audio/BGM.js: :111/:127 nothing is loaded while Preferences.BGM.play is off, :99 the same file is not asked again; no retry at all):
//   muted -> no music request, no src; unmuted -> the map's track once. The same track is never asked again by pushes or fulls (a new stream's first frame).
//   An 'ended' before 10 s of the track, or an error, waits 2, 4, 8 s and asks for the same track again (a list does not move on), then the music rests
//   until the next map. ?bgmdbg=1 keeps #bgm's events in localStorage only; without it nothing is kept. Every wait is bounded by a condition.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { closeSharedBrowser, openSightPage } from './lib/odin-sight-browser.mjs';
import { OUTPUT_PATH, readOutput } from './gen-map-bgm-table.mjs';

after(closeSharedBrowser);
const repo = new URL('../', import.meta.url);
const product = readOutput(readFileSync(new URL(OUTPUT_PATH, repo), 'utf8'));
const original = map => product.root + product.files[product.tracks[`${map}.rsw`]];
const lists = JSON.parse(readFileSync(new URL('docs/ro-user-map-music-g108.json', repo), 'utf8')).playlists;
const GATE = lists.prt_fild08.map(file => (file === '12-streamside.mp3' ? original('prt_fild08') : `/ro/client/bgm/${file}`)); // [One Step Closer, the map's own 12]
const WAIT = 10000; // 8 s is the last backoff: nothing more comes within this
function silentWav() { // 30 s: no file ends by itself during a step
  const samples = 8000 * 30, bytes = Buffer.alloc(44 + samples, 128);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28); bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples, 40);
  return bytes;
}
const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const MUTANTS = {
  mutedLoads: ['  if (!musicAudible()) { // muted', '  if (false) { // muted', 'muted'],
  unmuteNotLoaded: ['  if (musicAudible() !== (currentMusic !== null)) setMusicContext(musicContext);', '', 'muted'],
  masterZeroLoads: ['audioPrefs.musicVolume > 0 && masterGain() > 0', 'audioPrefs.musicVolume > 0', 'muted'],
  mutedStillPlays: ['currentMusic !== null && !odinRblStage?.lobbyHeld())', '!odinRblStage?.lobbyHeld())', 'muted'],
  sameTrackReloads: ['  if (source === currentMusic) {', '  if (false) {', 'same'],
  earlyEndAdvances: ['    if (bgm.currentTime < MUSIC_REAL_END_S) return void musicFailed();\n', '', 'early'],
  noBackoff: ['MUSIC_RETRY_MS = [2000, 4000, 8000]', 'MUSIC_RETRY_MS = [0, 0, 0]', 'early'],
  oneFailureTwice: ['  if (musicRetryTimer) return;', '  if (false) return;', 'early'],
  realEndKeepsFailures: ['    musicFailures = 0;\n    musicPlaylistIndex', '    musicPlaylistIndex', 'early'],
  mapKeepsFailures: ['if (context !== musicContext) { musicContext = context; musicFailures = 0;', 'if (context !== musicContext) { musicContext = context;', 'early'],
  noCap: ['  if (musicFailures >= MUSIC_RETRY_MS.length) return;\n', '', 'error'],
  errorNotRetried: ['  bgm.onerror = () => musicFailed();\n', '', 'error'],
  bgmdbgAlways: ['  if (!/[?&]bgmdbg=1(&|$)/.test(location.search)) return;', '', 'muted'],
  bgmdbgOneRow: ['rows: [...load(), row].slice(-BGMDBG_ROWS)', 'rows: [row]', 'debug'],
  retryOutlivesMap: ['musicFailures = 0; clearTimeout(musicRetryTimer); musicRetryTimer = 0; }', 'musicFailures = 0; musicRetryTimer = 0; }', 'error'],
};
const muted = { musicEnabled: true, soundEnabled: true, muted: true, musicVolume: 50, soundVolume: 50, masterVolume: 100 };
async function open({ prefs = null, fail = () => false, debug = false, mutant = null } = {}) {
  const s = await openSightPage();
  s.music = []; // every music request the page makes: [path, ms since the page opened]
  const t0 = Date.now();
  await s.page.route('**/ro/client/bgm/**', route => {
    const path = new URL(route.request().url()).pathname;
    s.music.push([path, Date.now() - t0]);
    return fail(path) ? route.fulfill({ status: 500, body: '' }) : route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() });
  });
  if (debug) await s.page.addInitScript(() => history.replaceState(null, '', '/?bgmdbg=1')); // as the player opens the page with it
  if (prefs) await s.page.addInitScript(value => localStorage.setItem('ro-audio', value), JSON.stringify(prefs));
  if (mutant) {
    const [from, to] = MUTANTS[mutant], source = readFileSync(new URL('app.js', DASH), 'utf8');
    assert.equal(source.split(from).length, 2, `mutation anchor ${mutant}`);
    await s.page.route(url => url.pathname === '/app.js', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: source.replace(from, () => to) }));
  }
  try { await s.enter({}); } catch (error) { await s.close(); throw error; }
  return s;
}
const SCENARIOS = {};
async function runScenario(key, mutant) {
  const { run, options } = SCENARIOS[key], s = await open({ ...options, mutant });
  // The stand-in sends no heartbeat: a frame every 5 s keeps the stream live (state-sse 15 s window), or the page reopens it and the stand-in's full puts it back on prt_fild08.
  const live = setInterval(() => s.delta({ hp: [100, 100] }), 5000);
  try { await run(s); assert.deepEqual(s.errors, [], 'no page error'); } finally { clearInterval(live); await s.close(); }
}
const scenario = (key, name, options, run) => { SCENARIOS[key] = { run, options }; test(name, { timeout: 180000 }, () => runScenario(key)); };
const src = s => s.evaluate(() => document.querySelector('#bgm').getAttribute('src'));
const playing = (s, want) => s.until(`#bgm plays ${want}`, () => s.evaluate(w => { const a = document.querySelector('#bgm'); return a.getAttribute('src') === w && !a.paused && Number.isFinite(a.duration); }, want));
const count = (s, path) => s.music.filter(([p]) => p === path).length;
const quiet = ms => new Promise(resolve => setTimeout(resolve, ms)); // a stretch in which nothing may be asked (the absence is the assertion)
async function moveTo(s, map) {
  s.delta({ map, x: 10, y: 10 });
  await s.until(`the page is on ${map}`, () => s.evaluate(name => lastState?.character?.map === name, map));
  await s.settled();
}
const early = s => s.evaluate(() => document.querySelector('#bgm').dispatchEvent(new Event('ended'))); // iOS's 'ended' a moment after the load (currentTime < 10)
async function realEnd(s) {
  await s.evaluate(() => new Promise(resolve => { const a = document.querySelector('#bgm'); a.addEventListener('ended', () => resolve(), { once: true }); a.currentTime = a.duration; }));
}
// The next request of `path` after `since` requests of it, and when it came.
async function nextAsk(s, path, since) {
  await s.until(`request ${since + 1} of ${path}`, () => count(s, path) > since, WAIT + 5000);
  return s.music.filter(([p]) => p === path)[since][1];
}

scenario('muted', 'bgm-loop: muted, no music file is asked or set through entry, pushes, a full and map changes; unmuting asks the map\'s track once; muting lets it go', { prefs: muted }, async s => {
  for (let i = 0; i < 5; i++) s.delta({ hp: [100 - i, 100] });
  s.full();
  await s.settled(); // a full is what a new stream sends first (a reconnect is a re-entry; applyStateBody applies it as any full)
  await moveTo(s, 'prontera');
  await moveTo(s, 'g8l_hub');
  await moveTo(s, 'prontera');
  await s.evaluate(() => document.dispatchEvent(new PointerEvent('pointerdown'))); // a gesture: unlockAudio
  await quiet(1500);
  assert.deepEqual(s.music, [], 'muted: no music request at all');
  assert.equal(await src(s), null, 'muted: #bgm has no source');
  assert.equal(await s.evaluate(() => document.querySelector('#bgm').paused), true, 'muted: nothing plays');
  assert.equal(await s.evaluate(() => document.querySelector('#bgm').preload), 'none', 'a source set is not fetched before it plays');
  await s.evaluate(() => window.roAudio.set({ muted: false }));
  await playing(s, original('prontera'));
  await quiet(1000);
  assert.deepEqual(s.music.map(([p]) => p), [original('prontera')], 'unmuted: the map\'s track, once');
  await s.evaluate(() => window.roAudio.set({ muted: true }));
  assert.equal(await src(s), null, 'muted again: the source is let go');
  await s.evaluate(() => window.roAudio.set({ muted: false, musicEnabled: false }));
  await moveTo(s, 'pay_fild01');
  assert.equal(await src(s), null, 'music off is muted too');
  await s.evaluate(() => window.roAudio.set({ musicEnabled: true, masterVolume: 0 }));
  assert.equal(await src(s), null, 'the master slider at 0 is muted too');
  assert.deepEqual(s.music.map(([p]) => p), [original('prontera')]);
  assert.deepEqual(await s.evaluate(() => [localStorage.getItem('ghost-island.bgmdbg.v1'), document.querySelector('.bgmdbg-export')]), [null, null], 'without ?bgmdbg=1 nothing is kept');
});

scenario('same', 'bgm-loop: the track that plays is not asked again by pushes, a full, the same map again or a gesture', {}, async s => {
  await playing(s, GATE[0]);
  const before = s.music.length;
  for (let i = 0; i < 5; i++) s.delta({ hp: [100 - i, 100] });
  s.full();
  await s.settled(); // a full is what a new stream sends first (a reconnect is a re-entry; applyStateBody applies it as any full)
  await s.evaluate(() => { setMusicContext('prt_fild08'); setMusicContext(musicMapContext()); document.dispatchEvent(new PointerEvent('pointerdown')); });
  await quiet(1500);
  assert.equal(await src(s), GATE[0]);
  assert.equal(s.music.length, before, 'no new music request');
});

scenario('early', 'bgm-loop: an ended before 10 s of the track waits 2, 4, 8 s, asks for the same track again and then rests until the next map; one load\'s failure counts once; a real end moves on at once and clears the count', {}, async s => {
  await playing(s, GATE[0]);
  const loaded = s.music.at(-1)[1];
  await early(s); await early(s); // one load's two signals: one failure
  await quiet(1000);
  assert.deepEqual([await src(s), count(s, GATE[0]), count(s, GATE[1])], [GATE[0], 1, 0], 'nothing asked at once, and the list does not move on');
  const first = await nextAsk(s, GATE[0], 1);
  assert.ok(first - loaded >= 1900, `first wait ${first - loaded} ms`);
  await playing(s, GATE[0]);
  await quiet(3500);
  assert.deepEqual([count(s, GATE[0]), count(s, GATE[1])], [2, 0], 'the two signals of one load were one retry, of the same track');
  await realEnd(s); // the whole of the track: on at once, and the count starts again
  await playing(s, GATE[1]);
  const times = [s.music.at(-1)[1]];
  for (let i = 0; i < 3; i++) {
    const asked = count(s, GATE[1]);
    await early(s);
    times.push(await nextAsk(s, GATE[1], asked));
    await playing(s, GATE[1]);
    assert.ok(times[i + 1] - times[i] >= [1900, 3900, 7900][i], `wait ${i + 1}: ${times[i + 1] - times[i]} ms`);
  }
  const asked = s.music.length;
  await early(s);
  await quiet(WAIT);
  assert.equal(s.music.length, asked, 'after the third retry the music rests');
  assert.equal(count(s, GATE[0]), 2, 'the list never moved on by an early end');
  await moveTo(s, 'prontera');
  await playing(s, original('prontera'));
  await moveTo(s, 'prt_fild08');
  await playing(s, GATE[0]);
  const gate = s.music.length;
  await early(s);
  await s.until('the next map retries again', () => s.music.length > gate, WAIT);
});

scenario('debug', 'bgm-loop: ?bgmdbg=1 keeps #bgm\'s events (time, position, length, buffered, states) in localStorage and a link saves them; no request is added', { debug: true }, async s => {
  await playing(s, GATE[0]);
  await early(s);
  const rows = await s.until('the ended row', () => s.evaluate(() => {
    const v = JSON.parse(localStorage.getItem('ghost-island.bgmdbg.v1') ?? 'null');
    return v?.rows?.some(row => row.type === 'ended') ? v.rows : null;
  }));
  for (const type of ['loadstart', 'playing', 'ended']) assert.ok(rows.some(row => row.type === type && row.src === GATE[0]), type);
  const ended = rows.find(row => row.type === 'ended');
  assert.deepEqual(Object.keys(ended).sort(), ['at', 'buffered', 'currentTime', 'duration', 'error', 'networkState', 'online', 'readyState', 'src', 'type']);
  assert.ok(Array.isArray(ended.buffered) && ended.buffered.length > 0 && ended.duration > 0 && typeof ended.at === 'number');
  const saved = await s.evaluate(async () => {
    const link = document.querySelector('.bgmdbg-export');
    link.dispatchEvent(new MouseEvent('click', { cancelable: true })); // the handler fills href; a cancelled click downloads nothing here
    return { download: link.download, data: JSON.parse(await (await fetch(link.href)).text()) };
  });
  assert.match(saved.download, /^bgmdbg-\d+\.json$/);
  assert.ok(saved.data.rows.length >= rows.length && saved.data.ua, 'the saved file holds the kept rows');
  assert.deepEqual(s.requests.filter(r => /bgmdbg/.test(r.path)), [], 'nothing is uploaded');
  assert.equal(count(s, GATE[0]), 1, 'no music request added (the track was asked once)');
});

scenario('error', 'bgm-loop: a track that fails is asked again after 2, 4, 8 s and then no more; a retry waiting when the map changes is dropped', { fail: path => path.includes('one-step-closer') }, async s => {
  const path = GATE[0];
  await s.until('the first failure', () => count(s, path) >= 1);
  const times = [s.music.find(([p]) => p === path)[1]];
  for (let i = 1; i <= 3; i++) times.push(await nextAsk(s, path, i));
  for (let i = 1; i <= 3; i++) assert.ok(times[i] - times[i - 1] >= [1900, 3900, 7900][i - 1], `wait ${i}: ${times[i] - times[i - 1]} ms`);
  await quiet(WAIT);
  assert.equal(count(s, path), 4, 'three retries, then no more');
  await moveTo(s, 'prontera');
  await playing(s, original('prontera'));
  await moveTo(s, 'prt_fild08'); // fails again; its retry waits 2 s
  await s.until('the failure on arrival', () => count(s, path) >= 5);
  await moveTo(s, 'prontera');
  await quiet(3000);
  assert.equal(count(s, path), 5, 'the retry of the map that was left is dropped');
  assert.equal(await src(s), original('prontera'));
});

test('bgm-loop: each judgment has a mutant that turns its scenario red', { timeout: 1500000 }, async () => {
  for (const [mutant, [from, , key]] of Object.entries(MUTANTS)) {
    assert.equal(readFileSync(new URL('app.js', DASH), 'utf8').split(from).length, 2, `mutation anchor ${mutant}`); // a lost anchor is not a kill
    await assert.rejects(runScenario(key, mutant), error => { console.log(`mutant ${mutant} (${key}) killed: ${String(error.message).split('\n')[0]}`); return true; });
  }
});
