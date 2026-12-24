// G8L-211 town explore W1+W2 (g211-town-explore DESIGN §2, §3, §7, §8, §11, §16): the stick, the enter card, the page lock, the own walk's
// bypass of the playback delay and the explore map change's loading screen, in real Chromium on the real sources (Playwright's manual clock, no
// sleep). Expected values come from the design and its upstreams, not from the code: directions are rAthena path.hpp:16-27 (0 north, 2 west,
// 4 south, 6 east), turned as Legacy JoystickCharacterControl.js:31-35; Native admits 8 explore commands a second and ends a held walk after
// 10 s (#318 persistent_agent_explore.hpp), so the page sends a change at most every 125 ms (150, G8L-211 stick feel: RESEARCH.md) and a keepalive every 5 s (DESIGN §2).
// Every rule has a mutant below (the source changed in memory, served instead of the file): each must turn a scenario red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { resolveAuctionAssetRoot } from './lib/auction-asset-root.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');
const EXPLORE = 'odin-explore.mjs', CSS = 'game-glass.css', CORE = 'rift-viewer/rift-core.js', SHELL = 'odin-rbl-env/Background.js';
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg' };
// /api/auction/assets/ is the lobby's private tree at the pinned sha (ops/ro-stack/auction-media.mjs serves it the same way, logged in).
const ASSETS = resolveAuctionAssetRoot(), API = 'api/auction/assets/';
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/${CSS}"></head>
<body style="margin:0;height:3000px;background:#5f8a4a"><section class="window combat-window" id="win" style="position:relative;height:400px">
<div class="console" id="log" style="height:100px;overflow:auto">log</div><canvas id="c" style="position:absolute;left:10px;top:20px;width:300px;height:200px"></canvas></section></body></html>`;
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

// One page with the sources (overrides: path -> mutated text). localhost is a secure context (crypto.randomUUID).
async function run(overrides, script, viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, hasTouch: true });
  const page = await ctx.newPage();
  await page.route('http://localhost/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
    if (!path) return route.fulfill({ contentType: 'text/html', body: PAGE });
    try { return route.fulfill({ contentType: TYPES[extname(path)] ?? 'application/octet-stream', headers: { 'cache-control': 'no-store' }, body: overrides[path] ?? (path.startsWith(API) ? readFileSync(join(ASSETS, path.slice(API.length))) : read(path)) }); }
    catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000); // time moves only by tick(); paused before the load, so a slow load under machine load cannot pass it
  await page.goto('http://localhost/');
  try { return await script(page); } finally { await ctx.close(); }
}
// The explore controller on the page, with a recording transport and command bus.
async function mount(page) {
  await page.evaluate(async () => {
    const m = await import('/odin-explore.mjs');
    let listener = null;
    Object.assign(window, { m, sent: [], arms: [], notes: [], cam: 0 });
    window.result = command => listener?.(command);
    window.x = m.createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok',
      mapName: code => ({ prt_in: '普隆德拉室內商店' })[code] ?? code, camera: () => window.cam, arm: (ms, name) => { window.arms.push(ms); window.armName = name; },
      notify: code => window.notes.push(code), commands: { subscribe(fn) { listener = fn; return () => { listener = null; }; } },
      post: (cid, body) => { window.sent.push({ cid, ...body, at: performance.now() }); return Promise.resolve({}); }, storage: localStorage });
    // The eye's own marks (odin-eye.js): class odin-eye-full while full, data-odin-eye open / closing.
    window.eye = (fullOn, phase) => { const w = document.getElementById('win'); w.classList.toggle('odin-eye-full', fullOn); if (phase) w.dataset.odinEye = phase; else delete w.dataset.odinEye; };
  });
}
const show = async (page, near = []) => { await page.evaluate(n => { window.eye(true, 'open'); window.x.update({ allowed: true, dir: null, near: n }); }, near); };
const sent = page => page.evaluate(() => window.sent.map(({ action, dir, warpId, viewerToken, expectedRevision, at }) => ({ action, dir, warpId, viewerToken, expectedRevision, at })));
const dirs = async page => (await sent(page)).filter(s => s.action === 'explore_move').map(s => s.dir ?? null);
const tick = (page, ms) => page.clock.runFor(ms);
const shown = page => page.evaluate(() => !document.querySelector('.odin-explore').hidden);
const zone = page => page.evaluate(() => { const r = document.querySelector('.odin-explore-zone').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });

// R1 display (§2, §16-6): only the fully open eye (class full and phase open) with Native's allowed shows the layer; anything else hides it.
const display = async page => {
  await mount(page);
  const rows = [[false, 'open', true, false], [true, 'open', false, false], [true, 'closing', true, false], [false, null, true, false], [true, 'open', true, true]];
  for (const [fullOn, phase, allowed, want] of rows) {
    await page.evaluate(([f, p, a]) => { window.eye(f, p); window.x.update({ allowed: a, dir: null, near: [] }); }, [fullOn, phase, allowed]);
    assert.equal(await shown(page), want, `full=${fullOn} phase=${phase} allowed=${allowed}`);
  }
  await page.evaluate(() => window.x.update(null));
  assert.equal(await shown(page), false, 'an absent explore field is not allowed');
};
// R2 direction (rAthena path.hpp, Legacy camera turn) and dead zone.
const direction = async page => {
  await mount(page);
  const rows = [[0, -30, 0, 0], [-30, 0, 0, 2], [0, 30, 0, 4], [30, 0, 0, 6], [20, -20, 0, 7], [-20, -20, 0, 1], [-20, 20, 0, 3], [20, 20, 0, 5],
    [0, -30, 2, 2], [0, -30, 7, 7], [5, 5, 0, null], [0, 0, 0, null]]; // 12/06 camera rows: Legacy's turn (gl-matrix 2 mat2.rotate is clockwise), test-g211-odin-camera-drag stickTable
  for (const [dx, dy, cam, want] of rows) assert.equal(await page.evaluate(a => window.m.stickDir(...a), [dx, dy, cam]), want, `(${dx},${dy}) camera ${cam}`);
  assert.equal(await page.evaluate(() => window.m.keysDir(new Set(['KeyW', 'KeyA']))), 1, 'W+A is north-west');
  assert.equal(await page.evaluate(() => window.m.keysDir(new Set(['KeyW', 'KeyS']))), null, 'opposite keys cancel');
};
// R3 send on change only, at most one per 150 ms (a quick turn sends only the last), keepalive every 5 s, release sends a stop (no dir).
const throttle = async page => {
  await mount(page); await show(page);
  const c = await zone(page);
  await page.mouse.move(c.x, c.y); await page.mouse.down();
  assert.deepEqual(await dirs(page), [], 'inside the dead zone nothing is sent');
  await page.mouse.move(c.x, c.y - 30);
  await page.mouse.move(c.x, c.y - 31); // same direction: no command
  await page.mouse.move(c.x - 30, c.y); await page.mouse.move(c.x - 25, c.y + 25);
  assert.deepEqual(await dirs(page), [0], 'the first direction goes at once, the turns wait for the gap');
  await tick(page, 149);
  assert.deepEqual(await dirs(page), [0]);
  await tick(page, 1);
  assert.deepEqual(await dirs(page), [0, 3], 'only the last turn of the gap is sent');
  const [first, second] = await sent(page);
  assert.deepEqual({ ...first, at: 0 }, { action: 'explore_move', dir: 0, warpId: undefined, viewerToken: 'tok', expectedRevision: 0, at: 0 });
  assert.equal(second.at - first.at, 150);
  await tick(page, 4999);
  assert.deepEqual(await dirs(page), [0, 3]);
  await tick(page, 1);
  assert.deepEqual(await dirs(page), [0, 3, 3], 'the held direction is refreshed every 5 s');
  await tick(page, 200);
  await page.mouse.up();
  assert.deepEqual(await dirs(page), [0, 3, 3, null], 'release stops at once');
  await tick(page, 10000);
  assert.deepEqual(await dirs(page), [0, 3, 3, null], 'a released stick sends nothing more');
};
// R4 the stick lets go on every way out: pointer capture keeps a finger that slides off; cancel, a hidden tab and the eye leaving full stop it.
const releases = async page => {
  await mount(page); await show(page);
  const c = await zone(page);
  await page.mouse.move(c.x, c.y); await page.mouse.down();
  await page.mouse.move(380, c.y); // off the stick's half of the screen: still the stick's (setPointerCapture)
  assert.equal(await page.evaluate(() => document.querySelector('.odin-explore-zone').hasPointerCapture(1)), true);
  assert.deepEqual(await dirs(page), [6]);
  await tick(page, 200);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  assert.deepEqual(await dirs(page), [6, null], 'a hidden tab stops');
  await page.mouse.up();
  await page.evaluate(() => { delete document.visibilityState; });
  await tick(page, 200);
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x, c.y + 30);
  await tick(page, 200);
  await page.evaluate(() => window.eye(false, 'open')); // back to half open
  await tick(page, 200);
  assert.deepEqual(await dirs(page), [6, null, 4, null], 'the eye leaving full stops');
  await page.mouse.up();
  await page.evaluate(() => { window.eye(true, 'open'); window.x.update({ allowed: true, dir: 4, near: [] }); });
  // Native refusing a direction for its rate is asked again after the gap; a refusal the player reads is said once.
  await page.keyboard.down('KeyD');
  await tick(page, 200);
  let all = await page.evaluate(() => window.sent.filter(s => s.action === 'explore_move'));
  await page.evaluate(id => window.result({ action: 'explore_move', commandId: id, status: 'REJECTED', reasonCode: 'EXPLORE_RATE_LIMITED' }), all.at(-1).commandId);
  await tick(page, 150);
  assert.deepEqual(await dirs(page), [6, null, 4, null, 6, 6], 'a rate-limited direction is sent again');
  all = await page.evaluate(() => window.sent.filter(s => s.action === 'explore_move'));
  await page.evaluate(id => window.result({ action: 'explore_move', commandId: id, status: 'REJECTED', reasonCode: 'EXPLORE_NOT_STANDBY' }), all.at(-1).commandId);
  assert.deepEqual(await page.evaluate(() => window.notes), ['EXPLORE_NOT_STANDBY']);
  // Native ending the walk itself (allowed false): the layer hides and nothing is sent.
  await page.evaluate(() => window.x.update({ allowed: false, dir: null, near: [] }));
  await tick(page, 6000);
  assert.deepEqual(await dirs(page), [6, null, 4, null, 6, 6], 'Native already stopped: no stop and no keepalive');
  await page.keyboard.up('KeyD');
};
// R5 keyboard: WASD / arrows, two keys a diagonal, all up stops, typing in a field is not walking.
const keyboard = async page => {
  await mount(page); await show(page);
  await page.keyboard.down('KeyW'); await tick(page, 200); await page.keyboard.down('KeyA'); await tick(page, 200);
  await page.keyboard.up('KeyW'); await page.keyboard.up('KeyA'); await tick(page, 200);
  assert.deepEqual(await dirs(page), [0, 1, 2, null], 'W, then W+A north-west, then A west, then all up');
  await page.evaluate(() => { const i = document.createElement('input'); i.id = 'chat'; document.body.append(i); i.focus(); });
  const before = (await dirs(page)).length;
  await page.keyboard.down('KeyW'); await tick(page, 200); await page.keyboard.up('KeyW');
  assert.equal((await dirs(page)).length, before, 'keys typed into a field do not walk');
};
// R6 near (§7): the nearest offered warp shows "進入 <地名>" and goes when Native withdraws it; pressing sends explore_enter and arms the
// loading screen; a refusal disarms and says why; pushing the stick on the way cancels the armed screen.
const nearCard = async page => {
  await mount(page);
  await show(page, [{ id: 12, dst: 'prt_in', d: 3 }, { id: 13, dst: 'prt_church', d: 5 }]);
  const card = () => page.evaluate(() => { const e = document.querySelector('.odin-explore-enter'); return e.hidden ? null : e.querySelector('.odin-explore-t2').textContent; });
  assert.equal(await card(), '普隆德拉室內商店');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
  assert.equal(await card(), null, 'withdrawn by Native');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [{ id: 12, dst: 'prt_in', d: 3 }] }));
  assert.equal(await card(), '普隆德拉室內商店');
  await page.evaluate(() => window.eye(false, 'open'));
  assert.equal(await card(), null, 'half open shows no card');
  await page.evaluate(() => window.eye(true, 'open'));
  await page.click('.odin-explore-enter');
  const enter = (await sent(page)).filter(s => s.action === 'explore_enter');
  assert.deepEqual(enter.map(({ action, warpId, viewerToken, expectedRevision }) => ({ action, warpId, viewerToken, expectedRevision })),
    [{ action: 'explore_enter', warpId: 12, viewerToken: 'tok', expectedRevision: 0 }]);
  assert.deepEqual(await page.evaluate(() => [window.arms, window.armName]), [[20000], '普隆德拉室內商店'], 'armed with the card name for the loading bar');
  await page.click('.odin-explore-enter');
  assert.equal((await sent(page)).filter(s => s.action === 'explore_enter').length, 1, 'one enter at a time');
  const id = await page.evaluate(() => window.sent.find(s => s.action === 'explore_enter').commandId);
  await page.evaluate(i => window.result({ action: 'explore_enter', commandId: i, status: 'REJECTED', reasonCode: 'EXPLORE_WARP_TOO_FAR' }), id);
  assert.deepEqual(await page.evaluate(() => [window.arms, window.notes]), [[20000, 0], ['EXPLORE_WARP_TOO_FAR']]);
  await page.click('.odin-explore-enter');
  const c = await zone(page);
  await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x, c.y - 30); await page.mouse.up();
  // 12/06 stick-loading: the push cancels the enter (0) and, the card still up, arms the held walk's own map change (20000).
  assert.deepEqual(await page.evaluate(() => window.arms), [20000, 0, 20000, 0, 20000], 'the stick cancels an enter under way');
  assert.deepEqual(await page.evaluate(() => [window.x.diagnostics().armed, window.x.diagnostics().enterId]), [false, null]);
};
// 12/06 stick-loading (g211-town-warps REPORT:263; Native #325 warps a held walk that steps onto an open warp): Legacy shows its loading screen
// on every map change (MapRenderer.js:169), so a walk held while the card offers a warp arms it with the card's name; it outlives the stick and the
// card for ENTER_ARM_MS or until a map loads, a cancelled enter leaves it, and no held walk or no warp near arms nothing.
const stickArm = async page => {
  await mount(page);
  const arms = () => page.evaluate(() => [window.arms.slice(), window.armName]);
  await show(page, []);
  await page.keyboard.down('KeyW');
  assert.deepEqual(await arms(), [[], undefined], 'no warp near: not armed (a rainbow bridge is not this)');
  await page.keyboard.up('KeyW');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [{ id: 12, dst: 'prt_in', d: 3 }] }));
  assert.deepEqual(await arms(), [[], undefined], 'nothing held: not armed');
  await page.keyboard.down('KeyW');
  assert.deepEqual(await arms(), [[20000], '普隆德拉室內商店'], 'held near a warp: armed with the card name');
  await page.keyboard.up('KeyW');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
  await page.keyboard.down('KeyD');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [{ id: 13, dst: 'prt_church', d: 2 }] }));
  assert.deepEqual(await arms(), [[20000, 20000], 'prt_church'], 'a push while held arms the nearest warp now');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
  await page.keyboard.up('KeyD');
  await page.evaluate(() => window.x.update({ allowed: false }));
  assert.deepEqual(await arms(), [[20000, 20000], 'prt_church'], 'gone from the warp, let go, walk ended by Native: still armed');
  // A cancelled enter keeps the walk's arm for what it has left.
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [{ id: 12, dst: 'prt_in', d: 3 }] }));
  await page.keyboard.down('KeyW');
  await page.click('.odin-explore-enter');
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
  await tick(page, 5000);
  await page.keyboard.down('KeyD');
  assert.deepEqual(await arms(), [[20000, 20000, 20000, 20000, 15000], '普隆德拉室內商店'], 'the stick cancels the enter, not the walk');
  await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW');
  // Run out, or used by a map load: a cancelled enter then disarms.
  for (const end of [() => tick(page, 21000), () => page.evaluate(() => { window.x.mapLoading(true); window.x.mapLoading(false); })]) {
    await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [{ id: 12, dst: 'prt_in', d: 3 }] }));
    await page.keyboard.down('KeyW'); await page.keyboard.up('KeyW');
    await end();
    await page.click('.odin-explore-enter');
    const id = await page.evaluate(() => window.sent.findLast(s => s.action === 'explore_enter').commandId);
    await page.evaluate(i => window.result({ action: 'explore_enter', commandId: i, status: 'REJECTED', reasonCode: 'EXPLORE_WARP_TOO_FAR' }), id);
    assert.deepEqual((await arms())[0].slice(-3), [20000, 20000, 0], 'nothing left to keep');
  }
};
// R7 theme (§16-7): the card's bar, thickness and pressed tint are the title bar's two colours; 預設 falls back to --glass-blue's stops.
const THEMES = [[null, null, 'rgb(111, 154, 214)', 'rgb(63, 105, 168)'], ['#7d86c8', '#3a3f86', 'rgb(125, 134, 200)', 'rgb(58, 63, 134)'],
  ['#d9776a', '#9a2a24', 'rgb(217, 119, 106)', 'rgb(154, 42, 36)'], ['#9cb77a', '#4f6d33', 'rgb(156, 183, 122)', 'rgb(79, 109, 51)']];
const theme = async page => {
  await mount(page); await show(page, [{ id: 12, dst: 'prt_in', d: 3 }]);
  const seen = [];
  for (const [top, bottom, wantTop, wantBottom] of THEMES) {
    const got = await page.evaluate(([t, b]) => {
      const root = document.documentElement.style;
      if (t) { root.setProperty('--ui-theme-bar-top', t); root.setProperty('--ui-theme-bar-bottom', b); } else { root.removeProperty('--ui-theme-bar-top'); root.removeProperty('--ui-theme-bar-bottom'); }
      const css = (sel, pseudo) => getComputedStyle(document.querySelector(sel), pseudo).backgroundImage;
      return { bar: css('.odin-explore-face', '::before'), edge: css('.odin-explore-edge.r') };
    }, [top, bottom]);
    assert.equal(got.bar, `linear-gradient(${wantTop}, ${wantBottom})`, `energy bar for ${top}`);
    seen.push(got.edge);
  }
  assert.equal(new Set(seen).size, THEMES.length, 'the thickness changes with every theme');
};
// R8 lock (§16-6; 12/06 R-版面: locked at the top, no body offset - a shifted body left a gap under the top bar): while shown the page is fixed, has no overscroll, the stick takes no browser gesture, and touchmove /
// gesturestart on the eye and the layer are cancelled (a scrolling log is left alone); leaving gives the page and its scroll back.
const lock = async page => {
  await mount(page);
  await page.evaluate(() => window.scrollTo(0, 300));
  await show(page);
  const probe = () => page.evaluate(() => {
    const fire = (node, type) => { const e = type === 'touchmove' ? new TouchEvent(type, { bubbles: true, cancelable: true }) : new Event(type, { bubbles: true, cancelable: true }); node.dispatchEvent(e); return e.defaultPrevented; };
    document.body.getBoundingClientRect(); // layout now: a fixed body cannot scroll
    const win = document.getElementById('win'), zoneNode = document.querySelector('.odin-explore-zone'), log = document.getElementById('log');
    return { lock: document.documentElement.classList.contains('odin-explore-lock'), position: getComputedStyle(document.body).position,
      overscroll: getComputedStyle(document.documentElement).overscrollBehaviorY, top: document.body.style.top, scrollY: window.scrollY, touchAction: getComputedStyle(zoneNode).touchAction,
      eyeMove: fire(win, 'touchmove'), eyePinch: fire(win, 'gesturestart'), stickMove: fire(zoneNode, 'touchmove'), stickStart: fire(zoneNode, 'touchstart'), logMove: fire(log, 'touchmove') };
  });
  assert.deepEqual(await probe(), { lock: true, position: 'fixed', overscroll: 'none', top: '', scrollY: 0, touchAction: 'none', eyeMove: true, eyePinch: true, stickMove: true, stickStart: true, logMove: false });
  await page.evaluate(() => window.eye(false, 'open'));
  const off = await probe();
  assert.deepEqual({ lock: off.lock, eyeMove: off.eyeMove, eyePinch: off.eyePinch, top: off.top }, { lock: false, eyeMove: false, eyePinch: false, top: '' });
  assert.equal(await page.evaluate(() => window.scrollY), 300, 'the scroll comes back');
};
// R9 own walk (§11): the viewer's own mv / stop play as they arrive (once their base has played, in that same frame); everyone else keeps the 300 ms delay.
const ownWalk = async page => {
  const fed = await page.evaluate(async () => {
    const { createTimeline } = await import('/rift-viewer/rift-core.js');
    const unit = (id, kd) => ({ e: 'in', at: 1000, id, kd, cls: kd === 'mob' ? 1002 : 0, x: 150, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 7, nm: 'n', src: 'sight' });
    const head = { v: 1, t: 'sight', cid: 99, aid: 8, epoch: 'a' };
    const out = [], log = at => { tl.view(at); out.push([at, [...seen]]); }, seen = [];
    const tl = createTimeline({ delayMs: 300 });
    tl.listen(event => seen.push(event ? `${event.e}:${event.id}` : 'base'));
    tl.ingest({ ...head, k: 'base', ss: 0, ts: 1000, map: 'prontera', self: unit(1, 'pc'), why: 'OPEN' }, 1000);
    const mv = (id, at) => ({ e: 'mv', at, id, fx: 150, fy: 150, tx: 150, ty: 153, t0: at });
    tl.ingest({ ...head, k: 'ev', ss: 1, ts: 1100, ev: [unit(2, 'mob'), mv(1, 1100), mv(2, 1100), { e: 'stop', at: 1150, id: 1, x: 150, y: 151 }] }, 1100);
    for (const at of [1150, 1300, 1301, 1399, 1400]) log(at);
    return out;
  });
  // G8L-211 odin-smooth (12/05 R2-2): a base is applied as it arrives, so the hero's own walk (which skips the buffer) no longer waits 300 ms behind it;
  // every other event keeps the delay (the mob enters at 1300, its walk at 1400).
  assert.deepEqual(fed, [[1150, ['base', 'mv:1', 'stop:1']], [1300, ['base', 'mv:1', 'stop:1', 'in:2']], [1301, ['base', 'mv:1', 'stop:1', 'in:2']], [1399, ['base', 'mv:1', 'stop:1', 'in:2']],
    [1400, ['base', 'mv:1', 'stop:1', 'in:2', 'mv:2']]]);
};
// R10 loading screen (§8, §16-4; R2 12/05): an armed map change shows one of the user's 11 licensed loading pictures (lobby private tree at
// /api/auction/assets/loading/, not the client's interface folder), picked at random over the whole list (UI/Background.js:255-257), whole
// (contain) over the same picture blurred and dimmed (cover), with Legacy's bar at 0 - at 75% of the eye (:314), at 85% when the eye is portrait.
// setPercent moves the bar, and the picture goes once the veil is black; unarmed or expired, the eye's own transition stays.
// R3 (12/05): the list is the tree's loading/loading-manifest.json; a wide eye picks a wide picture, a tall eye a tall one (the pictures' own
// shape: c10 1024x768 and the landscape l series are wide, SIZES.txt and the 12/05 brief); hold/ (l06, l10-l16) is never listed.
// R4 (12/05, bar B): a 3px white line (white 30% under, solid white done) 76% wide, "前往 <地名>" left and the percent right above it when
// arm got a name, only the percent when not; none of Legacy's cyan frame, grey ground or yellow digits.
// R5 (12/05, user: no blurred edges, R4b and its correction): every pick - same group or the other group's fallback - is one cover-cut layer
// filling the eye (Legacy setImage 100% 100%, :189-193), cut around the list's optional focal [x%, y%] (centre when none or out of range); no blur.
const LEGACY_BAR = /rgb\(0, ?255, ?255\)|rgb\(140, ?140, ?140\)|rgb\(255, ?255, ?0\)/;
const LOADING_URL = /^\/api\/auction\/assets\/loading\/loading-[cl]\d\d\.jpg$/;
const pad = n => String(n).padStart(2, '0'), named = (k, ns) => ns.map(n => `/api/auction/assets/loading/loading-${k}${pad(n)}.jpg`);
const TALL = named('c', [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]), WIDE = [...named('c', [10]), ...named('l', [1, 2, 3, 4, 5, 7, 8, 9, 17, 18, 19, 20, 21, 22])];
const HOLD = named('l', [6, 10, 11, 12, 13, 14, 15, 16]);
const FILL = { layers: 1, size: 'cover', pos: 'center center', blur: false };
const looks = page => page.evaluate(() => window.looks.splice(0));
const picks = (page, size) => page.evaluate(async ([w, h]) => {
  const c = document.getElementById('c'), m = Math.random, out = []; c.style.width = `${w}px`; c.style.height = `${h}px`;
  for (const r of [0, 0.9999]) {
    Math.random = () => r;
    try { window.B.arm(20000); window.B.setLoading(() => {}); } catch (e) { out.push(String(e)); continue; } finally { Math.random = m; }
    out.push(/^url\("(.*)"\)$/.exec(document.querySelector('.odin-eye-loading-front')?.style.backgroundImage)?.[1] ?? null);
    const s = document.querySelector('.odin-eye-loading'), f = s?.querySelector('.odin-eye-loading-front');
    (window.looks ??= []).push(s && { layers: [...s.querySelectorAll('*')].filter(e => e.style.backgroundImage.includes("url(")).length, size: f.style.backgroundSize,
      pos: f.style.backgroundPosition, blur: [s, ...s.querySelectorAll('*')].some(e => /blur/.test(e.style.filter + e.style.backdropFilter)) });
    window.B.cancel();
  }
  c.style.width = '300px'; c.style.height = '200px';
  return out;
}, size);
const loading = async page => {
  const state = () => page.evaluate(() => { const s = document.querySelector('.odin-eye-loading'); if (!s) return null;
    const [front, bar] = s.children, [row, line] = bar.children, url = el => /^url\("(.*)"\)$/.exec(el.style.backgroundImage)?.[1], css = getComputedStyle;
    return { front: url(front), frontSize: front.style.backgroundSize, pictures: [...s.querySelectorAll('*')].filter(e => e.style.backgroundImage.includes("url(")).length,
      blur: [s, ...s.querySelectorAll('*')].some(e => /blur/.test(e.style.filter + e.style.backdropFilter)),
      barTop: bar.style.top, w: line.firstChild.style.width, name: row.children[0].textContent, text: row.children[1].textContent, left: s.style.left,
      after: s.previousSibling?.id, html: bar.outerHTML, look: { height: css(line).height,
        ground: css(line).backgroundColor, done: css(line.firstChild).backgroundColor, frame: css(line).borderTopWidth, color: css(row).color } }; });
  const list = await page.evaluate(async () => {
    const B = (await import('/odin-rbl-env/Background.js')).default;
    B.host = () => document.getElementById('c');
    window.B = B; window.done = [];
    await B.ready;
    return B.loading.map(p => ({ ...p }));
  });
  for (const { url } of list) assert.match(url, LOADING_URL, 'the private tree, not the client interface folder');
  assert.deepEqual(list.filter(p => !p.wide).map(p => p.url).sort(), TALL, 'the tall group');
  assert.deepEqual(list.filter(p => p.wide).map(p => p.url).sort(), WIDE.sort(), 'the wide group: c10 and the landscape l series');
  assert.deepEqual(list.filter(p => HOLD.includes(p.url)), [], 'nothing from hold/');
  // The pick covers the whole group (lowest and highest random) and only that group.
  assert.deepEqual(await picks(page, [200, 360]), [TALL[0], TALL.at(-1)], 'tall eye: tall pictures only');
  assert.deepEqual(await picks(page, [844, 390]), [WIDE[0], WIDE.at(-1)], 'wide eye: wide pictures only');
  assert.deepEqual(await looks(page), Array(4).fill(FILL), 'same group: one cover layer, centred, no blur');
  await page.evaluate(() => window.B.setLoading(() => window.done.push('a')));
  assert.equal(await state(), null, 'not armed: no image');
  await page.evaluate(() => { window.B.arm(20000); window.B.arm(0); window.B.setLoading(() => {}); });
  assert.equal(await state(), null, 'disarmed: no image');
  await page.evaluate(() => { window.B.arm(1000); });
  await tick(page, 1001);
  await page.evaluate(() => window.B.setLoading(() => {}));
  assert.equal(await state(), null, 'expired: no image');
  await page.evaluate(() => { window.B.arm(20000); window.B.setLoading(() => window.done.push('b')); });
  const s = await state();
  assert.ok(s, 'armed: the loading image is up');
  assert.match(s.front, LOADING_URL);
  assert.deepEqual({ frontSize: s.frontSize, pictures: s.pictures, blur: s.blur }, { frontSize: 'cover', pictures: 1, blur: false }, 'one cover layer, no blurred back');
  assert.deepEqual({ w: s.w, name: s.name, text: s.text, left: s.left, after: s.after, barTop: s.barTop },
    { w: '0%', name: '', text: '0%', left: '10px', after: 'c', barTop: '75%' }, 'landscape eye: Legacy 75%; no name, only the percent');
  assert.doesNotMatch(s.html, LEGACY_BAR, 'none of the Legacy bar colours');
  assert.deepEqual(s.look, { height: '3px', ground: 'rgba(255, 255, 255, 0.3)', done: 'rgb(255, 255, 255)', frame: '0px', color: 'rgb(255, 255, 255)' },
    'bar B: a thin white line, no frame');
  assert.deepEqual(await page.evaluate(() => window.done), ['a', 'b'], 'the callback runs at once either way');
  await page.evaluate(() => window.B.setPercent(50));
  assert.deepEqual(await state().then(v => [v.w, v.text]), ['50%', '50%']);
  await page.evaluate(() => window.B.setLoading(() => {}));
  assert.equal(await state(), null, 'a second load is not armed again');
  await page.evaluate(() => { window.B.arm(20000, '普隆德拉室內商店'); window.B.setLoading(() => {}); window.B.setPercent(42); });
  assert.deepEqual(await state().then(v => [v.name, v.text, LEGACY_BAR.test(v.html)]), ['前往 普隆德拉室內商店', '42%', false], 'named: 前往 <地名> and the percent');
  await page.evaluate(() => { const c = document.getElementById('c'); c.style.width = '200px'; c.style.height = '360px'; window.B.arm(20000); window.B.setLoading(() => {}); });
  assert.deepEqual(await state().then(v => [v?.barTop, v?.name]), ['85%', ''], 'portrait eye: the bar lower, off the faces; the last name is not kept');
  await page.evaluate(() => { window.B.remove(() => window.done.push('c')); });
  await tick(page, 250);
  assert.notEqual(await state(), null, 'the image stays while the veil darkens');
  await tick(page, 300);
  assert.deepEqual(await page.evaluate(() => window.done), ['a', 'b', 'c']);
  assert.equal(await state(), null, 'the image goes once black');
};
// An empty group gives way to the other: a list of tall pictures only still shows one in a wide eye, and wide only in a tall eye.
const loadingFallback = async page => {
  for (const [shape, size] of [[[600, 900], [844, 390]], [[900, 600], [200, 360]]]) {
    const manifest = [1, 2].map(n => ({ file: `loading-x${n}.jpg`, width: shape[0], height: shape[1] }));
    await page.route('**/api/auction/assets/loading/loading-manifest.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(manifest) }));
    await page.reload();
    await page.evaluate(async () => { const B = (await import('/odin-rbl-env/Background.js')).default; B.host = () => document.getElementById('c'); window.B = B; await B.ready; });
    assert.deepEqual(await picks(page, size), ['/api/auction/assets/loading/loading-x1.jpg', '/api/auction/assets/loading/loading-x2.jpg'], `${shape} only, eye ${size}`);
    assert.deepEqual(await looks(page), [FILL, FILL], `the other group's picture still fills the eye: cover, no blur (${shape}, eye ${size})`);
    await page.unroute('**/api/auction/assets/loading/loading-manifest.json');
  }
  // The list's optional focal point moves the cut; out of range (or none) stays centred.
  const manifest = [[30, 40], [150, 40]].map((focal, n) => ({ file: `loading-x${n + 1}.jpg`, width: 600, height: 900, focal }));
  await page.route('**/api/auction/assets/loading/loading-manifest.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(manifest) }));
  await page.reload();
  await page.evaluate(async () => { const B = (await import('/odin-rbl-env/Background.js')).default; B.host = () => document.getElementById('c'); window.B = B; await B.ready; });
  await picks(page, [844, 390]);
  assert.deepEqual(await looks(page), [{ ...FILL, pos: '30% 40%' }, FILL], 'focal [30, 40] cuts there; [150, 40] is ignored');
  await page.unroute('**/api/auction/assets/loading/loading-manifest.json');
};
// R6 (12/05, user): in a wide eye the bar is a third of the eye's width, centred; a tall eye keeps 76%. A long name may run past the line's
// ends but stays whole on one line (no ellipsis, nothing clipped) and inside the eye.
const LONG = '普隆德拉王城西北區魔法學院地下二樓禁書研究室';
const loadingBar = async page => {
  await page.evaluate(async () => { const B = (await import('/odin-rbl-env/Background.js')).default; B.host = () => document.getElementById('c'); window.B = B; await B.ready; });
  for (const [w, h, frac] of [[844, 390, 1 / 3], [1440, 900, 1 / 3], [390, 844, 0.76]]) for (const name of ['', '普隆德拉室內商店', LONG]) {
    const g = await page.evaluate(([w, h, name]) => {
      const c = document.getElementById('c'); c.style.width = `${w}px`; c.style.height = `${h}px`;
      window.B.arm(20000, name); window.B.setLoading(() => {}); window.B.setPercent(42);
      const s = document.querySelector('.odin-eye-loading'), [, bar] = s.children, [row, line] = bar.children, r = e => e.getBoundingClientRect();
      const out = { eye: r(s), line: r(line), row: r(row), spans: [...row.children].map(e => ({ text: e.textContent, ...r(e).toJSON(), clip: e.scrollWidth > e.clientWidth })), rowClip: row.scrollWidth > row.clientWidth };
      window.B.cancel(); return JSON.parse(JSON.stringify(out));
    }, [w, h, name]);
    const at = `eye ${w}x${h} name ${name.length}`;
    assert.ok(Math.abs(g.line.width - w * frac) <= 1, `${at}: bar ${g.line.width} = ${frac} of ${w}`);
    assert.ok(Math.abs((g.line.left - g.eye.left) - (g.eye.right - g.line.right)) <= 1, `${at}: bar centred`);
    assert.deepEqual(g.spans.map(e => e.text), [name ? `前往 ${name}` : '', '42%'], `${at}: the whole name and the percent`);
    assert.ok(!g.rowClip && g.spans.every(e => !e.clip && e.height < 24), `${at}: one line, nothing cut`);
    assert.ok(g.spans.every(e => !e.width || (e.left >= g.eye.left && e.right <= g.eye.right)), `${at}: the words stay inside the eye`);
    if (name === LONG && w === 844) assert.ok(g.row.width > g.line.width, `${at}: the long name runs past the line, not cut to it`);
  }
};

