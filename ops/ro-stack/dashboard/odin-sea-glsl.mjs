// G8L-211 海面的著色器（odin-sea.mjs 用）：海面本身、雨打在海上的水花、天空倒影小圖、水底與沙灘、會搖的船。只有字串和純函式。說明都寫在字串外面，不會跟著上線。
// 原廠對照：roBrowserLegacy 的水是一張 32 格循環的貼圖鋪滿、半透明疊上去（Renderer/Map/Water.fs），水底照樣畫出來；沒有倒影、沒有靠岸變化。
// 座標：x 東、y 上（格）、z 北；地面與模型的頂點座標 y 往下為正（原廠）。長浪的式子和 odin-sea-swell.mjs 一字不差（改一邊要改兩邊）。
// 手機成本（PERF-RULES）：能事先算的都在圖裡（浪形、泡沫、水圈、岸邊），平滑變化的量在頂點算；看不到底、離牆遠的海面不查岸邊表；只有真的有白沫的地方才讀泡沫圖。條件裡面讀圖一律自己給縮圖級數（vM.z），不靠相鄰像素相減（蘋果晶片在分支裡相減會出雜點，textureGrad 又慢）。
import { HERO, HERO_GLSL } from './odin-sea-crash.mjs';
import { SHAPE, WRAP } from './odin-sea-swell.mjs';
export const NL = JSON.parse('"\\n"');
export const TRAIL = Object.freeze({ gap: 1.5, life: 1.7, arm: 1.6, reach: 2.6 }); // 主角走過的水：隔幾格記一點、幾秒後看不見、兩道小浪每秒往外幾格（水深半公尺以內的浪速）、離走過的那條線幾格以內才算
export const SEGS = 28, RINGS = 100, TROD = 8; // 跟著鏡頭的扇形網格：左右幾格、前後幾圈
// 全部參數排在同一個陣列，一次送完（uniform4fv）。名字＝著色器裡的 #define，順序＝格子
const NAMES = ['uVP', '', '', '', 'uEye', 'uGrid', 'uRing', 'uLevel', 'uRect', 'uAmp', 'uTk', 'uTl', 'uM0', 'uM1', 'uM2', 'uI0', 'uI1', 'uI2', 'uKd', 'uAir', 'uFx', 'uSurf', 'uRain', 'uSunD', 'uSunC', 'uDeep', 'uPx', 'uW0', 'uW1', 'uW2', 'uW3', 'uW4', 'uG0', 'uG1', 'uG2', 'uG3', 'uG4', 'uStorm', 'uGale', 'uFade', 'uBrk', 'uOpenK', 'uHero', 'uHero2', 'uLap', 'uNet', 'uGlow', 'uLong', 'uAft', 'uTrod', ...Array(TROD - 1).fill('')];
export const AT = Object.freeze(Object.fromEntries(NAMES.map((n, i) => [n, i * 4]).filter(([n]) => n))), COUNT = NAMES.length;
const f3 = v => v.toFixed(3), turns = n => (n / WRAP).toFixed(9), SAMPLERS = ['uWave', 'uHigh', 'uChop', 'uSkyR', 'uLut', 'uShore', 'uFoam', 'uGust', 'uMir', 'uTone', 'uDrop', 'uSplash', 'uOpen', 'uMarble'];
export const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2DArray;', `uniform vec4 U[${COUNT}];`,
  ...NAMES.map((n, i) => (!n ? '' : n === 'uVP' ? '#define uVP mat4(U[0], U[1], U[2], U[3])' : `#define ${n} U[${i}]`)).filter(Boolean), `#define SEGS ${SEGS}.0`, `#define SW0 ${NAMES.indexOf('uW0')}`, `#define TROD0 ${NAMES.indexOf('uTrod')}`,
  '#define shine(h) (vec3(0.01, 0.26 + 0.30 * (h), 1.0) * (uGlow.a * (h)))', // 夜光海：夜光藻被攪動才發的光（約 470 奈米），h 攪得多兇；越亮越偏青。實片 youtube dz6ApIUNT3w 0:53～0:59：最亮 (0, 224～253, 255)、中間 (21～45, 94～212, 158～243)
  `#define SHARP ${f3(SHAPE.sharp)}`, `#define LEAN ${f3(SHAPE.lean)}`, `#define BASE ${f3(SHAPE.base)}`, `uniform sampler2DArray ${SAMPLERS.slice(0, 3).join(', ')}; uniform sampler2D ${SAMPLERS.slice(3).join(', ')};`];
// turns(n)：半小時剛好漂 n 圈，時鐘歸零那一刻接得起來
// 拍岸浪的時鐘：海面和沙灘上的水（下面 shoreCode）是同一段字，海上的浪和沖上沙灘的水才是同一波。wob＝便宜的正弦（拋物線）
// row：沿岸哪一段（平滑，頂點算好內插）；每一波大小照 row 和第幾波
export const SURF_WAVES = 290, LAP_WAVES = 440; // 半小時剛好幾波（約 6.2 秒一波）：時鐘歸零時接得起來；每一波大小那個係數也是整數圈
const WOB = 'float wob(float x) { x = fract(x) - 0.5; return x * (8.0 - 16.0 * abs(x)); }', SURF = [
  'float surfPhase(vec2 p) { return 1.45 + 0.85 * wob(p.x * 0.0113 + 0.16) * wob(p.y * 0.0100 + 0.32) + 0.45 * wob((p.x + p.y) * 0.0065); }',
  'float surfRow(vec2 p) { return p.x * 0.0366 + 0.22 * wob(p.y * 0.0302); }', `float surfAmp(float row, float k) { return 0.80 + 0.5 * wob(row + k * ${(111 / SURF_WAVES).toFixed(9)}); }`];
// 海面多高：海面網格、水花都用這一份，位置才對得上。gap＝這一圈頂點隔多寬，太寬就讀糊一點的高度
const SHARED = [
  'vec2 waveUv(vec2 p, vec4 M) { return vec2(p.x * M.x + p.y * M.y, p.y * M.x - p.x * M.y) + M.zw; }',
  'float high(vec2 p, vec4 M, vec4 I, float gap) { vec2 q = waveUv(p, M); float l = log2(max(gap * 64.0 / I.w, 1.0)); return (mix(textureLod(uHigh, vec3(q, I.x), l).r, textureLod(uHigh, vec3(q, I.y), l).r, I.z) * 2.0 - 1.0) * uLevel.y * I.w / 48.0; }',
  'float seaHigh(vec2 p, float r, float gap) { float h = high(p, uM0, uI0, gap) * uAmp.x; if (r < 60.0) h += high(p, uM1, uI1, gap) * uAmp.y * (1.0 - r / 60.0); return h; }',
  '#if GALE',
  // 長浪：同 odin-sea-swell.mjs heightAt。xyz＝高、往東的斜度、往北的斜度；q 浪走到哪（浪頂＝0）、m 這一群浪多高（後四條）。三角形太寬就畫不出那條浪，先淡掉
  'float longH = 0.0;', 'vec3 swell(vec2 p, float gap, out vec4 q, out vec4 m) {',
  '  vec2 b = p + 4.0 * sin(p.yx * vec2(0.031, 0.027) + vec2(1.3, 0.4)); vec3 h = vec3(0.0); q = m = vec4(0.0);',
  '  for (int i = 0; i < 5; i++) {',
  '    vec4 W = U[SW0 + i], G = U[SW0 + 5 + i]; float f = dot(b, W.xy) - W.z, c = cos(f), g = 0.62 + 0.38 * cos(dot(b, G.xy) - G.z), x = f + LEAN * (1.0 - c), e = exp(SHARP * (cos(x) - 1.0)), a = W.w * g / (1.0 - BASE) * smoothstep(2.2, 4.0, 6.2832 / (length(W.xy) * gap));',
  '    h += a * vec3(e - BASE, -e * SHARP * sin(x) * (1.0 + LEAN * sin(f)) * W.xy); if (i > 0) { q[i - 1] = f; m[i - 1] = g; }',
  '  }',
  '  if (uLong.w > 0.0) { float l = length(uLong.xy), f = clamp(dot(b, uLong.xy) - uLong.z, -9.0, 9.0), c = 1.0 / cosh(f), a = uLong.w * c * c * smoothstep(0.5, 1.2, 1.0 / (l * gap)); vec2 e = vec2(-uLong.y, uLong.x) * (0.013 / l); float s = dot(b, e), k = 0.88 + 0.12 * sin(s); longH = a * k; h += vec3(longH, a * (0.12 * cos(s) * e - 2.0 * tanh(f) * k * uLong.xy)); }', // 單獨一道長浪（heightAt 的 long）；沿著浪頂也有高有低。longH：它自己多高
  '  return h;',
  '}',
  '#if HERO', ...HERO_GLSL, '#endif', // 打玩家那一道（第二批，odin-sea-crash.mjs heroHeight）：heroD＝離浪頂幾格、多大
  // 整片大浪：避風的地方小；牆邊的浪谷不露出牆底、浪頭不淹過碼頭；沙灘前交給拍岸浪。陸地裡沒有，但要退到牆裡一個多網格才開始收：在牆線上收的話，頂點一個在牆外、一個在牆內，水邊會拉出一排尖角
  'vec3 bigSea(vec2 p, float gap, vec4 sh, float op, out vec4 q, out vec4 m) {',
  '  float off = (sh.g - 0.5) * 32.0, d = sh.r * sh.r * 16.0, lo = 0.8 * d + 0.1 + smoothstep(0.93, 1.0, d / uDeep.w) * 0.5 * max(off - 3.0 - gap, 0.0), hi = uStorm.z - 0.4 + max(off - 1.0, 0.0);',
  '  float some = op * smoothstep(-2.0 - 2.5 * gap, -0.7 - 1.5 * gap, off) * mix(1.0, smoothstep(0.0, 15.0, off), smoothstep(0.1, 0.5, sh.a)); vec3 h = (swell(p, gap, q, m) + vec3(uStorm.w, 0.0, 0.0)) * some; longH *= some; m *= op;',
  '  float e = exp(4.0 * (h.x - hi)); h = vec3(h.x - 0.25 * log(1.0 + e), h.yz / (1.0 + e));',
  '#if HERO', '  h += heroWave(p) * smoothstep(-0.4, 2.4, off);', '#endif', // 平常的浪不淹過碼頭；打玩家那一道整面立在牆外
  '  if (h.x < 0.0) { float k = exp(h.x / lo); h = vec3(-lo * (1.0 - k), h.yz * k); } return h;',
  '}',
  'float tide(vec2 p, float gap, float op) { vec4 a, b; return uStorm.x + uLong.w > 0.0 ? bigSea(p, gap, textureLod(uShore, (p - uRect.xy) * uRect.zw, 0.0), op, a, b).x : 0.0; }', // 只要高度的（牆腳、小水花）；沒有大浪就不算
  '#endif'];
// 拍岸浪：岸邊每一段有自己的時鐘（沿岸錯開），每一波大小不同。uSurf＝(開多少, 幾秒一波, 兩波隔幾格, 浪多高)；tall＝這裡的浪最高多少（roll：離岸 17 格外沒有、到岸邊收掉；平滑，頂點算好內插）；回傳 x 高、y 斜（朝外海）、z 離浪頭多遠（正＝浪已經過了）、w 這一波多大
// 拍牆的浪：從 8 格外往牆推、撞上、退一半回去。和拍岸浪一樣，每一段牆有自己的時鐘與大小（沿牆慢慢錯開），全部由時間算出來，不記東西。uLap＝(多高, 1／兩波隔幾格, 多大的浪才有白水, 水簾最高幾格)；near 離牆幾格、c 時鐘（整數＝撞上那一刻）、row 沿牆哪一段。回傳 x 高、y 斜（朝離開牆的方向）
const LAP = ['#define LAP_EARLY 0.045', `float lapAmp(float row, float k) { float w = 0.5 + 0.5 * wob(row + k * ${(168 / LAP_WAVES).toFixed(9)}), v = 0.5 + 0.5 * wob(row * 0.7 + k * ${(45 / LAP_WAVES).toFixed(9)} + 0.2); return 0.34 + 0.92 * w * w * mix(v * v, 1.0, min(uStorm.x * 1.5, 0.9)); }`, `float lapPeak(float s, float k) { float a = 0.5 + 0.62 * wob(s * 0.30 + k * ${(168 / LAP_WAVES).toFixed(9)} + 0.12 * wob(s * 0.11 + k * ${(61 / LAP_WAVES).toFixed(9)})), b = 0.5 + 0.5 * wob(s * 0.131 - k * ${(104 / LAP_WAVES).toFixed(9)}); a = clamp(a, 0.0, 1.0); a *= a * (3.0 - 2.0 * a); return 0.30 + a * (0.50 + 0.44 * b + 0.16 * wob(s * 0.55 + k * ${(272 / LAP_WAVES).toFixed(9)})); }`, 'vec2 hump(float Q) { float f = fract(Q + 0.5) - 0.5, e = max(1.0 - 9.0 * f * f, 0.0); return vec2(e * e, -36.0 * f * e); }',
  'vec2 lap(float near, float c, float row) { float q = near * uLap.y, g = 1.0 - smoothstep(3.0, 7.9, near); vec2 a = hump(c + q) * lapAmp(row, floor(c + q + 0.5)) * g, b = hump(c - q) * lapAmp(row, floor(c - q + 0.5)) * 0.60 * max(1.0 - near * 0.13, 0.0); vec2 m = hump(2.0 * c + 0.45 + q * 3.0) * 0.22 * (1.0 - smoothstep(0.6, 3.2, near)); return uLap.x * vec2(a.x + b.x + m.x - 0.36 * g, (a.y - b.y + 3.0 * m.y) * uLap.y); }'];
