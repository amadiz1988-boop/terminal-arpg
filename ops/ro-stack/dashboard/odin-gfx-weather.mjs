// G8L-211 天氣補齊（g211-gfx-weather）：雪、櫻花、落葉、貼地霧團、煙火，全部 GPU（同 #841 雨的做法：每顆粒子的位置由 gl_VertexID＋時間＋雜湊在
// 頂點著色器算，一幀一次 drawArrays，CPU 只送幾個 uniform）。使用者 12/10：「如果我們自己做品質好、效果好、效能更省，就用我們自己做的版本」。
// 原廠對照（vendor/rbl/Renderer/Effects，Legacy；PLAN.md 逐項三方對照）：
//   - 雪 SnowWeather.js:18-45：每 25 ms 生 2 片、活 8 秒、撒 60 格、高 18～22 格、每秒落 4 格、直落；每片一次 SpriteRenderer.render（CPU）。
//     → 落速、生成高度、淡入照用；撒佈改成主角周圍盒子（手機近鏡頭只看得到約 24×40 格，原廠 60 格半徑大部分在畫面外）；加輕微飄動與風。
//   - 櫻花／落葉 SakuraWeatherEffect.js:24-48、:240-275：每 150 ms 1 片、活 15 秒、撒 70 格、高 32～42 格；落速 櫻花 4～6 格/秒、楓葉 1.2～3.6 格/秒；
//     左右搖擺幅度 櫻花 0.24／0.30、楓葉 0.12／0.15（PrimSakura）。→ 落速、搖擺比例照用；原廠畫面上 10 秒只有 1～3 片（g211-vendor-weather v06／v07），密度改成看得到。
//   - 雲霧 CloudWeatherEffect.js:25 PROFILE 233（einbroch 灰褐工業霧 0.47/0.43/0.39）→ 我們的工業霧（smog）用同一個顏色；
//     原廠雲霧 effectID／effectId 大小寫 bug（EffectManager.js:651 傳 effectID、CloudWeatherEffect.js:38 讀 effectId）用 fixCloudEffectId 外包一層修，不改原廠檔。
//   - 煙火 PokJukWeatherEffect.js:24-29、:150-235：上升→炸開，每波 15 顆彩色＋60 顆白色火藥、炸開 1 秒內每 50 ms 一波、重力 0.003 格/16 ms²、
//     5 種顏色（:259-289）、疊加混色（:56）；每顆一次 SpriteRenderer.render（一發約 1500 顆）。→ 顏色、彩色/白色比例、重力、壽命、疊加混色照用；
//     炸開高度 8 格（在主角頭上）改成 11～18 格（空拍機抬頭看得到），上升速度 2.5→9 格/秒（不然要升 5 秒）。
// 為什麼不能直接用原廠：原廠每片／每顆一次 draw call，手機 CPU 4× 雪約 +5 ms、煙火上千顆更多（g211-vendor-weather run-A.json 桌機 雪 +1.3 ms）；
//   而且雪、櫻花、落葉、雲霧素材正式站 404（同報告 4-1）。伺服器／Legacy 地圖表真的開了原廠天氣時照原廠畫、我們不疊（odin-gfx.mjs weatherPlan 看 vendorFx）。
import { gustBurst, gustTravel } from './odin-gfx-rain.mjs';
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

// 四種落下物：speed 落速（格/秒）、top 生成高度（格）、box 主角周圍盒子半邊長（格）、size 大小（格）、rest 落地後留幾秒、sway 搖擺幅度（格）、swayHz、drift 受風比例。
export const FLAKES = Object.freeze({
  snow: Object.freeze({ speed: Object.freeze([3.2, 4.8]), top: Object.freeze([14, 22]), box: 16, size: Object.freeze([0.12, 0.2]), rest: 1.4, sway: 0.35, swayHz: 0.5, drift: 0.8 }),
  petal: Object.freeze({ speed: Object.freeze([2.6, 4.0]), top: Object.freeze([14, 24]), box: 15, size: Object.freeze([0.11, 0.155]), rest: 5, sway: 0.9, swayHz: 0.45, drift: 1 }), // R4（使用者 12/10）：r3 的 0.44～0.62 先縮 1/4；原廠花瓣約 22～36 像素寬（sakura01 45px × size 0.5～0.8）
  leaf: Object.freeze({ speed: Object.freeze([1.6, 3.0]), top: Object.freeze([12, 20]), box: 15, size: Object.freeze([0.28, 0.4]), rest: 6, sway: 0.6, swayHz: 0.3, drift: 0.9 }),
  mist: Object.freeze({ speed: Object.freeze([0, 0]), top: Object.freeze([0.4, 1.8]), box: 20, size: Object.freeze([5, 9]), rest: 0, sway: 0, swayHz: 0, drift: 0.5 }),
});
export const KINDS = Object.freeze(['snow', 'petal', 'leaf', 'mist']);
// R2 雪的遠近層次（中控 12/10：雪像散景圓點，要近大糊、遠小清）：[累計比例, 大小下限, 上限（格）, 糊（0 清～1 糊）, 不透明, 落速倍率（近的看起來快）]。
export const SNOW_LAYERS = Object.freeze([Object.freeze([0.55, 0.05, 0.09, 0, 0.95, 1]), Object.freeze([0.88, 0.12, 0.2, 0.3, 0.85, 1]), Object.freeze([1, 0.34, 0.56, 1, 0.6, 1.35])]);
// 降級 L0～L3（odin-gfx.mjs LEVEL 1～3＋效能模式）：各種最多幾顆；sparks＝煙火每發幾顆。
export const WEATHER_TIERS = Object.freeze([
  Object.freeze({ snow: 900, petal: 320, leaf: 240, mist: 36, sparks: 150 }),
  Object.freeze({ snow: 640, petal: 220, leaf: 170, mist: 26, sparks: 110 }),
  Object.freeze({ snow: 400, petal: 140, leaf: 110, mist: 16, sparks: 70 }),
  Object.freeze({ snow: 220, petal: 70, leaf: 50, mist: 0, sparks: 40 }),
]);
// level：odin-gfx.mjs LEVEL（1 全開～4 全部原廠）。第 4 級不畫（回原廠）；效能模式直接 L3。（同 #841 rainTier 的分級）
export function weatherTier(level, performanceMode) {
  if (!(level >= 1) || level >= 4) return -1;
  return performanceMode ? 3 : level - 1;
}
// 量漸變：往目標走，每秒 ±0.2（約 5 秒從無到滿，原廠也是一片一片生出來）。
export function ramp(now, target, dt) {
  const t = Math.max(0, Number(target) || 0), d = Math.min(1, Math.max(0, Number(dt) || 0));
  return now < t ? Math.min(t, now + 0.2 * d) : Math.max(t, now - 0.2 * d);
}
// 這一級、這些量各畫幾顆：回累計終點 [snow, +petal, +leaf, +mist]（著色器用 gl_VertexID/6 落在哪一段決定種類）。
export function flakeCounts(tier, amounts) {
  const T = WEATHER_TIERS[tier], out = [0, 0, 0, 0];
  if (!T) return out;
  let acc = 0;
  KINDS.forEach((k, i) => { const a = Math.min(1, Math.max(0, Number(amounts?.[k]) || 0)); acc += a > 0.01 ? Math.round(T[k] * a) : 0; out[i] = acc; });
  return out;
}
// 原廠雲霧大小寫 bug 外包一層（不改原廠檔）：EffectManager.spam 給的是 Inst.effectID，CloudWeatherEffect 讀 Inst.effectId；補上同一個值，
// rAthena clouds／clouds2／fog（EF_CLOUD3／5／4）才會是原廠設計的三種樣子，不再全部退回 EF_CLOUD。回原本的函式（測試用）。
export function fixCloudEffectId(Cloud) {
  const start = Cloud?.startOrRestart;
  if (typeof start !== 'function' || start.g211Fixed) return start;
  const fixed = function (...args) {
    const inst = args[0]?.Inst;
    if (inst && inst.effectId == null && inst.effectID != null) inst.effectId = inst.effectID;
    return start.apply(this, args);
  };
  fixed.g211Fixed = true;
  Cloud.startOrRestart = fixed;
  return start;
}

