// G8L-211 A4: acceptance pictures of hat effects in the eye's Legacy scene, before and after (the real rbl tree under public/ro/client/rbl).
// Manual tool, not an automatic test (needs the client payload, which CI does not have).
// Usage: node scripts/shoot-hatfx-eye.mjs --out <dir> [--ids 14,81] [--public <public root, default repo/public>]
// Per id: the hero alone ("before"), then Legacy's own packet handler (a simulated sight event `hat` -> ROUTES.hat -> Entity.js onHatEffects, ZC.HAT_EFFECT 0x0A3B) with that id, then the picture ("after").
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' }, ids: { type: 'string', default: '14,81' }, public: { type: 'string' } } });
if (!values.out) throw new Error('--out required');
const repo = join(import.meta.dirname, '..');
const DASH = join(repo, 'ops/ro-stack/dashboard');
const publicRoot = values.public ?? join(repo, 'public');
const ids = values.ids.split(',').map(Number);
mkdirSync(values.out, { recursive: true });

const BOX = { w: 480, h: 480, cx: 240, cy: 330 };
const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><div id="win" style="position:relative;width:${BOX.w}px;height:${BOX.h}px"></div><script type="module">
const out = window.__out = { done: false, shots: {} };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: EntityManager } = await import(V + 'Renderer/EntityManager.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: SpriteRenderer } = await import(V + 'Renderer/SpriteRenderer.js');
  const { hooks } = await import(V + '__stubs__/Network/NetworkManager.js');
  const { default: PACKET } = await import(V + '__stubs__/Network/PacketStructure.js');
  const scope = await (await fetch('/ro/client/rbl/scope.json')).json();
  const B = ${JSON.stringify(BOX)};
  const stage = createRblStage({ scope: scope.scope, tables: scope.tables, selfLook: () => ({ sex: 1, hair: 2 }) });
  const canvas = stage.canvas;
  Object.assign(canvas.style, { position: 'absolute', left: '0px', top: '0px', width: B.w + 'px', height: B.h + 'px' });
  document.getElementById('win').append(canvas);
  stage.size(B.w, B.h, 1, B.cx, B.cy);
  const feed = stage.open();
  feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x: 170, y: 370, dir: 0, st: 0, spd: 150, opt: 0, lv: 9,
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
  const hero = Session.Entity;
  const picture = async name => { await run(name.startsWith('after') ? 5000 : 1800); out.shots[name] = { hero: [hero.position?.[0], hero.position?.[1], !!EntityManager.get(10), hero.objecttype], attachments: hero.attachments.list.map(a => ({ uid: a.uid, ready: !!a.strEffect })) }; window.__shot = name; await new Promise(ok => { const t = setInterval(() => { if (!window.__shot) { clearInterval(t); ok(); } }, 20); }); };
  await run(2500);
  for (const id of ${JSON.stringify(ids)}) {
    await picture('before-' + id);
    feed.feed({ e: 'hat', at: Date.now(), id: 10, on: 1, ids: [id] }); // the sight event Native sends (clif_sight.inc hat), through ROUTES.hat
    await run(300);
    await picture('after-' + id);
    feed.feed({ e: 'hat', at: Date.now(), id: 10, on: 0, ids: [id] });
  }
  feed.close();
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script>`;

const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript' };
const hung = [];
const serveRbl = createRblClientStatic({ publicRoot });
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
  if (url.pathname === '/ro/client/rbl/scope.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(readFileSync(join(publicRoot, 'ro/client/rbl/scope.json'))); return; }
  if (/^data\/(prt_fild08)\./.test(rblKeyOfPath(url.pathname) ?? '')) { hung.push(res); return; } // the map never arrives (as test-g211-odin-rbl-overlay): the hero on a plain ground
  const ours = await serveRbl(url.pathname, res, req, {});
  if (ours === false) { res.writeHead(404); res.end(); return; }
  if (ours) return;
  const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
  if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
  try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: BOX.w, height: BOX.h } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (process.env.SHOOT_DEBUG) page.on('response', r => /effect/i.test(r.url()) && console.log('res', r.status(), decodeURIComponent(r.url()).slice(-70)));
  if (process.env.SHOOT_DEBUG) page.on('console', m => console.log('console:', m.text().slice(0, 200)));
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
  if (out.error) throw new Error(out.error);
  console.log(JSON.stringify({ taken, errors, shots: out.shots }, null, 1));
} finally { for (const res of hung) res.destroy(); await browser.close(); await new Promise(ok => server.close(ok)); }
