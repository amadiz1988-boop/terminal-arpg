// G8L-211 畫面增強 第三段「鏡頭玻璃層」G1（骨架＋雨）＋G2（起霧、光暈＋鬼影圓、正午淡光暈／髒污／反光、夜晚散景）的著色器。只有字串，沒有 WebGL：
// node 測試直接驗字串。設計：g211-gfx-glass PLAN.md §2、§3；外觀以 r2 靜態樣張「標準」那一欄為準（使用者 12/10 選標準）。
// 水滴場照 "Heartfelt"（Martijn Steinrucken aka BigWIngs, 2017, https://www.shadertoy.com/view/ltffzl ；使用者已取得授權 12/08）：
//   StaticDrops、DropLayer2、Saw、N13、N 原式，改的只有：座標（手機直式、uScale）、雨停後靜止的水點（uWet：不再生滅、只縮小；大小不均）。
// 水滴外觀（暗邊、亮點）參考 "RainEffect" by Lucas Bebber, © Codrops 2015, https://github.com/codrops/RainEffect （使用者已取得授權 12/08）。
// 管線：水滴場畫在 1/4 解析度（DROPS_FS），合成在全解析度只做一次（COMP_FS）：法線＝水滴場相鄰兩點的差 → 場景取樣偏移（折射）；
// 水滴裡看到的是 1/4 模糊圖反向偏移（像一顆小透鏡）；模糊沿用 odin-gfx-glsl BLUR_FS（Jam3 MIT）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const GLASS_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);