// 全服氣象事件（plan.art 0～1，odin-weather-stage.mjs；平常是 0，每一顆都走原路）：照真實影片（g211-weather-evidence/tables）
//   暴風雪：雪橫著飛、短短一劃、看不到一片片大雪花；櫻吹雪：陣風來時花瓣橫著飄；plan.lie：花瓣／落葉鋪地（水面鋪成花筏），落葉還會被一陣一陣的風推著跑。
export const ART = Object.freeze({ gale: Object.freeze([11, 16]), galeFall: 2, petalRest: 12, lie: Object.freeze([520, 380, 240, 120]), loose: 0.3 });
const F = FLAKES, K = KINDS.map(k => F[k]), f = x => Number(x).toFixed(4), arr = pick => `float[4](${K.map(k => f(pick(k))).join(', ')})`;
export const FLAKE_VS = [
  '#version 300 es',
  'precision highp float; precision highp int; precision highp sampler2D;',
  'uniform mat4 uMV; uniform mat4 uP;',
  'uniform vec4 uT; // (秒, 風 x 格/秒, 風 z 格/秒, 全服氣象事件的量 0～1)',
  'uniform vec4 uC; // (主角 x, 主角 z, 主角腳下高度（往上為正）, 水面高度)',
  'uniform vec4 uL; uniform float uGo; // 鋪地：(幾片, 種類 1 花瓣 2 落葉, 陣風總共推了幾格, 鋪了幾成)、這一刻的陣風',
  'uniform ivec4 uN; // 累計終點：雪、櫻花、落葉、霧團',
  'uniform sampler2D uH; uniform vec2 uHO; // 主角周圍 64×64 格地面高度（往上為正）、左下角格號',
  'out vec2 vQ; out float vA; flat out int vKind; out vec3 vCol; out vec2 vUV; out float vSoft;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }',
  `const float SP0[4] = ${arr(k => k.speed[0])}, SP1[4] = ${arr(k => k.speed[1])}, TP0[4] = ${arr(k => k.top[0])}, TP1[4] = ${arr(k => k.top[1])};`,
  `const float BX[4] = ${arr(k => k.box)}, SZ0[4] = ${arr(k => k.size[0])}, SZ1[4] = ${arr(k => k.size[1])}, REST[4] = ${arr(k => k.rest)};`,
  `const float SW[4] = ${arr(k => k.sway)}, SWF[4] = ${arr(k => k.swayHz)}, DR[4] = ${arr(k => k.drift)};`,
  `const vec4 SL0 = vec4(${SNOW_LAYERS.map(l => f(l[0])).join(', ')}, 1.0), SLA = vec4(${SNOW_LAYERS.map(l => f(l[1])).join(', ')}, 0.0), SLB = vec4(${SNOW_LAYERS.map(l => f(l[2])).join(', ')}, 0.0);`,
  `const vec4 SLS = vec4(${SNOW_LAYERS.map(l => f(l[3])).join(', ')}, 0.0), SLO = vec4(${SNOW_LAYERS.map(l => f(l[4])).join(', ')}, 0.0), SLV = vec4(${SNOW_LAYERS.map(l => f(l[5])).join(', ')}, 1.0);`,
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; vQ = vec2(0.0); vKind = 0; vCol = vec3(0.0); vUV = vec2(0.0); vSoft = 0.0; }',
  'float groundAt(vec2 xz) { ivec2 c = ivec2(floor(xz - uHO)); return all(greaterThanEqual(c, ivec2(0))) && all(lessThan(c, ivec2(64))) ? texelFetch(uH, c, 0).r : uC.z; }',
  'float slopeAt(vec2 xz) { vec2 a = xz - 0.5, i = floor(a) + 0.5, f = a - floor(a); return mix(mix(groundAt(i), groundAt(i + vec2(1.0, 0.0)), f.x), mix(groundAt(i + vec2(0.0, 1.0)), groundAt(i + 1.0), f.x), f.y); }',
  'void lie(int i, vec2 q) { // 鋪在地上的：一塊裡有二十幾片（片段著色器排），落葉另有三成是單片、會跑',
  `  uint u = uint(i) * 16u + 0x2f1u; float r0 = hf(u + 2u), r1 = hf(u + 3u), r2 = hf(u + 4u), B = 15.0; bool leaf = uL.y > 1.5, loose = leaf && float(i) < uL.x * ${f(ART.loose)};`,
  '  vec2 push = loose ? normalize(uT.yz + vec2(1e-4, 0.0)) * uL.z * (0.6 + 0.55 * r2) : vec2(0.0), o = uC.xy - B, at = o + mod(vec2(hf(u), hf(u + 1u)) * 2.0 * B + push - o, 2.0 * B);',
  '  vec2 far = abs(at - uC.xy) / B; float edge = 1.0 - smoothstep(0.75, 1.0, max(far.x, far.y)), rot = r1 * 6.2832 + (loose ? uL.z * (1.0 + 2.0 * r0) : 0.0), size = loose ? mix(0.2, 0.32, r0) : 1.1;',
  '  vec2 xz = at + mat2(cos(rot), sin(rot), -sin(rot), cos(rot)) * q * size; float g = slopeAt(xz); bool wet = slopeAt(at) < uC.w - 0.1;',
  '  if (edge <= 0.0 || (wet && leaf)) { hide(); return; }',
  '  float y = (wet ? uC.w + 0.05 : g + 0.03) + (loose ? abs(sin(uL.z * 2.4 + r0 * 6.2832)) * 0.45 * uGo : 0.0);',
  '  gl_Position = uP * uMV * vec4(xz.x, -y, xz.y, 1.0); gl_Position.z -= 0.0004 * gl_Position.w;',
  '  vQ = q; vSoft = r2; vUV = vec2(0.0); vKind = loose ? 7 : leaf ? 6 : 5; vCol = r1 < 0.4 ? vec3(0.84, 0.3, 0.12) : r1 < 0.75 ? vec3(0.93, 0.52, 0.14) : vec3(0.9, 0.74, 0.22);',
  '  vA = loose ? edge * uL.w : edge * uL.w * (wet ? 0.95 : 0.12 + 0.5 * r0 * r0);',
  '}',
  'void main() {',
  '  int id = gl_VertexID, p = id / 6, c = id % 6;',
  '  if (p >= uN.w + int(uL.x)) { hide(); return; }',
  '  int k = p < uN.x ? 0 : p < uN.y ? 1 : p < uN.z ? 2 : 3;',
  '  vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);',
  '  if (p >= uN.w) { lie(p - uN.w, q); return; }',
  '  uint ui = uint(p) * 16u + uint(k) * 0x51ed27u; bool art = uT.w > 0.0 && hf(ui + 6u) < uT.w, gale = art && k == 0;',
  '  float r0 = hf(ui), r1 = hf(ui + 1u), r2 = hf(ui + 2u), r3 = hf(ui + 3u), r4 = hf(ui + 4u), r5 = hf(ui + 5u);',
  '  float top = mix(TP0[k], TP1[k], r2), size = mix(SZ0[k], SZ1[k], r5), soft = 0.0, op = 1.0, vm = 1.0;',
  '  if (k == 0) { int L = r5 < SL0.x ? 0 : r5 < SL0.y ? 1 : 2; float lo = L == 0 ? 0.0 : SL0[L - 1], u = (r5 - lo) / (SL0[L] - lo); size = mix(SLA[L], SLB[L], u); soft = SLS[L]; op = SLO[L]; vm = SLV[L]; } // 雪：遠小清、近大糊',
  `  if (gale) { bool blob = r5 > 0.975; size = blob ? 0.05 : r5 < 0.7 ? 0.009 : 0.015; soft = blob ? 1.0 : 0.5; op = blob ? 0.35 : 0.4; vm = 1.0; top = r3 < 0.45 ? 0.15 + r2 : top * 0.5; } // 四成多貼著地面一股一股流過去`,
  `  float rest = art && k == 1 ? ${f(ART.petalRest)} : gale ? 0.2 : REST[k], v = gale ? ${f(ART.galeFall)} : vm * mix(SP0[k], SP1[k], r1), fall = k == 3 ? 0.0 : top / v, P = k == 3 ? 14.0 + 10.0 * r3 : (fall + rest) * (1.05 + 0.25 * r3);`,
  '  float ph = uT.x / P + r4, cyc = floor(ph), age = fract(ph) * P;',
  '  uint s = hu(ui + 7u + uint(max(cyc + 1.0, 0.0)) * 0x9e3779b9U);',
  '  float B = BX[k]; vec2 o = uC.xy - B, land = o + mod(vec2(hf(s), hf(s + 1u)) * 2.0 * B - o, 2.0 * B); // 跟世界格子對齊的盒子：主角走動時不跟著平移（同 #841 雨）',
  `  vec2 wind = gale ? normalize(uT.yz + vec2(1e-4, 0.0)) * mix(${f(ART.gale[0])}, ${f(ART.gale[1])}, r0) : uT.yz * DR[k];`,
  '  float g = groundAt(land), tau = max(fall - age, 0.0), onGround = age > fall && k != 3 ? 1.0 : 0.0;',
  '  float sp = 6.2832 * SWF[k] * age;',
  '  vec2 sway = vec2(sin(sp + r0 * 6.2832), cos(sp * 0.73 + r3 * 6.2832)) * SW[k] * min(1.0, tau); // 原廠 PrimSakura 左右搖擺（落地時收住）',
  '  vec3 w; float a;',
  '  if (k == 3) { // 貼地霧團：沿風慢慢飄、整段淡入淡出',
  '    vec2 xz = land + wind * (age - P * 0.5);',
  '    w = vec3(xz.x, groundAt(xz) + top, xz.y); a = sin(3.1416 * age / P);',
  '  } else {',
  '    vec2 xz = land - wind * tau + sway; // 逆風生成（同原廠雨 RainWeather.js:711-716）：落點固定、空中位置＝落點 − 風 × 離落地還有幾秒',
  '    if (art && k == 1) xz += normalize(uT.yz + vec2(1e-4, 0.0)) * uL.z * (0.8 + 0.4 * r3); // 陣風來時整批橫著飄，每秒四五格；停了就慢慢落（一陣 7 格，見 gustTravel）',
  '    if (gale || (art && k == 1)) { xz = o + mod(xz - o, 2.0 * B); g = groundAt(xz); } // 橫著飛很遠：在主角周圍的盒子裡繞回來',
  '    w = vec3(xz.x, g + v * tau + 0.03, xz.y);',
  '    a = smoothstep(0.0, 0.8, age) * (onGround > 0.5 ? 1.0 - (age - fall) / rest : 1.0); // 淡入（原廠 FADEIN）、落地後慢慢淡掉',
  '  }',
  '  if (gale || (art && k == 1)) { vec2 e = abs(w.xz - uC.xy) / B; a = min(a, 1.0) * (1.0 - smoothstep(0.8, 1.0, max(e.x, e.y))); }',
  '  if (a <= 0.0) { hide(); return; }',
  '  float spin = age * (1.6 + 2.6 * r3) + r0 * 6.2832, rot = r1 * 6.2832 + age * (0.5 + r2) * (k == 0 ? 0.3 : 1.0) * (1.0 - onGround);',
  '  float flat_ = k == 1 || k == 2 ? mix(0.25 + 0.75 * abs(cos(spin)), 1.0, onGround) : 1.0; // 花瓣／葉子翻轉（側面變窄）；落地平躺',
  '  vec2 qr = mat2(cos(rot), sin(rot), -sin(rot), cos(rot)) * (q * vec2(flat_, k == 2 ? 1.0 : k == 1 ? 0.62 : 1.0)) * size;',
  '  if (gale) { vec2 d = (uMV * vec4(wind.x, v, wind.y, 0.0)).xy; float n = length(d); d = n > 0.001 ? d / n : vec2(1.0, 0.0); qr = r5 > 0.975 ? q * size : d * q.x * (size + 0.014 * n) + vec2(-d.y, d.x) * q.y * size; a *= r5 > 0.975 ? 1.0 : smoothstep(3.0, 8.0, -(uMV * vec4(w.x, -w.y, w.z, 1.0)).z); } // 又短又細又淡的一劃，順著飛的方向；貼到鏡頭前的只留幾顆失焦的糊點',
  '  if (onGround > 0.5) { gl_Position = uP * uMV * vec4(w.x + qr.x, -(w.y + 0.02), w.z + qr.y, 1.0); gl_Position.z -= 0.0004 * gl_Position.w; } // 平躺在地面（往鏡頭推一點深度，同 SHADOW_VS）',
  '  else { vec4 vc = uMV * vec4(w.x, -w.y, w.z, 1.0); gl_Position = uP * (vc + vec4(qr, 0.0, 0.0)); if (art && (k == 1 || k == 2)) a *= smoothstep(2.0, 5.0, -vc.z); } // 事件的花葉：貼到鏡頭前的淡掉，不擋臉',
  '  float shade = k == 1 || k == 2 ? (cos(spin) > 0.0 || onGround > 0.5 ? 1.0 : 0.78) : 1.0; // 翻到背面暗一點',
  '  vCol = k == 0 ? vec3(0.95, 0.97, 1.0) : k == 1 ? mix(vec3(1.0, 0.7, 0.8), vec3(0.94, 0.44, 0.6), r4) * shade',
  '    : k == 2 ? (r4 < 0.4 ? vec3(0.84, 0.3, 0.12) : r4 < 0.75 ? vec3(0.93, 0.52, 0.14) : vec3(0.9, 0.74, 0.22)) * shade : vec3(1.0);',
  '  vQ = q; vKind = art && k == 2 ? 7 : k; vA = a * op; vSoft = art && k == 2 ? r3 : soft; vUV = land * 0.031 + q * 0.18 + vec2(r2, r5);',
  '}',
].join(NL);
export const FLAKE_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in float vA; flat in int vKind; in vec3 vCol; in vec2 vUV; in float vSoft; out vec4 o;',
  'uniform vec3 uTint; uniform vec4 uMist; uniform sampler2D uNoise; // uTint 時段色；uMist＝霧團顏色＋濃度',
  '// 事件的落葉：一半是尖角楓葉、一半是兩頭尖的橢圓葉，都有葉脈和葉柄。回（形狀, 葉脈）',
  'vec2 leafAt(vec2 z, float pick) { float stem = (1.0 - smoothstep(0.02, 0.06, abs(z.x))) * step(-1.0, z.y) * step(z.y, -0.3), vein = exp(-abs(z.x) * 22.0);',
  '  if (pick > 0.5) { float w = 0.4 * (1.0 - z.y * z.y); return vec2(max(1.0 - smoothstep(w - 0.06, w, abs(z.x)), stem) * step(abs(z.y), 1.0), vein); }',
  '  float r = length(z), t = abs(fract(atan(z.x, z.y) * 0.7957747 + 0.5) - 0.5) * 2.0, lobe = 0.4 + 0.58 * pow(1.0 - t, 1.6) + 0.05 * sin(atan(z.x, z.y) * 15.0); return vec2(max(1.0 - smoothstep(lobe - 0.08, lobe, r), stem), exp(-t * r * 16.0)); }',
  'void main() {',
  '  float a; vec3 col = vCol;',
  '  if (vKind == 0) { float d = length(vQ); a = vA * mix(1.0 - smoothstep(0.62, 0.92, d), exp(-3.2 * d * d) * (1.0 - smoothstep(0.75, 1.0, d)), vSoft); } // 遠的清楚實心、近的高斯糊',
  '  else if (vKind == 1) { float w = 0.36 * (0.55 + 0.45 * (vQ.y * 0.5 + 0.5)), e = vQ.x * vQ.x / w + vQ.y * vQ.y, n = length(vQ - vec2(0.0, 1.0)); a = vA * (1.0 - smoothstep(0.86, 1.0, e)) * smoothstep(0.24, 0.36, n);',
  '    col = mix(vec3(1.0, 0.93, 0.95), col, 0.35 + 0.65 * (vQ.y * 0.5 + 0.5)) * (1.0 - 0.22 * smoothstep(0.55, 0.95, e)) * (1.0 - 0.16 * exp(-abs(vQ.x) * 30.0) * step(vQ.y, 0.55)); } // 花瓣：根部窄、尖端缺口、根部偏白、邊緣深一點、中線',
  '  else if (vKind == 2) { float r = length(vQ), th = atan(vQ.y, vQ.x), lobe = 0.38 + 0.6 * pow(abs(cos(2.5 * (th - 1.5708))), 2.5) + 0.06 * abs(sin(10.0 * th)); a = vA * (1.0 - smoothstep(lobe - 0.07, lobe, r)); col *= 1.0 - 0.3 * exp(-abs(vQ.x) * 28.0) * step(0.0, -vQ.y + 0.6); } // 楓葉：五裂＋葉脈',
  '  else if (vKind == 7) { vec2 l = leafAt(vQ, fract(vCol.g * 7.0 + vSoft * 5.3 + vCol.r * 3.0)); a = vA * l.x; col *= 1.0 - 0.3 * l.y; }',
  '  else if (vKind >= 5) { // 一塊鋪地：5×5 格，每格最多一片，鋪幾成就留幾成',
  '    vec2 g = vQ * 2.5 + 2.5, c = floor(g), z = fract(g) * 2.0 - 1.0; float s = fract(sin(dot(c, vec2(12.9898, 78.233)) + vSoft * 91.7) * 43758.5453), s2 = fract(s * 57.31), s3 = fract(s * 911.7);',
  '    if (s > vA || length(c - 2.0) > 2.6) discard; z = mat2(cos(s2 * 6.2832), sin(s2 * 6.2832), -sin(s2 * 6.2832), cos(s2 * 6.2832)) * (z - vec2(s2 - 0.5, s3 - 0.5) * 0.4);',
  '    if (vKind == 5) { z /= 0.74; float e = z.x * z.x / (0.38 * (0.55 + 0.45 * (z.y * 0.5 + 0.5))) + z.y * z.y; a = 0.95 * (1.0 - smoothstep(0.8, 1.0, e)) * smoothstep(0.24, 0.36, length(z - vec2(0.0, 1.0))); col = mix(vec3(1.0, 0.9, 0.93), vec3(0.97, 0.6, 0.73), s3); }',
  '    else { vec2 l = leafAt(z / 0.9, fract(s3 * 37.0)); a = 0.95 * l.x; col = mix(vec3(0.62, 0.26, 0.1), vec3(0.86, 0.6, 0.2), s3) * (1.0 - 0.3 * l.y); } }',
  '  else { float n = texture(uNoise, vUV).r; a = vA * uMist.a * (1.0 - smoothstep(0.15, 1.0, length(vQ))) * smoothstep(0.25, 0.75, n); col = uMist.rgb; }',
  '  if (a <= 0.003) discard;',
  '  o = vec4(col * uTint * a, a);',
  '}',
].join(NL);

