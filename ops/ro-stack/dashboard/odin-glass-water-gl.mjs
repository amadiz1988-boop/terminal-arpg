// G8L-211 真實水珠玻璃（R7）：把 odin-glass-water.mjs 的水畫在玻璃上。掛在 odin-glass.mjs pass()：全畫面合成完、還綁著同一張目標時接著畫，只畫有水的地方（一顆水珠一個小四邊形），
// 不再對整個畫面算水滴場。借鏡來源：折射與焦散的算法照中控 12/22 樣片 g211-glass-optics/glass.html（使用者核准的長相標準）；影子＋聚光用「每顆一張小圖」的省力法＝ATI ToyShop
// （Tatarchuk, SIGGRAPH 2006 Advanced Real-Time Rendering 第 3 章）；水滴的樣子參考 RainEffect（Lucas Bebber, Codrops 2015，授權同 odin-glass-glsl.mjs 檔頭）。
// 光學：水 1.333、球帽水滴（接觸角約 53°）。視線從水裡出到空氣，在彎的水面折射：像凸透鏡，裡面是上下顛倒的廣角風景；太斜的地方全反射＝暗邊；三色折射率不同＝大水滴邊緣一點點色散。
// 風景讀一張 1/4 縮圖（sRGB＋縮圖鏈：顯示卡自動用線性光平均）：水滴把整個畫面縮進幾十個像素，本來就要讀縮小的版本，直接讀原圖會閃。
import { RIM_GLSL, WATER } from './odin-glass-water.mjs';
import { GLASS_VS } from './odin-glass-glsl.mjs';

const NL = JSON.parse('"\\n"'); // 同 odin-glass-glsl.mjs：打包器會把字串裡的換行展開成真的行
export const LENS = [ // 水滴、水珠共用
  '#version 300 es',
  'precision highp float; precision highp int;',
  // uS 1/4 縮圖（讀出來是線性光）、uSize 玻璃大小（長邊＝1）、uUp 天頂、uSd 光源（太陽／月亮）的方向：鏡頭座標 x 右、y 上、z 往前；uSunC 光色 × 強度（0＝被雲遮住、下山）；uSky 畫面外上方的天光；uPx 一個像素多大（長邊＝1）
  'uniform sampler2D uS, uGlow; uniform float uGlowOn, uVeil; uniform vec2 uSize, uSunAt; uniform vec3 uUp, uSd, uSunC, uSky, uLampC; uniform float uPx, uFine, uSkyIn;', // uFine 色散幾成（省電 0）；uSkyIn 畫面上緣看得到幾分天空（1＝水滴裡的天空直接用畫面上的天空色）；uSunAt 光源在畫面的位置；uLampC 夜裡燈火補回來的亮度
  'const float FOC = 1.07;', // 玻璃上水滴看出去的視角（固定的虛擬鏡片；RO 的鏡頭是 15° 望遠，照它算水滴裡全是畫面外的東西）
  'vec3 dirOf(vec2 uv) { return normalize(vec3((uv - 0.5) * uSize * 0.3 / FOC, 1.0)); }', // 0.3：畫面邊緣的水滴少斜一點，黑邊才不會整個擠到同一側
  'vec2 atOf(vec3 d, vec2 uv) { return 0.5 + (uv - 0.5) * 0.7 + d.xy / max(d.z, 0.08) * FOC / uSize; }',
  'vec4 see(vec2 u, float l) { return textureLod(uS, vec2(u.x, u.y > 1.0 ? 1.0 - min(0.12, (u.y - 1.0) * 0.25) : u.y), l + 3.5 * smoothstep(0.97, 1.12, u.y)); }', // 比畫面還高的地方：停在最上面那一條（不要鏡射回來看到地面），而且只取糊的：那一條被拉長，雨絲、草地會變成一條條直紋
  'vec3 V; vec3 beyond(vec3 c, vec3 d, vec2 u) { c = mix(c, uSky, (1.0 - uSkyIn) * smoothstep(1.0, 1.4, u.y) * smoothstep(-0.8, 0.05, dot(d, uUp))) * (1.0 - 0.5 * (1.0 - smoothstep(-0.5, 0.0, u.y))); return max(c, uSky * 0.62 * (1.0 - uSkyIn) * smoothstep(0.02, 0.27, d.y - V.y)); }', // V 看過去的方向（main 先設）。畫面外：往上是天、往下是暗的地面。最後一項：俯視鏡頭畫面裡沒有天，水滴的下緣（光往上偏的地方）仍接得到一點天光，在畫面哪裡都一樣（少了它就像一顆顆黑殼、南瓜子）
  'float clearSun() { return uSunC.r <= 0.0 || uSd.z < 0.05 || uSunAt.x < 0.0 || uSunAt.x > 1.0 || uSunAt.y < 0.0 || uSunAt.y > 1.0 ? 1.0 : smoothstep(0.20, 0.55, textureLod(uS, uSunAt, 2.5).r); }', // 光源被房子、樹、山擋住＝那一點不亮
  // 光在水滴上的亮點落在哪裡：光在前面＝穿過水滴折射（偏 41° 以內才看得到），光在背後＝水面反射；都在「光的反方向」那一側的邊緣（正對著太陽的也推到邊上：水滴中央要透明，不是珍珠）。回 (位置 xy, 多亮)
  'vec3 glint(vec3 V) { float off = acos(clamp(dot(V, uSd), -1.0, 1.0)) / 0.7225; vec2 to = uSd.xy - V.xy * dot(V, uSd); to /= max(length(to), 1e-4); float nz = sqrt(max(0.5 - 0.5 * uSd.z, 0.0)), back = sqrt(max(1.0 - nz * nz, 0.0)) / 0.8;',
  '  return vec3(-to * max(0.70, min(0.88, off < 1.0 ? 0.92 * (1.0 - pow(max(1.0 - off, 0.0), 3.2)) : back)), off < 1.0 ? mix(1.0, 0.25, off) : 0.45 * (1.0 - smoothstep(0.85, 1.02, back))); }',
  // 玻璃內側那層水氣在水珠前面：太陽在前面時，水珠也跟著染上它的光（同 COMP_FS 那一段；m 主角周圍少一點）
  'vec3 haze(vec3 c, vec2 uv, float m) { return uGlowOn > 0.0 ? 1.0 - (1.0 - min(c, 1.0) * exp(-uVeil * m)) * exp(-textureLod(uGlow, uv, 0.0).rgb * uGlowOn * m) : c; }',
  'vec3 enc(vec3 c) { return max(1.055 * pow(max(c, 1e-5), vec3(0.4166667)) - 0.055, 0.0); }', // 線性光 → 螢幕
].join(NL);

