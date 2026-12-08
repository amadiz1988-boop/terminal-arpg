// G8L-211 沉浸模式 第一期 against Legacy's real camera: real Chromium (390x844, touch), the real sources (odin-rbl-stage.mjs with the vendored
// Legacy Camera.update, odin-immersive.mjs, odin-fullscreen.mjs, odin-eye.css), wired as app.js wires them (left -> cameraReset, immersive ->
// stage.immersive), Playwright's manual clock. The rules themselves are test-g211-odin-immersive.mjs (a stand-in camera); here it is what Legacy's own
// Camera.update (vendor/rbl/Renderer/Camera.js:490-551) draws from what the director writes:
//   a cut is whole in the very next Camera.update (angle, zoom and position equal their goals: Legacy has nothing left to ease, as after its own
//   Camera.init :275-282); a same-map teleport (Legacy's own: MapRenderer.onLoad -> Camera.init) keeps the director's bearing; between cuts the
//   angle Legacy really draws never turns faster than the ceiling; the player's drag (Camera.rotate, :384) is the player's for 3 s; off and
//   leaving full screen give Legacy's own view back (Camera.init). And the button: 沉浸模式, the camera icon, full screen only, hidden with the rest.
// Expected values: Legacy's (map entry 230 / 0 / Preferences.zoom 125, Camera.js:275-303; drag -dx / width x 720, :384), the REPORT's LIMITS
// (R7: 40 deg/s, 16 deg/s, 80 /s in a tall panel), and the shot table's rows by their numbers (two-shot 214 / 96, relocate 230 / 140).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const STAGE = 'odin-rbl-stage.mjs', FS = 'odin-fullscreen.mjs', CSS = 'odin-eye.css';
const W = 390, H = 844;
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/${CSS}"><body style="margin:0">
<main id="game"><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:${W}px;height:${H}px;margin:0;padding:0">
<div class="titlebar log-titlebar" style="position:absolute;left:0;top:0;right:0;height:40px"></div>
<div class="console" id="log" style="position:absolute;left:0;top:40px;right:0;bottom:0"></div>
</section></main><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/';
  Math.random = () => 0; // the style draw: the first of the bag, 古典 (and Legacy's quake jitter, unused here)
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const stage = window.stage = createRblStage({ scope: { maps: ['prontera', 'geffen'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  stage.canvas.className = 'odin-eye-layer';
  Object.assign(stage.canvas.style, { position: 'absolute', left: '0px', top: '0px', width: '${W}px', height: '${H}px', pointerEvents: 'none' });
  document.getElementById('win').append(stage.canvas);
  stage.size(${W}, ${H}, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  const self = { id: 10, kd: 'pc', cls: 0, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] };
  window.enterMap = (map, x, y, weapon = 0) => { feed.feed(undefined, { k: 'base', map, self: { ...self, x, y, look: self.look.map((v, i) => (i === 2 ? weapon : v)) } }); PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); MapRenderer.onLoad(); }; // MapRenderer.js:658 after a load
  window.enterMap('prontera', 150, 150);
  window.event = event => feed.feed({ at: Date.now(), ...event });
  window.mob = (id, x, y) => window.event({ e: 'in', id, kd: 'mob', cls: 1002, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 7, nm: 'x' });
  window.hit = (s, t, ty = 0) => window.event({ e: 'act', s, t, amo: 400, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty });
  // MapRenderer.onRender's Camera.update (MapRenderer.js:326) on the page clock, and after each what Legacy really draws with: its angle, zoom and
  // position (not their goals). worst: the fastest it moved between two updates with no cut of the director's between them, per second.
  window.worst = { yaw: 0, pitch: 0, zoom: 0 };
  let last = null, cutAt = -1e9; // a cut is counted when its beat comes and lands in the next frame: the updates up to 64 ms after the count changed are the cut
  setInterval(() => {
    Camera.update(Date.now());
    const now = { at: Date.now(), yaw: Camera.angle[1], pitch: Camera.angle[0], zoom: Camera.zoom, cuts: stage.diagnostics().immersive.cuts, on: stage.diagnostics().immersive.on };
    if (last && now.cuts !== last.cuts) cutAt = now.at;
    if (last && now.on && last.on && now.at - cutAt > 64 && now.at > last.at) {
      const s = (now.at - last.at) / 1000, turn = Math.abs(((((now.yaw - last.yaw + 540) % 360) + 360) % 360) - 180);
      window.worst.yaw = Math.max(window.worst.yaw, turn / s); window.worst.pitch = Math.max(window.worst.pitch, Math.abs(now.pitch - last.pitch) / s); window.worst.zoom = Math.max(window.worst.zoom, Math.abs(now.zoom - last.zoom) / s);
    }
    last = now;
  }, 16);
  window.left = () => stage.cameraReset(); // app.js loadOdinExplore: left, immersive
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => stage.canvas, left: () => window.left(), immersive: on => window.direct(on) });
  window.direct = on => stage.immersive(on);
  window.cam = () => ({ yaw: Camera.angle[1] + 0, pitch: Camera.angle[0], zoom: Camera.zoom, x: -Camera.position[0], y: -Camera.position[1],
    goal: [Camera.angleFinal[0], Camera.angleFinal[1] + 0, Camera.zoomFinal], hero: Camera.target === Session.Entity, look: Camera.target ? [Camera.target.position[0], Camera.target.position[1]] : null,
    heroAt: [Session.Entity.position[0], Session.Entity.position[1]], mob: id => null, d: stage.diagnostics().immersive });
  window.has = id => Boolean(EntityManager.get(id));
  const { default: Mouse } = await import(V + '__stubs__/Controls/MouseEventHandler.js');
  window.pick = on => { if (on !== undefined) Mouse.intersect = on; return Mouse.intersect; };
  // Legacy's hover pick (EntityManager.js:508 intersect, called by MapRenderer.js:418-421) with every monster's rectangle over the whole screen.
  window.pickAll = () => { EntityManager.forEach(e => { if (e.objecttype === 5) Object.assign(e.boundingRect, { x1: -1e6, y1: -1e6, x2: 1e6, y2: 1e6 }); }); return EntityManager.intersect()?.GID ?? null; };
  window.dying = () => { let n = 0; EntityManager.forEach(e => { if (e.objecttype === 5 && e.action === e.ACTION.DIE) n++; }); return n; };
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
    await page.clock.runFor(1000); // Camera.init's MapRenderer import has set the zoom; the camera rests at Legacy's map entry
    await scenario(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); overrides = {}; }
}
const cam = page => page.evaluate(() => { const c = window.cam(); delete c.mob; return c; });
const press = (page, name) => page.evaluate(n => { const b = document.querySelector(`.odin-fs-${n}`); return b.hidden ? null : (b.click(), true); }, name);
const button = page => page.evaluate(() => { const b = document.querySelector('.odin-fs-immersive'); const s = getComputedStyle(b);
  return { hidden: b.hidden, label: b.getAttribute('aria-label'), title: b.title, pressed: b.getAttribute('aria-pressed'), opacity: s.opacity, touch: s.pointerEvents, disc: getComputedStyle(b.querySelector('i')).backgroundColor, icon: b.querySelector('svg').innerHTML }; });
