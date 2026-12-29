// G8L-211 沉浸模式 第二期: the sky. RO's maps have nothing beyond their edge, so a level camera shows the clear colour (black). Legacy's own sky
// (Renderer/Effects/Sky.js) is a clear colour and ground-level cloud sprites for the ten maps of WeatherTable.sky (the maps up in the sky); every
// other map is cleared black (Sky.js:53-58). This draws a dome instead, at the step where Legacy draws its sky (MapRenderer.onRender: after the
// ground, before the models): one full-screen triangle at the far plane, depth-tested, so it only fills what the ground left empty and everything
// drawn later (models, sprites, effects) blends over it. G8L-211 照片天空（使用者 12/17「天空很假」「想要擬真寫實的天空」）: above the horizon a
// real sky photo (Poly Haven CC0 equirectangular panoramas, the upper half: v 0 = zenith, 1 = horizon), one or two of them blended by the weather and
// time of day of setSkyLook; under it, or while no photo is there (not yet loaded, failed), the gradient with the drawn sun, stars and moon (no drawn
// clouds any more). Below the horizon the map's fog colour (Legacy's fogparametertable, MapRenderer.fog) as the haze the land fades into, starting
// from the sky's own colour at the horizon (no seam).
// The view ray of a pixel comes from Legacy's own matrices: the projection the stage fitted (odin-rbl-stage.mjs fit: scaled and shifted) and the
// rotation of Camera.modelView (Camera.js:536-540, rotateX(height) x rotateY(turn) over the world (x, -altitude, y): up is -y).
let dimmed = null; export const setSkyDim = rgb => { dimmed = rgb; }; const airOf = rgb => (dimmed ? rgb.map((c, i) => c * dimmed[i]) : rgb); // 火山爆發隔著海看：傘雲蓋頂時天邊的顏色乘多少（平常 null＝原樣）
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (it would add bundle lines: the line budget)
// ── 雲會飄（做法見 odin-clouds.mjs，那邊算飄到哪）：這裡是照片的資料、著色器、送值。放在這支檔裡，天空才能單獨載入
export const cloudsChoice = (search = globalThis.location?.search ?? '', store = null) => { // ?clouds=old 退回不動的雲，?clouds=new 回來；記在這支裝置上（同 odin-ridge.mjs）
  let q = null; try { q = new URLSearchParams(search).get('clouds'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store?.setItem('g8l-clouds', q); else q = store?.getItem('g8l-clouds'); } catch { /* 不給存 */ }
  return q === 'old' ? 'old' : 'new';
};
// 湧動：雲層自己慢慢扭（四個走得不一樣快的波；一小時繞整數圈，整點不跳）
const WAVES = Object.freeze([37, -53, -31, 43]), wave = ms => WAVES.map(n => (ms % 3600e3) / 3600e3 * n * 2 * Math.PI);

// 每張有雲的照片：up 太陽在照片裡多高（沒有太陽 null）；cut 雲的亮度是背後天空的幾倍算「沒有雲、整朵雲」；back 天空與光暈的漸層 ln(rgb)＝Σ 係數 × [1, h, h², e^-6h, c, c⁶, c⁴⁰]（h 仰角正弦、c 和太陽的夾角餘弦）；lit 雲本身多亮 ln＝Σ 係數 × [h, e^-6h, c, c⁶]（背光的雲搬到背光的地方還是灰的）。
// 夜景照片一朵雲都沒有（只有星星和月亮）、星雲不是雲：不在這張表＝不動
export const CLOUD_PHOTOS = Object.freeze({
  clear: Object.freeze({ up: 48.5, cut: [1, 2.2], lit: [-0.044, 0.202, 0.166, 0.211], back: [-0.132, 0.068, 0.055, -3.715, -3.367, -1.825, 2.419, 2.11, 1.007, -0.518, -0.685, -0.545, 0.526, 0.449, 0.287, 0.474, 0.459, 0.321, 0.298, 0.166, 0.067] }),
  cloudy: Object.freeze({ up: 43.4, cut: [1, 2.2], lit: [-0.497, -0.164, 0.197, 0.237], back: [-0.286, -0.205, -0.299, -2.025, -1.398, -0.559, 0.829, 0.461, -0.041, -0.483, -0.428, -0.296, 0.471, 0.265, 0.119, 0.395, 0.294, 0.169, 0.218, 0.201, 0.194] }),
  overcast: Object.freeze({ up: null, cut: [0.6, 1.5], lit: [0.33, -0.265, 0, 0], back: [-1.189, -1.146, -1.093, 1.962, 1.858, 1.715, -1.072, -1.01, -0.917, 0.538, 0.458, 0.349, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0] }),
  dusk: Object.freeze({ up: 6.9, cut: [0.7, 1.4], lit: [-0.044, -0.01, 0.236, 0.213], back: [-0.33, -0.436, -0.253, -0.8, -0.521, -0.472, 0.509, 0.383, 0.367, -0.561, -0.515, -0.702, 0.33, 0.306, 0.209, 0.268, 0.225, 0.134, 0.109, 0.182, 0.161] }),
});
export const CLOUD_UNIFORMS = Object.freeze(['uDye', 'uRide', 'uRideW', 'uTurn', 'uChurn', 'uRiseA', 'uRiseB', 'uCutA', 'uCutB', 'uLitA', 'uLitB', 'uBackA', 'uBackB']);
// 位移、天色換算都很平滑：平常顯示的那張照片（A）在一張粗網格的頂點上算（CLOUD_VS），每個點只剩讀照片；全部逐點算會多 0.17～0.42 毫秒（桌機、滿版天空）。換天氣那 6 秒的第二張（B）逐點算
// LEAN：沒在接力、也沒在換天氣時（大約兩成的時間）用的精簡版，少一半的內插和分支。滿版天空比不會飄多 0.03 毫秒，整套多 0.12
const CLOUD_MATH = [
  'uniform vec4 uRide, uRideW, uTurn, uChurn, uRiseA, uRiseB; uniform vec4 uLitA, uLitB; uniform vec2 uCutA, uCutB; uniform vec3 uBackA[7], uBackB[7]; // 舊的、新的那一段位移；接力到幾成、湧動多大、開多少；兩段各要轉回多少（餘弦、正弦）；湧動的四個波；太陽在哪（xyz）、這張有沒有雲；雲多亮；雲的厚薄；背後的漸層',
  'uniform vec4 uDye[2]; // 整片天上下染成不同顏色（火山噴發後的紅霞）：中段、頂端各是地平線那一色的幾倍減 1；w＝沒有雲的天暗多少（ln；雲邊就亮出來）、1＝有在染（平常全是 0）',
  'const vec3 LUM = vec3(0.3, 0.5, 0.2); vec4 behind(vec3 back[7], vec4 lit, vec3 d, vec3 sun) { // 那個方向的天色（rgb）、那裡的雲多亮（w）',
  '  float h = max(d.y, 0.0), c = max(dot(d, sun), 0.0), c6 = c * c * c * c * c * c, low = exp(-6.0 * h); return vec4(back[0] + back[1] * h + back[2] * (h * h) + back[3] * low + back[4] * c + back[5] * c6 + back[6] * pow(c, 40.0), dot(lit, vec4(h, low, c, c6))); }',
  'vec2 churn(vec3 d) { vec2 q = d.xz / max(d.y, 0.05); return vec2(sin(q.y * 2.3 + uChurn.x) + 0.5 * sin(q.x * 4.7 + uChurn.y), sin(q.x * 2.1 + uChurn.z) + 0.5 * sin(q.y * 5.1 + uChurn.w)) * uRideW.y * min(2.0 * d.y, 1.0); }',
  'vec3 from(vec3 d, vec2 move, vec2 turn) { vec2 q = d.xz - (move + churn(d)) * d.y; return normalize(vec3(q.x * turn.x + q.y * turn.y, d.y, q.y * turn.x - q.x * turn.y)); } // 讀照片的哪裡：逆風走回去，再扣掉照片跟著太陽轉的角度（雲只跟風走）',
  'float hole(vec3 a, vec3 d, vec3 sun) { return smoothstep(0.895, 0.949, dot(a, sun)) * smoothstep(0.03, 0.2, distance(a, d)); } // 要讀到照片裡的太陽（26 度內）幾成：改讀往旁邊轉 40 度、一樣高的雲，太陽才不會被帶著走（也是背光的灰雲；轉 90 度那裡是亮白的順光雲，看起來像雲在原地變色）。幾乎沒位移就不換（黃昏的太陽貼著地平線，那裡雲本來就不動）',
  'void swap(vec3 a, vec4 here, vec3 sun, vec3 back[7], vec4 lit, out vec4 p, out vec4 m) { vec4 g = behind(back, lit, a, sun), e = here - g; p = vec4(a, 1.0 / dot(exp(g.rgb), LUM)); m = exp(vec4(e.rgb - uDye[0].w, clamp(e.w, -0.9, 0.15))); } // 讀 a 那裡，換到這裡（here＝這裡的天色）：雲後面的天整個換成這裡的顏色（m.rgb），雲本身只跟著亮一點或暗一點、不染色（m.w）',
  'float turnOf(vec3 d) { vec2 q = d.xz / max(d.y, 0.3) - uRide.xy; return clamp(2.0 * uRideW.x - 0.5 - 0.25 * (sin(q.x * 2.1 + 1.3 * sin(q.y * 1.7)) + sin(q.y * 2.6 + 1.1 * sin(q.x * 1.9 + 2.0))), 0.0, 1.0); } // 這一處接力到幾成：一處一處輪流',
];
const CLOUD_VS = [
  'out vec4 vP0, vM0, vCloud; // 舊的那一段讀哪裡、怎麼換色；兩段各換掉幾成、太陽那一圈幾成、接力到幾成', 'out vec3 vGainA; // 那張照片在這個高度要乘多少（uGainA、uGainB 加上下漸層）', '#ifndef LEAN', 'out vec4 vP2, vM2; out vec3 vGainB; // 新的那一段', '#endif',
  'void cloudAt(vec3 d) { // d：y 朝上',
  '  vec3 sun = uRiseA.xyz; vec4 here = behind(uBackA, uLitA, d, sun);',
  '  vec3 a = from(d, uRide.xy, uTurn.xy); swap(a, here, sun, uBackA, uLitA, vP0, vM0); vCloud = vec4(hole(a, d, sun), 0.0, 1.0 - uRideW.z * (1.0 - smoothstep(0.955, 0.995, dot(d, sun))), 0.0);',
  '#ifndef LEAN', '  vec3 b = from(d, uRide.zw, uTurn.zw); swap(b, here, sun, uBackA, uLitA, vP2, vM2); vCloud.y = hole(b, d, sun); vCloud.w = turnOf(d);', '#endif',
  '}',
];
export const CLOUD_GLSL = [
  ...CLOUD_MATH, 'in vec4 vP0, vM0, vCloud; in vec3 vGainA;', '#ifndef LEAN', 'in vec4 vP2, vM2; in vec3 vGainB;', '#endif',
  'vec3 ringAt(sampler2D s, float off, vec3 d) { return texture(s, vec2(atan(d.x, d.z) * 0.15915494 + off, 1.0 - asin(clamp(d.y, 0.0, 1.0)) * 0.63661977)).rgb; } // 方位、仰角（0＝地平線）',
  'vec4 lay(sampler2D s, float off, vec4 p, vec4 m, vec2 cut) { vec3 c = ringAt(s, off, normalize(p.xyz)); float k = smoothstep(cut.x, mix(cut.x, cut.y, 0.7), dot(c, LUM) * p.w); return vec4(c * mix(m.rgb, vec3(m.w), k), k); } // w＝雲多厚',
  'vec4 pick(sampler2D s, float off, vec3 d, float k, vec4 p, vec4 m, vec3 sun, vec2 cut, vec3 back[7], vec4 lit) { vec4 c = vec4(0.0); if (k < 1.0) c += (1.0 - k) * lay(s, off, p, m, cut);',
  '  if (k > 0.0) { vec3 a = normalize(p.xyz); vec4 q, n; swap(vec3(a.x * 0.766 - a.z * 0.643, a.y, a.z * 0.766 + a.x * 0.643), behind(back, lit, d, sun), sun, back, lit, q, n); c += k * lay(s, off, q, n, cut); } return c; } // 往旁邊 40 度那裡：只有太陽旁邊那一塊要算，交界那一圈讀兩次',
  'vec3 relay(vec4 one, vec4 two, float m) { float key = 0.5 + 0.5 * (one.w - two.w); return mix(one.rgb, two.rgb, smoothstep(key - 0.5, key + 0.5, m * 2.0 - 0.5)); } // 薄的先換、厚的最後換',
  'vec3 clouds(sampler2D s, float off, vec3 d) { // 太陽那一小圈（17 度內）用照片原樣：雲飄近就淡進強光裡。只有這一圈多讀一次',
  '  if (vCloud.z >= 0.999) return ringAt(s, off, d); vec4 one = pick(s, off, d, vCloud.x, vP0, vM0, uRiseA.xyz, uCutA, uBackA, uLitA);',
  '#ifndef LEAN', '  if (uRideW.x > 0.0) one.rgb = relay(one, pick(s, off, d, vCloud.y, vP2, vM2, uRiseA.xyz, uCutA, uBackA, uLitA), vCloud.w);', '#endif',
  '  return vCloud.z > 0.0 ? mix(one.rgb, ringAt(s, off, d), vCloud.z) : one.rgb;',
  '}',
  '#ifndef LEAN',
  'vec4 pickB(sampler2D s, float off, vec3 d, vec3 a, vec4 here) { vec4 p, m; swap(a, here, uRiseB.xyz, uBackB, uLitB, p, m); return pick(s, off, d, hole(a, d, uRiseB.xyz), p, m, uRiseB.xyz, uCutB, uBackB, uLitB); }',
  'vec3 cloudsB(sampler2D s, float off, vec3 d) { // 同一套，逐點算',
  '  vec4 here = behind(uBackB, uLitB, d, uRiseB.xyz); vec4 one = pickB(s, off, d, from(d, uRide.xy, uTurn.xy), here); if (uRideW.x > 0.0) one.rgb = relay(one, pickB(s, off, d, from(d, uRide.zw, uTurn.zw), here), turnOf(d));',
  '  float near = 1.0 - uRideW.z * (1.0 - smoothstep(0.955, 0.995, dot(d, uRiseB.xyz))); return near > 0.0 ? mix(one.rgb, ringAt(s, off, d), near) : one.rgb;',
  '}', '#endif',
];
// 送給天空那支程式。slots：[照片名, 照片名]；off 不用管（照片轉到太陽的方位，太陽就在 sun 那一邊）；amount：開幾成（慢慢淡回照片原樣，位移不縮，雲才不會倒退；0＝只讀一次）
export function sendClouds(gl, at, ride, ms, slots, sun, amount) {
  const on = ride && amount > 0; gl.uniform4f(at.uRideW, on ? ride.mix : 0, on ? ride.churn : 0, on ? amount : 0, 0); if (!on) { gl.uniform4f(at.uRiseA, 0, 0, 0, 0); gl.uniform4f(at.uRiseB, 0, 0, 0, 0); return; }
  gl.uniform4f(at.uRide, ...ride.a, ...ride.b); gl.uniform4f(at.uTurn, ...ride.turn.flatMap(a => [Math.cos(a), Math.sin(a)])); gl.uniform4f(at.uChurn, ...wave(ms)); const flat = Math.hypot(sun[0], sun[2]) || 1;
  slots.forEach((kind, i) => { const p = CLOUD_PHOTOS[kind], k = 'AB'[i], e = (p?.up ?? 0) * Math.PI / 180, c = p?.up == null ? 0 : Math.cos(e) / flat; gl.uniform4f(at[`uRise${k}`], sun[0] * c, p?.up == null ? 0 : Math.sin(e), sun[2] * c, p ? 1 : 0); if (p) { gl.uniform2f(at[`uCut${k}`], ...p.cut); gl.uniform4f(at[`uLit${k}`], ...p.lit); gl.uniform3fv(at[`uBack${k}`], p.back); } });
}
// 海平線（使用者 12/26：「海面跟天空的交界處整個模糊掉、遠處的天空有點壞掉」）：地平線以下、地圖以外看到什麼。只有這一份，天空和每一種水都用它。
// 以前：照片只到地平線，再往下是照片最底一列往下拉（直條）或一整塊霧色；海只有地圖那麼大，盡頭是一條硬邊。
// 現在：海從地圖邊用同一張水面圖接著鋪到地平線，離邊越遠越淡成霧；沒有海的那幾邊是一層薄霧。霧色＝照片低處、鏡頭朝的那個方位（skyAir）。
// 原廠對照：客戶端與 roBrowser 圖外一律是清除色（Renderer/Effects/Sky.js:53-58），鏡頭不會平視遠方，沒有做法可照；水面圖、透明度、霧的起訖照用原廠的。
// 給別的水用：著色器接 FAR_GLSL，呼叫 g8lFar(顏色, 世界座標 xz, 視線深度)＝那裡該淡成什麼；每格送一次 farUniforms(gl, 名字 → 位置, fog)。圖裡的霧＝seaFog（原廠水面也吃這個），圖外和天空這邊同一條，接得上。
export const FAR = Object.freeze({ reach: 260, floor: [0.03, 0.09, 0.14], lower: 0.05, body: [0.13, 0.36, 0.45], haze: 0.65 }); // 離地圖邊幾格就完全是霧；lower：低空的霧矮一點，遠方的雲一路看得到海平線（海接手了下面那一段）；圖外的水底什麼顏色（透過水面看得到四成）；haze：沒海的圖，地平線那一帶往這一刻的地平線色（更亮的淡藍白）靠幾成；body：沒有下載原廠水面圖的地圖（自己的水），遠處的水什麼顏色
export const FAR_GLSL = [
  'uniform vec4 uFarFog, uFarMap; uniform vec3 uFarAir; // 原廠的霧（顏色、有沒有）；地圖長寬、霧的起訖；地平線的顏色',
  'float g8lOut(vec2 p) { return length(max(max(-p, p - uFarMap.xy), 0.0)); } // 離地圖邊幾格（圖裡＝0）',
  'float g8lCalm(vec2 p) { return smoothstep(0.0, 50.0, g8lOut(p)); } // 遠方的水多平：0＝照原來的水紋，1＝只剩顏色和一點亮帶；圖邊是 0，接得上',
  `vec3 g8lFar(vec3 c, vec2 p, float depth) { float k = min(g8lOut(p) / ${FAR.reach}.0, 1.0); c = mix(c, uFarAir * 0.72, 0.5 * g8lCalm(p)); c = mix(c, uFarFog.rgb, uFarFog.a * smoothstep(uFarMap.z, uFarMap.w, depth)); return mix(c, uFarAir, k * (2.0 - k)); } // 先映出天空的顏色（黃昏、雨、夜的海跟著天空走），再淡成霧`,
].join(NL);
let farMap = { width: 1e6, height: 1e6, sheet: () => null }, farAir = [0, 0, 0]; // 這張圖：長寬、水位（往下為正）、水在哪裡 mask（貼圖）、水面從哪到哪 box（x、z 最小，x、z 最大）、sheet(tick)＝這一格的水面圖
export const setFarMap = next => { farMap = next; };
// 天邊的顏色：地平線以下、遠到看不清楚的東西（圖外、地圖邊的地、海、房子、遠山腳）一律收成這一個，才不會露出輪廓（使用者 12/29：遠處兩根直條、白色平台、直角色塊）。
// 以前地圖邊另外有一個暗一點的顏色 near，海、陸、每段邊的高低一換就是一條直邊。地圖邊多半是海的圖就是霧色（海景已定案）；黃昏少靠地平線色一點（不然一整片橘），陰雨也是（天灰、天邊也要灰）
export function farHaze(rgb) {
  if (farMap.coast) return rgb; const l = tint(), k = FAR.haze * (1 - 0.7 * l.glow[0]) * (1 - 0.85 * l.cover) * (1 - (sky?.haze ?? sky?.one ?? 0)); return rgb.map((c, i) => c + (l.horizon[i] - c) * k);
}
export const farView = () => ({ land: farMap, haze: farAir, top: sky?.top ?? AIR.top, cave: caved() }); // 遠山（odin-ridge.mjs）：這一格天空剛用的地圖、天邊的霧色、霧爬多高
export const farTop = () => Math.max(farMap.coast ? 0 : 0.156, (sky?.top ?? AIR.top) - FAR.lower); // 天邊的霧爬多高（仰角正弦）
// 這一格畫不畫得到天邊（沉浸、空拍機、抬頭；odin-cinema-stage.mjs 每格說一次）。畫得到＝地平線下的東西該收成什麼顏色；null＝俯視，照原本的霧色。
// 城鎮空拍機沒有「空氣」（airOn），霧色是固定的淺灰，下雨時天是暗的：自己畫的海面鋪到地平線，那裡就是一條筆直的橫線（使用者 12/29 正式機艾爾貝塔）
let horizon = false, tour = null; // tour：看得到天邊時，這一格天邊的顏色、眼睛離水面多高（水面的霧用，seaFog）
export const setHorizon = (on, mv = null) => { horizon = on; tour = on && mv ? { rgb: skyAir(mv), high: Math.max(0, (farMap.level ?? 0) + mv[4] * mv[12] + mv[5] * mv[13] + mv[6] * mv[14]) } : null; };
export const skyline = mv => { if (!horizon || caved()) return null; const rgb = sky?.rgb ?? skyAir(mv); return farMap.mapped ? farHaze(rgb) : rgb; };
const NO_FAR = Object.freeze([0, 0, 0, 0]);
// 地面、房子的遠處照這個淡（odin-gfx-glsl.mjs SKY_AT）：[天邊的顏色, 霧爬多高]；最後一個數 0＝沒有這片天
export const farInto = mv => { const rgb = sky?.rgb ?? (horizon && mv ? skyAir(mv) : null); return rgb && farMap.mapped && !caved() ? [...farHaze(rgb), Math.max(0.001, farTop())] : NO_FAR; };
// 地圖的邊要不要淡進天邊：看得到天邊就要。以前只看 airOn，城鎮空拍機下雨時圖外海底是裸的深藍、最外圈黑地磚露成一條黑線（使用者 12/29）；霧的遠近不變
export const edged = fog => airOn || Boolean(horizon && !caved() && fog?.use && fog.exist);
export const farEdge = () => (farMap.mapped ? [farMap.width, farMap.height] : [0, 0]); // 地面照它在地圖邊淡進霧（odin-gfx-glsl.mjs EDGE_FADE）；0＝不淡（?sky=old）
export const farShore = () => farMap; // 換圖就換一份：shore 四個邊外是不是海、level 水位
// 水面吃的霧：顏色＝天邊，和旁邊的地一樣（farInto）；平視遠方時比地面早一點開始、早一點滿，遠處的海才會跟著天空走（黃昏、雨、夜），也看不出水紋一格一格；俯視照原廠
// 城鎮空拍機：陸地的霧照城鎮的（很遠才開始），水面照狩獵沉浸的遠近淡；不然還沒淡完就到地圖邊，圖外一條藍帶、邊上一條線
export const tourFog = fog => (airOn || !tour || !edged(fog) ? fog : { ...fog, use: true, exist: true, near: Math.min(fog.near, AIR.near + tour.high), far: Math.min(fog.far, AIR.far + tour.high) });
export function seaFog(fog) {
  if (!fog?.use || !fog.exist || !(airOn || (tour && edged(fog)))) return fog; const rgb = airOn ? sky?.rgb : tour.rgb, { near, far } = tourFog(fog);
  return { ...fog, use: true, exist: true, color: rgb && farMap.mapped && !caved() ? farHaze(rgb) : fog.color, near: Math.max(4, near - 28), far: Math.max(60, far - 75) };
}
export function farUniforms(gl, loc, ground) {
  const fog = seaFog(ground);
  gl.uniform4f(loc('uFarFog'), fog.color[0], fog.color[1], fog.color[2], fog.use && fog.exist ? 1 : 0);
  gl.uniform4f(loc('uFarMap'), farMap.width, farMap.height, fog.near, fog.far); gl.uniform3f(loc('uFarAir'), ...farAir);
}
export function skyChoice(search = globalThis.location?.search ?? '', store = null) { // ?sky=old 退回以前的樣子、?sky=new 回來，記在這支裝置上（同 odin-sea.mjs seaChoice）
  let q = null; const ok = v => v === 'old' || v === 'new';
  try { q = new URLSearchParams(search).get('sky'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (ok(q)) store.setItem('g8l-sky', q); else q = store.getItem('g8l-sky'); } catch { /* 存不了：只照網址 */ }
  return ok(q) ? q : 'new';
}
// 水在哪裡：整張圖縮成 size×size，一格＝那一小塊有幾成是水。取樣夾在邊上：圖外的點拿到離它最近的那一段邊，有水就往外鋪海。mesh：原廠水面，每片 2×2 格、6 點、每點 5 個數（x、水位、z、貼圖）
export function waterMask(mesh, count, width, height, size = 64) {
  const W = width / 2, H = height / 2, wet = new Uint8Array(W * H), out = new Uint8Array(size * size);
  for (let v = 0; v < count; v += 6) wet[mesh[v * 5 + 2] / 2 * W + mesh[v * 5] / 2] = 1;
  const edge = (at, n, m) => { for (let i = 0; i < n; i++) for (const s of [d => d, d => m - 1 - d]) { let d = 0; while (d < 8 && !wet[at(i, s(d))]) d++; if (d < 8) while (d--) wet[at(i, s(d))] = 1; } }; // 每張圖最外圈一兩片沒有水（原廠沒鋪），從裡面補到邊
  edge((i, d) => i * W + d, H, W); edge((i, d) => d * W + i, W, H);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x0 = Math.floor(i * W / size), x1 = Math.max(x0 + 1, Math.floor((i + 1) * W / size)), z0 = Math.floor(j * H / size), z1 = Math.max(z0 + 1, Math.floor((j + 1) * H / size)); let n = 0;
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) n += wet[z * W + x];
    out[j * size + i] = 255 * n / ((x1 - x0) * (z1 - z0));
  }
  return out;
}
// 邊界繞一圈（使用者 12/29：遠處霧裡兩根直條、直角色塊）：海和陸地的天邊不同色，照方位一刀切就是直的硬邊。
// 兩段海中間 8 格（八分之一個邊）以內的小島補成海（島後面還是海），再往兩邊各抹 4 格，慢慢過渡
export function softShore(wet, size = 64) {
  const n = size - 1, at = k => { const s = Math.floor(k / n), i = k % n; return s === 0 ? i : s === 1 ? i * size + n : s === 2 ? n * size + n - i : (n - i) * size; }, cells = Array.from({ length: 4 * n }, (_, k) => at(k)), all = cells.length, v = cells.map(c => wet[c]), sea = k => wet[cells[(k + all) % all]] > 100;
  for (let k = 0; k < all; k++) if (sea(k) && !sea(k + 1)) { let j = 1; while (j <= 9 && !sea(k + j)) j++; if (j <= 9) for (let i = 1; i < j; i++) v[(k + i) % all] = 255; }
  return cells.map((c, k) => { let sum = 0; for (let i = -4; i <= 4; i++) sum += v[(k + i + all) % all]; return [c, Math.round(sum / 9)]; });
}
// 給著色器的小圖：有沒有水（一格兩個數，第二個空著；遠山 odin-ridge.mjs 讀同一張）；shore：四個邊各 16 段（左、右、下、上）那段邊外幾成是海，給地面用
export function borderMap(wet, size = 64) {
  const out = new Uint8Array(size * size * 2), n = size - 1, q = size / 16, ring = softShore(wet, size); for (let k = 0; k < size * size; k++) out[k * 2] = wet[k];
  for (const [k, v] of ring) out[k * 2] = v;
  const side = at => Array.from({ length: 16 }, (_, i) => { let sum = 0; for (let j = 0; j < q; j++) sum += out[at(i * q + j) * 2]; return sum / q / 255; });
  return { edge: out, shore: Float32Array.from([k => k * size, k => k * size + n, k => k, k => n * size + k].flatMap(side)), coast: ring.filter(([k]) => wet[k] > 100).length > 0.3 * ring.length };
}
const VERTEX = [ // one string per line (joined by NL)
  '#version 300 es',
  'in vec2 aPos;',
  'out vec2 vNdc;',
  'uniform vec2 uBand; // 這一筆從畫面的哪一列畫到哪一列（-1 最下、1 最上；都是 0＝整個畫面）',
  'void main() { vNdc = uBand.x < uBand.y ? vec2(aPos.x, mix(uBand.x, uBand.y, 0.5 * aPos.y + 0.5)) : aPos; gl_Position = vec4(vNdc, 1.0, 1.0); }',
].join(NL);
const DYE = ['0.1', '0.5', '0.35', '0.8']; // 上下漸層（仰角正弦）：地平線那一色 → 中段從哪到哪；中段 → 頂端從哪到哪（兩段疊一點，看不到分界）
const GRID = [16, 32]; // 天空那支程式的網格（橫、直幾格）：一格約 2 度，位移和天色換算在格子裡拉直線看不出來
const SKY_VS = ['#version 300 es', 'precision highp float; precision highp int;', 'in vec2 aPos; out vec2 vNdc; uniform vec2 uBand; uniform vec4 uRay; uniform mat3 uToWorld; uniform vec3 uGainA, uGainB;', ...CLOUD_MATH, ...CLOUD_VS,
  'void main() { vNdc = uBand.x < uBand.y ? vec2(aPos.x, mix(uBand.x, uBand.y, 0.5 * aPos.y + 0.5)) : aPos; gl_Position = vec4(vNdc, 1.0, 1.0);',
  '  vP0 = vM0 = vec4(0.0); vCloud = vec4(0.0);',
  '#ifndef LEAN', '  vP2 = vM2 = vec4(0.0);', '#endif',
  '  vec3 dye = vec3(1.0); if (uRiseA.w > 0.5 || uDye[1].w > 0.5) { vec3 d = normalize(uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0)); d.y = max(-d.y, 0.0);',
  `    if (uDye[1].w > 0.5) dye += mix(uDye[0].rgb * smoothstep(${DYE[0]}, ${DYE[1]}, d.y), uDye[1].rgb, smoothstep(${DYE[2]}, ${DYE[3]}, d.y)); if (uRiseA.w > 0.5) cloudAt(d); }`,
  '  vGainA = uGainA * dye;', '#ifndef LEAN', '  vGainB = uGainB * dye;', '#endif', '}',
].join(NL);
const SEA = [
  // 地平線以下、地圖蓋不到的地方：視線打到水平面的那一點 p，有水就是海（原廠同一張水面圖，疊在同樣深的水底上），再照遠近淡成霧
  // 圖裡的水面自己會蓋上來（半透明），那裡只畫水底，不然疊兩層水、圖邊一條深色帶。哪裡蓋得到＝視線離開水面範圍的那一刻已經在水面下（水面的起伏照 Water.vs，兩格一個頂點、中間拉直線）
  'float swell(vec2 v) { return sin(radians(uFarWave.z + 0.5 * uFarWave.y * (v.x + v.y + 1.0))) * uFarWave.x; }',
  'bool under(vec3 d) {',
  '  vec2 a = (uFarBox.xy - uFar.xy) / d.xz, b = (uFarBox.zw - uFar.xy) / d.xz, hi = max(a, b), lo = min(a, b); float o = min(hi.x, hi.y); if (o <= max(max(lo.x, lo.y), 0.0) || o * d.y < uFar.z - abs(uFarWave.x)) return false; // 比最高的浪還高：不必算浪',
  '  vec2 q = uFar.xy + d.xz * o, s = hi.x < hi.y ? vec2(0.0, 2.0) : vec2(2.0, 0.0), v = floor(q * 0.5 + 0.001) * 2.0; if (s.x > 0.0) v.y = q.y; else v.x = q.x;',
  '  return o * d.y > uFar.z + mix(swell(v), swell(v + s), clamp(dot(q - v, s) * 0.25, 0.0, 1.0));',
  '}',
  'vec3 bottom(float depth) { return mix(uFarFloor, uFarAir, uFarSea.w * smoothstep(12.0, 60.0, depth)); } // 沉浸時圖裡外圈的水底也這樣淡進霧（odin-gfx-glsl.mjs AIR_EDGE）',
  'bool inside(vec3 d) { vec2 m = max((uFarBox.xy - uFar.xy) / d.xz, (uFarBox.zw - uFar.xy) / d.xz); return uFarSea.w * uFarSea.z > 0.0 && all(lessThan(uFarBox.xy, uFar.xy)) && all(lessThan(uFar.xy, uFarBox.zw)) && min(m.x, m.y) * d.y > uFar.z + abs(uFarWave.x); } // 沉浸、站在水面範圍裡：視線到水面範圍的邊（常比地圖邊早幾格）時已經比最深的浪低＝看到的是圖裡，水面會蓋上來，只給水底的顏色，什麼圖都不必查（往下看時幾乎每一點都是）',
  'vec3 bed(float depth) { return mix(bottom(depth), uFarFog.rgb, uFarFog.a * smoothstep(uFarMap.z, uFarMap.w, depth)); }',
  'vec3 sea(vec3 d, vec2 p, float depth, vec4 g) {',
  '  vec3 c = bottom(depth);',
  '  if (!under(d)) { float calm = g8lCalm(p); vec2 q = p + calm * 5.0 * sin(p.yx * 0.13 + p * 0.05); // 越遠越平：讀越小張的縮圖，只查一次圖；水紋帶一點歪，看不出一格一格',
  '    vec3 w = uFarSea.z > 1.5 ? uFarBody : textureGrad(uFarSheet, fract(q * uFarSea.x), g.xy * (1.0 + 20.0 * calm), g.zw * (1.0 + 20.0 * calm)).rgb; c = mix(c, w, uFarSea.y); }',
  '  return g8lFar(c, p, depth);',
  '}',
  // 視線離開地圖的那一點（o：沿 d.xz 走幾倍），那裡是水邊就接海，不是就接陸地的天邊；s：圖裡的點看它自己
  'float leave(vec3 d) { vec2 m = max(-uFar.xy / d.xz, (uFarMap.xy - uFar.xy) / d.xz); return max(min(m.x, m.y), 0.01); }',
  'float border(vec3 d, float s) { return smoothstep(0.1, 0.6, textureLod(uFarWet, (uFar.xy + d.xz * s) / uFarMap.xy, 0.0).r); } // 那一點有沒有水（borderMap）',
];
// 沒有海的那幾邊：照片照原來的比例一路到地平線（不拉長，雲底才不會拖出直絲），低空淡成 uFarAir，地平線以下整片是它；地圖邊的地面也淡成它，所以看不到外框
const LAND = [
  'vec3 land(vec3 d, float h, float top) { return h > 0.0 ? mix(uFarAir, sky(d, h, 0.0), smoothstep(0.0, top, h)) : uFarAir; }',
];
const FRAGMENT = [ // one string per line (joined by NL)
  '#version 300 es',
  'precision highp float; precision highp int;',
  'in vec2 vNdc;',
  'out vec4 color;',
  'uniform vec4 uRay;      // eye ray = (ndc.x * x + z, ndc.y * y + w, -1)',
  "uniform mat3 uToWorld;  // eye to world: the transpose of the model-view's rotation",
  "uniform vec3 uHaze;     // the land's haze (the map's fog colour)",
  'uniform vec3 uSun;      // G8L-211 天氣補齊: toward the sun (world, up is -y); setSkyLook',
  'uniform vec3 uZenith; uniform vec3 uHorizon; // sky colours of this moment (time of day, overcast)',
  'uniform vec4 uLook;     // (cloud cover 0..1, night 0..1, sun visible 0..1, cloud brightness)',
  'uniform vec3 uGlow;     // dusk glow colour near the sun',
  'uniform vec4 uAir;      // the air the far land fades into (rgb): the sky takes it from the horizon up to this height (a: the sine; 0 = no air) and below the horizon',
  'uniform sampler2D uPhotoA; uniform sampler2D uPhotoB; // 照片天空: the two panoramas (wrap S repeat: the 0/1 edge of u is one seamless ring)',
  'uniform vec4 uMix;      // (weight of A, weight of B, u offset of A, u offset of B); 1 - A - B: the gradient',
  'uniform vec3 uGainA; uniform vec3 uGainB; // each photo darkened for the night (a nebula: its brightness)',
  'uniform vec4 uNebA; uniform vec4 uNebB; // 星雲 (cave-nebula): (1 = this slot is a nebula, centre x, centre y, half size) on the stereographic plane; 0 = a panorama photo',
  'uniform float uDeep;    // a cave seen from above (0..1): the picture\'s middle moves straight under the camera (0 = the turned part below)',
  'uniform float uBelow;   // a cave: under the horizon the same nebula sky again at this brightness (turned and zoomed: no mirror, no seam); 0 = the haze',
  'uniform vec4 uFar, uFarSea, uFarBox; uniform vec3 uFarFloor, uFarWave, uFarBody; uniform sampler2D uFarSheet, uFarWet; // 圖外：眼睛（x、z、離水面多高）、開關；水面圖一格幾分之一、不透明度、有沒有水面圖（1 有、2 沒有就用單色 uFarBody）、水底要不要淡進霧；圖裡的水面從哪到哪；水底的顏色；水面的起伏',
  FAR_GLSL,
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hash(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 65536); return float(hu(q.x * 1597334677U ^ q.y * 3812015801U) >> 8) / 16777216.0; }',
  // a nebula is not a panorama: the upper hemisphere is laid on a plane by the stereographic projection (conformal: shapes are not stretched; 0 at the zenith,',
  // 1 on the horizon), the picture is a disc on it, faded out into the deep-space gradient and its stars before the horizon (one picture, nothing repeats).',
  ...CLOUD_GLSL,
  'vec3 tap(sampler2D s, vec4 neb, float off, vec3 d, float h, float lo, vec3 base, vec3 gain) {',
  '  if (neb.x < 0.5) return texture(s, vec2(atan(d.x, d.z) * 0.15915494 + off, 1.0 - asin(h) * 0.63661977)).rgb * gain; // azimuth, elevation (0 at the horizon)',
  '  float a = off * 6.2831853; vec2 p = mat2(cos(a), sin(a), -sin(a), cos(a)) * d.xz / (1.0 + h);',
  '  vec2 q = (p * mix(1.0, 0.62, lo) + lo * mix(vec2(0.17, -0.12), neb.yz, uDeep) - neb.yz) / neb.w * 0.5; // under the horizon (lo 1): another part of the picture',
  '  float edge = (1.0 - smoothstep(0.42, 0.5, length(q))) * (1.0 - smoothstep(0.72, 1.0, length(p)));',
  '  return base + texture(s, q + 0.5).rgb * edge * gain;',
  '}',
  // FPS-4 c（12/23 不白算）：權重 0 的那張照片不讀不算（平常只有一張，以前兩張都讀）；照片蓋滿時看不到的漸層、太陽、月亮、星星也不算（星雲疊在漸層上，要算）。乘 0 的項不加，畫面一樣。
  'vec3 sky(vec3 d, float h, float lo) { // h >= 0',
  '  float k = mix(1.0, uBelow, lo), left = 1.0 - uMix.x - uMix.y; vec3 base = vec3(0.0);',
  '  if (left > 0.0 || uNebA.x + uNebB.x > 0.5) {',
  '  base = mix(uZenith, uHorizon, pow(1.0 - h, 3.2));',
  '  vec3 sunDir = normalize(uSun);',
  '  float sun = max(dot(d, sunDir), 0.0), moon = max(dot(d, -sunDir), 0.0);',
  '  base += uGlow * pow(sun, 4.0) * (1.0 - uLook.x * 0.7); // dusk glow around the sun',
  '  base += vec3(1.0, 0.92, 0.74) * (pow(sun, 90.0) * 0.7 + pow(sun, 7.0) * 0.16) * uLook.z * (1.0 - uLook.x * 0.85);',
  '  vec3 sd = d / max(h, 0.05); vec2 cell = floor(sd.xz * 90.0); float star = step(0.9965, hash(cell)) * (1.0 - smoothstep(0.0, 0.35, length(fract(sd.xz * 90.0) - 0.5)));',
  '  base += vec3(0.9, 0.93, 1.0) * star * uLook.y * (1.0 - uLook.x) * smoothstep(0.05, 0.3, h); // stars on a clear night',
  '  base += vec3(0.86, 0.9, 1.0) * (smoothstep(0.9993, 0.9996, moon) * 0.9 + pow(moon, 60.0) * 0.12) * uLook.y * (1.0 - uLook.x * 0.8); // the moon: opposite the sun (odin-gfx.mjs sunL at night)',
  '  }',
  '  vec3 c = base * left;',
  '  if (uMix.x > 0.0) c += (uRiseA.w > 0.5 ? clouds(uPhotoA, uMix.z, vec3(d.x, h, d.z)) * vGainA * k : tap(uPhotoA, uNebA, uMix.z, d, h, lo, base, vGainA * k)) * uMix.x;',
  '#ifndef LEAN',
  '  if (uMix.y > 0.0) c += (uRiseB.w > 0.5 ? cloudsB(uPhotoB, uMix.w, vec3(d.x, h, d.z)) * vGainB * k : tap(uPhotoB, uNebB, uMix.w, d, h, lo, base, vGainB * k)) * uMix.y;', '#endif',
  '  return c;',
  '}',
  ...SEA, ...LAND,
  'void main() {',
  '  vec3 e = vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0), d = normalize(uToWorld * e);',
  '  float h = -d.y; // how far above the horizon the ray points (1: straight up)',
  '  float t = uFar.z / max(-h, 1e-4); vec2 p = uFar.xy + d.xz * t; vec4 g = vec4(dFdx(p), dFdy(p)) * uFarSea.x;',
  '  if (uFar.w > 0.0) { float top = uAir.a; if (h < top) { float o = leave(d); if (h < 0.0 && inside(d)) { color = vec4(bed(t / length(e)), 1.0); return; } float wet = border(d, h < 0.0 ? min(t, o) : o); vec3 c = wet < 1.0 ? land(d, h, top) : uFarAir;',
  '    if (wet > 0.0) c = mix(c, h < 0.0 ? sea(d, p, t / length(e), g) : mix(uAir.rgb, sky(d, h, 0.0), smoothstep(0.0, uAir.a, h)), wet); color = vec4(c, 1.0); return; } }',
  '  if (h >= 0.0) { vec3 s = sky(d, min(h, 1.0), 0.0); color = vec4(uAir.a > 0.0 ? mix(uAir.rgb, s, smoothstep(0.0, uAir.a, h)) : s, 1.0); return; }',
  '  if (uBelow > 0.0) { vec2 r = mat2(-0.737, 0.675, -0.675, -0.737) * d.xz; color = vec4(sky(normalize(vec3(r.x, -d.y, r.y)), min(-h, 1.0), 1.0), 1.0); return; } // a cave: the sky below, turned 137.5°',
  '  if (uAir.a > 0.0) { color = vec4(uAir.rgb, 1.0); return; } // past the map: the same air the far ground ends in',
  '  vec3 f = normalize(vec3(d.x, 0.0, d.z) + vec3(0.0, 0.0, 1e-6)); // the same azimuth on the horizon: the land starts from the sky colour there',
  '  color = vec4(mix(sky(f, 0.0, 0.0), uHaze * (1.0 - 0.7 * uLook.y), (1.0 - smoothstep(-0.22, 0.0, h))), 1.0); // the haze darkens at night',
  '}',
];
// 往下看、地平線不在畫面裡時換這一支（beyond 說的）：沒有照片、沒有地平線那一段，畫出來和上面同一個顏色，所以換的那一格看不出來
const HEAD = FRAGMENT.slice(0, FRAGMENT.indexOf(FAR_GLSL) + 1);
const LOW = [...HEAD, ...SEA,
  'void main() {',
  '  vec3 e = vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0), d = uToWorld * e; float t = uFar.z / max(d.y, 1e-4), o = leave(d); vec2 p = uFar.xy + d.xz * t; vec4 g = vec4(dFdx(p), dFdy(p)) * uFarSea.x;',
  '  if (inside(d)) { color = vec4(bed(t), 1.0); return; } float wet = border(d, min(t, o));',
  '  color = vec4(wet > 0.0 ? mix(uFarAir, sea(d, p, t, g), wet) : uFarAir, 1.0);',
  '}',
].join(NL);
const OUT = LOW.replace('if (!under(d)) {', '{'); // 整列都在水面範圍外：不算水面盡頭的浪
// 畫面下面整片都在圖裡的水面上（wade 說到哪一列）：只剩水底的顏色。另外一支是因為顯示卡跑長的程式整支都慢，不管那一點用不用得到
const BED = [...HEAD, 'vec3 bottom(float', 'vec3 bed(float'].map(l => (l.startsWith('vec3 b') ? SEA.find(s => s.startsWith(l)) : l)).concat([
  'void main() { float t = uFar.z / max((uToWorld * vec3(vNdc.x * uRay.x + uRay.z, vNdc.y * uRay.y + uRay.w, -1.0)).y, 1e-4); color = vec4(bed(t), 1.0); }',
]).join(NL);
export const SKY_SHADERS = Object.freeze({ vertex: SKY_VS, fragment: FRAGMENT.join(NL) }); // G8L-211 天氣補齊 R2: the tests compile and draw them in a real WebGL2
export const DEFAULT_HAZE = Object.freeze([0.62, 0.74, 0.80]); // a map with no fog row: a pale day haze
// G8L-211 天氣補齊：這一刻的天空（odin-gfx.mjs 每秒依台北時刻與天氣算一次，odin-gfx-weather.mjs skyLook）。沒有畫面增強時＝原本的晴天。
export const DEFAULT_LOOK = Object.freeze({ sun: Object.freeze([0.55, -0.42, 0.62]), zenith: Object.freeze([0.17, 0.43, 0.86]), horizon: Object.freeze([0.74, 0.87, 0.98]), cover: 0, night: 0, sunVisible: 1, cloud: 1, glow: Object.freeze([0, 0, 0]) });
let look = DEFAULT_LOOK;
let turn = null, lookMap; // turn：這張圖正從洞穴天空換到戶外（或換回去）：{ from 舊的樣子, k 換了幾成, at 從哪一刻開始換, band 舊天空的照片, idle 幾秒沒畫 }；平常 null
export const TURN = Object.freeze({ secs: 8, wait: 15 }); // 換幾秒；新照片還沒到最多等幾秒（舊的先留著）
export function setSkyLook(next, map) { // map：同一張圖裡換才慢慢來；換圖照舊直接換
  const to = next ?? DEFAULT_LOOK, same = map !== undefined && map === lookMap;
  if (turn && (!same || ++turn.idle > 2)) turn = null; // 沒在畫天空（俯視）：不必等它
  if (same && (to.cave === true) !== (look.cave === true)) turn = { from: look, k: 0, asked: null, at: null, band, idle: 0 };
  lookMap = map; look = to;
}
const blend3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), caved = () => look.cave === true && !turn; // caved：整片都是洞穴的天空
const tint = () => (turn ? { horizon: blend3(turn.from.horizon, look.horizon, turn.k), glow: blend3(turn.from.glow, look.glow, turn.k), cover: turn.from.cover + (look.cover - turn.from.cover) * turn.k } : look);
export const skyLook = () => look, skyTurned = () => (turn ? turn.k : 1); // skyTurned：洞穴天空和戶外天空正在互換，換了幾成