// 12/06 R-版面 (user, layout-gap.jpg): exploring, the hunt page is the eye - no battle log, session stats or old minimap, the eye's box from its
// top to the screen's bottom, the page at its top (no gap under the top bar). A held stick on a phone slides the floating bottom bar
// (body.nav-float) down by its own height (transform only: the eye keeps its size), aria-hidden and inert; it comes back 1.2 s after the
// release (a push again before that keeps it away, no flash), at once when the stick goes; reduced motion fades it; a desktop bar never moves.
const layout = async page => {
  await page.evaluate(() => {
    document.body.classList.add('nav-float');
    document.body.insertAdjacentHTML('afterbegin', `<div id="game"><section id="hunt"><div class="hunt-toolbar" style="height:52px"></div>
<section class="window combat-window" id="win2"><div class="titlebar" style="height:30px"></div><div class="console" id="log2">log</div></section>
<div class="window hunt-stats-window" style="height:150px"></div><div class="window map-window" style="height:200px"></div></section>
<nav class="tabs" id="gameNavigation" style="height:67px"><button>冒險</button></nav></div>`);
    document.getElementById('win').remove();
    document.getElementById('win2').id = 'win';
  });
  await mount(page);
  await page.evaluate(() => window.scrollTo(0, 300));
  await show(page);
  const probe = () => page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish(); // the bar's transition's end state (CSS time is not the page clock)
    const nav = document.getElementById('gameNavigation'), win = document.getElementById('win'), box = win.getBoundingClientRect(), log = document.getElementById('log2').getBoundingClientRect();
    const shown = sel => getComputedStyle(document.querySelector(sel)).display !== 'none';
    const m = new DOMMatrix(getComputedStyle(nav).transform);
    return { scrollY: window.scrollY, bodyTop: document.body.style.top, eyeTop: Math.round(box.top), eyeBottom: Math.round(box.bottom), inner: innerHeight,
      top: document.documentElement.style.getPropertyValue('--odin-explore-top'), log: [Math.round(log.width), Math.round(log.height)],
      stats: shown('.hunt-stats-window'), map: shown('.map-window'), navY: Math.round(m.f), navOpacity: getComputedStyle(nav).opacity,
      hidden: nav.getAttribute('aria-hidden'), inert: nav.inert, steer: document.documentElement.classList.contains('odin-explore-steer') };
  });
  const on = await probe();
  assert.deepEqual({ scrollY: on.scrollY, bodyTop: on.bodyTop, top: on.top, eyeBottom: on.eyeBottom, stats: on.stats, map: on.map, navY: on.navY, hidden: on.hidden, inert: on.inert },
    { scrollY: 0, bodyTop: '', top: `${on.eyeTop}px`, eyeBottom: on.inner, stats: false, map: false, navY: 0, hidden: null, inert: false }, 'exploring: the eye fills to the bottom');
  await page.keyboard.down('KeyD'); await tick(page, 300);
  const held = await probe();
  assert.deepEqual({ navY: held.navY, hidden: held.hidden, inert: held.inert, log: held.log, eyeBottom: held.eyeBottom }, { navY: 67, hidden: 'true', inert: true, log: on.log, eyeBottom: on.inner }, 'pushed: the bar is away, the eye unchanged');
  await page.keyboard.up('KeyD'); await tick(page, 600);
  await page.keyboard.down('KeyW'); await tick(page, 900); // pushed again before 1.2 s: still away, past the first release's 1.2 s
  assert.equal((await probe()).hidden, 'true', 'a push again keeps the bar away');
  await page.keyboard.up('KeyW'); await tick(page, 1150);
  assert.equal((await probe()).steer, true, 'still away 1.15 s after the release');
  await tick(page, 100); await tick(page, 300);
  const back = await probe();
  assert.deepEqual({ navY: back.navY, hidden: back.hidden, inert: back.inert, steer: back.steer }, { navY: 0, hidden: null, inert: false, steer: false }, 'back 1.2 s after the release');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.down('KeyD'); await tick(page, 300);
  const faded = await probe();
  assert.deepEqual({ navY: faded.navY, navOpacity: faded.navOpacity }, { navY: 0, navOpacity: '0' }, 'reduced motion: the bar fades instead');
  await page.keyboard.up('KeyD');
  await page.evaluate(() => window.x.update({ allowed: false })); // Native ends the walk: the bar comes back at once
  const left = await probe();
  assert.deepEqual({ steer: left.steer, hidden: left.hidden, stats: left.stats, map: left.map, scrollY: left.scrollY, top: left.top }, { steer: false, hidden: null, stats: true, map: true, scrollY: 300, top: '' }, 'left: the old page back');
  await page.evaluate(() => { document.body.classList.remove('nav-float'); window.x.update({ allowed: true, dir: null, near: [] }); });
  await page.keyboard.down('KeyD'); await tick(page, 300);
  assert.deepEqual(await page.evaluate(() => [document.getElementById('gameNavigation').getAttribute('aria-hidden'), document.documentElement.classList.contains('odin-explore-steer')]), [null, false], 'a desktop bar stays');
};
// 12/24: the eye stays open and full while the player is on another page (裝備, 道具): no layer (stick, hint), no keys, no page lock; a held key ends in a stop.
const otherPage = async page => {
  await page.evaluate(() => { const w = document.getElementById('win'), p = document.createElement('section'); p.className = 'panel active'; p.id = 'hunt'; w.before(p); p.append(w); });
  await mount(page); await show(page);
  const seen = () => page.evaluate(() => [!document.querySelector('.odin-explore').hidden, document.documentElement.classList.contains('odin-explore-lock')]), go = on => page.evaluate(v => { document.getElementById('hunt').classList.toggle('active', v); }, on);
  assert.deepEqual(await seen(), [true, true]);
  await page.keyboard.down('KeyD'); await tick(page, 200); await go(false); await tick(page, 200);
  assert.deepEqual(await seen(), [false, false], 'another page'); assert.equal((await dirs(page)).at(-1), null, 'left while walking: a stop');
  await page.keyboard.up('KeyD'); const n = (await sent(page)).length; await page.keyboard.down('KeyA'); await tick(page, 300); await page.keyboard.up('KeyA');
  assert.equal((await sent(page)).length, n, 'keys on another page walk nobody');
  await go(true); assert.deepEqual(await seen(), [true, true], 'back on the page');
};
const SCENARIOS = { otherPage, display, direction, throttle, releases, keyboard, nearCard, stickArm, theme, lock, layout, ownWalk, loading, loadingFallback, loadingBar };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`explore ${name}`, { timeout: 60000 }, () => run({}, scenario));