const near = (actual, expected, what, slack = 1e-6) => assert.ok(Math.abs(actual - expected) <= slack, `${what}: ${actual} != ${expected}`);
const turn = (a, b) => Math.abs(((((b - a + 540) % 360) + 360) % 360) - 180);
const LEGACY_ENTRY = [230, 0, 125]; // Camera.init: range 230 (Camera.js:122, :275), rotationFrom % 360 = 0 (:276), Preferences.zoom 125 (:303)
async function fullScreen(page) { assert.equal(await press(page, 'full'), true); await page.clock.runFor(100); assert.equal(await page.evaluate(() => window.fs.mode()), 'portrait'); }
async function directorOn(page) { await fullScreen(page); assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(100); assert.equal((await cam(page)).d.on, true); }

// B the button: full screen only, its name, the camera icon (中控 12/06: candidate B), a lamp when on; 隱藏介面 fades it with the rest; a turn keeps
// the mode; every way out of full screen, and the button again, give Legacy's own view back.
const theButton = async page => {
  assert.equal((await button(page)).hidden, true, 'in the window: no 沉浸模式 button');
  // iPhone Safari: no element full screen, the CSS layout alone (odin-fullscreen.mjs enterScreen), so the phone can be turned here.
  await page.evaluate(() => { document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined; });
  await fullScreen(page);
  const off = await button(page);
  assert.deepEqual([off.hidden, off.label, off.title, off.pressed], [false, '沉浸模式', '沉浸模式', 'false']);
  assert.equal(off.icon, '<rect x="3" y="10" width="12" height="9" rx="1.5"></rect><path d="m15 13 6-3v9l-6-3"></path><circle cx="6.5" cy="6.5" r="2.5"></circle><circle cx="12" cy="6.5" r="2.5"></circle>', 'the camera (icon-candidates.json B)');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.odin-fs-bar > button:not([hidden])')].map(b => b.getAttribute('aria-label'))), ['隱藏介面', '沉浸模式', '錄影', '拍照', '轉橫向', '收起工具列', '關閉全螢幕'], 'left of 錄影 (R4b: 收納 before close)');
  // Seven buttons (R4b added 收納) beside the minimap (game-glass.css .odin-minimap: left 6, 128 px wide): the bar starts 6 px clear of it on every
  // phone width, and the buttons' discs (at most 32 px) never touch.
  for (const width of [390, 375, 360]) {
    await page.setViewportSize({ width, height: H });
    await page.evaluate(() => { for (const a of document.getAnimations()) a.finish(); }); // R4b slide (odin-eye.css width 200ms): measure where it ends
    const bar = await page.evaluate(() => ({ left: document.querySelector('.odin-fs-bar').getBoundingClientRect().left,
      discs: [...document.querySelectorAll('.odin-fs-bar > button:not([hidden]) > i')].map(i => { const r = i.getBoundingClientRect(); return [r.left, r.right]; }) }));
    assert.equal(bar.discs.length, 7);
    assert.ok(bar.left >= 6 + 128 + 6 - 0.5, `${width} px: the bar is clear of the minimap: ${bar.left}`);
    for (let i = 1; i < bar.discs.length; i++) assert.ok(bar.discs[i][0] - bar.discs[i - 1][1] >= 2, `${width} px: discs ${i - 1} and ${i} do not touch: ${JSON.stringify(bar.discs)}`);
  }
  await page.setViewportSize({ width: W, height: H });
  assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(100);
  const on = await button(page);
  assert.deepEqual([on.pressed, (await cam(page)).d.on], ['true', true]);
  assert.equal(on.disc, 'rgba(196, 150, 60, 0.78)', 'on: the disc is lit');
  assert.notEqual(off.disc, on.disc);
  const faded = to => page.waitForFunction(want => (Number(getComputedStyle(document.querySelector('.odin-fs-immersive')).opacity) < 0.01) === want, to, { timeout: 15000 }); // the fade is the compositor's time
  assert.equal(await press(page, 'eye'), true); await faded(true); // 隱藏介面 (#778): the bar's buttons fade out and let touches through
  const bare = await button(page);
  assert.deepEqual([bare.touch, bare.pressed, (await cam(page)).d.on], ['none', 'true', true], 'hidden with the rest; the mode goes on');
  await page.evaluate(() => document.querySelector('.odin-fs-eye').click()); await faded(false);
  await page.evaluate(() => window.hit(10, 20)); // nothing to fight yet: no entity 20
  await page.setViewportSize({ width: H, height: W }); await page.clock.runFor(500); // the phone turned
  assert.deepEqual([await page.evaluate(() => window.fs.mode()), (await button(page)).pressed, (await cam(page)).d.on], ['landscape', 'true', true], 'a turn keeps the mode');
  await page.setViewportSize({ width: W, height: H }); await page.clock.runFor(500);
  await page.clock.runFor(3000);
  assert.notDeepEqual((await cam(page)).goal, LEGACY_ENTRY, 'the director has the camera (the patrol shot)');
  assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(100); // off by the button: a cut back to Legacy's own view
  let c = await cam(page);
  assert.deepEqual([(await button(page)).pressed, c.d.on, c.hero, c.goal, [c.pitch, c.yaw]], ['false', false, true, LEGACY_ENTRY, [230, 0]]);
  assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(3000);
  assert.equal(await press(page, 'close'), true); await page.clock.runFor(100); // every way out of full screen ends it (left -> cameraReset)
  c = await cam(page);
  assert.deepEqual([await page.evaluate(() => window.fs.mode()), (await button(page)).pressed, c.d.on, c.hero, c.goal], ['window', 'false', false, true, LEGACY_ENTRY]);
  await fullScreen(page);
  assert.equal((await button(page)).pressed, 'false', 'full screen again starts with the mode off');
  await page.evaluate(() => { window.direct = () => { throw new Error('no stage yet'); }; });
  assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(100);
  assert.equal((await button(page)).pressed, 'false', 'the stage could not: the button does not say on');
};

