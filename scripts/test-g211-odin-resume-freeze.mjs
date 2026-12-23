// G8L-211 resume-freeze（使用者 12/17，iPhone 主畫面網頁：「開著奧丁之眼看角色狩獵，跳出去開別的 app 再切回來，畫面就都不動了…log 還是有在跑」）。
// 規則：切回來 3 秒內 Legacy 畫面要再畫（幀數增加）、主角跟著新的封包走（座標變），不用重新整理頁面；每種「切出」各一條：
//   WebGL 環境被收（有 restored／沒有 restored／看得見時被收／新環境也建不出來）、頁面凍結→恢復（CDP Page.setWebLifecycleState）、隱藏 10 秒／3 分鐘、
//   串流斷線重連；樣子一樣＝主角像素量和切出前相近、換上之後 0 個 GL 錯誤；連續切 10 次資源不累積（leak-probe，同 test-g211-leak-guard.mjs）。
// 修前對照：G211_RESUME_BEFORE=<資料夾> 時，資料夾裡有的檔（origin/main 的產品檔，同樣的相對路徑）優先送，同一份測試量修前。
// 真 Chromium（手機模擬 393×805）＋真 odin-eye*.js＋真 odin-rbl-stage.mjs／Legacy vendor；地圖資料由測試回答 LOAD_MAP，MapRenderer.onRender 換成
// 「清畫面＋畫實體＋數幀」（頁面骨架同 test-g211-odin-smooth.mjs）。Playwright 手動時鐘，不 sleep。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createRblClientStatic, rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { actBytes, sprBytes } from './lib/odin-fx-k6a-files.mjs';
import { RECORD_PATH, sha256 } from './lib/odin-rbl-assets.mjs';
import { describeLeaks, leakProbe, leaks } from './lib/leak-probe.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const BEFORE = process.env.G211_RESUME_BEFORE;
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
let browser;
before(async () => { browser = await chromium.launch({ args: ['--js-flags=--expose-gc'] }); }); // gc：連續切 10 次的資源判定（同 test-g211-leak-guard.mjs）
after(async () => { await browser?.close(); });

