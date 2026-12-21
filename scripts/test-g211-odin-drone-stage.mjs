// G8L-211 城鎮空拍機第 1 包（g211-drone-cam PLAN §6 第 1 包驗收 10、16、§5.2 入口與結束條件）against the real sources in real Chromium (390x844, touch):
// odin-rbl-stage.mjs with the vendored Legacy Camera / Altitude / MapRenderer, odin-hunt-stage.mjs, odin-drone.mjs, odin-explore.mjs, odin-fullscreen.mjs,
// odin-eye.css, wired as app.js wires them (look -> cameraLook, zoom -> cameraZoom, drone -> stage.drone(), immersive -> stage.immersive,
// exploring -> Native's explore.allowed), Playwright's manual clock. The command channel is a recorder (post): while the drone flies, nothing the
// player does with the stick, a tap, a drag, two fingers or the keys sends a character command (驗收 10: 送出 0 筆); every way out (回到角色, the button,
// Esc, Native taking exploring away) gives Legacy's camera back exactly as it was: angle, zoom, their goals, the lens, the far plane, Legacy's fog, OccluderFade,
// the hero as target (驗收 16). Not exploring (掛機中), the same button is the hunt director, as before. Expected values: Legacy's own state read before
// the drone starts (not constants of ours). Every rule has a mutant below; each must turn a scenario red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const EXPLORE = 'odin-explore.mjs', STAGE = 'odin-rbl-stage.mjs', HUNT = 'odin-hunt-stage.mjs', FS = 'odin-fullscreen.mjs';
const W = 390, H = 844;
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/odin-eye.css"><body style="margin:0">
<main id="game"><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:${W}px;height:${H}px;margin:0;padding:0">
<div class="titlebar log-titlebar" style="position:absolute;left:0;top:0;right:0;height:40px"></div>
<div class="console" id="log" style="position:absolute;left:0;top:40px;right:0;bottom:0"></div>
</section></main><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/';
  Math.random = () => 0;
  // The phone's full screen without the element API (iPhone Safari: odin-fullscreen.mjs enterScreen's CSS layout): a script's click is no user gesture.
  document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined;
  const { createRblStage } = await import('/${STAGE}');
  const { createOdinExplore } = await import('/${EXPLORE}');
  const { createOdinFullscreen } = await import('/${FS}');
  const { default: MapRenderer } = await import(V + 'Renderer/MapRenderer.js');
  const { default: Camera } = await import(V + 'Renderer/Camera.js');
  const { default: Renderer } = await import(V + 'Renderer/Renderer.js');
  const { default: Session } = await import(V + 'Engine/SessionStorage.js');
  const { default: Altitude } = await import(V + 'Renderer/Map/Altitude.js');
  const { default: GraphicsSettings } = await import(V + 'Preferences/Graphics.js');
  const { default: Models } = await import(V + 'Renderer/Map/Models.js');
  Models.init = function () {}; // no GL here: the stage wraps it as it finds it (its collision job is what runs)
  MapRenderer.onRender = function (tick) { Camera.update(tick); }; // Legacy's frame, stood in (no map drawn): its Camera.update (MapRenderer.js:326)
  window.allowed = true;
  const stage = window.stage = createRblStage({ scope: { maps: ['prontera'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }), exploring: () => window.allowed });
  stage.canvas.className = 'odin-eye-layer';
  Object.assign(stage.canvas.style, { position: 'absolute', left: '0px', top: '0px', width: '${W}px', height: '${H}px', pointerEvents: 'none' });
  document.getElementById('win').append(stage.canvas);
  stage.size(${W}, ${H}, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open();
  window.remap = base => { feed.feed(undefined, base); MapRenderer.onLoad(); Renderer.render(MapRenderer.onRender); }; // 換圖：伺服器的 base ＋ Legacy 載完
  const cells = new Float32Array(400 * 400 * 5);
  for (let i = 0; i < 400 * 400; ++i) cells[i * 5 + 4] = Altitude.TYPE.WALKABLE;
  feed.feed(undefined, { k: 'base', map: 'prontera', self: { id: 10, kd: 'pc', cls: 0, x: 150, y: 150, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] } });
  Altitude.init({ width: 400, height: 400, cells });
  MapRenderer.onLoad(); Renderer.render(MapRenderer.onRender); // MapRenderer.js:647 registers its frame at a load
  // Legacy's MAP_MODELS merged vertices (MapLoader.js:539-604: 9 floats a vertex, GL [x, -height, y]): one flat roof far from the hero, so the
  // stage's collision map is built (in its Worker) and the drone flies; what it collides with is test-g211-odin-drone.mjs's.
  const roof = [[20, 20], [24, 20], [24, 24], [20, 20], [24, 24], [20, 24]].flatMap(([x, y]) => [x, -5, y, 0, 0, 0, 0, 0, 1]);
  Models.init(null, { buffer: new Float32Array(roof) });
  GraphicsSettings.occluderFade = 'fade'; // the player's own setting (Legacy's default is off): the drone turns it off and must give it back
  // The drone's controls as the page gets them (stage.drone()), with a recorder in between: what the stick, the keys and the lift buttons sent it.
  window.pads = [];
  const drone = () => { const p = stage.drone(); return p && { ...p, stick: (x, y) => { window.pads.push(['stick', x, y]); p.stick(x, y); }, lift: v => { window.pads.push(['lift', v]); p.lift(v); }, home: () => { window.pads.push(['home']); p.home(); } }; };
  window.sent = []; window.events = [];
  document.addEventListener('odin-drone', e => window.events.push(e.detail));
  window.x = createOdinExplore({ win: document.getElementById('win'), charId: () => 7, viewerToken: () => 'tok', storage: null, drone,
    camera: () => stage.cameraDirection(), look: (x, y) => stage.cameraLook(x, y), zoom: px => stage.cameraZoom(px),
    pick: (x, y) => stage.explorePick(x, y) ?? null, mark: cell => stage.exploreMark(cell),
    post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
  window.fs = createOdinFullscreen({ win: document.getElementById('win'), canvas: () => stage.canvas, left: () => stage.cameraReset(), immersive: on => stage.immersive(on), drone });
  // Legacy's camera as it is (not its goals only): what 驗收 16 compares before and after.
  window.cam = () => ({ angle: [...Camera.angle], angleFinal: [...Camera.angleFinal], zoom: Camera.zoom, zoomFinal: Camera.zoomFinal, vFov: Renderer.vFov,
    far: [Camera.projection[10], Camera.projection[14]], fog: JSON.stringify(MapRenderer.fog), fade: GraphicsSettings.occluderFade, hero: Camera.target === Session.Entity });
  window.d = () => ({ ...stage.diagnostics().drone, director: stage.diagnostics().immersive.on, pad: Boolean(stage.drone()) });
  window.ui = () => ({ pad: document.querySelector('.odin-drone-pad')?.hidden === false, pressed: document.querySelector('.odin-fs-immersive')?.getAttribute('aria-pressed'), notice: document.querySelector('.odin-drone-notice') });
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
    for (let i = 0; i < 100 && !(await page.evaluate(() => window.d().ready)); i++) await new Promise(ok => setTimeout(ok, 50)); // the Worker's own (real) time
    assert.equal(await page.evaluate(() => window.d().ready), true, 'the collision map is built');
    await page.evaluate(() => window.x.update({ allowed: true, dir: null, near: [] }));
    await page.clock.runFor(1000);
    await scenario(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); overrides = {}; }
}
const press = (page, name) => page.evaluate(n => { const b = document.querySelector(n); return b.hidden ? null : (b.click(), true); }, name);
const cam = page => page.evaluate(() => window.cam());
const d = page => page.evaluate(() => window.d());
const ui = page => page.evaluate(() => { const u = window.ui(); return { pad: u.pad, pressed: u.pressed, notice: u.notice ? !u.notice.hidden : false }; });
const manual = async page => { for (let k = 0; k < 2; k++) { assert.equal(await press(page, '.odin-fs-immersive'), true); await page.clock.runFor(100); } }; // town-auto：第一下是自動探索，第二下才是手動（主動探索）
async function fly(page) {
  assert.equal(await press(page, '.odin-fs-full'), true); await page.clock.runFor(100);
  await finger(page, ...UPPER, [[30, 0], [70, 0]], 100); await page.clock.runFor(3000); // the player turned Legacy's camera first (not the map entry's)
  const was = await cam(page);
  assert.notEqual(was.angle[1], 0, 'turned: what comes back is the player camera, not a reset');
  await manual(page); await page.clock.runFor(500);
  assert.deepEqual([(await d(page)).on, (await d(page)).director, (await ui(page)).pressed, (await ui(page)).pad], [true, false, 'true', true], 'town + exploring: the button is the drone, with its pad');
  return was;
}
async function finger(page, x, y, steps = [], hold = 50) {
  await page.mouse.move(x, y); await page.mouse.down();
  for (const [dx, dy] of steps) { await page.mouse.move(x + dx, y + dy); await page.clock.runFor(16); }
  await page.clock.runFor(hold);
  await page.mouse.up(); await page.clock.runFor(200);
}
const LOWER = [120, 650], UPPER = [300, 250]; // the stick's area (lower left) and the picture above it