// L Legacy's real Camera.update draws the director's shots: a cut whole at once, a teleport on the same bearing, every move under the ceiling.
const realCamera = async page => {
  await directorOn(page);
  await page.clock.runFor(3000);
  let c = await cam(page);
  assert.deepEqual([c.d.style, c.d.shot, c.hero], ['classic', 'wide', false], 'the patrol shot: Legacy follows the look point');
  near(c.pitch, 224, 'Legacy has eased down to the patrol shot\'s height', 0.5);
  await page.evaluate(() => { window.mob(20, 152, 150); window.mob(21, 150, 144); });
  assert.deepEqual(await page.evaluate(() => [window.has(20), window.has(21)]), [true, true], 'the monsters are Legacy entities');
  const before = (await cam(page)).d.cuts;
  await page.evaluate(() => window.hit(10, 20)); await page.clock.runFor(48); // 開戰: the two-shot, a cut (the patrol's 132 to 96 is 27%)
  c = await cam(page);
  assert.deepEqual([c.d.shot, c.d.cuts, c.d.foe], ['two-shot', before + 1, 20]);
  assert.deepEqual(c.goal.map(v => Math.round(v * 100) / 100), [214, Math.round(c.goal[1] * 100) / 100, 96]);
  near(c.pitch, 214, 'the cut is whole in the next Camera.update: height'); near(c.zoom, 96, 'zoom'); near(c.yaw, c.goal[1], 'turn');
  near(c.x, 151, 'position: the look point, half way to the foe'); near(c.y, 150, 'position y');
  for (let i = 0; i < 6; i++) { await page.evaluate(n => { window.hit(10, 20, n === 3 ? 10 : 0); window.hit(20, 10); }, i); await page.clock.runFor(1000); }
  await page.evaluate(() => { window.event({ e: 'out', id: 20, why: 1 }); }); await page.clock.runFor(3000);
  const bearing = (await cam(page)).goal[1];
  // 蒼蠅翅膀: Legacy's own same-map entry (Camera.init puts the angle back to 0, Camera.js:275-278); the director's cut keeps its bearing.
  await page.evaluate(() => window.enterMap('prontera', 60, 240));
  await page.evaluate(() => import('/vendor/rbl/Renderer/MapRenderer.js')); // Camera.init's late write and the director's map entry after it have settled
  await page.clock.runFor(48);
  c = await cam(page);
  assert.equal(c.d.shot, 'relocate');
  assert.deepEqual(c.heroAt, [60, 240]);
  near(c.x, 60, 'the camera is at the new place at once'); near(c.y, 240, 'y');
  near(turn(c.yaw, bearing), 0, 'the bearing is kept through Legacy\'s Camera.init', 0.01); near(c.pitch, 230, 'relocate height'); near(c.zoom, 140, 'relocate zoom');
  for (const ms of [100, 400, 600]) { await page.clock.runFor(ms); near((await cam(page)).zoom, 140, `the cut stands ${ms} ms on: Legacy's own late zoom (Camera.js:303) did not pull it back`); } // inside the relocate shot's hold (R7: 1.25 s)
  await page.clock.runFor(2000);
  const worst = await page.evaluate(() => window.worst);
  assert.ok(worst.yaw <= 40.5 && worst.pitch <= 16.5 && worst.zoom <= 81, `what Legacy drew never moved faster than the tall panel's ceiling (R7: 40 / 16 / 80 per second): ${JSON.stringify(worst)}`);
  assert.ok(worst.pitch > 1 && worst.zoom > 5, `and it did move: ${JSON.stringify(worst)}`);
};

