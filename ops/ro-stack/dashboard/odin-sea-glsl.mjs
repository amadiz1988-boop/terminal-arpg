// G8L-211 海面的著色器（odin-sea.mjs 用）：海面本身、雨打在海上的水花、天空倒影小圖、水底與沙灘、會搖的船。只有字串和純函式。說明都寫在字串外面，不會跟著上線。
// 原廠對照：roBrowserLegacy 的水是一張 32 格循環的貼圖鋪滿、半透明疊上去（Renderer/Map/Water.fs），水底照樣畫出來；沒有倒影、沒有靠岸變化。
// 座標：x 東、y 上（格）、z 北；地面與模型的頂點座標 y 往下為正（原廠）。長浪的式子和 odin-sea-swell.mjs 一字不差（改一邊要改兩邊）。
// 手機成本（PERF-RULES）：能事先算的都在圖裡（浪形、泡沫、水圈、岸邊），平滑變化的量在頂點算；看不到底、離牆遠的海面不查岸邊表；只有真的有白沫的地方才讀泡沫圖。條件裡面讀圖一律自己給縮圖級數（vM.z），不靠相鄰像素相減（蘋果晶片在分支裡相減會出雜點，textureGrad 又慢）。
import { HERO_GLSL } from './odin-sea-crash.mjs';
import { SHAPE, WRAP } from './odin-sea-swell.mjs';
const NL = JSON.parse('"\\n"');
export const SEGS = 28, RINGS = 100; // 跟著鏡頭的扇形網格：左右幾格、前後幾圈
// 全部參數排在同一個陣列，一次送完（uniform4fv）。名字＝著色器裡的 #define，順序＝格子
const NAMES = ['uVP', '', '', '', 'uEye', 'uGrid', 'uRing', 'uLevel', 'uRect', 'uAmp', 'uTk', 'uTl', 'uM0', 'uM1', 'uM2', 'uI0', 'uI1', 'uI2', 'uKd', 'uAir', 'uFx', 'uSurf', 'uRain', 'uSunD', 'uSunC', 'uDeep', 'uPx', 'uW0', 'uW1', 'uW2', 'uW3', 'uW4', 'uG0', 'uG1', 'uG2', 'uG3', 'uG4', 'uStorm', 'uGale', 'uFade', 'uBrk', 'uOpenK', 'uHero', 'uHero2'];
export const AT = Object.freeze(Object.fromEntries(NAMES.map((n, i) => [n, i * 4]).filter(([n]) => n))), COUNT = NAMES.length;
const f3 = v => v.toFixed(3), turns = n => (n / WRAP).toFixed(9), SAMPLERS = ['uWave', 'uHigh', 'uChop', 'uSkyR', 'uShore', 'uFoam', 'uGust', 'uMir', 'uTone', 'uDrop', 'uSplash', 'uOpen', 'uMarble'];
const HEAD = ['#version 300 es', 'precision highp float; precision highp int; precision highp sampler2DArray;', `uniform vec4 U[${COUNT}];`,
  ...NAMES.map((n, i) => (!n ? '' : n === 'uVP' ? '#define uVP mat4(U[0], U[1], U[2], U[3])' : `#define ${n} U[${i}]`)).filter(Boolean), `#define SEGS ${SEGS}.0`, `#define SW0 ${NAMES.indexOf('uW0')}`,
  `#define SHARP ${f3(SHAPE.sharp)}`, `#define LEAN ${f3(SHAPE.lean)}`, `#define BASE ${f3(SHAPE.base)}`, `uniform sampler2DArray ${SAMPLERS.slice(0, 3).join(', ')}; uniform sampler2D ${SAMPLERS.slice(3).join(', ')};`];
// turns(n)：半小時剛好漂 n 圈，時鐘歸零那一刻接得起來
// 拍岸浪的時鐘：海面和沙灘上的水（下面 shoreCode）是同一段字，海上的浪和沖上沙灘的水才是同一波。wob＝便宜的正弦（拋物線）
// row：沿岸哪一段（平滑，頂點算好內插）；每一波大小照 row 和第幾波
export const SURF_WAVES = 290; // 半小時剛好幾波（約 6.2 秒一波）：時鐘歸零時接得起來；每一波大小那個係數也是整數圈
const SURF = ['float wob(float x) { x = fract(x) - 0.5; return x * (8.0 - 16.0 * abs(x)); }',
  'float surfPhase(vec2 p) { return 1.45 + 0.85 * wob(p.x * 0.0113 + 0.16) * wob(p.y * 0.0100 + 0.32) + 0.45 * wob((p.x + p.y) * 0.0065); }',
  'float surfRow(vec2 p) { return p.x * 0.0366 + 0.22 * wob(p.y * 0.0302); }', `float surfAmp(float row, float k) { return 0.80 + 0.5 * wob(row + k * ${(111 / SURF_WAVES).toFixed(9)}); }`];
// 海面多高：海面網格、水花都用這一份，位置才對得上。gap＝這一圈頂點隔多寬，太寬就讀糊一點的高度
const SHARED = [
  'vec2 waveUv(vec2 p, vec4 M) { return vec2(p.x * M.x + p.y * M.y, p.y * M.x - p.x * M.y) + M.zw; }',
  'float high(vec2 p, vec4 M, vec4 I, float gap) { vec2 q = waveUv(p, M); float l = log2(max(gap * 64.0 / I.w, 1.0)); return (mix(textureLod(uHigh, vec3(q, I.x), l).r, textureLod(uHigh, vec3(q, I.y), l).r, I.z) * 2.0 - 1.0) * uLevel.y * I.w / 48.0; }',
  'float seaHigh(vec2 p, float r, float gap) { float h = high(p, uM0, uI0, gap) * uAmp.x; if (r < 60.0) h += high(p, uM1, uI1, gap) * uAmp.y * (1.0 - r / 60.0); return h; }',
  '#if GALE',
  // 長浪：同 odin-sea-swell.mjs heightAt。xyz＝高、往東的斜度、往北的斜度；q 浪走到哪（浪頂＝0）、m 這一群浪多高（後四條）。三角形太寬就畫不出那條浪，先淡掉
  'vec3 swell(vec2 p, float gap, out vec4 q, out vec4 m) {',
  '  vec2 b = p + 4.0 * sin(p.yx * vec2(0.031, 0.027) + vec2(1.3, 0.4)); vec3 h = vec3(0.0); q = m = vec4(0.0);',
  '  for (int i = 0; i < 5; i++) {',
  '    vec4 W = U[SW0 + i], G = U[SW0 + 5 + i]; float f = dot(b, W.xy) - W.z, c = cos(f), g = 0.62 + 0.38 * cos(dot(b, G.xy) - G.z), x = f + LEAN * (1.0 - c), e = exp(SHARP * (cos(x) - 1.0)), a = W.w * g / (1.0 - BASE) * smoothstep(2.2, 4.0, 6.2832 / (length(W.xy) * gap));',
  '    h += a * vec3(e - BASE, -e * SHARP * sin(x) * (1.0 + LEAN * sin(f)) * W.xy); if (i > 0) { q[i - 1] = f; m[i - 1] = g; }',
  '  }',
  '  return h;',
  '}',
  '#if HERO', ...HERO_GLSL, '#endif', // 打玩家那一道（第二批，odin-sea-crash.mjs heroHeight）：heroD＝離浪頂幾格、多大
  // 整片大浪：避風的地方小、陸地裡沒有；牆邊的浪谷不露出牆底、浪頭不淹過碼頭；沙灘前交給拍岸浪
  'vec3 bigSea(vec2 p, float gap, vec4 sh, float op, out vec4 q, out vec4 m) {',
  '  float off = (sh.g - 0.5) * 32.0, d = sh.r * sh.r * 16.0, lo = 0.8 * d + 0.1 + smoothstep(0.93, 1.0, d / uDeep.w) * 0.5 * max(off - 3.0 - gap, 0.0), hi = uStorm.z - 0.4 + max(off - 1.0, 0.0);',
  '  vec3 h = (swell(p, gap, q, m) + vec3(uStorm.w, 0.0, 0.0)) * (op * smoothstep(-1.5, 0.3, off) * mix(1.0, smoothstep(0.0, 15.0, off), smoothstep(0.1, 0.5, sh.a))); m *= op;',
  '  float e = exp(4.0 * (h.x - hi)); h = vec3(h.x - 0.25 * log(1.0 + e), h.yz / (1.0 + e));',
  '#if HERO', '  h += heroWave(p) * smoothstep(-0.4, 2.4, off);', '#endif', // 平常的浪不淹過碼頭；打玩家那一道整面立在牆外
  '  if (h.x < 0.0) { float k = exp(h.x / lo); h = vec3(-lo * (1.0 - k), h.yz * k); } return h;',
  '}',
  '#endif'];
