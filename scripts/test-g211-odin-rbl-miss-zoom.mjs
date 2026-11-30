// G8L-211 R2: Legacy's MISS stays on the eye's scene for its whole rise. Rule: with the hero where the eye usually puts it (the hole's centre
// ~90px under the LOG's top: prod 11/29 cast-8.png), every frame of MISS's 800ms rise (Renderer/Effects/Damage.js:635-641) is drawn inside the
// scene canvas; Legacy's own camera zoom (odin-rbl-stage.mjs EYE_ZOOM, read by Camera.init: Renderer/Camera.js:296-304) does it, and only while
// Legacy holds the eye: closing it puts Legacy's camera preferences back and writes nothing to storage.
// Expected values come from the canvas itself: the MISS pixels are read back from it each frame (red: Legacy tints a player's MISS red,
// Damage.js:339-341,358-362, a colour nothing else on this canvas has); "inside" is a box whose top row is not the canvas's first row.
// Real Chromium, the vendored Legacy modules, the private tree replaced by sample sprites (as test-g211-odin-rbl-overlay). The zoom has a
// mutant (no zoom-out: MISS leaves the top within ~0.2s, measured) and so has putting it back.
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

// The LOG's box (prod 11/29: 760x420) with the hero 90px under its top.
const BOX = { w: 760, h: 420, cx: 560, cy: 90 };
const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0"><div id="win" style="position:relative;margin:40px 0 0 30px"></div>
<script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: CameraPreferences } = await import(V + 'Preferences/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const { default: Damage } = await import(V + 'Renderer/Effects/Damage.js');
  const { default: SPR } = await import(V + 'Loaders/Sprite.js');
  let skinFrames = 0; // Damage.init's skin: 10 numbers + 6 msg + 6 bluemsg frames (Damage.js:158-247)
  const toCanvas = SPR.prototype.getCanvasFromFrame;
  SPR.prototype.getCanvasFromFrame = function (...args) { skinFrames++; return toCanvas.apply(this, args); };
  const prefs = () => ({ zoom: CameraPreferences.zoom, indoorZoom: CameraPreferences.indoorZoom ?? null });
  out.before = { prefs: prefs(), camera: Camera.zoom };
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const B = ${JSON.stringify(BOX)};
  const stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }) });
  const canvas = stage.canvas;
  Object.assign(canvas.style, { position: 'absolute', left: '200px', top: '170px', width: B.w + 'px', height: B.h + 'px' });
  document.getElementById('win').append(canvas);
  stage.size(B.w, B.h, 1, B.cx, B.cy);
  const feed = stage.open();
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  MapRenderer.onLoad(); // the map is held back by the route: its arrival is Legacy's onLoad
  const hero = Session.Entity;
  const gl = Renderer.getContext();
  SpriteRenderer.init(gl);
  Damage.init(gl); // MapRenderer.js:624
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  const frame = () => { // one frame of MapRenderer.onRender (MapRenderer.js:380-406)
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
  const loaded = await frames(() => skinFrames >= 22);
  out.open = { prefs: prefs(), camera: Camera.zoom, final: Camera.zoomFinal }; // after Camera.init's own async step (Camera.js:296-304)
  const t0 = Date.now();
  Damage.add(0, hero, Renderer.tick);
  const px = new Uint8Array(canvas.width * canvas.height * 4);
  const seen = [];
  while (Date.now() - t0 < 1000) {
    await new Promise(requestAnimationFrame);
    frame();
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity, n = 0;
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      // Any red at all over the black ground: MISS fades out (Damage.js:660), so this follows it to its last ~1% of alpha.
      if (px[i] > 2 && px[i + 1] === 0 && px[i + 2] === 0) { n++; x1 = Math.min(x1, x); x2 = Math.max(x2, x); const top = canvas.height - 1 - y; y1 = Math.min(y1, top); y2 = Math.max(y2, top); }
    }
    if (n) seen.push({ ms: Date.now() - t0, n, box: [x1, y1, x2, y2] });
  }
  out.miss = { seen, size: [canvas.width, canvas.height], loaded };
  feed.close();
  out.closed = { prefs: prefs(), camera: Camera.zoom, final: Camera.zoomFinal, active: stage.active(), stored: JSON.stringify(localStorage) };
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