// 煙火：每發 1＋S 段（上升的火箭＋S 顆火花），每段 6 頂點；uB／uB2 每發一組（最多 8 發同時在空中）。
export const MAX_BURSTS = 8;
// ndc：R2（中控 12/10：俯視時只有角色一半大、抬頭幾乎看不見）——炸開半徑換算成畫面高度的固定比例（NDC 半徑），俯視、抬頭一樣大（約角色 2 倍以上）；
// flash：炸開那一下的閃光（秒、NDC 半徑）；width：線寬（參考像素：彩色、白色火藥、火箭）。
export const FIREWORK = Object.freeze({ rise: 9, life: 1.5, speed: Object.freeze([4, 7.5]), gravity: 4.5, drag: 1.1, white: 0.55, streak: 0.06, ndc: 0.38, flash: Object.freeze([0.3, 0.16]), width: Object.freeze([4.2, 2.6, 3.2]) });
// 最快那顆火花在 0.6 倍壽命（最亮、最看得到的時候）飛多遠（世界格，大小倍率 1）：burstAnchor 用它把 ndc 換成世界大小。
export const SPARK_REACH = FIREWORK.speed[1] * (1 - Math.exp(-FIREWORK.drag * FIREWORK.life * 0.6)) / FIREWORK.drag;
const FW = FIREWORK;
export const FIREWORK_VS = [
  '#version 300 es',
  'precision highp float; precision highp int;',
  'uniform mat4 uMV; uniform mat4 uP;',
  `uniform vec4 uB[${MAX_BURSTS}]; // (發射點 x, z, 地面高度（往上為正）, 發射後幾秒)`,
  `uniform vec4 uB2[${MAX_BURSTS}]; // (炸開高度, 顏色 1＋顏色 2×8, 世界大小倍率（burstAnchor 依距離換算）, 第幾發（種子：同一發的火花每幀一樣）)`,
  'uniform ivec2 uCount; // (幾發, 每發幾顆火花)',
  'uniform vec3 uV; // (畫布寬, 高, 每參考像素幾個裝置像素)',
  'out vec2 vQ; out vec4 vC; flat out float vRound;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }',
  'const vec3 PAL[6] = vec3[6](vec3(0.39, 0.63, 1.0), vec3(1.0, 0.39, 0.39), vec3(0.39, 1.0, 0.39), vec3(1.0, 1.0, 0.51), vec3(1.0, 0.51, 1.0), vec3(1.0, 1.0, 1.0)); // 原廠 PokJuk 5 色＋白色火藥',
  `const float RISE = ${f(FW.rise)}, LIFE = ${f(FW.life)}, S0 = ${f(FW.speed[0])}, S1 = ${f(FW.speed[1])}, G = ${f(FW.gravity)}, DRAG = ${f(FW.drag)}, WHITE = ${f(FW.white)}, STREAK = ${f(FW.streak)};`,
  `const float FLASH_T = ${f(FW.flash[0])}, FLASH_R = ${f(FW.flash[1])}, W_COL = ${f(FW.width[0])}, W_WHITE = ${f(FW.width[1])}, W_ROCKET = ${f(FW.width[2])};`,
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vC = vec4(0.0); vRound = 0.0; }',
  'vec4 clipOf(vec3 w) { return uP * uMV * vec4(w.x, -w.y, w.z, 1.0); }',
  'vec3 sparkAt(vec3 c, vec3 d, float sp, float t, float g) { float k = (1.0 - exp(-DRAG * t)) / DRAG; return c + d * sp * k - vec3(0.0, 0.5 * g * t * t, 0.0); } // 空氣阻力＋重力（原廠 vel.z -= 0.003／幀；重力跟大小倍率一起縮放，形狀不變）',
  'void main() {',
  '  int per = (uCount.y + 1) * 6, id = gl_VertexID, b = id / per, part = (id % per) / 6, c = id % 6;',
  '  if (b >= uCount.x) { hide(); return; }',
  '  vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);',
  '  vec4 B = uB[b], B2 = uB2[b]; float t = B.w, H = B2.x, asc = H / RISE; uint ui = uint(B2.w) * 7919u + uint(part) * 31u; int c1 = int(B2.y) % 8, c2 = int(B2.y) / 8;',
  '  vec3 base = vec3(B.x, B.z, B.y), top = base + vec3(0.0, H, 0.0);',
  '  vec3 head, tail; vec3 col; float a, wpx; vRound = 0.0;',
  '  if (part == 0 && t > asc) { // 炸開那一下的閃光（同一段頂點：火箭升到頂就換成閃光）',
  '    float te = t - asc; if (te > FLASH_T) { hide(); return; }',
  '    vec4 P = clipOf(top); if (P.w < 0.5) { hide(); return; }',
  '    float u = te / FLASH_T; gl_Position = P + vec4(q * vec2(FLASH_R * uV.y / uV.x, FLASH_R) * (0.6 + 0.6 * u) * P.w, 0.0, 0.0);',
  '    vQ = q; vRound = 1.0; vC = vec4(mix(vec3(1.0, 0.97, 0.9), PAL[c1], 0.35), 0.95 * (1.0 - u) * (1.0 - u)); return;',
  '  }',
  '  if (part == 0) { // 上升的火箭（原廠上升段；尾巴拉長）',
  '    if (t < 0.0) { hide(); return; }',
  '    head = base + vec3(0.0, RISE * t, 0.0); tail = base + vec3(0.0, RISE * max(t - 0.12, 0.0), 0.0);',
  '    col = vec3(1.0, 0.86, 0.6); a = 0.9; wpx = W_ROCKET;',
  '  } else {',
  '    float te = t - asc; uint s = ui + 101u;',
  '    float life = LIFE * (0.7 + 0.5 * hf(s + 5u)); if (te < 0.0 || te > life) { hide(); return; }',
  '    float z = hf(s) * 2.0 - 1.0, ang = 6.2832 * hf(s + 1u); vec3 d = vec3(sqrt(1.0 - z * z) * cos(ang), z, sqrt(1.0 - z * z) * sin(ang));',
  '    bool white = hf(s + 2u) < WHITE; float sp = (white ? 0.5 : 1.0) * mix(S0, S1, hf(s + 3u)) * B2.z;',
  '    head = sparkAt(top, d, sp, te, G * B2.z); tail = sparkAt(top, d, sp, max(te - STREAK * (white ? 0.5 : 1.0), 0.0), G * B2.z);',
  '    int ci = white ? 5 : (hf(s + 4u) < 0.5 ? c1 : c2);',
  '    float u = te / life; col = PAL[ci] * (white ? 1.0 : 1.25); a = (white ? 0.75 : 1.0) * pow(1.0 - u, 0.9) * (white ? 0.55 + 0.45 * step(0.5, fract(te * 23.0 + hf(s + 6u))) : 1.0); // 白色火藥閃爍',
  '    wpx = white ? W_WHITE : W_COL;',
  '  }',
  '  vec4 A = clipOf(head), Bt = clipOf(tail);',
  '  if (A.w < 0.5 || Bt.w < 0.5) { hide(); return; }',
  '  vec2 dd = (A.xy / A.w - Bt.xy / Bt.w) * uV.xy * 0.5; float n = length(dd); vec2 dir = n > 1e-3 ? dd / n : vec2(0.0, 1.0), side = vec2(-dir.y, dir.x);',
  '  float w = wpx * uV.z; vec4 pp = q.y < 0.0 ? Bt : A;',
  '  vec2 off = (side * q.x * w * 0.5 + dir * q.y * w * 0.5) / (uV.xy * 0.5) * pp.w;',
  '  gl_Position = pp + vec4(off, 0.0, 0.0); vQ = q; vC = vec4(col, a);',
  '}',
].join(NL);
export const FIREWORK_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in vec4 vC; flat in float vRound; out vec4 o;',
  'void main() { float r = length(vQ), a = vC.a * (vRound > 0.5 ? exp(-5.0 * r * r) * (1.0 - smoothstep(0.8, 1.0, r)) : (1.0 - smoothstep(0.2, 1.0, abs(vQ.x))) * mix(0.35, 1.0, vQ.y * 0.5 + 0.5)); if (a <= 0.003) discard; o = vec4(vC.rgb * a, a); } // 疊加（原廠 SRC_ALPHA, ONE）；閃光是圓的',
].join(NL);

