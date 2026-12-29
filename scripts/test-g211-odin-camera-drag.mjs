// G8L-211 camera drag (12/06, g211-camera-drag-eval PLAN §3 + 中控 §7, pinch in the 2nd package (P1-P3 below); 12/23 user: up and down too - look at the sky; 12/06 user: full screen only, exploring or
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
const EXPLORE = 'odin-explore.mjs', STAGE = 'odin-rbl-stage.mjs', CSS = 'game-glass.css', FS = 'odin-fullscreen.mjs', LOOK = 'odin-look-stage.mjs', LOOKS = 'odin-look.mjs';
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
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Altitude } = await import(V + 'Renderer/Map/Altitude.js');
  const { mat2, vec2 } = await import(V + 'Utils/gl-matrix.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const stage = createRblStage({ scope: { maps: ['prontera', 'geffen'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  const idle = Mouse.screen; // R18: the stage's own idle point (odin-rbl-stage.mjs idleScreen), the one a finger let go gives back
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
    camera: () => { window.cameraReads++; return stage.cameraDirection(); }, look: (x, y) => stage.cameraLook(x, y), zoom: px => stage.cameraZoom(px),
    post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
  window.left = () => stage.cameraReset(); // app.js loadOdinExplore's left (a scenario may make it throw)
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => stage.canvas, left: () => window.left() });
  window.zoomNoMap = () => { const target = Camera.target; Camera.target = null; try { stage.cameraZoom(50); return Camera.zoomFinal; } finally { Camera.target = target; } };
  window.saved = () => JSON.parse(localStorage.getItem('Camera') ?? 'null')?.zoom ?? null; // Legacy's camera preference (Preferences/Camera.js, Camera.js:554-561)
  window.resetNoMap = () => { const target = Camera.target; Camera.target = null; try { stage.cameraReset(); return 'ok'; } catch (error) { return String(error); } finally { Camera.target = target; } };
  // MapRenderer.onRender's two picks (MapRenderer.js:338, :418-421), with a sprite as big as the canvas under the finger: what each found, what each threw.
  window.pickFrame = () => {
    EntityManager.forEach(entity => { entity.boundingRect = { x1: -1, y1: -1, x2: 1e4, y2: 1e4 }; });
    const got = { on: Mouse.intersect, ray: false, threw: null };
    try { if (Mouse.intersect) { got.ray = Altitude.intersect(Camera.modelView, Camera.projection, [0, 0]); EntityManager.setOverEntity(EntityManager.intersect()); } } catch (error) { got.threw = error.message; }
    return { ...got, over: EntityManager.getOverEntity() !== null };
  };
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
  // NDC y of the hero's head and feet through the matrices Legacy draws with (a sprite is about 2.6 cells tall)
  window.heroSpan = () => { const m = mat4.create(), [x, y, z] = Session.Entity.position; mat4.multiply(m, Camera.projection, Camera.modelView); return [2.6, 0].map(h => { const v = vec4.fromValues(x + 0.5, -(z + h), y + 0.5, 1); vec4.transformMat4(v, v, m); return v[1] / v[3]; }); };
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
  browser = await chromium.launch({ headless: true, args: ['--disable-features=RafAlignedTouchInput'] }); // a touch move reaches the page when sent, not on the next frame (the clock is Playwright's)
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
  assert.equal(after.active, false); assert.equal(after.idle, true, 'Mouse.screen is the idle point again'); assert.equal(after.intersect, true, 'Mouse.intersect back');
  assert.deepEqual(await moves(page), [], 'a turn alone sends nothing');
  const dirs = await page.evaluate(() => window.minimapDirs.slice(-3));
  assert.ok(dirs.length > 0 && dirs.every(d => d === after.entityDir), `the minimap arrow is the hero's own direction, not the camera's (MiniMapCommon.js:542): ${dirs}`);
};
// C2 (12/23 user, in place of 12/06 §7-1 "turn only"): a drag up looks up, a drag down looks down, by Legacy's own amount (Camera.js:361 and its third /
// first person's plain drag :403: dy / screen height * 300 degrees), counted from where it became a drag; the lowest is Legacy's own angle
// (Camera.range 230, :122); as far up as it goes the hero is still on the picture, near its bottom; a slanted drag does both at once; no zoom.
// A vertical swipe right after a tap on the same spot is a drag (past 10 px down), not the second tap of a double click.
const heroOnScreen = page => page.evaluate(() => window.heroSpan());
const vertical = async page => {
  const before = await cam(page);
  await drag(page, 200, 400, [[0, 12], [0, 150]]);
  assert.equal((await cam(page)).pitch, 230, 'down from Legacy\'s own angle: already the lowest'); near((await cam(page)).yaw, 0, 'yaw');
  await drag(page, 200, 400, [[0, -12], [0, -150]]);
  const after = await cam(page);
  near(after.pitch, 230 - (138 / PH) * 300, 'up 138 px'); near(after.yaw, 0, 'yaw'); assert.equal(after.zoom, before.zoom, 'zoom');
  assert.deepEqual(after.canvas.slice(0, 4), before.canvas.slice(0, 4), 'the canvas and the panel keep their size');
  await drag(page, 200, 400, [[0, 12], [0, 62]]);
  near((await cam(page)).pitch, 230 - (138 / PH) * 300 + (50 / PH) * 300, 'down 50 px');
  await drag(page, 200, 400, [[-12, -12], [-12 - 45, -12 - 20]]);
  near((await cam(page)).yaw, 90, 'a slanted drag turns'); near((await cam(page)).pitch, 230 - (138 / PH) * 300 + (50 / PH) * 300 - (20 / PH) * 300, 'and tilts at once');
  await drag(page, 200, 500, [[0, -12], [0, -450]]);
  const up = await cam(page), [head, feet] = await heroOnScreen(page);
  assert.ok(up.pitch < 180 - 25 && up.pitch > 90, `well above the horizon: ${up.pitch}`);
  assert.ok(head > -0.75 && head < -0.2 && feet < -0.75, `the hero stays, near the bottom (NDC y of head and feet): ${head}, ${feet}`);
  await drag(page, 200, 100, [[0, 12], [0, 600]]);
  assert.equal((await cam(page)).pitch, 230, 'back down to Legacy\'s own angle');
  await page.clock.runFor(1000); const down = await cam(page);
  assert.deepEqual([down.canvas, down.proj], [before.canvas, before.proj], 'and Legacy\'s own lens and projection');
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.up(); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000); // yaw back to 0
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
  await drag(page, 300, 300, [[0, -12], [0, -112]]); await page.clock.runFor(600);
  const tilted = (await cam(page)).pitch; near(tilted, 230 - (100 / PH) * 300, 'tilted');
  const zoom = (await cam(page)).zoom;
  // 12/08 (g211-explore-touch): at (300, 200), above the stick's area (lower left, x < 195 and y > 380), where a press is the floating stick's
  await drag(page, 300, 200, [[5, 3]]);
  near((await cam(page)).yaw, -90, 'a 5 px tap does not turn');
  await drag(page, 300, 200, [[3, 0], [8, 2]]);
  near((await cam(page)).yaw, -90, 'a tap whose finger wobbles 3 then 8 px does not turn');
  await page.clock.runFor(600);
  await page.clock.runFor(600);
  await page.mouse.move(300, 200); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
  near((await cam(page)).yaw, -90, 'taps 600 ms apart do not turn back');
  await page.mouse.move(300, 200); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(300);
  await page.mouse.move(304, 203); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
  const back = await cam(page);
  near(back.yaw, 0, 'two taps within 500 ms turn back'); assert.equal(back.pitch, 230, 'and look down again (Camera.js:330-346: Legacy\'s Shift double click)'); assert.equal(back.dir, 0); assert.equal(back.zoom, zoom, 'the zoom stays');
};
// C4 the turn is not kept: another map's entry puts the camera back to 0 (Camera.js:275-278, the stage's MapRenderer.onLoad -> Camera.init).
const mapReset = async page => {
  const before = await cam(page);
  await turnTo(page, -90); await drag(page, 200, 400, [[0, -12], [0, -112]]);
  near((await cam(page)).yaw, -90, 'turned'); near((await cam(page)).pitch, 230 - (100 / PH) * 300, 'tilted');
  await page.evaluate(() => window.enterMap('geffen'));
  await page.clock.runFor(1000);
  const after = await cam(page);
  near(after.yaw, 0, 'yaw after a map change'); assert.equal(after.dir, 0); assert.equal(after.pitch, 230, 'pitch after a map change'); assert.deepEqual(after.proj, before.proj, 'the lens too');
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
  const turned = async what => { await turnTo(page, -90); near((await cam(page)).yaw, -90, `${what}: turned`); await drag(page, 200, 300, [[0, -12], [0, -62]]); assert.ok((await cam(page)).pitch < 215, `${what}: tilted`); };
  const back = async what => {
    await page.clock.runFor(1000);
    const after = await cam(page);
    near(after.yaw, 0, `${what}: yaw back`); assert.equal(after.pitch, 230, `${what}: pitch back`); assert.equal(after.dir, 0, `${what}: Camera.direction`); assert.equal(after.active, false);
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
// 2nd package (12/06 user: pinch zoom in full screen only, exploring or watching, portrait or landscape; the window never zooms; leaving full
// screen puts it back). Expected values from Legacy: Camera.setZoom's rate as its drag zoom (Camera.js:373, zoomStep 15 / 10 = 1.5 per px), its
// bounds (Camera.js:374-379: |altitudeTo - altitudeFrom| 65 x MIN_ZOOM 1 .. MAX_ZOOM 5 outdoors), the gesture's 10 px (Mobile.js:356), Legacy's
// start zoom (Preferences/Camera.js zoom 125, Camera.js:303).
// A touch move waits in Chromium's input queue for a frame; a key event (F24: no handler on the page) behind it makes it reach the page first.
const touchOf = async page => {
  const cdp = await page.context().newCDPSession(page);
  return async (type, points) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    if (type === 'touchMove') for (const key of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type: key, key: 'F24', code: 'F24', windowsVirtualKeyCode: 135 });
  };
};
const STEP = 1.5, Z0 = 125, ZMIN = 65, ZMAX = 325;
// Two fingers a (fixed) and b on the picture; b goes to each x in turn (same y), the zoom after each.
async function pinchAlong(page, touch, a, b, xs, extra = []) {
  await touch('touchStart', [...extra, a]); await page.clock.runFor(50);
  await touch('touchStart', [...extra, a, b]); await page.clock.runFor(50);
  const zooms = [];
  for (const x of xs) { b = { ...b, x }; await touch('touchMove', [...extra, a, b]); await page.clock.runFor(50); zooms.push((await cam(page)).zoom); }
  return { b, zooms };
}
// P1 watching in portrait full screen: closing zooms out by Legacy's amount once past 10 px, spreading zooms in, both within Camera.js's bounds;
// the camera does not turn and the finger left after a pinch does not turn either, nor tap (two taps back to straight); nothing is sent.
const pinch = async page => {
  await page.evaluate(() => window.x.update({ allowed: false }));
  await turnTo(page, -90);
  const touch = await touchOf(page);
  const a = { x: 100, y: 400, id: 0 };
  const first = await pinchAlong(page, touch, a, { x: 200, y: 400, id: 1 }, [195, 180, 170]);
  let { b } = first;
  assert.deepEqual(first.zooms, [Z0, Z0 + 20 * STEP, Z0 + 30 * STEP], 'within 10 px nothing; then 1.5 per px from where the fingers began');
  assert.equal((await cam(page)).active, false, 'a pinch does not hold the turn');
  const a2 = { ...a, x: 110 };
  await touch('touchMove', [a2, b]); await page.clock.runFor(50); // the first finger moves too: the gap is both fingers'
  assert.equal((await cam(page)).zoom, Z0 + 40 * STEP);
  await touch('touchMove', [a2, { ...b, x: 380 }]); await page.clock.runFor(50);
  assert.equal((await cam(page)).zoom, ZMIN, 'spread far: Legacy\'s nearest');
  const third = { x: 300, y: 600, id: 2 };
  await touch('touchStart', [a2, { ...b, x: 380 }, third]); await page.clock.runFor(50);
  await touch('touchMove', [a2, { ...b, x: 380 }, { ...third, y: 300 }]); await page.clock.runFor(50);
  assert.equal((await cam(page)).zoom, ZMIN, 'a third finger is not the pinch\'s');
  await touch('touchEnd', [{ ...third, y: 300 }]); await page.clock.runFor(50);
  await touch('touchMove', [a2, { ...b, x: 90 }]); await page.clock.runFor(50);
  assert.equal((await cam(page)).zoom, ZMAX, 'close: Legacy\'s farthest');
  await touch('touchEnd', [{ ...b, x: 90 }]); await page.clock.runFor(50);
  for (const x of [130, 200]) { await touch('touchMove', [{ ...a, x }]); await page.clock.runFor(100); }
  near((await cam(page)).yaw, -90, 'the finger left after a pinch does not turn');
  await touch('touchEnd', [{ ...a, x: 200 }]); await page.clock.runFor(100);
  assert.equal((await cam(page)).looker, null);
  // A pinch whose fingers never moved is no tap: a tap right after on the same spot is no double click.
  ({ b } = await pinchAlong(page, touch, { x: 200, y: 400, id: 3 }, { x: 260, y: 400, id: 4 }, []));
  await touch('touchEnd', [b]); await touch('touchEnd', [{ x: 200, y: 400, id: 3 }]); await page.clock.runFor(100);
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(1000);
  near((await cam(page)).yaw, -90, 'a pinch then a tap is not two taps');
  // The first finger lifted first: the one left neither turns nor zooms, and a new finger with it pinches again.
  ({ b } = await pinchAlong(page, touch, { x: 100, y: 400, id: 5 }, { x: 200, y: 400, id: 6 }, []));
  await touch('touchEnd', [{ x: 100, y: 400, id: 5 }]); await page.clock.runFor(50);
  await touch('touchMove', [{ ...b, x: 300 }]); await page.clock.runFor(100);
  assert.deepEqual([(await cam(page)).zoom, (await cam(page)).yaw], [ZMAX, -90], 'the second finger alone');
  await touch('touchStart', [{ ...b, x: 300 }, { x: 250, y: 400, id: 7 }]); await page.clock.runFor(50);
  await touch('touchMove', [{ ...b, x: 300 }, { x: 150, y: 400, id: 7 }]); await page.clock.runFor(50);
  assert.deepEqual([(await cam(page)).zoom, (await cam(page)).yaw], [ZMAX - 100 * STEP, -90], 'a new finger pinches with it, no turn');
  await touch('touchEnd', [{ ...b, x: 300 }, { x: 150, y: 400, id: 7 }]); await page.clock.runFor(100);
  await drag(page, 200, 400, [[12, 0], [12 + 22.5, 0]]);
  near((await cam(page)).yaw, -135, 'all fingers up: one finger turns again');
  assert.deepEqual(await page.evaluate(() => window.sent), [], 'nothing sent');
  // The window blurring mid-pinch lets both fingers go.
  await pinchAlong(page, touch, { x: 100, y: 400, id: 8 }, { x: 200, y: 400, id: 9 }, [230]);
  await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.clock.runFor(50);
  assert.deepEqual(await page.evaluate(() => [window.x.diagnostics().looker, window.x.diagnostics().pincher]), [null, null], 'blur lets go');
  const zoom = (await cam(page)).zoom;
  assert.equal(await page.evaluate(() => window.zoomNoMap()), zoom, 'no map yet: nothing zooms');
};
// P2 exploring with the stick held: one finger on the picture turns, two (not the stick's) zoom, and the held walk goes on.
const pinchWithStick = async page => {
  const touch = await touchOf(page);
  const box = await page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  const stick = { x: box[0], y: box[1] - 30, id: 0 };
  await touch('touchStart', [stick]); await page.clock.runFor(200);
  assert.deepEqual(await moves(page), [0], 'north');
  let f = { x: 250, y: 400, id: 1 };
  await touch('touchStart', [stick, f]); await page.clock.runFor(50);
  for (const x of [262, 307]) { f = { ...f, x }; await touch('touchMove', [stick, f]); await page.clock.runFor(100); }
  near((await cam(page)).yaw, -90, 'stick + one finger: a turn');
  assert.equal((await cam(page)).active, true, 'held');
  const g = { x: 207, y: 400, id: 2 };
  await touch('touchStart', [stick, f, g]); await page.clock.runFor(50);
  assert.equal((await cam(page)).active, false, 'a second picture finger lets the turn go');
  await touch('touchMove', [stick, f, { ...g, x: 180 }]); await page.clock.runFor(50);
  assert.equal((await cam(page)).zoom, Z0 - 27 * STEP, 'stick + two fingers: a zoom (gap 100 -> 127)');
  near((await cam(page)).yaw, -90, 'no turn');
  await touch('touchEnd', [f, { ...g, x: 180 }]); await page.clock.runFor(200);
  assert.notEqual((await page.evaluate(() => window.x.diagnostics())).pointer, null, 'the stick is still held');
  await touch('touchEnd', [stick]); await page.clock.runFor(200);
};
// P3 the window never zooms (exploring or watching), and landscape full screen zooms; every way out of full screen puts Legacy's zoom and its
// saved preference back (Camera.init reads Preferences.zoom, Camera.js:303), also after the save (Camera.js:177-183, 3 s on Legacy's loop).
const pinchExit = async page => {
  const touch = await touchOf(page);
  await page.evaluate(() => { document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined; });
  await fullScreen(page);
  await page.setViewportSize({ width: H, height: W }); await page.clock.runFor(500);
  assert.equal(await page.evaluate(() => window.fs.mode()), 'landscape');
  const out = async (what, leave) => {
    let { b } = await pinchAlong(page, touch, { x: 150, y: 300, id: 0 }, { x: 250, y: 300, id: 1 }, [280]);
    await touch('touchEnd', [{ x: 150, y: 300, id: 0 }, b]); await page.clock.runFor(4000);
    assert.equal((await cam(page)).zoom, Z0 - 30 * STEP, `${what}: zoomed`);
    ({ b } = await pinchAlong(page, touch, { x: 150, y: 300, id: 2 }, { x: 250, y: 300, id: 3 }, [230]));
    await touch('touchEnd', [{ x: 150, y: 300, id: 2 }, b]); await page.clock.runFor(4000);
    assert.deepEqual([(await cam(page)).zoom, await page.evaluate(() => window.saved())], [Z0 - 10 * STEP, Z0 - 10 * STEP], `${what}: zoomed again and saved`);
    await leave();
    await page.clock.runFor(4000);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('odin-fs')), false, `${what}: out`);
    assert.deepEqual([(await cam(page)).zoom, await page.evaluate(() => window.saved())], [Z0, Z0], `${what}: Legacy's start zoom, saved`);
  };
  await out('close button', async () => assert.equal(await fsButton(page, 'close'), true));
  await page.setViewportSize({ width: W, height: H }); await page.clock.runFor(200);
  await fullScreen(page);
  await out('the eye closing', () => page.evaluate(() => document.getElementById('win').classList.remove('odin-eye-full')));
  await page.evaluate(() => document.getElementById('win').classList.add('odin-eye-full')); await page.clock.runFor(100);
  // Last: the test page lets the browser zoom itself with two fingers in the window (index.html says user-scalable=no; desktop Chromium does not read it).
  for (const allowed of [true, false]) {
    await page.evaluate(a => window.x.update({ allowed: a, dir: null, near: [] }), allowed);
    const { b } = await pinchAlong(page, touch, { x: 100, y: 400, id: 10 }, { x: 200, y: 400, id: 11 }, [230, 300]);
    await touch('touchEnd', [{ x: 100, y: 400, id: 10 }, b]); await page.clock.runFor(100);
    assert.deepEqual([(await cam(page)).zoom, (await cam(page)).looker], [Z0, null], `the window does not zoom (${allowed ? 'exploring' : 'watching'})`);
  }
  // The browser takes those fingers itself (#log touch-action auto: pointercancel); were they the page's, the window still would not zoom.
  await page.evaluate(() => {
    const log = document.getElementById('log'), at = (type, pointerId, clientX) => log.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX, clientY: 400, pointerType: 'touch' }));
    at('pointerdown', 21, 100); at('pointerdown', 22, 200); at('pointermove', 22, 260); at('pointermove', 22, 300);
  });
  await page.clock.runFor(100);
  assert.deepEqual([(await cam(page)).zoom, (await cam(page)).looker], [Z0, null], 'the window takes no finger');
};
pinchExit.screen = 'window';
// C12 (12/23) a mouse: the picture lies over the log's text; a drag must not select it - the next press on a selection starts the browser's own drag of
// that text, which takes the pointer away (pointercancel) and the camera stops turning.
const mouseTwice = async page => {
  await page.evaluate(() => { document.getElementById('log').textContent = 'battle log '.repeat(400); });
  await turnTo(page, -90); near((await cam(page)).yaw, -90, 'the first drag');
  assert.equal(await page.evaluate(() => String(getSelection())), '', 'no text is selected under the picture');
  await drag(page, 200, 400, [[0, -12], [0, -112]]); near((await cam(page)).pitch, 230 - (100 / PH) * 300, 'the second drag is the camera\'s too');
  await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('log')); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await turnTo(page, -45); near((await cam(page)).yaw, -135, 'even on text selected before (in the window)');
};
// C13 (12/25) a map load or a teleport while the finger is still down turns Legacy's picks on again (MapRenderer.js:254, :658). The sprite under the
// finger went to EntityManager.setOverEntity, whose onMouseOver / onMouseOut the eye never installs: from then on every frame threw and the picture stood still.
const loadWhileHeld = async page => {
  const quiet = { ray: false, threw: null, over: false };
  await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(230, 400); await page.clock.runFor(50);
  assert.equal((await cam(page)).active, true, 'held');
  for (const map of ['prontera', 'geffen']) { // the same map again is a teleport
    await page.evaluate(name => window.enterMap(name), map);
    assert.deepEqual(await page.evaluate(() => window.pickFrame()), { on: true, ...quiet }, `${map} loaded under the finger: nothing picked, nothing thrown`);
  }
  await page.mouse.move(260, 400); await page.clock.runFor(50);
  assert.deepEqual(await page.evaluate(() => window.pickFrame()), { on: false, ...quiet }, 'the finger moves on');
  await page.mouse.up(); await page.clock.runFor(1000);
  assert.deepEqual(await page.evaluate(() => window.pickFrame()), { on: true, ...quiet }, 'the finger is up');
  await turnTo(page, -90); near((await cam(page)).yaw % 360, (await cam(page)).yaw, 'and the next drag turns'); assert.equal((await cam(page)).idle, true);
};
const SCENARIOS = { turns, vertical, mouseTwice, straighten, mapReset, loadWhileHeld, stickTable, holdAndTurn, keysAndTurn, others, letGo, windowStays, watching, exitReset, pinch, pinchWithStick, pinchExit };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`camera drag ${name}`, { timeout: 120000 }, () => run({}, scenario));

