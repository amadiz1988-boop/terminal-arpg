// G8L-211 觀賞點的火山（yuno_fild03，火口 (42,369)）：平常就看得到山和火口一縷白煙。原圖火口那一側是空的懸崖外，山是補上去的。
// 同名的狩獵圖不畫。山在地面剛畫完時畫、寫深度，樹和角色自然擋得住它；煙不寫深度，要等天空畫完再畫（MapRenderer.js:374，天空填在沒寫深度的地方，先畫會被它蓋掉）。看不到、不在觀賞點＝一筆都沒有，也不下載。
// 形狀和著色與火山爆發那一包同一份（25 格＝1，火口正下方為原點，前＝從 stand 看過去）；原廠沒有這座山可照。
import { trackGlState } from './odin-gfx.mjs';
import { farView } from './odin-sky.mjs';
const NL = JSON.parse('"\\n"'); // 折行見 odin-sky.mjs
export const VOLCANO = Object.freeze({ map: 'yuno_fild03', crater: Object.freeze([42.5, 369.5]), stand: Object.freeze([77.5, 245.5]), unit: 25, base: 55, mm: 1.45, rings: 44, segs: 112, r0: 0.02, r1: 5.2, power: 1.6, turn: 100 / 0.13, retry: 60000 }); // mm：山高幾單位；turn：煙幾秒一輪（接得起來）；retry：抓不到多久後再試（毫秒）
export const VOLCANO_FILES = Object.freeze(['/ro/client/gfx-bake/volcano/hill.bin?v=b7c071619a62', '/ro/client/gfx-bake/volcano/shade.webp?v=6b05539e1ded']); // 不進 Git，照 gfx-bake 放部署機；v＝sha256 前 12 碼
const V = VOLCANO, clamp = x => Math.min(1, Math.max(0, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const SPAN = Math.hypot(V.crater[0] - V.stand[0], V.crater[1] - V.stand[1]), FX = (V.crater[0] - V.stand[0]) / SPAN, FZ = (V.crater[1] - V.stand[1]) / SPAN, side = (x, z) => [x * FZ - z * FX, x * FX + z * FZ]; // 世界的水平方向 → 右、前

export function hillMesh(buffer) { // 高度（極座標）→ 頂點與三角形
  const { rings, segs, r0, r1, power } = V, h = new Int16Array(buffer, 0, rings * segs), xyz = new Float32Array(rings * segs * 3), tri = new Uint16Array((rings - 1) * segs * 6); let k = 0;
  for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) {
    const r = r0 + (r1 - r0) * (i / (rings - 1)) ** power, a = j / segs * 2 * Math.PI, v = i * segs + j; xyz.set([r * Math.cos(a), h[v] / 8192, r * Math.sin(a)], v * 3);
    if (i < rings - 1) { const w = i * segs + (j + 1) % segs; tri.set([v, w, v + segs, w, w + segs, v + segs], k); k += 6; }
  }
  return { xyz, tri };
}
// 原廠的 modelView、投影 → 模組座標直接到螢幕、鏡頭的右上前（乘好視角）與眼睛
export function lensOf(view, proj) {
  const U = V.unit, M = [FZ * U, 0, -FX * U, 0, 0, -U, 0, 0, FX * U, 0, FZ * U, 0, V.crater[0], -V.base, V.crater[1], 1], mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const row = (i, s) => { const [r, f] = side(view[i], view[8 + i]); return [r * s, -view[4 + i] * s, f * s]; }, eye = i => -dot([view[i * 4], view[i * 4 + 1], view[i * 4 + 2]], [view[12], view[13], view[14]]), [ex, ez] = side(eye(0) - V.crater[0], eye(2) - V.crater[1]);
  return { M: mul(proj, mul(view, M)), X: row(0, 1 / proj[0]), Y: row(1, 1 / proj[5]), Z: row(2, -1), E: [ex / U, (-eye(1) - V.base) / U, ez / U] };
}
// 一個盒子（模組座標）在螢幕上的範圍 [左, 下, 右, 上]（-1～1）；看不到＝null。有一角在鏡頭後面＝整個畫面（寧可多畫）
export function boxOn(M, [x0, x1, y0, y1, z0, z1]) {
  let b = [1, 1, -1, -1], front = 0; const out = [0, 0, 0, 0, 0]; // out：八個角都在同一個裁切面外＝看不到
  for (let i = 0; i < 8; i++) { const p = [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0], at = r => M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r], w = at(3), X = at(0), Y = at(1); [w <= 0, X < -w, X > w, Y < -w, Y > w].forEach((t, k) => { out[k] += t; }); if (w < 0.1) continue; front++; const x = X / w, y = Y / w; b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; }
  if (out.includes(8) || !front) return null; if (front < 8) return [-1, -1, 1, 1]; b = [Math.max(b[0], -1), Math.max(b[1], -1), Math.min(b[2], 1), Math.min(b[3], 1)]; return b[2] > b[0] && b[3] > b[1] ? b : null;
}
const HILL_BOX = [-2.6, 2.6, -0.6, V.mm, -2.6, 2.6], STEAM_BOX = [-0.6 * V.mm, 3.2 * V.mm, 0.7 * V.mm, 2.7 * V.mm, 0, 0]; // 山腳更外圍埋在原本的地形底下，不算看得到
// 這一刻的光：地面亮幾成、煙的顏色。白天、黃昏、夜裡三組混（黃昏看太陽多低）
const GROUND = [[1, 1, 1], [0.62, 0.42, 0.33], [0.22, 0.27, 0.40]], STEAM = [[1, 1, 1], [0.92, 0.70, 0.60], [0.10, 0.12, 0.18]];
export function lightNow(env) { const n = clamp(env?.tod?.night ?? 0), low = env && !env.indoor ? (1 - smooth(4, 22, env.sun?.elev ?? 60)) * (1 - n) : 0, w = [1 - n - low, low, n], by = c => [0, 1, 2].map(i => w[0] * c[0][i] + w[1] * c[1][i] + w[2] * c[2][i]); return { ground: by(GROUND), steam: by(STEAM) }; }

