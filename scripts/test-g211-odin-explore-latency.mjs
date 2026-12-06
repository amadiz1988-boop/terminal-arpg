// G8L-211-joystick-latency (12/05 user: 搖桿移動非常卡頓、不靈敏、延遲很高, phone 4G): the stick's walk end to end, in real Chromium on the real
// sources - the stick (odin-explore.mjs, its keyboard path: the same steer as the stick), the sight lane (rift-viewer/rift-core.js, the own-walk
// bypass of R75), the Legacy stage (odin-rbl-stage.mjs with the vendored Legacy Entity, EntityWalk and PathFinding on a flat GAT) - on Playwright's
// manual clock. Only the far side is stood in for: the network (one-way delays), and Native (#318), modelled from its sources: explore_go walks at
// once and re-walks the 3-cell leg every 100 ms (persistent_agent_travel.cpp explore_step, kTickMs, kLegCells), rAthena unit_walktoxy re-paths
// at the next cell and acks each path (ZC_NOTIFY_PLAYERMOVE = sight mv, clif_sight.inc), a step is the speed (150) or x1.4 diagonal, a release
// stops at the current cell (explore_end unit_stop_walking USW_FIXPOS = sight stop), 10 s without a command ends the walk the same way
// (kKeepaliveMs); sight events leave on the 100 ms flush timer (persistent_agent_notify.cpp:701-708). Profiles: 4G 150 ms RTT and local; 4 flush
// phases each.
// G8L-211 stick-vendor (12/06 user: 照原廠): as Legacy's phone stick (MobileUI.js:1192-1245 sends the target, Main.js:44-54 walks the server's
// ZC_NOTIFY_PLAYERMOVE) the page does not move the hero itself (#756's own walk is gone). Expected values from upstream: the hero starts when
// Native's first mv arrives (uplink + the flush + downlink + a frame), never steps against the push except Legacy's STOPMOVE onto a stop Native
// sent, and after the stop rests within 1 cell of Native's cell. The numbers of every run are printed (JOYSTICK_LATENCY / JOYSTICK_VENDOR lines).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
export const PROFILES = Object.freeze({ '4g': { up: 81, down: 75 }, local: { up: 6, down: 1 } }); // up: 4G one way 75 + Web->Native p50 6 (prod DB, REPORT)
const PHASES = [0, 25, 50, 75], HOLD_MS = 1200, SETTLE_MS = 2500, FRAME_MS = 16;
// Mutants (G211_LATENCY_MUTANT=<name>: that source is served changed in memory; each must turn a test red).
const EXPLORE = 'odin-explore.mjs', STAGE = 'odin-rbl-stage.mjs', RIFT = 'rift-viewer/rift-core.js';
export const MUTANTS = Object.freeze({
  'explore.no-keepalive': [EXPLORE, "keepTimer = dir === null ? null : view.setTimeout(", "keepTimer = true ? null : view.setTimeout("],
  'explore.release-unsent': [EXPLORE, '    if (want !== sent) send(want);', '    if (want !== sent && want !== null) send(want);'],
  'stage.mv-ignored': [STAGE, 'hooks.set(PACKET.ZC.NOTIFY_PLAYERMOVE, pkt => Session.Entity.walkTo(', 'hooks.set(PACKET.ZC.NOTIFY_PLAYERMOVE, pkt => void ('],
  'rift.own-walk-delayed': [RIFT, '(own(event) ? fast : pending).push(', '(false ? fast : pending).push('],
});
const mutant = process.env.G211_LATENCY_MUTANT ? MUTANTS[process.env.G211_LATENCY_MUTANT] : null;
if (process.env.G211_LATENCY_MUTANT && !mutant) throw new Error(`unknown mutant ${process.env.G211_LATENCY_MUTANT}`);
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
  const stage = createRblStage({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  document.getElementById('slot').append(stage.canvas);
  stage.size(320, 240, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  window.run = ({ up, down, phase, refuse = false, revoke = false, depart = false, ups = [], wall = Infinity }) => {
    const head = { v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a' }, ID = 10, X0 = 170, Y0 = 370;
    const tl = createTimeline({ delayMs: 300 }), feed = stage.open();
    tl.listen((event, frame) => feed.feed(event, frame));
    let ss = 0, buffer = [];
    tl.ingest({ ...head, k: 'base', ss: 0, ts: Date.now(), map: 'prt_fild08', self: { e: 'in', at: Date.now(), id: ID, kd: 'pc', cls: 0, x: X0, y: Y0, dir: 0, st: 0,
      spd: 150, opt: 0, lv: 9, nm: 'n', src: 'sight' }, why: 'OPEN' }, Date.now());
    // Native (#318 + rAthena unit_walktoxy), see the header.
    const DX = [0, -1, -1, -1, 0, 1, 1, 1], DY = [1, 1, 0, -1, -1, -1, 0, 1];
    const native = { x: X0, y: Y0, dir: -1, walking: false, tx: 0, ty: 0, pending: null, step: null, beat: null, stops: [] }; // stops: [at, x, y] of each stop Native sent
    const marks = {}; // the first time of each segment (the REPORT's breakdown)
    const mark = key => { marks[key] ??= Date.now(); };
    const emit = event => { mark(event.e); buffer.push({ ...event, at: Date.now() }); };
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
    // wall: the first x east Native will not step on (a warp the explore table does not open, explore_step R4: the leg stops short of it;
    // the page's GAT has it walkable). A leg of 0 cells walks nothing.
    const beat = () => { native.beat = null; if (native.dir < 0) return; if (Date.now() > native.until) { halt(); return; } const tx = Math.min(native.x + DX[native.dir] * 3, Math.max(native.x, wall - 1)); if (tx !== native.x || DY[native.dir]) walkto(tx, native.y + DY[native.dir] * 3); native.beat = setTimeout(beat, 100); };
    const halt = () => {
      native.dir = -1; clearTimeout(native.beat); native.beat = null;
      if (native.walking) { clearTimeout(native.step); native.walking = false; native.pending = null; native.stops.push([Date.now(), native.x, native.y]); emit({ e: 'stop', id: ID, x: native.x, y: native.y }); }
    };
    const command = dir => {
      mark(dir === null ? 'nativeStop' : 'native');
      if (refuse) return; // Native refuses every explore command (EXPLORE_NOT_STANDBY / MAP_NOT_ALLOWED): the body never moves
      native.until = Date.now() + 10000; // kKeepaliveMs
      if (dir === null) { halt(); return; }
      native.dir = dir; clearTimeout(native.beat); beat();
    };
    // The sight flush timer, then the downlink.
    const flush = () => {
      if (!buffer.length) return;
      const frame = { ...head, k: 'ev', ss: ++ss, ts: Date.now(), ev: buffer }; buffer = [];
      if (frame.ev.some(event => event.e === 'mv')) mark('flush');
      setTimeout(() => { if (frame.ev.some(event => event.e === 'mv')) mark('received'); tl.ingest(frame, Date.now()); }, down);
    };
    setTimeout(() => { flush(); setInterval(flush, 100); }, phase);
    // The page: the stick posts after the uplink (app.js wires the same stick to the same stage).
    const win = document.getElementById('win');
    const stick = createOdinExplore({ win, charId: () => 7, viewerToken: () => 'tok', camera: () => stage.cameraDirection(),
      post: (cid, body) => { setTimeout(() => command(body.dir ?? null), ups.shift() ?? up); return Promise.resolve({}); } }); // ups: the uplink of each post in turn (jitter)
    stick.update({ allowed: true, dir: null, near: [] });
    // revoke: Native ends the walk itself mid-push (EXPLORE_GATE: explore_end stops the body) and pushes explore.allowed false.
    // Then another departure walks the body (3 cells west, as travel's unit_walktoxy): the picture follows Native's packets again.
    // depart { cells, after }: that long after the release, another departure walks the body that many cells west.
    if (depart) setTimeout(() => start(native.x - depart.cells, native.y), 500 + ${HOLD_MS} + depart.after);
    if (revoke) setTimeout(() => { command(null); setTimeout(() => stick.update({ allowed: false }), 100 + down); setTimeout(() => start(native.x - 3, native.y), 1000); }, 500 + 600);
    // Legacy's frame: the lane plays, then every entity walks (Renderer render -> EntityManager -> walkProcess).
    const trace = [];
    let loaded = false;
    setInterval(() => {
      tl.view(Date.now());
      if (!Session.Entity) return; // the base plays after the lane's delay
      if (!loaded) { loaded = true; PathFinding.setGat({ width: 400, height: 400, cells: new Uint8Array(160000), types: { NONE: 1 } }); MapRenderer.onLoad(); }
      Session.Entity.walkProcess(); trace.push([Date.now(), Session.Entity.position[0], Session.Entity.position[1]]);
    }, 16);
    return { native, trace, marks };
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

// One push east for HOLD_MS, then the release and SETTLE_MS: the push-to-move delay, where the hero rests against Native's cell, and the
// largest backward frame step while pushing (the picture pulled back against the push).
export async function trial(page, profile, phase) {
  await page.clock.install({ time: 0 });
  await page.goto(base);
  const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
  assert.equal(ready.error, undefined, ready.error);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(([p, ph]) => { window.sim = window.run({ ...p, phase: ph }); }, [profile, phase]);
  await page.clock.runFor(500); // the base has played; nothing pressed
  const pressAt = await page.evaluate(() => Date.now());
  await page.keyboard.down('KeyD'); // east (rAthena dir 6), the stick's own steer
  await page.clock.runFor(HOLD_MS);
  const releaseAt = await page.evaluate(() => Date.now());
  await page.keyboard.up('KeyD');
  await page.clock.runFor(SETTLE_MS);
  const { trace, native, marks } = await page.evaluate(() => ({ trace: window.sim.trace, marks: window.sim.marks, native: { x: window.sim.native.x, y: window.sim.native.y } }));
  const [, x0, y0] = trace.find(([t]) => t >= pressAt);
  const moved = trace.find(([t, x, y]) => t >= pressAt && Math.hypot(x - x0, y - y0) > 0.01);
  let back = 0, snap = 0, jump = 0, still = releaseAt;
  for (let i = 1; i < trace.length; i++) {
    const [t, x, y] = trace[i], [, px, py] = trace[i - 1], step = Math.hypot(x - px, y - py);
    if (t > pressAt) jump = Math.max(jump, step);
    if (t > pressAt && t <= releaseAt) back = Math.max(back, px - x);
    if (t > releaseAt) { snap = Math.max(snap, step); if (step > 0.001) still = t; }
  }
  const [, xEnd, yEnd] = trace.at(-1), r2 = n => Math.round(n * 100) / 100, rel = key => (marks[key] ?? NaN) - pressAt;
  return { startMs: moved ? moved[0] - pressAt : Infinity, restErr: r2(Math.max(Math.abs(xEnd - native.x), Math.abs(yEnd - native.y))),
    backCells: r2(back), snapCells: r2(snap), jumpCells: r2(jump), stopMs: still - releaseAt, nativeCells: native.x - 170,
    seg: { native: rel('native'), mv: rel('mv'), flush: rel('flush'), received: rel('received') } };
}

// G8L-211 stick-vendor (12/06 user: 延遲 <100 ms 時搖桿仍卡卡、偶爾倒退 -> 照原廠): R78 joy3's four holds (north, east, south, west, each
// HOLD_MS then a release) and a 10 s push east. Legacy's phone stick (MobileUI.js:1192-1245) never moves the hero itself: the hero only walks the
// server's ZC_NOTIFY_PLAYERMOVE (Main.js:44-54) with EntityWalk walkTo from where it stands, so the picture never steps against the push, and the
// server's target 3 cells ahead (tileSize, re-asked every 100 ms) keeps the walk going without a pause. backward: frames that step against the
// held (or, after the release, the last held) direction by more than 0.01 cell, counted as runs; stalls: runs of >= STALL_MS without moving
// between the first step and the release.
// Legacy waits for the server's ZC_NOTIFY_PLAYERMOVE: the uplink, Native's sight flush (<= 100 ms), the downlink, then the next two frames.
export const startBound = profile => profile.up + 100 + profile.down + 2 * FRAME_MS;
const HOLDS = [['KeyW', 0, 1], ['KeyD', 1, 0], ['KeyS', 0, -1], ['KeyA', -1, 0]], LONG_MS = 12000, STALL_MS = 100; // LONG_MS: the task's 10 s push, past Native's 10 s keepalive
export async function script(page, profile, phase, holds) {
  await page.clock.install({ time: 0 });
  await page.goto(base);
  const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
  assert.equal(ready.error, undefined, ready.error);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(([p, ph]) => { window.sim = window.run({ ...p, phase: ph }); }, [profile, phase]);
  await page.clock.runFor(500);
  const spans = [];
  for (const [key, ms, ux, uy] of holds) {
    const pressAt = await page.evaluate(() => Date.now());
    await page.keyboard.down(key);
    await page.clock.runFor(ms);
    const releaseAt = await page.evaluate(() => Date.now());
    await page.keyboard.up(key);
    await page.clock.runFor(SETTLE_MS);
    spans.push({ key, ux, uy, pressAt, releaseAt, endAt: await page.evaluate(() => Date.now()) });
  }
  const { trace, stops } = await page.evaluate(() => ({ trace: window.sim.trace, stops: window.sim.native.stops }));
  return spans.map(({ key, ux, uy, pressAt, releaseAt, endAt }) => {
    const rows = trace.filter(([t]) => t >= pressAt && t <= endAt);
    const [, x0, y0] = rows[0];
    const moved = rows.find(([, x, y]) => Math.hypot(x - x0, y - y0) > 0.01);
    // A step back that lands the hero on the cell of a stop Native sent, within the flush, the downlink and two frames of it, is Legacy's
    // STOPMOVE (Entity.js onEntityStopMove: the server's cell) - Native's own release stop (explore_end unit_stop_walking USW_FIXPOS), not the
    // page's: counted apart (fixpos, fixCells its largest). backward: every other step back, the page's own.
    const fixed = (t, x, y) => stops.some(([at, sx, sy]) => t >= at && t <= at + 100 + profile.down + 32 && Math.abs(x - sx) < 1e-6 && Math.abs(y - sy) < 1e-6);
    let backward = 0, backAt = [], back = false, fixpos = 0, fixCells = 0, stalls = 0, still = null, stoppedAt = releaseAt;
    for (let i = 1; i < rows.length; i++) {
      const [t, x, y] = rows[i], [, px, py] = rows[i - 1], along = (x - px) * ux + (y - py) * uy, step = Math.hypot(x - px, y - py);
      const fix = along < -0.01 && fixed(t, x, y);
      if (fix) { fixpos += 1; fixCells = Math.max(fixCells, Math.round(-along * 100) / 100); }
      if (along < -0.01 && !fix && !back) { backward += 1; backAt.push([t - releaseAt, Math.round(along * 100) / 100]); }
      back = along < -0.01 && !fix;
      if (t > releaseAt && step > 0.001) stoppedAt = t;
      if (!moved || t <= moved[0] || t > releaseAt) continue;
      if (step > 0.001) { if (still !== null && t - still >= STALL_MS) stalls += 1; still = null; } else still ??= rows[i - 1][0];
    }
    if (still !== null && releaseAt - still >= STALL_MS) stalls += 1;
    return { key, startMs: moved ? moved[0] - pressAt : Infinity, stopMs: stoppedAt - releaseAt, backward, backAt, fixpos, fixCells, stalls };
  });
}

for (const [name, profile] of Object.entries(PROFILES)) {
  void test(`browser: R78's four holds and a 10 s push under ${name} never step against the push and never pause mid-walk`, { timeout: 300000 }, async () => {
    const rows = [];
    for (const phase of PHASES) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try { rows.push(...(await script(page, profile, phase, [...HOLDS.map(([k, ux, uy]) => [k, HOLD_MS, ux, uy]), ['KeyD', LONG_MS, 1, 0]])).map(row => ({ phase, ...row }))); } finally { await context.close(); }
      assert.deepEqual(errors, []);
    }
    for (const row of rows) console.log(`JOYSTICK_VENDOR ${name} ${JSON.stringify(row)}`);
    for (const row of rows) {
      assert.equal(row.backward, 0, `phase ${row.phase} ${row.key}: the hero stepped against the push ${row.backward} time(s)`);
      assert.equal(row.stalls, 0, `phase ${row.phase} ${row.key}: the walk paused ${row.stalls} time(s) while pushed`);
      assert.ok(row.startMs <= startBound(profile), `phase ${row.phase} ${row.key}: the hero starts ${row.startMs} ms after the push (<= ${startBound(profile)})`);
      // The release is sent at once and Native's stop comes back as the mv did; the hero may finish the step it is in (a diagonal, 210 ms).
      assert.ok(row.stopMs <= startBound(profile) + 210, `phase ${row.phase} ${row.key}: the hero stops ${row.stopMs} ms after the release (<= ${startBound(profile) + 210})`);
      assert.ok(row.fixCells < 1, `phase ${row.phase} ${row.key}: Native's stop pulls the hero back within the step it is in (${row.fixCells})`);
    }
  });
}

// Where Native's walk and a page's own guess part: the push's uplink slower than the release's (jitter: +60 ms, then the profile's), and a warp
// the explore table does not open 5 cells east (Native stops short of it, the page's map has it walkable). Legacy's hero shows the server's walk
// only, so neither can pull it back.
for (const [name, profile] of Object.entries(PROFILES)) {
  void test(`browser: under ${name}, uplink jitter and a closed warp ahead never pull the hero back against the push`, { timeout: 300000 }, async () => {
    const rows = [];
    for (const [kind, extra, ms] of [['jitter', { ups: [profile.up + 60, profile.up] }, HOLD_MS], ['wall', { wall: 175 }, 3000]]) {
      for (const phase of PHASES) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        try { rows.push(...(await script(page, { ...profile, ...extra }, phase, [['KeyD', ms, 1, 0]])).map(row => ({ kind, phase, ...row }))); } finally { await context.close(); }
        assert.deepEqual(errors, []);
      }
    }
    for (const row of rows) console.log(`JOYSTICK_VENDOR ${name} ${JSON.stringify(row)}`);
    for (const row of rows) assert.ok(row.fixCells < 1, `${row.kind} phase ${row.phase}: Native's stop pulls back ${row.fixCells} cells (< 1)`);
    for (const row of rows) assert.equal(row.backward, 0, `${row.kind} phase ${row.phase}: the hero stepped against the push ${row.backward} time(s)`);
  });
}

for (const [name, profile] of Object.entries(PROFILES)) {
  void test(`browser: the stick's own walk under ${name} (up ${profile.up} ms, down ${profile.down} ms) starts once Native's mv arrives and rests within 1 cell of Native`,
    { timeout: 300000 }, async () => {
      const rows = [];
      for (const phase of PHASES) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        try { rows.push({ phase, ...(await trial(page, profile, phase)) }); } finally { await context.close(); }
        assert.deepEqual(errors, []);
      }
      for (const row of rows) console.log(`JOYSTICK_LATENCY ${name} ${JSON.stringify(row)}`);
      for (const row of rows) {
        assert.ok(row.startMs <= startBound(profile), `phase ${row.phase}: the hero starts ${row.startMs} ms after the push (<= ${startBound(profile)})`);
        assert.ok(row.restErr <= 1, `phase ${row.phase}: the hero rests ${row.restErr} cells from Native's cell (<= 1)`);
        assert.ok(row.nativeCells > 0, 'Native walked');
        assert.ok(row.backCells <= 0.05, `phase ${row.phase}: while pushed east the hero never steps back west (${row.backCells} cells)`);
        assert.ok(row.jumpCells <= 0.5, `phase ${row.phase}: no frame jumps more than half a cell (${row.jumpCells})`);
      }
    });
}

void test('browser: a push Native refuses (the body never moves) leaves the hero back where the push began', { timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    const row = await trial(page, { ...PROFILES['4g'], refuse: true }, 0);
    console.log(`JOYSTICK_LATENCY refused ${JSON.stringify(row)}`);
    assert.equal(row.nativeCells, 0, 'Native did not walk');
    assert.ok(row.restErr <= 1, `the hero rests ${row.restErr} cells from Native's cell (<= 1)`);
  } finally { await context.close(); }
});

void test('browser: Native ending the walk mid-push (allowed false) stops the hero on the cell Native stopped on', { timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    const row = await trial(page, { ...PROFILES['4g'], revoke: true }, 0);
    console.log(`JOYSTICK_LATENCY revoked ${JSON.stringify(row)}`);
    assert.equal(row.nativeCells, 0, 'Native walked 3 east, stopped, then 3 west');
    assert.ok(row.jumpCells <= 0.5, `no frame jumps more than half a cell (${row.jumpCells})`);
    // Native's west walk ends 400 + 3 x 150 ms after the release; the picture shows it within the flush and the downlink (<= 100 + 75 ms) and a frame.
    assert.ok(row.stopMs <= 850 + 250, `the hero ends Native's new walk ${row.stopMs} ms after the release (<= 1100)`);
    assert.ok(row.restErr <= 1, `the hero rests ${row.restErr} cells from Native's cell (<= 1)`);
  } finally { await context.close(); }
});

