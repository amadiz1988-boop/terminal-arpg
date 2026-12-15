// G8L-211 空拍機體感（drone-gyro；使用者 12/10「歪手機轉鏡頭」）：純計算 odin-drone.mjs 的 gyroRates／tighten／createGyro／turn，經過真的 createDrone（雲台 follow：
// 限速限加速度、roll 0）看畫面。餵合成的 rotationRate 序列（60 Hz）、假時鐘，沒有瀏覽器、沒有牆鐘。下半部：同一張規則表在記憶體內殺變異（data: URL，不寫檔，LESSONS C8）。
// 期望值出處（不是程式自己的常數）：
//   - 手機轉 θ（繞世界「上」）→ 鏡頭偏航 θ×靈敏度：GyroWiki「natural sensitivity」（1＝實際轉 37.5° 鏡頭也轉 37.5°）；方向照「魔術窗」：手機背面朝哪、鏡頭就轉向哪（往左轉＝畫面往左）。
//   - Player space：GyroWiki blog:player-space-gyro-and-alternatives-explained（以重力定義偏航；躺著、斜拿時繞世界「上」轉一樣是偏航；繞螢幕法線的 roll 在直立時不轉鏡頭）。
//   - 靜止手抖畫面偏差 ≤ 1 px：工作單驗收；手抖模型＝慢晃 0.5 Hz ±0.1°＋生理顫抖 10 Hz ±0.03°（≈1.3°/s RMS，手機靜持陀螺儀文獻量級 0.5～1.5°/s，INFERENCE）＋雜訊 σ 0.3°/s（固定亂數種子）。
//   - 直式／橫式：W3C DeviceOrientation 裝置座標（x 右、y 上、z 出螢幕；rotationRate.beta/gamma/alpha 繞 x/y/z）＋ screen.orientation.angle（逆時針轉 90＝橫式），
//     測試自己用旋轉矩陣把「螢幕座標的轉動」換回裝置座標（獨立於產品的 toScreen）。
//   - 限速限加速度照舊：DRONE.yawRate 30°/s、turnAccel 60°/s²（R3 ×1.5；原 20／40）（既有雲台的上限，GUIDE §3／§9.1）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import * as real from '../ops/ro-stack/dashboard/odin-drone.mjs';

