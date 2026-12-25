/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 phone-std 8d：角色圖集先小後大（gen-odin-rbl-bundle.mjs SPRITE_ATLAS_SWAPS 換 vendor/rbl/Renderer/SpriteAtlas.js）。
// 真 Chromium WebGL2＋真 vendor 模組：同一串合成圖檔（索引幀一路加到第 3 層、中途才來彩色幀、放掉一個檔再放新的）放進原檔和換過的檔，
// 每一格從圖集讀回來逐位元組等於原圖（長大時搬過去的也是）；配置的大小照表。變異：長大不搬、佔位沒換掉、彩色一開始就配都要紅。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { spriteAtlasFill } from './gen-odin-rbl-bundle.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard'), MB = 1024 * 1024;
// [步驟, 原廠配置（索引、彩色，位元組）, 改後配置]
export const WANT = [
  ['剛裝好', [8 * MB, 4 * MB], [4 * MB, 4]],
  ['一個小檔', [8 * MB, 4 * MB], [4 * MB, 4]],
  ['裝滿第 1 層', [8 * MB, 4 * MB], [8 * MB, 4]],
  ['第 3 層', [16 * MB, 4 * MB], [12 * MB, 4]],
  ['第一張彩色', [16 * MB, 4 * MB], [12 * MB, 4 * MB]],
  ['放掉第一個大檔再來一個', [16 * MB, 4 * MB], [12 * MB, 4 * MB]],
];

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const { default: SpriteAtlas } = await import('/vendor/rbl/Renderer/SpriteAtlas.js' + location.search);
  const gl = document.createElement('canvas').getContext('webgl2'), size = new Map(); let bound = null;
  const own = k => gl[k].bind(gl), bind = own('bindTexture'), store = own('texStorage3D'), del = own('deleteTexture');
  gl.bindTexture = (t, x) => { if (t === gl.TEXTURE_2D_ARRAY) bound = x; bind(t, x); }; gl.texStorage3D = (...a) => { size.set(bound, a[3] * a[4] * a[5] * (a[2] === gl.RGBA8 ? 4 : 1)); store(...a); }; gl.deleteTexture = x => { size.delete(x); del(x); };
  let seed = 5; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24;
  const file = (n, w, h, rgba) => ({ frames: Array.from({ length: n }, () => ({ type: rgba ? 1 : 0, width: w, height: h, data: Uint8Array.from({ length: w * h * (rgba ? 4 : 1) }, rnd) })) });
  const fb = gl.createFramebuffer(), files = [];
  const check = () => { let bad = 0, frames = 0; const t = SpriteAtlas.textures; gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    for (const spr of files) for (const f of spr.frames) { const a = SpriteAtlas.frame(spr, f); frames++; if (!a) { bad++; continue; }
      const S = a.rgba ? 1024 : 2048; gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, a.rgba ? t.rgba : t.index, 0, a.layer);
      const px = new Uint8Array(f.width * f.height * 4); gl.readPixels(Math.round(a.u0 * S), Math.round(a.v0 * S), f.width, f.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const n = a.rgba ? 4 : 1; for (let i = 0; i < f.width * f.height; i++) for (let k = 0; k < n; k++) if (px[i * 4 + k] !== f.data[i * n + k]) { bad++; i = 1e9; break; } }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { bad, frames }; };
  const step = () => { const t = SpriteAtlas.textures; out.steps.push({ index: size.get(t.index), rgba: size.get(t.rgba), live: size.size, ...check(), error: gl.getError() }); };
  const add = spr => { files.push(spr); SpriteAtlas.frame(spr, spr.frames[0]); };
  out.steps = [];
  SpriteAtlas.init(gl); step();
  add(file(3, 60, 90)); step();
  const big = file(4, 1000, 700); add(big); step(); // 一層放得下 4 張這種大小；前面有小檔，所以排到第 2 層
  add(file(4, 1000, 1000)); step();
  add(file(3, 80, 50, true)); step();
  files.splice(files.indexOf(big), 1); big._atlasRelease(); add(file(2, 900, 600)); step();
  // 12/25 會走動的人一直換圖：每層都留一點點、沒有空層 → 整理完空出一層，之後放新的不必再長；搬走的下次畫到再放，讀回來仍和原圖一樣
  if (SpriteAtlas.g8lTidy) { const crowd = []; for (let k = 0; k < 40; k++) { const f = file(3 + k % 4, 480, 480); crowd.push(f); add(f); if (crowd.length > 3) { const old = crowd.splice(k % 3, 1)[0]; files.splice(files.indexOf(old), 1); old._atlasRelease?.(); SpriteAtlas.g8lTidy(); } } const t = SpriteAtlas.textures; out.tidy = { index: size.get(t.index), ...check(), error: gl.getError() }; }
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base, mutate = null;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname), send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (path === '/') { send('text/html', PAGE); return; }
    const file = normalize(join(DASH, path)); if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try { let body = readFileSync(file); if (url.searchParams.has('small')) { body = spriteAtlasFill(body.toString('utf8')); if (mutate) body = mutate(body); } send(extname(file) === '.js' ? 'text/javascript' : 'application/octet-stream', body); }
    catch (error) { res.writeHead(404); res.end(String(error)); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function rules(small) {
  const page = await browser.newPage(); await page.goto(base + (small ? '?small' : '')); await page.waitForFunction(() => window.__out?.done, null, { timeout: 60000 });
  const r = await page.evaluate(() => window.__out); await page.close();
  assert.equal(r.error, undefined, r.error); assert.equal(r.steps.length, WANT.length);
  if (small) { assert.ok(r.tidy.index <= 20 * MB, `換過 40 個檔，索引圖集 ${r.tidy.index / MB} MB`); assert.deepEqual([r.tidy.bad, r.tidy.error], [0, 0], '整理過的每一格讀回來都對'); }
  for (const [i, [name, was, now]] of WANT.entries()) {
    const s = r.steps[i];
    assert.equal(s.bad, 0, `${name}：${s.frames} 格讀回來都和原圖一樣`); assert.equal(s.error, 0, `${name}：0 個 GL 錯誤`);
    assert.deepEqual([s.index, s.rgba], small ? now : was, `${name}：配置`); assert.equal(s.live, 2, `${name}：舊的那張有刪`);
  }
}
test('角色圖集（對照）：原廠一開始就 12 MB、滿了加倍', { timeout: 90000 }, () => rules(false));
test('角色圖集：從一層開始、一次加一層、彩色用到才配；每一格讀回來都對', { timeout: 90000 }, () => rules(true));
const MUTANTS = [
  ['長大不搬舊層', 'gl.copyTexSubImage3D(', '((..._) => {})('],
  ['彩色來了佔位沒換掉', 'if (this.g8lLater) {', 'if (false) {'],
  ['彩色一開始就配', '_rgba = new ArrayAtlas(gl, true, 1024, 0, 16);', '_rgba = new ArrayAtlas(gl, true, 1024, 1, 16);'],
  ['滿了照舊加倍', 'this.allocate(this.capacity + 1);', 'this.allocate(this.capacity * 2);'],
  ['佔位那張沒刪', 'this.gl.deleteTexture(this.texture);\n\t\t\tthis.texture = null;\n\t\t\tthis.capacity = 0;', 'this.texture = null;\n\t\t\tthis.capacity = 0;'],
  ['不整理', 'if (area[low] < _index.size * _index.size * 0.4) {', 'if (false) {'],
];
for (const [name, from, to] of MUTANTS) test(`變異 ${name} 必須紅`, { timeout: 90000 }, async () => {
  mutate = text => { assert.equal(text.split(from).length, 2, `變異錨點：${from}`); return text.replace(from, () => to); };
  try { await assert.rejects(rules(true), error => error.code === 'ERR_ASSERTION' && !/變異錨點/.test(error.message)); } finally { mutate = null; }
});
