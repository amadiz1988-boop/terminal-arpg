// G8L-211 天空奇觀的著色器（用法與接點見 odin-sky-wonders.mjs）。零貼圖、零頂點緩衝：形狀全由 gl_VertexID／gl_InstanceID 算。
// 全部畫在最遠的平面（z＝w），深度測試照開：只補天空那一塊，地形、房屋、角色自己擋住它。
// 方向是 Legacy 的世界座標：上方＝-y、北＝+z、東＝+x（odin-gfx-sky.mjs sunVector）。
// 樣貌的依據：docs/WEATHER_REFERENCE_RESEARCH.md 第 7、8 節。算式自己寫，沒有抄任何現成著色器。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-sky.mjs)
const glsl = (...lines) => lines.join(NL);

// 共用：uAir＝地平線那層空氣（顏色不需要，只要高度的正弦，和 odin-sky.mjs uAir.a 同一條 smoothstep），越靠地平線越被空氣蓋掉，所以不會壓在霧或海平線上
const HEAD = glsl(
  '#version 300 es',
  'precision highp float; precision highp int;',
);
const PLACE = glsl(
  'uniform mat4 uProj; uniform mat3 uView; // Legacy 的投影；modelView 的轉動那 3×3',
  'vec4 place(vec3 d) { vec4 p = uProj * vec4(uView * d, 0.0); return vec4(p.xy, p.w, p.w); } // 世界方向 → 最遠平面',
);
const FRAG = glsl(
  HEAD,
  'out vec4 color;',
  'uniform float uAir;',
  'float air(float h) { return smoothstep(0.0, uAir, h); }',
  'float grain() { return (fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; } // 半階的細點：很淡的漸層在 8 位元畫面上才不會一圈一圈',
);
const NOISE = glsl(
  'float rnd(int n) { uint x = uint(n + 40000) * 0x9e3779b9u; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 13; return float(x >> 8) / 16777216.0; }',
  'float ring(float x, int n) { float f = floor(x); int i = int(f); f = x - f; f = f * f * (3.0 - 2.0 * f); return mix(rnd(((i % n) + n) % n), rnd((((i + 1) % n) + n) % n), f); } // 一維雜訊，每 n 格繞回原點：時間繞一圈時接得起來',
);