const DEG = Math.PI / 180, W = 390, H = 844, HZ = 60, STEP = 1000 / HZ;
const world = () => ({ ground: () => 0, pillar: () => -Infinity, topMax: -Infinity, box: { x0: 0, y0: 0, x1: 1000, y1: 1000 }, gMax: 0 });
// 螢幕座標的向量 → 裝置座標（螢幕＝裝置繞 z 轉 angle；反過來轉 −angle）
const toDevice = ([x, y, z], angle) => { const a = -angle * DEG, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c, z]; };
const rate = ([x, y, z]) => ({ beta: x, gamma: y, alpha: z });
// 姿勢：螢幕座標裡的「上」→ 裝置座標的上 → beta/gamma（upOf 的反函數，測試自己解：up＝(−sinγcosβ, sinβ, cosγcosβ)）
function pose(upScreen, angle) {
  const [ux, uy, uz] = toDevice(upScreen, angle), beta = Math.atan2(uy, Math.hypot(ux, uz)) / DEG;
  let b = beta, g = Math.atan2(-ux, uz) / DEG;
  if (uz < 0 && Math.abs(ux) < 1e-9) { b = 180 - beta; g = 0; } // 螢幕朝下（躺著舉在臉上）：β 過 90°、γ 0
  return { beta: b, gamma: g };
}
// 假頁面：一支手機（createGyro）＋空拍機（createDrone），同頁面的接法（odin-fullscreen.mjs onMotion：motion → turn，累計給歸零用）。
// spin(t 秒) 回傳「螢幕座標」的角速度（°/s），換回裝置座標後送進去。回傳每一幀的 view。
function fly(mod, { sens = 1, angle = 0, up = [0, 1, 0], spin, T = 5, orient = true, yaw = 0, pitch = 230, drag = null }) {
  const d = mod.createDrone({ world, aspect: () => W / H }), g = mod.createGyro(sens), p = pose(up, angle), sum = [0, 0], views = [];
  d.start([500, 500, 30], yaw, pitch, 1000);
  if (orient) g.orient(p.beta, p.gamma);
  for (let k = 1; k <= T * HZ; k++) {
    const t = 1000 + k * STEP, w = toDevice(spin((k * STEP) / 1000), angle);
    const got = d.turn(...g.motion(rate(w), t, angle)); sum[0] += got[0]; sum[1] += got[1];
    if (drag) drag(d, k);
    views.push(d.frame(t).view);
  }
  return { d, views, sum, last: () => d.frame(1000 + T * HZ * STEP + STEP).view };
}
const bearing = v => { const f = v.aim.map((a, i) => a - v.eye[i]), n = Math.hypot(...f); return { yaw: Math.atan2(-f[0], f[1]) / DEG, pitch: 180 + Math.asin(-f[2] / n) / DEG }; };
// 針孔投影（獨立寫：roll 0 時右向量＝f × ẑ），回傳畫面像素
function px(view, p) {
  const f = view.aim.map((a, i) => a - view.eye[i]), n = Math.hypot(...f); f.forEach((_, i) => { f[i] /= n; });
  const r = [f[1], -f[0], 0], rn = Math.hypot(r[0], r[1]); r[0] /= rn; r[1] /= rn;
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]], d = p.map((c, i) => c - view.eye[i]);
  const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2], tV = Math.tan(22.5 * DEG), tH = tV * (W / H);
  return [((d[0] * r[0] + d[1] * r[1]) / z / tH) * (W / 2), ((d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / z / tV) * (H / 2)];
}
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);
// 固定種子亂數（mulberry32）＋ Box-Muller
function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shaky(seed) {
  const r = rng(seed), gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const sway = (t, ph) => 0.1 * 2 * Math.PI * 0.5 * Math.cos(2 * Math.PI * 0.5 * t + ph), trem = (t, ph) => 0.03 * 2 * Math.PI * 10 * Math.cos(2 * Math.PI * 10 * t + ph);
  return t => [sway(t, 0) + trem(t, 1) + 0.3 * gauss(), sway(t, 2) + trem(t, 3) + 0.3 * gauss(), sway(t, 4) + trem(t, 5) + 0.3 * gauss()];
}
// 轉 θ 度：用 1 秒等速（之前之後靜止）
const turnBy = (axis, deg, at = 0.2) => t => (t >= at && t < at + 1 ? axis.map(c => c * deg) : [0, 0, 0]);
const ORIENTATIONS = [['直式', 0, [0, 1, 0]], ['橫式（逆時針 90）', 90, [0, 1, 0]], ['橫式（順時針 90）', 270, [0, 1, 0]], ['橫式 −90 寫法', -90, [0, 1, 0]]];

