// Pixel comparison harness for the hat-effect player (PLAN §4 layer 3). One headless browser draws the same original STR
// twice at a fixed orthographic camera: roBrowserLegacy's own files (StrEffect.js/.vs/.fs, Str.js, WebGL.js, Texture.js;
// only Client/Configs/Targa/libgif are stubbed) on its opaque canvas over the backdrop, and our player on a transparent
// layer stacked over the same backdrop (an opaque pattern under translucent "glass", like the paper doll stage).
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { deflateSync, inflateSync, crc32 } from 'node:zlib';
import { key, strBytes } from './hat-effect-str-case.mjs';
import { parseRfx, strToRfx } from '../../../scripts/lib/ro-hateffect-str.mjs';

const root = new URL('../../../', import.meta.url);
const vendor = new URL('third_party/robrowserlegacy/', root);
export const WIDTH = 320, HEIGHT = 288;

// ---- PNG (8-bit, non-interlaced) ----
export function encodePng(width, height, rgba) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
    out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0, 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function decodePng(png) {
  let o = 8, width = 0, height = 0, channels = 0;
  const idat = [];
  while (o < png.length) {
    const length = png.readUInt32BE(o), type = png.toString('latin1', o + 4, o + 8), data = png.subarray(o + 8, o + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0 || ![2, 6].includes(data[9])) throw new Error('PNG: only 8-bit RGB/RGBA, non-interlaced');
      channels = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    o += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, out = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), row = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0, b = previous[x], c = x >= channels ? previous[x - channels] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      row[x] = (line[x] + predictor) & 255;
    }
    for (let x = 0; x < width; x++) {
      for (let ch = 0; ch < 3; ch++) out[(y * width + x) * 4 + ch] = row[x * channels + ch];
      out[(y * width + x) * 4 + 3] = channels === 4 ? row[x * channels + 3] : 255;
    }
    previous = row;
  }
  return { width, height, data: out };
}

// ---- original textures ----
function texture(width, height, pixel) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  return { width, height, data };
}
// Texture.js:172 removeMagenta, applied by W0 before RTX1 (what our player receives).
export function removeMagenta({ width, height, data }) {
  const out = new Uint8Array(data);
  for (let i = 0; i < out.length; i += 4) if (out[i] > 230 && out[i + 1] < 20 && out[i + 2] > 230) out.fill(0, i, i + 4);
  return { width, height, data: out };
}

/**
 * `saturating`: bright additive layers over a bright backdrop, so roBrowser's opaque buffer clamps at 1 before later
 * draws and before the multisample resolve. `unsaturated`: the same STR with dim additive colors over a dark backdrop
 * (no channel ever reaches 1), which isolates the compositing premise of PLAN §3.1 (R3).
 */
export function pixelCase(variant = 'saturating') {
  const bright = variant === 'saturating';
  const glow = texture(48, 40, (x, y) => { // radial glow on black (non power of two: resized like roBrowser)
    const d = Math.min(1, Math.hypot(x - 23.5, y - 19.5) / 20), v = Math.round(255 * (1 - d) ** 1.5);
    return [v, Math.round(v * 0.8), Math.round(255 * (1 - d)), 255];
  });
  const panel = texture(32, 32, (x, y) => { // opaque colors, pure black stripes (discarded), magenta key border, an alpha ramp
    if (x < 2 || y < 2 || x > 29 || y > 29) return [255, 0, 255, 255];
    if (x % 8 < 2) return [0, 0, 0, 255];
    if (y > 22) return [40, 220, 160, 64 + (x * 6)];
    return [200 + (y % 4) * 10, 90 + x * 3, 40, 255];
  });
  const spark = texture(16, 16, (x, y) => [255 - x * 8, 160 + y * 5, 60 + x * 10, 255]);
  const spec = {
    fps: 60, maxKey: 40, textures: ['glow.bmp', 'panel.bmp', 'spark.bmp'], xOffset: 1, yOffset: 2, xSize: 5, ySize: 5,
    layers: [
      { t: [0], k: [ // additive glow over the glass (R3)
        key({ frame: 0, pos: [320, 330], xy: [-80, 80, -80, 80, -70, -70, 70, 70], color: bright ? [255, 210, 160, 230] : [90, 70, 50, 230], src: 5, dst: 7 }),
        key({ frame: 0, type: 1, angle: 6, xy: [-0.5, 0.5, -0.5, 0.5, -0.4, -0.4, 0.4, 0.4] }),
      ] },
      { t: [1], k: [ // normal blend, rotated
        key({ frame: 0, pos: [290, 300], xy: [-40, 40, -40, 40, -40, -40, 40, 40], angle: 85, color: [255, 255, 255, 220], src: 5, dst: 6 }),
        key({ frame: 0, type: 1, pos: [0.8, 0.4], angle: -1.5 }),
      ] },
      { t: [2, 0], k: [ // repeat between two textures, non-parallelogram, additive
        key({ frame: 0, pos: [350, 300], xy: [-20, 34, -26, 18, -24, -16, 30, 22], color: bright ? [255, 255, 255, 255] : [70, 70, 70, 255], src: 5, dst: 7 }),
        key({ frame: 0, type: 1, pos: [-1.2, 0.9], anitype: 3, delay: 0.09, angle: 9 }),
      ] },
      { t: [1], k: [ // additive over the normal layer
        key({ frame: 0, pos: [305, 335], xy: [-30, 30, -30, 30, -22, -22, 22, 22], color: bright ? [180, 200, 255, 200] : [60, 70, 90, 200], src: 5, dst: 7 }),
      ] },
    ],
  };
  const textures = [glow, panel, spark];
  const str = strBytes(spec), meta = parseRfx(strToRfx(str)); // our player reads what the W0 packer writes
  return { variant, spec, meta, str, textures, rgba: textures.map(removeMagenta), originX: 160, originY: 150, scale: 1, startTick: 1000,
    ticks: [1000, 1125, 1254.2, 1462], backdrop: backdrop(bright ? 1 : 0.5) };
}

