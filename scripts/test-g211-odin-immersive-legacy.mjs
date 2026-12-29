// G8L-211 沉浸模式＝狩獵沉浸正式版（第 1 包）against Legacy's real camera: real Chromium (390x844, touch), the real sources (odin-rbl-stage.mjs with the
// vendored Legacy Camera.update, odin-hunt-stage.mjs, odin-hunt-director.mjs, odin-cinema-stage.mjs, odin-fullscreen.mjs, odin-eye.css), wired as app.js
// wires them (left -> cameraReset, immersive -> stage.immersive), Playwright's manual clock. 12/09 遷移：這支原本驗第一期（舊版 odin-immersive.mjs，已封存、
// 舞台不再呼叫）透過舞台的行為；按鈕、手指、接線、拾取的規則不變，鏡頭表的斷言換成正式版（規則本身在 test-g211-odin-hunt-director.mjs，假時鐘、純邏輯）：
//   what the director writes is what Legacy draws in the same frame (angle, zoom, position at their goals: nothing left for Legacy to ease); between
//   cuts the angle Legacy really draws never turns faster than 24 deg/s; a same-map teleport is the world's own cut; the player's drag is the player's
//   for 3 s; off and leaving full screen give Legacy's own view back (Camera.init). The old overlay (odin-film) is never built. Each shot's focus
//   reaches odin-dof with its dir (far / near, 對焦鐵律). 子母畫面: a second pass of Legacy's onRender, its side effects skipped, drawn to the small canvas.
// Expected values: Legacy's (map entry 230 / 0 / Preferences.zoom 125, Camera.js:275-303; drag -dx / width x 720, :384), DESIGN-B §7.5 (24 deg/s),
// §5.4 (the small picture's place and size), FOCUS-RULES 決策表 (#6 全清楚, #9 近焦).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const STAGE = 'odin-rbl-stage.mjs', HUNT = 'odin-hunt-stage.mjs', CINE = 'odin-cinema-stage.mjs', FS = 'odin-fullscreen.mjs', CSS = 'odin-eye.css';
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
  Math.random = () => 0; // Legacy's quake jitter, unused here
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { createOdinFullscreen } = await import('/odin-fullscreen.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: Altitude } = await import(V + 'Renderer/Map/Altitude.js');
  const { default: Effects } = await import(V + 'Renderer/Map/Effects.js');
  const { default: PostProcess } = await import(V + 'Renderer/Effects/PostProcess.js'); // the stood-in frame starts as Legacy's does (MapRenderer.js:312): the size it draws at
  // No map is loaded here (setMap is stood in below), so Legacy's frame is stood in too: its Camera.update (MapRenderer.js:326) and its map effects'
  // spam (:336, counted: the small picture's pass must not run it); the ground is flat and walkable (the director asks Altitude where a camera may stand).
  window.passes = 0; window.spams = 0;
  Effects.spam = () => { window.spams++; };
  MapRenderer.onRender = function (tick, gl) { window.passes++; PostProcess.prepare(gl); Camera.update(tick); window.drawHole?.(); window.drawBodies?.(tick); Effects.spam(Session.Entity.position, tick); };
  Altitude.getCellType = () => Altitude.TYPE.WALKABLE; Altitude.getCellHeight = () => 0;
  const stage = window.stage = createRblStage({ scope: { maps: ['prontera', 'geffen'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  stage.canvas.className = 'odin-eye-layer';
  Object.assign(stage.canvas.style, { position: 'absolute', left: '0px', top: '0px', width: '${W}px', height: '${H}px', pointerEvents: 'none' });
  document.getElementById('win').append(stage.canvas);
  stage.size(${W}, ${H}, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  const self = { id: 10, kd: 'pc', cls: 0, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] };
  window.enterMap = (map, x, y, weapon = 0) => { feed.feed(undefined, { k: 'base', map, self: { ...self, x, y, look: self.look.map((v, i) => (i === 2 ? weapon : v)) } }); PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); MapRenderer.onLoad(); Renderer.render(MapRenderer.onRender); Renderer.render(window.sample); }; // MapRenderer.js:647 registers its frame at a load // MapRenderer.js:658 after a load
  window.enterMap('prontera', 150, 150);
  window.event = event => feed.feed({ at: Date.now(), ...event });
  window.out = id => window.event({ e: 'out', id, why: 1 });
  window.hp = share => { Session.Entity.life = { hp: Math.round(share * 100), hp_max: 100 }; };
  window.pip = () => { const el = document.querySelector('.odin-hunt-pip'), c = stage.canvas; if (!el) return null; const s = getComputedStyle(el); return { hidden: el.hidden, shown: s.display !== 'none', bg: s.backgroundColor, border: s.borderTopWidth, radius: s.borderTopLeftRadius, parent: el.parentNode === c.parentNode, box: [(el.offsetLeft - c.offsetLeft) / c.offsetWidth, (el.offsetTop - c.offsetTop) / c.offsetHeight, el.offsetWidth / c.offsetWidth, el.offsetHeight / c.offsetHeight].map(v => Math.round(v * 1000) / 1000), px: [el.width, el.height] }; };
  window.mob = (id, x, y) => window.event({ e: 'in', id, kd: 'mob', cls: 1002, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 7, nm: 'x' });
  window.hit = (s, t, ty = 0) => window.event({ e: 'act', s, t, amo: 400, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty });
  // MapRenderer.onRender's Camera.update (MapRenderer.js:326) on the page clock, and after each what Legacy really draws with: its angle, zoom and
  // position (not their goals). worst: the fastest it moved between two updates with no cut of the director's between them, per second.
  window.worst = { yaw: 0, pitch: 0, zoom: 0 };
  let last = null, cutAt = -1e9; // a cut is counted when its beat comes and lands in the next frame: the updates up to 64 ms after the count changed are the cut
  // Each Legacy frame, after its (stood in) frame drew: what Legacy drew with. Per frame, not per timer: a timer out of step with the frames reads two frames' turn as one.
  window.sample = () => {
    const now = { at: Renderer.tick, yaw: Camera.angle[1], pitch: Camera.angle[0], zoom: Camera.zoom, cuts: stage.diagnostics().immersive.cuts, on: stage.diagnostics().immersive.on };
    if (last && now.cuts !== last.cuts) cutAt = now.at;
    if (last && now.on && last.on && now.at - cutAt > 64 && now.at > last.at) {
      const s = (now.at - last.at) / 1000, turn = Math.abs(((((now.yaw - last.yaw + 540) % 360) + 360) % 360) - 180);
      window.worst.yaw = Math.max(window.worst.yaw, turn / s); window.worst.pitch = Math.max(window.worst.pitch, Math.abs(now.pitch - last.pitch) / s); window.worst.zoom = Math.max(window.worst.zoom, Math.abs(now.zoom - last.zoom) / s);
    }
    last = now;
  };
  window.left = () => stage.cameraReset(); // app.js loadOdinExplore: left, immersive
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => stage.canvas, left: () => window.left(), immersive: on => window.direct(on) });
  window.direct = on => stage.immersive(on);
  window.cam = () => ({ yaw: Camera.angle[1] + 0, pitch: Camera.angle[0], zoom: Camera.zoom, x: -Camera.position[0], y: -Camera.position[1],
    goal: [Camera.angleFinal[0], Camera.angleFinal[1] + 0, Camera.zoomFinal], hero: Camera.target === Session.Entity, look: Camera.target ? [Camera.target.position[0], Camera.target.position[1]] : null,
    heroAt: [Session.Entity.position[0], Session.Entity.position[1]], mob: id => null, d: stage.diagnostics().immersive, film: stage.diagnostics().film, aim: stage.diagnostics().aim, filmEl: Boolean(document.querySelector('.odin-film')), passes: window.passes, spams: window.spams });
  window.has = id => Boolean(EntityManager.get(id));
  const { default: Mouse } = await import(V + '__stubs__/Controls/MouseEventHandler.js');
  window.pick = on => { if (on !== undefined) Mouse.intersect = on; return Mouse.intersect; };
  // Legacy's hover pick (EntityManager.js:508 intersect, called by MapRenderer.js:418-421) with every monster's rectangle over the whole screen.
  window.pickAll = () => { EntityManager.forEach(e => { if (e.objecttype === 5) Object.assign(e.boundingRect, { x1: -1e6, y1: -1e6, x2: 1e6, y2: 1e6 }); }); return EntityManager.intersect()?.GID ?? null; };
  // g211-fps-main: how often Legacy's floor ray (Altitude.js:167-169) sets out, for the point the page has now or for the one given.
  window.rays = at => { const was = Mouse.screen, own = Object.getOwnPropertyDescriptor(Altitude, 'MAX_INTERSECT_COUNT'); let n = 0; Object.defineProperty(Altitude, 'MAX_INTERSECT_COUNT', { configurable: true, get() { n++; return 200; } });
    if (at) Mouse.screen = at; try { Altitude.intersect(Camera.modelView, Camera.projection, [0, 0]); } finally { Mouse.screen = was; Object.defineProperty(Altitude, 'MAX_INTERSECT_COUNT', own); } return n; };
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
  const air = () => page.evaluate(() => window.stage.diagnostics().gfx?.air); // camera-polish 2：遠處淡進天空只在狩獵沉浸時開
  assert.deepEqual([on.pressed, (await cam(page)).d.on, await air()], ['true', true, true]);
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
  assert.notDeepEqual((await cam(page)).goal, LEGACY_ENTRY, 'the director has the camera');
  assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(100); // off by the button: a cut back to Legacy's own view
  let c = await cam(page);
  assert.deepEqual([(await button(page)).pressed, c.d.on, c.hero, c.goal, [c.pitch, c.yaw], await air()], ['false', false, true, LEGACY_ENTRY, [230, 0], false]);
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

// L Legacy's real Camera.update draws what the formal director writes, whole in the same frame; a teleport is the world's cut; every move between
// cuts under 24 deg/s; the old overlay is never built.
const fight = async (page, foe, ms) => { for (let t = 0; t < ms; t += 650) { await page.evaluate(id => { window.hit(10, id); }, foe); await page.clock.runFor(650); } };
const formalCamera = async page => {
  await directorOn(page);
  await page.clock.runFor(1000);
  let c = await cam(page);
  assert.deepEqual([c.hero, c.film, c.filmEl], [false, null, false], 'the director has the camera (Legacy follows its look point); the old overlay is not built');
  assert.match(c.d.shot, /^N(5a|5b|2b|1)$/, `no fight yet: a land shot (${c.d.shot})`);
  await page.evaluate(() => { window.mob(20, 152, 150); window.mob(21, 150, 144); });
  await fight(page, 20, 2600);
  c = await cam(page);
  assert.equal(c.d.foe, 20, 'the hero\'s blow names the foe');
  const seen = new Set();
  for (let i = 0; i < 60; i++) { // camera-polish（少切多滑，離上一刀滿 24 秒才再切）：26 秒有時只看到三種；75 種影格節拍算過，39 秒最少五種
    await fight(page, 20, 650);
    c = await cam(page); seen.add(c.d.shot.replace('G:', '')); // G:＝正滑向那一鏡（g211-hunt-rail）
    near(c.pitch, c.goal[0], 'what Legacy draws is what was written: height'); near(c.zoom, c.goal[2], 'zoom'); near(turn(c.yaw, c.goal[1]), 0, 'turn');
    assert.ok(c.d.cutsIn10 <= 3, `the ration: ${c.d.cutsIn10} cuts in 10 s`);
  }
  assert.ok(seen.size >= 4 && [...seen].every(id => /^N/.test(id)), `the fight is cut between several rigs: ${[...seen].join(' ')}`);
  const before = (await cam(page)).d;
  // 蒼蠅翅膀: Legacy's own same-map entry (MapRenderer.onLoad -> Camera.init); the director is told (a teleport), and its cut is the world's (no ration).
  await page.evaluate(() => window.enterMap('prontera', 60, 240));
  await page.evaluate(() => import('/vendor/rbl/Renderer/MapRenderer.js'));
  await page.clock.runFor(64);
  c = await cam(page);
  assert.deepEqual([c.d.wings, c.d.forced - before.forced >= 1, c.d.foe], [1, true, null], 'a teleport: told as one, a world cut, the fight forgotten');
  assert.ok(Math.hypot(c.x - 60, c.y - 240) < 30, `the camera is at the new place at once: ${c.x}, ${c.y}`);
  await page.clock.runFor(12000); // long enough for a shot that moves on its own (the 巡迴弧: one arc is now 4 s whole, so it comes round less often than every 3 s)
  const worst = await page.evaluate(() => window.worst);
  assert.ok(worst.yaw <= 24.6 && worst.pitch <= 24.6, `what Legacy drew never turned faster than 24 deg/s between cuts: ${JSON.stringify(worst)}`);
  assert.ok(worst.yaw > 1, `and it did move: ${JSON.stringify(worst)}`);
};

// K 鎖定: the hero's walk that ends next to a monster of Legacy's entity list names it the foe before any blow; next to a player, or a monster dying
// (Legacy keeps it for its fall, ACTION.DIE), does not.
const theLock = async page => {
  await directorOn(page);
  await page.clock.runFor(3000);
  await page.evaluate(() => { window.mob(20, 155, 150); window.mob(21, 150, 158); window.event({ e: 'in', id: 30, kd: 'pc', cls: 0, x: 146, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'p' }); });
  const walk = (tx, ty) => page.evaluate(([x, y]) => window.event({ e: 'mv', id: 10, fx: 150, fy: 150, tx: x, ty: y, t0: Date.now() }), [tx, ty]);
  await walk(147, 150); await page.clock.runFor(48);
  assert.equal((await cam(page)).d.foe, null, 'next to a player: no lock');
  await page.evaluate(() => window.event({ e: 'out', id: 21, why: 1 })); await page.clock.runFor(48);
  assert.deepEqual(await page.evaluate(() => [window.has(21), window.dying()]), [false, 1], 'Legacy frees its id at once and keeps the dying monster in its list for its fall, its GID cleaned to -1 (Engine/MapEngine/Entity.js:378-382, Entity.js:479-482)');
  await walk(150, 157); await page.clock.runFor(48);
  assert.equal((await cam(page)).d.foe, null, 'next to a dying monster: no lock');
  await walk(154, 150); await page.clock.runFor(48);
  assert.equal((await cam(page)).d.foe, 20, 'next to a monster: the foe before any blow');
};

// F the player's finger (the stage's cameraLook, Legacy's own drag Camera.js:384; the pinch): the director writes nothing for 3 s, then takes the view back.
const theFinger = async page => {
  await directorOn(page);
  await page.clock.runFor(3000);
  const start = (await cam(page)).goal[1];
  await page.evaluate(() => { window.stage.cameraLook(200, 400); }); await page.clock.runFor(50);
  await page.evaluate(() => { window.stage.cameraLook(200 - 390 / 8, 400); }); await page.clock.runFor(200); // an eighth of the width: 90 degrees (Camera.js:384)
  await page.evaluate(() => { window.stage.cameraLook(null); }); await page.clock.runFor(2000);
  let c = await cam(page);
  near(turn(c.goal[1], start), 90, 'the player\'s turn stands 2 s later: the director wrote nothing over it', 3.5);
  const held = c.goal[1];
  await page.evaluate(() => window.stage.cameraZoom(20)); await page.clock.runFor(100);
  const pinched = (await cam(page)).goal[2];
  await page.clock.runFor(2800); // a pinch: the hold starts again
  c = await cam(page);
  near(c.goal[1], held, 'the pinch held the turn 2.9 s more');
  near(c.goal[2], pinched, 'the pinch is the zoom of Legacy, and it stands');
  const forced = c.d.forced;
  await page.clock.runFor(3000);
  c = await cam(page);
  assert.ok(c.d.forced > forced && c.d.shot, 'the hold over, the director takes the view back (a cut that spends no ration)');
};

// D 對焦: each shot's focus reaches odin-dof as the director wrote it, its direction included (dir: 'far' only the near side soft, 'near' only the far
// side; odin-dof #821). FOCUS-RULES 決策表: N7 旁觀 #9 近焦; every shot of the two of them deep (#6; camera-polish 3: 越肩 N1 and 反打 N3 show both whole now).
const theFocus = async page => {
  await directorOn(page);
  await page.evaluate(() => { window.mob(20, 152, 150); window.mob(21, 150, 144); });
  const seen = {};
  for (let i = 0; i < 90; i++) {
    await fight(page, 20, 650);
    const c = await cam(page);
    if (c.aim.strength > 0) (seen[c.d.shot] ??= new Set()).add(`${c.aim.dir}/${c.aim.mode}/${c.aim.range}`);
    else if (/^N[1-6]/.test(c.d.shot)) (seen[c.d.shot] ??= new Set()).add('deep');
  }
  const got = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v].sort().join(' ')]));
  assert.equal(got.N7, 'near/2/0.22', `旁觀: ${JSON.stringify(got)}`);
  for (const [id, v] of Object.entries(got)) if (/^N[1-6]/.test(id)) assert.equal(v, 'deep', `${id}: ${JSON.stringify(got)}`); // G:… = sliding there, the last shot's focus fading out
  assert.ok(got.N4 && (got.N1 || got.N3), `雙人主鏡、越肩或反打都演過: ${JSON.stringify(got)}`);
};

