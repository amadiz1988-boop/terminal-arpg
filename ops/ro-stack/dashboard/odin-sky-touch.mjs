// G8L-211 天象互動共用的小工具：日蝕、流星雨、血月、彩虹四支互動模組都用這一份（odin-eclipse-touch、odin-meteor-touch、odin-bloodmoon-touch、odin-rainbow-touch）。
// 只做畫面：不推人、不請求、沒有計時器；時間全部由呼叫端給（事件資料的 phases 與伺服器時刻），所以每位玩家算出同一刻。
// 世界座標照 Legacy：往上＝-y，一格＝1。地高 height(x, z) 往上為正。
import { hash32 } from './odin-gfx-sky.mjs';
import { buildLater } from './odin-gfx-touch.mjs';

export const MAX_PEOPLE = 24; // 和雨雪碰人的名單同一個上限（odin-gfx-touch-glsl.mjs MAX）；名單由呼叫端從那裡拿
export const FLASH_GAP = 3000; // 強閃光至少隔幾毫秒
const RAD = Math.PI / 180;
export const clamp01 = x => Math.min(1, Math.max(0, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const unit = (...p) => hash32('skytouch', ...p) / 4294967296; // 0～1，同一組參數每支手機一樣
export const unitOf = v => { const n = Math.hypot(...v) || 1; return v.map(x => x / n); };
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const skyDir = (elev, az) => [Math.sin(az * RAD) * Math.cos(elev * RAD), -Math.sin(elev * RAD), Math.cos(az * RAD) * Math.cos(elev * RAD)]; // 仰角、方位（度；北＝0、東＝90），同 odin-gfx-sky.mjs sunVector
export const facing = m => unitOf([-m[2], -m[6], -m[10]]); // 鏡頭朝哪裡
export const angleTo = (a, b) => Math.acos(Math.min(1, Math.max(-1, dot(unitOf(a), unitOf(b))))) / RAD; // 度
export const lineAt = (ms, points) => { // 折線：[[時刻, 值], …]
  if (ms <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) if (ms < points[i][0]) { const [a, u] = points[i - 1], [b, v] = points[i]; return mix(u, v, (ms - a) / (b - a)); }
  return points.at(-1)[1];
};
export const project = (view, proj, d) => { // 一個方向落在畫面哪裡（-1～1）；在鏡頭後面＝null
  const v = [0, 1, 2].map(i => view[i] * d[0] + view[4 + i] * d[1] + view[8 + i] * d[2]); if (v[2] > -0.05) return null;
  return [(proj[0] * v[0] + proj[8] * v[2]) / -v[2], (proj[5] * v[1] + proj[9] * v[2]) / -v[2]];
};
export const lampAt = (lamps, x, z) => { let k = 0; for (const [lx, lz, r] of lamps ?? []) k = Math.max(k, 1 - Math.hypot(x - lx, z - lz) / r); return clamp01(k); }; // 離燈多近：燈下 1、照不到 0

// 眼睛適應黑暗：看對地方、離開燈光 need 秒慢慢到 1；走到燈旁很快退掉，只是低頭或走動就慢慢退
export function createEye({ need, lose = 1.5, drift = 6 }) {
  let v = 0;
  return { get value() { return v; }, clear() { v = 0; }, step(dt, ok, lamp) { v = clamp01(v + (lamp > 0.15 ? -dt / lose * Math.min(1, lamp * 2) : ok ? dt / need : -dt / drift)); return v; } };
}
// 街上的人對同一件事的反應：同一刻開始、每人慢零點幾秒（照編號算，每支手機一樣）。回 (last, now] 之間輪到誰
export function reactions(people, key, at, spread, last, now, kind) {
  const out = []; if (!(now >= at && last < at + spread)) return out;
  for (const p of people.slice(0, MAX_PEOPLE)) { const t = at + unit(key, p.id) * spread; if (t > last && t <= now) out.push({ id: p.id, kind }); }
  return out;
}
// 每格的時間差：倒退、跳很遠（背景回來、換圖）都當作沒有上一格，舊的反應不補
export function createTick() { let last = null; return { step(ms) { const gap = last === null ? 0 : ms - last, ok = gap >= 0 && gap < 2000, from = ok && last !== null ? last : ms; last = ms; return { from, dt: ok ? Math.min(0.25, gap / 1000) : 0 }; }, clear() { last = null; } }; }

// ---- 畫 ----
const HEAD = '#version 300 es\nprecision highp float;\n';
export const HASH_GLSL = 'float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }\nfloat noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }\n';
// kit：{ gl, glState, WebGL }（同漏斗、沙牆；glState＝odin-gfx.mjs trackGlState）。warm()：事件進行中每格叫一次，提早編好（沒有平行編譯的瀏覽器要先等 20 秒，等到要畫才編，一閃就過的火流星會整顆畫不出來）；還沒編好＝這一格不畫
export function createPainter({ gl, glState, WebGL }, vertex, fragment, uniforms) {
  let made = null, vao = null, loc = null, draws = 0; const warm = () => (made ??= buildLater(gl, WebGL, HEAD + vertex, HEAD + fragment)).ready();
  return { warm,
    get draws() { return draws; }, get busy() { return made !== null && !made.ready(); }, // busy：送出去編了、還沒好
    // blend：[顏色來源, 顏色目的]；depth：要不要被地形和人擋住。畫完全部還原
    draw(blend, depth, fill) {
      if (!warm()) return 0;
      vao ??= gl.createVertexArray(); loc ??= Object.fromEntries(uniforms.map(n => [n, gl.getUniformLocation(made.prog, n)]));
      const blending = glState.on[gl.BLEND], testing = glState.on[gl.DEPTH_TEST], cull = glState.on[gl.CULL_FACE], func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.useProgram(made.prog); gl.bindVertexArray(vao); gl.enable(gl.BLEND); gl.blendFuncSeparate(blend[0], blend[1], gl.ZERO, gl.ONE); gl.depthMask(false); if (depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST); if (cull) gl.disable(gl.CULL_FACE);
      fill(loc); draws++;
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (testing) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST); if (!blending) gl.disable(gl.BLEND); if (cull) gl.enable(gl.CULL_FACE);
      return 1;
    },
    free() { if (made?.prog) gl.deleteProgram(made.prog); if (vao) gl.deleteVertexArray(vao); made = vao = loc = null; }, lost() { made = vao = loc = null; },
  };
}
// 貼著地面的幾塊圓：list 每塊 [x, z, 半徑, 種類]；種類也可以是 (x, z) → 數字，每個頂點各問一次。高低照 height 取一次，名單沒變就不重算、不重送
const SIDE = 8, FLOATS = 7;
export function patchMesh(list, height, lift = 0.05) {
  const out = new Float32Array(list.length * SIDE * SIDE * 6 * FLOATS); let n = 0;
  for (const [x, z, r, kind = 0] of list) {
    const at = (i, j) => { const u = i / SIDE * 2 - 1, v = j / SIDE * 2 - 1, X = x + u * r, Z = z + v * r; return [X, -(height(X, Z) + lift), Z, u, v, r, kind]; };
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]) { const v = at(i + a, j + b); if (typeof kind === 'function') v[6] = kind(v[0], v[2]); out.set(v, n); n += FLOATS; }
  }
  return out;
}
export const PATCH_VS = 'layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aIn; uniform mat4 uView, uProj; out vec3 vPos; out vec4 vIn;\nvoid main() { vPos = aPos; vIn = aIn; gl_Position = uProj * uView * vec4(aPos, 1.0); }'; // vIn：塊裡的位置（-1～1）、半徑、種類
export function createPatches(kit, height, fragment, uniforms) {
  const { gl } = kit, paint = createPainter(kit, PATCH_VS, fragment, ['uView', 'uProj', ...uniforms]); let buffer = null, key = null, count = 0;
  return { warm: () => paint.warm(),
    get draws() { return paint.draws; }, get busy() { return paint.busy; },
    draw(list, view, proj, blend, fill) {
      if (!list.length) return 0;
      return paint.draw(blend, true, loc => {
        const k = list.map(p => p.join(',')).join('|'); // 頂點格式記在 painter 自己那個 VAO 上，只在重送時設
        if (k !== key || !buffer) { const was = kit.glState.buffer, data = patchMesh(list, height); buffer ??= gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
          gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, FLOATS * 4, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, FLOATS * 4, 12); gl.bindBuffer(gl.ARRAY_BUFFER, was); key = k; count = data.length / FLOATS; }
        gl.uniformMatrix4fv(loc.uView, false, view); gl.uniformMatrix4fv(loc.uProj, false, proj); fill(loc); gl.drawArrays(gl.TRIANGLES, 0, count);
      });
    },
    free() { paint.free(); if (buffer) gl.deleteBuffer(buffer); buffer = key = null; }, lost() { paint.lost(); buffer = key = null; },
  };
}
// 眼睛適應後才浮出來的星星；milky＝加一條銀河。全部由顯示卡從編號算出來，沒有貼圖、沒有頂點資料。被地形和房子擋住
const STAR_VS = `uniform mat4 uView, uProj; uniform vec4 uSky; uniform vec2 uTurn; uniform vec3 uMoon; out vec3 vTint; out float vSoft; // uSky：銀河多亮、星星多亮、畫面高（像素）、霧團幾顆
${HASH_GLSL}
const vec3 POLE = vec3(-0.53, -0.76, -0.40); // 銀河那一圈的軸：從左邊地平線斜斜升到右上
vec3 band(float a, float off) { vec3 p = normalize(POLE), u = normalize(cross(p, vec3(0, 1, 0))), v = cross(p, u); return normalize(u * cos(a) + v * sin(a) + p * off); }
void main() {
  float id = float(gl_VertexID); vec2 s = vec2(id, id * 0.37 + 11.0); float a = h21(s) * 6.2832, b = h21(s + 3.1), c = h21(s + 7.7), e = h21(s + 13.3); bool fog = id < uSky.w; vec3 d;
  float off = (b + h21(s + 21.0) + h21(s + 27.0) - 1.5);
  if (fog) d = band((id + b) / uSky.w * 6.2832, off * 0.13); else if (c < 0.45 && uSky.w > 0.0) d = band(a, off * 0.26); else { float y = b; d = vec3(sin(a) * sqrt(1.0 - y * y), -y, cos(a) * sqrt(1.0 - y * y)); }
  d = vec3(d.x * uTurn.x + d.z * uTurn.y, d.y, d.z * uTurn.x - d.x * uTurn.y); // 轉到觀賞的方位
  float low = smoothstep(0.02, 0.22, -d.y) * (fog ? 1.0 : 1.0 - smoothstep(0.9990, 0.9994, dot(d, uMoon))), // 月亮後面的星星看不到
     mag = e * e * e, k = fog ? uSky.x * 0.050 * (0.5 + e) : (d.y > 0.0 ? 0.0 : 1.0) * uSky.y * (0.22 + 0.78 * mag) * (c < 0.45 && uSky.w > 0.0 ? uSky.x : 1.0);
  vTint = (fog ? mix(vec3(0.62, 0.66, 0.86), vec3(0.92, 0.78, 0.66), c) : mix(vec3(0.78, 0.86, 1.0), vec3(1.0, 0.88, 0.74), c)) * k * low; vSoft = fog ? 1.0 : 0.0;
  vec4 p = uProj * vec4(mat3(uView) * d, 1.0); gl_Position = k * low > 0.003 ? vec4(p.xy, p.w * 0.99999, p.w) : vec4(2, 2, 2, 1); gl_PointSize = fog ? uSky.z * (0.09 + 0.08 * e) : uSky.z / 844.0 * (1.5 + 2.2 * mag);
}`;
const STAR_FS = 'in vec3 vTint; in float vSoft; out vec4 color;\nvoid main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; float k = vSoft > 0.5 ? (1.0 - r * r) * (1.0 - r * r) : 1.0 - smoothstep(0.35, 1.0, r); color = vec4(vTint * k, 1.0); }';
export const STARS = Object.freeze({ fog: 200, stars: 3000, plain: 1500 });
export function createStars(kit) {
  const { gl } = kit, paint = createPainter(kit, STAR_VS, STAR_FS, ['uView', 'uProj', 'uSky', 'uTurn', 'uMoon']);
  return { warm: () => paint.warm(), get draws() { return paint.draws; }, get busy() { return paint.busy; }, free: () => paint.free(), lost: () => paint.lost(),
    draw(view, proj, stars, milky = 0, share = 1, turn = 0, moon = null) { // turn：銀河朝哪個方位（度）；moon：月亮方向
       if (!(stars > 0.004 || milky > 0.004) || facingUp(view, proj) <= 0) return 0; const fog = milky > 0.004 ? STARS.fog : 0;
      return paint.draw([gl.ONE, gl.ONE], true, loc => { gl.uniformMatrix4fv(loc.uView, false, view); gl.uniformMatrix4fv(loc.uProj, false, proj); gl.uniform3f(loc.uMoon, ...(moon ? unitOf(moon) : [0, 0, 0])); gl.uniform2f(loc.uTurn, Math.cos(turn * RAD), Math.sin(turn * RAD)); gl.uniform4f(loc.uSky, milky, stars, gl.drawingBufferHeight, fog); gl.drawArrays(gl.POINTS, 0, Math.round(fog + (fog ? STARS.stars : STARS.plain) * share)); }); } };
}
// 畫面最上緣看到的仰角的正弦：≤0＝整個畫面沒有天空，天上的東西都不用畫
export function facingUp(m, p) { let best = -1; for (const x of [-1, 1]) { const v = [(x + p[8]) / p[0], (1 + p[9]) / p[5], -1], d = [0, 1, 2].map(r => m[r * 4] * v[0] + m[r * 4 + 1] * v[1] + m[r * 4 + 2] * v[2]); best = Math.max(best, -unitOf(d)[1]); } return best; }