export const GYRO_RULES = [
  ['G1 靜止手抖：直式與橫式、靈敏度 0.5 與預設 1、10 個亂數種子，10 秒內畫面中心那一點偏差 ≤ 1 px', mod => {
    for (const [name, angle] of [['直式', 0], ['橫式', 90]]) for (const sens of [0.5, 1]) for (let seed = 1; seed <= 10; seed++) {
      const { views } = fly(mod, { sens, angle, spin: shaky(seed), T: 10 }), v0 = views[0], f = v0.aim.map((a, i) => a - v0.eye[i]), P = v0.eye.map((e, i) => e + f[i] * 5);
      const c = px(v0, P); let worst = 0;
      for (const v of views) { const q = px(v, P); worst = Math.max(worst, Math.hypot(q[0] - c[0], q[1] - c[1])); }
      assert.ok(worst <= 1, `${String(name)} 靈敏度 ${sens} 種子 ${seed}：手抖畫面偏差 ${worst.toFixed(3)} px > 1`);
    }
  }],
  ['G2 轉 30°（繞世界上方，往左）→ 鏡頭偏航 +30°×靈敏度（往左）、俯仰不動；靈敏度 0.5／1／2', mod => {
    for (const sens of [0.5, 1, 2]) {
      const { last } = fly(mod, { sens, spin: turnBy([0, 1, 0], 30), T: 8 }), b = bearing(last());
      near(wrap(b.yaw), 30 * sens, 0.3, `靈敏度 ${sens} 偏航`); near(b.pitch, 230, 0.05, `靈敏度 ${sens} 俯仰`);
    }
  }],
  ['G3 往後仰 20°（繞螢幕 x，手機頂端朝自己）→ 抬頭 20°（俯仰 −20，Legacy 寫法 180 平視），偏航不動', mod => {
    const { last } = fly(mod, { spin: turnBy([1, 0, 0], 20), T: 6 }), b = bearing(last());
    near(b.pitch, 210, 0.3, '俯仰'); near(wrap(b.yaw), 0, 0.05, '偏航');
  }],
  ['G4 直式／橫式（0、90、270、−90）：繞世界上方轉 30° 都是偏航 +30、往後仰 20° 都是抬頭 20', mod => {
    for (const [name, angle, up] of ORIENTATIONS) {
      const a = bearing(fly(mod, { angle, up, spin: turnBy(up, 30), T: 8 }).last()), b = bearing(fly(mod, { angle, up, spin: turnBy([1, 0, 0], 20), T: 6 }).last());
      near(wrap(a.yaw), 30, 0.3, `${String(name)} 偏航`); near(a.pitch, 230, 0.05, `${String(name)} 偏航時俯仰`);
      near(b.pitch, 210, 0.3, `${String(name)} 俯仰`); near(wrap(b.yaw), 0, 0.05, `${String(name)} 俯仰時偏航`);
    }
  }],
  ['G5 Player space：斜拿（後仰 45°）、躺著（螢幕朝下舉在臉上）、往前趴（螢幕朝上 45°）繞世界上方轉 30° 都是偏航 +30；直立時繞螢幕法線轉（roll）不轉鏡頭', mod => {
    for (const [name, up] of [['斜拿 45°', [0, Math.SQRT1_2, Math.SQRT1_2]], ['躺著', [0, 0, -1]], ['趴著 45°', [0, Math.SQRT1_2, -Math.SQRT1_2]], ['平放', [0, 0, 1]]]) for (const angle of [0, 90]) {
      const b = bearing(fly(mod, { angle, up, spin: turnBy(up, 30), T: 8 }).last());
      near(wrap(b.yaw), 30, 0.3, `${String(name)}（螢幕 ${String(angle)}）偏航`); near(b.pitch, 230, 0.05, `${String(name)}（螢幕 ${String(angle)}）俯仰`);
    }
    const roll = bearing(fly(mod, { spin: turnBy([0, 0, 1], 30), T: 6 }).last());
    near(wrap(roll.yaw), 0, 0.05, '直立 roll 偏航'); near(roll.pitch, 230, 0.05, '直立 roll 俯仰');
  }],
  ['G5b relax 1.41（GyroWiki：約 45° 的緩衝）：後仰 30°／45° 拿著、繞手機自己的 y 軸轉 30° 仍是偏航 ≈ 30；後仰 60° 只剩 30·cos60°·1.41；側傾 20° 往後仰 20°（含同時 roll）不變偏航', mod => {
    for (const tilt of [30, 45, 60]) {
      const up = [0, Math.cos(tilt * DEG), Math.sin(tilt * DEG)], want = 30 * Math.min(1, Math.cos(tilt * DEG) * 1.41);
      near(wrap(bearing(fly(mod, { up, spin: turnBy([0, 1, 0], 30), T: 8 }).last()).yaw), want, 0.3, `後仰 ${String(tilt)}° 本機 y 軸轉`);
    }
    const side = [Math.sin(20 * DEG), Math.cos(20 * DEG), 0], b = bearing(fly(mod, { up: side, spin: turnBy([1, 0, 0], 20), T: 6 }).last());
    near(wrap(b.yaw), 0, 0.05, '側傾 20° 俯仰時偏航'); near(b.pitch, 210, 0.3, '側傾 20° 俯仰');
    const c = bearing(fly(mod, { up: side, spin: turnBy([1, 0, 1], 20), T: 6 }).last()); // 內積只取 yaw、roll 兩軸：俯仰軸上的「上」分量不算進偏航
    near(wrap(c.yaw), 0, 0.05, '側傾 20° 俯仰＋roll 時偏航'); near(c.pitch, 210, 0.3, '側傾 20° 俯仰＋roll 時俯仰');
  }],
  ['G6 還沒收到方向（deviceorientation 沒到）：當作直立，繞螢幕 y 轉 30° 是偏航 +30', mod => {
    near(wrap(bearing(fly(mod, { orient: false, spin: turnBy([0, 1, 0], 30), T: 8 }).last()).yaw), 30, 0.3, '偏航');
  }],
  ['G7 tightening（GyroWiki GetTightenedInput）：門檻 8°/s 以下按 |v|÷8 壓低（2°/s → 0.5），以上原樣、在門檻連續；比門檻的大小可另給；快轉沒有延遲（第一筆就是全量）', mod => {
    assert.deepEqual(mod.tighten(2, 0), [0.5, 0]); assert.deepEqual(mod.tighten(0, -4), [0, -2]);
    assert.deepEqual(mod.tighten(30, 4), [30, 4]); near(mod.tighten(7.999, 0)[0], 8, 0.01, '門檻下緣'); assert.deepEqual(mod.tighten(8, 0), [8, 0]);
    assert.deepEqual(mod.tighten(3, 4), [1.875, 2.5], '用兩軸合起來的大小（3,4 → 5）'); assert.deepEqual(mod.tighten(6, 8), [6, 8]);
    assert.deepEqual(mod.tighten(3, 0, 4), [1.5, 0], '給的大小 4'); assert.deepEqual(mod.tighten(3, 0, 8), [3, 0], '給的大小到門檻');
    const slow = mod.createGyro(1); slow.orient(90, 0); slow.motion(rate([0, 0, 0]), 0, 0);
    let got = 0; for (let k = 1; k <= 600; k++) got = slow.motion(rate([0, 2, 0]), k * STEP, 0)[0];
    near(got * HZ, 0.5, 0.01, '穩定 2°/s 久了（平均追上）→ 0.5°/s');
    const tilt = mod.createGyro(1); tilt.orient(90, 0); tilt.motion(rate([0, 0, 0]), 0, 0); let gp = 0;
    for (let k = 1; k <= 600; k++) gp = tilt.motion(rate([2, 0, 0]), k * STEP, 0)[1];
    near(-gp * HZ, 0.5, 0.01, '只有俯仰 2°/s 也一樣（平均看兩軸）');
    near(slow.motion(rate([0, 15, 0]), 601 * STEP, 0)[0] * HZ, (15 * (2 + 13 * (1 - Math.exp(-1 / HZ / 0.25)))) / 8, 0.05, '15°/s（< 16）看平均：平均 2 往 15 追一步（0.25 秒時間常數）');
    const g = mod.createGyro(1); g.orient(90, 0); g.motion(rate([0, 0, 0]), 0, 0);
    near(g.motion(rate([0, 60, 0]), 1000 / 60, 0)[0], 1, 1e-9, '60°/s 第一個 1/60 秒就是 1°');
  }],
  ['G8 時間：第一筆只記時間（0）；間隔照時間戳；間隔 > 0.25 秒當重新開始（0，不補算）；時間倒退算 0；沒資料（null）不記時間', mod => {
    const g = mod.createGyro(1); g.orient(90, 0);
    assert.deepEqual(g.motion(rate([0, 30, 0]), 5000, 0).map(Math.abs), [0, 0], '第一筆');
    const fresh = mod.createGyro(1); fresh.orient(90, 0);
    assert.deepEqual(fresh.motion(rate([0, 30, 0]), 100, 0).map(Math.abs), [0, 0], '頁面剛開（performance.now 100 ms）的第一筆也只記時間');
    near(g.motion(rate([0, 30, 0]), 5020, 0)[0], 0.6, 1e-9, '20 ms');
    near(g.motion(rate([0, 30, 0]), 5270, 0)[0], 7.5, 1e-9, '250 ms（門檻上，照算）');
    assert.deepEqual(g.motion(rate([0, 30, 0]), 9000, 0).map(Math.abs), [0, 0], '3.7 秒沒資料（切走再回來）：重新開始，不補算');
    near(g.motion(rate([0, 30, 0]), 9020, 0)[0], 0.6, 1e-9, '接著照常');
    assert.deepEqual(g.motion(rate([0, 30, 0]), 8000, 0).map(Math.abs), [0, 0], '倒退');
    assert.deepEqual(g.motion(null, 8020, 0).map(Math.abs), [0, 0], 'rotationRate 是 null（沒有陀螺儀）');
    assert.deepEqual(g.motion(rate([0, 30, 0]), 8100, 0).map(Math.abs), [0, 0], 'null 之後第一筆：只記時間（不從 null 那筆起算）');
    near(g.motion(rate([0, 30, 0]), 8120, 0)[0], 0.6, 1e-9, 'null 之後照常');
    assert.deepEqual(g.motion({ alpha: null, beta: null, gamma: null }, 8140, 0).map(Math.abs), [0, 0], '三軸都 null（Chromium 沒感測器時送的）');
    assert.deepEqual(g.motion(rate([0, 30, 0]), 8240, 0).map(Math.abs), [0, 0], '三軸 null 之後第一筆：只記時間');
    near(g.motion({ alpha: null, beta: null, gamma: 30 }, 8260, 0)[0], 0.6, 1e-9, '只有一軸有值：照算（其他當 0）');
  }],
  ['G9 靈敏度可換（sens(v)），0 與負數不收', mod => {
    const g = mod.createGyro(1); g.orient(90, 0); g.motion(rate([0, 0, 0]), 0, 0);
    assert.equal(g.sens(2), 2); near(g.motion(rate([0, 30, 0]), 100, 0)[0], 6, 1e-9, '靈敏度 2');
    assert.equal(g.sens(0), 2); assert.equal(g.sens(-1), 2); assert.equal(g.sens(NaN), 2);
  }],
  ['G10 turn 加進雲台目標、跟拖曳疊加：拖曳往右 1/9 畫面寬（R3 135°/寬 → 偏航 −15°）＋手機往左轉 30° → 偏航 +15', mod => {
    const drag = (d, k) => { if (k === 30) d.look(100, 400, W); if (k === 31) d.look(100 + W / 9, 400, W); if (k === 32) d.look(null); };
    near(wrap(bearing(fly(mod, { spin: turnBy([0, 1, 0], 30), T: 8, drag }).last()).yaw), 15, 0.3, '疊加');
  }],
  ['G11 限速限加速度照舊：手機一秒猛轉 90°（90°/s）時鏡頭每幀偏航角速度 ≤ 30°/s、角加速度 ≤ 60°/s²（R3 ×1.5），最後轉到 90', mod => {
    const { views } = fly(mod, { spin: turnBy([0, 1, 0], 90), T: 9 }), ys = views.map(v => bearing(v).yaw), dt = 1 / HZ;
    let vPrev = 0, vMax = 0, aMax = 0;
    for (let k = 1; k < ys.length; k++) { const v = wrap(ys[k] - ys[k - 1]) / dt; vMax = Math.max(vMax, Math.abs(v)); aMax = Math.max(aMax, Math.abs(v - vPrev) / dt); vPrev = v; }
    assert.ok(vMax <= 30 + 1e-6, `角速度 ${vMax}`); assert.ok(aMax <= 60 + 1e-3, `角加速度 ${aMax}`);
    near(wrap(ys.at(-1)), 90, 0.5, '最後還是轉到 90');
  }],
  ['G12 歸零：體感加過的（turn 實際加上的）減回去，鏡頭回到開的當下；俯仰被夾時只減實際加的', mod => {
    const a = fly(mod, { spin: t => (t < 1 ? [10, 25, 0] : [0, 0, 0]), T: 2 });
    a.d.turn(-a.sum[0], -a.sum[1]); for (let k = 1; k < 600; k++) a.d.frame(1000 + 2000 + k * STEP);
    const b = bearing(a.d.frame(1000 + 2000 + 600 * STEP).view); near(wrap(b.yaw), 0, 0.05, '偏航回 0'); near(b.pitch, 230, 0.05, '俯仰回 230');
    const d = mod.createDrone({ world, aspect: () => W / H }); d.start([500, 500, 30], 0, 260, 0);
    const got = d.turn(5, 30); assert.deepEqual(got, [5, 269 - 260], '俯仰夾在 pitchMax 269：只回報加上的 9');
  }],
  ['G13 空拍機沒開：turn 不動、回 [0, 0]', mod => {
    const d = mod.createDrone({ world, aspect: () => W / H }); assert.deepEqual(d.turn(10, 10), [0, 0]);
    d.start([500, 500, 30], 0, 230, 0); d.stop(); assert.deepEqual(d.turn(10, 10), [0, 0]);
  }],
];

