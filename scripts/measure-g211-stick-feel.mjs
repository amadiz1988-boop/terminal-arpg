// G8L-211 stick feel, the before/after table of REPORT.md (not a gate): human thumb tracks (scripts/lib/stick-thumb-model.mjs, or a phone's
// ?stickdbg=1 export) on the stick, end to end in real Chromium on the real sources - the stick (odin-explore.mjs), the sight lane
// (rift-viewer/rift-core.js), the Legacy stage with the vendored Entity / EntityWalk / PathFinding on a flat GAT - on Playwright's manual clock.
// Only the far side is stood in for, as scripts/test-g211-odin-explore-latency.mjs does (its Native model, from the sources: explore_step
// re-walks the 3-cell leg every 100 ms, rAthena re-paths at the next cell and pushes each path as sight mv, sight flushes every 100 ms), plus
// the network of this measure: each POST's uplink is RTT/2 +-jitter/2 (POSTs may overtake, Native drops an n not above the last one, move
// direct), each sight frame's downlink RTT/2 +-jitter/2 but in order (one SSE stream). No proxy and no real server is touched.
// Usage: node scripts/measure-g211-stick-feel.mjs [--src <git rev for odin-explore.mjs, default: the working file>] [--out rows.jsonl: one row per
// trial as it ends; rows already there are skipped, so a cut run goes on from where it stopped]
//        [--replay stickdbg.json] [--rtt 100,150,200] [--jitter 30] [--radii 12,22,34]
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { INTENTS, MODELS, RADII, recordedTrack, thumbTrack } from './lib/stick-thumb-model.mjs';

const { values: opt } = parseArgs({ options: { src: { type: 'string' }, out: { type: 'string' }, replay: { type: 'string' }, rtt: { type: 'string', default: '100,150,200' },
  jitter: { type: 'string', default: '30' }, radii: { type: 'string', default: RADII.join(',') }, intents: { type: 'string', default: Object.keys(INTENTS).join(',') },
  models: { type: 'string', default: MODELS.join(',') } } });
