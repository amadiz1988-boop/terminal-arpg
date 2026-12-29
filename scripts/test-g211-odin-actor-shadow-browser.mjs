// G8L-211 F-1 人物影子：真的 WebGL2（無頭 Chromium、SwiftShader）畫出來、讀回像素。產品模組原封不動載入，著色器用原廠 Utils/WebGL.js 編；其他 Legacy 物件是小假件。
// 人形是一張 1×2 格的圖：一根身體＋右上角一隻手 → 上下左右顛倒都看得出來。地面 12×12 格、每格 20 像素；鏡頭從正上方看，或照遊戲從 50 度往下看。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTOR_SHADOW as A } from '../ops/ro-stack/dashboard/odin-actor-shadow.mjs';

const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), N = 240, X0 = 94, CELLS = 12, PX = N / CELLS, FEET = 100.5, BASE = [200, 180, 160];

async function rig({ cases, N, X0, CELLS, version = '' }) {
  const { installActorShadow } = await import('/odin-actor-shadow.mjs' + version), WebGL = await import('/vendor/rbl/Utils/WebGL.js');
  const cv = document.createElement('canvas'); cv.width = cv.height = N;
  const gl = cv.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true }), errors = [];
  // 人形 16×32（第 0 列在最上面，同 SpriteBatch.vs 的 aUV）：身體 3～10 欄；手 11～15 欄、4～9 列。圖集裡放在 (8, 8)；自己帶的圖就是整張
  const ink = (u, v) => u >= 3 && u < 11 || u >= 11 && v >= 4 && v < 10, S = 64, idx = new Uint8Array(S * S), rgba = new Uint8Array(S * S * 4), idxOwn = new Uint8Array(S * S), rgbaOwn = new Uint8Array(S * S * 4), lifted = new Uint8Array(S * S * 4), TOP = 42; // lifted：人形只占上面 42 列（66%），下面接著方向圖（odin-actor-relief.mjs lift）
  for (let v = 0; v < 32; v++) for (let u = 0; u < 16; u++) if (ink(u, v)) { const k = (v + 8) * S + u + 8; idx[k] = 5; rgba[k * 4 + 3] = 255; }
  for (let k = 0; k < S * S; k++) if (ink(Math.floor(k % S / 4), Math.floor(k / S / 2))) { idxOwn[k] = 5; rgbaOwn[k * 4 + 3] = 255; }
  for (let k = 0; k < S * S; k++) lifted[k * 4 + 3] = k >= TOP * S || ink(Math.floor(k % S / 4), Math.floor((Math.floor(k / S) + 0.5) / TOP * 32)) ? 255 : 0;
  const FRAMES = [1, 2].map(k => { const px = k === 2 ? 4 : 1, data = new Uint8Array(16 * 32 * px); for (let v = 0; v < 32; v++) for (let u = 0; u < 16; u++) if (ink(u, v)) data[(v * 16 + u + 1) * px - 1] = 255; return { type: k - 1, width: 16, height: 32, data }; }); // 圖集裡那兩種的原圖：影子模組看得到圖的形狀（R-trim）
  const texture = (target, unit, format, inner, data) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t);
    if (target === gl.TEXTURE_2D) gl.texImage2D(target, 0, inner, S, S, 0, format, gl.UNSIGNED_BYTE, data); else gl.texImage3D(target, 0, inner, S, S, 1, 0, format, gl.UNSIGNED_BYTE, data);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, k, gl.NEAREST);
    return t;
  };
  const FLAT = gl.TEXTURE_2D, ARRAY = gl.TEXTURE_2D_ARRAY, UV = [8 / S, 8 / S, 24 / S, 40 / S];
  const atlas = { indexSize: S, index: texture(ARRAY, 9, gl.RED, gl.R8, idx), rgba: texture(ARRAY, 9, gl.RGBA, gl.RGBA8, rgba), palettes: texture(FLAT, 9, gl.RGBA, gl.RGBA8, null) }, own = { 0: texture(FLAT, 9, gl.RGBA, gl.RGBA8, rgbaOwn), 4: texture(FLAT, 9, gl.RGBA, gl.RGBA8, lifted), 3: texture(FLAT, 9, gl.RED, gl.R8, idxOwn) };
  const bakeTex = texture(FLAT, 3, gl.RGBA, gl.RGBA8, null), cloudy = texture(FLAT, 4, gl.RED, gl.R8, new Uint8Array(S * S).fill(255)); // 濃淡表整張都是雲
  const paint = WebGL.createShaderProgram(gl, '#version 300 es\nlayout(location=0) in vec3 p; uniform mat4 mv; uniform mat4 pj; out vec3 w; void main() { w = p; gl_Position = pj * mv * vec4(p, 1.0); }',
    '#version 300 es\nprecision highp float; in vec3 w; uniform vec4 c; uniform vec3 at; out vec4 o; void main() { o = c.a > 0.5 ? c : vec4((w.xz - at.xy) / at.z, 1.0, 1.0); }');
  const fill = gl.createBuffer(), mesh = (verts, mv, pj, color) => { gl.useProgram(paint); gl.uniformMatrix4fv(paint.uniform.mv, false, mv); gl.uniformMatrix4fv(paint.uniform.pj, false, pj); gl.uniform4f(paint.uniform.c, ...color); gl.uniform3f(paint.uniform.at, X0, X0, CELLS);
    gl.bindBuffer(gl.ARRAY_BUFFER, fill); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, verts.length / 3); gl.bindBuffer(gl.ARRAY_BUFFER, null); };
  const half = CELLS / 2, pj = [1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, -2 / 99, 0, 0, 0, -101 / 99, 1];
  const view = deg => { const s = Math.sin(deg * Math.PI / 180), c = Math.cos(deg * Math.PI / 180), m = X0 + half; return [1, 0, 0, 0, 0, -c, -s, 0, 0, s, -c, 0, -m, -m * s, m * c - 50, 1].map(v => (Object.is(v, -0) ? 0 : v)); };
  const out = [], GROUND = { // y 往下是正
    flat: () => 0, slope: x => 0.9 * (x - 100), side: (x, z) => 0.5 * (x - 100) - 0.6 * (z - 100), bumps: (x, z) => Math.sin(Math.round(x) * 2.3) * 0.35 + Math.cos(Math.round(z) * 1.7) * 0.35, stairs: (_x, z) => -0.5 * (z - 100), cliff: x => (x > 101 ? 6 : 0), deck: () => -2 };
  console.error = (...a) => errors.push(a.join(' '));
  for (const o of cases) {
    const height = GROUND[o.ground ?? 'flat'], corner = (i, j, a, b) => height(o.steps ? i + 0.5 : i + a, o.steps ? j + 0.5 : j + b); // steps：一格一階（格子之間有落差）
    let t = 1000, n = 0; const SpriteRenderer = { size: [0, 0], angle: 0 };
    const SpriteBatch = { MAIN: 1, offset: 0, data: new Float32Array(24 * 64), record() { SpriteBatch.offset = n++ * 24; return SpriteBatch.data; } }, cell = new Float32Array(5), mv = view(o.tilt ?? 90);
    const draw = function () { // 所有人共用同一支（EntityRender.js:1167）
      const p = this.p, k = p.kind ?? 1; SpriteRenderer.image = { frame: own[k] ? null : FRAMES[k - 1] }; const d = SpriteBatch.record(1, own[k] ?? null, null, 0, 0, false, true, true, false); d.set([0, 0, 0, 150, 0, (p.drop ?? 0) - 1.5, p.flip ?? 1, 2, 1, 1, 1, 1, ...(own[k] ? [0, 0, 1, k === 4 ? TOP / S : 1] : UV), 0, 0, 1, 0, k > 2 ? 0 : k, 0, k === 0 || k === 4 ? -1 : 0], SpriteBatch.offset);
      if (p.body) { const x = p.x + 0.5, z = p.z + 0.5, y = -20; mesh([x - 0.4, y, z, x + 0.4, y, z, x + 0.4, y, z + 1.5, x + 0.4, y, z + 1.5, x - 0.4, y, z + 1.5, x - 0.4, y, z], mv, pj, [1, 0, 0, 1]); }
    };
    const list = o.who.map(p => ({ p, renderEntity: draw, objecttype: 5, action: 0, job: 1002, ACTION: { SIT: 2, DIE: 8 }, xSize: 5, ySize: 5, position: [p.x, p.z, 0], effectColor: [1, 1, 1, 1], boundingRect: { x1: -17.5, x2: 17.5, y1: 70 - 35 * (p.drop ?? 0), y2: -35 * (p.drop ?? 0) } }));
    const EntityManager = { forEach: cb => { for (const e of list) if (cb(e) === false) return; }, render() { n = 0; for (const e of list) e.renderEntity(); } };
    const PostProcess = { prepare() { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, N, N); } }, EffectManager = { render() {} }, Ground = { init() {}, free() {} };
    const Altitude = { width: 200, height: 200, getCellHeight: (x, z) => -height(x + 0.5, z + 0.5), getCell: (i, j) => { cell.set([corner(i, j, 0, 0), corner(i, j, 1, 0), corner(i, j, 0, 1), corner(i, j, 1, 1), 0]); return cell; } };
    const L = o.light ?? {}, lamps = L.lamps ?? [];
    const light = { take() {}, on: true, sun: o.sun ?? [0, -1, -1], lamps, env: L.env ?? null, uniforms(p) {
      const u = p.uniform; gl.uniform1f(u.uG211HasBake, L.bake ? 1 : 0); gl.uniform4f(u.uG211Rect, X0, X0, CELLS, CELLS); gl.uniform4f(u.uG211Cloud, L.cloud ?? 0, 1, 0, 0); gl.uniform3f(u.uG211Sun, ...(L.sun ?? [0, 0, 0])); gl.uniform3f(u.uG211Sky, ...(L.sky ?? [0, 0, 0])); gl.uniform1i(u.uG211Bake, 3); gl.uniform1i(u.uG211Noise, 4);
      const lp = new Float32Array(48), lc = new Float32Array(48); lamps.forEach((l, i) => { lp.set(l.slice(0, 4), i * 4); lc.set(l.slice(4), i * 4); }); gl.uniform4fv(u['uG211Lp[0]'], lp); gl.uniform4fv(u['uG211Lc[0]'], lc); gl.uniform1i(u.uG211Ln, lamps.length); gl.uniform3f(u.uG211TintD, 0, 0, 0); } };
    if (L.bake) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(FLAT, bakeTex); gl.texImage2D(FLAT, 0, gl.RGBA8, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(S * S * 4).map((_, k) => [...L.bake, 1][k % 4] * 255)); }
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(FLAT, cloudy); gl.activeTexture(gl.TEXTURE0);
    const shadow = installActorShadow({ gl, WebGL, Ground, PostProcess, EffectManager, EntityManager, EntityComposer: { capture: () => false }, SpriteBatch, SpriteAtlas: { textures: atlas }, SpriteRenderer, Altitude, Camera: { modelView: mv }, hero: () => (o.hero ? { position: o.hero } : list[0]), light, now: () => t });
    if (!shadow) { out.push({ failed: true }); continue; }
    if (o.gnd !== undefined) { const m = []; for (let z = 0; z < 100; z++) for (let x = 0; x < 100; x++) for (const [a, b] of [[0, 0], [2, 0], [2, 2], [2, 2], [0, 2], [0, 0]]) m.push(x * 2 + a, o.gnd, z * 2 + b, 0, 1, 0, 0, 0, 0, 0, 0, 0); Ground.init(gl, { mesh: new Float32Array(m), width: 100, height: 100 }); }
    const land = []; for (let j = X0 - 8; j < X0 + CELLS + 8; j++) for (let i = X0 - 8; i < X0 + CELLS + 8; i++) for (const [a, b] of [[0, 0], [1, 0], [1, 1], [1, 1], [0, 1], [0, 0]]) land.push(i + a, corner(i, j, a, b), j + b); // 真的地面：影子要正好貼在它上面
    for (let f = 0; f < 2; f++) {
      t += 1000; PostProcess.prepare(gl); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(0, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.disable(gl.BLEND);
      mesh(land, mv, pj, o.where ? [0, 0, 0, 0] : [200 / 255, 180 / 255, 160 / 255, 1]);
      EffectManager.render(gl, mv, pj, o.fog ?? null, 0, true); EntityManager.render(gl, mv, pj, null, false); EffectManager.render(gl, mv, pj, null, 0, false);
    }
    const px = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, px); let s = ''; for (let k = 0; k < px.length; k += 8192) s += String.fromCharCode(...px.subarray(k, k + 8192));
    out.push({ px: btoa(s), error: gl.getError(), tiles: shadow.diagnostics().tiles }); Ground.free(gl);
  }
  return { out, errors };
}