const LAPS = ['float lapPhase(vec2 p) { return p.x * 0.011 + p.y * 0.009 + 0.018 * wob(p.x * 0.0520 + 0.10 * wob(p.y * 0.031)) + 0.018 * wob(p.y * 0.0470 + 0.4); }', 'float lapRow(vec2 p) { return p.x * 0.033 + 0.14 * wob(p.y * 0.031); }']; // 碼頭的時鐘；沙灘圖的石頭和沙灘同一個
const ROLL = ['float roll(vec4 sh, float off) { return uSurf.w * uSurf.x * smoothstep(0.10, 0.5, sh.a) * (1.0 - smoothstep(7.0, 17.0, off)) * smoothstep(-0.2, 2.5, off); }', 'vec4 surf(float row, float tall, float off, float clock) {',
  '  float Q = clock + off / uSurf.z, k = floor(Q), f = Q - k, y = (f < 0.5 ? f : f - 1.0) * uSurf.z, am = surfAmp(row, f < 0.5 ? k : k + 1.0), g = y > 0.0 ? 1.9 : 0.55;',
  '  float ig = 1.0 / (g * g), B = tall * am * exp(-0.5 * y * y * ig); return vec4(B, -B * y * ig, y, am);',
  '}'];
export const SURF_GLSL = [WOB, ...SURF, ...ROLL]; // 站在水裡的人也用這一段（odin-wade.mjs）：浪從腿邊過去，水線跟著上下
// 白沫、破過浪的水是什麼顏色：整格都一樣，頂點算一次。起大浪那兩支的內插格數不夠多帶兩格，改在每個點算
// 離主角走過的路多近（海、河湖池共用；先看過在不在 uGlow 那個圓裡才叫）：x 幾格的平方、y 那一點幾秒前走過（沒有＝9）、z 是不是在腳前面、w 要不要亮；n＝往外的方向，還沒單位化。V＝往眼睛的方向（水平）：被腿擋在後面的那一小片不亮（w 接近 0），不然從兩腿中間看過去，會被人物貼圖框成一塊方的藍光（中控 12/30）
export const WAKE = `vec4 wake(vec2 xz, vec2 V, out vec2 n) { float best = ${f3(TRAIL.reach ** 2)}, age = 9.0, ahead = 0.0, leg = 1.0; n = vec2(0.0); for (int i = TROD0; i < TROD0 + ${TROD - 1}; i++) { vec4 A = U[i], B = U[i + 1]; if (A.w < 0.0) break; if (A.w < 0.5) continue; vec2 e = B.xy - A.xy, v = xz - A.xy; if (i == TROD0) { vec2 b = e / max(length(e), 0.01), c = -V * inversesqrt(max(dot(V, V), 1e-6)), q = v - b * 0.22; ahead = smoothstep(0.0, 0.14, -dot(v, b)); float h = dot(q, c); leg = 1.0 - 0.9 * (1.0 - smoothstep(0.16, 0.38, length(q - c * h))) * smoothstep(-0.3, 0.0, h) * (1.0 - smoothstep(0.7, 1.2, h)); } float h = clamp(dot(v, e) / max(dot(e, e), 1e-4), 0.0, 1.0); v -= e * h; float d = dot(v, v); if (d < best) { best = d; age = mix(A.z, B.z, h); n = v; } } return vec4(best, age, ahead, leg); }`;
const TINT = 'vFoam = vec3(0.80, 0.84, 0.85) * (vAmb * (1.25 + 1.55 * uStorm.x) + lit * 0.75); vOld = vec3(0.20, 0.52, 0.52) * (vAmb + lit * 0.4);', tint = io => ['#if GALE', 'vec3 vFoam, vOld;', '#else', `flat ${io} vec3 vFoam, vOld;`, '#endif'];
// 頂點。aG＝第幾圈、左右（−0.5～0.5）。輸出 vM：x 附近有沒有牆或船（倒影）、y 要不要查岸邊表、z 這一點蓋住幾個 1/128 格（以 2 為底；斜看時照「多取兩次樣」算，讀圖的縮圖級數用）
const VERTEX = [
  'layout(location = 0) in vec2 aG;',
  'out vec4 vP, vC, vA, vF, vD, vS, vM, vW, vN, vR; flat out vec3 vAmb; flat out float vLum;', ...tint('out'), // 手機最多保證 15 格（一格 4 個數）：起大浪、打玩家那一支剛好 14，再加要先算
  '#if GALE', 'out vec4 vQ, vB; out vec2 vL;', '#endif', '#if HERO', 'out vec2 vH;', '#endif',
  'float gone(float l) { return smoothstep(0.2, 5.0, l); }', // 縮圖平均掉幾成的坡度變異（離線量的曲線）；l＝讀到第幾級縮圖
  'void main() {',
  // 圈距：腳邊密、越遠越寬，三段（uRing＝近段每圈放大多少、近段幾圈、中段圈距、中段幾圈；uGrid＝從多遠開始排、第一圈多寬除以放大多少、朝哪、左右多寬）
  '  float i = aG.x, n = min(i, uRing.y), e = uGrid.y * exp(n * uRing.x), m = clamp(i - uRing.y, 0.0, uRing.w), f = max(i - uRing.y - uRing.w, 0.0), far = 120.0 * exp(f * 0.38), r = uGrid.x + e - uGrid.y + m * uRing.z + far - 120.0;',
  '  float a = uGrid.z + aG.y * uGrid.w; vec2 p = uEye.xz + r * vec2(sin(a), cos(a)), u = (p - uRect.xy) * uRect.zw; float gap = max(r * uGrid.w / SEGS, f > 0.0 ? far * 0.4 : m > 0.0 ? uRing.z : e * uRing.x), h = seaHigh(p, r, gap);',
  '  vec4 op = textureLod(uOpen, p * uOpenK.xy, 0.0); vW = vec4(0.0); float hn = h, surge = 0.0;', // op.r 迎浪幾成、op.a 離「要細看的水」幾格／64（岸邊、淺水、牆與船旁邊；四格一點）
  '  vec4 sh = textureLod(uShore, u, 0.0); float off = (sh.g - 0.5) * 32.0, near = sh.b * 8.0;',
  '#if GALE', '  { vec3 b = bigSea(p, gap, sh, op.r, vQ, vB); vL = b.yz; h += b.x; hn = (h - longH) * uOpenK.z + 0.12 * smoothstep(0.75, 1.0, longH / max(uLong.w, 0.01)); vQ = (0.7 - vQ) * 0.159155; vB = (vB - uBrk) * 2.976 - 0.125; }', '#endif', '#if HERO', '  vH = heroD;', '#endif', // hn：浪尖透光、變綠看的是「在這片浪裡算多高」；長浪整道都是厚的水，不算，只在浪頂留一點點
  '#if SURF',
  // 拍岸浪的時鐘、離岸的方向（都平滑，內插就好）
  '  vW = vec4(uLevel.w / uSurf.y + surfPhase(p), 0.0, 0.0, surfRow(p)); if (r < 160.0) { vec2 gd = vec2(textureLod(uShore, u + vec2(uRect.z, 0.0), 0.0).g, textureLod(uShore, u + vec2(0.0, uRect.w), 0.0).g) - sh.g; vW.yz = gd / max(length(gd), 0.004);', // 時鐘每一點都要有：只有一邊有的那一圈，內插會從幾百跑到 0，遠處的岸邊變成一格一格的碎白點
  '    h *= mix(1.0, smoothstep(-1.0, 9.0, off) * 0.9 + 0.1, smoothstep(0.1, 0.5, sh.a)); surge = roll(sh, off); if (surge > 0.0) h += surf(vW.w, surge, off, vW.x).x; }',
  '#endif',
  // 拍牆的浪：離牆的方向（牆用離岸表，牆裡面的頂點也有方向；船用離硬東西那一格）、時鐘、哪一段
  '  vN = vec4(0.0); vR = vec4(0.0, 0.0, 1.0, 0.0); vec2 away = vec2(0.0);', '#if !SURF', '  vW = vec4(uLevel.w / uSurf.y + lapPhase(p), 0.0, 0.0, lapRow(p));', '#endif', '  if (near < 7.99) {',
  '    float wall = 1.0 - smoothstep(1.2, 3.0, off - near), open = 0.55 + 0.45 * op.r; vec2 e = uRect.zw; vec4 a = textureLod(uShore, u + vec2(e.x, 0.0), 0.0), b = textureLod(uShore, u - vec2(e.x, 0.0), 0.0), c = textureLod(uShore, u + vec2(0.0, e.y), 0.0), d = textureLod(uShore, u - vec2(0.0, e.y), 0.0); away = off < near + 2.5 ? vec2(a.g - b.g, c.g - d.g) : vec2(a.b - b.b, c.b - d.b); away /= max(length(away), 0.004);',
  '    vec2 q = p - away * clamp(off < near + 2.5 ? off : near, 0.0, 8.0);', '#if !SURF', '    vW = vec4(uLevel.w / uSurf.y + lapPhase(q), vec2(0.0), lapRow(q)); float x = fract(vW.x + LAP_EARLY); vW.yz = away * (0.75 * smoothstep(0.0, 2.6, near) * (smoothstep(0.04, 0.42, x) - smoothstep(0.42, 1.0, x)));', '#endif', // 時鐘看正對的那一段牆：浪頭才會和牆平行、從外往裡推。yz：水面的白沫跟著浪一進一退
  '    vec2 l = lap(near, vW.x, vW.w) * (wall * open); h += l.x; vN = vec4(away * l.y, l.x, open * (0.45 + 0.55 * wall)); away *= wall;',
  // 這一波、上一波在正對的那段牆多大（am）、沿牆的高低（pk）→ vR：兩波的白沫各幾成（x 雙數波、y 單數波：換下一波的那條線穿過三角形時，同一波還在同一格，內插才接得起來）、除以散多遠、彈回去的水脊幾成。在這裡算好，每個像素只要內插
  '    if (near < 7.0) { float k = floor(vW.x + LAP_EARLY), y = vW.x + LAP_EARLY - k; vec2 am = vec2(lapAmp(vW.w, k), lapAmp(vW.w, k - 1.0)), pk = vec2(lapPeak(q.x + q.y, k), lapPeak(q.x + q.y, k - 1.0)); vec2 two = clamp((am * (0.4 + 0.6 * vN.w) - uLap.z) * 1.35 * (0.45 + 0.75 * pk), 0.0, 1.0); vR = vec4(fract(k * 0.5) < 0.25 ? two : two.yx, 1.0 / ((0.41 + 0.69 * mix(am.y, am.x, y)) * (0.60 + 0.50 * mix(pk.y, pk.x, y))), clamp((am.x * (0.5 + 0.5 * pk.x) - 0.20 - uLap.z) * 1.6, 0.0, 1.0) * smoothstep(0.09, 0.17, y) * exp(-3.4 * max(y - 0.16, 0.0))); } }',
  '#if GALE && !SURF', '  { float d = 16.0 * sh.r * sh.r; if (d > 0.93 * uDeep.w) h = max(h, 0.06 - d - max(off - 2.0 - gap, 0.0)); }', '#endif', // 碼頭的牆只到海底、看不到底的海底不送：小浪和拍牆的退水是 bigSea 夾完才加的，牆邊要再夾一次，不然會從牆底下看穿到黑底。離牆遠的浪谷照樣挖得深
  '  vP = vec4(p.x, uLevel.x + h, p.y, 0.0);', '#if GALE', `  if (uAft.z > 0.0) { vec2 v = p - uAft.xy; vP.w = uAft.z * exp(-max(dot(v, v) - off * off, 0.0) * ${(0.4 / HERO.wide ** 2).toFixed(6)}) * (1.0 - smoothstep(0.45 * uAft.w, uAft.w, max(off, 0.0))); }`, '#endif', // 大浪剛撞完：牆前這裡還剩多白。uAft：撞在哪、剩幾成、散到離岸幾格（odin-sea.mjs AFTER）
  `  vAmb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; vAmb *= vAmb; vAmb = mix(vec3(dot(vAmb, vec3(0.3, 0.5, 0.2))), vAmb, 0.77); vec3 lit = uSunC.rgb * max(uSunD.y, 0.0); ${TINT} vLum = 0.85 * dot(uSunC.rgb, vec3(0.3, 0.5, 0.2));`, // 倒影圖存的是調濃過的天色，照明用原本的。vLum 波光多亮開始收：整格都一樣
  // 平滑變化的量都在這裡算好，每個像素只要內插：風斑、各層浪多高、縮圖吃掉的起伏換成多粗糙、霾、水色
  `  vec3 E = uEye.xyz - vP.xyz; float D = length(E); vec3 V = E / D, g = textureLod(uGust, p * vec2(0.0061, 0.0087) + uLevel.w * vec2(${turns(7)}, ${turns(4)}), log2(max(gap * 1.8, 1.0))).rgb; float gust = 0.55 + 0.9 * g.r, N = D * uPx.w;`, // N：畫面上看起來多遠（俯視是望遠鏡頭，62 格外的水和沉浸鏡頭 16 格外一樣大）：細節照它決定
  '  float px = log2(D * uEye.w) + 7.0, vy = -log2(max(V.y, 0.02)) * (HERO > 0 ? 1.0 - 0.8 * min(HTALL * 0.35, 1.0) : 1.0), lf = px + 0.5 * vy, ff = 1.0 - smoothstep(uFx.z * 0.5, uFx.z, N), fm = 1.0 - smoothstep(uPx.z * 0.5, uPx.z, N);', // ff、fm：最細、中間那層浪越遠越淡，到 uFx.z、uPx.z 格剛好歸零、不必再讀圖（淡掉的份量算進粗糙度），不會有一條橫線
  '  vec3 A = vec3(uAmp.x * (0.8 + 0.4 * g.g), uAmp.y * mix(1.0, gust, 0.6), RAIN > 0 ? uAmp.z : uAmp.z * gust * gust * 0.95), L = vec3(gone(lf - uTl.x), 1.0 - (1.0 - gone(lf - uTl.y)) * fm * fm, 1.0 - (1.0 - gone(lf - uTl.z + (RAIN > 0 ? 0.7 : 0.0))) * ff * ff);',
  '  float sg = sqrt(0.5 * (uAmp.w * dot(A * A, L) + 0.0010 + 0.004 * uLevel.z * smoothstep(4.0, 30.0, N)));', // 坡度的散開程度＝粗糙度
  '#if HERO', '  ff *= 1.0 - smoothstep(0.5, 3.0, uHero2.y);', '#endif', // 浪牆立起來時雨打的細波慢慢收掉（整面都是泡沫看不出來）
  '  float lh = length(V.xz), clean = exp(-D * (1.0 - V.y) * uAir.a * mix(1.0, gust, min(uFx.x * 2.0, 1.0))), mist = clamp((D - uTk.w) * uTl.w, 0.0, 1.0); clean *= 1.0 - uSunD.w * mist * mist * (3.0 - 2.0 * mist); vF = vec4(min(sg * 5.6, 1.0), 0.98 / (1.0 + sg * (4.6 + 24.0 * sg)), min(2.2 + 42.0 * sg, 5.2) - 1.0, (1.0 - clean) * uFx.y);', // 空氣是貼著海面的一層：往下看只穿過一點點；霧天再加遊戲自己的霧（起訖距離同地面）
  '  vA = vec4(A * uTk.xyz * vec3(1.0, fm, ff), clean * uFx.y); vC = vec4(sg * lh, 1.0 / max(lh * lh, 0.25), away); vec3 light = vAmb * 1.15 + lit * 0.35; float b1 = max(-dot(uSunD.xyz, V), 0.0); b1 *= b1;',
  '  vD = vec4(uDeep.rgb * mix(vec3(0.80, 0.98, 1.12), vec3(1.25, 1.04, 0.86), g.b) * light * mix(vec3(1.0), vec3(1.9, 2.5, 2.7), smoothstep(0.35, 0.95, V.y) * (1.0 - 0.6 * uStorm.x)), b1 * b1 * max(hn + 0.15, 0.0) * 1.6 * min(uStorm.x * 5.0, 1.0)); vec3 crown = uDeep.rgb * vec3(0.48, 1.2, 0.96) * light * smoothstep(0.02, 0.45, hn);',
  // 大浪：浪谷暗、浪頭水薄透一點光；背面互相遮住，斜看時天空倒影沒那麼多。uStorm.x 從 0 慢慢長（tall），換到這一支的那一格看不出來
  '#if GALE', '  float tall = min(uStorm.x * 5.0, 1.0); vD.rgb *= mix(1.0, mix(0.66, 1.40, smoothstep(-0.50, 0.95, (h - longH - uStorm.w) / max(uStorm.y, 1.5))), tall); vF.y *= 1.0 - 0.68 * uStorm.x; crown *= 1.0 - 0.4 * tall;', '#endif',
  '#if HERO', '  { float b2 = min(vH.y * 0.2, 1.0), lipT = 1.0 - smoothstep(0.2, 2.6, abs(vH.x)); vD.rgb *= 1.0 - b2 * (0.50 - 0.45 * lipT); crown *= 1.0 - b2 * (0.83 - 0.75 * lipT); }', '#endif', // 浪壁是暗的（NOAA ship0156），只有浪頂薄薄一條透出青綠
  '  vD.rgb += crown / (0.75 + 0.5 * max(V.y, 0.0));', // 浪尖的水薄，透出綠
  // 波光裡會平滑變化的部分（每個像素只剩一個高斯）；uSunC.w：開始下雨就慢慢收掉（雨那一支不畫波光）。離牆、離岸多遠每走一格最多差一格，加上三角形大小就不會漏
  '  vec3 hv = uSunD.xyz + V; float hh = dot(hv, hv), fh = 1.0 - sqrt(hh) * 0.5, q5 = fh * fh, hy = max(hv.y * hv.y, 1e-4), ls = 2.0 * sg * sg + uFx.w;',
  '  vS = RAIN > 0 ? vec4(uRain.z * (0.06 + smoothstep(8.0, 110.0, N) * (0.35 + 0.9 * g.r)), 0.0, 0.0, 0.0) : vec4(hv.xz / max(hv.y, 0.02), uSunC.w * ((0.02 + 0.98 * q5 * q5 * fh) * hh * hh / (12.566 * ls * (max(V.y, 0.0) + 0.5 * sg + 0.03) * hy * hy) * smoothstep(-0.02, 0.05, uSunD.y)), 1.0 / ls);',
  '  vec2 mv = (textureLod(uMir, u, 0.0).rg - 0.5) * 40.0; float ml = length(mv);', // 最近的牆在背後（站在碼頭往外看）：映不進眼前的水，不必查；表上 28＝附近沒有牆
  '  vM = vec4(TIER > 0 && uNet.w < 1.0 && V.y < 0.62 && ml < min(19.0 + 1.5 * gap, 27.0) && dot(mv, -V.xz) > -0.4 * ml * length(V.xz) - 0.5 && (GALE < 1 || uStorm.x < 0.6) ? 1.0 : 0.0, op.a * 64.0 < 6.0 + 1.5 * gap ? 1.0 : 0.0, px + max(vy - 1.0, 0.0), surge);',
  // 最遠推到海平線，不被遠裁面切掉；越外圈越後面（海面寫深度，由近到遠畫）
  '  gl_Position = uVP * vec4(p.x, -vP.y, p.y, 1.0); gl_Position.z = min(gl_Position.z, gl_Position.w * (0.9998 + 0.000001 * aG.x));',
  '}'];