// K 鎖定 (R7): the hero's walk that ends next to a monster of Legacy's entity list is 開戰 before any blow; next to a player, or a monster dying
// (Legacy keeps it for its fall, ACTION.DIE), is not.
const theLock = async page => {
  await directorOn(page);
  await page.clock.runFor(3000);
  await page.evaluate(() => { window.mob(20, 155, 150); window.mob(21, 150, 158); window.event({ e: 'in', id: 30, kd: 'pc', cls: 0, x: 146, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'p' }); });
  const walk = (tx, ty) => page.evaluate(([x, y]) => window.event({ e: 'mv', id: 10, fx: 150, fy: 150, tx: x, ty: y, t0: Date.now() }), [tx, ty]);
  await walk(147, 150); await page.clock.runFor(48);
  let c = await cam(page);
  assert.deepEqual([c.d.shot, c.d.foe], ['wide', null], 'next to a player: no lock');
  await page.evaluate(() => window.event({ e: 'out', id: 21, why: 1 })); await page.clock.runFor(48);
  assert.deepEqual(await page.evaluate(() => [window.has(21), window.dying()]), [false, 1], 'Legacy frees its id at once and keeps the dying monster in its list for its fall, its GID cleaned to -1 (Engine/MapEngine/Entity.js:378-382, Entity.js:479-482)');
  await walk(150, 157); await page.clock.runFor(48);
  c = await cam(page);
  assert.deepEqual([c.d.shot, c.d.foe], ['wide', null], 'next to a dying monster: no lock');
  await walk(154, 150); await page.clock.runFor(48);
  c = await cam(page);
  assert.deepEqual([c.d.shot, c.d.foe, c.d.mood], ['two-shot', 20, 'fight'], 'next to a monster: 開戰 before any blow');
};

