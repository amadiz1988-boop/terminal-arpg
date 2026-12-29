// G8L-211 畫面增強測試共用：假 gl＋假 Legacy 物件（rig）、地面著色器單像素跑法（runShade）。
// R41 整合（12/15）：test-g211-odin-gfx.mjs 合併 rain／weather／glass 後超過 800 行（structure-budget），原樣搬出、兩檔共用（test-g211-odin-gfx-rain.mjs）。
import { installGfx } from '../../ops/ro-stack/dashboard/odin-gfx.mjs';
import { PUDDLE_NEED, injectGround } from '../../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { lensOf, puddleGive, rainField } from '../../ops/ro-stack/dashboard/odin-gfx-rain.mjs';
import groundVs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';
import modelsFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.fs.raw.js';
import modelsVs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/Effects/Shaders/GLSL/Models.vs.raw.js';
import spriteFs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import spriteVs from '../../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';

// 鏡頭（Legacy 世界座標：y 往下為正；eye＝[x, 離地, z]；yaw 0 往北看、pitch 負的往下看，度）→ { view, proj }。雨要真的鏡頭才知道鋪在哪裡（odin-gfx-rain.mjs lensOf）。
export function camera({ eye: [x, up, z], yaw = 0, pitch = -50, fov = 15, aspect = 390 / 844 }) {
  const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180, F = 1 / Math.tan(fov * Math.PI / 360), E = [x, -up, z], dot = v => v[0] * E[0] + v[1] * E[1] + v[2] * E[2];
  const r = [Math.cos(a), 0, Math.sin(a)], u = [Math.sin(a) * Math.sin(b), -Math.cos(b), -Math.cos(a) * Math.sin(b)], k = [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)]; // 右、上、往後
  return { view: new Float32Array([r[0], u[0], k[0], 0, r[1], u[1], k[1], 0, r[2], u[2], k[2], 0, -dot(r), -dot(u), -dot(k), 1]), proj: new Float32Array([F / aspect, 0, 0, 0, 0, F, 0, 0, 0, 0, -1.001, -1, 0, 0, -1, 0]) };
}
// 這個鏡頭下，n 滴實際畫幾滴（畫面越窄越少，rainField share）
export const rainCount = (cam, n) => Math.round(n * rainField(lensOf(cam.view, cam.proj), () => 0).share);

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
export function rig({ performanceMode = false, compileFails = false, io = {}, install = installGfx, attrs = null } = {}) { // install：變異版的 installGfx（lib/swarm-ready-checks.mjs）；attrs：畫布的屬性（電腦的有 4 倍取樣）
  const { gl, on, calls, u1f, u3f, u4f, tex } = fakeGl(); if (attrs) gl.getContextAttributes = () => attrs;
  let t = 1000, mods = [];
  const sources = { groundVs, groundFs, modelsVs, modelsFs, spriteVs, spriteFs }; // R10：加 modelsVs（模型那支要兩個原文都對才注入）
  const WebGL = { createShaderProgram(g, vs, fs) { if (compileFails && fs.includes('uG211Grade')) throw new Error('compile'); /* 只有注入版有調色 */ return { vs, fs, uniform: {}, attribute: { aPosition: 0 } }; } };
  const Ground = { init() {}, render() {}, getShadowFactor: () => 0.77 };
  const EffectManager = { add() {}, render() {} };
  const Entity = { prototype: { hideShadow: false } };
  const PostProcess = { register(m, g) { mods.push(m); m.init(g); }, clean() { mods = []; }, beforeRenderPass() {}, afterRenderPass() {} };
  const settings = { enabled: true };
  const gfx = install({ gl, WebGL, Ground, EffectManager, EntityManager: { forEach() {} }, Entity, Altitude: { getCellHeight: () => 0 }, PostProcess,
    GraphicsSettings: { performanceMode }, MapRenderer: { currentMap: 'prt_fild08.gat' }, sources, enabled: () => settings.enabled, now: () => t, fetchJson: async () => ({ maps: {} }), ...io });
  const programs = { ground: WebGL.createShaderProgram(gl, groundVs, groundFs), sprite: WebGL.createShaderProgram(gl, spriteVs, spriteFs) };
  const cam = camera({ eye: [10, 48, -30], aspect: 2 });
  const frame = (ms = 16.7) => { t += ms; Ground.render(gl, cam.view, cam.proj, null, null, { direction: [-0.5, -0.707, -0.5] }); };
  return { gl, on, calls, u1f, u3f, u4f, tex, WebGL, gfx, Entity, Ground, PostProcess, EffectManager, programs, settings, frame, fewer: n => rainCount(cam, n), mods: () => mods, advance: ms => { t += ms; } };
}

