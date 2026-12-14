// G8L-211 空拍機體感（drone-gyro；使用者 12/10「歪手機轉鏡頭」）against the real sources in real Chromium (390x844, touch)：odin-rbl-stage.mjs＋vendored Legacy
// Camera／MapRenderer、odin-hunt-stage.mjs、odin-drone.mjs、odin-explore.mjs、odin-fullscreen.mjs、odin-eye.css，接法同 test-g211-odin-drone-stage.mjs（同一段頁面，
// 逐字沿用；唯一差別：錄音機包 pad 時其餘成員（turn、gyro、GYRO）照 app.js 原樣透傳）。手機用合成的 deviceorientation／devicemotion 事件（60 Hz、Playwright 假時鐘）；iOS 13+ 的 requestPermission 用頁面裝上的替身（記下是否在使用者手勢裡被呼叫）。
// 指令通道是錄音機（post）：體感操作送出的角色指令必須 0 筆。期望值出處：工作單（預設關、iOS 在點擊裡問、拒絕提示保持關、開的當下＝正前方、再按歸零、靈敏度存
// localStorage、直式／橫式）＋GyroWiki 自然靈敏度（手機轉 θ、鏡頭轉 θ×靈敏度）；橫式的裝置軸照 W3C DeviceOrientation（screen.orientation.angle 90＝逆時針）。
// 每條規則有變異，每個都必須讓一個情境變紅。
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
  window.pads = []; window.speeds = []; window.speedSeen = () => window.speeds.at(-1);
  const drone = () => { const p = stage.drone(); return p && { ...p, stick: (x, y) => { window.pads.push(['stick', x, y]); p.stick(x, y); }, lift: v => { window.pads.push(['lift', v]); p.lift(v); }, home: () => { window.pads.push(['home']); p.home(); }, speed: v => { window.speeds.push(v); return p.speed(v); } }; };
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
  // drone-gyro：iOS 13+ 的權限（Chromium 沒有 requestPermission：ios(結果) 才裝上，記下被呼叫時是不是在使用者手勢裡）；合成的方向／角速度事件（60 Hz，假時鐘）。
  window.asked = [];
  // 頁面上掛著幾個 devicemotion／deviceorientation 監聽（關掉體感要拆乾淨：留著每筆事件都要付成本）
  window.listening = { devicemotion: 0, deviceorientation: 0 };
  for (const [k, d] of [['addEventListener', 1], ['removeEventListener', -1]]) { const orig = window[k].bind(window); window[k] = (type, fn, o) => { if (type in window.listening) window.listening[type] += d; return orig(type, fn, o); }; }
  window.ios = perm => { for (const E of [DeviceMotionEvent, DeviceOrientationEvent]) E.requestPermission = () => { window.asked.push([E.name, navigator.userActivation.isActive]); return Promise.resolve(perm); }; };
  window.android = () => { for (const E of [DeviceMotionEvent, DeviceOrientationEvent]) E.requestPermission = undefined; }; // 沒有 requestPermission 的瀏覽器（Chromium 自己有一個、無頭回 denied）
  window.hold = (beta, gamma) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma }));
  // 感測器像真手機一樣一直以 60 Hz 送（靜止＝0），spin 只在 ms 內換成給的角速度
  let rr = { alpha: 0, beta: 0, gamma: 0 };
  setInterval(() => window.dispatchEvent(new DeviceMotionEvent('devicemotion', { rotationRate: rr, interval: 16 })), 16);
  window.spin = (r, ms) => { rr = r; setTimeout(() => { rr = { alpha: 0, beta: 0, gamma: 0 }; }, ms); };
  window.gy = () => { const b = document.querySelector('.odin-drone-gyro'), s = document.querySelector('.odin-drone-sens'), h = document.querySelector('.odin-fs-hint');
    return { shown: Boolean(b) && !b.closest('[hidden]'), pressed: b?.getAttribute('aria-pressed') ?? null, sens: !s || s.hidden ? null : s.textContent, hint: h?.textContent ?? null }; };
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