// 拍岸浪：岸邊每一段有自己的時鐘（沿岸錯開），每一波大小不同。uSurf＝(開多少, 幾秒一波, 兩波隔幾格, 浪多高)；tall＝這裡的浪最高多少（roll：離岸 17 格外沒有、到岸邊收掉；平滑，頂點算好內插）；回傳 x 高、y 斜（朝外海）、z 離浪頭多遠（正＝浪已經過了）、w 這一波多大
const ROLL = [...SURF, 'float roll(vec4 sh, float off) { return uSurf.w * uSurf.x * smoothstep(0.10, 0.5, sh.a) * smoothstep(17.0, 7.0, off) * smoothstep(-0.2, 2.5, off); }', 'vec4 surf(float row, float tall, float off, float clock) {',
  '  float Q = clock + off / uSurf.z, k = floor(Q), f = Q - k, y = (f < 0.5 ? f : f - 1.0) * uSurf.z, am = surfAmp(row, f < 0.5 ? k : k + 1.0), g = y > 0.0 ? 1.9 : 0.55;',
  '  float ig = 1.0 / (g * g), B = tall * am * exp(-0.5 * y * y * ig); return vec4(B, -B * y * ig, y, am);',
  '}'];
// 頂點。aG＝第幾圈、左右（−0.5～0.5）。輸出 vM：x 附近有沒有牆或船（倒影）、y 要不要查岸邊表、z 這一點蓋住幾個 1/128 格（以 2 為底；斜看時照「多取兩次樣」算，讀圖的縮圖級數用）
const VERTEX = [
  'layout(location = 0) in vec2 aG;',
  'out vec3 vP; out vec4 vA, vF, vD, vG, vS; out vec4 vM; out vec4 vW; flat out vec3 vAmb;',
  '#if GALE', 'out vec4 vQ, vB; out vec2 vL;', '#endif', '#if HERO', 'out vec2 vH;', '#endif',
  'float gone(float l) { return smoothstep(0.2, 5.0, l); }', // 縮圖平均掉幾成的坡度變異（離線量的曲線）；l＝讀到第幾級縮圖
  'void main() {',
  // 圈距：腳邊密、越遠越寬，三段（uRing＝近段每圈放大多少、近段幾圈、中段圈距、中段幾圈）
  '  float i = aG.x, n = min(i, uRing.y), e = 0.25 * exp(n * uRing.x), m = clamp(i - uRing.y, 0.0, uRing.w), f = max(i - uRing.y - uRing.w, 0.0), far = 120.0 * exp(f * 0.38), r = e - 0.25 + m * uRing.z + far - 120.0;',
  '  float a = uGrid.z + aG.y * uGrid.w; vec2 p = uEye.xz + r * vec2(sin(a), cos(a)), u = (p - uRect.xy) * uRect.zw; float gap = max(r * uGrid.w / SEGS, f > 0.0 ? far * 0.4 : m > 0.0 ? uRing.z : e * uRing.x), h = seaHigh(p, r, gap);',
  '  vec4 op = textureLod(uOpen, p * uOpenK.xy, 0.0); vW = vec4(0.0); float hn = h, surge = 0.0;', // op.r 迎浪幾成、op.a 離「要細看的水」幾格／64（岸邊、淺水、牆與船旁邊；四格一點）
  '#if SURF || GALE', '  vec4 sh = textureLod(uShore, u, 0.0); float off = (sh.g - 0.5) * 32.0;', '#endif',
  '#if GALE', '  { vec3 b = bigSea(p, gap, sh, op.r, vQ, vB); vL = b.yz; h += b.x; hn = h * uOpenK.z; }', '#endif', '#if HERO', '  vH = heroD;', '#endif', // hn：浪尖透光、變綠看的是「在這片浪裡算多高」
  '#if SURF',
  // 拍岸浪的時鐘、離岸的方向（都平滑，內插就好）
  '  if (r < 160.0) { vec2 gd = vec2(textureLod(uShore, u + vec2(uRect.z, 0.0), 0.0).g, textureLod(uShore, u + vec2(0.0, uRect.w), 0.0).g) - sh.g; vW = vec4(uLevel.w / uSurf.y + surfPhase(p), gd / max(length(gd), 0.004), surfRow(p));',
  '    h *= mix(1.0, smoothstep(-1.0, 9.0, off) * 0.9 + 0.1, smoothstep(0.1, 0.5, sh.a)); surge = roll(sh, off); if (surge > 0.0) h += surf(vW.w, surge, off, vW.x).x; }',
  '#endif',
  '  vP = vec3(p.x, uLevel.x + h, p.y); vAmb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; vAmb *= vAmb; vAmb = mix(vec3(dot(vAmb, vec3(0.3, 0.5, 0.2))), vAmb, 0.77);', // 倒影圖存的是調濃過的天色，照明用原本的
  // 平滑變化的量都在這裡算好，每個像素只要內插：風斑、各層浪多高、縮圖吃掉的起伏換成多粗糙、霾、水色
  `  vec3 E = uEye.xyz - vP; float D = length(E); vec3 V = E / D, g = textureLod(uGust, p * vec2(0.0061, 0.0087) + uLevel.w * vec2(${turns(7)}, ${turns(4)}), log2(max(gap * 1.8, 1.0))).rgb; float gust = 0.55 + 0.9 * g.r, N = D * uPx.w;`, // N：畫面上看起來多遠（俯視是望遠鏡頭，62 格外的水和沉浸鏡頭 16 格外一樣大）：細節照它決定
  '  float px = log2(D * uEye.w) + 7.0, vy = -log2(max(V.y, 0.02)) * (HERO > 0 ? 1.0 - 0.8 * min(HTALL * 0.35, 1.0) : 1.0), lf = px + 0.5 * vy, ff = smoothstep(uFx.z, uFx.z * 0.5, N), fm = smoothstep(uPx.z, uPx.z * 0.5, N);', // ff、fm：最細、中間那層浪越遠越淡，到 uFx.z、uPx.z 格剛好歸零、不必再讀圖（淡掉的份量算進粗糙度），不會有一條橫線
  '  vec3 A = vec3(uAmp.x * (0.8 + 0.4 * g.g), uAmp.y * mix(1.0, gust, 0.6), RAIN > 0 ? uAmp.z : uAmp.z * gust), L = vec3(gone(lf - uTl.x), 1.0 - (1.0 - gone(lf - uTl.y)) * fm * fm, 1.0 - (1.0 - gone(lf - uTl.z + (RAIN > 0 ? 0.7 : 0.0))) * ff * ff);',
  '  float sg = sqrt(0.5 * (uAmp.w * dot(A * A, L) + 0.0010 + 0.004 * uLevel.z * smoothstep(4.0, 30.0, N)));', // 坡度的散開程度＝粗糙度
  '#if HERO', '  ff *= smoothstep(3.0, 0.5, uHero2.y);', '#endif', // 浪牆立起來時雨打的細波慢慢收掉（整面都是泡沫看不出來）
  '  vA = vec4(A * uTk.xyz * vec3(1.0, fm, ff), sg); vF = vec4(min(sg * 5.6, 1.0), 0.98 / (1.0 + sg * (4.6 + 24.0 * sg)), min(2.2 + 42.0 * sg, 5.2) - 1.0, exp(-D * (1.0 - V.y) * uAir.a * mix(1.0, gust, min(uFx.x * 2.0, 1.0)))); float mist = clamp((D - uTk.w) * uTl.w, 0.0, 1.0); vF.w = 1.0 - vF.w * (1.0 - uSunD.w * mist * mist * (3.0 - 2.0 * mist));', // 空氣是貼著海面的一層：往下看只穿過一點點；霧天再加遊戲自己的霧（起訖距離同地面）
  '  vec3 light = vAmb * 1.15 + uSunC.rgb * max(uSunD.y, 0.0) * 0.35; float b1 = max(-dot(uSunD.xyz, V), 0.0); b1 *= b1;',
  '  vD = vec4(uDeep.rgb * mix(vec3(0.80, 0.98, 1.12), vec3(1.25, 1.04, 0.86), g.b) * light * mix(vec3(1.0), vec3(1.9, 2.5, 2.7), smoothstep(0.35, 0.95, V.y) * (1.0 - 0.6 * uStorm.x)), b1 * b1 * max(hn + 0.15, 0.0) * 1.6); vG = vec4(uDeep.rgb * vec3(0.48, 1.2, 0.96) * light * smoothstep(0.02, 0.45, hn), RAIN > 0 ? uRain.z * (0.06 + smoothstep(8.0, 110.0, N) * (0.35 + 0.9 * g.r)) : 0.0);',
  // 大浪：浪谷暗、浪頭水薄透一點光；背面互相遮住，斜看時天空倒影沒那麼多。uStorm.x 從 0 慢慢長（tall），換到這一支的那一格看不出來
  '#if GALE', '  float tall = min(uStorm.x * 5.0, 1.0); vD.rgb *= mix(1.0, mix(0.66, 1.40, smoothstep(-0.50, 0.95, (h - uStorm.w) / max(uStorm.y, 1.5))), tall); vF.y *= 1.0 - 0.68 * uStorm.x; vG.rgb *= 1.0 - 0.4 * tall;', '#endif',
  '#if HERO', '  { float b2 = min(vH.y * 0.2, 1.0), lipT = smoothstep(2.6, 0.2, abs(vH.x)); vD.rgb *= 1.0 - b2 * (0.50 - 0.45 * lipT); vG.rgb *= 1.0 - b2 * (0.83 - 0.75 * lipT); }', '#endif', // 浪壁是暗的（NOAA ship0156），只有浪頂薄薄一條透出青綠
  // 波光裡會平滑變化的部分（每個像素只剩一個高斯）；uSunC.w：開始下雨就慢慢收掉（雨那一支不畫波光）。離牆、離岸多遠每走一格最多差一格，加上三角形大小就不會漏
  '  vec3 hv = uSunD.xyz + V; float hh = dot(hv, hv), fh = 1.0 - sqrt(hh) * 0.5, q5 = fh * fh, hy = max(hv.y * hv.y, 1e-4), ls = 2.0 * sg * sg + uFx.w;',
  '  vS = vec4(uSunC.rgb * uSunC.w * ((0.02 + 0.98 * q5 * q5 * fh) * hh * hh / (12.566 * ls * (max(V.y, 0.0) + 0.5 * sg + 0.03) * hy * hy) * smoothstep(-0.02, 0.05, uSunD.y)), 1.0 / ls);',
  '  vec2 mv = (textureLod(uMir, u, 0.0).rg - 0.5) * 40.0; float ml = length(mv);', // 最近的牆在背後（站在碼頭往外看）：映不進眼前的水，不必查；表上 28＝附近沒有牆
  '  vM = vec4(TIER > 0 && ml < min(19.0 + 1.5 * gap, 27.0) && dot(mv, -V.xz) > -0.4 * ml * length(V.xz) - 0.5 && (GALE < 1 || uStorm.x < 0.6) ? 1.0 : 0.0, op.a * 64.0 < 6.0 + 1.5 * gap ? 1.0 : 0.0, px + max(vy - 1.0, 0.0), surge);',
  // 最遠推到海平線，不被遠裁面切掉；越外圈越後面（海面寫深度，由近到遠畫）
  '  gl_Position = uVP * vec4(p.x, -vP.y, p.y, 1.0); gl_Position.z = min(gl_Position.z, gl_Position.w * (0.9998 + 0.000001 * aG.x));',
  '}'];