// 縮圖：4 個雙線性取樣＝4×4 平均；寫進 sRGB 貼圖（要給線性光）。a＝這一塊有多少是亮著的燈（夜裡，uLamp）：燈火實際比畫面最亮的白還亮很多，8 位元存不下，另外記面積，用的時候再把亮度加回來
export const SMALL_FS = ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec2 uStep; uniform float uLamp;',
  'vec3 dec(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }',
  'float lit(vec3 c) { return smoothstep(0.56, 0.72, max(c.r, c.g)) * smoothstep(0.11, 0.17, 0.5 * (c.r + c.g) - c.b) * max((1.0 - smoothstep(0.09, 0.15, c.r - c.g)), (1.0 - smoothstep(0.30, 0.45, c.b / max(c.r, 0.01)))); }', // 燈本身：亮、偏黃（紅綠差不多），或火焰那種很飽和的橘；被燈照亮的地板一樣亮，但是淡橘，不算
  'void main() { vec3 a = texture(uTex, vUv + uStep).rgb, b = texture(uTex, vUv - uStep).rgb, c = texture(uTex, vUv + vec2(uStep.x, -uStep.y)).rgb, d = texture(uTex, vUv + vec2(-uStep.x, uStep.y)).rgb;',
  '  o = vec4((dec(a) + dec(b) + dec(c) + dec(d)) * 0.25, uLamp * 0.25 * (lit(a) + lit(b) + lit(c) + lit(d))); }'].join(NL);

// 光在玻璃上往前散（1/8 大小，畫面平滑看不出來）：玻璃上薄薄一層灰、水氣把太陽、月亮、燈的光往前散開＝離光越近越亮（Henyey-Greenstein 前向散射，Gu 等 2007 "Dirty Glass"）；
// 霧裡的小水滴大小差不多＝中心亮斑＋很淡的彩色環，紅在外圈（繞射光環）。uL＝(光源在畫面的位置, 亮度)；uFilm 灰、水氣多厚，uMist 霧多厚；結果除以 uMax 存
export const GLOW_FS = [LENS, 'in vec2 vUv; out vec4 o; uniform vec3 uL, uLc; uniform float uFilm, uMist, uMax, uSpread;',
  'float hg(float c, float g) { return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }',
  'vec3 corona(float th) { vec3 x = th * vec3(1.0, 1.12, 1.32) * 30.0, a = x - 5.1, b = x - 8.4; return exp(-x * x * 0.27) + 0.055 * exp(-a * a * 0.9) + 0.018 * exp(-b * b * 0.9); }',
  'void main() { float t = length((vUv - uL.xy) * uSize) / FOC, c = cos(min(t, 3.1)), s = uL.x < 0.0 || uL.x > 1.0 || uL.y < 0.0 || uL.y > 1.0 ? 1.0 : smoothstep(0.20, 0.55, max(textureLod(uS, uL.xy, 2.0).r, textureLod(uS, uL.xy, 3.5).r));', // 太陽被房子、山擋住（那一點是暗的）＝沒有光暈
  '  o = vec4(uLc * uL.z * s * (uFilm * max(0.0, 0.24 * hg(c, 0.78) + 0.34 * exp(-t * uSpread) + 1.2 * exp(-t * 20.0) - 0.022) + uMist * (0.10 * hg(c, 0.88) + 0.30 * hg(c, 0.55) + 0.8 * corona(t))) / uMax + mix(uLc, vec3(1.0), 0.6) * uL.z * s * min(1.0, uFilm) * exp(-t * t * 2600.0), 1.0); }'].join(NL); // 最後一項：太陽本身透過濕玻璃的亮核

// 霧裡散過來的光（1/8 大小先算好）：四周的模糊景＋夜裡燈火散開的光暈（中心亮、外面一大圈越來越淡；越外圈越紅＝小水滴的繞射光環）。存成「平方＝線性」給 COMP_FS 直接混
export const HAZE_FS = ['#version 300 es', 'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uS; uniform vec3 uLampC;',
  // 縮圖鏈第 l 層用 B 樣條放大（4 個雙線性取樣）：平滑、看不出格子，不用另外跑模糊
  'vec4 soft(vec2 uv, int l) { vec2 n = vec2(textureSize(uS, l)), p = uv * n - 0.5, f = fract(p), i = p - f + 0.5, g = 1.0 - f, w0 = g * g * g / 6.0, w1 = (4.0 - 3.0 * f * f * (2.0 - f)) / 6.0, w3 = f * f * f / 6.0, s0 = w0 + w1, s1 = 1.0 - s0, a = (i - 1.0 + w1 / s0) / n, b = (i + 1.0 + w3 / s1) / n; float L = float(l);',
  '  return mix(mix(textureLod(uS, b, L), textureLod(uS, vec2(a.x, b.y), L), s0.x), mix(textureLod(uS, vec2(b.x, a.y), L), textureLod(uS, a, L), s0.x), s0.y); }',
  'void main() { vec4 a = soft(vUv, 3), b = soft(vUv, 5); vec3 f = mix(a.rgb, b.rgb, 0.35), lamp = vec3(0.0); if (uLampC.r > 0.0) f += lamp = uLampC * (a.a * vec3(0.30, 0.42, 0.75) + b.a * vec3(0.9) + soft(vUv, 6).a * vec3(2.2, 1.75, 1.2));',
  '  f = max(1.055 * pow(max(f, 1e-5), vec3(0.4166667)) - 0.055, 0.0); o = vec4(f * f, min(0.25 * lamp.r, 1.0)); }'].join(NL); // a＝這裡有多少是燈火的光暈（浮塵用，COMP_FS）

