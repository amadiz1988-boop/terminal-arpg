// G8L-211 鏡頭玻璃層「平常」像真的玻璃（工作單 g211-glass-real，使用者 12/22：「擋風玻璃平常的反光感覺沒有非常真實，一些線條好像是固定的，看起來不自然」）。
// 規則（期望值出處＝工作單「要做到的樣子」與「驗收」）：
// 1 反光來自環境：不動時任兩張相隔 20 秒的反光圖相關係數 < 0.7（改前寫死的斜帶＝1）；轉鏡頭時反光往景物的反方向滑、滑得比景物多；
//   走動時有視差（倒影退得比地面慢）；日夜交接（太陽換月亮）那一刻兩邊都是 0，不跳；陰天沒有主光、整片天一樣亮。
//   晴天的白天（使用者 12/24「擋風玻璃上有一層像雲的霧氣」）：沒有雲樹倒影，轉到哪裡都乾淨；整層也不會有斑塊飄過。陰天的倒影照舊會動。
// 2 不得有直線條紋（含雲影圖繞回來的接縫）、左右對稱；主角那一圈不蓋。
// 3 指紋、刮痕、灰塵只在光源附近看得見，離遠是 0；最外圈有極淡的折射色散，裡面沒有。
// 4 不閃不抖：光圖重畫的那一幀和其他幀比，整張畫面平均差多不到 0.2／255（量法同 test-g211-odin-glass-wipe.mjs flickerRun）。
// 5 安裝與每幀都沒有 GL 錯誤（12/22 以前暖機那次合成拿目標自己當輸入，瀏覽器擋掉＝沒暖到；每幀 getQuery 傳了 WebGL2 沒有的列舉值）。
// node：純算式＋假 GL；瀏覽器：真 Chromium（SwiftShader WebGL2）＋Legacy PostProcess＋出貨的 odin-glass.mjs。每條規則下面都有變異，各自要讓某一條變紅。
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { GAME_DAY, GAME_EPOCH, environment } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard'), read = f => readFileSync(join(DASH, f), 'utf8');
const T = h => { const [a, b] = h.split(':').map(Number); return GAME_EPOCH + (4100 + (a + b / 60) / 24) * GAME_DAY; };
const swap = (file, from, to) => { const s = read(file); assert.equal(s.split(from).length - 1, 1, `${file}: the text is there once: ${from}`); return s.replace(from, () => to); };
// 產品檔（或把一段原文換掉的變異）：相對 import 換成絕對路徑，放暫存檔載入
async function load(file, source = read(file)) {
  const dir = mkdtempSync(join(tmpdir(), 'glass-real-')), f = join(dir, file), root = pathToFileURL(DASH).href;
  try { writeFileSync(f, source.replaceAll("from './", `from '${root}/`)); return await import(pathToFileURL(f).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}
// Legacy 的鏡頭矩陣（Camera.modelView，column-major；俯角 50°，和真頁面抓到的同一組數字）與投影
const PROJ = [16.46336, 0, 0, 0, 0, 7.59575, 0, 0, 0, 0, -1.002, -1, 0, 0, -2.002, 0];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function axes(yaw) { const a = yaw * Math.PI / 180, p = 50 * Math.PI / 180; return { right: [Math.cos(a), 0, Math.sin(a)], up: [-Math.sin(a) * Math.sin(p), -Math.cos(p), Math.cos(a) * Math.sin(p)], back: [Math.sin(a) * Math.cos(p), -Math.sin(p), -Math.cos(a) * Math.cos(p)] }; }
function viewAt(yaw, target = [200, 0, 200]) { const { right: R, up: U, back: B } = axes(yaw), E = target.map((t, i) => t + B[i] * 85);
  return [R[0], U[0], B[0], 0, R[1], U[1], B[1], 0, R[2], U[2], B[2], 0, -dot(R, E), -dot(U, E), -dot(B, E), 1]; }
const onScreen = (view, [x, y, z]) => { const m = (a, v) => [0, 1, 2, 3].map(r => a[r] * v[0] + a[4 + r] * v[1] + a[8 + r] * v[2] + a[12 + r] * v[3]), p = m(PROJ, m(view, [x, y, z, 1])); return [p[0] / p[3] * 0.5 + 0.5, p[1] / p[3] * 0.5 + 0.5]; };

// ---- node：純算式 ----
function nodeChecks(mod) {
  const bad = [], ok = (v, m) => { if (!v) bad.push(m); }, cam = viewAt(20), at = (ms, w) => mod.glassParams(environment('prt_fild08', ms, w), 0, { cam }).key;
  let was = null, jump = 0, swapAt = 0, day = 0, night = 0;
  for (let ms = T('00:00'); ms < T('00:00') + GAME_DAY; ms += 2000) { const k = at(ms, 'clear'); // 遊戲裡的一天（實際 2 小時），每 2 秒看一次
    if (was) { jump = Math.max(jump, Math.abs(k.gain - was.gain)); if (dot(k.dir, was.dir) < 0.9) swapAt = Math.max(swapAt, k.gain, was.gain); }
    if (Math.abs(ms - T('12:00')) < 2000) day = k.gain; if (Math.abs(ms - T('23:00')) < 2000) night = k.gain; was = k; }
  ok(day > 0.1 && night > 0.05, `key: noon ${day} and the moonlit night ${night} both reflect`);
  ok(swapAt < 0.001 && jump < 0.02, `key: the sun hands over to the moon at ${swapAt.toFixed(4)}, the largest step is ${jump.toFixed(4)}`);
  const grey = at(T('12:00'), 'cloudy'), sun = at(T('12:00'), 'clear');
  ok(grey.col.every(v => v < 0.01) && grey.sky > 0.99 && grey.gain > 0.02, `key: an overcast sky has no key light, only the sky (${JSON.stringify([grey.col, grey.sky, grey.gain])})`);
  ok(sun.sky < 0.2 && dot(sun.dir, [0, -1, 0]) > 0.7, `key: at noon the light is overhead and the rest of the sky is faint (${JSON.stringify([sun.sky, sun.dir])})`);
  for (const yaw of [0, 75, 200]) { const f = mod.cameraFrame(viewAt(yaw)), a = axes(yaw), E = [200, 0, 200].map((t, i) => t + a.back[i] * 85);
    ok(['right', 'up', 'back'].every(k => f[k].every((v, i) => Math.abs(v - a[k][i]) < 1e-6)) && Math.abs(f.eye[0] - E[0]) + Math.abs(f.eye[1] - E[2]) < 1e-6, `cameraFrame ${yaw}: ${JSON.stringify(f)}`); }
  // 城鎮的燈：最多 3 盞；離畫面越遠越淡；第三、第四亮交換的那一刻兩邊都是 0（換燈不跳）
  const V = viewAt(0), lamp = (x, z, l) => [x, 0, z, 8, l, l * 0.6, l * 0.24], four = l => mod.lampsOnScreen([lamp(200, 200, 1), lamp(202, 200, 0.9), lamp(198, 200, 0.6), lamp(200, 203, l)], V, PROJ);
  ok(mod.lampsOnScreen([lamp(200, 200, 1), lamp(202, 200, 0.9), lamp(198, 200, 0.6)], V, PROJ).length === 3 && four(0.5).length === 3 && four(0.3).every(r => r[3] === 9 && r.length === 7), 'lamps: three at most');
  const third = l => Math.min(...four(l).map(r => r[2]));
  ok(four(0.6).length === 2 && third(0.599) < 0.01 && third(0.601) < 0.01, `lamps: the third and the fourth change places at zero (${third(0.599)} ${third(0.601)})`);
  const far = x => mod.lampsOnScreen([lamp(x, 200, 1)], V, PROJ)[0]?.[2] ?? 0;
  ok(far(203) > far(207) && far(207) > 0 && far(225) === 0, `lamps: fainter off the screen (${far(203)} ${far(207)} ${far(225)})`);
  const behind = [200, 0, 200].map((x, i) => x + axes(0).back[i] * 95); // 鏡頭正後方 10 格：投影會落在畫面正中央
  ok(mod.lampsOnScreen([[...behind, 8, 1, 0.6, 0.24]], V, PROJ).length === 0 && mod.lampsOnScreen(null, V, PROJ).length === 0, 'lamps: none behind the camera, none without a list');
  return bad;
}
void test('平常的玻璃（node）：日夜交接不跳、陰天只有天光；鏡頭方向與眼睛位置照 Legacy 矩陣；城鎮的燈最多三盞、越遠越淡、換燈不跳', async () => {
  assert.deepEqual(nodeChecks(await load('odin-glass.mjs')), []);
});

// ---- 瀏覽器：真 WebGL ----
// 兩份玻璃：full＝出貨的整層；only＝只留環境倒影（光暈、髒污、霧在送進瀏覽器的著色器裡關掉：它們跟著太陽、燈、玻璃邊走，本來就不動），量「反光圖」用
const ORIGIN = 'http://glass.test', CW = 86, CH = 186, PARTS = ['still', 'slide', 'flick', 'lamp', 'rim', 'tile'];
const ONLY = [['if (uFlare > 0.001) add += uSunCol * exp(-sd * uHalo.x) * uHalo.y * sunlit;', ''], ['return sum * sunlit; }', 'return vec3(0.0); }'], ['if (uFog + uFilm + uMist + uGlowOn > 0.001) {', 'if (false) {']];
async function measure(served = {}, parts = PARTS) {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 430, height: 700 } }), errors = [];
    page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (/INVALID_/.test(m.text())) errors.push(m.text().slice(0, 200)); });
    await page.route(`${ORIGIN}/**`, route => {
      const path = new URL(route.request().url()).pathname.slice(1), file = path.replace(/^only\//, '');
      if (!path) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><canvas></canvas><canvas></canvas>' });
      try {
        let body = served[file] ?? readFileSync(join(DASH, file), 'utf8');
        if (path === 'only/odin-glass-glsl.mjs') for (const [from, to] of ONLY) { assert.equal(body.split(from).length, 2, `only: ${from}`); body = body.replace(from, to); }
        return route.fulfill({ contentType: 'text/javascript', body });
      } catch (e) { errors.push(String(e)); return route.fulfill({ status: 404, body: '' }); }
    });
    await page.goto(`${ORIGIN}/`);
    const out = await page.evaluate(async ({ CW, CH, PROJ, VIEWS, MS, LAMP, parts }) => {
      const { default: PostProcess } = await import('/vendor/rbl/Renderer/Effects/PostProcess.js'), { createShaderProgram } = await import('/vendor/rbl/Utils/WebGL.js');
      async function make(root, canvas) {
        const { installGlass } = await import(`${root}/odin-glass.mjs`), Post = { ...PostProcess }; // 每份玻璃自己一套後製（Legacy 的是單例）
        canvas.width = CW; canvas.height = CH; const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
        const S = { t: 1000, on: true, view: VIEWS[0], lamps: [], check: 0, draws: 0 };
        const mods = []; Object.assign(Post, { register(m) { mods.push(m); }, clean() {}, beforeRenderPass(g, o) { g.bindFramebuffer(g.FRAMEBUFFER, o?.framebuffer ?? null); g.viewport(0, 0, o?.width ?? CW, o?.height ?? CH); g.disable(g.DEPTH_TEST); }, afterRenderPass() {}, render(g) { for (const m of mods) if (m.isActive()) m.render(g, tex, null); else copy(); if (!mods.length) copy(); } });
        const glass = installGlass({ gl, PostProcess: Post, Damage: { render() {} }, createProgram: createShaderProgram, enabled: () => S.on, map: () => 'prt_fild08', now: () => S.t, clock: () => MS.night, camera: () => S.view, projection: () => PROJ, lamps: () => S.lamps });
        S.left = gl.getParameter(gl.FRAMEBUFFER_BINDING) === null; // 裝完還原了（舞台接著會 clear：還綁著髒污圖就被清成全黑，反光和灰塵都沒了）
        const vs = '#version 300 es\nin vec2 aPosition; out vec2 vUv; void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }';
        const scene = createShaderProgram(gl, vs, '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform float uCheck; void main() { vec2 c = floor(gl_FragCoord.xy / 2.0); o = vec4(mix(vec3(0.35), vec3(0.1 + 0.6 * mod(c.x + c.y, 2.0)), uCheck), 1.0); }'); // 中灰；uCheck：2 px 棋盤格（量折射）
        const show = createShaderProgram(gl, vs, '#version 300 es\nprecision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uT; void main() { o = texture(uT, vUv); }');
        const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
        const tex = gl.createTexture(), fb = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        const da = gl.drawArrays.bind(gl), full = p => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); da(gl.TRIANGLES, 0, 6); };
        const copy = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, CW, CH); gl.useProgram(show); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); full(show); };
        gl.drawArrays = (...a) => { S.draws++; da(...a); };
        const frame = (dt = 0) => { S.t += dt; S.draws = 0; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, CW, CH); gl.useProgram(scene); gl.uniform1f(scene.uniform.uCheck, S.check); full(scene); Post.render(gl); return S.draws; };
        const px = () => { const a = new Uint8Array(CW * CH * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
        const small = () => { const a = px(), w = 43, r = new Array(w * 93).fill(0); for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const i = (y * CW + x) * 4; r[(y >> 1) * w + (x >> 1)] += (a[i] + a[i + 1] + a[i + 2]) / 12; } return r.map(v => v - 0.35 * 255); };
        const set = (ms, weather, v) => { glass.force({ ms: MS[ms], weather, wet: 0 }); S.view = VIEWS[v]; for (let i = 0; i < 4; i++) frame(300); };
        return { S, frame, px, small, set };
      }
      const [c1, c2] = document.querySelectorAll('canvas'), F = await make('', c1), R = await make('/only', c2), out = { left: F.S.left };
      if (parts.includes('still')) { out.still = [];
        for (const [B, tag, ms, vs, sky = 'clear'] of [[R, '反光', 'night', [0, 2, 4]], [R, '反光', 'noon', [0, 2, 4]], [F, '整層', 'noon', [0], 'cloudy'], [F, '晴天整層', 'dusk', [4]], [F, '晴天整層', 'noon', [0, 3]]]) for (const v of vs) { B.set(ms, sky, v); const maps = []; for (let k = 0; k <= 10; k++) { maps.push(B.small()); for (let i = 0; i < 10; i++) B.frame(1000); } out.still.push({ name: `${tag} ${ms} ${v}`, maps }); } } // 每 10 秒一張，100 秒
      if (parts.includes('slide')) { out.slide = []; for (let k = 0; k < 4; k++) { R.set('night', 'clear', 0); for (let i = 0; i < 18 * k; i++) R.frame(1000); const a = R.small(); R.S.view = VIEWS[1]; R.frame(0); const b = R.small(); R.S.view = VIEWS[5]; R.frame(0); out.slide.push([a, b, R.small()]); } } // 同一刻：轉 3°；往東走 6 格
      if (parts.includes('flick')) { out.flick = {};
        for (const ms of ['noon', 'dusk']) { F.set(ms, 'cloudy', 0); /* 陰天：倒影在動（晴天的白天沒有倒影，12/24） */ let was = null, top = 0; const rows = []; for (let k = 0; k < 40; k++) { const n = F.frame(16.7), now = F.px(); let s = 0; if (was) { for (let i = 0; i < now.length; i++) { const d = Math.abs(now[i] - was[i]); s += d; if (d > top) top = d; } rows.push([n, s / now.length]); } was = now; } out.flick[ms] = { rows, top }; } }
      if (parts.includes('lamp')) { F.set('night', 'clear', 0); const shot = l => { F.S.lamps = l; F.S.view = VIEWS[0].map((x, i) => (i === 12 ? x + 2e-4 * (l.length + 1) : x)); F.frame(0); return Array.from(F.px()); }; out.lamp = [shot([]), shot([LAMP])]; F.S.lamps = []; } // 同一刻（鏡頭微動＝馬上重畫，雲不動）：沒燈、有一盞燈
      if (parts.includes('rim')) { R.S.check = 1; R.set('night', 'clear', 0); const lens = Array.from(R.px()); R.S.on = false; R.frame(0); out.rim = [Array.from(R.px()), lens]; R.S.on = true; R.S.check = 0; }
      if (parts.includes('tile')) { // 雲與樹影那張圖（髒污圖的 A）照安裝時的畫法畫一張讀回來：飄過去會繞回來，四邊要接得上
        const { DIRT_FS, GLASS_VS } = await import('/odin-glass-glsl.mjs'), { hash32 } = await import('/odin-gfx-sky.mjs'), gl = document.createElement('canvas').getContext('webgl2'), p = createShaderProgram(gl, GLASS_VS, DIRT_FS), tex = (f, w, h, F, d) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, f, w, h, 0, F, gl.UNSIGNED_BYTE, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); return t; };
        const w = 256, h = 448, to = tex(gl.RGBA8, w, h, gl.RGBA, null); gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer()); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0); tex(gl.R8, 64, 64, gl.RED, Uint8Array.from({ length: 4096 }, (_, i) => hash32(i)));
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW); gl.viewport(0, 0, w, h); gl.useProgram(p); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
        const a = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a); const at = (x, y) => a[(y * w + x) * 4 + 3], avg = (n, f) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s / n; };
        out.tile = { rows: avg(w * 64, i => Math.abs(at(i % w, (i >> 8) * 7) - at(i % w, (i >> 8) * 7 + 1))), cols: avg(h * 60, i => Math.abs(at((i % 60) * 4, (i / 60) | 0) - at((i % 60) * 4 + 1, (i / 60) | 0))), top: avg(w, x => Math.abs(at(x, 0) - at(x, h - 1))), side: avg(h, y => Math.abs(at(0, y) - at(w - 1, y))) }; }
      return out;
    }, { CW, CH, PROJ, VIEWS: [...[0, 3, 120, 180, 240].map(y => viewAt(y)), viewAt(0, [206, 0, 200])], MS: { night: T('23:00'), noon: T('12:00'), dusk: T('17:40') }, LAMP: [203, 0, 204, 8, 2.6, 1.6, 0.6], parts });
    out.errors = errors; return out;
  } finally { await browser.close(); }
}
const mean = a => a.reduce((s, v) => s + v, 0) / a.length, W = 43, H = 93;
const pear = (a, b) => { const A = mean(a), B = mean(b); let x = 0, y = 0, z = 0; for (let i = 0; i < a.length; i++) { const p = a[i] - A, q = b[i] - B; x += p * p; y += q * q; z += p * q; } return z / Math.sqrt(x * y || 1e-12); };
const flip = m => m.map((_, i) => m[i - i % W + W - 1 - i % W]), inHero = (x, y) => Math.hypot((x - 0.5) * CW / CH, (y - 0.5) * 1.25) < 0.12;
// 條紋程度（結構張量）：每一點的亮度往哪個方向變；全朝同一邊＝1（平行的帶子），四面八方＝0
const stripes = m => { let xx = 0, yy = 0, xy = 0; for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x, gx = m[i + 1] - m[i - 1], gy = m[i + W] - m[i - W]; xx += gx * gx; yy += gy * gy; xy += gx * gy; } return Math.hypot(xx - yy, 2 * xy) / (xx + yy + 1e-9); };
// 邊緣多硬：相鄰兩格（5 px）最多差幾／255
const sharp = m => { let d = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (x < W - 1) d = Math.max(d, Math.abs(m[i] - m[i + 1])); if (y < H - 1) d = Math.max(d, Math.abs(m[i] - m[i + W])); } return d; };
// 橫著移幾格最像（b 相對 a；正＝往右）
const shift = (a, b) => { let best = -2, at = 0; for (let s = -14; s <= 14; s++) { const p = [], q = []; for (let y = 0; y < H; y++) for (let x = Math.max(0, -s); x < Math.min(W, W - s); x++) { p.push(a[y * W + x]); q.push(b[y * W + x + s]); } const c = pear(p, q); if (c > best) { best = c; at = s; } } return [at, best]; };
const diff = ([a, b], fn) => { let s = 0, c = 0, top = 0; for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) if (fn((x + 0.5) / CW, (y + 0.5) / CH)) { const i = (y * CW + x) * 4, d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])); s += d; c++; top = Math.max(top, d); } return [s / c, top]; };
const edge = (u, v) => Math.min(Math.min(u, 1 - u) * CW / CH, Math.min(v, 1 - v));
function numbers(r) {
  const n = {};
  for (const { name, maps } of r.still ?? []) { const c = []; for (let k = 0; k + 2 < maps.length; k++) c.push(pear(maps[k], maps[k + 2])); c.sort((a, b) => a - b); const lit = maps.filter(m => Math.max(...m) > 3);
    (n.still ??= {})[name] = { max: c.at(-1), mid: c[c.length >> 1], peak: Math.max(...maps.flat()), still: Math.max(...maps.slice(1).map((m, k) => mean(m.map((v, i) => Math.abs(v - maps[k][i]))))), hero: Math.max(...maps.flatMap(m => m.filter((_, i) => inHero((i % W + 0.5) / W, (Math.floor(i / W) + 0.5) / H)))), sharp: Math.max(...maps.map(sharp)), stripes: Math.max(...lit.map(stripes)), mirror: mean(lit.map(m => pear(m, flip(m)))) }; }
  if (r.slide) { n.slide = r.slide.map(([a, b]) => shift(a, b)); n.walk = r.slide.map(([a, , c]) => shift(a, c)); }
  for (const [k, { rows, top }] of Object.entries(r.flick ?? {})) { const few = Math.min(...rows.map(x => x[0])), up = rows.filter(x => x[0] > few).map(x => x[1]), rest = rows.filter(x => x[0] === few).map(x => x[1]); (n.flick ??= {})[k] = { jump: up.length && rest.length ? mean(up) - mean(rest) : 0, top, ups: up.length, rest: rest.length }; }
  if (r.lamp) { const [lu, lv] = onScreen(viewAt(0), [203, 0, 204]), off = (u, v) => Math.hypot((u - lu) * CW / CH, v - lv); n.lamp = { at: [lu, lv], near: diff(r.lamp, (u, v) => off(u, v) < 0.15), far: diff(r.lamp, (u, v) => off(u, v) > 0.34) }; }
  if (r.tile) n.tile = r.tile;
  if (r.rim) n.rim = { out: diff(r.rim, (u, v) => edge(u, v) < 0.012)[0], in: diff(r.rim, (u, v) => edge(u, v) > 0.055)[0] };
  return n;
}
function check(r) {
  const n = numbers(r), bad = r.errors.map(e => `GL／page error: ${e}`), ok = (v, m) => { if (!v) bad.push(m); };
  ok(r.left, 'install: leaves its own framebuffer bound; the next clear of the stage wipes the dirt picture');
  for (const [k, s] of Object.entries(n.still ?? {})) if (k.startsWith('反光 noon')) ok(s.peak < 1.5, `${k}: a clear day leaves the glass clean (${s.peak.toFixed(1)})`); // 1.5：只剩最外圈折射的取整
  for (const when of n.still ? ['night'] : []) { const peaks = Object.entries(n.still).filter(([k]) => k.startsWith(`反光 ${when}`)).map(([, s]) => s.peak); ok(Math.max(...peaks) > 5, `${when}: nothing to see at any angle (${peaks.map(v => v.toFixed(1))})`); } // 某些角度看不見是對的，不能每個角度都看不見
  if (n.still) { const at = [0, 2, 4].map(v => n.still[`反光 night ${v}`]); // 中控 12/22 看樣片：夜裡沒有強光源，要淡、要散（第一版 17／255，相鄰 5 px 差到 8.5，像一團團貼上去的煙）
    ok(Math.max(...at.map(s => s.peak)) < 12 && Math.max(...at.map(s => s.sharp)) < 3.2, `night: too bright or too hard an edge (${at.map(s => `${s.peak.toFixed(1)}/${s.sharp.toFixed(1)}`)})`); }
  for (const [k, s] of Object.entries(n.still ?? {})) {
    if (k.startsWith('反光 noon')) continue; if (k.startsWith('晴天')) { ok(s.still < 0.35, `${k}: something drifts over the glass (${s.still.toFixed(2)})`); continue; } // 只有細細的浮塵在動
    if (!k.startsWith('反光')) { ok(s.mid < 0.75 && s.max < 0.92, `${k}: the whole glass stands still (20 s apart: max ${s.max.toFixed(2)}, middle ${s.mid.toFixed(2)})`); continue; } // 整層還疊著太陽旁的光暈與鬼影圓（位置跟著太陽），只要求有在變（改前 1.00）
    ok(s.max < 0.7, `${k}: two reflections 20 s apart are alike (${s.max.toFixed(2)})`); ok(s.hero < 0.8, `${k}: the hero is covered (${s.hero.toFixed(2)})`);
    if (s.peak > 5) ok(s.stripes < 0.7, `${k}: parallel stripes (${s.stripes.toFixed(2)})`); if (s.peak > 5) ok(Math.abs(s.mirror) < 0.5, `${k}: left and right mirror each other (${s.mirror.toFixed(2)})`); }
  if (n.slide) { const cells = (onScreen(viewAt(3), [200, 0, 206])[0] - onScreen(viewAt(0), [200, 0, 206])[0]) * W, by = n.slide.map(([s]) => s * Math.sign(cells)).sort((a, b) => a - b); // 主角前方的地面往哪邊移（格）
    ok(n.slide.every(([, c]) => c > 0.4) && by.at(-1) < 0 && by[1] <= -Math.abs(cells), `slide: turning 3° moves the ground ${cells.toFixed(1)} cells, the reflection ${JSON.stringify(n.slide)}`);
    const ground = (onScreen(viewAt(0, [206, 0, 200]), [203, 0, 200])[0] - onScreen(viewAt(0), [203, 0, 200])[0]) * W, go = n.walk.map(([s]) => s).sort((a, b) => a - b); // 往東走 6 格：地面往左退 25 格左右，倒影也往左、慢得多（視差）
    ok(go.at(-1) <= 0 && go[1] < 0 && go[0] > ground * 0.6, `walk: 6 cells east moves the ground ${ground.toFixed(1)} cells, the reflection ${JSON.stringify(n.walk)}`); }
  for (const [k, f] of Object.entries(n.flick ?? {})) ok(f.ups > 5 && f.rest > 5 && Math.abs(f.jump) < 0.2 && f.top <= 14, `flicker ${k}: ${JSON.stringify(f)}`);
  if (n.lamp) ok(n.lamp.near[0] > 0.4 && n.lamp.near[1] >= 6 && n.lamp.far[1] <= 1, `lamp: the dirt shows near the lamp only ${JSON.stringify(n.lamp)}`);
  if (n.tile) ok(n.tile.top < n.tile.rows * 2 && n.tile.side < n.tile.cols * 2, `tile: the cloud picture has a seam ${JSON.stringify(n.tile)}`);
  if (n.rim) ok(n.rim.out > 20 && n.rim.in < 3, `rim: the outermost ring bends the picture, the rest does not ${JSON.stringify(n.rim)}`);
  return bad;
}
void test('平常的玻璃（瀏覽器）：相隔 20 秒的反光不像、沒有條紋與對稱、主角不蓋；轉鏡頭往反方向滑；髒污只在燈旁；最外圈折射；雲影圖接得起來；不閃；沒有 GL 錯誤', { timeout: 400000 }, async t => {
  const r = await measure(); t.diagnostic(JSON.stringify(numbers(r), (_, v) => (typeof v === 'number' ? +v.toFixed(2) : v)));
  assert.deepEqual(check(r), []);
});