// ---- 彩虹：以反太陽點為中心的一圈帶子（只有虹那一圈有像素，不是整個畫面）----
export const BOW = Object.freeze({ from: 27, to: 56, sectors: 72 }); // 度：帶子的內外緣（內側的微亮到副虹外緣）、切幾段
const RAINBOW_VS = glsl(
  HEAD, PLACE,
  'uniform mat3 uFrame; // 第三欄＝反太陽點，前兩欄＝和它垂直的兩軸',
  'out vec3 vDir;',
  'void main() {',
  `  float a = float(gl_VertexID >> 1) * ${(2 * Math.PI / BOW.sectors).toFixed(8)}, r = radians((gl_VertexID & 1) == 0 ? ${BOW.from}.0 : ${BOW.to}.0);`,
  '  vDir = uFrame * vec3(cos(a) * sin(r), sin(a) * sin(r), cos(r)); gl_Position = place(vDir);',
  '}',
);
// 主虹：紅 42.4°（外）→ 紫 40.6°（內），太陽有半度寬所以每一色都暈開一點；副虹 50.4°（紅，內）→ 53.6°（紫，外），寬 1.8 倍、亮度約 0.36。
// 每一種波長的光在虹的內側都還有一點（那一側的水滴照樣反射），所以主虹內側比外側亮；兩虹之間沒有光＝亞歷山大暗帶。
const RAINBOW_FS = glsl(
  FRAG,
  'in vec3 vDir;',
  'uniform vec3 uAnti; uniform vec4 uBow; // 反太陽點；主虹亮度、副虹亮度、暗帶壓暗幾成、內側亮多少',
  'uniform vec3 uTint; uniform vec2 uWipe; // 太陽光的顏色（低太陽偏暖，藍紫就弱）；從一端擦掉多少、哪一端（同 odin-rainbow-touch.mjs 水窪裡那一段）',
  'vec3 bow(float x) { // x：0＝紅的中心、1＝紫的中心',
  '  vec4 k = vec4(x - 0.10, x - 0.45, x - 0.82, x - 1.06); k = exp(-k * k * vec4(x < 0.10 ? 30.0 : 13.0, 15.0, 20.0, 34.0)); // 紅的外緣最利，往內和綠疊出橙、黃',
  '  return vec3(1.12 * k.x + 0.34 * k.w, 0.80 * k.y + 0.06 * k.x, 0.80 * k.z + 0.40 * k.w);',
  '}',
  'void main() {',
  '  vec3 d = normalize(vDir); float h = -d.y; if (h <= 0.0) discard;',
  '  float a = degrees(acos(clamp(dot(d, uAnti), -1.0, 1.0)));',
  '  vec3 c = bow((42.25 - a) / 1.75) * uBow.x + bow((a - 50.6) / 3.0) * uBow.y;',
  '  float inside = (1.0 - smoothstep(40.2, 42.0, a)) * smoothstep(27.0, 39.5, a), dark = smoothstep(42.4, 43.6, a) * (1.0 - smoothstep(48.8, 50.6, a));',
  '  c += vec3(0.90, 0.95, 1.0) * uBow.w * inside * inside;',
  '  vec2 q = d.xz * 3.0; float veil = 0.80 + 0.20 * sin(q.x * 1.7 + 0.6) * sin(q.y * 1.3 + h * 4.0); // 雨幕有厚薄，虹不會整圈一樣亮',
  '  float along = dot(normalize(d - uAnti * dot(d, uAnti)), normalize(cross(uAnti, vec3(0.0, -1.0, 0.0)))) * uWipe.y * 0.5 + 0.52; // 0 一端、1 另一端',
  '  float k = air(h) * veil * smoothstep(uWipe.x - 0.12, uWipe.x + 0.02, along); c *= uTint * k * mix(1.4, 0.7, smoothstep(0.05, 0.55, h)); // 兩腳最亮、拱頂最淡（g211-weather-evidence/tables/彩虹.md）',
  '  color = vec4(max(c + grain(), 0.0), 1.0 - uBow.z * dark * k);',
  '}',
);

