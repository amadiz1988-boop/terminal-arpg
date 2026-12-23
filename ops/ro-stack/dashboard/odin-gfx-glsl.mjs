// G8L-211 畫面增強（g211-gfx-style R4）的著色器片段與注入。只有字串處理，沒有 WebGL：node 測試直接拿 Legacy 真的著色器原文驗。
import { PUDDLE_GLSL, PUDDLE_UV } from './odin-gfx-rain.mjs';
// 注入照原廠做法：Legacy 自己用 OccluderFade.injectShader 在 Models／AnimatedModels 的片段著色器原文裡換一行（Renderer/Map/OccluderFade.js:25,87；
// Models.js:100），我們在同一個入口（WebGL.createShaderProgram）對 Ground、SpriteBatch、Models 三支原文各換固定錨點。錨點不唯一或找不到就回 null，
// 呼叫端照用原文（畫面＝原廠），不會編出半套。每段加的程式都由 uniform 開關：全關時算式和原廠逐項相同（uG211On＝0 走原式、uG211Grade＝0 原色）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

// A 的光色（R3 proto/r3/variants.json 的 FULL：暖色太陽、偏藍天空），烘焙腳本用同一組算亮度倍率（scripts/bake-odin-gfx-light.mjs）。
export const BAKE_LIGHT = Object.freeze({ sun: Object.freeze([1.06, 0.86, 0.58]), sky: Object.freeze([0.38, 0.46, 0.6]) });
// R5：地面新光照不低於原廠光照圖的這個比例。太陽和天空都被樹冠遮光的地方（烘焙圖 R、G 都近 0，原野 08 約 2.8%、世界樹約 9.7% 的面積）
// 原本會畫成純黑（R4 原野 08 右下樹冠邊緣的黑洞），原廠那裡並不黑。
export const BAKE_FLOOR = 0.7;
// 烘焙檔的網址：執行時載入（odin-gfx.mjs loadBake）和開場／彩虹橋預載（opening-preload.mjs）用同一個，才會命中瀏覽器快取。
export const BAKE_ROOT = '/ro/client/gfx-bake/';
export const BAKE_MANIFEST = `${BAKE_ROOT}manifest.json?v=79014608df15`; // 內容 sha256 前 12 碼（test-g211-odin-gfx.mjs 比對）：不帶版本會一直拿到邊緣與瀏覽器快取的舊清單
export const bakeImageUrl = entry => `${BAKE_ROOT}${entry.file}?v=${String(entry.sha256).slice(0, 12)}`;

// 錨點換一次；不是恰好一處就回 null。
export function replaceOnce(source, anchor, replacement) {
  if (typeof source !== 'string') return null;
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) return null;
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}
const chain = (source, steps) => steps.reduce((s, [a, r]) => (s === null ? null : replaceOnce(s, a, r)), source);

// 淡調色（D）：亮部微暖、暗部微冷、飽和度 +8%、一點 S 曲線；uG211Grade＝0 回原色。R5：S 曲線 0.15→0.05、亮部暖色 1.04→1.02（世界樹亮沙地 +6.9% 超過 ±5%）。
// R6：最後乘時段色（uG211TintD＝色−1，預設 0＝原色；uniform 沒設過也不會變黑）。
const GRADE = [
  'uniform float uG211Grade; uniform vec3 uG211TintD; uniform float uG211Gray; float g211GrayK = 1.0;',
  'vec3 g211Grade(vec3 c) {',
  '  c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.95, 0.98, 1.04), uG211Gray * g211GrayK); // R10 陰雨天：降飽和、偏灰（燈光照到的地方不灰，g211GrayK）',
  '  if (uG211Grade <= 0.0) return c * (vec3(1.0) + uG211TintD);',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  vec3 g = mix(vec3(l), c, 1.08) * mix(vec3(0.97, 0.99, 1.04), vec3(1.02, 1.0, 0.95), smoothstep(0.15, 0.85, l));',
  '  g = clamp(g, 0.0, 2.0); g = mix(g, g * g * (3.0 - 2.0 * g), 0.05 * step(g, vec3(1.0)));',
  '  return mix(c, g, uG211Grade) * (vec3(1.0) + uG211TintD); // R10：上限 1→2，夜裡除掉時段色的燈光／窗光乘回 tint 後才不被截暗（白天 tint＝1，超過 1 的照樣被畫面截在 1）',
  '}',
].join(NL);

const CLOUD = [
  'uniform sampler2D uG211Noise; uniform vec4 uG211Cloud; // (一朵雲遮多少, 每格幾張表, 位移 x, 位移 y)',
  'float g211Cloud(vec2 xz) { return 1.0 - uG211Cloud.x * texture(uG211Noise, xz * uG211Cloud.y + uG211Cloud.zw).r; } // 濃淡表：odin-gfx.mjs cloudTable',
].join(NL);
// 雲影（D）＋離線烘焙光（A），地面與新影子共用。uG211Cloud＝(強度, 尺度, 位移 x, 位移 y)；uG211Sun／uG211Sky 已乘仰角與亮度倍率。
export const LIGHT = [
  'uniform float uG211On; uniform float uG211HasBake;',
  CLOUD,
  'uniform sampler2D uG211Bake;',
  'uniform vec4 uG211Rect; uniform vec3 uG211Sun; uniform vec3 uG211Sky; uniform float uG211Comp;',
  'vec3 g211Bake(vec2 xz) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); } // b: 局部亮度倍率',
].join(NL);

