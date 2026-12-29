// G8L-211 海面：長浪與跟著它起伏的船。只有算式，沒有 WebGL。odin-sea-glsl.mjs 的 swell()、g211Boat 是同一條式子、同一份參數（createWaves、pack），改一邊要改兩邊（scripts/test-g211-odin-sea.mjs 驗）
// 原廠對照：roBrowserLegacy 的水是一整片同時上下的平面（Renderer/Map/Water.js getWaterHeight），船是地圖裡不會動的模型。
// 座標：x 東、z 北、高度往上為正、平常水面＝0；1 格約 0.6 公尺【推估】，重力 16.3 格／秒²
const TAU = 2 * Math.PI, RAD = Math.PI / 180, clamp01 = x => Math.min(1, Math.max(0, x));
export const WRAP = 1800; // 時鐘每 30 分鐘歸零一次（顯示卡的小數位不夠放一整天）：每條浪都剛好走完整數圈，接得起來
export const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const GRAV = 16.3, LONG = [[36, 26, 1.3], [62, -22, 4.1], [105, 13, 0.4], [180, -8, 2.6], [300, 4, 5.2]]; // 波長（格）、偏主方向幾度、起始相位。週期 3.7、4.9、6.4、8.3、10.7 秒（深水 T＝√(2πL／g)；真的暴風大浪 8～12 秒一個）。波長固定，海況只改每一條多高 → 怎麼變都不會跳
export const SHAPE = Object.freeze({ sharp: 1.9, lean: 0.35, base: 0.31, crest: 7.2 }); // 浪頭多尖、前坡比後坡陡多少、平均值、最大海況外海的大浪多高（格）；碼頭邊再乘迎浪幾成（約 0.58）
const whole = w => Math.round(w * WRAP / TAU) * TAU / WRAP;
// 風力（odin-gfx-sky.mjs 的 weather.wind：晴 0.25、陰 0.45、雨 0.6、暴風 1）→ 海況 0～1。big：這一場暴風多大
export const seaState = (wind, big = 1) => clamp01((wind - 0.2) / 0.8) ** 1.3 * big;
export const TYPHOON = Object.freeze({ chance: 0.25, plain: 0.78 }); // 使用者 12/25 定案：四場暴風雨約一場是颱風（海況 1），其餘 0.78
export const stormSize = (kind, roll) => (kind !== 'storm' || roll < TYPHOON.chance ? 1 : TYPHOON.plain); // roll：那一段天氣的亂數，同圖的人都一樣
export const ease = (now, goal, dt, s = 75) => now + (goal - now) * (1 - Math.exp(-Math.max(0, dt) / s)); // 海慢慢才起來、慢慢才平：追上風要一分多鐘
export const bigWave = S => SHAPE.crest * S ** 1.55 * smooth(0.06, 0.2, S); // 這個海況的大浪多高（格）
export const rise = S => 0.6 * S * smooth(0.06, 0.2, S); // 海況大時整片海高一點（格）：浪頭尖、浪谷平，平均要補回來。海面（uStorm.w）和船用同一個，從平靜換過來那一刻才接得上
// 五條長浪：w＝(kx, kz, 走到哪, 多高)、g＝(成群的 kx, kz, 走到哪, 0)、period 幾秒一個、steep 有多陡（決定會不會碎）。came：浪從哪邊來。step 每格改同一份，不另建東西
export function createWaves(came) {
  const go = Math.atan2(-came[1], -came[0]), raw = LONG.map(() => 0);
  const set = LONG.map(([L, dev, at]) => {
    const a = go + dev * RAD, d = [Math.cos(a), Math.sin(a)], k = TAU / L, turn = whole(Math.sqrt(GRAV * k)), g = [d[0] / (2.8 * L) - d[1] / (2.0 * L), d[1] / (2.8 * L) + d[0] / (2.0 * L)].map(v => v * TAU);
    return { L, at, turn, group: whole((g[0] * d[0] + g[1] * d[1]) * turn / k / 2), w: [d[0] * k, d[1] * k, 0, 0], g: [g[0], g[1], 0, 0], period: TAU / turn, steep: 0 };
  });
  set.step = (S, t) => { // S 海況、t 秒（0～WRAP）
    const peak = 30 + 270 * S ** 1.3, tall = bigWave(S) / 0.62; let sum = 0;
    for (let i = 0; i < set.length; i++) sum += raw[i] = (set[i].L / peak) ** 0.5 * smooth(1.35, 0.75, set[i].L / peak);
    for (let i = 0; i < set.length; i++) { const s = set[i]; s.w[2] = (s.at + s.turn * t) % TAU; s.w[3] = tall * raw[i] / (sum || 1); s.g[2] = (s.at * 1.7 + s.group * t) % TAU; s.steep = s.w[3] / s.L; }
    return set;
  };
  return set;
}
// 一道單獨的寬緩長浪（船在外海遇到的那一道）：[方向x÷寬, 方向z÷寬, 浪頂走到哪÷寬, 多高]。dir 往哪走（單位長）、wide 從浪頂往兩側幾格降到 42%，再過去慢慢接回平常的海面、crest 浪頂在這個方向上走到第幾格。多高＝0（平常）：這一段完全不算
export const longWave = (dir, wide, crest, high, to = []) => { to[0] = dir[0] / wide; to[1] = dir[1] / wide; to[2] = crest / wide; to[3] = high; return to; }; // to：每格重用同一個陣列
export function heightAt(set, x, z) { // 長浪在這一點多高（還沒乘迎浪幾成）
  const px = x + 4 * Math.sin(z * 0.031 + 1.3), pz = z + 4 * Math.sin(x * 0.027 + 0.4), { sharp, lean, base } = SHAPE; let h = 0; // 浪頭不是一條直線
  for (const { w, g } of set) { if (w[3] < 0.001) continue; const q = px * w[0] + pz * w[1] - w[2], m = 0.62 + 0.38 * Math.cos(px * g[0] + pz * g[1] - g[2]); h += w[3] * m * (Math.exp(sharp * (Math.cos(q + lean * (1 - Math.cos(q))) - 1)) - base) / (1 - base); }
  const o = set.long; if (o?.[3] > 0) h += o[3] / Math.cosh(px * o[0] + pz * o[1] - o[2]) ** 2 * (0.88 + 0.12 * Math.sin((pz * o[0] - px * o[1]) * 0.013 / Math.hypot(o[0], o[1])));
  return h;
}
// ---- 拍牆的浪撞上以後，白沫怎麼散：64×64 的小表（海面著色器 uLut）。橫＝離牆幾格（0～8）、直＝這一波過了幾成；四格＝這一波的白沫（存三分之二）、上一波的白沫、這一波攪白的水、上一波攪白的水。period 幾秒一波
// 照真的碼頭（12/26 看的影片）：水還在天上時牆腳只有一條細白線 → 半秒後落下來，整片白 → 往外推到兩格多，由厚到薄、牆邊先清 → 破洞、變薄，過兩波剛好收乾淨（換下一波時接得起來）
export function lapTable(period, n = 64) {
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let i = 0; i < 2; i++) {
    const near = x / (n - 1) * 8, q = y / (n - 1), a = (q + i) * period, R = 0.2 + 1.55 * smooth(0.26, 1.05, a) + 0.85 * (1 - Math.exp(-0.8 * Math.max(a - 1, 0))), end = clamp01(2.4 - 1.2 * (q + i)), at = (y * n + x) * 4;
    const foot = clamp01(a * 6) * (1 - smooth(0.12 + 0.5 * a, 0.45 + 0.9 * a, near)) * (1 - smooth(0.6, 1.4, a)), hollow = 1 - 0.7 * smooth(1.2, 2.6, a) * (1 - smooth(0.05 * R, 0.6 * R, near));
    out[at + i] = 170 * Math.min(1.5, Math.max(foot, 1.35 * smooth(0.24, 0.58, a) * Math.exp(-0.95 * Math.max(a - 1.05, 0)) * (1 - smooth(0.05 * R, R + 1.15, near)) * hollow) * end);
    out[at + 2 + i] = 255 * smooth(0.3, 0.8, a) * (1 - smooth(0.2 * R, 1.15 * R + 1.5, near)) * Math.exp(-0.26 * Math.max(a - 1, 0)) * end;
  }
  return out;
}
// ---- 船：跟著船底那片浪起伏（短浪被船身蓋掉，所以取五點平均）；船很重，慢慢跟。綁著碼頭的一側動得少、不往碼頭那邊移
// heave、roll、pitch：[甲板走得上去的, 走不上去的] 最多升降幾格、左右搖幾度、前後幾度；s 多久跟上（一來一回和浪一樣 8～10 秒，不會抖）；hold 綁著的船左右搖的軸往碼頭那側移幾成半寬；sink 海況大時整艘低多少（免得露出船底）；plank、low 登船板多長、從多高以下算登船板
export const BOAT = Object.freeze({ heave: [1.6, 3.4], roll: [5, 8], pitch: [2.2, 4], s: 0.7, hold: 0.45, sink: 0.4, plank: 3.8, low: 7 });
const lim = (v, top) => top * Math.tanh(v / top);
export function createBoat(b) { // b：{ at 中心, along 船頭方向, half [半長, 半寬], dock 碼頭在哪一側, gap 離碼頭幾格, loose 甲板走不上去, open 迎浪幾成 }
  const now = { heave: 0, roll: 0, pitch: 0 }, m = b.loose ? 1 : 0, [mh, mr, mp] = [BOAT.heave[m], BOAT.roll[m], BOAT.pitch[m]], [ax, az] = b.along, nx = -az, nz = ax, [hl, hw] = b.half, tied = b.gap < 7;
  const spots = [[hl * 0.7, 0], [-hl * 0.7, 0], [0, hw], [0, -hw], [0, 0]].map(([u, v]) => [b.at[0] + ax * u + nx * v, b.at[1] + az * u + nz * v]);
  return { ...b, now, tied,
    // height(x, z)：那一點的長浪多高（外海）；share：甲板上有人時收小（0＝不動）。浪谷在船邊收淺（同海面 bigSea：不露出海底）
    step(dt, height, S, share = 1) {
      const up = rise(S), at = i => { const h = (height(spots[i][0], spots[i][1]) + up) * b.open; return h < 0 ? -1.2 * (1 - Math.exp(h / 1.2)) : h; }, f = at(0), a = at(1), l = at(2), r = at(3), k = 1 - Math.exp(-Math.max(0, dt) / BOAT.s);
      now.heave += ((lim((f + a + l + r + 2 * at(4)) / 6, mh) - BOAT.sink * S) * share - now.heave) * k;
      now.pitch += (lim(Math.atan2(f - a, 1.4 * hl) / RAD * 1.15, mp) * share - now.pitch) * k;
      now.roll += (lim(Math.atan2(l - r, 2 * hw) / RAD * 1.25, mr) * share - now.roll) * k; return now;
    },
    has: (x, z) => { const dx = x - b.at[0], dz = z - b.at[1]; return Math.abs(dx * ax + dz * az) < hl + 1 && Math.abs(dz * ax - dx * az) < hw + 1; }, // 這一點在不在船身範圍裡
    // 給模型頂點著色器：(中心 x, 中心 z, 升降, 搖的軸往旁邊移幾格)、(船頭方向 x, z, 左右搖, 前後搖（弧度）)
    pack(out, i) { out[i] = b.at[0]; out[i + 1] = b.at[1]; out[i + 2] = now.heave; out[i + 3] = tied ? b.dock * hw * BOAT.hold : 0; out[i + 4] = ax; out[i + 5] = az; out[i + 6] = now.roll * RAD; out[i + 7] = now.pitch * RAD; return out; } };
}
// 甲板上一點（世界座標、高度往上為正）被船帶到哪裡：著色器 g211Boat 同一條。角度小：sin≈角度、cos≈1（7.5 度時誤差不到 1%）
export function onBoat(q, x, y, z, level) {
  const [cx, cz, heave, off, ax, az, roll, pitch] = q, nx = -az, nz = ax, dx = x - cx, dz = z - cz, u = dx * ax + dz * az, v = dx * nx + dz * nz - off, h = y - level, v2 = v - roll * h, y2 = h + roll * v + pitch * u + heave, u2 = u - pitch * h;
  const k = h < BOAT.low ? 1 - clamp01(((v + off) * Math.sign(off) - Math.abs(off) / BOAT.hold) / BOAT.plank) : 1, to = [cx + ax * u2 + nx * (v2 + off), level + y2, cz + az * u2 + nz * (v2 + off)]; // 登船板：伸出船身的那一截，離船越遠動得越少，擱在碼頭上的那一頭不動
  return [x + (to[0] - x) * k, y + (to[1] - y) * k, z + (to[2] - z) * k];
}
