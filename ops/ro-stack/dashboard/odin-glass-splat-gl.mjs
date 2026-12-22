// G8L-211 怪物噴到擋風玻璃：畫的那一層（邏輯在 odin-glass-splat.mjs）。掛在 odin-glass.mjs over()：玻璃合成完、還綁著同一張目標時接著畫，
// 一次 instanced 繪製最多 12 個四邊形（6 塊各一塊痕、一塊身體），只蓋有東西的地方；不開新的全畫面緩衝、不讀回顯示卡。場景（後製的輸入）與玻璃這一幀畫好的水滴場、擦痕圖、光圖直接借來取樣。
// 圖集 512×512 RGBA8 只在有東西時存在，最後一團消失 idleMs 後刪掉；沒有東西時每幀只多一個 live() 判斷。
// 果凍：每團最多 12 顆圓的反平方場疊成一塊（metaballs，Blinn 1982「A Generalization of Algebraic Surface Drawing」），場值＝1 是邊；梯度就是表面朝向，所以高光、折射、融合的脖子都是連續的。
import { ROWS, SPLAT, flight, pack } from './odin-glass-splat.mjs';
import { MESH_FLOATS, MESH_FS, MESH_INDEX, MESH_VERTS, MESH_VS, packMesh, stretch } from './odin-glass-splat-mesh.mjs';
import { meshOf } from './odin-glass-splat-body.mjs';