export function backdrop(level = 1) {
  return encodePng(WIDTH, HEIGHT, texture(WIDTH, HEIGHT, (x, y) => (((x >> 4) + (y >> 4)) % 2
    ? [30 + (x * 200 / WIDTH | 0), 60, 200 - (y * 150 / HEIGHT | 0), 255] : [240, 230 - (x >> 2), 120 + (y >> 2), 255]).map((v, i) => (i < 3 ? Math.round(v * level) : v))).data);
}

// ---- pages ----
const STAGE = `<style>html,body{margin:0;background:#000}#stage{position:relative;width:${WIDTH}px;height:${HEIGHT}px;background:url(/backdrop.png)}
#glass{position:absolute;inset:0;background:rgba(30,50,110,.45)}canvas{position:absolute;left:0;top:0;width:${WIDTH}px;height:${HEIGHT}px}</style>`;
const IMPORTS = { imports: { 'Utils/': '/rbl/src/Utils/', 'Loaders/': '/rbl/src/Loaders/', 'Renderer/': '/rbl/src/Renderer/',
  'Core/Configs.js': '/stub/Configs.js', 'Core/Client.js': '/stub/Client.js', 'Loaders/Targa.js': '/stub/Targa.js', 'Vendors/libgif.js': '/stub/libgif.js',
  'Utils/CodepageManager.js': '/stub/CodepageManager.js' } };