// F the player's finger (the stage's cameraLook, Legacy's own drag Camera.js:384): the director lets go for 3 s, then goes on from there.
const theFinger = async page => {
  await directorOn(page);
  await page.clock.runFor(3000);
  const start = (await cam(page)).goal[1];
  await page.evaluate(() => { window.stage.cameraLook(200, 400); }); await page.clock.runFor(50);
  await page.evaluate(() => { window.stage.cameraLook(200 - 390 / 8, 400); }); await page.clock.runFor(200); // an eighth of the width: 90 degrees (Camera.js:384)
  await page.evaluate(() => { window.stage.cameraLook(null); }); await page.clock.runFor(2000);
  let c = await cam(page);
  near(turn(c.goal[1], start), 90, 'the player\'s turn stands 2 s later: the patrol shot did not drift it away', 3.5);
  const held = c.goal[1];
  await page.evaluate(() => window.stage.cameraZoom(20)); await page.clock.runFor(2900); // a pinch: the hold starts again
  const zoomed = c.goal[2] - 30; // Legacy setZoom: 20 px in is 2 steps of 15 (Camera.js:123, :421-434)
  c = await cam(page);
  near(c.goal[1], held, 'the pinch held the turn 2.9 s more');
  near(c.goal[2], zoomed, 'the pinch is the zoom of Legacy, and it stands');
  await page.clock.runFor(3000);
  c = await cam(page);
  assert.ok(turn(c.goal[1], held) > 1, 'the hold over, the patrol shot drifts on from the player\'s view');
};

