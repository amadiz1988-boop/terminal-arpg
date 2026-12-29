// G8L-211 explore touch (12/08 user: 搖桿跟競品一樣浮動、點地板走到那一格、地上一格一格的特效): the floating stick, the tap on the floor and
// Legacy's GridSelector on Native's walk cell, in real Chromium on the real sources (odin-explore.mjs, odin-rbl-stage.mjs with the vendored
// Legacy Camera / Altitude / MapRenderer, game-glass.css), wired as app.js wires them (pick -> explorePick, mark -> exploreMark), Playwright's
// manual clock. Expected values come from their upstreams, not from our code: the 14 px drag and the 600 ms tap are 星語仙境's floating stick
// (myro-ui.js: r*r+a*a<196, Date.now()-t0<600, the lower left: x<.5w && y>.45h upright, x<.4w turned); the floor cell is Legacy's own ray
// (Renderer/MapRenderer.js:338-345 Altitude.intersect of Mouse.screen into a Uint16Array) and the marker Legacy's GridSelector on walkable cells
// only (MapRenderer.js:349-358); the cell's walk is Native's (explore_move {x, y}, persistent_agent_commands.json). 中控 12/08: 掛機中 (Native's
// explore allowed false) a tap and a drag do nothing and nothing is marked. Every rule has a mutant below; each must turn a scenario red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const EXPLORE = 'odin-explore.mjs', STAGE = 'odin-rbl-stage.mjs', CSS = 'game-glass.css';
const W = 390, H = 844, PW = 360, PH = 640, CX = 15, CY = 60; // the viewport; the eye's panel (the canvas) and where it sits in the window
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/${CSS}"><body style="margin:0">
<main id="game"><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:${W}px;height:${H}px;margin:0;padding:0">
<div class="titlebar" style="position:absolute;left:0;top:0;right:0;height:40px"><button id="top" type="button" style="width:80px;height:40px">eye</button></div>
<div class="console" id="log" style="position:absolute;left:0;top:40px;right:0;bottom:0"></div>
<button id="low" type="button" style="position:absolute;left:150px;top:560px;width:40px;height:40px">ui</button>
</section></main><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/';
  const { createRblStage } = await import('/odin-rbl-stage.mjs');
  const { createOdinExplore } = await import('/odin-explore.mjs');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: Mouse } = await import(V + '__stubs__/Controls/MouseEventHandler.js');
  const { default: Altitude } = await import(V + 'Renderer/Map/Altitude.js');
  const { default: Ground } = await import(V + 'Renderer/Map/Ground.js');
  const { default: GridSelector } = await import(V + 'Renderer/Map/GridSelector.js');
  // Recorders in place of the GL draws, put there before the stage boots (it wraps Ground.render as it finds it).
  window.grids = [];
  Ground.render = function () {};
  GridSelector.render = (gl, modelView, projection, fog, x, y) => window.grids.push([x, y]);
  window.frame = () => { window.grids.length = 0; Ground.render(null, Camera.modelView, Camera.projection, null, { near: 1, far: 2, exist: false, color: [0, 0, 0] }, { direction: [-0.5, -0.707, -0.5], env: [1, 1, 1], ambient: [1, 1, 1], diffuse: [1, 1, 1], opacity: 1 }); return window.grids.slice(); };
  const stage = window.stage = createRblStage({ scope: { maps: ['prontera'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }) });
  Object.assign(stage.canvas.style, { position: 'absolute', left: '${CX}px', top: '${CY}px', width: '${PW}px', height: '${PH}px', pointerEvents: 'none' });
  document.getElementById('win').append(stage.canvas);
  stage.size(${PW}, ${PH}, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  const self = { id: 10, kd: 'pc', cls: 0, x: 150, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] };
  // A flat 400 x 400 map, every cell walkable but (151, 152) (Altitude.init reads 5 floats a cell: 4 heights and the type).
  const cells = new Float32Array(400 * 400 * 5);
  for (let i = 0; i < 400 * 400; ++i) cells[i * 5 + 4] = Altitude.TYPE.WALKABLE;
  cells[(151 + 152 * 400) * 5 + 4] = Altitude.TYPE.NONE;
  feed.feed(undefined, { k: 'base', map: 'prontera', self });
  Altitude.init({ width: 400, height: 400, cells });
  MapRenderer.onLoad(); Mouse.intersect = true;
  Camera.update(Date.now());
  // Legacy's own pick of a client point (MapRenderer.js:338-345): Mouse.screen in the canvas, the ray into a Uint16Array.
  window.legacyPick = (x, y) => {
    const was = Mouse.screen, at = new Uint16Array(2);
    Mouse.screen = { x: x - ${CX}, y: y - ${CY}, width: ${PW}, height: ${PH} };
    try { return Altitude.intersect(Camera.modelView, Camera.projection, at) ? { x: at[0], y: at[1] } : null; } finally { Mouse.screen = was; }
  };
  window.sent = []; window.notes = []; let listener = null;
  window.result = command => listener?.(command);
  window.x = createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', storage: null,
    aim: (x, y) => { (window.aims ??= []).push([x, y]); return window.target; }, person: (x, y, aimed) => { (window.asked ??= []).push([x, y]); (window.got ??= []).push(aimed); return window.someone === true; }, camera: () => stage.cameraDirection(), pick: (x, y) => stage.explorePick(x, y) ?? null, mark: cell => stage.exploreMark(cell),
    notify: code => window.notes.push(code), commands: { subscribe(fn) { listener = fn; return () => { listener = null; }; } },
    post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