// P 子母畫面 (DESIGN-B §5.4): the flight leaves the hero, the small picture keeps the fight: its own pass of Legacy's frame each frame (two passes),
// the map effects' spam run once a frame only; top right 57 % / 6.5 %, 40 % x 28 % of the panel, 2 px line, no smoked glass; low HP ends it at once.
const thePip = async page => {
  await directorOn(page);
  await page.evaluate(() => { window.mob(20, 152, 150); window.mob(21, 150, 144); window.hp(1); });
  await fight(page, 20, 13000);
  assert.equal((await cam(page)).d.departing, false, 'no flight in the first 12 s');
  await page.evaluate(() => { window.out(20); window.mob(22, 148, 151); }); await page.clock.runFor(1000);
  let c = await cam(page);
  assert.deepEqual([c.d.departing, c.d.variant], [true, 'a'], 'after the kill: the first flight, 甲');
  for (let i = 0; i < 1300 && !(await cam(page)).d.pip; i++) { if (i % 40 === 0) await page.evaluate(() => window.hit(10, 22)); await page.clock.runFor(16); }
  await page.clock.runFor(100); const fading = await page.evaluate(() => Number(document.querySelector('.odin-hunt-pip').style.opacity || 1));
  assert.ok(fading > 0 && fading < 0.8, `使用者 12/22: the small picture fades in (0.4 s), 0.1 s in: ${fading}`);
  await fight(page, 22, 1300);
  c = await cam(page);
  assert.equal(c.d.pip, true, 'the hero is small in the flight\'s frame: the small picture is on');
  const pip = await page.evaluate(() => window.pip());
  assert.ok(pip, 'the small picture is in the window');
  assert.deepEqual([pip.hidden, pip.shown, pip.parent, pip.bg, pip.border, pip.radius], [false, true, true, 'rgba(0, 0, 0, 0)', '2px', '6px']);
  [0.57, 0.065, 0.4, 0.28].forEach((want, i) => near(pip.box[i], want, `top right, 40 % x 28 % of the panel (whole px): ${JSON.stringify(pip.box)}`, 0.003));
  assert.deepEqual(pip.px, [156, 236]);
  assert.equal(c.aim.strength, 0, 'the flight is deep focus');
  assert.equal(await page.evaluate(() => Number(document.querySelector('.odin-hunt-pip').style.opacity)), 1, 'fully in');
  await page.evaluate(() => { const g = window.stage.canvas.getContext('webgl2'), old = g.viewport; window.views = []; g.viewport = function (...v) { window.views.push(v.slice(2).join('x')); return old.apply(this, v); };
    const { clear } = g; window.cut = 0; g.clear = function (...m) { if (g.isEnabled(g.SCISSOR_TEST)) window.cut++; return clear.apply(this, m); }; });
  const a = await cam(page); await page.clock.runFor(1600); const b = await cam(page), frames = b.spams - a.spams;
  const small = await page.evaluate(([w, h]) => window.views.filter(v => v === `${w}x${h}`).length, pip.px); assert.ok(small >= frames * 2, `the second pass is drawn at the small picture's own size, then copied (two viewports a frame): ${small} of ${frames * 2}`);
  assert.equal(await page.evaluate(() => window.cut), 0, 'FPS-4 e: the buffer is cleared whole, the scissor box opens after (a phone would read the whole old picture back to keep what is outside the box)');
  assert.ok(frames >= 60, `frames ran: ${frames}`);
  assert.equal(b.passes - a.passes, frames * 2, 'two passes of Legacy\'s frame each frame');
  assert.equal(b.d.pipDrawn - a.d.pipDrawn, frames, 'the small picture drawn each frame; the map effects\' spam once a frame');
  await page.evaluate(() => window.out(22)); await page.clock.runFor(700); const big = await page.evaluate(() => window.pip()); // 離場中打死（使用者 12/22）：小視窗放大到約三分之一畫面、2 秒後縮回，主畫面照飛、一刀都沒有
  near(big.box[2], 0.672, `放大到 67% 寬：${JSON.stringify(big.box)}`, 0.004); near(big.box[0] + big.box[2], 0.97, '外側的邊不動', 0.004); near(big.box[1], 0.065, '上緣不動', 0.003); near(big.box[3] / big.box[2], 0.7, '寬高比不變', 0.01);
  await page.clock.runFor(1700); const shut = await page.evaluate(() => window.pip()); near(shut.box[2], 0.4, '縮回原來的大小', 0.003); c = await cam(page); assert.deepEqual([c.d.bigs, c.d.cuts, c.d.pip], [1, b.d.cuts, true]);
  await page.evaluate(() => window.hp(0.2)); await page.clock.runFor(64);
  c = await cam(page);
  const gone = await page.evaluate(() => window.pip());
  assert.deepEqual([c.d.departing, c.d.shot, gone.hidden, gone.shown], [false, 'N4-high', true, false], '低血: back to the main camera at once, the small picture gone');
  const p0 = c.passes, s0 = c.spams; await page.clock.runFor(800); c = await cam(page);
  assert.equal(c.passes - p0, c.spams - s0, 'one pass a frame again');
};