// ---- 極光：幾道直立的光簾（世界裡真的彎曲的帶子），透視、折疊、重疊都是幾何自己長出來的 ----
export const CURTAIN = Object.freeze({ layers: 4, columns: 220 }); // 最後一層是整片很淡的底光
const AURORA_VS = glsl(
  HEAD, PLACE, NOISE,
  `const int COLS = ${CURTAIN.columns}, LAST = ${CURTAIN.layers - 1};`,
  'uniform vec4 uPhase; // 循環週期的相位（弧度）、同一個（0～1）、整體亮度、—',
  'uniform vec2 uToward; // 光簾在哪個方位（單位向量 x、z）',
  'out vec3 vDir; out vec4 vRay; out vec4 vGlow; // vRay：沿光簾、高度 0～1、下緣高低、—；vGlow：亮度、簾頂多紅、下緣多粉、底光',
  'vec2 fold(float s, float l, float t) { // 光簾的俯視曲線：大彎＋小褶。每一項的時間係數都是整數 → 繞一圈接得起來',
  '  float x = s * 6.4 + 0.42 * sin(s * 5.2 + 7.0 * t + l * 2.1) + 0.17 * sin(s * 13.0 - 17.0 * t + l) + 0.05 * sin(s * 31.0 + 31.0 * t);',
  '  float z = 2.1 + l * 0.95 + 0.62 * sin(s * 3.3 + 4.0 * t + l * 1.9) + 0.26 * sin(s * 8.6 - 11.0 * t + l * 4.0) + 0.09 * sin(s * 23.0 + 23.0 * t + l);',
  '  return vec2(x, z);',
  '}',
  'void main() {',
  '  int i = gl_VertexID >> 1; float v = float(gl_VertexID & 1), l = float(gl_InstanceID), t = uPhase.x; bool haze = gl_InstanceID == LAST;',
  '  float s = float(i) / float(COLS) * 2.0 - 1.0; vec2 p = fold(s, haze ? 0.8 : l, t);',
  '  float tall = haze ? 3.2 : 1.7 + 0.8 * sin(s * 4.1 + 7.0 * t + l * 2.7), low = haze ? 0.55 : 1.0;',
  '  vec2 g = vec2(p.x * uToward.y + p.y * uToward.x, -p.x * uToward.x + p.y * uToward.y);',
  '  vDir = vec3(g.x, -(low + tall * v), g.y); gl_Position = place(vDir);',
  // 亮的地方慢慢走；偶爾一波亮度沿著光簾很快跑過去
  '  float act = ring(s * 4.0 + 6.0 + uPhase.y * 36.0 + l * 11.0, 36), surge = pow(0.5 + 0.5 * sin(s * 5.0 - 300.0 * t + l), 12.0) * smoothstep(0.55, 0.95, sin(31.0 * t + l * 2.0));',
  '  act = smoothstep(0.22, 0.85, act) * (1.0 - 0.22 * l) + 0.35 * surge * act;',
  '  float ends = (1.0 - smoothstep(0.7, 1.0, abs(s)));',
  '  vRay = vec4(s * 46.0 + l * 17.0, v, 0.035 * sin(s * 17.0 + 19.0 * t + l), tall);',
  '  vGlow = vec4((haze ? 0.075 : 0.76 * act) * ends * uPhase.z, haze ? 0.0 : 0.35 + 0.65 * act, haze ? 0.0 : act * act, haze ? 1.0 : 0.0);',
  '}',
);
const AURORA_FS = glsl(
  FRAG, NOISE,
  'in vec3 vDir; in vec4 vRay; in vec4 vGlow;',
  'uniform vec4 uPhase;',
  'void main() {',
  '  if (vGlow.x < 0.002) discard;',
  '  float h = -normalize(vDir).y, v = vRay.y; vec3 c;',
  '  if (vGlow.w > 0.5) c = vec3(0.30, 0.86, 0.50) * vGlow.x * sin(3.1416 * v) * sin(3.1416 * v); // 底光',
  '  else {',
  '    float ray = 0.55 * ring(vRay.x + uPhase.y * 128.0, 128) + 0.30 * ring(vRay.x * 3.0 - uPhase.y * 512.0, 256) + 0.15 * ring(vRay.x * 8.0 + uPhase.y * 1024.0, 512); // 直的光束，三種粗細',
  '    float up = max(v - 0.05 - vRay.z, 0.0), reach = up / (0.34 + 0.95 * ray); // 每一束自己多高',
  '    float body = smoothstep(0.0, 0.024, up) * exp(-3.4 * reach) * (1.0 - smoothstep(0.72, 1.0, v)) * (0.42 + 0.95 * ray * ray); // 下緣銳利、上緣慢慢散',
  '    float top = smoothstep(0.22, 0.78, v) * vGlow.y;',
  '    c = mix(vec3(0.27, 0.93, 0.46), vec3(0.60, 0.24, 0.52), top) * body * (1.0 + 0.9 * top);',
  '    c += vec3(0.55, 0.20, 0.42) * vGlow.z * 0.16 * smoothstep(0.0, 0.03, up) * (1.0 - smoothstep(0.03, 0.10, up)); // 很亮的時候下緣透一點粉',
  '    c += vec3(0.50, 0.13, 0.36) * vGlow.y * vGlow.y * smoothstep(0.16, 0.55, v) * (1.0 - smoothstep(0.55, 1.0, v)) * (0.12 + 0.30 * ray); // 高處的紅：比綠的散得慢，只有亮的地方看得到',
  '    c *= vGlow.x;',
  '  }',
  '  color = vec4(max(c * air(h) + grain(), 0.0), 1.0);',
  '}',
);

