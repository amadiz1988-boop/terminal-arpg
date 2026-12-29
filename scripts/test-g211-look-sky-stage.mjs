// G8L-211 全螢幕拖曳抬頭看天空（使用者 12/23「我好像沒有辦法用拖曳的方式去調視角看天空」）：真 Chromium（390×844、真觸控、手動時鐘）＋真的原始檔——odin-rbl-stage.mjs 帶 Legacy 的
// Camera／Altitude／MapRenderer、odin-look-stage.mjs、odin-hunt-stage.mjs（導演、空拍機）、odin-explore.mjs、odin-fullscreen.mjs、odin-strike.mjs 的手勢，接法照 app.js。沒有載地圖：Legacy 的
// 一幀換成「人物走一步＋它自己的 Camera.update（MapRenderer.js:326）＋Sky.render（:374）」，每一幀記下它真的拿去畫的鏡頭。
// 三種狀態（一般全螢幕、狩獵沉浸、城鎮探索走路與空拍機）、放手與接回不跳、斷界與擦玻璃的手勢不變、離開與換圖收乾淨。鏡頭站哪裡的規則在 test-g211-look-sky.mjs；拖多少轉多少在 test-g211-odin-camera-drag.mjs。
// 期望值出處：往上拖＝抬頭、放手停住、導演 3 秒後平滑接回（工作單【要做】1、3；odin-hunt-director.mjs HUNT.holdMs）、兩指上下也能轉（5）；原廠鏡頭用拖之前讀到的值當對照，不寫死。
// 每條規則下面都有變異，各自要讓某個情境變紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { VIEW_CELLS } from '../ops/ro-stack/dashboard/odin-view-camera.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const LOOK = 'odin-look-stage.mjs', HUNT = 'odin-hunt-stage.mjs', STAGE = 'odin-rbl-stage.mjs', STRIKE = 'odin-strike.mjs', SKY = 'odin-sky.mjs', W = 390, H = 844;
const read = path => readFileSync(join(DASH, path), 'utf8').replaceAll('\r\n', '\n');