const mutate = (path, from, to) => () => { const source = read(path); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [path]: source.replace(from, () => to) }; };
const MUTANTS = {
  stateNotSet: [mutate(STAGE, 'Camera.state = Camera.states.isometric;', ''), turns],
  shiftShell: [mutate(STAGE, 'KEYS.SHIFT = false; ', ''), turns],
  shiftNotForTheDoubleTap: [mutate(STAGE, 'KEYS.SHIFT = true; ', 'KEYS.SHIFT = false; '), straighten],
  tiltWrongWay: [mutate(LOOK, 'bound(this.angleFinal[0] + (dy /', 'bound(this.angleFinal[0] - (dy /'), vertical],
  tiltRate: [mutate(LOOKS, 'perHeight: 300', 'perHeight: 200'), vertical],
  tiltPastLegacysLowest: [mutate(LOOK, 'const bound = p => Math.min(LOOK.down, ', 'const bound = p => Math.min(270, '), vertical],
  tiltUnbounded: [mutate(LOOK, 'Math.max(upLimit(aspect()), p)); //', 'Math.max(60, p)); //'), vertical],
  lensKept: [mutate(LOOK, 'if (!owned) project(LOOK.lens); ', ''), vertical],
  selects: [mutate(CSS, 'html { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }', ''), mouseTwice],
  ctrlShell: [mutate(STAGE, 'KEYS.CTRL = false;', ''), straighten],
  widthZero: [mutate(STAGE, 'lookScreen.width = Renderer.width;', 'lookScreen.width = 0;'), turns],
  rotateEveryMove: [mutate(STAGE, 'if (!Camera.action.active) Camera.rotate(true);', 'Camera.rotate(true);'), turns],
  rayOn: [mutate(STAGE, 'Mouse.screen = lookScreen; Mouse.intersect = false;', 'Mouse.screen = lookScreen;'), turns],
  picksUnderFinger: [mutate(STAGE, 'if (lookHeld) return miss; ', ''), loadWhileHeld],
  screenKept: [mutate(STAGE, 'Mouse.screen = idleScreen; ', ''), turns],
  neverLetGo: [mutate(STAGE, 'if (x === null) { Camera.rotate(false);', 'if (x === null) {'), letGo],
  slopZero: [mutate(EXPLORE, 'LOOK_SLOP = 10', 'LOOK_SLOP = 0'), straighten],
  slopWide: [mutate(EXPLORE, 'LOOK_SLOP = 10', 'LOOK_SLOP = 40'), turns],
  tapNotHanded: [mutate(EXPLORE, 'if (tap && !turning) look(lookX, lookY);', ''), straighten],
  noEdge: [mutate(EXPLORE, 'if (event.clientX < EDGE || event.clientX > view.innerWidth - EDGE) return;', ''), others],
  noRightEdge: [mutate(EXPLORE, ' || event.clientX > view.innerWidth - EDGE) return;', ') return;'), others],
  slopXOnly: [mutate(EXPLORE, ' && Math.abs(event.clientY - lookY) <= LOOK_SLOP) return;', ') return;'), vertical],
  secondFingerTakes: [mutate(EXPLORE, 'if (looker !== null) { pinchStart(event); return; }', ''), keysAndTurn],
  keysNoBeat: [mutate(EXPLORE, 'const on = pointer !== null || keys.size > 0;', 'const on = pointer !== null;'), keysAndTurn],
  beatNeverStops: [mutate(EXPLORE, 'else if (!on && beatTimer !== null) { view.clearInterval(beatTimer); beatTimer = null; }', ''), holdAndTurn],
  cancelIsTap: [mutate(EXPLORE, "lookEnd(type === 'pointerup' && !met)", 'lookEnd(true)'), letGo],
  intersectNotBack: [mutate(STAGE, 'Mouse.intersect = lookHeld.intersect; ', ''), turns],
  heldRetaken: [mutate(STAGE, 'lookHeld ??= { intersect: Mouse.intersect };', 'lookHeld = { intersect: Mouse.intersect };'), turns],
  endWithoutLook: [mutate(STAGE, 'if (lookHeld) { Mouse.screen', 'if (true) { Mouse.screen'), letGo],
  anyConsole: [mutate(EXPLORE, "picture?.parentElement !== win", '!picture'), others],
  anyTarget: [mutate(EXPLORE, ' || picture?.parentElement !== win) return;', ') return;'), others],
  windowTurns: [mutate(EXPLORE, 'if (!screen() || pincher !== null ||', 'if (pincher !== null ||'), windowStays],
  stickPressNoPinch: [mutate(EXPLORE, 'looker = press.id; lookX = press.x; lookY = press.y; turning = false; press = tapper = null;', ''), keysAndTurn], // 12/08 explore touch
  exploreOnly: [mutate(EXPLORE, 'if (!screen() || pincher !== null ||', 'if (!screen() || !shown || pincher !== null ||'), watching],
  fsClassWrong: [mutate(EXPLORE, "classList.contains('odin-fs')", "classList.contains('odin-explore-lock')"), watching],
  moveAfterExit: [mutate(EXPLORE, 'if (!screen()) { lookEnd(false); return; }', ''), exitReset],
  revokeEndsLook: [mutate(EXPLORE, 'if (!show) { keys.clear(); release(); navShow(true); } else', 'if (!show) { keys.clear(); release(); navShow(true); lookEnd(false); } else'), letGo],
  noReset: [mutate(FS, 'try { (screen ? entered : left)(); } catch', 'try { if (screen) entered(); } catch'), exitReset],
  resetOnEveryMode: [mutate(FS, 'if (was !== screen) try { (screen ? entered : left)(); }', 'try { left(); }'), exitReset],
  leftUncaught: [mutate(FS, 'try { (screen ? entered : left)(); } catch {', '(screen ? entered : left)(); try { /* */ } catch {'), exitReset],
  resetNoInit: [mutate(STAGE, 'if (Camera.target) Camera.init();', ''), exitReset],
  resetNoTargetGuard: [mutate(STAGE, 'if (Camera.target) Camera.init();', 'Camera.init();'), exitReset],
  resetKeepsHold: [mutate(STAGE, 'this.cameraLook(null);', ''), exitReset],
  noBeat: [mutate(EXPLORE, 'if (on && beatTimer === null) beatTimer', 'if (false) beatTimer'), holdAndTurn],
  beatResends: [mutate(EXPLORE, 'if (dir !== want) steer(dir);', 'steer(dir);'), holdAndTurn],
  blurKeepsLook: [mutate(EXPLORE, 'const letGo = () => { keys.clear(); release(); lookEnd(false); };', 'const letGo = () => { keys.clear(); release(); };'), letGo],
  stickUnturned: [mutate(EXPLORE, 'return (((screen + cam) % 8) + 8) % 8;', 'return ((screen % 8) + 8) % 8;'), stickTable],
  stickTurnedWrongWay: [mutate(EXPLORE, 'return (((screen + cam) % 8) + 8) % 8;', 'return (((screen - cam) % 8) + 8) % 8;'), stickTable],
  panAllowed: [mutate(CSS, 'html.odin-fs #game .combat-window.odin-eye-full > #log { touch-action: none; }', ''), watching],
  panOffInWindow: [mutate(CSS, 'html.odin-fs #game .combat-window.odin-eye-full > #log { touch-action: none; }', '#game .combat-window.odin-eye-full > #log { touch-action: none; }'), windowStays],
  // 2nd package (pinch)
  windowPinches: [mutate(EXPLORE, 'if (!screen() || pincher !== null ||', 'if (pincher !== null ||'), pinchExit],
  pinchExploreOnly: [mutate(EXPLORE, 'if (!screen() || pincher !== null ||', 'if (!screen() || !shown || pincher !== null ||'), pinch],
  pinchSlopZero: [mutate(EXPLORE, 'PINCH_SLOP = 10', 'PINCH_SLOP = 0'), pinch],
  pinchSlopWide: [mutate(EXPLORE, 'PINCH_SLOP = 10', 'PINCH_SLOP = 40'), pinch],
  slopEveryMove: [mutate(EXPLORE, 'if (!zooming && Math.abs(now - gap) <= PINCH_SLOP) return;', 'if (Math.abs(now - gap) <= PINCH_SLOP) return;'), pinch],
  gapNotKept: [mutate(EXPLORE, 'zoom(now - gap); gap = now;', 'zoom(now - gap);'), pinch],
  turnHeldInPinch: [mutate(EXPLORE, '    look(null);\n    turning = pinched = true;', '    turning = pinched = true;'), pinchWithStick],
  pinchIsTap: [mutate(EXPLORE, 'turning = pinched = true;', 'pinched = true;'), pinch],
  leftFingerTurns: [mutate(EXPLORE, '    if (pinched) return;\n', ''), pinch],
  firstUpStuck: [mutate(EXPLORE, 'if (id === looker) { looker = pincher; ax = bx; ay = by; }', ''), pinch],
  thirdFingerPinches: [mutate(EXPLORE, 'if (!screen() || pincher !== null ||', 'if (!screen() ||'), pinch],
  pincherIgnored: [mutate(EXPLORE, 'if (event.pointerId !== looker && event.pointerId !== pincher) return;', 'if (event.pointerId !== looker) return;'), pinch],
  firstFingerNotTracked: [mutate(EXPLORE, 'if (event.pointerId === looker) { ax = event.clientX; ay = event.clientY; } else {', '{'), pinch],
  blurKeepsPincher: [mutate(EXPLORE, 'looker = pincher = null; turning = pinched = rubber = false;', 'looker = null; turning = pinched = rubber = false;'), pinch],
  pinchedKept: [mutate(EXPLORE, 'looker = pincher = null; turning = pinched = rubber = false;', 'looker = pincher = null; turning = rubber = false;'), pinch],
  firstUpEndsAll: [mutate(EXPLORE, 'if (pincher !== null && (event.pointerId === pincher || event.pointerId === looker))', 'if (pincher !== null && event.pointerId === pincher)'), pinch],
  zoomWrongWay: [mutate(STAGE, 'Camera.setZoom(-px / 10);', 'Camera.setZoom(px / 10);'), pinch],
  zoomRate: [mutate(STAGE, 'Camera.setZoom(-px / 10);', 'Camera.setZoom(-px / 5);'), pinch],
  zoomNoMap: [mutate(STAGE, '      if (!Camera.target) return; // no map yet', '      // no map yet'), pinch],
  zoomUnbounded: [mutate(STAGE, 'Camera.setZoom(-px / 10);', 'Camera.zoomFinal -= px * 1.5;'), pinch],
  homeRetaken: [mutate(STAGE, 'zoomHome ??= {', 'zoomHome = {'), pinchExit],
  homeNotBack: [mutate(STAGE, 'if (zoomHome) { Object.assign(CameraPreferences, zoomHome); CameraPreferences.save(); }', ''), pinchExit],
  homeNotSaved: [mutate(STAGE, 'Object.assign(CameraPreferences, zoomHome); CameraPreferences.save();', 'Object.assign(CameraPreferences, zoomHome);'), pinchExit],
  zoomNotWired: [mutate(EXPLORE, 'zooming = true; zoom(now - gap);', 'zooming = true;'), pinchWithStick],
};
for (const [name, [served, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 120000 }, async () => {
  await assert.rejects(run(served(), scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