const me = { x: 100, z: 100 }, sunAt = (x, z, slant = 1) => [x * slant, -1, z * slant]; // sunAt：太陽在哪一邊（dir 指向太陽）
const HOP = { ...me, drop: -0.2 }; // 離地 0.2 格：影子的起點不跟鏡頭走，才能拿正上方看的和 50 度看的逐點比（站在地上的坡度在 test-g211-odin-actor-shadow.mjs）
const LAND = { slope: {}, side: {}, bumps: {}, stairs: { steps: true } };
const CASES = {
  east: { who: [me], sun: sunAt(1, 0) }, west: { who: [me], sun: sunAt(-1, 0) }, north: { who: [me], sun: sunAt(0, 1) }, south: { who: [me], sun: sunAt(0, -1) }, corner: { who: [me], sun: sunAt(Math.SQRT1_2, -Math.SQRT1_2) }, low: { who: [me], sun: sunAt(0, -1, 9) }, noon: { who: [me], sun: sunAt(0, -1, 0.1) }, below: { who: [{ ...me, drop: 0.9 }], sun: sunAt(0, -1) },
  ...Object.fromEntries([0, 2, 3, 4].map(kind => [`kind${kind}`, { who: [{ ...me, kind }], sun: sunAt(0, -1) }])),
  same: { who: [me, me, me], sun: sunAt(0, -1) }, beside: { who: [{ x: 100.25, z: 100 }], sun: sunAt(0, -1) }, both: { who: [me, { x: 100.25, z: 100 }], sun: sunAt(0, -1) },
  bodies: { who: [me, { x: 100, z: 101, body: true }], sun: sunAt(0, -1) },
  flat: { who: [HOP], sun: sunAt(-0.8, -0.6), where: true },
  ...Object.fromEntries(Object.entries(LAND).map(([k, v]) => [k, { who: [HOP], sun: sunAt(-0.8, -0.6), where: true, tilt: 50, ground: k, ...v }])),
  cliff: { who: [me], sun: sunAt(-1, 0), where: true, tilt: 50, ground: 'cliff', steps: true }, noCliff: { who: [me], sun: sunAt(-1, 0), where: true, tilt: 50 },
  sunlit: { who: [me], sun: sunAt(0, -1), gnd: 0, light: { bake: [1, 1, 0.5], sun: [1, 0.8, 0.5], sky: [0.3, 0.4, 0.6] } }, shade: { who: [me], sun: sunAt(0, -1), gnd: 0, light: { bake: [0, 0.4, 0.5], sun: [1, 0.8, 0.5], sky: [0.3, 0.4, 0.6] } },
  deck: { who: [me], sun: sunAt(0, -1), gnd: 0, ground: 'deck', light: { bake: [0, 0.4, 0.5], sun: [1, 0.8, 0.5], sky: [0.3, 0.4, 0.6] } },
  lamp: { who: [me], sun: sunAt(0, 0, 0), light: { lamps: [[100.5, -2, 98.5, 5, 0.9, 0.6, 0.3]], bake: [0, 1, 0.5], sun: [0, 0, 0], sky: [0.2, 0.25, 0.4] } },
  cave: { who: [me], sun: sunAt(0, 0, 0), light: { env: { indoor: true }, lamps: [[100.5, -2, 98.5, 5, 0.12, 0.08, 0.04]] } }, caveSun: { who: [me], sun: sunAt(0, -1), light: { env: { indoor: true } } }, outdoors: { who: [me], sun: sunAt(0, 0, 0), light: { lamps: [[100.5, -2, 98.5, 5, 0.12, 0.08, 0.04]] } },
  cloud: { who: [me], sun: sunAt(0, -1), light: { cloud: 0.6 } }, fog: { who: [me], sun: sunAt(0, -1), fog: { use: true, exist: true, near: 0, far: 0.1 } }, fogOff: { who: [me], sun: sunAt(0, -1), fog: { use: false, exist: true, near: 0, far: 0.1 } },
  far: { who: [{ x: 96, z: 100 }], hero: [82, 100], sun: sunAt(-1, 0, 9) },
};
// 亂數場景：幾個人擠在一起、太陽各種方向、火把、各種地面，鏡頭正上方或斜的（R-trim 用）
let seed = 3; const roll = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
for (let i = 0; i < 40; i++) CASES[`mix${i}`] = { who: Array.from({ length: 1 + i % 5 }, () => ({ x: 98 + roll() * 4, z: 98 + roll() * 4, kind: roll() < 0.7 ? 1 : 2, flip: roll() < 0.5 ? -1 : 1, drop: roll() < 0.2 ? 0.5 : 0 })), sun: [(roll() - 0.5) * 4, -1, (roll() - 0.5) * 4], tilt: i % 2 ? 50 : 90, ground: ['flat', 'slope', 'side', 'bumps', 'stairs'][i % 5], steps: i % 5 === 4, light: i % 4 === 3 ? { lamps: [[99 + roll() * 3, -2, 97 + roll() * 3, 6, 0.9, 0.6, 0.3]], bake: [0.5, 0.8, 0.5], sun: [0.4, 0.3, 0.2], sky: [0.2, 0.25, 0.4] } : { bake: [1, 1, 0.5], sun: [1, 0.8, 0.5], sky: [0.3, 0.4, 0.6], cloud: 0.4 } };
let shots = null; const tiles = {};
const shot = async (version = '') => (shots ??= (async () => {
  const { chromium } = await import('playwright'), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    await page.route('http://actor-shadow.test/**', route => { const { pathname } = new URL(route.request().url()); return pathname === '/' ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }) : route.fulfill({ contentType: 'text/javascript', body: served(pathname, route.request().url()) }); });
    await page.goto('http://actor-shadow.test/');
    const run = async (v, cases = Object.values(CASES)) => { const { out, errors } = await page.evaluate(rig, { cases, N, X0, CELLS, version: v }); assert.deepEqual(errors, []); return out; }, out = await run(version), whole = await run('?whole'); tiles.squash = Buffer.from((await run('?squash', [CASES.kind4]))[0].px, 'base64');
    tiles.now = out.reduce((a, o) => a + (o.tiles ?? 0), 0); tiles.was = whole.reduce((a, o) => a + (o.tiles ?? 0), 0); tiles.whole = Object.fromEntries(Object.keys(CASES).map((k, i) => [k, Buffer.from(whole[i].px, 'base64')]));
    return Object.fromEntries(Object.keys(CASES).map((k, i) => { assert.ok(!out[i].failed, `${k} 著色器編不過`); assert.equal(out[i].error, 0, `${k} GL 錯誤`); return [k, Buffer.from(out[i].px, 'base64')]; }));
  } finally { await browser.close(); }
})());
const READ = 'clamp(mix(vUV.xy, vUV.zw, uv), vUV.xy + half_, vUV.zw - half_)'; // ?squash＝玩家的合成圖讀整張
// ?whole＝原本的做法：照外框和腳底那一排，碰到就整格貼（同一份檔，只換這一步）
const served = (path, url) => { const code = readFileSync(new URL(`.${path}`, DASH), 'utf8'), from = 'who = w; if (w.cast) silhouette(w);', to = 'who = w; const all = (i, j) => tile(i, j, 3); if (w.cast) shadowCells(w.x, w.z, w.ax, w.az, w.dx, w.dz, w.l - 0.1, w.r + 0.1, -0.1, w.t - w.base + 0.1, all); shadowCells(w.x, w.z, rx, rz, -rz, rx, Math.min(w.cast ? w.l : 0, -w.foot) - 0.1, Math.max(w.cast ? w.r : 0, w.foot) + 0.1, -0.6, 0.6, all);'; if (url.includes('?squash')) { if (path === '/odin-actor-shadow.mjs') assert.equal(code.split(READ).length, 2); return code.replace(READ, 'uv'); } if (!url.includes('?whole')) return code; assert.equal(code.split(from).length, 2, '對照版的錨點'); return code.replace(from, () => to); };
// (x, z) 那一點暗了幾成（正上方看）；c＝哪個顏色
const dark = (px, x, z, c = 0) => 1 - px[(Math.floor((z - X0) * PX) * N + Math.floor((x - X0) * PX)) * 4 + c] / BASE[c];
const each = fn => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) fn(X0 + (i + 0.5) / PX, X0 + (j + 0.5) / PX, (j * N + i) * 4); };
const T = { timeout: 180000 };

