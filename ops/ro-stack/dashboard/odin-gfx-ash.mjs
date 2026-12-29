// G8L-211 氣象五：火山灰（只有畫面，不碰數值）。樣貌照 docs/WEATHER_REFERENCE_RESEARCH.md 第 6 節：深灰色、花椰菜狀翻滾的灰柱，頂端被風拉成一側的灰雲；灰像灰色的雪慢慢落；
// 天色變暗、太陽暗紅；朝上的面慢慢蒙灰，事後褪去；灰柱裡偶爾一道悶在裡面的火山閃電。
// 做法：灰柱＝一條彎管網格（一次繪製，背對鏡頭的格子在頂點階段就丟掉，每點讀 3 次捲動的雜訊圖：大團、小團、頂端圓蓋）；落灰＝一次繪製，位置全由編號與時間算出來，不讀圖。共最多 2 次。
//   天色、太陽、蒙灰是一組數字（ashAir）＋一小段著色器（ASH_COAT_GLSL），由舞台混進原本的著色，不另外多畫。
// 任何時間點進場：樣子＝f(事件, 現在時刻)，沒有累積狀態。座標：x、z 是 Legacy 世界座標（格），高度一律「往上為正」。
import { HEAD, NL, bakeTable, clamp, eyeOf, fract, kit, mix, outOfSight, progressOf, puff, smooth, tierOf, turns, unit2, value } from './odin-gfx-weather-kit.mjs';
export const TABLE_SIZE = 128;
// tall 灰柱高（格）、drag 頂端被風拉多長、show 灰柱最遠擺在鏡頭外幾格（更遠的按比例縮小，看起來一樣大，不會被遠裁切面切掉）、boil 翻滾（圈/秒）、
// box 落灰的方框寬、high 方框高、size 灰片大小（格，小～大）、slot 幾秒最多一次閃電、flash 一次亮多久（秒）
export const ASH = Object.freeze({ tall: 235, drag: 300, show: 360, boil: 1 / 40, box: 56, high: 30, size: Object.freeze([0.045, 0.13]), slot: 3, flash: 0.4 });
// cols×rows 灰柱網格、flakes 落灰片數（強度 1、灰最大的時候）
export const ASH_TIERS = Object.freeze([
  Object.freeze({ cols: 34, rows: 60, flakes: 1500 }), Object.freeze({ cols: 28, rows: 46, flakes: 900 }), Object.freeze({ cols: 20, rows: 34, flakes: 440 }), Object.freeze({ cols: 16, rows: 24, flakes: 160 }),
]);
export const ashPhase = u => (u < 0.22 ? '噴發' : u < 0.62 ? '最濃' : u < 0.88 ? '停止噴發' : '褪去');
// 這一刻的樣子：head 灰柱升到哪（0～1，沿著彎管）、foot 灰柱由下往上散到哪、column 灰柱濃淡、fall 落灰量、dark 天暗幾成、coat 地面屋頂蒙灰幾成
export function ashLook(strength, u) {
  const s = clamp(Number(strength) || 0);
  if (!(s > 0) || !(u >= 0 && u < 1)) return null;
  const on = smooth(0, 0.2, s), m = mix(0.55, 1, s) * on;
  return {
    head: mix(0.04, 1, 1 - (1 - smooth(-0.05, 0.3, u)) ** 1.4), foot: 0.62 * smooth(0.62, 0.9, u), column: on * smooth(0, 0.03, u) * (1 - smooth(0.7, 0.93, u)),
    fall: m * smooth(0.1, 0.34, u) * (1 - smooth(0.68, 0.9, u)), dark: m * smooth(0.06, 0.36, u) * (1 - smooth(0.66, 0.96, u)), coat: m * smooth(0.18, 0.66, u) * (1 - smooth(0.78, 0.998, u)),
  };
}

