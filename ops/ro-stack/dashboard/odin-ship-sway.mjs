// G8L-211 航程搖晃：平常微微的、偶爾一次亂流或大浪、起降一下輕顛。由班次時刻直接算，大家看到同一次，不用推送、不存狀態。
// 幅度依真實影片（g211-ship-events/航程設計.md 第九節）；畫面拿去轉鏡頭與外面的世界，視窗、按鈕、文字不套。
import { TRAVEL } from './odin-ship-motion.mjs';
import { BUMPS_ON } from './odin-ship-on.mjs';

const TAU = Math.PI * 2, ss = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
const dice = (n, salt) => { let h = Math.imul(n + 7919, 2654435761) ^ Math.imul(salt + 1, 1597334677); h = Math.imul(h ^ h >>> 15, 2246822519); h = Math.imul(h ^ h >>> 13, 3266489917); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
export const CHANCE = Object.freeze({ fair: 0.4, storm: 0.8 }); // storm：真的有颱風或大雷雨
const SLOT = Object.freeze({ air: [112, 162], ship: [112, 160] }), WARN = 3; // 起飛後第幾秒提醒；提醒 3 秒後才搖。離起飛、降落都超過 90 秒

// 海船的那一道長浪（中控 12/29 定）：海面照這個高、寬（格）、速度（格/秒），從船頭右前方 38 度過來；船身俯仰最多 3 度、左右最多 1.5 度，鏡頭只跟一半
export const SWELL = Object.freeze({ high: 23, wide: 75, speed: 27, from: 38, pitch: 3, roll: 1.5, camera: 0.5 });
// 浪頂離船幾格（還沒到是正的）、船被抬高幾格。船要跟著水面上去，海水才不會淹過甲板，所以抬高多少不看 k；沒有浪就是 null
export function swell(f, ms, { storm = false } = {}) {
  const b = f.kind === 'ship' ? bump(f, { storm }) : null, u = b ? ((b.from + b.to) / 2 - (ms - f.departAt) / 1000) * SWELL.speed : 1e9; return Math.abs(u) > SWELL.wide * 5 ? null : { ahead: u, lift: 0.93 * SWELL.high / Math.cosh(u / SWELL.wide) ** 2 };
}
// 這一班的亂流或大浪：warn 提醒、from～to 搖、calm 說沒事了（都是起飛後第幾秒）；沒有就是 null
// jolts：被風頂到的三下，交給大招那支 odin-strike-quake.mjs 的 quakeAt（原廠 setQuake 細抖＋會衰減的低頻大擺）
let bumps = BUMPS_ON; export const setBumps = on => { bumps = on; }; // 測試與看樣片用
export function bump(f, { storm = false } = {}) {
  if (!bumps) return null;
  const n = Number(f.id.split('-')[1]) * 2 + (f.kind === 'ship' ? 1 : 0); if (dice(n, 1) >= (storm ? CHANCE.storm : CHANCE.fair)) return null;
  const warn = SLOT[f.kind][dice(n, 2) < 0.5 ? 0 : 1], from = warn + WARN, to = from + (f.kind === 'ship' ? 12 : 5) + 2 * dice(n, 3);
  return { warn, from, to, calm: to + 1, jolts: f.kind === 'air' ? [0.35, 0.4 * (to - from), 0.7 * (to - from)].map((d, i) => ({ at: from + d, amp: 0.011 + 0.005 * dice(n, 6 + i), jit: 0.003, dur: 1.3, dir: [dice(n, 9 + i) < 0.5 ? -0.5 : 0.5, 1] })) : [] };
}
const jolt = t => t < 0 || t > 2 ? 0 : Math.sin(TAU * 1.6 * t) * Math.exp(-t / 0.55) * (1 - ss(1.4, 2, t));
// roll、pitch 度，heave 格（人高 2.6 格，頭約 0.9 格）。k：1 正常、0.5 系統減少動態、0.3 正在打字、0 關閉
export function sway(f, ms, { storm = false, k = 1 } = {}) {
  const s = (ms - f.departAt) / 1000, end = TRAVEL[f.kind], sea = f.kind === 'ship', n = Number(f.id.split('-')[1]), out = { roll: 0, pitch: 0, heave: 0, big: 0 }; if (!k || s < 0 || s > end + 2) return out;
  const p = dice(n, 4) * TAU, awake = ss(0.1, 0.75, 0.5 + 0.5 * Math.sin(TAU * s / 47 + p)) * ss(4, 12, s) * (1 - ss(end - 12, end - 4, s)); // 一半左右的時間完全平穩
  if (sea) { out.roll = 0.55 * Math.sin(TAU * s / 10 + p); out.pitch = 0.18 * Math.sin(TAU * s / 8.3); out.heave = 0.05 * Math.sin(TAU * s / 8.3 + 1); } else { out.roll = 0.2 * Math.sin(TAU * s / 11 + p); out.pitch = 0.1 * Math.sin(TAU * s / 8.7); out.heave = 0.03 * Math.sin(TAU * s / 7.1); }
  for (const q of ['roll', 'pitch', 'heave']) out[q] *= awake;
  const b = bump(f, { storm }); if (b && s > b.from && s < b.to) {
    const t = s - b.from, L = b.to - b.from, w = ss(0, 0.9, t) * (1 - ss(L - 1.4, L, t)), a = dice(n, 5) * TAU; out.big = w; for (const q of ['roll', 'pitch', 'heave']) out[q] *= 1 - w;
    if (sea) { const v = (L / 2 - t + 0.35) * SWELL.speed / SWELL.wide, tip = 2 * Math.tanh(v) / Math.cosh(v) ** 2 / 0.76981; out.pitch += SWELL.pitch * w * tip; out.roll -= SWELL.roll * w * tip; } // 船頭、右舷先被抬起來，過了浪頂再沉下去；船慢海面 0.35 秒
    else { out.heave += 0.29 * w * (0.62 * Math.sin(TAU * 0.83 * t + a) + 0.38 * Math.sin(TAU * 1.31 * t + 2 * a)); out.roll += 1.25 * w * (0.6 * Math.sin(TAU * 0.61 * t + a + 1) + 0.4 * Math.sin(TAU * 1.07 * t)); out.pitch += 0.45 * w * Math.sin(TAU * 0.74 * t + 3 * a); }
  }
  if (b) for (const { at } of b.jolts) out.heave -= 0.12 * ss(at - 0.6, at - 0.1, s) * (1 - ss(at, at + 0.25, s)); // 每一下頂撞之前先沉一點，頂到的時候彈回來
  if (b) out.heave = Math.max(-0.29, out.heave);
  const j = jolt(s) + jolt(s - end); out.heave += (sea ? 0.06 : 0.14) * j; out.roll += (sea ? 0.7 : 0.3) * j; // 離地、著地輕顛；離岸、靠岸碰一下
  for (const q of ['roll', 'pitch', 'heave']) out[q] *= k; return out;
}
// 亂流時外面的雲多往後跑了多遠（倍數 × 秒）：速度平滑加到約三倍再降回，直接給累積好的距離，雲不會跳；到站前慢慢還掉
export function rush(f, ms, { storm = false, k = 1 } = {}) {
  const b = k ? bump(f, { storm }) : null, s = (ms - f.departAt) / 1000, end = TRAVEL[f.kind]; if (!b || s <= b.from || s >= end) return 0;
  const run = (a, z, x) => { const u = Math.min(1, Math.max(0, (x - a) / (z - a))); return (z - a) * (u ** 3 - u ** 4 / 2) + Math.max(0, x - z); }; // ss 的積分
  return 2 * k * (run(b.from, b.from + 0.9, s) - run(b.to - 1.4, b.to, s)) * (1 - ss(end - 60, end, s));
}
// 站著的人被頂到：往哪邊滑幾格（0.12 秒滑出、0.5 秒站回），at＝第幾下
export function stagger(f, ms, { storm = false, k = 1 } = {}) {
  const s = (ms - f.departAt) / 1000, L = k ? bump(f, { storm })?.jolts ?? [] : [], i = L.findIndex(j => s >= j.at && s < j.at + 0.62); if (i < 0) return null;
  const u = s - L[i].at; return { at: i, step: 0.5 * k * Math.sign(L[i].dir[0]) * (u < 0.12 ? ss(0, 0.12, u) : 1 - ss(0.12, 0.62, u)) };
}
