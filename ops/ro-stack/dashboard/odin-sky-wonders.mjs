// G8L-211 氣象藝術之二：天空奇觀——彩虹、極光、流星雨、日蝕、血月。只是觀賞，不碰遊戲狀態、不下載、不請求、沒有計時器。
// 樣貌：docs/WEATHER_REFERENCE_RESEARCH.md 第 7、8 節。原廠對照：RO 客戶端與 Legacy 的天空只有一個固定色和雲（Renderer/Effects/Sky.js），沒有這些現象，所以整份是我們的。
// 用法：const wonders = createWonders();
//   預報期可以先 wonders.prepare(gl, 'aurora')（只送出去編）；天空畫完的下一步 wonders.draw(gl, modelView, projection, { kind, strength, time, … })。
//   光照建議值 wonderLight({ kind, strength, … })：和 odin-gfx-sky.mjs timeOfDay 同名的倍率，乘上去就好；強度 0＝全部 1。
// 沒叫 draw、強度 0、條件不對（白天的極光、太高的太陽…）、或畫面裡沒有天空 → 一個 GL 呼叫都沒有，著色器也不編。
import { METEOR_MAX, BOW, CURTAIN, WONDER_SHADERS } from './odin-sky-wonders-glsl.mjs';

export const WONDERS = Object.freeze(['rainbow', 'aurora', 'meteors', 'eclipse', 'bloodmoon']);
export const LOOP = 1200; // 秒：動作每 20 分鐘繞回同一刻，接得起來。著色器只收繞回後的相位，所以伺服器時刻（很大的數）直接給也不會抖
export const AIR_TOP = 0.156; // 沒給 airTop 時的地平線空氣高度（同 odin-sky.mjs draw 裡沒有海的圖 near.top 的下限）
export const SUN_RADIUS = 1.5, MOON_RADIUS = 1.8; // 度。真的都約 0.26 度，在手機上只有幾個像素；放大到和 odin-sky.mjs 畫的月亮一樣大（cos⁻¹ 0.9995 ≈ 1.8 度）
const RAD = Math.PI / 180, clamp01 = x => Math.min(1, Math.max(0, x)), smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (x, other) => (Number.isFinite(x) ? x : other), unitOf = v => { const n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 方位、仰角（度；北＝0、東＝90）→ Legacy 的世界方向（上方＝-y），同 odin-gfx-sky.mjs sunVector
export const skyDirection = (elev, az) => [Math.sin(az * RAD) * Math.cos(elev * RAD), -Math.sin(elev * RAD), Math.cos(az * RAD) * Math.cos(elev * RAD)];
export const elevationOf = v => Math.asin(Math.min(1, Math.max(-1, -unitOf(v)[1]))) / RAD;

// ---- 看不看得到天空 ----
// 畫面上每一點的視線往上的量（沒正規化）是畫面座標的一次式 a·x + b·y + c → 只要看四個角；from＝有天空的最低一列（-1 最下、1 最上），整片朝下＝null
export function skyRows(m, p) {
  const up = i => -m[4 + i], a = up(0) / p[0], b = up(1) / p[5], c = up(0) * p[8] / p[0] + up(1) * p[9] / p[5] - up(2);
  if (Math.abs(a) + Math.abs(b) + c <= 0) return null;
  return b <= 1e-6 ? -1 : Math.max(-1, -(c + Math.abs(a)) / b);
}

// ---- 這一刻夠不夠條件（0～1）：太陽高度、夜多深、雲多少。排程的人可以先問，0 就不要排 ----
export function wonderGate(kind, { sun, moon, night = 0, cover = 0 } = {}) {
  const n = clamp01(num(night, 0)), clear = 1 - clamp01(num(cover, 0));
  if (kind === 'aurora' || kind === 'meteors') return smooth(0.45, 0.95, n) * clear ** 1.5;
  if (kind === 'rainbow') { const e = sun ? elevationOf(sun) : 20; return smooth(0.6, 0.1, n) * smooth(-1, 3, e) * smooth(41, 36, e); } // 太陽比 42 度高，主虹整圈在地平線下；雲多不擋（虹在雨幕上，比雲近）
  if (kind === 'eclipse') return smooth(0.5, 0.2, n) * smooth(0, 3, sun ? elevationOf(sun) : 45);
  if (kind === 'bloodmoon') return smooth(0.45, 0.9, n) * smooth(0, 3, moon ? elevationOf(moon) : 35);
  return 0;
}

// ---- 日蝕、月蝕的幾何 ----
const MOON = 1.045; // 月亮比太陽大一點點（日全蝕）
export const SHADOW = 2.65; // 地球影子的半徑（以月亮半徑為 1）
// 被遮住的面積比例（太陽半徑 1、月亮半徑 r、圓心距 d）
export function obscured(d, r = MOON) {
  if (d >= 1 + r) return 0;
  if (d <= Math.abs(r - 1)) return r >= 1 ? 1 : r * r;
  const a = Math.acos((d * d + 1 - r * r) / (2 * d)), b = Math.acos((d * d + r * r - 1) / (2 * d * r));
  return clamp01((a + r * r * b - 0.5 * Math.sqrt((-d + 1 + r) * (d + 1 - r) * (d - 1 + r) * (d + 1 + r))) / Math.PI);
}
// 強度 0～1＝遮了多少：0 剛碰到、1 正中央。leaving：過了最高點之後給 true，影子從另一邊離開（強度再由 1 回到 0）
export function eclipseState(strength, leaving = false) {
  const s = clamp01(num(strength, 0)), side = leaving ? -1 : 1, d = (1 + MOON) * (1 - s), covered = s > 0 ? obscured(d) : 0;
  return { moon: [side * d * 0.94, side * d * 0.34], moonRadius: MOON, covered, total: covered >= 1 ? 1 : 0.55 * smooth(0.988, 1, covered), bead: smooth(0.93, 0.985, covered) * smooth(1, 0.9985, covered), sky: s > 0 ? Math.max(0.1, (1 - covered) ** 0.34) : 1 }; // sky：眼睛覺得天空剩幾成亮（遮到八九成才明顯變暗；全食約一成）
}
export function bloodState(strength, leaving = false) {
  const s = clamp01(num(strength, 0)), go = (leaving ? -1 : 1) * (SHADOW + 1) * (1 - s), off = 0.55, d = Math.hypot(go, off); // 影子沿直線走過去，離月心最近時還偏 off：一側亮一點的銅橘、另一側更暗，才看得出是圓的；換邊那一刻位置相同，不會跳
  return { shadow: [go * 0.9 + off * 0.435, go * 0.435 - off * 0.9], shadowRadius: SHADOW, covered: s > 0 ? obscured(d, SHADOW) : 0, total: s > 0 ? smooth(SHADOW + 0.2, SHADOW - 1.1, d) : 0 };
}

// ---- 光照建議值 ----
const ONE = Object.freeze([1, 1, 1]);
export const NEUTRAL = Object.freeze({ sun: ONE, sky: ONE, tint: ONE, sprite: ONE, air: ONE, night: 0, stars: 0, sunVisible: 1 });
const mix3 = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
// sun／sky／tint／sprite：乘在 timeOfDay 同名的顏色上；air：乘在 airFog 的 rgb 上（地面遠處的霧跟著暗，和天空接得上）；night：和 tod.night 取大的那個（燈會亮）；
// stars：天空自己的星星可以亮多少；sunVisible：天空畫的太陽、玻璃光暈（刮痕、指紋、浮塵）剩多少；遮到一半就沒有：天一暗，玻璃上的白點看起來就像星星
export function wonderLight(o) {
  const s = clamp01(num(o?.strength, 0)) * (o && WONDERS.includes(o.kind) ? wonderGate(o.kind, o) : 0);
  if (s <= 0) return NEUTRAL;
  if (o.kind === 'eclipse') {
    const e = eclipseState(o.strength, o.leaving), gate = wonderGate('eclipse', o), k = (1 - e.sky) / 0.9 * gate; // 0 平常、1 全食
    return { sun: mix3(ONE, [0.20, 0.23, 0.34], k), sky: mix3(ONE, [0.42, 0.46, 0.62], k), tint: mix3(ONE, [0.50, 0.54, 0.72], k), sprite: mix3(ONE, [0.78, 0.80, 0.92], k), air: mix3(ONE, [0.62, 0.38, 0.29], k),
      night: 0.8 * smooth(0.55, 1, k), stars: e.total * gate, sunVisible: 1 - gate * smooth(0, 0.5, e.covered) };
  }
  if (o.kind === 'bloodmoon') {
    const k = bloodState(o.strength, o.leaving).total * wonderGate('bloodmoon', o); // 地面的紅比原本少三成：實錄是暗、星星多，不是一片紅（g211-weather-evidence/tables/血月.md 第 5 項）
    return { ...NEUTRAL, sun: mix3(ONE, [0.65, 0.44, 0.38], k), sky: mix3(ONE, [0.84, 0.77, 0.755], k), tint: mix3(ONE, [0.91, 0.83, 0.80], k), sprite: mix3(ONE, [0.98, 0.93, 0.91], k), air: mix3(ONE, [0.86, 0.72, 0.70], k), stars: k };
  }
  if (o.kind === 'aurora') return { ...NEUTRAL, sky: mix3(ONE, [0.96, 1.16, 1.03], s), tint: mix3(ONE, [0.98, 1.05, 1.0], s) };
  return NEUTRAL; // 彩虹、流星不改光
}

// ---- 流星 ----
// 同一刻每位玩家算出同一批（只看時間）。每一道「線」每隔幾秒一顆；第一道是少見的火流星。全部從同一個輻射點散開（英仙座流星雨那種透視）。
const LANES = [30, 64, 75, 80, 96, 120, 128, 150, 160, 192].map((every, i) => Object.freeze({ every, big: i === 0, gap: LOOP / every, off: i * 1.37 })); // every：20 分鐘裡幾次
const rnd = (a, b, c) => { let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b) ^ Math.imul(c + 3, 0xc2b2ae35); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
export const wrapTime = t => { const x = num(t, 0) % LOOP; return x < 0 ? x + LOOP : x; };
export const RADIANT = Object.freeze({ turn: 28, elev: 62 }), BEND = 0.12; // 輻射點：比觀賞方位偏右幾度、多高；每顆都是一條淺弧：從輻射點筆直出來，越走越往地面偏，走完偏掉長度的 12%（弧高＝長度的 3%，只彎一次）
// 這一刻天上的流星寫進 out（Float32Array，每顆 12 個數，格式見 METEOR_VS uMeteor），回傳幾顆。az：流星集中在哪個方位左右
export function activeMeteors(time, strength, az, out, own = false) { // own：火流星別人畫（odin-meteor-touch.mjs），這裡只剩一般的
  const now = wrapTime(time), radiant = skyDirection(RADIANT.elev, az + RADIANT.turn); let n = 0;
  for (let i = 0; i < LANES.length && n < METEOR_MAX; i++) {
    const lane = LANES[i]; if (own && lane.big) continue; const at = (now + lane.off) % LOOP, k = Math.floor(at / lane.gap), r = j => rnd(i, k, j);
    if (r(0) > (lane.big ? 0.25 + 0.75 * strength : strength) || (!lane.big && wrapTime(k * lane.gap - lane.off) % 30 > 14)) continue; // 強度＝出現的顆數；小的成串來：每 30 秒只有 14 秒有（安靜一陣、突然好幾顆）
    const size = r(7) ** 3, life = lane.big ? 1.15 + 0.5 * r(1) : 0.25 + 0.3 * r(1) + 0.25 * size, after = lane.big ? (r(2) > 0.66 ? 3.2 : 0.3) : 0.2, age = at - k * lane.gap - r(3) * (lane.gap - life - after); // 餘跡：火流星和少數亮的才有
    if (age < 0 || age > life + after) continue;
    const from = skyDirection(16 + 46 * r(4), az + (r(5) * 2 - 1) * (lane.big ? 14 : 34)), pole = unitOf(cross(radiant, from)), side = cross(pole, from), far = Math.acos(Math.min(1, Math.max(-1, dot(from, radiant)))), way = side; // way：沿大圓離開輻射點
    const long = (lane.big ? 20 : 5 + 8 * r(6) + 9 * size) * RAD * (0.45 + 0.55 * Math.sin(far)), run = Math.min(1, age / life), go = long * run, a = from, c = Math.cos(go), s = Math.sin(go), sign = dot(way, radiant) > 0 ? -1 : 1, low = pole[1] > 0 ? 1 : -1, sag = BEND * long * run * run, near = Math.cos(sag), off = Math.sin(sag) * low;
    const light = lane.big ? 1.15 : 0.5 + 0.6 * size, // size：多半又細又暗又短，偶爾一顆粗的亮的長的
      shine = age <= life ? light * smooth(0, 0.3, run) * (lane.big ? 1 : smooth(1, 0.72, run)) : 0, burst = lane.big ? Math.exp(-(((age - life * 0.86) / 0.11) ** 2)) : 0;
    const trail = after ? (lane.big ? 0.42 : 0.2) * smooth(0.15, 0.7, run) * (1 - smooth(life * 0.8, life + after, age)) : 0, j = n * 12;
    out[j] = a[0]; out[j + 1] = a[1]; out[j + 2] = a[2]; out[j + 3] = (lane.big ? 0.62 : 0.26 + 0.06 * r(8) + 0.14 * size) * RAD;
    for (let q = 0; q < 3; q++) out[j + 4 + q] = (a[q] * c + way[q] * sign * s) * near + pole[q] * off;
    out[j + 7] = shine; out[j + 8] = clamp01(1 - (lane.big ? 12 : 8) * RAD / Math.max(go, 1e-4)); out[j + 9] = trail; out[j + 10] = burst; out[j + 11] = low * sign * BEND * run / 4;
    n++;
  }
  return n;
}

// ---- 這一格要畫什麼（純計算，不碰 GL）：null＝什麼都不做 ----
// o：{ kind, strength 0～1, time 秒, sun／moon 方向（Legacy 世界座標，不必正規化）, night 0～1, cover 0～1, airTop 地平線空氣高度的正弦, toward 極光與流星朝哪個方位（度，預設北）, leaving }
export function wonderPlan(o, modelView, projection) {
  if (!o || !WONDERS.includes(o.kind) || !(o.strength > 0)) return null;
  const strength = clamp01(o.strength), gate = wonderGate(o.kind, o);
  if (gate <= 0.004) return null;
  const from = skyRows(modelView, projection);
  if (from === null) return null;
  const body = o.kind === 'bloodmoon' ? o.moon : o.sun, sun = unitOf(body ?? skyDirection(o.kind === 'rainbow' ? 20 : 40, 180));
  return { kind: o.kind, strength, gate, from, body: sun, phase: wrapTime(o.time) / LOOP, time: wrapTime(o.time), toward: num(o.toward, 0), air: Math.min(0.9, Math.max(0.02, num(o.airTop, AIR_TOP))), clear: 1 - 0.92 * clamp01(num(o.cover, 0)), night: clamp01(num(o.night, 0)), leaving: o.leaving === true,
    own: o.own === true, dim: clamp01(num(o.dim, 1)), double: clamp01(num(o.double, 1)), wipe: Math.max(0, num(o.wipe, 0)), side: o.side === -1 ? -1 : 1 }; // own、dim：流星雨互動給的（火流星它畫、暗流星看得到幾成）；double、wipe、side：彩虹的第二道多亮、從哪一端擦掉多少。都沒給＝原來的樣子
}
// 一個方向附近（半徑幾度的圓）有沒有進畫面：太陽、月亮不在畫面裡就不畫那一塊
export function discInView(m, p, d, radius) {
  const v = [0, 1, 2].map(i => m[i] * d[0] + m[4 + i] * d[1] + m[8 + i] * d[2]), s = Math.sin(Math.min(89, radius) * RAD);
  if (v[2] > s) return false; // 整塊在鏡頭後面
  for (const [i, k] of [[0, 0], [1, 5]]) for (const side of [1, -1]) { // 視錐左右上下四面，法線朝裡：side·x + w ≥ 0，w＝-z
    const a = side * p[k], b = side * p[8 + i] - 1;
    if ((a * v[i] + b * v[2]) / Math.hypot(a, b) < -s) return false;
  }
  return true;
}

const frameOf = d => { const up = Math.abs(d[1]) > 0.999 ? [0, 0, 1] : [0, -1, 0], right = unitOf(cross(d, up)), top = cross(right, d); return [...right, ...top, ...d]; }; // 右（方位增加的那邊）、上、朝它
export function createWonders() {
  let vao = null, polls = 0, failed = false;
  const programs = new Map(), view = new Float32Array(9), world = new Float32Array(9), stars = new Float32Array(METEOR_MAX * 12), counts = { compiled: 0, draws: 0 };
  const NEED = { rainbow: ['rainbow'], aurora: ['aurora'], meteors: ['meteors'], eclipse: ['dusk', 'sun'], bloodmoon: ['moon'] };
  function submit(gl, name) { // 送出去編，不等結果
    const src = WONDER_SHADERS[name], program = gl.createProgram(), parts = [[gl.VERTEX_SHADER, src.vertex], [gl.FRAGMENT_SHADER, src.fragment]].map(([type, text]) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(program, s); return s; });
    gl.linkProgram(program); counts.compiled++;
    programs.set(name, { program, parts, at: null });
  }
  function ready(gl, name) { // 編好了沒：顯示卡有平行編譯就問它、沒好先不畫（這一格少畫，不卡住）
    const p = programs.get(name);
    if (p.at) return true;
    const ext = gl.getExtension('KHR_parallel_shader_compile');
    if (ext && polls++ < 600 && !gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) throw new Error(`${name}: ${p.parts.map(s => gl.getShaderInfoLog(s)).join(' ')} ${gl.getProgramInfoLog(p.program)}`);
    for (const s of p.parts) gl.deleteShader(s);
    p.parts = []; p.at = Object.fromEntries(WONDER_SHADERS[name].uniforms.map(u => [u, gl.getUniformLocation(p.program, u)]));
    return true;
  }
  function aim(gl, name, projection, plan) {
    const { program, at } = programs.get(name);
    gl.useProgram(program); gl.uniform1f(at.uAir, plan.air);
    if (at.uProj !== undefined) { gl.uniformMatrix4fv(at.uProj, false, projection); gl.uniformMatrix3fv(at.uView, false, view); }
    return at;
  }
  const strip = (gl, n, many) => { counts.draws++; gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, n, many); };
  const PAINT = {
    rainbow(gl, projection, plan) {
      const at = aim(gl, 'rainbow', projection, plan), anti = plan.body.map(x => -x), k = plan.strength * plan.gate, low = smooth(22, 4, elevationOf(plan.body)); // 太陽越低光越暖：藍紫變弱
      gl.uniformMatrix3fv(at.uFrame, false, frameOf(anti)); gl.uniform3f(at.uAnti, ...anti);
      gl.uniform4f(at.uBow, 0.52 * k, 0.13 * k * plan.double, 0.15 * k, 0.075 * k); gl.uniform2f(at.uWipe, plan.wipe, plan.side); gl.uniform3f(at.uTint, 1, 0.97 - 0.10 * low, 0.92 - 0.28 * low);
      strip(gl, BOW.sectors * 2 + 2, 1);
    },
    aurora(gl, projection, plan) {
      const at = aim(gl, 'aurora', projection, plan), a = plan.toward * RAD;
      gl.uniform4f(at.uPhase, plan.phase * 2 * Math.PI, plan.phase, plan.strength * plan.gate, 0); gl.uniform2f(at.uToward, Math.sin(a), Math.cos(a));
      strip(gl, CURTAIN.columns * 2 + 2, CURTAIN.layers);
    },
    meteors(gl, projection, plan) {
      const n = activeMeteors(plan.time, plan.strength, plan.toward, stars, plan.own);
      if (!n) return;
      for (let i = 0; i < n; i++) for (const j of [7, 9, 10]) stars[i * 12 + j] *= plan.gate * plan.dim;
      const at = aim(gl, 'meteors', projection, plan);
      gl.uniform4fv(at.uMeteor, stars, 0, n * 12); gl.uniform2f(at.uLens, projection[5] / projection[0], projection[5]);
      strip(gl, 4, n);
    },
    eclipse(gl, projection, plan, modelView) {
      const e = eclipseState(plan.strength, plan.leaving), sky = 1 - (1 - e.sky) * plan.gate, at = aim(gl, 'dusk', projection, plan);
      gl.uniform1f(at.uFrom, plan.from); gl.uniform4f(at.uRay, 1 / projection[0], 1 / projection[5], projection[8] / projection[0], projection[9] / projection[5]); gl.uniformMatrix3fv(at.uToWorld, false, world);
      gl.uniform3f(at.uBody, ...plan.body); gl.uniform4f(at.uDusk, sky, plan.gate * smooth(0.55, 0.1, e.sky), e.total * plan.gate * plan.clear, 0.75 * smooth(0.6, 1, e.covered) * plan.gate);
      strip(gl, 4, 1);
      disc(gl, 'sun', projection, plan, modelView, SUN_RADIUS, 8, [...e.moon, e.moonRadius, e.total], [Math.sqrt(1 - e.covered), sky], [...e.moon.map(x => -x / (Math.hypot(...e.moon) || 1)), e.bead]);
    },
    bloodmoon(gl, projection, plan, modelView) {
      const b = bloodState(plan.strength, plan.leaving);
      disc(gl, 'moon', projection, plan, modelView, MOON_RADIUS, 5, [...b.shadow, b.shadowRadius, b.total], [0.34 * (1 - 0.62 * b.total), 1]);
    },
  };
  function disc(gl, name, projection, plan, modelView, radius, half, state, [glow, sky], bead = null) { // half：方形半寬是圓盤半徑的幾倍
    if (!discInView(modelView, projection, plan.body, radius * half * 1.42)) return;
    const at = aim(gl, name, projection, plan), size = Math.tan(radius * RAD);
    gl.uniformMatrix3fv(at.uFrame, false, frameOf(plan.body)); gl.uniform1f(at.uHalf, size * half); gl.uniform1f(at.uSize, size);
    gl.uniform4f(at.uSun, ...state); gl.uniform4f(at.uShow, glow, sky, plan.gate * plan.clear, half);
    if (bead) gl.uniform3f(at.uBead, ...bead);
    strip(gl, 4, 1);
  }
  return {
    // 預報期先把著色器送出去編（不等）；不叫也可以，第一次畫時才編
    prepare(gl, kind) { if (!failed) for (const name of NEED[kind] ?? []) if (!programs.has(name)) submit(gl, name); },
    // 天空畫完、模型畫之前。Legacy 的狀態（深度測試 LEQUAL、寫深度、混色 SRC_ALPHA／ONE_MINUS_SRC_ALPHA）原樣還回去。回傳這一格有沒有畫
    draw(gl, modelView, projection, o) {
      if (failed) return false;
      const plan = wonderPlan(o, modelView, projection);
      if (!plan) return false;
      try {
        this.prepare(gl, plan.kind);
        for (const name of NEED[plan.kind]) if (!ready(gl, name)) return false;
      } catch (error) { failed = true; globalThis.console?.warn?.('Odin sky wonders unavailable', error); return false; }
      for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) { view[col * 3 + row] = modelView[col * 4 + row]; world[col * 3 + row] = modelView[row * 4 + col]; }
      vao ??= gl.createVertexArray(); // 空的：沒有任何頂點資料，也不動 Legacy 預設那一個
      const before = counts.draws, plain = plan.kind === 'eclipse' || plan.kind === 'bloodmoon';
      gl.bindVertexArray(vao); gl.depthMask(false);
      // 結果＝光 ×（1－底下）＋ 底下 × 透過率：亮的雲上自然變淡、不會爆白，也能把天空壓暗。日月有自己的實心圓盤，光直接加。畫布的透明度不動
      gl.blendFuncSeparate(plain ? gl.ONE : gl.ONE_MINUS_DST_COLOR, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
      PAINT[plan.kind](gl, projection, plan, modelView);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(true); gl.bindVertexArray(null);
      return counts.draws > before;
    },
    contextRestored() { programs.clear(); vao = null; polls = 0; failed = false; }, // 換了新的 WebGL 環境：下一次畫時重編
    free(gl) { for (const { program, parts } of programs.values()) { for (const s of parts) gl.deleteShader(s); gl.deleteProgram(program); } programs.clear(); if (vao) gl.deleteVertexArray(vao); vao = null; }, // 事件結束：全部還給顯示卡
    diagnostics: () => ({ ...counts, programs: [...programs.keys()], failed }),
  };
}