// 滿玻璃的細水珠：位置、大小、壽命都由編號的亂數決定（沒有頂點資料）。每顆活 14～60 秒就換一個地方重長（雨停 uTime 停住＝不再換）；剛被水滴滑過（uTrail）、手擦過（uWipe）的地方先沒有，再從小長回來。
// 幾個像素大的水珠看不清裡面的風景，只算三個方向：下半看到上面的亮、上半看到下面的暗、中間是後面的景；每個頂點算一次，像素只內插
export const BEAD_VS = [LENS,
  'uniform sampler2D uTrail, uWipe; uniform vec4 uBead; uniform vec3 uHero; uniform vec2 uGrid; uniform float uWiped, uLife, uWind;', // uBead＝(時間, 有多濕, 濃度, 擦痕邊的水堆多高)；uGrid 幾欄幾列（一格一顆、格子裡隨機放＝不會疊成一串；第幾顆放哪一格是打散的：少畫幾顆＝到處都稀一點，其他的不換位置）；uHero＝主角 uv、那一圈留幾成
  'out vec2 p; flat out vec3 cT, cM, cB; flat out vec4 vG; flat out vec2 vR; flat out vec3 vL;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }', // 整數雜湊（同 odin-glass-glsl.mjs hu）
  'float h1(uint a, uint b) { return float(hu(a * 1597334677U ^ b * 3812015801U) >> 8) / 16777216.0; }',
  'float patchy(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); uint a = uint(i.x) * 131U + uint(i.y); return mix(mix(h1(a, 900U), h1(a + 131U, 900U), f.x), mix(h1(a + 1U, 900U), h1(a + 132U, 900U), f.x), f.y); }', // 玻璃上有的地方水珠密、有的地方疏
  RIM_GLSL, 'vec2 uv0; vec3 look(vec3 d, float l) { vec2 u = atOf(d, uv0); vec4 c = see(u, l); return beyond(c.rgb, d, u) + uLampC * c.a; }',
  'void main() {',
  '  int nth = gl_VertexID / 3, corner = gl_VertexID % 3; uint i = uint(nth) + 1U; float t = uBead.x / mix(14.0, 60.0, h1(i, 1U)) + h1(i, 2U), gen = floor(t), f = t - gen; uint g = uint(int(gen)) * 16U;',
  '  float r = 0.0009 + 0.0021 * pow(h1(i, g + 5U), 2.6), late = h1(i, g + 6U); gl_Position = vec4(2.0, 2.0, 2.0, 1.0); if (r < 0.35 * uPx || h1(i, g + 7U) > uBead.y * 1.12) return;', // 不到三分之一個像素看不見、玻璃還沒那麼濕：先跳過，後面的都不用算
  '  uint col = uint(uGrid.x), at = uint(nth) * 7919U % (col * uint(uGrid.y)); vec2 cell = uSize / uGrid, uv = (vec2(at % col, at / col) + 0.5) * cell; uv = (uv + (vec2(h1(i, g + 3U), h1(i, g + 4U)) - 0.5) * (cell * 1.15 - r)) / uSize;',
  '  float wet = 1.0 - uWind * (1.0 - g211Rim(uv * 2.0 - 1.0)); if (wet <= 0.0) return;', // 迎面風：中間沒有水（odin-glass-water.mjs rim）
  '  float gone = smoothstep(0.15, 0.5, texture(uTrail, uv).r), wv = 0.0; if (uWiped > 0.5) { wv = texture(uWipe, uv).r; gone = max(gone, smoothstep(0.25, 0.55, wv) * smoothstep(late * 0.7, late * 0.7 + 0.3, uLife)); }',
  '  float hero = 1.0 - smoothstep(0.12, 0.34, length((uv - uHero.xy) * uSize * vec2(1.0, 1.1)));',
  '  r *= sqrt(smoothstep(0.0, 0.012, f) * (1.0 - smoothstep(0.985, 1.0, f)) * smoothstep(late * 0.55, late * 0.55 + 0.4, 1.0 - gone)) * smoothstep(0.0, 0.12, uBead.y * 1.12 - h1(i, g + 7U)) * step(h1(i, g + 8U), wet * uBead.z * mix(1.0, uHero.z, hero) * mix(0.30, 1.35, patchy(uv * uSize * 7.0)));',
  '  if (uWiped > 0.5 && uBead.w > 0.0) { float h = 14.0 * uPx * 3.0 / uSize.y, side = texture(uWipe, uv + vec2(0.0, h)).r - texture(uWipe, uv - vec2(0.0, h)).r; r *= 1.0 + uBead.w * smoothstep(0.03, 0.25, abs(side) + wv) * (1.0 - smoothstep(0.3, 0.62, wv)) * mix(0.1, 0.6, smoothstep(-0.15, 0.25, side)); }', // 手推到兩側的水：擦痕邊的細水珠比較大顆，下緣多一點（重力）
  '  if (r < max(0.0004, 0.35 * uPx)) return;',
  // 一顆一個三角形（剛好包住圓）；裡面看到什麼（flat）只在最後一個頂點算：GLES 3.0 規定 flat 取三角形最後那個頂點的值。不用 instancing：一個 instance 才三個頂點，很多顯示卡反而慢（軟體顯示卡慢十倍）
  '  float pad = 1.0 + 1.0 * uPx / r; p = (corner == 0 ? vec2(0.0, 2.0) : vec2(corner == 1 ? -1.7320508 : 1.7320508, -1.0)) * pad; vec2 oval = vec2(1.0, 0.86 + 0.34 * h1(i, g + 9U));',
  '  gl_Position = vec4((uv + p * oval * r / uSize) * 2.0 - 1.0, 0.0, 1.0); if (corner < 2) return;',
  '  vR = vec2(r / uPx, 1.0); uv0 = uv; V = dirOf(uv); cM = look(V, 2.5); cB = look(normalize(V + vec3(0.0, 0.55, 0.0)), 3.5); cT = look(normalize(V - vec3(0.0, 0.55, 0.0)), 3.5);',
  '  vec3 spot = glint(V); vG = vec4(spot.xy, max(0.16, 0.65 / vR.x), spot.z); vL = uSunC * clearSun();',
  // 亮的背景前（天空）：真的水珠幾乎透明，只剩一側細細的暗邊；暗的背景前才看得出上暗下亮
  '  float bright = smoothstep(0.18, 0.62, max(cM.r, max(cM.g, cM.b))); vR.y = mix(1.0, 0.4, bright);',
  '  float m = 0.97 * mix(1.0, 0.3, hero); cM = enc(haze(cM, uv, m)); cB = enc(haze(cB, uv, m)); cT = enc(haze(cT, uv, m)); }',
].join(NL);
export const BEAD_FS = ['#version 300 es', 'precision highp float; in vec2 p; flat in vec3 cT, cM, cB; flat in vec4 vG; flat in vec2 vR; flat in vec3 vL; uniform float uField, uK; out vec4 o;',
  'void main() { float d = length(p), a = clamp((1.0 - d) * vR.x + 0.5, 0.0, 1.0) * min(1.0, vR.x / 1.1) * uK; if (uField > 0.5) { o = vec4(a * (1.0 - 0.4 * d * d), 0.0, 0.0, 1.0); return; }',
  '  if (a <= 0.0) { o = vec4(0.0); return; }', // 三角形在水珠外面的那幾角：完全透明，混色後本來就什麼都不留，後面不用算（FPS-L1 R4）
  '  float y = p.y + 0.10 - 0.25 * p.x * p.x; vec3 c = y > 0.0 ? mix(cM, cT, smoothstep(0.12, 0.75, y) * vR.y) : mix(cM, cB, smoothstep(0.05, 0.6, -y));',
  '  c *= 1.0 - smoothstep(0.60, 1.0, d) * max(0.0, 0.20 + 0.56 * p.y) * vR.y;', // 全反射的暗邊：上緣最深、下緣被天光照亮
  '  c = 1.0 - (1.0 - c) * exp(-vL * vG.w * 2.4 * (1.0 - smoothstep(vG.z * 0.25, vG.z, length(p - vG.xy))));',
  '  o = vec4(c, a); }'].join(NL);

