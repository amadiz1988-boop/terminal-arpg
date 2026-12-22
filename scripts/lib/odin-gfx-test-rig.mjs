// G8L-211 畫面增強測試共用：假 gl＋假 Legacy 物件（rig）、地面著色器單像素跑法（runShade）。
// R41 整合（12/15）：test-g211-odin-gfx.mjs 合併 rain／weather／glass 後超過 800 行（structure-budget），原樣搬出、兩檔共用（test-g211-odin-gfx-rain.mjs）。
import { installGfx } from '../../ops/ro-stack/dashboard/odin-gfx.mjs';
import { injectGround } from '../../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import groundVs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';

// ---- 假 gl＋假 Legacy 物件 ----
export function fakeGl() {
  const on = new Set(), calls = [], u1f = [], u3f = [], u4f = [], tex = []; // u1f：R10 記 uniform1f（名稱、值），不混進 calls；u4f、tex：雨 R4 記 uniform4f 與貼圖上傳
  const fns = {
    drawArrays: () => { calls.push(['draw']); }, enable: k => { on.add(k); calls.push(['enable', k]); }, disable: k => { on.delete(k); calls.push(['disable', k]); }, isEnabled: k => on.has(k),
    getParameter: k => (calls.push(['getParameter', k]), k === 'FRAMEBUFFER_BINDING' ? { fb: 'canvas' } : k === 'VIEWPORT' ? [0, 0, 390, 844] : null), getUniformLocation: (p, n) => ({ n }), uniform1f: (l, v) => { u1f.push([l?.n, v]); }, uniform3f: (l, ...v) => { u3f.push([l?.n, v]); }, uniform4f: (l, ...v) => { u4f.push([l?.n, v]); }, texImage2D: (...a) => { tex.push(a); }, getAttribLocation: () => 0, createTexture: () => ({}), createFramebuffer: () => ({}), createBuffer: () => ({}), createVertexArray: () => ({}),
  };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : k in fns ? fns[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : () => {}) });
  return { gl, on, calls, u1f, u3f, u4f, tex };
}
export function rig({ performanceMode = false, compileFails = false, io = {}, install = installGfx } = {}) { // install：變異版的 installGfx（test-g211-odin-glass-real.mjs）
  const { gl, on, calls, u1f, u3f, u4f, tex } = fakeGl();
  let t = 1000, mods = [];
  const sources = { groundVs, groundFs, modelsVs, modelsFs, spriteFs }; // R10：加 modelsVs（模型那支要兩個原文都對才注入）
  const WebGL = { createShaderProgram(g, vs, fs) { if (compileFails && fs.includes('uG211Grade')) throw new Error('compile'); /* 只有注入版有調色 */ return { vs, fs, uniform: {}, attribute: { aPosition: 0 } }; } };
  const Ground = { init() {}, render() {}, getShadowFactor: () => 0.77 };
  const EffectManager = { add() {}, render() {} };
  const Entity = { prototype: { hideShadow: false } };
  const PostProcess = { register(m, g) { mods.push(m); m.init(g); }, clean() { mods = []; }, beforeRenderPass() {}, afterRenderPass() {} };
  const settings = { enabled: true };
  const gfx = install({ gl, WebGL, Ground, EffectManager, EntityManager: { forEach() {} }, Entity, Altitude: { getCellHeight: () => 0 }, PostProcess,
    GraphicsSettings: { performanceMode }, MapRenderer: { currentMap: 'prt_fild08.gat' }, sources, enabled: () => settings.enabled, now: () => t, fetchJson: async () => ({ maps: {} }), ...io });
  const programs = { ground: WebGL.createShaderProgram(gl, groundVs, groundFs), sprite: WebGL.createShaderProgram(gl, 'vs', spriteFs) };
  const frame = (ms = 16.7) => { t += ms; Ground.render(gl, new Float32Array(16), new Float32Array(16), null, null, { direction: [-0.5, -0.707, -0.5] }); };
  return { gl, on, calls, u1f, u3f, u4f, tex, WebGL, gfx, Entity, Ground, PostProcess, EffectManager, programs, settings, frame, mods: () => mods, advance: ms => { t += ms; } };
}

