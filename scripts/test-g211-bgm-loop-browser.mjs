/* eslint-disable no-undef -- page.evaluate bodies run in the page, where app.js's globals live */
// G8L-211 bgm-loop on the shipped page in a real browser (index.html and the whole app.js against odin-sight-browser's stand-in for Native's push).
// 12/06 Tokyo log (g211-net-fixes meas/m7-*, repeat-fetch.txt): a muted iPhone fetched the South Gate's two tracks 76 times a minute and the World Tree's five
// 17-19 times each, because an 'ended' a moment after each load moved the list on at once; the player's own probe went to 484-758 ms.
// Rules (Legacy Audio/BGM.js: :111/:127 nothing is loaded while Preferences.BGM.play is off, :99 the same file is not asked again; no retry at all):
//   muted -> no music request, no src; unmuted -> the map's track once. The same track is never asked again by pushes or fulls (a new stream's first frame).
//   An 'ended' before 10 s of the track, or an error, waits a minute and goes on with the same track from where it stopped (a list does not move on);
//   a second failure lets the file go and the music rests until the next map (R3, R92 public-net run: 2, 4, 8 s retries fetched one file 4 times in
//   5 minutes). The minutes run on the page's own clock (Playwright page.clock). ?bgmdbg=1 keeps #bgm's events in localStorage only; without it nothing
//   is kept. Every wait is bounded by a condition.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { closeSharedBrowser, openSightPage } from './lib/odin-sight-browser.mjs';
import { OUTPUT_PATH, readOutput } from './gen-map-bgm-table.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