let server, browser, base, overrides = {};
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`), rel = url.pathname.slice(1);
    if (rblKeyOfPath(url.pathname) !== null || !file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = overrides[rel] ?? readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true, args: ['--disable-features=RafAlignedTouchInput'] });
});
after(async () => { await browser?.close(); await new Promise(ok => server ? server.close(ok) : ok()); });

async function run(served, scenario) {
  overrides = served;
  const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.clock.install({ time: 0 });
    await page.goto(base);
    const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(ready.error, undefined, ready.error);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
    await page.clock.runFor(1000);
    await scenario(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); overrides = {}; }
}
const sent = page => page.evaluate(() => window.sent.map(({ action, dir, x, y, n }) => ({ action, dir, x, y, n })));
const taps = async page => (await sent(page)).filter(s => s.x !== undefined).map(s => [s.x, s.y]);
const dirs = async page => (await sent(page)).filter(s => s.x === undefined).map(s => s.dir ?? null);
const ring = page => page.evaluate(() => { const r = document.querySelector('.odin-explore-stick').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, float: document.querySelector('.odin-explore-zone').classList.contains('is-float') }; });
async function press(page, x, y, steps = [], hold = 50) {
  await page.mouse.move(x, y); await page.mouse.down();
  for (const [dx, dy] of steps) await page.mouse.move(x + dx, y + dy);
  await page.clock.runFor(hold);
  await page.mouse.up(); await page.clock.runFor(200);
}
const UPPER = [300, 200], LOWER = [170, 450]; // the picture outside the stick's area; inside it (x < 195, y > 379.8)

// T1 the floor cell (Legacy's ray) and its tap: a tap anywhere on the picture sends explore_move {x, y} of Legacy's own pick of that point (no
// dir, no n: the command row, not the hub's direction line); the pick follows the canvas where it sits; off the canvas's map nothing goes.
const tapWalks = async page => {
  for (const [x, y] of [UPPER, LOWER, [60, 420]]) {
    const want = await page.evaluate(([px, py]) => window.legacyPick(px, py), [x, y]);
    assert.ok(want, `Legacy's ray hits the floor at (${x}, ${y})`);
    assert.deepEqual(await page.evaluate(([px, py]) => window.stage.explorePick(px, py), [x, y]), want, `the stage picks Legacy's cell at (${x}, ${y})`);
    await press(page, x, y);
    assert.deepEqual((await sent(page)).at(-1), { action: 'explore_move', dir: undefined, x: want.x, y: want.y, n: undefined }, `a tap at (${x}, ${y})`);
  }
  assert.deepEqual(await dirs(page), [], 'a tap moves no stick');
  assert.equal((await ring(page)).float, false, 'a tap shows no stick');
};
// T2 tap or stick (星語仙境: a drag of 14 px is the stick, a press let go within 600 ms without it is a tap).
const tapOrStick = async page => {
  await press(page, ...LOWER, [[0, -13]]);
  assert.equal((await taps(page)).length, 1, '13 px: still a tap');
  await press(page, ...LOWER, [[0, -14]]);
  assert.equal((await taps(page)).length, 1, '14 px: not a tap');
  assert.deepEqual(await dirs(page), [0, null], '14 px: the stick (north), let go');
  await press(page, ...LOWER, [], 599);
  assert.equal((await taps(page)).length, 2, 'let go at 599 ms: a tap');
  await press(page, ...LOWER, [], 600);
  assert.equal((await taps(page)).length, 2, 'held 600 ms: not a tap');
  await page.evaluate(([px, py]) => { const w = document.getElementById('log'); for (const type of ['pointerdown', 'pointercancel']) w.dispatchEvent(new PointerEvent(type, { pointerId: 9, clientX: px, clientY: py, bubbles: true })); }, UPPER);
  assert.equal((await taps(page)).length, 2, 'a cancelled press (the browser took the gesture) is not a tap');
  await press(page, ...UPPER, [[14, 0]]);
  assert.equal((await taps(page)).length, 2, 'a 14 px drag on the rest of the picture is not a tap');
  assert.deepEqual(await dirs(page), [0, null], 'nor the stick');
};
// T3 the floating stick: it comes up where the finger went down (once it drags), steers from there and goes back to its corner when let go.
const floats = async page => {
  const rest = await ring(page);
  assert.equal(rest.float, false);
  const [x, y] = LOWER;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 10);
  assert.deepEqual([await dirs(page), (await ring(page)).float], [[], false], 'not yet a drag: no stick');
  await page.mouse.move(x - 30, y);
  const held = await ring(page);
  assert.ok(held.float && Math.abs(held.x - x) < 1 && Math.abs(held.y - y) < 1, `the ring is centred on the press: ${JSON.stringify(held)}`);
  assert.deepEqual(await dirs(page), [2], 'west from the press point, not from the corner');
  await page.mouse.up(); await page.clock.runFor(200);
  const back = await ring(page);
  assert.deepEqual(back, rest, 'let go: back in its corner');
  assert.deepEqual(await dirs(page), [2, null]);
  // the resting ring itself still takes a press (the corner is the stick's too)
  await press(page, rest.x, rest.y, [[0, 30]], 300);
  assert.deepEqual(await dirs(page), [2, null, 4, null]);
  // a real touch (pointerType touch) floats the same
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, px, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py, id: 1 }] });
  await touch('touchStart', 120, 480); await touch('touchMove', 120, 470); await touch('touchMove', 150, 480);
  const finger = await ring(page);
  assert.ok(finger.float && Math.abs(finger.x - 120) < 1 && Math.abs(finger.y - 480) < 1, 'a finger floats it');
  await touch('touchEnd'); await page.clock.runFor(200);
  assert.deepEqual(await dirs(page), [2, null, 4, null, 6, null]);
};
// T4 UI is not the picture: a press on a button (in the stick's area or not) starts neither; the stick's area is only the lower left.
const notUi = async page => {
  await press(page, 170, 580, [[-30, 0]]);
  await press(page, 170, 580);
  await press(page, 40, 20, [[0, 30]]);
  assert.deepEqual(await sent(page), [], 'buttons: no stick, no tap');
  const rows = [[194, 380, W, H, true], [195, 500, W, H, false], [100, 379, W, H, false], [337, 10, H, W, true], [338, 10, H, W, false]];
  const got = await page.evaluate(async r => { const m = await import('/odin-explore.mjs'); return r.map(([x, y, w, h]) => m.stickArea(x, y, w, h)); }, rows);
  assert.deepEqual(got, rows.map(r => r[4]), 'upright: x < 195 and y > 379.8; turned: x < 337.6');
};
// T5 the marker: Native's to [x, y] gets Legacy's GridSelector, drawn after the ground, walkable cells only; gone with to, with allowed (掛機中),
// with the eye leaving full and with the map.
const marks = async page => {
  const set = to => page.evaluate(t => window.x.update({ allowed: true, dir: null, near: [], ...(t ? { to: t } : {}) }), to);
  assert.deepEqual(await page.evaluate(() => window.frame()), [], 'no walk: no marker');
  await set([152, 150]);
  assert.deepEqual(await page.evaluate(() => window.frame()), [[152, 150]], 'the walk cell is marked');
  await set([151, 152]);
  assert.deepEqual(await page.evaluate(() => window.frame()), [], 'a cell that does not walk is not (Legacy: walkable only)');
  await set([153, 149]);
  await set(null);
  assert.deepEqual(await page.evaluate(() => window.frame()), [], 'to gone (arrived, another command): marker gone');
  await set([153, 149]);
  await page.evaluate(() => window.x.update({ allowed: false, dir: null, near: [], to: [153, 149] }));
  assert.deepEqual(await page.evaluate(() => window.frame()), [], '掛機中 (not allowed): no marker');
  await set([153, 149]);
  await page.evaluate(() => document.getElementById('win').classList.remove('odin-eye-full'));
  await page.clock.runFor(10);
  assert.deepEqual(await page.evaluate(() => window.frame()), [], 'the eye leaving full: no marker');
};
// T6 掛機中 (中控 12/08): Native's explore allowed false - no stick, no tap, nothing sent, nothing marked; standby again, both work.
const farming = async page => {
  await page.evaluate(() => window.x.update({ allowed: false, dir: null, near: [] }));
  await press(page, ...LOWER, [[0, -30]]);
  await press(page, ...LOWER);
  await press(page, ...UPPER);
  await page.keyboard.down('KeyW'); await page.clock.runFor(200); await page.keyboard.up('KeyW');
  assert.deepEqual(await sent(page), [], '掛機中: nothing is sent');
  assert.equal((await ring(page)).float, false);
  assert.deepEqual(await page.evaluate(() => window.frame()), []);
  await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
  await press(page, ...UPPER);
  assert.equal((await taps(page)).length, 1, 'standby again: a tap walks');
  // a chat room (#803: rAthena refuses the walk, pc_cant_act): no float, no tap, as the locked ring
  await page.evaluate(() => window.x.room(true, 'room'));
  await press(page, ...LOWER, [[0, -30]]);
  await press(page, ...LOWER);
  await press(page, ...UPPER);
  assert.equal((await taps(page)).length, 1, 'in a chat room: no tap');
  assert.equal((await ring(page)).float, false, 'in a chat room: no float');
  assert.deepEqual((await sent(page)).length, 1, 'in a chat room: nothing sent');
};
// T7 a tap is the free hand's: not while the stick or a key is held; a refusal is said once, a rate refusal is not, and neither is sent again.
const heldAndRefused = async page => {
  const [x, y] = LOWER;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 30);
  await page.evaluate(([px, py]) => { const w = document.getElementById('log'); for (const type of ['pointerdown', 'pointerup']) w.dispatchEvent(new PointerEvent(type, { pointerId: 9, clientX: px, clientY: py, bubbles: true, isPrimary: false })); }, UPPER);
  await page.mouse.up(); await page.clock.runFor(200);
  await page.mouse.move(...UPPER); await page.mouse.down(); await page.keyboard.down('KeyD'); await page.clock.runFor(200);
  await page.mouse.up(); // a key pressed before the finger lifts
  await page.keyboard.up('KeyD'); await page.clock.runFor(200);
  assert.deepEqual(await taps(page), [], 'no tap while the stick or a key is held');
  await press(page, ...UPPER);
  const id = () => page.evaluate(() => window.sent.at(-1).commandId);
  await page.evaluate(i => window.result({ action: 'explore_move', commandId: i, status: 'REJECTED', reasonCode: 'EXPLORE_NOT_STANDBY' }), await id());
  await press(page, ...UPPER);
  await page.evaluate(i => window.result({ action: 'explore_move', commandId: i, status: 'REJECTED', reasonCode: 'EXPLORE_RATE_LIMITED' }), await id());
  await page.clock.runFor(1000);
  assert.deepEqual([await page.evaluate(() => window.notes), (await taps(page)).length, await dirs(page)], [['EXPLORE_NOT_STANDBY'], 2, [0, null, 6, null]],
    'said once, nothing sent again');
};
// T8 玩家點居民搭話（12/26）：點到人就不走過去；拖曳、掛機中不會去問點到誰；沒點到人照舊走
const talks = async page => {
  await page.evaluate(() => { window.someone = true; });
  await press(page, ...UPPER);
  await press(page, ...LOWER);
  assert.deepEqual([await sent(page), await page.evaluate(() => window.asked)], [[], [UPPER, LOWER]], 'a tap on somebody walks nowhere');
  await press(page, ...UPPER, [[20, 0]]);
  await page.evaluate(() => window.x.update({ allowed: false, dir: null, near: [] }));
  await press(page, ...UPPER);
  assert.equal(await page.evaluate(() => window.asked.length), 2, 'a drag, 掛機中: nobody is asked');
  await page.evaluate(() => { window.someone = false; window.x.update({ allowed: true, dir: null, near: [] }); });
  await press(page, ...UPPER);
  assert.equal((await taps(page)).length, 1, 'nobody there: the tap walks');
};
// T9 走動的居民（12/30）：點到誰看按下那一刻，放開前人走開了也算；一次按壓只問一次，按著、滑動都不再問
const aimsAtPress = async page => {
  for (const [x, y] of [UPPER, LOWER]) {
    await page.evaluate(() => { window.someone = true; window.target = '按下時的人'; window.aims = []; window.got = []; });
    await page.mouse.move(x, y); await page.mouse.down();
    await page.evaluate(() => { window.target = '放開時的人'; });
    for (let k = 1; k < 6; k++) { await page.mouse.move(x + k, y); await page.clock.runFor(40); }
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(() => [window.got, window.aims]), [['按下時的人'], [[x, y]]], '按下那一刻的人，只問一次');
  }
};
const SCENARIOS = { aimsAtPress, talks, tapWalks, tapOrStick, floats, notUi, marks, farming, heldAndRefused };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`explore touch ${name}`, { timeout: 120000 }, () => run({}, scenario));