const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const explore = opt.src ? execFileSync('git', ['show', `${opt.src}:ops/ro-stack/dashboard/odin-explore.mjs`], { cwd: join(DASH, '../../..') }) : null;
const HOLD_MS = 3000;

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"><body><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open">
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
  const stage = createRblStage({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  document.getElementById('slot').append(stage.canvas);
  stage.size(320, 240, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  window.run = ({ rtt, jitter, seed }) => {
    let a = seed >>> 0; const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const leg = () => Math.max(1, Math.round(rtt / 2 + (rnd() - 0.5) * jitter));
    const head = { v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a' }, ID = 10, X0 = 170, Y0 = 370;
    const tl = createTimeline({ delayMs: 300 }), feed = stage.open();
    tl.listen((event, frame) => feed.feed(event, frame));
    let ss = 0, buffer = [], lastN = 0, downAt = 0;
    tl.ingest({ ...head, k: 'base', ss: 0, ts: Date.now(), map: 'prt_fild08', self: { e: 'in', at: Date.now(), id: ID, kd: 'pc', cls: 0, x: X0, y: Y0, dir: 0, st: 0,
      spd: 150, opt: 0, lv: 9, nm: 'n', src: 'sight' }, why: 'OPEN' }, Date.now());
    const DX = [0, -1, -1, -1, 0, 1, 1, 1], DY = [1, 1, 0, -1, -1, -1, 0, 1];
    const native = { x: X0, y: Y0, dir: -1, walking: false, tx: 0, ty: 0, pending: null, step: null, beat: null, until: 0, cmds: [] };
    const emit = event => buffer.push({ ...event, at: Date.now() });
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
    const beat = () => { native.beat = null; if (native.dir < 0) return; if (Date.now() > native.until) { halt(); return; } walkto(native.x + DX[native.dir] * 3, native.y + DY[native.dir] * 3); native.beat = setTimeout(beat, 100); };
    const halt = () => {
      native.dir = -1; clearTimeout(native.beat); native.beat = null;
      if (native.walking) { clearTimeout(native.step); native.walking = false; native.pending = null; emit({ e: 'stop', id: ID, x: native.x, y: native.y }); }
    };
    const command = (dir, n) => {
      if (n <= lastN) return; // move direct: an n not above the last one is dropped
      lastN = n; native.cmds.push([Date.now(), dir]); native.until = Date.now() + 10000;
      if (dir === null) { halt(); return; }
      native.dir = dir; clearTimeout(native.beat); beat();
    };
    const flush = () => {
      if (!buffer.length) return;
      const frame = { ...head, k: 'ev', ss: ++ss, ts: Date.now(), ev: buffer }; buffer = [];
      downAt = Math.max(downAt, Date.now() + leg()); // one stream: frames arrive in order
      setTimeout(() => tl.ingest(frame, Date.now()), downAt - Date.now());
    };
    setInterval(flush, 100);
    const sent = [];
    const stick = createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', camera: () => stage.cameraDirection(),
      post: (cid, body) => { sent.push([Date.now(), body.dir ?? null]); setTimeout(() => command(body.dir ?? null, body.n), leg()); return Promise.resolve({}); } });
    stick.update({ allowed: true, dir: null, near: [] });
    const trace = [];
    let loaded = false;
    setInterval(() => {
      tl.view(Date.now());
      if (!Session.Entity) return;
      if (!loaded) { loaded = true; PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); MapRenderer.onLoad(); }
      Session.Entity.walkProcess(); trace.push([Date.now(), Session.Entity.position[0], Session.Entity.position[1], Session.Entity.direction]);
    }, 16);
    const r = document.querySelector('.odin-explore-zone').getBoundingClientRect();
    return { native, trace, sent, centre: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
  };
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
  const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
  if (rblKeyOfPath(url.pathname) !== null || !file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
  try { res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(explore && file === join(DASH, 'odin-explore.mjs') ? explore : readFileSync(file)); } catch { res.writeHead(404); res.end(); }
});
await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
const base = `http://127.0.0.1:${server.address().port}/`;
let browser = await chromium.launch({ headless: true }), uses = 0;
// A fresh browser every 15 trials, and once more for a trial whose page crashed (a long run of Legacy stages crashes Chromium now and then).
const fresh = async () => { await browser.close().catch(() => {}); browser = await chromium.launch({ headless: true }); uses = 0; };

// rAthena dir of a screen angle clockwise from up (camera 0); the world's unit vector of that angle (x east, y north).
const dirOf = deg => ((8 - Math.round(deg / 45)) % 8 + 8) % 8;
async function trial(page, { rtt, jitter, seed, rows, aim }) {
  await page.clock.install({ time: 0 });
  await page.goto(base);
  const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
  if (ready.error) throw new Error(ready.error);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  const { centre: c } = await page.evaluate(p => { window.sim = window.run(p); return { centre: window.sim.centre }; }, { rtt, jitter, seed });
  await page.clock.runFor(800); // the base has played; nothing pressed
  const pressAt = await page.evaluate(() => Date.now());
  // The press and the release are the mouse's (pointer 1, captured as on a phone); the moves between are that pointer's pointermove events,
  // queued on the page's clock at their own ms (as scripts/test-g211-odin-stick-feel.mjs press).
  await page.mouse.move(c.x + rows[0][1], c.y + rows[0][2]); await page.mouse.down();
  await page.evaluate(([c, rows]) => {
    const zone = document.querySelector('.odin-explore-zone');
    for (const [t, dx, dy] of rows.slice(1)) setTimeout(() => zone.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', isPrimary: true,
      clientX: c.x + dx, clientY: c.y + dy, buttons: 1, bubbles: true, cancelable: true })), t);
  }, [c, rows]);
  await page.clock.runFor(rows.at(-1)[0]);
  const releaseAt = await page.evaluate(() => Date.now());
  await page.mouse.up();
  await page.clock.runFor(1500);
  const { trace, sent, cmds } = await page.evaluate(() => ({ trace: window.sim.trace, sent: window.sim.sent, cmds: window.sim.native.cmds }));
  const holdS = (releaseAt - pressAt) / 1000, walk = sent.filter(([t, d]) => t >= pressAt && t <= releaseAt && d !== null);
  let flips = 0; for (let i = 1; i < walk.length; i++) if (walk[i][1] !== walk[i - 1][1]) flips++;
  // The picture while held (+ the RTT for the last turn to show): facing changes while moving, the largest sideways distance from the aim's
  // line through the start, and the share of Native's walking time in the aimed direction.
  const until = releaseAt + rtt, held = trace.filter(([t]) => t > pressAt && t <= until), [, x0, y0] = held[0] ?? [0, 0, 0];
  const rad = aim * Math.PI / 180, ux = Math.sin(rad), uy = Math.cos(rad);
  let facing = 0, lastFacing = null, side = 0;
  for (let i = 1; i < held.length; i++) {
    const [, x, y, d] = held[i], [, px, py] = held[i - 1];
    if (Math.hypot(x - px, y - py) > 0.001) { if (lastFacing !== null && d !== lastFacing) facing++; lastFacing = d; }
    side = Math.max(side, Math.abs((x - x0) * uy - (y - y0) * ux));
  }
  const want = dirOf(aim), nat = cmds.filter(([t]) => t <= releaseAt + rtt);
  let onAim = 0, total = 0;
  for (let i = 0; i < nat.length; i++) { const [t, d] = nat[i], end = nat[i + 1]?.[0] ?? releaseAt; if (d === null || end <= t) continue; total += end - t; if (d === want) onAim += end - t; }
  return { sendsPerS: Math.round(walk.length / holdS * 100) / 100, flips, facing, sideCells: Math.round(side * 100) / 100, onAim: total ? Math.round(onAim / total * 1000) / 10 : 0 };
}

