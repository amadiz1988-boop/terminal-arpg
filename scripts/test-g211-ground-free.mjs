/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 mem-budget E：地面拼圖畫布上傳後放掉（odin-rbl-ground-free.mjs）。真 Chromium WebGL2＋真 vendor Ground.js／Texture.load：
// 兩張地圖各 init 一次（貼圖數不同→圖集尺寸不同），和不裝的 Legacy 比：GPU 上的地面圖集逐像素相同；裝了之後每張圖上傳完 procCanvas 尺寸歸 0
// （放掉 W×H×4 位元組），下一張圖照樣重設尺寸、整張重畫；別的 Texture.load（不在 Ground.init 裡發的）上傳的畫布不動。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TIMEOUT = { timeout: 120000 };
export const MAPS = [5, 2]; // 兩張圖的地表貼圖數

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const on = new URL(location.href).searchParams.get('free') === '1';
  const [{ default: Ground }, { default: Texture }, free] = await Promise.all(['/vendor/rbl/Renderer/Map/Ground.js', '/vendor/rbl/Utils/Texture.js', '/odin-rbl-ground-free.mjs'].map(u => import(u)));
  const state = on ? free.installGroundFree({ Ground, Texture }) : null;
  const gl = document.createElement('canvas').getContext('webgl2');
  // 記下每次以畫布為來源上傳的貼圖（綁著的那張）與畫布
  let bound = null; const ups = [], bind = gl.bindTexture.bind(gl), up = gl.texImage2D;
  gl.bindTexture = (t, x) => { bound = x; return bind(t, x); };
  gl.texImage2D = function (...a) { const src = a[a.length - 1]; const r = up.apply(this, a); if (src instanceof HTMLCanvasElement) ups.push({ tex: bound, canvas: src, bytes: src.width * src.height * 4 }); return r; };
  const sub = gl.texSubImage2D; gl.texSubImage2D = function (...a) { const src = a[a.length - 1]; const r = sub.apply(this, a); if (src instanceof HTMLCanvasElement) ups.push({ tex: bound, canvas: src, bytes: a[4] * a[5] * 4 }); return r; }; // phone-std：裝了之後一段一段送
  const png = k => { const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }), x = c.getContext('2d');
    for (let i = 0; i < 16; i++) { x.fillStyle = 'hsl(' + (k * 47 + i * 21) + ',70%,' + (30 + i * 3) + '%)'; x.fillRect((i % 4) * 64, ((i / 4) | 0) * 64, 64, 64); } return c.toDataURL('image/png'); };
  const read = tex => { const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const w = 1024, h = 1024, px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb);
    let hash = 0; for (let i = 0; i < px.length; i++) hash = (hash * 31 + px[i]) | 0; return hash; };
  out.maps = [];
  for (const [m, count] of ${JSON.stringify(MAPS)}.entries()) {
    ups.length = 0;
    Ground.init(gl, { meshVertCount: 0, width: 4, height: 4, shadowMap: new Uint8Array(4 * 4 * 64), mesh: new Float32Array(12), lightmap: new Uint8Array(8 * 8 * 4), lightmapSize: 1,
      tileColor: new Uint8Array(4 * 4 * 4).fill(200), textures: Array.from({ length: count }, (_, k) => png(k + m * 10)) });
    await new Promise((resolve, reject) => { const t0 = performance.now(); const wait = () => ups.length ? resolve() : performance.now() - t0 > 20000 ? reject(new Error('圖集沒上傳')) : setTimeout(wait, 20); wait(); });
    const atlas = ups[ups.length - 1];
    out.maps.push({ hash: read(atlas.tex), width: atlas.canvas.width, height: atlas.canvas.height, most: Math.max(...ups.map(u => u.bytes)) });
  }
  // 不在 Ground.init 裡發的 Texture.load：上傳後畫布不動
  const other = await new Promise(resolve => Texture.load(png(99), function () { resolve(this); }));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, other);
  out.other = other.width;
  if (on) { // 頂點：2.6 MB 分段送，讀回來要一樣
    const data = Float32Array.from({ length: 650001 }, (_, i) => i * 0.5), b = gl.createBuffer(), sizes = [], whole = gl.bufferData.bind(gl), part = gl.bufferSubData.bind(gl); gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData = (t, d, u) => { sizes.push(typeof d === 'number' ? 0 : d.byteLength); whole(t, d, u); }; gl.bufferSubData = (...a) => { sizes.push(a[4] * 4); part(...a); };
    free.sendBuffer(gl, gl.ARRAY_BUFFER, data); const back = new Float32Array(data.length); gl.getBufferSubData(gl.ARRAY_BUFFER, 0, back);
    out.send = { same: back.every((v, i) => v === data[i]), most: Math.max(...sizes), sum: sizes.reduce((x, y) => x + y, 0) - data.byteLength, size: gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) - data.byteLength, error: gl.getError() };
  }
  out.state = state && { ...state };
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

// 登入背景（login-ambient.js）：#auth 收起（進遊戲）時畫布像素放掉，再出現時照原尺寸補回
const LOGIN = '<!doctype html><meta charset="utf-8"><body style="margin:0"><div id="auth" class="login-background-lofi-01" style="position:fixed;inset:0"></div><script src="/login-ambient.js"></script>';