// 雨打出來的細碎起伏（換掉最細那一層浪）、一滴的水圈：坡度是事先照真的水波算好的；圈最大剛好碰到格子邊，所以一個點只看一格。第 c 格這一輪的雨滴 dropAt：xy 落點、z 落下後幾秒、w 大小亂數；水圈和水花同一條式子，位置和時間一定對得上
export const DROP = [
  'vec4 dropAt(vec2 c, float P) { vec3 h = texelFetch(uDrop, ivec2(c) & 63, 0).rgb; float q = uLevel.w / P + h.b, n = floor(q); return vec4(c + 0.32 + 0.36 * fract(h.rg + n * vec2(0.618034, 0.754878)), (q - n) * P, fract(h.r * 5.31 + h.b * 3.7 + n * 0.569840)); }',
  'vec2 turn(vec2 p) { return vec2(0.79864 * p.x + 0.60182 * p.y, 0.79864 * p.y - 0.60182 * p.x); }', // 第二層轉 37 度，看不出格子
  'vec2 back(vec2 p) { return vec2(0.79864 * p.x - 0.60182 * p.y, 0.79864 * p.y + 0.60182 * p.x); }'];
const FRAGMENT = [
  'in vec4 vP, vC, vA, vF, vD, vS, vM, vW, vN, vR; flat in vec3 vAmb; flat in float vLum; out vec4 color;', ...tint('in'),
  '#if GALE', 'in vec4 vQ, vB; in vec2 vL;', '#endif', '#if HERO', 'in vec2 vH;', '#endif',
  'vec2 lay(vec2 p, vec4 M, vec4 I, float k) { vec2 q = waveUv(p, M), a = mix(texture(uWave, vec3(q, I.x)).ra, texture(uWave, vec3(q, I.y)).ra, I.z) * k - 0.5 * k; return vec2(a.x * M.x - a.y * M.y, a.x * M.y + a.y * M.x); }', // 一層浪的坡度（世界方向）
  '#if RAIN',
  'vec2 fine(vec2 p, float k) { vec2 q = waveUv(p, uM2), a = mix(texture(uChop, vec3(q, uI2.x)).ra, texture(uChop, vec3(q, uI2.y)).ra, uI2.z) * k - 0.5 * k; return vec2(a.x * uM2.x - a.y * uM2.y, a.x * uM2.y + a.y * uM2.x); }',
  'vec2 ringOf(vec2 g, float P) { vec4 d = dropAt(floor(g), P); vec2 v = g - d.xy; float r = length(v) + 1e-4; return v * ((textureLod(uDrop, vec2(min(r * 3.195, 1.0) * 0.984 + 0.008, (64.5 + 31.0 * d.z / P) / 96.0), 0.0).r - 0.502) * 2.0 / r * step(d.w, uRain.y) * (0.6 + 0.6 * d.w / uRain.y)); }',
  '#else',
  'vec2 fine(vec2 p, float k) { vec2 q = waveUv(p, uM2), a = texture(uWave, vec3(q, uI2.x)).ra * k - 0.5 * k; return vec2(a.x * uM2.x - a.y * uM2.y, a.x * uM2.y + a.y * uM2.x); }', // 最細那一層一秒換三十幾張，不用兩張混
  '#endif',
  '#if SURF', WAKE, '#endif',
  'void main() {',
  '#if GALE', `  { vec3 lit = uSunC.rgb * max(uSunD.y, 0.0); ${TINT} }`, '#endif',
  '  vec3 E = uEye.xyz - vP.xyz; float d2 = dot(E, E), iD = inversesqrt(d2), D = d2 * iD * uPx.w; vec3 V = E * iD; vec2 xz = vP.xz;',
  '  vec4 sh = vec4(1.0, 1.0, 1.0, 0.0); float off = 16.0, past = -1.0; if (vM.y > 0.0) { vec2 u = xz * uRect.zw; sh = textureLod(uShore, u, 0.0); off = sh.g * 32.0 - 16.0; u = abs(u - 0.5); past = max(u.x, u.y) - 0.5; }', // 沒查表＝深、離岸遠、旁邊沒東西。past：出了地圖多遠（幾分之幾張圖），負的＝還在圖裡
  '#if GALE', '  if (off < -0.7 && past < 0.0) discard;', '#endif', // 浪高時水面可能比碼頭高：陸地那一側不畫（也不能寫深度，不然會把碼頭上的人挖掉）
  '  vec2 w1 = vec2(0.0), s = lay(xz, uM0, uI0, vA.x); if (D < uPx.z) { w1 = lay(xz, uM1, uI1, vA.y); s += w1; } if (D < uFx.z && (HERO < 1 || uHero2.y < 3.0)) s += fine(xz, vA.z);',
  '  float cov = 0.0, up = vP.y - uLevel.x;',
  '  float near = sh.b * 8.0, dw = 9.0, milk = 0.0, lapF = 0.0, lapT = 0.0, lapB = 0.0, hot = 0.0, stir = 0.12, haze = 0.0; s += vN.xy;',
  // 撞牆的白沫：這一波、上一波散到哪查表（uLut：橫＝離牆幾格、直＝這一波過了幾成；四格＝兩波的白沫、兩波攪白的水），再加貼著牆的一圈；三種共用一次泡沫圖。am：兩波各多大，大的散得遠
  '  if (near < 6.5 && vM.y > 0.0) { dw = max(min(off, near + 0.5) + 0.45, 0.0); if (near < 0.8 || (max(vR.x, vR.y) > 0.02 && near * vR.z < 7.0)) {', // 小浪的時候只有貼牆那一圈要算
  '    vec3 gz = textureLod(uGust, xz * 0.115, max(vM.z - 2.1, 0.0)).rgb; float c = vW.x + LAP_EARLY, x = fract(c);',
  '    vec4 t = textureLod(uLut, vec2(near * (0.68 + 0.64 * gz.b) * vR.z * 0.12305 + 0.0078, x * 0.9844 + 0.0078), 0.0) * (fract(c * 0.5) < 0.5 ? vR.xyxy : vR.yxyx) * vec4(vec2(0.80 + 1.25 * gz.r), 1.0, 1.0); milk = min(t.b + t.a, 1.0);',
  // 彈回去的那道水脊：大浪才有，從牆邊往外走（一秒兩格），一段一段、彎彎的，兩側平滑收掉（不能有一條線）；脊上是攪白的水（青綠，不是蓋一層白紗），前坡微暗，頂上碎著幾點白
  '    float ru = (near - 8.6 * x + 0.1 - (gz.r - 0.5) * 2.4) * 1.15, re = max(1.0 - ru * ru, 0.0); re *= re * vR.w * clamp(1.9 * gz.g - 0.25, 0.0, 1.0); s -= vC.zw * (0.42 * ru * re); lapB = re * (0.16 - 0.34 * ru); milk = min(milk + 0.42 * re, 1.0);',
  // 小浪一下一下舔著牆：一波兩下，每一下散的樣子都不同
  '    float sw = hump(2.0 * c + 0.40).x * abs(fract(gz.g + floor(2.0 * c + 0.90) * 0.618034) * 2.0 - 1.0), C = max(max(t.r, t.g), clamp(1.0 - near / (0.10 + 0.62 * sw), 0.0, 1.0) * (0.14 + 0.62 * sw)); C = max(C, 0.40 * re * re) - 0.05; if (C > 0.0) {',
  `      vec2 q = (xz - vW.yz + (gz.rg - 0.5) * 0.12) * 0.25 + uLevel.w * vec2(${turns(-83)}, ${turns(61)}), f = textureLod(uFoam, q, vM.z).ra; vec2 dv = (V.xz - 0.5 * uSunD.xz) * 0.014; float e1 = textureLod(uFoam, q + dv, vM.z + 1.9).r, e2 = textureLod(uFoam, q - dv, vM.z + 1.9).r, e = 0.5 * (e1 + e2) - 0.5, m = textureLod(uMarble, q * 1.5 + 0.13, vM.z + 0.6).a;`,
  // 三層疊起來，C 還剩幾成：厚的（一團團、先從低的地方破洞）、蕾絲（越往外越細碎，加幾顆濺出去的小點）、乳白（水裡的氣泡，沒有邊）
  '      float a = clamp(C * 1.75 - 0.60 + e * 0.95 + (f.x - 0.5) * 0.5, 0.0, 1.0), lace = max(clamp(m * 1.54 + (f.x - 0.5) * 0.5 - 0.92 + C * 1.25, 0.0, 1.0) * min(C * 5.0, 1.0) * (0.5 + 0.5 * f.y), clamp(f.y * 9.0 - 8.1, 0.0, 1.0) * clamp(C * 1.76 - 0.08, 0.0, 0.8)); lapF = 1.0 - (1.0 - a * a * (3.0 - 2.0 * a) * (0.8 + 0.2 * f.y)) * (1.0 - lace * 0.8) * (1.0 - min(C * 1.7, 1.0) * (0.14 + 0.30 * gz.g + 0.14 * f.y)); lapT = 0.24 * (f.y - 0.5) + 1.05 * (gz.g - 0.5) + clamp((f.x - 0.5 - e) * 1.4, -0.55, 0.5) + clamp((e1 - e2) * 2.2, -0.65, 0.45) + 0.36 * clamp(C - 0.6, 0.0, 1.0); }', // lapT：明暗。團塊背著鏡頭、朝著光的那一側亮，朝鏡頭的那一側暗（糊過的那張圖，前後兩點相減）
  '    if (uGlow.a > 0.0) hot = lapF * (0.30 + 0.70 * exp(-4.0 * x) * min(t.r * 4.0, 1.0)) + 0.22 * min(t.b + 0.42 * re, 1.0) * (1.0 - x);', // 夜光：剛撞上那一刻最亮，一秒內暗下來；攪過的水留一點餘光。只有這一波自己的水會亮（t.r、t.b）：上一波剩的早就暗了，換下一波時才不會忽然亮起來、一條硬邊掃過去
  '  } }',
  '#if GALE',
  '  float thick = 0.93, lump = 0.0; vec2 xg = vec2(0.0), xf = xz;', // 白沫：厚薄（一整片白裡面要有明暗才不像貼紙）
  // 浪頭破掉：白沫從浪頂往前坡翻下來（前緣很利），浪走了以後留在水面上慢慢散開；哪一段會破看那一群浪多高（整片海一成以內是大塊白）。vQ：浪頂過去幾分之幾個浪（多 0.111）；vB：這一群夠不夠高
  '  s += vL; vec3 gn = textureLod(uGust, xz * vec2(0.017, 0.023), vM.z - 4.4).rgb - 0.5; xg = gn.yz + 0.5; vec4 q = fract(vQ + gn.x * 0.14324), ag = (q - 0.11141) * uFade * (1.0 + D * 0.006), br = clamp(vB + gn.y * 1.637, 0.0, 1.0) * clamp(q * 32.7 - 2.0, 0.0, 1.0), n1 = clamp(1.0 - 0.35 * ag, 0.0, 1.0), n2 = clamp(1.0 - 0.17 * ag, 0.0, 1.0); n1 *= n1; n1 *= n1 * br; n2 *= n2 * br;',
  '  float fresh = max(max(n1.x, n1.y), max(n1.z, n1.w)), old = max(max(n2.x, n2.y), max(n2.z, n2.w));',
  '#if HERO', '  float wall = min(vH.y * 0.35, 1.0), top = wall * (1.0 - smoothstep(0.2, 2.8, vH.x + gn.x * 2.4 + gn.y * 1.6)) * smoothstep(-6.0, 0.5, vH.x); fresh = max(fresh, top * 0.95); old = max(old, top * 0.45); xf += uHero.zw * up * wall; milk *= 1.0 - wall; lapF *= 1.0 - wall;', '#endif', // 拍牆的碎沫是從正上方貼的，浪牆立起來就收掉（不然拉成一條條直的）。浪牆：浪頂翻白、背面很快碎成絲（俯視才看得到背面，整片白就不像浪）；泡沫貼著立起來的那一面，不是從正上方投下來拉長
  // 順風的泡沫絲：像大理石紋，跟著水面走、不閃，破過浪的地方最密。海況不大時沒有絲（uOpenK.w＝0）→ 用整張圖的平均值，不讀圖；70 格外第二層看不出來，也用平均值
  '  vec2 m1 = vec2(0.16, 0.148), m2 = vec2(0.2); if (uOpenK.w > 0.0) { vec2 wq = vec2(dot(xf, uGale.xy), dot(xf, vec2(-uGale.y, uGale.x))) + gn.yx * vec2(2.0, 1.5) - vec2(uLevel.w * 0.32, 0.0); m1 = mix(m1, textureLod(uMarble, wq * vec2(0.0208333, 0.0416667), vM.z - 2.6).ra, uOpenK.w); if (D < 70.0) m2 = mix(textureLod(uMarble, wq * vec2(0.0555556, 0.1111111) + 0.37, vM.z - 1.2).ra, m2, max(smoothstep(45.0, 70.0, D), 1.0 - uOpenK.w)); }',
  // lip：小浪朝風那一面很陡就翻白，一道一道細白邊
  '  float lip = clamp(0.86 * gn.z - 3.9 * dot(s, uGale.xy) - 0.9, 0.0, 1.0), silk = uGale.z * ((0.42 + 1.1 * gn.z + 0.55 * old) * (m1.r + m2.r * 0.40) + (m1.g * 0.6 + m2.g * 0.4) * (0.15 + 0.9 * old)); cov = uGale.w * (fresh * 1.30 + lip * (0.30 + 0.75 * m1.g + 0.5 * m2.r) + 0.45 * old * m1.g);',
  // 大浪撞完，牆前一大片是白的：剩得越少，破的洞越大，留下順著風一條一條的（條寬約一格、長三四格）；洞裡先是攪白的青綠水，慢慢變回深綠
  '  if (vP.w > 0.01) { vec2 wp = vec2(dot(xf, uGale.xy), dot(xf, vec2(-uGale.y, uGale.x))) + gn.yx * vec2(3.0, 2.2); vec3 ss = textureLod(uGust, wp * vec2(0.040, 0.150), max(vM.z - 1.7, 0.0)).rgb - 0.5; cov = max(cov, clamp(vP.w * 1.75 - 0.42 + (ss.r * 1.5 + ss.g * 0.8) * (1.25 - 0.8 * vP.w), 0.0, 1.3)); milk = max(milk, min(vP.w * 1.3, 0.9)); lump = clamp(0.8 * ss.b + 0.4 * ss.r, -0.12, 0.25) * min(vP.w * 2.0, 1.0); }',
  '#endif',
  '#if SURF',
  // 沙灘的拍岸浪：soft 這裡多像沙灘、col 水有多厚。越大的浪越早破；浪頭過了以後留一片碎沫，慢慢散
  '  float soft = 0.0, col = 8.0; if (sh.a > 0.1) { soft = clamp(sh.a * 3.125 - 0.4375, 0.0, 1.0); col = max(sh.r * sh.r * 16.0 + up, 0.0); if (off < 17.0 && off > -2.0) {',
  '    vec4 sf = surf(vW.w, vM.w, off, vW.x); s += vW.yz * sf.y; float y = sf.z, z = max(y, 0.0), br = min(1.6 + 2.75 * sf.w - 0.5 * off, 1.0);',
  '    if (br > 0.0 && y > -0.55) { stir += 0.75 * exp(-0.7 * z); cov = max(cov, br * soft * (1.0 - 0.55 * smoothstep(24.0, 70.0, D)) * clamp(col * 4.5 - 0.09, 0.0, 1.0) * min(y * 1.5 + 0.825, 1.0) * (exp(z * (0.5 * sf.w - 1.13)) + max(0.38 - 0.0776 * z, 0.0))); } } }', // 平視遠處：浪頭慢慢淡成碎沫，不是一塊塊孤立的白
  // 主角走過的水（uGlow.xyz＝圍住它的圓；uTrod＝走過的點，新的在前：x, z, 幾秒前, 接不接得到下一點）。腿前面推起一小撮水，兩道小浪往兩邊散（V 字），腿後拖一條攪白的水：越後面越寬、越破，邊緣跟著化開——碎沫先收掉，剩一層越來越淡的（haze），不是一塊塊剪下來的紙片。白天是碎泡，夜光海同一條水發藍光
  // 實片：youtube 9jTF5FSX2Ko 0:02.84～0:03.92（腿兩側先一道細亮線，0.24 秒後腳跟後面成片，0.7 秒裂成三四塊，1.1 秒剩一半）、PywoPWQ-CXc 0:08.0～0:16.3（拖在腳後 1～4 個腳長，長條、斷成兩三團）、q2JSWzhT7Z8 0:12.8（腿是黑的，光貼著一側往外散成雲絮）
  '  if (off < 9.0 && dot(xz - uGlow.xy, xz - uGlow.xy) < uGlow.z) { vec2 n; vec4 trod = wake(xz, V.xz, n); float best = trod.x, age = trod.y, ahead = trod.z;',
  `    if (age < ${f3(TRAIL.life)}) { float r = sqrt(best), left = 1.0 - age * ${f3(1 / TRAIL.life)}, start = min(0.3 + age * 9.0 + ahead, 1.0); n /= max(r, 1e-3); start *= trod.w; vec3 g1 = textureLod(uGust, xz * 0.21, max(vM.z - 1.2, 0.0)).rgb - 0.5, g2 = textureLod(uGust, xz * 0.83 + 0.3, max(vM.z + 0.7, 0.0)).rgb - 0.5; float rag = g1.r * 1.3 + g2.r * 0.9;`,
  `      float y = (r - 0.14 - ${f3(TRAIL.arm)} * age + rag * 0.45 * age) * 4.0, arm = exp(-y * y) * left * left * start; s -= n * (y * arm * 0.95);`,
  '      float w = 0.18 + 0.50 * age, k = smoothstep(0.0, 1.0 + 0.8 * age, 1.30 - r / w + rag * (0.45 + 1.2 * age)) * mix(1.0, smoothstep(-0.35, 0.95, 0.5 + g1.g * 1.7 + g2.g * 0.9), min(age * 1.2, 1.0)) * start, lit = min(uGlow.a, 1.0), young = 1.0 - smoothstep(0.10, 1.0, age);',
  '      cov = max(cov, max(k * young * 1.25, arm * (0.50 + g2.b)) * mix(0.62, 1.0, lit)); haze = k * left * left * (0.75 + 0.8 * g2.b) * mix(0.34, 0.50, lit); stir += 1.5 * k + 0.9 * arm; hot = max(hot, 0.34 * exp(-1.4 * best / (w * w)) * (0.65 + 1.3 * g1.b) * left * start); } }',
  '#endif',
  '#if RAIN',
  // crest：圈的迎光面。大浪滿是泡沫，水圈本來就看不見 → 海況 0.75 以上不算（水花照畫）
  '  float crest = 0.0; if (D < 16.0 && (GALE < 1 || uStorm.x < 0.75) && (HERO < 1 || uHero2.y < 0.5)) { vec2 k = ringOf(xz * 0.869565, 1.0) * (1.0 - smoothstep(9.0, 16.0, D)); if (D < 11.0) k += back(ringOf(turn(xz) * 1.25, 0.8)) * (1.0 - smoothstep(7.0, 11.0, D)); k *= min(0.45 + 0.55 * uFx.x, 1.0) * (GALE > 0 ? 1.0 - smoothstep(0.5, 0.75, uStorm.x) : 1.0); s += k * 1.75; crest = dot(k, V.xz) * inversesqrt(max(dot(V.xz, V.xz), 1e-8)); }',
  '#endif',
  // 平均菲涅爾（形狀照 Bruneton 2010，換成只用乘法的近似）：有浪就沒那麼像鏡子。斜著看時，看得到的多半是「朝向你」的小浪面 → 倒影往高處的天空偏（tilt；vC.x＝粗糙度×平視的份量）
  '  float vs = V.y - dot(s, V.xz), face = max(vs, 0.0), f1 = 1.0 - clamp(face * (HERO > 0 ? inversesqrt(1.0 + dot(s, s)) : 1.0 - 0.5 * dot(s, s)), 0.0, 1.0), f2 = f1 * f1, F = 0.02 + f1 * f2 * mix(f2, 1.0, vF.x) * vF.y, r = vC.x, r2 = r * r, tilt = face + r2 * (1.25 * r + face) / (r2 + face * (0.9 * r + face));',
  // 反射方向直接換成倒影圖（立體投影）上的位置：反射向量不必單位化，只除一次
  '  vec2 sv = s - V.xz * ((tilt - vs) * vC.y); float nn = 1.0 + dot(sv, sv), t2 = 2.0 * tilt; vec3 refl = textureLod(uSkyR, 0.5 - (t2 * sv + nn * V.xz) * (0.4762 / (nn * (1.0 - V.y) + t2)), vF.z).rgb; refl *= refl;',
  '#if TIER',
  // 牆與船的倒影：查「最近的硬東西在哪個方向、多高、什麼顏色」，把它當一面直立的牆，看反射線會不會打到；大浪的海面太亂，映不出來
  '  if (vM.x > 0.0) { float k = t2 / nn, ry = max(k - V.y, 0.03); vec2 R = -k * sv - V.xz, uv = xz * uRect.zw; vec3 mi = textureLod(uMir, uv, 0.0).rgb; vec2 mv = (mi.xy - 0.5) * 40.0; float md = length(mv), rh = max(length(R), 1e-3), face = dot(R / rh, mv / max(md, 1e-3)), run = max(md, 0.15) / max(face, 0.04), hit = run * ry / rh, soft = run * (vC.x * sqrt(vC.y) * 1.8 + 0.10) + 0.45, c = (1.0 - smoothstep(mi.z * 16.0 - soft, mi.z * 16.0 + soft, hit)) * smoothstep(0.04, 0.40, face) * (1.0 - smoothstep(13.0, 19.0, md)) * (GALE > 0 ? 1.0 - smoothstep(0.35, 0.6, uStorm.x) : 1.0);',
  '    if (c > 0.01) { vec3 tn = textureLod(uTone, uv, 0.0).rgb; refl = mix(refl, tn * tn * (vAmb * 0.95 + uSunC.rgb * 0.10), c * 0.92 * (1.0 - uNet.w)); } }',
  '#endif',
  // 水的顏色。往下看時沒有天空倒影，看到的全是水裡散出來的光：亮一點、藍一點（vD），浪面的明暗也要明顯一點，不然俯視是一片深灰（vC.z）
  '  float su = dot(s, uSunD.xz); vec3 body = vD.rgb * ((1.25 - 0.5 * f1) * clamp(1.0 - su * (0.6 - 0.3 * V.y), 0.7, 1.4) * (1.0 + 1.1 * vN.z + lapB)); float al = 1.0, foam = 0.0;',
  '#if TIER', '  if (uNet.z > 0.0 && V.y > 0.2) { vec2 q = (xz + s * 0.5 - V.xz * (1.8 / V.y)) * 0.19, a = textureLod(uCau, vec3(q, uNet.x), max(vM.z - 2.4, 1.2)).ra, b = textureLod(uCau, vec3(mat2(0.74, 0.67, -0.67, 0.74) * q * 1.31 + 0.3, uNet.x), max(vM.z - 2.0, 1.2)).ra; float k = min(mix(a.x, a.y, uNet.y), mix(b.x, b.y, uNet.y)); body *= 1.0 + uNet.z * smoothstep(0.2, 0.7, V.y) * (k * k * 5.0 - 0.5); }', '#endif',
  '  body = mix(body, vOld * 1.15, milk * 0.62);',
  '#if GALE', '  { float b2 = min(0.5 - 0.5 * uSunD.y + 0.263 * su * (1.9 + 3.8 * V.y * V.y), 1.0); body += vec3(0.02, 0.22, 0.18) * uSunC.rgb * (vD.w * b2 * b2 * b2); }', '#endif', // 浪尖透光
  // 看不看得到底：夠深就完全不透明，那些海底才能不送。斜著看淺水時視線會落在沒有送的海底：那裡鋪著一片黑底（odin-sea.mjs seaPit），不會透出天空
  '  float Tm = 0.0; if (vM.y > 0.0) { Tm = max(exp(-(sh.r * sh.r + max(up, 0.0) * 0.0625) * uKd.w * (1.61 - 0.21 * V.y)) * 1.1 - 0.1, 0.0);',
  '#if SURF', '    F *= 1.0 - soft * max(1.0 - 4.0 * col, 0.0);', '#endif', // 沙灘最邊上的水很薄，不當鏡子
  // 牆在水裡的那一截：看過去的視線在水裡走多遠才碰到牆，越遠越看不到；攪白的水擋住它
  '    if (dw < 2.4) { Tm *= 1.0 - dot(vC.zw, vC.zw) * clamp(1.6 - 2.0 * dw, 0.0, 1.0); float run = dw / max(dot(V.xz, vC.zw), 0.04), deep = run * V.y / max(sh.r * sh.r * 16.0, 0.3); Tm = max(Tm, exp(-1.1 * run * (1.0 + V.y)) * (1.0 - milk) * clamp(2.2 - 2.4 * deep, 0.0, 1.0)); }',
  // 陸地那一側的圖外沒有海：填天空低處的顏色（透明的話，斜著看過去會看到更遠那片黑底，海平線下一塊黑）；圖外也沒有海底，淺水不透
  '    if (past > 0.0) { if (off < 0.0) { color = vec4(uAir.rgb, 1.0) * uFx.y; return; } Tm = 0.0; } }',
  '#if GALE || SURF', '  cov = min(cov, GALE > 0 ? 1.4 : 1.0);', // 破掉的浪頭、拍岸浪的白沫；風平浪靜的碼頭只有拍牆那一種（lapF）
  // 份量不到一成：碎沫圖要夠白（0.9 以上，千分之六的點）才看得到一點，不讀
  '#if GALE', '  if ((cov > 0.1 && D < 130.0) || (silk > 0.01 && D < 42.0)) { vec2 gf = xg;', '#else', '  if (cov > 0.1 && D < 130.0) { vec2 gf = textureLod(uGust, xz * vec2(0.017, 0.023), vM.z - 4.4).gb, xf = xz;', '#endif',
  `    vec2 fa = textureLod(uFoam, xf * 0.21 + gf * 0.06 + uLevel.w * vec2(${turns(14)}, ${turns(7)}), vM.z - 0.3).ra, fb = TIER > 0 && uNet.w < 1.0 ? mix(textureLod(uFoam, xf * 0.39 - gf.yx * 0.09 + uLevel.w * vec2(${turns(-20)}, ${turns(13)}), vM.z + 0.6).ra, fa, uNet.w) : fa; float fn = fa.r * 0.6 + fb.r * 0.32 + fb.g * 0.08; foam = clamp((fn - 1.0 + cov) * 1.82, 0.0, 1.0) * min(cov * 10.0, 1.0) * (0.7 + 0.3 * fb.g); foam *= 0.6 + 0.4 * foam;`,
  '#if GALE', '    thick = 0.62 + 0.62 * fn + lump; silk *= mix(1.0, 1.55 * clamp(2.4 * fn - 0.65, 0.0, 1.0), clamp(1.466 - 0.0379 * D, 0.0, 1.0));', '#endif', // 近看：絲是一粒一粒的泡沫排成的，不是一抹白煙
  '  }',
  // 遠處看不清一塊塊，照份量變白；剛破過的水裡有氣泡，透出一點青；大浪的海暗而濁：倒影褪掉天的褐色、壓暗（NOAA 照片 wea00816：近處的海只有天的一半亮，偏灰綠）
  '  foam = mix(foam, min(cov, 1.0) * 0.75, clamp(D * 0.0118 - 0.53, 0.0, 1.0));',
  '#endif',
  '#if GALE', '  stir += fresh; foam = max(foam, clamp(silk, 0.0, 0.88)); body = mix(body, vOld, clamp(old, 0.0, 1.0) * 0.30); refl = mix(refl, dot(refl, vec3(0.3, 0.5, 0.2)) * vec3(0.50, 0.70, 0.69), 0.9 * uStorm.x);', '#endif',
  '#if SURF', '  foam = max(foam, haze);', '#endif', '#if GALE || SURF', '  hot = max(hot, foam * min(stir, 1.0));', '#endif',
  '  foam = max(foam, lapF);',
  '#if RAIN', '  foam = max(foam, vS.x);', '#endif', // 遠處一朵一朵看不清了，合成一層淡淡的白
  '  float veil = foam * 0.9; vec3 lin = mix(body * (1.0 - Tm), refl, F); al -= (1.0 - F) * Tm * (1.0 - veil);',
  // 太陽／月亮的波光：只有波光那一帶才算（vS.xy＝平的水面離「剛好反射到眼睛」差多少坡度）；太亮時收一點，留住光的顏色。外圍一圈淡淡的光暈：沒有它，近處是一塊塊死白的碎片
  '#if RAIN', '  lin += vAmb * (0.55 * max(crest - 0.03, 0.0));', '#else', '  vec2 dz = vS.xy + s; float dd = dot(dz, dz) * vS.w; if (dd < 20.0) { float e = (exp(-dd) + 0.05 * exp(-dd * 0.2)) * vS.z; e /= 1.0 + e * vLum; lin += uSunC.rgb * e; al = max(al, min(e * vLum * 1.4, 1.0)); }', '#endif',
  '  lin = mix(lin, (lapF > 1e-3 ? mix(vFoam, min(vFoam * 1.45, vec3(0.86, 0.90, 0.91)) * mix(vec3(0.30, 0.47, 0.53), vec3(1.0), smoothstep(-0.9, 0.45, lapT - 0.7 * su)), lapF / foam) : vFoam)', '#if GALE', '    * mix(1.0, thick, min(uStorm.x * 5.0, 1.0))', '#endif', '    , veil);', '  if (uGlow.a > 0.0) { lin += shine(hot); al = max(al, min(uGlow.a * hot, 1.0)); }', // 夜光只加在剛被攪動的白沫上（薄的邊緣比一整團亮）；靜水 hot＝0，一點都不亮
  '  color = vec4(sqrt(min(lin, al) * al) * vA.w + uAir.rgb * vF.w, al * vA.w + vF.w);', '  if (past > 0.0) color = mix(vec4(uAir.rgb, 1.0) * uFx.y, color, clamp(max(1.0 - 16.0 * past, off * off * 0.004), 0.0, 1.0));', // 岸線出了地圖就慢慢化進空氣裡，不會一條筆直的白線接到海平線。存的是開根號的顏色、已乘上不透明度；遠處的空氣和天空低處同一個顏色。vA.w、vF.w：和原廠水交疊時一起變淡
  '}'];