// 包 2: the kit is Legacy's own reading of the hero's weapon (DB.getWeaponType through odin-cinema-stage kitOf: WeaponType.ROD 10 a caster's,
// SWORD 2 a blade's); each has its own hops, and a caster's execution, opened by its cast, is drawn by Legacy's Camera.update whole on every cut
// (angle, zoom and position at their goals in the next update) and under the tall panel's ceiling between cuts, its height inside 190..270.
const theKits = async page => {
  const kitNow = () => page.evaluate(async () => (await import('/odin-cinema-stage.mjs')).kitOf());
  await page.evaluate(() => window.enterMap('prontera', 150, 150, 2)); await page.clock.runFor(100);
  assert.equal(await kitNow(), 'melee', 'a sword: a blade');
  await page.evaluate(() => window.enterMap('prontera', 150, 150, 23)); await page.clock.runFor(100);
  assert.equal(await kitNow(), 'magic', 'a two-handed staff: a caster');
  await page.evaluate(() => window.enterMap('prontera', 150, 150, 10)); await page.clock.runFor(100);
  assert.equal(await kitNow(), 'magic', 'a rod: a caster');
  await directorOn(page);
  for (let i = 0; i < 3; i++) { await page.evaluate(n => window.enterMap('prontera', 150 + n * 12, 150, 10), i); await page.evaluate(() => import('/vendor/rbl/Renderer/MapRenderer.js')); await page.clock.runFor(1000); }
  let c = await cam(page);
  assert.equal(c.d.fast, true, 'three wings: 連殺');
  assert.match(c.d.hop, /^hop-(staffL|staffR|flank|arena)$/, 'the caster hops');
  const hops = new Set([c.d.hop]);
  let id = 30, entered = null;
  for (let hop = 0; hop < 12 && !entered; hop++) { // land, cast at a foe 300 ms on, the bolt at 0.8 s, the kill at 0.9 s
    const x = 150 + (hop % 2 ? 24 : 36), y = 150 + hop * 6;
    await page.evaluate(([x, y]) => window.enterMap('prontera', x, y, 10), [x, y]); await page.evaluate(() => import('/vendor/rbl/Renderer/MapRenderer.js')); await page.clock.runFor(300);
    hops.add((await cam(page)).d.hop);
    const foe = id++;
    await page.evaluate(([foe, x, y]) => { window.mob(foe, x - 3, y + 4); window.event({ e: 'cast', s: 10, t: foe, x: x - 3, y: y + 4, sk: 14, el: 1, ms: 500 }); }, [foe, x, y]);
    await page.clock.runFor(48);
    c = await cam(page);
    if (c.d.exec) {
      entered = c.d.exec;
      assert.ok(['skyfall', 'backlight', 'rack', 'split'].includes(c.d.exec), `a caster's kind: ${c.d.exec}`);
      if (c.d.exec !== 'split') { near(c.pitch, c.goal[0], 'the entry is whole in the next Camera.update: height'); near(c.zoom, c.goal[2], 'zoom (the view pushes in from its cut on: Legacy eases that move)', 1); near(c.yaw, c.goal[1], 'turn'); }
    }
    await page.clock.runFor(452);
    await page.evaluate(foe => window.event({ e: 'skl', s: 10, t: foe, sk: 14, lv: 1, dmg: 99, div: 1 }), foe); await page.clock.runFor(100);
    await page.evaluate(foe => window.event({ e: 'out', id: foe, why: 1 }), foe); await page.clock.runFor(1200);
    c = await cam(page);
    assert.ok(c.pitch >= 190 && c.pitch <= 270 && c.zoom >= 65 && c.zoom <= 325, `inside Legacy's bounds: ${c.pitch} / ${c.zoom}`);
  }
  assert.ok(entered, 'an execution came on a cast');
  assert.ok([...hops].every(h => /^hop-(staffL|staffR|flank|arena)$/.test(h)) && hops.size >= 2, `the caster's hops: ${[...hops].join(' ')}`);
  const worst = await page.evaluate(() => window.worst);
  assert.ok(worst.yaw <= 40.5 && worst.pitch <= 16.5 && worst.zoom <= 81, `between cuts under the ceiling: ${JSON.stringify(worst)}`);
};

// R18 實掛: Legacy turns its hover pick back on after every same-map teleport and map load (MapRenderer.js:254, :658), the fly wing's 1.6 s rhythm.
// The eye's Mouse is the Controls shell, its point (0, 0): a close shot's sprite over the corner reached EntityManager.setOverEntity
// (MapRenderer.js:418-421), whose onMouseOver the eye never installs, and threw out the rest of the frame (PostProcess.render included).
const thePick = async page => {
  await page.evaluate(() => window.mob(20, 151, 151)); await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.pickAll()), null, 'the eye (no 沉浸模式): the pick finds nothing');
  await fullScreen(page); await press(page, 'immersive'); await page.clock.runFor(100);
  await page.evaluate(() => { window.enterMap('prontera', 162, 150); window.pick(true); }); await page.clock.runFor(100); // MapRenderer.js:254 after the teleport
  await page.evaluate(() => window.mob(21, 163, 151)); await page.clock.runFor(100);
  assert.equal(await page.evaluate(() => window.pick()), true, 'Legacy has its pick on again');
  assert.equal(await page.evaluate(() => window.pickAll()), null, '沉浸模式 after a teleport: the pick finds nothing');
  await page.evaluate(() => window.stage.cameraLook(200, 400)); await page.clock.runFor(50); await page.evaluate(() => window.stage.cameraLook(null)); await page.clock.runFor(50);
  assert.equal(await page.evaluate(() => window.pickAll()), null, 'a finger let go: the point is idle again');
};

