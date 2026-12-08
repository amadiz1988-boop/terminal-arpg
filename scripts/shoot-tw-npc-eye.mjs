// G8L-211 TW NPC looks: acceptance pictures and a short video of the TalesWeaver NPC looks (docs/project-control/odin-rbl-tw-npc.json) in the eye's
// Legacy scene, beside an original Kafra (117 4_F_KAFRA1) and a novice hero for height. Manual tool, not an automatic test (needs the client).
// Files come straight from the client roots through the generator's own manifest (Taiwan, Korean, TW rows; scripts/lib/odin-rbl-assets.mjs
// clientFile), so no rbl obj tree is needed. Same page as scripts/shoot-hatfx-eye.mjs.
// Usage: RO_CLIENT_FULL=<client> node scripts/shoot-tw-npc-eye.mjs --out <dir>
// Shots: dir-0..7 (every NPC turned to that direction; 0 south, clockwise: EntityRender.js:796-800), walk-* while each TW NPC walks (mv events,
// Legacy's NOTIFY_MOVE -> WALK action 1, EntityAction.js:245-250); video.webm is the whole run.
// --chatter (R4): the TW NPCs stand as a group by the hero for 60 s; chat-* is each time a Legacy emotion (odin-tw-chatter.mjs) shows on a head.
// --placement <placement.json> --spots name:x,y;... (R5): the real g8l_hub (splendide by scope mapAlias, resnametable style: MapLoader.js:292-296)
//   with the hero on each spot and every placed TW NPC within AREA_SIZE 14 (clif area, what Native's sight sends) fed as the server's 'in' entry
//   (rAthena facing; Legacy turns it, PacketStructure.js:309). place-<name> is each spot after the map and the looks settle.
import { mkdirSync, readFileSync, writeFileSync, readdirSync, renameSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { RECORD_PATH, clientFile, readClientManifest } from './lib/odin-rbl-assets.mjs';
import { addKoreanRows } from './lib/odin-rbl-kr.mjs';
import { addTwRows, readTwNpcs } from './lib/odin-rbl-tw.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, chatter: { type: 'boolean' }, placement: { type: 'string' }, spots: { type: 'string' } } });
if (!values.out) throw new Error('--out required');
const clientRoot = process.env.RO_CLIENT_FULL;
if (!clientRoot) throw new Error('RO_CLIENT_FULL is required');
const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
mkdirSync(values.out, { recursive: true });
const manifest = readClientManifest(clientRoot);
addKoreanRows(manifest, clientRoot);
addTwRows(manifest, clientRoot);
const npc = readTwNpcs(repo);
const record = JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'));
const scope = { scope: record.scope, tables: { ...record.paperdoll?.tables, npc } };

const PLACE = values.placement ? JSON.parse(readFileSync(values.placement, 'utf8')).rows.map(r => ({ id: r.id, x: r.x, y: r.y, dir: (4 - r.dir + 8) % 8 })) : null;
const SPOTS = (values.spots ?? '').split(';').filter(Boolean).map(s => { const [name, xy] = s.split(':'); const [x, y] = xy.split(',').map(Number); return { name, x, y }; });
const BOX = PLACE ? { w: 393, h: 805, cx: 196, cy: 470 } : { w: 720, h: 420, cx: 360, cy: 300 };
// x along the row: Kafra, then the TW looks, the hero in the middle; NPC GIDs 600+.
const ROW = [{ cls: 117, nm: 'Kafra(RO)' }, ...Object.entries(npc).map(([id, name]) => ({ cls: Number(id), nm: name }))];
const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><div id="win" style="position:relative;width:${BOX.w}px;height:${BOX.h}px"></div><script type="module">
const out = window.__out = { done: false, shots: {} };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const scope = ${JSON.stringify(scope)};
  const B = ${JSON.stringify(BOX)}, ROW = ${JSON.stringify(ROW)}, CHATTER = ${Boolean(values.chatter)}, PLACE = ${JSON.stringify(PLACE)}, SPOTS = ${JSON.stringify(SPOTS)};
  const mapAlias = PLACE && Object.fromEntries(['rsw', 'gnd', 'gat'].map(x => ['g8l_hub.' + x, 'splendide.' + x]));
  const stage = createRblStage({ scope: scope.scope, mapAlias, tables: scope.tables, selfLook: () => ({ sex: 1, hair: 2 }) });
  const canvas = stage.canvas;
  Object.assign(canvas.style, { position: 'absolute', left: '0px', top: '0px', width: B.w + 'px', height: B.h + 'px' });
  document.getElementById('win').append(canvas);
  stage.size(B.w, B.h, 1, B.cx, B.cy);
  const feed = stage.open();
  if (PLACE) {
    const wait = async (ok, ms) => { const end = performance.now() + ms; while (!ok() && performance.now() < end) await new Promise(r => setTimeout(r, 100)); return ok(); };
    out.spots = [];
    for (const spot of SPOTS) {
      feed.feed(undefined, { k: 'base', map: 'g8l_hub', self: { id: 10, kd: 'pc', cls: 0, x: spot.x, y: spot.y, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] } });
      const loaded = await wait(() => stage.active() && !stage.diagnostics().failure && EntityManager.get(10), 240000);
      const near = PLACE.filter(r => Math.abs(r.x - spot.x) <= 14 && Math.abs(r.y - spot.y) <= 14);
      near.forEach(r => feed.feed({ e: 'in', at: Date.now(), id: 500000 + r.id, kd: 'npc', cls: r.id, x: r.x, y: r.y, dir: r.dir, st: 0, spd: 200, opt: 0, lv: 0, src: 'sight' }));
      await new Promise(r => setTimeout(r, 30000)); // big TW sprites (up to 7 MB) load through swiftshader
      out.spots.push({ ...spot, loaded: Boolean(loaded), sent: near.length, drawn: near.filter(r => EntityManager.get(500000 + r.id)).length, diag: stage.diagnostics().failure });
      out.shots['place-' + spot.name] = out.spots.at(-1);
      window.__shot = 'place-' + spot.name; await new Promise(ok => { const t = setInterval(() => { if (!window.__shot) { clearInterval(t); ok(); } }, 20); });
    }
    throw 'placed';
  }
  const X0 = 170, Y0 = 370;
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: X0, y: Y0 + 3, dir: 0, st: 0, spd: 150, opt: 0, lv: 9,
    look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] } });
  MapRenderer.onLoad();
  const gl = Renderer.getContext();
  SpriteRenderer.init(gl);
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  const frame = () => {
    Renderer.tick = Date.now();
    Camera.update(Renderer.tick);
    gl.clearColor(0.18, 0.2, 0.22, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, true);
  };
  const run = async ms => { const end = performance.now() + ms; while (performance.now() < end) { await new Promise(requestAnimationFrame); frame(); } };
  const picture = async name => { out.shots[name] = ROW.map((r, i) => { const e = EntityManager.get(600 + i); return e && { cls: r.cls, dir: e.direction, action: e.action, x: e.position[0], y: e.position[1] }; }); window.__shot = name; await new Promise(ok => { const t = setInterval(() => { if (!window.__shot) { clearInterval(t); ok(); } }, 20); }); };
  const xs = ROW.map((_, i) => X0 - 6 + i * 3);
  ROW.forEach((r, i) => feed.feed({ e: 'in', at: Date.now(), id: 600 + i, kd: 'npc', cls: r.cls, x: xs[i], y: Y0, dir: 0, st: 0, spd: 200, opt: 0, lv: 0, nm: r.nm, src: 'sight' }));
  await run(3000);
  if (CHATTER) {
    // A group: the TW looks within 4 cells of each other, turned to each other (EntityRender.js:796-800, 0 south clockwise); the Kafra beside them is not TW.
    const spot = [[X0 - 7, Y0, 2], [X0 - 1, Y0 + 1, 6], [X0 + 1, Y0 - 1, 0], [X0 - 1, Y0 - 2, 4]];
    ROW.forEach((_, i) => { const e = EntityManager.get(600 + i); e.position[0] = spot[i][0]; e.position[1] = spot[i][1]; e.direction = spot[i][2]; });
    out.chatter = { starts: ROW.map((_, i) => EntityManager.get(600 + i).animation.tick), shows: [], most: 0 };
    const up = new Map();
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      await run(200);
      let now = 0;
      for (let i = 0; i < ROW.length; i++) {
        const on = EntityManager.get(600 + i).attachments.list.some(a => a.file === 'emotion');
        now += on;
        if (on && !up.get(i)) out.chatter.shows.push({ ms: Date.now() - t0, cls: ROW[i].cls, frame: EntityManager.get(600 + i).attachments.list.find(a => a.file === 'emotion').frame });
        up.set(i, on);
      }
      out.chatter.most = Math.max(out.chatter.most, now);
      if (now && out.chatter.shows.length <= 4 && !out.shots['chat-' + out.chatter.shows.length]) await picture('chat-' + out.chatter.shows.length);
    }
  }
  if (!CHATTER) {
  // Turning: what Legacy's CHANGE_DIRECTION handler sets (Engine/MapEngine/Entity.js onEntityDirectionChange: entity.direction).
  for (let d = 0; d < 8; d++) {
    ROW.forEach((_, i) => { const e = EntityManager.get(600 + i); if (e) e.direction = d; });
    await run(900);
    await picture('dir-' + d);
  }
  // Walking: each NPC walks 4 cells south and back through Legacy's own walk (WALK action 1, EntityAction.js:245-250). The map is held back
  // (no cells for the path search a mv event's NOTIFY_MOVE runs), so the straight route Legacy takes without cells, as the guardian's follow does
  // (odin-rbl-stage.mjs follow -> Entity.walkToNonWalkableGround).
  const walk = async (dy, tag) => {
    ROW.forEach((_, i) => { const e = EntityManager.get(600 + i); e.walk.speed = 200; e.walkToNonWalkableGround(xs[i], Y0 + (dy > 0 ? 0 : -4), xs[i], Y0 + (dy > 0 ? -4 : 0), 0, false, false, Date.now()); });
    await run(500); await picture('walk-' + tag + '-a');
    await run(450); await picture('walk-' + tag + '-b');
    await run(1600);
  };
  await walk(1, 'south');
  await walk(-1, 'north');
  await run(800);
  await picture('idle-after-walk');
  }
  feed.close();
} catch (error) { if (error !== 'placed') out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
const hung = [], served = new Map();
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
  if (url.pathname.startsWith('/ro/client/rbl/')) {
    const key = rblKeyOfPath(url.pathname);
    if (!PLACE && /^data\/(prt_fild08)\./.test(key ?? '')) { hung.push(res); return; } // no map: the row on a plain ground (as shoot-hatfx-eye)
    const row = key && manifest.rows.get(key);
    served.set(key, row ? row.source : 404);
    if (!row) { res.writeHead(404); res.end(); return; }
    let body; try { body = readFileSync(clientFile(clientRoot, row)); } catch { served.set(key, 404); res.writeHead(404); res.end(); return; } // a loose row (BGM) the eye can skip
    res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(body); return;
  }
  const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
  if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
  try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const videoDir = join(values.out, 'video-tmp');
try {
  const context = await browser.newContext({ viewport: { width: BOX.w, height: BOX.h }, recordVideo: { dir: videoDir, size: { width: BOX.w, height: BOX.h } } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const taken = [];
  while (true) {
    const state = await (await page.waitForFunction(() => window.__shot || (window.__out?.done && 'done'), null, { timeout: 180000 })).jsonValue();
    if (state === 'done') break;
    const file = join(values.out, `eye-${state}.png`);
    writeFileSync(file, await page.screenshot({ clip: { x: 0, y: 0, width: BOX.w, height: BOX.h } }));
    taken.push(file);
    await page.evaluate(() => { window.__shot = null; });
  }
  const out = await page.evaluate(() => window.__out);
  await context.close();
  for (const f of readdirSync(videoDir)) renameSync(join(videoDir, f), join(values.out, 'video.webm'));
  if (out.error) throw new Error(out.error);
  const tw = [...served].filter(([key]) => /tw_/.test(key));
  console.log(JSON.stringify({ taken: taken.length, errors, twFiles: tw, chatter: out.chatter, missing: [...served].filter(([, v]) => v === 404).map(([k]) => k), shots: out.shots }, null, 1));
} finally { for (const res of hung) res.destroy(); await browser.close(); await new Promise(ok => server.close(ok)); }