// 海面一支。TIER 0＝省電（沒有牆的倒影、泡沫一層）、SURF 有沙灘、RAIN 下雨、GALE 有長浪、HERO 正在打玩家的那一道浪（只在那幾秒用這一支）
const flags = o => [...Object.entries({ TIER: 1, SURF: 0, RAIN: 0, GALE: 0, HERO: 0, ...o }).map(([k, v]) => `#define ${k} ${Number(v)}`), `#define HTALL ${o.HERO ? 'heroD.y' : '0.0'}`];
export const stormTop = () => [...HEAD, ...flags({ GALE: 1, HERO: 1 }), ...SHARED]; // 撞牆的水、白霧（odin-sea-crash.mjs crashCode）共用的那一段
export function seaCode({ tier = 1, surf = 0, rain = 0, gale = 0, hero = 0 } = {}) {
  const top = [...HEAD, ...flags({ TIER: tier, SURF: surf, RAIN: rain, GALE: gale, HERO: hero }), WOB, ...SHARED, ...LAP, ...(surf ? [...SURF, ...ROLL] : LAPS)];
  return [[...top, ...VERTEX].join(NL), [...top, 'uniform sampler2DArray uCau;', ...(rain ? DROP : []), ...FRAGMENT].join(NL)];
}
// 雨打在海上的水花：一顆一個點（gl_VertexID 算出是哪一層、哪一格），沒有頂點緩衝、不用上傳、一次畫完。只排在鏡頭看得到的扇形裡；格子跟著世界走，鏡頭移動時不會滑
// uLay：0～4 (格寬, 幾秒一輪, 這層從第幾個點開始, 略過前面幾格)、5～9 (從多遠, 到多遠, 最小, 最大)、10～11 兩種格子的扇形。太小的補到 3 像素、改用淡一點；海面寫了深度，水花往鏡頭這邊挪一點才不會被自己腳下的水切掉
export function splashCode() {
  const top = [...HEAD, ...flags({ GALE: 1 }), ...SHARED, ...DROP];
  return [[...top, 'uniform vec4 uLay[12]; flat out vec4 vA; flat out vec4 vR; flat out vec3 vC;',
    'float startOf(float i, float w) { return floor(0.5 * w * i * (i - 1.0) + 4.0 * i + 1e-3); }',
    'void main() {',
    '  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; vA = vR = vec4(0.0); vC = vec3(0.0);',
    '  int v = gl_VertexID, l = v < int(uLay[1].z) ? 0 : v < int(uLay[2].z) ? 1 : v < int(uLay[3].z) ? 2 : v < int(uLay[4].z) ? 3 : 4; vec4 A = uLay[l], B = uLay[l + 5], F = l == 1 ? uLay[11] : uLay[10];',
    '  float id = float(v) - A.z + A.w, b = 4.0 - 0.5 * F.w, i = floor((sqrt(b * b + 2.0 * F.w * id) - b) / F.w); if (id < startOf(i, F.w)) i -= 1.0; else if (id >= startOf(i + 1.0, F.w)) i += 1.0;',
    '  vec2 e = (l == 1 ? turn(uEye.xz) : uEye.xz) / A.x; if (F.x < 0.5) e = e.yx; float al = floor(e.x) + F.y * i, si = floor(e.y + abs(al + 0.5 - e.x) * F.z - 1.5) + id - startOf(i, F.w);',
    '  vec4 d = dropAt(F.x < 0.5 ? vec2(si, al) : vec2(al, si), A.y); float life = uRain.w * (l < 2 ? 1.0 : 0.8), u = d.z / life; if (u >= 1.0 || d.w > uRain.y) return;', // 這一格這一刻沒有水花
    '  vec2 p = d.xy * A.x; if (l == 1) p = back(p); float r = distance(p, uEye.xz), near = smoothstep(B.x - 0.12 * B.x, B.x + 0.12 * B.x + 0.01, r) * (1.0 - smoothstep(B.y * 0.8, B.y, r)); if (near <= 0.0) return;',
    '  vec4 sh = textureLod(uShore, (p - uRect.xy) * uRect.zw, 0.0); if (sh.g < 0.505 || sh.b < 0.02) return;', // 陸地、木樁裡面沒有水
    '  float gap = max(r * uGrid.w / SEGS, min(max(r - uGrid.x + uGrid.y, uGrid.y) * uRing.x, uRing.z)), h = seaHigh(p, r, gap); if (uStorm.x + uLong.w > 0.0) { vec4 a, b; h += bigSea(p, gap, sh, textureLod(uOpen, p * uOpenK.xy, 0.0).r, a, b).x; }', // 和海面網格同一個高度
    '  vec4 q = uVP * vec4(p.x, -uLevel.x - h, p.y, 1.0); if (q.w < 1.6) return; near *= smoothstep(1.6, 3.0, q.w);',
    '  float k = fract(d.w * 7.77), big = d.w / max(uRain.y, 0.01), s = mix(B.z, B.w, big * big) * min(0.42 + 0.58 * uRain.x, 1.12), S = s * uPx.y * uPx.x * 0.5 / q.w, m = max(S, 3.0);',
    '  vec3 w3 = vec3(p.x, uLevel.x + h, p.y), to = w3 + normalize(uEye.xyz - w3) * 0.8; vec4 z = uVP * vec4(to.x, -to.y, to.z, 1.0); q.z = z.z / z.w * q.w;',
    '  q.y += 0.36 * m * 2.0 / uPx.x * q.w; gl_Position = q; gl_PointSize = m;',
    '  float kind = l == 2 ? (k < 0.7 ? 3.0 : 2.0) : l == 4 ? (k < 0.5 ? 0.0 : 2.0) : floor(k * 3.0), lean = (fract(d.w * 31.3) - 0.5) * 0.5; vA = vec4(floor(u * 16.0), kind, fract(d.w * 13.7) < 0.5 ? 1.0 : 0.0, near * uFx.y * min(1.0, S * S / 9.0) * (0.85 + 0.75 * smoothstep(8.0, 40.0, r))); vR = vec4(cos(lean), sin(lean), 0.0, 0.0);',
    '  vec3 am = textureLod(uSkyR, vec2(0.5), 7.0).rgb; am *= am; am = mix(am, vec3(dot(am, vec3(0.3, 0.5, 0.2))), 0.69); vC = sqrt(clamp(vec3(0.90, 0.95, 1.0) * (am * 2.3 + vec3(0.007, 0.011, 0.020) + uSunC.rgb * max(uSunD.y, 0.0) * 0.6), 0.0, 1.0)); vC = mix(vC, uAir.rgb, 1.0 - exp(-r * uAir.a));',
    '}'].join(NL),
  [...HEAD, 'flat in vec4 vA; flat in vec4 vR; flat in vec3 vC; out vec4 color;',
    'void main() {',
    '  vec2 q = gl_PointCoord - vec2(0.5, 0.86); q = vec2(q.x * vR.x + q.y * vR.y, q.y * vR.x - q.x * vR.y) + vec2(0.5, 0.86); if (vA.z > 0.5) q.x = 1.0 - q.x; if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) discard;',
    '  vec2 a = min(texture(uSplash, (vA.xy + q) * vec2(0.0625, 0.25)).ra * vA.w, 1.0); if (a.g < 0.01) discard; color = vec4(vC * a.r, a.g);',
    '}'].join(NL)];
}
// 浪拍上碼頭的水簾：沿著牆立起來的網格，一段牆（2 格）一份、前後五層。每一點照自己那一刻的拋物線往上衝、往外拋、落回海面，全部由海面同一個時鐘算（不記東西）；沿牆晚一點點撞上，看起來就是撞擊點沿著牆跑過去
// 圖（uLut，離線算好，tools：crown_sim.py）攤成「沿牆 × 拋多快」：同一顆水在圖上不動，網格拉長它就跟著拉長。R、G、B＝剛竄起來、到頂、快落完蓋住幾成，A＝明暗；上半張水簾、下半張碎塊與水珠
// aW＝(牆點 x, z, 朝哪：0 東 1 西 2 北 3 南, 兩端往旁邊偏：轉角兩片取中間角才接得起來)；aG＝(沿牆 0～1, 拋多快 0～1, 第幾層)
export const CROWN = Object.freeze({ cols: 4, rows: 8, grav: 13, layers: Object.freeze([[1.00, 0.030, 0.05, 0.00, 0, 0.00], [1.14, 0.065, 0.10, 0.13, 1, 0.01], [0.82, 0.095, 0.13, 0.41, 0, 0.03], [1.00, 0.150, 0.18, 0.67, 1, 0.04], [0.58, 0.180, 0.20, 0.77, 0, 0.02]]), side: Object.freeze([0.25, 0.75]) }); // 每層：多快、往外拋幾成、離牆幾格起、圖從哪開始、上半張還是下半張、晚幾秒。side：和牆垂直的兩片站在這段牆的哪裡，沿著牆看過去時才畫（平行牆的那幾層側看只剩一條線）
export function crownMesh({ cols: wide, rows, layers, side } = CROWN) { // 一段牆的網格：由裡（貼著牆）到外
  const at = [], ids = []; [...layers, ...side].forEach((_, l) => { const cols = l < layers.length ? wide : 2; const base = at.length / 3; for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) at.push(c / cols, r / rows, l); for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const a = base + r * (cols + 1) + c, b = a + cols + 1; ids.push(a, a + 1, b, b, a + 1, b + 1); } });
  return [new Float32Array(at), new Uint16Array(ids)];
}
export const crownCode = () => [[...HEAD, ...flags({ GALE: 1 }), WOB, ...SHARED, ...LAP, ...LAPS, `#define GRAV ${f3(CROWN.grav)}`, `#define LAYERS ${CROWN.layers.length}`, `#define COLS ${f3(CROWN.cols)}`, `const float SIDE[${CROWN.side.length}] = float[](${CROWN.side.map(f3).join(', ')});`, `const vec3 LA[${CROWN.layers.length}] = vec3[](${CROWN.layers.map(l => `vec3(${l.slice(0, 3).map(f3).join(', ')})`).join(', ')}), LB[${CROWN.layers.length}] = vec3[](${CROWN.layers.map(l => `vec3(${l.slice(3).map(f3).join(', ')})`).join(', ')});`,
  'layout(location = 0) in vec4 aW; layout(location = 1) in vec3 aG; out vec4 vQ; out vec4 vC; out vec2 vT;',
  'void main() {',
  '  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vC = vec4(0.0); vT = vec2(0.0); int l = int(aG.z + 0.5); bool side = l >= LAYERS; float o = side ? aG.x : 0.0, u = side ? SIDE[l - LAYERS] : aG.x, q = aG.y; vec3 A = side ? vec3(1.04 - 0.36 * o, 0.17 * o, 0.04 + 0.45 * o) : LA[l], B = side ? vec3(0.31 * float(l) + 0.17 * o, float(l - LAYERS), 0.02) : LB[l];',
  // 這段牆現在沒有水花、在背後、遠到看不清（一格不到 7 點）：整段在這裡就丟掉，不讀圖
  '  float c0 = uLevel.w / uSurf.y + lapPhase(aW.xy) + LAP_EARLY, big = uLap.w * max(lapAmp(lapRow(aW.xy), floor(c0)) - uLap.z, 0.0) * 1.45, near0 = distance(aW.xy, uEye.xz); if (big < 0.05 || fract(c0) * uSurf.y > 2.4 * sqrt(2.0 * big / GRAV) + 0.35 || (uVP * vec4(aW.x, -uLevel.x, aW.y, 1.0)).w < -2.5 || near0 * uEye.w > 0.14) return;',
  '  vec2 n = aW.z < 1.5 ? vec2(1.0 - 2.0 * aW.z, 0.0) : vec2(0.0, 5.0 - 2.0 * aW.z), T = abs(n.yx); float e1 = floor(aW.w / 3.0), e0 = aW.w - e1 * 3.0 - 1.0, over = 0.0; e1 -= 1.0;',
  '  if (!side) { float a = step(e0, -0.5), m = COLS - a - step(0.5, e1); u = (u * COLS - a) / m; over = max(max(-u, u - 1.0), 0.0) * m; }', // 外凸的牆角：那一頭最後一欄伸到角外、淡到沒有，兩片交叉著疊過去，看不出接縫
  '  vec2 p = aW.xy + T * (u * 2.0 - 1.0), d; { float v = clamp(u, 0.0, 1.0); d = n + T * (e0 * (1.0 - v) * (1.0 - v) + e1 * v * v); }',
  '  float s = p.x + p.y, c = uLevel.w / uSurf.y + lapPhase(p), e = c + LAP_EARLY, k = floor(e), row = lapRow(p), open = textureLod(uOpen, p * uOpenK.xy, 0.0).r, share = 0.55 + 0.45 * open, t = (e - k) * uSurf.y - B.z;',
  '  float peak = lapPeak(s, k) + 0.07 * sin(s * 2.3 + k * 1.3 + aG.z * 1.7), tall = uLap.w * max(lapAmp(row, k) * share - uLap.z, 0.0) * peak, V = max(sqrt(2.0 * GRAV * tall) * A.x, 0.4), age = t * GRAV / V;',
  // 剛冒出來時只看得到最先衝出去的那一截，後面的還在水裡：圖不會被壓扁成橫線；到半路整張都出來了，之後才跟著拉長
  '  float a = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(1.75, 2.1, age)) * smoothstep(0.08, 0.35, tall) * (1.0 - smoothstep(0.08, 0.14, near0 * uEye.w)); if (t < 0.0) t = age = 0.0; a *= 1.0 - over; float y = V * q * t - 0.5 * GRAV * t * t, off = A.z + A.y * V * (0.35 + 0.65 * q) * t * (1.0 + 0.25 * sin(s * 1.3 + k * 3.1 + aG.z * 2.0));',
  '  vec3 E = normalize(uEye.xyz - vec3(p.x, uLevel.x + 0.5 * tall, p.y)); a *= side ? smoothstep(0.55, 0.88, abs(dot(E.xz, T))) * (1.0 - smoothstep(0.4, 1.0, o)) : smoothstep(0.03, 0.20, abs(dot(E.xz, n))); if (side && abs(dot(E.xz, T)) < 0.56) return;',
  '  float D = distance(p, uEye.xz); vec3 w = vec3(p.x, uLevel.x + seaHigh(p, D, 0.5) + lap(0.0, c, row).x * share + tide(p + n * 0.6, 0.5, open) + max(y, -1.5), p.y); w.xz += d * off + T * (0.10 * sin(s * 1.7 + k * 1.9 + q * 2.0) * t * (1.0 - abs(e0) * (1.0 - u) - abs(e1) * u));',
  '  gl_Position = uVP * vec4(w.x, -w.y, w.z, 1.0); if (l > 2 && !side) a *= 1.0 - 0.85 * smoothstep(0.85, 1.35, age); vQ = vec4(s * 0.15625 + B.x + k * 0.37, (1.0 - q) * min(age * 2.0, 1.0) * clamp(tall * A.x * A.x * 0.55, 0.25, 1.0) * 0.5 + 0.5 * B.y, age, a * uFx.y * smoothstep(1.2, 2.6, gl_Position.w)); vT = vec2(B.y, y);',
  '  vec3 am = textureLod(uSkyR, vec2(0.5), 7.0).rgb; am *= am; am = mix(vec3(dot(am, vec3(0.3, 0.5, 0.2))), am, 0.77); vC = vec4(sqrt(clamp(vec3(0.90, 0.94, 0.96) * (am * (2.0 + 1.2 * uStorm.x) + uSunC.rgb * max(uSunD.y, 0.0) * 0.75), 0.0, 1.0)), 1.0 - exp(-D * uAir.a));',
  '}'].join(NL),
[...HEAD, 'in vec4 vQ; in vec4 vC; in vec2 vT; out vec4 color;',
  'void main() { vec4 t = texture(uLut, vec2(vQ.x, clamp(vQ.y, 0.5 * vT.x + 0.004, 0.5 * vT.x + 0.496))); float a = vQ.z, cov = (a < 1.0 ? mix(t.r, t.g, clamp((a - 0.45) * 1.818, 0.0, 1.0)) : mix(t.g, t.b, clamp((a - 1.0) * 1.667, 0.0, 1.0))) * vQ.w; cov *= clamp(vT.y * 3.4 + (0.75 * t.a - 0.15) * clamp(3.4 - 3.0 * a, 0.0, 1.0), 0.0, 1.0); if (cov < 0.01) discard;',
  '  float low = clamp(1.0 - vT.y * 1.5 + max(a - 1.0, 0.0) * 2.0, 0.0, 1.0); vec3 c = vC.rgb * mix(vec3(0.62, 0.78, 0.82), vec3(1.0), clamp(cov * 1.5 + 0.1 + low + vT.x, 0.0, 1.0)) * mix(vec3(0.50, 0.60, 0.65), vec3(1.0), max(t.a, low)); c = sqrt(c * c + shine(0.95 - 0.45 * min(a, 1.0))); c = mix(c, uAir.rgb, vC.a); color = vec4(min(c, 1.0) * cov, cov); }'].join(NL)];