void test('browser: a refused push, then another departure while the page waits, is walked by Legacy, not jumped to', { timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    const row = await trial(page, { ...PROFILES['4g'], refuse: true, depart: { cells: 6, after: 500 } }, 0);
    console.log(`JOYSTICK_LATENCY refused+depart ${JSON.stringify(row)}`);
    assert.equal(row.nativeCells, -6, 'Native refused the push, then walked 6 west');
    assert.ok(row.restErr <= 1, `the hero rests ${row.restErr} cells from Native's cell (<= 1)`);
    assert.ok(row.snapCells <= 0.5, `after the release no frame jumps more than half a cell (${row.snapCells})`);
  } finally { await context.close(); }
});

void test('browser: a departure 400 ms after a normal release is shown as Native walks it (the page lets go at the stop)', { timeout: 120000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    const row = await trial(page, { ...PROFILES['4g'], depart: { cells: 3, after: 400 } }, 0);
    console.log(`JOYSTICK_LATENCY release+depart ${JSON.stringify(row)}`);
    assert.equal(row.nativeCells, 5, 'Native walked 8 east, then 3 west');
    assert.ok(row.restErr <= 1, `the hero rests ${row.restErr} cells from Native's cell (<= 1)`);
    // Native's west walk ends 400 + 3 x 150 ms after the release; the picture shows it within the flush and the downlink (<= 100 + 75 ms) and a frame.
    assert.ok(row.stopMs <= 850 + 250, `the hero ends Native's new walk ${row.stopMs} ms after the release (<= 1100)`);
  } finally { await context.close(); }
});
