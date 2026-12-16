// G8L-211 空拍機體感（drone-gyro；使用者 12/10「歪手機轉鏡頭」）：純計算 odin-drone.mjs 的 gyroRates／createGyro（One Euro）／turn，經過真的 createDrone（drone-easy：
// 雲台 aimTau 一階平滑、roll 0）看畫面。餵合成的 rotationRate 序列（60 Hz）、假時鐘，沒有瀏覽器、沒有牆鐘。下半部：同一張規則表在記憶體內殺變異（data: URL，不寫檔，LESSONS C8）。
// 期望值出處（不是程式自己的常數）：
//   - 手機轉 θ（繞世界「上」）→ 鏡頭偏航 θ（1:1，drone-easy R2 5「手機轉多少畫面轉多少」，誤差 ≤ 5%）：GyroWiki「natural sensitivity」（1＝實際轉 37.5° 鏡頭也轉 37.5°）；方向照「魔術窗」：手機背面朝哪、鏡頭就轉向哪（往左轉＝畫面往左）。
//   - Player space：GyroWiki blog:player-space-gyro-and-alternatives-explained（以重力定義偏航；躺著、斜拿時繞世界「上」轉一樣是偏航；繞螢幕法線的 roll 在直立時不轉鏡頭）。
//   - 靜止手抖不晃（R2 驗收「手抖 ±0.3° 不晃」）：生理顫抖 8～12 Hz 三個正弦合起來峰值 ±0.3°（偏航、俯仰兩軸，頻率與相位用固定種子抽），畫面離「手機真實角度的平均」≤ 1 px。
//     （drone-gyro 時期的 0.5 Hz ±0.1° 慢晃不再當手抖：1:1 之後那是真的手在動，畫面該跟。）
//   - 直式／橫式：W3C DeviceOrientation 裝置座標（x 右、y 上、z 出螢幕；rotationRate.beta/gamma/alpha 繞 x/y/z）＋ screen.orientation.angle（逆時針轉 90＝橫式），
//     測試自己用旋轉矩陣把「螢幕座標的轉動」換回裝置座標（獨立於產品的 toScreen）。
//   - 跟手（R2 驗收「50% 反應 ≤ 80 ms」）：drone-easy 拿掉雲台限速（原 30°/s、60°/s²）。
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
const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180;
const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label}: ${a} 不是 ${b}（±${eps}）`);
// 固定種子亂數（mulberry32）＋ Box-Muller
function rng(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// 手抖：每軸 3 個 8～12 Hz 正弦（振幅各 0.1° → 峰值 ±0.3°；不加白雜訊：積分後是隨機漫步、手機真的在漂，不能拿平均比）；只在俯仰（x）、偏航（y）兩軸（直立時 roll 不轉鏡頭）。同種子每次叫出來的序列一樣。
function shaky(seed) {
  const r = rng(seed);
  const parts = [0, 1].map(() => [0, 1, 2].map(() => ({ f: 8 + 4 * r(), ph: 2 * Math.PI * r() })));
  return t => [0, 1].map(a => parts[a].reduce((sum, q) => sum + 0.1 * 2 * Math.PI * q.f * Math.cos(2 * Math.PI * q.f * t + q.ph), 0)).concat(0);
}
// 轉 θ 度：用 1 秒等速（之前之後靜止）
const turnBy = (axis, deg, at = 0.2) => t => (t >= at && t < at + 1 ? axis.map(c => c * deg) : [0, 0, 0]);
const ORIENTATIONS = [['直式', 0, [0, 1, 0]], ['橫式（逆時針 90）', 90, [0, 1, 0]], ['橫式（順時針 90）', 270, [0, 1, 0]], ['橫式 −90 寫法', -90, [0, 1, 0]]];

export const GYRO_RULES = [
  ['G1 靜止手抖（±0.3°、8～12 Hz）：直式與橫式、10 個種子，0.5 秒後畫面離手機真實角度的平均 ≤ 1 px（直式 844 高：1° ≈ 17.8 px）', mod => {
    const PX = (H / 2) / Math.tan(22.5 * DEG) * DEG;
    for (const [name, angle] of [['直式', 0], ['橫式', 90]]) for (let seed = 1; seed <= 10; seed++) {
      const { views } = fly(mod, { angle, spin: shaky(seed), T: 4 }), again = shaky(seed), phone = [0, 0], track = [];
      for (let k = 1; k <= 4 * HZ; k++) { const w = again((k * STEP) / 1000); if (k > 1) { phone[0] += w[1] / HZ; phone[1] += w[0] / HZ; } if (k > HZ / 2) track.push([...phone]); } // 手機真實角度（測試自己積；第一筆只記時間，G8）
      const mean = [0, 1].map(i => track.reduce((a, b) => a + b[i], 0) / track.length);
      const worst = Math.max(...views.slice(HZ / 2).map(v => { const b = bearing(v); return Math.hypot(wrap(b.yaw) - mean[0], (230 - b.pitch) - mean[1]); }));
      assert.ok(worst * PX <= 1, `${String(name)} 種子 ${seed}：手抖畫面偏差 ${(worst * PX).toFixed(3)} px > 1`);
    }
  }],
  ['G2 1:1（R2 5）：繞世界上方往左轉 5／15／30／60° → 鏡頭偏航同樣度數（誤差 ≤ 5%、最多 0.3°）、俯仰不動；createGyro(2) 照乘', mod => {
    for (const deg of [5, 15, 30, 60]) {
      const b = bearing(fly(mod, { spin: turnBy([0, 1, 0], deg), T: 8 }).last());
      assert.ok(Math.abs(wrap(b.yaw) - deg) <= Math.min(0.05 * deg, 0.3), `${deg}° → ${wrap(b.yaw).toFixed(3)}`); near(b.pitch, 230, 0.05, `${deg}° 俯仰`);
    }
    near(wrap(bearing(fly(mod, { sens: 2, spin: turnBy([0, 1, 0], 15), T: 8 }).last()).yaw), 30, 0.3, '靈敏度 2'); assert.equal(mod.GYRO.sens, 1, '預設 1:1');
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
  ['G7 慢轉不被壓（R2 5；drone-gyro 的 tightening 把 2°/s 壓成 0.5°/s）：30° 用 3 秒轉 → 30（±0.3）；2°/s 轉 5 秒 → 10（±0.2）；快轉 60°/s 第一個 1/60 秒就有 ≥ 0.15°（原值 1°；One Euro 快的時候截止頻率升高，實測 0.18；固定 1 Hz 低通只有 0.095）', mod => {
    near(wrap(bearing(fly(mod, { spin: t => (t > 0.21 && t < 3.21 ? [0, 10, 0] : [0, 0, 0]), T: 6 }).last()).yaw), 30, 0.3, '30° 用 3 秒');
    near(wrap(bearing(fly(mod, { spin: t => (t > 0.21 && t < 5.21 ? [0, 2, 0] : [0, 0, 0]), T: 8 }).last()).yaw), 10, 0.2, '2°/s 5 秒');
    const g = mod.createGyro(1); g.orient(90, 0); g.motion(rate([0, 0, 0]), 0, 0);
    assert.ok(g.motion(rate([0, 60, 0]), 1000 / 60, 0)[0] >= 0.15, '60°/s 第一個 1/60 秒');
  }],
  ['G8 時間（看濾完收斂後的累積角度）：第一筆只記時間（0）；間隔照時間戳；間隔 > 0.25 秒當重新開始（0，不補算）；時間倒退算 0；沒資料（null）不記時間', mod => {
    const settle = (g, t0) => { let sum = 0; for (let k = 1; k <= 180; k++) sum += g.motion(rate([0, 0, 0]), t0 + k * STEP, 0)[0]; return sum; };
    const g = mod.createGyro(1); g.orient(90, 0); let sum = 0; const add = (r, t) => { const d = g.motion(r, t, 0); sum += d[0]; return d; };
    assert.deepEqual(add(rate([0, 30, 0]), 5000).map(Math.abs), [0, 0], '第一筆');
    const fresh = mod.createGyro(1); fresh.orient(90, 0);
    assert.deepEqual(fresh.motion(rate([0, 30, 0]), 100, 0).map(Math.abs), [0, 0], '頁面剛開（performance.now 100 ms）的第一筆也只記時間');
    near(settle(fresh, 100), 0, 1e-9, '剛開那筆之後都靜止：0');
    add(rate([0, 30, 0]), 5020); add(rate([0, 30, 0]), 5270); // 0.6 ＋ 7.5（250 ms，門檻上照算）
    assert.deepEqual(add(rate([0, 30, 0]), 9000).map(Math.abs), [0, 0], '3.7 秒沒資料（切走再回來）：重新開始，不補算');
    add(rate([0, 30, 0]), 9020); // 0.6
    assert.deepEqual(add(rate([0, 30, 0]), 8000).map(Math.abs), [0, 0], '倒退');
    assert.deepEqual(add(null, 8020).map(Math.abs), [0, 0], 'rotationRate 是 null（沒有陀螺儀）');
    assert.deepEqual(add(rate([0, 30, 0]), 8100).map(Math.abs), [0, 0], 'null 之後第一筆：只記時間（不從 null 那筆起算）');
    add(rate([0, 30, 0]), 8120); // 0.6
    assert.deepEqual(add({ alpha: null, beta: null, gamma: null }, 8140).map(Math.abs), [0, 0], '三軸都 null（Chromium 沒感測器時送的）');
    assert.deepEqual(add(rate([0, 30, 0]), 8240).map(Math.abs), [0, 0], '三軸 null 之後第一筆：只記時間');
    add({ alpha: null, beta: null, gamma: 30 }, 8260); // 只有一軸有值：照算（其他當 0）0.6
    near(sum + settle(g, 8260), 0.6 + 7.5 + 0.6 + 0.6 + 0.6, 0.01, '收斂後總共＝各段照時間戳算的和');
  }],
  ['G10 turn 加進雲台目標、跟拖曳疊加：拖曳往右 1/9 畫面寬（R3 135°/寬 → 偏航 −15°）＋手機往左轉 30° → 偏航 +15', mod => {
    const drag = (d, k) => { if (k === 30) d.look(100, 400, W); if (k === 31) d.look(100 + W / 9, 400, W); if (k === 32) d.look(null); };
    near(wrap(bearing(fly(mod, { spin: turnBy([0, 1, 0], 30), T: 8, drag }).last()).yaw), 15, 0.3, '疊加');
  }],
  ['G11 跟手不限速（R2 驗收 50% ≤ 80 ms；drone-gyro 時期限 30°/s）：手機 0.15 秒轉 5／30／90°，畫面到一半比手機到一半晚 ≤ 80 ms，最後轉到（±0.5）', mod => {
    for (const deg of [5, 30, 90]) {
      const { views } = fly(mod, { spin: t => (t > 0.2 && t <= 0.35 ? [0, deg / 0.15, 0] : [0, 0, 0]), T: 3 }), ys = views.map(v => wrap(bearing(v).yaw));
      const k = ys.findIndex(y => y >= deg / 2), phoneHalf = 0.2 + 0.075; // 手機等速，0.275 秒到一半
      assert.ok(k >= 0 && (k + 1) / HZ - phoneHalf <= 0.08 + 1e-9, `${deg}°：畫面到一半在 ${((k + 1) / HZ).toFixed(3)} s（手機 ${phoneHalf}）`);
      near(ys.at(-1), deg, 0.5, `${deg}° 最後`);
    }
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
  ['One Euro 靜止截止 1 → 20 Hz（手抖沒濾）', 'minCut: 1,', 'minCut: 20,'],
  ['One Euro 速度係數 0（快轉也被低通壓、落後）', 'beta: 0.2,', 'beta: 0,'],
  ['One Euro 不濾（直接用原值）', '    x0 += (x - x0) * lowK(GYRO.minCut + GYRO.beta * Math.abs(dx), dt);\n', '    x0 = x;\n'],
  ['One Euro 截止頻率不隨速度升（少了 |dx|）', 'GYRO.beta * Math.abs(dx)', 'GYRO.beta'],
  ['One Euro 導數不更新', '    dx += ((x - x0) / dt - dx) * lowK(GYRO.dCut, dt);\n', ''],
  ['回傳沒有扣上一次（給累積角度不是增量）', '      out = next;\n', ''],
  ['間隔不設上限（切走再回來會補算一大段）', 'gap: 0.25, sens: 1,', 'gap: 99, sens: 1,'],
  ['間隔門檻太小（正常 4 Hz 以上都被丟）', 'gap: 0.25, sens: 1,', 'gap: 0.2, sens: 1,'],
  ['預設倍率不是 1:1', 'gap: 0.25, sens: 1,', 'gap: 0.25, sens: 1.5,'],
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
  ['不記方向（orient 無效）', 'if (Number.isFinite(beta) && Number.isFinite(gamma)) up = upOf(beta, gamma);', ''],
  ['第一筆也算時間（從 0 起算）', 'const gap = last === null ? Infinity :', 'const gap = last === null ? t / 1000 :'],
  ['時間倒退不擋', ': Math.max(0, gap); last = t;', ': gap; last = t;'],
  ['不乘靈敏度', 'raw = [raw[0] + w[0] * sens * dt, raw[1] - w[1] * sens * dt];', 'raw = [raw[0] + w[0] * dt, raw[1] - w[1] * dt];'],
  ['俯仰正負號反（往後仰變低頭）', 'raw[1] - w[1] * sens * dt];', 'raw[1] + w[1] * sens * dt];'],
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