// 換 WebGL 環境（#911 odin-rbl-context.mjs）：舞台 boot 完（shellEndBoot）才載地圖；環境被收、換新環境、地圖重進（Ground.init 同一個 gl）。
// 要：熱路徑 gl 上不留我們的一層（hasOwn texImage2D＝false）；換環境後地面圖集上傳到「新」環境、內容和換之前相同、畫布照樣歸 0。
// 記錄掛在原型上（殼在 shellGl 時抓原型的方法），不在 gl 上裝東西，免得測試自己改變殼的行為。
const RENEW = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const on = new URL(location.href).searchParams.get('free') === '1';
  const [{ default: Ground }, { default: Texture }, free, ctx] = await Promise.all(['/vendor/rbl/Renderer/Map/Ground.js', '/vendor/rbl/Utils/Texture.js', '/odin-rbl-ground-free.mjs', '/odin-rbl-context.mjs'].map(u => import(u)));
  const recs = [], P = WebGL2RenderingContext.prototype, up = P.texImage2D, sub = P.texSubImage2D;
  P.texSubImage2D = function (...a) { const src = a[a.length - 1], r = sub.apply(this, a); if (src instanceof HTMLCanvasElement && src.width >= 512) recs.push({ ctx: this, tex: this.getParameter(this.TEXTURE_BINDING_2D), canvas: src }); return r; };
  P.texImage2D = function (...a) { const src = a[a.length - 1], r = up.apply(this, a); if (src instanceof HTMLCanvasElement && src.width >= 512) recs.push({ ctx: this, tex: this.getParameter(this.TEXTURE_BINDING_2D), canvas: src }); return r; };
  const state = on ? free.installGroundFree({ Ground, Texture }) : null;
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); document.body.append(canvas);
  const gl = ctx.shellGl(canvas.getContext('webgl2'));
  let renewed = null; const done = new Promise(resolve => { renewed = resolve; });
  ctx.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2'), on: kind => { if (kind !== 'lost') renewed(kind); } });
  const png = k => { const c = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }), x = c.getContext('2d');
    for (let i = 0; i < 16; i++) { x.fillStyle = 'hsl(' + (k * 47 + i * 21) + ',70%,' + (30 + i * 3) + '%)'; x.fillRect((i % 4) * 64, ((i / 4) | 0) * 64, 64, 64); } return c.toDataURL('image/png'); };
  const hash = r => { const g = r.ctx, fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, r.tex, 0);
    const px = new Uint8Array(1024 * 1024 * 4); g.readPixels(0, 0, 1024, 1024, g.RGBA, g.UNSIGNED_BYTE, px); g.bindFramebuffer(g.FRAMEBUFFER, null); g.deleteFramebuffer(fb);
    let h = 0; for (let i = 0; i < px.length; i++) h = (h * 31 + px[i]) | 0; return h; };
  const load = async () => {
    const n = recs.length;
    Ground.init(gl, { meshVertCount: 0, width: 4, height: 4, shadowMap: new Uint8Array(4 * 4 * 64), mesh: new Float32Array(12), lightmap: new Uint8Array(8 * 8 * 4), lightmapSize: 1,
      tileColor: new Uint8Array(4 * 4 * 4).fill(200), textures: [0, 1, 2].map(png) });
    await new Promise((resolve, reject) => { const t0 = performance.now(); const wait = () => recs.length > n ? resolve() : performance.now() - t0 > 20000 ? reject(new Error('圖集沒上傳')) : setTimeout(wait, 20); wait(); });
    await new Promise(resolve => setTimeout(resolve, 50));
    const r = recs[recs.length - 1];
    return { hash: hash(r), lost: r.ctx.isContextLost(), freed: r.canvas.width === 0, own: Object.hasOwn(gl, 'texImage2D') };
  };
  out.first = await load();
  gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await done;
  Ground.free(gl); // 地圖整張重進（odin-rbl-context.mjs：MapRenderer.free＋setMap；MapRenderer.js:281 Ground.free）
  while (gl.getError() !== gl.NO_ERROR) { /* renew 之前的 */ }
  out.second = await load();
  out.second.firstCtx = recs[recs.length - 1].ctx === recs[0].ctx;
  out.state = state && { ...state };
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, mutate = null; // mutate：[原文, 換成] 只動 odin-rbl-ground-free.mjs
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    if (path === '/renew') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(RENEW); return; }
    if (path === '/login') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(LOGIN); return; }
    const file = normalize(join(DASH, path));
    if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try { let body = readFileSync(file); if (mutate && path === '/odin-rbl-ground-free.mjs') { const [from, to] = mutate; assert.equal(String(body).split(from).length, 2, `錨點要剛好一處：${from}`); body = String(body).replace(from, () => to); } res.writeHead(200, { 'content-type': ['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream' }); res.end(body); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(free, path = '') {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}${path}?free=${free ? 1 : 0}`);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await page.close();
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  return out;
}

// phone-std 上傳轉送區：瀏覽器給顯示卡的資料先放共用的轉送區，一次送多大它就長到多大、之後一直留著（Chrome、Android）；所以一段最多 1 MB
const PIECE = 1 << 20, pieces = mine => { assert.ok(mine.maps.every(m => m.most > 0 && m.most <= PIECE), `圖集一段最多 1 MB：${mine.maps.map(m => m.most)}`); assert.deepEqual({ ...mine.send, most: mine.send.most <= PIECE }, { same: true, most: true, sum: 0, size: 0, error: 0 }, '頂點分段送、內容與大小不變'); };
test('E. 地面拼圖畫布上傳後放掉：GPU 圖集和 Legacy 相同，換圖照常；一段一段送，每段最多 1 MB', TIMEOUT, async () => {
  const legacy = await run(false), mine = await run(true); pieces(mine); assert.ok(legacy.maps[0].most >= 4 * PIECE, `Legacy 一次整包（${legacy.maps[0].most}）`);
  assert.equal(mine.maps.length, MAPS.length);
  for (let i = 0; i < MAPS.length; i++) {
    assert.equal(mine.maps[i].hash, legacy.maps[i].hash, `第 ${i + 1} 張圖的地面圖集相同`);
    assert.ok(legacy.maps[i].width >= 512, `Legacy 上傳後畫布還留著（${legacy.maps[i].width}）`);
    assert.deepEqual([mine.maps[i].width, mine.maps[i].height], [0, 0], `第 ${i + 1} 張圖上傳後畫布放掉`);
  }
  assert.notEqual(legacy.maps[0].hash, legacy.maps[1].hash, '兩張圖的圖集不同（不是空的）');
  assert.equal(mine.state.freed, MAPS.length);
  assert.equal(mine.state.bytes, legacy.maps.reduce((n, m) => n + m.width * m.height * 4, 0), '放掉的位元組＝Legacy 留著的');
  assert.equal(mine.other, 256, '別的畫布不動');
});

test('E2. 登入背景：登入畫面收起時畫布放掉，再出現時照原尺寸補回', TIMEOUT, async () => {
  const page = await browser.newPage({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3 }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}login`);
  const size = () => page.evaluate(() => { const c = document.querySelector('canvas.auth-ambient'); return [c.width, c.height]; });
  const shown = await size();
  assert.ok(shown[0] > 0 && shown[1] > 0, `登入畫面時有畫布（${shown}）`);
  await page.evaluate(() => document.getElementById('auth').classList.add('hidden'));
  await page.waitForFunction(() => document.querySelector('canvas.auth-ambient').width === 0, null, { timeout: 5000 });
  assert.deepEqual(await size(), [0, 0]);
  await page.evaluate(() => document.getElementById('auth').classList.remove('hidden'));
  await page.waitForFunction(() => document.querySelector('canvas.auth-ambient').width > 0, null, { timeout: 5000 });
  assert.deepEqual(await size(), shown, '尺寸補回原樣');
  await page.close();
  assert.deepEqual(errors, []);
});