const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2D;', 'vec3 film(vec3 c) { c *= 0.86; return pow(clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0), vec3(1.0 / 2.2)); }'].join(NL);
// 山的光影（受光、溝、火口缺口）離線烘成一張從正上方看的灰階圖（shade.webp，±3.2 單位）；霧和顏色跟著高低、遠近慢慢變，在頂點算就好
export const HILL_VS = [HEAD, 'layout(location = 0) in vec3 aP; uniform mat4 uM; uniform vec3 uE; out vec2 vU; out vec3 vK;',
  'void main() { vec3 p = aP; vU = p.xz / 6.4 + 0.5; vK = vec3(smoothstep(0.35, 1.3, p.y), smoothstep(1.05, 1.4, p.y), clamp(0.06 + 0.05 * length(p - uE) + 0.36 * (1.0 - smoothstep(-0.1, 0.95, p.y)), 0.0, 0.9)); gl_Position = uM * vec4(p, 1.0); }'].join(NL);
export const HILL_FS = [HEAD, 'in vec2 vU; in vec3 vK; out vec4 o; uniform sampler2D uS; uniform vec3 uGrd, uHaze;',
  'void main() { float s = texture(uS, vU).r; vec3 t = mix(mix(vec3(0.21, 0.15, 0.10), vec3(0.17, 0.125, 0.11), vK.x), vec3(0.19, 0.095, 0.07), 0.7 * vK.y); // 越靠火口越是深灰帶紅的火山渣',
  '  o = vec4(mix(film(t * (vec3(0.13, 0.16, 0.21) + vec3(1.35, 1.16, 0.94) * s * s) * uGrd), uHaze, vK.z), 1.0); }'].join(NL); // 遠處與山腳淡進天邊的顏色
export const STEAM_VS = [HEAD, 'uniform vec4 uB; uniform vec3 uX, uY, uZ; uniform float uDepth; out vec3 vR;',
  'void main() { vec2 q = mix(uB.xy, uB.zw, vec2(gl_VertexID & 1, gl_VertexID >> 1)); vR = uZ + uX * q.x + uY * q.y; gl_Position = vec4(q, uDepth, 1.0); }'].join(NL);
