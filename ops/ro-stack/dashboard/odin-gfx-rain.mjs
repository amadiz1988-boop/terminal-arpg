// G8L-211 雨（g211-gfx-rain R2）：我們自己的 GPU 雨，取代 R6～R10 的 260 條螢幕空間雨絲。使用者 12/10：「原廠比較吃效能、我們的可以優化得比較好，
// 就用我們自己的；但我們的雨比較不自然要再修正…要對標原廠，要比他們好。」
// 原廠對照（vendor/rbl/Renderer/Effects/RainWeather.js，Legacy 的雨）：
//   - 三層遠中近（:52-77 LAYERS，權重 55/30/15、速度、寬度、透明度）→ 照用同一組權重與速度（speedTick 每 25 ms 幾格 ×40＝每秒幾格）；寬度、透明度約原廠 ×1.4～1.6
//     （原廠是桌機寬鏡頭 DPR1 的值，手機直式近鏡頭看不見，R1 PLAN §6.2；R1 原型用 ×2.6 太粗）。
//   - 逆風生成（:711-716：生成點往上風移「落下時間×風」，落點不漂走）→ 同一條：每滴先決定落點，畫的時候位置＝落點 − 風 × 離落地還有幾秒。
//   - 依落下進度淡入（:1034-1044）、雨絲沿投影後的落下方向（:372-394 computeDropTilt）→ 同樣做，但在頂點著色器裡把落下前後兩點投影到畫面。
//   - 落地濺水（:999-1021：近 21%／中 13%／遠 7% 出一個面向鏡頭的圓點，畫面內每秒約 3～5 個）→ 每滴落地都出貼地水花環（平放在地面，鏡頭俯角自動壓扁），
//     一部分再彈起 2 顆小水珠；落在水窪（我們地面濕的水窪，odin-gfx-glsl.mjs 同一張雜訊圖）出雙環。
//   - 原廠落點只看地面（:718 Altitude.getCellHeight），雨會穿過屋頂、屋簷下照下 → 換圖時把模型三角形投到格子，得「頭上最高面」（buildSurface），
//     落點＝max(地面, 頭上最高面)：打在屋頂／樹冠上就停在那裡出小水花，屋簷下不淋雨。
//   - 原廠 CPU 每 25 ms 生 10 滴、每滴一次 SpriteRenderer.render（1100 次 draw call，R1 量到手機 CPU 4× 每幀 +15 ms）→ 我們每滴的位置全由 gl_VertexID＋時間＋
//     雜湊算出（NVIDIA SDK10「Rain」：雨在鏡頭周圍的盒子裡循環重用、全在 GPU），CPU 每幀只送幾個 uniform、一次 drawArrays。
// 為什麼不能直接用原廠的：原廠在我們手機近鏡頭下撒在 70 格半徑（:35）、雨絲顏色比白天地面暗（:1054）、寬度是桌機 DPR1 的值，畫面裡幾乎看不到（R1 PLAN §6.2）；
// 而且每滴一次 draw call＋每次 render 都 gl.isTexture（GPU 同步）讓手機每幀多 15 ms。伺服器真的送 EF_RAIN 時仍照原廠畫（odin-gfx.mjs rainPlan 看 vendorWeather）。
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

