// G8L-211 海平線（使用者 12/26：「海面跟天空的交界處整個模糊掉、遠處的天空有點壞掉」）：地平線以下、地圖以外的天空與海（odin-sky.mjs FAR），真的 WebGL2 跑。
// 測天空照片本身、空氣、地圖邊的黑線：test-g211-odin-gfx-weather.mjs；這裡的合成全景與地磚寫法同那一支。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { borderMap, DEFAULT_LOOK, FAR, PHOTO, skyChoice, waterMask } from '../ops/ro-stack/dashboard/odin-sky.mjs';
import { injectGround } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import { freshCode } from '../ops/ro-stack/dashboard/odin-fresh-glsl.mjs';
import { KINDS, createFresh } from '../ops/ro-stack/dashboard/odin-fresh.mjs';
import { AT, COUNT } from '../ops/ro-stack/dashboard/odin-sea-glsl.mjs';
import groundVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.vs.raw.js';
import groundFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/Map/Ground.fs.raw.js';

let chrome = null; // 整支測試共用一個瀏覽器、每次開新分頁（以前每次開關一個）
async function inChrome(fn, arg) {
  chrome ??= import('playwright').then(({ chromium }) => chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }));
  const page = await (await chrome).newPage(); try { return await page.evaluate(fn, arg); } finally { await page.close(); }
}
after(async () => { await (await chrome)?.close(); });
const SKY_SRC = readFileSync(new URL('../ops/ro-stack/dashboard/odin-sky.mjs', import.meta.url), 'utf8');
const swapOnce = (s, from, to) => { assert.equal(s.split(from).length, 2, `變異錨點：${from}`); return s.replace(from, () => to); };
const survivors = async (list, run) => { const alive = []; for (const [name, from, to] of list) { try { await run(from, to); alive.push(name); } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; } } return alive; };
const sub = (a, b) => a.map((x, i) => x - b[i]), norm = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function lookAt(eye, at, up = [0, -1, 0]) { // gl-matrix 同式（column-major）；世界 y 往下（Legacy）
  const z = norm(sub(eye, at)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
function perspective(fovy, aspect, near, far, shiftY = 0) { const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far); return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, shiftY, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]); }
async function skyRun({ src, patterns, steps }) {
  const W = 120, H = 260, mod = await import(`data:text/javascript;base64,${btoa(unescape(encodeURIComponent(src)))}`);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const gl = cv.getContext('webgl2'); let made = 0, freed = 0;
  const ct = gl.createTexture.bind(gl), dt = gl.deleteTexture.bind(gl); gl.createTexture = () => { made++; return ct(); }; gl.deleteTexture = t => { freed++; return dt(t); };
  const pano = kind => { // 256×64 合成全景：grad＝R、B 繞 u 一圈（無縫）、G＝v；solid＝單色；dot＝黑底、(u, 0.7) 一個白點
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d'), img = x.createImageData(256, 64);
    for (let y = 0; y < 64; y++) for (let i = 0; i < 256; i++) {
      const u = (i + 0.5) / 256, v = (y + 0.5) / 64, k = (y * 256 + i) * 4; let p;
      if (kind.type === 'grad') p = [128 + 100 * Math.sin(2 * Math.PI * u), v * 255, 128 + 100 * Math.cos(2 * Math.PI * u)];
      else if (kind.type === 'dot') { const du = Math.abs(((u - kind.u + 1.5) % 1) - 0.5) * 4, dv = v - 0.7; p = Math.hypot(du, dv) < 0.08 ? [255, 255, 255] : [0, 0, 0]; } else p = kind.rgb;
      img.data.set([...p, 255], k);
    }
    x.putImageData(img, 0, 0); return createImageBitmap(c);
  };
  const urls = [], sky = mod.createSky({ small: () => false, load: url => {
    urls.push(url); const file = url.split('/').pop().split(/[-.]4k|\.webp/)[0], kind = Object.keys(mod.SKY_PHOTOS).find(k => mod.SKY_PHOTOS[k].file === file), p = patterns[kind];
    return p === 'fail' ? Promise.reject(new Error('HTTP 404')) : p === 'hang' ? new Promise(() => {}) : pano(p);
  } });
  const one = (w, h, fmt, type, px) => { const t = ct(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, type, gl.UNSIGNED_BYTE, new Uint8Array(px)); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  const edgeOf = wet => { const b = mod.borderMap(Uint8Array.from({ length: 4096 }, (_, k) => wet[k % 64 < 32 ? 0 : 1]), () => 0, 200, 200); return { ...b, mask: one(64, 64, gl.RG8, gl.RG, b.edge) }; };
  const sea = o => ({ mapped: true, width: 200, height: 200, level: 0, ...edgeOf(o.wet), box: o.box, sheet: () => (o.dry ? null : { texture: one(1, 1, gl.RGBA8, gl.RGBA, [...o.rgb, 255]), opacity: 0.64, wave: o.wave ?? [0, 50, 0] }) }); // 200×200 的圖：左半、右半的邊有沒有水；水面圖是單色
  gl.viewport(0, 0, W, H); const out = [];
  for (const s of steps) {
    mod.setAir(Boolean(s.on)); mod.setSkyLook(s.look); mod.setSkyAir(s.air ?? null); if (s.sea) mod.setFarMap(sea(s.sea)); sky.draw(gl, s.mv, s.proj, s.tick, [0.5, 0.6, 0.7], s.fog ?? null);
    let px = null; if (s.read) { px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); px = Array.from(s.cols ? px.filter((_, i) => (i >> 2) % W % s.cols === 0) : px); } // cols：每幾行取一行（每一列都有），少搬一點
    if (s.flush) await new Promise(r => setTimeout(r, 30));
    out.push({ px, diag: sky.diagnostics(), made, freed, rim: mod.skyAir(s.mv), sun: mod.photoSun() });
  }
  return { W, H, out, urls, lows: globalThis.lows ?? 0, parts: globalThis.parts ?? [] };
}
const skyCam = (yaw, pitch = 30) => { // 從 (100, -20, 100) 往水平角 yaw、仰角 pitch 看（世界 y 往下）；手機直式 120×260
  const y = yaw * Math.PI / 180, p = pitch * Math.PI / 180, eye = [100, -20, 100];
  return { mv: [...lookAt(eye, [100 + Math.sin(y) * Math.cos(p), -20 - Math.sin(p), 100 + Math.cos(y) * Math.cos(p)])], proj: [...perspective(0.9, 120 / 260, 1, 800)] };
};
const sunAt = az => [Math.sin(az * Math.PI / 180) * Math.cos(0.47), -Math.sin(0.47), Math.cos(az * Math.PI / 180) * Math.cos(0.47)]; // 仰角 27°（白點的 v＝0.7）
const lookWith = (o = {}) => ({ ...DEFAULT_LOOK, ...o });
const T = 1200e3; // 讀圖的時刻＝PHOTO.period 的整數倍：飄移 sin＝0
// 上傳：一幀一條，PHOTO.strips 幀傳完（最後一幀開始混）
const upSteps = (look, cam, tick, last = {}) => Array.from({ length: PHOTO.strips }, (_, i) => ({ look, tick, ...cam, ...(i === PHOTO.strips - 1 ? last : {}) }));
// 看完 kind 的一套步驟：開始下載 → 下載、切條 → 逐幀上傳、開始混 → 混完（T）讀圖
const showSteps = (look, cam, t0 = T - 7000) => [{ look, tick: t0, ...cam, flush: true }, ...upSteps(look, cam, t0 + 1), { look, tick: T, ...cam, read: true }];
const pxAt = (r, W, x, y) => { const k = ((r.H ?? 260) - 1 - y) * W + x; return [r.px[k * 4], r.px[k * 4 + 1], r.px[k * 4 + 2]]; }; // y 從畫面上緣算
function groundPoint({ list, cases }) {
  const gl = document.createElement('canvas').getContext('webgl2'), sh = (type, s) => { const x = gl.createShader(type); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
  const tex = (unit, px) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px)); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); };
  gl.viewport(0, 0, 1, 1);
  return list.map(({ vs, fs }) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); gl.useProgram(p);
    const U = n => gl.getUniformLocation(p, n), A = (n, ...v) => { const i = gl.getAttribLocation(p, n); if (i >= 0) gl.vertexAttrib4f(i, ...v, ...[0, 0, 0, 1].slice(v.length)); }, pos = gl.getAttribLocation(p, 'aPosition'); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 0, 0);
    return cases.map(c => { tex(0, c.px); tex(1, c.tile); gl.uniform1i(U('uDiffuse'), 0); gl.uniform1i(U('uTileColor'), 1); A('aTextureCoord', ...c.uv); A('aTileColorCoord', ...(c.wall ? [0, 0] : [0.5, 0.5]));
      gl.uniformMatrix4fv(U('uModelViewMat'), false, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); gl.uniformMatrix4fv(U('uProjectionMat'), false, [c.d, 0, 0, 0, 0, c.d, 0, 0, 0, 0, 1, 0, 0, 0, c.d * 0.9998, c.d]); // 深度＝視窗 z × w ≈ d
      gl.uniform3f(U('uLightAmbient'), 1, 1, 1); gl.uniform3f(U('uLightEnv'), 1, 1, 1); gl.uniform1i(U('uFogUse'), 1); gl.uniform1f(U('uFogNear'), 30); gl.uniform1f(U('uFogFar'), 190); gl.uniform3f(U('uFogColor'), 0.2, 0.4, 0.8); gl.uniform1f(U('uG211Air'), c.air ?? 0); gl.uniform3f(U('uG211RimTo'), 0.2, 0.4, 0.8); gl.uniform2f(U('uG211Edge'), ...(c.edge ?? [0, 0])); gl.uniform4fv(U('uG211Blank[0]'), [0, 0, 0.5, 1, 2, 2, 2, 2]); gl.uniform1f(U('uG211Deep'), c.deep ?? 0); gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); // 沒畫到＝桃紅
      gl.drawArrays(gl.TRIANGLES, 0, 3); const out = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out); return [...out]; }); });
}
// ---- 海平線（使用者 12/26）：照片以下、地圖以外 ----
async function farRules(src) {
  const look = lookWith({ sun: sunAt(40) }), cam = skyCam(0, 0), fog = { use: true, exist: true, near: 30, far: 190, color: [0.2, 0.4, 0.8] }, air = { rgb: fog.color, top: 0.12 }, rgb = [51, 102, 204], SEA = [0, 200, 60], step = (o = {}) => ({ look, tick: T, ...cam, read: true, ...o });
  const { W, out } = await inChrome(skyRun, { src, patterns: { clear: { type: 'grad' } }, steps: [...showSteps(look, cam), step({ fog, air }), step({ fog, air, sea: { wet: [255, 255], rgb: SEA } }), step({ fog, air, sea: { wet: [0, 255], rgb: SEA } }), step({ fog, sea: { wet: [0, 0], rgb: SEA } }), step({ fog: { ...fog, use: false }, air, sea: { wet: [255, 255], rgb: SEA } }), step({ fog, air, sea: { wet: [255, 255], rgb: SEA, box: [0, 0, 200, 200] } }), step({ fog, air, sea: { wet: [0, 0], rgb: SEA, dry: true } }), ...[SEA, [200, 0, 60]].map(rgb => step({ fog, air, on: true, sea: { wet: [255, 255], rgb, box: [4, 4, 180, 180] } }))] });
  const [plain, bare, sea, half, drone, clear, over, land, short, shorter] = out.filter(o => o.px), at = (o, x, y) => pxAt(o, W, x, y), off = (a, b) => Math.max(...a.map((v, j) => Math.abs(v - b[j]))), rows = [131, 134, 140, 150, 165, 180, 200, 230], haze = rgb.map((c, j) => c + (255 * DEFAULT_LOOK.horizon[j] - c) * FAR.haze), near = haze.map((c, j) => rgb[j] + (c - rgb[j]) * FAR.near);
  for (const y of [0, 20, 40, 60, 80, 100, 108]) for (const x of [2, 60, 117]) for (const o of y < 86 ? [bare, sea, drone, land] : [sea]) assert.deepEqual(at(o, x, y), at(plain, x, y), `照片上半逐點不變 (${x},${y})`);
  for (const y of rows) for (const x of [2, 60, 117]) assert.ok(Math.max(off(at(bare, x, y), haze), off(at(bare, x, y), near)) <= off(haze, near) + 2, `沒有海、地圖無邊：天邊的顏色 (${x},${y}) ${at(bare, x, y)}`);
  // 陸地的天邊：照片照原來的比例一路到地平線、低空淡成更亮的那一帶，再平滑淡成地圖邊的顏色（眼睛高 20 格、離邊 100 格＝仰角正弦 -0.196，約第 183 列），沒有界線
  const down = Array.from({ length: 180 }, (_, y) => at(land, 60, y)); down.slice(1).forEach((c, y) => assert.ok(off(c, down[y]) <= 8, `第 ${y} 列到下一列沒有界線：${down[y]}／${c}`)); assert.ok(off(at(land, 60, 129), haze) <= 3, `地平線＝最亮的那一帶 ${at(land, 60, 129)}／${haze}`); assert.ok(off(at(land, 60, 110), haze) > 10, '地平線上面還看得到照片'); for (const y of [184, 190, 230]) assert.ok(off(at(land, 60, y), near) <= 1, `地圖邊以下全是地圖邊的顏色 ${at(land, 60, y)}／${near}`);
  assert.ok(haze.reduce((a, b) => a + b) > rgb.reduce((a, b) => a + b) + 60, '晴天的天邊比原本的霧亮');
  for (const y of [184, 230]) assert.ok(off(at(drone, 2, y), at(drone, 117, y)) <= 3, `沒有空氣（城鎮空拍）也沒有直條：第 ${y} 列左右同色`);
  assert.ok(off(at(sea, 60, 130), at(sea, 60, 129)) <= 3, `海平線上下接得起來：${at(sea, 60, 129)}／${at(sea, 60, 130)}`); assert.ok(off(at(sea, 60, 131), rgb) <= 6, `最遠的海就是霧色：${at(sea, 60, 131)}`);
  const far = rows.map(y => off(at(sea, 60, y), rgb)); assert.ok(far.every((v, i) => !i || v >= far[i - 1] - 1), `越近越像海、一路漸變：${far}`); assert.ok(far.at(-1) > 60, `圖邊看得到海：${far}`);
  assert.ok(off(at(clear, 60, 131), rgb) <= 6, `原廠的霧關著，最遠的海一樣融進天空：${at(clear, 60, 131)}`);
  const wave = [0, 1, 2].map(j => 255 * FAR.floor[j] * 0.36 + SEA[j] * 0.64); { const k = (230.5 - 130) / 130 * Math.tan(0.45), d = 20 / k, s = Math.min(1, (d - 30) / 160), w = s * s * (3 - 2 * s); assert.ok(d < 100, '這一列在地圖裡'); assert.ok(off(at(sea, 60, 230), wave.map((v, j) => v + (rgb[j] - v) * w)) <= 3, `圖邊的海＝原廠的水面圖疊在水底上，再照原廠的霧：${at(sea, 60, 230)}`); }
  for (const y of rows) if (y < 180) assert.deepEqual(at(over, 60, y), at(sea, 60, y), `圖外照畫 ${y}`);
  assert.ok(at(over, 60, 230)[1] < 110 && at(sea, 60, 230)[1] > 120, `圖裡的水面自己會蓋上來：只畫水底，不疊兩層 ${at(over, 60, 230)}／${at(sea, 60, 230)}`);
  assert.ok(off(at(short, 60, 190), at(shorter, 60, 190)) > 10 && off(at(short, 60, 230), at(shorter, 60, 230)) <= 1, `原廠水面比地圖邊早 20 格結束：中間那幾格也要畫海，不能空一條；水面範圍裡只畫水底 ${at(short, 60, 190)}／${at(shorter, 60, 190)}`);
  const seen = [2, 117].map(x => off(at(half, x, 200), rgb)); assert.ok(Math.min(...seen) <= 40 && Math.max(...seen) > 40, `只有一半的邊有水：那一半才有海 ${seen}`);
}
void test('海平線：真的 WebGL2——照片上半逐點不變；沒有海的邊整片霧、沒有直條；有海的邊接著鋪到地平線、一路淡成霧（附變異）', { timeout: 600000 }, async () => {
  await farRules(SKY_SRC);
  assert.deepEqual(await survivors([
    ['水面和地圖邊之間空一條', 'vec2 m = max((uFarBox.xy - uFar.xy) / d.xz, (uFarBox.zw - uFar.xy) / d.xz); return', 'vec2 m = max(-uFar.xy / d.xz, (uFarMap.xy - uFar.xy) / d.xz); return'], ['照舊拉直條', 'if (uFar.w > 0.0) { float top', 'if (false) { float top'], ['陸地的天邊一條界線', 'smoothstep(0.0, top, h)', 'step(0.5 * top, h)'], ['天邊照舊灰', 'const k = FAR.haze', 'const k = 0 * FAR.haze'], ['海邊圖也改亮', 'if (farMap.coast) return', 'if (false) return'], ['海不淡進霧', 'return mix(c, uFarAir, k * (2.0 - k));', 'return c;'], ['沒有海', 'smoothstep(0.1, 0.6, b.x)', '0.0'], ['到處是海', 'smoothstep(0.1, 0.6, b.x)', '1.0'], ['圖裡疊兩層水', 'if (!under(d)) {', '{'], ['不吃原廠的霧', 'c = mix(c, uFarFog.rgb, uFarFog.a * smoothstep(uFarMap.z, uFarMap.w, depth)); return', 'return'],
  ], (from, to) => farRules(swapOnce(SKY_SRC, from, to))), [], '變異全被抓到');
});
// 往下看、地平線不在畫面裡：換便宜的那一支（odin-sky.mjs LOW），畫出來要和完整的那一支一樣，換的那一格才不會跳
async function lowRules(src) {
  const look = lookWith({ sun: sunAt(40) }), fog = { use: true, exist: true, near: 30, far: 190, color: [0.2, 0.4, 0.8] }, air = { rgb: fog.color, top: 0.12 };
  const kinds = [{ wet: [255, 255], box: [4, 4, 190, 190], wave: [3, 50, 20] }, { wet: [0, 0], dry: true }, { wet: [0, 255], box: [100, 0, 200, 200] }].map(o => ({ rgb: [0, 200, 60], ...o })), ALL = [0, -10, -24, -28, -34, -45, -60, -85], shots = ALL.flatMap(pitch => kinds.flatMap(sea => [true, false].map(on => ({ pitch, look, tick: T, ...skyCam(0, pitch), read: true, cols: 9, fog, air, sea, on })))), steps = [...showSteps(look, skyCam(0, 0)), ...shots];
  const SPLIT = '{ wet, out } = far ? wade(modelView, projection) : { wet: -1, out: 1 }, top = down ? out : 1', full = swapOnce(swapOnce(src, 'down = far && dives(modelView, projection)', 'down = false'), SPLIT, '{ wet, top } = { wet: -1, top: 1 }'), used = swapOnce(swapOnce(src, SPLIT, `${SPLIT}, seen = (globalThis.parts ??= []).push([wet, top])`), 'down = far && dives(modelView, projection)', 'down = far && dives(modelView, projection) && (globalThis.lows = (globalThis.lows ?? 0) + 1) > 0');
  const run = s => inChrome(skyRun, { src: s, patterns: { clear: { type: 'grad' } }, steps }), [a, b] = [await run(full), await run(used)], halves = b.parts, from = steps.length - shots.length;
  // 水面盡頭那條浪緣上零星一兩點是小數進位，最多放過 3 點
  shots.forEach((shot, k) => { const x = a.out[from + k].px, y = b.out[from + k].px; const bad = new Set(); for (let i = 0; i < x.length; i++) if (Math.abs(x[i] - y[i]) > 1) bad.add(i >> 2); assert.ok(bad.size <= 3, `仰角 ${shot.pitch}、第 ${k} 張：${bad.size} 點不同，在第 ${[...new Set([...bad].map(i => 259 - Math.floor(i / 14)))].slice(0, 9)} 列`); });
  assert.ok(halves.some(([v]) => v > -0.9 && v < 0.9) && halves.some(([v]) => v === 1) && halves.some(([v, t]) => t < 1 && t > v), `圖裡的水面、水面外各自另外畫：有一部分的、有整個畫面的 ${JSON.stringify(halves)}`); assert.ok(b.lows >= 12 && b.lows < shots.length * 0.75, `往下看才換便宜的那一支 ${b.lows}／${shots.length}`);
}
void test('海平線：往下看換便宜的那一支，畫出來一樣（附變異）', { timeout: 600000 }, async () => {
  await lowRules(SKY_SRC);
  assert.deepEqual(await survivors([['還看得到陸地的天邊就換', 'Math.max(0.03, drop + 2)', '-1'], ['水底那一塊多畫幾列', 'half(-1, 1, inside)[0]', 'half(-1, 1, inside)[0] + 0.1'], ['水面外那一塊多畫幾列', 'half(wet, 1, v => !outside(v))[1]', 'half(wet, 1, v => !outside(v))[1] - 0.1'], ['永遠不換', 'if (d[1] < 0.03 * flat) return false;', 'return false;'], ['水底那一塊少了霧', "1e-4); color = vec4(bed(t), 1.0); }", "1e-4); color = vec4(bottom(t), 1.0); }"]], (from, to) => lowRules(swapOnce(SKY_SRC, from, to))), [], '變異全被抓到');
});
void test('海平線：水在哪裡、?sky= 退回開關、地圖邊的地面淡進霧', { timeout: 120000 }, async () => {
  const quad = (x, z) => Array.from({ length: 6 }, () => [x * 2, 5, z * 2, 0, 0]).flat(), mesh = []; let n = 0; for (let z = 0; z < 32; z++) for (let x = 20; x < 31; x++) { mesh.push(...quad(x, z)); n += 6; } // 64×64 格的圖：右邊是海，最外一圈原廠沒鋪
  const b = borderMap(new Uint8Array(4096), x => (x > 30 ? 12 : 2), 64, 64); assert.deepEqual([b.low, b.span, b.edge[(5 * 64) * 2 + 1], b.edge[(5 * 64 + 63) * 2 + 1], b.edge[(5 * 64 + 30) * 2 + 1]], [2, 10, 0, 255, 0], '地圖邊有多高：一邊低一邊高，裡面不記'); assert.equal(b.coast, false); const rim = Uint8Array.from({ length: 4096 }, (_, k) => (k < 128 || k % 64 > 60 ? 255 : 0)); assert.equal(borderMap(rim, () => 0, 64, 64).coast, true, '四邊有兩邊是海：海邊的圖'); assert.equal(borderMap(rim.map((v, k) => (k < 9 ? v : 0)), () => 0, 64, 64).coast, false, '邊上只有一小段水（河、池塘）：不算');
  const m = waterMask(mesh, n, 64, 64, 16); assert.deepEqual([m[5 * 16 + 15], m[5 * 16 + 12], m[5 * 16 + 3], m[5 * 16]], [255, 255, 0, 0], '右邊的邊補成海、左邊沒有'); assert.equal(waterMask([], 0, 64, 64).some(Boolean), false);
  const kept = {}, store = { getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } }; assert.deepEqual(['', '?sky=old', '', '?sky=what', '?sky=new', ''].map(q => skyChoice(q, store)), ['new', 'old', 'old', 'old', 'new', 'new'], '預設新的；?sky=old 記在這支裝置上，?sky=new 回來'); assert.equal(skyChoice('?sky=old', { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }), 'old');
  const { vs, fs } = injectGround(groundVs, groundFs), base = { px: [200, 180, 90, 255], tile: [255, 255, 255, 255], uv: [0.75, 0.5] }, [got] = await inChrome(groundPoint, { list: [{ vs, fs }], cases: [{ ...base, d: 10, air: 1, edge: [400, 400] }, { ...base, d: 60, air: 1, edge: [400, 400] }, { ...base, d: 60, air: 1 }, { ...base, d: 60, edge: [400, 400] }] }); // 這一點在世界座標 (0, 0)＝圖角
  assert.deepEqual(got[0].slice(0, 3), [200, 180, 90], '走到邊上：腳下的地照舊'); assert.ok(got[1].every((v, j) => Math.abs(v - [51, 102, 204, 255][j]) <= 1), `遠遠看圖邊的地：霧色 ${got[1]}`); assert.deepEqual(got[2], got[3], '?sky=old 與一般俯視：照原本的'); assert.notDeepEqual(got[1], got[2]);
});
// ---- 自己的水（河湖池）鋪到地圖邊：圖裡那一片的最後幾格慢慢換成天空接著畫的同一片水，看不出一條直邊 ----
async function rimRun({ src, code: [vs, fs], size, box, body, level = 0, sheet = null, fog, air, look, cam, U, F, tick, on, wave = 128 }) { // 先畫天空（圖外的水）、再把圖裡的水畫上去，各讀中間那一行（由上往下）。wave：波紋圖（128＝平的）
  const W = 120, H = 260, mod = await import(`data:text/javascript;base64,${btoa(unescape(encodeURIComponent(src)))}`), cv = document.createElement('canvas'); cv.width = W; cv.height = H; const gl = cv.getContext('webgl2');
  const column = () => { const a = new Uint8Array(4 * H); gl.readPixels(60, 0, 1, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return Array.from({ length: H }, (_, y) => [...a.subarray((H - 1 - y) * 4, (H - 1 - y) * 4 + 3)]); };
  const { edge, ...rest } = mod.borderMap(new Uint8Array(4096).fill(255), () => 0, ...size), mask = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, mask); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 64, 64, 0, gl.RG, gl.UNSIGNED_BYTE, edge); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  mod.setAir(on); mod.setSkyLook(look); mod.setSkyAir(air); mod.setFarMap({ mapped: true, width: size[0], height: size[1], level: -level, ...rest, mask, box, sheet: () => sheet }); mod.farOwn(body, 22); gl.activeTexture(gl.TEXTURE0 + 22); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 4, 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, Uint8Array.from({ length: 64 }, (_, i) => 128 + 90 * Math.sin((i >> 2) % 4 * Math.PI / 2 + (i >> 4) * Math.PI / 2))); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture()); gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([wave, wave, wave, wave])); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.activeTexture(gl.TEXTURE0); gl.viewport(0, 0, W, H); mod.createSky({ small: () => false, load: () => new Promise(() => {}) }).draw(gl, cam.mv, cam.proj, tick, [0.5, 0.6, 0.7], fog);
  const out = { sky: column() }, p = gl.createProgram(); for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const loc = n => gl.getUniformLocation(p, n), at = []; for (let z = box[1]; z < box[3]; z += 2) for (let x = box[0]; x < box[2]; x += 2) at.push(x, z, x + 2, z, x + 2, z + 2, x + 2, z + 2, x, z + 2, x, z);
  gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray()); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(at), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.vertexAttrib4f(2, 0, 0, 0, 120); gl.vertexAttrib1f(5, 3); // 離岸 30 格、深 3 格
  for (const n of ['uWave', 'uCau']) gl.uniform1i(loc(n), 1); gl.uniform1i(loc('uGust'), 22); gl.uniform4fv(loc('U'), U); gl.uniform4fv(loc('uF'), F); const rim = mod.farRim(); if (rim) { mod.farUniforms(gl, loc, fog); gl.uniform4f(loc('uRim'), ...rim); }
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.disable(gl.DEPTH_TEST); gl.drawArrays(gl.TRIANGLES, 0, at.length / 2); out.all = column(); out.rim = rim; out.error = gl.getError(); return out;
}
// high 眼睛離水面幾格、far 那條邊離眼睛幾格、keep 離眼睛幾格以內逐點不變
async function rimRules(src, code = freshCode(KINDS.lake, 0), { high = 20, far = 88, keep = 62 } = {}) {
  const cam = skyCam(0, 0), fog = { use: true, exist: true, near: 30, far: 190, color: [0.2, 0.4, 0.8] }, size = [200, 112 + far], box = [60, 4, 190, 100 + far], level = 20 - high, U = new Float32Array(COUNT * 4), sent = {}, mul = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + i % 4] * b[(i >> 2) * 4 + k], 0));
  for (const [name, v] of Object.entries({ uVP: mul(cam.proj, cam.mv), uEye: [100, 20, 100, 2 / cam.proj[5] / 260], uTk: [0, 0, 0, fog.near], uTl: [0, 0, 0, 1 / (fog.far - fog.near)], uAir: [...fog.color, 0], uFx: [0, 1, 90, 0], uPx: [0, 0, 0, 1], uSunD: [0, 1, 0, 1], uLevel: [level, 0, 0, 0] })) U.set(v, AT[name]);
  const pool = createFresh({ gl: new Proxy({}, { get: (_, k) => (k === 'uniform4fv' ? (at, v) => { sent[at] = Array.from(v); } : () => null) }), glState: { on: {} }, aside() {} }), m = { at: { look: KINDS.lake, level }, wind: 0, rain: 0, seas: {} }; m.still = pool.keep(m, { fresh: new Int16Array(12), size, drift: [1, 0], turn: 0, level }); pool.frame(m, U, 1, fog); pool.paint(m, { p: {}, u: { U: 'U', uF: 'uF' } }, U, true, () => {}, () => {}); // 參數照遊戲自己填的
  const shot = (o = {}) => inChrome(rimRun, { src, code, size, box, level, body: m.still.beyond, fog, air: { rgb: fog.color, top: 0.12 }, look: lookWith({ sun: sunAt(40) }), cam, U: sent.U, F: sent.uF, tick: T, on: true, ...o }), [on, off] = [await shot(), await shot({ code: [swapOnce(code[0], 'float k = rim(p, D / V.y);', 'float k = 0.0;'), code[1]] })], gap = (a, b) => Math.max(...a.map((v, j) => Math.abs(v - b[j])));
  const rough = await shot({ wave: 150 }); assert.ok(gap(rough.all[Math.ceil(129.5 + high / far * 130 / Math.tan(0.45))], on.all[Math.ceil(129.5 + high / far * 130 / Math.tan(0.45))]) > 4, '最靠圖邊那一列還看得到波紋');
  const row = d => Math.ceil(129.5 + high / d * 130 / Math.tan(0.45)), edge = row(far), inner = row(keep); // 畫面上從哪一列開始是圖裡的水；從哪一列開始不准動
  assert.deepEqual([on.error, off.error, on.rim], [0, 0, [-1e6, 4, 190, 100 + far]], '畫得出來；只有離地圖邊 16 格內的那幾邊要接');
  assert.deepEqual(on.all.slice(0, edge), on.sky.slice(0, edge), '圖外那一片沒有動到'); assert.ok(gap(off.sky[edge - 1], off.all[edge]) > 60, '不接的話：一條直邊'); assert.ok(gap(on.sky[edge - 1], on.all[edge]) <= 3, `接起來了：${on.sky[edge - 1]}／${on.all[edge]}`);
  for (let y = edge + 1; y <= inner; y++) assert.ok(gap(on.all[y], on.all[y - 1]) <= 14, `一路漸變，沒有第二條線：第 ${y} 列 ${on.all[y - 1]}／${on.all[y]}`); assert.ok(inner < 250); assert.deepEqual(on.all.slice(inner), off.all.slice(inner), `離眼睛 ${keep} 格以內逐點不變`);
  const sea = { body: null, sheet: { texture: null, opacity: 1, wave: [0, 0, 0] } }, flat = SKY_SRC.replace(/ if \(uFarSea\.z > 2\.5\) w = g8lOwn\(.*?, w\);/, ''); assert.notEqual(flat, SKY_SRC); assert.deepEqual((await shot(sea)).sky, (await shot({ ...sea, src: flat })).sky, '海（新海面）的圖外照舊');
}
void test('自己的水鋪到地圖邊：最後一格和天空接著畫的水同色，一路漸變；遠的那條邊只動最後 26 格，站在圖邊附近腳前的水不動（附變異）', { timeout: 600000 }, async () => {
  const [vs, fs] = freshCode(KINDS.lake, 0), near = { high: 4, far: 20, keep: 10 }; await rimRules(SKY_SRC); await rimRules(SKY_SRC, [vs, fs], near);
  assert.deepEqual(await survivors([['圖外看得多斜都一樣亮', 'uFar.z / length(vec3(p - uFar.xy, uFar.z)), w)', '1.0, w)'], ['圖外照舊一種顏色', 'if (uFarSea.z > 2.5) w = g8lOwn(uFarBody, uFar.z / length(vec3(p - uFar.xy, uFar.z)), w)', 'if (uFarSea.z > 2.5) w = uFarBody'], ['圖外沒有風斑', 'uFar.z)), w)', 'uFar.z)), vec3(0.5))'], ['每一邊都當成圖邊', '(v < 16 ? v : -1e6)', 'v'], ['海也跟著改', 'if (uFarSea.z > 2.5) w', 'if (uFarSea.z > 1.5) w'], ['海也去讀圖', 'if (uFarSea.z != 2.0) w', 'if (true) w']], (from, to) => rimRules(swapOnce(SKY_SRC, from, to))), [], '天空那一半：變異全被抓到');
  assert.deepEqual(await survivors([['圖裡少一層霧', 'c = mix(c, uFarFog.rgb, uFarFog.a * smoothstep(uFarMap.z, uFarMap.w, depth)); return', 'return'], ['圖裡的風斑沒跟著漂', 'p * uFarGust.x + uFarGust.y', 'p * uFarGust.x'], ['一下子就換', 'clamp(0.16 * far, 4.0, 23.0)', '3.0'], ['淡到圖中間去', 'clamp(0.16 * far, 4.0, 23.0)', '37.0']], (from, to) => rimRules(SKY_SRC, [swapOnce(vs, from, to), fs])), [], '水那一半：變異全被抓到');
  assert.deepEqual(await survivors([['圖邊那一帶一片平', ' * (1.0 + vW.y * tip)', '']], (from, to) => rimRules(SKY_SRC, [vs, swapOnce(fs, from, to)])), [], '水那一半的上色：變異被抓到');
  assert.deepEqual(await survivors([['站在圖邊附近，腳前的清水也被蓋掉', 'clamp(0.16 * far, 4.0, 23.0)', '23.0']], (from, to) => rimRules(SKY_SRC, [swapOnce(vs, from, to), fs], near)), [], '近的那條邊：變異被抓到');
});