// 世界光影包（g211-bake-world 樣品，odin-gfx-world.mjs）。world＝內部開關：關著時各支著色器和沒有這個功能逐字相同（一個 uniform 都不多）。
// 太陽／月亮直射：即時影子圖（odin-gfx-world.mjs shade：太陽每走約 0.3 度或鏡頭走遠才重畫一次深度，平常每格只查）。兩個固定點、各自再由顯示卡平滑 2×2＝細的軟邊。
// far：影子圖範圍外用的值（那塊地方開不開闊）。
const WORLD_SHADOW = [
  'uniform highp sampler2DShadow uG211Sh; uniform highp mat4x3 uG211ShM; uniform vec3 uG211ShK; // 矩陣已含往太陽推 lift 格（不讓面自己遮自己）；(取樣半徑 uv, 0, 有沒有影子圖)',
  'float g211ShadowOne(vec3 p, float far) { vec3 s = uG211ShM * vec4(p, 1.0); vec2 e = abs(s.xy - 0.5); return uG211ShK.z < 0.5 || max(e.x, e.y) > 0.49 ? far : texture(uG211Sh, s); } // 房屋、招牌：查一次（顯示卡自己平滑 2×2）',
  'float g211ShadowAt(vec3 s, float far) {',
  '  vec2 e = abs(s.xy - 0.5); float o = uG211ShK.z < 0.5 ? 1.0 : smoothstep(0.43, 0.5, max(e.x, e.y));',
  '  if (o >= 1.0) return far;',
  '  vec2 d = vec2(uG211ShK.x, uG211ShK.x * 0.4); float v = 0.5 * (texture(uG211Sh, vec3(s.xy + d, s.z)) + texture(uG211Sh, vec3(s.xy - d, s.z)));',
  '  return o > 0.0 ? mix(v, far, o) : v;',
  '}',
  'float g211Shadow(vec3 p, float far) { return g211ShadowAt(uG211ShM * vec4(p, 1.0), far); }',
].join(NL);
// 讀烘焙圖的那一行換成兩用（地面、影子、人物影子都會經過；odin-gfx.mjs 編譯時換）：回 (曬到幾成, 間接光相當於幾份天光, 1)
const FILM = 'vec3 g211Film(vec3 c) { vec3 x = max(c - 0.7, 0.0); return min(c, 0.7) + 0.3 * x / (x + 0.3); } // 亮部慢慢收、不爆掉';
const FILM_LINE = ' if (uG211World > 0.5) fragColor.rgb = g211Film(fragColor.rgb);'; // 放在乘完時段色之後：夜燈才亮得起來
const BAKE_READ = 'vec3 g211Bake(vec2 xz) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); } // b: 局部亮度倍率';
const BAKE_READ_WORLD = [WORLD_SHADOW, 'uniform float uG211World; uniform sampler2D uG211Low; uniform vec4 uG211SunD;',
  'vec3 g211Indirect(vec2 xz) { vec3 i = texture(uG211Low, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return i * i * 4.0; } // 天光＋反彈光＋夜燈，已混好（odin-gfx-world.mjs compose）',
  'float g211Open(vec3 i) { vec3 w = vec3(0.2126, 0.7152, 0.0722); return dot(i, w) / max(dot(uG211Sky, w), 0.01); } // 間接光相當於幾份天光',
  'vec3 g211Bake(vec2 xz) { if (uG211World < 0.5) { vec3 b = texture(uG211Bake, (xz - uG211Rect.xy) / uG211Rect.zw).rgb; return vec3(b.rg, b.b * 2.0); }',
  '  float k = g211Open(g211Indirect(xz)); return vec3(g211Shadow(vG211Pos, smoothstep(0.3, 0.8, k)), k, 1.0); }'].join(NL);
