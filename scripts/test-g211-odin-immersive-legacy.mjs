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
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const { default: Ground } = await import(V + 'Renderer/Map/Ground.js');
  const { default: GridSelector } = await import(V + 'Renderer/Map/GridSelector.js');
  const cells = []; // recorders in place of the GL draws (no map is loaded here), put there before the stage boots (it wraps Ground.render as it finds it)
  Ground.render = function () {}; GridSelector.render = (gl, mv, pr, fog, x, y) => cells.push([x, y]);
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
  // R22: once per drawn frame, as MapRenderer.onRender does (a 16 ms timer beside the 16.7 ms frames saw two of the director's frames now and then:
  // a doubled speed that Legacy's easing used to smooth over, and that the director, now drawn as it moves, no longer has). The time is the
  // director's own clock, Renderer.tick: the page clock's Date.now and the frame times part by a frame every 400 ms.
  const sample = () => {
    requestAnimationFrame(sample);
    Camera.update(Date.now());
    const now = { at: Renderer.tick, yaw: Camera.angle[1], pitch: Camera.angle[0], zoom: Camera.zoom, cuts: stage.diagnostics().immersive.cuts, on: stage.diagnostics().immersive.on };
    if (last && now.cuts !== last.cuts) cutAt = now.at;
    if (last && now.on && last.on && now.at - cutAt > 64 && now.at > last.at) {
      const s = (now.at - last.at) / 1000, turn = Math.abs(((((now.yaw - last.yaw + 540) % 360) + 360) % 360) - 180);
      window.worst.yaw = Math.max(window.worst.yaw, turn / s); window.worst.pitch = Math.max(window.worst.pitch, Math.abs(now.pitch - last.pitch) / s); window.worst.zoom = Math.max(window.worst.zoom, Math.abs(now.zoom - last.zoom) / s);
    }
    last = now;
  };
  requestAnimationFrame(sample);
  window.left = () => stage.cameraReset(); // app.js loadOdinExplore: left, immersive
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => stage.canvas, left: () => window.left(), immersive: on => window.direct(on) });
  window.direct = on => stage.immersive(on);
  window.cam = () => ({ yaw: Camera.angle[1] + 0, pitch: Camera.angle[0], zoom: Camera.zoom, x: -Camera.position[0], y: -Camera.position[1],
    goal: [Camera.angleFinal[0], Camera.angleFinal[1] + 0, Camera.zoomFinal], hero: Camera.target === Session.Entity, look: Camera.target ? [Camera.target.position[0], Camera.target.position[1]] : null,
    heroAt: [Session.Entity.position[0], Session.Entity.position[1]], mob: id => null, d: stage.diagnostics().immersive });
  window.has = id => Boolean(EntityManager.get(id));
  window.foeOf = id => EntityManager.get(id); window.camZ = () => Camera.target.position[2];
  const { default: Mouse } = await import(V + '__stubs__/Controls/MouseEventHandler.js');
  window.pick = on => { if (on !== undefined) Mouse.intersect = on; return Mouse.intersect; };
  // Legacy's hover pick (EntityManager.js:508 intersect, called by MapRenderer.js:418-421) with every monster's rectangle over the whole screen.
  window.pickAll = () => { EntityManager.forEach(e => { if (e.objecttype === 5) Object.assign(e.boundingRect, { x1: -1e6, y1: -1e6, x2: 1e6, y2: 1e6 }); }); return EntityManager.intersect()?.GID ?? null; };
  // R22: the cells Legacy's GridSelector is drawn on in one Ground.render (the stage's wrapper: the walk's mark, 沉浸模式's foe in hand)
  window.grids = () => { cells.length = 0; Ground.render(null, Camera.modelView, Camera.projection, null, {}, null); return cells.slice(); };
  // R22 (12/08 user: off, still dark until a reload): what 沉浸模式 may change on the screen - the lens, the depth-of-field pass, the overlay, the
  // hover pick, the canvas's CSS, a hidden sprite, the teleport veil, the camera's goal - as the god view had it.
  window.snap = () => { const d = stage.diagnostics(), css = getComputedStyle(stage.canvas), veil = document.querySelector('.odin-eye-veil'); const hidden = [];
    EntityManager.forEach(e => { if (e.hideEntity) hidden.push(e === Session.Entity ? 'hero' : e.GID); }); if (Session.Entity?.hideEntity && !hidden.includes('hero')) hidden.push('hero');
    return { vFov: Renderer.vFov, dof: Boolean(d.dof?.resident || d.dof?.active || d.dof?.mode), film: d.film.on, filmShown: [...document.querySelectorAll('.odin-film')].some(c => !c.hidden),
      pick: Mouse.intersect, css: stage.canvas.style.cssText, filter: css.filter, opacity: css.opacity, hidden, veil: veil && !veil.hidden ? Number(veil.style.opacity) > 0.05 : false,
      goal: [Camera.angleFinal[0], Camera.angleFinal[1] + 0, Camera.zoomFinal], hero: Camera.target === Session.Entity, on: d.immersive.on }; };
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

