// G8L-211 gacha pool audit, check A (appearance) in a REAL browser. Manual pre-deploy tool, not an automatic test.
// It drives the real dashboard page (real index.html + app.js + ro-asset-resolver.js, state pushed over the fixture
// SSE like scripts/appearance-paperdoll-browser.mjs) and compares "naked" vs "wearing item" pixels of the page's own
// paper doll. Two renderers, picked by --mode:
//   rap1   : integrated build (A0 RAP1 store). Uses the page's #paperdollAppearance controller draw() (same function the
//            game calls), pixel diff on that canvas. Needs --store (output dir of scripts/build-ro-appearance.mjs, i.e. the
//            directory that holds root.*.json) and a repo that contains appearance-paperdoll.mjs.
//   legacy : current production path (showcase manifest + PNG sheets, renderCharacterShowcase DOM layers). Pixel diff on a
//            #paperdollStage element screenshot. PNG sheets are not in Git: --legacy-assets <dir whose ro/client/showcase holds them>.
// Usage: node scripts/audit-gacha-paperdoll-render.mjs --mode rap1|legacy --native <rathena root> --out <dir> [--label P1]
//          [--store <dir>] [--legacy-assets <dir>] [--ids 1,2,3] [--limit N] [--threshold 20] [--sample-unresolved 40]
//          [--wear <wear-json from audit-gacha-wearable.mjs>]
// Playwright: set PLAYWRIGHT_MODULE=<path to playwright package> (not a repo dependency).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { createFixture } from './world-tree-browser-fixture.mjs';
import { buildDashboardAssetVersions } from './gen-dashboard-asset-versions.mjs';
import { getRoAssetPublicSnapshot } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { auditPool, INVISIBLE_IDS, PLAYER_JOBS, summarize } from './audit-gacha-wearable.mjs';

const { values } = parseArgs({ options: {
  mode: { type: 'string' }, native: { type: 'string' }, out: { type: 'string' }, label: { type: 'string', default: 'run' },
  store: { type: 'string' }, 'legacy-assets': { type: 'string' }, ids: { type: 'string' }, limit: { type: 'string' },
  threshold: { type: 'string', default: '20' }, 'sample-unresolved': { type: 'string', default: '40' }, wear: { type: 'string' },
  'robe-jobs': { type: 'string' }, 'probe-only': { type: 'boolean', default: false }, browser: { type: 'string', default: 'msedge' },
} });
assert(['rap1', 'legacy'].includes(values.mode) && values.native && values.out, '--mode rap1|legacy, --native, --out required');
const repo = path.resolve(import.meta.dirname, '..'), out = path.resolve(values.out), threshold = Number(values.threshold);
assert(!/ghost-island-production/i.test(out) && !out.startsWith(repo + path.sep), 'output must be outside the repo');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
fs.mkdirSync(path.join(out, 'shots'), { recursive: true });

const SLOT_FIELD = { Costume_Head_Top: 'headTop', Costume_Head_Mid: 'headMid', Costume_Head_Low: 'headBottom', Costume_Garment: 'robe' };
const NAKED = { job: 0, hair: 2, weapon: 0, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 0, clothesColor: 0, robe: 0, sex: 1, body: 0 };
// Web paper-doll job identities (class ids) for robe checks; one per distinct EAJ job is enough for the job-file lookup but the
// task asks for all 25 identities x 2 sexes, so every key of PLAYER_JOBS is rendered.
// Bard (19) is male-only and Dancer (20) female-only (rAthena pc_mapid2jobid): the other sex is not a reachable identity, so it is not rendered
// and does not count (list from scripts/data/ro-player-job-universe.json when the repo has it; otherwise every job has both sexes).
let UNIVERSE_JOBS = [];
try { UNIVERSE_JOBS = JSON.parse(fs.readFileSync(path.join(repo, 'scripts/data/ro-player-job-universe.json'), 'utf8')).jobs; } catch { /* no job universe in this tree */ }
const sexesOf = (job) => UNIVERSE_JOBS.find((u) => u.id === job)?.sexes ?? ['male', 'female'];
const ROBE_JOBS = values['robe-jobs'] ? values['robe-jobs'].split(',').map(Number) : Object.keys(PLAYER_JOBS).map(Number);