export const SHADE_FS = (() => { const fs = injectGround(groundVs, groundFs).fs; return fs.slice(fs.indexOf('uniform float uG211Grade;'), fs.indexOf('vec3 posterize(vec3 c) {')); })();
export async function runShade(cases) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(({ src, cases }) => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nuniform vec3 uPos; out vec3 vG211Pos; void main() { vG211Pos = uPos; gl_PointSize = 1.0; gl_Position = vec4(0.0, 0.0, 0.0, 1.0); }'));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;\n${src}\nuniform float uA; uniform vec3 uC; uniform float uMode; out vec4 o;\nvoid main() { vec3 s = g211Shade(uA); o = vec4(uMode < 0.5 ? s : uMode < 1.5 ? g211Grade(uC) : uMode < 2.5 ? g211Knee(uC) : uMode < 3.5 ? g211Grade(s) : uMode < 4.5 ? g211Grade(g211Knee(uC)) : g211Grade(g211Knee(uC * s) + g211Sheen), 1.0); }`)); // R10：3＝地面明暗乘完時段色、4＝壓亮後乘完時段色、5＝地面整串（貼圖×明暗→壓亮→水窪反光→調色）
      gl.linkProgram(p); gl.useProgram(p);
      const U = n => gl.getUniformLocation(p, n), tex = (unit, rgba) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); };
      gl.viewport(0, 0, 1, 1);
      return cases.map(c => {
        tex(0, [...c.bake ?? [0, 0, 128], 255]); tex(1, [...c.noise ?? [0, 0, 0], 255]);
        gl.uniform1i(U('uG211Bake'), 0); gl.uniform1i(U('uG211Noise'), 1);
        gl.uniform1f(U('uG211On'), c.on ?? 1); gl.uniform1f(U('uG211HasBake'), 1); gl.uniform4f(U('uG211Rect'), 0, 0, 1, 1); gl.uniform4f(U('uG211Cloud'), 0, 1, 0, 0);
        gl.uniform3fv(U('uG211Sun'), c.sun ?? [0.75, 0.6, 0.41]); gl.uniform3fv(U('uG211Sky'), c.sky ?? [0.38, 0.46, 0.6]); gl.uniform1f(U('uG211Comp'), 1);
        const L = c.light ?? [0, 0, 0, 1, 0, 0, 0]; gl.uniform4fv(U('uG211Lp[0]'), L.slice(0, 4)); gl.uniform4fv(U('uG211Lc[0]'), [...L.slice(4), 0]); gl.uniform1i(U('uG211Ln'), c.light ? 1 : 0);
        gl.uniform1f(U('uA'), c.a ?? 0); gl.uniform3fv(U('uC'), c.c ?? [0, 0, 0]); gl.uniform1f(U('uMode'), c.mode ?? 0); gl.uniform1f(U('uG211Grade'), c.grade ?? 0); gl.uniform3fv(U('uG211TintD'), (c.tint ?? [1, 1, 1]).map(x => x - 1)); gl.uniform1f(U('uG211Wet'), c.wet ?? 0); gl.uniform1f(U('uG211Gray'), c.gray ?? 0);
        gl.uniform4fv(U('uG211Pud'), c.pud ?? [0, 0, 0, 0]); gl.uniform3fv(U('uG211Eye'), c.eye ?? [0.5, -50, 0.5]); gl.uniform3fv(U('uPos'), c.pos ?? [0.5, 0, 0.5]); // R4：地面這一點的世界座標（預設同舊夾具） // 雨 R4 水窪：(水位, 雨量, 秒, 0)、眼睛（預設正上方）
        gl.drawArrays(gl.POINTS, 0, 1); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [px[0] / 255, px[1] / 255, px[2] / 255];
      });
    }, { src: SHADE_FS, cases });
  } finally { await browser.close(); }
}