// 這一刻在空中的發（最多 MAX_BURSTS）：bursts＝odin-gfx-sky fireworkBursts(show)，nowMs＝伺服器時刻；anchor(j)＝第 j 發的發射點（主角當時位置附近，原廠 :114-116）。
// heightOf(b)：這一發實際升多高（burstAnchor 的炸開高度；R2：抬頭鏡頭常把炸開點推到 30 格高，用排程的 11～18 格算升空時間，炸開 0.3 秒就被剔掉）。
export function activeBursts(bursts, nowMs, max = MAX_BURSTS, heightOf = b => b.height) {
  const out = [];
  for (const b of bursts ?? []) {
    const t = (nowMs - b.at) / 1000, asc = heightOf(b) / FIREWORK.rise;
    if (t >= 0 && t <= asc + FIREWORK.life * 1.2) out.push({ ...b, t });
    if (out.length >= max) break;
  }
  return out;
}

// 第一次看到這發時決定發射點（之後固定在世界上，同原廠「在主角附近」:114-116）：照這一刻的鏡頭，讓炸開點落在畫面上 (sx, sy)、離地 height 格。
// 原廠固定炸在主角頭上 8 格，手機直式鏡頭（尤其空拍機）常常在畫面外；所以沿那個畫面點的視線找「高度＝地面＋height」的位置（距離夾在 near～far 格；太近火花會佔滿畫面、像下雨）。
// view／proj：Legacy 的 modelView／projection（世界 y 往下為正）；groundUp＝主角腳下高度。回 [x, z, 發射點高度, 炸開高度, 世界大小倍率]；
// 大小倍率（R2）：最遠的火花投影到畫面上是 ndc（畫面高度的比例），不管鏡頭遠近、俯視或抬頭（clip w＝炸開點的眼睛深度）。
export function burstAnchor(view, proj, sx, sy, groundUp, height, near = 35, far = 70, ndc = FIREWORK.ndc) {
  const ex = sx / proj[0] + proj[8] / proj[0], ey = sy / proj[5] + proj[9] / proj[5]; // 視線（眼睛座標，往 −z）：odin-sky.mjs uRay 同一個式子
  const d = [0, 1, 2].map(i => view[i * 4] * ex + view[i * 4 + 1] * ey - view[i * 4 + 2]), n = Math.hypot(...d) || 1; // 轉回世界（R 的轉置）
  const t = view.subarray ? view : Float32Array.from(view), eye = [0, 1, 2].map(i => -(t[i * 4] * t[12] + t[i * 4 + 1] * t[13] + t[i * 4 + 2] * t[14]));
  const up = -d[1] / n, want = groundUp + height, eyeUp = -eye[1];
  let D = Math.abs(up) > 1e-3 ? (want - eyeUp) / up : far;
  if (!(D >= near && D <= far)) D = Math.min(far, Math.max(near, Number.isFinite(D) && D > 0 ? D : far));
  const x = eye[0] + d[0] / n * D, z = eye[2] + d[2] / n * D, top = eyeUp + up * D;
  const depth = -(t[2] * x + t[6] * -top + t[10] * z + t[14]); // 炸開點的眼睛深度（世界 y 往下：-top）
  return [x, z, Math.min(groundUp, top - 4), Math.max(4, top - Math.min(groundUp, top - 4)), ndc * Math.max(depth, 1) / Math.abs(proj[5]) / SPARK_REACH];
}

