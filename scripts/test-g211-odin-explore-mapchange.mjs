// G8L-211 explore-sync (R78 joy3): after a map change the hero must follow Native and the stick's own walk must go on in the new map.
// Upstream: roBrowserLegacy MapRenderer.setMap (src/Renderer/MapRenderer.js:153) removes every UI component before another map loads -
// JoystickUI.onRemove disposes the stick (src/UI/Components/JoystickUI/JoystickUI.js:28-30) - and MapEngine.onMapChange's onLoad puts the hero on
// the server's cell, adds it, and appends the stick again (src/Engine/MapEngine.js:626-719). So while a map loads nothing walks the body.
// Same harness as test-g211-odin-explore-latency.mjs (real Chromium, real odin-explore / rift-core / odin-rbl-stage, Playwright's
// manual clock, Native modelled from #318); here the second map takes LOAD_MS to load (R78: 4G took ~24 s, 2-walk.png at 68 %).
// Expected values come from the upstream steps above: no walk command while the next map loads (the stick is gone), the hero on Native's cell
// once it has loaded, and the hero walking a push there as soon as Native's mv arrives (the joystick-latency bound, 12/06 stick-vendor: as
// Legacy's stick the page does not walk the hero itself, so the bound is the uplink, the flush, the downlink and two frames).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const UP = 81, DOWN = 75, LOAD_MS = 4000; // 4G one way (the latency test's profile)
// Mutants (G211_MAPCHANGE_MUTANT=<name>: that source is served changed in memory; each must turn this test red).
const EXPLORE = 'odin-explore.mjs', STAGE = 'odin-rbl-stage.mjs';
export const MUTANTS = Object.freeze({
  'explore.loading-ignored': [EXPLORE, 'const show = full && allowed && !loading;', 'const show = full && allowed;'],
  'explore.loading-sticks': [EXPLORE, 'mapLoading(on) { loading = on === true; if (loading) walkUntil = 0; render(); },', 'mapLoading(on) { loading ||= on === true; if (loading) walkUntil = 0; render(); },'],
  'stage.no-loading-start': [STAGE, '    if (!teleport) onLoading?.(true);\n', ''],
  'stage.no-loading-end': [STAGE, '      onLoading?.(false); // MapEngine.js:719', '      // MapEngine.js:719'],
  'stage.teleport-loads': [STAGE, '    if (!teleport) onLoading?.(true);', '    onLoading?.(true);'],
});
const mutant = process.env.G211_MAPCHANGE_MUTANT ? MUTANTS[process.env.G211_MAPCHANGE_MUTANT] : null;
if (process.env.G211_MAPCHANGE_MUTANT && !mutant) throw new Error(`unknown mutant ${process.env.G211_MAPCHANGE_MUTANT}`);
const serve = file => {
  const body = readFileSync(file);
  if (!mutant || file !== join(DASH, mutant[0])) return body;
  const text = body.toString('utf8');
  if (text.split(mutant[1]).length !== 2) throw new Error(`mutation anchor: ${mutant[1]}`);
  return text.replace(mutant[1], () => mutant[2]);
};