async function run(served, scenario, setup = null) {
  overrides = served;
  const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true });
  const page = await context.newPage();
  if (setup) await page.addInitScript(setup); // 頁面載入前（例：上次存的靈敏度）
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
async function fly(page) {
  assert.equal(await press(page, '.odin-fs-full'), true); await page.clock.runFor(100);
  await finger(page, ...UPPER, [[30, 0], [70, 0]], 100); await page.clock.runFor(3000); // the player turned Legacy's camera first (not the map entry's)
  const was = await cam(page);
  assert.notEqual(was.angle[1], 0, 'turned: what comes back is the player camera, not a reset');
  assert.equal(await press(page, '.odin-fs-immersive'), true); await page.clock.runFor(500);
  assert.deepEqual([(await d(page)).on, (await d(page)).director, (await ui(page)).pressed, (await ui(page)).pad], [true, false, 'true', true], 'town + exploring: the button is the drone, with its pad');
  return was;
}
async function finger(page, x, y, steps = [], hold = 50) {
  await page.mouse.move(x, y); await page.mouse.down();
  for (const [dx, dy] of steps) { await page.mouse.move(x + dx, y + dy); await page.clock.runFor(16); }
  await page.clock.runFor(hold);
  await page.mouse.up(); await page.clock.runFor(200);
}
const UPPER = [300, 250]; // the picture above the stick

const gy = page => page.evaluate(() => window.gy());
const yawPitch = async page => { const p = (await d(page)).pose; return [p.yaw, p.pitch]; };
// 用真的手指按體感鈕（iOS 的 requestPermission 要在使用者手勢裡）
const tapGyro = async (page, name = '.odin-drone-gyro') => {
  const at = await page.evaluate(n => { const r = document.querySelector(n).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, name);
  await page.mouse.click(...at); await page.clock.runFor(100);
};
// 合成「手機轉了多少」：直式直立拿著（beta 90），繞世界上方往左轉 rate°/s 持續 ms
const turnLeft = async (page, rate, ms = 1000, rr = { alpha: 0, beta: 0, gamma: rate }) => { await page.evaluate(([r, m]) => window.spin(r, m), [rr, ms]); await page.clock.runFor(ms + 50); };
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);