// 天空倒影小圖：天空自己的那一段（odin-sky.mjs SKY_SHADERS），換一個 main：整個上半球攤在一張圓盤上（立體投影，不用 atan），再做縮圖＝不同粗糙度的倒影。顏色濃一點點（像戴偏光鏡看海）在這裡就調好；存的是開根號的值
export const mirrorCode = sky => [sky.vertex, sky.fragment.slice(0, sky.fragment.indexOf('void main()')) + ['uniform vec4 uAmb;', 'void main() {',
  '  vec2 p = vNdc * 1.05; float r2 = dot(p, p); vec2 q = p * 2.0 / (1.0 + r2); float h = (1.0 - r2) / (1.0 + r2); if (h < 0.0) { h = 0.0; q = normalize(p); }',
  '  vec3 s = sky(vec3(q.x, -h, q.y), h, 0.0); s = uAir.a > 0.0 ? mix(uAir.rgb, s, smoothstep(0.0, uAir.a, h)) : s; s *= s; s = max(mix(vec3(dot(s, vec3(0.3, 0.5, 0.2))), s, 1.3), 0.0); color = vec4(mix(sqrt(s), uAmb.rgb, uAmb.a), 1.0);',
  '}'].join(NL)];
// ---- 水底與沙灘。地面的著色器一個字都不改，畫完接著畫這兩支（odin-sea.mjs floor），位置的式子和地面一樣：
//   bedCode：整片都在水下的海底，便宜的一支：顏色取自從正上方拍的小照片（uBed，一格一點），在頂點就調好水下的顏色，只剩光紋是每個點算的。很深的那片黑底也用這一支（沒有霧：蓋住它的是海面，霧由海面算）
//   shoreCode：疊在水線經過的那幾片、離水幾格的沙地上：水下的顏色、光紋；拍岸浪沖上沙灘、濕沙
// 疊上去的那支要「把底下已經畫好的顏色 c 換成 c M A＋K」，但混色只能乘同一個數再加：輸出 ((M−m) A b＋K, m A)，b＝照片裡這裡的顏色、m＝M 三色取最小 → 底下的紋路留著，差的顏色照照片補
// uSea：0 (幾成, 深度倍率, 最遠沖幾格, 1＝省電或下雨：濕沙不反光)、1 (光紋第幾張, 混多少, 多亮, -)、2 (霧從多遠, 1／多長, 有沒有霧, 白沫多亮)、3 照片的範圍 (x, z, 1／寬, 1／深)
// uFire：會走動的火光（火把、技能），一盞兩個：(位置, 1／半徑平方)、(顏色, -)；最後一個 (加起來的上限, 幾盞)。照片隔一陣子才拍一次、跟不上，所以只拍不會動的燈（odin-sea.mjs shoot），這幾盞照地面的式子（odin-gfx-glsl.mjs g211Lights）即時乘上去：水下的沙和旁邊的沙才接得起來
export const FIRES = 4;
const FLOOR = surf => [...HEAD, `#define SURF ${Number(surf)}`, `uniform mat4 uModelViewMat, uProjectionMat; uniform vec4 uSea[4]; uniform vec4 uFire[${FIRES * 2 + 1}]; uniform sampler2DArray uCau; uniform sampler2D uBed;`, 'vec3 bedOf(vec2 p) { return textureLod(uBed, (p - uSea[3].xy) * uSea[3].zw, 0.0).rgb; }', 'vec3 damp() { return mix(vec3(-0.36, -0.42, -0.47), vec3(-0.16, -0.17, -0.17), min(uFx.x, 1.0)); }',
  `vec3 fire(vec3 p) { vec3 s = vec3(0.0); for (int i = 0; i < ${FIRES}; i++) { if (float(i) >= uFire[${FIRES * 2}].w) break; vec3 d = p - uFire[i * 2].xyz; float a = clamp(1.0 - dot(d, d) * uFire[i * 2].w, 0.0, 1.0); s += uFire[i * 2 + 1].rgb * (a * a); } return 1.0 + min(s, uFire[${FIRES * 2}].rgb); }`];
