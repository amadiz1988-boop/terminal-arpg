// G8L-211 plan B (B2): which client files Legacy reads for the eye's scope — asked of Legacy itself, not re-derived from its tables.
// Usage (local, needs the unpacked client and Playwright's Chromium):
//   RO_CLIENT_FULL=<ro-client-full> node scripts/trace-odin-rbl-assets.mjs [--write] [--shots <dir>]
// It serves the dashboard's own stage (odin-rbl-stage.mjs + vendor/rbl) and the whole client by Legacy's names (no model, 11/04), plays the
// scope through the stage — per job: enter the map, each monster appears, is hit (normal, critical, miss), hits back and dies — and lists
// every file Legacy fetched. --write stores that list as the selection (SELECTION_PATH); scripts/generate-odin-rbl-assets.mjs makes the tree.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { SCOPE, SELECTION_PATH, clientFile, readClientManifest } from './lib/odin-rbl-assets.mjs';

const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html' };

// The scenario: sight frames as Native sends them (docs/g211/sight-contract.md §6.2), through the stage's feed (odin-sight-link does the same).
export const PAGE = scope => `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><div id="slot"></div><script type="module">
const out = window.__trace = { done: false, steps: [], errors: [] };
try {
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const V = '/vendor/rbl/'; // Legacy's vendored modules (browser)
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const scope = ${JSON.stringify(scope)};
  const look = { sex: scope.sexes[0], hair: scope.hairs[0] };
  const stage = createRblStage({ scope, selfLook: () => look });
  document.getElementById('slot').append(stage.canvas);
  stage.size(640, 480, 1);
  const feed = stage.open();
  const wait = async (ok, ms) => { const end = performance.now() + ms; while (!ok()) { if (performance.now() > end) throw new Error('timeout'); await new Promise(r => setTimeout(r, 50)); } };
  const pause = ms => new Promise(r => setTimeout(r, ms));
  // A picture for the report: the page waits until the tool has taken it (no timing guess).
  const snap = async name => { window.__snap = name; await wait(() => window.__snapped === name, 30000); };
  const SELF = 150001;
  const now = () => Date.now();
  for (const job of scope.jobs) for (const sex of scope.sexes) for (const map of scope.maps) {
    look.sex = sex; look.hair = scope.hairs[0];
    feed.feed(undefined, { k: 'base', map, self: { id: SELF, kd: 'pc', cls: job, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 10 } });
    await wait(() => !MapRenderer.loading && EntityManager.get(SELF), 30000);
    out.steps.push('map ' + map + ' job ' + job + ' sex ' + sex);
    // Every hair the scope allows, as Legacy names it for this sex (Entity.set head -> DB.getHeadPath): what a look change asks for.
    for (const hair of scope.hairs) { Session.Entity.set({ head: hair }); await pause(60); }
    Session.Entity.set({ head: look.hair });
    if (sex !== scope.sexes.at(-1)) continue; // the fight is the same for either sex
    let id = 110000001;
    for (const mob of scope.mobs) {
      const gid = id++;
      feed.feed({ e: 'in', at: now(), id: gid, kd: 'mob', cls: mob, x: 172, y: 371, dir: 4, st: 0, spd: 200, opt: 0, lv: 10, src: 'sight' });
      await pause(400);
      for (const [dmg, ty] of [[27, 0], [90, 10], [0, 0]]) {
        feed.feed({ e: 'act', at: now(), s: SELF, t: gid, amo: 400, dmo: 300, dmg, dmg2: 0, div: 1, ty });
        if (mob === scope.mobs[0]) { await pause(350); await snap('hit-' + dmg + '-' + ty); }
        await pause(700);
      }
      feed.feed({ e: 'act', at: now(), s: gid, t: SELF, amo: 600, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty: 0 });
      await pause(1200);
      feed.feed({ e: 'out', at: now(), id: gid, why: 1 });
      await pause(1500);
      out.steps.push('mob ' + mob);
    }
  }
  out.frame = stage.diagnostics();
  feed.close();
  out.closed = stage.diagnostics();
} catch (error) { out.errors.push(String(error?.stack ?? error)); }
out.done = true;
</script>`;

export async function trace({ clientRoot, scope = SCOPE, shots = null }) {
  const manifest = readClientManifest(clientRoot);
  const requested = new Set(), missing = new Set(), models = new Set();
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': TYPES['.html'] }); res.end(PAGE(scope)); return; }
    const key = rblKeyOfPath(url.pathname);
    if (key !== null) {
      // 11/04: the eye draws no model; Legacy skips a model it cannot fetch.
      if (key.startsWith('data/model/')) { models.add(key); res.writeHead(404); res.end(); return; }
      const row = manifest.rows.get(key);
      if (!row) { missing.add(key); res.writeHead(404); res.end(); return; }
      requested.add(key);
      res.writeHead(200, { 'content-type': key.endsWith('.wav') ? 'audio/wav' : 'application/octet-stream' });
      res.end(readFileSync(clientFile(clientRoot, row)));
      return;
    }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)] || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] });
    res.end(readFileSync(file));
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    let state = null;
    while (state !== 'done') {
      state = await (await page.waitForFunction(() => (window.__trace?.done ? 'done' : window.__snap && window.__snap !== window.__snapped ? window.__snap : null),
        null, { timeout: 600000, polling: 100 })).jsonValue();
      if (state === 'done') break;
      if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `trace-${state}.png`) }); }
      await page.evaluate(name => { window.__snapped = name; }, state);
    }
    const out = await page.evaluate(() => window.__trace);
    if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, 'trace-last.png') }); }
    return { out, errors, requested: [...requested].sort(), missing: [...missing].sort(), models: models.size, manifest };
  } finally {
    await browser.close();
    await new Promise(ok => server.close(ok));
  }
}

async function main() {
  const clientRoot = process.env.RO_CLIENT_FULL;
  if (!clientRoot) throw new Error('RO_CLIENT_FULL is required (the unpacked client with MANIFEST.csv)');
  const shotsAt = process.argv.indexOf('--shots');
  const result = await trace({ clientRoot, shots: shotsAt > 0 ? process.argv[shotsAt + 1] : null });
  const { out, errors, requested, missing, models, manifest } = result;
  console.log(JSON.stringify({ steps: out.steps, errors: [...out.errors, ...errors], requested: requested.length, missing, modelsSkipped: models, frame: out.frame, closed: out.closed }, null, 1));
  if (out.errors.length || errors.length) { process.exitCode = 1; return; }
  if (process.argv.includes('--write')) {
    const selection = { scope: SCOPE, traced: { legacy: 'roBrowserLegacy 00018f7 (vendor/rbl)', manifestSha256: manifest.sha256, tool: 'scripts/trace-odin-rbl-assets.mjs' }, requested };
    writeFileSync(join(repo, SELECTION_PATH), `${JSON.stringify(selection, null, 1)}\n`);
    console.log(`wrote ${SELECTION_PATH}: ${requested.length} names`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