test('E3. 換 WebGL 環境（#911）：boot 後載圖不在 gl 上留一層；換環境後地面圖集上傳到新環境、內容相同、畫布照樣歸 0', TIMEOUT, async () => {
  const legacy = await run(false, 'renew'), mine = await run(true, 'renew');
  assert.equal(mine.renewed, 'renewed');
  for (const [name, o] of [['Legacy', legacy], ['裝了', mine]]) {
    assert.equal(o.second.lost, false, `${name}：換環境後圖集上傳到新環境（不是被收掉的舊環境）`);
    assert.equal(o.second.firstCtx, false, `${name}：不是第一個環境`);
    assert.equal(o.second.hash, o.first.hash, `${name}：換環境前後圖集相同`);
  }
  assert.equal(mine.first.hash, legacy.first.hash, '和 Legacy 相同');
  assert.deepEqual([mine.first.own, mine.second.own], [legacy.first.own, legacy.second.own], 'gl 上不留我們的 texImage2D（boot 後熱路徑是原生方法；換環境後只有殼的轉發，和 Legacy 一樣）');
  assert.equal(mine.first.own, false);
  assert.deepEqual([mine.first.freed, mine.second.freed], [true, true], '兩次都放掉畫布');
  assert.equal(mine.state.freed, 2);
});

const MUTANTS = [['整包送', 'PIECE = 1 << 20', 'PIECE = 1 << 26'], ['少送最後一條', 'y < height; y += rows', 'y + rows < height; y += rows'], ['每條都送第一條', 'gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);', ''], ['頂點位移少乘', 'gl.bufferSubData(target, at * size', 'gl.bufferSubData(target, at']];
for (const [name, from, to] of MUTANTS) test(`變異 ${name} 必須紅`, TIMEOUT, async () => {
  const legacy = await run(false); mutate = [from, to];
  try { const mine = await run(true); assert.throws(() => { pieces(mine); assert.deepEqual(mine.maps.map(m => m.hash), legacy.maps.map(m => m.hash)); }, assert.AssertionError); } finally { mutate = null; }
});