// ---- 流星：每顆一條長方形，全部一次畫完 ----
export const METEOR_MAX = 24; // 同時最多幾顆在天上
const METEOR_VS = glsl(
  HEAD, PLACE,
  `uniform vec4 uMeteor[${METEOR_MAX * 3}]; // 每顆三格：[起點方向, 半寬（弧度）]、[頭的方向, 頭多亮]、[尾巴從哪裡開始 0～1, 餘跡多亮, 爆閃, 弧高（長度的幾成，正負＝往哪邊鼓）]`,
  'uniform vec4 uLens; // 畫面寬高比、投影的直向倍率、看得到幾成、1＝俯視（在人和地面的上空，沒有地平線）',
  'out vec2 vAt; out vec4 vFire; out vec3 vDir; flat out float vLong; flat out float vBow;',
  'void main() {',
  '  vec4 a = uMeteor[gl_InstanceID * 3], b = uMeteor[gl_InstanceID * 3 + 1], c = uMeteor[gl_InstanceID * 3 + 2];',
  '  vec4 p = place(a.xyz), q = place(b.xyz); vFire = vec4(b.w, c.xyz); vAt = vec2(0.0); vDir = vec3(0.0); vLong = 1.0; vBow = 0.0;',
  '  if (p.w < 0.05 || q.w < 0.05) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // 有一頭在鏡頭後面：不畫',
  '  vec2 m = p.xy / p.w, n = q.xy / q.w, k = vec2(uLens.x, 1.0), way = (n - m) * k; float len = length(way), wide = a.w * uLens.y * (1.0 + 3.0 * c.z); way = len > 1e-5 ? way / len : vec2(0.0, 1.0);',
  '  float along = (gl_VertexID & 1) == 0 ? -wide : len + wide, side = ((gl_VertexID & 2) == 0 ? -1.0 : 1.0) * (wide + abs(c.w) * len);',
  '  vAt = vec2(along, side) / wide; vLong = len / wide; vBow = c.w * vLong;',
  '  vec2 at = m + (way * along + vec2(-way.y, way.x) * side) / k; gl_Position = vec4(at, 1.0, 1.0);',
  '  vDir = transpose(uView) * vec3((at + uProj[2].xy) / vec2(uProj[0].x, uProj[1].y), -1.0); // 這一點看的方向：地平線以下不畫、低空跟著空氣淡',
  '}',
);
const METEOR_FS = glsl(
  FRAG,
  'in vec2 vAt; in vec4 vFire; in vec3 vDir; flat in float vLong; flat in float vBow; uniform vec4 uLens;',
  'void main() {',
  '  float h = mix(-normalize(vDir).y, 1.0, uLens.w); if (h <= 0.0) discard;',
  '  float x = clamp(vAt.x / max(vLong, 1e-3), 0.0, 1.0), off = vAt.y - 4.0 * vBow * x * (1.0 - x), y = off * off, big = 1.0 + 3.0 * vFire.w; big *= big;',
  '  float t = clamp((x - vFire.y) / max(1.0 - vFire.y, 1e-3), 0.0, 1.0), on = step(vFire.y, x); // 尾巴：0 尾端、1 頭',
  '  float thin = exp(-y * big * mix(150.0, 60.0, t)); // 越往尾越細',
  '  vec2 e = vec2(vAt.x - vLong, vAt.y); float r = dot(e, e) * big;',
  '  vec3 c = mix(vec3(0.42, 0.86, 0.66), vec3(0.92, 0.97, 1.0), t) * thin * t * t * on * step(vAt.x, vLong) * 0.85 * vFire.x;',
  '  c += vec3(1.0, 0.98, 0.93) * (exp(-r * 60.0) * 1.25 + exp(-r * 9.0) * 0.18) * vFire.x;',
  '  c += vec3(1.0, 0.93, 0.80) * (exp(-dot(e, e) * 40.0) + 0.30 * exp(-dot(e, e) * 7.0)) * vFire.w; // 火流星最後爆閃',
  '  c += vec3(0.34, 0.72, 0.55) * exp(-y * big * 70.0) * smoothstep(0.0, 0.25, x) * (1.0 - smoothstep(0.8, 1.0, x)) * vFire.z; // 餘跡',
  '  c *= (1.0 - smoothstep(0.55, 1.0, max(abs(off), max(-vAt.x, vAt.x - vLong)))) * air(h) * uLens.z;',
  '  color = vec4(max(c, 0.0), 1.0);',
  '}',
);

