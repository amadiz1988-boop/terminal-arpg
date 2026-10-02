import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

// Runs the real Dashboard music functions against a scripted audio element.
const root = process.cwd();
const app = readFileSync(join(root, 'ops', 'ro-stack', 'dashboard', 'app.js'), 'utf8');
const record = JSON.parse(readFileSync(
  join(root, 'docs', 'project-control', 'custom-bgm-v1-private-assets.json'), 'utf8'));

function slice(startToken) {
  const start = app.indexOf(startToken);
  assert.ok(start >= 0, 'app.js 缺少 ' + startToken);
  let depth = 0;
  if (startToken.startsWith('const')) {
    // A const declaration ends at the first top-level semicolon.
    for (let i = app.indexOf('=', start); i < app.length; i += 1) {
      const ch = app[i];
      if ('{(['.includes(ch)) depth += 1;
      if ('})]'.includes(ch)) depth -= 1;
      if (ch === ';' && depth === 0) return app.slice(start, i + 1);
    }
    throw new Error('無法擷取 ' + startToken);
  }
  for (let i = app.indexOf('{', start); i < app.length; i += 1) {
    const ch = app[i];
    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
    if (depth === 0) return app.slice(start, i + 1);
  }
  throw new Error('無法擷取 ' + startToken);
}

const source = [
  slice('const bgmTrack = '),
  slice('const musicSources = '),
  slice('const customBgm = '),
  slice('const customRoStyleTracks = '),
  slice('const musicPlaylists = '),
  slice('function musicPlaylistFor('),
  slice('function setMusicContext('),
  slice('function playMusicTrack('),
  slice('function advanceMusicPlaylist('),
].join('\n');

const bgm = {
  src: '', loop: true, paused: true, loads: 0,
  load() { this.loads += 1; this.paused = true; },
  pause() { this.paused = true; },
  removeAttribute(name) { if (name === 'src') this.src = ''; },
};
const context = {
  Math: Object.create(Math),
  $: (selector) => (selector === '#bgm' ? bgm : null),
  currentMusic: null,
  currentMusicContext: null,
  worldMapTravelPresentation: { active: false, isTransitionActive() { return this.active; } },
  unlockAudio() { if (!context.worldMapTravelPresentation.active) bgm.paused = false; },
};
context.Math.random = () => context.nextRandom;
vm.createContext(context);
vm.runInContext(source.replace(/^const /gm, 'var '), context);

const title = '/ro/client/bgm/01-title.mp3';
const letItOut = '/ro/custom/bgm/let-it-out-ro-style-v1.mp3';
const hioriyitai = '/ro/custom/bgm/hioriyitai-ro-style-v1.mp3';
const homura = '/ro/custom/bgm/homura-ro-style-v1.mp3';
const custom = [letItOut, hioriyitai, homura];
const set = (map) => vm.runInContext('setMusicContext(' + JSON.stringify(map) + ')', context);
const ended = () => vm.runInContext('advanceMusicPlaylist()', context);

assert.deepEqual([...vm.runInContext('musicPlaylists.title', context)], [title, ...custom]);
assert.deepEqual([...vm.runInContext('musicPlaylists.g8l_hub', context)], custom);

// Login starts on the random pick and rotates through every track at track end.
context.nextRandom = 0.3;
set('title');
assert.equal(bgm.src, letItOut);
assert.equal(bgm.loop, false);
assert.equal(bgm.paused, false);
ended(); assert.equal(bgm.src, hioriyitai);
ended(); assert.equal(bgm.src, homura);
ended(); assert.equal(bgm.src, title);
ended(); assert.equal(bgm.src, letItOut);

// Character select stays on the same login track without reloading it.
ended();
let loads = bgm.loads;
set('title');
assert.equal(bgm.src, hioriyitai);
assert.equal(bgm.loads, loads);

// Entering the World Tree keeps an RO-style song playing, then rotates its list.
set('g8l_hub');
assert.equal(bgm.src, hioriyitai);
assert.equal(bgm.loads, loads);
assert.equal(bgm.loop, false);
ended(); assert.equal(bgm.src, homura);
ended(); assert.equal(bgm.src, letItOut);
ended(); assert.equal(bgm.src, hioriyitai);

// The original login title is replaced by a World Tree song.
context.nextRandom = 0;
set('prontera');
set('title');
assert.equal(bgm.src, title);
context.nextRandom = 0.7;
set('g8l_hub');
assert.equal(bgm.src, homura);

// Login music, including RO-style songs, must not leak into a gameplay map
// without its own track.
context.nextRandom = 0.6;
set('prontera');
set('title');
assert.equal(bgm.src, hioriyitai);
set('int_land');
assert.equal(bgm.src, '');
assert.equal(vm.runInContext('currentMusicContext', context), null);

// A real map track survives a move into a map without a track and loops.
set('prontera');
const prontera = bgm.src;
assert.equal(bgm.loop, true);
set('int_land');
assert.equal(bgm.src, prontera);

// World Map travel presentation owns the audio while active.
context.worldMapTravelPresentation.active = true;
set('g8l_hub');
assert.equal(bgm.src, prontera);
context.worldMapTravelPresentation.active = false;
context.nextRandom = 0;
set('title');
context.worldMapTravelPresentation.active = true;
ended();
assert.equal(bgm.src, title);
context.worldMapTravelPresentation.active = false;

assert.match(app, /\$\('#bgm'\)\.addEventListener\('ended', advanceMusicPlaylist\);/);

// Private asset records match the playlists; verify bytes that are present.
let verified = 0;
for (const path of custom) {
  const entry = record.files.find((file) => file.web_path === path);
  assert.ok(entry, '私有素材紀錄缺少 ' + path);
  const asset = join(root, 'public', ...path.split('/').filter(Boolean));
  if (!existsSync(asset)) continue;
  const bytes = readFileSync(asset);
  assert.equal(bytes.length, entry.size, path);
  assert.equal(createHash('sha256').update(bytes).digest('hex').toUpperCase(), entry.sha256, path);
  verified += 1;
}
assert.equal(record.file_count, record.files.length);
assert.equal(record.total_bytes, record.files.reduce((sum, file) => sum + file.size, 0));
console.log('BGM_PLAYLIST_TEST = PASS / private assets verified ' + verified + '/' + custom.length);