// 一顆顆真的水滴：uData 每顆三格＝(x, y, 半徑, 拉長)、(亂數, 濃度, 斜, 速度)、(剛併過的長軸)。大顆的上窄下寬、滑動的往上拖出尾巴；剛併過的還是長條，慢慢收圓；水往下墜所以下半比較鼓
const DROP_AT = ['uniform highp sampler2D uData; uniform vec3 uHero; uniform vec2 uGrow;', // highp：位置是 32 位元浮點，取樣器預設低精度，手機會照低精度讀（水滴抖動）；uGrow＝(四邊形比水滴大幾倍, 只畫半徑大於這個的)
  'vec4 A, B; vec2 K; float R; vec2 corner() { A = texelFetch(uData, ivec2(gl_InstanceID, 0), 0); B = texelFetch(uData, ivec2(gl_InstanceID, 1), 0); K = texelFetch(uData, ivec2(gl_InstanceID, 2), 0).xy;',
  '  float hero = 1.0 - smoothstep(0.12, 0.34, length((A.xy / uSize - uHero.xy) * uSize * vec2(1.0, 1.1))); R = mix(A.z, min(A.z, 0.0072) * (1.0 - smoothstep(uHero.z - 0.08, uHero.z, B.x)), hero);', // 主角周圍：大顆的縮小、只留幾成
  '  return (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * (uGrow.x + uPx / max(R, 1e-6)); }',
  'vec4 place(vec2 q, vec2 shift) { vec2 e = vec2(q.x * R, q.y * R * (1.0 + A.w) + R * A.w * 0.55); float l = length(K); if (l > 0.01) { vec2 u = K / l; e += u * dot(e, u) * l * 0.9 - (e - u * dot(e, u)) * l * 0.30; } e.x += B.z * e.y; return vec4((A.xy + e + shift) / uSize * 2.0 - 1.0, 0.0, 1.0); }',
  // 不圓的邊：角度 2、3、5 倍頻，大小看這一顆的亂數
  'float round1(vec2 q, float id, out vec2 c) { float len = length(q); c = q / max(len, 1e-4); vec2 c2 = vec2(c.x * c.x - c.y * c.y, 2.0 * c.x * c.y), c3 = vec2(c2.x * c.x - c2.y * c.y, c2.y * c.x + c2.x * c.y); vec2 c5 = vec2(c3.x * c2.x - c3.y * c2.y, c3.y * c2.x + c3.x * c2.y); return len * (1.0 + 0.11 * dot(c2, vec2(cos(id * 6.3), sin(id * 6.3))) + 0.065 * dot(c3, vec2(cos(id * 17.0), sin(id * 17.0))) + 0.022 * dot(c5, vec2(cos(id * 41.0), sin(id * 41.0)))); }'];