// 打洞（camera-polish 5，使用者 12/22 要小視窗留久一點）: Legacy fades what stands between ITS camera and the hero (OccluderFade.js); the small picture's own pass asks with its own eye, a dithered hole of 3.5 cells, 0.1 left;
// the main picture's pass (and what Legacy keeps) is untouched; the player's switch off = no hole anywhere.
const theHole = async page => {
  await directorOn(page);
  await page.evaluate(async () => { const { default: Fade } = await import('/vendor/rbl/Renderer/Map/OccluderFade.js'), { default: MapRenderer } = await import('/vendor/rbl/Renderer/MapRenderer.js'), { default: Camera } = await import('/vendor/rbl/Renderer/Camera.js'), { default: Session } = await import('/vendor/rbl/Engine/SessionStorage.js'); window.fadeOn = true; window.holes = [];
    Fade.isActive = () => window.fadeOn; const names = ['uOccluderFadeMode', 'uOccluderFadeEye', 'uOccluderFadeFocus', 'uOccluderFadeRadius', 'uOccluderFadeOpacity', 'uOccluderFadeStrength', 'uG8lHero'], keep = [Fade.opaqueMode, Fade.needsBlendPass, Fade.setUniforms], draw = MapRenderer.onRender;
    window.drawHole = () => { const got = {}, gl = new Proxy({}, { get: () => (u, ...v) => { got[u] = v.length === 1 && v[0]?.length ? [...v[0]] : v; } }), own = Fade.opaqueMode !== keep[0]; if (own) Fade.setUniforms(gl, Object.fromEntries(names.map(n => [n, n])), Fade.opaqueMode()); const m = Camera.modelView, eye = [0, 1, 2].map(i => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14])); window.holes.push({ own, mode: Fade.opaqueMode(), dither: Fade.MODE.DITHER, blend: Fade.needsBlendPass(), got, eye, focus: [...Camera.focus], feet: (p => [p[0] + 0.5, -p[2], p[1] + 0.5])(Session.Entity.position) }); }; window.back = () => [Fade.opaqueMode, Fade.needsBlendPass, Fade.setUniforms].every((f, i) => f === keep[i]); void draw; });
  await page.evaluate(() => { window.mob(20, 152, 150); window.mob(21, 150, 144); window.hp(1); });
  await fight(page, 20, 13000); await page.evaluate(() => { window.out(20); window.mob(22, 148, 151); }); await page.clock.runFor(1000);
  for (let i = 0; i < 1300 && !(await cam(page)).d.pip; i++) { if (i % 40 === 0) await page.evaluate(() => window.hit(10, 22)); await page.clock.runFor(16); }
  const passes = async () => { await page.evaluate(() => { window.holes = []; }); await page.clock.runFor(160); return page.evaluate(() => ({ holes: window.holes, back: window.back() })); };
  const seen = await passes(), small = seen.holes.filter(h => h.own), main = seen.holes.filter(h => !h.own); assert.ok(small.length >= 5 && main.length >= 5, `前提：小視窗 ${small.length} 遍、主畫面 ${main.length} 遍`); assert.equal(seen.back, true, 'Legacy has its own functions back after the small pass');
  for (const h of small) { assert.deepEqual([h.mode, h.blend], [h.dither, false], 'the small picture: a dithered hole, no second blended pass'); assert.deepEqual([h.got.uOccluderFadeRadius, h.got.uOccluderFadeOpacity, h.got.uOccluderFadeStrength], [[3.5], [0.1], [1]]); h.eye.forEach((v, i) => near(h.got.uOccluderFadeEye[i], v, 'from the small picture\'s own eye', 0.01)); assert.deepEqual(h.got.uOccluderFadeFocus, h.focus); assert.deepEqual(h.got.uG8lHero, h.feet, '小東西整個淡看主角站的地方'); }
  await page.evaluate(() => { window.fadeOn = false; }); assert.equal((await passes()).holes.filter(h => h.own).length, 0, 'the player turned it off: no hole in the small picture either');
};
// 遮擋看主角（camera-polish 3）: what stands between the eye and THE HERO is what Legacy fades and what tells the director he is hidden (OccluderFade.js:3-13), not the middle of the picture between him and his foe; in flight it stays the picture's middle.
const theGaze = async page => {
  await directorOn(page); await page.evaluate(() => { window.mob(20, 153, 150); window.hp(1); }); await fight(page, 20, 1300);
  const a = await page.evaluate(async () => { const [{ default: Fade }, { default: Camera }, { default: Session }, { default: Renderer }] = await Promise.all(['Map/OccluderFade', 'Camera', '../Engine/SessionStorage', 'Renderer'].map(f => import(`/vendor/rbl/Renderer/${f}.js`.replace('Renderer/../', '')))); const h = Session.Entity.position; Camera.focus[0] += 3; Fade.beginFrame(Renderer.getContext(), Camera.modelView, performance.now()); return { now: [...Camera.focus], chest: [h[0] + 0.5, -(h[2] + 0.8), h[1] + 0.5] }; }); // 注視點先挪開三格：不靠導演那一刻剛好看著哪裡
  a.chest.forEach((v, i) => near(a.now[i], v, 'his chest', 0.01));
};
// 圖有多大（camera-polish 3）: the director frames by what Legacy just drew of each body: its boundingRect in the picture's own pixels, read between the body and its attachments. Legacy's own Entity.render runs whole
// (EntityRender.js:91-135: a fresh box, the body, the attachments, then the box goes to screen pixels); only the pictures are stood in, as this page has no sprite files. What the director does with it: test-g211-odin-hunt-read.mjs.
const theBodies = async page => {
  await directorOn(page); await page.evaluate(() => { window.mob(20, 152, 150); window.hp(1); }); await fight(page, 20, 1300);
  const seen = () => page.evaluate(() => window.stage.diagnostics().immersive.bodies); assert.deepEqual(await seen(), [null, null], 'nothing drawn yet: the director takes its defaults');
  await page.evaluate(async () => { const { default: Session } = await import('/vendor/rbl/Engine/SessionStorage.js'), { default: EntityManager } = await import('/vendor/rbl/Renderer/EntityManager.js'), { default: Camera } = await import('/vendor/rbl/Renderer/Camera.js'); window.attached = 0;
    const both = [[Session.Entity, 35, 61], [EntityManager.get(20), 98, 70]]; for (const [e, wide, top] of both) { e.renderEntity = function () { Object.assign(this.boundingRect, { x1: -wide / 2, x2: wide / 2, y1: top, y2: -5 }); }; e.attachments.renderAttachment = () => { window.attached++; return false; }; e.attachments.list = [{ renderBefore: false }]; }
    window.drawBodies = () => { for (const [e] of both) e.render(Camera.modelView, Camera.projection); }; });
  await page.clock.runFor(200);
  const [hero, foe] = await seen(); assert.ok(hero && foe, `both bodies are measured: ${JSON.stringify([hero, foe])}`); [0.5 + 0.2, (61 / 175) * 5 + 0.2 + 0.65].forEach((v, i) => near(hero[i], v, `the hero, in cells: his head and cloak are other pictures ${hero}`, 0.01)); [1.4, 2.2].forEach((v, i) => near(foe[i], v, `the monster, as drawn ${foe}`, 0.01));
  assert.ok(await page.evaluate(() => window.attached) >= 10, 'Legacy still draws the attachments');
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
  assert.deepEqual(await page.evaluate(() => [window.rays(), window.rays({ x: 10, y: 10, width: 100, height: 100 })]), [0, 1], 'the idle point walks no floor ray; a real point still does');
};