// 雨打出來的細碎起伏（換掉最細那一層浪）、一滴的水圈：坡度是事先照真的水波算好的；圈最大剛好碰到格子邊，所以一個點只看一格。第 c 格這一輪的雨滴 dropAt：xy 落點、z 落下後幾秒、w 大小亂數；水圈和水花同一條式子，位置和時間一定對得上
const DROP = [
  'vec4 dropAt(vec2 c, float P) { vec3 h = texelFetch(uDrop, ivec2(c) & 63, 0).rgb; float q = uLevel.w / P + h.b, n = floor(q); return vec4(c + 0.32 + 0.36 * fract(h.rg + n * vec2(0.618034, 0.754878)), (q - n) * P, fract(h.r * 5.31 + h.b * 3.7 + n * 0.569840)); }',
  'vec2 turn(vec2 p) { return vec2(0.79864 * p.x + 0.60182 * p.y, 0.79864 * p.y - 0.60182 * p.x); }', // 第二層轉 37 度，看不出格子
  'vec2 back(vec2 p) { return vec2(0.79864 * p.x - 0.60182 * p.y, 0.79864 * p.y + 0.60182 * p.x); }'];
const FRAGMENT = [
  'in vec3 vP; in vec4 vA, vF, vD, vG, vS; in vec4 vM; in vec4 vW; flat in vec3 vAmb; out vec4 color;',
  '#if GALE', 'in vec4 vQ, vB; in vec2 vL;', '#endif', '#if HERO', 'in vec2 vH;', '#endif',
  'vec2 lay(vec2 p, vec4 M, vec4 I, float k) { vec2 q = waveUv(p, M), a = (mix(texture(uWave, vec3(q, I.x)).ra, texture(uWave, vec3(q, I.y)).ra, I.z) - 0.5) * k; return vec2(a.x * M.x - a.y * M.y, a.x * M.y + a.y * M.x); }', // 一層浪的坡度（世界方向）
  '#if RAIN',
  'vec2 fine(vec2 p, float k) { vec2 q = waveUv(p, uM2), a = (mix(texture(uChop, vec3(q, uI2.x)).ra, texture(uChop, vec3(q, uI2.y)).ra, uI2.z) - 0.5) * k; return vec2(a.x * uM2.x - a.y * uM2.y, a.x * uM2.y + a.y * uM2.x); }',
  'vec2 ringOf(vec2 g, float P) { vec4 d = dropAt(floor(g), P); vec2 v = g - d.xy; float r = length(v) + 1e-4; return v * ((textureLod(uDrop, vec2(min(r * 3.195, 1.0) * 0.984 + 0.008, (64.5 + 31.0 * d.z / P) / 96.0), 0.0).r - 0.502) * 2.0 / r * step(d.w, uRain.y) * (0.6 + 0.6 * d.w / uRain.y)); }',
  '#else',
  'vec2 fine(vec2 p, float k) { vec2 q = waveUv(p, uM2), a = (texture(uWave, vec3(q, uI2.x)).ra - 0.5) * k; return vec2(a.x * uM2.x - a.y * uM2.y, a.x * uM2.y + a.y * uM2.x); }', // 最細那一層一秒換三十幾張，不用兩張混
  '#endif',
  'void main() {',
  '  vec3 E = uEye.xyz - vP; float iD = inversesqrt(dot(E, E)), D = uPx.w / iD; vec3 V = E * iD; vec2 xz = vP.xz, uv = (xz - uRect.xy) * uRect.zw; float ih = inversesqrt(max(dot(V.xz, V.xz), 1e-8)), sg = vA.w;',
  '  vec4 sh = vec4(1.0, 1.0, 1.0, 0.0); if (vM.y > 0.0) sh = textureLod(uShore, uv, 0.0); float off = (sh.g - 0.5) * 32.0, near = sh.b * 8.0;', // 沒查表＝深、離岸遠、旁邊沒東西
  '#if GALE', '  if (off < -0.7) discard;', '#endif', // 浪高時水面可能比碼頭高：陸地那一側不畫（也不能寫深度，不然會把碼頭上的人挖掉）
  '  vec2 w1 = vec2(0.0), s = lay(xz, uM0, uI0, vA.x); if (D < uPx.z) w1 = lay(xz, uM1, uI1, vA.y); s += w1; if (D < uFx.z && (HERO < 1 || uHero2.y < 3.0)) s += fine(xz, vA.z);',
  '  float cov = 0.0, foam = 0.0, thick = 0.93; vec2 xg = vec2(0.0), xf = xz;', // 白沫：蓋多少、多白、厚薄（一整片白裡面要有明暗才不像貼紙）
  '#if GALE',
  // 浪頭破掉：白沫從浪頂往前坡翻下來（前緣很利），浪走了以後留在水面上慢慢散開；哪一段會破看那一群浪多高（整片海一成以內是大塊白）
  '  s += vL; vec3 gn = textureLod(uGust, xz * vec2(0.017, 0.023), vM.z - 4.4).rgb - 0.5; xg = gn.yz + 0.5; vec4 ph = mod(0.7 - vQ + gn.x * 0.9, 6.28318) - 0.7, ag = max(ph, 0.0) * uFade * (1.0 + D * 0.006), br = smoothstep(uBrk, uBrk + 0.42, vB + gn.y * 0.55) * smoothstep(-0.34, -0.10, ph), n1 = br / (1.0 + 5.0 * ag * ag), n2 = br / (1.0 + 0.35 * ag * ag);',
  '  float fresh = max(max(n1.x, n1.y), max(n1.z, n1.w)), old = max(max(n2.x, n2.y), max(n2.z, n2.w));',
  '#if HERO', '  float wall = min(vH.y * 0.35, 1.0), top = wall * smoothstep(2.8, 0.2, vH.x + gn.x * 2.4 + gn.y * 1.6) * smoothstep(-9.0, -1.0, vH.x); fresh = max(fresh, top * 0.62); old = max(old, top); xf += uHero.zw * (vP.y - uLevel.x) * wall;', '#endif', // 浪牆：浪頂翻白；泡沫貼著立起來的那一面，不是從正上方投下來拉長
  // 順風的泡沫絲：像大理石紋，跟著水面走、不閃，破過浪的地方最密。海況不大時沒有絲（uOpenK.w＝0）→ 用整張圖的平均值，不讀圖；70 格外第二層看不出來，也用平均值
  '  vec2 m1 = vec2(0.16, 0.148), m2 = vec2(0.2); if (uOpenK.w > 0.0) { vec2 wq = vec2(dot(xf, uGale.xy), dot(xf, vec2(-uGale.y, uGale.x))) + gn.yx * vec2(2.0, 1.5) - vec2(uLevel.w * 0.32, 0.0); m1 = mix(m1, textureLod(uMarble, wq * vec2(0.0208333, 0.0416667), vM.z - 2.6).ra, uOpenK.w); if (D < 70.0) m2 = mix(textureLod(uMarble, wq * vec2(0.0555556, 0.1111111) + 0.37, vM.z - 1.2).ra, m2, max(smoothstep(45.0, 70.0, D), 1.0 - uOpenK.w)); }',
  // lip：小浪朝風那一面很陡就翻白，一道一道細白邊
  '  float lip = smoothstep(0.20, 0.52, -dot(s, uGale.xy) + 0.22 * gn.z), silk = uGale.z * ((0.42 + 1.1 * gn.z + 0.55 * old) * (m1.r + m2.r * 0.40) + (m1.g * 0.6 + m2.g * 0.4) * (0.15 + 0.9 * old)); cov = uGale.w * (fresh * 1.30 + lip * (0.30 + 0.75 * m1.g + 0.5 * m2.r) + 0.45 * old * m1.g);',
  '#endif',
  '#if SURF',
  // 越大的浪越早破
  '  if (off < 17.0 && off > -2.0 && sh.a > 0.1) { vec4 sf = surf(vW.w, vM.w, off, vW.x); s += vW.yz * sf.y; float db = 2.0 + 5.5 * sf.w, br = clamp((db + 1.2 - off) * 0.5, 0.0, 1.0), y = sf.z;',
  '    if (br > 0.0 && y > -0.55) cov = max(cov, br * smoothstep(0.1, 0.5, sh.a) * smoothstep(0.02, 0.24, sh.r * sh.r * 16.0 + vP.y - uLevel.x) * uSurf.x * (smoothstep(-0.55, -0.05, y) * exp(-max(y, 0.0) / (0.7 + sf.w)) + (y > 0.0 ? 0.38 * exp(-y / 4.5) * smoothstep(uSurf.z * 0.49, uSurf.z * 0.36, y) : 0.0))); }',
  '#endif',
  '#if RAIN',
  // crest：圈的迎光面。大浪滿是泡沫，水圈本來就看不見 → 海況 0.75 以上不算（水花照畫）
  '  float crest = 0.0; if (D < 16.0 && (GALE < 1 || uStorm.x < 0.75) && (HERO < 1 || uHero2.y < 0.5)) { vec2 k = ringOf(xz * 0.869565, 1.0) * smoothstep(16.0, 9.0, D); if (D < 11.0) k += back(ringOf(turn(xz) * 1.25, 0.8)) * smoothstep(11.0, 7.0, D); k *= min(0.45 + 0.55 * uFx.x, 1.0) * (GALE > 0 ? smoothstep(0.75, 0.5, uStorm.x) : 1.0); s += k * 1.75; crest = dot(k, V.xz) * ih; }',
  '#endif',
  // 平均菲涅爾（形狀照 Bruneton 2010，換成只用乘法的近似）：有浪就沒那麼像鏡子。斜著看時，看得到的多半是「朝向你」的小浪面 → 倒影往高處的天空偏
  '  float vs = V.y - dot(s, V.xz), cr = max(vs * inversesqrt(1.0 + dot(s, s)), 0.0), f1 = 1.0 - cr, f2 = f1 * f1, F = 0.02 + f1 * f2 * mix(f2, 1.0, vF.x) * vF.y;',
  '  float te0 = V.y * ih, te = vs * ih, tp = max(te, 0.0), m = sg * sg * (1.25 * sg + tp) / (sg * sg + tp * (0.9 * sg + tp)) + max(-te, 0.0); vec2 sv = s - V.xz * (ih * m); float k = 2.0 * (vs + m / ih) / (1.0 + dot(sv, sv));',
  '  vec3 R = vec3(-k * sv.x - V.x, max(k - V.y, 0.03), -k * sv.y - V.z), refl = textureLod(uSkyR, R.xz / (1.0 + R.y) * 0.4762 + 0.5, vF.z).rgb; refl *= refl;',
  '#if TIER',
  // 牆與船的倒影：查「最近的硬東西在哪個方向、多高、什麼顏色」，把它當一面直立的牆，看反射線會不會打到；大浪的海面太亂，映不出來
  '  if (vM.x > 0.0) { vec3 mi = textureLod(uMir, uv, 0.0).rgb; vec2 mv = (mi.xy - 0.5) * 40.0; float md = length(mv), rh = max(length(R.xz), 1e-3), face = dot(R.xz / rh, mv / max(md, 1e-3)), run = max(md, 0.15) / max(face, 0.04), hit = run * R.y / rh, soft = run * (sg * 1.8 + 0.10) + 0.45, c = smoothstep(mi.z * 16.0 + soft, mi.z * 16.0 - soft, hit) * smoothstep(0.04, 0.40, face) * smoothstep(19.0, 13.0, md) * (GALE > 0 ? smoothstep(0.6, 0.35, uStorm.x) : 1.0);',
  '    if (c > 0.01) { vec3 tn = textureLod(uTone, uv, 0.0).rgb; refl = mix(refl, tn * tn * (vAmb * 0.95 + uSunC.rgb * 0.10), c * 0.92); } }',
  '#endif',
  // 水的顏色＋浪尖透光。往下看時沒有天空倒影，看到的全是水裡散出來的光：亮一點、藍一點（vD），浪面的明暗也要明顯一點，不然俯視是一片深灰
  '  float su = dot(s, uSunD.xz) * (1.0 + 2.0 * V.y * V.y), b2 = 0.5 - 0.5 * (uSunD.y - su); vec3 body = vD.rgb * (0.75 + 0.5 * cr) * clamp(1.0 - 1.9 * su, 0.45, 1.9) + vec3(0.02, 0.22, 0.18) * uSunC.rgb * (vD.w * b2 * b2 * b2) + vG.rgb, spec = vec3(0.0);',
  // 太陽／月亮的波光：只有波光那一帶才算；太亮時收一點，留住光的顏色
  '#if !RAIN', '  vec2 dz = (uSunD.xz + V.xz) / (uSunD.y + V.y) + s; float dd = dot(dz, dz) * vS.w; if (dd < 7.0) { spec = vS.rgb * exp(-dd); spec /= 1.0 + 0.85 * dot(spec, vec3(0.3, 0.5, 0.2)); }', '#endif',
  // 看不看得到底：夠深就完全不透明，那些海底才能不送。斜著看淺水時視線會落在沒有送的海底：那裡鋪著一片黑底（odin-sea.mjs seaPit），不會透出天空
  '  float up = vP.y - uLevel.x, Tm = 0.0; if (vM.y > 0.0) Tm = max(exp(-(sh.r * sh.r + max(up, 0.0) * 0.0625) * uKd.w * (1.61 - 0.21 * V.y)) * 1.1 - 0.1, 0.0);',
  // 沙灘的水線也算「旁邊有東西」：看水有多厚（不看離岸表，才會貼著真的水邊）；最邊上收掉，沙地那一側的碎沫接著（shoreCode rest）
  'float shut = 1.0;', '#if SURF', '  { float col = max(sh.r * sh.r * 16.0 + up, 0.0); if (sh.a > 0.1) { near = min(near, col * 3.2 + 6.0 - 6.0 * smoothstep(0.1, 0.5, sh.a) * uSurf.x); shut = smoothstep(0.0, 0.05, col); F *= mix(1.0, min(col * 4.0, 1.0), smoothstep(0.1, 0.5, sh.a)); } }', '#endif',
  // 白沫：水線（牆與船邊）有粗有細、有的地方斷開，旁邊漂一點碎沫
  `  if (near < (GALE > 0 ? 5.0 : 3.2)) { float gb = textureLod(uGust, xz * 0.041 - uLevel.w * vec2(${turns(11)}, ${turns(7)}), vM.z - 3.6).b, breath = (GALE > 0 ? clamp(up * mix(0.7, 0.5, min(uStorm.x * 5.0, 1.0)), -0.6, 1.8) : up * 0.7) + w1.x * 1.28, wide = 0.12 + 0.75 * gb * gb;`,
  '    cov += (clamp((wide - near + breath * 0.35) / (wide * 0.85), 0.0, 1.0) * (0.30 + 0.40 * gb) + smoothstep(2.6, 0.2, near - breath) * 0.30 * smoothstep(0.35, 0.85, gb)) * shut; }',
  '  cov = min(cov, GALE > 0 ? 1.4 : 1.0);',
  // 份量不到一成：碎沫圖要夠白（0.9 以上，千分之六的點）才看得到一點，不讀
  '#if GALE', '  if ((cov > 0.1 && D < 130.0) || (silk > 0.01 && D < 42.0)) { vec2 gf = xg;', '#else', '  if (cov > 0.1 && D < 130.0) { vec2 gf = textureLod(uGust, xz * vec2(0.017, 0.023), vM.z - 4.4).gb;', '#endif',
  `    vec2 fa = textureLod(uFoam, xf * 0.19 + gf * 0.06 + uLevel.w * vec2(${turns(14)}, ${turns(7)}), vM.z - 0.4).ra, fb = TIER > 0 ? textureLod(uFoam, xf * 0.83 - gf.yx * 0.09 + uLevel.w * vec2(${turns(-20)}, ${turns(13)}), vM.z + 1.7).ra : fa; float fn = fa.r * 0.50 + fb.r * 0.34 + fb.g * 0.16; foam = clamp((fn - 1.0 + cov) * 1.82, 0.0, 1.0) * smoothstep(0.0, 0.10, cov) * (0.55 + 0.45 * fb.g); foam *= 0.6 + 0.4 * foam; thick = 0.62 + 0.62 * fn;`,
  '#if GALE', '    silk *= mix(1.0, 1.55 * smoothstep(0.22, 0.74, fn), smoothstep(42.0, 9.0, D));', '#endif', // 近看：絲是一粒一粒的泡沫排成的，不是一抹白煙
  '  }',
  // 遠處看不清一塊塊，照份量變白；剛破過的水裡有氣泡，透出一點青；大浪的海暗而濁：倒影褪掉天的褐色、壓暗（NOAA 照片 wea00816：近處的海只有天的一半亮，偏灰綠）
  '  foam = mix(foam, min(cov, 1.0) * 0.75, smoothstep(45.0, 130.0, D));', '#if GALE', '  foam = max(foam, clamp(silk, 0.0, 0.88)); body = mix(body, vec3(0.20, 0.52, 0.52) * (vAmb + uSunC.rgb * max(uSunD.y, 0.0) * 0.4), clamp(old, 0.0, 1.0) * 0.30); refl = mix(refl, dot(refl, vec3(0.3, 0.5, 0.2)) * vec3(0.50, 0.70, 0.69), 0.9 * uStorm.x);', '#endif',
  '#if RAIN', '  foam = max(foam, vG.w);', '#endif', // 遠處一朵一朵看不清了，合成一層淡淡的白
  '  vec3 lin = F * refl + spec * (1.0 - foam) + (1.0 - F) * (1.0 - Tm) * body; float al = 1.0 - (1.0 - F) * Tm;',
  '#if RAIN', '  lin += vAmb * (0.55 * max(crest - 0.03, 0.0) * (1.0 - foam));', '#endif',
  '  lin = mix(lin, vec3(0.80, 0.84, 0.85) * (GALE > 0 ? mix(1.0, thick, min(uStorm.x * 5.0, 1.0)) : 1.0) * (vAmb * (GALE > 0 ? 1.25 + 1.55 * uStorm.x : 1.25) + uSunC.rgb * max(uSunD.y, 0.0) * 0.75), foam * 0.9); al = mix(al, 1.0, foam * 0.9);',
  '#if !RAIN', '  al = max(al, min(1.0, dot(spec, vec3(0.4))));', '#endif',
  '  vec3 c = sqrt(clamp(lin / max(al, 1e-3), 0.0, 1.0)); c = mix(c, uAir.rgb, vF.w); al = mix(al, 1.0, vF.w);', // 遠處的空氣：和天空低處同一個顏色
  '  if (off < 0.0 && uv != clamp(uv, 0.0, 1.0)) al = 0.0;', // 陸地那一側的圖外沒有海
  '  color = vec4(c * al, al) * uFx.y;', // uFx.y：和原廠水交疊時畫幾成（平常 1）
  '}'];