void test('太陽在哪一邊，影子就倒向另一邊；長度＝身高 2 格 × 斜率（低太陽封頂 2.2 倍、正午至少 0.45 倍）；朝太陽那側沒有影子', T, async () => {
  const s = await shot();
  for (const [k, dx, dz, long] of [['east', -1, 0, 2], ['west', 1, 0, 2], ['north', 0, -1, 2], ['south', 0, 1, 2], ['corner', -Math.SQRT1_2, Math.SQRT1_2, 2], ['low', 0, 1, 4.4], ['noon', 0, 1, 0.9]]) {
    let far = 0, wrong = 0, sx = 0, sz = 0;
    each((x, z) => { const d = dark(s[k], x, z), a = (x - FEET) * dx + (z - FEET) * dz; if (d > 0.15) far = Math.max(far, a); if (d > 0.02 && a < -0.62) wrong++; if (d > 0.1 && Math.hypot(x - FEET, z - FEET) > 0.6) { sx += d * (x - FEET); sz += d * (z - FEET); } });
    assert.ok(Math.abs(far - long) < 0.2, `${k} 長 ${far.toFixed(2)}，應 ${long}`); assert.equal(wrong, 0, `${k} 朝太陽那側有 ${wrong} 個暗像素`);
    if (k !== 'noon') assert.ok((sx * dx + sz * dz) / Math.hypot(sx, sz) > 0.97, `${k} 方向 ${sx.toFixed(0)},${sz.toFixed(0)}`);
  }
  assert.ok(dark(s.below, FEET, FEET + 0.2) > 0.3 && dark(s.below, FEET, FEET - 0.35 - 0.45) < 0.03, '圖畫到站的位置下面 0.9 格：影子最多往下移 0.35 格，再低的部分不往太陽那側倒');
});

