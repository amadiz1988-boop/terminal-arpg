/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211（12/26）：手機切去別的 App，系統把 WebGL 環境收掉；回來換新的之後，「整場只建一次」的東西也要在新環境重建。
// 漏了的樣子：光影包的整面三角形、取樣器還是舊環境的 → 光影圖什麼都沒畫進去 → 地面全黑；地磚接縫的頂點表同理 → 接縫不見、每格報錯。
// 還有一種：程式整頁共用（odin-rbl-effect-free.mjs keepPrograms），重放後「只在編好那一刻說一次」的參數全部歸零 → 沒洞的房子（不會丟點的那一份）整筆被拒畫。
// 真 Chromium：真 shellGl＋watchContext、真光影包（createWorld）、真接縫（createSeams）、真的疊圖（createStacks、plainOf），真的收掉環境（WEBGL_lose_context）。前後的圖逐點相同、0 個 GL 錯誤。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const [{ default: WebGL }, ctx, { trackGlState }, { createWorld, PLANES, topDown }, { createSeams, groundSeams }, { STACK_FS, STACK_VS, createStacks }, { MAP, opaqueOnly, plainOf }] = await Promise.all(['/vendor/rbl/Utils/WebGL.js', '/odin-rbl-context.mjs', '/odin-gfx.mjs', '/odin-gfx-world.mjs', '/odin-ground-seams.mjs', '/odin-map-stacks.mjs', '/odin-map-chunks.mjs'].map(u => import(u)));
  const opts = { alpha: false, antialias: false, preserveDrawingBuffer: true }, canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); document.body.append(canvas);
  const gl = ctx.shellGl(canvas.getContext('webgl2', opts)), glState = trackGlState(gl);
  // 光影包四個檔現做：灰的圖、四個頂點
  const gray = (w, h, v) => { const c = new OffscreenCanvas(w, h), x = c.getContext('2d'); x.fillStyle = 'rgb(' + [v, v, v] + ')'; x.fillRect(0, 0, w, h); return c.convertToBlob(); };
  const pack = { 'sun.x': await gray(64, 64, 200), 'ind.x': await gray(64, 176, 180), 'atlas.x': await gray(8, 24, 150), 'verts.x': await new Response(new Blob([new Uint8Array(4 * PLANES).fill(90)]).stream().pipeThrough(new CompressionStream('gzip'))).blob() };
  const file = k => ({ file: k + '.x', sha256: k.repeat(16).slice(0, 64), bytes: 1 }), W = { v: 4, crc: 7, count: 4, gain: 1, bounce: 2, bounceScale: 0.5, lamp: 1, glow: 1, modelSky: 1, taus: [0, 1], sunK: [1, 1], skyK: [1, 1], basis: [[1, 0], [0, 1], [0, 0]], lo: [0, 0, 0], hi: [1, 1, 1], halos: [], fit: { low: [64, 64], lamp: [64, 64], tile: 16, shadow: 64, near: 64 }, sun: file('sun'), ind: file('ind'), atlas: file('atlas'), verts: file('verts') };
  const NOW = { tau: 0.5, sun: [1, 0.9, 0.8], sky: [0.6, 0.7, 0.8], bounce: [0.3, 0.3, 0.3], lamp: [0, 0, 0], glow: [0, 0, 0], dir: [0, -1, 0, 0], veil: 0, fill: 0 }, view = Float32Array.from([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, -5, 1]), proj = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0]);
  let floor = null, atlas = null; // 每張地圖重建的
  const world = createWorld({ gl, WebGL, glState, floorMesh: () => floor, fetchBlob: async url => ({ blob: async () => pack[url.split('/').pop().split('?')[0]] }) });
  const seams = createSeams({ gl, glState, uni: (p, k) => gl.getUniformLocation(p, k), program: (vs, fs) => WebGL.createShaderProgram(gl, vs, fs), where: () => [0.5, 0.5] });
  // 房子：兩份程式整頁留著；沒洞的先用不會丟點的那一份畫，貼圖疊在貼圖陣列裡
  const HOUSE_VS = '#version 300 es\\nprecision highp float; in vec2 aPosition; in float aAlpha; out vec2 uv; out float vAlpha; out vec2 vG8lTex; uniform sampler2D uG8lTable; void main() { ' + STACK_VS + ' uv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }', HOUSE_FS = '#version 300 es\\nprecision mediump float; in vec2 uv; in float vAlpha; uniform sampler2D uDiffuse; out vec4 color; ' + STACK_FS + ' void main() { color = g8lTexture(uv) * vAlpha; if (color.a < 0.1) { discard; } }';
  const house = WebGL.createShaderProgram(gl, HOUSE_VS, HOUSE_FS); house.g8lMake = () => WebGL.createShaderProgram(gl, HOUSE_VS, opaqueOnly(HOUSE_FS)); MAP.plain = true;
  const wall = () => {
    const t = gl.createTexture(); t.g8lSize = [2, 2]; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(16).fill(255).map((v, i) => (i % 4 === 1 ? 90 : v)));
    const stacks = createStacks(gl, house, 1), plain = plainOf(gl, house), vao = gl.createVertexArray(), b = gl.createBuffer(); stacks.step([{ complete: true, texture: t }]);
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 511, 3, -1, 511, -1, 3, 511]), gl.STATIC_DRAW); for (const [k, n, at] of [['aPosition', 2, 0], ['aAlpha', 1, 8]]) { gl.enableVertexAttribArray(plain.attribute[k]); gl.vertexAttribPointer(plain.attribute[k], n, gl.FLOAT, false, 12, at); }
    gl.useProgram(plain); gl.uniform1i(plain.uniform.uDiffuse, 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, stacks.map); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); return pixels(64, 64);
  };
  let renewed = null; const done = new Promise(ok => { renewed = ok; });
  ctx.watchContext({ Renderer: { gl, canvas }, getContext: c => c.getContext('webgl2', opts), parts: () => [{ contextRestored() { glState.reread(); seams.again(); world.lost(); } }], on: kind => { if (kind !== 'lost') renewed(kind); } }); // 開機到這裡為止；下面是進了地圖才發生的
  const at = (col, u) => (col + u * (1 - 2 / 258) + 1 / 258) / 2, tile = (texture, x) => { const t = { texture }; [[x, 0], [x + 1, 0], [x, 1], [x + 1, 1]].forEach(([u, v], i) => { t['u' + (i + 1)] = at(texture, u / 4); t['v' + (i + 1)] = at(0, v / 4); }); return t; };
  const pixels = (w, h) => { const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
  const errors = () => { const all = []; for (let e = gl.getError(); e !== gl.NO_ERROR && all.length < 64; e = gl.getError()) all.push(e); return all; };
  const visit = async () => { // 進一次地圖：地面、貼圖都是新的
    const v = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, v); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([[-99, -99], [99, -99], [-99, 99], [-99, 99], [99, -99], [99, 99]].flatMap(([x, z]) => [x, 0, z, 0, -1, 0])), gl.STATIC_DRAW); floor = { vertices: v, stride: 24, chunks: { pick: () => 1, draw: g => g.drawArrays(g.TRIANGLES, 0, 6) } };
    atlas = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, atlas); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([250, 60, 60, 255, 40, 40, 240, 255])); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const g = { width: 2, height: 1, textures: ['a', 'b'], tiles: [tile(0, 0), tile(1, 2)], surfaces: [0, 1].map(i => ({ height: [0, 0, 0, 0], tile_up: i })) }; seams.onMap({ ...g, seams: groundSeams(g) }, true);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); await world.load(W, 7); world.bind(); world.compose(NOW); world.shade({ dir: [0, -1, 0], power: 1, up: 1 }, view, proj, 0, () => {}); world.resolve(NOW, [0, 0, 32, 32]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, world.pack.nearFb); const light = pixels(64, 64); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, 64, 64); gl.clearColor(0.5, 0.5, 0.5, 1); gl.clear(gl.COLOR_BUFFER_BIT); seams.draw(...topDown([0, 0, 4, 2]), 1, atlas); const seam = pixels(64, 64); return { light, seam, house: wall(), strips: seams.strips, errors: errors() };
  };
  errors(); out.before = await visit(); gl.getExtension('WEBGL_lose_context').loseContext(); out.renewed = await done; errors(); out.after = await visit(); out.again = await visit(); // again：回來之後再換一張地圖
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = normalize(join(DASH, path)); if (!file.startsWith(DASH)) { res.writeHead(403); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': ['.js', '.mjs'].includes(extname(file)) ? 'text/javascript' : 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

test('真的收掉 WebGL 環境再回來：地面的光、地磚接縫、沒洞的房子和收掉前逐點相同，0 個 GL 錯誤', { timeout: 120000 }, async () => {
  const page = await browser.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message)); await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 }); const out = await page.evaluate(() => window.__out); await page.close();
  assert.equal(out.error, undefined, out.error); assert.deepEqual(errors, []); assert.equal(out.renewed, 'renewed');
  const lit = px => px.filter((v, i) => i % 4 < 3 && v > 20).length / (64 * 64 * 3), moved = px => px.filter((v, i) => i % 4 < 3 && Math.abs(v - px[i % 4]) > 8).length;
  assert.ok(lit(out.before.light) > 0.9, `收掉前地面有光（${lit(out.before.light)}）`); assert.ok(out.before.strips > 0 && moved(out.before.seam) > 20, '收掉前接縫有畫'); assert.deepEqual(out.before.house.slice(0, 4), [255, 90, 255, 255], '收掉前房子有畫'); assert.deepEqual(out.before.errors, []);
  for (const k of ['after', 'again']) { assert.deepEqual(out[k].errors, [], `${k}：GL 錯誤`); assert.ok(lit(out[k].light) > 0.9, `${k}：地面全黑（${lit(out[k].light)}）`); assert.deepEqual(out[k].light, out.before.light, `${k}：地面的光`); assert.deepEqual(out[k].seam, out.before.seam, `${k}：接縫`); assert.deepEqual(out[k].house, out.before.house, `${k}：沒洞的房子`); }
});