// 太陽視角的深度 → 幾成亮（odin-gfx-world.mjs resolve 用；一次算很多點沒關係，不是每格）：先看擋光的東西離多遠，越遠邊緣越軟
export const RESOLVE_VS = ['#version 300 es', 'layout(location = 0) in vec2 aXZ; layout(location = 1) in float aY; layout(location = 2) in vec3 aNrm; uniform vec4 uWin, uSunD; out vec3 vP; out float vN;',
  'void main() { vP = vec3(aXZ.x, aY, aXZ.y); vec3 n = normalize(aNrm); vN = max(0.0, (dot(n, uSunD.xyz) + uSunD.w) / (1.0 + uSunD.w)); gl_Position = vec4((aXZ - uWin.xy) * uWin.zw * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
const RESOLVE_SOFT = ['precision highp float; precision highp sampler2DShadow; uniform sampler2DShadow uSh; uniform highp sampler2D uRaw; uniform highp mat4x3 uM; uniform vec3 uK; // (一點的 uv, 一格＝多少 uv, 深度 0～1＝幾格)',
  'float soft(vec3 p, float a) { vec3 s = uM * vec4(p, 1.0); float b = 0.0, n = 0.0; for (int i = 0; i < 8; i++) { float r = sqrt((float(i) + 0.5) / 8.0) * 1.6 * uK.y, t = a + float(i) * 2.3999632; float d = texture(uRaw, s.xy + vec2(cos(t), sin(t)) * r).r; if (d < s.z) { b += d; n += 1.0; } }',
  '  if (n < 0.5) return 1.0; float w = max(clamp((s.z - b / n) * uK.z * 0.035, 0.07, 1.6) * uK.y, 1.2 * uK.x), v = 0.0; for (int i = 0; i < 16; i++) { float r = sqrt((float(i) + 0.5) / 16.0) * w, t = a + float(i) * 2.3999632; v += texture(uSh, vec3(s.xy + vec2(cos(t), sin(t)) * r, s.z)); } return v / 16.0; }',
  'float turn() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }'].join(NL);
export const RESOLVE_FS = ['#version 300 es', RESOLVE_SOFT, 'in vec3 vP; in float vN; out vec4 o; uniform sampler2D uLow; uniform vec4 uRect;',
  'void main() { float a = turn(), q = (a - 0.5) / 255.0; o = vec4(texture(uLow, (vP.xz - uRect.xy) / uRect.zw).rgb + q, (vN > 0.0 ? soft(vP, 6.2831853 * a) * vN : 0.0) + q); }'].join(NL);
// 房屋、樹：把同一份軟影寫進光影圖的 a。畫的是原廠模型頂點，位置換成它在光影圖上的座標；三角形往外撐 0.75 點，四邊剛好壓在點中心的那一圈才蓋得到（鄰塊最近在 1 點外，不會寫過界）
export const RESOLVE_MODEL_VS = ['#version 300 es', 'layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNrm; uniform highp usampler2D uVw; uniform vec2 uPx; uniform vec4 uSunD; out vec3 vP;',
  'uvec4 at(int i) { return texelFetch(uVw, ivec2(i & 2047, i >> 11), 0); } vec2 xy(uvec4 e) { return vec2(float(e.x & 4095u), float((e.x >> 12) & 4095u)) + 0.5; }',
  'void main() { int t = gl_VertexID - gl_VertexID % 3, k = gl_VertexID - t; vec2 a = xy(at(t + k)), b = xy(at(t + (k + 1) % 3)), c = xy(at(t + (k + 2) % 3)), u = normalize(b - a), v = normalize(c - a); float s = max(abs(u.x * v.y - u.y * v.x), 0.35);',
  '  vP = aPos + uSunD.xyz * 0.12 + aNrm * sign(dot(aNrm, uSunD.xyz)) * 0.12; gl_Position = vec4((a - (u + v) * 0.75 / s) * uPx * 2.0 - 1.0, 0.0, 1.0); }'].join(NL);
export const RESOLVE_MODEL_FS = ['#version 300 es', RESOLVE_SOFT, 'in vec3 vP; out vec4 o; void main() { float a = turn(); o = vec4(0.0, 0.0, 0.0, soft(vP, 6.2831853 * a) + (a - 0.5) / 255.0); }'].join(NL);
export const worldRead = fs => replaceOnce(fs, BAKE_READ, BAKE_READ_WORLD) ?? fs;

// R6 點光源（夜燈、原廠 RSW 光源、玩家火把、技能以外的會動的光）：世界座標的球形衰減，地面與模型共用。uG211Ln＝0 時不加。
export const MAX_LIGHTS = 12;
export const POINT = [
  `uniform vec4 uG211Lp[${MAX_LIGHTS}]; uniform vec4 uG211Lc[${MAX_LIGHTS}]; uniform int uG211Ln;`,
  'vec3 g211Lights(vec3 p) {',
  '  vec3 s = vec3(0.0);',
  `  for (int i = 0; i < ${MAX_LIGHTS}; i++) { if (i >= uG211Ln) break; vec3 d = p - uG211Lp[i].xyz; float a = clamp(1.0 - dot(d, d) / (uG211Lp[i].w * uG211Lp[i].w), 0.0, 1.0); s += uG211Lc[i].rgb * a * a; }`,
  '  return min(s, vec3(0.9) / max(vec3(1.0) + uG211TintD, vec3(0.25))); // 很多盞疊在一起也不過曝；R10：上限算在乘完時段色之後（夜裡 tint 很暗，燈光已先除掉它）',
  '}',
].join(NL);

// 雨 R4 水窪（三方比勝者，PLAN／REPORT「水窪」節）：水位 uG211Pud.x 淹過地面起伏（雜訊 G 通道）的地方是水；水面照原廠 RainWeather.fs:17-55 的
// 同心波＋Fresnel＋假天空反射，但改在地面著色器每個像素算（原廠每個水窪一次 draw call、CPU 逐滴找最近水窪），而且：
//   - 天空反射用這一刻的天空光色（uG211Sky，已乘時段色：夜裡自然變暗，不會像原廠固定 (0.88,0.92,1) 白金色在夜裡發亮）＋點光源（燈、火把倒影）；
//   - Fresnel 用真正的眼睛位置（uG211Eye，從 modelView 反推；原廠傳的 Camera.position 是負的主角座標，不是眼睛，Camera.js:280-282）；
//   - 同心波：水面上兩層、每層每 0.5 格一個雨點，各自隨機位置與時機擴一圈（Lagarde 的漣漪貼圖做法，程序產生、不用貼圖），只在下雨時（uG211Pud.y 雨量）。
const PUDDLE_SHADE = [
  'in vec3 vG211Pos; uniform vec4 uG211Pud; uniform vec3 uG211Eye; // (水位, 這一刻的雨量, 秒, 0)、眼睛世界座標',
  PUDDLE_GLSL,
  'float g211Ring(vec2 p, float t) { vec2 c = floor(p), f = fract(p); vec2 h = fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 43758.5453);',
  '  float u = fract(t * 0.9 + h.x), d = length(f - (0.3 + 0.4 * h)); return exp(-pow((d - 0.28 * u) / 0.05, 2.0)) * (1.0 - u); } // 圈最大 0.28 格內、不出格子（不會被格線切斷）',
  'vec3 g211Puddle(float pud, vec3 L) {',
  '  vec3 e = normalize(uG211Eye - vG211Pos); float fr = pow(1.0 - abs(e.y), 3.5); // 原廠 :36 pow 3.5（俯看 0、斜看變亮）',
  '  float rip = uG211Pud.y > 0.01 ? (g211Ring(vG211Pos.xz * 2.0, uG211Pud.z) + g211Ring(vG211Pos.xz * 2.0 + 0.5, uG211Pud.z + 0.37)) * min(1.0, uG211Pud.y) : 0.0;',
  // 水面是鏡子：地面紋理被蓋掉七成（g211Shade 的 wet），換成天空倒影（底 0.6＋Fresnel 0.5）與燈影；白天是平滑的灰藍水面，夜裡天暗就是暗水面＋燈影
  '  return ((uG211Sky * 0.9 + vec3(0.03)) * (0.6 + 0.5 * fr + 0.35 * rip) + L * (0.45 + 0.3 * rip)) * pud;',
  '}',
].join(NL);

// 地面：原廠 textureSample.rgb *= lightmap.a（Ground.fs）換成「太陽×可見度×雲＋天空×可見度」；沒有烘焙檔的地圖只疊雲影。
const GROUND_SHADE = [
  'uniform float uG211Wet; vec3 g211L = vec3(0.0); vec3 g211Sheen = vec3(0.0);',
  'vec3 g211Shade(float a) {',
  '  if (uG211On < 0.5) return vec3(a);',
  '  g211L = g211Lights(vG211Pos); g211GrayK = 1.0 - clamp(max(g211L.r, max(g211L.g, g211L.b)) * 3.0, 0.0, 1.0);',
  // R10（中控 12/10：雨天地面要濕）：整片變深 26%，雜訊圖固定位置取出的水窪再深 12%、帶一點天空的灰藍反光，燈光也映在水窪裡；乾的時候（uG211Wet＝0）全是 0
  // R4：水窪改成水位淹起伏（PUDDLE_SHADE）；水窪裡地面只剩三成（水面蓋掉紋理；實機 R4 截圖四成太淡），其餘換成倒影（g211Sheen）
  '  float pud = g211Pud(texture(uG211Noise, vG211Pos.xz * ' + PUDDLE_UV + ').g, uG211Pud.x);',
  '  float cl = g211Cloud(vG211Pos.xz), wet = (1.0 - 0.26 * uG211Wet) * (1.0 - 0.7 * pud);',
  '  g211Sheen = pud > 0.0 ? g211Puddle(pud, g211L) : vec3(0.0);',
  '  if (uG211HasBake < 0.5) return vec3(a * mix(1.0, cl, 0.6) * uG211Comp) * wet + g211L;',
  '  vec3 s = g211Bake(vG211Pos.xz);',
  `  return max((uG211Sun * s.r * cl + uG211Sky * s.g) * s.b, vec3(a * ${BAKE_FLOOR.toFixed(2)})) * wet + g211L;`,
  '}',
  // R9（火把在淺色石板上過曝成白圈、在深色草地上又看不到）：被點光源照到、又接近過曝的像素，三色等比往下壓（保住火光的橘色，不洗成白）。
  // 只看這一格有沒有點光源（g211L）：白天、沒燈的地方算式和 R8 相同；照到的程度越淡壓得越少，光圈邊緣不會有一圈接縫。
  'vec3 g211Knee(vec3 c) { // R10：門檻看乘完時段色之後的亮度（夜裡燈光除掉了 tint）',
  '  vec3 t = max(vec3(1.0) + uG211TintD, vec3(0.25)); float k = clamp(max(g211L.r * t.r, max(g211L.g * t.g, g211L.b * t.b)) * 4.0, 0.0, 1.0); vec3 f = c * t; float m = max(f.r, max(f.g, f.b));',
  '  if (m <= 0.78) return c;',
  '  return mix(c, c * (0.78 + (m - 0.78) / (1.0 + (m - 0.78) * 3.0)) / m, k);',
  '}',
].join(NL);

const GROUND_SHADE_WORLD = chain(GROUND_SHADE, [
  ['  g211L = g211Lights(vG211Pos);', '  if (uG211Ln > 0) g211L = g211Lights(vG211Pos);'],
  ["  float pud = g211Pud(texture(uG211Noise, vG211Pos.xz * " + PUDDLE_UV + ").g, uG211Pud.x);", "  float pud = uG211Pud.x > 0.0 ? g211Pud(texture(uG211Noise, vG211Pos.xz * " + PUDDLE_UV + ").g, uG211Pud.x) : 0.0; // 乾的時候少讀一次圖"],
  ['  float cl = g211Cloud(vG211Pos.xz), wet =', '  float cl = uG211World > 0.5 ? 1.0 : g211Cloud(vG211Pos.xz), wet ='],
  ['  vec3 s = g211Bake(vG211Pos.xz);', `  if (uG211World > 0.5) { vec2 k = (vG211Pos.xz - uG211Win.xy) * uG211Win.zw, e = abs(k - 0.5); vec3 i; float nl; if (max(e.x, e.y) < 0.495) { vec4 t = texture(uG211Near, k); i = t.rgb * t.rgb * 4.0; nl = t.a; } else { i = g211Indirect(vG211Pos.xz); nl = vG211Nl.x * smoothstep(0.3, 0.8, g211Open(i)); } return (uG211Sun * (nl * vG211Nl.y) + i) * wet + g211L; }${NL}  vec3 s = g211Bake(vG211Pos.xz);`],
]);
export function injectGround(vs, fs, world = false) {
  if (world) { // 地面多帶「向光程度」：真的太陽方向（uG211SunD：方向＋低角度補光 wrapOf）
    vs = chain(vs, [['uniform vec3 uLightDirection;', `uniform vec3 uLightDirection;${NL}uniform vec4 uG211SunD, uG211Cloud; uniform sampler2D uG211Noise; out vec2 vG211Nl; // 向光、雲`], ['vTileColorCoord = aTileColorCoord;', `vTileColorCoord = aTileColorCoord;${NL}    vG211Nl = vec2(max(0.0, (dot(normalize(aVertexNormal.y > 0.0 ? -aVertexNormal : aVertexNormal), uG211SunD.xyz) + uG211SunD.w) / (1.0 + uG211SunD.w)), 1.0 - uG211Cloud.x * textureLod(uG211Noise, aPosition.xz * uG211Cloud.y + uG211Cloud.zw, 0.0).r);`]]);
    if (!vs || !GROUND_SHADE_WORLD) return null;
  }
  const v = chain(vs, [
    ['out float vLightWeighting;', `out float vLightWeighting;${NL}out vec3 vG211Pos;`],
    ['vTextureCoord   = aTextureCoord;', `vTextureCoord   = aTextureCoord;${NL}    vG211Pos = aPosition;`],
  ]);
  const f = chain(fs, [
    ['vec3 posterize(vec3 c) {', `${GRADE}${NL}${world ? 'in vec3 vG211Pos; in vec2 vG211Nl; uniform sampler2D uG211Near; uniform vec4 uG211Win; // 鏡頭附近的光（odin-gfx-world.mjs resolve）；(左上角 x、z、1／寬、1／深)' + NL + FILM + NL + worldRead(LIGHT) : LIGHT}${NL}${POINT}${NL}${world ? PUDDLE_SHADE.replace('in vec3 vG211Pos; ', '') : PUDDLE_SHADE}${NL}${world ? GROUND_SHADE_WORLD : GROUND_SHADE}${NL}vec3 posterize(vec3 c) {`],
    ...(world ? [['vec4 lightmap = texture( uLightmap, vLightmapCoord.st);', 'vec4 lightmap = uG211World > 0.5 ? vec4(0.0, 0.0, 0.0, 1.0) : texture( uLightmap, vLightmapCoord.st);']] : []),
    ['textureSample.rgb *= lightmap.a;', `textureSample.rgb *= g211Shade(lightmap.a);${NL}    textureSample.rgb = g211Knee(textureSample.rgb);${NL}    textureSample.rgb += g211Sheen;`],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);${world ? FILM_LINE : ''}`],
  ]);
  return v && f ? { vs: v, fs: f } : null;
}

// R6 模型：風（頂點依離地高度擺）＋分類（植物／房屋／燈）。每個頂點的資料在一張小貼圖，用 gl_VertexID 取（Legacy 把整張圖的模型合成一個
// 緩衝、依貼圖合批畫，Models.js:136-157；gl_VertexID＝drawArrays 的 first＋i＝緩衝裡的頂點序號）。R＝離地高度×4（0＝不擺）、G＝分類。
// 分類由烘焙腳本離線依 RSM 名稱判斷（scripts/bake-odin-gfx-light.mjs sceneOf），執行時照貼圖名套到頂點（odin-gfx.mjs vertexTable）。
export const CLASS = Object.freeze({ SWAY: 1, BUILDING: 2, LAMP: 3 });
const MODEL_VS = [
  'uniform sampler2D uG211Vtx; uniform int uG211VtxW; uniform float uG211VtxOn; uniform vec4 uG211Wind; // 風向 xz、風力（含陣風）、秒',
  'out vec4 vG211Cls; // 分類、牆面程度（法線越水平越像牆：窗戶只在牆上）、窗戶表列號、這一段的編號（R7）',
  'vec3 g211Sway(vec3 p) {',
  '  vG211Cls = vec4(0.0, 1.0 - abs(aVertexNormal.y), 0.0, 0.0);',
  '  if (uG211VtxOn < 0.5) return p;',
  '  vec4 f = texelFetch(uG211Vtx, ivec2(gl_VertexID % uG211VtxW, gl_VertexID / uG211VtxW), 0) * 255.0;',
  '  vG211Cls.x = f.y; vG211Cls.zw = f.y > 1.5 ? f.xz : vec2(0.0); // 房屋：窗戶表列號、段號；燈：燈罩玻璃旗標',
  '  float h = abs(f.y - 1.0) < 0.5 ? f.x * 0.25 : 0.0; // 只有會擺的那一類；房屋的第一格是窗戶表列號（R7）',
  '  if (h <= 0.0 || uG211Wind.z <= 0.0) return p;',
  '  float ph = dot(p.xz, vec2(0.13, 0.09)), t = uG211Wind.w;',
  '  float bend = h * h / (h + 6.0) * 0.05 * uG211Wind.z; // 樹幹底部不動，越高擺越多',
  '  float sway = 0.55 + 0.45 * sin(t * 1.9 + ph) + 0.18 * sin(t * 3.7 + ph * 1.7);',
  '  vec2 d = uG211Wind.xy * bend * sway;',
  '  return p + vec3(d.x, 0.0, d.y);',
  '}',
].join(NL);
// 世界光影包：每個頂點 96＋32 位元——字 0＝光影圖座標 12＋12 位元、反彈色 r 5；字 1＝反彈光三個係數 8×3、反彈色 g 4、b 4；字 2＝平滑法線（八面體 10＋10）、這附近燈光的色相 4×3；字 3＝風、窗、燈的分類（vertexTable，載入時併進來）。
// 平滑法線：原廠圓頂、水晶是一片片平面法線（或朝內），強光下稜面很明顯；離線把夾角小的面平均好。
// 光影圖每一塊的四個角剛好落在點的中心（scripts/lib/odin-world-tracer.mjs chartsOf），插值不會碰到隔壁塊，不用留白邊。雲影很大片，在頂點查就夠細，片段少讀一次。
const MODEL_VS_WORLD = replaceOnce(MODEL_VS, 'vec4 f = texelFetch(uG211Vtx, ivec2(gl_VertexID % uG211VtxW, gl_VertexID / uG211VtxW), 0) * 255.0;', 'vec4 f; if (uG211World > 0.5) { g211E = texelFetch(uG211Vw, ivec2(gl_VertexID & 2047, gl_VertexID >> 11), 0); f = vec4(float(g211E.w & 255u), float((g211E.w >> 8) & 255u), float((g211E.w >> 16) & 255u), 0.0); } else f = texelFetch(uG211Vtx, ivec2(gl_VertexID % uG211VtxW, gl_VertexID / uG211VtxW), 0) * 255.0; // 世界光影包：同一次讀取帶回光影與分類');
const MODEL_WORLD_VS = [
  'uniform vec2 uG211AtlasPx; uniform vec4 uG211SunD, uG211Bk, uG211Cloud; uniform sampler2D uG211Noise;',
  'centroid out vec2 vG211A; out vec4 vG211Bs; out vec3 vG211Hue; // 光影圖座標；反彈光＋（向光×雲）；燈的色相',
  'void g211WorldVs() {',
  '  vG211A = vec2(0.0); vG211Bs = vec4(0.0); vG211Hue = vec3(0.0);',
  '  if (uG211World < 0.5) return;',
  '  uvec4 e = g211E; if (vG211Cls.x > 2.5 && (e.x & 16777216u) == 0u) vG211Cls.x = 0.0; // 燈柱不發光，只有靠近燈心的頂點發光（離線標好）',
  '  vG211A = (vec2(float(e.x & 4095u), float((e.x >> 12) & 4095u)) + 0.5) * uG211AtlasPx;',
  '  vec2 o = vec2(float(e.z & 1023u), float((e.z >> 10) & 1023u)) / 511.5 - 1.0; vec3 n = vec3(o, 1.0 - abs(o.x) - abs(o.y)); if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0); n = normalize(n);',
  '  float cl = 1.0 - uG211Cloud.x * textureLod(uG211Noise, aPosition.xz * uG211Cloud.y + uG211Cloud.zw, 0.0).r;',
  '  vG211Bs.w = max(0.0, (dot(n, uG211SunD.xyz) + uG211SunD.w) / (1.0 + uG211SunD.w)) * cl;',
  '  vec3 k = vec3(float(e.y & 255u), float((e.y >> 8) & 255u), float((e.y >> 16) & 255u)) / 255.0;',
  '  vG211Bs.rgb = vec3(float(e.x >> 25) / 31.0, float((e.y >> 24) & 15u) / 15.0, float(e.y >> 28) / 15.0) * max(0.0, dot(k, uG211Bk.xyz) + uG211Bk.w);',
  '  vG211Hue = vec3(float((e.z >> 20) & 15u), float((e.z >> 24) & 15u), float(e.z >> 28)) / 15.0;',
  '}',
].join(NL);
export function injectModelsVs(vs, world = false) {
  return chain(vs, [
    ...(world ? [['uniform vec3 uLightDirection;', `uniform vec3 uLightDirection;${NL}${MODEL_WORLD_VS}`], ['vLightWeighting = max(dotProduct, 0.0);', `vLightWeighting = max(dotProduct, 0.0);${NL}  g211WorldVs();`]] : []),
    ['out vec3 vWorldPos;', `out vec3 vWorldPos;${NL}${world ? 'uniform highp usampler2D uG211Vw; uniform float uG211World; uvec4 g211E = uvec4(0u);' + NL + MODEL_VS_WORLD : MODEL_VS}`],
    ['gl_Position     = uProjectionMat * uModelViewMat * vec4( aPosition, 1.0);', 'gl_Position     = uProjectionMat * uModelViewMat * vec4( g211Sway(aPosition), 1.0);'],
  ]);
}
// 夜裡：窗戶透暖光、燈罩發光（燈的亮色像素）。uG211Night＝(夜的程度, 亮窗比例, 這一晚的種子, 燈罩亮度)。
// R7（藝術審查 B2）：窗戶改逐扇標記——烘焙時在房屋貼圖上找出窗的矩形（manifest scene.windows），矩形裡整片換成暖光（玻璃越暗越亮、窗格稍暗，
// 看得出窗格）、矩形外一圈淡淡的暈；亮不亮用（這一段模型、第幾扇、這一晚）雜湊 → 同一扇窗同一晚固定，深夜比例降低就有一部分熄燈。
const MODEL_FS = [
  'in vec4 vG211Cls; uniform vec4 uG211Night; uniform highp sampler2D uG211Win;',
  'vec3 g211Emit(vec3 tex, vec3 lit, vec2 uv) {',
  '  if (uG211Night.x <= 0.0) return lit;',
  '  vec3 inv = 1.0 / max(vec3(1.0) + uG211TintD, vec3(0.25)); // R10：窗光、燈罩是自發光，不跟著夜色變暗（最後 g211Grade 乘回 tint）',
  '  int cls = int(vG211Cls.x + 0.5);',
  '  float l = dot(tex, vec3(0.2126, 0.7152, 0.0722));',
  `  if (cls == ${CLASS.BUILDING}) {`,
  '    int row = int(vG211Cls.z + 0.5) - 1;',
  '    if (row < 0 || vG211Cls.y < 0.55) return lit;',
  '    vec2 p = uv - floor(uv) * step(1.0001, uv) - floor(uv) * step(uv, vec2(-0.0001));',
  '    float glow = 0.0, halo = 0.0;',
  '    for (int k = 0; k < 6; k++) {',
  '      vec4 r = texelFetch(uG211Win, ivec2(k, row), 0);',
  '      if (r.z <= r.x) break;',
  '      float on = step(fract(sin(vG211Cls.w * 12.9898 + float(k) * 78.233 + uG211Night.z * 91.7) * 43758.5453), uG211Night.y);',
  '      vec2 c = (r.xy + r.zw) * 0.5, hs = (r.zw - r.xy) * 0.5, d = abs(p - c) - hs;',
  '      float out_ = length(max(d, 0.0)), m = min(hs.x, hs.y);',
  '      float sd = out_ + min(max(d.x, d.y), 0.0);',
  '      glow = max(glow, on * (1.0 - smoothstep(-0.008, -0.003, sd))); // 往內收一點：矩形邊上的暗描邊不亮',
  '      halo = max(halo, on * (1.0 - smoothstep(0.0, max(m * 1.6, 0.02), out_)) * step(0.0, max(d.x, d.y)));',
  '    }',
  '    vec3 warm = vec3(1.0, 0.74, 0.42);',
  '    float cool = smoothstep(0.02, 0.1, max(tex.g, tex.b) - tex.r) * (1.0 - smoothstep(0.45, 0.6, l));',
  '    float pane = max(1.0 - smoothstep(0.18, 0.42, l), cool); // 矩形裡只有玻璃（暗或偏青藍）亮；窗框、窗台照原色只帶一點暖',
  '    vec3 glass = warm * (1.05 + 0.3 * (1.0 - l)) * inv;',
  '    float k = glow * uG211Night.x; g211GrayK = 1.0 - k; // R10：亮著的窗不被陰雨洗灰',
  '    return mix(lit * (1.0 + vec3(0.35, 0.2, 0.05) * k * (1.0 - pane)), glass, k * pane * 0.95) + warm * tex * halo * uG211Night.x * 0.6 * inv;',
  '  }',
  `  if (cls == ${CLASS.LAMP}) {`,
  '    vec3 lamp = vec3(1.0, 0.78, 0.45); g211GrayK = 1.0 - min(1.0, uG211Night.w);',
  '    if (vG211Cls.z > 0.5) return mix(lit, lamp * (1.05 + 0.35 * l) * inv, min(1.0, uG211Night.w * 1.05)); // R7 燈罩玻璃：整片亮起來',
  '    return lit + lamp * inv * smoothstep(0.5, 0.78, l) * uG211Night.w;',
  '  }',
  '  return lit;',
  '}',
].join(NL);
// 世界光影包：房屋、樹的光＝直射（向光×即時影子×雲）＋天光（角落、屋簷下變暗）＋反彈光；夜燈另外加。雲那次讀圖搬到頂點，也不用逐盞算燈。
const MODEL_WORLD_FS = [FILM,
  'uniform float uG211World; uniform sampler2D uG211Atlas; uniform vec3 uG211MSun, uG211MSky;',
  'uniform vec3 uG211LampK, uG211GlowK; centroid in vec2 vG211A; in vec4 vG211Bs; in vec3 vG211Hue; vec3 g211LampM = vec3(0.0);',
  'vec3 g211World() { vec4 q = texture(uG211Atlas, vG211A); g211LampM = vG211Hue * (uG211LampK * (q.y * q.y) + uG211GlowK * (q.z * q.z)); return uG211MSun * (vG211Bs.w * q.w + vG211Bs.rgb) + uG211MSky * (0.36 + 0.64 * q.x); } // 0.36：最暗的角落也留一點，貼圖看得見',
].join(NL);
export function injectModels(fs, world = false) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${NL}${CLOUD}${NL}uniform float uG211CloudComp;${NL}${POINT}${world ? NL + MODEL_WORLD_FS : ''}${NL}${MODEL_FS}${NL}void main(void) {`],
    ...(world ? [['textureSample.rgb *= clamp(color, 0.0, 1.0);', 'textureSample.rgb *= uG211World > 0.5 ? g211World() : clamp(color, 0.0, 1.0);'], ['return lit + lamp * inv * smoothstep(0.5, 0.78, l) * uG211Night.w;', 'if (uG211World > 0.5) return lit + mix(vec3(1.0, 0.5, 0.16), vec3(1.0, 0.9, 0.62), smoothstep(0.3, 0.8, l)) * inv * (0.12 + 1.15 * smoothstep(0.12, 0.75, l)) * uG211Night.w; return lit + lamp * inv * smoothstep(0.5, 0.78, l) * uG211Night.w;']] : []),
    ['vec3 color = ((uLightMapUse', `vec3 g211Base = textureSample.rgb;${NL}\tvec3 color = ((uLightMapUse`],
    ['textureSample.rgb *= clamp(uLightEnv, 0.0, 1.0);', `textureSample.rgb *= clamp(uLightEnv, 0.0, 1.0);${NL}\t${world ? 'if (uG211World < 0.5) ' : ''}textureSample.rgb *= mix(1.0, g211Cloud(vWorldPos.xz), 0.6) * uG211CloudComp; // 房屋、樹和旁邊的地一起進出雲影${NL}\ttextureSample.rgb = g211Emit(g211Base, textureSample.rgb + g211Base * ${world ? '((uG211Ln > 0 ? g211Lights(vWorldPos) * 0.6 : vec3(0.0)) + g211LampM)' : 'g211Lights(vWorldPos) * 0.6'}, vTextureCoord.st);`],
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}\tfragColor.rgb = g211Grade(fragColor.rgb);${world ? FILM_LINE : ''}`],
  ]);
}

// 角色（C）：迎光邊緣光＋受光面。2D 精靈沒有立體資訊，由輪廓推：往太陽方向（螢幕上）走幾個貼圖像素就出了輪廓＝這一點面向太陽。
// uG211Rim＝(太陽在螢幕上的方向 x, y（y 向上）, 邊緣光強度, 受光面強度)；兩個強度都是 0 時整段跳過（原廠算式）。
// 方向換到這一格貼圖的座標用 dFdx／dFdy（左右翻轉、旋轉的精靈也對）；取樣的透明度判定和 SpriteBatch.fs 自己的 bilinearSample 同一套（調色盤 0＝透明）。
const SPRITE_LIGHT = [
  'uniform vec4 uG211Rim; uniform vec3 uG211RimColor;',
  'vec2 g211FrameSize() {',
  '  if (abs(vSource.z + 1.0) > 0.5) return floor((vUV.zw - vUV.xy) * (vSource.x > 0.5 ? uIndexAtlasSize : uTextSize * 0.5) + 0.5);',
  '  if (vSource.x > 1.5) return max((vUV.zw - vUV.xy) * vec2(textureSize(uRGBAAtlas, 0).xy), vec2(1.0));',
  '  return max((vUV.zw - vUV.xy) * vec2(textureSize(uDiffuse, 0)), vec2(1.0));',
  '}',
  'float g211Alpha(vec2 uv, vec2 size) {',
  '  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;',
  '  if (abs(vSource.z + 1.0) > 0.5) return fetchIndex(uv, size, floor(vUV.xy * (vSource.x > 0.5 ? uIndexAtlasSize : uTextSize * 0.5) + 0.5)) == 0.0 ? 0.0 : 1.0;',
  '  if (vSource.x > 1.5) return texture(uRGBAAtlas, vec3(toTexture(uv), vSource.y)).a;',
  '  return texture(uDiffuse, toTexture(uv)).a;',
  '}',
  'vec3 g211Sprite(vec3 c, vec2 uv, vec2 duv) {',
  '  if (uG211Rim.z + uG211Rim.w <= 0.0) return c;',
  '  vec2 size = g211FrameSize();',
  '  vec2 d = duv * size; float dl = length(d);',
  '  if (dl < 1e-6) return c;',
  '  vec2 t = d / dl / size; // one texel toward the sun',
  '  float rim = max(1.0 - g211Alpha(uv + t * 1.5, size), (1.0 - g211Alpha(uv + t * 3.0, size)) * 0.55);',
  '  float side = g211Alpha(uv - t * 6.0, size) - g211Alpha(uv + t * 6.0, size);',
  '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
  '  return c * (1.0 + uG211Rim.w * side) + uG211RimColor * rim * uG211Rim.z * (0.35 + 0.65 * l);',
  '}',
].join(NL);

export function injectSpriteBatch(fs) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${NL}${SPRITE_LIGHT}${NL}void main(void) {${NL}    vec2 g211Duv = dFdx(vTextureCoord) * uG211Rim.x + dFdy(vTextureCoord) * uG211Rim.y;`],
    ['textureSample.rgb   *= vShadow;', `textureSample.rgb = g211Sprite(textureSample.rgb, vTextureCoord, g211Duv);${NL}    textureSample.rgb   *= vShadow;`],
    ['fragColor   = textureSample * vColor;', `fragColor   = textureSample * vColor;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);`],
  ]);
}