// G1 iOS 允許：預設關；按下在這一下裡問兩個權限 → 開；手機往左轉 30° → 鏡頭往左 30°（靈敏度 1）、俯仰不動；再按 → 關、鏡頭回開的當下（歸零）、之後再轉不動。
// 全程沒有角色指令。
const grant = async page => {
  await fly(page);
  assert.deepEqual(await gy(page), { shown: true, pressed: 'false', sens: '1×', hint: null }, '空拍機開著：體感鈕在、預設關；速度檔（R3 起一直在）1×');
  await page.evaluate(() => window.ios('granted'));
  await tapGyro(page);
  assert.deepEqual(await page.evaluate(() => window.asked), [['DeviceMotionEvent', true], ['DeviceOrientationEvent', true]], 'iOS：兩個權限都在點擊手勢裡問');
  assert.deepEqual(await gy(page), { shown: true, pressed: 'true', sens: '1×', hint: null }, '允許 → 開');
  assert.deepEqual(await page.evaluate(() => window.listening), { devicemotion: 1, deviceorientation: 1 }, '開：兩個監聽');
  await page.evaluate(() => window.hold(90, 0));
  const [y0, p0] = await yawPitch(page);
  await turnLeft(page, 30); await page.clock.runFor(4000);
  const [y1, p1] = await yawPitch(page);
  near(wrap(y1 - y0), 45, 1, '手機往左 30° → 鏡頭偏航 +45（R3：1× ＝ 體感基準 1.5）'); near(p1, p0, 0.3, '俯仰不動');
  await tapGyro(page); await page.clock.runFor(4000);
  assert.equal((await gy(page)).pressed, 'false', '再按：關');
  assert.deepEqual(await page.evaluate(() => window.listening), { devicemotion: 0, deviceorientation: 0 }, '關：監聽拆乾淨');
  near(wrap((await yawPitch(page))[0] - y0), 0, 0.5, '歸零：回到開的當下');
  await turnLeft(page, 30); await page.clock.runFor(2000);
  near(wrap((await yawPitch(page))[0] - y0), 0, 0.5, '關了：再轉手機鏡頭不動（監聽已拆）');
  assert.deepEqual(await page.evaluate(() => window.sent), [], '體感操作送出的角色指令 0 筆');
};
// G2 iOS 拒絕：提示、保持關、轉手機鏡頭不動。
const deny = async page => {
  await fly(page);
  await page.evaluate(() => window.ios('denied'));
  await tapGyro(page);
  const g = await gy(page);
  assert.equal(g.pressed, 'false', '拒絕：保持關'); assert.match(g.hint ?? '', /體感沒有開/, '拒絕：提示');
  await page.evaluate(() => window.hold(90, 0));
  const [y0] = await yawPitch(page);
  await turnLeft(page, 30); await page.clock.runFor(2000);
  near(wrap((await yawPitch(page))[0] - y0), 0, 0.3, '拒絕：轉手機鏡頭不動');
  assert.deepEqual(await page.evaluate(() => window.sent), []);
};
// G3 橫式（screen.orientation.angle 90，手機逆時針轉、頂端朝左；Android：沒有 requestPermission，按下就開）：繞世界上方（＝裝置 x 軸）往左轉 30° → 偏航 +30；
// 往前傾 20°（繞螢幕 −x＝裝置 +y；往後仰會先碰到既有的不露白俯仰下限）→ 低頭 20（俯仰 +20）。
// 最後躺著（螢幕朝下）再往左轉 30°：player space 仍是偏航 +30。
const landscape = async page => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  assert.equal(await page.evaluate(() => screen.orientation.angle), 90);
  await fly(page);
  await page.evaluate(() => window.android());
  await tapGyro(page);
  assert.equal((await gy(page)).pressed, 'true', 'Android：按下就開');
  await page.evaluate(() => window.hold(0, -90)); // 橫式直立：裝置的「上」＝ +x
  const [y0, p0] = await yawPitch(page);
  await turnLeft(page, 30, 1000, { alpha: 0, beta: 30, gamma: 0 }); await page.clock.runFor(4000);
  const [y1, p1] = await yawPitch(page);
  near(wrap(y1 - y0), 45, 1, '橫式：往左 30° → 偏航 +45（R3）'); near(p1, p0, 0.3, '橫式：偏航時俯仰不動');
  await turnLeft(page, 20, 1000, { alpha: 0, beta: 0, gamma: 20 }); await page.clock.runFor(4000);
  const [y2, p2] = await yawPitch(page);
  near(p2 - p1, 30, 1, '橫式：往前傾 20° → 低頭 30（R3）'); near(wrap(y2 - y1), 0, 0.3, '橫式：俯仰時偏航不動');
  // 躺著舉在臉上（螢幕朝下，裝置的「上」＝ −z）：繞世界上方往左轉 30°＝繞裝置 −z，player space 仍是偏航 +30（不看方向事件就變 0）
  await page.evaluate(() => window.hold(180, 0));
  await turnLeft(page, 30, 1000, { alpha: -30, beta: 0, gamma: 0 }); await page.clock.runFor(4000);
  near(wrap((await yawPitch(page))[0] - y2), 45, 1, '橫式躺著：往左 30° → 偏航 +45（R3）');
};
// G4 速度檔（R3）：點一下換下一檔（1 → 1.5），存 localStorage；往左轉 30° → 67.5°（1.5 × 1.5）。回到角色：體感跟著關；再飛一次預設關、檔位還在。
const sens = async page => {
  await fly(page);
  await page.evaluate(() => window.android());
  await tapGyro(page); await tapGyro(page, '.odin-drone-sens');
  assert.equal((await gy(page)).sens, '1.5×');
  assert.equal(await page.evaluate(() => localStorage.getItem('ghost-island.odin-drone-speed.v1')), '1.5', '存 localStorage');
  await page.evaluate(() => window.hold(90, 0));
  const [y0] = await yawPitch(page);
  await turnLeft(page, 30); await page.clock.runFor(5000);
  near(wrap((await yawPitch(page))[0] - y0), 67.5, 1.5, '速度 1.5：30° → 67.5°');
  assert.equal(await press(page, '.odin-drone-home'), true); await page.clock.runFor(200);
  assert.equal((await d(page)).on, false);
  await turnLeft(page, 30); // 空拍機結束後的事件：不丟錯、不動 Legacy 鏡頭
  assert.equal(await press(page, '.odin-fs-close'), true); await page.clock.runFor(100);
  await fly(page);
  assert.deepEqual(await gy(page), { shown: true, pressed: 'false', sens: '1.5×', hint: null }, '再飛：體感預設關、速度檔還在');
  await tapGyro(page);
  assert.equal((await gy(page)).sens, '1.5×', '檔位還在');
};
// G5 存過的檔位（上次 2×）：新頁面讀回來；往左 20°/s 轉 1 秒 → 60°（20 × 1.5 × 2）。
const stored = async page => {
  await fly(page);
  await page.evaluate(() => window.ios('granted'));
  await tapGyro(page);
  assert.equal((await gy(page)).sens, '2×', '讀回 localStorage');
  await page.evaluate(() => window.hold(90, 0));
  const [y0] = await yawPitch(page);
  await turnLeft(page, 20); await page.clock.runFor(7000);
  near(wrap((await yawPitch(page))[0] - y0), 60, 1.5, '速度 2：20° → 60°');
};