// 水滴場：R＝水滴厚度（Heartfelt 的 c.x）、G＝水痕（c.y，水痕經過的地方霧被擦開；G2 用）、B＝被手指推開的水珠與它往下流的水痕（R2 ③，
// uPush[i]＝(x, y, 半徑, 濃度)，uPushT[i]＝水痕上端 y（-1＝還沒流），uv、半徑以畫布高為 1；odin-glass pushedDrops；擦痕不會擦掉它們）。
// uRain 0～1（雨量，第二段 weather.rain 夾到 1）、uWet 0～1（雨停後玻璃上留著的水點，天氣轉晴才往 0 走）、uTime 秒、uAspect 寬／高、
// uScale 水滴大小（越大越小顆）；中央角色區不減量（使用者 12/10「水滴完全隨機、不避開角色」）、
// uSlant 會滑的水滴往哪邊斜（畫面每往下 1 往右多少；使用者 12/10 想改點 4：跟風向 windDir 斜流、雷雨更斜）。
export const DROPS_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform float uTime, uRain, uWet, uAspect, uScale, uSlant; uniform vec4 uPush[32]; uniform float uPushT[32]; uniform int uPushN;',
  '#define S(a, b, t) smoothstep(a, b, t)',
  'vec3 N13(float p) { vec3 p3 = fract(vec3(p) * vec3(.1031, .11369, .13787)); p3 += dot(p3, p3.yzx + 19.19);',
  '  return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x)); }',
  'float N(float t) { return fract(sin(t * 12345.564) * 7658.76); }',
  'float Saw(float b, float t) { return S(0., b, t) * S(1., b, t); }',
  'vec2 DropLayer2(vec2 uv, float t) {',
  '  vec2 UV = uv; uv.y += t * 0.75; vec2 a = vec2(6., 1.); vec2 grid = a * 2.; vec2 id = floor(uv * grid);',
  '  float colShift = N(id.x); uv.y += colShift; id = floor(uv * grid);',
  '  vec3 n = N13(id.x * 35.2 + id.y * 2376.1); vec2 st = fract(uv * grid) - vec2(.5, 0);',
  '  float x = n.x - .5; float y = UV.y * 20.; float wiggle = sin(y + sin(y));',
  '  x += wiggle * (.5 - abs(x)) * (n.z - .5); x *= .7;',
  '  float ti = fract(t + n.z); y = (Saw(.85, ti) - .5) * .9 + .5; vec2 p = vec2(x, y);',
  '  float d = length((st - p) * a.yx); float mainDrop = S(.4, .0, d);',
  '  float r = sqrt(S(1., y, st.y)); float cd = abs(st.x - x);',
  '  float trail = S(.23 * r, .15 * r * r, cd); float trailFront = S(-.02, .02, st.y - y); trail *= trailFront * r * r;',
  '  y = UV.y; y = fract(y * 10.) + (st.y - .5); float dd = length(st - vec2(x, y)); float droplets = S(.3, 0., dd);',
  '  return vec2(mainDrop + droplets * r * trailFront, trail); }',
  // 雨中：Heartfelt 原式（每顆水點自己生滅＝新雨點打上來）；雨停後（frozen＝1）：同一批水點不再生滅，只隨 uWet 縮小變淡（天氣轉晴才乾），
  // 大小不均（半徑 0.1～0.38 格，差 3.8 倍；使用者 12/10：看起來是水珠、不是均勻的髒污斑點）；大的往格子中間放，不會被格子切邊。雨中大小照原式（使用者 12/10 點 3 不改）
  'float StaticDrops(vec2 uv, float t, float frozen) { uv *= 40.; vec2 id = floor(uv); uv = fract(uv) - .5;',
  '  vec3 n = N13(id.x * 107.45 + id.y * 3543.654); float r = mix(.3, mix(.1, .38, pow(fract(n.y * 31.7), 2.)), frozen);',
  '  vec2 p = (n.xy - .5) * mix(.7, .9 - 1.8 * r, frozen); float d = length(uv - p);',
  '  float a = mix(fract(n.z * 10.) * Saw(.025, fract(t + n.z)), step(.7, fract(n.z * 10.)), frozen);', // 雨停後：約 30% 的格子有一顆、都是全亮（大小只看半徑；隨機亮度會多出一堆很小的點＝像髒污斑點）
  '  return S(r, 0., d) * a; }',
  'void main() {',
  '  vec2 uv = (vUv - 0.5) * vec2(uAspect, 1.0) * uScale; float t = uTime * 0.2;',
  '  float rain = clamp(uRain, 0.0, 1.0), wet = max(uWet, rain);',
  '  float frozen = 1.0 - S(0.0, 0.15, rain);', // 雨量很小（剛開始、快停）時水點也要先出現、最後才消失
  '  float l0 = S(-.5, 1., max(rain, 0.35 * wet)) * 2.0, l1 = S(.25, .75, rain), l2 = S(.0, .5, rain);', // Heartfelt：先有靜止水點，雨大了才有會滑的水滴
  '  float s = StaticDrops(uv, t, frozen) * l0 * S(0.0, 0.6, wet);',
  '  vec2 sl = vec2(uv.x + uv.y * uSlant, uv.y);', // 斜流：只斜會滑的兩層（靜止水點不動）
  '  vec2 m1 = DropLayer2(sl, t) * l1, m2 = DropLayer2(sl * 1.85, t) * l2;',
  '  float c = S(.3, 1., s + m1.x + m2.x), pb = 0.0;',
  '  for (int i = 0; i < 32; i++) { if (i >= uPushN) break; vec4 b = uPush[i]; vec2 dv = (vUv - b.xy) * vec2(uAspect, 1.0);',
  '    pb = max(pb, S(b.z, 0.0, length(dv * vec2(1.0, 0.85))) * b.w);', // 水珠（往下流的稍微拉長）
  '    float tp = uPushT[i]; if (tp > b.y) pb = max(pb, S(b.z * 0.3, 0.0, abs(dv.x)) * step(b.y, vUv.y) * S(tp, b.y, vUv.y) * b.w * 0.5); }', // 流過留下的水痕：上端淡
  '  o = vec4(c, max(m1.y * l0, m2.y * l1), pb, 1.0); }',
].join(NL);

// 髒污／霧邊雜訊貼圖（G2）：logo 期間畫一次到 256×448（手機直式比例），之後只取樣，不在全解析度每個像素算雜訊。
// R＝擋風玻璃上的髒污（大片淡污漬＋細小斑點＋雨刷弧；只在被太陽照到時看得見）、G＝起霧邊緣的不規則（低頻）。
export const DIRT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
  'float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }',
  'float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vn(p); p *= 2.03; a *= 0.5; } return s; }',
  'void main() {',
  '  vec2 q = vUv * vec2(0.5714, 1.0);',
  '  float smudge = smoothstep(0.55, 0.85, fbm(q * 3.0 + 7.0)) * 0.6;',
  '  vec2 g = q * 55.0; vec2 id = floor(g); float r = h21(id); vec2 c = vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5;',
  '  float speck = r > 0.86 ? smoothstep(0.22, 0.0, length(fract(g) - 0.5 - c * 0.5)) * (r - 0.86) * 7.0 : 0.0;',
  '  float wipe = smoothstep(0.02, 0.0, abs(length(q - vec2(0.0, -0.9)) - 1.25)) * 0.35 * fbm(q * 9.0);',
  '  o = vec4(clamp((smudge + speck + wipe) / 1.6, 0.0, 1.0), fbm(q * 4.0), fbm(q * 14.0 + 3.0), 1.0); }',
].join(NL);