// 三層：weight／speed（格/秒）照原廠 LAYERS；width＝參考像素（手機 844 高的 CSS 像素，畫的時候乘「畫布高/844」）；box＝以主角為中心的半邊長（格，
// 遠層撒得廣、近層集中在主角附近）；top＝從落點往上幾格開始落（近層離鏡頭近，畫面上比較大、比較長）；ring＝貼地水花環半徑（格，大雨滴濺得大）。
export const RAIN = Object.freeze({
  layers: Object.freeze([
    Object.freeze({ weight: 0.55, speed: Object.freeze([14, 22]), width: Object.freeze([1.6, 2.4]), alpha: 0.42, box: 22, top: Object.freeze([14, 24]), ring: 0.2 }),
    Object.freeze({ weight: 0.3, speed: Object.freeze([22, 34]), width: Object.freeze([2.4, 3.4]), alpha: 0.55, box: 15, top: Object.freeze([16, 28]), ring: 0.28 }),
    Object.freeze({ weight: 0.15, speed: Object.freeze([34, 50]), width: Object.freeze([3.2, 4.6]), alpha: 0.7, box: 9, top: Object.freeze([20, 32]), ring: 0.36 }),
  ]),
  exposure: 0.075, // 雨絲長＝落速 × 曝光時間（Garg & Nayar 2006；原廠 lengthPx 22～78 是畫面固定長）
  windCells: 8, // 風力 1（odin-gfx-sky gust）＝每秒橫移幾格（原廠 WIND_STRENGTH_BASE 0.14 格/25 ms＝5.6 格/秒，:39）
  roofMin: 0.9, // 模型面離地超過幾格才算「頭上有東西」（低於這個是地面裝飾、台階）
  life: Object.freeze({ ground: 0.32, roof: 0.2, puddle: 0.6, droplet: 0.26 }), // 秒（原廠濺水 220 ms，:102）
  vertsPerDrop: 30, // 雨絲 6＋環 A 6＋環 B（水窪第二圈）6＋水珠 2×6
  // R3（使用者看 r2 樣片）：大雨時段雨絲加密約 1.5 倍、亮度提高，小雨不變。雨量 1＝雨、1.6＝暴雨（odin-gfx-sky WEATHER :92-93）；from～to 之間平滑加上去
  // （雨量是漸變的，一步跳 1.5 倍會讓一批雨滴在半空中憑空冒出來）。
  heavy: Object.freeze({ from: 1.2, to: 1.4, drops: 1.5, bright: 1.3 }),
  // R3：落地水花環在廣角下加大約 1.5 倍、近鏡頭不變。Legacy 鏡頭距離 Camera.zoom：預設 125（Preferences/Camera.js:20），最遠＝高度範圍 65 × MAX_ZOOM 5＝325
  // （Camera.js:27、:118、:427），中間線性。
  ringZoom: Object.freeze({ near: 125, far: 325, gain: 1.5 }),
  // R4 毛毛雨（雨量約 0.35，odin-gfx-sky WEATHER.drizzle）：雨絲細（×0.75）、短（×0.6）、半透明（×0.8；實機截圖 ×0.6／0.65 幾乎看不見），落地小環少一半、不彈水珠。雨量 ≤ from 全套用、≥ to 不套用
  // （中雨 1 的陣雨漂移下限 0.75 已經幾乎不套用），中間平滑。
  lite: Object.freeze({ from: 0.35, to: 0.8, width: 0.75, length: 0.6, alpha: 0.8, rings: 0.5 }),
  thunderMin: 0.6, // R4：這一級的雨量（未漂移）≥ 0.6 才打雷——雨、暴雨照原廠打；毛毛雨不打
  // R4 水窪起伏取樣：雜訊貼圖 G 通道（odin-gfx.mjs puddleTable）每格 1/768（最低一層起伏約 3 格一團），地面著色器與雨（水窪上的雙環）同一個式子。
  puddleScale: 1 / 768,
});
// R4 水窪：水位 pool（odin-gfx-sky pool：0 乾～1 滿）決定門檻，起伏 n 高過門檻的地方是水；pool 0 → 門檻 1（沒有水窪）、1 → 0.68（約 17% 的地面）。
// 邊緣 0.03 的軟邊；剛起的水窪（pool < 0.25）整體再淡一點，避免一冒出來就是深水。JS 與 GLSL 同一個式子（測試逐值比對）。
export const PUDDLE_LEVEL = Object.freeze({ dry: 1, full: 0.68, edge: 0.03 });
export function puddleMask(n, pool) {
  if (!(pool > 0)) return 0;
  const th = PUDDLE_LEVEL.dry + (PUDDLE_LEVEL.full - PUDDLE_LEVEL.dry) * Math.min(1, pool), u = Math.min(1, Math.max(0, (n - th) / PUDDLE_LEVEL.edge));
  return u * u * (3 - 2 * u) * Math.min(1, pool * 4);
}
export const PUDDLE_GLSL = `float g211Pud(float n, float pool) { if (pool <= 0.0) return 0.0; float th = ${PUDDLE_LEVEL.dry.toFixed(4)} + ${(PUDDLE_LEVEL.full - PUDDLE_LEVEL.dry).toFixed(4)} * min(1.0, pool); return smoothstep(th, th + ${PUDDLE_LEVEL.edge.toFixed(4)}, n) * min(1.0, pool * 4.0); }`;
export const PUDDLE_UV = `vec2(${RAIN.puddleScale.toFixed(8)})`;
// 降級：L0～L3（odin-gfx.mjs 的 LEVEL 1～3＋效能模式）。drops＝暴雨（雨量 1.6）時的滴數；droplets＝落地彈起水珠的機率；farRings＝遠層落地也出環；puddle＝水窪雙環。
export const RAIN_TIERS = Object.freeze([
  Object.freeze({ drops: 1600, droplets: 0.6, farRings: 1, puddle: 1 }),
  Object.freeze({ drops: 1100, droplets: 0.3, farRings: 1, puddle: 1 }),
  Object.freeze({ drops: 700, droplets: 0, farRings: 0, puddle: 1 }),
  Object.freeze({ drops: 420, droplets: 0, farRings: 0, puddle: 0 }),
]);
// level：odin-gfx.mjs LEVEL（1 全開、2 關技能光、3 原廠影子、4 全部原廠）。第 4 級不畫我們的雨（回原廠）；效能模式（低階機）直接 L3。
export function rainTier(level, performanceMode) {
  if (!(level >= 1) || level >= 4) return -1;
  if (performanceMode) return 3;
  return level - 1;
}
// 毛毛雨程度 0～1（雨量 ≤ lite.from 是 1、≥ lite.to 是 0）。
export function drizzleLite(amount) {
  const D = RAIN.lite, u = Math.min(1, Math.max(0, ((Number(amount) || 0) - D.from) / (D.to - D.from)));
  return 1 - u * u * (3 - 2 * u);
}
// 雨量漸變：畫出來的雨量往目標雨量走，變大每秒 +0.25（約 4 秒從無到中雨，原廠也是一滴一滴生出來、要落一陣子才滿）、變小每秒 −0.15（原廠停雨有 25 秒尾巴，:31）。
export function rampRain(now, target, dt) {
  const t = Math.max(0, Number(target) || 0), d = Math.min(1, Math.max(0, Number(dt) || 0));
  return now < t ? Math.min(t, now + 0.25 * d) : Math.max(t, now - 0.15 * d);
}
// 大雨的程度 0～1（雨量 ≤ heavy.from 是 0，≥ heavy.to 是 1）。
export function heavyRain(amount) {
  const H = RAIN.heavy, u = Math.min(1, Math.max(0, ((Number(amount) || 0) - H.from) / (H.to - H.from)));
  return u * u * (3 - 2 * u);
}
// 這一級、這個雨量要畫幾滴（陣風時雨幕變密，最多到這一級的上限；大雨再乘 heavy.drops）。
export function rainDrops(tier, amount, burst = 0) {
  const T = RAIN_TIERS[tier];
  if (!T || !(amount > 0.01)) return 0;
  return Math.round(Math.min(T.drops, T.drops * amount / 1.6 * (1 + 0.45 * Math.max(0, burst))) * (1 + (RAIN.heavy.drops - 1) * heavyRain(amount)));
}
// 雨絲透明度倍率：小雨淡一點（同 R2），大雨再亮 heavy.bright 倍。
export function rainAlpha(amount) {
  return Math.min(1, 0.55 + 0.45 * amount) * (1 + (RAIN.heavy.bright - 1) * heavyRain(amount)) * (1 - (1 - RAIN.lite.alpha) * drizzleLite(amount));
}
// 水花環放大倍率：鏡頭距離 zoom（Legacy Camera.zoom）近 1、廣角 ringZoom.gain。
export function ringScale(zoom) {
  const Z = RAIN.ringZoom, u = Math.min(1, Math.max(0, ((Number(zoom) || 0) - Z.near) / (Z.far - Z.near)));
  return 1 + (Z.gain - 1) * u;
}
// 陣風：底風（odin-gfx-sky gust，8～40 秒的慢起伏）之外，約每 10 秒一陣 2～4 秒的強風（平滑起落，0～1），雨絲跟著斜、雨幕變密。t 秒。
export function gustBurst(t) {
  const P = 10, k = Math.floor(t / P), r = Math.abs(Math.sin(k * 91.7) * 43758.5) % 1, start = k * P + r * 3, len = 2 + 2 * r, u = (t - start) / len;
  return u > 0 && u < 1 ? Math.sin(Math.PI * u) ** 2 : 0;
}

