// G8L-211 lobby chest-tap reactions: stand-in media, a real-page harness and the shared flow check (tests/ops/lobby-reactions.test.ts).
// The real index.html/app.js/lobby shell/registry/film-stage run in a real Chromium; only the private media is replaced at the HTTP boundary.
// Independent oracle for "where is the hot region on the screen": the stand-in film paints a pure green rectangle exactly on the layout region
// (fractions of the frame, the numbers measured on the real clips, lobby-showcase-layout.json), so the screen position of the region is read back from
// SCREENSHOT PIXELS, not from the product's own object-fit arithmetic. Clicks are then made on the real mouse at those pixels.
// The clip stand-in is a flat orange video, the film's idle image is flat blue-grey: which of the two is on screen is read from pixels too.
// Time is the video's own (seek, then events); nothing sleeps.
import fs from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {installLobbyAssets} from './lobby-film-fixture.mjs';
const require = createRequire(import.meta.url), {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright'), sharp = require('sharp');
const repo = path.resolve(import.meta.dirname, '../..');
const read = file => readFileSync(path.join(repo, file), 'utf8');
export const LAYOUT = JSON.parse(read('ops/ro-stack/dashboard/lobby-showcase-layout.json'));

export const VIEWPORTS = [
  {name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, insets: null},
  {name: 'phone-393x805', width: 393, height: 805, mobile: true, insets: {top: 0, bottom: 34, left: 0, right: 0}},
];
const TL = {shockAt: 5, shockHit: 5.18, returnAt: 7.35};
// The manifest the private route would serve (project-authored): the clip is named here; region and startAt come from the layout file's defaults.
export const manifestWith = (patch = {}) => ({npcs: [
  {id: 'draconia:v2', name: 'Draconia', video: 'npcs/makeup-v2/glam.mp4', poster: 'npcs/makeup-v2/glam-poster.jpg', timeline: TL, idleFocus: [0.66, 0.42], shockFocus: [0.68, 0.40]},
  {id: 'draconia:v3', name: 'Draconia', video: 'npcs/makeup-v3/draconia.mp4', poster: 'npcs/makeup-v3/draconia-poster.jpg', timeline: TL, idleFocus: [0.62, 0.42], shockFocus: [0.62, 0.40], reactions: [{clip: 'npcs/makeup-v3/wobble-bust-shy.mp4'}]},
  {id: 'draconia:v4', name: 'Draconia', video: 'npcs/makeup-v4/anim.mp4', poster: 'npcs/makeup-v4/poster.jpg', timeline: TL, idleFocus: [0.48, 0.45], shockFocus: [0.48, 0.40], reactions: [{clip: 'npcs/makeup-v4/wobble-bust-shy.mp4'}]},
  {id: 'dracolina:v1', name: 'Dracolina', video: 'npcs/dracolina/anim.mp4', poster: 'npcs/dracolina/poster.jpg', timeline: TL, idleFocus: [0.46, 0.45], shockFocus: [0.42, 0.40], reactions: [{clip: 'npcs/dracolina/wobble-bust-shy.mp4'}]},
], ...patch});
// The two files the private route serves: the shared first one (v2, v3: unchanged, no reactions) and the additive second one (v4, Dracolina, and the v3 clip in its reactions map).
export const manifestFiles = manifest => {
  const first = manifest.npcs.filter(npc => npc.id === 'draconia:v2' || npc.id === 'draconia:v3');
  return {
    base: {npcs: first.map(npc => npc.id === 'draconia:v3' ? Object.fromEntries(Object.entries(npc).filter(([key]) => key !== 'reactions')) : npc)},
    extra: {npcs: manifest.npcs.filter(npc => !first.includes(npc)), reactions: Object.fromEntries(first.filter(npc => npc.id === 'draconia:v3' && npc.reactions).map(npc => [npc.id, npc.reactions]))},
  };
};
export const regionOf = id => LAYOUT.npcs[id].reactions[0].region;
export const startAtOf = id => LAYOUT.npcs[id].reactions[0].startAt;

// ---- stand-in media: 640x360 webm films (8 s: idle, shock 5.0-7.35, idle) with a green rectangle on `region` while idle, and a 6 s flat orange clip (long enough that it never ends by itself during a check; the checks end it by seeking to its last frames).
const W = 640, H = 360, FPS = 10;
export const IDLE_RGB = [28, 36, 51], CLIP_RGB = [255, 136, 0], GREEN = [0, 255, 0];
const filmSvg = (t, region) => {
  const shock = t >= TL.shockAt && t < TL.returnAt, [x0, y0, x1, y1] = region;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="${shock ? '#1d3b2a' : 'rgb(28,36,51)'}"/>` +
    (shock ? '' : `<rect x="${x0 * W}" y="${y0 * H}" width="${(x1 - x0) * W}" height="${(y1 - y0) * H}" fill="#00ff00"/>`) + '</svg>';
};
const clipSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="rgb(255,136,0)"/></svg>`;
async function encode(file, seconds, svgAt) {
  const ffmpeg = process.env.FFMPEG || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright/ffmpeg-1013/ffmpeg-win64.exe'), part = file + '.part';
  const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-g', '5', '-b:v', '500k', '-pix_fmt', 'yuv420p', '-f', 'webm', part], {stdio: ['pipe', 'inherit', 'inherit']});
  const closed = new Promise((resolve, reject) => proc.on('close', code => code === 0 ? resolve() : reject(new Error('ffmpeg ' + code))));
  for (let i = 0; i < seconds * FPS; i++) {
    const jpeg = await sharp(Buffer.from(svgAt(i / FPS))).jpeg({quality: 95}).toBuffer();
    if (!proc.stdin.write(jpeg)) await new Promise(r => proc.stdin.once('drain', r));
  }
  proc.stdin.end(); await closed; await fs.rename(part, file);
}
const cached = async (dir, name, seconds, svgAt) => {
  await fs.mkdir(dir, {recursive: true});
  const file = path.join(dir, name + '-' + createHash('sha1').update(seconds + svgAt(0) + svgAt(1)).digest('hex').slice(0, 10) + '.webm');
  if (!(await fs.stat(file).then(s => s.size > 0, () => false))) await encode(file, seconds, svgAt);
  return fs.readFile(file);
};
export async function ensureReactionMedia(dir, regions) {
  const films = {};
  for (const [video, region] of Object.entries(regions)) films[video] = await cached(dir, 'film', 8, t => filmSvg(t, region));
  return {films, clip: await cached(dir, 'clip', 6, clipSvg), poster: await sharp(Buffer.from(filmSvg(0, [0.1, 0.1, 0.2, 0.2]))).jpeg().toBuffer()};
}

function ranged(route, body, type) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || '');
  if (!range) return route.fulfill({status: 200, headers: {'content-type': type, 'accept-ranges': 'bytes'}, body});
  const start = +range[1], end = range[2] ? Math.min(+range[2], body.length - 1) : body.length - 1;
  return route.fulfill({status: 206, headers: {'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${body.length}`}, body: body.subarray(start, end + 1)});
}

// The gated edit (the lobby's list names Draconia v4 and Dracolina): until the approved change to LOBBY_LIST is in the product, the served registry gets the same one in memory;
// once it is, the anchor is gone and this does nothing.
const LIST_ANCHOR = "Object.freeze({id: 'draconia', versions: Object.freeze(['draconia:v2', 'draconia:v3'])}),";
export const withFullList = (pathname, text) => pathname === '/lobby-npc-registry.mjs' && text.includes(LIST_ANCHOR)
  ? text.replace(LIST_ANCHOR, "Object.freeze({id: 'draconia', versions: Object.freeze(['draconia:v2', 'draconia:v3', 'draconia:v4'])}),\n  Object.freeze({id: 'dracolina'}),") : text;

const CHROME = '#game > #topBar, #game .tabs, #chatDock, #chatDockToggle, #lobby .side-rail, #lobby .lobby-controls';
export const HIDE_UI = `:is(${CHROME}), :is(${CHROME}) * { visibility: hidden !important; }`;

/**
 * @typedef {{vp?: typeof VIEWPORTS[number], manifest?: ReturnType<typeof manifestWith>, saved?: string | null, transform?: (pathname: string, text: string) => string, layoutPatch?: (layout: any) => void, regions?: Record<string, number[]>, mediaDir?: string, media?: Awaited<ReturnType<typeof ensureReactionMedia>> & {clips?: Record<string, Buffer>}}} LobbyOptions
 */
/**
 * Runs `check({page, vp, requests})` on the real lobby with the stand-in media. `saved` is the stored showcase choice; `regions` maps each film path to the green rectangle it paints.
 * @param {(ctx: {page: import('playwright').Page, vp: typeof VIEWPORTS[number], requests: string[], media: Awaited<ReturnType<typeof ensureReactionMedia>>}) => Promise<void>} check
 * @param {LobbyOptions} [options]
 */
export async function withReactionLobby(check, {vp = VIEWPORTS[0], manifest = manifestWith(), saved = null, transform = (_p, text) => text, layoutPatch, regions, mediaDir = process.env.LOBBY_OUT || path.join(repo, '.local/lobby-reactions'), media: given} = {}) {
  const byVideo = regions ?? Object.fromEntries(manifest.npcs.map(npc => [npc.video, regionOf(npc.id in LAYOUT.npcs && LAYOUT.npcs[npc.id].reactions ? npc.id : 'draconia:v3')]));
  const media = given ?? await ensureReactionMedia(mediaDir, byVideo);   // `media`: real films for the screenshots; the checks use the stand-ins
  const fixture = createFixture({realPage: {index: read('ops/ro-stack/dashboard/index.html'), registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: []});
  const browser = await chromium.launch({args: ['--autoplay-policy=no-user-gesture-required']});
  let context;
  try {
    await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
    context = await browser.newContext({viewport: {width: vp.width, height: vp.height}, isMobile: vp.mobile, hasTouch: vp.mobile});
    await installLobbyAssets(context, {film: media.clip, poster: media.poster, cutout: media.poster});
    await context.route(/\/(lobby-stage\.(mjs|css)|film-stage\.mjs|card-alchemist-film\.mjs|kafra-film\.mjs|krm-frozen-shared\.mjs|lobby-npc-registry\.mjs|lobby-showcase-layout\.json)(\?.*)?$/, async route => {
      const pathname = new URL(route.request().url()).pathname, response = await route.fetch();
      let body = await response.text();
      if (pathname.endsWith('layout.json')) { const value = JSON.parse(body); delete value.films; layoutPatch?.(value); body = JSON.stringify(value, null, 1); } // stand-in films: the slimmed names (films) are checked by lobby-batch2 / batch25 / reactions-registry
      await route.fulfill({response, body: transform(pathname, withFullList(pathname, body))});
    });
    await context.route('**/api/auction/assets/npcs/**', route => {
      const rel = new URL(route.request().url()).pathname.replace('/api/auction/assets/', '');
      if (rel === 'npcs/draconia-manifest.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(manifestFiles(manifest).base)});
      if (rel === 'npcs/draconia-manifest-r4.json') return route.fulfill({contentType: 'application/json', body: JSON.stringify(manifestFiles(manifest).extra)});
      if (rel.endsWith('wobble-bust-shy.mp4')) return ranged(route, media.clips?.[rel] ?? media.clip, 'video/webm');
      if (media.films[rel]) return ranged(route, media.films[rel], 'video/webm');
      return route.fulfill({contentType: rel.endsWith('.png') ? 'image/png' : 'image/jpeg', body: media.poster});
    });
    await context.clock.install({time: new Date('2026-10-28T15:59:59Z')});   // Date.now advances with fastForward so successive shock probes cross the cooldown
    if (saved !== null) await context.addInitScript(value => localStorage.setItem('ghost-island.lobby-showcase.v1', value), saved);
    const page = await context.newPage(), errors = [], requests = [];
    page.setDefaultTimeout(20000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    if (vp.insets) await (await context.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: vp.insets});
    await page.waitForFunction(() => document.querySelector('.lobby-stage video')?.readyState >= 2);
    await check({page, vp, requests, media});
    assert.deepEqual(errors, [], 'real page has no JavaScript errors');
  } finally {
    try { await context?.unrouteAll({ behavior: 'ignoreErrors' }); }
    finally { await context?.close(); await browser.close(); await new Promise(resolve => fixture.server.close(resolve)); }
  }
}

// ---- helpers used by the checks
export const showcaseChoice = id => JSON.stringify({mode: 'npc', sin: id});
/** Parks the film at media time t, paused, on its seeked picture (the video's own clock, then two frames so the compositor has drawn it). */
export const park = (page, t) => page.evaluate(time => new Promise(resolve => {
  const v = document.querySelector('.lobby-stage video.lobby-film:not(.lobby-film-reaction)');
  v.pause();
  v.addEventListener('seeked', () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(v.currentTime))), {once: true});   // two animation frames: the seeked picture has been composited
  v.currentTime = time;
}), t);
/** A pixel colour, a bounding box of one colour, read from a PNG screenshot. */
export async function readShot(png) {
  const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true});
  const near = (i, [r, g, b], tol = 40) => Math.abs(data[i] - r) < tol && Math.abs(data[i + 1] - g) < tol && Math.abs(data[i + 2] - b) < tol;
  const at = (x, y) => { const i = (Math.round(y) * info.width + Math.round(x)) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
  let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let i = 0; i < data.length; i += info.channels) {
    if (!near(i, GREEN, 60)) continue;
    const px = (i / info.channels) % info.width, py = Math.floor(i / info.channels / info.width);
    n++; if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
  }
  return {width: info.width, height: info.height, at, green: n > 200 ? {n, left: x0, top: y0, right: x1 + 1, bottom: y1 + 1} : null};
}
export const isColour = (rgb, want, tol = 45) => rgb.every((v, i) => Math.abs(v - want[i]) < tol);
export async function shot(page) {
  const handle = await page.addStyleTag({content: HIDE_UI});
  const read = await readShot(await page.screenshot());
  await handle.evaluate(node => node.remove());
  return read;
}
/** State of the stage as the page shows it: film clock, the reaction clip, the scene's own flag. */
export const stageState = page => page.evaluate(() => {
  const scene = document.querySelector('.lobby-stage'), film = scene.querySelector('video.lobby-film:not(.lobby-film-reaction)'), clip = scene.querySelector('video.lobby-film-reaction');
  return {reaction: scene.dataset.lobbyReaction ?? null, filmTime: film.currentTime, filmPaused: film.paused, videos: scene.querySelectorAll('video').length,
    clip: clip ? {time: clip.currentTime, paused: clip.paused, ended: clip.ended, shown: clip.classList.contains('is-on'), opacity: +getComputedStyle(clip).opacity, duration: clip.duration} : null};
});

/**
 * The whole behaviour for one showcase on one screen: in-region taps react (all four edges, just inside), out-of-region taps shock, a tap while it plays is ignored and
 * not queued, the clip ends and the film is back from 0, a tap in the shock part of the film does not rewind it, the region of another stage does not react.
 */
export async function reactionFlow({page, id}) {
  const log = process.env.LOBBY_DEBUG ? (...a) => console.log(new Date().toISOString().slice(17, 23), ...a) : () => {};
  const [x0, y0, x1, y1] = regionOf(id), want = startAtOf(id);
  await page.waitForFunction(film => document.querySelector('.lobby-stage video.lobby-film:not(.lobby-film-reaction)')?.dataset.film === film && document.querySelector('.lobby-stage video.lobby-film-reaction')?.readyState >= 1, id);
  const prepare = () => park(page, 2);   // idle part of the film, paused
  // where the green rectangle really is on the screen
  await prepare();
  const first = await shot(page);
  assert.ok(first.green, 'the stand-in region is on the screen');
  const g = first.green, cx = (g.left + g.right) / 2, cy = (g.top + g.bottom) / 2;
  assert.ok(isColour(first.at(cx, cy), GREEN), 'idle film shows the region marker at its centre');
  assert.ok(g.right - g.left > 20 && g.bottom - g.top > 20, 'the region is a usable size on this screen');

  // outside, on all four sides: the old shock (the film seeks to shockAt), no reaction
  for (const [label, x, y] of [['left', g.left - 10, cy], ['right', g.right + 10, cy], ['above', cx, g.top - 10], ['below', cx, g.bottom + 10]]) {
    await prepare();
    await page.clock.fastForward(5001);   // the idle media observation ends the prior shock; advance beyond its 5 s cooldown
    await page.mouse.click(x, y);
    const s = await stageState(page); log('outside', label, JSON.stringify(s));
    assert.equal(s.reaction, null, `${label} of the region does not react`);
    assert.ok(s.filmTime >= 5 && s.filmTime < 5.6, `${label} of the region shocks (film at shockAt): ${s.filmTime}`);
    assert.equal(s.clip.shown, false, `${label}: the clip stays hidden`);
  }
  // just inside each edge, and the middle: reaction
  for (const [label, x, y] of [['centre', cx, cy], ['left edge', g.left + 3, cy], ['right edge', g.right - 3, cy], ['top edge', cx, g.top + 3], ['bottom edge', cx, g.bottom - 3]]) {
    await prepare();
    await page.mouse.click(x, y);
    const s = await stageState(page); log('inside', label, JSON.stringify(s));
    assert.equal(s.reaction, 'playing', `${label} of the region reacts`);
    assert.ok(s.filmTime < 5, `${label}: no shock`);
    await page.waitForFunction(() => document.querySelector('.lobby-stage video.lobby-film-reaction').classList.contains('is-on'));
    // abandon this run through the clip's end so the next probe starts clean
    await endClip(page);
  }

  // one full reaction
  await prepare();
  const before = await stageState(page);
  assert.equal(before.reaction, null);
  await page.evaluate(() => { const clip = document.querySelector('.lobby-stage video.lobby-film-reaction'); window.__seeks = 0; clip.addEventListener('seeking', () => { window.__seeks++; }); });
  await page.evaluate(() => document.querySelector('.lobby-stage video.lobby-film:not(.lobby-film-reaction)').play());   // the film is running when the tap comes, as it is for a player
  await page.mouse.click(cx, cy);
  await page.waitForFunction(() => { const c = document.querySelector('.lobby-stage video.lobby-film-reaction'); return c.classList.contains('is-on') && +getComputedStyle(c).opacity === 1 && !c.paused; });
  const playing = await stageState(page);
  assert.ok(playing.clip.time >= want - 0.001, `the clip starts at startAt (${want}s): ${playing.clip.time}`);
  assert.equal(playing.filmPaused, true, 'the film waits under the clip');
  assert.ok(playing.filmTime >= 2 && playing.filmTime < 5, `no shock, no restart: ${playing.filmTime}`);
  // frozen under the clip: while the clip moves on a good fraction of a second, the film's clock does not
  await page.waitForFunction(t => document.querySelector('.lobby-stage video.lobby-film-reaction').currentTime > t + 0.15, playing.clip.time);
  assert.equal((await stageState(page)).filmTime, playing.filmTime, 'the film is frozen under the clip');
  const during = await shot(page);
  assert.ok(isColour(during.at(cx, cy), CLIP_RGB), 'the clip is what the region shows now');
  assert.equal(during.green, null, 'no film marker shows through');
  // a tap while it plays (inside, outside) is dropped, never queued
  const t1 = (await stageState(page)).clip.time;
  await page.mouse.click(cx, cy); await page.mouse.click(g.left - 10, cy);
  const dropped = await stageState(page);
  assert.equal(dropped.filmTime, playing.filmTime, 'a tap outside while playing does not shock'); assert.ok(dropped.clip.time >= t1, 'the clip is not restarted by a tap');
  assert.equal(await page.evaluate(() => window.__seeks), 1, 'one seek only: nothing restarted or queued');
  // the end: back to the film from 0, clip faded out, and nothing queued behind it
  await endClip(page);
  const after = await stageState(page);
  assert.equal(after.reaction, null); assert.equal(after.filmPaused, false, 'the film plays again'); assert.ok(after.filmTime < 1.5, 'and from its start: ' + after.filmTime);
  await page.waitForFunction(() => +getComputedStyle(document.querySelector('.lobby-stage video.lobby-film-reaction')).opacity === 0);
  assert.equal(await page.evaluate(() => window.__seeks), 2, 'no second reaction was queued (the start seek and the end seek this check injected, nothing else)');
  await park(page, 2);
  assert.ok(isColour((await shot(page)).at(cx, cy), GREEN), 'the idle film is on screen again');

  // in the shock part of the film the region is not where the character is: the tap cannot react or rewind the playing shock
  await park(page, 6);
  await page.mouse.click(cx, cy);
  const shocked = await stageState(page);
  assert.equal(shocked.reaction, null, 'no reaction during the shock segment'); assert.equal(shocked.filmTime, 6, 'the tap does not rewind the paused shock');
}
/** Seeks the clip to just before its end and waits (bounded) for the stage to be back to idle. */
export async function endClip(page) {
  if (!await page.evaluate(() => !!document.querySelector('.lobby-stage').dataset.lobbyReaction)) return;
  await page.evaluate(() => { const clip = document.querySelector('.lobby-stage video.lobby-film-reaction'); clip.currentTime = Math.max(0, clip.duration - 0.3); });
  await page.waitForFunction(() => !document.querySelector('.lobby-stage').dataset.lobbyReaction, null, {timeout: 6000});
}