function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<style>${read(file)}</style>`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl/';
  const [{ createRblStage }, { default: Thread }, { default: Renderer }, { default: Session }, { default: MapRenderer }, { default: EntityManager }, { default: Camera }, { default: Altitude }] = await Promise.all([
    '/odin-rbl-stage.mjs', V + 'Core/Thread.js', V + 'Renderer/Renderer.js', V + 'Engine/SessionStorage.js', V + 'Renderer/MapRenderer.js', V + 'Renderer/EntityManager.js', V + 'Renderer/Camera.js', V + 'Renderer/Map/Altitude.js',
  ].map(url => import(url)));
  window.Renderer = Renderer;
  const fog = { use: false, near: 0, far: 1, color: [0, 0, 0] };
  // 每幀：清成亮灰底＋畫實體（主角是原廠 SpriteRenderer／SpriteBatch 畫的精靈）；數幀、數 GL 錯誤（用到死掉的物件＝INVALID_OPERATION）；
  // sample 時讀整張畫布，數不是底色的像素（主角畫得出來＝>0，和切出前比）
  window.renders = 0; window.glErrors = 0; window.px = null; window.sample = false;
  MapRenderer.onRender = (tick, gl) => {
    window.renders++;
    Camera.update(tick);
    gl.clearColor(0.9, 0.9, 0.9, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    EntityManager.render(gl, Camera.modelView, Camera.projection, fog, false);
    const err = gl.getError();
    // 第 1 幀讀到的是 boot 留下的（修前同樣有：INVALID_OPERATION 一個），不算
    if (err !== gl.NO_ERROR && window.renders > 1) { window.glErrors++; window.firstErr ??= [err, window.renders]; }
    if (!window.sample) return;
    window.sample = false;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let n = 0; for (let i = 0; i < buf.length; i += 4) if (Math.abs(buf[i] - 230) > 12) n++;
    window.px = n;
  };
  // 地圖資料不在 CI：worker 的 LOAD_MAP 由測試回答（50 ms 後載好）；地面是 400×400 可走平地（Altitude 型別 0，Altitude.js:376）。loads 是要求載圖的次數。
  window.loads = 0;
  const send = Thread.send;
  Thread.send = (type, data, callback) => {
    if (type !== 'LOAD_MAP') return send(type, data, callback);
    window.loads++;
    setTimeout(() => { Altitude.init({ width: 400, height: 400, cells: new Float32Array(400 * 400 * 5) }); callback(true); }, 50);
    return 0;
  };
  const index = await (await fetch('/ro/client/rbl/index.json')).json();
  // rebase：app.js 接 odin-sight-link rebase（關掉這段 sight、開新的一段、向 Native 要 base）；onDead：app.js 整頁重載
  window.rebases = 0; window.dead = 0;
  const stage = window.stage = createRblStage({ scope: index.scope, selfLook: () => ({ sex: 1, hair: 2 }), rebase: () => { window.rebases++; window.dropStream(); window.resubscribe(); }, onDead: () => { window.dead++; }, diagnose: (kind, file) => (window.miss ??= []).push(kind + " " + file) });
  let feed = null, serverAt = 1000, at = [170, 370];
  window.base = (x, y) => feed.feed(undefined, { k: 'base', map: 'prt_fild08', self: { id: 10, kd: 'pc', cls: 0, x, y, dir: 0, st: 0, spd: 150, opt: 0, lv: 9 } });
  // 狩獵中的一步：Native 推來主角從目前格子走一格（sight 事件 mv，odin-rbl-feed）
  window.walk = () => {
    const hero = EntityManager.get(Session.AID), [fx, fy] = [...hero.position].map(Math.round);
    serverAt += 1000; at = [fx + 1, fy];
    return feed.feed({ e: 'mv', at: serverAt, id: 10, fx, fy, tx: fx + 1, ty: fy, t0: serverAt, src: 'sight' });
  };
  // 串流斷線（app.js closeStateStreamTemporarily → roOdinSight.streamClosed → sight link destroySession → feed.close）與重連後新的一段 sight（buildSession → stage.open → base）
  window.dropStream = () => { feed?.close(); feed = null; };
  window.resubscribe = () => { feed = stage.open(); window.base(...at); }; // Native 的新 base：主角現在的格子
  window.look = () => {
    const rbl = document.querySelector('canvas.odin-eye-rbl'), hero = EntityManager.get(Session.AID);
    return { renders: window.renders, rblShown: Boolean(rbl && !rbl.hidden), hero: hero ? [...hero.position].slice(0, 2).map(v => +v.toFixed(2)) : null, rendering: Renderer.rendering,
      lost: Renderer.gl.isContextLost(), loads: window.loads, overlay: Boolean(Renderer.errorOverlay && Renderer.errorOverlay.style.display !== 'none'), glErrors: window.glErrors, px: window.px, firstErr: window.firstErr, miss: window.miss, rebases: window.rebases, dead: window.dead,
      canvases: document.querySelectorAll('canvas.odin-eye-rbl').length, ...stage.diagnostics() };
  };
  window.eye = window.roOdinEye.mount({ storage: null, legacyScene: () => stage, sceneWait: () => feed !== null && stage.waiting(),
    onIntent: on => { if (on) { feed = stage.open(); window.base(170, 370); } else { feed?.close(); feed = null; } } });
} catch (error) { out.error = String(error?.stack ?? error); }
out.done = true;
</script></body></html>`;
}