// R22 (12/08 user: 沉浸模式 off, the picture stayed dark until a reload): every way out - the button, 關閉全螢幕, the eye closed, a teleport on
// the way - gives back what the god view had (window.snap), five times each with nothing left over; in between the mode had the screen.
const theWayOut = async page => {
  await page.evaluate(() => { document.documentElement.requestFullscreen = undefined; });
  await fullScreen(page);
  const god = await page.evaluate(() => window.snap());
  assert.deepEqual([god.on, god.dof, god.film, god.filmShown, god.hidden, god.veil], [false, false, false, false, [], false]);
  const ways = { button: () => press(page, 'immersive'), close: () => press(page, 'close'), eye: () => page.evaluate(() => { document.getElementById('win').dataset.odinEye = 'closed'; }) };
  let id = 300;
  const seen = { fov: 0, dof: 0, film: 0, marked: 0, leftHolding: 0, log: [] };
  for (const [way, leave] of Object.entries(ways)) for (let round = 0; round < 5; round++) {
    await page.evaluate(() => { document.getElementById('win').dataset.odinEye = 'open'; }); await page.clock.runFor(100);
    if (await page.evaluate(() => window.fs.mode()) !== 'portrait') await fullScreen(page);
    assert.equal(await press(page, 'immersive'), true); await page.clock.runFor(1500);
    for (let k = 0; k < (round < 2 ? 4 : 1); k++) { // four monsters (one in the later rounds), each hit four times and killed: the mode's shots, its lens and focus
      const foe = ++id, at = await page.evaluate(() => window.cam().heroAt);
      await page.evaluate(([f, x, y]) => window.mob(f, x + 2, y + 1), [foe, at[0], at[1]]); await page.clock.runFor(300);
      for (let b = 0; b < 4; b++) { await page.evaluate(f => window.hit(10, f), foe); await page.clock.runFor(500); }
      const marks = await page.evaluate(() => window.grids()), held = await page.evaluate(() => window.stage.diagnostics().immersive.holds);
      const f = held === null ? null : await page.evaluate(i => (window.foeOf(i) ? [...window.foeOf(i).position] : null), held); // gone: nothing to mark
      if (f) { assert.deepEqual(marks, [[Math.round(f[0]), Math.round(f[1])]], `${way}: the foe in hand ${held} is marked`); seen.marked++; }
      else assert.deepEqual(marks, [], 'no foe in hand (or gone): no mark');
      await page.evaluate(f => window.event({ e: 'out', id: f, why: 1 }), foe); await page.clock.runFor(400);
      const mid = await page.evaluate(() => { const i = window.stage.diagnostics().immersive; return { ...window.snap(), d: { insert: i.insert, exec: i.exec, shot: i.shot } }; });
      if (!mid.d.insert && !mid.d.exec) assert.deepEqual(mid.hidden, [], `${way} #${round + 1}: no insert, no execution: nothing hidden ${JSON.stringify(mid.d)}`);
      seen.fov += mid.vFov !== god.vFov; seen.dof += mid.dof; seen.film += mid.filmShown; seen.log.push([way, round, k, mid.hidden.join(), JSON.stringify(mid.d)]);
    }
    if (round === 2) { await page.evaluate(() => window.enterMap('prontera', 160, 160)); await page.clock.runFor(300); } // a teleport on the way
    const alive = ++id, near = await page.evaluate(() => window.cam().heroAt); // left with a live foe in hand: its mark goes with the mode
    await page.evaluate(([f, x, y]) => { window.mob(f, x + 2, y + 1); window.hit(10, f); }, [alive, near[0], near[1]]); await page.clock.runFor(300);
    const inHand = await page.evaluate(() => window.stage.diagnostics().immersive.holds);
    await leave(); await page.clock.runFor(200);
    const now = await page.evaluate(() => window.snap());
    assert.deepEqual(await page.evaluate(() => window.grids()), [], `${way} #${round + 1}: off, no mark (the foe in hand was ${inHand})`);
    seen.leftHolding += inHand === alive;
    await page.evaluate(f => window.event({ e: 'out', id: f, why: 1 }), alive); await page.clock.runFor(100);
    assert.deepEqual(now, god, `${way} #${round + 1}: the god view's screen is back ${JSON.stringify(seen.log.slice(-4))}`);
  }
  assert.ok(seen.dof > 0 && seen.film > 0 && seen.marked > 5 && seen.leftHolding >= 10, `the mode had the screen in between: ${JSON.stringify({ ...seen, log: undefined })}`);
};