export const DROP_VS = [LENS, DROP_AT[0], ...DROP_AT.slice(1, 5),
  'out vec2 p, vUv; flat out vec4 k; flat out vec3 dk, sc, gp; flat out float hm;', // dk：全反射的地方看到的暗（四周的平均再壓暗）
  'void main() { p = corner(); gl_Position = place(p, vec2(0.0)); vUv = gl_Position.xy * 0.5 + 0.5; k = vec4(R, A.w, B.x, B.y); dk = textureLod(uS, A.xy / uSize, 6.0).rgb * 0.25; sc = uSunC * clearSun(); gp = glint(dirOf(A.xy / uSize)); hm = 0.97 * mix(1.0, 0.3, 1.0 - smoothstep(0.13, 0.30, length((A.xy / uSize - uHero.xy) * uSize * vec2(1.0, 1.25)))); if (R <= uGrow.y) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }'].join(NL);
export const DROP_FS = [LENS, 'in vec2 p, vUv; flat in vec4 k; flat in vec3 dk, sc, gp; flat in float hm; uniform float uField, uK; out vec4 o;', DROP_AT[5],
  'float lod; vec3 env(vec3 d) { vec2 u = atOf(d, vUv); vec4 c = see(u, lod); return beyond(c.rgb, d, u) + uLampC * c.a; }',
  'void main() {',
  '  vec2 q = p, c; float up = max(q.y, 0.0); q.x *= 1.0 + up * up * 0.30 * min(k.y * 1.8, 1.0); float d = round1(q, k.z, c), a = clamp((1.0 - d) * k.x / uPx + 0.5, 0.0, 1.0) * k.w * uK, e = min(d, 1.0);',
  '  if (uField > 0.5) { o = vec4(a * (1.0 - 0.4 * e * e), 0.0, 0.0, 1.0); return; }',
  '  if (a <= 0.0) { o = vec4(0.0); return; }', // 四邊形在水滴外面的那幾角（一半以上的點）：完全透明，混色後什麼都不留，折射與讀圖都不用做（FPS-L1 R4）
  '  vec2 T = mix(0.66, 0.81, smoothstep(-0.7, 0.75, c.y + 0.25 * (k.z - 0.5))) * c * e * vec2(1.0, 1.0 / (1.0 + 0.5 * k.y * smoothstep(-0.3, 0.4, c.y))) + vec2(0.0, 0.14 * (1.0 - e * e)); vec3 N = vec3(T, sqrt(max(1.0 - dot(T, T), 0.03))); V = dirOf(vUv); vec3 m = refract(V, -N, 1.333);', // N：水面朝外的法線。滑動的：拖出來的尾巴（上面）扁，頭（下面）照樣鼓。上緣比下緣斜（水往下墜）：上緣全反射＝暗、由粗到細往兩側收；下緣不到全反射，看得到上面的天＝亮
  '  float out1 = clamp(dot(m, N), 0.0, 1.0); lod = log2(max(1.0, 0.21 * (1.333 / max(out1, 0.08) - 1.0 / N.z) / k.x)) - 0.15;', // 水滴把景縮小幾倍＝要讀哪一層縮圖（越靠邊縮得越厲害）
  '  vec3 col = env(m); if (uFine > 0.01 && k.x > 0.0058) { col.r = env(refract(V, -N, 1.333 - 0.009 * uFine)).r; col.b = env(refract(V, -N, 1.333 + 0.012 * uFine)).b; }', // 色散：大顆才看得出來
  '  float pass = 1.0 - pow(1.0 - out1, 4.0); col = col * pass + dk * (1.0 - pass);', // 越斜出去越少，全反射＝看不到外面＝暗
  // 太陽：反方向那一側的邊緣一道小而銳利的亮點（沿著邊拉長一點），那一側的邊也被照亮（黃昏＝暖色亮邊）
  '  vec2 side = normalize(gp.xy + 1e-5), rel = c * e - gp.xy; float spot = length(vec2(dot(rel, side), 0.5 * dot(rel, vec2(-side.y, side.x)))); vec3 g = sc * gp.z * (30.0 * (1.0 - smoothstep(0.015, 0.135, spot)) * (1.0 - smoothstep(0.06, 0.135, spot)) + 1.1 * smoothstep(0.62, 1.0, e) * pow(max(dot(c, side), 0.0), 2.0));',
  '  o = vec4(enc(haze(1.0 - (1.0 - min(col, 1.0)) * exp(-g), vUv, hm)), a); }'].join(NL);

// 光穿過大水滴落在玻璃內側（薄薄一層灰、呼氣）：一塊影子、中間聚光、背光側一道亮弧，往光的反方向偏。輸出＝(加上去的光, 影子遮掉幾成)
export const SHADE_VS = [LENS, DROP_AT[0], ...DROP_AT.slice(1, 5), 'uniform vec2 uCast; out vec2 p; flat out vec4 k; flat out vec3 kl; flat out float dim;', // uCast＝(玻璃內側離水滴多遠, 那一層灰多厚)；dim＝那裡看到的光有幾成是灰散過來的：影子只擋得掉這一份（亮的天空前幾乎沒有影子，暗的地方才明顯）
  'float hg(float c, float g) { return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }',
  'void main() { p = corner(); vec3 V = dirOf(A.xy / uSize); float ct = dot(V, uSd), f = (0.16 * hg(ct, 0.72) + 0.34 * hg(ct, 0.25)) * smoothstep(0.05, 0.4, uSd.z); vec2 s = (uSd.xy / max(uSd.z, 0.2) - V.xy / V.z) * uCast.x; float l = length(s); s = s / max(l, 1e-4) * clamp(l, R * 1.45, 0.06);', // 至少偏出水滴外面：聚光要落在旁邊的玻璃上，疊在水滴中央就像一顆珍珠
  '  gl_Position = R > uGrow.y ? place(p, -s) : vec4(2.0, 2.0, 2.0, 1.0); k = vec4(normalize(s + 1e-5), B.x, B.y); kl = uSunC * clearSun() * f * uCast.y; vec3 bg = textureLod(uS, A.xy / uSize - s / uSize, 2.5).rgb; dim = max(kl.r, max(kl.g, kl.b)) / (max(bg.r, max(bg.g, bg.b)) + max(kl.r, max(kl.g, kl.b)) + 0.02); }'].join(NL);