// gl、glState（odin-gfx trackGlState）、WebGL（Legacy Utils/WebGL.js）、Altitude（Legacy Map/Altitude.js）、noise（odin-gfx 的雜訊貼圖）。
export function installWeather({ gl, glState, WebGL, Altitude, noise, now = () => performance.now() }) {
  const flakeP = WebGL.createShaderProgram.call(WebGL, gl, FLAKE_VS, FLAKE_FS), fwP = WebGL.createShaderProgram.call(WebGL, gl, FIREWORK_VS, FIREWORK_FS), vao = gl.createVertexArray();
  const loc = new Map(), U = (p, name) => { let m = loc.get(p); if (!m) loc.set(p, m = new Map()); if (!m.has(name)) m.set(name, gl.getUniformLocation(p, name)); return m.get(name); };
  let amounts = { snow: 0, petal: 0, leaf: 0, mist: 0 }, last = null, height = null, hOrigin = [0, 0], counts = [0, 0, 0, 0], sparks = 0, bursts = 0, lying = 0, told = false, anchors = new Map(), showKey = null, rebuilds = 0, drawnBursts = [];
  const hBuf = new Float32Array(64 * 64);
  function heights(cx, cz) { // 主角周圍 64×64 格地面高度：主角離中心超過 16 格才重建（4096 次 getCellHeight，換圖或走遠一次）
    if (height && Math.abs(cx - hOrigin[0] - 32) < 16 && Math.abs(cz - hOrigin[1] - 32) < 16) return;
    const ox = Math.floor(cx) - 32, oz = Math.floor(cz) - 32, W = Altitude.width | 0, H = Altitude.height | 0;
    for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) { const x = ox + i, z = oz + j; hBuf[j * 64 + i] = x >= 0 && z >= 0 && x < W && z < H ? Altitude.getCellHeight(x, z) : 0; }
    if (!height) height = gl.createTexture();
    gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 64, 64, 0, gl.RED, gl.FLOAT, hBuf);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
    hOrigin = [ox, oz]; rebuilds++;
  }
  const saved = () => [gl.isEnabled(gl.BLEND), gl.isEnabled(gl.DEPTH_TEST), [...glState.blend], glState.program, glState.depthMask];
  const restore = ([blend, depth, func, prev, mask]) => { gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND); };
  function drawFlakes(plan, t) {
    counts = flakeCounts(plan.tier, amounts); lying = plan.lie?.[1] > 0.01 ? ART.lie[plan.tier] ?? 0 : 0;
    if (!counts[3] && !lying) return 0;
    const [cx, cz] = plan.center, g = Altitude.getCellHeight(Math.floor(cx), Math.floor(cz));
    heights(cx, cz);
    const s = saved();
    gl.useProgram(flakeP); gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(U(flakeP, 'uMV'), false, plan.view); gl.uniformMatrix4fv(U(flakeP, 'uP'), false, plan.proj);
    gl.uniform4f(U(flakeP, 'uT'), (t / 1000) % 3600, plan.wind[0], plan.wind[1], plan.art ?? 0); gl.uniform4f(U(flakeP, 'uC'), cx, cz, g, plan.water ?? -1e6);
    if (lying || plan.art || told) { told = Boolean(lying || plan.art); /* 平常是 0，不用每格送 */ gl.uniform4f(U(flakeP, 'uL'), lying, plan.lie?.[0] ?? 0, plan.art ? gustTravel((t / 1000) % 3600) : 0, plan.lie?.[1] ?? 0); gl.uniform1f(U(flakeP, 'uGo'), lying ? gustBurst((t / 1000) % 3600) : 0); }
    gl.uniform4i(U(flakeP, 'uN'), counts[0], counts[1], counts[2], counts[3]); gl.uniform2f(U(flakeP, 'uHO'), hOrigin[0], hOrigin[1]);
    gl.uniform3f(U(flakeP, 'uTint'), ...(plan.tint ?? [1, 1, 1])); gl.uniform4f(U(flakeP, 'uMist'), ...(plan.mist ?? [0.82, 0.84, 0.88, 0.32]));
    gl.activeTexture(gl.TEXTURE12); gl.bindTexture(gl.TEXTURE_2D, height); gl.uniform1i(U(flakeP, 'uH'), 12);
    gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D, noise); gl.uniform1i(U(flakeP, 'uNoise'), 13); gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); // 被房子擋住的看不到（同 #841 雨）
    gl.drawArrays(gl.TRIANGLES, 0, (counts[3] + lying) * 6);
    restore(s);
    return counts[3] + lying;
  }
  const ub = new Float32Array(MAX_BURSTS * 4), ub2 = new Float32Array(MAX_BURSTS * 4);
  function drawFireworks(plan) {
    const fw = plan.fireworks;
    bursts = 0; sparks = 0;
    if (!fw) { anchors = new Map(); showKey = null; return 0; }
    const key = `${fw.show.map}:${fw.show.slot}`;
    if (key !== showKey) { anchors = new Map(); showKey = key; }
    const list = activeBursts(fw.bursts, fw.nowMs, MAX_BURSTS, b => anchors.get(b.j)?.[3] ?? b.height), T = WEATHER_TIERS[plan.tier];
    if (!list.length || !T) return 0;
    ub.fill(0); ub2.fill(0);
    list.forEach((b, i) => {
      let a = anchors.get(b.j);
      if (!a || b.t < a[3] / FIREWORK.rise) { a = burstAnchor(plan.view, plan.proj, b.sx, b.sy, Altitude.getCellHeight(Math.floor(plan.center[0]), Math.floor(plan.center[1])), b.height); anchors.set(b.j, a); } // 發射點：升空時跟著鏡頭（換鏡頭也在畫面裡），炸開後固定在世界上
      ub.set([a[0], a[1], a[2], b.t], i * 4); ub2.set([a[3], b.color + b.color2 * 8, b.scale * a[4], b.j], i * 4);
    });
    if (anchors.size > 64) for (const j of anchors.keys()) { if (j < list[0].j) anchors.delete(j); }
    const s = saved(), cw = gl.canvas.width, ch = gl.canvas.height;
    gl.useProgram(fwP); gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(U(fwP, 'uMV'), false, plan.view); gl.uniformMatrix4fv(U(fwP, 'uP'), false, plan.proj);
    gl.uniform4fv(U(fwP, 'uB'), ub); gl.uniform4fv(U(fwP, 'uB2'), ub2); gl.uniform2i(U(fwP, 'uCount'), list.length, T.sparks); gl.uniform3f(U(fwP, 'uV'), cw, ch, ch / 844);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, list.length * (T.sparks + 1) * 6);
    restore(s);
    bursts = list.length; sparks = list.length * T.sparks; drawnBursts = list.map((b, i) => [...Array.from(ub.subarray(i * 4, i * 4 + 4), v => Math.round(v * 100) / 100), ub2[i * 4], Math.round(ub2[i * 4 + 2] * 1000) / 1000]); // 診斷：[x, z, 發射點高度, 秒, 炸開高度, 世界大小倍率]
    return bursts;
  }
  return {
    onMap() { amounts = { snow: 0, petal: 0, leaf: 0, mist: 0 }; last = null; if (height) gl.deleteTexture(height); height = null; anchors = new Map(); showKey = null; }, // Ground.init：新地圖
    amounts: () => ({ ...amounts }),
    // plan＝null 不畫（量照樣往 0 走）。plan：{ tier, target: { snow, petal, leaf, mist }, view, proj, center: [x, z], wind: [x, z], tint, mist: [r, g, b, a], fireworks: { show, bursts, nowMs } | null }
    frame(plan) {
      const t = now(), dt = last === null ? 0 : (t - last) / 1000; last = t;
      for (const k of KINDS) { const goal = plan?.target?.[k] ?? 0; amounts[k] = dt === 0 && plan ? goal : ramp(amounts[k], goal, dt); } // 進圖第一幀就是那一刻的量（同 #841 雨）
      // 花葉退出晴陰／排程或遇雨時立即消失；不能讓插值尾端和雨或原廠花葉重疊。
      if (!plan?.target?.petal) amounts.petal = 0;
      if (!plan?.target?.leaf) amounts.leaf = 0;
      counts = [0, 0, 0, 0]; bursts = 0; sparks = 0; lying = 0;
      if (!plan || !plan.view || !plan.proj || !plan.center) return 0;
      return drawFlakes(plan, t) + drawFireworks(plan);
    },
    diagnostics: () => ({ amounts: Object.fromEntries(KINDS.map(k => [k, +amounts[k].toFixed(3)])), counts: [...counts], lying, bursts, sparks, heightRebuilds: rebuilds, fireworks: drawnBursts.slice(0, 3) }),
  };
}

