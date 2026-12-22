// G8L-211 怪物噴到擋風玻璃：畫軟的那幾塊（算式在 odin-glass-splat-body.mjs）。每一塊是一張變形的網子貼著牠自己的圖，全部一次畫完；滑過的痕也是同一批三角形（兩邊＝那一刻接觸區的兩邊）。
// 每格只寫一次頂點（5 塊約 600 點、40 KB），不重畫貼圖、不開新的畫布、不讀回顯示卡。
// 我們在玻璃的另一側看：貼著的地方壓平、顏色淡一點、粗黑線化開；沒貼到的地方還是鼓的（有明暗、往後退、稍微糊），中間那條線就是接觸區的邊。
import { BODY_POINTS } from './odin-glass-splat-body.mjs';
import { clamp, mix, smooth } from './odin-glass-splat-mob.mjs';

const NL = JSON.parse('"\\n"'), TAU = Math.PI * 2; // 同 odin-glass-glsl.mjs：打包器會把字串裡的換行展開成真的行
export const MESH_FLOATS = 16, ROW = 0.013, ROWS_MAX = 80; // 每個點幾個數；痕一列多高、一塊最多幾列
export const MESH_VS = ['#version 300 es', 'layout(location = 0) in vec4 aP; layout(location = 1) in vec4 aQ; layout(location = 2) in vec4 aR; layout(location = 3) in vec4 aS; out vec4 vP, vQ, vR, vS;',
  'void main() { vP = aP; vQ = aQ; vR = aR; vS = aS; gl_Position = vec4(aP.xy * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
// aP 畫面 xy（0～1）、圖集 uv；aQ 貼著幾成、離玻璃多遠（厚度的倍數）、朝向 xy；aR 果汁色、透明度；aS 種類（0 身體、1 痕）、痕的左右（−1～1）、亂數、那裡多厚
export const MESH_FS = [
  '#version 300 es', 'precision highp float; precision highp int; in vec4 vP, vQ, vR, vS; out vec4 o; uniform sampler2D uAtlas, uWipe; uniform vec3 uLit; uniform float uAspect, uTime, uK, uWipeOn, uPx;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float h2(int a, int b) { return float(hu(uint(a) * 1597334677U ^ uint(b) * 3812015801U) >> 8) / 16777216.0; }',
  'float vn(vec2 p, int s) { ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i.x, i.y * 57 + s), h2(i.x + 1, i.y * 57 + s), f.x), mix(h2(i.x, i.y * 57 + 57 + s), h2(i.x + 1, i.y * 57 + 57 + s), f.x), f.y); }',
  'float bell(float x) { return exp(-x * x); } vec3 pale(vec3 c, float k) { return mix(c, vec3(1.0), k); } vec3 raw(vec4 s) { return s.rgb / clamp(s.a * 2.0, 0.02, 1.0); }',
  'void main() { int sd = int(vS.z * 9973.0) + 7; vec3 juice = vR.rgb; float wiped = uWipeOn > 0.5 ? smoothstep(0.58, 0.82, texture(uWipe, vP.xy).r) : 0.0;',
  // 滑過的痕：薄薄一層果汁，兩邊積得比較厚、中間被刮薄，順著滑的方向一絲絲
  '  if (vS.x > 0.5) { vec2 q = vP.xy * vec2(uAspect, 1.0); float e = abs(vS.y), wet = vQ.x, streak = vn(vec2(q.x * 150.0, q.y * 7.0), sd + 3), lump = vn(q * vec2(52.0, 20.0), sd + 9), side = smoothstep(0.55, 0.92, e) * smoothstep(1.0, 0.95, e);',
  '    float a = smoothstep(1.0, 0.80, e + 0.22 * (vn(vec2(q.y * 60.0, sign(vS.y) * 4.0 + 9.0), sd) - 0.5)) * smoothstep(0.0, 0.55, wet * 1.5 - 0.55 * lump * (1.0 - wet)) * (0.10 + 0.62 * smoothstep(0.30, 0.85, streak) + 0.35 * side * lump) * (1.0 - wiped) * wet; o = vec4(pale(juice, 0.18) * uLit * min(1.0, a * 0.46), a * 0.30) * uK;',
  '    o += vec4(vec3(1.0), 0.0) * smoothstep(0.74, 0.95, streak) * smoothstep(0.5, 0.8, lump) * a * 0.16 * uK; return; }',
  '  float px = 1280.0 * uPx, rag = 0.42 * (vn(vP.zw * 26.0, sd) - 0.5) + 0.16 * (vn(vP.zw * 64.0, sd + 5) - 0.5);', // 接觸區的邊不整齊
  '  float d = (vQ.x + rag - 0.5) / max(fwidth(vQ.x), 0.012) * px, C = clamp(d * 0.6 + 0.5, 0.0, 1.0), far = clamp(vQ.y, 0.0, 3.0);',
  '  vec2 t1 = dFdx(vP.zw) * 512.0, t2 = dFdy(vP.zw) * 512.0; float l0 = max(0.0, 0.5 * log2(max(dot(t1, t1), dot(t2, t2)) + 1e-6)); vec4 s = textureLod(uAtlas, vP.zw, l0 + mix(0.5 + 0.6 * far, 0.95, C)), s2 = textureLod(uAtlas, vP.zw, l0 + 1.7), b = textureLod(uAtlas, vP.zw, l0 + 3.4); float al = mix(s.a, s2.a, 0.65), sa = mix(smoothstep(0.10, 0.42, al), smoothstep(0.17, 0.33, al), C), E = clamp(s2.a * 2.0 - 1.0, 0.0, 1.0); if (sa < 0.004) { o = vec4(0.0); return; }',
  '  vec3 c = raw(s), soft = raw(b); float dark = smoothstep(0.50, 0.12, dot(c, vec3(0.30, 0.59, 0.11)));',
  // 壓平的地方：粗黑線化開、細節被拉寬拉淡，整片亮一點、平平的，壓得緊的地方一塊塊發白；最外圈是被擠出來的果汁
  '  float blot = 0.6 * vn(vP.zw * 24.0, sd + 2) + 0.4 * vn(vP.zw * 58.0, sd + 4); vec3 flat1 = pale(mix(c, soft, 0.24 + 0.52 * dark), 0.04 + 0.25 * smoothstep(0.40, 0.68, blot) * smoothstep(0.10, 0.50, E)) * mix(0.93, 1.02, smoothstep(0.05, 0.60, E)); float some = smoothstep(0.38, 0.70, vn(vP.zw * 15.0, sd + 21));', // some：哪幾段的邊才看得到（整圈都有就像貼紙的裁切邊）
  '  flat1 = mix(flat1, mix(flat1, juice, 0.75) * mix(vec3(1.0), 0.72 + 0.28 * juice, 0.5), (0.12 + 0.50 * some) * smoothstep(0.30, 0.02, E)); flat1 = mix(flat1, pale(mix(flat1, juice, 0.35), 0.30), 0.55 * smoothstep(0.35, 0.85, E) * smoothstep(0.30, 0.62, blot));',
  // 夾在身體和玻璃中間的小氣泡：透亮的小圓，左上一點白
  '  vec2 cq = vP.zw * 512.0 / 17.0, ci = floor(cq); int cs = int(ci.x) * 57 + int(ci.y) + sd; if (h2(cs, 31) < 0.20) { vec2 bd = (cq - ci - 0.5 - (vec2(h2(cs, 32), h2(cs, 33)) - 0.5) * 0.4) / (0.10 + 0.17 * h2(cs, 34)); float r2 = dot(bd, bd), in2 = smoothstep(1.15, 0.80, r2) * smoothstep(0.10, 0.30, E); flat1 = mix(flat1, pale(flat1, 0.30), in2 * smoothstep(0.25, 0.95, r2) * 0.9); flat1 += in2 * 0.55 * smoothstep(0.35, 0.08, dot(bd - vec2(-0.32, -0.36), bd - vec2(-0.32, -0.36))); }',
  // 還鼓著的地方：左上來的光、右下暗（往紫粉暗，不往深紅暗），濕的高光
  '  vec3 N = normalize(vec3(vQ.zw * 0.85, 1.0)); float li = dot(N, normalize(vec3(-0.45, 0.72, 0.62))); vec3 bump = mix(c * vec3(0.76, 0.72, 0.85) + vec3(0.05, 0.035, 0.10), c * 1.07, smoothstep(0.05, 0.80, li)); bump += 0.50 * smoothstep(0.93, 0.995, dot(N, normalize(vec3(-0.30, 0.50, 0.80)))) * smoothstep(0.02, 0.3, length(vQ.zw));',
  '  bump = mix(bump, soft * vec3(0.82, 0.80, 0.91) + 0.05, clamp(0.16 * far, 0.0, 0.4));',
  '  c = mix(bump, flat1, C) * uLit; c = mix(c, pale(juice, 0.62), (0.05 + 0.50 * some) * bell((d - 1.5 * px) / (1.2 * px))); c *= 1.0 - 0.20 * bell((d + 3.2 * px) / (3.0 * px)) * vec3(0.9, 1.0, 0.75);', // 接觸區的邊：裡面一道濕亮的線、外面一道淡淡的影子
  '  float a = sa * vR.a * (1.0 - 0.85 * wiped); o = vec4(clamp(c, 0.0, 1.0) * a, a) * uK; }',
].join(NL);

// 這一刻的頂點。list：有網子的那幾塊（odin-glass-splat.mjs createSplats 的 s）；out：頂點、index；slots(cell)：圖集那一格 [左, 上, 寬, 高]。回傳要畫幾個 index
export function packMesh(list, { asp, slots }, verts, index) {
  let v = 0, k = 0; const put = (x, y, u, w, c, z, nx, ny, col, a, kind, q, seed, d) => { const o = v * MESH_FLOATS; verts[o] = x / asp; verts[o + 1] = y; verts[o + 2] = u; verts[o + 3] = w; verts[o + 4] = c; verts[o + 5] = z; verts[o + 6] = nx; verts[o + 7] = ny; verts[o + 8] = col[0]; verts[o + 9] = col[1]; verts[o + 10] = col[2]; verts[o + 11] = a; verts[o + 12] = kind; verts[o + 13] = q; verts[o + 14] = seed; verts[o + 15] = d; return v++; };
  for (const { s } of list) { // 先畫全部的痕：後來的身體蓋在上面
    if (!s.trail) continue; const rows = [...s.trail.values()].filter(r => r.wet > 0.02).sort((a, b) => b.n - a.n).slice(0, ROWS_MAX), even = (i, k) => (rows[Math.max(0, i - 1)][k] + 2 * rows[i][k] + rows[Math.min(rows.length - 1, i + 1)][k]) / 4; let was = -1, wasN = null; // even：和上下兩列平均，邊不會一格一格的
    for (const [i, r] of rows.entries()) { const wet = r.wet * Math.min(1, (i + 0.3) / 4), a = put(even(i, 'a'), (r.n + 0.5) * ROW, 0, 0, wet, 0, 0, 0, s.col, 1, 1, -1, s.seed, 0); put(even(i, 'b'), (r.n + 0.5) * ROW, 0, 0, wet, 0, 0, 0, s.col, 1, 1, 1, s.seed, 0); if (was >= 0 && wasN - r.n <= 2) { index[k++] = was; index[k++] = was + 1; index[k++] = a; index[k++] = was + 1; index[k++] = a + 1; index[k++] = a; } was = a; wasN = r.n; }
  }
  for (const { s, alpha, fly } of list) {
    const m = s.mesh, slot = slots(s.cell), b = s.soft, FX = m.nx * 2, FY = m.ny * 2, W = FX + 1, co = fly ? Math.cos(fly.turn) : 1, si = fly ? Math.sin(fly.turn) : 0, cx = fly ? fly.x : b.x, cy = fly ? fly.y : b.y, T = b?.T ?? 1;
    fine(m, m.D, TMP[5]); if (!fly) { fine(m, b.X, TMP[0]); fine(m, b.Y, TMP[1]); fine(m, blur(m, b.C), TMP[2]); fine(m, b.Z, TMP[3]); fine(m, b.NX, TMP[4]); fine(m, b.NY, TMP[6]); }
    for (let q = 0, J = 0; J <= FY; J++) for (let I = 0; I <= FX; I++, q++) {
      if (!m.shown[q]) continue; const u = I / FX, w = J / FY, [au, av] = s.turned ? [w, u] : [u, w], thick = clamp(TMP[5][q]); let x, y, c = 0, z = 1.4, nx, ny;
      if (fly) { // 還在飛：整塊翻滾、順著飛的方向拉長一點，身體自己還在抖
        const lx = (u - 0.5) * 2 * s.hw * fly.k, ly = (0.5 - w) * 2 * s.hh * fly.k, rx = co * lx - si * ly, ry = si * lx + co * ly, al = (rx * fly.dx + ry * fly.dy) * fly.long, r = Math.hypot(rx, ry) || 1, e = 1 - Math.sqrt(thick); x = cx + rx + fly.dx * al; y = cy + ry + fly.dy * al; nx = rx / r * e * 1.6; ny = ry / r * e * 1.6;
      } else { z = Math.max(0, TMP[3][q]); const f = 1 / (1 + 1.9 * z); x = cx + (TMP[0][q] - cx) * f; y = cy + (TMP[1][q] - cy) * f; c = TMP[2][q]; z /= T; nx = TMP[4][q]; ny = TMP[6][q]; }
      MAP[q] = put(x, y, slot[0] + (s.box[0] + au * s.box[2]) * slot[2], slot[1] + (s.box[1] + av * s.box[3]) * slot[3], c, z, nx, ny, s.col, alpha, 0, 0, s.seed, thick);
    }
    for (const q of m.faces) index[k++] = MAP[q]; void W;
  }
  packMesh.verts = v; return k;
}
// 粗網子的一個欄位 → 細一倍的：原來的點照抄，中間的點用三次曲線（旁邊沒有點就取平均）
const TMP = Array.from({ length: 7 }, () => new Float32Array(BODY_POINTS)), MAP = new Uint16Array(BODY_POINTS), SMOOTH = new Float32Array(BODY_POINTS);
function fine({ nx, ny, used }, from, to) {
  const w = nx + 1, W = nx * 2 + 1; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const k = j * w + i, o = j * 2 * W + i * 2; to[o] = from[k]; if (i === nx) continue; to[o + 1] = i > 0 && i < nx - 1 && used[k - 1] && used[k] && used[k + 1] && used[k + 2] ? (9 * (from[k] + from[k + 1]) - from[k - 1] - from[k + 2]) / 16 : (from[k] + from[k + 1]) / 2; }
  for (let j = 0; j < ny; j++) for (let I = 0; I < W; I++) { const o = (j * 2 + 1) * W + I, u = o - W, d = o + W, c = j * w + (I >> 1), up = j > 0 && used[c - w] && (I % 2 === 0 || used[c - w + 1]), dn = j < ny - 1 && used[c + 2 * w] && (I % 2 === 0 || used[c + 2 * w + 1]); to[o] = up && dn && used[c] && used[c + w] ? (9 * (to[u] + to[d]) - to[u - 2 * W] - to[d + 2 * W]) / 16 : (to[u] + to[d]) / 2; }
}
function blur({ nx, ny, used }, from) { // 接觸區：和上下左右抹勻，邊界才不會跟著網子一折一折的
  const w = nx + 1; for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { if (!used[k]) { SMOOTH[k] = 0; continue; } let s = 0, n = 0; if (i && used[k - 1]) { s += from[k - 1]; n++; } if (i < nx && used[k + 1]) { s += from[k + 1]; n++; } if (j && used[k - w]) { s += from[k - w]; n++; } if (j < ny && used[k + w]) { s += from[k + w]; n++; } SMOOTH[k] = n ? 0.45 * from[k] + 0.55 * s / n : from[k]; }
  return SMOOTH;
}
export const MESH_VERTS = 5 * (BODY_POINTS + ROWS_MAX * 2), MESH_INDEX = 5 * ((BODY_POINTS + ROWS_MAX) * 6); // 5 塊都滿的時候
// 飛行中的樣子：順著飛的方向拉長多少（飛得越近越明顯，像果凍甩出去）
export const stretch = (at, seed) => 0.05 + 0.13 * smooth(0.2, 1, at) + 0.05 * Math.sin(at * 9 + seed * TAU);
export { clamp as meshClamp, mix as meshMix };
