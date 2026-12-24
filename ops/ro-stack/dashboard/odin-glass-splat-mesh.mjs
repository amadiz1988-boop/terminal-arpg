// G8L-211 怪物噴到擋風玻璃：畫軟的那幾塊（算式在 odin-glass-splat-body.mjs）。每一塊是一張變形的網子貼著牠自己的圖，全部一次畫完；滑過的濕痕也是同一批三角形（兩邊＝那一刻接觸區的兩邊）。
// 每格只寫一次頂點（5 塊約 1200 點、80 KB），不重畫貼圖、不開新的畫布、不讀回顯示卡。
// 我們在玻璃的另一側看：貼著的地方壓平、比較透、輪廓的粗黑線化開；沒貼到的地方還是鼓的（有明暗、往後退、稍微糊），中間那條線就是接觸區的邊。
import { BODY_POINTS } from './odin-glass-splat-body.mjs';
import { clamp } from './odin-glass-splat-mob.mjs';

const NL = JSON.parse('"\\n"'), TAU = Math.PI * 2; // 同 odin-glass-glsl.mjs：打包器會把字串裡的換行展開成真的行
export const MESH_FLOATS = 16, ROW = 0.013, ROWS_MAX = 80; // 每個點幾個數；濕痕一列多高、一塊最多幾列
export const MESH_VS = ['#version 300 es', 'layout(location = 0) in vec4 aP; layout(location = 1) in vec4 aQ; layout(location = 2) in vec4 aR; layout(location = 3) in vec4 aS; out vec4 vP, vQ, vR, vS;',
  'void main() { vP = aP; vQ = aQ; vR = aR; vS = aS; gl_Position = vec4(aP.xy * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
// aP 畫面 xy（0～1）、圖集 uv；aQ 貼著幾成（痕：多濕）、離玻璃多遠（厚度的倍數）、朝向 xy；aR 果汁色、透明度；aS 種類（0 身體、1 痕）、像果凍幾成（痕：左右 −1～1）、亂數、那裡多厚
export const MESH_FS = [
  '#version 300 es', 'precision highp float; precision highp int; in vec4 vP, vQ, vR, vS; out vec4 o; uniform sampler2D uScene, uAtlas, uWipe; uniform vec3 uLit; uniform float uAspect, uPx, uK, uWipeOn;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }', // 同 odin-glass-glsl.mjs hu、h1
  'float h2(int a, int b) { return float(hu(uint(a) * 1597334677U ^ uint(b) * 3812015801U) >> 8) / 16777216.0; }',
  'float vn(vec2 p, int s) { ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i.x, i.y * 57 + s), h2(i.x + 1, i.y * 57 + s), f.x), mix(h2(i.x, i.y * 57 + 57 + s), h2(i.x + 1, i.y * 57 + 57 + s), f.x), f.y); }',
  'float bell(float x) { return exp(-x * x); } vec3 pale(vec3 c, float k) { return mix(c, vec3(1.0), k); } vec3 raw(vec4 s) { return s.rgb / clamp(s.a * 2.0, 0.02, 1.0); }',
  // 保險：任何情況都不准有血色——疊了陰影、夜色、後面暗的景之後，偏暗的紅（橘、黃不算）一律推向莓紫
  'vec3 berry(vec3 c) { float w = (1.0 - smoothstep(0.80, 0.90, c.r)) * step(c.g, c.r) * step(c.b, c.r) * (1.0 - smoothstep(0.44, 0.62, (c.g - c.b) / max(c.r - min(c.g, c.b), 1e-3))); c.b = mix(c.b, max(c.b, c.g + 0.42 * (c.r - c.g)), w); return clamp(c, 0.0, 1.0); }',
  'void main() { int sd = int(vS.z * 9973.0) + 7; vec3 juice = vR.rgb; float wiped = uWipeOn > 0.5 ? smoothstep(0.58, 0.82, texture(uWipe, vP.xy).r) : 0.0;',
  // 滑過的濕痕：薄薄一片果汁膜，厚薄不均、邊緣化開；後面的景透過來、被推歪一點點
  '  if (vS.x > 0.5) { vec2 q = vP.xy * vec2(uAspect, 1.0); float wet = vQ.x, n1 = vn(q * vec2(38.0, 21.0), sd + 3), n2 = vn(q * vec2(96.0, 58.0), sd + 9), n = 0.62 * n1 + 0.38 * n2, edge = (1.0 - smoothstep(0.62, 1.0, abs(vS.y) + 0.34 * (n1 - 0.5)));',
  '    float film = edge * smoothstep(0.02, 0.55, wet * 1.35 - 0.46 * n) * (1.0 - wiped), thick = smoothstep(0.38, 0.80, n); if (film < 0.004) { o = vec4(0.0); return; }',
  '    vec3 bg = texture(uScene, vP.xy + (vec2(n1, n2) - 0.5) * 0.014).rgb, c = mix(bg * 1.05, pale(juice, 0.34) * uLit, 0.26 + 0.26 * thick); c += 0.14 * smoothstep(0.66, 0.90, n) * smoothstep(0.2, 0.9, wet); float a = film * (0.42 + 0.38 * thick) * smoothstep(0.0, 0.35, wet); o = vec4(berry(c) * a, a) * uK; return; }',
  '  float gel = vS.y, px = 1280.0 * uPx, rag = 0.42 * (vn(vP.zw * 26.0, sd) - 0.5) + 0.16 * (vn(vP.zw * 64.0, sd + 5) - 0.5);', // 接觸區的邊不整齊
  '  float d = (vQ.x + rag - 0.5) / max(fwidth(vQ.x), 0.012) * px, C = clamp(d * 0.6 + 0.5, 0.0, 1.0), far = clamp(vQ.y, 0.0, 3.0);',
  '  vec2 t1 = dFdx(vP.zw) * 512.0, t2 = dFdy(vP.zw) * 512.0; float l0 = max(0.0, 0.5 * log2(max(dot(t1, t1), dot(t2, t2)) + 1e-6)); vec4 s = textureLod(uAtlas, vP.zw, l0 + mix(0.25 + 0.5 * far, 0.45, C)), s2 = textureLod(uAtlas, vP.zw, l0 + 1.7), b = textureLod(uAtlas, vP.zw, l0 + 3.2);',
  '  float al = mix(s.a, s2.a, 0.65), sa = mix(smoothstep(0.10, 0.42, al), smoothstep(0.17, 0.33, al), C), E = clamp(s2.a * 2.0 - 1.0, 0.0, 1.0); if (sa < 0.004) { o = vec4(0.0); return; }',
  '  vec3 c = raw(s), soft = raw(b); float lum = dot(c, vec3(0.30, 0.59, 0.11)), dark = max((1.0 - smoothstep(0.14, 0.50, lum)), smoothstep(0.045, 0.15, dot(soft, vec3(0.30, 0.59, 0.11)) - lum)), face = dark * smoothstep(0.10, 0.34, E); vec3 ink = c * mix(1.0, 0.72, gel);', // face：離邊遠、比四周深的＝眼睛、嘴、花紋，留著；靠邊的深色＝粗黑輪廓，化開
  // 果凍：整片換成牠的果汁色，只留大塊的明暗；圖上的亮塊當成光澤，不當成肉色的皺褶
  '  c = mix(c, mix(juice, pale(juice, 0.50), smoothstep(0.66, 0.98, lum)), gel * 0.86 * (1.0 - face)); c = mix(c, ink, face * gel); soft = mix(soft, juice, gel * 0.86);',
  '  float blot = 0.6 * vn(vP.zw * 24.0, sd + 2) + 0.4 * vn(vP.zw * 58.0, sd + 4), some = smoothstep(0.38, 0.70, vn(vP.zw * 15.0, sd + 21));', // some：哪幾段的邊看得比較清楚（整圈都有就像貼紙的裁切邊）
  '  vec3 flat1 = pale(mix(c, soft, 0.10 + 0.66 * dark * (1.0 - smoothstep(0.10, 0.34, E))), (0.05 + 0.15 * smoothstep(0.40, 0.68, blot)) * (1.0 - face)); flat1 = mix(flat1, mix(flat1, juice, 0.7) * mix(vec3(1.0), 0.74 + 0.26 * juice, 0.5), (0.12 + 0.45 * some) * (1.0 - smoothstep(0.02, 0.30, E)));',
  // 還鼓著的地方：左上來的光、右下暗（往牠自己的果汁色暗，不往深紅暗）
  '  vec3 N = normalize(vec3(vQ.zw * 0.85, 1.0)); float li = dot(N, normalize(vec3(-0.45, 0.72, 0.62))); vec3 bump = mix(mix(c * vec3(0.76, 0.72, 0.85) + vec3(0.05, 0.035, 0.10), juice * vec3(0.84, 0.74, 0.88) + vec3(0.03, 0.02, 0.07), gel * (1.0 - dark)), c * 1.06, smoothstep(0.0, 0.80, li)); bump = mix(bump, soft * vec3(0.84, 0.82, 0.92) + 0.05, clamp(0.14 * far, 0.0, 0.35));',
  '  c = mix(bump, flat1, C) * uLit; c = mix(c, pale(juice, 0.62), (0.05 + 0.45 * some) * bell((d - 1.5 * px) / (1.2 * px))); c *= 1.0 - 0.17 * bell((d + 3.2 * px) / (3.0 * px)) * vec3(0.9, 1.0, 0.75);', // 接觸區的邊：裡面一道濕亮的線、外面一道淡淡的影子
  // 透：壓平的地方薄，看得到後面的景（果凍更透）；眼睛嘴巴不透
  '  float see = mix(mix(0.02, 0.10, gel), mix(0.10, 0.34, gel) * smoothstep(0.04, 0.45, E), C) * (1.0 - 0.9 * face); vec3 bg = texture(uScene, vP.xy - vQ.zw * 0.010 + (vec2(blot, some) - 0.5) * 0.008).rgb; c = mix(c, bg * (0.50 + 0.80 * juice) + juice * 0.12, see);',
  // 飽滿的亮點：左上一塊、右下一點反光（跟著身體鼓起來的形狀走）；夾在玻璃間的小氣泡
  '  float wetk = 0.45 + 0.55 * gel, h1 = smoothstep(0.955, 0.990, dot(N, normalize(vec3(-0.42, 0.52, 0.74)))) * smoothstep(0.12, 0.45, length(vQ.zw)), h3 = smoothstep(0.90, 0.985, dot(N, normalize(vec3(0.58, -0.62, 0.53)))); c = mix(c, vec3(1.0), 0.82 * wetk * h1 * mix(1.0, 0.75, C) * (1.0 - 0.6 * face)); c = mix(c, pale(juice, 0.45), 0.34 * wetk * h3);',
  '  vec2 cq = vP.zw * 512.0 / 17.0, ci = floor(cq); int cs = int(ci.x) * 57 + int(ci.y) + sd; if (C > 0.01 && h2(cs, 31) < 0.16) { vec2 bd = (cq - ci - 0.5 - (vec2(h2(cs, 32), h2(cs, 33)) - 0.5) * 0.4) / (0.09 + 0.14 * h2(cs, 34)); float r2 = dot(bd, bd), in2 = C * (1.0 - smoothstep(0.80, 1.15, r2)) * smoothstep(0.10, 0.30, E) * (1.0 - face); c = mix(c, pale(c, 0.30), in2 * smoothstep(0.25, 0.95, r2) * 0.8); c += in2 * 0.45 * (1.0 - smoothstep(0.08, 0.35, dot(bd - vec2(-0.32, -0.36), bd - vec2(-0.32, -0.36)))); }',
  '  float a = sa * vR.a * (1.0 - 0.85 * wiped); o = vec4(berry(c) * a, a) * uK; }',
].join(NL);

// 粗網子的一個欄位 → 細一倍的：原來的點照抄，中間的點用三次曲線（旁邊沒有點就取平均）
const TMP = Array.from({ length: 7 }, () => new Float32Array(BODY_POINTS)), MAP = new Uint16Array(BODY_POINTS), EVEN = new Float32Array(BODY_POINTS), [GX, GY, GC, GZ, GNX, GNY, GD] = TMP;
function fine({ nx, ny, used }, from, to) {
  const w = nx + 1, W = nx * 2 + 1; for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) { const k = j * w + i, o = j * 2 * W + i * 2; to[o] = from[k]; if (i === nx) continue; to[o + 1] = i > 0 && i < nx - 1 && used[k - 1] && used[k] && used[k + 1] && used[k + 2] ? (9 * (from[k] + from[k + 1]) - from[k - 1] - from[k + 2]) / 16 : (from[k] + from[k + 1]) / 2; }
  for (let j = 0; j < ny; j++) for (let I = 0; I < W; I++) { const o = (j * 2 + 1) * W + I, u = o - W, d = o + W, c = j * w + (I >> 1), up = j > 0 && used[c - w] && (I % 2 === 0 || used[c - w + 1]), dn = j < ny - 1 && used[c + 2 * w] && (I % 2 === 0 || used[c + 2 * w + 1]); to[o] = up && dn && used[c] && used[c + w] ? (9 * (to[u] + to[d]) - to[u - 2 * W] - to[d + 2 * W]) / 16 : (to[u] + to[d]) / 2; }
}
function blur({ nx, ny, used }, from) { // 接觸區：和上下左右抹勻，邊界才不會跟著網子一折一折的
  const w = nx + 1; for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { if (!used[k]) { EVEN[k] = 0; continue; } let s = 0, n = 0; if (i && used[k - 1]) { s += from[k - 1]; n++; } if (i < nx && used[k + 1]) { s += from[k + 1]; n++; } if (j && used[k - w]) { s += from[k - w]; n++; } if (j < ny && used[k + w]) { s += from[k + w]; n++; } EVEN[k] = n ? 0.45 * from[k] + 0.55 * s / n : from[k]; }
  return EVEN;
}
// 這一刻的頂點。list：[{ s 有網子的那一塊（odin-glass-splat.mjs createSplats）, alpha, fly 還在飛的樣子或 null }]；slots(cell)：圖集那一格 [左, 上, 寬, 高]。寫進 verts、index，回傳 [幾個 index, 幾個點]
export function packMesh(list, { asp, slots }, verts, index) {
  let v = 0, k = 0;
  for (const { s } of list) { // 先畫全部的痕：身體蓋在上面
    if (!s.trail?.size) continue; const rows = [...s.trail.values()].sort((a, b) => b.n - a.n).slice(0, ROWS_MAX), last = rows.length - 1, even = (i, side) => (rows[Math.max(0, i - 1)][side] + 2 * rows[i][side] + rows[Math.min(last, i + 1)][side]) / 4; let was = 0, prev = null; // 和上下兩列平均，邊不會一格一格的
    for (let i = 0; i <= last; i++) { const r = rows[i], wet = r.wet * Math.min(1, (i + 0.3) / 4), base = v; for (const side of [-1, 1]) { const o = v++ * MESH_FLOATS; verts.fill(0, o, o + MESH_FLOATS); verts[o] = even(i, side < 0 ? 'a' : 'b') / asp; verts[o + 1] = (r.n + 0.5) * ROW; verts[o + 4] = wet; verts.set(s.col, o + 8); verts[o + 11] = 1; verts[o + 12] = 1; verts[o + 13] = side; verts[o + 14] = s.seed; } if (prev && prev.n - r.n <= 2) { index[k++] = was; index[k++] = was + 1; index[k++] = base; index[k++] = was + 1; index[k++] = base + 1; index[k++] = base; } was = base; prev = r; }
  }
  for (const { s, alpha, fly } of list) {
    if (!fly && s.soft.y < -s.soft.reach * 1.5) continue; const m = s.mesh, slot = slots(s.cell), b = s.soft, NX = m.nx * 2, NY = m.ny * 2, u0 = slot[0] + s.box[0] * slot[2], v0 = slot[1] + s.box[1] * slot[3], us = s.box[2] * slot[2], vs = s.box[3] * slot[3], [r, g, bl] = s.col, T = fly ? 1 : b.T;
    const co = fly ? Math.cos(fly.turn) * fly.k : 0, si = fly ? Math.sin(fly.turn) * fly.k : 0, cx = fly ? fly.x : b.x, cy = fly ? fly.y : b.y; fine(m, m.D, GD); if (!fly) { fine(m, b.X, GX); fine(m, b.Y, GY); fine(m, blur(m, b.C), GC); fine(m, b.Z, GZ); fine(m, b.NX, GNX); fine(m, b.NY, GNY); }
    for (let q = 0, J = 0; J <= NY; J++) for (let I = 0; I <= NX; I++, q++) {
      if (!m.shown[q]) continue; const u = I / NX, w = J / NY, thick = clamp(GD[q]), o = v * MESH_FLOATS; let x, y, c = 0, z = 1.4, nx, ny; MAP[q] = v++;
      if (fly) { const lx = (u - 0.5) * 2 * s.hw, ly = (0.5 - w) * 2 * s.hh, rx = co * lx - si * ly, ry = si * lx + co * ly, al = (rx * fly.dx + ry * fly.dy) * fly.long, e = (1 - Math.sqrt(thick)) * 1.6 / (Math.hypot(rx, ry) || 1); x = cx + rx + fly.dx * al; y = cy + ry + fly.dy * al; nx = rx * e; ny = ry * e; } // 還在飛：整塊翻滾、順著飛的方向拉長一點
      else { z = Math.max(0, GZ[q]); const f = 1 / (1 + 1.9 * z); x = cx + (GX[q] - cx) * f; y = cy + (GY[q] - cy) * f; c = GC[q]; z /= T; nx = GNX[q]; ny = GNY[q]; }
      verts[o] = x / asp; verts[o + 1] = y; verts[o + 2] = u0 + (s.turned ? w : u) * us; verts[o + 3] = v0 + (s.turned ? u : w) * vs; verts[o + 4] = c; verts[o + 5] = z; verts[o + 6] = nx; verts[o + 7] = ny; verts[o + 8] = r; verts[o + 9] = g; verts[o + 10] = bl; verts[o + 11] = alpha; verts[o + 12] = 0; verts[o + 13] = s.gel; verts[o + 14] = s.seed; verts[o + 15] = thick;
    }
    for (let i = 0; i < m.faces.length; i++) index[k++] = MAP[m.faces[i]];
  }
  return [k, v];
}
export const MESH_VERTS = 6 * (BODY_POINTS + ROWS_MAX * 2), MESH_INDEX = 6 * ((BODY_POINTS + ROWS_MAX) * 6); // 全部都滿的時候
// 飛行中順著飛的方向拉長多少（越近越明顯，像果凍甩出去，自己還在抖）
export const stretch = (at, seed) => 0.05 + 0.13 * clamp((at - 0.2) / 0.8) ** 2 + 0.05 * Math.sin(at * 9 + seed * TAU);