// G6 速度檔不靠體感（R3）：沒開體感也在；點一下循環 1× → 1.5× → 2× → 1×；存 localStorage；舞台的空拍機收到同一檔。
const speed = async page => {
  await fly(page);
  assert.equal((await gy(page)).sens, '1×', '沒開體感也看得到速度檔');
  const labels = [];
  for (let i = 0; i < 4; i++) { await tapGyro(page, '.odin-drone-sens'); labels.push((await gy(page)).sens); }
  assert.deepEqual(labels, ['1.5×', '2×', '1×', '1.5×'], '循環 1 → 1.5 → 2 → 1');
  assert.equal(await page.evaluate(() => localStorage.getItem('ghost-island.odin-drone-speed.v1')), '1.5', '存 localStorage');
  assert.equal(await page.evaluate(() => window.speedSeen()), 1.5, '舞台的空拍機收到同一檔（飛行＋轉視角共用）');
};

// G7 存過 2×：一開空拍機（沒碰任何鈕）鈕上就是 2×，舞台的空拍機也已經是 2×。
const resume = async page => {
  await fly(page);
  assert.equal((await gy(page)).sens, '2×', '存過的檔位一開就在');
  assert.equal(await page.evaluate(() => window.speedSeen()), 2, '舞台的空拍機一開就是 2×');
};