const PAGE = `<!doctype html><meta charset="utf-8"><body><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open">
<div class="console" id="log">log</div><div id="slot"></div></section><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { createTimeline } = await import('/rift-viewer/rift-core.js');
  const { createOdinExplore } = await import('/odin-explore.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  let stick = null;
  // app.js wires the stage's loading to the stick the same way (odinExplore.mapLoading).
  const stage = createRblStage({ scope: { maps: ['prt_fild08', 'prt_in'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }),
    onLoading: on => stick?.mapLoading(on) });
  document.getElementById('slot').append(stage.canvas);
  stage.size(320, 240, 1);
  // The worker's load: the first map at once, the next one LOAD_MS later; the same map loads nothing (MapRenderer.js:160) and its onLoad comes
  // after Background.remove's 0.5 s fade (MapRenderer.js:243-252, UI/Background.js:339-372).
  let loadAt = Infinity, maps = 0;
  MapRenderer.setMap = function (name) {
    const other = name !== this.currentMap;
    this.loading = other; this.currentMap = name; loadAt = Date.now() + (!other ? 500 : maps++ ? ${LOAD_MS} : 0);
  };
  window.run = ({ up, down }) => {
    const head = { v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a' }, ID = 10;
    const tl = createTimeline({ delayMs: 300 }), feed = stage.open();
    tl.listen((event, frame) => feed.feed(event, frame));
    let ss = 0, buffer = [];
    const baseFrame = (map, x, y) => ({ ...head, k: 'base', ss: 0, ts: Date.now(), map, self: { e: 'in', at: Date.now(), id: ID, kd: 'pc', cls: 0,
      x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', src: 'sight' }, why: 'OPEN' });
    tl.ingest(baseFrame('prt_fild08', 170, 370), Date.now());
    // Native (#318 + rAthena unit_walktoxy), as the latency test models it.
    const DX = [0, -1, -1, -1, 0, 1, 1, 1], DY = [1, 1, 0, -1, -1, -1, 0, 1];
    const native = { map: 'prt_fild08', x: 170, y: 370, dir: -1, walking: false, tx: 0, ty: 0, pending: null, step: null, beat: null };
    const emit = event => { buffer.push({ ...event, at: Date.now() }); };
    const start = (tx, ty) => {
      if (tx === native.x && ty === native.y) { native.walking = false; return; }
      Object.assign(native, { tx, ty, walking: true });
      emit({ e: 'mv', id: ID, fx: native.x, fy: native.y, tx, ty, t0: Date.now() });
      native.step = setTimeout(step, native.x !== tx && native.y !== ty ? 210 : 150);
    };
    const step = () => {
      native.x += Math.sign(native.tx - native.x); native.y += Math.sign(native.ty - native.y);
      if (native.pending) { const [tx, ty] = native.pending; native.pending = null; start(tx, ty); return; }
      if (native.x === native.tx && native.y === native.ty) { native.walking = false; return; }
      native.step = setTimeout(step, native.x !== native.tx && native.y !== native.ty ? 210 : 150);
    };
    const walkto = (tx, ty) => { if (native.walking) native.pending = [tx, ty]; else start(tx, ty); };
    const beat = () => { native.beat = null; if (native.dir < 0) return; walkto(native.x + DX[native.dir] * 3, native.y + DY[native.dir] * 3); native.beat = setTimeout(beat, 100); };
    const halt = () => { native.dir = -1; clearTimeout(native.beat); native.beat = null; clearTimeout(native.step); native.walking = false; native.pending = null; };
    const posts = [];
    const command = dir => {
      if (dir === null) {
        const was = native.walking; halt();
        if (was) emit({ e: 'stop', id: ID, x: native.x, y: native.y });
        return;
      }
      native.dir = dir; clearTimeout(native.beat); beat();
    };
    const flush = () => {
      if (!buffer.length) return;
      const frame = { ...head, k: 'ev', ss: ++ss, ts: Date.now(), ev: buffer }; buffer = [];
      setTimeout(() => tl.ingest(frame, Date.now()), down);
    };
    // rAthena pc_setpos: the body leaves the old map (its walk ends); what was pending goes out, then the new map's base, down the same ordered link.
    const warp = (map, x, y) => {
      halt(); flush(); Object.assign(native, { map, x, y }); ss = 0;
      const frame = baseFrame(map, x, y);
      setTimeout(() => tl.ingest(frame, Date.now()), down);
    };
    setInterval(flush, 100);
    const win = document.getElementById('win');
    stick = createOdinExplore({ win, charId: () => 7, viewerToken: () => 'tok', camera: () => stage.cameraDirection(),
      post: (cid, body) => { posts.push([Date.now(), body.dir ?? null]); setTimeout(() => command(body.dir ?? null), up); return Promise.resolve({}); } });
    stick.update({ allowed: true, dir: null, near: [] });
    const layer = document.querySelector('.odin-explore');
    const trace = [];
    setInterval(() => {
      tl.view(Date.now());
      if (Session.Entity && Date.now() >= loadAt) {
        MapRenderer.loading = false; loadAt = Infinity;
        PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } });
        MapRenderer.onLoad();
      }
      if (!Session.Entity) return;
      if (!MapRenderer.loading) Session.Entity.walkProcess(); // a loading map's hero is not in EntityManager yet: Legacy does not walk it
      trace.push([Date.now(), MapRenderer.currentMap, Session.Entity.position[0], Session.Entity.position[1], native.x, native.y, MapRenderer.loading, layer.hidden]);
    }, 16);
    return { native, trace, posts, warp };
  };
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

let server, browser, base;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (rblKeyOfPath(url.pathname) !== null || !file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = serve(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(ok => server ? server.close(ok) : ok()); });

// R78 joy3: hold north, the body warps mid-hold into another map, the player keeps pushing while it loads, then pushes again once it is up.
async function trial(page, { teleport = false } = {}) {
  await page.clock.install({ time: 0 });
  await page.goto(base);
  const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
  assert.equal(ready.error, undefined, ready.error);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(([up, down]) => { window.sim = window.run({ up, down }); }, [UP, DOWN]);
  await page.clock.runFor(500); // the first map is up
  await page.keyboard.down('KeyW'); // north, held across the warp (joy3 hold 1)
  await page.clock.runFor(600);
  await page.evaluate(t => (t ? window.sim.warp('prt_fild08', window.sim.native.x, window.sim.native.y + 20) : window.sim.warp('prt_in', 168, 128)), teleport);
  const warpAt = await page.evaluate(() => Date.now());
  await page.clock.runFor(400); // the base plays after the lane's 300 ms
  await page.keyboard.up('KeyW');
  await page.clock.runFor(600);
  await page.keyboard.down('KeyD'); // east while the next map loads (joy3 holds 2-5)
  await page.clock.runFor(1200);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(warpAt + LOAD_MS + 800 - (await page.evaluate(() => Date.now())));
  await page.keyboard.down('KeyD'); // east once the map is up
  const pressAt = await page.evaluate(() => Date.now());
  await page.clock.runFor(1200);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(2500);
  const { trace, posts } = await page.evaluate(() => ({ trace: window.sim.trace, posts: window.sim.posts }));
  return { trace, posts, warpAt, pressAt };
}

const cheb = (row) => Math.max(Math.abs(row[2] - row[4]), Math.abs(row[3] - row[5]));

void test('browser: while the next map loads the stick is gone and walks nothing; once up the hero stands on Native\'s cell and the stick walks at once',
  { timeout: 180000 }, async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      const { trace, posts, warpAt, pressAt } = await trial(page);
      const loading = trace.filter(row => row[1] === 'prt_in.gat' && row[6]);
      const loadEnd = trace.find(row => row[1] === 'prt_in.gat' && !row[6]);
      console.log(`EXPLORE_MAPCHANGE ${JSON.stringify({ loadingFrames: loading.length, stickShownWhileLoading: loading.filter(row => !row[7]).length,
        dirPostsWhileLoading: posts.filter(([t, dir]) => t > warpAt && t < loadEnd?.[0] && dir !== null).length,
        atLoad: loadEnd && { hero: [loadEnd[2], loadEnd[3]], native: [loadEnd[4], loadEnd[5]] } })}`);
      assert.ok(loading.length > 0 && loadEnd, 'the second map loaded after a while');
      // MapRenderer.setMap :153 removeComponents: no stick (nor enter card) over a loading map.
      assert.equal(loading.filter(row => !row[7]).length, 0, 'the stick is hidden while the next map loads');
      // JoystickModule.dispose: nothing asks the body to walk while it loads.
      assert.deepEqual(posts.filter(([t, dir]) => t > warpAt && t < loadEnd[0] && dir !== null), [], 'no explore_move with a direction while the next map loads');
      // MapEngine.onLoad: the hero is put on the server's cell.
      const settled = trace.filter(row => row[0] >= loadEnd[0] + 200 && row[0] < pressAt);
      assert.ok(settled.length > 0 && settled.every(row => cheb(row) <= 1), `the hero stands within 1 cell of Native once the map is up (${JSON.stringify(settled.at(-1))})`);
      // JoystickUI.append: the stick is back and its walk works in the new map.
      assert.ok(trace.filter(row => row[0] >= loadEnd[0]).every(row => !row[7]), 'the stick is back once the map is up');
      const [, , x0, y0] = trace.find(row => row[0] >= pressAt);
      const moved = trace.find(row => row[0] >= pressAt && Math.hypot(row[2] - x0, row[3] - y0) > 0.01);
      const bound = UP + 100 + DOWN + 32;
      assert.ok(moved && moved[0] - pressAt <= bound, `the hero starts ${moved ? moved[0] - pressAt : Infinity} ms after the push in the new map (<= ${bound})`);
      const end = trace.at(-1);
      assert.ok(end[4] > 168, 'Native walked east in the new map');
      assert.ok(cheb(end) <= 1, `the hero rests within 1 cell of Native (${JSON.stringify(end)})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

// Project departure (REPORT 原廠對照): a base of the shown map is also sight's REBASE (sight-contract.md:19), not only a teleport, so the stick
// is not taken away for it - a resync must not stop a held walk.
void test('browser: a base of the same map (teleport or REBASE, no load) keeps the stick up', { timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    const { trace, warpAt } = await trial(page, { teleport: true });
    assert.ok(trace.filter(row => row[0] > warpAt).every(row => !row[6] && !row[7]), 'no load, the stick stays');
  } finally { await context.close(); }
});