// 新影子（取代原廠腳下圓影，Entity.hideShadow）：每個角色／怪物一片貼地的四邊形，沿太陽的反方向拉長；
// 形狀＝腳下橢圓＋往外漸細漸淡的身體，只遮「太陽」那一份光（和烘焙影子同色調），已在樹影裡或雲下就淡掉。
export const SHADOW_VS = [
  '#version 300 es',
  'in vec3 aPos; in vec3 aLocal;',
  'uniform mat4 uModelViewMat; uniform mat4 uProjectionMat; uniform float uCameraLatitude;',
  'out vec3 vLocal; out vec3 vG211Pos;',
  '// 貼地網格（odin-gfx.mjs shadowMesh）＋往鏡頭推一點深度：照原廠 MagicTarget.vs（gl_Position.z -= 0.02 / uCameraLatitude）',
  'void main() { vLocal = aLocal; vG211Pos = aPos; gl_Position = uProjectionMat * uModelViewMat * vec4(aPos, 1.0); gl_Position.z -= 0.02 / uCameraLatitude; }',
].join(NL);
export const SHADOW_FS = [
  '#version 300 es',
  'precision highp float;',
  'in vec3 vLocal; in vec3 vG211Pos; out vec4 o;',
  LIGHT,
  'void main() {',
  '  float u = vLocal.x, v = vLocal.y;',
  '  float core = 1.0 - smoothstep(0.3, 1.0, length(vec2(u * 2.8, v)));',
  '  float w = mix(0.85, 0.4, clamp(u, 0.0, 1.0));',
  '  float body = (1.0 - smoothstep(w * 0.5, w, abs(v))) * (1.0 - smoothstep(0.5, 1.0, u)) * smoothstep(-0.05, 0.1, u);',
  '  float shape = max(core, body * 0.85);',
  '  float cl = g211Cloud(vG211Pos.xz), frac = 0.5 * cl;',
  '  if (uG211HasBake > 0.5) { vec3 s = g211Bake(vG211Pos.xz); vec3 lw = vec3(0.2126, 0.7152, 0.0722);',
  '    float sun = dot(uG211Sun, lw) * s.r * cl, sky = dot(uG211Sky, lw) * s.g; frac = sun / (sun + sky + 1e-3); }',
  '  o = vec4(0.0, 0.0, 0.0, shape * frac * vLocal.z);',
  '}',
].join(NL);