after(closeSharedBrowser);
const repo = new URL('../', import.meta.url);
const product = readOutput(readFileSync(new URL(OUTPUT_PATH, repo), 'utf8'));
const original = map => product.root + product.files[product.tracks[`${map}.rsw`]];
const lists = JSON.parse(readFileSync(new URL('docs/ro-user-map-music-g108.json', repo), 'utf8')).playlists;
const GATE = lists.prt_fild08.map(file => (file === '12-streamside.mp3' ? original('prt_fild08') : `/ro/client/bgm/${file}`)); // [One Step Closer, the map's own 12]
const MINUTE = 60000, FIVE_MINUTES = 5 * MINUTE;
function silentWav() { // 120 s: no file ends by itself during a scenario
  const samples = 8000 * 120, bytes = Buffer.alloc(44 + samples, 128);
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
  noBackoff: ['MUSIC_RETRY_MS = [60000]', 'MUSIC_RETRY_MS = [2000]', 'early'],
  twoRetries: ['MUSIC_RETRY_MS = [60000]', 'MUSIC_RETRY_MS = [60000, 60000]', 'early'],
  oneFailureTwice: ['  if (musicRetryTimer) return;', '  if (false) return;', 'early'],
  realEndKeepsFailures: ['    musicFailures = 0;\n    musicPlaylistIndex', '    musicPlaylistIndex', 'early'],
  mapKeepsFailures: ['if (context !== musicContext) { musicContext = context; musicFailures = 0;', 'if (context !== musicContext) { musicContext = context;', 'early'],
  mapKeepsResting: [' musicResting = false; clearTimeout', ' clearTimeout', 'early'],
  noCap: ['  if (musicFailures >= MUSIC_RETRY_MS.length) {', '  if (false) {', 'error'],
  restKeepsFile: ['    bgm.pause(); bgm.removeAttribute(\'src\'); bgm.load();\n    return;', '    return;', 'early'],
  restNotQuiet: ['  if (musicResting) return;', '', 'early'],
  wholeFileRetry: ['    bgm.load(); // muted meanwhile: #bgm has no src, nothing is asked\n    bgm.currentTime = at;\n    unlockAudio();', '    currentMusic = null; setMusicContext(musicContext);', 'early'], // #793's retry
  noResume: ['    bgm.currentTime = at;\n', '', 'early'],
  retryNotPlayed: ['    bgm.currentTime = at;\n    unlockAudio();', '    bgm.currentTime = at;', 'early'],
  errorNotRetried: ['  bgm.onerror = () => musicFailed();\n', '', 'error'],
  bgmdbgAlways: ['  if (!/[?&]bgmdbg=1(&|$)/.test(location.search)) return;', '', 'muted'],
  bgmdbgOneRow: ['rows: [...load(), row].slice(-BGMDBG_ROWS)', 'rows: [row]', 'debug'],
  retryOutlivesMap: ['clearTimeout(musicRetryTimer); musicRetryTimer = 0; }', 'musicRetryTimer = 0; }', 'error'],
};
const muted = { musicEnabled: true, soundEnabled: true, muted: true, musicVolume: 50, soundVolume: 50, masterVolume: 100 };
async function open({ prefs = null, fail = () => false, debug = false, clock = false, mutant = null } = {}) {
  const s = await openSightPage({ clock });
  s.music = []; // every music request the page makes: [path, ms since the page opened, its Range]
  const t0 = Date.now(), wav = silentWav();
  await s.page.route('**/ro/client/bgm/**', route => {
    const path = new URL(route.request().url()).pathname, range = route.request().headers().range ?? null;
    s.music.push([path, Date.now() - t0, range]);
    if (fail(path)) return route.fulfill({ status: 500, body: '' });
    // As the production server (Caddy) answers a Range: without it the browser cannot seek in what it has not yet received.
    const [, from = '0', to = ''] = /^bytes=(\d+)-(\d*)$/.exec(range ?? '') ?? [], start = Number(from), end = to ? Number(to) : wav.length - 1;
    return route.fulfill({ status: range ? 206 : 200, body: wav.subarray(start, end + 1),
      headers: { 'content-type': 'audio/wav', 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${start}-${end}/${wav.length}` } : {}) } });
  });
  if (debug) await s.page.addInitScript(() => history.replaceState(null, '', '/?bgmdbg=1')); // as the player opens the page with it
  if (prefs) await s.page.addInitScript(value => localStorage.setItem('ro-audio', value), JSON.stringify(prefs));
  if (mutant) {
    const [from, to] = MUTANTS[mutant], source = playerPageSource();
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
  // On the page's own clock (options.clock) advance() sends those frames itself, and a stretch may be meant to have none.
  const live = options.clock ? 0 : setInterval(() => s.delta({ hp: [100, 100] }), 5000);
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
// Cut off 5 s into the track (the track may have played longer in real time meanwhile; the cut is where it stopped).
const cut = s => s.evaluate(() => { const a = document.querySelector('#bgm'); a.currentTime = 5; a.dispatchEvent(new Event('ended')); });
async function realEnd(s) {
  await s.evaluate(() => new Promise(resolve => { const a = document.querySelector('#bgm'); a.addEventListener('ended', () => resolve(), { once: true }); a.currentTime = a.duration; }));
}
// The page's clock moves on by `ms` (page.clock), 4 s at a time with a frame in between, as a live stream keeps coming (state-sse 15 s window).
// The clock is held meanwhile (pauseAt), so the page's own time is exactly `ms` more however slow the machine is; due timers fire once per jump.
async function advance(s, ms, { frames = true } = {}) {
  await s.page.clock.pauseAt(await s.evaluate(() => Date.now() + 1000)); // a moment ahead: the clock still runs while this is asked
  for (let left = ms; left > 0; left -= 4000) {
    await s.page.clock.fastForward(Math.min(4000, left));
    if (!frames) continue;
    s.delta({ hp: [100, 100] });
    await s.settled();
  }
  await s.page.clock.resume();
}
const position = s => s.evaluate(() => document.querySelector('#bgm').currentTime);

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

scenario('early', 'bgm-loop R3: an ended before 10 s of the track (cut off) waits a minute and goes on with the same track from where it stopped; cut once, the file is asked at most twice in 5 minutes; cut twice, it is let go and nothing more is asked on this map; a real end or the next map starts the count again', { clock: true }, async s => {
  await playing(s, GATE[0]);
  await cut(s); await early(s); // one load's two signals: one failure
  await advance(s, MINUTE - 6000);
  assert.deepEqual([await src(s), count(s, GATE[0]), count(s, GATE[1])], [GATE[0], 1, 0], 'nothing asked within the minute, and the list does not move on');
  await advance(s, 8000, { frames: false }); // no push meanwhile: the retry itself plays the track (an idle player may get none for long)
  await s.until('the one retry', () => count(s, GATE[0]) === 2);
  await playing(s, GATE[0]);
  assert.ok(await position(s) >= 5, 'the retry goes on from where it stopped, not from the start');
  await advance(s, FIVE_MINUTES - MINUTE - 2000);
  assert.deepEqual([count(s, GATE[0]), count(s, GATE[1])], [2, 0], 'cut once: the same file at most twice in 5 minutes');
  await cut(s); // cut again
  assert.equal(await src(s), null, 'the second failure lets the file go');
  s.full();
  await s.settled();
  await s.evaluate(() => { setMusicContext(musicMapContext()); document.dispatchEvent(new PointerEvent('pointerdown')); });
  await advance(s, FIVE_MINUTES);
  assert.deepEqual([count(s, GATE[0]), count(s, GATE[1]), await src(s)], [2, 0, null], 'cut twice: nothing more on this map (pushes, a full, a gesture, 5 minutes)');
  await moveTo(s, 'prontera');
  await playing(s, original('prontera'));
  await moveTo(s, 'prt_fild08');
  await playing(s, GATE[0]);
  await cut(s);
  await advance(s, MINUTE + 2000);
  await s.until('the next map retries again', () => count(s, GATE[0]) === 4);
  await playing(s, GATE[0]);
  await realEnd(s); // the whole of the track: on at once, and the count starts again
  await playing(s, GATE[1]);
  await cut(s);
  await advance(s, MINUTE + 2000);
  await s.until('a real end cleared the count', () => count(s, GATE[1]) === 2);
  assert.equal(count(s, GATE[0]), 4, 'the list never moved on by an early end');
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

scenario('error', 'bgm-loop R3: a track that fails is asked once more a minute later and then no more on this map; a retry waiting when the map changes is dropped', { clock: true, fail: path => path.includes('one-step-closer') }, async s => {
  const path = GATE[0];
  await s.until('the first failure', () => count(s, path) >= 1);
  await advance(s, MINUTE - 6000);
  assert.equal(count(s, path), 1, 'nothing asked within the minute');
  await advance(s, 8000);
  await s.until('the one retry', () => count(s, path) === 2);
  await advance(s, FIVE_MINUTES);
  assert.equal(count(s, path), 2, 'one retry, then no more');
  await moveTo(s, 'prontera');
  await playing(s, original('prontera'));
  await moveTo(s, 'prt_fild08'); // fails again; its retry waits a minute
  await s.until('the failure on arrival', () => count(s, path) === 3);
  await moveTo(s, 'prontera');
  await playing(s, original('prontera'));
  const asked = s.music.length;
  await advance(s, MINUTE + 2000);
  assert.equal(s.music.length, asked, 'the retry of the map that was left is dropped');
  assert.equal(await src(s), original('prontera'));
});

test('bgm-loop: each judgment has a mutant that turns its scenario red', { timeout: 1500000 }, async () => {
  for (const [mutant, [from, , key]] of Object.entries(MUTANTS)) {
    assert.equal(playerPageSource().split(from).length, 2, `mutation anchor ${mutant}`); // a lost anchor is not a kill
    await assert.rejects(runScenario(key, mutant), error => { console.log(`mutant ${mutant} (${key}) killed: ${String(error.message).split('\n')[0]}`); return true; });
  }
});
