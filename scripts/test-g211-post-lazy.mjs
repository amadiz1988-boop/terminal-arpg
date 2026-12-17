/* eslint-disable no-undef -- page bodies run in the page */
// G8L-211 mem-budget C：後製兩張全螢幕緩衝用到才建（odin-rbl-post-lazy.mjs）。真 Chromium WebGL2＋真 vendor PostProcess：
// 情境表 0～3 個效果在跑，各畫數幀，和不裝的 Legacy 比：畫面逐像素相同；存活緩衝 0／1／2／2（Legacy 一律 2）；
// 效果從 2 個降到 1 個後 IDLE_FRAMES 幀放掉一張、再要時重建且畫面仍對；clean 時不為了刪而建；改尺寸時模組自己的 createFbo（Bloom.js:140）照舊。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { IDLE_FRAMES } from '../ops/ro-stack/dashboard/odin-rbl-post-lazy.mjs';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const TIMEOUT = { timeout: 120000 };
export const STEPS = [[0, 0], [1, 1], [2, 2], [3, 2], [1, 2], ['idle', 1], [2, 2], [0, 2], ['idle', 0]]; // [效果數, 裝了之後的存活緩衝數]

const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
const out = window.__out = { done: false };
try {
  const lazyOn = new URL(location.href).searchParams.get('lazy') === '1';
  const [{ default: PostProcess }, { default: WebGL }, lazy] = await Promise.all(['/vendor/rbl/Renderer/Effects/PostProcess.js', '/vendor/rbl/Utils/WebGL.js', '/odin-rbl-post-lazy.mjs'].map(u => import(u)));
  const state = lazyOn ? lazy.installLazyPost({ PostProcess }) : null;
  const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 64 });
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false });
  // 存活的後製顏色貼圖：PostProcess.createFramebuffer 建的 RGB 貼圖
  const live = new Set(), mk = gl.createTexture.bind(gl), del = gl.deleteTexture.bind(gl);
  gl.createTexture = () => { const t = mk(); live.add(t); return t; }; gl.deleteTexture = t => { live.delete(t); return del(t); };
  const fbos = () => { let n = 0; for (const t of live) { gl.bindTexture(gl.TEXTURE_2D, t); n += gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER) === gl.LINEAR ? 1 : 0; } return n; };
  const VS = '#version 300 es\\nin vec2 aPosition; out vec2 uv; void main(){ uv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }';
  const FS = '#version 300 es\\nprecision highp float; in vec2 uv; out vec4 o; uniform sampler2D uTex; uniform vec3 uK; void main(){ vec3 c = texture(uTex, uv).rgb; o = vec4(c.gbr * uK + vec3(uv, 0.0) * 0.1, 1.0); }';
  const prog = WebGL.createShaderProgram(gl, VS, FS), quad = gl.createBuffer();
  live.clear(); // 只算後製的
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  let count = 0;
  const effect = k => ({ program: prog, isActive: () => k < count, init() {}, clean() {},
    render(g, input, target) { PostProcess.beforeRenderPass(g, target); g.useProgram(prog); g.bindTexture(g.TEXTURE_2D, input);
      g.uniform1i(prog.uniform.uTex, 0); g.uniform3f(prog.uniform.uK, 0.9 - k * 0.2, 0.7 + k * 0.1, 1.0);
      g.bindBuffer(g.ARRAY_BUFFER, quad); g.enableVertexAttribArray(prog.attribute.aPosition); g.vertexAttribPointer(prog.attribute.aPosition, 2, g.FLOAT, false, 0, 0);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4); PostProcess.afterRenderPass(g); } });
  for (let k = 0; k < 3; k++) PostProcess.register(effect(k), gl);
  let f = 0;
  const frame = () => { f++; PostProcess.prepare(gl); gl.enable(gl.SCISSOR_TEST); gl.scissor(10 + (f % 7), 8, 40, 30); gl.clearColor(0.2, 0.5 + (f % 3) * 0.1, 0.8, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); PostProcess.render(gl);
    const px = new Uint8Array(96 * 64 * 4); gl.readPixels(0, 0, 96, 64, gl.RGBA, gl.UNSIGNED_BYTE, px); return Array.from(px); };
  out.steps = [];
  for (const [n] of ${JSON.stringify(STEPS)}) {
    let shots = [];
    if (n === 'idle') { for (let i = 0; i < ${IDLE_FRAMES} + 2; i++) frame(); shots.push(frame()); }
    else { count = n; for (let i = 0; i < 4; i++) shots.push(frame()); }
    out.steps.push({ n, fbos: fbos(), shots });
  }
  // clean：Legacy 刪兩張並設 null，不為了刪而建
  const before = live.size; PostProcess.clean(gl); out.afterClean = { before, after: live.size, fbos: fbos() };
  // 改尺寸：模組自己的 createFbo（Bloom.js:140）拿到的是真的緩衝
  let moduleFbo = null;
  PostProcess.register({ program: prog, isActive: () => true, init() {}, clean() {}, render() {},
    recreateFbo(g, w, h) { moduleFbo = PostProcess.createFbo(g, w, h, null, 0.5); } }, gl);
  PostProcess.recreateFbo(gl, 80, 40);
  out.moduleFbo = { own: Object.getOwnPropertyDescriptor(moduleFbo, 'framebuffer')?.value !== undefined, w: moduleFbo.width };
  out.state = state && { made: state.made, released: state.released, live: state.live };
} catch (e) { out.error = String(e?.stack || e); }
out.done = true;
</script>`;

let server, browser, base;
before(async () => {
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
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

async function run(lazy) {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}?lazy=${lazy ? 1 : 0}`);
  await page.waitForFunction(() => window.__out?.done, null, { timeout: 90000 });
  const out = await page.evaluate(() => window.__out);
  await page.close();
  assert.equal(out.error, undefined, out.error);
  assert.deepEqual(errors, []);
  return out;
}

test('C. 後製緩衝用到才建：畫面和 Legacy 逐像素相同，存活緩衝依效果數 0／1／2', TIMEOUT, async () => {
  const legacy = await run(false), mine = await run(true);
  assert.equal(mine.steps.length, STEPS.length);
  for (let i = 0; i < STEPS.length; i++) {
    const [n, want] = STEPS[i], a = legacy.steps[i], b = mine.steps[i];
    assert.equal(a.fbos, 2, `Legacy 一律兩張（第 ${i} 步，${n} 個效果）`);
    assert.equal(b.fbos, want, `第 ${i} 步（${n} 個效果）存活緩衝`);
    assert.equal(b.shots.length, a.shots.length);
    for (let s = 0; s < a.shots.length; s++) assert.deepEqual(b.shots[s], a.shots[s], `第 ${i} 步第 ${s} 幀畫面相同`);
  }
  assert.ok(new Set(legacy.steps.map(s => s.shots[0].join())).size >= 3, '各情境畫面確實不同（不是全黑）');
  assert.deepEqual(mine.afterClean, { before: 0, after: 0, fbos: 0 }, 'clean 時不為了刪而建');
  assert.equal(legacy.afterClean.after, 0);
  assert.deepEqual(mine.moduleFbo, { own: true, w: 40 }, '模組自己的 createFbo 照舊');
  assert.deepEqual(mine.state, { made: 3, released: 3, live: 0 }, '建 3 次（1、2、閒置放掉後再 1）、放 3 次（閒置）');
});