// 技能光（C）：特效那一層的自發光（特效畫完減畫之前，1/4 解析），擴散成兩種範圍的光場：寬的照亮地面與角色、窄的當泛光。
export const QUAD_VS = ['#version 300 es', 'in vec2 aPosition; out vec2 vUv;', 'void main() { vUv = aPosition * 0.5 + 0.5; gl_Position = vec4(aPosition, 0.0, 1.0); }'].join(NL);
export const EMIT_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uBefore, uAfter;',
  'void main() { vec3 e = max(texture(uAfter, vUv).rgb - texture(uBefore, vUv).rgb, 0.0);',
  '  o = vec4(e * smoothstep(0.03, 0.12, max(e.r, max(e.g, e.b))), 1.0); }',
].join(NL);
export const BLUR_FS = [ // glsl-fast-gaussian-blur 9-tap (MIT, Jam3), as odin-dof.mjs
  '#version 300 es',
  'precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uStep; out vec4 o;',
  'void main() { vec4 c = texture(uTex, vUv) * 0.2270270270;',
  '  c += (texture(uTex, vUv + uStep * 1.3846153846) + texture(uTex, vUv - uStep * 1.3846153846)) * 0.3162162162;',
  '  c += (texture(uTex, vUv + uStep * 3.2307692308) + texture(uTex, vUv - uStep * 3.2307692308)) * 0.0702702703;',
  '  o = c; }',
].join(NL);
export const SPILL_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uScene, uWide, uGlow; uniform vec2 uGain; // x 照亮, y 泛光',
  'void main() { vec3 c = texture(uScene, vUv).rgb;',
  '  o = vec4(c + (c * 1.15 + 0.03) * texture(uWide, vUv).rgb * uGain.x + texture(uGlow, vUv).rgb * uGain.y, 1.0); }',
].join(NL);