// 空拍機抬頭看到的天空（odin-sky.mjs setSkyLook）：這一刻台北的太陽方向、時段（白天藍、黃昏橘、夜裡深藍＋星星月亮）、雲量（陰天灰）。
// 原廠：Legacy Sky.js 只給 WeatherTable.sky 那十張天空圖一個固定藍＋地面高度的雲（:53-66、:120-124），其他圖清成黑色；沒有時段與天氣，所以這段是我們的。
// env＝odin-gfx-sky environment；sun＝odin-gfx.mjs sunL（夜裡是月亮的方向：太陽方位反過來、仰角 35°）。
const mix3 = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
import { caveNebula, wildNebula } from './odin-gfx-sky.mjs';
// place（12/17 cave-nebula）：{ map, cave（isCave）, night（nightOf）}。洞穴：深空＋那張洞穴的星雲，不看天氣與時刻（沒有藍天、雲、太陽）；
// 野外：look.nebula＝這張圖今晚的星雲（晴、少雲的夜才用，odin-sky.mjs photoOf）。
export const CAVE_LOOK = Object.freeze({ sun: Object.freeze([0, -1, 0]), zenith: Object.freeze([0.008, 0.01, 0.025]), horizon: Object.freeze([0.02, 0.024, 0.05]), cover: 0, night: 1, sunVisible: 0, cloud: 0, glow: Object.freeze([0, 0, 0]) }); // 太陽擺在正上方（看不到：sunVisible 0、glow 0），月亮因此在正下方（地平線以下只畫星雲）
export function skyLookOf(env, sun, place = null) {
  if (place?.cave === true) return { ...CAVE_LOOK, cave: true, nebula: caveNebula(place.map) };
  if (!env || env.indoor) return null; // 建築室內：原本的晴天
  const night = env.skyNight ?? env.tod.night, elev = env.sun.elev, // skyNight：日蝕讓地上暗下來、燈亮了，但天上還是白天那張照片
    cover = Math.min(1, Math.max(0, (env.weather.cloud - 0.42) / 0.5));
  const dusk = Math.exp(-(((elev - 2) / 7) ** 2)) * (1 - cover * 0.6); // 太陽在地平線附近：天邊橘紅
  const gray = [0.56, 0.6, 0.66].map(c => c * (1 - 0.8 * night));
  let zenith = mix3([0.17, 0.43, 0.86], [0.02, 0.035, 0.1], night), horizon = mix3([0.74, 0.87, 0.98], [0.07, 0.09, 0.17], night);
  horizon = mix3(horizon, [1.0, 0.6, 0.36], dusk * 0.75); zenith = mix3(zenith, [0.3, 0.32, 0.58], dusk * 0.35);
  zenith = mix3(zenith, gray, cover * 0.85); horizon = mix3(horizon, gray.map(c => c * 1.12), cover * 0.85);
  if (env.weather.smog > 0) { const s = [0.47, 0.43, 0.39].map(c => c * (1 - 0.7 * night)); zenith = mix3(zenith, s, 0.85 * env.weather.smog); horizon = mix3(horizon, s, 0.9 * env.weather.smog); } // 原廠 cloud3 灰褐
  const r = x => Math.round(x * 1000) / 1000; // cloud：雲的亮度，夜裡與黃昏變暗（黃昏不再純白，天邊橘光由 uGlow 染）
  return { sun: sun.map(r), zenith: zenith.map(r), horizon: horizon.map(r), cover: r(cover), night: r(night), sunVisible: elev > -3 ? env.sunShown ?? 1 : 0, cloud: r(Math.max(0.12, 1 - 0.85 * night) * (1 - 0.3 * cover) * (1 - 0.45 * dusk)), glow: [1.0, 0.5, 0.25].map(c => r(c * dusk)), nebula: place ? wildNebula(place.map, place.night) : null, strip: env.weather.strip > 0 ? [...mix3([0.93, 0.95, 0.9], [1, 0.74, 0.52], dusk * 0.7).map(c => r(c * (1 - 0.86 * night))), r(env.weather.strip)] : null, ...env.wash && { wash: env.wash } }; // strip：旋風烏雲下地平線的亮帶（odin-gfx-funnel.mjs stormWeather）
}