// D1 (驗收 10) flying sends no character command: the stick and the keys drive the drone (a vector, screen right/down), a tap walks nobody, a drag
// and two fingers are the drone's; Space / Shift lift it, the pad's 上升 / 下降 too. The recorder of the command channel stays empty.
const noCommands = async page => {
  await fly(page);
  await finger(page, ...LOWER, [[0, -20], [0, -60]], 400);
  const sticks = await page.evaluate(() => window.pads.filter(p => p[0] === 'stick'));
  assert.ok(sticks.some(([, x, y]) => x === 0 && y < -0.5), `the stick drove the drone forward: ${JSON.stringify(sticks)}`);
  assert.deepEqual(sticks.at(-1), ['stick', 0, 0], 'let go: the drone stops');
  await finger(page, ...UPPER); // a tap
  await finger(page, ...UPPER, [[40, 0], [80, 10]], 200); // a drag
  for (const [code, want] of [['KeyW', [0, -1]], ['KeyD', [1, 0]]]) {
    await page.keyboard.down(code); await page.clock.runFor(200);
    assert.deepEqual((await page.evaluate(() => window.pads.filter(p => p[0] === 'stick').at(-1))).slice(1), want, code + ' drives the drone');
    await page.keyboard.up(code); await page.clock.runFor(200);
  }
  await page.keyboard.down('Space'); await page.clock.runFor(100); await page.keyboard.up('Space');
  await page.keyboard.down('ShiftLeft'); await page.clock.runFor(100); await page.keyboard.up('ShiftLeft');
  const up = await page.evaluate(() => { const r = document.querySelector('.odin-drone-up').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.mouse.move(...up); await page.mouse.down(); await page.clock.runFor(100); await page.mouse.up(); await page.clock.runFor(100);
  assert.deepEqual(await page.evaluate(() => window.pads.filter(p => p[0] === 'lift').map(p => p[1])), [1, 0, -1, 0, 1, 0], 'Space, Shift, 上升: held lifts, let go 0');
  assert.deepEqual(await page.evaluate(() => window.sent), [], '驗收 10：飛行中送出的角色指令 0 筆');
  assert.equal((await d(page)).on, true);
};
// D2 (驗收 16) every way back gives Legacy's camera back as it was: 回到角色 (the pad), the button, Esc. 回到角色 and Esc are the stage ending it on its
// own: the button is let go too. After, the stick walks again (one command).
const restores = async page => {
  for (const how of ['home', 'button', 'esc']) {
    const was = await fly(page);
    await finger(page, ...UPPER, [[60, 0], [120, 40]], 300); await page.clock.runFor(1500); // turned and flown a while
    const mid = await cam(page);
    assert.notDeepEqual(mid.angle, was.angle, `${how}: the drone has the camera`);
    assert.equal(mid.fade, 'off', `${how}: OccluderFade off while flying (an eye in the air sees no hero to fade for)`);
    const [fogWas, fogMid] = [JSON.parse(was.fog), JSON.parse(mid.fog)], up = (await d(page)).pose.h; // Legacy's fog is from the eye: in the air it starts that much farther
    assert.ok(up > 10 && Math.abs(fogMid.near - fogWas.near - up) < 3 && Math.abs(fogMid.far - fogWas.far - up) < 3, `${how}: fog lifted by the height (${JSON.stringify([fogWas, fogMid, up])})`);
    if (how === 'home') assert.equal(await press(page, '.odin-drone-home'), true);
    else if (how === 'button') assert.equal(await press(page, '.odin-fs-immersive'), true);
    else { await page.keyboard.down('Escape'); await page.keyboard.up('Escape'); }
    await page.clock.runFor(100);
    assert.deepEqual([(await d(page)).pad, (await ui(page)).pressed, (await ui(page)).pad], [false, 'false', false], `${how}: the button and the pad let go at once`);
    assert.notDeepEqual((await cam(page)).angle, was.angle, `${how}: town-auto 滑回去，不硬切`);
    await page.clock.runFor(3000); // DRONE.land：最長 2.8 秒
    assert.deepEqual(await cam(page), was, `${how}: Legacy's camera as it was (angle, zoom, goals, lens, far, fog, OccluderFade, the hero)`);
    assert.deepEqual([(await d(page)).on, (await d(page)).pad, (await ui(page)).pressed, (await ui(page)).pad], [false, false, 'false', false], `${how}: off, the button let go`);
    await page.clock.runFor(1000);
    assert.deepEqual(await cam(page), was, `${how}: and it stays (no reset to the map entry)`);
    assert.equal(await press(page, '.odin-fs-close'), true); await page.clock.runFor(100);
  }
  await finger(page, ...LOWER, [[0, -20], [0, -60]], 400);
  assert.ok((await page.evaluate(() => window.sent)).some(s => s.action === 'explore_move'), 'landed: the stick walks the hero again');
};
// D3 (PLAN §5.2) not exploring (掛機中, another device): the button is the hunt director as before, no pad. Exploring taken away while flying:
// the drone ends on its own (the camera back, the button let go).
const entry = async page => {
  await page.evaluate(() => { window.allowed = false; });
  assert.equal(await press(page, '.odin-fs-full'), true); await page.clock.runFor(100);
  assert.equal(await press(page, '.odin-fs-immersive'), true); await page.clock.runFor(500);
  assert.deepEqual([(await d(page)).on, (await d(page)).director, (await d(page)).pad, (await ui(page)).pad], [false, true, false, false], 'not exploring: the hunt director');
  assert.equal(await press(page, '.odin-fs-immersive'), true); await page.clock.runFor(100);
  assert.equal(await press(page, '.odin-fs-close'), true); await page.clock.runFor(100);
  await page.evaluate(() => { window.allowed = true; });
  await page.clock.runFor(3000); // Legacy's own zoom ease back to the map entry (Camera.init) settles first: what is compared is a camera at rest
  const was = await fly(page);
  await page.clock.runFor(1000);
  await page.evaluate(() => { window.allowed = false; });
  await page.clock.runFor(200);
  assert.deepEqual([(await d(page)).on, (await ui(page)).pressed, (await ui(page)).pad], [false, 'false', false], 'exploring taken away: the drone ends, the button let go');
  assert.deepEqual(await cam(page), was, 'and the camera is back as it was');
  assert.deepEqual(await page.evaluate(() => window.events.map(e => [e.on, e.auto])), [[true, false], [true, false], [false, true]], 'the page heard: on (自動), on (主動), then off on its own');
};

// town-auto（使用者 12/22）：同一顆鈕三段（自動 → 主動 → 角色視角）、自動中真的手指拖曳不中斷、停手交還、點一下不算、各種離開都收乾淨。
const state = page => page.evaluate(() => { const v = s => { const n = document.querySelector(s); return Boolean(n && n.getClientRects().length); }, a = window.d().auto, b = document.querySelector('.odin-fs-immersive');
  return { stage: b.firstElementChild.dataset.stage ?? '', label: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed'), stick: v('.odin-explore-stick'), up: v('.odin-drone-up'), home: v('.odin-drone-home'), tour: v('.odin-tour'), auto: a.on, hand: a.hand, landing: a.landing, on: window.d().on, moves: a.pilot?.moves ?? 0 }; });
const pose = page => page.evaluate(() => window.d().pose);
const moved = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.h - b.h);
async function swipe(page, x, y, steps) { // 真的觸控（CDP），不是滑鼠
  const cdp = await page.context().newCDPSession(page), at = (px, py) => [{ x: px, y: py, id: 7 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x, y) });
  for (const [dx, dy] of steps) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x + dx, y + dy) }); await page.clock.runFor(33); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.clock.runFor(33); await cdp.detach();
}
async function auto(page) {
  assert.equal(await press(page, '.odin-fs-full'), true); await page.clock.runFor(3100);
  const was = await cam(page); assert.equal(await press(page, '.odin-fs-immersive'), true); await page.clock.runFor(200);
  return was;
}
const three = async page => {
  const was = await auto(page); let s = await state(page);
  assert.deepEqual([s.stage, s.pressed, s.auto, s.stick, s.up, s.home, s.tour], ['自動', 'true', true, false, false, true, false], '第一段：馬上自動飛，沒有搖桿、升降、教學');
  assert.match(s.label, /沉浸探索：自動中/);
  assert.notDeepEqual((await cam(page)).vFov, 45, '從角色視角的鏡片滑過去，不硬切');
  const a = await pose(page); await page.clock.runFor(8000); assert.ok(moved(a, await pose(page)) > 5, '不碰也在飛');
  await swipe(page, 90, 640, [[0, 0]]); assert.equal((await state(page)).hand, false, '點一下不算'); // 左下角：主動探索時那裡是搖桿
  const y0 = (await pose(page)).yaw; await swipe(page, 90, 640, Array.from({ length: 12 }, (_, k) => [k * 14, 0])); s = await state(page);
  assert.deepEqual([s.auto, s.hand], [true, true], '拖曳：換玩家看，自動沒停'); assert.ok(Math.abs((await pose(page)).yaw - y0) > 25, '左下角也轉得動');
  await page.clock.runFor(300); const b = await pose(page); await page.clock.runFor(3000); const c = await pose(page); assert.ok(moved(b, c) > 0.5, '拖著、停手時路線照飛'); assert.ok(Math.abs(c.yaw - b.yaw) < 0.5, '4 秒內是玩家的視角');
  await page.clock.runFor(4000); assert.equal((await state(page)).hand, false, '停手 4 秒＋ 3 秒內轉回自動');
  await press(page, '.odin-fs-immersive'); await page.clock.runFor(300); s = await state(page);
  assert.deepEqual([s.stage, s.auto, s.on, s.stick, s.up], ['主動', false, true, true, true], '第二段：主動探索，搖桿出來');
  await page.clock.runFor(3000); const p = await pose(page); await page.clock.runFor(40000); s = await state(page); assert.ok(moved(p, await pose(page)) < 0.3 && !s.auto, '主動放著 40 秒：不自己接手');
  await press(page, '.odin-fs-immersive'); await page.clock.runFor(200); s = await state(page); assert.deepEqual([s.stage, s.pressed, s.landing], ['', 'false', true], '第三段：滑回角色');
  await page.clock.runFor(3000); assert.deepEqual(await cam(page), was, '滑完就是原來的角色視角'); assert.deepEqual(await page.evaluate(() => window.sent), [], '三段都沒有送角色指令');
};
const leaves = async page => {
  for (const how of ['app', 'close', 'exploring', 'map']) for (const manualToo of how === 'app' ? [false] : [false, true]) {
    await auto(page); await page.clock.runFor(4000); if (manualToo) { await press(page, '.odin-fs-immersive'); await page.clock.runFor(200); }
    if (how === 'app') { // 切出 App 一分鐘：畫面停住，回來接著飛
      const a = await pose(page); await page.clock.fastForward(60000); await page.clock.runFor(33); assert.ok(moved(a, await pose(page)) < 4, '回來不快轉'); const n = await pose(page); await page.clock.runFor(4000);
      assert.ok((await state(page)).auto && moved(n, await pose(page)) > 1, '照原本那一段繼續飛'); await press(page, '.odin-fs-close');
    } else if (how === 'close') await press(page, '.odin-fs-close');
    else if (how === 'exploring') { await page.evaluate(() => { window.allowed = false; }); await page.clock.runFor(100); await page.evaluate(() => { window.allowed = true; }); } // 死亡、開始狩獵：Native 收回可探索
    else await page.evaluate(() => { window.remap({ k: 'base', map: 'prontera', self: { id: 10, kd: 'pc', cls: 0, x: 60, y: 60, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] } }); });
    await new Promise(ok => setTimeout(ok, 300)); await page.clock.runFor(600); const s = await state(page);
    assert.deepEqual([s.on, s.auto, s.landing, s.stage, s.pressed, (await cam(page)).hero, (await cam(page)).fade === 'off'], [false, false, false, '', 'false', true, false], `${how}${manualToo ? '（主動）' : '（自動）'}：收乾淨`);
    await press(page, '.odin-fs-close'); await page.clock.runFor(200);
  }
};
const noWorker = async page => { // 柱高圖的 Worker 壞掉：用粗的，按了照樣飛
  assert.equal((await d(page)).coarse, true); await auto(page); const a = await pose(page); await page.clock.runFor(10000);
  assert.ok((await state(page)).moves > 0 && moved(a, await pose(page)) > 5, '沒有 Worker、沒有烘焙表也飛');
};