// 全解析度合成（一次）。uDrops 水滴場（uDropsOn 0＝這一幀沒有水，不取樣）、uDropStep 水滴場一格的 uv、uScene 場景、uBlur 1/4 模糊圖、uDirt 髒污貼圖、
// uRefract 折射強度（uv）、uHero／uAspect 同上、uCenterRefract 中央區折射保留多少、uK 整體強度（關 0／淡 0.5／標準 1）、uRain／uWet 同水滴場
// （雨停後的靜止水點暗邊加深：使用者 12/10 想改點 2，在亮石板路也看得出）。
// G2：uFog 起霧（邊緣，中央 0%）、uFogCol 霧色、uSun 太陽在畫面的位置（uv，通常在畫面上緣外）、uSunCol 光色、uFlare 光暈（太陽那側的亮霧）、
// uGhost 鬼影圓（使用者 12/09 ④，沿「太陽→畫面中心」排列，中央 0%）、uDirtK 髒污底亮（正午淡髒污，使用者 ②）、uSheen 斜向反光、uBokeh 夜晚散景
// （水珠裡的亮處加亮，燈火變成一顆顆光點；中央 50%）。PLAN §5：中央角色區光暈亮霧與髒污 30%、鬼影與霧 0%。
// G3 擦痕（PLAN §6）：uWipe 擦痕圖（uWipeOn 0＝沒有，不取樣）。擦痕值高於一點點＝霧擦開（不規則邊取髒污貼圖 G，霧從擦痕邊緣長回）、沙剩 20%（uSand＝沙天邊緣的細沙，畫法同起霧、沙色）；
// 擦過的地方（擦痕值 > 0.3～0.6）水滴、水痕、折射都暫停；uDropLife（最後一筆後依雨量 2～5 秒 1→0，雨越大越快）依髒污貼圖 G 錯開＝新雨滴從不規則的邊一片片咬回來（R5：不再跟 14 秒的擦痕淡出走）
// R2：uMist 霧天整片起霧（主角那一圈 22%）；指痕邊（擦痕圖變化最陡的地方）一圈較濃的霧＋被推開的小水珠；擦過的濕玻璃留一層薄水痕（微反光）；沒擦過的濕玻璃微糊（haze），擦過的路徑比周圍清楚；
// 水滴場 B＝被推開的水珠，不受擦痕影響。
export const COMP_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o;',
  'uniform sampler2D uScene, uBlur, uDrops, uDirt, uWipe; uniform vec2 uDropStep, uHero, uSun; uniform vec3 uFogCol, uSunCol;',
  'uniform float uRefract, uAspect, uCenterRefract, uK, uRain, uWet, uDropsOn, uFog, uFlare, uGhost, uDirtK, uSheen, uPane, uBokeh, uWipeOn, uDropLife, uSand, uMist, uRidge, uHaze;',
  'float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
  'void main() {',
  '  vec4 dirt = texture(uDirt, vUv); float wv = 0.0, rim = 0.0, ws4 = 0.0; vec2 asp = vec2(uAspect, 1.0), q = vUv * asp, wg = vec2(0.0);',
  '  if (uWipeOn > 0.5) { wv = texture(uWipe, vUv).r; vec2 ws = 1.0 / vec2(textureSize(uWipe, 0));', // 指痕邊：擦痕圖一格內變化很陡的地方（wg＝往擦痕裡的方向）
  '    wg = vec2(texture(uWipe, vUv + vec2(ws.x, 0.0)).r, texture(uWipe, vUv + vec2(0.0, ws.y)).r) - wv; rim = smoothstep(0.08, 0.3, length(wg));',
  '    ws4 = 0.25 * (texture(uWipe, vUv + 4.0 * ws).r + texture(uWipe, vUv - 4.0 * ws).r + texture(uWipe, vUv + vec2(4.0, -4.0) * ws).r + texture(uWipe, vUv + vec2(-4.0, 4.0) * ws).r); }',
  '  float fogGone = smoothstep(0.02, 0.3, wv - 0.05 * dirt.g), dropGone = smoothstep(0.3, 0.6, wv) * smoothstep(dirt.g * 0.7, dirt.g * 0.7 + 0.3, uDropLife);',
  // R4／R5：濕玻璃微霧／薄水痕：空間上跟柔化過的擦痕值走（寬漸層，邊緣柔和）；時間上 uHaze（最後一筆後 1.2～3.8 秒 1→0）依雜訊 B 一塊塊咬回＝邊界不規則、4 秒內和周圍分不出來
  // （原本和水滴共用窄門檻、跟擦痕值 14 秒慢慢降＝暗底上一塊硬邊深色長條，6 秒還在）
  '  float hazeGone = smoothstep(0.1, 0.8, 0.5 * (wv + ws4)) * smoothstep(dirt.b * 0.7, dirt.b * 0.7 + 0.3, uHaze), rainy = uMist < 0.02 && uDropsOn > 0.5 ? 1.0 : 0.0;', // rainy：雨天濕玻璃（沒有整片霧）
  '  vec2 bp = mat2(0.8, -0.6, 0.6, 0.8) * q * 150.0, bi = floor(bp); float bs = h21(bi);', // 指痕邊的小水珠：斜的格子、位置與大小隨機（不排成一列）
  '  float bead = rim * step(0.45, bs) * smoothstep(0.12 + 0.22 * h21(bi + 3.1), 0.04, length(fract(bp) - 0.5 - 0.3 * (vec2(h21(bi + 7.7), h21(bi + 1.3)) - 0.5)));',
  '  vec2 hv = (vUv - uHero) * asp; float edge = smoothstep(0.13, 0.30, length(hv * vec2(1.0, 1.25)));', // 0＝主角那一圈、1＝外面
  '  float k = uK * mix(uCenterRefract, 1.0, edge), d = 0.0, dd = 0.0, ridge = 0.0, trail = 0.0; vec2 n = vec2(0.0);',
  '  if (uDropsOn > 0.5) { vec4 c0 = texture(uDrops, vUv), xa = texture(uDrops, vUv + vec2(uDropStep.x, 0.0)), xb = texture(uDrops, vUv - vec2(uDropStep.x, 0.0)),',
  '    ya = texture(uDrops, vUv + vec2(0.0, uDropStep.y)), yb = texture(uDrops, vUv - vec2(0.0, uDropStep.y)); float keep = 1.0 - dropGone;',
  '    d = max(c0.r * keep, c0.b); dd = d; trail = c0.g * keep; n = vec2(xa.r - xb.r, ya.r - yb.r) * keep + vec2(xa.b - xb.b, ya.b - yb.b);',
  // R4／R5：被推到擦痕兩側的積水（擦痕外圈）：兩層亂數格子裡的水珠，大小、位置、有沒有都隨機＝聚成大小不同的水珠、斷斷續續，不是等寬的線；
  // 擦痕下緣多又大、上緣少又小（重力：wg 朝上＝積水在擦痕下面）；每顆是小圓頂（折射＋暗邊＋點狀高光，沿用水滴那段）；uRidge＝最後一筆後 0.8～3.5 秒淡掉
  '    float rz = smoothstep(0.04, 0.3, ws4) * (1.0 - smoothstep(0.45, 0.85, wv)) * uRidge * max(uRain, uWet);',
  '    if (rz > 0.001) { float gv = smoothstep(-0.6, 0.6, normalize(wg + 1e-5).y);',
  '      for (int s = 0; s < 2; s++) { vec2 cp = q * (s == 0 ? 60.0 : 30.0) + float(s) * 17.0, ci = floor(cp); float r = mix(0.15, 0.45, h21(ci + 9.1)) * mix(0.4, 1.0, gv);',
  '        vec2 o = fract(cp) - 0.5 - (1.0 - 2.0 * r) * (vec2(h21(ci + 2.2), h21(ci + 6.6)) - 0.5); float in1 = step(mix(0.85, 0.4, gv), h21(ci + 5.3)) * smoothstep(r, 0.7 * r, length(o)) * rz;',
  '        ridge = max(ridge, in1); n -= o / r * in1 * 0.12; } d = max(d, ridge * 0.95); dd = max(dd, ridge * 0.7); } }',
  '  vec3 col = texture(uScene, vUv + n * uRefract * k).rgb;',
  '  if (wv > 0.01) { vec2 px = 1.0 / vec2(textureSize(uScene, 0)), a = vUv - 1.5 * px, b = vUv + 0.5 * px;', // 擦過的地方直接看到場景：4 個雙線性取樣＝4×4 平均，去掉原廠遮擋物網點（OccluderFade.glsl 4×4 Bayer）的格紋
  '    col = mix(col, 0.25 * (texture(uScene, a).rgb + texture(uScene, b).rgb + texture(uScene, vec2(a.x, b.y)).rgb + texture(uScene, vec2(b.x, a.y)).rgb), smoothstep(0.01, 0.2, wv)); }',
  '  float film = uDropsOn * hazeGone * max(uRain, uWet) * uK;', // 擦過的濕玻璃：一層很淡的薄水痕
  '  col += vec3(0.85, 0.92, 1.0) * (0.006 + 0.014 * dirt.g) * film;',
  '  float haze = uDropsOn * max(uRain, uWet) * uK * (1.0 - hazeGone) * mix(0.5, 1.0, edge) * 0.7;', // 濕玻璃微霧：沒擦過的地方微糊，擦過的路徑比周圍清楚
  '  if (haze > 0.001) col = mix(col, texture(uBlur, vUv).rgb * 1.05 + 0.06, haze);',
  // 起霧：邊緣厚、中間沒有；不規則的邊（貼圖 G）；水痕經過的地方擦開（Heartfelt）
  '  if (uFog + uSand + uMist > 0.001) { vec2 e2 = min(vUv, 1.0 - vUv) * asp; float ed = min(e2.x, e2.y);',
  '    float fogW = mix(fogGone, hazeGone, rainy);', // R5：雨天濕玻璃自帶的邊緣霧跟微霧一起 4 秒內咬回；霧天、沙天、乾玻璃照寫字的 8～12 秒
  '    float fogM = (uFog * (1.0 - fogW) + uSand * (1.0 - 0.8 * fogGone)) * uK * smoothstep(0.20 + 0.06 * dirt.g, 0.0, ed) * (1.0 - smoothstep(0.0, 0.4, trail) * 0.85) * edge;',
  '    float mist = uMist * uK * mix(0.22, 1.0, edge) * (0.85 + 0.3 * dirt.g) * (1.0 - fogGone);', // 整片起霧（R2 ①）；擦痕邊一圈較濃（R2 ②）
  '    fogM = fogM + mist * (1.0 - fogM) + rim * (1.0 - fogW) * (uFog + uMist) * uK * 0.45 * (1.0 - rainy);',
  '    vec3 bl = texture(uBlur, vUv + n * uRefract * k).rgb, hc = mix(uFogCol, vec3(0.8, 0.68, 0.5) * (uFogCol.r + uFogCol.g + uFogCol.b) / 2.54, uSand / (uFog + uSand + uMist));',
  '    col = mix(col, mix(bl, hc, 0.38) + (dirt.g - 0.5) * 0.05, clamp(fogM, 0.0, 0.92)); }',
  // 指痕邊被推開的小水珠（霧或水上才有）：暗一點、透一點亮
  '  float wetGlass = clamp(uFog + uMist + uSand + max(uRain, uWet), 0.0, 1.0) * uK; col = mix(col, col * 0.6 + vec3(0.22), bead * wetGlass * 0.85 * (1.0 - rainy));',
  // 水滴：小透鏡（模糊、反向）＋暗邊＋亮點；夜裡亮處在水珠裡變成散景；雨停後的靜止水點暗邊加深（想改點 2）
  '  if (uDropsOn > 0.5) {',
  '    float still = uWet * (1.0 - smoothstep(0.0, 0.15, uRain));',
  '    float inDrop = smoothstep(0.15, 0.55, d) * uK;',
  '    vec3 lens = texture(uBlur, vUv - n * uRefract * 2.5 * k).rgb;',
  '    float hl = max(max(lens.r, max(lens.g, lens.b)) - 0.45, 0.0); lens += lens * hl * uBokeh * 5.0 * mix(0.5, 1.0, edge);',
  '    col = mix(col, lens * 1.04, inDrop * 0.6);',
  '    float rim = smoothstep(0.05, 0.3, dd) - smoothstep(0.3, 0.75, dd); col *= 1.0 - (0.18 + 0.32 * still) * rim * uK;', // RainEffect 的暗邊（雨後靜止水點加深：想改點 2；使用者 12/10 從 0.68 收回到 0.5）
  '    vec3 nn = normalize(vec3(-n * 6.0, 1.0)); float spec = pow(max(dot(nn, normalize(vec3(normalize(uSun - vUv), 1.2))), 0.0), 24.0);',
  '    col += mix(vec3(1.0), uSunCol, 0.6) * spec * inDrop * (0.35 + 0.25 * uFlare); }', // 亮點
  // 光暈：太陽那側的亮霧（隨距離衰減）＋髒污只在被照到時看得見（Chapman）＋鬼影圓（中央 0%）＋斜向反光（正午也有）
  '  vec3 add = vec3(0.0); vec2 sq = uSun * asp; float sd = length(q - sq);',
  '  if (uFlare > 0.001) { add += uSunCol * exp(-sd * 2.2) * uFlare * 0.55;',
  '    vec2 ax = 0.5 * asp - sq; vec3 g = vec3(0.0);',
  '    float fs[5] = float[5](0.45, 0.8, 1.15, 1.45, 1.9); float rs[5] = float[5](0.035, 0.09, 0.025, 0.15, 0.06);',
  '    vec3 cs[5] = vec3[5](vec3(1.0, 0.75, 0.45), vec3(0.55, 0.85, 1.0), vec3(1.0, 0.55, 0.75), vec3(0.65, 1.0, 0.7), vec3(0.85, 0.7, 1.0));',
  '    for (int i = 0; i < 5; i++) { float gd = length(q - (sq + ax * fs[i])), r = rs[i];',
  '      g += cs[i] * (smoothstep(r, r * 0.7, gd) * 0.55 + smoothstep(r * 0.12, 0.0, abs(gd - r * 0.92)) * 0.6); }',
  '    add += g * uGhost * 0.3 * edge; }', // 使用者 12/10：預設鏡頭下晨昏鬼影圓要明顯（0.22→0.3）
  '  add += uSunCol * dirt.r * 1.6 * (exp(-sd * 1.6) * uFlare * 1.6 + uDirtK) * 0.28;',
  '  if (uSheen > 0.001) add += vec3(0.85, 0.92, 1.0) * smoothstep(0.18, 0.0, abs(dot(q - 0.5 * asp, vec2(0.8762, 0.4819)) - 0.05)) * (0.6 + 0.4 * dirt.g) * uSheen * 0.07;',
  // 使用者 12/17（平常也要看得出隔著玻璃）：右上一寬一窄、左下一條，邊緣清楚的斜反光；往兩端淡掉，主角那一圈不畫
  '  if (uPane > 0.001) { float s = dot(q - 0.5 * asp, vec2(0.8762, 0.4819)), e = 0.004, len = 1.0 - smoothstep(0.1, 0.5, abs(dot(q - 0.5 * asp, vec2(-0.4819, 0.8762))));',
  '    float pane = smoothstep(0.19, 0.19 + e, s) * smoothstep(0.285, 0.285 - e, s) + 0.7 * smoothstep(0.302, 0.302 + e, s) * smoothstep(0.322, 0.322 - e, s) + 0.6 * smoothstep(-0.30, -0.30 + e, s) * smoothstep(-0.262, -0.262 - e, s);',
  '    add += vec3(0.85, 0.92, 1.0) * pane * len * (0.75 + 0.5 * dirt.g) * uPane * 0.11 * edge; }',
  '  col += add * uK * mix(0.3, 1.0, edge);',
  '  o = vec4(min(col, vec3(1.0)), 1.0); }',
].join(NL);
