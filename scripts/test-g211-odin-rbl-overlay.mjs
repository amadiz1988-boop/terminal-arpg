// G8L-211 Legacy overlays and MISS on the eye's scene. Rule: whatever Legacy puts over an entity (cast bar, skill-name bubble, name, life bar)
// sits over that entity inside the scene canvas's box, wherever the page puts that box and however the window is scrolled or sized; and Legacy's
// MISS (Renderer/Effects/Damage.js:338 TYPE.MISS, :424-431 msg.spr frame 0, :635-641 its rise) is drawn on the scene canvas over the hero.
// With the hero near the box's top (the eye's layout), MISS rises out of the box within about a third of a second (Damage.js:637-640: z + 3.5 +
// 7 * t/800ms); the run records when it leaves (out.miss.seen) for the REPORT.
// Expected values come from Legacy's own geometry, not from the stage: the camera looks at the hero, and the stage puts the view's centre at
// (cx, cy) of the panel (odin-rbl-stage.mjs fit), so the hero's head is straight above canvas.left + cx; Legacy hangs the cast bar and the bubble
// at the entity's x (EntityCast.js:134-153, EntityDialog.js:172-192: anchor x 0), centred.
// Real Chromium, the vendored Legacy modules, the private tree replaced by sample sprites (the map itself never arrives, as in
// test-g211-odin-rbl-guardian). Each fix has a mutant that must turn this red.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { RECORD_PATH, sha256 } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const record = JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'));
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };

