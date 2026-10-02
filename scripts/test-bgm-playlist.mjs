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
  const open = app.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < app.length; i += 1) {
    if (app[i] === '{') depth += 1;
    if (app[i] === '}') depth -= 1;
    if (depth === 0) return app.slice(start, app[i + 1] === ')' ? i + 3 : i + 1);
  }
  throw new Error('無法擷取 ' + startToken);
}

const source = [
  slice('const bgmTrack = '),
  slice('const musicSources = '),
  slice('const customBgm = '),
  slice('const musicPlaylists = '),
  slice('function musicPlaylistFor('),
  slice('function setMusicContext('),
  slice('function playMusicTrack('),
  slice('function advanceMusicPlaylist('),
].join('\n');

const bgm = {
  src: '', loop: true, paused: true, loads: 0, listeners: {},
  load() { this.loads += 1; this.paused = true; },
  pause() { this.paused = true; },
  removeAttribute(name) { if (name === 'src') this.src = ''; },
  addEventListener(type, fn) { this.listeners[type] = fn; },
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
const custom = '/ro/custom/bgm/let-it-out-ro-style-v1.mp3';
const set = (map) => vm.runInContext('setMusicContext(' + JSON.stringify(map) + ')', context);
const ended = () => vm.runInContext('advanceMusicPlaylist()', context);

assert.equal(vm.runInContext('customBgm.letItOutRoStyleV1', context), custom);
assert.deepEqual([...vm.runInContext('musicPlaylists.title', context)], [title, custom]);
assert.deepEqual([...vm.runInContext('musicPlaylists.g8l_hub', context)], [custom]);

// Login starts on the random pick and rotates through the list at track end.
context.nextRandom = 0.9;
set('title');
assert.equal(bgm.src, custom);
assert.equal(bgm.loop, false);
assert.equal(bgm.paused, false);
ended();
assert.equal(bgm.src, title);
ended();
assert.equal(bgm.src, custom);

// Character select stays on the same login track without reloading it.
let loads = bgm.loads;
set('title');
assert.equal(bgm.loads, loads);

// Entering the World Tree keeps the new song playing and switches it to loop.
set('g8l_hub');
assert.equal(bgm.src, custom);
assert.equal(bgm.loads, loads);
assert.equal(bgm.loop, true);
ended();
assert.equal(bgm.src, custom);

// A login title track is replaced by the World Tree song.
context.nextRandom = 0;
set('prontera');
set('title');
assert.equal(bgm.src, title);
set('g8l_hub');
assert.equal(bgm.src, custom);
assert.equal(bgm.loop, true);

// Login music, including the new song, must not leak into a gameplay map
// without its own track.
context.nextRandom = 0.9;
set('prontera');
set('title');
assert.equal(bgm.src, custom);
set('int_land');
assert.equal(bgm.src, '');
assert.equal(vm.runInContext('currentMusicContext', context), null);

// A real map track survives a move into a map without a track.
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

// Private asset record matches the playlist path; verify bytes when present.
const entry = record.files.find((file) => file.web_path === custom);
assert.ok(entry, '私有素材紀錄缺少 ' + custom);
const asset = join(root, 'public', ...custom.split('/').filter(Boolean));
if (existsSync(asset)) {
  const bytes = readFileSync(asset);
  assert.equal(bytes.length, entry.size);
  assert.equal(createHash('sha256').update(bytes).digest('hex').toUpperCase(), entry.sha256);
  console.log('BGM_PLAYLIST_TEST = PASS / private asset bytes verified');
} else {
  console.log('BGM_PLAYLIST_TEST = PASS / private asset not present in this checkout');
}