void test('影子的形狀就是那張圖：手在畫面右邊、在遠的那一頭；四種放圖的地方（自己的彩圖、索引圖集、彩圖集、自己的索引圖）畫出來一樣', T, async () => {
  const s = await shot();
  for (const [k, side] of [['south', 1], ['north', -1]]) {
    assert.ok(dark(s[k], FEET + 0.35, FEET + side * 1.55) > 0.3, `${k} 手`); assert.ok(dark(s[k], FEET - 0.45, FEET + side * 1.55) < 0.03, `${k} 另一邊沒有手`);
    assert.ok(dark(s[k], FEET, FEET + side * 1.1) > 0.35 && dark(s[k], FEET + 0.35, FEET + side * 1.1) < 0.03, `${k} 腰`);
  }
  for (const kind of [0, 2, 3]) { let worst = 0; for (let i = 0; i < N * N * 4; i++) worst = Math.max(worst, Math.abs(s[`kind${kind}`][i] - s.south[i])); assert.ok(worst <= 2, `圖放在 ${kind}：差 ${worst}`); }
});

void test('玩家的合成圖只有上面 66% 是人（下面接著受光用的方向圖）：影子照樣從腳下長出去、一樣長；讀整張就會離開腳', T, async () => {
  const s = await shot(), long = px => { let near = 9, far = 0; each((x, z) => { const h = z - FEET; if (Math.abs(x - FEET + 0.05) < 0.1 && h > 0.45 && dark(px, x, z) > 0.2) { near = Math.min(near, h); far = Math.max(far, h); } }); return [near, far]; }, [a, b] = long(s.kind4), [c, d] = long(s.kind0);
  assert.ok(a < 0.55 && Math.abs(a - c) < 0.08 && Math.abs(b - d) < 0.08, JSON.stringify([a, b, c, d]));
  assert.ok(long(tiles.squash)[0] > a + 0.1, `讀整張（12/25～12/30 的樣子）要看得出來：${long(tiles.squash)}`);
});