const scenarios = { 'the 沉浸模式 button': theButton, 'Legacy draws what the formal director writes: whole each frame, the teleport a world cut, every turn under 24 deg/s, no old overlay': formalCamera, 'the player\'s finger': theFinger, '鎖定: a walk up to a monster': theLock, 'R18 the hover pick is off while the director has the view': thePick, '對焦: each shot\'s focus reaches odin-dof with its dir': theFocus, '子母畫面: its own pass, its side effects skipped, its place, no glass; low HP ends it': thePip, '打洞: the small picture sees through what stands in its own way': theHole, '遮擋看主角: what Legacy fades and asks about stands between the eye and the hero, not the middle of the picture': theGaze, '圖有多大: the director frames by the size Legacy just drew': theBodies };
for (const [name, scenario] of Object.entries(scenarios)) void test(name, { timeout: 120000 }, () => run({}, scenario));

void test('app.js wires the button to the stage, and full screen\'s end to the camera reset', () => {
  // tw-bgm: each also tells the page's music (setMusicImmersive; test-g211-hub-bgm-browser immersive)
  assert.match(playerPageSource().replaceAll('\r\n', '\n'), /createOdinFullscreen\(\{[^\n]*\n[^\n]*left: \(\) => \{ odinRblStage\?\.cameraReset\?\.\(\);[^\n]*\n\s*immersive: on => \{ odinRblStage\.immersive\(on\);/);
});

// Each wiring line taken out (served mutated, nothing written) is caught by a scenario above.
function mutate(path, from, to) {
  const text = read(path);
  assert.equal(text.split(from).length, 2, `mutant anchor must be in ${path} exactly once: ${from}`);
  return { [path]: text.replace(from, () => to) };
}
const MUTANTS = {
  'hunt stage: the director never gets a frame': [mutate(HUNT, 'const show = director.on() ? director.frame(tick) : null;', 'const show = null;'), formalCamera],
  'hunt stage: the camera is not written': [mutate(HUNT, '      write(show.main);\n      if (rect || shifted)', '      if (rect || shifted)'), formalCamera],
  'hunt stage: Legacy is left to ease the angle': [mutate(HUNT, 'Camera.angle[0] = Camera.angleFinal[0] = c.pitch;', 'Camera.angleFinal[0] = c.pitch;'), formalCamera],
  'hunt stage: the old overlay is built': [mutate(HUNT, 'lens, film: false, layered,', 'lens, layered,'), formalCamera],
  'stage: the optics never get a frame (no focus)': [mutate(STAGE, '    immersive.frame(tick);', '   '), theFocus],
  'stage: the director never hears a map entry': [mutate(STAGE, 'immersive.map(Renderer.tick, teleport); view.aim();', 'view.aim();'), formalCamera],
  'stage: a teleport is told as another map': [mutate(STAGE, 'immersive.map(Renderer.tick, teleport); view.aim();', 'immersive.map(Renderer.tick, false); view.aim();'), formalCamera],
  'stage: the director never hears an event': [mutate(STAGE, 'guard.give(event, one => immersive.event(one, Renderer.tick), false); ', ''), formalCamera],
  'hunt stage: any entity is a monster to lock': [mutate(HUNT, 'e.objecttype === Entity.TYPE_MOB && e.action !== e.ACTION.DIE', 'e.action !== e.ACTION.DIE'), theLock],
  'hunt stage: a dying monster is locked': [mutate(HUNT, 'e.objecttype === Entity.TYPE_MOB && e.action !== e.ACTION.DIE && e.GID > 0', 'e.objecttype === Entity.TYPE_MOB'), theLock],
  'stage: a drag does not hold the director': [{ ...mutate(STAGE, '      immersive.hold(Renderer.tick); // the player\'s finger: the director lets go\n', ''), ...mutate(HUNT, 'if (tilt.finger() && director.on()) director.hold(tick);', '') }, theFinger], // 12/23 look-sky: the hunt stage holds it too while the finger is down (odin-hunt-stage.mjs huntRender), so both go
  'stage: a pinch does not hold the director': [mutate(STAGE, '      immersive.hold(Renderer.tick);\n      Camera.setZoom(-px / 10);', '      Camera.setZoom(-px / 10);'), theFinger],
  'stage: leaving full screen leaves the director on': [mutate(STAGE, '      immersive.set(false, Renderer.tick, true);\n      this.cameraLook(null);', '      this.cameraLook(null);'), theButton],
  'stage: off does not give Legacy\'s view back': [mutate(STAGE, '      if (!on && Camera.target) view.home();\n', ''), theButton],
  'stage: on is off': [mutate(STAGE, '      immersive.set(on, Renderer.tick);', '      immersive.set(false, Renderer.tick);'), theButton],
  'full screen: the button shows in the window': [mutate(FS, "['immersive', 'portrait landscape', '沉浸模式'", "['immersive', 'window portrait landscape', '沉浸模式'"), theButton],
  'full screen: the button never says on': [mutate(FS, "    button('immersive').setAttribute('aria-pressed', String(directed));\n", ''), theButton],
  '對焦: dir is not passed to odin-dof': [mutate(CINE, "dir: d.dir ?? 'near', range: d.range ?? 0.16,", 'range: d.range ?? 0.16,'), theFocus],
  '對焦: range is not passed': [mutate(CINE, "dir: d.dir ?? 'near', range: d.range ?? 0.16,", "dir: d.dir ?? 'near',"), theFocus],
  '子母畫面: the second pass keeps its side effects': [mutate(HUNT, 'skips.forEach(([owner, name, own]) => { owner[name] = own ?? nothing; });', ''), thePip],
  '打洞（camera-polish 5）: the small picture keeps the main view\'s hole (none for it)': [mutate(HUNT, 'target === pip && OccluderFade.isActive() ? HOLED : SKIPS', 'SKIPS'), theHole],
  '打洞（camera-polish 5）: on although the player turned it off': [mutate(HUNT, 'target === pip && OccluderFade.isActive() ? HOLED', 'target === pip ? HOLED'), theHole],
  '打洞（camera-polish 5）: the hole looks from the main camera': [mutate(HUNT, 'glMatrix.mat4.invert(eyeOf, Camera.modelView);', ''), theHole],
  '打洞（camera-polish 5）: 小東西沒跟主角的位置': [mutate(HUNT, 'if (h && u.uG8lHero) g.uniform3f(', 'if (!h) g.uniform3f('), theHole],
  '遮擋看主角（camera-polish 3）: asks about the middle of the picture': [mutate(HUNT, 'const h = gaze && Session.Entity?.position;', 'const h = null;'), theGaze],
  '圖有多大（camera-polish 3）: never measured': [mutate(HUNT, "body: id => bodies.get(id === 'hero' ? Session.Entity : EntityManager.get(id))?.size ?? null,", ''), theBodies],
  '圖有多大（camera-polish 3）: Legacy\'s own drawing is lost': [mutate(HUNT, 'return drawAttached.call(this, tick);', ''), theBodies],
  '圖有多大（camera-polish 3）: hung on the prototype\'s renderEntity (each entity has its own: never called)': [mutate(HUNT, 'attached.render = function renderMeasured(tick) {\n    const e = this.entity,', 'Entity.prototype.renderEntity = function renderMeasured(tick) {\n    const e = this,'), theBodies],
  '子母畫面: the skipped side effects are not given back': [mutate(HUNT, 'finally { glState.aside = false; actors.pane(false); alike.view(null); gl.disable(gl.SCISSOR_TEST); skips.forEach(([owner, name], i) => { owner[name] = kept[i]; }); }', 'finally { glState.aside = false; gl.disable(gl.SCISSOR_TEST); }'), thePip],
  '子母畫面: never drawn': [mutate(HUNT, 'if (show.pip) { place(show.pipBig); second(show.pip, tick, gl, pip, [0, 0, pip.width, pip.height]);', 'if (show.pip) { place(show.pipBig);'), thePip],
  '子母畫面（camera-polish）: a kill in flight does not enlarge it': [mutate(HUNT, 'place(show.pipBig);', 'place();'), thePip],
  '空氣（camera-polish 2）: still on after leaving': [mutate(HUNT, 'setAir((director.on() || tilt.on()) && !cave);', 'setAir(true);'), theButton],
  '空氣（camera-polish 2）: never on': [mutate(HUNT, 'setAir((director.on() || tilt.on()) && !cave);', ''), theButton],
  '子母畫面: the second pass is the whole canvas (g211-hunt-rail: it was, and cost as much as the main picture)': [mutate(HUNT, 'g.viewport(0, 0, w, h); g.enable', 'g.viewport(0, 0, canvas.width, canvas.height); g.enable'), thePip],
  '子母畫面: the clear is cut by the scissor box': [mutate(HUNT, 'g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT); g.viewport(0, 0, w, h); g.enable(g.SCISSOR_TEST); g.scissor(0, 0, w, h); };', 'g.viewport(0, 0, w, h); g.enable(g.SCISSOR_TEST); g.scissor(0, 0, w, h); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT); };'), thePip],
  '子母畫面: pops in, no fade': [mutate(HUNT, 'pip.style.opacity = show.pipAlpha;', ''), thePip],
  '子母畫面: stays after the flight': [mutate(HUNT, 'if (pip && pipShown !== Boolean(show.pip)) { pipShown = Boolean(show.pip); pip.hidden = !pipShown; }', 'if (pip && !pipShown && show.pip) { pipShown = true; pip.hidden = false; }'), thePip],
  'css: the small picture has the smoked glass': [mutate(CSS, '  box-shadow: 0 2px 10px rgb(0 0 0 / 55%);\n  background: transparent !important;\n', '  box-shadow: 0 2px 10px rgb(0 0 0 / 55%);\n'), thePip],
  'R18 stage: the idle point is the shell': [mutate(STAGE, 'const idleScreen = Mouse.screen = { x: NaN, y: NaN, width: 0, height: 0 },', 'const idleScreen = Mouse.screen,'), thePick],
  'R18 stage: the idle point is the corner': [mutate(STAGE, '{ x: NaN, y: NaN, width: 0, height: 0 }, lookScreen', '{ x: 0, y: 0, width: 0, height: 0 }, lookScreen'), thePick],
  'R18 stage: a finger let go leaves its point': [mutate(STAGE, '{ Mouse.screen = idleScreen; Mouse.intersect', '{ Mouse.intersect'), thePick],
  'stage: the idle point walks the floor ray every frame': [mutate(STAGE, 'return Number.isNaN(Mouse.screen.x) ? miss : pick.apply(this, args);', 'return pick.apply(this, args);'), thePick],
  'stage: no point is ever picked': [mutate(STAGE, 'return Number.isNaN(Mouse.screen.x) ? miss : pick.apply(this, args);', 'return miss;'), thePick],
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
  const { eyeProjection } = await import('../ops/ro-stack/dashboard/odin-hunt-director.mjs');
  for (const fov of [15, 30, 50]) {
    const legacy = perspective(fov, W / H, 1, 1000, new Float32Array(16));
    const eye = eyeProjection(perspective, new Float32Array(16), fov, { width: W, height: H, cx: W / 2, cy: H / 2, scaleH: H });
    assert.deepEqual([...eye], [...legacy], `vFov ${fov}`);
  }
  const shifted = eyeProjection(perspective, new Float32Array(16), 15, { width: W, height: H, cx: W / 2, cy: H * 0.4, scaleH: H * 0.8 });
  const legacy = perspective(15, W / H, 1, 1000, new Float32Array(16));
  assert.ok(Math.abs(shifted[9] - (legacy[9] - 0.2)) < 1e-6 && Math.abs(shifted[5] - legacy[5] * 0.8) < 1e-6 && shifted[8] === legacy[8], 'centre up 10 %, picture x 0.8');
});

// M21（g211-mem-idle R4）：漫畫分格的格框疊層（.odin-hunt-comic-frame，全畫面 RGBA）退出沉浸後縮成 0×0，再進沉浸、再分格時換回大小並重畫格框。
// 導演換成真導演外包一層：window.comicOn 時每幀加一組左右兩格（右格拍主畫面同一個機位）；其他照真導演。變異：拿掉歸零那句必須紅。
const DIRECTOR = 'odin-hunt-director.mjs', SPLIT = 'comicHide(); if (frameLayer) frameLayer.width = frameLayer.height = 0; panes.drop';
const forcedComic = {
  [DIRECTOR]: `import { createHuntDirector as real } from './real-director.mjs';
export * from './real-director.mjs';
const L = [[0, 0], [0.5, 0], [0.5, 1], [0, 1]], R = [[0.5, 0], [1, 0], [1, 1], [0.5, 1]];
export function createHuntDirector(o) { const d = real(o), frame = d.frame;
  d.frame = function (t) { const s = frame.call(this, t); return s && window.comicOn ? { ...s, comic: { panels: [{ poly: L, role: 'main' }, { poly: R, role: 'side', view: s.main }] } } : s; };
  return d; }`,
  'real-director.mjs': read(DIRECTOR),
};
const frameLayer = page => page.evaluate(() => { const c = document.querySelector('.odin-hunt-comic-frame'); if (!c) return null;
  const px = c.width ? [...c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data] : null; return { w: c.width, h: c.height, hidden: c.hidden, px }; });
async function comicInOut(served) {
  const seen = {};
  await run(served, async page => {
    await directorOn(page);
    await page.evaluate(() => { window.comicOn = true; }); await page.clock.runFor(1000);
    seen.first = await frameLayer(page);
    await page.evaluate(() => window.direct(false)); await page.clock.runFor(200);
    seen.out = await frameLayer(page);
    await page.evaluate(() => window.direct(true)); await page.clock.runFor(1000);
    seen.again = await frameLayer(page);
  });
  return seen;
}
void test('M21 the comic frame layer is 0 x 0 after leaving immersion and comes back drawn', { timeout: 180000 }, async () => {
  const stage = read('odin-hunt-stage.mjs');
  assert.equal(stage.split(SPLIT).length, 2, 'anchor once');
  const seen = await comicInOut(forcedComic);
  console.log(`M21 ${JSON.stringify(seen)}`);
  const beige = [244, 241, 230, 255]; // #f4f1e6：左右兩格中線上的格間距
  assert.deepEqual(seen.first, { w: W, h: H, hidden: false, px: beige }, 'in a comic: full-panel frame layer with the gutter drawn');
  assert.deepEqual([seen.out.w, seen.out.h, seen.out.hidden], [0, 0, true], 'left immersion: 0 x 0, hidden');
  assert.deepEqual(seen.again, seen.first, 'back in a comic: same size, gutter drawn again');
  const kept = await comicInOut({ ...forcedComic, 'odin-hunt-stage.mjs': stage.replace(SPLIT, 'comicHide(); panes.drop') });
  assert.deepEqual([kept.out.w, kept.out.h], [W, H], 'mutant (no reset) keeps the full-size layer: the check above must catch it');
});