const SCENARIOS = { noCommands, restores, entry, three, leaves };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`drone stage: ${name}`, { timeout: 180000 }, () => run({}, scenario));

SCENARIOS.noWorker = noWorker;
void test('drone stage: noWorker', { timeout: 180000 }, () => run({ 'odin-drone-worker.mjs': 'throw 1;' }, noWorker));

// [名稱, 檔, 原文（檔內恰一次）, 變異, 該殺它的情境]
const MUTANTS = [
  ['放開搖桿在空拍機時照樣叫人物走', EXPLORE, "    if (fly()) { beat(); return; } // 空拍機：放開搖桿是停空拍機，不叫人物走\n", '', 'noCommands'],
  ['點地在空拍機時照樣走', EXPLORE, '    if (pad()) return; // 空拍機：點地不叫人物走\n', '', 'noCommands'],
  ['WASD 在空拍機時照樣走', EXPLORE, 'if (pointer === null && !fly(p)) steer(keysDir(keys, camera()));', 'if (pointer === null) steer(keysDir(keys, camera()));', 'noCommands'],
  ['Space 不升', EXPLORE, "if (p && Object.hasOwn(DRONE_KEYS, event.code)) {", 'if (false) {', 'noCommands'],
  ['結束不還原角度', HUNT, 'Camera.angle.set(before.angle); ', '', 'restores'],
  ['結束不還原 zoom', HUNT, 'Camera.zoom = before.zoom; ', '', 'restores'],
  ['結束不還原鏡片', HUNT, 'project(before.fov); before = null;', 'before = null;', 'restores'],
  ['結束不還原 OccluderFade', HUNT, 'drone.stop(); wanted = false; landed = auto; fadeBack();', 'drone.stop(); wanted = false; landed = auto;', 'restores'],
  ['結束不跟回人物', HUNT, '    if (Session.Entity) Camera.setTarget(Session.Entity);\n    if (!told)', '    if (!told)', 'restores'],
  ['關掉時照舊重設成地圖入口', STAGE, '      if (flew) return;\n', '', 'restores'],
  ['霧不跟高度', HUNT, '    const [x, y, h] = out.view.eye; fogUp(Math.max(0, h - safe(() => Altitude.getCellHeight(x, y), 0)));\n', '', 'restores'],
  ['結束不還原霧', HUNT, 'fadeBack(); fogDown();', 'fadeBack();', 'restores'],
  ['回到角色不放開沉浸鈕', FS, 'if (event.detail?.auto && directed) off(); else paint();', 'paint();', 'restores'],
  ['不能探索也開空拍機', HUNT, 'if (on && exploring() && droneStart(tick)) return;', 'if (on && droneStart(tick)) return;', 'entry'],
  ['第一段不是自動', HUNT, '    drone.explore(true); // 按鈕第一段＝自動探索\n', '', 'three'],
  ['第二下直接回角色', FS, "    if (p?.auto?.()) { p.explore(false); gyroSum = [0, 0]; paint(); return; }", '', 'three'],
  ['自動中左下角還是搖桿', EXPLORE, '!piloted() && stickArea(event.clientX', 'stickArea(event.clientX', 'three'],
  ['離開全螢幕用滑的（鏡頭留在天上）', STAGE, 'immersive.set(false, Renderer.tick, true);', 'immersive.set(false);', 'leaves'],
  ['飛行中被收回探索不結束', HUNT, '    if (!exploring() && !drone.landing()) { droneEnd(true); return false; }\n', '', 'entry'],
];
for (const [name, file, from, to, scenario] of MUTANTS) void test(`mutant killed: ${name}`, { timeout: 180000 }, async () => {
  const source = read(file);
  assert.equal(source.split(from).length, 2, `anchor must be in ${file} exactly once: ${from}`);
  await assert.rejects(run({ [file]: source.replace(from, () => to) }, SCENARIOS[scenario]), `SURVIVED: ${name}`);
});