void test('光從側面來：腳底往中間收（兩隻腳前後排成一線，影子才接得到腳），離腳遠就放到全寬；光從前後來不收', T, async () => {
  const s = await shot(), wide = (k, dx, dz, h) => Math.max(...[-0.26, 0.26].map(p => dark(s[k], FEET + dx * h + dz * p, FEET + A.mid * 0.36 + dz * h + dx * p))); // 離腳 h 格、離中線 0.26 格的兩點；起點在兩腳中間：比站的位置往畫面上方 mid × 圈的半徑（35 像素寬的圖＝0.36 格）
  for (const [k, dx] of [['east', -1], ['west', 1]]) { assert.ok(wide(k, dx, 0, 0.4) < 0.1, `${k} 腳邊 ${wide(k, dx, 0, 0.4)}`); assert.ok(wide(k, dx, 0, 1.1) > 0.3, `${k} 遠處 ${wide(k, dx, 0, 1.1)}`); }
  assert.ok(wide('south', 0, 1, 0.4) > 0.3, String(wide('south', 0, 1, 0.4)));
});

void test('影子疊在一起只算最濃的那個，不會越疊越黑；只會變暗、不動透明度', T, async () => {
  const s = await shot(); let worst = 0, crossed = 0;
  for (let i = 0; i < N * N * 4; i++) worst = Math.max(worst, Math.abs(s.same[i] - s.south[i]));
  assert.ok(worst <= 1, `三個人站同一格：差 ${worst}`);
  each((x, z, i) => {
    for (const k of ['both', 'corner', 'low']) { assert.ok(s[k][i] <= BASE[0] && s[k][i + 1] <= BASE[1] && s[k][i + 2] <= BASE[2], `${k} 變亮`); assert.equal(s[k][i + 3], 255); }
    if (z < FEET + 0.7) return; // 腳下那一圈另外算（站在別人影子裡也要踩得到地）
    const inside = s.south[i] < 130 && s.beside[i] < 130; if (inside) crossed++;
    assert.ok(Math.abs(s.both[i] - Math.min(s.south[i], s.beside[i])) <= (inside ? 2 : 10), `(${x},${z}) ${s.both[i]} ≠ min(${s.south[i]}, ${s.beside[i]})`); // 邊緣半透明的地方是遮罩內插，容許差一點
  });
  assert.ok(crossed > 40, `真的有交叉（${crossed} 像素）`);
});