// ---- 日蝕的天色：只畫地平線以上那幾列 ----
const DUSK_VS = glsl(
  HEAD,
  'uniform float uFrom; out vec2 vNdc; // 地平線在畫面的哪一列',
  'void main() { vNdc = vec2(float(gl_VertexID & 1) * 2.0 - 1.0, mix(uFrom, 1.0, float(gl_VertexID >> 1))); gl_Position = vec4(vNdc, 1.0, 1.0); }',
);
const DUSK_FS = glsl(
  FRAG, NOISE,
  'in vec2 vNdc;',
  'uniform vec4 uRay; uniform mat3 uToWorld; // 同 odin-sky.mjs',
  'uniform vec3 uBody; uniform vec4 uDusk; // 太陽方向；天空剩幾成亮、全食多深、星星、太陽附近再壓多少',
  'void main() {',
  '  vec3 d = normalize(uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0)); float h = -d.y; if (h <= 0.0) discard;',
  '  float k = air(h), near = 1.0 - dot(d, uBody), cut = uDusk.w * exp(-near * 16.0);',
  '  vec3 c = vec3(0.016, 0.028, 0.066) * uDusk.y * k;', // 全食的天是深藍，不是全黑
  '  c += (vec3(0.52, 0.26, 0.10) * exp(-h * 9.0) + vec3(0.16, 0.10, 0.13) * exp(-h * 3.6)) * uDusk.y * k; // 四面八方的地平線都像日落；最底下那一段的暖色由空氣自己帶（wonderLight 的 air）',
  '  if (uDusk.z > 0.0) { vec3 a = abs(d); vec2 q = (a.y > max(a.x, a.z) ? d.xz / a.y : a.x > a.z ? vec2(d.z / a.x, d.y / a.x + 7.0) : vec2(d.x / a.z + 14.0, d.y / a.z)) * 42.0, f = fract(q) - 0.5; ivec2 g = ivec2(floor(q)); float s = rnd(g.x * 157 + g.y * 311);',
  '    c += vec3(0.86, 0.91, 1.0) * step(0.9975, s) * smoothstep(0.002, 0.02, near) * (1.0 - smoothstep(0.0, 0.075, length(f))) * (0.35 + 0.65 * fract(s * 977.0)) * uDusk.z * k; }',
  '  color = vec4(max(c + grain(), 0.0), mix(uDusk.x * (1.0 - cut), 1.0, (1.0 - k) * (1.0 - k)));',
  '}',
);