// 特效層：清單與每格的呼叫順序照原廠（EffectManager.js:410 add、:515 beforeRender、:570 render、:582 free、:590 afterRender、:594 類別 free）。
export function effectLayer() {
  const lists = new Map();
  return {
    add(effect) { const C = effect.constructor; if (!lists.has(C)) lists.set(C, []); lists.get(C).push(effect); },
    free(g) { for (const [C, list] of lists) { for (const e of list) e.free?.(g); C.free?.(g); } lists.clear(); }, // 換圖（EffectManager.js:455-477）
    render(g, modelView, projection, fog, tick, before) {
      for (const [C, list] of lists) {
        C.beforeRender?.(g, modelView, projection, fog, tick, null);
        for (let j = 0; j < list.length; j++) {
          const e = list[j];
          if (Boolean(e.before) !== Boolean(before)) continue;
          if (!e.needCleanUp) e.render(g, tick);
          if (e.needCleanUp) { e.free?.(g); list.splice(j--, 1); }
        }
        C.afterRender?.(g);
        if (!list.length) { C.free?.(g); lists.delete(C); }
      }
    },
  };
}

// F-1（odin-actor-shadow.mjs）：同一段畫面（白天、夜晚點燈、省電、關，四個人站著或走動）裡每一個 GL 呼叫的名字與參數，含貼圖與影子網格內容。
// 傳不同版本的 installGfx 進來就能逐次比對「畫面與成本是不是一模一樣」。
export function gfxCallLog(install) {
  const log = [], ids = new Map(), id = o => { if (!ids.has(o)) ids.set(o, `#${ids.size}`); return ids.get(o); }, on = new Set();
  const say = v => (v === null || v === undefined || typeof v !== 'object' ? String(v) : ArrayBuffer.isView(v) || Array.isArray(v) ? `[${Array.from(v).join()}]` : id(v));
  const answers = { getParameter: () => null, isEnabled: k => on.has(k), getUniformLocation: (p, n) => `${id(p)}.${n}`, getAttribLocation: () => 0, drawingBufferWidth: 390 };
  const gl = new Proxy({ canvas: { width: 390, height: 844 } }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^[A-Z0-9_]+$/.test(k) ? k : (...a) => {
    log.push(`${String(k)}(${a.map((v, i) => (k === 'bufferSubData' && i === 2 ? say(v.subarray(a[3], a[3] + a[4])) : say(v))).join('|')})`);
    if (k === 'enable') on.add(a[0]); if (k === 'disable') on.delete(a[0]);
    return k in answers ? answers[k](...a) : String(k).startsWith('create') ? {} : undefined;
  }) });
  const ACTION = { IDLE: 0, SIT: 2, DIE: 8 }, who = [[0, 10, 20], [5, 13, 21], [5, 7, 18], [6, 12, 16]].map(([objecttype, x, y]) => ({ objecttype, action: 0, job: 1002, ACTION, position: [x, y, 0], direction: 4, boundingRect: { x1: 0, x2: 40, y1: 0, y2: 90 } }));
  let t = 1000, setting = 'std';
  const WebGL = { createShaderProgram: (g, vs, fs) => { log.push(`program ${vs.length} ${fs.length}`); return { uniform: {}, attribute: { aPosition: 0 } }; } };
  const Ground = { init() {}, free() {}, render() { log.push('ground'); }, getShadowFactor: () => 0.77 }, EffectManager = { add() {}, render() { log.push('effects'); } }, Entity = { prototype: { hideShadow: false } };
  const gfx = install({ gl, WebGL, Ground, EffectManager, EntityManager: { forEach: cb => { for (const e of who) if (cb(e) === false) return; } }, Entity, Altitude: { getCellHeight: (x, y) => 0.1 * x + 0.2 * y }, PostProcess: { register(m, g) { m.init(g); }, clean() {} },
    GraphicsSettings: { performanceMode: false }, MapRenderer: { currentMap: 'prt_fild08.gat' }, sources: { groundVs, groundFs, modelsVs, modelsFs, spriteVs, spriteFs }, hero: () => who[0], enabled: () => setting, now: () => t, serverNow: () => Date.parse('2026-12-09T13:00:00+08:00'), fetchJson: async () => ({ maps: {} }) });
  WebGL.createShaderProgram(gl, groundVs, groundFs); WebGL.createShaderProgram(gl, spriteVs, spriteFs);
  const mv = Float32Array.from({ length: 16 }, (_, i) => i / 7), shadows = [];
  const frame = () => { t += 16; Ground.render(gl, mv, mv, null, { near: 1, far: 2, exist: false, color: [0, 0, 0] }, { direction: [-0.5, -0.707, -0.5] }); EffectManager.render(gl, mv, mv, null, t, true); EffectManager.render(gl, mv, mv, null, t, false); shadows.push(Entity.prototype.hideShadow); };
  gfx.forceWeather('clear');
  for (const [at, mode] of [['2026-12-09T13:00:00+08:00', 'std'], ['2026-12-09T20:00:00+08:00', 'std'], ['2026-12-09T13:00:00+08:00', 'save'], ['2026-12-09T13:00:00+08:00', 'off'], ['2026-12-09T13:00:00+08:00', 'std']]) {
    gfx.forceTime(Date.parse(at)); setting = mode; log.push(`== ${at} ${mode}`);
    for (let i = 0; i < 4; i++) { frame(); who[1].position[0] += 0.3; who[3].action = i === 2 ? ACTION.SIT : 0; }
  }
  return { log, shadows, gfx };
}