// G6 R2（使用者 12/10）：新手提示字（按住拖動移動…）不准和右下任何空拍機按鈕重疊。空拍機開、體感開（回到角色／體感／靈敏度／上升／下降全在），提示字顯示，量矩形。
const rectsOf = page => page.evaluate(() => {
  const box = n => { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
  const hint = document.querySelector('.odin-explore-hint');
  return { hint: box(hint), buttons: [...document.querySelectorAll('.odin-drone-pad > button')].filter(b => !b.hidden).map(b => [b.className, box(b)]) };
});
const hintClear = async page => {
  await fly(page);
  await page.evaluate(() => window.ios('granted')); await tapGyro(page);
  await page.evaluate(() => { document.querySelector('.odin-explore-hint').hidden = false; });
  const { hint, buttons } = await rectsOf(page);
  assert.ok(buttons.length >= 5, `按鈕欄五顆都在（${buttons.length}）`);
  for (const [name, b] of buttons) assert.ok(hint[2] <= b[0] || b[2] <= hint[0] || hint[3] <= b[1] || b[3] <= hint[1], `提示字 ${hint} 與按鈕 ${name} ${b} 相交`);
  assert.ok(hint[2] <= W, '提示字沒超出畫面右緣');
  const contrast = await page.locator('.odin-explore-hint').evaluate(n => {
    const { color, backgroundColor } = getComputedStyle(n);
    const channels = s => s.match(/[\d.]+/g).map(Number);
    const [r, g, b, a = 1] = channels(backgroundColor);
    const luminance = rgb => rgb.reduce((sum, value, i) => {
      const s = value / 255;
      return sum + (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
    }, 0);
    // A pure white map pixel maximizes the luminance of the translucent dark backing.
    return (luminance(channels(color).slice(0, 3)) + 0.05) / (luminance([r, g, b].map(c => c * a + 255 * (1 - a))) + 0.05);
  });
  console.log(`底部提示在白底的文字對比 ${contrast.toFixed(2)}:1`);
  assert.ok(contrast >= 4.5, `提示對比至少 4.5:1，實測 ${contrast.toFixed(2)}:1`);
  // R3：提示字旁的「?」也不准壓到任何按鈕、也不壓到提示字
  const help = await page.evaluate(() => { const n = document.querySelector('.odin-explore-help'), r = n.getBoundingClientRect(); return { hidden: n.hidden, box: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] }; });
  assert.equal(help.hidden, false, '空拍機開著：「?」在');
  for (const selector of ['.odin-explore-help', '.odin-explore-stick']) {
    const backing = await page.locator(selector).evaluate(n => getComputedStyle(n).backgroundColor);
    assert.notEqual(backing, 'rgba(0, 0, 0, 0)', `${selector} 使用工具列的深色玻璃底`);
  }
  for (const [name, b] of [...buttons, ['hint', hint]]) assert.ok(help.box[2] <= b[0] || b[2] <= help.box[0] || help.box[3] <= b[1] || b[3] <= help.box[1], `「?」${help.box} 與 ${name} ${b} 相交`);
};

// 第一次空拍機的 5 步線條引導（共 ≤16 秒）；做出動作提早下一步；略過；看完或略過寫 localStorage；「?」重播；
// 教學期間 0 筆角色指令、不擋原本手勢（拖曳照樣轉 Legacy 鏡頭）。
const TEXTS = ['推動搖桿飛行', '拖曳轉視角', '雙指縮放', '升降高度', '點這裡開體感'];
const TILT = '歪手機轉視角（左右轉＝左右看，前傾＝往下看）';
const ringBounds = page => page.evaluate(() => document.querySelectorAll('.odin-tour-svg .t-ring').length > 0 &&
  Array.from(document.querySelectorAll('.odin-tour-svg .t-ring')).every(ring => {
    const r = ring.getBoundingClientRect();
    return r.left >= 1 && r.top >= 1 && r.right <= innerWidth - 1 && r.bottom <= innerHeight - 1;
  }));
const checkPulse = async page => {
  await page.evaluate(() => {
    for (const ring of document.querySelectorAll('.odin-tour-svg .t-ring')) {
      const [pulse] = ring.getAnimations();
      pulse.pause(); pulse.currentTime = 550; // 原動畫 1.1s 的最大半徑
    }
  });
  assert.ok(await ringBounds(page), '最大脈動半徑（含筆畫）在視窗內');
};
const tourText = page => page.evaluate(() => document.querySelector('.odin-tour-text')?.textContent ?? null);
const KEY = 'ghost-island.odin-drone-tour.v1';
const stored1 = page => page.evaluate(k => localStorage.getItem(k), KEY);
const reFly = async page => { assert.equal(await press(page, '.odin-drone-home'), true); await page.clock.runFor(200); assert.equal(await press(page, '.odin-fs-immersive'), true); await page.clock.runFor(200); assert.equal((await d(page)).on, true, '再開空拍機'); };
const noCommands = async page => { assert.deepEqual(await page.evaluate(() => window.sent), [], '教學期間 0 筆角色指令'); assert.deepEqual((await page.evaluate(() => window.pads)).filter(p => p[0] !== 'stick' || p[1] !== 0 || p[2] !== 0), [], '教學沒有碰空拍機控制面（進空拍機時探索層自己送的 stick(0,0) 不算）'); };
const tourOnce = async page => {
  assert.equal(await stored1(page), null);
  await fly(page);
  assert.equal(await tourText(page), TEXTS[0], '第一次進空拍機：自動播第 1 步');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.odin-tour')).pointerEvents), 'none', '疊層不吃觸控');
  for (let i = 1; i < 4; i++) { await page.clock.runFor(2800); assert.equal(await tourText(page), TEXTS[i], `第 ${i + 1} 步`); }
  await noCommands(page);
  await page.clock.runFor(2800);
  assert.equal(await tourText(page), TEXTS[4], '第五步先邀請開體感');
  await checkPulse(page);
  await page.clock.runFor(2000);
  assert.equal(await tourText(page), null, '不開體感也會在 16 秒內結束');
  assert.equal(await stored1(page), '1', '看完寫 localStorage');
  await reFly(page);
  assert.equal(await tourText(page), null, '之後不再自動播');
  await page.evaluate(() => { document.querySelector('.odin-explore-help').click(); });
  assert.equal(await tourText(page), TEXTS[0], '「?」重播');
};
const tourSkip = async page => {
  await fly(page);
  assert.equal(await tourText(page), TEXTS[0]);
  await page.evaluate(() => document.querySelector('.odin-tour-skip').click());
  assert.equal(await tourText(page), null, '略過：結束');
  assert.equal(await stored1(page), '1', '略過也寫 localStorage');
  await noCommands(page);
  await reFly(page);
  assert.equal(await tourText(page), null, '略過後不再自動播');
};
const tourEarly = async page => {
  await fly(page);
  const centre = n => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, n);
  assert.equal(await tourText(page), TEXTS[0]);
  await finger(page, ...await centre('.odin-explore-stick'), [[0, -30]]); // 推搖桿
  assert.equal(await tourText(page), TEXTS[1], '推了搖桿：提早進第 2 步');
  const before = (await cam(page)).angle[1];
  await finger(page, ...UPPER, [[20, 0], [60, 0]]); // 拖曳畫面：教學不擋，鏡頭照轉
  assert.notEqual((await cam(page)).angle[1], before, '教學期間拖曳照樣轉鏡頭');
  assert.equal(await tourText(page), TEXTS[2], '拖曳了：提早進第 3 步');
  const cdp = await page.context().newCDPSession(page);
  const pts = (a, b) => [{ x: 180 - a, y: 300 + a, id: 1 }, { x: 210 + b, y: 330 - b, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0, 0) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(40, 40) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(100);
  assert.equal(await tourText(page), TEXTS[3], '雙指張開：提早進第 4 步');
  assert.equal(await page.evaluate(() => document.querySelectorAll('.odin-tour-svg .t-ring').length), 2, '只圈住上升、下降');
  await checkPulse(page);
  const [x, y] = await centre('.odin-drone-up');
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(100);
  assert.equal(await tourText(page), TEXTS[4], '按了上升：提早到第 5 步');
  // 速度檔鈕一直在：第 5 步教學字條不蓋任何右下鈕（含速度檔）、體感鈕沒被別的鈕蓋住、圈圈中心落在體感鈕上。
  const tourBox = await page.evaluate(() => {
    const box = n => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
    const g = document.querySelector('.odin-drone-gyro'), s = document.querySelector('.odin-drone-sens'), gb = box(g), cx = (gb[0] + gb[2]) / 2, cy = (gb[1] + gb[3]) / 2;
    const ring = document.querySelector('.odin-tour-svg .t-ring').getBoundingClientRect();
    return { bar: box(document.querySelector('.odin-tour-bar')), sens: box(s), sensShown: !s.hidden, top: g.contains(document.elementFromPoint(cx, cy)), ring: [(ring.left + ring.right) / 2, (ring.top + ring.bottom) / 2], gb };
  });
  const apart = (a, b) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
  assert.equal(tourBox.sensShown, true, '第 5 步速度檔鈕在');
  assert.ok(apart(tourBox.bar, tourBox.sens), `教學字條 ${tourBox.bar} 不蓋速度檔鈕 ${tourBox.sens}`);
  assert.ok(tourBox.top, '體感鈕在最上層，沒被速度檔鈕擋住');
  assert.ok(Math.abs(tourBox.ring[0] - (tourBox.gb[0] + tourBox.gb[2]) / 2) < 1 && Math.abs(tourBox.ring[1] - (tourBox.gb[1] + tourBox.gb[3]) / 2) < 1, '圈圈圈在體感鈕上，不是速度檔鈕');
  await page.evaluate(() => window.ios('granted'));
  await tapGyro(page);
  assert.equal(await tourText(page), TILT, '真正開啟後立刻顯示轉動方式');
  assert.equal((await gy(page)).pressed, 'true');
  assert.equal(await page.locator('.odin-tour-svg .t-phone').count(), 1);
  await page.clock.runFor(2800);
  assert.equal(await stored1(page), '1');
  assert.deepEqual(await page.evaluate(() => window.sent), [], '0 筆角色指令');
};
const tourStopsWithDrone = async page => { // 空拍機中途結束：教學收掉、不寫 localStorage，下次還會播
  await fly(page);
  await page.clock.runFor(2800);
  await reFly(page);
  assert.equal(await stored1(page), null, '沒看完不寫');
  assert.equal(await tourText(page), TEXTS[0], '下次重新從第 1 步播');
};

const tourDenied = async page => {
  await fly(page);
  await page.clock.runFor(11200);
  assert.equal(await tourText(page), TEXTS[4]);
  await page.evaluate(() => window.ios('denied'));
  await tapGyro(page);
  assert.equal(await tourText(page), '需允許動作與方向');
  assert.equal((await gy(page)).pressed, 'false');
  await page.clock.runFor(2800);
  assert.equal(await tourText(page), null);
  assert.equal(await stored1(page), '1');
  await noCommands(page);
};
const tourPending = async page => {
  await fly(page);
  await page.clock.runFor(11200);
  await page.evaluate(() => {
    const held = new Promise(resolve => { window.finishPermission = resolve; });
    for (const E of [DeviceMotionEvent, DeviceOrientationEvent]) E.requestPermission = () => held;
  });
  await tapGyro(page);
  await page.clock.runFor(1600);
  assert.equal(await tourText(page), TEXTS[4], '等權限期間不提前示範');
  await page.clock.runFor(2800);
  assert.equal(await tourText(page), null, '權限一直沒回也不超過 16 秒');
  assert.equal(await stored1(page), '1');
  await page.evaluate(() => document.querySelector('.odin-explore-help').click());
  await page.clock.runFor(11200);
  await page.evaluate(() => window.finishPermission('denied'));
  assert.equal(await tourText(page), TEXTS[4], '過期的權限結果不改寫重播的教學');
  await noCommands(page);
};
const SCENARIOS = { grant, deny, landscape, sens, stored, speed, resume, hintClear, tourOnce, tourSkip, tourEarly, tourStopsWithDrone, tourDenied, tourPending };
const SETUP = { stored: () => localStorage.setItem('ghost-island.odin-drone-speed.v1', '2'), resume: () => localStorage.setItem('ghost-island.odin-drone-speed.v1', '2') };
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`drone gyro stage: ${name}`, { timeout: 180000 }, () => run({}, scenario, SETUP[name]));