// ---- 太陽（日蝕）、月亮（血月）：一塊跟著它走的方形 ----
const DISC_VS = glsl(
  HEAD, PLACE,
  'uniform mat3 uFrame; uniform float uHalf; // 右、上、朝它的方向；方形半寬（正切）',
  'uniform float uSize; out vec2 vAt; out vec3 vDir; // 圓盤半徑（正切）；vAt 以圓盤半徑為 1',
  'void main() { vec2 q = (vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0) * uHalf; vAt = q / uSize; vDir = uFrame * vec3(q, 1.0); gl_Position = place(vDir); }',
);
const SUN_FS = glsl(
  FRAG, NOISE,
  'in vec2 vAt; in vec3 vDir;',
  'uniform vec3 uBead; // 鑽石環的那一點、多亮',
  'uniform vec4 uSun; uniform vec4 uShow; // 月亮中心（以太陽半徑為 1）、月亮半徑、日冕；眩光、天空剩幾成亮、雲擋掉後剩多少、方形半寬',
  'void main() {',
  '  float h = -normalize(vDir).y; if (h <= 0.0) discard;',
  '  float r = length(vAt), px = max(fwidth(r), 1e-4); vec2 m = vAt - uSun.xy; float o = length(m);',
  '  float sun = (1.0 - smoothstep(-px, px, r - 1.0)), moon = (1.0 - smoothstep(-px, px, o - uSun.z)), edge = (1.0 - smoothstep(uShow.w * 0.45, uShow.w, r));',
  '  float limb = sqrt(max(1.0 - r * r, 0.0)); vec3 c = mix(vec3(1.0, 0.80, 0.50), vec3(1.0, 0.98, 0.92), limb) * sun * (1.0 - moon); // 臨邊昏暗：邊緣偏橘',
  '  vec2 g = vAt + uSun.xy * smoothstep(0.0, 1.0, 1.0 - uSun.w) * -0.45; float w = length(g); // 眩光從還露著的那一側來',
  '  c += vec3(1.0, 0.90, 0.72) * uShow.x * (0.62 * exp(-1.35 * max(w - 0.6, 0.0)) + 0.13 * exp(-0.42 * w)) * (1.0 - 0.9 * sun * moon) * (1.0 - moon * uSun.w) * edge;',
  '  vec2 b = vAt - uBead.xy; float n = dot(b, b); c += vec3(1.0, 0.96, 0.88) * uBead.z * (1.6 * exp(-16.0 * n) + 0.55 * exp(-1.9 * sqrt(n))) * edge; // 鑽石環：最後（最先）露出來的那一點',
  '  if (uSun.w > 0.0) {', // 日冕：內圈亮、往外很快暗；赤道方向幾條長長的流光，兩極短而細
  '    float a = atan(vAt.y, vAt.x) - 0.35, eq = cos(a), out1 = max(r, 1.0), u = a * 0.15915494 + 0.5;',
  '    float brush = 0.55 + 0.45 * ring(u * 58.0, 58) * (0.6 + 0.8 * ring(u * 23.0 + 5.0, 23)), arm = 0.32 + 0.85 * eq * eq * (0.65 + 0.6 * ring(u * 9.0, 9)) + 0.22 * pow(ring(u * 13.0 + 3.0, 13), 3.0);',
  '    float glow = 0.95 * pow(out1, -5.5) + 0.62 * arm * brush * pow(out1, -2.0);',
  '    c += vec3(0.93, 0.96, 1.0) * glow * edge * (1.0 - moon) * uSun.w;',
  '    float rim = exp(-abs(o - uSun.z) * 26.0) * smoothstep(0.80, 0.96, ring(u * 31.0 + 11.0, 31)); // 日珥：邊緣幾點桃紅',
  '    c += vec3(0.95, 0.28, 0.36) * rim * (1.0 - moon) * uSun.w * 0.9;',
  '  }',
  '  float hide = max(sun, moon * uSun.w), k = air(h) * uShow.z; // 還沒全食時，太陽外面的月亮看不見（和天空一樣亮）',
  '  c += vec3(0.17, 0.22, 0.31) * uShow.y * sun * moon; // 被遮住的那一塊：暗下來的天色',
  '  color = vec4(max(c * k + grain(), 0.0), 1.0 - hide * k);',
  '}',
);
// 月面的暗斑（海）：[x, y, 半徑 x, 半徑 y, 深淺]，北在上、照北半球看到的樣子粗略擺（雨海、澄海、靜海、危海、豐富海、酒海、風暴洋、濕海、雲海、冷海）
const MARIA = [[-0.27, 0.55, 0.30, 0.25, 1], [0.27, 0.46, 0.19, 0.17, 1], [0.44, 0.15, 0.24, 0.19, 1], [0.80, 0.29, 0.09, 0.12, 0.9], [0.72, -0.09, 0.12, 0.20, 0.8], [0.50, -0.25, 0.10, 0.10, 0.75],
  [-0.68, 0.20, 0.22, 0.42, 0.9], [-0.58, -0.40, 0.12, 0.13, 0.9], [-0.22, -0.33, 0.24, 0.20, 0.8], [0.02, 0.83, 0.42, 0.06, 0.55]];