// The panel the eye gives Legacy: the LOG's box, the hero near its top (prod 11/29 cast-8.png: hero ~90px under the LOG's top edge).
const BOX = { left: 230, top: 210, w: 760, h: 420, cx: 560, cy: 110 };
const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;height:3000px;width:2400px">
<div id="win" style="position:relative;margin:40px 0 0 30px;width:1100px;height:700px"></div><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const { default: Damage } = await import(V + 'Renderer/Effects/Damage.js');
  const { default: SPR } = await import(V + 'Loaders/Sprite.js');
  // Damage.init builds its skin in one go from the three sprites (Damage.js:158-247): frames read = 10 numbers (no K/M suffix: Damage.js:121) + 6 msg + 6 bluemsg.
  let skinFrames = 0;
  const toCanvas = SPR.prototype.getCanvasFromFrame;
  SPR.prototype.getCanvasFromFrame = function (...args) { skinFrames++; return toCanvas.apply(this, args); };
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const B = ${JSON.stringify(BOX)};
  const stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }) });
  const canvas = stage.canvas;
  // As odin-eye.js showLegacy: an absolute layer in the combat window, at the LOG's offset and size.
  const place = (left, top) => Object.assign(canvas.style, { position: 'absolute', left: left + 'px', top: top + 'px', width: B.w + 'px', height: B.h + 'px' });
  document.getElementById('win').append(canvas);
  place(B.left - 30, B.top - 40);
  stage.size(B.w, B.h, 1, B.cx, B.cy);
  const feed = stage.open();
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  MapRenderer.onLoad(); // the map is held back by the route: its arrival is Legacy's onLoad
  const hero = Session.Entity;
  const gl = Renderer.getContext();
  SpriteRenderer.init(gl);
  Damage.init(gl); // MapRenderer.js:624, the load step the held-back map would have run
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  // One frame of MapRenderer.onRender (MapRenderer.js:380-406): camera, entities, damages.
  const frame = () => {
    Renderer.tick = Date.now();
    Camera.update(Renderer.tick);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, true);
    Damage.render(gl, Camera.modelView, Camera.projection, fog, Renderer.tick);
  };
  const frames = async (until, ms = 20000) => {
    const end = performance.now() + ms;
    do { await new Promise(requestAnimationFrame); frame(); } while (!until() && performance.now() < end);
    return until();
  };
  const rect = el => { if (!el?.isConnected || el.closest('[hidden]')) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height }; };
  const look = label => {
    const cast = document.querySelector('.entity-cast'), dialog = document.querySelector('.entity-dialog');
    return { label, canvas: rect(canvas), cast: rect(cast), dialog: rect(dialog), scroll: [scrollX, scrollY], inner: [innerWidth, innerHeight] };
  };
  // g211-fps-main (?quiet): with nothing changed the layer's box is left alone (counted by its read of the canvas's hidden, the last step of writing it); a change of the
  // canvas's own box or hidden is followed in the same task; a canvas the eye has not placed is measured every time.
  if (location.search === '?quiet') {
    const layer = () => document.querySelector('.entity-overlay'), hidden = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidden'); let reads = 0;
    Object.defineProperty(canvas, 'hidden', { configurable: true, get() { reads++; return hidden.get.call(this); }, set(value) { hidden.set.call(this, value); } });
    frame(); reads = 0; frame(); frame(); const quiet = { reads };
    place(B.left + 10 - 30, B.top + 5 - 40); frame(); quiet.moved = ['left', 'top', 'width', 'height'].every(key => layer().style[key] === canvas.style[key]);
    canvas.hidden = true; frame(); quiet.hidden = hidden.get.call(layer()); canvas.hidden = false; frame(); quiet.back = !hidden.get.call(layer());
    canvas.style.top = ''; frame(); quiet.free = [layer().style.top]; const spacer = document.createElement('div'); spacer.style.height = '33px'; canvas.before(spacer); frame(); quiet.free.push(layer().style.top);
    out.quiet = quiet; throw null;
  }
  // Fire Bolt (SKID 19) with a 3 s cast, as the sight lane sends it (odin-rbl-feed cast -> USESKILL_ACK3).
  feed.feed({ e: 'cast', at: 1, s: 10, t: 10, x: 170, y: 370, sk: 19, ms: 3000, el: 3 });
  await frames(() => document.querySelector('.entity-cast')?.isConnected && document.querySelector('.entity-dialog')?.isConnected);
  out.looks = [look('placed')];
  window.scrollTo(150, 120);
  await frames(() => true);
  out.looks.push(look('scrolled'));
  window.__resized = false;
  out.ready = true; // the runner resizes the window now
  await new Promise(ok => { const t = setInterval(() => { if (window.__resized) { clearInterval(t); ok(); } }, 20); });
  await frames(() => true);
  out.looks.push(look('resized'));
  place(B.left + 60 - 30, B.top + 25 - 40); // the LOG moved (a relayout): the eye moves the canvas
  await frames(() => true);
  out.looks.push(look('moved'));
  out.paused = true; // the runner may take a picture of the page now
  await new Promise(ok => { const t = setInterval(() => { if (window.__go) { clearInterval(t); ok(); } }, 20); });

  // MISS on the hero (NOTIFY_ACT damage 0 -> Damage.add(0, target, tick): Entity.js:741), read back from the scene canvas each frame.
  const loaded = await frames(() => skinFrames >= 22);
  const t0 = Date.now();
  Damage.add(0, hero, Renderer.tick);
  const px = new Uint8Array(canvas.width * canvas.height * 4);
  const seen = [];
  while (Date.now() - t0 < 1600) {
    await new Promise(requestAnimationFrame);
    frame();
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, n = 0;
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      if (px[i] > 60 && px[i + 1] < 30 && px[i + 2] < 30) { n++; x1 = Math.min(x1, x); x2 = Math.max(x2, x); const top = canvas.height - 1 - y; y1 = Math.min(y1, top); y2 = Math.max(y2, top); }
    }
    seen.push({ ms: Date.now() - t0, n, box: n ? [x1, y1, x2, y2] : null });
  }
  out.miss = { seen, size: [canvas.width, canvas.height], loaded };
  feed.close();
  out.closed = { overlays: document.querySelectorAll('.entity-cast, .entity-dialog').length };
} catch (error) { if (error) out.error = String(error.stack ?? error); }
out.done = true;
</script>`;

const near = (a, b, tol) => Math.abs(a - b) <= tol;

function checkOverlays(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.equal(out.looks.length, 4);
  for (const { label, canvas, cast, dialog } of out.looks) {
    const where = `${label}: ${JSON.stringify({ canvas, cast, dialog })}`;
    assert.ok(canvas && cast && dialog, `cast bar and bubble are shown (${where})`);
    const heroX = canvas.left + BOX.cx, heroY = canvas.top + BOX.cy;
    for (const [name, r] of [['cast bar', cast], ['skill name', dialog]]) {
      assert.ok(r.left >= canvas.left && r.right <= canvas.right && r.top >= canvas.top && r.bottom <= canvas.bottom, `${name} inside the scene box (${where})`);
      assert.ok(near((r.left + r.right) / 2, heroX, 3), `${name} centred over the hero (${where})`);
    }
    // Both hang from the same point over the head (anchor y 90/35: EntityCast.js:135-137, EntityDialog.js:174-176): the bubble's bottom 2px
    // above it (EntityDialog.js:191), the bar's top at it (EntityCast.js:152).
    assert.ok(near(cast.top - dialog.bottom, 2, 1), `the cast bar right under the skill name (${where})`);
    assert.ok(cast.bottom < heroY, `both above the hero's feet (${where})`);
  }
  assert.deepEqual(out.closed, { overlays: 0 }, 'closing the eye takes them away');
}