const NL = JSON.parse('"\\n"'); // 同 odin-glass-glsl.mjs：打包器會把字串裡的換行展開成真的行
export const SPLAT_VS = ['#version 300 es', 'uniform vec4 uBox[12]; uniform int uN; out vec2 vUv; flat out int vI, vBody;',
  'void main() { vec4 b = uBox[gl_InstanceID]; vUv = mix(b.xy, b.zw, vec2(gl_VertexID & 1, gl_VertexID >> 1)); vI = gl_InstanceID % uN; vBody = gl_InstanceID / uN; gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);

// 畫兩輪（同一次 draw）：vBody 0 所有的痕、漣漪、抹開的；1 所有的身體——滑過別人痕上的怪蓋住那道痕，不會被畫花臉。
// uS 每塊 10 列：0 中心 xy、半徑、是不是怪；1 果汁色、整體透明；2 寬高倍率、轉角、壓在玻璃上幾成；3 痕：起點 xy、半寬、濃度；4 亂數、被雨沖淡、小亮點、圖是不是轉 90 度放；
// 5 圖集裡的框；6 怪半寬高、暈眩星星、撞上後幾秒（−1＝還在飛）；7 手指抹開的那一筆；8 抹開的濃度與半寬、擦痕補時（擦痕圖會慢慢淡掉，抹掉的不准長回來）、被手指拖到旁邊多遠；9 往下拖的力道、掀開的摺線在哪個高度、撞上了沒有、痕還留到多高（上面的先乾掉）
export const SPLAT_FS = [
  '#version 300 es',
  'precision highp float; precision highp int; in vec2 vUv; flat in int vI, vBody; out vec4 o;',
  'uniform sampler2D uScene, uAtlas, uWipe, uDrops, uLight; uniform vec4 uS[60], uB[72]; uniform vec3 uLit; uniform float uAspect, uTime, uPx, uK, uWipeOn, uDropsOn, uSheen; uniform vec4 uStar;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }', // 同 odin-glass-glsl.mjs hu、h1
  'float h2(int a, int b) { return float(hu(uint(a) * 1597334677U ^ uint(b) * 3812015801U) >> 8) / 16777216.0; }',
  'float vn(vec2 p, int s) { ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i.x, i.y * 57 + s), h2(i.x + 1, i.y * 57 + s), f.x), mix(h2(i.x, i.y * 57 + 57 + s), h2(i.x + 1, i.y * 57 + 57 + s), f.x), f.y); }',
  'float bell(float x) { return exp(-x * x); }', // 平方自己乘：負數的 pow() 沒有定義，手機顯示卡會算出壞值
  'void lay(vec3 c, float a) { a = clamp(a, 0.0, 1.0); o = vec4(c * a, a) + o * (1.0 - a); }',
  'void glaze(vec3 c, float a, float k) { o = vec4(c * min(1.0, a * k), a) + o * (1.0 - a); }', // 糖漿薄層：顏色比遮蓋多（k > 1），暗的地面上也是乾淨的糖果色，不會變濁
  'vec3 pale(vec3 c, float k) { return mix(c, vec3(1.0), k); }',
  // 果凍的一點：n 表面朝哪邊（xy：0 中間、1 邊）、h 厚度（0 邊、1 中間）、r 那顆圓多大。背後的景像小透鏡一樣縮小反過來；薄的邊透亮、厚的地方顏色飽；光從左上進來、聚在下緣
  'vec3 gel(vec2 n, float h, vec3 col, float r) { vec3 bg = texture(uScene, vUv - n * vec2(1.0 / uAspect, 1.0) * r * (0.4 + 0.8 * h)).rgb; float up = dot(n, vec2(-0.45, 0.85));',
  '  vec3 c = mix(pale(col, 0.42), col, smoothstep(0.05, 0.7, h)); c = mix(c, c * (0.62 + 0.75 * bg), 0.42) * uLit;',
  '  c += pale(col, 0.55) * (pow(max(-up, 0.0), 2.0) * 0.34 + pow(1.0 - h, 3.0) * 0.12) * uLit; return mix(c, col * mix(vec3(0.80), col, 0.35), 0.30 * pow(max(up, 0.0), 1.5) * smoothstep(0.0, 0.3, h)); }',
  // 大高光：左上一道豆子形、旁邊一小點（卡通果凍的招牌）
  'float shine(vec2 n) { vec2 m = n - vec2(-0.40, 0.49); m = vec2(m.x * 0.80 + m.y * 0.60, m.y * 0.80 - m.x * 0.60); return smoothstep(1.0, 0.68, length(m / vec2(0.31, 0.145))) * 0.95 + smoothstep(0.10, 0.055, length(n - vec2(-0.68, 0.10))) * 0.85; }',
  'vec4 pic(vec2 e, float l, vec4 M, float turned) { vec2 u = vec2(e.x * 0.5 + 0.5, 0.5 - e.y * 0.5); if (turned > 0.5) u = u.yx; return max(abs(e.x), abs(e.y)) > 1.10 ? vec4(0.0) : textureLod(uAtlas, M.xy + u * M.zw, l); }', // 怪的圖：e 本地座標（−1～1，y 往上）
  'float star(vec2 d, float r) { d = abs(d) / r; return pow(max(0.0, 1.0 - d.x - 6.0 * d.y), 1.5) + pow(max(0.0, 1.0 - d.y - 6.0 * d.x), 1.5) + exp(-dot(d, d) * 26.0); }', // 四芒小亮點
  'void main() {',
  '  o = vec4(0.0); int k = vI * 10, sd = int(uS[k + 4].x * 9973.0) + 7; vec4 A = uS[k], C = uS[k + 1], D = uS[k + 2], T = uS[k + 3], E = uS[k + 4], M = uS[k + 5], N = uS[k + 6], G = uS[k + 7], F = uS[k + 8], J = uS[k + 9];',
  '  vec2 asp = vec2(uAspect, 1.0), q = vUv * asp, d0 = q - A.xy; vec3 col = C.rgb; float aa = uPx, seed = E.x * 6.2831853, wiped = uWipeOn > 0.5 ? smoothstep(0.58, 0.82, texture(uWipe, vUv).r + F.z) : 0.0;',
  // 撞上那一下：玻璃上一圈很快散掉的漣漪（把後面的景推開一點點）
  '  if (vBody == 0) { if (N.w >= 0.0 && N.w < 0.26) { float w = N.w / 0.26, r0 = max(N.x, A.z), dd = length(d0), ring = bell((dd - r0 * (1.0 + 1.5 * w)) / (r0 * 0.20)) * (1.0 - w); if (ring > 0.02) lay(texture(uScene, vUv - d0 / max(dd, 1e-4) / asp * ring * 0.012).rgb + 0.10 * ring, min(1.0, ring * 1.6)); }',
  // 滑過的痕：薄薄一層糖果色，中間濃、往兩邊化開（沒有框線），粗細不勻、有一絲絲順著滑的方向；上面乾得早，最後剩幾顆小珠子
  '  if (T.w > 0.003 && q.y < J.w + T.z && q.y > A.y - 0.01) { float down = max(T.y - q.y, 0.0), all = max(J.w - A.y, 1e-3), s = clamp((J.w - q.y) / all, 0.0, 1.0);',
  '    float mid = T.x + 0.010 * (sin(14.0 * down + seed) - sin(seed)) + 0.004 * (sin(37.0 * down + E.x * 40.0) - sin(E.x * 40.0)) + F.w * smoothstep(0.25, 1.0, s), dx = q.x - mid;',
  '    float w = T.z * mix(0.32, 1.05, smoothstep(0.0, 0.9, s)) * (0.45 + 0.65 * vn(vec2(q.y * 19.0, 3.0), sd) + 0.35 * vn(vec2(q.y * 52.0, 7.0), sd)); w *= sqrt(max(0.0, 1.0 - pow(max(0.0, q.y - J.w) / T.z, 2.0)));',
  '    float run = E.y > 0.01 ? vn(vec2(dx * 160.0, q.y * 9.0 + uTime * 1.6), sd + 5) : 0.5, thin = T.w * mix(0.45, 1.0, s), lump = vn(vec2(dx * 46.0, q.y * 17.0), sd + 9), streak = vn(vec2(dx * 260.0, q.y * 6.0), sd + 3), hole = smoothstep(0.0, 0.8, thin * 2.2 - 0.6 * lump - E.y * 0.55 * run) * smoothstep(-0.01, 0.8 * T.z, q.y - A.y);',
  '    float in1 = smoothstep(1.0, 0.15, abs(dx) / max(w, 1e-4)) * hole * (1.0 - wiped) * (0.42 + 0.40 * streak + 0.36 * lump);',
  '    if (in1 > 0.003) { glaze(pale(col, 0.20) * uLit, in1 * 0.34 * (0.35 + 0.65 * min(1.0, thin * 1.6)), 1.4); lay(vec3(1.0), in1 * smoothstep(0.72, 0.95, streak) * smoothstep(0.5, 0.8, lump) * 0.45 * thin); }',
  '    float cell = floor(down / 0.030), bx = (h2(int(cell), sd) - 0.5) * T.z * 1.2, by = T.y - (cell + 0.5 + 0.5 * (h2(int(cell), sd + 1) - 0.5)) * 0.030, br = T.z * mix(0.10, 0.27, h2(int(cell), sd + 2)) * step(0.55, h2(int(cell), sd + 3)) * smoothstep(0.0, 0.25, T.w) * smoothstep(0.02, 0.10, by - A.y) * smoothstep(J.w + 0.02, J.w - 0.02, by);',
  '    if (br > 0.0008) { vec2 bd = (q - vec2(mid + bx, by)) / br; float r2 = dot(bd, bd); if (r2 < 1.3) { float ins = clamp((1.0 - sqrt(r2)) * br / aa + 0.5, 0.0, 1.0) * (1.0 - wiped); lay(gel(bd * min(1.0, inversesqrt(max(r2, 1e-4))), sqrt(max(0.0, 1.0 - r2)), col, br), ins * 0.92); lay(vec3(1.0), ins * shine(bd)); } } }',
  // 手指抹開的那一筆：順著手指方向一絲絲、很快淡掉
  '  if (F.x > 0.01) { vec2 u = G.zw - G.xy, p = q - G.xy; float L = max(length(u), 1e-4), h = clamp(dot(p, u) / (L * L), 0.0, 1.0), off = dot(p, vec2(-u.y, u.x)) / L, ds = length(p - u * h), r = F.y * mix(1.0, 0.55, h);',
  '    float a = smoothstep(r, r * 0.55, ds) * F.x * mix(0.75, 0.30, h) * (0.45 + 0.75 * vn(vec2(off * 420.0, h * 3.0), sd + 17)); lay(pale(col, 0.24) * uLit, a * 0.75); }',
  '  } else {',
  // 場：f 總和（1＝邊）、g 梯度、rl 附近那顆圓多大
  '  float f = 0.0, rl = 0.0; vec2 g = vec2(0.0);',
  '  for (int j = 0; j < 12; j++) { vec4 b = uB[vI * 12 + j]; if (b.z <= 0.0) break; vec2 d = q - b.xy; d.y /= b.w; float dd = dot(d, d) + 1e-7, w = b.z * b.z / dd; f += w; rl += w * b.z; g += vec2(d.x, d.y / b.w) * w / dd; }',
  '  rl /= max(f, 1e-5); float gl = max(length(g), 1e-5), sdf = (f - 1.0) / (2.0 * gl); vec2 away = g / gl;', // sdf：離邊多遠（裡面正）；away：往外
  // 影子：光從左上來，右下露出一圈（紫灰，不是黑）
  '  if (f > 0.02 && f < 1.0) { float w = -sdf; lay(vec3(0.17, 0.12, 0.30), 0.30 * exp(-w / 0.0055) * smoothstep(-0.7, 0.9, dot(away, vec2(0.55, -0.83)))); }',
  // 果凍
  '  if (f > 0.6) { float in1 = clamp(sdf / aa + 0.5, 0.0, 1.0); if (in1 > 0.003) { float v = 1.0 / max(f, 1.0), h = sqrt(max(0.0, 1.0 - v)); vec2 n = away * min(1.0, gl / (max(f, 1.0) * max(f, 1.0)) * rl); vec3 c = gel(n, h, col, rl);',
  '    vec2 p = d0 / (A.z * D.xy); for (int j = 0; j < 4; j++) { vec2 bc = (vec2(h2(j, sd), h2(j + 9, sd)) - 0.5) * vec2(1.05, 0.95) + vec2(0.0, 0.07 * sin(uTime * 1.4 + float(j) * 2.1)); float br = mix(0.07, 0.15, h2(j + 21, sd)), bd = length(p - bc) / br; if (bd > 1.1 || A.w > 0.5) continue;', // 裡面的小氣泡：下緣亮、左上一點白
  '      vec2 bn = (p - bc) / br; c = mix(c, pale(col, 0.62), (smoothstep(1.0, 0.86, bd) - 0.72 * smoothstep(0.90, 0.55, bd)) * (0.55 + 0.45 * dot(bn, vec2(0.4, -0.7)))); c += 0.9 * smoothstep(0.30, 0.12, length(bn - vec2(-0.34, 0.38))); }',
  '    float flat1 = smoothstep(0.42, 0.34, v) * smoothstep(0.004, 0.016, rl), lipn = smoothstep(0.045, 0.0, abs(v - 0.38)) * smoothstep(0.004, 0.016, rl); c = mix(c, c * 1.04 + 0.03, flat1 * 0.7) + 0.12 * lipn * max(0.0, dot(away, vec2(-0.6, 0.8))) - 0.03 * lipn * max(0.0, dot(away, vec2(0.6, -0.8)));', // 貼在玻璃上的那一面是平的：一圈淡淡的接觸邊
  '    glaze(mix(c, pale(c, 0.30), E.y), in1 * mix(0.93, 0.50, E.y), mix(1.0, 1.5, E.y)); float big = A.w < 0.5 ? smoothstep(0.55, 0.75, rl / A.z) : 0.0, sh = mix(shine(n), shine(p * 0.98 + vec2(-0.04, 0.02)), big); lay(vec3(1.0), in1 * sh * smoothstep(0.0015, 0.004, rl) * mix(1.0, 0.75, E.y)); } }',
  // 貼扁的怪：牠自己的圖（切過的帶著軟糖斷面）。壓在玻璃上的那一塊放大一點、亮、紋理清楚；四周往後退、變暗變糊；接觸面邊緣一圈細細的壓痕與水珠——是一片壓扁的東西，不是氣球
  '  if (A.w > 0.5 && M.z > 0.0) { float ct = cos(D.z), st = sin(D.z), K = D.w, g = J.x; vec2 p = vec2(ct * d0.x + st * d0.y, ct * d0.y - st * d0.x) / (N.xy * D.xy), up = vec2(st, ct); float y = d0.y / (N.y * D.y), r = length(p);',
  '    if (max(abs(p.x), abs(p.y)) < 1.7) { vec2 e = p * (1.0 - 0.17 * J.z * (vn(p / max(r, 1e-3) * 1.9 + 5.0, sd + 23) - 0.30) * smoothstep(0.2, 0.9, r));', // 邊緣往外擠出不規則的一圈
  '      float low = smoothstep(0.02, -0.8, y), ph = y * (21.0 + 9.0 * vn(vec2(p.x * 1.6, seed), sd + 61)) + 3.0 * cos(p.x * 2.3 + seed) + seed, fold = max(g, 0.0) * low; e += up * ((y > 0.0 ? y / (1.0 + 0.34 * g) : y * (1.0 + 0.20 * g)) - y + fold * 0.035 * sin(ph));', // 往下拖：上緣拉長、下緣堆皺
  '      float over = max(0.0, y - J.y), lift = smoothstep(0.0, 0.30, over); e += up * over * 1.9 * smoothstep(1.2, 0.2, J.y);', // 從上緣掀開：摺線以上往後倒，看起來縮短
  '      float l0 = max(0.0, log2(max(1e-3, (E.w > 0.5 ? M.z : M.w) * 256.0 * uPx / (N.y * D.y)))), dp = clamp(pic(e, l0 + 2.3, M, E.w).a * 2.0 - 1.0, 0.0, 1.0), n1 = vn(e * 7.0, sd + 41), th = mix(1.3, 0.20, K) + 0.16 * (n1 - 0.5) + lift, C = smoothstep(th - 0.05, th + 0.07, dp);',
  '      vec4 s = pic(e * mix(1.0, 0.92, C), l0 + 1.35 * J.z * (1.0 - C), M, E.w), z = pic(e, l0 + 1.2, M, E.w); float sa = smoothstep(0.15, 0.34, mix(z.a, pic(e, l0, M, E.w).a, 0.5));', // C：貼著玻璃的地方
  '      float sh = pic(e + vec2(-0.09, 0.13), l0 + 2.6, M, E.w).a; lay(mix(vec3(0.20, 0.15, 0.34), col * vec3(0.62, 0.62, 0.78), 0.6), smoothstep(0.0, 0.7, sh) * 0.36 * (1.0 - sa) * J.z);',
  '      if (sa > 0.003) { vec3 c = s.rgb / clamp(s.a * 2.0, 0.02, 1.0), away1 = c * vec3(0.76, 0.73, 0.84) + vec3(0.035, 0.03, 0.10); float rim = bell((dp - th - 0.03) / 0.045) * K, gap = bell((dp - th + 0.10) / 0.06) * K, ridge = cos(ph) * fold;',
  '        c = mix(mix(c, away1, J.z * (1.0 - 0.35 * dp)), c * (1.09 - 0.14 * max(c.r, max(c.g, c.b)) * max(c.r, max(c.g, c.b))) + 0.01, C) * uLit; c *= 1.0 + 0.20 * ridge - 0.12 * gap - 0.10 * lift * J.z; c += (0.20 * rim * (0.35 + 1.1 * n1) + 0.10 * max(ridge, 0.0)) * uLit; lay(c, sa);',
  // 水氣：接觸面外圍一圈很小的水珠，和一點點白霧
  '        float mist = smoothstep(0.42, 0.0, abs(dp - th + 0.10)) * K * (1.0 - C); if (mist > 0.02) { vec2 cq = q / 0.0068, ci = floor(cq), cf = fract(cq) - 0.5; int cs = int(ci.x) * 31 + int(ci.y); vec2 off = (vec2(h2(cs, sd + 51), h2(cs, sd + 52)) - 0.5) * 0.5, bd = (cf - off) / (0.12 + 0.24 * h2(cs, sd + 53)); float b2 = dot(bd, bd), on = step(0.45, h2(cs, sd + 54)) * mist; lay(vec3(1.0), 0.13 * mist * sa); lay(c * 0.72 + 0.10, on * smoothstep(1.0, 0.7, b2) * 0.55 * sa); lay(vec3(1.0), on * smoothstep(0.16, 0.05, dot(bd - vec2(-0.32, 0.36), bd - vec2(-0.32, 0.36))) * 0.9 * sa); }',
  '      } } }',
  // 暈眩星星（原版 status-stun 那顆），繞著頭頂轉
  '  if (N.z > 0.01) { vec2 c = A.xy + vec2(0.0, N.y * D.y * 0.98 + 0.012); float rx = min(N.x * D.x * 0.75, 0.055), sz = min(0.0125, N.x * 0.17); for (int j = 0; j < 3; j++) { float a = uTime * 5.2 + float(j) * 2.0944 + seed, z = sin(a); vec2 p = (q - c - vec2(cos(a) * rx, z * -0.012)) / (sz * (1.0 - 0.18 * z)); if (max(abs(p.x), abs(p.y)) < 1.0) { vec4 s = textureLod(uAtlas, uStar.xy + (p * vec2(0.5, -0.5) + 0.5) * uStar.zw, 1.0); float a1 = clamp(s.a * 2.0, 0.0, 1.0); lay(s.rgb / max(a1, 1e-3), a1 * N.z); } } }',
  // 乾掉：剩幾顆小亮點
  '  if (E.z > 0.01) for (int j = 0; j < 7; j++) { vec4 b = uB[vI * 12 + j]; if (b.z <= 0.0) break; float s1 = star(q - b.xy, 0.020 + 0.010 * h2(j, sd + 31)) * E.z * (0.6 + 0.4 * sin(uTime * 9.0 + float(j) * 2.0)); lay(pale(col, 0.75), s1); } }',
  // 玻璃在前面：雨滴在果凍上是一顆顆透亮的水珠（左上亮、右下暗一點）；玻璃的倒影照在上面
  '  if (uDropsOn > 0.5) { vec2 e = 1.0 / vec2(textureSize(uDrops, 0)); float w = texture(uDrops, vUv).r; vec2 b = vec2(texture(uDrops, vUv + vec2(e.x, 0.0)).r, texture(uDrops, vUv + vec2(0.0, e.y)).r) - w; w = smoothstep(0.15, 0.5, w); o.rgb = mix(o.rgb, o.rgb * 0.94 + 0.08 * o.a, w) + o.a * (0.55 * smoothstep(0.16, 0.42, dot(b, vec2(0.6, -0.9))) - 0.08 * smoothstep(0.10, 0.40, dot(b, vec2(-0.6, 0.9)))); }',
  '  o *= C.a * uK; if (uSheen > 0.0) o.rgb += texture(uLight, vUv).rgb * uSheen * o.a * 0.9; }',
].join(NL);

// gl；splats：odin-glass-splat.mjs createSplats。回傳給 odin-glass.mjs over() 的那一層
export function createSplatLayer({ gl, splats, now = () => performance.now(), idleMs = 1500, onIdle = () => {} }) {
  let P = null, atlas = null, used = 0, was = null, stale = false, asked = false, jobs = [], late = 0; // P：程式（.uniform 有了＝可以用）；atlas：{ tex, star }；used：最後一次有東西的時刻；jobs：備料（產生器，每幀最多做 2 毫秒）；late：等程式等了多久
  const S = new Float32Array(SPLAT.max * ROWS * 4), B = new Float32Array(SPLAT.max * SPLAT.balls * 4), X = new Float32Array(SPLAT.max * 8), size = SPLAT.sheet, { w: cw, h: ch } = SPLAT.cell, at = i => [i % 3 * cw / size, Math.floor(i / 3) * ch / size, cw / size, ch / size];
  let M = null; const VERTS = new Float32Array(MESH_VERTS * MESH_FLOATS), INDEX = new Uint16Array(MESH_INDEX); // M：畫軟的那幾塊的程式與頂點
  function mesh() {
    if (M) return M; const p = gl.createProgram(); for (const [type, source] of [[gl.VERTEX_SHADER, MESH_VS], [gl.FRAGMENT_SHADER, MESH_FS]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`odin-glass-splat: ${gl.getShaderInfoLog(s)}`); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`odin-glass-splat: ${gl.getProgramInfoLog(p)}`);
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    const vao = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, VERTS.byteLength, gl.DYNAMIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, INDEX.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, MESH_FLOATS * 4, i * 16); } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null); return (M = { p, u, vao, vb, ib });
  }
  const drop = () => { if (atlas) gl.deleteTexture(atlas.tex); atlas = null; };
  // 每幀做一點備料：到 2 毫秒就停；yield 'wait'＝這一幀沒事可做了
  function work() { const end = performance.now() + 2; while (jobs.length) { const { done, value } = jobs[0].next(); if (done) jobs.shift(); if (value === 'wait' || performance.now() >= end) break; } }
  // 程式：送去編就不等（KHR_parallel_shader_compile），編好了再接，最後在 1×1 的小圖上先畫一次（瀏覽器第一次畫才真正編譯）。三件事各一格，所以第一次噴不會卡一下
  function* build() {
    const p = P = gl.createProgram(); for (const [type, source] of [[gl.VERTEX_SHADER, SPLAT_VS], [gl.FRAGMENT_SHADER, SPLAT_FS]]) { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); } gl.linkProgram(p);
    const par = gl.getExtension('KHR_parallel_shader_compile'); yield 'wait'; while (par && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR)) yield 'wait';
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`odin-glass-splat: ${gl.getProgramInfoLog(p)}`); yield 'wait';
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    const vp = gl.getParameter(gl.VIEWPORT), fb = gl.createFramebuffer(), t = gl.createTexture(), on = gl.isEnabled(gl.BLEND); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.viewport(0, 0, 1, 1); gl.useProgram(p); ['uScene', 'uAtlas', 'uWipe', 'uDrops', 'uLight'].forEach((k, i) => gl.uniform1i(u[k], i)); gl.uniform1i(u.uN, 1); gl.uniform4fv(u['uBox[0]'], new Float32Array(48).fill(1)); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 2);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); if (!on) gl.disable(gl.BLEND); gl.useProgram(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(...vp); gl.deleteFramebuffer(fb); gl.deleteTexture(t); p.uniform = u;
  }
  function sheet() { // 圖集：要用才建
    if (atlas) return atlas; const tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 6, gl.RGBA8, size, size);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindTexture(gl.TEXTURE_2D, null); used = now(); return (atlas = { tex, star: null });
  }
  function upload(i, bytes) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sheet().tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, i % 3 * cw, Math.floor(i / 3) * ch, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, bytes); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.bindTexture(gl.TEXTURE_2D, null); stale = true; }
  return {
    prepare() { if (!asked) { asked = true; jobs.unshift(build()); } }, // 先編好（一定排第一）；不佔貼圖
    // 怪 s 的圖：steps＝odin-glass-splat-mob.mjs cellSteps()；放不下、沒有圖＝那隻不噴。圖集的格子等牠掉下去才還
    dress(s, steps) { jobs.push((function* () { const c = splats.list.includes(s) ? yield* steps : null, i = c ? [...Array(SPLAT.mobs).keys()].find(n => !splats.list.some(o => o.cell === n)) : undefined; if (i === undefined) { s.dead = true; return; } upload(i, c.bytes); s.box = c.box; s.turned = c.turned; s.mesh = meshOf(c); s.cell = i; })()); },
    star(steps) { if (!atlas?.star) jobs.push((function* () { if (atlas?.star) return; const c = yield* steps; if (c) { const o = at(SPLAT.mobs); upload(SPLAT.mobs, c.bytes); atlas.star = [o[0] + c.box[0] * o[2], o[1] + c.box[1] * o[3], c.box[2] * o[2], c.box[3] * o[3]]; } })()); }, // 暈眩星星（原版那顆）：最後一格
    live: () => splats.live(),
    step(t, env) { // 每幀一次（玻璃的 isActive）：備一件料、動一步；都沒了就把圖集還回去
      const dt = was === null ? 0 : Math.min(12000, Math.max(0, t - was)) / 1000; was = t; work();
      if (!splats.live()) { if (atlas && t - used > idleMs) { drop(); onIdle(); } if (!atlas && !jobs.length) was = null; return; } used = t;
      if (!P?.uniform) { this.prepare(); if ((late += dt) > 1.5) splats.clear(); return; } late = 0; // 程式還沒好：先不飛；等太久這次就算了
      for (let left = dt; left > 0; left -= 1 / 60) splats.step(Math.min(1 / 60, left), env); // 停很久（讓開、切走）：一步步補到現在
      this.dt = dt;
    },
    rub: (...a) => splats.live() && splats.rub(...a), at: (...a) => splats.live() && splats.at(...a), clear() { splats.clear(); jobs.length = Math.min(jobs.length, P?.uniform ? 0 : 1); if (atlas) { drop(); onIdle(); } }, // 還沒做的圖也不做了（程式還在編的那一件留著）
    // 玻璃合成之後、同一張目標：g、輸入的場景、這一幀的水滴場／擦痕／光圖（沒有＝null）
    draw(g, { input, w, h, t, k = 1, night = 0, drops = null, wipe = null, light = null, sheen = 0 }) {
      const n = pack(splats, { asp: w / h, dt: this.dt ?? 0, slots: at }, S, B, X); this.dt = 0; if (!n || !P?.uniform) return; const u = P.uniform;
      if (stale && atlas) { stale = false; g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, atlas.tex); g.generateMipmap(g.TEXTURE_2D); }
      g.useProgram(P); g.uniform4fv(u['uS[0]'], S); g.uniform4fv(u['uB[0]'], B); g.uniform4fv(u['uBox[0]'], X);
      for (const [i, name, tex] of [[0, 'uScene', input], [1, 'uAtlas', atlas?.tex ?? null], [2, 'uWipe', wipe], [3, 'uDrops', drops], [4, 'uLight', light]]) { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, tex); g.uniform1i(u[name], i); }
      g.uniform3f(u.uLit, 1 - 0.14 * night, 1 - 0.10 * night, 1 + 0.04 * night); // 夜裡只暗一點、偏冷：粉紅不准變成深紅
      g.uniform1f(u.uAspect, w / h); g.uniform1f(u.uTime, (t / 1000) % 600); g.uniform1f(u.uPx, 1 / h); g.uniform1i(u.uN, n); g.uniform1f(u.uK, k); g.uniform1f(u.uWipeOn, wipe ? 1 : 0); g.uniform1f(u.uDropsOn, drops ? 1 : 0); g.uniform1f(u.uSheen, light ? sheen : 0); g.uniform4f(u.uStar, ...(atlas?.star ?? [0, 0, 0, 0]));
      g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n * 2);
      const soft = splats.list.filter(s => s.mesh && s.wait <= 0 && s.cell !== null).map(s => { if (s.t >= 0) return { s, alpha: 1 }; const f = flight(s), b = flight({ ...s, at: Math.max(0, (s.at ?? 0) - 0.04) }), dx = f.x - b.x, dy = f.y - b.y, L = Math.hypot(dx, dy) || 1; return { s, alpha: 1, fly: { ...f, dx: dx / L, dy: dy / L, long: stretch(s.at ?? 0, s.seed) } }; });
      if (soft.length && atlas) {
        const m = mesh(), count = packMesh(soft, { asp: w / h, slots: at }, VERTS, INDEX); g.useProgram(m.p); g.bindVertexArray(m.vao); g.bindBuffer(g.ARRAY_BUFFER, m.vb); g.bufferSubData(g.ARRAY_BUFFER, 0, VERTS, 0, packMesh.verts * MESH_FLOATS); g.bufferSubData(g.ELEMENT_ARRAY_BUFFER, 0, INDEX, 0, count);
        g.uniform1i(m.u.uAtlas, 1); g.uniform1i(m.u.uWipe, 2); g.uniform3f(m.u.uLit, 1 - 0.14 * night, 1 - 0.10 * night, 1 + 0.04 * night); g.uniform1f(m.u.uAspect, w / h); g.uniform1f(m.u.uK, k); g.uniform1f(m.u.uPx, 1 / h); g.uniform1f(m.u.uWipeOn, wipe ? 1 : 0); g.drawElements(g.TRIANGLES, count, g.UNSIGNED_SHORT, 0); g.bindVertexArray(null); g.bindBuffer(g.ARRAY_BUFFER, null);
      }
      g.disable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
    },
    lost() { P = atlas = null; asked = true; jobs = [build()]; splats.clear(); }, // WebGL 環境換了：舊的東西全作廢，程式重編
    destroy() { splats.clear(); drop(); if (P) gl.deleteProgram(P); P = null; asked = false; jobs = []; }, // 全部還回去；之後要用會自己重來
    diagnostics: () => ({ live: splats.list.length, bytes: atlas ? Math.round(size * size * 4 * 1.33) : 0, jobs: jobs.length, ready: Boolean(P?.uniform) }),
  };
}