const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/odin-eye.css"><body style="margin:0">
<main id="game"><section class="window combat-window odin-eye-full" id="win" data-odin-eye="open" style="position:relative;width:${W}px;height:${H}px;margin:0;padding:0">
<div class="titlebar log-titlebar" style="position:absolute;left:0;top:0;right:0;height:40px"></div>
<div class="console" id="log" style="position:absolute;left:0;top:40px;right:0;bottom:0"></div>
</section></main><script type="module">
const out = window.__out = { ready: false };
try {
  const V = '/vendor/rbl/', load = p => import(V + p).then(m => m.default); Math.random = () => 0;
  document.documentElement.requestFullscreen = undefined; document.documentElement.webkitRequestFullscreen = undefined; // iPhone Safari：沒有元素全螢幕，用 CSS 排版
  const { createRblStage } = await import('/${STAGE}'), { createOdinExplore } = await import('/odin-explore.mjs'), { createOdinFullscreen } = await import('/odin-fullscreen.mjs'), { bindSlash } = await import('/${STRIKE}');
  const [MapRenderer, Camera, Renderer, Session, Altitude, Models, Sky, WebGL, PostProcess, Damage, Sprites] = await Promise.all(['Renderer/MapRenderer.js', 'Renderer/Camera.js', 'Renderer/Renderer.js', 'Engine/SessionStorage.js', 'Renderer/Map/Altitude.js', 'Renderer/Map/Models.js', 'Renderer/Effects/Sky.js', 'Utils/WebGL.js', 'Renderer/Effects/PostProcess.js', 'Renderer/Effects/Damage.js', 'Renderer/SpriteRenderer.js'].map(load));
  Models.init = function () {}; Sky.render = function () {}; window.frames = []; const say = window.say = {}; // 沒載地圖：原廠自己的雲不畫（舞台包在外面的天空穹頂照畫）
  let num = 0; Sprites.runWithDepth = (...a) => a.at(-1)(); Damage.render = () => { Sprites.size[0] = Sprites.size[1] = 1; Sprites.runWithDepth(() => { num = Sprites.size[0]; }); }; // 傷害數字：原廠設大小、再畫（Damage.js:574-653）；舞台在畫之前把它縮小
  MapRenderer.onRender = function (tick, gl) {
    if (window.pane) { PostProcess.prepare(gl); PostProcess.render(gl); } // 只在玻璃那個情境問起手的那幾幀：玻璃跟著原廠的後製鏈走（登記、開不開都在這兩步）；軟體算圖很慢，不用時不畫
    Session.Entity.walkProcess(); Camera.update(tick); const m = Camera.modelView, // walkProcess：Legacy 每幀畫人物時走的那一步（EntityRender.js:120）
      at = i => -(m[i] * m[12] + m[i + 1] * m[13] + m[i + 2] * m[14]), h = Session.Entity.position;
    // 平常只數有沒有叫畫（畫整片天空很慢）：天空用網格畫（drawElements），海底與地圖外用長方形（drawArrays），兩種都要攔。window.peek＝這一幀真的畫，看畫面最上面有沒有蓋掉先塗的洋紅色
    let sky = 0; const peek = window.peek; if (peek) { const c = gl.getParameter(gl.COLOR_CLEAR_VALUE); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.clearColor(...c); } else gl.drawArrays = gl.drawElements = () => { sky++; };
    Sky.render(gl, m, Camera.projection, MapRenderer.fog, tick); delete gl.drawArrays; delete gl.drawElements;
    if (peek) { window.peek = false; window.seen = [0.1, 0.5, 0.9].map(x => { const p = new Uint8Array(4); gl.readPixels(Math.floor(gl.drawingBufferWidth * x), gl.drawingBufferHeight - 4, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p); return p.join() !== '255,0,255,255'; }); }
    Damage.render(gl, m, Camera.projection, MapRenderer.fog, tick); window.frames.push({ num, t: tick, eye: [at(0) - 0.5, at(8) - 0.5, -at(4)], yaw: Math.atan2(m[2], -m[10]) * 180 / Math.PI, pitch: 180 + Math.asin(Math.min(1, Math.max(-1, -m[6]))) * 180 / Math.PI, fov: Renderer.vFov, hero: [h[0], h[1], h[2]], hid: Boolean(Session.Entity.hideEntity),
      up: -at(4) - Altitude.getCellHeight(at(0) - 0.5, at(8) - 0.5), leave: stage.diagnostics().immersive.departing, sky: sky > 0, shell: gl.getUniform(window.floor, window.floor.uniform.uG211Void) === 0, focus: [...Camera.focus], lat: Camera.getLatitude(), on: stage.diagnostics().immersive.on, fly: stage.diagnostics().drone.on, dof: stage.diagnostics().aim?.strength ?? 0, uv: window.heroAt?.() ?? null });
  };
  window.allowed = false; window.armed = false; window.wet = false; window.walk1 = null;
  const stage = window.stage = createRblStage({ scope: { maps: ['prontera', 'geffen', 'yuno_fild03'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, selfLook: () => ({ sex: 1, hair: 2 }), exploring: () => window.allowed, viewing: () => window.viewing === true });
  // 原廠地面的著色器（只要 hideVoid 認得的那幾行）：黑地面這時候畫不畫，直接問顯示卡
  const VS = '#version 300 es\\nin vec2 aPosition; out vec2 vTextureCoord; void main() { vTextureCoord = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }', FS = '#version 300 es\\nprecision highp float; in vec2 vTextureCoord; out vec4 c; uniform sampler2D uDiffuse;\\nuniform sampler2D uTileColor;\\nvoid main() { vec4 textureSample = texture(uDiffuse, vTextureCoord); if (textureSample.a < 0.1) discard; c = textureSample + 0.0 * texture(uTileColor, vTextureCoord); }';
  const gl = stage.canvas.getContext('webgl2'); window.floor = WebGL.createShaderProgram(gl, VS, FS);
  // 另開一張小畫布，真的畫一塊亮度 v 的地磚：畫出來沒有
  const { hideVoid } = await import('/${HUNT}'), g = Object.assign(document.createElement('canvas'), { width: 4, height: 4 }).getContext('webgl2'), sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; }, prog = g.createProgram();
  g.attachShader(prog, sh(g.VERTEX_SHADER, VS)); g.attachShader(prog, sh(g.FRAGMENT_SHADER, hideVoid(FS))); g.linkProgram(prog); g.useProgram(prog); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(g.getAttribLocation(prog, 'aPosition')); g.vertexAttribPointer(g.getAttribLocation(prog, 'aPosition'), 2, g.FLOAT, false, 0, 0); g.bindTexture(g.TEXTURE_2D, g.createTexture());
  window.tile = (v, hide) => { const px = new Uint8Array(64 * 64 * 4).fill(v); for (let i = 3; i < px.length; i += 4) px[i] = 255; g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 64, 64, 0, g.RGBA, g.UNSIGNED_BYTE, px); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); g.uniform1f(g.getUniformLocation(prog, 'uG211Void'), hide ? 1 : 0); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); g.drawArrays(g.TRIANGLES, 0, 3); const out = new Uint8Array(4); g.readPixels(2, 2, 1, 1, g.RGBA, g.UNSIGNED_BYTE, out); return out[3] > 0; };
  stage.canvas.className = 'odin-eye-layer'; Object.assign(stage.canvas.style, { position: 'absolute', left: '0px', top: '0px', width: '${W}px', height: '${H}px', pointerEvents: 'none' });
  document.getElementById('win').append(stage.canvas); stage.size(${W}, ${H}, 1);
  MapRenderer.setMap = function (name) { this.loading = true; this.currentMap = name; };
  const feed = stage.open(), cells = new Float32Array(400 * 400 * 5), solid = (x, y) => x >= 240 && x < 260 && y >= 130 && y < 148; // 一間 12 格高的房子，前緣在 y＝148
  for (let i = 0; i < 160000; i++) { const x = i % 400, y = Math.floor(i / 400), r = Math.hypot(x - 100, y - 100); cells[i * 5 + 4] = solid(x, y) ? 0 : Altitude.TYPE.WALKABLE; if (r > 5 && r < 14) cells.fill(-6, i * 5, i * 5 + 4); } // (100, 100) 在土坑裡：半徑 5 格外是 6 格高的土堤
  const self = (x, y) => ({ id: 10, kd: 'pc', cls: 0, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 9, nm: 'n', look: [0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0] });
  window.enter = (map, x, y) => { feed.feed(undefined, { k: 'base', map, self: self(x, y) }); Altitude.init({ width: 400, height: 400, cells }); MapRenderer.onLoad(); Renderer.render(MapRenderer.onRender);
    const wall = (a, b) => [[a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], 12], [a[0], a[1], 0], [b[0], b[1], 12], [a[0], a[1], 12]], roof = [[240, 130, 12], [260, 130, 12], [260, 148, 12], [240, 130, 12], [260, 148, 12], [240, 148, 12]], c = [[240.1, 130.1], [259.9, 130.1], [259.9, 147.9], [240.1, 147.9]];
    Models.init(null, { buffer: new Float32Array([...roof, ...c.flatMap((p, i) => wall(p, c[(i + 1) % 4]))].flatMap(([x, y, z]) => [x, -z, y, 0, 0, 0, 0, 0, 1])) }); };
  window.enter('prontera', 150, 150);
  say.ev = event => feed.feed({ at: Date.now(), ...event }); say.mob = (id, x, y) => say.ev({ e: 'in', id, kd: 'mob', cls: 1002, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 7, nm: 'x' }); say.hit = (s, t) => say.ev({ e: 'act', s, t, amo: 400, dmo: 300, dmg: 5, dmg2: 0, div: 1, ty: 0 });
  say.walk = (tx, ty) => { const [x, y] = Session.Entity.position.map(Math.round); say.ev({ e: 'mv', id: 10, fx: x, fy: y, tx, ty, t0: Date.now() }); };
  const drone = () => stage.drone(), win = document.getElementById('win'); window.sent = []; window.slash = [];
  window.x = createOdinExplore({ win, charId: () => 7, viewerToken: () => 'tok', storage: null, drone, camera: () => stage.cameraDirection(), look: (x, y) => stage.cameraLook(x, y), zoom: px => stage.cameraZoom(px),
    pick: (x, y) => stage.explorePick(x, y) ?? null, mark: cell => stage.exploreMark(cell), wipe: () => window.wet, rub: (id, x) => { if (x !== null) window.rubs = (window.rubs ?? 0) + 1; }, post: (cid, body) => { window.sent.push(body); return Promise.resolve({}); } });
  bindSlash({ armed: () => window.armed, press: () => true, lift() {}, pardon() {}, takes: e => e.target?.closest?.('.console')?.parentElement === win, start: () => window.slash.push('start'), draw: () => {}, end: how => window.slash.push(how), look: (x, y) => stage.cameraLook(x, y), zoom: px => stage.cameraZoom(px) }); // odin-strike-link.mjs on()
  window.fs = createOdinFullscreen({ win, canvas: () => stage.canvas, left: () => stage.cameraReset(), immersive: on => stage.immersive(on), drone });
  window.legacy = () => ({ angle: [...Camera.angle], final: [...Camera.angleFinal], zoom: [Camera.zoom, Camera.zoomFinal], fov: Renderer.vFov, pj: [...Camera.projection], hero: Camera.target === Session.Entity, hid: Boolean(Session.Entity.hideEntity) });
  stage.strike(parts => { window.reel = parts.reel; return { busy: () => false }; }); // 斷界拿到的鏡頭接口；busy：畫質平衡器每格都問（odin-rbl-stage.mjs cast）
  // 名字與血條：給一個「在鏡頭後面」（w 是負的）和「在前面」的矩陣，看它把自己擺到哪
  window.heads = w => { const e = Session.Entity, m = new Float32Array(16); m[0] = m[5] = m[10] = 1; m[15] = w; e.display.name = 'n'; e.display.update?.(1); e.display.render(m); e.life.hp = 1; e.life.hp_max = 2; e.life.update(); e.life.render(m); return [e.display.canvas, e.life.canvas].map(c => parseFloat(c.style.left)); };
  out.ready = true;
} catch (error) { out.error = String(error?.stack ?? error); out.ready = true; }
</script>`;

let server, browser, base, overrides = {};
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'); if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`), rel = url.pathname.slice(1);
    if (rblKeyOfPath(url.pathname) !== null || !file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = overrides[rel] ?? readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`; browser = await chromium.launch({ headless: true, args: ['--disable-features=RafAlignedTouchInput'] });
});
after(async () => { await browser?.close(); await new Promise(ok => server ? server.close(ok) : ok()); });

async function run(served, scenario) {
  overrides = served; const context = await browser.newContext({ viewport: { width: W, height: H }, hasTouch: true }), page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message));
  try {
    await page.clock.install({ time: 0 }); await page.goto(base);
    const ready = await (await page.waitForFunction(() => window.__out?.ready && window.__out, null, { timeout: 60000 })).jsonValue(); assert.equal(ready.error, undefined, ready.error);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10000)); await mapped(page); await page.clock.runFor(1000);
    const cdp = await page.context().newCDPSession(page); await scenario({ page, touch: (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) }) }); assert.deepEqual(errors, []);
  } finally { await context.close(); overrides = {}; }
}
const mapped = async page => { for (let i = 0; i < 200 && !(await page.evaluate(() => window.stage.diagnostics().drone.ready)); i++) await new Promise(ok => setTimeout(ok, 50)); assert.equal(await page.evaluate(() => window.stage.diagnostics().drone.ready), true, 'Worker 算好地物'); }; // Worker 走真的時間
const near = (a, b, slack, what) => assert.ok(Math.abs(a - b) <= slack, `${what}：${a}，要 ${b}`), turn = (a, b) => Math.abs((((b - a + 540) % 360) + 360) % 360 - 180);
const press = async (page, name) => { assert.equal(await page.evaluate(n => { const b = document.querySelector(n); return b.hidden ? null : (b.click(), true); }, name), true, name); await page.clock.runFor(100); };
const frames = (page, from = 0) => page.evaluate(n => window.frames.slice(n), from), count = page => page.evaluate(() => window.frames.length), last = page => page.evaluate(() => window.frames.at(-1)), seen = async page => { await page.evaluate(() => { window.peek = true; window.seen = null; }); await page.clock.runFor(32); return page.evaluate(() => window.seen); }, // 畫面最上面左、中、右三點：天空真的畫上去了嗎
  legacy = page => page.evaluate(() => window.legacy());
// 一根手指：每 16 毫秒動一步，總共 (dx, dy)；keep＝先不放開
async function drag({ page, touch }, x, y, dx, dy, steps = 12, keep = false) { await touch('touchStart', [[x, y]]); await page.clock.runFor(16); for (let i = 1; i <= steps; i++) { await touch('touchMove', [[x + dx * i / steps, y + dy * i / steps]]); await page.clock.runFor(16); } if (!keep) { await touch('touchEnd', []); await page.clock.runFor(16); } }
// 兩幀之間鏡頭最多變多少（相對角色的位置、左右、俯仰；手動時鐘偶爾少出一幀，換算成每 16 毫秒）
function jolts(list, skip) { const worst = { move: 0, turn: 0, pitch: 0, at: null }; for (let i = 1; i < list.length; i++) { if (skip?.(list[i])) continue; const a = list[i - 1], b = list[i], n = Math.max(1, (b.t - a.t) / 16), move = Math.hypot(...b.eye.map((e, k) => (e - b.hero[k]) - (a.eye[k] - a.hero[k]))) / Math.max(4, Math.hypot(...a.eye.map((e, k) => e - a.hero[k]))) / n; if (move > worst.move) worst.at = i; worst.move = Math.max(worst.move, move); worst.turn = Math.max(worst.turn, turn(a.yaw, b.yaw) / n); worst.pitch = Math.max(worst.pitch, Math.abs(b.pitch - a.pitch) / n); } return worst; }
const calm = (list, what, most = 0.12, skip = null) => { const w = jolts(list, skip); assert.ok(w.move < most && w.turn < 4 && w.pitch < 4, `${what}：一幀動了 ${JSON.stringify(w)}（位移＝離角色距離的幾成）`); };

// S1 一般全螢幕：往上拖＝抬頭看到天空（天空有畫、黑地面不畫），放手停住，走路也不彈回；往下拖回到底就是原廠那一格、什麼都不多畫
const plain = async s => {
  const { page } = s; await press(page, '.odin-fs-full'); await page.clock.runFor(3000); const was = await legacy(page), before1 = await last(page); assert.deepEqual([before1.sky, before1.shell, await page.evaluate(() => window.reel.directing())], [false, true, false], '俯視：照原廠');
  const n = await count(page); await drag(s, 300, 600, 0, -190, 48); await page.clock.runFor(1500); const up = await last(page), all = await frames(page, n);
  near(up.pitch, 230 - 178 / H * 300, 4, '往上拖 190 px（頭一兩步是認出拖曳；準確的比例在 camera-drag 驗）'); near(turn(up.yaw, before1.yaw), 0, 0.01, '沒往左右'); assert.deepEqual([up.sky, up.shell, await page.evaluate(() => window.reel.directing())], [true, false, true], '天空有畫、黑地面不畫；斷界數怪改算身邊的（抬著頭也能斬）'); assert.ok(up.fov > 60 && up.eye[2] > 0.7 && up.eye[2] < 6, `壓低到 ${up.eye[2]} 格高、鏡片 ${up.fov}`); calm(all, '拖的時候');
  assert.deepEqual(await seen(page), [true, true, true], '天空真的在畫面上（不只是叫了畫）');
  assert.deepEqual(up.focus.map(v => +v.toFixed(2)), [150.5, -1.3, 150.5], '遮蔽淡化看的是角色'); assert.ok(all.every(f => f.lat >= 10), `影子的深度推移：經過平視時 ${Math.min(...all.map(f => f.lat))}`);
  await page.clock.runFor(20000); const later = await last(page); assert.deepEqual([later.pitch, later.yaw, later.eye], [up.pitch, up.yaw, up.eye], '放手 20 秒：停在原地');
  await page.evaluate(() => window.say.walk(150, 170)); const m = await count(page); await page.clock.runFor(2500); const walked = await last(page), path = await frames(page, m); assert.ok(walked.hero[1] > 160, `走到 ${walked.hero[1]}`); near(walked.pitch, up.pitch, 1e-6, '走路時角度留著'); calm(path, '走路');
  await page.clock.runFor(3000); const there = await last(page); there.eye.forEach((e, i) => near(e - there.hero[i], up.eye[i] - up.hero[i], 0.02, '走完：鏡頭和角色的相對位置'));
  await drag(s, 300, 300, -60, -120); await page.clock.runFor(1500); const both = await last(page); near(turn(both.yaw, up.yaw), 60 * 10 / 12 / W * 720, 14, '斜著拖：左右'); assert.ok(both.pitch < up.pitch - 15 && both.pitch > 146.9, `同時上下：${both.pitch}`);
  await drag(s, 300, 200, 60, 500); await page.clock.runFor(3000); const back = await legacy(page), low = await last(page); assert.deepEqual([low.sky, low.shell], [false, true], '回到俯視：天空不畫、黑地面照畫'); assert.deepEqual(await seen(page), [false, false, false], '回到俯視：畫面上沒有天空'); near(back.angle[0], 230, 1e-3, '回到俯視'); assert.deepEqual([back.final[0], back.zoom, back.fov, back.pj, back.hero], [230, was.zoom, was.fov, was.pj, true], '原廠的縮放、鏡片、投影');
};
// S2 縮放照舊：抬著頭兩指張開，角色變大；原廠的縮放值照原廠的算法變，放回俯視還是那個縮放
const pinch = async s => {
  const { page, touch } = s; await press(page, '.odin-fs-full'); await page.clock.runFor(1000); await drag(s, 300, 600, 0, -250); await page.clock.runFor(1500); const a = await last(page), z = await legacy(page);
  await touch('touchStart', [[150, 200], [250, 200]]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [[150 - i * 6, 200], [250 + i * 6, 200]]); await page.clock.runFor(16); } await touch('touchEnd', []); await page.clock.runFor(1500); const b = await last(page), y = await legacy(page);
  const size = v => 1 / (Math.tan(v.fov / 2 * Math.PI / 180) * Math.hypot(...v.eye.map((e, i) => e - v.hero[i]))); assert.ok(size(b) > size(a) * 1.05, `角色大小 ${size(b) / size(a)}`); near(b.pitch, a.pitch, 1e-6, '兩指縮放不改角度'); assert.ok(y.zoom[1] < z.zoom[1], '原廠的縮放');
  await drag(s, 300, 100, 0, 600); await page.clock.runFor(3000); const c = await legacy(page); near(c.angle[0], 230, 1e-3, '放回俯視'); near(c.zoom[0], y.zoom[1], 1e-3, '縮放留著'); assert.equal(c.zoom[1], y.zoom[1]);
};
// S3 狩獵沉浸：導演播到一半往上拖＝從那一格接過來；手指按著不動，導演不回來；放手 3 秒內停住，之後平滑接回去
const hunt = async s => {
  const { page } = s; await press(page, '.odin-fs-full'); await press(page, '.odin-fs-immersive'); await page.evaluate(() => { window.say.mob(20, 152, 150); window.say.mob(21, 150, 144); });
  const fight = async ms => { for (let t = 0; t < ms; t += 650) { await page.evaluate(() => window.say.hit(10, 20)); await page.clock.runFor(650); } }; await fight(5200); for (let i = 0; i < 90 && !((await last(page)).dof > 0); i++) await fight(650); assert.ok((await last(page)).dof > 0, '前提：導演這一鏡有糊的地方（只剩旁觀那一鏡開景深），抬頭時才看得出有沒有關掉');
  for (const round of ['慢慢拖', '快速一甩']) {
    const steps = round === '慢慢拖' ? 60 : 8; let n = await count(page); await s.touch('touchStart', [[300, 600]]); await page.clock.runFor(16); await s.touch('touchMove', [[300, 589]]); await page.clock.runFor(16);
    for (let i = 1; i <= steps; i++) { await s.touch('touchMove', [[300 - 30 * i / steps, 589 - 290 * i / steps]]); await page.clock.runFor(16); }
    await fight(6500); let list = await frames(page, n - 1); if (steps === 60) calm(list, '接過來'); const far = f => Math.hypot(...f.eye.map((e, k) => e - f.hero[k])); for (const [i, f] of list.entries()) assert.ok(f.eye[2] > Math.min(0.9, list[0].eye[2] - 0.15) && far(f) > Math.min(4.5, far(list[0]) - 0.15), `${round}，第 ${i} 格：眼睛離地 ${f.eye[2]}、離角色 ${far(f)}（不能掉到腳邊）`); const held = list.at(-1); assert.ok(held.pitch < 185 && held.sky, `手指按著 6.5 秒：還是玩家的角度 ${held.pitch}`); assert.ok(list.slice(6).every(f => !f.dof), '抬頭時全清楚，從接過來那一刻起'); const still1 = list.slice(-60); near(jolts(still1).pitch, 0, 0.01, '按著不動，鏡頭不動'); assert.equal(held.on, true, '沉浸模式還開著');
    await s.touch('touchEnd', []); await page.clock.runFor(16); n = await count(page); await fight(2600); list = await frames(page, n); near(list.at(-1).pitch, held.pitch, 0.01, `${round}，放手 2.6 秒：停在玩家的角度`);
    n = await count(page); await fight(1300); const cuts = await page.evaluate(() => window.stage.diagnostics().immersive.cuts); await fight(3900); list = await frames(page, n); const c = await legacy(page); assert.ok(!c.hero, '導演拿回鏡頭'); if (cuts === await page.evaluate(() => window.stage.diagnostics().immersive.cuts)) calm(list, `${round}之後接回去`); else calm(list.slice(0, 60), `${round}之後接回去的前一秒`);
    assert.ok(turn(list.at(-1).yaw, held.yaw) > 3 || Math.abs(list.at(-1).pitch - held.pitch) > 3, '真的回到導演的鏡頭'); near(c.angle[0], list.at(-1).pitch, 0.02, '接完：畫的就是導演寫的'); await fight(3900);
  }
  await press(page, '.odin-fs-immersive'); const off = await legacy(page); assert.deepEqual([off.hero, off.final[0]], [true, 230], '關掉沉浸：原廠俯視');
};
// S3b 接回去的路上：不穿地（土堤）、不離場；那時瞬移（蒼蠅翅膀）＝直接到新的地方，關掉沉浸＝直接回原廠俯視
const midway = async (s, dug = false) => {
  const { page } = s; await page.evaluate(() => window.enter('prontera', 100, 100)); await mapped(page); await press(page, '.odin-fs-full'); await press(page, '.odin-fs-immersive'); await page.evaluate(() => { window.say.mob(20, 102, 100); window.say.mob(21, 100, 96); window.say.mob(22, 98, 101); });
  const fight = async (ms, foe = 20) => { for (let t = 0; t < ms; t += 650) { await page.evaluate(id => window.say.hit(10, id), foe); await page.clock.runFor(650); } }, look = async () => { await drag(s, 300, 600, 10, -300, 40); await fight(2600); }; await fight(13000);
  let n = await count(page); await look(); await page.evaluate(() => window.say.ev({ e: 'out', id: 20, why: 1 })); await fight(1950, 21); let list = await frames(page, n); assert.ok(list.every(f => !f.leave), '還在接回來：打倒怪也不離場飛走'); const [from, to] = [list.at(-60), list.at(-1)]; assert.ok(to.pitch > from.pitch + 1 || turn(to.yaw, from.yaw) > 1 || Math.hypot(...to.eye.map((e, i) => e - from.eye[i])) > 1, '正在接回來'); // 走法改壞的那次先退遠、後轉，所以也看位置
  await fight(3900, 21); list = await frames(page, n); assert.ok(list.every(f => f.up > 0.24), `土坑裡接過來、接回去都不穿地：最低離地 ${Math.min(...list.map(f => f.up))}`); 
  // 這個坑四周是 6 格高的直牆（真地圖少見），鏡頭碰到它時為了不鑽地會一格抬上去：那一格不算（抬多少只看牆多高；以前那一刻導演站在二十六格外，除下來是 0.17，換個站位就不一樣）；其餘每一格、過了牆放下來都要平順
  if (!dug) calm(list.filter((f, i) => i > 0 && f.t !== list[i - 1].t && f.t < list[0].t + 8000), '土坑裡', 0.12, f => f.up < 0.26);
  await page.evaluate(() => { window.say.ev({ e: 'out', id: 21, why: 1 }); }); await fight(1950, 22); assert.ok((await last(page)).leave, '接完了：打倒怪照導演的規則離場（上面那條不是空過）');
  await look(); await fight(1300, 22); n = await count(page); await page.evaluate(() => window.enter('prontera', 60, 240)); await new Promise(r => setTimeout(r, 400)); await page.clock.runFor(48); list = (await frames(page, n)).filter(f => f.hero[1] === 240); assert.ok(list.length > 0 && list.every(f => Math.hypot(f.eye[0] - 60, f.eye[1] - 240) < 75), `瞬移：馬上在新的地方 ${JSON.stringify(list.map(f => f.eye.map(Math.round)))}`); calm(list.slice(1), '瞬移之後');
  await mapped(page); await page.evaluate(() => { window.say.mob(30, 62, 240); }); await fight(2600, 30); await look(); await fight(1300, 30); await press(page, '.odin-fs-immersive'); const v = await last(page), c = await legacy(page); near(v.pitch, 230, 1e-3, '接到一半關掉沉浸：原廠俯視'); assert.deepEqual([c.fov, c.hero, v.sky, v.shell], [15, true, false, true]); await page.clock.runFor(3000); const w = await last(page); near(Math.hypot(w.eye[0] - 60, w.eye[1] - 240), 62.5 * Math.cos(50 * Math.PI / 180), 0.2, '原廠的距離（縮放照原廠慢慢回來）');
};
// S4 城鎮探索走路：搖桿的手指按著走，另一根手指往上拖；放開鏡頭那根，角度留著、人照走
const town = async s => {
  const { page, touch } = s; await page.evaluate(() => { window.allowed = true; window.x.update({ allowed: true, dir: null, near: [] }); }); await press(page, '.odin-fs-full'); await page.clock.runFor(1000);
  await touch('touchStart', [[110, 650]]); await page.clock.runFor(16); for (let i = 1; i <= 5; i++) { await touch('touchMove', [[110, 650 - i * 10]]); await page.clock.runFor(16); }
  await touch('touchStart', [[110, 600], [300, 500]]); await page.clock.runFor(16); for (let i = 1; i <= 12; i++) { await touch('touchMove', [[110, 600], [300, 500 - i * 20]]); await page.clock.runFor(16); }
  await page.evaluate(() => window.say.walk(150, 170)); await touch('touchEnd', [[110, 600]]); await page.clock.runFor(2500); const a = await last(page); assert.ok(a.pitch < 160 && a.sky, `邊走邊抬頭：${a.pitch}`); assert.ok(a.hero[1] > 160, '人在走'); assert.ok((await page.evaluate(() => window.sent)).some(b => b.action === 'explore_move'), '搖桿照送走路');
  await page.clock.runFor(5000); near((await last(page)).pitch, a.pitch, 1e-6, '放開鏡頭那根：角度留著'); await touch('touchEnd', []);
};
// S5 空拍機：往上拖也是抬頭；抬著頭起飛、回到角色，都從那個畫面接、不跳，回來還是那個角度
const drone = async s => {
  const { page } = s; await page.evaluate(() => { window.allowed = true; window.x.update({ allowed: true, dir: null, near: [] }); }); await press(page, '.odin-fs-full'); await page.clock.runFor(1000); await drag(s, 300, 600, 0, -280); await page.clock.runFor(2000); const was = await last(page), z = await legacy(page); assert.ok(was.pitch < 150, `抬頭 ${was.pitch}`);
  let n = await count(page); await page.evaluate(() => document.querySelector('.odin-fs-immersive').click()); await page.clock.runFor(2500); let list = await frames(page, n - 1); assert.equal(list.at(-1).fly, true, '起飛了'); calm(list, '起飛'); assert.ok(list.every(f => Math.hypot(...f.eye.map((e, k) => e - f.hero[k])) < 45), '從角色旁邊起飛'); assert.equal(list.at(-1).shell, false, '空拍機自己也不畫黑地面');
  await page.evaluate(() => document.querySelector('.odin-fs-immersive').click()); await page.clock.runFor(6000); const p0 = (await last(page)).pitch; await drag(s, 300, 500, 0, 120); await page.clock.runFor(4000); const down = (await last(page)).pitch; await drag(s, 300, 500, 0, -120); await page.clock.runFor(4000); const up = (await last(page)).pitch; assert.ok(up < down - 10, `空拍機往上拖：${down} → ${up}（原本 ${p0}）`);
  n = await count(page); await page.evaluate(() => document.querySelector('.odin-drone-home').click()); await page.clock.runFor(4000); list = await frames(page, n - 1); const back = list.at(-1), y = await legacy(page); assert.equal(back.fly, false); near(back.pitch, was.pitch, 0.01, '回來：還是抬著頭'); back.eye.forEach((e, i) => near(e, was.eye[i], 0.05, '回來：鏡頭在原來的地方')); near(back.fov, was.fov, 0.01, '鏡片'); assert.deepEqual([y.angle, y.final, y.zoom], [z.angle, z.final, z.zoom], '原廠的角度與縮放'); calm(list, '回到角色'); assert.deepEqual([back.sky, back.shell], [true, false], '回來還抬著頭：天空照畫');
};
// S6 斷界與擦玻璃：霧來時單指＝斬（鏡頭不動）、兩指＝上下左右都能轉；擦玻璃的手指不轉鏡頭
const gestures = async s => {
  const { page, touch } = s; await press(page, '.odin-fs-full'); await page.clock.runFor(1000); await page.evaluate(() => { window.armed = true; }); const was = await last(page);
  await drag(s, 300, 600, -40, -200); await page.clock.runFor(1000); let now = await last(page); assert.deepEqual([now.pitch, now.yaw, now.sky], [was.pitch, was.yaw, false], '霧來了：單指不轉鏡頭'); assert.deepEqual(await page.evaluate(() => window.slash), ['start', 'strike'], '單指＝斬');
  await touch('touchStart', [[150, 600]]); await page.clock.runFor(16); await touch('touchStart', [[150, 600], [250, 600]]); await page.clock.runFor(16); for (let i = 1; i <= 12; i++) { await touch('touchMove', [[150 - i * 3, 600 - i * 16], [250 - i * 3, 600 - i * 16]]); await page.clock.runFor(16); } await touch('touchEnd', []); await page.clock.runFor(1500);
  now = await last(page); near(now.pitch, 230 - 184 / H * 300, 3.5, '兩指往上＝抬頭（第一步算不算進去差 16 px）'); near(turn(now.yaw, was.yaw), 34.5 / W * 720, 3.5, '同時左右'); assert.equal(now.sky, true); assert.equal((await page.evaluate(() => window.slash)).filter(x => x === 'strike').length, 1, '兩指不出招');
  await page.evaluate(() => { window.armed = false; window.wet = true; window.rubs = 0; }); await drag(s, 300, 500, 60, 120); await page.clock.runFor(1000); const wiped = await last(page); assert.deepEqual([wiped.pitch, wiped.yaw], [now.pitch, now.yaw], '起點在水上＝擦玻璃，不轉'); assert.ok(await page.evaluate(() => window.rubs) > 5, '有在擦');
};
// S6b 霧天的擋風玻璃讓開主角：抬頭後主角在畫面下緣，淡霧區跟著他（那裡起手＝轉鏡頭），他原本那一塊的兩側變成有霧（起手＝擦）
const fog = async s => {
  const { page } = s; await press(page, '.odin-fs-full'); await page.evaluate(() => window.glass.force({ weather: 'fog', ms: Date.parse('2026-12-23T12:00:00+08:00') })); const at = async () => { await page.evaluate(() => { window.pane = true; }); await page.clock.runFor(100); return page.evaluate(() => { window.pane = false; return [[60, 422], [60, 768], [195, 50], [195, 422]].map(([x, y]) => window.stage.glassClaims(x, y)); }); }; // 前兩點貼著左邊：正中一直是乾淨的（使用者 12/24「中間乾淨，效果集中在四周」）＝第四點，永遠轉鏡頭
  assert.deepEqual(await at(), [false, true, true, false], '俯視：主角在正中'); await drag(s, 300, 600, 0, -330, 20); await page.clock.runFor(1500); assert.deepEqual(await at(), [true, false, true, false], '抬頭：主角在下緣'); await drag(s, 300, 200, 0, 500, 30); await page.clock.runFor(1500); assert.deepEqual(await at(), [false, true, true, false], '放回俯視：回到正中');
  await press(page, '.odin-fs-immersive'); await page.evaluate(() => { window.say.mob(20, 152, 150); }); const fight = async ms => { for (let t = 0; t < ms; t += 650) { await page.evaluate(() => window.say.hit(10, 20)); await page.clock.runFor(650); } }; await fight(3900);
  const n = await count(page); await drag(s, 300, 600, 0, -300, 60); await fight(2600); const low = (await last(page)).uv; assert.ok(low[1] < 0.4, `導演模式下抬頭：主角在 ${low}`); await fight(7800); const list = (await frames(page, n)).map(f => f.uv), far = list.slice(1).map((u, i) => Math.hypot(u[0] - list[i][0], u[1] - list[i][1])); assert.ok(Math.max(...far) < 0.05, `接過來、接回去：讓開的那一塊一格最多移 ${Math.max(...far)}`); assert.deepEqual(list.at(-1), [0.5, 0.5], '接完：回到正中（導演模式照舊）');
};
// S7 背貼著牆往上看：站不下，照原廠第一人稱把角色藏起來（鏡頭不進牆）；轉過來有地方就出現；換圖、離開全螢幕都還原
const wall = async s => {
  const { page } = s; await page.evaluate(() => window.enter('geffen', 250, 149)); await mapped(page); await press(page, '.odin-fs-full'); await page.clock.runFor(1500); assert.equal((await last(page)).hid, false, '俯視：照原廠隔著房子看');
  await drag(s, 300, 600, 0, -260, 20); await page.clock.runFor(2000); let v = await last(page); assert.ok(v.pitch < 150 && v.hid && v.eye[1] > 147.4, `背貼牆：藏起來、眼睛 ${v.eye}`); assert.deepEqual(v.sky, true); const big = f => f.num * 16.5 / (2 * Math.hypot(f.eye[0] - f.hero[0], f.eye[1] - f.hero[1], f.eye[2] - f.hero[2] - 1.3) * Math.tan(f.fov / 2 * Math.PI / 180)); assert.ok(big(v) < 2.2, `鏡頭貼近時傷害數字不蓋住畫面：是俯視時的 ${big(v)} 倍`);
  const n = await count(page); await drag(s, 300, 300, -97, 0, 40); await page.clock.runFor(2000); v = await last(page); assert.equal(v.hid, false, `轉過來有地方：角色出現（${v.eye}）`); assert.ok(Math.hypot(v.eye[0] - 250, v.eye[1] - 149) > 4); assert.ok((await frames(page, n)).every(f => f.eye[1] > 147.4 || f.eye[0] > 260 || f.eye[0] < 240), '轉的路上不進牆');
  await drag(s, 100, 300, 97, 0, 40); await page.clock.runFor(1500); assert.equal((await last(page)).hid, true, '轉回去又藏'); await page.evaluate(() => window.enter('prontera', 150, 150)); await page.clock.runFor(1000); let c = await legacy(page), f = await last(page); assert.deepEqual([c.hid, c.angle[0], c.final[0], c.fov, f.sky, f.shell], [false, 230, 230, 15, false, true], '換圖：原廠的鏡頭，角色在');
  await page.evaluate(() => window.enter('geffen', 250, 149)); await mapped(page); await page.clock.runFor(500); await drag(s, 300, 600, 0, -260, 20); await page.clock.runFor(1500); assert.equal((await last(page)).hid, true); await press(page, '.odin-fs-close'); await page.clock.runFor(1000); c = await legacy(page); f = await last(page); assert.deepEqual([c.hid, c.angle[0], c.fov, f.sky, f.shell], [false, 230, 15, false, true], '離開全螢幕：同上');
};
// S7b 黑地磚：純黑和帶淡淡雜訊的黑（室內、洞穴的貼圖最亮到 7，滿分 255）都要藏；真的地面（再暗也有 20）照畫；俯視時全部照原廠畫
const floor = async ({ page }) => assert.deepEqual(await page.evaluate(() => [0, 7, 20, 90].map(v => [window.tile(v, true), window.tile(v, false)])), [[false, true], [false, true], [true, true], [true, true]]);
// S8 橫式：抬到頂，角色的頭還在畫面裡；在鏡頭後面的人，名字和血條不會倒映到畫面上
const wide = async s => {
  const { page } = s; await page.setViewportSize({ width: H, height: W }); await page.clock.runFor(1000); assert.equal(await page.evaluate(() => window.fs.mode()), 'landscape', '手機轉橫：自己進全螢幕'); await page.evaluate(([w, h]) => window.stage.size(w, h, 1), [H, W]); await page.clock.runFor(200); await drag(s, 600, 330, 0, -300, 20); await page.clock.runFor(1500); const v = await last(page); assert.ok(v.pitch > 150 && v.pitch < 160 && v.sky, `橫式抬到頂 ${v.pitch}`);
  const a = Math.atan2(v.eye[2] - 2.6, Math.hypot(v.eye[0] - v.hero[0], v.eye[1] - v.hero[1])) * 180 / Math.PI, below = (a + (180 - v.pitch)) / (v.fov / 2); assert.ok(below > 0.2 && below < 1, `頭在下半 ${below}`);
  const [behind, front] = await page.evaluate(() => [window.heads(-5), window.heads(5)]); assert.ok(behind.every(x => x < -5000), `鏡頭後面：移到畫面外 ${behind}`); assert.ok(front.every(x => x > -200 && x < 1000), `前面：照常 ${front}`);
};

// S9 觀賞點：進場就朝著主景、放平；玩家拖過之後，狀態再來、同一個地方重連都照他的；換另一個站位、從別的圖來重新擺；離開（狩獵圖同名）回原廠俯視；旗標比地圖晚到也一樣
const view = async s => {
  const { page } = s, [one, two] = VIEW_CELLS.yuno_fild03, HOME = [230, 0, 125], on = v => page.evaluate(v => { window.viewing = v; window.stage.viewCamera(); }, v), cam = async () => { await page.clock.runFor(1500); const c = await legacy(page); return [...c.final, c.zoom[1]].map(v => Math.round(v * 10) / 10 + 0); }, of = c => [c.pitch, c.yaw, c.zoom];
  const go = async (map, x, y) => { await page.evaluate(a => window.enter(...a), [map, x, y]); await mapped(page); };
  await on(true); await go('yuno_fild03', one.x + 2, one.y - 1); assert.deepEqual(await cam(), of(one), '進場'); assert.ok(Math.abs((await last(page)).pitch - one.pitch) < 12, '畫面真的放平了');
  await press(page, '.odin-fs-full'); await drag(s, 200, 300, 60, 30, 12); const own = await cam(); assert.ok(Math.abs(own[1] - one.yaw) > 20, `拖得動 ${own}`);
  await on(true); assert.deepEqual(await cam(), own, '狀態再來一次'); await go('yuno_fild03', one.x + 2, one.y - 1); assert.deepEqual(await cam(), own, '同一個地方重連'); await page.evaluate(([x, y]) => window.say.walk(x, y), [one.x - 25, one.y]); await page.clock.runFor(9000); await go('yuno_fild03', one.x - 25, one.y); assert.deepEqual(await cam(), own, '走遠了再重連，還是照他的');
  await go('yuno_fild03', two.x, two.y); assert.deepEqual(await cam(), of(two), '另一個站位'); await on(false); assert.deepEqual(await cam(), HOME, '回到同名的狩獵圖');
  await go('prontera', 150, 150); assert.deepEqual(await cam(), HOME); await go('yuno_fild03', one.x, one.y); assert.deepEqual(await cam(), HOME, '狩獵圖不轉'); await on(true); assert.deepEqual(await cam(), of(one), '旗標晚到');
  await page.evaluate(() => window.stage.cameraReset()); assert.deepEqual(await cam(), of(one), '離開全螢幕：回到這個站位的鏡頭');
};

const swapped = (source, from, to) => { assert.equal(source.split(from).length, 2, `錨點要恰好一處：${from}`); return source.replace(from, () => to); }; // 產品那行改寫了就在這裡停，不要變成頁面裡找不到東西
const SCENARIOS = { plain, pinch, hunt, midway, town, drone, gestures, fog, wall, floor, wide, view }, GLASS = 'odin-glass-stage.mjs', SERVED = { fog: { [GLASS]: swapped(read(GLASS), 'const made = installGlass(', 'window.heroAt = hero; const made = window.glass = installGlass(') } }; // fog：把裝好的玻璃留一份在頁面上，好叫它起霧、問它主角在哪
for (const [name, scenario] of Object.entries(SCENARIOS)) void test(`抬頭看天空 ${name}`, { timeout: 240000 }, () => run(SERVED[name] ?? {}, scenario));
// 第二道保險：接續的走法（odin-look.mjs：先轉再退）故意改成會鑽地的，舞台還是把眼睛擋在地面上（真地圖有坡、角色會走動，光靠走法不夠）
const DUG = { 'odin-look.mjs': read('odin-look.mjs').replace('const turn = 1 - smooth(Math.min(1, u / 0.65)), reach = 1 - smooth(Math.max(0, (u - 0.35) / 0.65));', 'const reach = 1 - smooth(Math.min(1, u / 0.65)), turn = 1 - smooth(Math.max(0, (u - 0.35) / 0.65));') };
void test('抬頭看天空 midway：走法算低了也不進地裡', { timeout: 240000 }, () => { assert.notEqual(DUG['odin-look.mjs'], read('odin-look.mjs')); return run(DUG, s => midway(s, true)); });

// [改壞什麼, 檔, 原文（恰一處）, 換成, 該殺它的情境]
const MUTANTS = [
  ['觀賞點拖過又被拉回來', STAGE, 'view.touch(); lookHeld ??=', 'lookHeld ??=', 'view'],
  ['導演的鏡頭拖不動', LOOK, 'if (drag && theirs && (dx || dy)) take();', '', 'hunt'],
  ['接過來直接跳', LOOK, 'rig.reset(); blend.start(v); Camera', 'rig.reset(); Camera', 'hunt'],
  ['導演回來直接跳', LOOK, 'if (held) blend.start(drawn()); ', '', 'hunt'],
  ['手指還按著導演就回來', HUNT, 'if (tilt.finger() && director.on()) director.hold(tick);', '', 'hunt'],
  ['接回去的路上照導演的畫', HUNT, 'if (tilt.on()) { const v = tilt.give(', 'if (false) { const v = tilt.give(', 'hunt'],
  ['抬頭時照導演的景深糊', LOOK, 'return d.mode && k > 0 ? { ...d, strength: d.strength * k } : DEEP;', 'return d;', 'hunt'],
  ['走法算低了就鑽進土堤', LOOK, 'return [eye[0], eye[1], eye[2] + lift]; };', 'return eye; };', 'midway', DUG],
  ['過了坎一格掉下去', LOOK, 'lift = Math.max(need, lift * Math.exp(-dt / 0.2));', 'lift = need;', 'midway'],
  ['還在接回來就離場飛走', HUNT, 'pip: () => !reel.busy() && !tilt.on(),', 'pip: () => !reel.busy(),', 'midway'],
  ['瞬移時還在接舊的地方', HUNT, 'droneEnd(true); tilt.reset(); director.map', 'droneEnd(true); director.map', 'midway'],
  ['關掉沉浸時還在接', HUNT, 'tilt.reset(); director.set(on, tick);', 'director.set(on, tick);', 'midway'],
  ['抬著頭斷界就不開（只數畫面裡的怪）', HUNT, 'reel.directing = () => directing() || tilt.on();', '', 'plain'],
  ['抬頭看不到天空', HUNT, '(drone.on() ? flyer : tilt.on() ? gazer : director)', '(drone.on() ? flyer : director)', 'plain'],
  ['天空那一筆不見了', SKY, 'if (wet < top) strip(down ? low : full, at, wet, top);', '', 'plain'],
  ['天空叫了畫、畫面上沒有', SKY, 'gl.bindVertexArray(net); gl.drawElements(', 'gl.drawElements(', 'plain'],
  ['抬頭時還畫黑地面', HUNT, 'solo: on => setVoid(on) });', 'solo: () => {} });', 'plain'],
  ['回到俯視後黑地面不見了', LOOK, 'if (!owned) project(LOOK.lens); solo(false); }', 'if (!owned) project(LOOK.lens); }', 'plain'],
  ['鏡片沒還', LOOK, 'if (!owned) project(LOOK.lens); solo(false); }', 'solo(false); }', 'plain'],
  ['原廠的縮放被吃掉', LOOK, 'if (raw) { Camera.zoom = raw.zoom; Camera.angle[0] = raw.pitch; raw = null; }', 'if (raw) { Camera.angle[0] = raw.pitch; raw = null; }', 'plain'],
  ['遮蔽淡化看著腳下的地', LOOK, 'Camera.focus[1] = -(at[2] + LOOK.tall);', '', 'plain'],
  ['平視時影子的深度除以零', LOOK, 'Camera.getLatitude = () => Math.max(10, Math.abs(Camera.angle[0] - 180));', '', 'plain'],
  ['走路就彈回俯視', LOOK, 'if (!on) { on = true; solo(true); }', 'if (Session.Entity.walk.total > 0) this.angleFinal[0] = LOOK.down; if (!on) { on = true; solo(true); }', 'plain'],
  ['起飛從俯視開始', HUNT, 'const low = tilt.on() ? tilt.drawn() : null,', 'const low = null,', 'drone'],
  ['回到角色先滑到俯視', HUNT, 'if (fov === before.fov && before.angle[0] < LOOK.down) return tilt.at(before, t);', '', 'drone'],
  ['起飛後黑地面又回來', HUNT, 'tilt.reset(); landed = false; fadeOff(); setVoid(true);', 'landed = false; fadeOff(); setVoid(true);', 'drone'],
  ['空拍機結束後鏡頭從它看的那一點慢慢追回來', LOOK, 'else if (theirs) home();', 'else theirs = held = false;', 'drone'],
  ['空拍機往上拖是低頭', 'odin-drone.mjs', 'clamp(pitchT + ((y - drag.y)', 'clamp(pitchT - ((y - drag.y)', 'drone'],
  ['斷界時兩指只能左右', STRIKE, 'const [x, y, g] = middle(); look?.(x, y); if (Math.abs(g - gap) > 2)', 'const [x, , g] = middle(); look?.(x, 0); if (Math.abs(g - gap) > 2)', 'gestures'],
  ['擦玻璃的手指也轉鏡頭', 'odin-explore.mjs', 'if (!rubber) look(event.clientX, event.clientY);', 'look(event.clientX, event.clientY);', 'gestures'],
  ['玻璃讓開主角的那一塊一格跳走', LOOK, 'const k = on ? (blend.on() ? blend.done() : 1) : theirs && blend.on() ? 1 - blend.done() : 0;', 'const k = on ? 1 : 0;', 'fog'],
  ['玻璃以為主角還在正中', STAGE, '() => hunt?.heroUv() ?? heroUv,', '() => heroUv,', 'fog'],
  ['貼近時傷害數字蓋住畫面', HUNT, 'damage: Math.min(1, Math.max(0.3, (Camera.zoom * Math.tan((Renderer.vFov * Math.PI) / 360)) / 16.5))', 'damage: 0.6', 'wall'],
  ['背貼牆不藏主角（鏡頭在他身體裡）', LOOK, 'hidden = v; Session.Entity.hideEntity = v;', 'hidden = v;', 'wall'],
  ['離開時主角還藏著', LOOK, 'rig.reset(); hide(false); if', 'rig.reset(); if', 'wall'],
  ['黑地磚的淡雜訊留下一塊塊黑片', HUNT, 'max(c.g, c.b)), 0.03); }', 'max(c.g, c.b)), 0.012); }', 'floor'],
  ['鏡頭後面的人，名字倒映到畫面上', LOOK, 'if (m[15] >= 1) return', 'if (true) return', 'wide'],
];
for (const [name, file, from, to, scenario, more] of MUTANTS) void test(`改壞會被抓到：${name}`, { timeout: 240000 }, async () => {
  const served = { ...SERVED[scenario], ...more }, source = served[file] ?? read(file); assert.equal(source.split(from).length, 2, `錨點要恰好一處：${from}`);
  await assert.rejects(run({ ...served, [file]: source.replace(from, () => to) }, s => SCENARIOS[scenario](s, Boolean(more))), assert.AssertionError, `存活：${name}`);
});