// ---- items to audit --------------------------------------------------------------------------------------------------------
const nativeRoot = path.resolve(values.native);
const audit = await auditPool({ nativeRoot, webRoot: repo });
let rows = audit.rows.filter((r) => !r.invisible && r.view);
if (values.ids) { const want = new Set(values.ids.split(',').map(Number)); rows = rows.filter((r) => want.has(r.id)); }
if (values.limit) rows = rows.slice(0, Number(values.limit));
if (values['probe-only']) rows = []; // legacy only: just the equipment-path probe below
const fieldsFor = (row) => row.locations.map((l) => SLOT_FIELD[l]).filter(Boolean);

// ---- fixture page (same wiring as scripts/appearance-paperdoll-browser.mjs) ---------------------------------------------------
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'gacha-render-audit-'));
const publicRoot = path.join(temporary, 'public');
fs.mkdirSync(publicRoot, { recursive: true });
// showcase-manifest-copy: the page always reads the repo manifest (PNG sheets themselves come from --legacy-assets)
fs.mkdirSync(path.join(publicRoot, "ro/client/showcase"), { recursive: true });
fs.copyFileSync(path.join(repo, "public/ro/client/showcase/manifest.json"), path.join(publicRoot, "ro/client/showcase/manifest.json"));
let rootUrl = null;
if (values.mode === 'rap1') {
  assert(values.store, '--store required for rap1');
  const store = path.resolve(values.store);
  const rootRel = fs.readdirSync(store).find((f) => /^root\.[a-f0-9]{16}\.json(\.br)?$/.test(f))?.replace(/\.br$/, '');
  assert(rootRel, 'no root.*.json in --store');
  fs.cpSync(store, path.join(publicRoot, 'ro/client/appearance'), { recursive: true });
  rootUrl = '/ro/client/appearance/' + rootRel;
}
const legacyRoot = values.mode === 'legacy' ? path.resolve(values['legacy-assets'] ?? path.join(repo, 'public')) : null;
const generated = path.join(temporary, 'candidate');
buildDashboardAssetVersions({ repoRoot: repo, outputDir: generated, appearanceRootUrl: rootUrl ?? undefined });
const index = fs.readFileSync(path.join(generated, 'ops/ro-stack/dashboard/index.html'), 'utf8');
const registry = fs.readFileSync(path.join(repo, 'ops/ro-stack/dashboard/world-tree/registry.generated.mjs'), 'utf8');
const fixture = createFixture({ realPage: { index, registry }, publicRoot });
const original = fixture.server.listeners('request'); fixture.server.removeAllListeners('request');
const assets = getRoAssetPublicSnapshot();
const look = { ...NAKED }, streams = new Set(); let seq = 0, baseState;
const fullFrame = () => {
  const state = structuredClone(baseState); state.character.look = { ...look };
  return { seq: ++seq, epoch: 'gacha-audit', cid: 9, state, f: { job: 0, map: fixture.state.map, rev: fixture.state.rev, own: 'SERVER_AGENT', resident: true } };
};
const pushLook = (next) => {
  Object.assign(look, next); fixture.state.rev++;
  const text = `event: full\ndata: ${JSON.stringify(fullFrame())}\n\n`;
  for (const s of streams) s.write(text);
};
const MIME = { '.png': 'image/png', '.json': 'application/json' };
const pageErrors = [], failedRequests = [], consoleErrors = [];
fixture.server.on('request', async (req, res) => {
  const pathname = new URL(req.url, 'http://fixture.invalid').pathname;
  if (pathname.startsWith('/ro/client/appearance/')) {
    const { serveAppearanceStatic } = await import('../ops/ro-stack/dashboard/appearance-static.mjs');
    if (!await serveAppearanceStatic(pathname, publicRoot, res, req, {})) { res.writeHead(404); res.end(); }
    return;
  }
  if (legacyRoot && pathname.startsWith('/ro/client/showcase/') && pathname !== '/ro/client/showcase/manifest.json') {
    const file = path.join(legacyRoot, pathname.replace(/^\/ro\/client\//, 'ro/client/'));
    const alt = path.join(legacyRoot, pathname.replace(/^\/ro\/client\//, ''));
    const found = [file, alt].find((f) => fs.existsSync(f));
    if (!found) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(found)] ?? 'application/octet-stream' }); res.end(fs.readFileSync(found)); return;
  }
  if (pathname === '/api/ro-assets') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(assets)); return; }
  if (pathname === '/api/state-stream') {
    assert(baseState, 'seed from /api/state first');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    streams.add(res); res.write(`event: full\ndata: ${JSON.stringify(fullFrame())}\n\n`);
    req.on('close', () => streams.delete(res)); return;
  }
  if (pathname === '/api/state' || pathname === '/api/session') {
    const end = res.end.bind(res);
    res.end = (bytes, ...args) => {
      const body = JSON.parse(String(bytes));
      if (body.character) body.character.look = { ...look };
      if (pathname === '/api/state') baseState = structuredClone(body);
      return end(JSON.stringify(body), ...args);
    };
  }
  for (const handler of original) handler(req, res);
});
await new Promise((resolve) => fixture.server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${fixture.server.address().port}`;
await fetch(origin + '/api/state');

const browser = await chromium.launch({ channel: values.browser, headless: true, args: ['--js-flags=--max-old-space-size=2048'] });
const results = [];
let equipmentPath = null;
let crashes = 0;
try {
  // The headless renderer occasionally crashes on a heavy page; the whole page is rebuilt (startPage) and the item retried.
  let context, page;
  async function newPage() {
    await context?.close().catch(() => {});
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    page = await context.newPage(); page.setDefaultTimeout(30000);
    page.on('pageerror', (e) => pageErrors.push(String(e.stack ?? e)));
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
    page.on('requestfailed', (r) => failedRequests.push(r.url()));
  }
  await newPage();
  // The page loads its 8.5 MB showcase manifest once and gives up silently on a transient failure, so legacy mode retries by reload.
  async function openEquipment() {
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.locator("#selectEnter").click();
    await page.locator("#game:not(.hidden)").waitFor();
    const tab = page.locator("#game .tabs > button[data-tab=\"equipment\"]");
    if (!await tab.isVisible()) await page.locator(".nav-more-button").click();
    await tab.click();
    await page.locator("#paperdollStage").waitFor({ state: "visible" });
  }
  async function startPage() {
  for (let attempt = 1; ; attempt += 1) {
    await openEquipment();
    if (values.mode !== "legacy") break;
    const ready = await page.waitForFunction('(() => { try { return Boolean(characterShowcase.manifest && characterShowcase.assetsReady); } catch { return false; } })()', null, { timeout: 25000 }).then(() => true, () => false);
    if (ready) break;
    assert(attempt < 4, "legacy paper doll never loaded its manifest");
  }
  }
  await startPage();

  // ---- renderers -------------------------------------------------------------------------------------------------------------
  const sharp = (await import('sharp')).default;
  async function renderRap1(lookValue, _fields, dir = 0) {
    return page.evaluate(async ([lk, dir]) => {
      const mount = window.RoAppearancePaperdoll, canvas = document.querySelector('#paperdollAppearance');
      if (!mount || canvas.hidden) return { error: 'appearance paperdoll not mounted' };
      await mount.update({ look: lk, dir });
      // update() resolves before any rAF callback runs, so draw() starts its own clock at this tick: deterministic frame 0.
      const t = performance.now(); mount.draw(t); mount.draw(t); // 1st call may resize the canvas (clears it); 2nd paints at the same tick
      const w = canvas.width, h = canvas.height;
      let frames = null; try { frames = JSON.parse(canvas.dataset.appearanceFrames); } catch { /* none */ }
      return { w, h, b64: canvas.toDataURL('image/png').split(',')[1], frames };
    }, [lookValue, dir]);
  }
  const LEGACY_LAYERS = { headTop: ['paperdollHeadFrontLayer', 'paperdollHeadBackLayer'], headMid: ['paperdollHeadMidFrontLayer', 'paperdollHeadMidBackLayer'], headBottom: ['paperdollHeadLowFrontLayer', 'paperdollHeadLowBackLayer'] };
  async function renderLegacy(lookValue, fields = []) {
    pushLook(lookValue);
    const signature = JSON.stringify(lookValue);
    await page.waitForFunction(() => {
      const stage = document.querySelector('#paperdollStage');
      return stage && !stage.classList.contains('showcase-fallback') && getComputedStyle(document.querySelector('#paperdollBodyLayer')).backgroundImage !== 'none';
    }, null, { timeout: 30000 }).catch(() => {});
    // Layers the resolver produced load lazily: wait (bounded) until each worn slot has painted a sheet, so a slow load is not read as 'nothing drawn'.
    for (const f of fields.filter((x) => LEGACY_LAYERS[x])) {
      await page.waitForFunction((ids) => ids.some((id) => document.getElementById(id)?.style.backgroundImage), LEGACY_LAYERS[f], { timeout: 4000 }).catch(() => {});
    }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(40);
    const layers = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#paperdollStage .paperdoll-layer')].map((e) => [e.id, e.style.backgroundImage !== '' && e.style.backgroundImage !== 'none'])));
    const png = await page.locator('#paperdollStage').screenshot();
    return { b64: png.toString('base64'), layers, signature };
  }
  const renderOnce = values.mode === 'rap1' ? renderRap1 : (lk, fields) => renderLegacy(lk, fields);
  // A transient failure to fetch one .rap object (observed: 480362 male priest, 31064 female) leaves a layer unloaded; that is a harness flake,
  // not a data verdict, so the render is repeated (max 3 tries) when a .rap request failed during it. Verdict-relevant failures repeat identically.
  async function render(lk, fields, dir = 0) {
    for (let tries = 1; ; tries += 1) {
      const before = failedRequests.length, result = await renderGuarded(lk, fields, dir);
      if (tries >= 3 || !failedRequests.slice(before).some((u) => /[.]rap([?]|$)/.test(u))) return result;
    }
  }
  async function renderGuarded(lk, fields, dir = 0) {
    for (let attempt = 1; ; attempt += 1) {
      try { return await renderOnce(lk, fields, dir); } catch (error) {
        if (!/crash|closed|disconnected/i.test(String(error)) || attempt >= 3) throw error;
        crashes += 1; await newPage(); await startPage(); await prepareLegacy();
      }
    }
  }
  const decode = async (b64) => {
    const { data, info } = await sharp(Buffer.from(b64, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
  };
  function diffPixels(a, b) {
    if (!a || !b) return -1;
    if (a.w !== b.w || a.h !== b.h) return Math.max(a.w * a.h, b.w * b.h); // canvas/layout resized: counts as different
    let n = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (a.data[i + 3] === 0 && b.data[i + 3] === 0) continue;
      if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2] || a.data[i + 3] !== b.data[i + 3]) n++;
    }
    return n;
  }
  await render({ ...NAKED }); await render({ ...NAKED, sex: 0 }); // warm-up: first draws settle the canvas/layout size
  const nakedCache = new Map();
  async function naked(sex, job, dir = 0) {
    const key = `${sex}:${job}:${dir}`;
    if (!nakedCache.has(key)) {
      const r = await render({ ...NAKED, sex, job }, [], dir);
      nakedCache.set(key, r.error ? { error: r.error } : { ...r, px: await decode(r.b64) });
    }
    return nakedCache.get(key);
  }
  // Legacy resolver probe: which layers does the page's own resolver produce for this look (null layer = nothing drawable).
  async function legacyResolved(lookValue) {
    return page.evaluate((lk) => {
      const r = window.roAssetResolver.resolvePaperDoll({ character: { look: lk, classId: lk.job, sex: lk.sex === 1 ? 'M' : 'F', hair: 1 }, equipment: [] }, window.__auditManifest);
      return Object.fromEntries(['headTop', 'headMid', 'headLow', 'garment'].map((k) => [k, Boolean(r.layers?.[k])]));
    }, lookValue);
  }
  async function prepareLegacy() {
    if (values.mode === 'legacy') await page.evaluate(async () => { window.__auditManifest = await (await fetch('/ro/client/showcase/manifest.json')).json(); });
  }
  await prepareLegacy();

  // ---- per item --------------------------------------------------------------------------------------------------------------
  const sexes = [['male', 1], ['female', 0]];
  let nUnresolved = 0; const sampleCap = Number(values['sample-unresolved']);
  const t0 = Date.now(); let done = 0;
  for (const row of rows) {
    const fields = fieldsFor(row);
    const isRobe = fields.includes('robe');
    const rec = { id: row.id, name: row.name, machines: row.machines, view: row.view, fields, sexes: {}, robe: isRobe ? {} : null };
    const jobs = isRobe ? ROBE_JOBS : [0];
    for (const [sexName, sex] of sexes) for (const job of jobs) {
      if (isRobe && !sexesOf(job).includes(sexName)) continue;
      const wornLook = { ...NAKED, sex, job, ...Object.fromEntries(fields.map((f) => [f, row.view])) };
      let skipRender = false;
      if (values.mode === 'legacy') {
        const res = await legacyResolved(wornLook);
        const slotKeys = fields.map((f) => ({ headTop: 'headTop', headMid: 'headMid', headBottom: 'headLow', robe: 'garment' })[f]);
        if (!slotKeys.some((k) => res[k])) {
          nUnresolved++;
          skipRender = nUnresolved > sampleCap; // keep a bounded sample of unresolved items rendered to prove "nothing is drawn"
          if (skipRender) { rec.sexes[sexName] = { status: 'NO_LAYER', resolver: res, diff: 0 }; continue; }
        }
      }
      // Garments are drawn behind the body on the front-facing directions (original pass 'B'), so a robe counts as drawn when ANY of
      // the 8 directions shows it (rap1 only; dir 0 first, the other 7 only when dir 0 does not already pass).
      const dirs = isRobe && values.mode === 'rap1' ? [0, 1, 2, 3, 4, 5, 6, 7] : [0];
      // A cell that is not drawn is rendered up to 3 times in total: a harness flake (layer object not loaded yet) draws on a retry, a data
      // problem never does. The number of tries is kept on the entry so a retry-pass stays visible.
      let entry;
      for (let attempt = 1; ; attempt += 1) {
      let base, worn, px, diff, dirUsed = 0;
      for (const dir of dirs) {
        base = await naked(sex, job, dir); worn = await render(wornLook, fields, dir); dirUsed = dir;
        if (worn.error || base.error) break;
        px = await decode(worn.b64); diff = diffPixels(base.px, px);
        if (diff > threshold) break;
      }
      if (worn.error || base.error) entry = { status: 'RENDER_ERROR', error: worn.error ?? base.error, diff: -1 };
      else {
        const roleFrames = values.mode === 'rap1' ? fields.map((f) => worn.frames?.[f]).filter((v) => Number.isInteger(v) && v >= 0).length : null;
        const drawn = values.mode === 'rap1' ? roleFrames > 0 : null;
        // legacy: the pixel diff only counts when the worn slot's own layer actually painted a sheet (rules out timing noise elsewhere on the doll)
        const paintedLegacy = values.mode === 'legacy' ? !fields.includes('robe') && fields.filter((x) => LEGACY_LAYERS[x]).some((x) => LEGACY_LAYERS[x].some((id) => worn.layers?.[id])) : null;
        entry = { status: diff > threshold && (drawn ?? paintedLegacy ?? true) ? 'DRAWN' : 'NOT_DRAWN', diff, frames: worn.frames ?? null, layers: worn.layers ?? null };
        if (isRobe) entry.dir = dirUsed;
        if (attempt > 1) entry.tries = attempt;
        const keep = !isRobe || job === 0;
        if (keep || entry.status !== 'DRAWN') {
          const file = path.join('shots', `${row.id}-${sexName}${isRobe ? `-j${job}` : ''}.png`);
          fs.writeFileSync(path.join(out, file), Buffer.from(worn.b64, 'base64'));
          entry.shot = file;
        }
      }
      if (entry.status === 'DRAWN' || entry.status === 'RENDER_ERROR' || attempt >= 3) break;
      }
      if (isRobe) rec.robe[`${sexName}:${job}`] = entry; else rec.sexes[sexName] = entry;
    }
    if (isRobe) {
      for (const [sexName] of sexes) {
        const reachable = ROBE_JOBS.filter((j) => sexesOf(j).includes(sexName));
        const per = reachable.map((j) => rec.robe[`${sexName}:${j}`]);
        const bad = reachable.filter((j, i) => per[i]?.status !== 'DRAWN');
        rec.sexes[sexName] = { status: bad.length ? 'NOT_DRAWN' : 'DRAWN', diff: per[0]?.diff ?? -1, failedJobs: bad, shot: rec.robe[`${sexName}:0`]?.shot ?? null };
      }
    }
    results.push(rec); done++;
    if (done % 100 === 0) console.log(`${done}/${rows.length} ${Math.round((Date.now() - t0) / 1000)}s`);
  }
  if (values.mode === 'legacy' && (!values.ids || values['probe-only'])) {
    // Production today (Native main does not push character.look yet): the page falls back to the equipment-list path of
    // resolvePaperDoll. Probe the page's own resolver with each pool item as worn equipment and count non-null layers.
    const MASK = { Costume_Head_Top: 1024, Costume_Head_Mid: 2048, Costume_Head_Low: 4096, Costume_Garment: 8192 };
    const SLOT = { Costume_Head_Top: 'costumeHeadTop', Costume_Head_Mid: 'costumeHeadMid', Costume_Head_Low: 'costumeHeadLow', Costume_Garment: 'costumeGarment' };
    const probe = audit.rows.filter((r) => !r.invisible).map((r) => ({ id: r.id, view: r.view, locs: r.locations.filter((l) => MASK[l]).map((l) => ({ mask: MASK[l], slot: SLOT[l] })) }));
    equipmentPath = await page.evaluate((items) => {
      let withLayer = 0; const ids = [];
      for (const it of items) {
        const equipment = it.locs.map((l) => ({ itemId: it.id, viewId: it.view, equipMask: l.mask, slot: l.slot }));
        const res = window.roAssetResolver.resolvePaperDoll({ character: { classId: 0, sex: 'M', hair: 1 }, equipment }, window.__auditManifest);
        if (['head', 'headTop', 'headMid', 'headLow', 'garment', 'costume'].some((k) => Boolean(res.layers?.[k]) && k !== 'head')) { withLayer++; ids.push(it.id); }
      }
      // positive control: an ordinary Head_Top item (2213, view 2) must resolve a layer, otherwise the probe itself is broken
      const control = window.roAssetResolver.resolvePaperDoll({ character: { classId: 0, sex: 'M', hair: 1 }, equipment: [{ itemId: 2213, viewId: 2, equipMask: 256, slot: 'headTop' }] }, window.__auditManifest);
      return { probed: items.length, itemsWithAnyHeadOrGarmentLayer: withLayer, ids: ids.slice(0, 50), controlOrdinaryHeadTopResolves: Boolean(control.layers?.headTop) };
    }, probe);
  }
  await context.close();
} finally {
  await browser.close();
  for (const s of streams) s.end();
  await new Promise((resolve) => fixture.server.close(resolve));
  fs.rmSync(temporary, { recursive: true, force: true });
}

// Costumes with View=0 have no appearance number at all (effect-only items): they are never rendered above, but they must not vanish from
// the verdict - record them as NO_VIEW (counted as not drawn). The 6 intentionally invisible costumes stay out (user rule).
if (!values.ids && !values.limit && !values['probe-only']) {
  for (const r of audit.rows.filter((x) => !x.invisible && !x.view)) {
    results.push({ id: r.id, name: r.name, machines: r.machines, view: 0, fields: fieldsFor(r), sexes: { male: { status: 'NO_VIEW', diff: 0 }, female: { status: 'NO_VIEW', diff: 0 } }, robe: null });
  }
}

const summary = {
  equipmentPath, mode: values.mode, label: values.label, repoHead: null, poolVersion: audit.poolVersion, audited: results.length,
  drawnBothSexes: results.filter((r) => r.sexes.male?.status === 'DRAWN' && r.sexes.female?.status === 'DRAWN').length,
  notDrawn: results.filter((r) => !(r.sexes.male?.status === 'DRAWN' && r.sexes.female?.status === 'DRAWN')).length,
  rendererCrashesRecovered: crashes, pageErrors, consoleErrors: [...new Set(consoleErrors)].slice(0, 20), failedRequests: [...new Set(failedRequests)].slice(0, 20), failedRequestCount: failedRequests.length, threshold, invisibleExcluded: INVISIBLE_IDS,
  wearSummary: summarize(audit),
};
fs.writeFileSync(path.join(out, `render-${values.label}.json`), JSON.stringify({ summary, results }, null, 1));
console.log(JSON.stringify(summary));