// R22 第 7 點: the director's screenOf (its safe-box test) is Legacy's own drawing: for the hero and a monster, at the lenses the mode uses and an
// eye panel off the canvas's centre (eyeProjection), the point Legacy's Camera.modelView and projection put on the screen (the sprite's
// placement, SpriteRenderer x + 0.5, -z, y + 0.5, lifted SAFE.lift up the view) is the one screenOf gives, within 0.02 of the screen.
const theModel = async page => {
  await page.evaluate(() => window.stage.size(390, 844, 1, 230, 330, 700)); // the eye's hole off centre, the picture scaled
  await page.evaluate(() => { document.documentElement.requestFullscreen = undefined; });
  await directorOn(page);
  let compared = 0, worst = 0;
  const lenses = new Set();
  for (let k = 0; k < 6; k++) {
    const foe = 400 + k, at = await page.evaluate(() => window.cam().heroAt);
    await page.evaluate(([f, x, y, k]) => window.mob(f, x + (k % 2 ? 4 : -3), y + 2 + k), [foe, at[0], at[1], k]); await page.clock.runFor(300);
    for (let b = 0; b < 6; b++) {
      await page.evaluate(f => window.hit(10, f), foe); await page.clock.runFor(350);
      const r = await page.evaluate(async f => {
        const { screenOf, SAFE } = await import('/odin-immersive.mjs');
        const { default: Camera } = await import('/vendor/rbl/Renderer/Camera.js'), { default: Renderer } = await import('/vendor/rbl/Renderer/Renderer.js');
        const legacy = p => { const m = Camera.modelView, q = Camera.projection, v = [p[0] + 0.5, -p[2], p[1] + 0.5], s = [0, 0, 0, 1];
          for (let r = 0; r < 4; r++) s[r] = m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r];
          s[1] += SAFE.lift; const c = [0, 1, 3].map(r => q[r] * s[0] + q[4 + r] * s[1] + q[8 + r] * s[2] + q[12 + r] * s[3]); return c[2] > 0 ? [c[0] / c[2], c[1] / c[2]] : null; };
        const look = [-Camera.position[0], -Camera.position[1], Camera.position[2]], panel = { width: 390, height: 844, cx: 230, cy: 330, scaleH: 700 };
        const model = p => screenOf(Camera.angle[1], Camera.angle[0], Camera.zoom, look, p, Renderer.vFov, Renderer.width / Renderer.height, panel);
        const e = window.foeOf(f), pts = [window.foeOf(10) ?? null, e].filter(Boolean).map(x => [...x.position]);
        return { fov: Renderer.vFov, pairs: pts.map(p => [legacy(p), model(p)]) };
      }, foe);
      lenses.add(r.fov);
      for (const [a, b] of r.pairs) if (a && b && Math.abs(a[0]) < 3 && Math.abs(a[1]) < 3) { compared++; worst = Math.max(worst, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])); }
    }
    await page.evaluate(f => window.event({ e: 'out', id: f, why: 1 }), foe); await page.clock.runFor(500);
  }
  assert.ok(compared >= 30, `nonvacuous: ${compared} points compared`);
  assert.ok(worst <= 0.02, `screenOf is Legacy's own drawing: worst ${worst.toFixed(4)} over ${compared} points (lenses ${[...lenses].join(' ')})`);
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