const scenarios = { '包 2 a rod makes a caster, a sword a blade: their own hops, an execution on the cast, drawn whole by Legacy': theKits, 'the 沉浸模式 button': theButton, 'Legacy Camera.update draws the cuts whole and the moves under the ceiling': realCamera, 'the player\'s finger': theFinger, '鎖定: a walk up to a monster': theLock, 'R18 the hover pick of Legacy finds nothing in the eye': thePick };
for (const [name, scenario] of Object.entries(scenarios)) void test(name, { timeout: 120000 }, () => run({}, scenario));

void test('app.js wires the button to the stage, and full screen\'s end to the camera reset', () => {
  // tw-bgm: each also tells the page's music (setMusicImmersive; test-g211-hub-bgm-browser immersive)
  assert.match(read('app.js'), /createOdinFullscreen\(\{[^\n]*\n[^\n]*left: \(\) => \{ odinRblStage\?\.cameraReset\?\.\(\);[^\n]*\n\s*immersive: on => \{ odinRblStage\.immersive\(on\);/);
});

// Each wiring line taken out (served mutated, nothing written) is caught by a scenario above.
function mutate(path, from, to) {
  const text = read(path);
  assert.equal(text.split(from).length, 2, `mutant anchor must be in ${path} exactly once: ${from}`);
  return { [path]: text.replace(from, () => to) };
}
const MUTANTS = {
  'stage: the director never gets a frame': [mutate(STAGE, '    immersive.frame(tick);\n', ''), realCamera],
  'stage: the director never hears a map entry': [mutate(STAGE, '.then(() => immersive.map(Renderer.tick, teleport));', ';'), realCamera],
  'stage: a teleport is told as another map': [mutate(STAGE, 'immersive.map(Renderer.tick, teleport));', 'immersive.map(Renderer.tick, false));'), realCamera],
  'stage: the director never hears an event': [mutate(STAGE, 'immersive.event(event, Renderer.tick); ', ''), realCamera],
  'stage: no lock (R7)': [mutate(STAGE, '    mobNear: (x, y, cells) => {', '    mobNear0: (x, y, cells) => {'), theLock],
  'stage: any entity is a monster to lock': [mutate(STAGE, 'e.objecttype === Entity.TYPE_MOB && e.action', 'e.action'), theLock],
  'stage: a dying monster is locked': [mutate(STAGE, ' && e.action !== e.ACTION.DIE ?', ' ?'), theLock],
  'stage: the lock reaches any distance': [mutate(STAGE, 'if (d <= far) { best = e.GID; far = d; }', 'if (d < Infinity) { best = e.GID; far = d; }'), theLock],
  'stage: a drag does not hold the director': [mutate(STAGE, '      immersive.hold(Renderer.tick); // the player\'s finger: the director lets go\n', ''), theFinger],
  'stage: a pinch does not hold the director': [mutate(STAGE, '      immersive.hold(Renderer.tick);\n      Camera.setZoom(-px / 10);', '      Camera.setZoom(-px / 10);'), theFinger],
  'stage: leaving full screen leaves the director on': [mutate(STAGE, '      immersive.set(false);\n      this.cameraLook(null);', '      this.cameraLook(null);'), theButton],
  'stage: off does not give Legacy\'s view back': [mutate(STAGE, '      if (!on && Camera.target) Camera.init();\n', ''), theButton],
  'stage: on is off': [mutate(STAGE, '      immersive.set(on, Renderer.tick);', '      immersive.set(false, Renderer.tick);'), theButton],
  'full screen: the button shows in the window': [mutate(FS, "['immersive', 'portrait landscape', '沉浸模式'", "['immersive', 'window portrait landscape', '沉浸模式'"), theButton],
  'full screen: the button never says on': [mutate(FS, "    button('immersive').setAttribute('aria-pressed', String(directed));\n", ''), theButton],
  '包 2 stage: a rod is a blade': [mutate('odin-cinema-stage.mjs', " : type === WeaponType.ROD || type === WeaponType.TWOHANDROD ? 'magic'", ''), theKits],
  '包 2 stage: a rod is a blade, a staff is not': [mutate('odin-cinema-stage.mjs', 'type === WeaponType.ROD || type === WeaponType.TWOHANDROD', 'type === WeaponType.TWOHANDROD'), theKits],
  '包 2 stage: a staff is a blade': [mutate('odin-cinema-stage.mjs', 'type === WeaponType.ROD || type === WeaponType.TWOHANDROD', 'type === WeaponType.ROD'), theKits],
  '包 2 director: a cast is no first move': [mutate('odin-immersive.mjs', 'if (cast !== null) engage(cast, tick);', ''), theKits],
  'R18 stage: the idle point is the shell': [mutate(STAGE, 'const idleScreen = Mouse.screen = { x: NaN, y: NaN, width: 0, height: 0 },', 'const idleScreen = Mouse.screen,'), thePick],
  'R18 stage: the idle point is the corner': [mutate(STAGE, '{ x: NaN, y: NaN, width: 0, height: 0 }, lookScreen', '{ x: 0, y: 0, width: 0, height: 0 }, lookScreen'), thePick],
  'R18 stage: a finger let go leaves its point': [mutate(STAGE, '{ Mouse.screen = idleScreen; Mouse.intersect', '{ Mouse.intersect'), thePick],
  'full screen: leaving keeps the button on': [mutate(FS, '{ leaveScreen(); directed = false; }', '{ leaveScreen(); }'), theButton],
  'full screen: a stage that cannot still says on': [mutate(FS, 'try { immersive(!directed); directed = !directed; } catch { directed = false; }', 'try { directed = !directed; immersive(directed); } catch { /* */ }'), theButton],
  'full screen: the button does not switch off': [mutate(FS, 'immersive(!directed); directed = !directed;', 'immersive(true); directed = true;'), theButton],
  'css: seven buttons run into the minimap': [mutate(CSS, ':not(.is-folded) > button { width: min(44px, calc((100vw - 144px) / 7)); }', ':not(.is-folded) > button { }'), theButton],
  'css: the discs touch': [mutate(CSS, 'width: min(32px, calc((100vw - 144px) / 7 - 2px)); height', 'width: min(32px, calc((100vw - 144px) / 7)); height'), theButton],
  'css: on has no lamp': [mutate(CSS, '.odin-fs-immersive[aria-pressed="true"] > i { background-color: rgb(196 150 60 / 78%); }', '.odin-fs-immersive[aria-pressed="true"] > i { }'), theButton],
};
for (const [name, [served, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 120000 }, async () => {
  await assert.rejects(run(served, scenario), assert.AssertionError);
});

// 包 1: the eye's projection is Legacy's own Renderer.resize line (Renderer.js:321 mat4.perspective(vFov, w / h, 1, 1000)) for a centred panel at
// any lens the director asks (15 Legacy's, 30 the stills, 50); an off-centre panel only moves the centre and scales the picture.
void test('包 1 eyeProjection is the vendored mat4.perspective for a centred panel at 15 / 30 / 50 degrees', async () => {
  const { default: glMatrix } = await import('../ops/ro-stack/dashboard/vendor/rbl/Utils/gl-matrix.js'); // the one Renderer.js:15 imports
  const perspective = glMatrix.mat4.perspective;
  const { eyeProjection } = await import('../ops/ro-stack/dashboard/odin-immersive.mjs');
  for (const fov of [15, 30, 50]) {
    const legacy = perspective(fov, W / H, 1, 1000, new Float32Array(16));
    const eye = eyeProjection(perspective, new Float32Array(16), fov, { width: W, height: H, cx: W / 2, cy: H / 2, scaleH: H });
    assert.deepEqual([...eye], [...legacy], `vFov ${fov}`);
  }
  const shifted = eyeProjection(perspective, new Float32Array(16), 15, { width: W, height: H, cx: W / 2, cy: H * 0.4, scaleH: H * 0.8 });
  const legacy = perspective(15, W / H, 1, 1000, new Float32Array(16));
  assert.ok(Math.abs(shifted[9] - (legacy[9] - 0.2)) < 1e-6 && Math.abs(shifted[5] - legacy[5] * 0.8) < 1e-6 && shifted[8] === legacy[8], 'centre up 10 %, picture x 0.8');
});