const NODE_MUTANTS = {
  moonAtSunset: ['odin-glass.mjs', 'moon = smooth(5, 12, -elev)', 'moon = smooth(-10, 0, -elev)'],
  overcastHasSun: ['odin-glass.mjs', 'col: day ? sunCol.map(c => c * clearSky)', 'col: day ? sunCol'],
  mirrored: ['odin-glass.mjs', 'const back = [right[1] * up[2] - right[2] * up[1],', 'const back = [right[2] * up[1] - right[1] * up[2],'],
  lampsJump: ['odin-glass.mjs', '.map(r => [r.u, r.v, r.a - floor, 9, ...r.col])', '.map(r => [r.u, r.v, r.a, 9, ...r.col])'],
  lampsBehind: ['odin-glass.mjs', 'return p[3] > 0 ? [', 'return p[3] !== 0 ? ['],
};
const BROWSER_MUTANTS = { // 第一格：只量這一項
  cloudsOnAClearDay: ['still', 'odin-glass.mjs', 'pane: out.pane * (1 - calm) }', 'pane: out.pane }'],
  stopped: ['still', 'odin-glass.mjs', 'v = GLASS.drift * dt;', 'v = 0;'],
  fixedOnScreen: ['slide', 'odin-glass.mjs', 'm = P.dirt.uniform, F = cameraFrame(view),', 'm = P.dirt.uniform, F = cameraFrame(null),'],
  slidesWithTheScene: ['slide', 'odin-glass-glsl.mjs', 'normalize(uEnv * vec3(p * 1.7, 1.0))', 'normalize(uEnv * vec3(-p.x * 1.7, p.y * 1.7, 1.0))'],
  noParallax: ['slide', 'odin-glass.mjs', '[ex, ez] = F.eye.map(v => v * 0.01)', '[ex, ez] = [0, 0]'],
  nightAsBright: ['still', 'odin-glass.mjs', '0.4 * moon), soft:', '0.8 * moon), soft:'],
  nightHardEdges: ['still', 'odin-glass.mjs', 'soft: day ? 0 : 1,', 'soft: 0,'],
  coversTheHero: ['still', 'odin-glass-glsl.mjs', 'add = L.rgb * uSheen * edge; }', 'add = L.rgb * uSheen; }'],
  oldStripes: ['still', 'odin-glass-glsl.mjs', 'add = L.rgb * uSheen * edge; }', 'add = L.rgb * uSheen * edge; float st = q.x * 0.82 + q.y * 0.57; add += vec3(0.7, 0.8, 1.0) * smoothstep(0.62, 0.70, st) * (1.0 - smoothstep(0.74, 0.86, st)) * uPane * 0.11 * edge; }'],
  dirtEverywhere: ['lamp', 'odin-glass-glsl.mjs', 'uLamp[i].z * a * a * a * (', 'uLamp[i].z * ('],
  redrawnTooSeldom: ['flick', 'odin-glass.mjs', 'lightMs: 30,', 'lightMs: 500,'],
  seam: ['tile', 'odin-glass-glsl.mjs', 'const vec2 TILE = vec2(8.0, 14.0);', 'const vec2 TILE = vec2(8.0, 14.5);'],
  noRim: ['rim', 'odin-glass-glsl.mjs', 'if (uPane > 0.001 && ed < 0.05) {', 'if (false) {'],
  rimNotSent: ['rim', 'odin-glass.mjs', "['uPane', p.pane]", "['uPane', 0]"],
  leavesItsTarget: ['rim', 'odin-glass.mjs', 'gl.bindFramebuffer(gl.FRAMEBUFFER, null); // 回到畫面', 'gl.bindFramebuffer(gl.FRAMEBUFFER, dirt.fb); // 回到畫面'],
  warmReadsItself: ['rim', 'odin-glass.mjs', 'pass(gl, dirt.tex, {', 'pass(gl, w.tex, {'],
};
// GLASS_REAL_MUTANTS＝逗號分隔的變異名：只跑這幾個（分段跑；沒設＝全部）
const picked = name => !process.env.GLASS_REAL_MUTANTS || process.env.GLASS_REAL_MUTANTS.split(',').includes(name);
// 省力玻璃（12/24 FPS-L1，預設）全畫面不走 COMP_FS：只改到舊合成那幾行的變異在新玻璃上不會紅，退回舊玻璃（lean＝false）再驗一次。新舊畫面一樣由 test-g211-odin-glass-lean.mjs 逐點比
const oldPane = served => { const f = 'odin-glass.mjs', k = 'lean = () => true })', s = served[f] ?? read(f); assert.equal(s.split(k).length, 2, 'the lean switch is in odin-glass.mjs once'); return { ...served, [f]: s.replace(k, 'lean = () => false })') }; };
void test('平常的玻璃：每個變異都讓某一條變紅', { timeout: 1800000 }, async t => {
  const survived = [], red = (name, bad) => { if (bad.length) t.diagnostic(`${name}: red (${bad.length}) ${bad[0].slice(0, 160)}`); else survived.push(name); };
  for (const [name, [file, from, to]] of Object.entries(NODE_MUTANTS)) if (picked(name)) red(name, nodeChecks(await load(file, swap(file, from, to))));
  for (const [name, [part, file, from, to]] of Object.entries(BROWSER_MUTANTS)) if (picked(name)) { const served = { [file]: swap(file, from, to) }; let bad = check(await measure(served, [part])); if (!bad.length) bad = check(await measure(oldPane(served), [part])); red(name, bad); }
  assert.deepEqual(survived, [], 'survived');
});