// R22 the inserts on Legacy's own Camera.update: a sword, a monster class learnt to take 2 s; the next foe's first blow cuts to the foe's shoulder
// (INSERTS.ots 196 / 15: whole in the next update, the look point at the foe and its eye up), held through the kill; the one after that to its own
// eye (pov 176 / 3, below the isometric 190: Legacy's third person goes to 175, Camera.js:33), its sprite hidden (Legacy's own hideEntity) and
// shown again at the hard cut back.
const theEyes = async page => {
  await page.evaluate(() => window.enterMap('prontera', 150, 150, 2)); await page.clock.runFor(100);
  await directorOn(page);
  const fight = async (foe, blows = 5) => {
    await page.evaluate(foe => window.mob(foe, 151, 151), foe); await page.clock.runFor(48);
    for (let i = 0; i < blows; i++) { await page.evaluate(foe => window.hit(10, foe), foe); await page.clock.runFor(i < blows - 1 ? 500 : 16); }
  };
  const kill = async foe => { await page.evaluate(foe => window.event({ e: 'out', id: foe, why: 1 }), foe); };
  for (let foe = 40; foe < 43; foe++) { await fight(foe); await kill(foe); await page.clock.runFor(1900); } // the class learnt (3 kills, 2 s each)
  assert.deepEqual((await cam(page)).d.inserts, {}, 'none before the class is known');
  await fight(50, 1); await page.clock.runFor(32);
  let c = await cam(page);
  assert.equal(c.d.insert, 'ots', `the foe's shoulder: ${JSON.stringify(c.d.inserts)}`);
  near(c.pitch, 196, 'drawn whole: height'); near(c.zoom, 15, 'zoom'); near(c.yaw, c.goal[1], 'turn');
  const foeAt = await page.evaluate(() => { const e = window.foeOf(50); return [e.position[0], e.position[1], e.position[2]]; });
  assert.ok(Math.hypot(c.look[0] - foeAt[0], c.look[1] - foeAt[1]) <= 0.8 + 1e-6, `the look point at the foe's shoulder: ${c.look} / ${foeAt}`);
  assert.equal(await page.evaluate(() => window.foeOf(50).hideEntity === true), false, 'its back in the foreground: not hidden');
  for (let i = 0; i < 4; i++) { await page.evaluate(() => window.hit(10, 50)); await page.clock.runFor(500); }
  await kill(50); await page.clock.runFor(700);
  c = await cam(page);
  assert.equal(c.d.insert, null, 'cut back after the kill');
  assert.ok(c.pitch >= 190 && c.zoom >= 65, `back inside the isometric bounds at once: ${c.pitch} / ${c.zoom}`);
  await page.clock.runFor(1300);
  await fight(51, 1); await page.clock.runFor(32);
  c = await cam(page);
  assert.equal(c.d.insert, 'pov', `the foe's own eye: ${JSON.stringify(c.d.inserts)}`);
  near(c.pitch, 176, 'drawn whole: looking up'); near(c.zoom, 3, 'at the eye');
  const z = await page.evaluate(() => [window.camZ(), window.foeOf(51).position[2]]);
  assert.ok(z[0] - z[1] >= 0.6 && z[0] - z[1] <= 6, `the eye at the sprite's height over the ground: ${z}`);
  assert.equal(await page.evaluate(() => window.foeOf(51).hideEntity), true, 'its own sprite hidden');
  await kill(51); await page.clock.runFor(700);
  c = await cam(page);
  assert.equal(c.d.insert, null, 'a hard cut back after its death');
  assert.ok(c.pitch >= 190, `back: ${c.pitch}`);
  assert.equal(await page.evaluate(() => window.foeOf(51)?.hideEntity === true), false, 'shown again');
};