// ---- 火山在哪：只有真的有火山的地方才有灰柱。單位是 RO 世界地圖的像素（public/ro/client/world-map/positions.json，往右＝東、往下＝南）。
// 諾可羅德：入口在 yuno_fild03 西側（38, 146）；托爾：在 ve_fild03。一張地圖約 57 像素＝400 格，所以 1 像素約 7 格。
export const VOLCANOES = Object.freeze([Object.freeze({ id: 'mag_dun01', name: '諾可羅德', at: Object.freeze([711, 153]) }), Object.freeze({ id: 'thor_v01', name: '托爾火山', at: Object.freeze([135, 439]) })]);
export const CELLS = 7, SEEN = 135; // SEEN：離火山幾像素以內才看得到灰柱（約 950 格）
// rect：這張地圖在世界地圖上的框 { x1, y1, x2, y2 }。回 { dir: [x, z] 朝火山, distance（格）, id, name }；太遠、沒有依據＝null（只降灰）。
export function plumeOf(rect) {
  if (!rect) return null;
  const c = [(rect.x1 + rect.x2) / 2, (rect.y1 + rect.y2) / 2]; let best = null;
  for (const v of VOLCANOES) { const dx = v.at[0] - c[0], dz = c[1] - v.at[1], d = Math.hypot(dx, dz); if (d <= SEEN && (!best || d * CELLS < best.distance)) best = { dir: unit2([dx, dz]), distance: d * CELLS, id: v.id, name: v.name }; }
  return best;
}

// ---- 空氣：舞台拿去混進霧、曝光、太陽、地面。at（[x, z]）＋event.radius 有給才看距離，邊緣慢慢變淡；night 0 白天～1 深夜（本來就暗，少壓一點）；沒有火山灰＝null。欄位和 #1105 的 dustAir 同一套（sun 是天上那顆太陽），多了 light（照在東西上的陽光、天光各乘多少；不能像太陽那麼紅，不然灰會變成褐色）與 coat。
export function ashAir(event, now, at = null, night = 0) {
  const u = event ? progressOf(event, now) : null, look = u === null ? null : ashLook(event.strength, u);
  if (!look) return null;
  const R = event.radius, near = R > 0 && at && event.pos ? 1 - smooth(R * 0.8, R * 1.6, Math.hypot(at[0] - event.pos[0], at[1] - event.pos[1])) : 1, dark = look.dark * near, coat = look.coat * near;
  if (!(dark > 0.001 || coat > 0.001)) return null;
  const visibility = Math.exp(mix(Math.log(620), Math.log(170), dark));
  return { amount: 0.9 * dark, visibility, exposure: 1 - 0.24 * dark * (1 - 0.7 * night), fog: { rgb: [0.36, 0.325, 0.305].map(c => c * mix(1, 0.32, night)), near: visibility * 0.2, far: visibility * 1.9 }, sun: { color: [1, mix(1, 0.4, dark), mix(1, 0.27, dark)], dim: 1 - 0.45 * dark }, light: { sun: [1, 0.8, 0.7].map(c => 1 - (1 - 0.5 * c) * dark), sky: [1, 0.94, 0.9].map(c => 1 - (1 - c) * dark) }, coat: { rgb: [0.56, 0.55, 0.54], amount: 0.95 * coat } };
}
// 給地面、屋頂的著色器：c 原本的顏色（打光前）、up 法線往上的成分（1＝平地）、n 這一點的雜訊 0～1、coat ashAir().coat → (rgb, amount)。先積平的、低的地方，慢慢連成一片。
export const ASH_COAT_GLSL = 'vec3 ashCoat(vec3 c, float up, float n, vec4 coat) { float k = coat.a * smoothstep(0.25, 0.85, up); return mix(c, coat.rgb * (0.82 + 0.32 * n), k * smoothstep(0.75 - coat.a, 1.15 - coat.a, n * 0.6 + 0.3)); }';