// 頂點共用：d＝水面下幾格（水上是負的）、照片的顏色、霧（同地面 vG211Fog）、一個點蓋住幾格（以 2 為底；讀圖的縮圖級數用，斜看時少算一級）、水邊的沙是濕的（往外海慢慢淡掉）、濕沙多暗（下雨時旁邊的沙也濕了，只再深一點、不偏褐）
const FLOOR_V = ['layout(location = 0) in vec3 aPosition;', 'float fogOf(vec4 q) { float k = clamp((0.5 * (q.z + q.w) - uSea[2].x) * uSea[2].y, 0.0, 1.0); return uSea[2].z * k * k * (3.0 - 2.0 * k); }',
  'float lodOf(vec3 p) { vec3 E = uEye.xyz - vec3(p.x, -p.y, p.z); float D = length(E); return log2(D * uEye.w) + max(-log2(max(E.y / D, 0.02)) - 1.0, 0.0); }',
  'float glow(float d, vec2 p) { vec2 far = p - uEye.xz; return smoothstep(0.02, 0.35, d) * exp(-d * uSea[0].y * 0.35) * uSea[1].z * (1.0 - smoothstep(780.0, 900.0, dot(far, far))); }', '#define PLACE uProjectionMat * uModelViewMat * vec4( aPosition, 1.0)'];