void test('影子不蓋到別人身上：站在影子裡的那個人，身上每個像素都是自己的顏色', T, async () => {
  const s = await shot(); let n = 0, under = 0;
  each((x, z, i) => { if (Math.abs(x - FEET) < 0.35 && z > 101.55 && z < 102.9) { n++; if (dark(s.south, x, z) > 0.2) under++; assert.deepEqual([...s.bodies.subarray(i, i + 4)], [255, 0, 0, 255]); } });
  assert.ok(n > 300 && under > 100, `${n} ${under}`);
});

void test('斜坡、側坡、凹凸地、一階一階的地面：影子每一點都貼在地面該在的地方，不懸空、不斷掉', T, async () => {
  const s = await shot(), at = (x, z) => 1 - s.flat[(Math.min(N - 1, Math.floor((z - X0) * PX)) * N + Math.min(N - 1, Math.floor((x - X0) * PX))) * 4 + 2] / 255;
  for (const k of Object.keys(LAND)) {
    let seen = 0, hole = 0, stray = 0;
    each((_x, _z, i) => { const b = s[k][i + 2] / 255, x = X0 + s[k][i] / 255 / b * CELLS, z = X0 + s[k][i + 1] / 255 / b * CELLS; if (x < X0 + 0.5 || z < X0 + 0.5 || x > X0 + CELLS - 0.5 || z > X0 + CELLS - 0.5) { if (b < 0.98) stray++; return; } // 地面的顏色記著「這是地圖哪一點」
      const d = 1 - b, near = [[0, 0], [0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]].map(([p, q]) => at(x + p, z + q)); if (Math.min(...near) > 0.35) { seen++; if (d < 0.25) hole++; } if (Math.max(...near) < 0.02 && d > 0.1) stray++; });
    assert.ok(seen > 100, `${k} 只看到 ${seen}`); assert.ok(hole <= seen * 0.01, `${k} 破洞 ${hole}/${seen}`); assert.equal(stray, 0, `${k} 不該有影子的地方`);
  }
});