// 每幀 GL 呼叫的主執行緒時間：同一支 gl，boot 結束後殼仍裝著（改前的常態：只轉發、不記錄）對殼拆掉（改後、沒被收過的常態）。一幀 2000 個呼叫
// （bind／uniform 2000 個＋draw 20 個：量的是轉發本身，不是軟體 GPU 畫三角形），交錯各跑 7 次取中位數。不用手動時鐘（要真的 performance.now）。
const BENCH = `<!doctype html><meta charset="utf-8"><canvas width="64" height="64"></canvas><script type="module">
window.onerror = (m) => { window.__bench = { error: String(m) }; };
const { shellGl, shellEndBoot } = await import('/odin-rbl-context.mjs');
const gl = shellGl(document.querySelector('canvas').getContext('webgl2'));
const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
const p = gl.createProgram();
gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\\nin vec2 a; void main() { gl_Position = vec4(a, 0, 1); }'));
gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\\nprecision mediump float; uniform float u; uniform vec4 c; out vec4 o; void main() { o = c * u; }'));
gl.linkProgram(p);
const u = gl.getUniformLocation(p, 'u'), c = gl.getUniformLocation(p, 'c'), b = gl.createBuffer(), t = gl.createTexture();
gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1]), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.useProgram(p);
const frame = () => { for (let i = 0; i < 500; i++) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1f(u, i); gl.uniform4f(c, 1, 0, 0, 1); if (i % 25 === 0) gl.drawArrays(gl.TRIANGLES, 0, 3); } };
const run = () => { const t0 = performance.now(); for (let f = 0; f < 20; f++) frame(); return (performance.now() - t0) / 20; };
const wrapped = [], native = [];
const shell = Object.fromEntries(Object.getOwnPropertyNames(WebGL2RenderingContext.prototype).filter(k => Object.hasOwn(gl, k)).map(k => [k, Object.getOwnPropertyDescriptor(gl, k)]));
shellEndBoot(gl); // 先結束 boot：改前的殼在 boot 後也不記錄，只轉發
run();
for (let k = 0; k < 7; k++) {
  for (const [name, d] of Object.entries(shell)) if (gl[name] !== d.value) Object.defineProperty(gl, name, d); // 殼裝回（改前）
  wrapped.push(run());
  shellEndBoot(gl); // 改後：沒被收過的常態
  native.push(run());
}
const med = a => a.slice().sort((x, y) => x - y)[3];
window.__bench = { wrappedMs: med(wrapped), nativeMs: med(native), drawNative: gl.drawArrays === WebGL2RenderingContext.prototype.drawArrays };
</script>`;