function checkMiss(out) {
  assert.equal(out.error, undefined, out.error);
  assert.ok(out.miss.loaded, 'the damage skin loaded');
  const { seen, size: [w, h] } = out.miss;
  const where = JSON.stringify(seen);
  assert.ok(seen.length >= 10, `MISS drawn for many frames: ${where}`);
  // The whole rise: drawn until its fade is all but done (800ms, alpha 1 - t/800), every frame's box clear of the canvas's edges.
  assert.ok(seen.at(-1).ms >= 750, `MISS drawn until the end of its 800ms rise: ${where}`);
  for (const { box: [x1, y1, x2, y2] } of seen) {
    assert.ok(x1 > 0 && y1 > 0 && x2 < w - 1 && y2 < h - 1, `MISS inside the canvas: ${where}`);
    assert.ok(Math.abs((x1 + x2) / 2 - BOX.cx) <= 4 && y2 < BOX.cy, `MISS over the hero: ${where}`);
  }
  assert.ok(seen.at(-1).box[1] < seen[0].box[1], `MISS rises: ${where}`);
}

function checkZoom(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual(out.before, { prefs: { zoom: 125, indoorZoom: null }, camera: 125 }, 'Legacy defaults (Preferences/Camera.js:20)');
  assert.deepEqual(out.open, { prefs: { zoom: 265, indoorZoom: 265 }, camera: 265, final: 265 }, 'zoomed out while Legacy holds the eye');
  const { stored, ...closed } = out.closed;
  assert.deepEqual(closed, { prefs: out.before.prefs, camera: 125, final: 125, active: false }, 'closing the eye puts Legacy\'s zoom back');
  assert.ok(!stored.includes('265'), `nothing of the eye's zoom stored: ${stored}`);
}

const MUTANTS = {
  noZoomOut: ['      zoomOut();\n', '', checkMiss],
  noZoomBack: ['    zoomBack();\n', '', checkZoom],
};

async function runScenario(browser, server, mutant) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (mutant) {
      const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
      const [from, to] = MUTANTS[mutant];
      assert.equal(source.split(from).length, 2, `mutation anchor ${mutant}`);
      await page.route('**/odin-rbl-stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(from, to) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 120000 })).jsonValue();
    return { out, errors };
  } finally { await page.close(); }
}

void test('browser: with the hero 90px under the LOG\'s top, Legacy\'s MISS stays inside the scene canvas for its whole rise (Legacy\'s own zoom-out, only while Legacy holds the eye); each part has a mutant', { timeout: 600000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'g211-rbl-miss-zoom-'));
  const hung = [];
  try {
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    // Bodies, heads and hats one grey box; msg.spr's six frames at the client's own sizes (frame 0 MISS 49x16), white (Legacy tints it).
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
      const real = await runScenario(browser, server, null);
      if (process.env.ODIN_MISS_ZOOM_DUMP) writeFileSync(process.env.ODIN_MISS_ZOOM_DUMP, JSON.stringify(real, null, 1));
      checkZoom(real.out, real.errors);
      checkMiss(real.out);
      for (const [mutant, [, , check]] of Object.entries(MUTANTS)) {
        const run = await runScenario(browser, server, mutant);
        if (process.env.ODIN_MISS_ZOOM_DUMP) writeFileSync(`${process.env.ODIN_MISS_ZOOM_DUMP}.${mutant}.json`, JSON.stringify(run, null, 1));
        assert.throws(() => check(run.out, run.errors), `mutant ${mutant} must fail the scenario`);
      }
    } finally {
      await browser.close();
      for (const res of hung) res.destroy();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
