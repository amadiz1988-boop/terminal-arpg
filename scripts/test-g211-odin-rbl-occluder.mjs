// G8L-211 R3: while Legacy is the eye's scene, GraphicsSettings.occluderFade is 'dither' (Preferences/Graphics.js:83, Renderer/Map/OccluderFade.js:98-107);
// closing the eye gives back whatever it was (here 'alpha', a player's own pick), and nothing is written to storage.
// Real Chromium, the vendored Legacy modules, sample sprites (the map never arrives, as in test-g211-odin-rbl-overlay). The fix has a mutant.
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


const PAGE = `<!doctype html><meta charset="utf-8"><body><div id="win"></div><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: G } = await import(V + 'Preferences/Graphics.js');
  const { default: OccluderFade } = await import(V + 'Renderer/Map/OccluderFade.js');
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  const stored = () => JSON.stringify(Object.entries(localStorage));
  G.occluderFade = 'alpha'; // the players own pick, before the eye
  const before = stored();
  const stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }) });
  document.getElementById('win').append(stage.canvas);
  stage.size(760, 420, 1, 560, 110);
  const feed = stage.open();
  out.idle = G.occluderFade;
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  out.active = stage.active();
  out.during = { mode: G.occluderFade, on: OccluderFade.isActive(), alpha: OccluderFade.useAlpha() };
  feed.close();
  out.after = { mode: G.occluderFade, active: stage.active() };
  out.storageUntouched = stored() === before;
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

function check(out, errors) {
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.equal(out.idle, 'alpha', 'before a covered base the setting is the players own');
  assert.equal(out.active, true);
  assert.deepEqual(out.during, { mode: 'dither', on: true, alpha: false }, 'Legacy is the scene: dither through');
  assert.equal(out.after.active, false);
  assert.equal(out.after.mode, 'alpha', 'closing the eye gives the players setting back');
  assert.equal(out.storageUntouched, true, 'nothing saved');
}

const MUTANTS = { noDither: ["    GraphicsSettings.occluderFade = 'dither';", '', check], noRestore: ['{ GraphicsSettings.occluderFade = occluderWas; occluderWas = null; }', '{ occluderWas = null; }', check] };

async function runScenario(browser, server, mutant) {
  const page = await browser.newPage();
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

void test('browser: Legacy as the eye scene sets occluderFade to dither and the close gives the players setting back; each fix has a mutant', { timeout: 600000 }, async () => {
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
      const real = await runScenario(browser, server, null);
      check(real.out, real.errors);
      for (const [mutant, [, , fn]] of Object.entries(MUTANTS)) {
        const run = await runScenario(browser, server, mutant);
        assert.throws(() => fn(run.out, run.errors), `mutant ${mutant} must fail`);
      }
    } finally {
      await browser.close();
      for (const res of hung) res.destroy();
      await new Promise(ok => server.close(ok));
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