// 照片天空：五張 Poly Haven（CC0）puresky 全景的上半，4096×1024（2048×512：效能模式或顯示卡收不下 4096）。sun＝照片裡太陽（夜：月亮）的水平位置
// （u，模糊後最亮處，ref 量測），畫的時候把它轉到 uSun 的方位。登記照 gfx-bake（odin-gfx-glsl.mjs bakeImageUrl）：檔案不進 Git、放部署機
// public/ro/client/sky/，網址帶 sha256 前 12 碼。rim＝地平線以上 3～12° 的顏色（12/26 前量 0～8°，晴天那張最底一段是灰紫的霾，整片遠景跟著發灰），繞一圈 16 格（u 從 0 起，每格 rrggbb；從 4096 版量的平均）：給下面的 skyAir。
export const SKY_ROOT = '/ro/client/sky/';
const photo = (file, sun, rim, big, small) => Object.freeze({ file, sun, rim: Array.from({ length: 16 }, (_, i) => [0, 2, 4].map(k => parseInt(rim.slice(i * 6 + k, i * 6 + k + 2), 16) / 255)), big: Object.freeze(big), small: Object.freeze(small) });
export const SKY_PHOTOS = Object.freeze({
  clear: photo('kloofendal_48d_partly_cloudy-r2', 0.595, '7b88a2818ca49295a59c9da98792a98290ab97a4b99eafc7b1bfd4bdc9dbbac3d1a8b4c89aa5b98d98ad9398a7868da0', { sha256: '37f87976ad4719e1a96d305884a6d18f2c20273c0ba1fa1a7446e13f42f6f5e5', bytes: 227026 }, { sha256: 'f31a46014d4b11e126211623e9d5dad239b73abeade55fffdd6ac0e54be7a0a0', bytes: 120530 }),
  cloudy: photo('sunflowers-r2', 0.603, 'a1a9a6a5aca89fa9a79fa6a1a0a7a4a1a9a6a7aca7b5b8b0c3c6bccbcbbebdbfb5b6b8afaeb4af9ca9a995a7aa9da9a7', { sha256: '590e6185cec5837ca19b4da1f139a820bab80cfa1c809a2574a3880fe05a6abc', bytes: 246222 }, { sha256: '5189d251ca4c0e2bdc83b98952037013bf7ff822850f5ac77b1f5f3274749a24', bytes: 133486 }),
  overcast: photo('overcast_soil-r2', 0.468, '6567697f7e7c95928e7c7b78938f89948f89958f8787837d7373717b7a787e7e7d6b6c6d747575696b6c7274766e7073', { sha256: '777a43581207df121b4aff598128457b1bdebe22588758c53afe77046d2919b5', bytes: 174286 }, { sha256: '026ee83704b9bd1358d73a24ca7955fa5cfc5b0a68a93cdb4dcca2a418ebc750', bytes: 61622 }),
  dusk: photo('belfast_sunset-r2', 0.65, '7d798c6c687a645f705f5c6d5d59695d5a6a6c6672887d84b19e9cebcfc1fcf3e4f3e5d9ded0cbc3b4b7a79aa68e8697', { sha256: '77060ca6dcd953afa6979090242dfa3f6bdbb5b1b76ca2f0f4a5c062e37567ee', bytes: 188892 }, { sha256: '721e2094e9fbc6c3ca83477e90d6b3a78b54d06b4a0215d9f5eaf30003a08820', bytes: 63738 }),
  night: photo('qwantani_moonrise-r2', 0.598, '80a1bb82a3bc7a9fba7497b37293ad7593aa7f9cae91adbca8c1cccfd9d8acc4cf91afc07b9cb16d8fa9698fad7499b6', { sha256: '8a593d3c9865b51baed8c497381018363f3d4db24e5e7a11d0bbe0cfe2fdf1f8', bytes: 182456 }, { sha256: '93bf99ba50c15b37ce86baa48828de715d59c4e197ab938214218bccb4d1f0ca', bytes: 93446 }),
});
// 星雲（cave-nebula）：NASA／ESA／CSA 公開影像（署名：index.html 系統設定頁最下方 #skyCredits），方形裁切、飽和 0.9＋gamma 1.15 已烘進檔（nebula-compare 示意圖 mock.py），
// gain＝畫的時候的亮度（示意圖 0.55～0.62：不要太亮，角色與傷害數字永遠最顯眼）；place＝立體投影平面上的 [中心 x, 中心 y, 半徑]（整片天 [0, 0, 0.86]；
// lion＝天上一顆發光的大眼睛，不鋪滿天）。和照片同一套下載、上傳、交叉淡入；檔案同樣不進 Git、放 public/ro/client/sky/。
const nebula = (file, gain, place, big, small) => Object.freeze({ file, gain, nebula: true, place: Object.freeze(place), big: Object.freeze(big), small: Object.freeze(small) });
const WHOLE = [0, 0, 0.86];
export const NEBULAE = Object.freeze({
  trifid: nebula('nebula-trifid', 0.62, WHOLE, { sha256: 'f855ab95b150190945f9b9d2bd8f33f221a773edaa96c3c6c9b16b7486894a8c', bytes: 101122, px: 2048 }, { sha256: 'f2a06663045dd571db1682b15b52f2ed75551e8ec18f6a53aeefc938b9bfba55', bytes: 41538, px: 1024 }),
  cathead: nebula('nebula-cathead', 0.62, WHOLE, { sha256: 'fdf84e77f53b3343d0c699f8df40f4f4fcdacd11e9b016acc5641015e141522b', bytes: 116830, px: 1792 }, { sha256: '91bbd84d456de8d1ecb7b627e1b9baee6a3663fa0e013a150a493ba8982ad8b0', bytes: 56544, px: 896 }),
  cliffs: nebula('nebula-cliffs', 0.55, WHOLE, { sha256: '71bed4b9ae2af5bd0d5629d53a67d1d22484cb5e9220489944606d2667bb20fc', bytes: 113612, px: 1536 }, { sha256: 'e0091f0feaed6e42cadebbf129a7422a8c3123b17cf0268331b3b503eaaf5e2e', bytes: 58436, px: 768 }),
  tarantula: nebula('nebula-tarantula', 0.5, WHOLE, { sha256: '4c4515209573dd70e4d1ede6ddf6533acb130ea39069d6a12794d1457f7f5222', bytes: 115512, px: 1536 }, { sha256: '6953c17b484599fb2c3ef590a0a687e49853f55be5bd2f1bf068d616bd931a33', bytes: 57304, px: 768 }),
  pillars: nebula('nebula-pillars', 0.58, WHOLE, { sha256: 'f5fb8578b26fc54583ea6bb0e99a62b91b7038cdbf095e8cbd4e5290ae0a0421', bytes: 117848, px: 1024 }, { sha256: '0d947cbd58ccb981a844c2c54fd6826340969b15683d61daace72c2dd1d787b4', bytes: 50414, px: 512 }),
  yso: nebula('nebula-yso', 0.58, WHOLE, { sha256: '68ee7c07df578b07ef87f1cf647f5c7b9cb74d66d687df882dca951796751501', bytes: 115238, px: 2048 }, { sha256: '670c7d379436c1ade8593ec80a73b127db69df021ea0578afb27a3354004d358', bytes: 54486, px: 1024 }),
  lion: nebula('nebula-lion', 0.7, [0, 0.5, 0.2], { sha256: 'f4ac0b3209cf5326e2c9ceee7543517cb2ec7ca3a54af9bc31ea9446d05b0a8c', bytes: 53644, px: 1024 }, { sha256: 'd683dbba5dca9ae20dfa1f585049bacaea5cc156a0cbf5f8d8b5c766c68db2d5', bytes: 20174, px: 512 }),
});
const entryOf = kind => SKY_PHOTOS[kind] ?? NEBULAE[kind]; // kind 只來自 photoOf（已擋原型鍵）
export const skyPhotoUrl = (kind, small) => { const p = entryOf(kind), f = small ? p.small : p.big; return `${SKY_ROOT}${p.file}${small ? '' : p.nebula ? '-hd' : '-4k'}.webp?v=${f.sha256.slice(0, 12)}`; };
// fade：換照片幾秒混完；first：第一張（還沒有照片可換）幾秒浮出來——玩家抬頭看天只看幾秒，不能等六秒雲才出來；drift／period：雲飄＝整張照片左右慢慢擺（u 的振幅、秒；只擺不轉，太陽留在 uSun 附近）；night：夜景照片壓暗（ref/skymock.py）；
// retry：下載失敗多久後再試（毫秒）；rest：多久沒入鏡就把照片還給顯示卡；units：用的貼圖單元（Legacy 用 0～、畫面增強 8～13）；strips：上傳切幾條、一幀一條（4096×1024 一次上傳
// 在桌機就要 63～121 ms，切 8 條每條 2 MB；單次 ≤50 ms，12/09 零卡頓規定）。
export const NEBULA_BELOW = 0.5; // 洞穴往下看（中間與牆外的黑洞）：星雲約天空的一半亮；離場俯瞰時隨高度亮到和天空一樣（deep）
export const PHOTO = Object.freeze({ fade: 6, first: 1.2, drift: 0.01, period: 1200, night: Object.freeze([0.24, 0.3, 0.42]), retry: 60000, rest: 60000, units: Object.freeze([14, 15]), strips: 8 });
// 這一刻要哪張（只看 setSkyLook 給的 look，不另立天氣來源）：陰雨＞黃昏（glow 是黃昏強度，odin-gfx-weather.mjs skyLookOf；比夜深強時）＞夜＞多雲＞晴。
// 星雲（cave-nebula）：洞穴一律是它的星雲；野外只有晴或少雲（cover < 0.33，同晴／多雲的分界）的夜裡換成今晚那張，多雲、陰雨照舊是雲。
export function photoOf(l) {
  const cover = Number(l?.cover) || 0, night = Number(l?.night) || 0, dusk = Number(l?.glow?.[0]) || 0, neb = Object.hasOwn(NEBULAE, l?.nebula ?? '') ? l.nebula : null;
  if (l?.cave === true && neb) return neb;
  if (cover >= 0.67) return 'overcast';
  if (dusk >= 0.3 && dusk >= night) return 'dusk'; // 日落前後：天邊的紅還比夜深的時候
  if (night >= 0.5) return neb && cover < 0.33 ? neb : 'night';
  return cover >= 0.33 ? 'cloudy' : 'clear';
}
// 照片越晚越暗（night 0～1，skyLookOf；夜景照片在夜深＝PHOTO.night，雨夜的陰天照片也是）；星雲隨夜深從 0 亮到自己的 gain（night 0.4→0.9：黃昏→夜→清晨平滑，洞穴 night＝1）
const PLAIN = [0, 0, 0, 0, 0, 0, 0, 0], dyeOf = w => (w?.length === 10 ? [...[3, 4, 5].map(i => w[i] / w[i - 3] - 1), w[9], ...[6, 7, 8].map(i => w[i] / w[i - 6] - 1), 1] : PLAIN);
const gainOf = (l, kind, at = 0) => { const e = entryOf(kind), n = Number(l.night) || 0; if (!e.nebula) return PHOTO.night.map((g, i) => (1 + (g - 1) * n) * (l.wash ? l.wash[at + i] ?? l.wash[i] : 1)); /* wash：這一刻整片天染什麼色（氣象事件；平常沒有）；後面再接 7 個數＝中段、頂端的顏色、沒有雲的天暗多少（dyeOf），前三個就是地平線那一色。at 3＝中段那一色 */ const g = e.gain * Math.min(1, Math.max(0, (n - 0.4) / 0.5)); return [g, g, g]; };
// 空氣（camera-polish 2；使用者 12/22 參考片的遠景）：遠處的地淡成「鏡頭朝的那個方位」天空的地平線色——黃昏向陽與背陽差三倍亮，用整圈平均會接不上。
// band：這一刻在畫的照片（draw 記下）；沒有照片、星雲＝漸層的地平線色。mv：Legacy 的 modelView（視線＝第三列反向）。回傳 [r, g, b]。
let band = [], sky = null;
// 畫面上看得到的太陽在哪裡：照片的太陽高度是拍照那一刻的（SUN_UP，度，量法同 sun），不是遊戲時刻的 → 玻璃的光暈對準它（odin-glass.mjs glassParams seen）。
// up 高度（沒有照片＝漸層畫的太陽在真的位置：null）、turn 比真的方位多轉幾度（雲飄）、k 換照片時舊的退、新的進（中途 0，光暈不會跳過去）
const SUN_UP = Object.freeze({ clear: 48.5, cloudy: 43.4, dusk: 6.9 });
let seenSun = { up: null, turn: 0, k: 1 };
export const photoSun = () => seenSun;
const rimAt = (rim, u) => { const x = ((u % 1) + 1) % 1 * 16 - 0.5, i = Math.floor(x), a = rim[(i + 16) % 16], b = rim[(i + 1) % 16]; return a.map((v, c) => v + (b[c] - v) * (x - i)); };
export function skyAir(mv) { return airOf(clearAir(mv)); } // 火山爆發：傘雲蓋頂後天邊也暗（平常原樣）
function clearAir(mv) { return turn ? blend3(airLow(mv, turn.from, turn.band), airLow(mv, look, band), turn.k) : airLow(mv, look, band); }
function airLow(mv, look, band) {
  const u = Math.atan2(-mv[2], -mv[10]) / (2 * Math.PI), rest = band.reduce((r, b) => r - b.weight, 1), rims = band.map(b => rimAt(b.rim, u + b.off));
  return look.horizon.map((h, c) => band.reduce((sum, b, k) => sum + b.weight * rims[k][c] * b.gain[c], h * rest));
}
export function setSkyAir(next) { sky = next; } // { rgb, top }（天空從地平線到仰角正弦 top 都淡成 rgb）；null＝沒有空氣（畫面和以前逐像素相同）。haze：遠處的東西不往地平線色靠幾成（沒寫＝one）
// 狩獵沉浸（odin-hunt-stage.mjs）說的兩件事，地面著色器（odin-gfx.mjs）也看——airOn：遠處要淡進天空；一般俯視不加（使用者評過變差）。
// deep（camera-polish 6，g211-audit-camera 第 5 項「大塊死黑像沒載完」）：洞穴俯瞰飛多高（0～1）：幾乎全黑的地面不畫、露出星雲；往下看的星雲調亮、圖中央擺到正下方。
export let airOn = false, deep = 0;
export const setAir = on => { airOn = on; }, setDeep = k => { deep = k; };
// 空氣用原廠的霧（每張圖一組起訖與顏色，MapRenderer.js:122、564-567），只換顏色與距離：離鏡頭 near～far 格，鏡頭比主角高多少就再往外推多少（不然飛高了地面全在霧裡），
// 顏色＝skyAir。top／fogTop：天空從地平線往上淡掉的高度（仰角正弦；霧天爬得更高）。
export const AIR = Object.freeze({ near: 30, far: 190, top: 0.12, fogTop: 0.4 });
// 這一幀的空氣（odin-gfx applyFog 寫進原廠的霧），天空低處同色。ground：主角的高度；fog：霧天多濃；dye、own：沙塵與工業霧自己的顏色、染多少
export function airFog(mv, ground, fog, dye, own) {
  const high = Math.max(0, mv[4] * mv[12] + mv[5] * mv[13] + mv[6] * mv[14] - ground), rgb = skyAir(mv).map((c, i) => c + (dye[i] - c) * own); // high：modelView 反推眼睛（GL 的上方是 -y）
  setSkyAir({ rgb, top: AIR.top + AIR.fogTop * fog }); return { high, near: AIR.near + high, far: AIR.far + high, rgb };
}
// 水面的倒影（odin-sea.mjs）：把天空最後一次畫的那一刻送給它的小圖程式（u＝那支的位置）。回傳比較重的那張照片：是哪張、比另一張重多少（換照片途中波光先退再進）、轉到哪（u 的位移）；沒有照片 kind＝null。沒有天空＝null
let mirrorOf = null;
export const skyMirror = (gl, u) => mirrorOf?.(gl, u) ?? null;
async function fetchPhoto(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

// load(url) → ImageBitmap（或任何 createImageBitmap 收的圖，要有 width／height）；small()：用 2048 版。
let ride = null; export const setSkyRide = f => { ride = f; }; // 雲飄到哪（odin-gfx.mjs 給：{ ride, ms, sun }；沒有天氣、室內＝null）
export function createSky({ load, small = () => false, amount = () => 1 } = {}) {
  const riding = cloudsChoice() === 'new';
  let program = null, low = null, lowAt = null, floor = null, floorAt = null, dry = null, dryAt = null, vao = null, net = null, lean = null, leanAt = null, uniforms = null, failed = false, primed = false; // uniforms：編好、可以畫了；primed：暖機那一筆畫過了
  let shown = null, incoming = null, loading = null, glRef = null; // shown／incoming：{ kind, tex, from }；loading：正在下載或上傳的 kind
  let pending = null, decoding = false, compressed = null, drawnAt = 0;
  // 同一時間一個解碼工作；只保留被中斷照片的壓縮檔，重開不再下載。
  async function decode(url) {
    if (compressed?.url !== url) compressed = { url, blob: await fetchPhoto(url) };
    return createImageBitmap(compressed.blob);
  }
  const missed = new Map(), counts = { created: 0, deleted: 0, loads: 0 };
  const toWorld = new Float32Array(9);
  // FPS-1（使用者 12/23：第一次抬頭會卡）：編譯分兩段，同 odin-hunt-panes.mjs。compile 只送出去編、不等結果；build 要用了才問
  function compile(gl) {
    const shader = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
    const link = (fragment, vertex = VERTEX) => { const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, vertex)); gl.attachShader(p, fragment); gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p); return p; }; // aPos 都在 0：兩支共用一個頂點陣列
    program = link(shader(gl.FRAGMENT_SHADER, SKY_SHADERS.fragment), SKY_VS); const thin = text => text.replace(NL, `${NL}#define LEAN${NL}`); lean = link(shader(gl.FRAGMENT_SHADER, thin(SKY_SHADERS.fragment)), thin(SKY_VS)); low = link(shader(gl.FRAGMENT_SHADER, LOW)); floor = link(shader(gl.FRAGMENT_SHADER, BED)); dry = link(shader(gl.FRAGMENT_SHADER, OUT));
  }
  function build(gl) {
    if (!program) compile(gl);
    for (const p of [program, lean, low, floor, dry]) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const far = ['uBand', 'uRay', 'uToWorld', 'uFar', 'uFarSea', 'uFarFloor', 'uFarBody', 'uFarBox', 'uFarWave', 'uFarSheet', 'uFarWet', 'uFarFog', 'uFarMap', 'uFarAir'], places = (p, names) => Object.fromEntries(names.map(name => [name, gl.getUniformLocation(p, name)]));
    lowAt = places(low, far); floorAt = places(floor, far); dryAt = places(dry, far); const whole = [...far, 'uHaze', 'uSun', 'uZenith', 'uHorizon', 'uLook', 'uGlow', 'uPhotoA', 'uPhotoB', 'uMix', 'uGainA', 'uGainB', 'uNebA', 'uNebB', 'uBelow', 'uDeep', 'uAir', ...CLOUD_UNIFORMS]; uniforms = places(program, whole); leanAt = places(lean, whole);
    vao = gl.createVertexArray(); // its own vertex array: Legacy's renderers keep their attributes on the default one
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW); // the screen
    const at = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const [X, Y] = GRID, points = [], ids = []; for (let y = 0; y <= Y; y++) for (let x = 0; x <= X; x++) { points.push(2 * x / X - 1, 2 * y / Y - 1); if (x < X && y < Y) { const k = y * (X + 1) + x; ids.push(k, k + 1, k + X + 1, k + 1, k + X + 2, k + X + 1); } }
    net = gl.createVertexArray(); gl.bindVertexArray(net); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ids), gl.STATIC_DRAW); gl.bindVertexArray(null);
  }
  function ready(gl) {
    if (failed || typeof gl.createVertexArray !== 'function') return false;
    try { if (!uniforms) { build(gl); glRef = gl; } } catch (error) { failed = true; globalThis.console?.warn?.('Odin sky unavailable', error); }
    return !failed;
  }
  // 同時最多兩張在顯示卡：只有在沒有 incoming、沒在下載時才開始下一張；混完刪掉舊的。
  function want(gl, kind, tick) {
    if (incoming || loading || decoding || shown?.kind === kind || tick - (missed.get(kind) ?? -Infinity) < PHOTO.retry) return;
    const sm = small() || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096;
    const url = skyPhotoUrl(kind, sm);
    if (compressed?.url !== url) counts.loads++;
    loading = kind; decoding = true;
    new Promise(resolve => resolve((load ?? decode)(url))).then(image => {
      decoding = false;
      if (!loading || gl !== glRef || gl.isContextLost?.()) { loading = null; image.close?.(); return; }
      pending = { kind, image, next: 0, tex: null, w: image.width, h: image.height / PHOTO.strips };
    }).catch(error => {
      decoding = false; compressed = null;
      if (!loading) return;
      loading = null; missed.set(kind, tick); globalThis.console?.warn?.('Odin sky photo unavailable', kind, error);
    });
  }
  function upload(gl, tick) { // 一幀一條（texSubImage2D＋UNPACK_SKIP_ROWS）；最後一條傳完才開始混
    const p = pending;
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[1]);
    if (!p.tex) {
      p.tex = gl.createTexture(); counts.created++; gl.bindTexture(gl.TEXTURE_2D, p.tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, p.w, p.image.height); // no mipmaps: a 4096-wide ring is magnified on a phone, and a mip level picked across u's wrap would draw a seam line
      for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    } else gl.bindTexture(gl.TEXTURE_2D, p.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, p.next * p.h); // WebGL2：解包參數也套用在 ImageBitmap（取第 next 條）
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, p.next * p.h, p.w, p.h, gl.RGBA, gl.UNSIGNED_BYTE, p.image);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0); gl.activeTexture(gl.TEXTURE0);
    if (++p.next < PHOTO.strips) return;
    p.image.close?.(); incoming = { kind: p.kind, tex: p.tex, from: tick }; pending = null; loading = null; compressed = null;
  }
  const sway = tick => (riding ? 0 : PHOTO.drift * Math.sin(2 * Math.PI * tick / 1000 / PHOTO.period)); // ?clouds=old：以前那樣整張左右慢慢擺
  let flown = null, open = 1, openAt = 0; // 這一格雲飄到哪；開幾成：平衡器說收就 6 秒淡回照片原樣（它自己只有 0.4 秒，整片雲會一下換掉）
  const flies = tick => { flown = riding ? ride?.() ?? null : null; const to = amount(), step = Math.max(0, tick - openAt) / 1000 / PHOTO.fade; openAt = tick; open = to < open ? Math.max(to, open - step) : Math.min(to, open + step); return flown?.ride && open > 0 ? flown.ride.mix : 0; };
  const sunOf = kind => { const s = flown?.sun; return !s ? look.sun : kind === 'night' && s[0] * look.sun[0] + s[2] * look.sun[2] < 0 ? s.map(v => -v) : s; }; // 照片轉到太陽的方位（夜景是月亮，在對面）；look.sun 一秒才換一次
  const offset = (kind, tick) => { const sun = sunOf(kind); return (entryOf(kind).nebula ? 0 : entryOf(kind).sun - Math.atan2(sun[0], sun[2]) / (2 * Math.PI)) + sway(tick); };
  const nebOf = slot => { const e = slot && entryOf(slot.kind); return e?.nebula ? [1, ...e.place] : [0, 0, 0, 0]; };
  const fits = slot => Boolean(slot) && (look.cave !== true || nebOf(slot)[0] === 1); // 洞穴裡不畫任何照片（換圖時還在顯示卡上的藍天照片權重 0，只剩深空漸層）
  const mixAt = tick => (incoming ? Math.min(1, Math.max(0, (tick - incoming.from) / 1000 / (shown ? PHOTO.fade : PHOTO.first))) : 0), weigh = mix => [[shown, fits(shown) ? 1 - mix : 0], [incoming, fits(incoming) ? mix : 0]];
  // 換天空的時候各用哪張：舊的＝還在顯示卡上那張，新的＝剛載好那張（沒有就先是漸層）
  const older = () => [[shown, fits(shown) ? 1 : 0], [incoming, 0]], newer = () => { const kind = photoOf(look); return [[shown, !incoming && shown?.kind === kind && fits(shown) ? 1 : 0], [incoming, incoming?.kind === kind && fits(incoming) ? 1 : 0]]; };
  function advance(tick) { // 換到幾成。照片到了才開始；換完回到平常那條路
    turn.idle = 0; turn.asked ??= tick; const kind = photoOf(look); if (turn.at === null && (shown?.kind === kind || incoming?.kind === kind || missed.has(kind) || tick - turn.asked > TURN.wait * 1000)) turn.at = tick;
    const t = turn.at === null ? 0 : Math.min(1, (tick - turn.at) / 1000 / TURN.secs); turn.k = t * t * (3 - 2 * t); if (t < 1) return; if (incoming?.kind === kind) incoming.from = tick - PHOTO.fade * 1000; turn = null;
  }
  function paint(gl, uniforms, tick, parts, air = sky) { // 這一刻的天空（顏色、太陽、照片）送給 uniforms 那支程式：天空自己、水面的倒影小圖（skyMirror）
    gl.uniform3f(uniforms.uSun, ...look.sun); gl.uniform3f(uniforms.uZenith, ...look.zenith); gl.uniform3f(uniforms.uHorizon, ...look.horizon);
    gl.uniform4f(uniforms.uLook, look.cover, look.night, look.sunVisible, look.cloud); gl.uniform3f(uniforms.uGlow, ...look.glow);
    const a = shown ?? incoming, b = incoming ?? a; // 沒有照片時兩個單元綁 null（取樣得 0，權重也是 0）
    gl.uniform4f(uniforms.uAir, ...(air && look.cave !== true ? [...air.rgb, air.top] : [0, 0, 0, 0]));
    gl.uniform4f(uniforms.uMix, parts[0][1], parts[1][1], a ? offset(a.kind, tick) : 0, b ? offset(b.kind, tick) : 0);
    const low = uniforms.uRideW ? 0 : 3; gl.uniform3f(uniforms.uGainA, ...(a ? gainOf(look, a.kind, low) : [1, 1, 1])); gl.uniform3f(uniforms.uGainB, ...(b ? gainOf(look, b.kind, low) : [1, 1, 1])); // 倒影小圖沒有上下漸層，用中段那一色：地平線的橘會把海的暗處也染褐
    gl.uniform4f(uniforms.uNebA, ...nebOf(a)); gl.uniform4f(uniforms.uNebB, ...nebOf(b)); gl.uniform1f(uniforms.uBelow, look.cave === true ? NEBULA_BELOW + (1 - NEBULA_BELOW) * deep : 0); gl.uniform1f(uniforms.uDeep, deep);
    if (uniforms.uRideW) { gl.uniform4fv(uniforms.uDye, dyeOf(look.wash)); sendClouds(gl, uniforms, flown?.ride, flown?.ms, [a?.kind, b?.kind], flown?.sun ?? look.sun, open); } // 倒影小圖不飄
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[0]); gl.bindTexture(gl.TEXTURE_2D, a?.tex ?? null); gl.uniform1i(uniforms.uPhotoA, PHOTO.units[0]);
    gl.activeTexture(gl.TEXTURE0 + PHOTO.units[1]); gl.bindTexture(gl.TEXTURE_2D, b?.tex ?? null); gl.uniform1i(uniforms.uPhotoB, PHOTO.units[1]);
    gl.activeTexture(gl.TEXTURE0);
  }
  function beyond(gl, uniforms, m, tick, fog, haze) { // 圖外（FAR）：眼睛由 modelView 反推，同 airFog
    const eye = i => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]), sea = farMap.sheet(tick); farAir = haze; farUniforms(gl, name => uniforms[name], fog);
    gl.uniform4f(uniforms.uFar, eye(0), eye(2), Math.max(0.5, (farMap.level ?? 0) - eye(1)), 1); gl.uniform4f(uniforms.uFarSea, 0.1, sea?.opacity ?? 0, sea ? (sea.texture ? 1 : 2) : 0, edged(fog) ? 1 : 0); gl.uniform3f(uniforms.uFarFloor, ...FAR.floor.map(c => c * (1 - 0.6 * look.night)));
    
    gl.uniform4f(uniforms.uFarBox, ...(farMap.box ?? [0, 0, 0, 0])); gl.uniform3f(uniforms.uFarBody, ...(farMap.body ?? FAR.body)); gl.uniform3f(uniforms.uFarWave, ...(sea?.wave ?? [0, 0, 0]));
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, farMap.mask ?? null); gl.uniform1i(uniforms.uFarWet, 1); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sea?.texture ?? null); gl.uniform1i(uniforms.uFarSheet, 0);
  }
  // 畫面最上面和最下面那幾條視線全都朝下（看不到地平線）→ 換便宜的那一支：地平線以下不是海就是天邊的顏色，不必算天空
  function dives(m, projection) {
    for (const v of [1, -1]) for (const u of [-1, 0, 1]) {
      const a = u / projection[0] + projection[8] / projection[0], b = v / projection[5] + projection[9] / projection[5], d = [0, 1, 2].map(i => m[i * 4] * a + m[i * 4 + 1] * b - m[i * 4 + 2]);
      if (d[1] < 0.03 * Math.hypot(d[0], d[2])) return false;
    }
    return true;
  }
  // 往下看著水時，畫面照列分三塊：最下面到 wet 整列都看著圖裡的水面（著色器 inside 的條件，用 BED 畫）；out 以上整列都在水面範圍外（不必算水面盡頭的浪，用 OUT 畫）；中間照常。
  // 看得到的水面是凸的：整列在裡面＝左右兩端都在裡面；整列在外面＝這一段碰不到水面範圍。兩個都對半找
  function wade(m, projection, fog) {
    const eye = i => -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]), at = [eye(0), eye(2)], box = farMap.box, sea = edged(fog) && box && farMap.sheet(drawnAt); if (!sea || at.some((p, i) => p <= box[i] || p >= box[i + 2])) return { wet: -1, out: 1 };
    const level = Math.max(0.5, (farMap.level ?? 0) - eye(1)), wave = 1.02 * Math.abs(sea.wave?.[0] ?? 0) + 0.01, ends = (v, deep) => [-1, 1].map(u => {
      const a = u / projection[0] + projection[8] / projection[0], b = v / projection[5] + projection[9] / projection[5], d = [0, 1, 2].map(i => m[i * 4] * a + m[i * 4 + 1] * b - m[i * 4 + 2]); return d[1] > 0 ? [at[0] + d[0] * deep / d[1], at[1] + d[2] * deep / d[1]] : null;
    });
    const inside = v => ends(v, level + wave).every(p => p?.every((x, i) => x > box[i] && x < box[i + 2])), outside = v => {
      const [p, q] = ends(v, Math.max(0.1, level - wave)); if (!p || !q) return false; let from = 0, to = 1;
      for (const i of [0, 1]) { const d = q[i] - p[i] || 1e-9, a = (box[i] - p[i]) / d, b = (box[i + 2] - p[i]) / d; from = Math.max(from, Math.min(a, b)); to = Math.min(to, Math.max(a, b)); } return from > to;
    };
    const half = (lo, hi, low) => { for (let i = 0; i < 9; i++) { const v = (lo + hi) / 2; if (low(v)) lo = v; else hi = v; } return [lo, hi]; };
    const wet = !inside(-1) ? -1 : inside(1) ? 1 : half(-1, 1, inside)[0]; return { wet, out: wet < 1 && outside(1) ? half(wet, 1, v => !outside(v))[1] : 1 };
  }
  mirrorOf = (gl, u) => { if (turn) { const to = look, late = turn.k >= 0.5; if (!late) look = turn.from; const parts = late ? newer() : older(), slot = parts.find(p => p[1] > 0)?.[0] ?? null, k = Math.abs(2 * turn.k - 1); paint(gl, u, drawnAt, parts); const was = { kind: slot?.kind ?? null, k, off: slot ? offset(slot.kind, drawnAt) : 0, veil: 1 - k, look, other: late ? turn.from : to }; look = to; return was; } // 換到一半：倒影先收成平均天色再換
    const parts = weigh(mixAt(drawnAt)), [p, q] = parts[0][1] >= parts[1][1] ? parts : [parts[1], parts[0]]; paint(gl, u, drawnAt, parts); return { kind: p[1] > 0 ? p[0].kind : null, k: p[1] - q[1], off: p[1] > 0 ? offset(p[0].kind, drawnAt) : 0 }; };
  return {
    // G8L-211 iphone-hang（接 #911 換新 WebGL 環境）：程式由殼重放（odin-rbl-context.mjs）；頂點陣列與照片貼圖是舊環境的，下一次畫時重建、照片重新下載
    contextRestored() { uniforms = leanAt = lowAt = floorAt = dryAt = null; primed = false; shown = incoming = pending = loading = null; },
    start(gl) { if (!program) compile(gl); }, // 舞台開機時（logo 期間）
    // 天空還沒入鏡的那幾格：第一格（還在載入畫面後面）先畫一筆，視埠放在畫面外，一個點都不會動到。顯示卡要真的畫過才算編完（同 odin-dof.mjs 的暖機），留到第一次抬頭照樣會頓
    warm(gl) {
      if (primed || !ready(gl)) return;
      primed = true;
      const view = gl.getParameter(gl.VIEWPORT);
      gl.viewport(-2, -2, 1, 1); gl.disable(gl.BLEND); gl.bindVertexArray(vao); for (const p of [program, lean, low, floor, dry]) { gl.useProgram(p); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } gl.bindVertexArray(null); gl.enable(gl.BLEND); gl.viewport(...view); // 混色也關著：和真的畫天空同一套狀態（手機的繪圖管線連混色一起編）
    },
    // Inside MapRenderer.onRender, where Legacy draws its sky. Legacy's state (Renderer.js:179-182: depth test LEQUAL, blending) is left as found.
    // fog：原廠這一格的霧（有給＝海平線照上面 FAR 那一段；沒給＝以前的樣子）
    draw(gl, modelView, projection, tick, haze = DEFAULT_HAZE, fog = null) {
      if (!ready(gl)) return;
      drawnAt = tick; primed = true; // 真的畫了，不必再暖
      want(gl, photoOf(look), tick); // 只在天空會入鏡時（沉浸模式畫天空）才下載
      if (pending) upload(gl, tick);
      if (turn) advance(tick);
      let mix = mixAt(tick);
      if (!turn && incoming && mix >= 1) { if (shown) { gl.deleteTexture(shown.tex); counts.deleted++; } shown = { ...incoming }; incoming = null; mix = 0; }
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) toWorld[col * 3 + row] = modelView[row * 4 + col];
      const relaying = flies(tick) > 0, layer = (parts, over) => {
      band = parts.filter(([s, w]) => w > 0 && entryOf(s.kind).rim).map(([s, weight]) => ({ rim: entryOf(s.kind).rim, weight, off: offset(s.kind, tick), gain: gainOf(look, s.kind) }));
      const [first, next] = [...parts.map(([s, w]) => [s ? SUN_UP[s.kind] ?? null : null, w]), [null, 1 - parts[0][1] - parts[1][1]]].sort((x, y) => y[1] - x[1]);
      seenSun = { up: first[0], turn: first[0] === null ? 0 : -360 * sway(tick), k: first[1] - next[1] };
      const far = fog && look.cave !== true, tones = far && farHaze(sky?.rgb ?? skyAir(modelView)), near = far ? { rgb: tones, top: farTop() } : sky, down = far && dives(modelView, projection), thin = parts[1][1] === 0 && !relaying, full = thin ? lean : program, at = down ? lowAt : thin ? leanAt : uniforms, /* thin：沒在接力、沒在換天氣 */ { wet, out } = far ? wade(modelView, projection, fog) : { wet: -1, out: 1 }, top = down ? out : 1;
      gl.depthMask(false); gl.disable(gl.BLEND); if (over < 1) { gl.enable(gl.BLEND); gl.blendColor(0, 0, 0, over); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); } gl.bindVertexArray(vao); // FPS-9：每一條輸出的透明度都是 1，不用混
      const view = to => { gl.uniform4f(to.uRay, 1 / projection[0], 1 / projection[5], projection[8] / projection[0], projection[9] / projection[5]); gl.uniformMatrix3fv(to.uToWorld, false, toWorld); };
      const strip = (p, to, a, b) => { gl.useProgram(p); view(to); gl.uniform2f(to.uBand, a, b); if (p === full) { gl.uniform3f(to.uHaze, haze[0], haze[1], haze[2]); paint(gl, to, tick, parts, near); gl.uniform4f(to.uFar, 0, 0, 0, 0); } if (far) beyond(gl, to, modelView, tick, fog, tones); if (p === full) { gl.bindVertexArray(net); gl.drawElements(gl.TRIANGLES, GRID[0] * GRID[1] * 6, gl.UNSIGNED_SHORT, 0); gl.bindVertexArray(vao); } else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
      if (wet > -1) strip(floor, floorAt, -1, wet);
      if (wet < top) strip(down ? low : full, at, wet, top);
      if (top < 1) strip(dry, dryAt, top, 1);
      };
      if (!turn) layer(weigh(mix), 1);
      else { // 先畫舊的，新的照幾成疊上去；戶外那一層用它自己的天邊色
        const to = look, air = sky, last = band, { from, k } = turn, one = (l, parts, over) => { look = l; if (air && l.cave !== true) sky = { ...air, rgb: airOf(airLow(modelView, l, l === from ? turn.band : last)) }; layer(parts(), over); sky = air; return seenSun; };
        const a = one(from, older, 1); turn.band = band; const b = k > 0 ? one(to, newer, k) : a; look = to; gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); seenSun = to.cave === true ? { ...a, k: a.k * (1 - k) } : { ...b, k: b.k * k };
      }
      gl.bindVertexArray(null);
      gl.depthMask(true); gl.enable(gl.BLEND);
    },
    cancelUpload() {
      loading = null;
      if (!pending) return;
      pending.image.close?.();
      if (pending.tex) { glRef.deleteTexture(pending.tex); counts.deleted++; }
      pending = null;
    },
    // phone-std A3：天空一分鐘沒入鏡（離開沉浸、走出洞穴）就把照片還給顯示卡（一張 4096×1024＝16.8 MB，以前一直占著）。再入鏡照第一次那樣：從瀏覽器快取重載、由漸層淡入
    rest(tick) {
      if (!(shown || incoming || pending) || tick - drawnAt < PHOTO.rest) return;
      this.cancelUpload();
      for (const slot of [shown, incoming]) if (slot) { glRef.deleteTexture(slot.tex); counts.deleted++; }
      shown = incoming = null;
    },
    // 驗收／資源檢查：建立與刪除的貼圖數（存活＝建立－刪除，最多 2）、下載次數、現在顯示哪張。
    diagnostics: () => ({ ...counts, alive: counts.created - counts.deleted, shown: shown?.kind ?? null, incoming: incoming?.kind ?? null, loading }),
  };
}