// [名稱, 檔, 原文（檔內恰一次）, 變異, 該殺它的情境]
const MUTANTS = [
  ['提示字不限寬（壓到按鈕）', 'game-glass.css', 'box-sizing: border-box; width: max-content; max-width: calc(100vw - 130px - env(safe-area-inset-left) - env(safe-area-inset-right));', 'white-space: nowrap;', 'hintClear'],
  ['不問 iOS 權限', FS, "const asks = [view.DeviceMotionEvent, view.DeviceOrientationEvent].filter(E => typeof E?.requestPermission === 'function')", 'const asks = [].filter(E => E)', 'grant'],
  ['只問 DeviceMotionEvent', FS, '[view.DeviceMotionEvent, view.DeviceOrientationEvent].filter', '[view.DeviceMotionEvent].filter', 'grant'],
  ['拒絕也開', FS, '} else if (p && !gyro) { // 問的時候', '} if (p && !gyro) { // 問的時候', 'deny'],
  ['拒絕不提示', FS, "if (!guide?.('denied')) showHint('gyro');", "guide?.('denied');", 'deny'],
  ['關掉不歸零', FS, '    flying()?.turn(-gyroSum[0], -gyroSum[1]); gyroSum = [0, 0]; paintGyro();\n', '    gyroSum = [0, 0]; paintGyro();\n', 'grant'],
  ['關掉不拆監聽', FS, "view.removeEventListener('devicemotion', onMotion); ", '', 'grant'],
  ['不累計（歸零失效）', FS, '    gyroSum[0] += got[0]; gyroSum[1] += got[1];\n', '', 'grant'],
  ['不看螢幕轉角（橫式錯）', FS, 'gyro.motion(event.rotationRate, view.performance.now(), screenAngle())', 'gyro.motion(event.rotationRate, view.performance.now(), 0)', 'landscape'],
  ['教學看完不寫 localStorage', 'odin-drone-tour.mjs', 'if (done) remember();', '', 'tourOnce'],
  ['略過鈕沒作用', 'odin-drone-tour.mjs', "addEventListener('click', () => stop(true))", "addEventListener('click', () => {})", 'tourSkip'],
  ['推搖桿不提早進下一步', 'odin-drone-tour.mjs', 'gone >= MOVE) show(1);', 'gone >= MOVE) {}', 'tourEarly'],
  ['拖曳不提早進下一步', 'odin-drone-tour.mjs', 'gone >= DRAG) show(2);', 'gone >= DRAG) {}', 'tourEarly'],
  ['雙指不提早進下一步', 'odin-drone-tour.mjs', '>= SPREAD) show(3);', '>= SPREAD) {}', 'tourEarly'],
  ['按升降不提早進第五步', 'odin-drone-tour.mjs', "{ show(4); return; }", '{ return; }', 'tourEarly'],
  ['第 4 步仍圈住體感', 'odin-drone-tour.mjs', "['gyro'] : ['up', 'down']", "['gyro'] : ['up', 'down', 'gyro']", 'tourEarly'],
  ['開體感不進動畫', FS, "        guide?.('on');", '', 'tourEarly'],
  ['拒絕未顯示教學提示', FS, "if (!guide?.('denied')) showHint('gyro');", "showHint('gyro');", 'tourDenied'],
  ['底部提示對比不足', 'game-glass.css', '12px; background: rgb(0 0 0 / 70%);', '12px; background: rgb(0 0 0 / 20%);', 'hintClear'],
  ['探索層沒有共用玻璃底', 'game-glass.css', '#worldMapConfirm, .odin-explore {', '#worldMapConfirm {', 'hintClear'],
  ['忽略脈動最大半徑', 'odin-drone-tour.mjs', 'const r = Math.min(radius, (Math.min(x, y, w - x, h - y) - 2) / 1.18);', 'const r = radius;', 'tourEarly'],
  ['權限等待超過教學總長', 'odin-drone-tour.mjs', 'schedule(deadline - view.performance.now());', 'schedule(30000);', 'tourPending'],
  ['過期權限結果改寫重播', 'odin-drone-tour.mjs', 'session !== root || left <= 0', 'left <= 0', 'tourPending'],
  ['教學疊層吃觸控（擋手勢）', 'odin-eye.css', 'z-index: 41; pointer-events: none;', 'z-index: 41;', 'tourEarly'],
  ['中途結束也寫 localStorage', 'odin-drone-tour.mjs', 'const droneEvent = event => { if (!event.detail?.on) stop(false);', 'const droneEvent = event => { if (!event.detail?.on) stop(true);', 'tourStopsWithDrone'],
  ['「?」不重播', 'odin-explore.mjs', "doc.dispatchEvent(new CustomEvent('odin-drone-tour'))", '0', 'tourOnce'],
  ['不收方向事件', FS, "const onOrient = event => gyro?.orient(event.beta, event.gamma);", 'const onOrient = () => {};', 'landscape'],
  ['速度檔不換', FS, 'sens = steps[(steps.indexOf(level(p)) + 1) % steps.length]; applySpeed();', '', 'speed'],
  ['速度檔不存', FS, "    try { store?.setItem(p.SPEED.key, String(sens)); } catch { /* not kept */ }\n", '', 'sens'],
  ['換檔不套用到體感', FS, 'gyro?.sens(p.GYRO.sens * level(p));', '', 'sens'],
  ['換檔不套用到空拍機（飛行＋轉視角）', FS, 'p.speed(level(p));', '', 'speed'],
  ['空拍機開始不套用存過的檔', FS, 'else { applySpeed(); paintGyro(); }', 'else { paintGyro(); }', 'resume'],
  ['空拍機結束不關體感', FS, 'if (!event.detail?.on) { liftEnd(); gyroStop(); }', 'if (!event.detail?.on) { liftEnd(); }', 'sens'],
  ['不讀存過的檔位', FS, 'if (p.SPEED.steps.includes(v)) sens = v;', '', 'stored'],
  ['舞台不給 turn（體感接不上雲台）', HUNT, ', turn: (dy, dp) => drone.turn(dy, dp),', ', turn: () => [0, 0],', 'grant'],
];
for (const [name, file, from, to, scenario] of MUTANTS) void test(`mutant killed: ${name}`, { timeout: 180000 }, async () => {
  const source = read(file);
  assert.equal(source.split(from).length, 2, `anchor must be in ${file} exactly once: ${from}`);
  await assert.rejects(run({ [file]: source.replace(from, () => to) }, SCENARIOS[scenario], SETUP[scenario]), `SURVIVED: ${name}`);
});