for (const [name, rule] of GYRO_RULES) void test(name, () => rule(real));

// ---- 變異：odin-drone.mjs 體感段的每個判斷／比較／算式一個（改條件或刪敘述，LESSONS M36），每個都要被上面的規則表殺掉。
const SOURCE = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-drone.mjs'), 'utf8').replaceAll('\r\n', '\n');
const url = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
async function verdict(mod) {
  for (const [name, rule] of GYRO_RULES) { try { await rule(mod); } catch (error) { return String(name) + (error instanceof assert.AssertionError ? '' : ` (threw ${String(error?.name)})`); } }
  return null;
}
const MUTANTS = [
  ['relax 1.41 → 1（斜拿時偏航變小）', 'relax: 1.41,', 'relax: 1,'],
  ['tightening 門檻 0（不去手抖）', 'tight: 8,', 'tight: 0,'],
  ['tightening 門檻回 5°/s', 'tight: 8,', 'tight: 5,'],
  ['平均時間 0（只看瞬間，被顫抖抖開）', 'smooth: 0.25,', 'smooth: 1e-9,'],
  ['快轉不直通（開頭被平均壓）', 'now >= 2 * GYRO.tight ? now :', 'false ? now :'],
  ['直通門檻沒有乘 2（顫抖峰值也直通）', 'now >= 2 * GYRO.tight ? now :', 'now >= GYRO.tight / 4 ? now :'],
  ['平均不更新', '      avg = [avg[0] + (raw[0] - avg[0]) * k, avg[1] + (raw[1] - avg[1]) * k];\n', ''],
  ['平均只看偏航', 'Math.hypot(avg[0], avg[1]));', 'Math.abs(avg[0]));'],
  ['間隔不設上限（切走再回來會補算一大段）', 'gap: 0.25, sens: 1.5,', 'gap: 99, sens: 1.5,'],
  ['間隔門檻太小（正常 4 Hz 以上都被丟）', 'gap: 0.25, sens: 1.5,', 'gap: 0.2, sens: 1.5,'],
  ['空資料不重設時間', '{ last = null; return [0, 0]; }', '{ return [0, 0]; }'],
  ['空資料只認 null（三軸 null 的物件照樣記時間）', 'if (![rate?.alpha, rate?.beta, rate?.gamma].some(Number.isFinite))', 'if (!rate)'],
  ['空資料只要一軸 null 就丟', '].some(Number.isFinite)) { last = null;', '].every(Number.isFinite)) { last = null;'],
  ['間隔判斷含等號以下也丟', 'dt = gap > GYRO.gap ? 0 :', 'dt = gap >= 0 ? 0 :'],
  ['螢幕轉角正負號反', 'return [x * c - y * s, x * s + y * c, z]; };', 'return [x * c + y * s, -x * s + y * c, z]; };'],
  ['不轉螢幕座標（橫式錯）', "const w = toScreen([Number(rate?.beta) || 0, Number(rate?.gamma) || 0, Number(rate?.alpha) || 0], angle), u = up ? toScreen(up, angle) : [0, 1, 0];", "const w = [Number(rate?.beta) || 0, Number(rate?.gamma) || 0, Number(rate?.alpha) || 0], u = up ? up : [0, 1, 0];"],
  ['「上」只轉角速度不轉方向', 'u = up ? toScreen(up, angle) : [0, 1, 0];', 'u = up ? up : [0, 1, 0];'],
  ['upOf：gamma 正負號反', 'return [-Math.sin(g) * Math.cos(b), Math.sin(b), Math.cos(g) * Math.cos(b)]; };', 'return [Math.sin(g) * Math.cos(b), Math.sin(b), Math.cos(g) * Math.cos(b)]; };'],
  ['upOf：少乘 cos(beta)', 'return [-Math.sin(g) * Math.cos(b), Math.sin(b), Math.cos(g) * Math.cos(b)]; };', 'return [-Math.sin(g), Math.sin(b), Math.cos(g)]; };'],
  ['沒有方向時當平放', ': [0, 1, 0];\n  const n', ': [0, 0, 1];\n  const n'],
  ['local space：偏航只看螢幕 y 軸（不用重力）', 'world = (w[1] * u[1] + w[2] * u[2]) / n;', 'world = w[1];'],
  ['內積含 pitch 軸', 'world = (w[1] * u[1] + w[2] * u[2]) / n;', 'world = (w[0] * u[0] + w[1] * u[1] + w[2] * u[2]) / n;'],
  ['偏航大小不封頂（不取 min）', 'Math.min(Math.abs(world) * GYRO.relax, Math.hypot(w[1], w[2]))', 'Math.abs(world) * GYRO.relax'],
  ['偏航大小只用 worldYaw（不乘 relax、不封頂）', 'Math.min(Math.abs(world) * GYRO.relax, Math.hypot(w[1], w[2]))', 'Math.abs(world)'],
  ['偏航正負號反', 'return [Math.sign(world) * Math.min(', 'return [-Math.sign(world) * Math.min('],
  ['俯仰用 roll 軸', ', Math.hypot(w[1], w[2])), w[0]];', ', Math.hypot(w[1], w[2])), w[2]];'],
  ['tightening 門檻含等號以上也壓', 'return m < thr ?', 'return m <= thr * 2 ?'],
  ['tightening 用線性死區（不是按比例）', '[(yaw * m) / thr, (pitch * m) / thr]', '[0, 0]'],
  ['tightening 只看偏航大小', 'm = Math.hypot(yaw, pitch), thr', 'm = Math.abs(yaw), thr'],
  ['sens 收 0／負數', 'sens: v => { if (v > 0) sens = v; return sens; },', 'sens: v => { if (v !== undefined) sens = v; return sens; },'],
  ['不記方向（orient 無效）', 'if (Number.isFinite(beta) && Number.isFinite(gamma)) up = upOf(beta, gamma);', ''],
  ['第一筆也算時間（從 0 起算）', 'const gap = last === null ? Infinity :', 'const gap = last === null ? t / 1000 :'],
  ['時間倒退不擋', ': Math.max(0, gap); last = t;', ': gap; last = t;'],
  ['不乘靈敏度', 'return [y * sens * dt, -p * sens * dt];', 'return [y * dt, -p * dt];'],
  ['俯仰正負號反（往後仰變低頭）', 'return [y * sens * dt, -p * sens * dt];', 'return [y * sens * dt, p * sens * dt];'],
  ['turn：空拍機沒開也加', '      if (!on) return [0, 0];\n      const p = pitchT;', '      const p = pitchT;'],
  ['turn：偏航沒加進目標', 'yawT += Number(dYaw) || 0; pitchT', 'pitchT'],
  ['turn：俯仰不夾', 'pitchT = clamp(pitchT + (Number(dPitch) || 0), DRONE.pitchMin, DRONE.pitchMax);', 'pitchT += Number(dPitch) || 0;'],
  ['turn：回報要求的俯仰（不是實際加的）', 'return [Number(dYaw) || 0, pitchT - p];', 'return [Number(dYaw) || 0, Number(dPitch) || 0];'],
];
for (const [name, from, to] of MUTANTS) void test(`mutant killed: ${name}`, async () => {
  assert.equal(SOURCE.split(from).length, 2, `anchor must be in odin-drone.mjs exactly once: ${from}`);
  const killer = await verdict(await import(url(SOURCE.replace(from, () => to))));
  assert.ok(killer, `SURVIVED: ${name}`);
});