function checkMiss(out) {
  assert.equal(out.error, undefined, out.error);
  const shown = out.miss.seen.filter(s => s.n > 0);
  assert.ok(shown.length >= 3, `MISS is drawn on the scene canvas for several frames: ${JSON.stringify(out.miss.seen)}`);
  const [w] = out.miss.size;
  for (const { box } of shown) {
    assert.ok(near((box[0] + box[2]) / 2, BOX.cx, 4), `MISS centred over the hero: ${JSON.stringify(box)} (canvas width ${w})`);
    assert.ok(box[3] < BOX.cy, `MISS above the hero: ${JSON.stringify(box)}`);
  }
}

function checkQuiet(out) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(out.quiet, { reads: 0, moved: true, hidden: true, back: true, free: ['0px', '33px'] });
}

// Each mutant removes one fix; its scenario check must fail.
const MUTANTS = {
  windowSized: ['    drawing = true;\n', '', checkOverlays],
  bodyLayer: ['    placeOverlay(Renderer.canvas);\n', '', checkOverlays],
};
const QUIET = {
  boxEveryFrame: ['  if (boxed === canvas && !boxWatch.takeRecords().length) return;\n', ''],
  boxOneTaskLate: [' && !boxWatch.takeRecords().length', ''],
  hiddenNotWatched: ["attributeFilter: ['style', 'hidden']", "attributeFilter: ['style']"],
  boxNotWatched: ["attributeFilter: ['style', 'hidden']", "attributeFilter: ['hidden']"],
  unplacedMeasuredOnce: ['boxed = s.left && s.top && s.width && s.height ? canvas : null;', 'boxed = canvas;'],
};