void test('懸崖：影子到邊就停，不會浮在半空、也不會畫到崖下', T, async () => {
  const s = await shot(), count = k => { let near = 0, past = 0; each((_x, _z, i) => { const b = s[k][i + 2] / 255; if (b > 0.9) return; if (X0 + s[k][i] / 255 / b * CELLS > 101.1) past++; else near++; }); return { near, past }; };
  assert.ok(count('noCliff').past > 120, '沒有懸崖時影子伸過去'); assert.equal(count('cliff').past, 0); assert.ok(count('cliff').near > 60);
});

void test('烘焙光：曬得到的地面影子偏冷色；整片陰影裡沒有人形、只留腳下一圈；橋面（底下地面在陰影裡）照樣有人形，而且是中性的暗', T, async () => {
  const s = await shot(), body = k => [0, 1, 2].map(c => dark(s[k], FEET, FEET + 1.2, c));
  const lit = body('sunlit'), deck = body('deck'); assert.ok(lit[0] > 0.5 && lit[0] - lit[2] > 0.2, String(lit)); assert.ok(Math.max(...body('shade').map(Math.abs)) < 0.01, String(body('shade'))); assert.ok(dark(s.shade, FEET, FEET) > 0.12, '腳下一圈');
  assert.ok(deck[0] > 0.4 && Math.max(...deck) - Math.min(...deck) < 0.03, String(deck));
});

