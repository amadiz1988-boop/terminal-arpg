// G8L-211 iphone-hang：odin-rbl-textures.mjs 的兩個「用多少載多少」。
// 1) 精靈檔（.spr）載入時原廠 Client.js 替每一格各上傳一張貼圖（Core/Client.js:315-336），但 SpriteBatch 開著時角色是從共用圖集畫（圖集從 frame.data 打包），
//    那些單格貼圖多半從沒被綁定。包了之後：檔案進記憶體就把單格貼圖的像素還回去，第一次有人綁定時才照原廠同一個呼叫重新上傳。
// 2) 圖片檔（網址）經 WebGL.texture 上傳後，原廠留下的兩張中間畫布（Utils/Texture.js:65 去洋紅、Utils/WebGL.js:203 補成 2 的次方）馬上歸零。
// 在真的 WebGL2（無頭 Chromium）裡跑原廠 Client／Texture／WebGL 本身；讀檔執行緒（Thread.send LOAD_FILE）換成直接回一個 .spr 物件，其餘全是原廠碼。
// 守的規則：畫出來的像素和不包時一模一樣；沒被綁定的單格不佔 GPU；SpriteBatch 關著（每格自己畫）時照原廠不動。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const q = new URLSearchParams(location.search), wrap = q.get('wrap') === '1', batching = q.get('batch') !== '0';
  const [{ default: Client }, { default: Thread }, { default: Renderer }, { default: WebGL }, { default: SpriteBatch }, { default: MemoryManager }] = await Promise.all(['/vendor/rbl/Core/Client.js',
    '/vendor/rbl/Core/Thread.js', '/vendor/rbl/Renderer/Renderer.js', '/vendor/rbl/Utils/WebGL.js', '/vendor/rbl/Renderer/SpriteBatch.js', '/vendor/rbl/Core/MemoryManager.js'].map(u => import(u)));
  if (wrap) await import('/odin-rbl-textures.mjs'); // 舞台 import 的同一個模組（odin-rbl-stage.mjs:33）
  SpriteBatch.enabled = batching;
  const gl = Renderer.gl = document.createElement('canvas').getContext('webgl2');
  // 每張貼圖第 0 層目前存了幾個位元組（texImage2D 的寬×高×每像素）
  const held = new Map(); const P = WebGL2RenderingContext.prototype, ti = P.texImage2D;
  P.texImage2D = function (target, level, ifmt, w, h, b, fmt, type, data) { const t = this.getParameter(this.TEXTURE_BINDING_2D);
    if (arguments.length >= 8 && level === 0 && t) held.set(t, w * h * (fmt === this.RGBA ? 4 : 1)); return ti.apply(this, arguments); };
  const bytes = list => list.reduce((a, t) => a + (held.get(t) || 0), 0);
  // 兩格：RGBA 3×2（每像素 4 bytes）、調色盤索引 4×3（LUMINANCE）
  const rgba = new Uint8Array(24).map((_, i) => (i * 37 + 11) & 255), index = new Uint8Array(12).map((_, i) => (i * 53 + 7) & 255);
  const spr = () => ({ frames: [{ type: 1, width: 3, height: 2, data: rgba.slice() }, { type: 0, width: 4, height: 3, data: index.slice() }], rgba_index: 0, palette: new Uint8Array(1024) });
  const send = Thread.send; Thread.send = (type, data, cb) => (type === 'LOAD_FILE' ? setTimeout(() => cb(spr(), null, data), 0) : send(type, data, cb));
  const file = await new Promise(resolve => Client.loadFile('data/sprite/test.spr', resolve));
  const textures = file.frames.map(f => f.texture), out = { wrap, batching };
  out.loaded = bytes(textures);
  // 照 SpriteRenderer／SpriteBatch 的方式用：gl.bindTexture 後取樣，畫到 RGBA 目標讀回
  const prog = WebGL.createShaderProgram(gl, '#version 300 es\\nin vec2 aPosition;out vec2 uv;void main(){uv=aPosition*0.5+0.5;gl_Position=vec4(aPosition,0.0,1.0);}',
    '#version 300 es\\nprecision mediump float;in vec2 uv;uniform sampler2D t;out vec4 o;void main(){o=texture(t,uv);}');
  const target = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, target); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 8, 8);
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.useProgram(prog); gl.enableVertexAttribArray(prog.attribute.aPosition); gl.vertexAttribPointer(prog.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.viewport(0, 0, 8, 8);
  const draw = t => { gl.bindTexture(gl.TEXTURE_2D, t); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); const px = new Uint8Array(256); gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, px); return [...px]; };
  out.firstDrawn = draw(textures[0]); out.afterFirst = bytes(textures); out.secondDrawn = draw(textures[1]); out.afterBoth = bytes(textures);
  out.atlasData = file.frames.map(f => f.data && f.data.length); // 圖集打包要讀的 frame.data 還在
  // unpack 狀態：載入當下 FLIP_Y 開著（原廠就照它上傳），之後才第一次綁定；以及載入後別人才打開 FLIP_Y
  const load = name => new Promise(resolve => { Thread.send = (type, data, cb) => setTimeout(() => cb(spr(), null, data), 0); Client.loadFile(name, resolve); });
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); const atLoad = await load('data/sprite/flip-at-load.spr'); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  out.flipAtLoad = draw(atLoad.frames[0].texture);
  const later = await load('data/sprite/flip-later.spr'); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); out.flipLater = draw(later.frames[0].texture);
  out.flipKept = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  // 2) 圖片網址：3×5（不是 2 的次方）、含一格洋紅（要被去掉）
  const src = Object.assign(document.createElement('canvas'), { width: 3, height: 5 }), c2 = src.getContext('2d');
  for (let i = 0; i < 15; i++) { c2.fillStyle = i === 4 ? '#ff00ff' : 'rgb(' + (i * 17) + ',' + (200 - i * 9) + ',' + (i * 5) + ')'; c2.fillRect(i % 3, Math.floor(i / 3), 1, 1); }
  const url = src.toDataURL('image/png'), made = []; const ce = Document.prototype.createElement;
  Document.prototype.createElement = function (n) { const e = ce.apply(this, arguments); if (String(n).toLowerCase() === 'canvas') made.push(e); return e; };
  const tex = await new Promise(resolve => WebGL.texture(gl, url, resolve));
  Document.prototype.createElement = ce;
  out.urlCanvases = made.length; out.urlCanvasPx = made.reduce((a, c) => a + c.width * c.height, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const px = new Uint8Array(4 * 8 * 4); gl.readPixels(0, 0, 4, 8, gl.RGBA, gl.UNSIGNED_BYTE, px); out.urlPixels = [...px];
  out.memory = MemoryManager.get ? 'ok' : 'none';
  window.__out = out;
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = normalize(join(DASH, path.slice(1)));
    if (!file.startsWith(normalize(DASH))) { res.writeHead(403); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true });
}, { timeout: 120000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(wrap, batch = true) {
  const page = await browser.newPage();
  try {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?wrap=${wrap ? 1 : 0}&batch=${batch ? 1 : 0}`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'no page error');
    return out;
  } finally { await page.close(); }
}

const FRAMES = 3 * 2 * 4 + 4 * 3; // 原廠每格各上傳：RGBA 3×2×4 + 索引 4×3×1

test('Legacy as it is: every frame of a sprite file sits on the GPU from the load on; the image path leaves its canvases holding pixels', { timeout: 120000 }, async () => {
  const out = await run(false);
  assert.equal(out.loaded, FRAMES);
  assert.ok(out.urlCanvases >= 2 && out.urlCanvasPx > 0, `canvases ${out.urlCanvases}, ${out.urlCanvasPx} px`);
});

test('wrapped: a frame holds GPU pixels only once it is bound, drawn exactly as Legacy draws it; an image\'s canvases are emptied', { timeout: 120000 }, async () => {
  const [legacy, out] = [await run(false), await run(true)];
  assert.equal(out.loaded, 0, 'nothing on the GPU before anyone binds a frame');
  assert.equal(out.afterFirst, 3 * 2 * 4, 'the bound frame only');
  assert.equal(out.afterBoth, FRAMES);
  assert.deepEqual(out.firstDrawn, legacy.firstDrawn, 'RGBA frame: the same pixels');
  assert.deepEqual(out.secondDrawn, legacy.secondDrawn, 'palette-index frame: the same pixels');
  assert.deepEqual(out.flipAtLoad, legacy.flipAtLoad, 'uploaded with the unpack state of the load, as Legacy did');
  assert.notDeepEqual(legacy.flipAtLoad, legacy.firstDrawn, '(the case does flip)');
  assert.deepEqual(out.flipLater, legacy.flipLater, 'a FLIP_Y set after the load does not reach the late upload');
  assert.equal(out.flipKept, true, 'and the caller\'s FLIP_Y is given back');
  assert.deepEqual(out.atlasData, [24, 12], 'frame.data stays for the atlas');
  assert.equal(out.urlCanvasPx, 0, 'the image path\'s canvases hold no pixels after the upload');
  assert.deepEqual(out.urlPixels, legacy.urlPixels, 'the image texture: the same pixels (stretched, magenta out)');
});

test('wrapped, SpriteBatch off (every frame drawn from its own texture): Legacy\'s upload is left as it is', { timeout: 120000 }, async () => {
  const out = await run(true, false);
  assert.equal(out.loaded, FRAMES);
  assert.deepEqual(out.firstDrawn, (await run(false, false)).firstDrawn);
});
