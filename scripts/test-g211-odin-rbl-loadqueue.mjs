// G8L-211 odin-rbl-loadqueue: the stage holds the units that come while Legacy's map loads until MapRenderer.onLoad (the real client's server sends
// units only after the map is loaded, NOTIFY_ACTORINIT), so PathFinding never reads a GAT that is not there. Browser test; the mutant drops the queue.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };

// A unit event that comes while the map loads (the GAT PathFinding reads is not there yet) waits for MapRenderer.onLoad, as the real client's server sends
// units only after the map is loaded. The load itself is stood in for (setMap only marks loading); the GAT arrives just before onLoad.
const QUEUE_PAGE = `<!doctype html><meta charset="utf-8"><div id="slot"></div><script type="module">
const out = window.__out = { done: false };
try {
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const V = '/vendor/rbl/';
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: PathFinding } = await import(V + 'Utils/PathFinding.js');
  const stage = createRblStage({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  document.getElementById('slot').append(stage.canvas);
  stage.size(320, 240, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  const now = Date.now();
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  const early = [
    feed.feed({ e: 'in', at: now, id: 20, kd: 'mob', cls: 1002, x: 172, y: 371, dir: 4, st: 0, spd: 200, opt: 0, lv: 3, src: 'sight' }),
    feed.feed({ e: 'mv', at: now, id: 20, fx: 172, fy: 371, tx: 175, ty: 371, t0: now - 50 })];
  out.loading = { active: stage.active(), failed: stage.diagnostics().feed.failed, early, mob: EntityManager.get(20)?.objecttype ?? null };
  if (stage.active()) {
    PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); // every cell walkable
    MapRenderer.onLoad();
    const mob = EntityManager.get(20);
    out.loaded = { active: stage.active(), failed: stage.diagnostics().feed.failed, mob: mob?.objecttype ?? null, at: mob ? [mob.position[0], mob.position[1]] : null,
      routed: mob ? mob.walk.total > 0 : null, late: feed.feed({ e: 'stop', at: now, id: 20, x: 175, y: 371 }) };
  }
  // The eye is closed or another page is open when the map finishes: Legacy's load ends with Renderer.show() (MapRenderer.js:646), which hangs a canvas without a parent on document.body
  // (production 12/24: a black 300x150 box under every page). The page alone decides where the canvas goes.
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  stage.canvas.remove(); Renderer.show(); out.stray = stage.canvas.parentNode?.localName ?? null;
  feed.close();
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

for (const queued of [true, false]) {
  void test(`browser: units that come while the map loads ${queued ? 'wait for onLoad and then take their place' : '(the mutant: not queued) hit the missing GAT'}`, { timeout: 90000 }, async () => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(QUEUE_PAGE); return; }
      const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
      if (rblKeyOfPath(url.pathname) !== null || !file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors = [], skipped = []; // skipped: what the event guard (odin-event-guard.mjs) dropped because Legacy threw on it
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', line => { if (line.text().startsWith('Odin event skipped')) skipped.push(line.text()); });
      if (!queued) {
        const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8');
        const anchor = 'if (queue) { queue.push(event); return true; }';
        assert.equal(source.split(anchor).length, 2, 'queue mutation anchor');
        await page.route('**/odin-rbl-stage.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(anchor, '') }));
      }
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
      assert.equal(out.error, undefined, out.error);
      assert.deepEqual(errors, []);
      assert.equal(out.stray, null, 'a map that finishes while the canvas is off the page leaves it off');
      if (queued) {
        assert.deepEqual(out.loading, { active: true, failed: null, early: [true, true], mob: null }, 'nothing is drawn before onLoad, and nothing fails');
        assert.deepEqual(skipped, [], 'no event is lost');
        assert.deepEqual(out.loaded, { active: true, failed: null, mob: 5, at: [172, 371], routed: true, late: true },
          'after onLoad the unit is there at its entry cell with its route, and the feed is live');
      } else {
        // Since 383026f71 one event that throws is skipped alone and the stage stays: unqueued, the unit is there before the map and its move is lost on the missing GAT.
        assert.equal(out.loading.mob, 5, 'unqueued, the unit is drawn while the map still loads');
        assert.equal(skipped.length, 1); assert.match(skipped[0], /^Odin event skipped mv TypeError/, 'the move reaches PathFinding without a GAT');
        assert.equal(out.loaded.routed, false, 'and its route never comes back');
      }
    } finally {
      await browser.close();
      await new Promise(ok => server.close(ok));
    }
  });
}

void test('browser: the mutant that lets Legacy place the canvas leaves it on the body', { timeout: 90000 }, async () => {
  const source = readFileSync(join(DASH, 'odin-rbl-stage.mjs'), 'utf8'), anchor = 'Renderer.show = () => {};'; assert.equal(source.split(anchor).length, 2, 'mutation anchor');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.route('http://localhost/**', route => { const { pathname } = new URL(route.request().url()); if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: QUEUE_PAGE }); if (pathname === '/odin-rbl-stage.mjs') return route.fulfill({ contentType: 'text/javascript', body: source.replace(anchor, '') });
      try { if (rblKeyOfPath(pathname) !== null || !TYPES[extname(pathname)]) throw 0; return route.fulfill({ contentType: TYPES[extname(pathname)], body: readFileSync(join(DASH, pathname)) }); } catch { return route.fulfill({ status: 404, body: '' }); } });
    await page.goto('http://localhost/'); const out = await (await page.waitForFunction(() => window.__out?.done && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.stray, 'body');
  } finally { await browser.close(); }
});