const STUBS = {
  'Configs.js': 'export default { get() { return undefined; } };',
  'Client.js': 'export default { loadFile: (...args) => window.hatfxClient.loadFile(...args) };',
  'Targa.js': 'export default class Targa {}', 'libgif.js': 'export default function GIF() {}', 'CodepageManager.js': 'export default {};',
};
const BACKDROP_PAGE = `<!doctype html>${STAGE}<div id="stage"><div id="glass"></div></div>`;
const OURS_PAGE = `<!doctype html>${STAGE}<div id="stage"><div id="glass"></div><canvas id="fx" width="${WIDTH}" height="${HEIGHT}"></canvas></div>
<script type="module">
import { HatEffect, HatEffectLayer, strFromRfx } from '/player.mjs';
const c = await (await fetch('/case.json')).json();
const layer = new HatEffectLayer(document.getElementById('fx'));
const textures = c.rgba.map(t => layer.texture({ width: t.width, height: t.height, data: Uint8Array.from(atob(t.data), ch => ch.charCodeAt(0)) }));
const effect = new HatEffect(strFromRfx(c.meta), { startTick: c.startTick, xOffset: c.spec.xOffset, yOffset: c.spec.yOffset, xSize: c.spec.xSize, ySize: c.spec.ySize });
window.drawAt = tick => layer.render([{ draws: effect.frame(tick), textures, originX: c.originX, originY: c.originY, scale: c.scale }]);
window.ready = true;
</script>`;
// The roBrowser side: its own context (WebGL.js defaults: alpha false, no premultiplied alpha), the backdrop screenshot as an
// opaque quad, then StrEffect exactly as EntityAttachments drives it, under an orthographic camera (35 * scale px per world unit).
const REF_PAGE = `<!doctype html>${STAGE}<script type="importmap">${JSON.stringify(IMPORTS)}</script>
<div id="stage"><canvas id="fx" width="${WIDTH}" height="${HEIGHT}"></canvas></div>
<script type="module">
import WebGL from 'Utils/WebGL.js';
import STR from 'Loaders/Str.js';
import StrEffect from 'Renderer/Effects/StrEffect.js';
const c = await (await fetch('/case.json')).json();
const gl = WebGL.getContext(document.getElementById('fx'));
const quad = WebGL.createShaderProgram(gl, '#version 300 es\\nin vec2 aPosition;out vec2 uv;void main(){uv=aPosition;gl_Position=vec4(aPosition.x*2.0-1.0,1.0-aPosition.y*2.0,0.0,1.0);}',
  '#version 300 es\\nprecision highp float;in vec2 uv;out vec4 color;uniform sampler2D image;void main(){color=texture(image,uv);}');
const quadBuffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
const shot = await createImageBitmap(await (await fetch('/backdrop-shot.png')).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
const backdrop = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, backdrop);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, shot);
for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
const bytes = Uint8Array.from(atob(c.str), ch => ch.charCodeAt(0));
const str = new STR(bytes.buffer, '');
await Promise.all(str.layers.map(layer => { layer.materials = new Array(layer.texcnt);
  return Promise.all(Array.from({ length: layer.texcnt }, (_, j) => new Promise(done => WebGL.texture(gl, c.png[c.meta.layers[str.layers.indexOf(layer)].t[j]], t => { layer.materials[j] = t; done(); })))); }));
window.hatfxClient = { loadFile: () => str };
StrEffect.init(gl);
const position = [-0.5, -0.5, 0];
const effect = new StrEffect('case.str', position, c.startTick, '');
effect.ownerEntity = { position, direction: 0, xSize: c.spec.xSize, ySize: c.spec.ySize };
effect.persistent = true; effect.xOffset = c.spec.xOffset; effect.yOffset = c.spec.yOffset;
// Clamp oracle: a second, identically driven StrEffect draws the same frame into an unclamped RGBA16F buffer with the
// canvas's own multisample count (alpha write off: the canvas has no alpha, DST_ALPHA stays 1). Where the resolved
// unclamped value U and the canvas C disagree, or U > 1, roBrowser's [0,1] clamp changed the pixel.
const probe = new StrEffect('case.str', position, c.startTick, '');
probe.ownerEntity = effect.ownerEntity; probe.persistent = true; probe.xOffset = c.spec.xOffset; probe.yOffset = c.spec.yOffset;
if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float missing');
const target = samples => { const fb = gl.createFramebuffer(), rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA16F, ${WIDTH}, ${HEIGHT}); else gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA16F, ${WIDTH}, ${HEIGHT});
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('probe framebuffer incomplete'); return fb; };
const canvasSamples = gl.getParameter(gl.SAMPLES), multisampled = target(canvasSamples), resolved = target(0);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);
const k = 35 * c.scale, W = ${WIDTH}, H = ${HEIGHT};
const modelView = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const projection = new Float32Array([2 * k / W, 0, 0, 0, 0, 2 * k / H, 0, 0, 0, 0, 1, 0, 2 * c.originX / W - 1, 1 - 2 * c.originY / H, 0, 1]);
function drawScene(strEffect, tick) {
  gl.viewport(0, 0, W, H); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
  gl.useProgram(quad); gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.enableVertexAttribArray(quad.attribute.aPosition); gl.vertexAttribPointer(quad.attribute.aPosition, 2, gl.FLOAT, false, 0, 0);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, backdrop); gl.uniform1i(quad.uniform.image, 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.enable(gl.BLEND);
  StrEffect.beforeRender(gl, modelView, projection, { near: 0, far: 0, color: [0, 0, 0] }, tick, true);
  strEffect.render(gl, tick);
  StrEffect.afterRender(gl);
}
window.drawAt = tick => {
  gl.bindFramebuffer(gl.FRAMEBUFFER, multisampled); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.colorMask(true, true, true, false);
  drawScene(probe, tick);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, multisampled); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolved);
  gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, resolved);
  const unclamped = new Float32Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, unclamped);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.colorMask(true, true, true, true);
  drawScene(effect, tick);
  const canvas = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  // Both readbacks in screen order (top row first) for the Node side (clampProbe below).
  const rows = (a, Type) => { const out = new Type(a.length); for (let y = 0; y < H; y++) out.set(a.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4); return new Uint8Array(out.buffer); };
  const base64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  window.clampProbe = { samples: canvasSamples, unclamped: base64(rows(unclamped, Float32Array)), canvas: base64(rows(canvas, Uint8Array)) };
};
window.ready = true;
</script>`;

