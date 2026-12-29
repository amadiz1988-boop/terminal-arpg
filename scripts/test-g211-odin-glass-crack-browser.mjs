// G8L-211 擋風玻璃裂痕（odin-glass-crack.mjs）：真的 WebGL2。玻璃的四種畫法 over／wet／dry／damp × 乾、雨：沒在裂＝畫面逐點相同、不多一次繪製、不多一張貼圖；備好還沒裂＝畫面逐點相同；
// 裂了＝多一次繪製、只動到有裂縫的方格、沒有任何 GL 錯誤；補完＝回到原樣、貼圖、程式、緩衝全還。真的圖在私有素材庫，這裡用一張假的（左半：往右錯開、亮；右半：全部最先出現）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { crackMesh } from '../ops/ro-stack/dashboard/odin-glass-crack.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8'), ORIGIN = 'http://crack.test', W = 180, H = 390;
let browser = null; after(() => browser?.close());
async function measure(plan, weather, served = {}) {
  const { chromium } = await import('playwright'); browser ??= await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); const page = await browser.newPage({ viewport: { width: 300, height: 420 } }), errors = [];
  try {
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' || /INVALID_|odin-glass-crack/.test(m.text())) errors.push(m.text().slice(0, 300)); });
    await page.route(`${ORIGIN}/**`, route => { const p = new URL(route.request().url()).pathname.slice(1); if (!p) return route.fulfill({ contentType: 'text/html', body: `<!doctype html><canvas width=${W} height=${H}></canvas>` }); try { return route.fulfill({ contentType: 'text/javascript', body: served[p] ?? read(p) }); } catch { return route.fulfill({ status: 404, body: '' }); } });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ W, H, plan, weather }) => {
      const { installGlass } = await import('/odin-glass.mjs'), { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js'), { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js'), { CRACKS, wearCrack } = await import('/odin-glass-crack.mjs');
      let seed = 7; Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
      const gl = document.querySelector('canvas').getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }), S = { t: 1000, draws: 0, Texture: 0, Program: 0, Buffer: 0, VertexArray: 0 };
      for (const k of ['Texture', 'Program', 'Buffer', 'VertexArray']) { const make = gl[`create${k}`].bind(gl), kill = gl[`delete${k}`].bind(gl); gl[`create${k}`] = () => { S[k]++; return make(); }; gl[`delete${k}`] = x => { if (x) S[k]--; kill(x); }; }
      for (const k of ['drawArrays', 'drawArraysInstanced', 'drawElements']) { const f = gl[k].bind(gl); gl[k] = (...a) => { S.draws++; f(...a); }; }
      const glass = installGlass({ gl, PostProcess, Damage: { render() {} }, createProgram: createShaderProgram, map: () => 'prt_fild08', now: () => S.t, clock: () => 1797908400000, plan: () => plan }); glass.force({ weather, wet: weather === 'rain' ? 1 : 0 });
      const get = async () => { const [w, h] = CRACKS['tall-5'].size, c = new OffscreenCanvas(w, h), x = c.getContext('2d'); x.fillStyle = 'rgb(170,128,200)'; x.fillRect(0, 0, w / 2, h); x.fillStyle = 'rgb(0,0,0)'; x.fillRect(w / 2, 0, w / 2, h); return createImageBitmap(await c.convertToBlob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); };
      const VS = '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }', scene = createShaderProgram(gl, VS, '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; void main() { o = vec4(0.25 + 0.1 * vUv.x, 0.33, 0.22, 1.0); }'), quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
      const out = { errs: [] }, frame = (dt = 0) => { S.t += dt; S.draws = 0; PostProcess.prepare(gl); gl.useProgram(scene); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(scene.attribute.aPosition); gl.vertexAttribPointer(scene.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6); PostProcess.render(gl); const e = gl.getError(); if (e) out.errs.push(e); return S.draws; };
      const px = () => { const a = new Uint8Array(W * H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return Array.from(a); }, held = () => ['Texture', 'Program', 'Buffer', 'VertexArray'].map(k => S[k]), still = () => { for (let i = 0; i < 6; i++) frame(); return [frame(), frame()]; };
      for (let i = 0; i < 6; i++) frame(300); let busy = false; glass.over({ live: () => busy, plain: () => true, step() {}, draw() {}, rub() {}, at: () => false, clear() {}, lost() {} }); // 對照：一個什麼都不畫的層
      out.drawBare = still(); out.bare = px(); out.held0 = held(); busy = true; out.drawBusy = still(); out.busy = px(); out.heldBusy = held(); busy = false; still(); out.held1 = held();
      wearCrack({ gl, glass, now: () => S.t, get }); out.drawIdle = still(); out.idle = px(); out.heldIdle = held();
      glass.crack.start('tall', 0, 5000); for (let i = 0; i < 400 && !glass.crack.diagnostics().ready; i++) { frame(); await new Promise(ok => { setTimeout(ok, 15); }); } out.ready = glass.crack.diagnostics(); out.drawReady = still(); out.waiting = px();
      glass.crack.shock(); glass.crack.shock(); S.t += 200; glass.crack.stop(); glass.crack.start('tall', 0, 0); glass.crack.shock(); glass.crack.shock(); for (let i = 0; i < 400 && !glass.crack.diagnostics().ready; i++) { frame(1); await new Promise(ok => { setTimeout(ok, 15); }); } S.t += 200; busy = true; out.drawOn = still(); out.on = px(); out.heldOn = held();
      glass.crack.heal(2); glass.crack.heal(0.6); frame(); out.half = px(); glass.crack.heal(0.3); frame(); busy = false; out.drawAfter = still(); out.heldAfter = held(); out.after = glass.crack.diagnostics(); return out;
    }, { W, H, plan, weather });
    out.errors = errors; return out;
  } finally { await page.close(); }
}
const mesh = crackMesh({ kind: 'tall', name: 'tall-5' }), inside = new Uint8Array(W * H); for (let i = 0; i < mesh.out.length; i += 30) for (let y = Math.floor(mesh.out[i + 1] / 1560 * H) - 1; y <= Math.ceil((mesh.out[i + 1] + 16) / 1560 * H); y++) for (let x = Math.floor(mesh.out[i] / 720 * W) - 1; x <= Math.ceil((mesh.out[i] + 16) / 720 * W); x++) if (x >= 0 && x < W && y >= 0 && y < H) inside[(H - 1 - y) * W + x] = 1;
function verdict(r, rain) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); }, moved = (a, b, by = 1) => { let all = 0, out = 0; for (let i = 0; i < W * H; i++) if ([0, 1, 2].some(c => Math.abs(a[i * 4 + c] - b[i * 4 + c]) > by)) { all++; if (!inside[i]) out++; } return [all, out]; }, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok(!r.errors.length && !r.errs.length, `錯誤：${r.errors[0] ?? r.errs[0]}`); ok(moved(r.idle, r.bare)[0] === 0 && same(r.drawIdle, r.drawBare) && same(r.heldIdle, r.held1), `沒在裂：畫面差 ${moved(r.idle, r.bare)}、繪製 ${r.drawIdle} 對 ${r.drawBare}、東西 ${r.heldIdle} 對 ${r.held1}`);
  ok(r.ready.ready && !r.ready.live && moved(r.waiting, r.bare)[0] === 0 && same(r.drawReady, r.drawBare), '備好還沒裂：什麼都看不到'); ok(r.drawOn[1] === r.drawBusy[1] + 1 && r.heldOn[0] === r.heldBusy[0] + 1, `裂了：繪製 ${r.drawOn} 對 ${r.drawBusy}、貼圖 ${r.heldOn} 對 ${r.heldBusy}`);
  const [all, out] = moved(r.on, r.busy, 6); ok(all > W * H * 0.05 && all < W * H * 0.16, `裂了：動到 ${(100 * all / W / H).toFixed(1)}%`); ok(out <= (rain ? W * H * 0.002 : 0), `裂縫的方格以外動到 ${out} 點`); ok(moved(r.half, r.on, 6)[0] > 50, '光環進來：看得出在縮回');
  ok(r.after.set === null && same(r.drawAfter, r.drawBare) && same(r.heldAfter, r.held1), `補完：繪製 ${r.drawAfter}、東西 ${r.heldAfter} 對 ${r.held1}`); return bad;
}
void test('擋風玻璃裂痕（真 WebGL）：四種畫法 × 乾、雨', { timeout: 300000 }, async t => { for (const plan of ['over', 'wet', 'dry', 'damp']) for (const weather of ['clear', 'rain']) await t.test(`${plan} ${weather}`, async () => { assert.deepEqual(verdict(await measure(plan, weather), weather === 'rain'), []); }); });
void test('擋風玻璃裂痕（真 WebGL）：改壞抓得到', { timeout: 200000 }, async t => {
  const src = read('odin-glass-crack.mjs'); for (const [from, to] of [['gl_Position = vec4(p.x / uZ.x * 2.0 - 1.0, 1.0 - p.y', 'gl_Position = vec4(p.x / uZ.x * 2.0 - 1.0, 0.8 - p.y'], ['if (G.tex) gl.deleteTexture(G.tex);', ''], ['if (run.healed >= 1 ||', 'if (']]) await t.test(from.slice(0, 40), async () => { assert.equal(src.split(from).length - 1, 1); assert.notDeepEqual(verdict(await measure('dry', 'clear', { 'odin-glass-crack.mjs': src.replace(from, () => to) }), false), []); });
});