const mutate = (path, from, to) => { const source = read(path); assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return { [path]: source.replace(from, () => to) }; };
const MUTANTS = {
  tapWalksOver: [mutate(EXPLORE, 'if (person(x, y, aimed)) return true;', 'person(x, y, aimed);'), talks],
  aimAtRelease: [mutate(EXPLORE, 'tap(t.x, t.y, t.aimed)', 'tap(t.x, t.y, aim(t.x, t.y))'), aimsAtPress],
  slop13: [mutate(EXPLORE, 'DRAG_SLOP = 14', 'DRAG_SLOP = 13'), tapOrStick],
  slop15: [mutate(EXPLORE, 'DRAG_SLOP = 14', 'DRAG_SLOP = 15'), tapOrStick],
  tap599: [mutate(EXPLORE, 'TAP_MS = 600', 'TAP_MS = 599'), tapOrStick],
  tap601: [mutate(EXPLORE, 'TAP_MS = 600', 'TAP_MS = 601'), tapOrStick],
  tapNoPick: [mutate(EXPLORE, 'const cell = pick(x, y);', 'const cell = { x, y };'), tapWalks],
  tapOnDrag: [mutate(EXPLORE, "if (tapper !== null && event.pointerId === tapper.id && far(event, tapper)) tapper = null;\n    if (event.pointerId !== looker", "if (event.pointerId !== looker"), tapOrStick],
  tapOnCancel: [mutate(EXPLORE, "if (type === 'pointerup' && now() - t.t < TAP_MS)", 'if (now() - t.t < TAP_MS)'), tapOrStick],
  pictureOnly: [mutate(EXPLORE, "if (shown && !room && picture?.parentElement === win && pointer === null && press === null && looker === null) {", "if (shown && !room && pointer === null && press === null && looker === null) {"), notUi],
  areaWholeLeft: [mutate(EXPLORE, 'x < width * 0.5 && y > height * 0.45', 'x < width * 0.5'), notUi],
  areaTurnedHalf: [mutate(EXPLORE, ': x < width * 0.4)', ': x < width * 0.5)'), notUi],
  noFloat: [mutate(EXPLORE, "zone.classList.add('is-float');", ''), floats],
  floatStays: [mutate(EXPLORE, "    zone.classList.remove('is-float');\n", ''), floats],
  originCorner: [mutate(EXPLORE, 'origin = { x: press.x, y: press.y };', 'origin = (b => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 }))(zone.getBoundingClientRect());'), floats],
  cssNoFloat: [mutate(CSS, '.odin-explore-zone.is-float { left: calc(var(--fx) - 60px); top: calc(var(--fy) - 60px); bottom: auto; }', ''), floats],
  tapWhileHeld: [mutate(EXPLORE, 'if (!shown || pointer !== null || keys.size) return;\n    if (person', 'if (!shown) return;\n    if (person'), heldAndRefused],
  tapRefusalSilent: [mutate(EXPLORE, 'if (id === tapId && code && !QUIET.has(code)) notify(code);', ''), heldAndRefused],
  tapRefusalIsStick: [mutate(EXPLORE, ': command.commandId === tapId ? tapFailed : moveFailed)', ': moveFailed)'), heldAndRefused],
  pressInRoom: [mutate(EXPLORE, "if (shown && !room && picture?.parentElement === win", "if (shown && picture?.parentElement === win"), farming],
  pressWhenFarming: [mutate(EXPLORE, "if (shown && !room && picture?.parentElement === win && pointer === null && press === null && looker === null) {", "if (!room && picture?.parentElement === win && pointer === null && press === null && looker === null) {"), farming],
  markKeptOnHide: [mutate(EXPLORE, 'marker(show ? walkTo : null);', 'marker(walkTo);'), marks],
  markIgnored: [mutate(EXPLORE, 'mark(cell ? { x: cell[0], y: cell[1] } : null);', ''), marks],
  markOnWall: [mutate(STAGE, 'if (marked && Altitude.getCellType(marked.x, marked.y) & Altitude.TYPE.WALKABLE) GridSelector', 'if (marked) GridSelector'), marks],
  markNever: [mutate(STAGE, '    if (marked && Altitude', '    if (false && Altitude'), marks],
  pickNoOffset: [mutate(STAGE, 'Mouse.screen = { x: x - box.left, y: y - box.top,', 'Mouse.screen = { x, y,'), tapWalks],
  pickRounds: [mutate(STAGE, '{ x: Math.floor(at[0]), y: Math.floor(at[1]) }', '{ x: Math.round(at[0]), y: Math.round(at[1]) }'), tapWalks],
};
for (const [name, [served, scenario]] of Object.entries(MUTANTS)) void test(`explore touch mutant killed: ${name}`, { timeout: 120000 }, async () => {
  await assert.rejects(run(served, scenario), error => error?.code === 'ERR_ASSERTION', `survived: ${name}`);
});