const rtts = opt.rtt.split(',').map(Number), jitter = Number(opt.jitter);
const done = new Set(opt.out && existsSync(opt.out) ? readFileSync(opt.out, 'utf8').split(/\r?\n/).filter(Boolean).map(line => { const r = JSON.parse(line); return `${r.src}|${r.rtt}|${r.jitter}|${r.track}`; }) : []);
const tracks = [];
if (opt.replay) {
  const file = JSON.parse(readFileSync(opt.replay, 'utf8'));
  for (const [i, p] of (file.presses ?? []).entries()) { const t = recordedTrack(p); if (!t.rows.length) continue;
    // the aim of a recorded press: its mean offset, to the nearest 45 deg (clockwise from up)
    const mx = t.rows.reduce((n, r) => n + r[1], 0), my = t.rows.reduce((n, r) => n + r[2], 0), aim = ((Math.round(Math.atan2(mx, -my) * 180 / Math.PI / 45) * 45) + 360) % 360;
    tracks.push({ name: `replay#${i}`, model: 'replay', intent: `${aim}deg`, radius: 0, rows: t.rows, aim }); }
} else {
  for (const intent of opt.intents.split(',')) for (const model of opt.models.split(',')) for (const radius of opt.radii.split(',').map(Number))
    tracks.push({ name: `${intent}/${model}/r${radius}`, intent, model, radius, aim: INTENTS[intent], rows: thumbTrack({ intent, model, radius, holdMs: HOLD_MS }) });
}
try {
  for (const rtt of rtts) for (const [i, track] of tracks.entries()) {
    if (done.has(`${opt.src ?? 'working'}|${rtt}|${jitter}|${track.name}`)) continue;
    const once = async () => {
      if (++uses > 15) await fresh();
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true }); // one per trial: a reused page grows until it crashes
      return trial(await context.newPage(), { rtt, jitter, seed: 1000 + i, rows: track.rows, aim: track.aim }).finally(() => context.close().catch(() => {}));
    };
    const r = await once().catch(async error => { console.log(`RETRY ${track.name}: ${String(error?.message).split(/\r?\n/)[0]}`); await fresh(); return once(); });
    const row = { src: opt.src ?? 'working', rtt, jitter, track: track.name, model: track.model, intent: track.intent, radius: track.radius, ...r };
    if (opt.out) appendFileSync(opt.out, `${JSON.stringify(row)}\n`);
    console.log('STICK_FEEL ' + JSON.stringify(row));
  }
} finally { await browser.close(); server.close(); }