async function withServer(fn) {
  const root = mkdtempSync(join(tmpdir(), 'g211-odin-resume-'));
  const put = (rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), bytes); };
  try {
    const record = JSON.parse(readFileSync(join(import.meta.dirname, '..', RECORD_PATH), 'utf8'));
    const act = actBytes({ actions: Array.from({ length: 40 }, () => ({ animations: Array.from({ length: 4 }, () => [{ x: 0, y: 0, index: 0 }]) })), sounds: 0 });
    const tone = Array.from({ length: 256 }, (_, i) => (i === 1 ? [128, 128, 128, 0] : [0, 0, 0, 0]));
    const bytes = { '.spr': sprBytes({ indexed: [{ width: 20, height: 40, pixels: Array(800).fill(1) }], palette: tone }), '.act': act, '.pal': Buffer.alloc(1024, 128) };
    const files = {}, shas = {};
    for (const [ext, content] of Object.entries(bytes)) { shas[ext] = sha256(content); put(`ro/client/rbl/obj/${shas[ext]}.bin`, content); }
    for (const { key } of record.files) if (/^data\/(sprite|palette)\//.test(key) && shas[extname(key)]) files[rblKey(key)] = shas[extname(key)];
    const indexJson = JSON.stringify({ scope: { maps: ['prt_fild08'], jobs: [0], sexes: [0, 1], hairs: [0, 1, 2] }, files });
    put('ro/client/rbl/index.json', indexJson); // 精靈檔服務從這裡查檔（主角要畫得出來，才量得到樣子）
    const serveRbl = createRblClientStatic({ publicRoot: root });
    const page = eyePage();
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page); return; }
      if (url.pathname === '/bench') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(BENCH); return; }
      if (url.pathname === '/ro/client/rbl/index.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(indexJson); return; }
      if (url.pathname === '/api/auction/assets/loading/loading-manifest.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('[]'); return; }
      const ours = rblKeyOfPath(url.pathname) && await serveRbl(url.pathname, res, req, {});
      if (ours) return;
      const here = resolve(DASH, `.${decodeURIComponent(url.pathname)}`), old = BEFORE && resolve(BEFORE, `.${decodeURIComponent(url.pathname)}`);
      if (!here.startsWith(DASH) || !TYPES[extname(here)]) { res.writeHead(404); res.end(); return; }
      const file = old && old.startsWith(resolve(BEFORE)) && existsSync(old) ? old : here;
      try { const body = readFileSync(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
    });
    await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
    try { return await fn(server); } finally { await new Promise(ok => server.close(ok)); }
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const look = page => page.evaluate(() => window.look());
const tick = (page, ms) => page.clock.runFor(ms);
// WebGL 物件依環境分開數（舊環境收掉後它的物件就沒了，不再有 delete；只算目前這個環境還活著的）
function glLiveByContext() {
  const per = globalThis.__glLive = new WeakMap(), P = WebGL2RenderingContext.prototype;
  for (const k of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Program', 'Shader']) {
    const make = P[`create${k}`], drop = P[`delete${k}`], is = P[`is${k}`];
    P[`create${k}`] = function (...a) { const r = make.apply(this, a); if (r) { const m = per.get(this) ?? {}; per.set(this, m); m[k] = (m[k] || 0) + 1; } return r; };
    P[`delete${k}`] = function (o) { if (o && is.call(this, o)) { const m = per.get(this); if (m) m[k]--; } return drop.call(this, o); };
  }
}
// 手機模擬（iPhone 主畫面網頁的視窗，COMMON-RULES 10/29）；眼開好、地圖畫好、主角在走
async function hunting(server, fn, { probe = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 805 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    if (probe) { await page.addInitScript(leakProbe); await page.addInitScript(glLiveByContext); }
    await page.clock.install({ time: 0 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__out?.done, null, { timeout: 120000 });
    const broken = await page.evaluate(() => window.__out.error);
    if (broken) throw new Error(`page did not start: ${broken}`);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 30000));
    await page.click('#odinEyeToggle');
    await tick(page, 3000);
    await page.evaluate(() => window.walk());
    await tick(page, 1000);
    await page.evaluate(() => { window.sample = true; });
    await tick(page, 100);
    const before = await look(page);
    assert.deepEqual([before.rblShown, before.parked, before.loads, before.glErrors], [true, false, 1, 0], `nonvacuous: 眼開著、畫面在畫、沒有 GL 錯誤 ${JSON.stringify(before)}`);
    assert.ok(before.px > 0, `nonvacuous: 主角畫得出來 ${before.px}`);
    await fn(page, before, ctx);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
}
// 切回來 1.5 秒：畫面已經換上；3 秒：幀數增加、主角照新的封包走、樣子和切出前一樣（同一個主角的像素量、這段時間 0 個 GL 錯誤）、沒有原廠的英文遮罩
async function moves(page, before, why) {
  await tick(page, 1500);
  const a = await look(page);
  await page.evaluate(() => window.walk());
  await tick(page, 1400);
  await page.evaluate(() => { window.sample = true; });
  await tick(page, 100);
  const b = await look(page);
  const summary = `${why}：${JSON.stringify({ before: { px: before.px }, a: { renders: a.renders, hero: a.hero, rblShown: a.rblShown, glErrors: a.glErrors }, b: { renders: b.renders, hero: b.hero, rblShown: b.rblShown, px: b.px, glErrors: b.glErrors, overlay: b.overlay, map: b.map, loads: b.loads, rebases: b.rebases, dead: b.dead, canvases: b.canvases } })}`;
  console.log(summary);
  assert.ok(a.rblShown, `1.5 秒內畫面已換上 ${summary}`);
  assert.ok(b.renders > a.renders && b.rblShown && !b.lost, `畫面在畫 ${summary}`);
  assert.notDeepEqual(b.hero, a.hero, `主角在動 ${summary}`);
  assert.equal(b.glErrors, a.glErrors, `換上之後沒有 GL 錯誤（沒有用到死掉的物件）${summary}`);
  assert.ok(b.px > before.px * 0.5 && b.px < before.px * 1.5, `樣子和切出前一樣（主角像素量）${summary}`);
  assert.deepEqual([b.overlay, b.canvases, b.dead], [false, 1, 0], `沒有英文遮罩、只有一張 Legacy 畫布、沒有整頁重載 ${summary}`);
  return b;
}
const setHidden = (page, hidden) => page.evaluate(value => {
  for (const [key, v] of [['hidden', value], ['visibilityState', value ? 'hidden' : 'visible']]) Object.defineProperty(document, key, { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);
// 收掉目前畫布的環境（WEBGL_lose_context：瀏覽器自己收時送的同一個 webglcontextlost）
const lose = page => page.evaluate(() => { window.lc = window.Renderer.canvas.getContext('webgl2').getExtension('WEBGL_lose_context'); window.lc.loseContext(); });

test('WebGL 環境被收、回來時有 restored：3 秒內畫面再畫、主角在動、樣子一樣', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
  await setHidden(page, true);
  await lose(page);
  await tick(page, 2000);
  await page.evaluate(() => window.lc.restoreContext());
  await setHidden(page, false);
  const b = await moves(page, before, 'lost+restored');
  assert.deepEqual([b.rebases, b.loads], [1, 2], '換了新環境：向 Native 要一次 base、地圖整張重進');
})));
test('WebGL 環境被收、一直沒有 restored：自己重建，3 秒內畫面再畫、主角在動、樣子一樣', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
  await setHidden(page, true);
  await lose(page);
  await tick(page, 2000);
  assert.deepEqual((({ rebases, loads, map }) => [rebases, loads, map])(await look(page)), [0, 1, null], '背景裡不建新環境、地圖先放掉（眼睛不會停在最後一張）');
  await setHidden(page, false);
  const b = await moves(page, before, 'lost, no restored');
  assert.deepEqual([b.rebases, b.loads], [1, 2], '回到前景才換新環境、地圖整張重進');
})));
// 中控 #911 審查：沒被收過時熱路徑不經過轉發殼（每幀上千次的陣列配置＋apply）；被收後殼裝回、照樣畫得出來
// iphone-hang：bindTexture 有 odin-rbl-textures lazyFrames 包在外面（SpriteBatch 開時，延後上傳精靈格），它往下那一層向殼登記（GL_LOW）：
// 沒被收過＝往下直接是原生（direct），換過環境＝往下轉到殼（改前：bindTexture 本身是原型上的原生方法）。uniform 那幾個同型（g211-fps-main：外面多一層「一樣的值不送」，sameUniforms）。
const native = page => page.evaluate(async () => { const gl = window.Renderer.gl, { shellStats } = await import('/odin-rbl-context.mjs'), st = shellStats(gl);
  const bare = k => gl[k] === WebGL2RenderingContext.prototype[k]; // 換成原生的，不是把殼刪掉（刪過幾百個，WebKit 讀 gl.任何東西 都走慢路；換新環境時 renew 認得原生的、會裝回殼）
  return Object.fromEntries(['drawElements', 'drawArraysInstanced', 'uniformMatrix4fv', 'bindTexture'].map(k => [k, bare(k) || (st.low.includes(k) && st.direct)])); });