export const SHADE_FS = (() => { const fs = injectGround(groundVs, groundFs).fs; return fs.slice(fs.indexOf('uniform float uG211Grade;'), fs.indexOf('vec3 posterize(vec3 c) {')); })();
export async function runShade(cases) {
  cases = cases.map(c => ({ ...c, pud: c.pud?.[1] ? c.pud : puddleGive(c.pud?.[0] ?? 0, c.water ?? null, (c.tint ?? [1, 1, 1]).map(x => x - 1)) })); // 只給水位的：其他三個數照正式程式那支函式（water＝這張圖的水面）
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    return await page.evaluate(({ src, need, cases }) => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, `#version 300 es\nuniform vec3 uPos; uniform float uTilt; out vec3 vG211Pos; out float vG211Edge, vG211Sky; ${need} void main() { vG211Pos = uPos; vG211Edge = 0.0; vG211Sky = 1.0; vG211Need = g211Need(uPos, vec3(0.0, uTilt - 1.0, 0.0)); gl_PointSize = 1.0; gl_Position = vec4(0.0, 0.0, 0.0, 1.0); }`));
      gl.attachShader(p, sh(gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;\n${src}\nuniform float uA; uniform vec3 uC; uniform float uMode; out vec4 o;\nvoid main() { vec3 s = g211Shade(uA); o = vec4(uMode < 0.5 ? s : uMode < 1.5 ? g211Grade(uC) : uMode < 2.5 ? g211Knee(uC) : uMode < 3.5 ? g211Grade(s) : uMode < 4.5 ? g211Grade(g211Knee(uC)) : g211Grade(g211Knee(uC * s) + g211Sheen), 1.0); }`)); // R10：3＝地面明暗乘完時段色、4＝壓亮後乘完時段色、5＝地面整串（貼圖×明暗→壓亮→水窪反光→調色）
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p); // 片段多了一個輸入、這裡沒跟著送：連結失敗，什麼都沒畫、每一點都讀回 0
      const U = n => gl.getUniformLocation(p, n), tex = (unit, rgba) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, rgba.length / 4, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba)); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); };
      gl.viewport(0, 0, 1, 1);
      return cases.map(c => {
        tex(0, [...c.bake ?? [0, 0, 128], 255]); tex(1, [...c.noise ?? [0, 0, 0], 255, ...(c.over ? [0, c.over, 0, 255] : [])]); // over：從上面看水窪，映的那朵雲多亮（起伏與雲讀同一張圖：左半起伏、右半雲）；沒給＝和起伏同一個數
        gl.uniform1i(U('uG211Bake'), 0); gl.uniform1i(U('uG211Noise'), 1);
        gl.uniform1f(U('uG211On'), c.on ?? 1); gl.uniform1f(U('uG211HasBake'), 1); gl.uniform4f(U('uG211Rect'), 0, 0, 1, 1); gl.uniform4f(U('uG211Cloud'), 0, 1, c.over ? 0.5 : 0, 0);
        gl.uniform3fv(U('uG211Sun'), c.sun ?? [0.75, 0.6, 0.41]); gl.uniform3fv(U('uG211Sky'), c.sky ?? [0.38, 0.46, 0.6]); gl.uniform1f(U('uG211Comp'), 1);
        const L = c.light ?? [0, 0, 0, 1, 0, 0, 0]; gl.uniform4fv(U('uG211Lp[0]'), L.slice(0, 4)); gl.uniform4fv(U('uG211Lc[0]'), [...L.slice(4), 0]); gl.uniform1i(U('uG211Ln'), c.light ? 1 : 0);
        gl.uniform1f(U('uA'), c.a ?? 0); gl.uniform3fv(U('uC'), c.c ?? [0, 0, 0]); gl.uniform1f(U('uMode'), c.mode ?? 0); gl.uniform1f(U('uG211Grade'), c.grade ?? 0); gl.uniform3fv(U('uG211TintD'), (c.tint ?? [1, 1, 1]).map(x => x - 1)); gl.uniform1f(U('uG211Wet'), c.wet ?? 0); gl.uniform1f(U('uG211Gray'), c.gray ?? 0);
        gl.uniform4fv(U('uG211Pud'), c.pud ?? [0, 0, 0, 0]); gl.uniform3fv(U('uG211Eye'), c.eye ?? [0.5, -50, 0.5]); gl.uniform3fv(U('uPos'), c.pos ?? [0.5, 0, 0.5]); gl.uniform1f(U('uTilt'), c.tilt ?? 0); // R4：地面這一點的世界座標（預設同舊夾具） // 雨 R4 水窪：四個數（puddleGive）、眼睛（預設正上方）、這裡多斜
        gl.drawArrays(gl.POINTS, 0, 1); const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return [px[0] / 255, px[1] / 255, px[2] / 255];
      });
    }, { src: SHADE_FS, need: PUDDLE_NEED, cases });
  } finally { await browser.close(); }
}