// R6 動畫模型（Legacy AnimatedModels，世界樹會動的大葉子等）：只加調色＋時段色，和模型同一段 GRADE。
// 會動的模型（招牌會轉的商店）沒有光影圖：向光用頂點法線（載入時先平滑，odin-gfx-world.mjs soften），天光、燈光取牆前面那塊地的間接光
const ANIM_WORLD_FS = [WORLD_SHADOW, FILM,
  'uniform float uG211World; uniform vec4 uG211SunD; uniform vec3 uG211MSun, uG211MSky;',
  'in vec3 vG211N; in vec3 vG211I; vec3 g211Still() { vec3 n = normalize(vG211N); float nl = max(0.0, (dot(n, uG211SunD.xyz) + uG211SunD.w) / (1.0 + uG211SunD.w)); if (nl > 0.0) nl *= g211ShadowOne(vWorldPos + n * 0.2, 0.7);',
  '  return uG211MSun * nl + uG211MSky * (0.66 - 0.2 * n.y) + vG211I; } // 朝上吃天光、朝下吃地面彈上來的光',
].join(NL);
export const injectAnimatedVs = vs => chain(vs, [
  ['out vec3 vWorldPos;', 'out vec3 vWorldPos; out vec3 vG211N; out vec3 vG211I; uniform float uG211World, uG211Floor; uniform sampler2D uG211Low; uniform vec4 uG211Rect; // uG211Floor：主角腳下地面的高度'],
  ['vec3 normal = normalize(rotMat * aNormal);', `vec3 normal = normalize(rotMat * aNormal); vG211N = normal; vG211I = vec3(0.0);${NL}    if (uG211World > 0.5) { vec3 i = textureLod(uG211Low, (worldPos.xz + normal.xz * 1.8 - uG211Rect.xy) / uG211Rect.zw, 0.0).rgb; vG211I = i * i * 4.0 * (0.5 + 0.15 * normal.y) * exp(-max(0.0, uG211Floor - worldPos.y - 3.0) / 5.0); } // 牆前面那塊地的間接光，離地越高越淡`],
]);
export function injectAnimated(fs, world = false) {
  return chain(fs, [
    ['void main(void) {', `${GRADE}${world ? NL + ANIM_WORLD_FS : ''}${NL}void main(void) {`],
    ...(world ? [['textureSample.rgb *= clamp(color, 0.0, 1.0);', 'textureSample.rgb *= uG211World > 0.5 ? g211Still() : clamp(color, 0.0, 1.0);']] : []),
    ['fragColor = textureSample;', `fragColor = textureSample;${NL}    fragColor.rgb = g211Grade(fragColor.rgb);${world ? FILM_LINE : ''}`],
  ]);
}