// 光紋：兩層取暗的那個（網狀、不重複）；相鄰兩張放在同一張圖的兩個通道，一層只讀一次。30 格外糊成一片，不算
const NET = `float net(vec2 p, float l) { vec2 q = p / 5.3; float t = uLevel.w; vec2 a = textureLod(uCau, vec3(q + vec2(${turns(20)}, ${turns(13)}) * t, uSea[1].x), l + 4.6).ra, b = textureLod(uCau, vec3(mat2(0.74, 0.67, -0.67, 0.74) * q * 1.31 - vec2(${turns(16)}, ${turns(23)}) * t, uSea[1].x), l + 5.0).ra; float k = min(mix(a.x, a.y, uSea[1].y), mix(b.x, b.y, uSea[1].y)); return k * k * 5.0 - 0.55; }`;
const SINK = 'exp(-uKd.rgb * (max(d, 0.0) * uSea[0].y * 1.9))', SEEP = 'clamp(sh.a * 3.571 - 0.482, 0.0, 1.0)'; // 光下去＋看上來，水吃掉多少；這裡多像沙灘
export const bedCode = (surf = 0) => [[...FLOOR(surf), ...FLOOR_V, 'out vec2 vC; out vec4 vP; out float vLod;', // vC：離岸大約幾格（格角量的）、這一點的高度
  'void main() {',
  '  gl_Position = PLACE; float d = aPosition.y + uLevel.x; vC = vec2(9.0, aPosition.y); vP = vec4(aPosition.xz, glow(d, aPosition.xz), d > 11.0 ? 0.0 : fogOf(gl_Position)); vLod = lodOf(aPosition);',
  '#if SURF', '  vC.x = textureLod(uShore, aPosition.xz * uRect.zw, 0.0).g * 32.0 - 16.0;', '#endif',
  '}'].join(NL), [...FLOOR(surf), NET, 'in vec2 vC; in vec4 vP; in float vLod; out vec4 color;',
  // 照片、水吃掉多少、濕沙都每一點算（同 shoreCode 水下那一段）。只在格角（兩格一點）算、中間拉直線的話，和旁邊的沙差一成五，夜裡看得到一片片菱形的邊
  `void main() { float d = vC.y + uLevel.x; vec3 c = bedOf(vP.xy) * ${SINK} * fire(vec3(vP.x, vC.y, vP.y));`,
  '#if SURF', `  if (vC.x < 5.0) { vec4 sh = textureLod(uShore, vP.xy * uRect.zw, 0.0); float wet = clamp((18.5 - sh.g * 32.0) * 0.714, 0.0, 1.0); c *= 1.0 + damp() * (wet * wet * (3.0 - 2.0 * wet) * ${SEEP}); }`, '#endif',
  '  if (vP.z > 0.02) c *= 1.0 + vP.z * net(vP.xy, vLod); color = vec4(mix(c, uAir.rgb, vP.w), 1.0); }'].join(NL)];