const f = x => x.toFixed(3);
const MOON_FS = glsl(
  FRAG, NOISE,
  'in vec2 vAt; in vec3 vDir;',
  'uniform vec4 uSun; uniform vec4 uShow; // 地球影子中心（以月亮半徑為 1）、影子半徑、全食多深；月暈、—、雲擋掉後剩多少、方形半寬',
  'float grid(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); int n = int(i.x) + int(i.y) * 137; return mix(mix(rnd(n), rnd(n + 1), f.x), mix(rnd(n + 137), rnd(n + 138), f.x), f.y); }',
  'float sea(vec2 p, vec2 c, vec2 s) { p = (p - c) / s; return (1.0 - smoothstep(0.35, 1.45, length(p))); }',
  'void main() {',
  '  float h = -normalize(vDir).y; if (h <= 0.0) discard;',
  '  float r = length(vAt), px = max(fwidth(r), 1e-4), disc = smoothstep(px, -px, r - 1.0), edge = smoothstep(uShow.w, 1.0, r), d = length(vAt - uSun.xy); vec3 c = vec3(0.0);',
  '  float umbra = (1.0 - smoothstep(uSun.z - 0.10, uSun.z + 0.10, d)), deep = clamp(1.0 - d / uSun.z, 0.0, 1.0);',
  '  if (disc > 0.0) {',
  '    vec2 q = vAt + 0.20 * (vec2(grid(vAt * 3.5 + 9.0), grid(vAt * 3.5 + 31.0)) - 0.5) + 0.10 * (vec2(grid(vAt * 9.0 + 60.0), grid(vAt * 9.0 + 80.0)) - 0.5); float dark = 0.0;',
  ...MARIA.map(([x, y, a, b, k]) => `    dark = max(dark, ${f(k)} * sea(q, vec2(${f(x)}, ${f(y)}), vec2(${f(a)}, ${f(b)})));`),
  '    vec2 ty = q - vec2(-0.12, -0.68); float ta = atan(ty.y, ty.x), rays = pow(ring(ta * 3.5014 + 11.0, 22), 3.0) * exp(-2.2 * length(ty)) + exp(-90.0 * dot(ty, ty)); // 第谷坑與它的輻射紋',
  '    float face = 0.90 - 0.36 * dark + 0.13 * (grid(vAt * 11.0 + 50.0) - 0.5) + 0.10 * (grid(vAt * 27.0 + 90.0) - 0.5) + 0.16 * rays;',
  '    face *= 0.80 + 0.20 * sqrt(max(1.0 - r * r, 0.0));',
  '    vec3 lit = vec3(1.0, 0.975, 0.92) * face * mix(1.0, 0.55, (1.0 - smoothstep(uSun.z, uSun.z + 0.9, d))); // 半影：先灰一點',
  '    vec3 blood = mix(vec3(0.98, 0.33, 0.12), vec3(0.42, 0.090, 0.040), smoothstep(0.02, 0.80, deep)) * (0.30 + 0.90 * face) * (0.42 + 0.58 * uSun.w); // 影子裡：邊緣銅橘、越深越暗紅，不是鮮紅；還沒全蝕時亮的那一側搶眼，影子裡只剩暗褐',
  '    blood += vec3(0.08, 0.20, 0.28) * (1.0 - smoothstep(0.0, 0.2, deep)) * face; // 影子最外圈一點點藍灰（臭氧層透過來的光）',
  '    c = mix(lit, blood, umbra) * disc;',
  '  }',
  '  vec3 halo = mix(vec3(0.62, 0.70, 0.86), vec3(0.42, 0.13, 0.08), uSun.w);',
  '  c += halo * uShow.x * (0.55 * exp(-1.5 * max(r - 1.0, 0.0)) + 0.16 * exp(-0.45 * max(r - 1.0, 0.0))) * (1.0 - disc) * edge;',
  '  float k = air(h) * uShow.z;',
  '  color = vec4(max(c * k + grain(), 0.0), 1.0 - max(disc, 0.30 * uSun.w * edge * exp(-0.6 * max(r - 1.0, 0.0))) * k); // 月暈跟著變暗：天空原來那顆月亮的光也收起來',
  '}',
);

// 每支程式：[頂點, 片段, uniform]
const COMMON = ['uProj', 'uView', 'uAir'];
export const WONDER_SHADERS = Object.freeze({
  rainbow: Object.freeze({ vertex: RAINBOW_VS, fragment: RAINBOW_FS, uniforms: [...COMMON, 'uFrame', 'uAnti', 'uBow', 'uTint', 'uWipe'] }),
  aurora: Object.freeze({ vertex: AURORA_VS, fragment: AURORA_FS, uniforms: [...COMMON, 'uPhase', 'uToward'] }),
  meteors: Object.freeze({ vertex: METEOR_VS, fragment: METEOR_FS, uniforms: [...COMMON, 'uMeteor', 'uLens'] }),
  dusk: Object.freeze({ vertex: DUSK_VS, fragment: DUSK_FS, uniforms: ['uAir', 'uFrom', 'uRay', 'uToWorld', 'uBody', 'uDusk'] }),
  sun: Object.freeze({ vertex: DISC_VS, fragment: SUN_FS, uniforms: [...COMMON, 'uFrame', 'uHalf', 'uSize', 'uSun', 'uShow', 'uBead'] }),
  moon: Object.freeze({ vertex: DISC_VS, fragment: MOON_FS, uniforms: [...COMMON, 'uFrame', 'uHalf', 'uSize', 'uSun', 'uShow'] }),
});