const scenarios = { 'R22 the safe box the director tests is where Legacy draws (an off-centre eye, every lens)': theModel, 'R22 every way out of 沉浸模式 gives the god view\'s screen back, five times over': theWayOut, 'R22 the inserts drawn by Legacy: the shoulder of the foe, the eye of the foe': theEyes, '包 2 a rod makes a caster, a sword a blade: their own hops, an execution on the cast, drawn whole by Legacy': theKits, 'the 沉浸模式 button': theButton, 'Legacy Camera.update draws the cuts whole and the moves under the ceiling': realCamera, 'the player\'s finger': theFinger, '鎖定: a walk up to a monster': theLock, 'R18 the hover pick of Legacy finds nothing in the eye': thePick };
for (const [name, scenario] of Object.entries(scenarios)) void test(name, { timeout: scenario === theWayOut ? 300000 : 120000 }, () => run({}, scenario));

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
  'stage: no lock (R7)': [mutate(STAGE, '    mobNear: (x, y, cells, min = 0, except = null) => {', '    mobNear0: (x, y, cells, min = 0, except = null) => {'), theLock],
  'stage: any entity is a monster to lock': [mutate(STAGE, 'e.objecttype === Entity.TYPE_MOB && e.action', 'e.action'), theLock],
  'stage: a dying monster is locked': [mutate(STAGE, ' && e.action !== e.ACTION.DIE && !except', ' && !except'), theLock],
  'stage: the lock reaches any distance': [mutate(STAGE, 'if (d <= far && d >= min) { best = e.GID; far = d; }', 'if (d < Infinity && d >= min) { best = e.GID; far = d; }'), theLock],
  'stage: a drag does not hold the director': [mutate(STAGE, '      immersive.hold(Renderer.tick); // the player\'s finger: the director lets go\n', ''), theFinger],
  'stage: a pinch does not hold the director': [mutate(STAGE, '      immersive.hold(Renderer.tick);\n      Camera.setZoom(-px / 10);', '      Camera.setZoom(-px / 10);'), theFinger],
  'stage: leaving full screen leaves the director on': [mutate(STAGE, '      this.immersive(false);\n      this.cameraLook(null);', '      this.cameraLook(null);'), theButton],
  'R22 stage: leaving full screen stops the director alone (the overlay, the focus pass, the lens left on)': [mutate(STAGE, '      this.immersive(false);\n      this.cameraLook(null);', '      immersive.set(false);\n      this.cameraLook(null);'), theWayOut],
  'R22 cinema: off puts the lens at 14, not where it was': [mutate('odin-cinema-stage.mjs', 'lens(fovWas ?? 15); fovWas = null;', 'lens(14);'), theWayOut],
  'R22 cinema: off leaves the focus pass on': [mutate('odin-cinema-stage.mjs', '      dof?.set(on); lastFrameTick = 0;', '      if (on) dof?.set(on); lastFrameTick = 0;'), theWayOut],
  'R22 cinema: off leaves the overlay on': [mutate('odin-cinema-stage.mjs', '      film.set(on);\n', '      if (on) film.set(on);\n'), theWayOut],
  'R22 cinema: a foe hidden and gone stays hidden (kept by its id)': [mutate('odin-cinema-stage.mjs', 'const entity = on ? who(id) : hidden.get(id) ?? who(id);', 'const entity = who(id);'), theWayOut],
  'R22 stage: no mark under the foe in hand': [mutate(STAGE, '    if (foe) GridSelector.render(gl, modelView, projection, fog, Math.round(foe[0]), Math.round(foe[1]));', ''), theWayOut],
  'R22 director: the mark stays on when off': [mutate('odin-immersive.mjs', 'target: () => (on ? holds : null),', 'target: () => holds,'), theWayOut],
  'R22 cinema: off leaves the pick off': [mutate('odin-cinema-stage.mjs', 'else if (pickWas !== null) { Mouse.intersect = pickWas; pickWas = null; }', ''), theWayOut],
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
for (const [name, [served, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: scenario === theWayOut ? 300000 : 120000 }, async () => {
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