// R6 天氣粒子（雨絲、雪、沙、落葉、花瓣）：螢幕空間，位置全由 gl_VertexID 算（不用頂點緩衝），每個粒子 2 個三角形。
// uG211P＝(秒, 種類, 長寬比, 風往右的量)；種類 0 雨 1 雪 2 沙 3 落葉 4 花瓣。畫在特效層之後（角色之後、介面之下）。
// 雨 R2（g211-gfx-rain）：雨改由 odin-gfx-rain.mjs 的世界座標 GPU 雨畫（三層、落地水花、屋頂遮蔽），這裡不再有雨的分支；PARTICLE.rain 留著當診斷代號。
export const PARTICLE = Object.freeze({ rain: 0, snow: 1, sand: 2, leaf: 3, petal: 4 });
export const PARTICLE_VS = [
  '#version 300 es',
  'precision highp float;',
  'uniform vec4 uG211P;',
  'out vec2 vQ; out vec4 vC;',
  'float h(float n) { return fract(sin(n * 12.9898) * 43758.5453); }',
  'void main() {',
  '  int i = gl_VertexID / 6, c = gl_VertexID % 6;',
  '  vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);',
  '  float f = float(i), r1 = h(f + 1.3), r2 = h(f * 1.7 + 4.1), r3 = h(f * 2.3 + 7.7), t = uG211P.x, k = uG211P.y, wx = uG211P.w;',
  '  vec2 v; vec2 size; vec4 col;',
  '  if (k < 1.5) { v = vec2(wx * 0.25 + 0.03 * sin(t * 1.3 + f), -0.09 - 0.06 * r3); size = vec2(0.004 + 0.004 * r3); col = vec4(1.0, 1.0, 1.0, 0.75); }',
  '  else { v = vec2(sign(wx + 1e-3) * (0.35 + 0.35 * r3), -0.03 + 0.05 * sin(t * 2.0 + f)); size = vec2(0.003 + 0.002 * r3); col = vec4(0.86, 0.72, 0.5, 0.45); }',
  '  vec2 p = fract(vec2(r1, r2) + v * t) * 2.2 - 1.1; // 每個粒子自己的起點，跟時間往風的方向走，出畫面就從另一邊回來',
  '  vec2 ax = vec2(cos(t * 2.0 + f), sin(t * 2.0 + f)); // 雪、沙、落葉、花瓣會轉（雨 R2 改由 odin-gfx-rain.mjs 畫）',
  '  vec2 o = (vec2(ax.y, -ax.x) * q.x * size.x + ax * q.y * size.y);',
  '  vQ = q; vC = col;',
  '  gl_Position = vec4(p + vec2(o.x / uG211P.z, o.y), 0.0, 1.0);',
  '}',
].join(NL);
export const PARTICLE_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in vec4 vC; out vec4 o; uniform float uG211A; uniform vec3 uG211PTint; // R10：乘時段色（雨夜的雨絲不會白得刺眼）',
  'void main() { float a = vC.a * uG211A * (1.0 - smoothstep(0.35, 1.0, length(vQ * vec2(1.0, 0.6)))); if (a <= 0.003) discard; o = vec4(vC.rgb * uG211PTint * a, a); }',
].join(NL);
