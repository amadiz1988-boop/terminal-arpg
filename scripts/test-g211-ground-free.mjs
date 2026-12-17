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
  gl.texImage2D = function (...a) { const src = a[a.length - 1]; const r = up.apply(this, a); if (src instanceof HTMLCanvasElement) ups.push({ tex: bound, canvas: src, w: a.length === 6 ? null : a[3] }); return r; };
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
    out.maps.push({ hash: read(atlas.tex), width: atlas.canvas.width, height: atlas.canvas.height });
  }
  // 不在 Ground.init 裡發的 Texture.load：上傳後畫布不動
  const other = await new Promise(resolve => Texture.load(png(99), function () { resolve(this); }));
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, other);
  out.other = other.width;
  out.state = state && { ...state };
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

// 登入背景（login-ambient.js）：#auth 收起（進遊戲）時畫布像素放掉，再出現時照原尺寸補回
const LOGIN = '<!doctype html><meta charset="utf-8"><body style="margin:0"><div id="auth" class="login-background-lofi-01" style="position:fixed;inset:0"></div><script src="/login-ambient.js"></script>';

let server, browser, base;
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    if (path === '/login') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(LOGIN); return; }
    const file = normalize(join(DASH, path));
    if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': ['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream' }); res.end(body); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(free) {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}?free=${free ? 1 : 0}`);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await page.close();
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  return out;
}

test('E. 地面拼圖畫布上傳後放掉：GPU 圖集和 Legacy 相同，換圖照常', TIMEOUT, async () => {
  const legacy = await run(false), mine = await run(true);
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
