// G8L-211 camera drag (12/06, g211-camera-drag-eval PLAN §3 + 中控 §7: horizontal only, no pinch; 12/06 user: full screen only, exploring or
// watching; the window never turns; leaving full screen by any way puts the camera back): one finger dragged on the eye's picture outside the stick
// turns Legacy's camera, two taps on one spot turn it back, a map change resets it, a held stick follows the turned
// screen, and nothing else on the eye (buttons, minimap, battle log, the enter card, screen sides) is taken by the drag. In real Chromium on the
// real sources (odin-explore.mjs, odin-fullscreen.mjs, odin-rbl-stage.mjs with the vendored Legacy Camera, game-glass.css, odin-eye.css), wired as
// app.js wires them (left -> cameraReset, look -> cameraLook), Playwright's manual clock.
// Expected values come from Legacy, not from our code: the turn is Camera.js:384 (-dx / screen width * 720), the double click Camera.js:322-346
// (500 ms, 10 px, back to 0), the map entry Camera.js:275-278 (0), the stick's turn JoystickCharacterControl.js:30-35 (mat2 by -direction * 45 deg)
// with rAthena's direction table (path.hpp:16-27), the drag threshold Mobile.js:349 (10 px). CAMERA_SHOTS is not here: see REPORT (shoot script).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const EXPLORE = 'odin-explore.mjs', STAGE = 'odin-rbl-stage.mjs', CSS = 'game-glass.css', FS = 'odin-fullscreen.mjs';
const W = 390, H = 844, PW = 360, PH = 640; // the viewport, and the eye's panel (stage.size): different, so a resize to the window shows
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/${CSS}"><link rel="stylesheet" href="/odin-eye.css"><body style="margin:0">
<main id="game"><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:${W}px;height:${H}px;margin:0;padding:0">
<div class="titlebar log-titlebar" style="position:absolute;left:0;top:0;right:0;height:40px"><button id="eyeBtn" type="button" style="width:80px;height:40px">eye</button></div>
<div class="console" id="log" style="position:absolute;left:0;top:40px;right:0;bottom:0"></div>
<div class="odin-eye-battle" style="position:absolute;right:0;top:60px;width:120px;height:120px"><div class="console" id="battle" style="height:100%;overflow:auto">b</div></div>
<div class="odin-minimap" style="position:absolute;left:30px;top:60px;width:100px;height:100px"><button type="button" id="mmFold" style="width:40px;height:40px">m</button></div>
</section></main><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { createOdinExplore } = await import('/odin-explore.mjs');
  const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: Mouse } = await import(V + '__stubs__/Controls/MouseEventHandler.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { mat2, vec2 } = await import(V + 'Utils/gl-matrix.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const idle = Mouse.screen;
  const stage = createRblStage({ scope: { maps: ['prontera', 'geffen'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  stage.canvas.className = 'odin-eye-layer';
  Object.assign(stage.canvas.style, { position: 'absolute', left: '0px', top: '0px', width: '${PW}px', height: '${PH}px', pointerEvents: 'none' });
  document.getElementById('win').append(stage.canvas);
  stage.size(${PW}, ${PH}, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  const self = { id: 10, kd: 'pc', cls: 0, x: 150, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] };
  window.enterMap = map => { feed.feed(undefined, { k: 'base', map, self }); PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); MapRenderer.onLoad(); Mouse.intersect = true; }; // MapRenderer.js:658 after a load
  window.enterMap('prontera');
  window.minimapDirs = [];
  stage.minimap(at => window.minimapDirs.push(at.dir));
  setInterval(() => Camera.update(Date.now()), 16); // MapRenderer.onRender's Camera.update (MapRenderer.js:326), on the page clock
  window.sent = []; window.cameraReads = 0;
  window.x = createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', storage: null,
    camera: () => { window.cameraReads++; return stage.cameraDirection(); }, look: (x, y) => stage.cameraLook(x, y), predict: dir => stage.exploreSteer?.(dir),
    post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
  window.left = () => stage.cameraReset(); // app.js loadOdinExplore's left (a scenario may make it throw)
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => stage.canvas, left: () => window.left() });
  window.resetNoMap = () => { const target = Camera.target; Camera.target = null; try { stage.cameraReset(); return 'ok'; } catch (error) { return String(error); } finally { Camera.target = target; } };
  window.cam = () => ({ yaw: Camera.angleFinal[1], pitch: Camera.angleFinal[0], zoom: Camera.zoomFinal, dir: Camera.direction, active: Camera.action.active,
    canvas: [stage.canvas.width, stage.canvas.height, Renderer.width, Renderer.height, Renderer.vFov], proj: Array.from(Camera.projection),
    idle: Mouse.screen === idle, intersect: Mouse.intersect, looker: window.x.diagnostics().looker, entityDir: Session.Entity.direction });
  // Legacy's stick (JoystickCharacterControl.js:30-35): the map vector (screen x, -y; JoystickAxisInput.js:29) turned by -Camera.direction * 45 deg,
  // read as rAthena's direction (path.hpp:16-27 dirx / diry).
  const DIRS = [[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]];
  window.legacyDir = (sx, sy) => {
    const v = vec2.fromValues(sx, -sy), m = mat2.create();
    mat2.rotate(m, m, ((-Camera.direction * 45) / 180) * Math.PI);
    vec2.transformMat2(v, v, m);
    const cell = [Math.sign(Math.round(v[0] * 3)), Math.sign(Math.round(v[1] * 3))];
    return DIRS.findIndex(d => d[0] === cell[0] && d[1] === cell[1]);
  };
  // The screen's own truth: the rAthena direction whose cell, drawn by Legacy's camera (projection x modelView around Camera.focus, the hero),
  // lies most along the push on the screen.
  const { mat4, vec4 } = await import(V + 'Utils/gl-matrix.js');
  window.screenDir = (sx, sy) => {
    const m = mat4.create(); mat4.multiply(m, Camera.projection, Camera.modelView);
    const at = (dx, dy) => { const v = vec4.fromValues(Camera.focus[0] + dx, Camera.focus[1], Camera.focus[2] + dy, 1); vec4.transformMat4(v, v, m); return [v[0] / v[3] * ${PW} / 2, -v[1] / v[3] * ${PH} / 2]; };
    const o = at(0, 0), len = Math.hypot(sx, sy);
    let best = -1, score = -Infinity;
    DIRS.forEach(([dx, dy], dir) => { const p = at(dx, dy), vx = p[0] - o[0], vy = p[1] - o[1], c = (vx * sx + vy * sy) / (Math.hypot(vx, vy) * len); if (c > score) { score = c; best = dir; } });
    return best;
  };
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

let server, browser, base, overrides = {};
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`), rel = url.pathname.slice(1);
    if (rblKeyOfPath(url.pathname) !== null || !file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = overrides[rel] ?? readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(ok => server ? server.close(ok) : ok()); });

async function run(served, scenario) {
  overrides = served;
  const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.clock.install({ time: 0 });
    await page.goto(base);
    const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(ready.error, undefined, ready.error);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
    await page.clock.runFor(1000); // Camera.init's MapRenderer import has set the zoom; the camera rests at 0
    assert.equal(await page.evaluate(() => window.fs.mode()), 'window', 'the fully open eye starts in its window');
    if (scenario.screen !== 'window') await fullScreen(page); // the turn is full screen's (12/06 user); a scenario that needs the window says so
    await scenario(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); overrides = {}; }
}
const cam = page => page.evaluate(() => window.cam());
const fsButton = (page, name) => page.evaluate(n => { const b = document.querySelector(`.odin-fs-${n}`); return b.hidden ? null : (b.click(), true); }, name);
// The player's 全螢幕 button (odin-fullscreen.mjs actions.full): portrait full screen, html.odin-fs.
async function fullScreen(page) {
  assert.equal(await fsButton(page, 'full'), true, 'the full-screen button shows in the window');
  await page.clock.runFor(100);
  assert.deepEqual(await page.evaluate(() => [window.fs.mode(), document.documentElement.classList.contains('odin-fs')]), ['portrait', true]);
}
const moves = page => page.evaluate(() => window.sent.filter(s => s.action === 'explore_move').map(s => s.dir ?? null));
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-6, `${what}: ${actual} != ${expected}`);
// A mouse drag (one pointer, pointerType mouse) from (x, y) by the given steps, each followed by frames.
async function drag(page, x, y, steps) {
  await page.mouse.move(x, y); await page.mouse.down(); await page.clock.runFor(50);
  for (const [dx, dy] of steps) { await page.mouse.move(x + dx, y + dy); await page.clock.runFor(50); }
  await page.mouse.up(); await page.clock.runFor(1000);
}
// Turn the camera to `yaw` degrees with a real drag: past the 10 px threshold, then -yaw / 720 of the panel's width (Camera.js:384).
const turnTo = (page, yaw, x = 200, y = 400) => drag(page, x, y, [[12, 0], [12 - (yaw / 720) * PW, 0]]);

// C1 a drag on the picture turns the camera by Legacy's own amount (Camera.js:384, counted from where it became a drag: Mobile.js:349), the
// canvas, its panel size and its projection stay the eye's (PLAN §2.3-1), nothing is sent to the server (no stick held), and once the finger is
// up the camera is let go and Legacy's floor ray / hover pick are as they were (Mouse.screen the shell, Mouse.intersect back).
const turns = async page => {
  const before = await cam(page);
  near(before.yaw, 0, 'yaw before'); assert.equal(before.dir, 0);
  await page.mouse.move(200, 400); await page.mouse.down(); await page.clock.runFor(50);
  await page.mouse.move(212, 400); await page.clock.runFor(50);
  const during0 = await cam(page);
  assert.equal(during0.active, true, 'past 10 px the camera is held'); assert.equal(during0.intersect, false, 'no floor ray / hover pick while held');
  await page.mouse.move(257, 400); await page.clock.runFor(200);
  // Camera.updateState's Renderer import (Camera.js:477) settles off the page clock: an import of the same module asked later settles after it.
  await page.evaluate(() => import('/vendor/rbl/Renderer/Renderer.js'));
  await page.clock.runFor(50);
  const during = await cam(page);
  near(during.yaw, -(45 / PW) * 720, 'yaw while held');
  await page.mouse.up(); await page.clock.runFor(1000);
  const after = await cam(page);
  near(after.yaw, -90, 'yaw after');
  assert.equal(after.dir, -2, 'Camera.direction floor((-90 + 22.5) / 45) % 8 (Camera.js:533)');
  assert.deepEqual(after.canvas, before.canvas, 'canvas size, panel size and vFov stay the eye\'s');
  assert.deepEqual(after.proj, before.proj, 'projection stays the eye\'s');
  assert.equal(after.pitch, before.pitch); assert.equal(after.zoom, before.zoom);
  assert.equal(after.active, false); assert.equal(after.idle, true, 'Mouse.screen is the shell again'); assert.equal(after.intersect, true, 'Mouse.intersect back');
  assert.deepEqual(await moves(page), [], 'a turn alone sends nothing');
  const dirs = await page.evaluate(() => window.minimapDirs.slice(-3));
  assert.ok(dirs.length > 0 && dirs.every(d => d === after.entityDir), `the minimap arrow is the hero's own direction, not the camera's (MiniMapCommon.js:542): ${dirs}`);
};
// C2 a vertical drag neither tilts nor turns (§7-1: Legacy tilts only with Shift, Camera.js:360; the shell's Shift is truthy, PLAN §2.3-2).
// A vertical swipe right after a tap on the same spot is a drag (past 10 px down), not the second tap of a double click.
const vertical = async page => {
  const before = await cam(page);
  await drag(page, 200, 400, [[0, 12], [0, 150]]);
  const after = await cam(page);
  assert.equal(after.pitch, before.pitch, 'pitch'); near(after.yaw, 0, 'yaw'); assert.equal(after.zoom, before.zoom, 'zoom');
  await turnTo(page, -90);
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(100);
  await drag(page, 200, 400, [[0, 12], [0, 150]]);
  near((await cam(page)).yaw, -90, 'a vertical swipe after a tap does not turn back');
};
// C3 a tap (under 10 px) does not turn; two taps within 500 ms on one spot turn back to 0 (Camera.js:322-346) and keep the zoom; two taps
// 600 ms apart do not.
const straighten = async page => {
  await turnTo(page, -90);
  near((await cam(page)).yaw, -90, 'turned');
  const zoom = (await cam(page)).zoom;
  await drag(page, 100, 500, [[5, 3]]);
  near((await cam(page)).yaw, -90, 'a 5 px tap does not turn');
  await drag(page, 100, 500, [[3, 0], [8, 2]]);
  near((await cam(page)).yaw, -90, 'a tap whose finger wobbles 3 then 8 px does not turn');
  await page.clock.runFor(600);
  await page.clock.runFor(600);
  await page.mouse.move(100, 500); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
  near((await cam(page)).yaw, -90, 'taps 600 ms apart do not turn back');
  await page.mouse.move(100, 500); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(300);
  await page.mouse.move(104, 503); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
  const back = await cam(page);
  near(back.yaw, 0, 'two taps within 500 ms turn back'); assert.equal(back.dir, 0); assert.equal(back.zoom, zoom, 'the zoom stays');
};
// C4 the turn is not kept: another map's entry puts the camera back to 0 (Camera.js:275-278, the stage's MapRenderer.onLoad -> Camera.init).
const mapReset = async page => {
  await turnTo(page, -90);
  near((await cam(page)).yaw, -90, 'turned');
  await page.evaluate(() => window.enterMap('geffen'));
  await page.clock.runFor(1000);
  const after = await cam(page);
  near(after.yaw, 0, 'yaw after a map change'); assert.equal(after.dir, 0);
};
// C5 the stick follows the turned screen: at each camera, pushing up / right / down-left sends Legacy's own direction (#748 stickDir).
const stickTable = async page => {
  const box = await page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const rows = [];
  for (const yaw of [0, -90, 90, 180, -45]) {
    if (yaw) await turnTo(page, yaw); else await page.clock.runFor(200);
    for (const [i, [sx, sy]] of [[0, -30], [30, 0], [-21, 21]].entries()) {
      await page.evaluate(() => { window.sent.length = 0; });
      await page.mouse.move(box[0] + sx, box[1] + sy); await page.mouse.down(); await page.clock.runFor(200);
      const got = (await moves(page))[0], { dir } = await cam(page), want = await page.evaluate(([a, b]) => window.legacyDir(a, b), [sx, sy]);
      const truth = await page.evaluate(([a, b]) => window.screenDir(a, b), [sx, sy]);
      rows.push({ yaw, camera: dir, push: i, got, want, truth });
      await page.mouse.up(); await page.clock.runFor(300);
    }
    await page.mouse.move(104, 503); await page.mouse.down(); await page.mouse.up(); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000); // back to 0
  }
  console.log(`STICK_TABLE ${JSON.stringify(rows)}`);
  for (const row of rows) { assert.equal(row.want, row.truth, `Legacy's turn is the screen's: ${JSON.stringify(row)}`); assert.equal(row.got, row.want, JSON.stringify(row)); }
  assert.ok(rows.some(row => row.camera !== 0 && row.got !== rows.find(r => r.camera === 0 && r.push === row.push)?.got), 'a turned camera changes the direction');
};
// C6 one thumb holds the stick still while another finger turns the screen (real touch points): the walk turns with it, once, with Legacy's
// direction for the new camera (JoystickPollingLoop.js:13 re-reads every 100 ms); the enter card pressed meanwhile is not cancelled by that beat.
const holdAndTurn = async page => {
  const cdp = await page.context().newCDPSession(page);
  const box = await page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const stick = { x: box[0], y: box[1] - 30, id: 0 };
  // CDP: touchStart / touchMove name the points down; touchEnd names the points lifted.
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [stick]); await page.clock.runFor(200);
  assert.deepEqual(await moves(page), [0], 'north');
  let finger = { x: 250, y: 400, id: 1 };
  await touch('touchStart', [stick, finger]); await page.clock.runFor(50);
  // 22.5 px past the threshold: -45 deg, one sector (Camera.direction 0 -> -1), so one more send.
  for (const x of [262, 274, 284.5]) { finger = { ...finger, x }; await touch('touchMove', [stick, finger]); await page.clock.runFor(100); }
  await touch('touchEnd', [finger]); await page.clock.runFor(1000);
  const { dir, looker } = await cam(page), want = await page.evaluate(() => window.legacyDir(0, -30));
  assert.equal(looker, null, 'the camera finger is let go');
  assert.notEqual(dir, 0, 'the camera turned (touch-action none: no pan took the finger)');
  assert.deepEqual(await moves(page), [0, want], 'the held stick turned once with the screen');
  await page.evaluate(() => window.x.update({ allowed: true, dir: 0, near: [{ id: 5, dst: 'prt_in', d: 2 }] }));
  // The card's own click (Chromium makes no click of a second finger's tap while another is down: #748's card, not this package's).
  await page.evaluate(() => document.querySelector('.odin-explore-enter').click()); await page.clock.runFor(500);
  assert.equal((await page.evaluate(() => window.sent.filter(s => s.action === 'explore_enter').length)), 1, 'the enter card sent');
  const diag = await page.evaluate(() => window.x.diagnostics());
  assert.equal(diag.armed, true, 'the enter card pressed while the stick is held stays armed');
  await touch('touchEnd', [stick]); await page.clock.runFor(200);
  const reads = await page.evaluate(() => window.cameraReads);
  await page.clock.runFor(1000);
  assert.equal(await page.evaluate(() => window.cameraReads), reads, 'nothing held: the camera is not read again (the beat stopped)');
};
// C6b the keyboard's walk (WASD) turns with the screen the same way; a second finger on the picture while one already turns is not the camera's.
const keysAndTurn = async page => {
  await page.keyboard.down('KeyW'); await page.clock.runFor(200);
  assert.deepEqual(await moves(page), [0], 'W is north');
  await drag(page, 200, 400, [[12, 0], [34.5, 0]]);
  const want = await page.evaluate(() => window.legacyDir(0, -30));
  assert.notEqual(want, 0);
  assert.deepEqual(await moves(page), [0, want], 'the held key turned once with the screen');
  await page.keyboard.up('KeyW'); await page.clock.runFor(300);
  await page.mouse.move(104, 503); await page.mouse.down(); await page.mouse.up(); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
  near((await cam(page)).yaw, 0, 'back to 0');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const a = { x: 150, y: 400, id: 0 };
  await touch('touchStart', [a]); await page.clock.runFor(50);
  await touch('touchStart', [a, { x: 250, y: 400, id: 1 }]); await page.clock.runFor(50);
  for (const x of [270, 300, 350]) { await touch('touchMove', [a, { x, y: 400, id: 1 }]); await page.clock.runFor(100); }
  near((await cam(page)).yaw, 0, 'the second finger does not turn');
  await touch('touchEnd', [a, { x: 350, y: 400, id: 1 }]); await page.clock.runFor(300);
};
// C7 not the camera's (full screen): a press on the turn / close buttons, the minimap, the enter card, or within 20 px of a screen side neither
// turns nor takes the finger; the buttons still get their click (the minimap's fold, then 關閉全螢幕 back to the window).
const others = async page => {
  await page.evaluate(() => { window.clicks = []; document.getElementById('mmFold').addEventListener('click', () => window.clicks.push('mmFold')); });
  const at = selector => page.evaluate(q => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, selector);
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [{ id: 5, dst: 'prt_in', d: 2 }] }));
  const starts = [await at('.odin-fs-wide'), await at('.odin-fs-close'), await at('#mmFold'), [60, 110], await at('.odin-explore-enter'), [10, 400], [W - 10, 400]];
  for (const [x, y] of starts) {
    await page.mouse.move(x, y); await page.mouse.down(); await page.clock.runFor(30);
    assert.equal((await cam(page)).looker, null, `press at (${x},${y}) is not the camera's`);
    await page.mouse.move(x + 60, y); await page.clock.runFor(100); await page.mouse.up(); await page.clock.runFor(300);
    near((await cam(page)).yaw, 0, `drag from (${x},${y})`);
  }
  assert.equal(await page.evaluate(() => window.sent.filter(s => s.action === 'explore_enter').length), 1, 'the enter card still enters');
  // Another .console in the window (the battle panel's log: hidden in full screen by odin-eye.css, pressed here as if a layout showed it) is not the picture.
  await page.evaluate(() => document.getElementById('battle').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 9, clientX: 300, clientY: 100 })));
  assert.equal((await cam(page)).looker, null, 'the battle log is not the camera picture');
  const [mx, my] = await at('#mmFold'); await page.mouse.click(mx, my);
  assert.deepEqual(await page.evaluate(() => window.clicks), ['mmFold'], 'the minimap button clicks');
  const [cx, cy] = await at('.odin-fs-close'); await page.mouse.click(cx, cy); await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.fs.mode()), 'window', 'the close button clicks');
};
// C8 the camera is let go whenever the drag cannot finish: the window blurs, the pointer is cancelled. A press that never moved and is cancelled
// right after a tap on the same spot is not a second tap. The explore ending (Native: watching) mid-drag does not end it (watching turns too).
const letGo = async page => {
  await turnTo(page, -90);
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.up();
  await page.mouse.down();
  await page.evaluate(id => document.getElementById('win').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id })), (await cam(page)).looker);
  await page.mouse.up(); await page.clock.runFor(1000);
  const cancelled = await cam(page);
  near(cancelled.yaw, -90, 'a cancelled press is not a tap'); assert.equal(cancelled.looker, null); assert.equal(cancelled.idle, true);
  for (const end of ['blur', 'cancel']) {
    await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(230, 400); await page.clock.runFor(50);
    const held = await cam(page);
    assert.equal(held.active, true, `${end}: held`);
    await page.evaluate(([how, id]) => {
      if (how === 'blur') window.dispatchEvent(new Event('blur'));
      else document.getElementById('win').dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id }));
    }, [end, held.looker]);
    await page.clock.runFor(50);
    const after = await cam(page);
    assert.deepEqual([after.active, after.looker, after.idle, after.intersect], [false, null, true, true], `${end}: let go`);
    await page.mouse.up(); await page.clock.runFor(600); // past Legacy's 500 ms double click (Camera.js:323) since this press
  }
  near((await cam(page)).yaw, -90, 'still turned');
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(230, 400); await page.clock.runFor(50);
  await page.evaluate(() => window.x.update({ allowed: false })); await page.clock.runFor(50);
  await page.mouse.move(252.5, 400); await page.clock.runFor(200); await page.mouse.up(); await page.clock.runFor(1000);
  near((await cam(page)).yaw, -90 - (22.5 / PW) * 720, 'the explore ending mid-drag: the finger keeps turning');
};
// C9 the window (the fully open eye, not full screen) never turns, exploring or watching (12/06 user); the picture takes no browser pan in full
// screen only (#log is a scroll box: its own touch-action decides).
const touchAction = page => page.evaluate(() => [getComputedStyle(document.getElementById('win')).touchAction, getComputedStyle(document.getElementById('log')).touchAction]);
const windowStays = async page => {
  assert.equal((await touchAction(page))[1], 'auto', 'the window\'s log scrolls as before');
  for (const allowed of [true, false]) {
    await page.evaluate(a => window.x.update({ allowed: a, dir: null, near: [] }), allowed);
    await drag(page, 200, 400, [[12, 0], [80, 0]]);
    const after = await cam(page);
    near(after.yaw, 0, `the window does not turn (${allowed ? 'exploring' : 'watching'})`); assert.equal(after.looker, null);
    await page.mouse.move(200, 400); await page.mouse.down(); await page.clock.runFor(30);
    assert.equal((await cam(page)).looker, null, 'a press in the window is not taken (the log keeps its own scroll)');
    await page.mouse.up(); await page.clock.runFor(600);
    await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.up(); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
    assert.equal((await cam(page)).active, false, 'a tap in the window is not the camera\'s');
  }
};
windowStays.screen = 'window';
// C10 watching (Native not allowing an explore) in full screen turns too (12/06 user), with no browser pan on the picture.
const watching = async page => {
  await page.evaluate(() => window.x.update({ allowed: false }));
  assert.equal(await page.evaluate(() => window.x.diagnostics().shown), false, 'watching: no stick');
  assert.deepEqual(await touchAction(page), ['none', 'none'], 'full screen');
  await turnTo(page, -90);
  const after = await cam(page);
  near(after.yaw, -90, 'watching turns in full screen'); assert.equal(after.dir, -2);
  assert.deepEqual(await page.evaluate(() => window.sent), [], 'nothing sent');
};
// C11 every way out of full screen puts the camera back (yaw 0, Camera.init's, as a map entry) and lets the finger go: 關閉全螢幕, the browser's own
// exit (Esc / back: fullscreenchange), the eye closing (odin-eye.js drops odin-eye-full); a turn between portrait and landscape keeps it. A finger
// still down when full screen ends does not turn the window.
const exitReset = async page => {
  // iPhone Safari's way (no element full screen: the CSS layout alone, odin-fullscreen.mjs enterScreen), so the phone can be turned here.
  await page.evaluate(() => { document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined; });
  await fullScreen(page);
  const turned = async what => { await turnTo(page, -90); near((await cam(page)).yaw, -90, `${what}: turned`); };
  const back = async what => {
    await page.clock.runFor(1000);
    const after = await cam(page);
    near(after.yaw, 0, `${what}: yaw back`); assert.equal(after.dir, 0, `${what}: Camera.direction`); assert.equal(after.active, false);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('odin-fs')), false, `${what}: out of full screen`);
  };
  await turned('portrait');
  await page.setViewportSize({ width: H, height: W }); await page.clock.runFor(500); // the phone turned (odin-fullscreen.mjs turned)
  assert.equal(await page.evaluate(() => window.fs.mode()), 'landscape', 'turned to landscape');
  near((await cam(page)).yaw, -90, 'portrait -> landscape keeps the turn');
  await turnTo(page, 90, 400, 200); // landscape turns: +90 back to 0, then -90 again
  near((await cam(page)).yaw, 0, 'landscape turns');
  await turnTo(page, -90, 400, 200);
  near((await cam(page)).yaw, -90, 'landscape: turned');
  assert.equal(await fsButton(page, 'close'), true); await back('close button');
  await page.setViewportSize({ width: W, height: H }); await page.clock.runFor(200);
  await fullScreen(page); await turned('again');
  await page.evaluate(() => document.dispatchEvent(new Event('fullscreenchange'))); await back('the browser leaving full screen');
  await fullScreen(page); await turned('eye');
  await page.evaluate(() => document.getElementById('win').classList.remove('odin-eye-full')); await back('the eye closing');
  await page.evaluate(() => document.getElementById('win').classList.add('odin-eye-full')); await page.clock.runFor(100);
  await fullScreen(page);
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(230, 400); await page.clock.runFor(50);
  assert.equal((await cam(page)).active, true, 'held');
  assert.equal(await fsButton(page, 'close'), true); await page.clock.runFor(50);
  assert.deepEqual(await page.evaluate(() => [window.fs.mode(), window.cam().active, window.cam().idle]), ['window', false, true], 'let go as full screen ends');
  for (const x of [300, 350]) { await page.mouse.move(x, 400); await page.clock.runFor(200); }
  await page.mouse.up(); await back('a finger still down');
  assert.equal((await cam(page)).looker, null);
  assert.equal(await page.evaluate(() => window.resetNoMap()), 'ok', 'no map yet: nothing to put back, no throw');
  await page.evaluate(() => { window.left = () => { throw new Error('stage'); }; });
  await fullScreen(page);
  assert.equal(await fsButton(page, 'close'), true); await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.fs.mode()), 'window', 'close still works when the stage throws');
};
exitReset.screen = 'window';
const SCENARIOS = { turns, vertical, straighten, mapReset, stickTable, holdAndTurn, keysAndTurn, others, letGo, windowStays, watching, exitReset };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`camera drag ${name}`, { timeout: 120000 }, () => run({}, scenario));

