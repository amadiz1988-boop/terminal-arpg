/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 mem-budget B：怪物與 NPC 圖保留 8-bit 索引（odin-rbl-worker-loads.mjs indexedLooks）＋著色器先查色再 LINEAR（odin-rbl-sprite-smooth.mjs），
// 畫出來要和 Legacy 轉 RGBA 的畫法（EntityView.js:415、605 to_rgba → Sprite.js switchToRGBA、Client.js:318-347 LINEAR）一樣。
// A. 真 Chromium WebGL2＋真 vendor 模組（Sprite 載入器、SpriteRenderer、SpriteBatch、SpriteAtlas）：同一張合成 SPR（透明邊、內部洞、255 號色）
//    分別以 RGBA 與索引＋g211Smooth 畫，逐像素比；情境表：批次（圖集）／單畫（自己的貼圖）× 原尺寸、放大（Boss）、縮小、染色＋半透明（變身 effectColor）、
//    鏡像、超出圖集的大圖（自己的貼圖＋自己的調色盤）、調色盤列滿（自己的調色盤）、邊緣不透明（格位 clamp）。對照組：不標 g211Smooth（Legacy 玩家的半格內插）一定要比得出差。
// B. node：Worker 端只換怪物／NPC 資料夾、to_rgba 的 .spr；調色盤有洋紅照原樣轉 RGBA；著色器錨點。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { indexedLooks, hasMagenta, SMOOTH_PATH } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';
import { injectBatch, injectRenderer, MARK } from '../ops/ro-stack/dashboard/odin-rbl-sprite-smooth.mjs';
import batchFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import batchVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';
import rendererFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteRenderer.fs.raw.js';
import { injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TIMEOUT = { timeout: 120000 };
export const CASES = [
  { name: '原尺寸', scale: 1 }, { name: 'Boss 放大', scale: 2.6 }, { name: '非整數放大', scale: 1.37 }, { name: '縮小', scale: 0.6 },
  { name: '染色＋半透明（變身 effectColor）', scale: 1.5, color: [1, 0.45, 0.3, 0.7] }, { name: '鏡像', scale: 1.2, mirror: true },
  { name: '超出圖集的大圖', scale: 1, frame: 1 }, { name: '調色盤列滿', scale: 1.8, fullPalettes: true }, { name: '邊緣不透明（格位 clamp）', scale: 2.6, frame: 2 },
];

// SPR 2.0（不壓縮，Sprite.js readIndexedImage）：兩格索引圖＋調色盤
function makeSpr() {
  let s = 11; const rnd = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296;
  const frames = [[40, 30], [2100, 6], [20, 16]].map(([w, h], f) => {
    const d = new Uint8Array(w * h);
    for (let i = 0; i < d.length; i++) { const x = i % w, y = (i / w) | 0; d[i] = f < 2 && (x < 2 || y < 2 || x >= w - 3 || rnd() < 0.12) ? 0 : 1 + ((rnd() * 255) | 0); } // 第 3 格四邊不透明：越界要 clamp 到邊上的色
    d[w * 5 + 7] = 255; // 255 號色（RGBA 版就是 255 號，不繞回 0）
    return { w, h, d };
  });
  const pal = new Uint8Array(1024); for (let i = 0; i < 1024; i++) pal[i] = (rnd() * 256) | 0;
  for (let i = 4; i < 1024; i += 4) if (pal[i] === 255 && pal[i + 1] === 0 && pal[i + 2] === 255) pal[i + 1] = 1;
  pal.set([255, 0, 255, 0], 0);
  const head = [0x53, 0x50, 0, 2, frames.length, 0, 0, 0];
  const parts = [Uint8Array.from(head)];
  for (const f of frames) { const b = new Uint8Array(4); new DataView(b.buffer).setUint16(0, f.w, true); new DataView(b.buffer).setUint16(2, f.h, true); parts.push(b, f.d); }
  parts.push(pal);
  return Buffer.concat(parts);
}

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const V = '/vendor/rbl';
  const smooth = await import('/odin-rbl-sprite-smooth.mjs');
  const [{ default: SPR }, { default: SpriteRenderer }, { default: SpriteBatch }, { default: SpriteAtlas }, { default: glMatrix }, { default: WebGL }] = await Promise.all(
    [V + '/Loaders/Sprite.js', V + '/Renderer/SpriteRenderer.js', V + '/Renderer/SpriteBatch.js', V + '/Renderer/SpriteAtlas.js', V + '/Utils/gl-matrix.js', V + '/Utils/WebGL.js'].map(u => import(u)));
  smooth.installSpriteSmooth({ api: WebGL, Batch: SpriteBatch, Renderer: SpriteRenderer }); // odin-rbl-stage.mjs:43 同一個呼叫
  const buf = await (await fetch('/sprite.spr')).arrayBuffer();
  const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 320 });
  const opts = { preserveDrawingBuffer: true, antialias: false, premultipliedAlpha: false, depth: true };
  // renew=1：照舞台（odin-rbl-stage.mjs:369、:392）用 #911 的殼與 watchContext；之後讓環境被收、換新環境（odin-rbl-context.mjs）
  const renewOn = new URL(location.href).searchParams.get('renew') === '1', ctxMod = renewOn ? await import('/odin-rbl-context.mjs') : null;
  if (renewOn) document.body.append(canvas);
  const gl = renewOn ? ctxMod.shellGl(canvas.getContext('webgl2', opts)) : canvas.getContext('webgl2', opts);
  SpriteRenderer.init(gl);
  let renewed = null; const isRenewed = new Promise(resolve => { renewed = resolve; });
  if (renewOn) ctxMod.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2', opts), on: kind => { if (kind !== 'lost') renewed(kind); } });
  // Core/Client.js:315-347 原樣：每格一張貼圖（RGBA LINEAR／索引 NEAREST），有索引格才上調色盤
  const upload = data => {
    for (const f of data.frames) {
      f.texture = gl.createTexture(); const p = f.type ? gl.LINEAR : gl.NEAREST, size = f.type ? gl.RGBA : gl.LUMINANCE;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.bindTexture(gl.TEXTURE_2D, f.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, size, f.width, f.height, 0, size, gl.UNSIGNED_BYTE, f.data);
      for (const [k, v] of [[gl.TEXTURE_MAG_FILTER, p], [gl.TEXTURE_MIN_FILTER, p], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    }
    if (data.rgba_index !== 0) { data.texture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, data.texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data.palette);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); }
    return data;
  };
  let rgba, smoothSpr, legacySpr;
  const indexed = () => upload(new SPR(buf.slice(0)).compile());
  const uploadAll = () => { // 換環境後圖照 Legacy 重載（MemoryManager.forceClean 之後重新上傳）
    rgba = (() => { const s = new SPR(buf.slice(0)); s.switchToRGBA(); return upload(s.compile()); })();
    smoothSpr = Object.assign(indexed(), { g211Smooth: true }); legacySpr = indexed();
  };
  uploadAll();
  const mv = glMatrix.mat4.create(), pr = glMatrix.mat4.create(); glMatrix.mat4.ortho(pr, -2.2, 2.2, -2.2, 2.2, -50, 50);
  const fog = { use: false, exist: false, far: 30, near: 180, factor: 1, color: [1, 1, 1] };
  // Renderer/Entity/EntityRender.js:1060-1160 renderLayer 設的同一組欄位
  const draw = (spr, c, batch) => {
    gl.viewport(0, 0, 320, 320); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (c.fullPalettes) { SpriteAtlas.init(gl); for (let i = 0; i < SpriteAtlas.PALETTE_ROWS; i++) SpriteAtlas.paletteRow({}, new Uint8Array(1024)); }
    SpriteRenderer.bind3DContext(gl, mv, pr, fog);
    if (batch) SpriteRenderer.beginBatch(gl);
    const index = c.frame || 0, frame = spr.frames[index], R = SpriteRenderer, w = frame.width * c.scale, h = frame.height * c.scale;
    R.image.palette = spr.rgba_index === 0 ? null : spr.texture; R.image.size[0] = 2 * frame.width; R.image.size[1] = 2 * frame.height;
    R.sprite = frame; R.palette = spr.palette; R.color.set(c.color || [1, 1, 1, 1]); R.angle = 0; R.shadow = 1; R.depth = 0;
    R.size[0] = c.mirror ? -w : w; R.size[1] = h; R.offset[0] = 0; R.offset[1] = c.frame ? 0 : -40; R.xSize = R.ySize = 5;
    R.position[0] = R.position[1] = R.position[2] = 0; R.zIndex = 0; R.disableDepthCorrection = true; R.image.texture = frame.texture; R.image.spr = spr; R.image.frame = frame;
    R.render(false);
    if (batch) SpriteRenderer.endBatch();
    if (c.fullPalettes) SpriteAtlas.recyclePalettes();
    const px = new Uint8Array(320 * 320 * 4); gl.readPixels(0, 0, 320, 320, gl.RGBA, gl.UNSIGNED_BYTE, px); return px;
  };
  const cmp = (a, b) => { let max = 0, n = 0, lit = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > max) max = d; if (d) n++; if ((i & 3) < 3 && a[i]) lit++; } return { max, n, lit }; };
  const runRows = () => { const rows = [];
    for (const c of ${JSON.stringify(CASES)}) for (const batch of [true, false]) {
      const ref = draw(rgba, c, batch), mine = draw(smoothSpr, c, batch), legacy = draw(legacySpr, c, batch);
      rows.push({ name: c.name, batch, smooth: cmp(ref, mine), legacy: cmp(ref, legacy), err: gl.getError() });
    }
    return rows; };
  out.rows = runRows();
  if (renewOn) {
    out.hot = Object.getOwnPropertyNames(gl).filter(n => typeof gl[n] === 'function' && gl[n] !== WebGL2RenderingContext.prototype[n] && !/^(create|delete|shaderSource|compileShader|attachShader|bindAttribLocation|transformFeedbackVaryings|linkProgram|getUniformLocation)/.test(n)); // boot 後熱路徑不經過殼或我們的包裝
    gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await isRenewed;
    while (gl.getError() !== gl.NO_ERROR) { /* renew 之前的 */ }
    uploadAll();
    out.rows2 = runRows();
  }
  out.state = { batch: smooth.spriteSmooth.batch, renderer: !!smooth.spriteSmooth.renderer, marked: smooth.spriteSmooth.marked, direct: smooth.spriteSmooth.direct };
  out.mem = { rgba: rgba.frames.reduce((n, f) => n + f.data.length, 0), indexed: smoothSpr.frames.reduce((n, f) => n + f.data.length, 0) };
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base;
before(async () => {
  const spr = makeSpr();
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    if (path === '/sprite.spr') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(spr); return; }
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

test('A. 索引＋g211Smooth 與 Legacy RGBA LINEAR 逐像素相同（每色差 ≤2/255，實機 GPU 0 差）；不標記的 Legacy 半格內插比得出差', TIMEOUT, async () => {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await page.close();
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual({ batch: out.state.batch, renderer: out.state.renderer }, { batch: true, renderer: true }, '兩支著色器都換成注入版');
  assert.equal(out.state.marked, CASES.length, '批次每個情境標記一次');
  assert.equal(out.state.direct, CASES.length, '單畫每個情境設一次 uG211Smooth');
  assert.equal(out.rows.length, CASES.length * 2);
  for (const r of out.rows) {
    const label = `${r.name}／${r.batch ? '批次' : '單畫'}`;
    assert.ok(r.smooth.lit > 500, `${label}：畫面上要有圖（lit ${r.smooth.lit}）`);
    // d3d11 實機 GPU 量到逐位元相同（0 差）；CI 的 swiftshader 軟體 LINEAR 權重精度不同，半透明邊混色後最大 2/255（tools/lin-probe、REPORT）
    assert.ok(r.smooth.max <= 2, `${label}：最大色差 ${r.smooth.max}（${r.smooth.n} 個位元組不同）`);
    assert.equal(r.err, 0, `${label}：GL 錯誤`);
    assert.ok(r.legacy.max > 8, `${label}：對照組（Legacy 半格內插）應比得出差，實際最大 ${r.legacy.max}`);
  }
  assert.ok(out.mem.indexed * 4 === out.mem.rgba, `每格資料是 RGBA 的 1/4（${out.mem.indexed} vs ${out.mem.rgba}）`);
});

test('B1. Worker 端：只有怪物／NPC 資料夾、to_rgba 的 .spr 保留索引並標 g211Smooth', () => {
  const MON = 'data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/poring.spr', NPC = 'data\\sprite\\npc\\4_f_kafra1.spr', PC = 'data/sprite/\xc0\xce\xb0\xa3\xc1\xb7/\xb8\xf6\xc5\xeb/\xb3\xb2/x.spr';
  const rows = [
    [MON, { to_rgba: true }, false, true], [NPC, { to_rgba: true }, false, true], [' ' + MON + ' ', { to_rgba: true }, false, true],
    [PC, { to_rgba: true }, true, false], [MON, { to_rgba: false }, false, false], [MON, null, undefined, false], [MON, undefined, undefined, false],
    ['data/sprite/\xb8\xf3\xbd\xba\xc5\xcd/poring.act', { to_rgba: true }, true, false], ['data/sprite/homun/lif.spr', { to_rgba: true }, true, false],
    ['', { to_rgba: true }, true, false], [null, { to_rgba: true }, true, false],
  ];
  for (const [name, args, wantRgba, wantSmooth] of rows) {
    const seen = [];
    const FM = { load(f, cb, a) { seen.push(a); cb({ frames: [], palette: new Uint8Array(1024) }, null); } };
    indexedLooks(FM);
    let got = null; FM.load(name, r => { got = r; }, args);
    assert.equal(seen.length, 1, `${name} 只載一次`);
    assert.equal(seen[0]?.to_rgba, wantRgba, `${JSON.stringify(name)} to_rgba`);
    assert.equal(got.g211Smooth === true, wantSmooth, `${JSON.stringify(name)} g211Smooth`);
  }
  assert.ok(SMOOTH_PATH.test('DATA/SPRITE/NPC/x.spr'));
});

test('B2. 調色盤（0 號以外）有洋紅：照 Legacy 轉 RGBA（索引編譯會把洋紅當透明）', () => {
  const pal = new Uint8Array(1024); pal.set([255, 0, 255, 0], 0);
  assert.equal(hasMagenta(pal), false, '0 號洋紅是正常的透明色');
  for (const bad of [null, undefined, new Uint8Array(0), new Uint8Array(6)]) assert.equal(hasMagenta(bad), false);
  pal.set([255, 0, 255, 0], 4 * 200);
  assert.equal(hasMagenta(pal), true);
  const seen = [];
  const FM = { load(f, cb, a) { seen.push(a.to_rgba); cb(a.to_rgba ? { frames: [], palette: pal, rgba: true } : { frames: [], palette: pal }, null); } };
  indexedLooks(FM);
  let got = null; FM.load('data/sprite/npc/x.spr', r => { got = r; }, { to_rgba: true });
  assert.deepEqual(seen, [false, true]);
  assert.equal(got.rgba, true); assert.equal(got.g211Smooth, undefined);
  // 載入失敗：原樣回報、不重試
  const FM2 = { load(f, cb) { seen.push('x'); cb(null, 'not found'); } };
  indexedLooks(FM2); let err = null; FM2.load('data/sprite/npc/y.spr', (r, e) => { err = e; }, { to_rgba: true });
  assert.equal(err, 'not found');
});

test('B3. 著色器錨點：原文與 odin-gfx 注入後都認得，只注入一次；別的著色器不動', () => {
  for (const fs of [batchFs, injectSpriteBatch(batchVs, batchFs).fs]) {
    const x = injectBatch(fs);
    assert.ok(x && x.includes('g211Linear') && x.includes(`fract(vSource.z) - ${MARK.toFixed(2)}`), '批次著色器注入');
    // 權重量化到 1/256（GPU LINEAR 的子像素精度）：swiftshader 的 ≤2 門檻看不出這 1/255，改用錨點守住
    assert.ok(x.includes('f = floor(fract(p) * 256.0 + 0.5) / 256.0'), '權重量化');
    for (const line of fs.split('\n')) assert.ok(x.includes(line.trim()), `原文每行都在：${line}`);
    assert.equal(injectBatch(x), null, '不重複注入');
  }
  const r = injectRenderer(rendererFs);
  assert.ok(r && r.includes('uniform bool uG211Smooth;') && r.includes('uG211Smooth ? g211Linear'));
  assert.equal(injectRenderer(r), null);
  for (const other of [rendererFs, '', null, undefined, 0, false, 'toString', '__proto__']) assert.equal(injectBatch(other), null);
  for (const other of [batchFs, '', null, undefined, 0, false, 'constructor']) assert.equal(injectRenderer(other), null);
});

test('B4. 換 WebGL 環境（#911）：boot 後熱路徑不多一層；環境被收、換新環境、圖重新上傳後，情境表照樣和 RGBA 相同（uG211Smooth 位置換新）', TIMEOUT, async () => {
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(base + '?renew=1');
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await page.close();
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  assert.deepEqual(out.hot, [], 'boot 後 gl 上沒有任何熱路徑的包裝（uniform1i、draw…都是原生）');
  assert.equal(out.renewed, 'renewed');
  assert.equal(out.rows2.length, CASES.length * 2);
  for (const r of out.rows2) {
    const label = `換環境後 ${r.name}／${r.batch ? '批次' : '單畫'}`;
    assert.ok(r.smooth.max <= 2, `${label}：最大色差 ${r.smooth.max}（${r.smooth.n} 個位元組不同）`);
    assert.equal(r.err, 0, `${label}：GL 錯誤`);
    if (!r.batch) continue; // 單畫路徑換環境後連 Legacy RGBA 也畫不出來（換環境前同一頁正常；#911 的範圍，已回報中控），只能比「和 Legacy 一樣」
    assert.ok(r.smooth.lit > 500, `${label}：畫面上要有圖（lit ${r.smooth.lit}）`);
    assert.ok(r.legacy.max > 8, `${label}：對照組應比得出差（平滑真的有作用），實際最大 ${r.legacy.max}`);
  }
  for (const r of out.rows.filter(x => !x.batch)) assert.ok(r.smooth.lit > 500 && r.smooth.max <= 2, `換環境前（殼底下）單畫 ${r.name} 有圖且相同`);
});