export async function startPixelServer(c, playerPath) {
  const shots = { backdrop: Buffer.alloc(0) };
  const caseJson = JSON.stringify({ spec: c.spec, meta: c.meta, str: c.str.toString('base64'), startTick: c.startTick, originX: c.originX, originY: c.originY, scale: c.scale,
    png: c.textures.map(t => `data:image/png;base64,${encodePng(t.width, t.height, t.data).toString('base64')}`),
    rgba: c.rgba.map(t => ({ width: t.width, height: t.height, data: Buffer.from(t.data).toString('base64') })) });
  const pattern = c.backdrop ?? backdrop();
  const js = 'text/javascript; charset=utf-8';
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (type, body) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    try {
      if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (url.pathname === '/ours.html') return send('text/html', OURS_PAGE);
      if (url.pathname === '/ref.html') return send('text/html', REF_PAGE);
      if (url.pathname === '/backdrop.html') return send('text/html', BACKDROP_PAGE);
      if (url.pathname === '/case.json') return send('application/json', caseJson);
      if (url.pathname === '/backdrop.png') return send('image/png', pattern);
      if (url.pathname === '/backdrop-shot.png') return send('image/png', shots.backdrop);
      if (url.pathname === '/player.mjs') return send(js, readFileSync(playerPath));
      if (url.pathname.startsWith('/stub/') && Object.hasOwn(STUBS, url.pathname.slice(6))) return send(js, STUBS[url.pathname.slice(6)]);
      if (url.pathname.startsWith('/rbl/') && !url.pathname.includes('..')) {
        const text = readFileSync(new URL(url.pathname.slice(5), vendor), 'utf8');
        return send(js, url.search === '?raw' ? `export default ${JSON.stringify(text)};` : text);
      }
    } catch { /* fall through to 404 */ }
    res.writeHead(404); res.end();
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return { base: `http://127.0.0.1:${server.address().port}`, shots, close: () => new Promise(done => server.close(done)) };
}

export function launchBrowser() {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
  return chromium.launch({ headless: true, channel: process.env.HATFX_BROWSER_CHANNEL || 'msedge' });
}

/** Max channel difference and the share of pixels differing by more than `limit` (RGB; both images are opaque). */
export function compare(a, b, limit = 2) {
  let over = 0, max = 0, changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (d > limit) over++;
    if (d > 0) changed++;
    max = Math.max(max, d);
  }
  const pixels = a.data.length / 4;
  return { max, over, overRatio: over / pixels, changedRatio: changed / pixels };
}

/**
 * roBrowser's clamp, from the ref page's `clampProbe` (U = the same frame in an unclamped float buffer, C = its 8-bit
 * canvas): a pixel is clamped when a channel of C is 255, U exceeds 1, or U - C exceeds `loss`/255 (a multisample edge
 * where only some samples hit 1). `noise` counts channels where C exceeds U by more than `loss` (8-bit rounding).
 */
export function clampMask(probe, loss = 1) {
  const u = new Float32Array(Uint8Array.from(Buffer.from(probe.unclamped, 'base64')).buffer), c = Buffer.from(probe.canvas, 'base64');
  const mask = new Uint8Array(c.length / 4);
  let clamped = 0, noise = 0;
  for (let p = 0; p < mask.length; p++) {
    for (let ch = 0; ch < 3; ch++) {
      const unclamped = u[p * 4 + ch] * 255, canvas = c[p * 4 + ch];
      if (canvas === 255 || unclamped > 255.5 || unclamped - canvas > loss) mask[p] = 1;
      if (canvas - unclamped > loss) noise++;
    }
    clamped += mask[p];
  }
  return { mask, ratio: clamped / mask.length, noise };
}

/**
 * Draw case `c` at every tick: the backdrop alone, roBrowser's page (with its clamp probe) and our page with `playerPath`.
 * `ref: false` skips roBrowser (the mutation run reuses one reference for every mutant).
 */
export async function renderCase(browser, c, playerPath, { ref = true } = {}) {
  const server = await startPixelServer(c, playerPath), errors = [];
  const open = async path => {
    const page = await browser.newPage();
    page.on('pageerror', e => errors.push(`${path}: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') errors.push(`${path}: ${m.text()}`); });
    await page.setViewportSize({ width: 400, height: 360 });
    await page.goto(server.base + path);
    return page;
  };
  const drawEach = async (path, probe) => {
    const page = await open(path), images = [], probes = [];
    await page.waitForFunction(() => window.ready === true, null, { timeout: 30_000 });
    for (const tick of c.ticks) {
      await page.evaluate(t => window.drawAt(t), tick);
      images.push(decodePng(await page.locator('#stage').screenshot()));
      if (probe) probes.push(await page.evaluate(() => window.clampProbe));
    }
    await page.close();
    return { images, probes };
  };
  try {
    const page = await open('/backdrop.html');
    server.shots.backdrop = await page.locator('#stage').screenshot();
    await page.close();
    const reference = ref ? await drawEach('/ref.html', true) : { images: [], probes: [] };
    const ours = await drawEach('/ours.html', false);
    return { errors, backdrop: decodePng(server.shots.backdrop), ref: reference.images, probes: reference.probes, ours: ours.images };
  } finally { await server.close(); }
}