export const shoreCode = surf => [[...FLOOR(surf), ...FLOOR_V, 'out vec4 vP; out vec4 vBed;',
  '#if !SURF', '#define GALE 1', '#define HERO 0', WOB, ...SHARED, ...LAP, ...LAPS, 'out vec4 vLap; flat out vec3 vFoam;', '#endif', // vLap：拍牆的時鐘、哪一段、迎浪幾成、水面現在比平常高多少
  '#if SURF', WOB, ...SURF, 'out vec4 vRun, vLine, vLace; out vec3 vE; flat out vec3 vDamp, vFilm; out vec4 vWet, vWhite;',
  'float seaRun(float x) { float u = 1.0 - x / 0.24, v = (x - 0.24) / 0.76; return x < 0.24 ? 1.0 - u * u : (1.0 - v * v) * (1.0 - 0.3 * v); }', '#endif', // 衝上來快、退下去慢
  'void main() {',
  '  gl_Position = PLACE; vec2 p = aPosition.xz; float d = aPosition.y + uLevel.x; vec3 F = fire(aPosition); vP = vec4(p.x, d, p.y, fogOf(gl_Position)); vBed = vec4(bedOf(p) * F, lodOf(aPosition));',
  '#if SURF',
  // 沖上沙灘那一段看「正對的那段岸線」的時鐘：照自己的位置算的話，沿岸的浪有先後，遠處的沙會比水邊先濕，冒出一塊孤立的白沫
  '  vec2 u = (p - uRect.xy) * uRect.zw, k2 = uRect.zw * 2.0, c = p; vec4 sh = textureLod(uShore, u, 0.0); float e = (0.5 - sh.g) * 32.0;',
  '  if (e > 0.0 && e < 6.0) { vec2 n = vec2(textureLod(uShore, u + vec2(k2.x, 0.0), 0.0).g, textureLod(uShore, u + vec2(0.0, k2.y), 0.0).g) - sh.g; float l = length(n); c += n * (e * min(1.0 / max(l, 1e-4), 67.0)); }',
  // 和海面同一個時鐘：浪頭到岸線的那一刻開始往上沖。最近三波都沒沖到＝乾沙；Rz：再前一波留下的濕沙繼續乾到 0（少了它，換下一波的那一刻濕沙會少一截）。換下一波的那一刻每一項都接得起來，內插不會跳
  '  float q = uLevel.w / uSurf.y + surfPhase(c), row = surfRow(c), k = floor(q), x = q - k, R = uSea[0].z * (0.25 + surfAmp(row, k)), Rl = uSea[0].z * (0.25 + surfAmp(row, k - 1.0)), Rz = uSea[0].z * (0.25 + surfAmp(row, k - 2.0)), run = R * seaRun(x), wetTo = max(max(x > 0.24 ? R : run, Rl * (1.0 - 0.35 * x)), Rz * 0.65 * (1.0 - x)), up = x < 0.24 ? 1.0 : 1.0 - (x - 0.24) / 0.76, rush = 1.0 - smoothstep(0.24, 0.60, x);',
  '  vRun = vec4(run, wetTo, up, 0.45 / max(wetTo - 0.2, 0.3)); vLine = vec4(R - 0.05, x > 0.24 ? 0.38 * up : 0.0, e, 0.27 * rush - 0.45); vLace = vec4(0.50 + 0.45 * up, 1.0 / (0.25 + up), (0.60 + 0.30 * rush) * up, 0.0); vE = uEye.xyz - vec3(p.x, -aPosition.y, p.y);',
  // 只有濕沙的地方（佔畫面最多）：輸出的顏色在這裡就先算好，像素只要乘上多濕
  '  vDamp = damp(); vFilm = (1.0 + vDamp) * vec3(0.14, 0.05, 0.02); vWet = vec4((vDamp - vDamp.b) * vBed.rgb * (1.0 - vP.w) - uAir.rgb * (vP.w * vDamp.b), vDamp.b) * uSea[0].x;',
  // 白沫不會比腳下的乾沙暗，日落時帶一點天色、火把旁跟著腳下的沙帶火光（hue：亮度裡有幾成是火光，就往那邊靠幾成）；比全白還亮的那一份（正午）改成蓋得更滿（a）
  '  vec3 amb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; amb *= amb; vec3 Y = vec3(0.3, 0.6, 0.1), S = vBed.rgb * vBed.rgb; float lum = max(dot(S, Y), 1e-5); vec3 hue = mix(amb / max(dot(amb, Y), 1e-3), S / lum, 1.0 - dot(S / (F * F), Y) / lum), w = max(vec3(0.80, 0.84, 0.85) * (amb * uSea[2].w + uSunC.rgb * max(uSunD.y, 0.0) * 0.75), mix(vec3(1.0), hue, 0.45) * lum * 1.35); vWhite = vec4(sqrt(min(w, 1.0)), max(dot(w, vec3(0.3333)), 1.0));',
  '  vec3 V = vE * inversesqrt(dot(vE, vE)), H = uSunD.xyz + V; vLace.w = uSunD.y > 0.0 ? max(H.y * inversesqrt(dot(H, H)) - 0.8, 0.0) : 0.0;', // 離太陽在濕沙上的亮點夠近，才算亮點
  '  if (d < 0.0 && (e > wetTo + 4.5 || sh.a < 0.01 || d < -4.5)) gl_Position.z = gl_Position.w;', // 整片都沒沾到水：推到最遠，深度測試就丟掉（位置不動，接鄰的那一片不會歪）
  '#else', '  float op = textureLod(uOpen, p * uOpenK.xy, 0.0).r; vLap = vec4(uLevel.w / uSurf.y + lapPhase(p) + LAP_EARLY, lapRow(p), 0.55 + 0.45 * op, tide(p, 2.0, op) + lap(0.0, uLevel.w / uSurf.y + lapPhase(p), lapRow(p)).x * (0.55 + 0.45 * op)); vec3 amb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; vFoam = sqrt(min(vec3(0.80, 0.84, 0.85) * (amb * amb * uSea[2].w + uSunC.rgb * max(uSunD.y, 0.0) * 0.75) + shine(0.35), 1.0));',
  '#endif',
  '}'].join(NL), [...FLOOR(surf), NET, 'in vec4 vP; in vec4 vBed; out vec4 color;',
  '#if !SURF', WOB, ...LAP, 'in vec4 vLap; flat in vec3 vFoam;', '#endif',
  '#if SURF', 'in vec4 vRun, vLine, vLace; in vec3 vE; flat in vec3 vDamp, vFilm; in vec4 vWet, vWhite;', '#endif',
  'void main() {',
  '  float d = vP.y, A = 1.0; vec3 M = vec3(1.0), K = vec3(0.0);',
  '#if SURF',
  // 頂點估的離岸距離和表上的差不到一格：離水邊遠的乾沙連岸邊表都不讀。e：離岸線往陸地幾格（邊線的彎曲離線時已經加進去）
  '  if (d < 0.0 && vLine.z > vRun.y + 1.9) { color = vec4(0.0, 0.0, 0.0, 1.0); return; } vec4 sh = textureLod(uShore, vP.xz * uRect.zw, 0.0); vec3 nz = textureLod(uGust, vP.xz * 0.31, max(vBed.w + 6.3, 0.0)).rgb;',
  // 濕沙：邊緣一塊深一塊淺慢慢乾、越靠近水越深，不是整塊同色；往外海慢慢淡掉
  `  float e = 16.0 - sh.g * 32.0, soft = ${SEEP}, wetTo = vRun.y, wet = clamp(min((wetTo + 1.5625 - e - nz.g * 0.95 - nz.r * 0.475) * 0.5556, e * 0.714 + 1.785), 0.0, 1.0); wet *= wet * (3.0 - 2.0 * wet) * (0.55 + clamp((wetTo - e) * vRun.w, 0.0, 0.45)) * soft;`,
  '  if (d < 0.0 && e > wetTo + 0.12) { color = vec4(vWet.rgb * wet, 1.0 + vWet.a * wet); return; } M += vDamp * wet;', // 水沒到的地方只是微濕：變暗就好
  '  if (d < 0.08) {',
  // air：在水面下就不必再當鏡子（海面自己會反射）；剛退水的地方最亮，越往上越乾，不是整塊一樣亮
  '    float air = clamp(0.75 - 12.5 * d, 0.0, 1.0), rag = e + nz.g * 0.75 + nz.r * 0.35 - 0.12, dr = vRun.x - rag, up = vRun.z, front = clamp(dr * 3.79 - 0.012, 0.0, 1.0), film = front * soft * air, mir = min((clamp((wetTo + 0.1 - e) * 0.588, 0.0, 1.0) * air * (0.35 + 0.65 * nz.g) * soft + film) * 0.42, 0.8); M -= vFilm * (film * (0.35 + 0.65 * up));',
  // 濕沙像鏡子：平視最亮；有一層水時更亮更平；往下看（45 度以上）只反射 3%，不算
  '    vec3 V = vE * inversesqrt(dot(vE, vE)); if (mir > 0.03 && V.y < 0.7 && uSea[0].w < 0.5) { float f1 = 1.0 - max(V.y, 0.03), f2 = f1 * f1, F = (0.02 + 0.98 * f2 * f2 * f1) * mir, f = F * (1.4 - 0.4 * F); A -= f; K = textureLod(uSkyR, ((nz.rb - 0.5) * 0.16 - V.xz) * (0.4762 / (1.0 + max(V.y, 0.05))) + 0.5, 2.0 - film * 1.5).rgb * f;',
  '      if (vLace.w > 0.0) { vec3 H = uSunD.xyz + V; float hy = H.y * inversesqrt(dot(H, H)) - 0.02; if (hy > 0.95) K = sqrt(K * K + uSunC.rgb * (F * 9.0 * pow(hy, mix(180.0, 420.0, film)) * min(uSunD.y * 20.0, 1.0))); } }',
  // 白沫：最前緣一圈花邊、後面拖著網（往上沖時整片都是碎沫，接住海面那邊的浪沫）、退走後留一條線；rest：兩波之間水線上留著的碎沫，和海面那一側接起來
  '    float tip = clamp((0.30 + up - dr) * vLace.y, 0.0, 1.0), edge = clamp(dr * 3.4 + 0.30, 0.0, 1.0) * tip * tip * (3.0 - 2.0 * tip) * vLace.x, web = front * exp(max(dr, 0.0) * vLine.w) * vLace.z, left = clamp(1.125 - 7.81 * abs(rag - vLine.x), 0.0, 1.0) * vLine.y, rest = clamp(1.264 + 6.94 * d, 0.0, 1.0) * (0.34 + 0.52 * nz.b), cov = min(max(max(edge, web), max(left, rest)), 1.0) * soft * clamp(1.6 - 20.0 * d, 0.0, 1.0);',
  `    if (cov > 0.01) { vec2 w = nz.rg * 0.1 + uLevel.w * vec2(${turns(36)}, ${turns(-24)}), fa = textureLod(uFoam, vP.xz * 0.21 + w, vBed.w + 6.75).ra, fb = textureLod(uFoam, vP.xz * 0.39 - w, vBed.w + 7.65).ra; float fn = fa.x * 0.6 + fb.x * 0.32 + fb.y * 0.08, foam = clamp((fn - 1.0 + cov) * 1.667, 0.0, 1.0); foam *= foam * (3.0 - 2.0 * foam) * min(cov * 12.5, 1.0) * (0.62 + 0.3 * fb.y); foam *= (0.55 + 0.45 * foam) * 0.92; foam = min(foam * (1.4 - 0.4 * foam) * vWhite.a, 1.0); A *= 1.0 - foam; K = mix(K, min(vWhite.rgb * (0.70 + 0.44 * smoothstep(0.35, 0.92, fn)), 0.95), foam); if (uGlow.a > 0.0) { float h = foam * (0.30 + 2.6 * (vLine.w + 0.45)); K = sqrt(K * K + shine(h)); } }`,
  '  }',
  '#endif',
  '#if !SURF',
  // 碼頭的牆：水線上下一直是濕的（邊緣參差），貼水一條暗綠。和海面同一個時鐘：每一波拍上來再濕一截、白水往下流，乾到下一波（換下一波的那一刻接得起來）
  '  vec3 fw = fwidth(vP.xyz); float y = -d, l = vP.x + vP.z, wide = fw.x + fw.z, lean = step(fw.y * 0.05, min(fw.x, fw.z)), u = y * (0.05 + 0.35 * lean);', // y：比平常的水面高多少；d 改成現在的水面下多少（浪谷露出來的牆不再染水色）。lean：直的牆 0（x 或 z 有一個不變）、斜的岩坡 1（依斯魯得的岸）；u 是花紋的高度方向：坡上要密得多，不然會拉成一把梳子
  '  float k = floor(vLap.x), x = vLap.x - k, sec = x * uSurf.y, hit = max(lapAmp(vLap.y, k) * vLap.z - uLap.z, 0.0) * uLap.w * lapPeak(l, k), was = max(lapAmp(vLap.y, k - 1.0) * vLap.z - uLap.z, 0.0) * uLap.w * lapPeak(l, k - 1.0); if (y > max(max(hit, was) * 1.35 + 0.45, 1.6)) { color = vec4(0.0, 0.0, 0.0, 1.0); return; } d += vLap.w; float nl = max(vBed.w + 5.4, 0.0); vec3 n = textureLod(uGust, vec2(l * 0.21, u + 0.3), nl).rgb;',
  // 濕到水花真的到過的高度：上緣一道一道往下垂、各段乾得快慢不同（edge 每一波換一段圖），上面另有濺到的點；上一波留下的接著乾。沒被打到的地方不讀圖
  '  float fl = max(log2(wide) + 7.5, 0.0), up = 0.0, top = -9.0, spot = 0.0; vec2 edge = vec2(0.5);',
  '  if (hit > 0.05) { edge = textureLod(uFoam, vec2(l * 0.23 + k * 0.37, u + 0.3), fl).ra; up = hit * min(x * 9.0, 1.0) * (0.38 + 0.30 * edge.x + 0.30 * n.g); top = up * (1.0 - x * (0.08 + 0.55 * edge.y)); if (y > top - 0.3 && y < up * 1.5) spot = clamp(5.0 * textureLod(uFoam, vec2(l * 0.11 + k * 0.61, u * 1.2), max(fl - 1.6, 0.0)).a - 4.0, 0.0, 0.6) * clamp((up * 1.5 - y) * 2.0, 0.0, 1.0) * (1.0 - x); }',
  '  if (was > 0.05) { vec2 e = textureLod(uFoam, vec2(l * 0.23 + (k - 1.0) * 0.37, u + 0.3), fl).ra; top = max(top, was * (0.38 + 0.30 * e.x + 0.30 * n.g) * (0.92 - 0.55 * e.y) * (1.0 - x)); }',
  '  float film = max(clamp((top + n.r * 0.5 - 0.10 - y) * 3.0, 0.0, 1.0), spot), damp = clamp((0.40 + 0.5 * uStorm.x + n.g * 1.1 - y) * 2.2, 0.0, 1.0), slime = 1.0 - clamp((y + n.b * 0.5) * 2.2 - 0.4, 0.0, 1.0), on = clamp(1.0 - 1.6 * d, 0.0, 1.0);',
  '  M *= mix(vec3(1.0), vec3(0.66) * mix(vec3(1.0), vec3(0.62, 0.82, 0.64), slime), damp * on) * (1.0 - film * on * vec3(0.40, 0.36, 0.33));',
  `  if (hit > 0.05 && y < up && sec > 0.25 && sec < 2.6) { float run = textureLod(uFoam, vec2(l * 0.85, u * 2.6 + uLevel.w * ${turns(620)} * (1.0 - lean)), max(log2(wide) + 8.7, 0.0)).r, sheet = clamp((up * (1.25 - 1.1 * sec) - y) / max(up, 0.25) * 1.5, 0.0, 1.0) * min(hit, 1.0) * smoothstep(0.25, 0.55, sec) * (1.0 - smoothstep(0.7, 1.5, sec)), w = sheet * mix(0.08 + 0.34 * smoothstep(0.25, 0.95, run), 0.80 * smoothstep(0.15 + 0.30 * sec, 0.60 + 0.30 * sec, run), lean);`, // 一整片薄水先滑下來；岩坡上是一層越來越碎的白沫
    // 剩下幾道各淌各的：哪裡有、多寬、多快、晚多久都不同，上端越淌越低
  '    float c = l * 3.6 + 0.06 * wob(y * 0.35 + l * 0.3) + 0.012 * wob(y * 1.9 + l), id = floor(c), r1 = fract(id * 0.618034 + k * 0.754878), r2 = fract(id * 0.754878 + k * 0.569840 + 0.31), wd = (0.045 + 0.10 * r1 * r1) * (0.7 + 0.6 * n.b), head = up * 0.98 - (0.15 + 1.6 * r2 * r2) * max(sec - 0.3 - 0.5 * r1, 0.0), rill = clamp(1.5 - abs(c - id - 0.2 - 0.6 * r2) / wd, 0.0, 1.0) * clamp((head - y) * 1.6, 0.0, 1.0) * smoothstep(0.3, 0.6, sec) * step(0.34, r1) * (1.0 - smoothstep(1.1 + r1, 1.8 + 1.2 * r1, sec)); w = max(w, rill * (0.05 + 0.50 * run * run) * (0.2 + 1.0 * fract(r1 * 7.3 + r2)) * min(hit * 2.0, 1.0) * (1.0 - lean)); A *= 1.0 - w; K = vFoam * w; }',
  // 水線：細沫貼著牆爬上爬下，不是一條刀切的直線
  '  { float w = clamp((0.17 * n.r + 0.05 * edge.x - 0.03 + d) * 9.0, 0.0, 1.0) * clamp(0.12 + 0.35 * hump(2.0 * vLap.x + 0.31).x + 0.6 * lapAmp(vLap.y, k) * (1.0 - x) * (1.0 - x), 0.0, 0.8) * (0.3 + 0.7 * edge.y) * clamp(1.0 - 5.0 * d, 0.0, 1.0); if (w * lean > 0.01) w = min(w * 1.7, 0.85) * smoothstep(0.25, 0.85, textureLod(uFoam, vec2(l * 0.95, u * 2.4), max(log2(wide) + 9.4, 0.0)).r); A *= 1.0 - w; K = mix(K, vFoam, w); }',
  '#endif',
  '  if (d > 0.0) {', // 水底：顏色、光紋
  `    M *= SURF > 0 ? ${SINK} : exp(-uKd.rgb * (d * uSea[0].y * 0.8)); float fade = smoothstep(0.02, 0.35, d) * exp(-d * uSea[0].y * 0.35) * uSea[1].z; vec2 far = vP.xz - uEye.xz; if (fade > 0.02 && dot(far, far) < 900.0) M *= 1.0 + fade * net(vP.xz, vBed.w); }`,
  '  float m = min(min(M.r, min(M.g, M.b)), 1.0), a = 1.0 - (1.0 - m * A) * uSea[0].x; color = vec4(((M - m) * vBed.rgb * A + K) * (uSea[0].x * (1.0 - vP.w)) + uAir.rgb * (vP.w * (1.0 - a)), a);', // 底下已經混過霧了：霧的那一份補回來
  '}'].join(NL)];
// 船：模型每個頂點本來就有一格小資料（擺動、窗、燈；odin-gfx.mjs vertexTable），多一類「船」（4，R＝第幾艘＋1），照那艘船的 8 個數字移動；頂點不重傳。同 odin-sea-swell.mjs onBoat（k：登船板擱在碼頭上的那一頭不動）
export const BOATS_MAX = 8;
const SWAY = 'vec3 g211Sway(vec3 p) {', H_LINE = '  float h = abs(f.y - 1.0) < 0.5 ? f.x * 0.25 : 0.0;';
export function injectBoats(vs, level) { // level：水面高度（往上為正）
  if (vs.split(SWAY).length !== 2 || vs.split(H_LINE).length !== 2) return null; const l = f3(level);
  return vs.replace(SWAY, () => [`uniform vec4 uG211Boat[${BOATS_MAX * 2}];`, 'vec3 g211Boat(vec3 p, vec4 a, vec4 b) {',
    `  vec2 n = vec2(-b.y, b.x), d = p.xz - a.xy; float u = dot(d, b.xy), v = dot(d, n) - a.w, h = -p.y - (${l}), k = h < 7.0 ? clamp(((v + a.w) * sign(a.w) - abs(a.w) / 0.45) / 3.8, 0.0, 1.0) : 0.0;`,
    `  vec2 to = a.xy + b.xy * (u - b.w * h) + n * (v - b.z * h + a.w); return mix(vec3(to.x, -(h + b.z * v + b.w * u + a.z + (${l})), to.y), p, k);`, '}', SWAY].join(NL))
    .replace(H_LINE, () => ['  if (f.y > 3.5) { vG211Cls = vec4(0.0, vG211Cls.y, 0.0, 0.0); int k = int(f.x + 0.5) * 2 - 2; return g211Boat(p, uG211Boat[k], uG211Boat[k + 1]); }', H_LINE].join(NL));
}