export const STEAM_FS = [HEAD, `in vec3 vR; out vec4 o; uniform sampler2D uN; uniform vec3 uE, uLit; uniform float uUp; const float MM = ${V.mm};`, 'float n1(vec2 p) { return texture(uN, p).r; }',
  // 貼在火口上、直立面向眼睛的一片：越高越寬越淡、被風帶歪；uUp 往上飄的進度（0～100 一輪）
  'void main() { vec2 f = normalize(-uE.xz); float far = dot(vR.xz, f); if (far <= 0.0) discard; vec3 at = uE + vR * (length(uE.xz) / far), h = vec3(dot(at.xz, vec2(f.y, -f.x)), at.y, 0.0) / MM - vec3(0.0, 0.8, 0.0); float y = h.y + 0.05, bend = 0.16 * y + 0.3 * y * y + 0.06 * sin(y * 4.0 - uUp * 5.4035) * y, x = (h.x - bend) / (0.12 + 0.3 * y + 0.1 * y * y);',
  '  if (y <= 0.0 || y >= 1.9 || abs(x) >= 2.0) discard; vec2 k = vec2(h.x - bend * 0.6, y * 0.8 - uUp); k += (vec2(n1(k * 0.3 + 0.1), n1(k * 0.3 + 0.6)) - 0.5) * 0.18; float so = smoothstep(0.1, 1.3, y), s[2];',
  '  for (int i = 0; i < 2; i++) { vec2 c = k + vec2(-0.05, 0.07) * float(i); s[i] = n1(c * 0.42) * 0.5 + n1(c * 0.95 + 0.3) * 0.3 + n1(c * 2.1 + 0.7) * mix(0.2, 0.08, so) + mix(0.0, 0.06, so); }',
  '  float a = 1.0 - pow(1.0 - smoothstep(0.16, mix(0.42, 0.95, so), s[0] + 0.34 - 0.62 * x * x - 0.1 * y) * (1.0 - smoothstep(0.5, 1.9, y)) * smoothstep(0.0, 0.07, y) * mix(0.95, 0.72, so), 1.7);',
  '  o = vec4(film(uLit * mix(vec3(0.42, 0.44, 0.48), vec3(0.97, 0.95, 0.92), clamp(0.55 + (s[0] - s[1]) * mix(3.6, 1.6, so) - 0.12 * x, 0.0, 1.0))) * a, a); }'].join(NL);
export function steamNoise(n = 256) { // 平鋪的雜訊（四邊接得起來）
  const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }, a = new Float32Array(n * n), out = new Uint8Array(n * n);
  for (let f = 4, amp = 1; f <= 64; f *= 2, amp /= 2) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const X = x * f / n, Y = y * f / n, i = Math.floor(X), j = Math.floor(Y), p = X - i, q = Y - j, u = p * p * (3 - 2 * p), v = q * q * (3 - 2 * q), at = (k, l) => hash((i + k) % f, (j + l) % f, f); a[y * n + x] += amp * ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v); }
  let m = 0, d = 0; for (const x of a) m += x / a.length; for (const x of a) d += (x - m) ** 2 / a.length; d = Math.sqrt(d); for (let i = 0; i < a.length; i++) out[i] = Math.round(clamp((a[i] - m) / d * 0.17 + 0.5) * 255);
  return out;
}