// ---- 火山閃電：每 slot 秒一格，這一格有沒有、什麼時候、在哪，都由編號決定。最早與最晚的時刻差 1.6 秒，所以兩次至少隔 1.4 秒（一秒最多一次）；慢慢亮、慢慢暗，不連閃。
const dice = (i, s) => { let h = Math.imul(i + 1, 374761393) ^ Math.imul(s + 7, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export function ashFlash(now) {
  const lap = ASH.slot, t = fract(now / 1000 / 600) * 600, i = Math.floor(t / lap), k = (t - i * lap - 1.6 * dice(i, 1)) / ASH.flash;
  if (!(dice(i, 2) < 0.62) || !(k > 0 && k < 1)) return null;
  return { id: i, power: smooth(0, 0.22, k) * (1 - smooth(0.25, 1, k)) * mix(0.6, 1, dice(i, 3)), s: mix(0.14, 0.36, dice(i, 4)), side: mix(-0.5, 0.5, dice(i, 5)), seed: dice(i, 6) * 50 };
}
let table = null;
export const ashTable = () => (table ??= bakeTable(TABLE_SIZE, (x, y) => 0.62 * puff(x, y, 4, 3, 0.16) + 0.26 * puff(x, y, 9, 17, 0.2) + 0.1 * puff(x, y, 21, 31, 0.25) + 0.12 * value(x, y, 5, 47), (x, y) => 0.65 * value(x, y, 4, 61) + 0.35 * value(x, y, 13, 67), 3.2)); // 一球一球的煙：大小混著、縫是糊的（縫太利就像石頭）

// 灰柱：彎管。uO (底 x, 高, z, 縮放)、uW (風 x, z, 高, 拉長)、uS (升到, 散到, 濃淡, 翻滾)、uM (cols, rows, 1＝從尾端畫起)
export const PLUME_VS = [
  HEAD, 'uniform mat4 uMV; uniform mat4 uP; uniform vec3 uE; uniform sampler2D uN; uniform vec4 uO; uniform vec4 uW; uniform vec4 uS; uniform ivec3 uM; out vec3 vW; out vec3 vN; out vec3 vT; out vec3 vS; out vec3 vC; out vec2 vF;',
  'vec3 path(float s) { float a = min(s / 0.6, 1.0), b = max(s - 0.26, 0.0) / 0.74; return vec3(uW.w * (0.05 * s + pow(b, 1.55)), uW.z * (1.0 - pow(1.0 - a, 1.9)) * (1.0 - 0.1 * b), 0.0); } // (順風, 往上, 側) ',
  'vec2 wide(float s) { float b = smoothstep(0.3, 0.75, s); return uW.z * vec2(mix(0.04 + 0.42 * s, 0.34, b), mix(0.04 + 0.42 * s, 0.2, b)) + uW.z * 0.075 * exp(-s * 26.0); } // (側向, 厚度)：上面攤成扁的一片；接地處往外攤一圈塵',
  'vec3 skin(float r, float a) { // 沿管第 r 成、繞第 a 弧度那一點：圓管＋兩層翻滾的起伏（隨時間往上捲）；頂端收成圓頭',
  '  float s = uS.x * r, x = a / 6.2831853, v = 5.0 * log(1.0 + 5.0 * s), cap = max(0.02, sqrt(clamp(1.0 - pow(max(r - 0.8, 0.0) / 0.2, 2.0), 0.0, 1.0)));',
  '  vec3 t = normalize(path(s + 0.01) - path(s - 0.01)); vec2 w = wide(s) * cap * (0.7 + 0.2 * textureLod(uN, vec2(x * 2.0, v * 0.42 - uS.w), 2.0).r + 0.5 * textureLod(uN, vec2(x, v * 0.19 - uS.w), 2.0).r);',
  '  return path(s) + vec3(-t.y, t.x, 0.0) * cos(a) * w.y + vec3(0.0, 0.0, 1.0) * sin(a) * w.x;',
  '}',
  'vec3 world(vec3 p) { return vec3(uW.x * p.x - uW.y * p.z, p.y, uW.y * p.x + uW.x * p.z); }',
  'vec3 out_(float r, float a, vec3 p) { float h = r > 0.95 ? -0.02 : 0.02; vec3 n = cross(skin(r, a + 0.12) - p, skin(r + h, a) - p) * sign(h); return r > 0.985 ? normalize(path(uS.x) - path(uS.x - 0.02)) : normalize(n); } // 起伏之後的法線：輪廓才會真的淡掉，不留一條硬邊',
  'void main() {',
  '  int q = gl_VertexID / 6, c = gl_VertexID % 6, row = q / uM.x, col = q % uM.x; if (uM.z == 1) row = uM.y - 1 - row; vec2 k = c == 0 || c == 3 ? vec2(0.0) : c == 1 ? vec2(1.0, 0.0) : c == 5 ? vec2(0.0, 1.0) : vec2(1.0);',
  '  vec2 cell = 1.0 / vec2(uM.yx), g = vec2(float(row), float(col)); vec3 m, p; float r = (g.x + 0.5) * cell.x, a = (g.y + 0.5) * cell.y * 6.2831853; p = skin(r, a); m = uO.xyz + uO.w * world(p);',
  '  if (dot(world(out_(r, a, p)), uE - m) < -0.35 * distance(uE, m)) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // 背對鏡頭的整格丟掉',
  '  r = (g.x + k.y) * cell.x; a = (g.y + k.x) * cell.y * 6.2831853; p = skin(r, a); float s = uS.x * r; vec3 t = normalize(path(s + 0.01) - path(s - 0.01)), e = p - path(s);',
  '  vW = uO.xyz + uO.w * world(p); vN = world(out_(r, a, p)); vT = world(t); vS = vec3(a / 6.2831853, 5.0 * log(1.0 + 5.0 * s), s); vec2 w = wide(s); vec3 V = normalize(uE - vW), S = normalize(world(vec3(-t.y, t.x, 0.0) * cos(a) / w.y + vec3(0.0, 0.0, 1.0) * sin(a) / w.x)); vF = vec2(dot(S, V), dot(S, normalize(cross(V, vT)))); vC = vec3(dot(e, vec3(-t.y, t.x, 0.0)), e.z, r) / vec3(wide(uS.x).yx, 1.0); gl_Position = uP * (uMV * vec4(vW.x, -vW.y, vW.z, 1.0));',
  '}',
].join(NL);
export const PLUME_FS = [
  HEAD, 'uniform sampler2D uN; uniform vec3 uE; uniform vec3 uL; uniform vec3 uSun; uniform vec3 uSky; uniform vec4 uO; uniform vec4 uW; uniform vec4 uS; uniform vec4 uH; uniform vec4 uF; uniform float uG; in vec3 vW; in vec3 vN; in vec3 vT; in vec3 vS; in vec3 vC; in vec2 vF; out vec4 o; // vF 沒有起伏的圓管（朝鏡頭幾成, 左右哪裡）； vC 頂端圓蓋上的平面座標與第幾成；uH 空氣 (顏色, 幾成)、uF 閃電 (位置, 左右, 亮度, 編號)、uG 夜裡底部的微紅',
  'float zig(float x) { return abs(fract(x) - 0.5) * 2.0 - 0.5; }',
  'void main() {',
  '  vec4 L = texture(uN, vec2(vS.x * 2.0, vS.y * 0.42 - uS.w)), n = texture(uN, vec2(vS.x * 5.0 + 0.09 * L.a, vS.y * 1.05 - uS.w * 2.0 + 0.07 * L.r)); float s = vS.z, grain = 0.2 + 0.5 * smoothstep(0.35, 0.7, L.a) * (1.0 - 0.6 * s); // L 大團、n 小團：小團跑得比大團快又被它推歪，所以一直在變形；哪裡碎、哪裡整團由 L.a 決定，越高越整團',
  '  n = mix(L, n, grain); vec4 C = texture(uN, vC.xy * 0.5 + vec2(0.3, uS.w)); n = mix(n, C, smoothstep(0.8, 0.92, vC.z)); vec3 V = normalize(uE - vW), N0 = normalize(vN), T = normalize(vT), A = normalize(cross(T, N0)); vec2 g = (n.gb - 0.5) * 2.0;',
  '  vec3 N = normalize(N0 - 0.62 * (A * g.x + T * g.y)); float up = (vW.y - uO.y) / (uO.w * uW.z), low = exp(-up * 16.0), thin = smoothstep(0.35, 0.8, s), lit = clamp(dot(N, uL) * 0.55 + 0.45, 0.0, 1.0), bend = 0.45 * smoothstep(0.16, 0.34, s) * (1.0 - smoothstep(0.5, 0.8, s)), f = mix(min(vF.x + bend, dot(N0, V) * (1.0 + 2.0 * bend) + 0.3 * (1.0 - bend)), dot(N0, V), smoothstep(0.86, 0.98, vC.z)); // 彎過去那一段是從底下看上去，不是邊緣',
  '  float rag = 0.62 * (n.r - 0.5) + 0.5 * (n.a - 0.5), soft = smoothstep(0.06, mix(0.6, 1.15, max(thin, low)), f + rag * (1.0 - 0.6 * smoothstep(0.4, 0.9, f))); // 邊緣：越靠外越透，被大小團咬成碎煙，不留輪廓線',
  '  float k = uS.z * clamp((s - 1.6 * uS.y) / 0.6 + 1.0, 0.0, 1.0), a = min(1.0, k * 2.2) * soft * smoothstep(0.92 - 1.25 * k, 1.2 - 1.2 * k, 0.4 * n.r + 0.6 * n.a + 0.18 * min(f, 1.0)) * (1.0 - smoothstep(0.6, 1.0, s + 0.22 * (0.5 - n.r)) * 0.97); if (a < 0.004) discard; // 停止噴發：由下往上、從薄的地方先散開',
  '  vec3 c = mix(vec3(0.2, 0.185, 0.18), vec3(0.5, 0.475, 0.455), clamp(0.12 + 0.55 * up + 0.35 * n.a - 0.1 + 0.3 * (1.0 - soft) + 0.5 * low, 0.0, 1.0)); // 底部最黑，越高、越薄混進越多空氣越灰；接地是揚起來的塵',
  '  c *= (uSky * mix(0.6, 1.05, 0.5 + 0.5 * N.y) + uSun * 1.15 * lit * lit) * mix(0.58, 1.1, smoothstep(0.1, 0.8, n.r * 0.6 + L.r * 0.4)); // 縫只是暗一點',
  '  c += vec3(1.0, 0.24, 0.07) * uG * exp(-up * 13.0) * (0.3 + 0.7 * n.r);',
  '  if (uF.z > 0.0) { float x = vF.y, y = (s - uF.x) / 0.17, line = uF.y + 0.3 * zig(y * 1.7 + uF.w) + 0.14 * zig(y * 4.3 + uF.w * 1.7) + 0.05 * zig(y * 11.0), d = abs(x - line), e = 1.0 - smoothstep(0.55, 1.0, abs(y));',
  '    c += uF.z * (vec3(0.62, 0.56, 0.95) * 0.42 * exp(-(x - uF.y) * (x - uF.y) * 3.0 - y * y * 0.9) * (0.35 + 0.9 * (1.0 - n.r)) + vec3(0.92, 0.86, 1.0) * 1.1 * e * exp(-d * d * 1100.0) * (1.0 - 0.6 * n.r)); } // 光從裡面透出來：縫亮、鼓起處擋住',
  '  c = mix(c, uH.rgb, clamp(uH.a * (0.75 - 0.35 * up), 0.0, 1.0)); a *= smoothstep(0.0, 0.05, up) * (1.0 - 0.45 * low); o = vec4(c * a, a); // 遠方：蒙一層空氣，底部沒進地平線的霾裡，不畫山',
  '}',
].join(NL);
// 落灰：每片 6 個頂點，全部由編號算。uB (方框中心 x, 高, z, 地面)、uAsh (風 x, z, 時鐘 0～1, 畫面高的一半×投影)
export const FLAKE_VS = [
  HEAD, 'uniform mat4 uMV; uniform mat4 uP; uniform vec4 uB; uniform vec4 uAsh; out vec2 vQ; out vec3 vK;',
  'vec4 rnd(int i) { uvec4 h = uvec4(uint(i) + 1u) * uvec4(374761393u, 668265263u, 2246822519u, 3266489917u); h = (h ^ (h >> 15u)) * 2246822519u; h = (h ^ (h >> 13u)) * 3266489917u; h ^= h >> 16u; return vec4(h) / 4294967296.0; }',
  'void main() {',
  `  int i = gl_VertexID / 6, c = gl_VertexID % 6; vec4 r = rnd(i), e = rnd(i + 7919); const vec3 B = vec3(${ASH.box.toFixed(1)}, ${ASH.high.toFixed(1)}, ${ASH.box.toFixed(1)}); const float TAU = 6.2831853;`,
  '  float big = e.x * e.x, fall = floor(mix(10.0, 20.0, 0.35 * e.y + 0.65 * big)), side = floor(mix(5.0, 11.0, e.z)), t = uAsh.z; // 整數圈：時鐘繞回起點接得上。大片落得快一點，全部都比雪慢',
  '  vec3 p = vec3(r.x + uAsh.x * side * t, r.y - fall * t, r.z + uAsh.y * side * t) * B; p.xz += vec2(sin(TAU * (t * floor(60.0 + 50.0 * e.w) + r.w)), cos(TAU * (t * floor(50.0 + 60.0 * r.w) + e.y))) * 0.55; // 左右飄',
  '  vec3 low = vec3(uB.x, uB.w, uB.z) - vec3(0.5, 0.0, 0.5) * B; p.xz = low.xz + mod(p.xz - low.xz, B.xz); p.y = uB.w + mod(p.y, B.y);',
  '  vec4 v = uMV * vec4(p.x, -p.y, p.z, 1.0); float d = -v.z, want = mix(' + ASH.size.map(x => x.toFixed(3)).join(', ') + ', big), size = max(want, 1.3 * d / uAsh.w), spin = TAU * (t * floor(mix(40.0, 130.0, e.z)) + r.w), flat_ = 0.35 + 0.65 * abs(cos(spin * 1.0 + e.w * 6.0));',
  '  vec2 k = c == 0 || c == 3 ? vec2(-1.0) : c == 1 ? vec2(1.0, -1.0) : c == 5 ? vec2(-1.0, 1.0) : vec2(1.0); vec2 o = k * vec2(1.0, flat_); o = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * o; v.xy += o * size;',
  '  float edge = smoothstep(0.0, 3.0, B.x * 0.5 - max(abs(p.x - uB.x), abs(p.z - uB.z))) * smoothstep(0.0, 4.0, uB.w + B.y - p.y) * smoothstep(2.5, 7.0, d); vQ = k; vK = vec3(min(1.0, want * want / (size * size) * 1.6) * edge, 0.24 + 0.55 * e.y, r.w * 40.0); gl_Position = edge > 0.01 ? uP * v : vec4(2.0, 2.0, 2.0, 1.0);',
  '}',
].join(NL);
export const FLAKE_FS = [HEAD, 'in vec2 vQ; in vec3 vK; uniform vec3 uSun; uniform vec3 uSky; out vec4 o;', 'void main() { float w = atan(vQ.y, vQ.x), r = length(vQ) * (1.0 + 0.17 * sin(w * 3.0 + vK.z) + 0.1 * sin(w * 7.0 + vK.z * 2.0)), a = (1.0 - smoothstep(0.62, 0.95, r)) * vK.x; if (a < 0.01) discard; o = vec4((uSky + uSun * 0.45) * vK.y * a, a); }'].join(NL);

// gl、glState（trackGlState）必填；WebGL（Legacy Utils/WebGL.js）有就用。裝好時不碰 gl；第一次真的要畫（或 prepare()）才編著色器、算雜訊圖。
export function installAsh({ gl, glState, WebGL = null }) {
  const K = kit(gl, glState, WebGL); let made = null, broken = null, last = { draws: 0, vertices: 0, flakes: 0 };
  function prepare() {
    if (made || broken) return Boolean(made);
    const s = K.save();
    try { made = { plume: K.build(PLUME_VS, PLUME_FS), flake: K.build(FLAKE_VS, FLAKE_FS), noise: K.texture(TABLE_SIZE, ashTable()), vao: gl.createVertexArray() }; } catch (e) { broken = String(e?.message ?? e); }
    K.restore(s);
    return Boolean(made);
  }
  return {
    prepare,
    lost() { made = null; broken = null; }, // WebGL 環境換新：舊的物件都不算數
    dispose() { if (made) { for (const p of [made.plume, made.flake]) gl.deleteProgram(p); gl.deleteTexture(made.noise); gl.deleteVertexArray(made.vao); } made = null; },
    diagnostics: () => ({ ...last, ready: Boolean(made), error: broken }),
    // o：{ event: { pos?: [x, z], radius?, ground, strength, start, end, wind: [x, z] 灰往哪飄 }, now（伺服器毫秒）, level, performanceMode, view, proj, height（畫布高，畫素）, light?, night?,
    //      plume?: { dir: [x, z], distance }（plumeOf() 的結果；null＝只降灰）, middle: [x, z] 地圖中心（灰柱從這裡量）, center?: 主角 [x, z] }。回畫了幾次。
    frame(o) {
      last = { draws: 0, vertices: 0, flakes: 0 };
      const T = ASH_TIERS[tierOf(o?.level, o?.performanceMode)], ev = o?.event, u = T && ev ? progressOf(ev, o.now) : null, look = u === null ? null : ashLook(ev.strength, u);
      if (!look || !o.view || !o.proj) return 0;
      const now = o.now, v = o.view, d = unit2(ev.wind), ground = ev.ground ?? 0, eye = eyeOf(v), night = clamp(o.night ?? 0), air = ashAir(ev, now, o.center, night), P = o.plume; let col = null;
      if (P && look.column > 0) { // 灰柱在天邊：方向與大小照真的距離，擺在 show 格內
        const x = (o.middle?.[0] ?? eye[0]) + P.dir[0] * P.distance - eye[0], z = (o.middle?.[1] ?? eye[2]) + P.dir[1] * P.distance - eye[2], far = Math.max(1, Math.hypot(x, z)), k = Math.min(1, ASH.show / far), at = [eye[0] + x * k, ground, eye[2] + z * k], r = ASH.tall * 0.4 * k, end = [at[0] + d[0] * ASH.drag * 1.05 * k, at[2] + d[1] * ASH.drag * 1.05 * k];
        if (!outOfSight([Math.min(at[0], end[0]) - r, Math.max(at[0], end[0]) + r, ground, ground + ASH.tall * 1.3 * k, Math.min(at[2], end[1]) - r, Math.max(at[2], end[1]) + r], v, o.proj)) col = { at, k, far, tail: Math.hypot(end[0] - eye[0], end[1] - eye[2]) > Math.hypot(x * k, z * k) ? 1 : 0 };
      }
      const flakes = air ? Math.round(T.flakes * look.fall * clamp(air.amount / Math.max(1e-6, 0.9 * look.dark))) : 0;
      if (!(col || flakes > 0) || !prepare()) return 0;
      const s = K.save(), c = { view: v, proj: o.proj, eye, now, light: o.light }; let p; const U = n => K.at(p, n);
      K.begin(made.vao, made.noise, null);
      if (col) {
        p = made.plume; K.common(p, c); const f = ashFlash(now), rgb = o.haze ?? air?.fog.rgb ?? [0.5, 0.52, 0.55], n = 6 * T.cols * T.rows;
        gl.uniform4f(U('uO'), ...col.at, col.k); gl.uniform4f(U('uW'), d[0], d[1], ASH.tall, ASH.drag); gl.uniform4f(U('uS'), look.head, look.foot, 0.97 * look.column, turns(now, ASH.boil)); gl.uniform3i(U('uM'), T.cols, T.rows, col.tail);
        gl.uniform4f(U('uH'), ...rgb, 0.25 + 0.5 * smooth(150, 950, col.far)); gl.uniform4f(U('uF'), f?.s ?? 0, f?.side ?? 0, f && look.foot < 0.1 && f.s < look.head - 0.1 ? f.power * mix(0.7, 1, night) : 0, f?.seed ?? 0); gl.uniform1f(U('uG'), 0.5 * night * (1 - look.foot / 0.62));
        gl.drawArrays(gl.TRIANGLES, 0, n); last = { draws: 1, vertices: n, flakes: 0 };
      }
      if (flakes > 0) { // 方框擺在鏡頭正在看的地方：俯視＝看著的地面，平視＝鏡頭前面
        const fy = -v[6], t = fy > 0.25 ? Math.max(18, (eye[1] - ground - 6) / fy) : 18, at = [eye[0] - v[2] * t, eye[2] - v[10] * t]; // 視線方向＝(-v[2], -v[6]（往下為正）, -v[10])
        p = made.flake; K.common(p, c); gl.uniform4f(U('uB'), at[0], 0, at[1], ground - 0.5); gl.uniform4f(U('uAsh'), d[0], d[1], turns(now, 1 / 600), (o.height ?? 1688) / 2 * o.proj[5]);
        gl.drawArrays(gl.TRIANGLES, 0, 6 * flakes); last = { draws: last.draws + 1, vertices: last.vertices + 6 * flakes, flakes };
      }
      K.restore(s);
      return last.draws;
    },
  };
}
