// G8L-211 氣象四、五共用：海霧（odin-gfx-seafog.mjs）與火山灰（odin-gfx-ash.mjs）都要的小工具——事件進度、循環時鐘、雜訊表、編譯、畫完還原狀態。
// 不向顯示卡問任何事（getParameter、isEnabled 在 iPhone Safari 每問一次都要停下來等）：畫之前的狀態一律讀 glState（odin-gfx.mjs trackGlState，必填）。
export const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
export const LOOP = 600; // 秒：所有循環動作的共同週期（每種速度都是這段時間裡的整數圈，繞回來接得上）
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, fract = x => x - Math.floor(x);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const loopTime = now => fract(now / 1000 / LOOP) * LOOP;
export const turns = (now, perSecond) => fract(now / 1000 / LOOP * Math.round(perSecond * LOOP)); // 0～1，LOOP 秒剛好整數圈；雙精度取餘數，開多久都不抖
// 事件進度 0～1；還沒開始、已經結束、時間不對＝null。
export function progressOf(event, now) {
  const u = (now - event?.start) / (event?.end - event?.start);
  return u >= 0 && u < 1 ? u : null;
}
// odin-gfx.mjs 的 LEVEL（1 全開～4 全部原廠）→ 第幾檔；效能模式至少第三檔；其他值＝不畫（-1）。
export const tierOf = (level, performanceMode) => (level >= 1 && level <= 4 ? Math.max(Math.floor(level) - 1, performanceMode ? 2 : 0) : -1);
// modelView → 眼睛位置（高度往上為正）。Legacy 的 modelView 是純旋轉＋平移。
export const eyeOf = v => [0, 1, 2].map(i => -(v[i * 4] * v[12] + v[i * 4 + 1] * v[13] + v[i * 4 + 2] * v[14]) * (i === 1 ? -1 : 1));
export const unit2 = v => { const x = v?.[0] ?? 1, z = v?.[1] ?? 0, n = Math.hypot(x, z) || 1; return [x / n, z / n]; };
export const LIGHT = Object.freeze({ dir: Object.freeze([-0.55, 0.62, 0.42]), sun: Object.freeze([0.95, 0.88, 0.74]), sky: Object.freeze([0.5, 0.55, 0.62]) });
// 盒子（[x0, x1, 低, 高, z0, z1]，高度往上為正）整個在畫面外＝true：八個角都在同一個裁切面外側才算，寧可多畫不可漏畫。
export function outOfSight(box, v, p) {
  const out = [0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) {
    const x = box[i & 1], y = -box[2 + ((i >> 1) & 1)], z = box[4 + (i >> 2)], e = [0, 1, 2].map(k => v[k] * x + v[4 + k] * y + v[8 + k] * z + v[12 + k]), w = -e[2], X = p[0] * e[0] + p[8] * e[2], Y = p[5] * e[1] + p[9] * e[2];
    [w <= 0, X < -w, X > w, Y < -w, Y > w].forEach((t, k) => { out[k] += t; });
  }
  return out.includes(8);
}

// ---- 雜訊表：R 主要形狀、G／B 它的斜率（打光用）、A 另一層。四邊接得起來。開事件時算一次，不下載。
const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function value(x, y, f, s) { // 平滑的值雜訊，一張圖裡 f 格
  const X = x * f, Y = y * f, i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b), at = (p, q) => hash((i + p) % f, (j + q) % f, s);
  return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v);
}
export function puff(x, y, f, s, soft = 0) { // 一球一球：soft 0＝球和球之間是細縫（花椰菜），越大越糊在一起（霧）
  const X = x * f, Y = y * f, i = Math.floor(X), j = Math.floor(Y); let d = 9, sum = 0;
  for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) { const a = (i + p + f) % f, b = (j + q + f) % f, dx = i + p + hash(a, b, s) - X, dy = j + q + hash(a, b, s + 1) - Y, r = dx * dx + dy * dy; d = Math.min(d, r); if (soft) sum += Math.exp(-r / soft); }
  return soft ? soft * Math.log(sum + 1e-9) : 1 - Math.min(1, d);
}
export function bakeTable(n, shape, other, slope) {
  const R = new Float32Array(n * n), A = new Float32Array(n * n), out = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) { const x = (k % n) / n, y = Math.floor(k / n) / n; R[k] = shape(x, y); A[k] = other(x, y); }
  for (const a of [R, A]) { let lo = Infinity, hi = -Infinity; for (const x of a) { lo = Math.min(lo, x); hi = Math.max(hi, x); } for (let k = 0; k < a.length; k++) a[k] = (a[k] - lo) / (hi - lo); }
  const at = (x, y) => R[((y + n) % n) * n + (x + n) % n];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const k = y * n + x; out.set([R[k] * 255, clamp(0.5 + (at(x + 1, y) - at(x - 1, y)) * slope) * 255, clamp(0.5 + (at(x, y + 1) - at(x, y - 1)) * slope) * 255, A[k] * 255], k * 4); }
  return out;
}