const mutate = (path, from, to) => { const source = read(path); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [path]: source.replace(from, () => to) }; };
const MUTANTS = {
  otherPageShown: [mutate(EXPLORE, " && (!panel || panel.classList.contains('active'))", ''), otherPage],
  otherPageUnseen: [mutate(EXPLORE, "  if (panel) observer.observe(panel, { attributes: true, attributeFilter: ['class'] });\n", ''), otherPage],
  showsHalfOpen: [mutate(EXPLORE, 'const show = full && allowed && !loading;', 'const show = allowed && !loading;'), display],
  closingCountsAsFull: [mutate(EXPLORE, "win.dataset.odinEye === 'open'", 'true'), display],
  cameraTurnsWrongWay: [mutate(EXPLORE, '(((screen + cam) % 8)', '(((screen - cam) % 8)'), direction],
  noDeadZone: [mutate(EXPLORE, 'if (!(Math.hypot(dx, dy) > DEAD_ZONE)) return null;', 'if (!dx && !dy) return null;'), direction],
  noThrottle: [mutate(EXPLORE, 'if (wait <= 0) flush(); else timer = view.setTimeout(flush, wait);', 'flush();'), throttle],
  noKeepalive: [mutate(EXPLORE, 'KEEPALIVE_MS = 5000', 'KEEPALIVE_MS = 50000'), throttle],
  releaseKeepsWalking: [mutate(EXPLORE, '    steer(keys.size ? keysDir(keys, camera()) : null);\n', ''), throttle],
  noPointerCapture: [mutate(EXPLORE, 'zone.setPointerCapture?.(event.pointerId);', ''), releases],
  hiddenTabWalks: [mutate(EXPLORE, "if (doc.visibilityState === 'hidden') letGo();", ''), releases],
  noRateRetry: [mutate(EXPLORE, 'if (code === RATE_LIMITED) request(); else', 'if (false) request(); else'), releases],
  typingWalks: [mutate(EXPLORE, "(!shown || room || typing(event.target))", '(!shown || room)'), keyboard],
  cardAlwaysShown: [mutate(EXPLORE, 'enter.hidden = !offer;', 'enter.hidden = false;'), nearCard],
  enterNotArmed: [mutate(EXPLORE, 'armed = true; arm(ENTER_ARM_MS, label.textContent);', 'armed = true;'), nearCard],
  enterNameless: [mutate(EXPLORE, 'arm(ENTER_ARM_MS, label.textContent);', 'arm(ENTER_ARM_MS);'), nearCard],
  stickKeepsEnter: [mutate(EXPLORE, 'if (dir !== null && armed) disarmEnter();', ''), nearCard],
  walkNeverArms: [mutate(EXPLORE, '    arm(ENTER_ARM_MS, walkName);\n', ''), stickArm],
  walkArmsAway: [mutate(EXPLORE, 'if (want === null || !near[0]) return;', 'if (want === null) return;'), stickArm],
  walkArmsUnheld: [mutate(EXPLORE, 'if (want === null || !near[0]) return;', 'if (!near[0]) return;'), stickArm],
  walkNameless: [mutate(EXPLORE, 'walkName = label.textContent;', "walkName = '';"), stickArm],
  walkArmOnPushOnly: [mutate(EXPLORE, 'offer.dst;\n    walkArm();', 'offer.dst;'), stickArm],
  walkArmOnUpdateOnly: [mutate(EXPLORE, '    want = dir;\n    walkArm();', '    want = dir;'), stickArm],
  stickCancelsWalk: [mutate(EXPLORE, 'if (left > 0) arm(left, walkName); else arm(0);', 'arm(0);'), stickArm],
  walkNeverRunsOut: [mutate(EXPLORE, 'if (left > 0) arm(left, walkName)', 'if (walkUntil > 0) arm(left, walkName)'), stickArm],
  walkOutlivesMap: [mutate(EXPLORE, 'if (loading) walkUntil = 0; ', ''), stickArm],
  nativeEndDisarmsWalk: [mutate(EXPLORE, 'if (armed) disarmEnter();', 'disarmEnter();'), stickArm],
  themeIgnored: [mutate(CSS, '--top: var(--ui-theme-bar-top, #6f9ad6); --bot: var(--ui-theme-bar-bottom, #3f69a8);', '--top: #6f9ad6; --bot: #3f69a8;'), theme],
  noLockPrevent: [mutate(EXPLORE, "if (locked && !event.target?.closest?.('.console')) event.preventDefault();", ''), lock],
  noScrollRestore: [mutate(EXPLORE, "view.scrollTo?.(0, scrollY);", ''), lock],
  stickTakesGestures: [mutate(CSS, 'pointer-events: auto; touch-action: none;', 'pointer-events: auto;'), lock],
  // 12/06 R-版面
  navNeverAway: [mutate(EXPLORE, 'if (dir !== null) navShow(false);', 'if (dir !== null) void 0;'), layout],
  navBackAtOnce: [mutate(EXPLORE, 'NAV_BACK_MS = 1200', 'NAV_BACK_MS = 0'), layout],
  navNotInert: [mutate(EXPLORE, 'bar.inert = away; ', ''), layout],
  navNoAria: [mutate(EXPLORE, "if (away) bar.setAttribute('aria-hidden', 'true'); else bar.removeAttribute('aria-hidden');", ''), layout],
  navFlashes: [mutate(EXPLORE, 'view.clearTimeout(navTimer); navTimer = null;\n    const away', 'navTimer = null;\n    const away'), layout],
  navStaysOnLeave: [mutate(EXPLORE, 'release(); navShow(true); }', 'release(); }'), layout],
  navOnDesktop: [mutate(EXPLORE, "!show && doc.body.classList.contains('nav-float')", '!show'), layout],
  bodyShifted: [mutate(EXPLORE, "root.classList.add('odin-explore-lock'); fit();", "root.classList.add('odin-explore-lock'); doc.body.style.top = `${-scrollY}px`; fit();"), layout],
  topNotMeasured: [mutate(EXPLORE, "root.classList.add('odin-explore-lock'); fit();", "root.classList.add('odin-explore-lock');"), layout],
  cssNoSlide: [mutate(CSS, 'html.odin-explore-steer body.nav-float #game .tabs { transform: translateY(100%); }', ''), layout],
  cssReducedSlides: [mutate(CSS, '  html.odin-explore-steer body.nav-float #game .tabs { transform: none; opacity: 0; }\n', ''), layout],
  cssPanelsShown: [mutate(CSS, ':is(.hunt-stats-window, .map-window, .odin-eye-battle) { display: none !important; }', ':is(.hunt-stats-window, .map-window, .odin-eye-battle) { }'), layout],
  cssEyeShort: [mutate(CSS, 'height: calc(100dvh - var(--odin-explore-top, 0px));', ''), layout],
  ownWalkDelayed: [mutate(CORE, '(own(event) ? fast : pending).push', 'pending.push'), ownWalk],
  // odin-smooth R2-2: a base no longer waits in the queue, so the guard this row removed (own walk held behind a waiting base) is gone from rift-core;
  // base-before-walk is the order ownWalk itself checks.
  loadingNotShown: [mutate(SHELL, 'armedUntil = 0; showScreen();', 'armedUntil = 0;'), loading],
  loadingStaysArmed: [mutate(SHELL, 'armedUntil = 0; showScreen();', 'showScreen();'), loading],
  loadingNeverLeaves: [mutate(SHELL, '      dropScreen(); // :353-361', '      // :353-361'), loading],
  noProgressBar: [mutate(SHELL, 'screen.fill.style.width = ', 'void '), loading],
  legacyBarColours: [mutate(SHELL, "background: 'rgba(255,255,255,0.3)'", "border: '1px solid rgb(0,255,255)', background: 'rgb(140,140,140)'"), loading],
  nameDropped: [mutate(SHELL, "name.textContent = armedName ? `前往 ${armedName}` : '';", ''), loading],
  nameKept: [mutate(SHELL, "armedName = ms > 0 && typeof name === 'string' ? name : '';", "armedName = typeof name === 'string' ? name : armedName;"), loading],
  clientInterfacePath: [mutate(SHELL, "'/api/auction/assets/loading/'", "'/ro/client/rbl/data/texture/loading/'"), loading],
  groupIgnored: [mutate(SHELL, 'list = same.length ? same : own.loading', 'list = own.loading'), loading],
  eyeShapeFlipped: [mutate(SHELL, 'p.wide === w > h', 'p.wide === w < h'), loading],
  pictureShapeFlipped: [mutate(SHELL, 'wide: p.width > p.height', 'wide: p.width < p.height'), loading],
  noFallback: [mutate(SHELL, 'list = same.length ? same : own.loading', 'list = same'), loadingFallback],
  pickMissesLast: [mutate(SHELL, 'Math.floor(Math.random() * list.length)', 'Math.floor(Math.random() * (list.length - 1))'), loading],
  blurredBackBack: [mutate(SHELL, 'box.append(front, bar);', "box.append(Object.assign(el('div'), { className: 'odin-eye-loading-back' }), front, bar); box.firstChild.style.cssText = `position: absolute; inset: -48px; background: url(\"${url}\") center / cover; filter: blur(24px)`;"), loading],
  frontContained: [mutate(SHELL, '${focal} / cover no-repeat', '${focal} / contain no-repeat'), loading],
  fallbackContained: [mutate(SHELL, '${focal} / cover no-repeat', "${focal} / ${own.loading.some(p => p.wide === parseFloat(own.host().style.width) > parseFloat(own.host().style.height)) ? 'cover' : 'contain'} no-repeat"), loadingFallback],
  focalIgnored: [mutate(SHELL, '${focal} / cover no-repeat', 'center / cover no-repeat'), loadingFallback],
  focalUnchecked: [mutate(SHELL, ' && n >= 0 && n <= 100', ''), loadingFallback],
  barOnFaces: [mutate(SHELL, "'85%' : '75%'", "'75%' : '75%'"), loading],
  wideBarFull: [mutate(SHELL, "width: wide ? 'calc(100% / 3)' : '76%'", "width: '76%'"), loadingBar],
  wideBarOffCentre: [mutate(SHELL, "left: wide ? 'calc(100% / 3)' : '12%'", "left: '12%'"), loadingBar],
  tallBarThird: [mutate(SHELL, "width: wide ? 'calc(100% / 3)' : '76%'", "width: 'calc(100% / 3)'"), loadingBar],
  nameCutToLine: [mutate(SHELL, "left: '50%', transform: 'translateX(-50%)', width: 'max-content', minWidth: '100%'", "left: '0', right: '0', overflow: 'hidden'"), loadingBar],
  nameOffCentre: [mutate(SHELL, "transform: 'translateX(-50%)', ", ''), loadingBar],
};
for (const [name, [overrides, scenario]] of Object.entries(MUTANTS)) void test(`mutant killed: ${name}`, { timeout: 60000 }, async () => {
  await assert.rejects(run(overrides, scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