// 頭上最高面：回 Float32Array(W*H*2)，每格（高度往上為正, 是否屋頂／樹冠 1/0）。ground(i, j)＝第 i、j 格中心的地面高度（往上為正）；
// buffer＝Legacy Models.init 的頂點（每頂點 9 個 float，前 3 個是世界座標，y 往下為正；Map/Models.js）。三角形投到格子中心取最高面，
// 離地 ≥ RAIN.roofMin 才算。分片：每處理 slice 個三角形 yield 一次（換圖時在載入畫面切小段做，單段不超過 50 ms）。
export function* surfaceSteps(W, H, ground, buffer, slice = 600) {
  const out = new Float32Array(W * H * 2);
  for (let j = 0, k = 0; j < H; j++) { for (let i = 0; i < W; i++, k += 2) out[k] = ground(i, j); if (j % 16 === 15) yield; }
  yield;
  const n = buffer ? Math.floor(buffer.length / 27) : 0;
  for (let t = 0; t < n; t++) {
    if (t && t % slice === 0) yield;
    const v = t * 27, ax = buffer[v], ay = -buffer[v + 1], az = buffer[v + 2], bx = buffer[v + 9], by = -buffer[v + 10], bz = buffer[v + 11], cx = buffer[v + 18], cy = -buffer[v + 19], cz = buffer[v + 20];
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    const fx0 = Math.floor(Math.min(ax, bx, cx)), fx1 = Math.floor(Math.max(ax, bx, cx)), fz0 = Math.floor(Math.min(az, bz, cz)), fz1 = Math.floor(Math.max(az, bz, cz));
    if ((fx1 - fx0 + 1) * (fz1 - fz0 + 1) > 4096) continue; // 蓋住一大片的面（天空盒、水面，64×64 格以上）不算屋頂
    const x0 = Math.max(0, fx0), x1 = Math.min(W - 1, fx1), z0 = Math.max(0, fz0), z1 = Math.min(H - 1, fz1);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, pz = z + 0.5, l1 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / den, l2 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / den, l3 = 1 - l1 - l2;
      if (!(l1 >= -0.02 && l2 >= -0.02 && l3 >= -0.02)) continue; // 垂直的牆從上面看沒面積（den＝0 → NaN，也在這裡跳過）
      const h = l1 * ay + l2 * by + l3 * cy, k = (z * W + x) * 2;
      if (h > out[k] && (out[k + 1] > 0 || h - ground(x, z) >= RAIN.roofMin)) { out[k] = h; out[k + 1] = 1; }
    }
  }
  return out;
}
export function buildSurface(W, H, ground, buffer) {
  const it = surfaceSteps(W, H, ground, buffer, Infinity);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

// 著色器：每滴 30 個頂點（gl_VertexID → 第幾滴、哪一塊、四邊形哪個角），不用頂點緩衝。
// 每滴有自己的週期 P（落下時間 × 1.12～1.32）；週期 k 的落點由（滴號, k）雜湊出來，撒在以主角為中心、跟世界格子對齊的盒子裡（主角走動時雨不跟著平移）。
// 雨絲畫這一週期（落點 − 風 × τ，高度＝落點面 + 落速 × τ，τ＝離落地還有幾秒）；水花環與水珠畫上一週期的落地（落地後經過的秒數＝這一週期已過的時間）。
const L = RAIN.layers, f = x => Number(x).toFixed(4), arr = pick => `float[3](${L.map(l => f(pick(l))).join(', ')})`;
export const RAIN_VS = [
  '#version 300 es',
  'precision highp float; precision highp int; precision highp sampler2D;',
  'uniform mat4 uMV; uniform mat4 uP;',
  'uniform vec4 uT; // (秒, 風 x 格/秒, 風 z 格/秒, 雨絲透明度倍率)',
  'uniform vec4 uC; // (主角 x, 主角 z, 每參考像素幾個裝置像素, 鏡頭緯度)',
  'uniform vec2 uV; // 畫布寬高（裝置像素）',
  'uniform vec4 uTier; // (彈起水珠機率, 遠層出環, 水窪雙環, 水花環額外放大：近鏡頭 0、廣角 0.5)',
  'uniform sampler2D uSurf; uniform ivec2 uGrid; uniform sampler2D uNoise; uniform float uWet; // uWet：水窪水位（odin-gfx-sky pool）',
  'uniform float uLite; // 毛毛雨程度（drizzleLite）：雨絲細、短，小環少',
  PUDDLE_GLSL,
  'out vec2 vQ; out float vA; flat out int vKind;',
  'uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }',
  'float hf(uint x) { return float(hu(x) >> 8) / 16777216.0; }',
  `const float W0 = ${f(L[0].weight)}, W1 = ${f(L[0].weight + L[1].weight)};`,
  `const float SP0[3] = ${arr(l => l.speed[0])}, SP1[3] = ${arr(l => l.speed[1])}, WD0[3] = ${arr(l => l.width[0])}, WD1[3] = ${arr(l => l.width[1])};`,
  `const float AL[3] = ${arr(l => l.alpha)}, BX[3] = ${arr(l => l.box)}, TP0[3] = ${arr(l => l.top[0])}, TP1[3] = ${arr(l => l.top[1])}, RG[3] = ${arr(l => l.ring)};`,
  `const float EXPO = ${f(RAIN.exposure)}, LG = ${f(RAIN.life.ground)}, LR = ${f(RAIN.life.roof)}, LP = ${f(RAIN.life.puddle)}, LD = ${f(RAIN.life.droplet)};`,
  'vec4 clipOf(vec2 xz, float up) { return uP * uMV * vec4(xz.x, -up, xz.y, 1.0); } // 世界座標 y 往下為正（Legacy）',
  'void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vA = 0.0; vQ = vec2(0.0); vKind = 0; }',
  'void main() {',
  '  int id = gl_VertexID, part = (id % 30) / 6, c = id % 6; uint ui = uint(id / 30) * 16u;',
  '  vec2 q = c == 0 ? vec2(-1.0, -1.0) : c == 1 ? vec2(1.0, -1.0) : c == 2 ? vec2(1.0, 1.0) : c == 3 ? vec2(-1.0, -1.0) : c == 4 ? vec2(1.0, 1.0) : vec2(-1.0, 1.0);',
  '  float r0 = hf(ui), r1 = hf(ui + 1u), r2 = hf(ui + 2u), r3 = hf(ui + 3u), r4 = hf(ui + 4u), r5 = hf(ui + 5u);',
  '  int l = r0 < W0 ? 0 : r0 < W1 ? 1 : 2;',
  '  float v = mix(SP0[l], SP1[l], r1), top = mix(TP0[l], TP1[l], r2), fall = top / v, P = fall * (1.12 + 0.2 * r3);',
  '  float ph = uT.x / P + r4, cyc = floor(ph), cp = fract(ph);',
  '  float k = part == 0 ? cyc : cyc - 1.0; uint s = hu(ui + 7u + uint(max(k + 1.0, 0.0)) * 0x9e3779b9U);',
  '  float B = BX[l]; vec2 o = uC.xy - B, land = o + mod(vec2(hf(s), hf(s + 1u)) * 2.0 * B - o, 2.0 * B);',
  '  vec2 S = texelFetch(uSurf, clamp(ivec2(floor(land)), ivec2(0), uGrid - 1), 0).rg; // (落點面高度, 屋頂／樹冠)',
  '  vec2 wind = uT.yz;',
  '  if (part == 0) { // 雨絲：頭＝這一刻的位置，尾＝曝光時間之前的位置（動態模糊）',
  '    float tau = (1.0 - cp) * P; if (tau > fall) { hide(); return; }',
  '    float t2 = min(tau + EXPO * (1.0 - ' + f(1 - RAIN.lite.length) + ' * uLite), fall);',
  '    vec4 a = clipOf(land - wind * tau, S.x + v * tau), b = clipOf(land - wind * t2, S.x + v * t2);',
  '    if (a.w < 0.5 || b.w < 0.5) { hide(); return; }',
  '    vec2 d = (a.xy / a.w - b.xy / b.w) * uV * 0.5; float n = length(d); vec2 dir = n > 1e-3 ? d / n : vec2(0.0, -1.0), side = vec2(-dir.y, dir.x);',
  '    float w = mix(WD0[l], WD1[l], r5) * uC.z * (1.0 - ' + f(1 - RAIN.lite.width) + ' * uLite); vec4 p = q.y < 0.0 ? a : b;',
  '    vec2 off = (side * q.x * w * 0.5 + dir * -q.y * w * 0.5) / (uV * 0.5) * p.w;',
  '    gl_Position = p + vec4(off, 0.0, 0.0); vQ = q; vKind = 0;',
  '    vA = AL[l] * uT.w * smoothstep(0.0, 0.12, (fall - tau) / fall) * (0.9 + 0.1 * sin(uT.x * 9.0 + r5 * 40.0)); // 原廠依落下進度淡入（:1034）＋微閃（:1044）',
  '    return;',
  '  }',
  '  float age = cp * P; bool roof = S.y > 0.5;',
  '  float pud = roof || uTier.z < 0.5 ? 0.0 : g211Pud(textureLod(uNoise, land * ' + PUDDLE_UV + ', 0.0).g, uWet); // 和地面水窪同一張起伏圖、同一個式子（R4）',
  '  bool big = pud > 0.5;',
  '  if (part <= 2) { // 貼地水花環（水窪：兩圈，第二圈晚 0.3）',
  '    float life = big ? LP : roof ? LR : LG, u = age / life - (part == 2 ? 0.3 : 0.0);',
  '    if ((part == 2 && !big) || (l == 0 && uTier.y < 0.5) || u <= 0.0 || u >= 1.0 || hf(s + 9u) < ' + f(RAIN.lite.rings) + ' * uLite) { hide(); return; } // 毛毛雨小環少一半',
  '    float R = RG[l] * (1.0 + uTier.w) * (big ? 1.7 : roof ? 0.7 : 1.0) * (0.8 + 0.4 * r5) * (0.25 + 0.95 * sqrt(u));',
  '    gl_Position = clipOf(land + q * R, S.x + 0.02); gl_Position.z -= 0.02 / uC.w; // 往鏡頭推一點深度：照原廠 MagicTarget.vs（同影子 SHADOW_VS）',
  '    vQ = q; vKind = 1; vA = (big ? 0.55 : 0.75) * (1.0 - u) * (1.0 - u); return;',
  '  }',
  '  // 彈起的小水珠（皇冠濺水，Lagarde）：落地點往外拋物線，屋頂上彈得多一點',
  '  uint sd = s + uint(part) * 11u; float u = age / LD;',
  '  if (hf(sd + 3u) >= uTier.x * (roof ? 1.4 : 1.0) * (1.0 - uLite) || u >= 1.0 || l == 0) { hide(); return; } // 毛毛雨不彈水珠',
  '  float th = 6.2832 * hf(sd + 4u), hs = (0.7 + 0.9 * hf(sd + 5u)) * (0.6 + 0.3 * float(l)), up = (2.2 + 1.6 * hf(sd + 6u)) * (0.7 + 0.25 * float(l));',
  '  float y = up * age - 11.0 * age * age; if (y < 0.0) { hide(); return; } // 重力 22 格/秒²（和原廠雨速同一個誇張比例）',
  '  vec4 p = clipOf(land + vec2(cos(th), sin(th)) * hs * age, S.x + y); if (p.w < 0.5) { hide(); return; }',
  '  float w = (1.2 + 0.6 * float(l)) * uC.z;',
  '  gl_Position = p + vec4(q * w * 0.5 / (uV * 0.5) * p.w, 0.0, 0.0); vQ = q; vKind = 2; vA = 0.8 * (1.0 - u);',
  '}',
].join(NL);
export const RAIN_FS = [
  '#version 300 es',
  'precision highp float; in vec2 vQ; in float vA; flat in int vKind; out vec4 o; uniform vec3 uG211PTint; // 乘時段色（雨夜的雨不白得刺眼，同 R10 PARTICLE_FS）',
  'void main() {',
  '  float a;',
  '  if (vKind == 0) a = vA * (1.0 - smoothstep(0.25, 1.0, abs(vQ.x))) * mix(1.0, 0.3, vQ.y * 0.5 + 0.5); // 頭亮尾淡（原廠雨滴貼圖是 1×16 的透明度漸層，:121）',
  '  else if (vKind == 1) { float d = length(vQ); a = vA * exp(-pow((d - 0.8) / 0.11, 2.0)); }',
  '  else a = vA * (1.0 - smoothstep(0.3, 1.0, length(vQ)));',
  '  if (a <= 0.003) discard;',
  '  o = vec4((vKind == 0 ? vec3(0.86, 0.9, 0.96) : vec3(0.86, 0.91, 0.98)) * uG211PTint * a, a); // 中性灰白（R1：原廠 (0.6,0.72,1)×亮度比白天石板暗，看不見）',
  '}',
].join(NL);

// gl、glState（odin-gfx trackGlState：目前的程式、混色、深度寫入，畫完照原樣還回去）、WebGL（Legacy Utils/WebGL.js）、Altitude（Legacy Map/Altitude.js）、noise（odin-gfx 的雲／水窪雜訊貼圖）。
// later(fn)：分片排程（預設 setTimeout 0；換圖時在載入畫面上跑）；budgetMs：每片最多花幾毫秒（遠小於 50 ms 上限）。
export function installRain({ gl, glState, WebGL, Altitude, noise, now = () => performance.now(), later = fn => { setTimeout(() => fn(), 0); }, budgetMs = 12, needed = () => true }) { // needed()：這張圖用不用得到頭上最高面（不會下雨的圖不建：省 1～1.3 MB 與進圖那一段，12/24）
  const prog = WebGL.createShaderProgram.call(WebGL, gl, RAIN_VS, RAIN_FS), vao = gl.createVertexArray();
  const loc = new Map(), U = name => { if (!loc.has(name)) loc.set(name, gl.getUniformLocation(prog, name)); return loc.get(name); };
  let models = null, surf = null, grid = null, job = null, gen = 0, amount = 0, last = null, drawn = 0, ring = 1, lite = 0, stat = { ms: null, cells: 0, covered: 0, slices: 0, maxSliceMs: 0 };
  const free = () => { if (surf) gl.deleteTexture(surf); surf = null; grid = null; job = null; gen++; };
  function upload(W, H, data, t0, slices, maxSliceMs = 0) {
    surf = gl.createTexture(); gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, surf);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, W, H, 0, gl.RG, gl.FLOAT, data);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.activeTexture(gl.TEXTURE0);
    let covered = 0; for (let k = 1; k < data.length; k += 2) if (data[k] > 0) covered++;
    grid = [W, H]; stat = { ms: Math.round(now() - t0), cells: W * H, covered, slices, maxSliceMs: Math.round(maxSliceMs * 10) / 10 };
  }
  function start() { // 換圖（模型頂點到了）或第一次要畫雨時：建頭上最高面
    free();
    const W = Altitude.width | 0, H = Altitude.height | 0, buffer = models?.buffer ?? null, my = gen, t0 = now();
    models = null;
    if (!W || !H) { upload(1, 1, new Float32Array(2), t0, 0); return; } // 沒有地形資料：平地
    const it = surfaceSteps(W, H, (i, j) => Altitude.getCellHeight(i, j), buffer);
    let slices = 0, longest = 0;
    job = () => {
      if (my !== gen) return;
      const from = now(); slices++;
      for (;;) { const r = it.next(); if (r.done) { job = null; upload(W, H, r.value, t0, slices, Math.max(longest, now() - from)); return; } if (now() - from >= budgetMs) break; }
      longest = Math.max(longest, now() - from);
      later(job);
    };
    job();
  }
  return {
    onMap() { free(); models = null; amount = 0; last = null; }, // Ground.init：新地圖
    onModels(data) { if (!needed()) return; models = data; start(); }, // Models.init：模型頂點（只留到建完）
    amount: () => amount, surface: () => (grid ? { tex: surf, grid } : null), // surface：頭上最高面（odin-gfx-touch.mjs 也用這張：地高、有沒有屋頂）
    // plan＝null 不畫（雨量照樣往 0 走）。plan：{ tier, target, view, proj, center: [x, z], wind: [x, z], burst, tint, puddle, lat, zoom }
    frame(plan) {
      const t = now(), dt = last === null ? 0 : (t - last) / 1000; last = t;
      amount = dt === 0 && plan ? plan.target : rampRain(amount, plan ? plan.target : 0, dt); drawn = 0; // 進圖第一幀就是那一刻的雨量（到的時候已經在下），之後的變化才漸變
      if (!plan) return 0;
      if (!grid && !job && (plan.target > 0 || needed())) start(); // 不會下雨的圖：真的要下雨（強制天氣）才建
      const n = Math.round(rainDrops(plan.tier, amount, plan.burst) * (plan.share ?? 1)); // share：畫質平衡器（odin-balance.mjs rain）
      if (!grid || !n || !plan.view || !plan.proj || !plan.center) return 0;
      const T = RAIN_TIERS[plan.tier], cw = gl.canvas.width, ch = gl.canvas.height;
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.useProgram(prog); gl.bindVertexArray(vao);
      gl.uniformMatrix4fv(U('uMV'), false, plan.view); gl.uniformMatrix4fv(U('uP'), false, plan.proj);
      gl.uniform4f(U('uT'), (t / 1000) % 3600, plan.wind[0], plan.wind[1], rainAlpha(amount));
      gl.uniform4f(U('uC'), plan.center[0], plan.center[1], ch / 844, plan.lat || 60); gl.uniform2f(U('uV'), cw, ch);
      ring = ringScale(plan.zoom); gl.uniform4f(U('uTier'), T.droplets, T.farRings, T.puddle, ring - 1); gl.uniform2i(U('uGrid'), grid[0], grid[1]); gl.uniform1f(U('uWet'), plan.puddle ?? 0);
      lite = drizzleLite(amount); gl.uniform1f(U('uLite'), lite);
      gl.uniform3f(U('uG211PTint'), ...(plan.tint ?? [1, 1, 1]));
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, surf); gl.uniform1i(U('uSurf'), 10);
      gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.uniform1i(U('uNoise'), 11); gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); // 被房子擋住的雨看不到（原廠 :475 不測深度，雨畫在房子前面）
      gl.drawArrays(gl.TRIANGLES, 0, n * RAIN.vertsPerDrop); drawn = n;
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
      return n;
    },
    diagnostics: () => ({ amount: +amount.toFixed(3), drawn, heavy: +heavyRain(amount).toFixed(2), ring: +ring.toFixed(2), lite: +lite.toFixed(2), grid: grid ? [...grid] : null, building: Boolean(job), surface: { ...stat } }),
  };
}