export const SHADE_FS = ['#version 300 es', 'precision highp float; in vec2 p; flat in vec4 k; flat in vec3 kl; flat in float dim; uniform float uK; out vec4 o;', DROP_AT[5],
  'void main() { vec2 c; float d = round1(p, k.z, c); vec2 f = p + k.xy * 0.19; vec3 foc = 1.5 * exp(-dot(f, f) / vec3(0.085, 0.105, 0.130)); float sh = (1.0 - smoothstep(0.72, 1.35, d)), arc = (1.0 - smoothstep(0.0, 0.30, abs(d - 1.12))) * smoothstep(-0.2, 1.0, -dot(c, k.xy));', // 三色的聚光大小差一點＝邊緣一點點彩
  '  o = vec4(kl * (foc * sh + 0.4 * arc) * dim, 0.26 * sh * dim * dim) * k.w * uK; }'].join(NL);

// 疊上去版（FPS-L1 R7b～R7e）：水珠不讀當下畫面，改讀一張不到 100 點寬的小圖（scenery；主程式照地面色、天空色、角色色點拼出來的）。
// 那張圖約等於原本 1/4 縮圖再往下 3 層，所以每一處讀圖的層數少 3 左右；算式其餘照舊。每一組 [原文, 換成]，原文對不上就丟錯（著色器改了這裡要跟著改）
export const FOR_SCENERY = [['l + 3.5 * smoothstep(0.97, 1.12, u.y)', 'max(l - 3.2, 0.0) + 2.0 * smoothstep(0.97, 1.12, u.y)'], ['textureLod(uS, uSunAt, 2.5)', 'textureLod(uS, uSunAt, 0.0)'],
  ['max(textureLod(uS, uL.xy, 2.0).r, textureLod(uS, uL.xy, 3.5).r)', 'max(textureLod(uS, uL.xy, 0.0).r, textureLod(uS, uL.xy, 0.5).r)'], ['textureLod(uS, A.xy / uSize, 6.0)', 'textureLod(uS, A.xy / uSize, 2.8)'],
  ['textureLod(uS, A.xy / uSize - s / uSize, 2.5)', 'textureLod(uS, A.xy / uSize - s / uSize, 0.0)'], ['soft(vUv, 3), b = soft(vUv, 5)', 'soft(vUv, 0), b = soft(vUv, 2)'], ['soft(vUv, 6)', 'soft(vUv, 3)']];