async function runScenario(browser, server, mutant, search = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (mutant) {
      const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
      const [from, to] = MUTANTS[mutant] ?? QUIET[mutant];
      assert.equal(source.split(from).length, 2, `mutation anchor ${mutant}`);
      await page.route('**/odin-rbl-stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(from, to) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/${search}`);
    if (search) return { out: await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue(), errors };
    await page.waitForFunction(() => window.__out?.ready || window.__out?.done, null, { timeout: 120000 });
    await page.setViewportSize({ width: 1000, height: 640 });
    await page.evaluate(() => { window.__resized = true; });
    await page.waitForFunction(() => window.__out?.paused || window.__out?.done, null, { timeout: 120000 });
    if (process.env.ODIN_OVERLAY_SHOT && !mutant) await page.screenshot({ path: process.env.ODIN_OVERLAY_SHOT });
    await page.evaluate(() => { window.__go = true; });
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    return { out, errors };
  } finally { await page.close(); }
}

async function served(run) {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-overlay-'));
  const hung = [];
  try {
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    // Every body, head and hat is one grey box. The damage skin (Damage.js:39-41): msg.spr's six frames at the client's own sizes (frame 0 MISS
    // 49x16), white; on a player Legacy tints it red (Damage.js:339-341 ENEMY, :358-362), a colour nothing else on this canvas has.
    const solid = ([width, height]) => ({ width, height, pixels: Array(width * height).fill(1) });
    const tone = rgb => Array.from({ length: 256 }, (_, i) => (i === 1 ? [...rgb, 0] : [0, 0, 0, 0]));
    const spr = sprBytes({ indexed: [solid([20, 40])], palette: tone([128, 128, 128]) });
    const msg = sprBytes({ indexed: [[49, 16], [67, 16], [112, 18], [70, 60], [27, 24], [38, 8]].map(solid), palette: tone([255, 255, 255]) });
    const numbers = sprBytes({ indexed: Array.from({ length: 10 }, () => solid([10, 14])), palette: tone([255, 255, 255]) });
    const skin = 'data/sprite/\xc0\xcc\xc6\xd1\xc6\xae/';
    const bytes = { '.spr': spr, '.act': act, '.pal': Buffer.alloc(1024, 128) };
    const files = {};
    const add = (key, content) => { put(root, `ro/client/rbl/obj/${sha256(content)}.bin`, content); files[rblKey(key)] = sha256(content); };
    for (const { key } of record.files) if (/^data\/(sprite|palette)\//.test(key) && bytes[extname(key)]) add(key, bytes[extname(key)]);
    add(`${skin}msg.spr`, msg);
    add(`${skin}bluemsg.spr`, msg);
    add(`${skin}\xbc\xfd\xc0\xda.spr`, numbers);
    add(`${skin}\xbc\xfd\xc0\xda.act`, act);
    const scope = { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] };
    put(root, 'ro/client/rbl/index.json', JSON.stringify({ scope, files }));
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
      if (url.pathname === '/ro/client/rbl/index.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(readFileSync(join(root, 'ro/client/rbl/index.json'))); return; }
      if (rblKeyOfPath(url.pathname) === 'data/prt_fild08.rsw') { hung.push(res); return; }
      const ours = await serveRbl(url.pathname, res, req, {});
      if (ours === false) { res.writeHead(404); res.end(); return; }
      if (ours) return;
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true });
    try {
      await run(browser, server);
    } finally {
      await browser.close();
      for (const res of hung) res.destroy();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
}

void test('browser: Legacy\'s cast bar and skill name sit over the hero inside the scene box (placed, scrolled, resized, moved); MISS shows on the scene; each fix has a mutant', { timeout: 600000 }, () => served(async (browser, server) => {
  const real = await runScenario(browser, server, null);
  if (process.env.ODIN_OVERLAY_DUMP) writeFileSync(process.env.ODIN_OVERLAY_DUMP, JSON.stringify(real, null, 1));
  checkOverlays(real.out, real.errors);
  checkMiss(real.out);
  for (const [mutant, [, , check]] of Object.entries(MUTANTS)) {
    const run = await runScenario(browser, server, mutant);
    assert.throws(() => check(run.out, run.errors), `mutant ${mutant} must fail the scenario`);
  }
}));
void test('browser: the layer\'s box is written again only when the scene canvas\'s own box or hidden changed, and then in the same task; each part has a mutant', { timeout: 600000 }, () => served(async (browser, server) => {
  checkQuiet((await runScenario(browser, server, null, '?quiet')).out);
  for (const mutant of Object.keys(QUIET)) { const run = await runScenario(browser, server, mutant, '?quiet'); assert.throws(() => checkQuiet(run.out), { code: 'ERR_ASSERTION' }, `mutant ${mutant} must fail the scenario`); }
}));