// 海面一支。TIER 0＝省電（沒有牆的倒影、泡沫一層）、SURF 有沙灘、RAIN 下雨、GALE 有長浪、HERO 正在打玩家的那一道浪（只在那幾秒用這一支）
const flags = o => [...Object.entries({ TIER: 1, SURF: 0, RAIN: 0, GALE: 0, HERO: 0, ...o }).map(([k, v]) => `#define ${k} ${Number(v)}`), `#define HTALL ${o.HERO ? 'heroD.y' : '0.0'}`];
export const stormTop = () => [...HEAD, ...flags({ GALE: 1, HERO: 1 }), ...SHARED]; // 撞牆的水、白霧（odin-sea-crash.mjs crashCode）共用的那一段
export function seaCode({ tier = 1, surf = 0, rain = 0, gale = 0, hero = 0 } = {}) {
  const top = [...HEAD, ...flags({ TIER: tier, SURF: surf, RAIN: rain, GALE: gale, HERO: hero }), ...SHARED, ...(surf ? ROLL : [])];
  return [[...top, ...VERTEX].join(NL), [...top, ...(rain ? DROP : []), ...FRAGMENT].join(NL)];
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
    '  vec2 p = d.xy * A.x; if (l == 1) p = back(p); float r = distance(p, uEye.xz), near = smoothstep(B.x - 0.12 * B.x, B.x + 0.12 * B.x + 0.01, r) * smoothstep(B.y, B.y * 0.8, r); if (near <= 0.0) return;',
    '  vec4 sh = textureLod(uShore, (p - uRect.xy) * uRect.zw, 0.0); if (sh.g < 0.505 || sh.b < 0.02) return;', // 陸地、木樁裡面沒有水
    '  float gap = max(r * uGrid.w / SEGS, min((r + 0.25) * uRing.x, uRing.z)), h = seaHigh(p, r, gap); if (uStorm.x > 0.0) { vec4 a, b; h += bigSea(p, gap, sh, textureLod(uOpen, p * uOpenK.xy, 0.0).r, a, b).x; }', // 和海面網格同一個高度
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
// 天空倒影小圖：天空自己的那一段（odin-sky.mjs SKY_SHADERS），換一個 main：整個上半球攤在一張圓盤上（立體投影，不用 atan），再做縮圖＝不同粗糙度的倒影。顏色濃一點點（像戴偏光鏡看海）在這裡就調好；存的是開根號的值
export const mirrorCode = sky => [sky.vertex, sky.fragment.slice(0, sky.fragment.indexOf('void main()')) + ['void main() {',
  '  vec2 p = vNdc * 1.05; float r2 = dot(p, p); vec2 q = p * 2.0 / (1.0 + r2); float h = (1.0 - r2) / (1.0 + r2); if (h < 0.0) { h = 0.0; q = normalize(p); }',
  '  vec3 s = sky(vec3(q.x, -h, q.y), h, 0.0); s = uAir.a > 0.0 ? mix(uAir.rgb, s, smoothstep(0.0, uAir.a, h)) : s; s *= s; s = max(mix(vec3(dot(s, vec3(0.3, 0.5, 0.2))), s, 1.3), 0.0); color = vec4(sqrt(s), 1.0);',
  '}'].join(NL)];
// ---- 水底與沙灘。地面的著色器一個字都不改，畫完接著畫這兩支（odin-sea.mjs floor），位置的式子和地面一樣：
//   bedCode：只看得到一點的海底，便宜的一支：顏色取自從正上方拍的小照片（uBed，一格一點），在頂點就調好水下的顏色，只剩光紋是每個點算的。很深的那片黑底也用這一支（沒有霧：蓋住它的是海面，霧由海面算）
//   shoreCode：疊在岸邊那幾片上（清楚看得到底的淺水、離水幾格的沙地）：水下的顏色、光紋；拍岸浪沖上沙灘、濕沙
// 疊上去的那支要「把底下已經畫好的顏色 c 換成 f(c)」，但混色只能乘同一個數再加：輸出 (f(b) − a b, a)，b＝照片裡這裡的顏色、a＝f 在 b 的斜率（三色取最小）→ 底下的紋路留著，差的顏色照照片補
// uSea：0 (幾成, 深度倍率, 最遠沖幾格, 1＝省電或下雨：濕沙不反光)、1 (光紋第幾張, 混多少, 多亮, -)、2 (霧從多遠, 1／多長, 有沒有霧, 白沫多亮)、3 照片的範圍 (x, z, 1／寬, 1／深)
const FLOOR = surf => [...HEAD, `#define SURF ${Number(surf)}`, 'uniform mat4 uModelViewMat, uProjectionMat; uniform vec4 uSea[4]; uniform sampler2DArray uCau; uniform sampler2D uBed;'];
// 頂點共用：d＝水面下幾格（水上是負的）、照片的顏色、霧（同地面 vG211Fog）、一個點蓋住幾格（以 2 為底；讀圖的縮圖級數用，斜看時少算一級）
const FLOOR_V = ['layout(location = 0) in vec3 aPosition;', 'vec3 bedOf(vec2 p) { return textureLod(uBed, (p - uSea[3].xy) * uSea[3].zw, 0.0).rgb; }', 'float fogOf(vec4 q) { float k = clamp((0.5 * (q.z + q.w) - uSea[2].x) * uSea[2].y, 0.0, 1.0); return uSea[2].z * k * k * (3.0 - 2.0 * k); }',
  'float lodOf(vec3 p) { vec3 E = uEye.xyz - vec3(p.x, -p.y, p.z); float D = length(E); return log2(D * uEye.w) + max(-log2(max(E.y / D, 0.02)) - 1.0, 0.0); }',
  'float glow(float d, vec2 p) { vec2 far = p - uEye.xz; return smoothstep(0.02, 0.35, d) * exp(-d * uSea[0].y * 0.35) * uSea[1].z * smoothstep(900.0, 780.0, dot(far, far)); }', '#define PLACE uProjectionMat * uModelViewMat * vec4( aPosition, 1.0)'];
// 光紋：兩層取暗的那個（網狀、不重複）；相鄰兩張放在同一張圖的兩個通道，一層只讀一次。30 格外糊成一片，不算
const NET = `float net(vec2 p, float l) { vec2 q = p / 5.3; float t = uLevel.w; vec2 a = textureLod(uCau, vec3(q + vec2(${turns(20)}, ${turns(13)}) * t, uSea[1].x), l + 4.6).ra, b = textureLod(uCau, vec3(mat2(0.74, 0.67, -0.67, 0.74) * q * 1.31 - vec2(${turns(16)}, ${turns(23)}) * t, uSea[1].x), l + 5.0).ra; float k = min(mix(a.x, a.y, uSea[1].y), mix(b.x, b.y, uSea[1].y)); return k * k * 5.0 - 0.55; }`;
const SINK = 'exp(-uKd.rgb * (max(d, 0.0) * uSea[0].y * 1.9))'; // 光下去＋看上來，水吃掉多少
export const bedCode = () => [[...FLOOR(0), ...FLOOR_V, 'out vec3 vC; out vec4 vP; out float vLod;',
  'void main() {',
  '  gl_Position = PLACE; float d = aPosition.y + uLevel.x; vC = bedOf(aPosition.xz) * ', `    ${SINK}; vP = vec4(aPosition.xz, glow(d, aPosition.xz), d > 11.0 ? 0.0 : fogOf(gl_Position)); vLod = lodOf(aPosition);`,
  '}'].join(NL), [...FLOOR(0), NET, 'in vec3 vC; in vec4 vP; in float vLod; out vec4 color;',
  'void main() { vec3 c = vC; if (vP.z > 0.02) c *= 1.0 + vP.z * net(vP.xy, vLod); color = vec4(mix(c, uAir.rgb, vP.w), 1.0); }'].join(NL)];
export const shoreCode = surf => [[...FLOOR(surf), ...FLOOR_V, 'out vec4 vP; out vec3 vBed; out float vLod;',
  '#if SURF', ...SURF, 'out vec4 vRun; out vec3 vLine; out vec3 vWhite;',
  'float seaRun(float x) { float u = 1.0 - x / 0.24, v = (x - 0.24) / 0.76; return x < 0.24 ? 1.0 - u * u : (1.0 - v * v) * (1.0 - 0.3 * v); }', '#endif', // 衝上來快、退下去慢
  'void main() {',
  '  gl_Position = PLACE; vec2 p = aPosition.xz; float d = aPosition.y + uLevel.x; vP = vec4(p.x, d, p.y, fogOf(gl_Position)); vBed = bedOf(p); vLod = lodOf(aPosition);',
  '#if SURF',
  // 沖上沙灘那一段看「正對的那段岸線」的時鐘：照自己的位置算的話，沿岸的浪有先後，遠處的沙會比水邊先濕，冒出一塊孤立的白沫
  '  vec2 u = (p - uRect.xy) * uRect.zw, k2 = uRect.zw * 2.0, c = p; vec4 sh = textureLod(uShore, u, 0.0); float e = (0.5 - sh.g) * 32.0;',
  '  if (e > 0.0 && e < 6.0) { vec2 n = vec2(textureLod(uShore, u + vec2(k2.x, 0.0), 0.0).g, textureLod(uShore, u + vec2(0.0, k2.y), 0.0).g) - sh.g; float l = length(n); c += n * (e * min(1.0 / max(l, 1e-4), 67.0)); }',
  // 和海面同一個時鐘：浪頭到岸線的那一刻開始往上沖。最近三波都沒沖到＝乾沙；Rz：再前一波留下的濕沙繼續乾到 0（少了它，換下一波的那一刻濕沙會少一截）。換下一波的那一刻每一項都接得起來，內插不會跳
  '  float q = uLevel.w / uSurf.y + surfPhase(c), row = surfRow(c), k = floor(q), x = q - k, R = uSea[0].z * (0.25 + surfAmp(row, k)), Rl = uSea[0].z * (0.25 + surfAmp(row, k - 1.0)), Rz = uSea[0].z * (0.25 + surfAmp(row, k - 2.0)), run = R * seaRun(x), wetTo = max(max(x > 0.24 ? R : run, Rl * (1.0 - 0.35 * x)), Rz * 0.65 * (1.0 - x)), up = x < 0.24 ? 1.0 : 1.0 - (x - 0.24) / 0.76;',
  '  vRun = vec4(run, wetTo, up, smoothstep(0.60, 0.24, x)); vLine = vec3(R - 0.05, x > 0.24 ? 0.38 * up : 0.0, e);',
  // 白沫不會比腳下的乾沙暗，日落時帶一點天色
  '  vec3 amb = textureLod(uSkyR, vec2(0.5), 7.0).rgb; amb *= amb; vec3 Y = vec3(0.3, 0.6, 0.1); vWhite = max(vec3(0.80, 0.84, 0.85) * (amb * uSea[2].w + uSunC.rgb * max(uSunD.y, 0.0) * 0.75), mix(vec3(1.0), amb / max(dot(amb, Y), 1e-3), 0.45) * dot(vBed * vBed, Y) * 1.35);',
  '  if (d < 0.0 && (e > wetTo + 4.5 || sh.a < 0.01 || d < -4.5)) gl_Position.z = gl_Position.w;', // 整片都沒沾到水：推到最遠，深度測試就丟掉（位置不動，接鄰的那一片不會歪）
  '#endif',
  '}'].join(NL), [...FLOOR(surf), NET, 'in vec4 vP; in vec3 vBed; in float vLod; out vec4 color;',
  '#if SURF', 'in vec4 vRun; in vec3 vLine; in vec3 vWhite;', '#endif',
  'void main() {',
  '  float d = vP.y, A = 1.0; vec3 M = vec3(1.0), K = vec3(0.0);', // f(c)²＝c² M² A＋K：M 變暗變色、A 被反光和白沫蓋掉後剩幾成、K 反光和白沫自己的光
  '#if SURF',
  // 頂點估的離岸距離和表上的差不到一格：離水邊遠的乾沙連岸邊表都不讀。e：離岸線往陸地幾格（邊線的彎曲離線時已經加進去）；W：濕沙多暗（下雨時旁邊的沙也濕了，只再深一點、不偏褐）
  '  if (d < 0.0 && vLine.z > vRun.y + 2.7) { color = vec4(0.0, 0.0, 0.0, 1.0); return; } vec4 sh = textureLod(uShore, (vP.xz - uRect.xy) * uRect.zw, 0.0); float e = (0.5 - sh.g) * 32.0, soft = smoothstep(0.10, 0.45, sh.a) * uSurf.x, run = vRun.x, wetTo = vRun.y, up = vRun.z; bool beach = d < 0.08 && d > -3.5 && soft > 0.01 && e > -2.5 && e < wetTo + 1.6; vec3 W = mix(vec3(0.64, 0.58, 0.53), vec3(0.84, 0.83, 0.83), min(uFx.x, 1.0));',
  '  if (d <= 0.0 && !beach) { color = vec4(0.0, 0.0, 0.0, 1.0); return; }',
  '#else', '  if (d <= 0.0) { color = vec4(0.0, 0.0, 0.0, 1.0); return; }', '#endif',
  `  if (d > 0.0) { M = ${SINK}; float fade = smoothstep(0.02, 0.35, d) * exp(-d * uSea[0].y * 0.35) * uSea[1].z; vec2 far = vP.xz - uEye.xz; if (fade > 0.02 && dot(far, far) < 900.0) M *= 1.0 + fade * net(vP.xz, vLod); }`,
  '#if SURF',
  '  if (d >= 0.08) M *= mix(vec3(1.0), W, soft * smoothstep(-2.5, -1.1, e)); else if (beach) {', // 水面下的沙是濕的，往外慢慢淡掉
  // 水沒到的地方只是微濕：變暗就好，不必算鏡子和白沫。邊緣一塊深一塊淺慢慢乾、越靠近水越深，不是整塊同色
  '    vec3 nz = textureLod(uGust, vP.xz * 0.31, clamp(vLod + 6.3, 0.0, 6.0)).rgb; float wet = smoothstep(wetTo + 0.85, wetTo - 0.95, e + (nz.g + nz.r * 0.5 - 0.75) * 0.95) * (0.55 + 0.45 * smoothstep(wetTo, 0.2, e)) * soft; M *= mix(vec3(1.0), W, wet);',
  '    if (e < wetTo + 0.12) {',
  // air：在水面下就不必再當鏡子（海面自己會反射）；剛退水的地方最亮，越往上越乾，不是整塊一樣亮
  '      float air = smoothstep(0.06, -0.02, d), film = smoothstep(run + 0.03, run - 0.30, e) * soft * air, dr = run - e, shine = smoothstep(wetTo + 0.1, wetTo - 1.6, e) * air * (0.35 + 0.65 * nz.g), mir = min(shine * soft * 0.42 + film * 0.42, 0.8); M *= mix(vec3(1.0), vec3(0.86, 0.95, 0.98), film * (0.35 + 0.65 * up));',
  // 濕沙像鏡子：平視最亮；有一層水時更亮更平；往下看（45 度以上）只反射 3%，不算
  '      vec3 V = uEye.xyz - vec3(vP.x, uLevel.x - d, vP.z); V *= inversesqrt(dot(V, V)); if (mir > 0.03 && V.y < 0.7 && uSea[0].w < 0.5) { float f1 = 1.0 - max(V.y, 0.03), f2 = f1 * f1, F = 0.02 + 0.98 * f2 * f2 * f1; vec3 Rv = vec3((nz.rb - 0.5) * 0.16 - V.xz, max(V.y, 0.05)); Rv *= inversesqrt(dot(Rv, Rv));',
  '        vec3 sky = textureLod(uSkyR, Rv.xy / (1.0 + Rv.z) * 0.4762 + 0.5, 2.0 - film * 1.5).rgb, H = uSunD.xyz + V; float hy = H.y * inversesqrt(dot(H, H)) - 0.02, sp = hy > 0.95 && uSunD.y > 0.0 ? pow(hy, mix(180.0, 420.0, film)) * min(uSunD.y * 20.0, 1.0) : 0.0; A = 1.0 - F * mir; K = (sky * sky * F + uSunC.rgb * F * sp * 9.0) * mir; }',
  // 白沫：最前緣一圈花邊、後面拖著網（往上沖時整片都是碎沫，接住海面那邊的浪沫）、退走後留一條線；rest：兩波之間水線上留著的碎沫，和海面那一側接起來
  '      float rush = vRun.w, edge = smoothstep(-0.05, 0.08, dr) * smoothstep(0.30 + 1.0 * up, 0.05, dr) * (0.50 + 0.45 * up), web = smoothstep(0.0, 0.3, dr) * exp(-max(dr, 0.0) * (0.45 - 0.27 * rush)) * (0.50 + 0.30 * rush) * up, left = smoothstep(0.16, 0.0, abs(e - vLine.x)) * vLine.y, rest = smoothstep(0.20, 0.02, -d) * (0.34 + 0.52 * nz.b), cov = min(max(max(edge, web), max(left, rest)), 1.0) * soft;',
  '      if (cov > 0.01) { vec2 w = nz.rg * 0.1, fa = textureLod(uFoam, vP.xz * 0.21 + w, vLod + 6.75).ra, fb = textureLod(uFoam, vP.xz * 0.77 - w, vLod + 8.6).ra; float lace = fa.x * 0.5 + fb.x * 0.34 + fb.y * 0.16, foam = smoothstep(1.0 - cov, 1.6 - cov, lace) * smoothstep(0.0, 0.08, cov) * (0.45 + 0.45 * fb.y); foam *= (0.55 + 0.45 * foam) * 0.92; A *= 1.0 - foam; K = mix(K, vWhite, foam); }',
  '    } }',
  '#endif',
  '  vec3 q = vBed * M, o = sqrt(min(q * q * A + K, 1.0)), g = M * q * A / max(o, 1e-3); float a = min(min(g.r, min(g.g, g.b)), 1.0); vec3 add = max(o - a * vBed, 0.0) * uSea[0].x; a = mix(1.0, a, uSea[0].x);',
  '  color = vec4(add * (1.0 - vP.w) + uAir.rgb * (vP.w * (1.0 - a)), a);', // 底下已經混過霧了：霧的那一份補回來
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