const fetchFiles = () => Promise.all(VOLCANO_FILES.map((url, i) => fetch(url).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return i ? r.blob().then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })) : r.arrayBuffer(); })));
// Ground、Sky：Legacy 的地面（包在 installGfx 外面）與天空；on()：現在站在這個觀賞點嗎；env()：這一刻的天色；steam()：煙畫不畫（省電、最低一級不畫）；now()：毫秒
export function installViewVolcano({ gl, Ground, Sky, on, env = () => null, steam = () => true, haze = () => farView().haze, now = () => Date.now(), load = fetchFiles }) {
  const glState = trackGlState(gl), render = Ground.render, sky = Sky.render; let made = null, seen = null, asked = false, missed = -Infinity, ticket = 0, last = { hill: 0, steam: 0 };
  const build = (vs, fs, names) => { const p = gl.createProgram(); for (const [type, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link'); return { p, at: Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)])) }; };
  const picture = (fill, wrap = gl.REPEAT) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); fill(); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  function make([buffer, shade]) {
    const m = hillMesh(buffer), vao = gl.createVertexArray(), bare = gl.createVertexArray(), points = gl.createBuffer(), index = gl.createBuffer(), unit = glState.unit, was = [glState.vao, glState.buffer], tex = glState.tex2d.get(unit) ?? null;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, points); gl.bufferData(gl.ARRAY_BUFFER, m.xyz, gl.STATIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.tri, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.bindVertexArray(was[0]); gl.bindBuffer(gl.ARRAY_BUFFER, was[1]);
    made = { vao, bare, buffers: [points, index], count: m.tri.length, shade: picture(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, shade), gl.MIRRORED_REPEAT), noise: picture(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, steamNoise())), hill: build(HILL_VS, HILL_FS, ['uM', 'uS', 'uE', 'uGrd', 'uHaze']), steam: build(STEAM_VS, STEAM_FS, ['uB', 'uX', 'uY', 'uZ', 'uDepth', 'uN', 'uE', 'uLit', 'uUp']) };
    shade.close?.(); gl.bindTexture(gl.TEXTURE_2D, tex);
  }
  function want() { if (asked || now() - missed < V.retry) return; asked = true; const mine = ++ticket; load().then(files => { if (mine === ticket && !gl.isContextLost?.()) make(files); }).catch(error => { if (mine !== ticket) return; asked = false; missed = now(); globalThis.console?.warn?.('Odin volcano unavailable', error); }); }
  function drop() { ticket++; asked = false; if (!made) return; for (const t of [made.shade, made.noise]) gl.deleteTexture(t); for (const b of made.buffers) gl.deleteBuffer(b); for (const v of [made.vao, made.bare]) gl.deleteVertexArray(v); for (const s of [made.hill, made.steam]) gl.deleteProgram(s.p); made = null; }
  function keep(paint) { // 畫完開關、綁定照原樣還給原廠
    const S = glState, caps = [gl.BLEND, gl.DEPTH_TEST, gl.CULL_FACE].map(c => [c, S.on[c]]), func = [...S.blend], was = [S.program, S.depthMask, S.vao ?? null, S.unit], tex = S.tex2d.get(gl.TEXTURE0) ?? null; gl.activeTexture(gl.TEXTURE0); gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); paint();
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.activeTexture(was[3]); gl.bindVertexArray(was[2]); gl.blendFuncSeparate(...func); gl.useProgram(was[0]); gl.depthMask(was[1]); for (const [c, yes] of caps) (yes ? gl.enable : gl.disable).call(gl, c);
  }
  function hill(view, proj) {
    const L = lensOf(view, proj); last = { hill: 0, steam: 0 }; seen = null; if (!boxOn(L.M, HILL_BOX)) return; if (!made) { want(); return; }
    const light = lightNow(env()), H = made.hill; seen = { L, light }; gl.disable(gl.BLEND); gl.depthMask(true); gl.bindVertexArray(made.vao); gl.bindTexture(gl.TEXTURE_2D, made.shade); gl.useProgram(H.p); gl.uniform1i(H.at.uS, 0); gl.uniformMatrix4fv(H.at.uM, false, L.M); gl.uniform3f(H.at.uE, ...L.E); gl.uniform3f(H.at.uGrd, ...light.ground); gl.uniform3f(H.at.uHaze, ...haze()); gl.drawElements(gl.TRIANGLES, made.count, gl.UNSIGNED_SHORT, 0); last.hill = 1;
  }
  function smoke({ L, light }) { const T = made.steam, box = boxOn(L.M, STEAM_BOX); if (box) { // 深度＝火口那一點：火口前緣、樹、人都擋得住煙
      const M = L.M, y = 0.9 * V.mm, w = M[7] * y + M[15]; gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.bindVertexArray(made.bare); gl.bindTexture(gl.TEXTURE_2D, made.noise); gl.useProgram(T.p);
      gl.uniform4f(T.at.uB, ...box); gl.uniform3f(T.at.uX, ...L.X); gl.uniform3f(T.at.uY, ...L.Y); gl.uniform3f(T.at.uZ, ...L.Z); gl.uniform1f(T.at.uDepth, w > 0 ? (M[6] * y + M[14]) / w : 0); gl.uniform1i(T.at.uN, 0); gl.uniform3f(T.at.uE, ...L.E); gl.uniform3f(T.at.uLit, ...light.steam); gl.uniform1f(T.at.uUp, now() / 1000 % V.turn * 0.13); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); last.steam = 1;
    } }
  Ground.render = function (g, view, proj, ...rest) { const r = render.call(this, g, view, proj, ...rest); if (on()) keep(() => hill(view, proj)); else if (made || asked) { drop(); seen = null; } return r; }; // 離開觀賞點就還給顯示卡
  Sky.render = function (...args) { const r = sky.apply(this, args), at = seen; seen = null; if (at && made && steam()) keep(() => smoke(at)); return r; };
  return { contextRestored() { made = seen = null; asked = false; ticket++; }, diagnostics: () => ({ ...last, ready: Boolean(made) }) };
}