export const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2D;'].join(NL);
// 深度貼圖 → 離鏡頭幾格；沒有深度＝很遠。uDp：(1/畫布寬, 1/畫布高, 有沒有深度)、uPz：投影的 [10]、[14]
export const DEPTH_GLSL = [
  'uniform sampler2D uN; uniform sampler2D uD; uniform vec3 uDp; uniform vec2 uPz;',
  'float scene() { if (uDp.z < 0.5) return 1e4; float z = textureLod(uD, gl_FragCoord.xy * uDp.xy, 0.0).r; return z >= 1.0 ? 1e4 : uPz.y / (z * 2.0 - 1.0 + uPz.x); }',
].join(NL);

// 貼圖單元 12、13：同 #1105 的漏斗與沙塵牆（一次只開一種大型現象）。
const UNIT = [12, 13];
export function kit(gl, glState, WebGL) {
  if (!glState) throw new Error('weather kit: glState (trackGlState) is required');
  const loc = new Map();
  const at = (p, name) => { let m = loc.get(p); if (!m) loc.set(p, m = new Map()); if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name)); return m.get(name); };
  const flip = (cap, on) => (on ? gl.enable(cap) : gl.disable(cap));
  return {
    at,
    build(vs, fs) {
      if (WebGL?.createShaderProgram) return WebGL.createShaderProgram.call(WebGL, gl, vs, fs);
      const p = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader'); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
      return p;
    },
    texture(n, data) {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, data); gl.generateMipmap(gl.TEXTURE_2D);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    },
    save: () => ({ caps: [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => [c, glState.on[c]]), func: [...glState.blend], program: glState.program, mask: glState.depthMask, vao: glState.vao ?? null, unit: glState.unit, tex: UNIT.map(i => glState.tex2d.get(gl.TEXTURE0 + i) ?? null) }),
    restore(s) {
      UNIT.forEach((i, k) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, s.tex[k]); }); gl.activeTexture(s.unit);
      gl.bindVertexArray(s.vao); gl.blendFuncSeparate(...s.func); gl.useProgram(s.program); gl.depthMask(s.mask); for (const [cap, on] of s.caps) flip(cap, on);
    },
    begin(vao, noise, depth) { // 預乘透明度；畫布的 alpha 不動（同 odin-gfx-weather）；一律不寫深度
      gl.bindVertexArray(vao); gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      [noise, depth?.tex ?? noise].forEach((t, k) => { gl.activeTexture(gl.TEXTURE0 + UNIT[k]); gl.bindTexture(gl.TEXTURE_2D, t); });
    },
    // 每支程式都要的：鏡頭、時鐘、光、深度。light：{ dir 朝太陽（高度往上為正）, sun, sky }；depth：{ tex, width, height }（畫布大小）
    common(p, { view, proj, eye, now, light, depth }) {
      const U = n => at(p, n), L = light ?? LIGHT, D = L.dir ?? LIGHT.dir, n = Math.hypot(...D) || 1;
      gl.useProgram(p); gl.uniformMatrix4fv(U('uMV'), false, view); gl.uniformMatrix4fv(U('uP'), false, proj); gl.uniform3f(U('uE'), ...eye); gl.uniform1f(U('uT'), loopTime(now));
      gl.uniform1i(U('uN'), UNIT[0]); gl.uniform1i(U('uD'), UNIT[1]); gl.uniform3f(U('uDp'), 1 / (depth?.width || 1), 1 / (depth?.height || 1), depth?.tex ? 1 : 0); gl.uniform2f(U('uPz'), proj[10], proj[14]);
      gl.uniform3f(U('uL'), D[0] / n, D[1] / n, D[2] / n); gl.uniform3f(U('uSun'), ...(L.sun ?? LIGHT.sun)); gl.uniform3f(U('uSky'), ...(L.sky ?? LIGHT.sky));
    },
  };
}