test('沒被收過：熱路徑 GL 呼叫是原生方法（不經過轉發殼）；被收後殼裝回、畫得出來', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
  assert.deepEqual(await native(page), { drawElements: true, drawArraysInstanced: true, uniformMatrix4fv: true, bindTexture: true }, 'boot 後是原型上的原生方法');
  await lose(page);
  await moves(page, before, 'native until lost');
  assert.deepEqual(await native(page), { drawElements: false, drawArraysInstanced: false, uniformMatrix4fv: false, bindTexture: false }, '換了環境：殼裝回，呼叫轉到新環境');
})));
test('量測：每幀 2000 個 GL 呼叫的主執行緒時間，殼（改前）對原生（改後，沒被收過）', { timeout: 120000 }, () => withServer(async server => {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}/bench`);
    const r = await page.waitForFunction(() => window.__bench, null, { timeout: 90000 }).then(h => h.jsonValue(), e => { throw new Error(`量測頁沒跑完：${errors.join(' | ').slice(0, 600)} ${e.message}`); });
    assert.equal(r.error, undefined, `量測頁錯誤 ${r.error}`);
    console.log(`每幀 2000 個 GL 呼叫（中位數）：殼 ${r.wrappedMs.toFixed(3)} ms、原生 ${r.nativeMs.toFixed(3)} ms`);
    assert.equal(r.drawNative, true, '結束 boot 後 drawArrays 是原生方法');
  } finally { await page.close(); }
}));
test('看得見的時候環境被收：當場換新環境', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
  await lose(page);
  await moves(page, before, 'lost while shown');
})));
// g211-swarm-ready：放過技能後 gl 上曾經留著原生的繪圖方法（odin-gfx 技能光場用完存回去的），換新環境後一直畫到舊環境＝整個畫面全黑
test('gl 上留著原生繪圖方法時環境被收：換新環境後主角照樣畫得出來（不是全黑）', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
  await page.evaluate(() => { const { gl } = window.Renderer; for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced']) gl[k] = WebGL2RenderingContext.prototype[k]; });
  await lose(page);
  await moves(page, before, 'native draws left on gl');
})));
test('新環境也建不出來（瀏覽器不給 GPU）：交給頁面（dead＝app.js 整頁重載），只一次', { timeout: 300000 }, () => withServer(server => hunting(server, async page => {
  await setHidden(page, true);
  await lose(page);
  await page.evaluate(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await setHidden(page, false);
  await tick(page, 1000);
  assert.deepEqual((({ dead, rebases }) => [dead, rebases])(await look(page)), [1, 0], 'dead 一次、不要 base');
})));
test('頁面凍結→恢復（Page.setWebLifecycleState）：畫面再畫、主角在動', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before, ctx) => {
  const cdp = await ctx.newCDPSession(page);
  await setHidden(page, true);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await page.clock.fastForward(10000);
  await setHidden(page, false);
  await moves(page, before, 'frozen→active');
})));
// 背景頁不跑 rAF、計時器回來才一次觸發：快轉（fastForward），不是逐幀跑
for (const [name, ms] of [['10 秒', 10000], ['3 分鐘', 180000]]) {
  test(`分頁隱藏 ${name}：回來畫面再畫、主角在動`, { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
    await setHidden(page, true);
    await page.clock.fastForward(ms);
    await setHidden(page, false);
    await moves(page, before, `hidden ${name}`);
  })));
}
test('隱藏中串流斷線、回來重連（新的 sight 段）：畫面再畫、主角在動', { timeout: 300000 }, () => withServer(server => hunting(server, async (page, before) => {
  await setHidden(page, true);
  await page.evaluate(() => window.dropStream());
  await page.clock.fastForward(10000);
  await setHidden(page, false);
  await page.evaluate(() => window.resubscribe());
  await moves(page, before, 'stream reconnect');
})));
// 連續切 10 次（每次環境都被收）：每次都回來、目前環境的 WebGL 物件與其他資源（畫布、監聽器、計時器…）第 3 輪後不再逐輪增加（leak-guard 同一套判定）
export const SWITCHES = 10;
test(`連續切出切回 ${SWITCHES} 次、每次環境都被收：每次都回來，資源不累積`, { timeout: 900000 }, () => withServer(server => hunting(server, async (page, before) => {
  const rounds = [];
  for (let r = 1; r <= SWITCHES; r++) {
    await setHidden(page, true);
    await lose(page);
    await tick(page, 500);
    await setHidden(page, false);
    const b = await moves(page, before, `switch ${r}`);
    assert.deepEqual([b.rebases, b.loads], [r, r + 1], `第 ${r} 次：一次 base、地圖重進一次`);
    for (let k = 0; k < 3; k++) { // 時鐘是手動的：頁面裡不等計時器，回收由這裡推（FinalizationRegistry 在兩次 evaluate 之間跑）
      await page.evaluate(() => window.gc());
      await page.clock.runFor(10);
    }
    rounds.push(await page.evaluate(() => {
      const s = window.__leak.snapshot(), gl = window.__glLive.get(window.Renderer.canvas.getContext('webgl2')) ?? {};
      const GL = /^(tex|buf|fb|rb|vao|prog|sh)$/; // probe 的 WebGL 種類：改用目前環境的數
      const live = Object.fromEntries(Object.entries(s.live).filter(([k]) => !GL.test(k)));
      for (const [k, n] of Object.entries(gl)) live[`gl${k}`] = n;
      // 眼睛外框盧恩發光小圖（odin-eye-glow.js）：prev 以「字＋字級」為鍵、只在 dpr 變時清，隨時間（主題色換階）累到字×字級的組合數為止；
      // 不碰 WebGL、和環境被收無關（既有，REPORT 列出）。其餘畫布照判。
      for (const [k, n] of Object.entries(s.site)) if (k.startsWith('canvas ') && k.includes('odin-eye-glow.js')) live.canvas -= n;
      return { live, made: {}, site: Object.fromEntries(Object.entries(s.site).filter(([k]) => !GL.test(k.split(' ')[0]))) };
    }));
    await page.clock.runFor(50);
  }
  console.log('每輪存活', JSON.stringify(rounds.map(x => x.live)));
  const a = rounds[2].site, b = rounds.at(-1).site; // 第 3 輪到最後一輪：畫布建立點的增減（GC 回收的畫布不計，見 leak-probe gcTracked）
  console.log('畫布建立點（第 3 輪→最後）', JSON.stringify(Object.keys(b).filter(k => k.startsWith('canvas ')).map(k => [k.slice(7), (b[k] || 0) - (a[k] || 0)]).filter(([, d]) => d).sort((x, y) => y[1] - x[1]).slice(0, 8)));
  const list = leaks(rounds);
  assert.deepEqual(list.map(l => l.kind), [], `逐輪增加（漏）：\n${describeLeaks(list)}`);
}, { probe: true })));