void test('夜裡的燈：影子背著燈；扣掉的是燈光那一份，離燈越遠越淡，出了光圈就沒有', T, async () => {
  const s = await shot(), d = [0.9, 1.4, 1.8].map(z => dark(s.lamp, FEET, FEET + z)); assert.ok(d[0] > 0.25 && d[0] > d[1] && d[1] > d[2], String(d)); assert.ok(dark(s.lamp, FEET, FEET - 0.8) < 0.02, '朝燈那側');
});

void test('洞穴：火把很弱也看得出影子（外面就淡掉）；沒有火把時地圖自己那道光只給淡影；雲影下淡掉；霧裡看不到', T, async () => {
  const s = await shot(), d = k => dark(s[k], FEET, FEET + 1.2);
  assert.ok(d('cave') > 0.25 && d('outdoors') < d('cave') - 0.05, `${d('cave')} ${d('outdoors')}`); assert.ok(d('caveSun') > 0.15 && d('caveSun') < d('south') * 0.8, `${d('caveSun')} ${d('south')}`);
  assert.ok(d('cloud') > 0.1 && d('cloud') < d('south') * 0.55, `${d('cloud')} ${d('south')}`); let most = 0; each((x, z) => { most = Math.max(most, dark(s.fog, x, z)); }); assert.ok(most < 0.01, String(most)); assert.ok(Math.abs(d('fogOff') - d('south')) < 0.01, '玩家把霧關掉就照常');
});

void test('最遠看得到的人（離主角 14 格）傍晚的長影也完整，不會被遮罩邊緣切掉', T, async () => { const s = await shot(); let far = 0; each((x, z) => { if (dark(s.far, x, z) > 0.15) far = Math.max(far, x - 96.5); }); assert.ok(Math.abs(far - 4.4) < 0.2, String(far)); });

void test('R-trim：只貼真的有影子的半格，畫出來和整格都貼的每一個像素都一樣；貼的格子變少', T, async () => {
  const s = await shot(); for (const [k, px] of Object.entries(s)) { let off = 0; for (let i = 0; i < px.length; i++) if (px[i] !== tiles.whole[k][i]) off++; assert.equal(off, 0, `${k}：${off} 個數字不同`); }
  assert.ok(Object.keys(s).length >= 70 && tiles.now < tiles.was * 0.8, `貼的格子 ${tiles.was} → ${tiles.now}`); console.log(`貼的格子 ${tiles.was} → ${tiles.now}（${Object.keys(s).length} 個場景逐像素相同）`);
});