export const forScenery = (...texts) => { const out = texts.map(t => FOR_SCENERY.reduce((x, [a, b]) => x.replaceAll(a, b), t)); for (const [a] of FOR_SCENERY) if (!texts.some(t => t.includes(a))) throw new Error(`scenery shader: no "${a}"`); return out; };
// gl；createProgram：Legacy 的（回 program.uniform）；draw(程式)：畫滿一張（odin-glass 的四邊形）
export function createWaterLayer({ gl, createProgram, fill, toss = () => {}, send = g => g }) { // toss(g)：現在綁著的畫布馬上要整張重畫（省力玻璃先把舊內容丟掉）；send(g)：用誰設參數（省力玻璃給一個「值沒變就不重送」的）
  const P = { small: createProgram(gl, GLASS_VS, SMALL_FS), bead: createProgram(gl, BEAD_VS, BEAD_FS), drop: createProgram(gl, DROP_VS, DROP_FS), shade: createProgram(gl, SHADE_VS, SHADE_FS), glow: createProgram(gl, GLASS_VS, GLOW_FS), haze: createProgram(gl, GLASS_VS, HAZE_FS) };
  const cap = WATER.cap + 48, D = new Float32Array(cap * 12); let small = null, glow = null, haze = null, data = null, trail = null, trailSize = null, fresh = false, copy = null; // fresh：這一格的縮圖是剛畫的（不是沿用上一格的）
  // 水滴資料上傳（先切到第 0 格再叫）。一趟版在開始畫最後那一趟之前先傳，其他照舊在畫水珠前傳。為什麼要分：Safari 的 WebGL（ANGLE 的 Metal 後端，TextureMtl.mm GetBlitCommandEncoderForResources）
  // 上傳到「這一批還沒送出的指令裡已經畫過的貼圖」會把正在畫的那一趟切斷（整張存出去、之後再整張讀回來）；怪貼玻璃時同一格會畫兩次水珠，舊的寫法第二次上傳就會這樣
  const put = g => {
    if (!data) data = make(1, g.RGBA32F, cap, 3, g.CLAMP_TO_EDGE, g.NEAREST); else g.bindTexture(g.TEXTURE_2D, data);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 4); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, cap, 3, g.RGBA, g.FLOAT, D); };
  const make = (levels, format, w, h, wrap, min) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, min === gl.NEAREST ? gl.NEAREST : gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
  let PS = null; const prog = () => { if (!small?.env) return P; if (!PS) { const [bv, dv, df, sv, gf, hf] = forScenery(BEAD_VS, DROP_VS, DROP_FS, SHADE_VS, GLOW_FS, HAZE_FS); PS = { bead: createProgram(gl, bv, BEAD_FS), drop: createProgram(gl, dv, df), shade: createProgram(gl, sv, SHADE_FS), glow: createProgram(gl, GLASS_VS, gf), haze: createProgram(gl, GLASS_VS, hf) }; } return PS; }; // 讀小圖的那一組程式：用到才編（疊上去版預設不啟用）
  const dropSmall = keep => { for (const t of [small, glow, haze, keep ? null : copy]) if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); } small = glow = haze = null; if (!keep) copy = null; }; // keep：剛從畫布抄來、正要縮的那張（grab）留著
  const board = (g, levels, w, h, wrap, min) => { const tex = make(levels, g.SRGB8_ALPHA8, w, h, wrap, min), fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0); return { tex, fb, w, h }; };
  const eighth = g => board(g, 1, Math.max(1, Math.round(small.w / 2)), Math.max(1, Math.round(small.h / 2)), g.CLAMP_TO_EDGE, g.LINEAR), onto = (g, t, p) => { g.useProgram(p); g.bindFramebuffer(g.FRAMEBUFFER, t.fb); toss(g); g.viewport(0, 0, t.w, t.h); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, small.tex); };
  return {
    data: D, cap,
    // 場景縮成 1/4（連縮圖鏈）；水滴、霧都讀它。keep：沿用上一格的那張（有的話）
    shrink(g, input, W, H, lamp = 0, keep = false) {
      const w = Math.max(1, Math.round(W / 4)), h = Math.max(1, Math.round(H / 4)); g.activeTexture(g.TEXTURE0);
      if (keep && small?.w === w && small.h === h) { fresh = false; return small.tex; } fresh = true;
      if (!small || small.w !== w || small.h !== h) { dropSmall(input === copy?.tex); small = board(g, 1 + Math.floor(Math.log2(Math.max(w, h))), w, h, g.MIRRORED_REPEAT, g.LINEAR_MIPMAP_LINEAR); }
      g.useProgram(P.small); g.bindFramebuffer(g.FRAMEBUFFER, small.fb); toss(g); g.viewport(0, 0, w, h); g.bindTexture(g.TEXTURE_2D, input); g.uniform1i(P.small.uniform.uTex, 0); g.uniform2f(P.small.uniform.uStep, 1 / W, 1 / H); g.uniform1f(P.small.uniform.uLamp, lamp); fill(P.small);
      g.bindTexture(g.TEXTURE_2D, small.tex); g.generateMipmap(g.TEXTURE_2D); return small.tex;
    },
    // 場景直接畫在畫布上（乾玻璃疊上去）：這一格全部畫完後從畫布抄一張 1/4 的，再交給 shrink
    // 電腦（DPR 不到 2）的畫布有 4 倍取樣：WebGL 不准從這種畫布縮著 blit，格式不同也不准（INVALID_OPERATION，貼圖留全黑＝12/29 正式機水珠全黑）。那時抄同樣大的一張（copyTexSubImage2D 會先併成一般畫面），shrink 本來就會縮
    grab(g, W, H) {
      if (copy?.W !== W || copy.H !== H) { if (copy) { g.deleteTexture(copy.tex); g.deleteFramebuffer(copy.fb); } const many = g.getContextAttributes?.()?.antialias === true, w = many ? W : Math.max(1, Math.round(W / 4)), h = many ? H : Math.max(1, Math.round(H / 4)); g.activeTexture(g.TEXTURE0); const tex = make(1, g.RGB8, w, h, g.CLAMP_TO_EDGE, g.LINEAR), fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0); copy = { tex, fb, w, h, W, H, many }; }
      if (copy.many) { g.bindFramebuffer(g.FRAMEBUFFER, null); g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, copy.tex); g.copyTexSubImage2D(g.TEXTURE_2D, 0, 0, 0, 0, 0, W, H); return copy.tex; }
      g.bindFramebuffer(g.READ_FRAMEBUFFER, null); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, copy.fb); g.blitFramebuffer(0, 0, W, H, 0, 0, copy.w, copy.h, g.COLOR_BUFFER_BIT, g.LINEAR); return copy.tex;
    },
    // 疊上去版：水珠與霧光要讀的景換成這張小圖（px：w×h×4 位元組，螢幕色，第 0 列＝畫面最下面；a＝那一點有幾成是亮著的燈）。連縮圖鏈；之後 mist／halo／draw 都讀它，直到下一次 shrink
    scenery(g, px, w, h) {
      g.activeTexture(g.TEXTURE0); if (!small?.env || small.w !== w || small.h !== h) { dropSmall(); small = { tex: make(1 + Math.floor(Math.log2(Math.max(w, h))), g.SRGB8_ALPHA8, w, h, g.MIRRORED_REPEAT, g.LINEAR_MIPMAP_LINEAR), fb: null, w, h, env: true }; } else g.bindTexture(g.TEXTURE_2D, small.tex);
      g.pixelStorei(g.UNPACK_ALIGNMENT, 4); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px); g.generateMipmap(g.TEXTURE_2D); fresh = true; return small.tex;
    },
    scene: () => (small?.env ? small.tex : null), held: () => small?.tex ?? null, stale() { fresh = false; }, // held：手上那張（不管是真的縮圖還是主程式送的小圖） // scene：現在有沒有那張小圖；stale：這一格沒有換新的
    // 霧裡散過來的光；lampC 夜裡燈火補回來的亮度。都要先有縮圖。回傳貼圖
    fresh: () => fresh,
    mist(g, lampC, keep = false) { if (keep && haze) return haze.tex; haze ??= eighth(g); const Q = prog().haze, u = Q.uniform; onto(g, haze, Q); g.uniform1i(u.uS, 0); g.uniform3f(u.uLampC, ...lampC); fill(Q); return haze.tex; },
    // 光暈圖：at 光源在畫面的位置、col 線性光色、k 在前面幾分、spread 亮霧散得多開（太陽越低散得越開）
    halo(g, { at, col, k, size, film, mist, max, spread }, keep = false) { // keep：沿用上一張（有的話）
      if (keep && glow) return glow.tex; glow ??= eighth(g); const Q = prog().glow, u = Q.uniform; onto(g, glow, Q); g.uniform1i(u.uS, 0); g.uniform2f(u.uSize, ...size); g.uniform3f(u.uL, at[0], at[1], k); g.uniform3f(u.uLc, ...col);
      g.uniform1f(u.uFilm, film); g.uniform1f(u.uMist, mist); g.uniform1f(u.uMax, max); g.uniform1f(u.uSpread, spread); fill(Q); return glow.tex;
    },
    // 滑過的路徑圖：有變才上傳
    path(g, water, wait = false) { // wait：這一格先不傳，沿用上一格那張（還沒有圖就照傳）
      if (wait && trail) return trail; const t = water.take(); if (!t) return trail; g.activeTexture(g.TEXTURE0);
      if (!trail || trailSize !== t.size.join()) { if (trail) g.deleteTexture(trail); trail = make(1, g.R8, t.size[0], t.size[1], g.CLAMP_TO_EDGE, g.LINEAR); trailSize = t.size.join(); } else g.bindTexture(g.TEXTURE_2D, trail);
      g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, t.size[0], t.size[1], g.RED, g.UNSIGNED_BYTE, t.at); g.pixelStorei(g.UNPACK_ALIGNMENT, 4); return trail;
    },
    // 畫在現在綁著的目標上（混色開）。n 幾顆水滴（data 前 n 格）、beads 細水珠最多幾顆、share 畫幾成、field＝只畫厚度（怪貼玻璃那一層要的水滴場）
    draw(g, o) {
      const { n, beads = 0, share = 1, field = false, wipe = null } = o; g.activeTexture(g.TEXTURE0); if (!o.loaded) put(g); // loaded：這一格的水滴資料已經先傳了（put）
      for (const [i, t] of [[0, small?.tex ?? null], [1, data], [2, trail], [3, wipe], [4, o.glow ?? null]]) { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, t); }
      const V = { uS: 0, uData: 1, uTrail: 2, uWipe: 3, uGlow: 4 }, W = { uSize: o.size, uUp: o.up, uSd: o.sun, uSunC: o.sunCol, uSky: o.sky, uSunAt: o.sunAt, uLampC: o.lamp, uPx: o.px, uSkyIn: o.skyIn, uFine: o.fine, uHero: [o.hero[0], o.hero[1], o.spare], uField: field ? 1 : 0, uK: o.k, uGlowOn: o.glow ? o.glowMax : 0, uVeil: o.veil };
      const Q = prog(), set = p => { const u = p.uniform, s = send(g, p); g.useProgram(p); for (const k in V) if (u[k]) s.uniform1i(u[k], V[k]); for (const k in W) if (u[k]) { const v = W[k]; if (typeof v === 'number') (k === 'uK' ? g : s).uniform1f(u[k], v); else if (v.length === 2) s.uniform2f(u[k], v[0], v[1]); else s.uniform3f(u[k], v[0], v[1], v[2]); } return u; }; // 只設這支程式用得到的
      g.enable(g.BLEND); if (field) { g.blendEquation(g.MAX); } else g.blendFuncSeparate(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE);
      if (n > 0 && !field && o.cast > 0) { const u = set(Q.shade); g.blendFuncSeparate(g.ONE, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE); g.uniform2f(u.uGrow, 1.55, 0.0052); g.uniform2f(u.uCast, 0.045, o.cast); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n); g.blendFuncSeparate(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA, g.ZERO, g.ONE); } // 先畫影子：水珠蓋在上面才乾淨
      if (beads > 0) { const u = set(Q.bead), cols = Math.max(1, Math.round(Math.sqrt(beads * o.size[0] / o.size[1]))), rows = Math.ceil(beads / cols); g.uniform4f(u.uBead, o.time, o.wet, o.dense, o.pushed); g.uniform2f(u.uGrid, cols, rows); g.uniform1f(u.uWiped, wipe ? 1 : 0); g.uniform1f(u.uLife, o.life); g.uniform1f(u.uWind, o.wind ?? 0); g.drawArrays(g.TRIANGLES, 0, 3 * Math.round(cols * rows * Math.min(1, share))); }
      if (n > 0) { const u = set(Q.drop); g.uniform2f(u.uGrow, 1.18, 0.0006); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, n); }
      if (field) g.blendEquation(g.FUNC_ADD); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA); g.disable(g.BLEND);
      for (const i of [4, 3, 2, 1, 0]) { g.activeTexture(g.TEXTURE0 + i); g.bindTexture(g.TEXTURE_2D, null); }
    },
    put,
    // 手機量測頁 ?ab=corner：瀏覽器改成拿三角形第一個角的值時，細水珠也改在第一個角算（BEAD_VS 只算一個角，不換的話水珠會全部不見）。平常不叫，正式的那一支不變
    corner(first) { P.last ??= P.bead; P.bead = first ? P.first ??= createProgram(gl, BEAD_VS.replace('if (corner < 2) return;', 'if (corner > 0) return;'), BEAD_FS) : P.last; },
    free() { dropSmall(); if (data) gl.deleteTexture(data); if (trail) gl.deleteTexture(trail); data = trail = null; },
    lost() { small = glow = haze = copy = data = trail = null; }, // 換了 WebGL 環境：程式由殼重放，貼圖下一幀重建
    diagnostics: () => ({ small: small ? [small.w, small.h] : null, data: Boolean(data), trail: trailSize }),
  };
}