const mutate = (path, from, to) => () => { const source = read(path); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [path]: source.replace(from, () => to) }; };
const MUTANTS = {
  stateNotSet: [mutate(STAGE, 'Camera.state = Camera.states.isometric;', ''), turns],
  shiftShell: [mutate(STAGE, 'KEYS.SHIFT = false; ', ''), vertical],
  ctrlShell: [mutate(STAGE, 'KEYS.CTRL = false;', ''), straighten],
  widthZero: [mutate(STAGE, 'lookScreen.width = Renderer.width;', 'lookScreen.width = 0;'), turns],
  rotateEveryMove: [mutate(STAGE, 'if (!Camera.action.active) Camera.rotate(true);', 'Camera.rotate(true);'), turns],
  rayOn: [mutate(STAGE, 'Mouse.screen = lookScreen; Mouse.intersect = false;', 'Mouse.screen = lookScreen;'), turns],
  screenKept: [mutate(STAGE, 'Mouse.screen = idleScreen; ', ''), turns],
  neverLetGo: [mutate(STAGE, 'if (x === null) { Camera.rotate(false);', 'if (x === null) {'), letGo],
  slopZero: [mutate(EXPLORE, 'LOOK_SLOP = 10', 'LOOK_SLOP = 0'), straighten],
  slopWide: [mutate(EXPLORE, 'LOOK_SLOP = 10', 'LOOK_SLOP = 40'), turns],
  tapNotHanded: [mutate(EXPLORE, 'if (tap && !turning) look(lookX, lookY);', ''), straighten],
  noEdge: [mutate(EXPLORE, 'if (event.clientX < EDGE || event.clientX > view.innerWidth - EDGE) return;', ''), others],
  noRightEdge: [mutate(EXPLORE, ' || event.clientX > view.innerWidth - EDGE) return;', ') return;'), others],
  slopXOnly: [mutate(EXPLORE, ' && Math.abs(event.clientY - lookY) <= LOOK_SLOP) return;', ') return;'), vertical],
  secondFingerTakes: [mutate(EXPLORE, 'if (!screen() || looker !== null ||', 'if (!screen() ||'), keysAndTurn],
  keysNoBeat: [mutate(EXPLORE, 'const on = pointer !== null || keys.size > 0;', 'const on = pointer !== null;'), keysAndTurn],
  beatNeverStops: [mutate(EXPLORE, 'else if (!on && beatTimer !== null) { view.clearInterval(beatTimer); beatTimer = null; }', ''), holdAndTurn],
  cancelIsTap: [mutate(EXPLORE, "lookEnd(type === 'pointerup')", 'lookEnd(true)'), letGo],
  intersectNotBack: [mutate(STAGE, 'Mouse.intersect = lookHeld.intersect; ', ''), turns],
  heldRetaken: [mutate(STAGE, 'lookHeld ??= { intersect: Mouse.intersect };', 'lookHeld = { intersect: Mouse.intersect };'), turns],
  endWithoutLook: [mutate(STAGE, 'if (lookHeld) { Mouse.screen', 'if (true) { Mouse.screen'), letGo],
  anyConsole: [mutate(EXPLORE, "picture?.parentElement !== win", '!picture'), others],
  anyTarget: [mutate(EXPLORE, ' || picture?.parentElement !== win) return;', ') return;'), others],
  windowTurns: [mutate(EXPLORE, 'if (!screen() || looker !== null ||', 'if (looker !== null ||'), windowStays],
  exploreOnly: [mutate(EXPLORE, 'if (!screen() || looker !== null ||', 'if (!screen() || !shown || looker !== null ||'), watching],
  fsClassWrong: [mutate(EXPLORE, "classList.contains('odin-fs')", "classList.contains('odin-explore-lock')"), watching],
  moveAfterExit: [mutate(EXPLORE, 'if (!screen()) { lookEnd(false); return; }', ''), exitReset],
  revokeEndsLook: [mutate(EXPLORE, 'if (!show) { keys.clear(); release(); } else', 'if (!show) { keys.clear(); release(); lookEnd(false); } else'), letGo],
  noReset: [mutate(FS, 'try { left(); } catch', 'try { /* */ } catch'), exitReset],
  resetOnEveryMode: [mutate(FS, 'if (was && !screen) { leaveScreen(); try { left(); }', 'try { left(); } catch { /* */ } if (was && !screen) { leaveScreen(); try { /* */ }'), exitReset],
  leftUncaught: [mutate(FS, 'try { left(); } catch { /* the stage', 'left(); try { /* */ } catch { /* the stage'), exitReset],
  resetNoInit: [mutate(STAGE, 'if (Camera.target) Camera.init();', ''), exitReset],
  resetNoTargetGuard: [mutate(STAGE, 'if (Camera.target) Camera.init();', 'Camera.init();'), exitReset],
  resetKeepsHold: [mutate(STAGE, 'this.cameraLook(null);', ''), exitReset],
  noBeat: [mutate(EXPLORE, 'if (on && beatTimer === null) beatTimer', 'if (false) beatTimer'), holdAndTurn],
  beatResends: [mutate(EXPLORE, 'if (dir !== want) steer(dir);', 'steer(dir);'), holdAndTurn],
  blurKeepsLook: [mutate(EXPLORE, 'const letGo = () => { keys.clear(); release(); lookEnd(false); };', 'const letGo = () => { keys.clear(); release(); };'), letGo],
  stickUnturned: [mutate(EXPLORE, 'return (((screen + (camera | 0)) % 8) + 8) % 8;', 'return ((screen % 8) + 8) % 8;'), stickTable],
  stickTurnedWrongWay: [mutate(EXPLORE, 'return (((screen + (camera | 0)) % 8) + 8) % 8;', 'return (((screen - (camera | 0)) % 8) + 8) % 8;'), stickTable],
  panAllowed: [mutate(CSS, 'html.odin-fs #game .combat-window.odin-eye-full > #log { touch-action: none; }', ''), watching],
  panOffInWindow: [mutate(CSS, 'html.odin-fs #game .combat-window.odin-eye-full > #log { touch-action: none; }', '#game .combat-window.odin-eye-full > #log { touch-action: none; }'), windowStays],
};
for (const [name, [served, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 120000 }, async () => {
  await assert.rejects(run(served(), scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
