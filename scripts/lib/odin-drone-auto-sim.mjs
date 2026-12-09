// G8L-211 空拍機自動探索：模擬器（node；PLAN r3 §5.6、§9）。讀真實的表＋烘焙世界，用手機同一個 createAutoPilot 跑 N 秒，
// 雲台用手動版同一個 follow（自動上限），每 dt 秒一幀；量：中央 1/3 有沒有主體、不撞／不出框、重複率（近似重複＝同主體同樣板且眼睛軌跡離散 Fréchet ≤ max(4, 0.15×距離)）。
import { DRONE, follow, pitchFloor } from '../../ops/ro-stack/dashboard/odin-drone.mjs';
import { AUTO, createAutoPilot, frechet, lookAt, nearDup, shotPath } from '../../ops/ro-stack/dashboard/odin-drone-auto.mjs';
import { visibleCount } from './odin-drone-auto-bake.mjs';

const DEG = Math.PI / 180;
export const okOf = w => (x, y, h) => { const b = w.boxAt(h); return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && h <= w.hTop && h >= w.floorAt(x, y) + 0.5; };
// 畫面上一點（實體座標）投影到 [−1, 1]（右、上）；在背後回 null
export function project(eye, yaw, pitch, p, aspect, fov = DRONE.fov) {
  const y = yaw * DEG, q = (pitch - 180) * DEG, tV = Math.tan((fov / 2) * DEG), tH = tV * aspect;
  const f = [-Math.sin(y) * Math.cos(q), Math.cos(y) * Math.cos(q), -Math.sin(q)], r = [Math.cos(y), Math.sin(y), 0], u = [-Math.sin(y) * Math.sin(q), Math.cos(y) * Math.sin(q), Math.cos(q)];
  const v = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], z = v[0] * f[0] + v[1] * f[1] + v[2] * f[2];
  if (z <= 0.5) return null;
  return [(v[0] * r[0] + v[1] * r[1]) / (z * tH), (v[0] * u[0] + v[1] * u[1] + v[2] * u[2]) / (z * tV)];
}
// 畫面中央 1/3（左右、上下都在中間那三分之一）裡有沒有一個看得到的主體：主體的 11 個點（主軸 9 點、左右）任一點在中央格，且主體 5 個取樣點至少 2 點沒被擋
export function centerSubject(w, subs, eye, yaw, pitch, aspect) {
  for (const s of subs) {
    // 主軸（底到頂）取 9 點＋左右兩點：近拍高塔時塔身佔滿中央、但底和頂都在中央格外，只取 3 點會誤判成「沒有主體」
    const pts = [...Array.from({ length: 9 }, (_, k) => [s.x, s.y, s.g + 0.3 + (s.H - 0.3) * (k / 8)]), [s.x + s.R * 0.6 * Math.cos(yaw * DEG), s.y + s.R * 0.6 * Math.sin(yaw * DEG), s.z], [s.x - s.R * 0.6 * Math.cos(yaw * DEG), s.y - s.R * 0.6 * Math.sin(yaw * DEG), s.z]];
    if (!pts.some(p => { const q = project(eye, yaw, pitch, p, aspect); return q && Math.abs(q[0]) <= 1 / 3 && Math.abs(q[1]) <= 1 / 3; })) continue;
    const bs = { ...s, box: [s.x - s.R * 0.7, s.y - s.R * 0.7, s.x + s.R * 0.7, s.y + s.R * 0.7] };
    if (visibleCount(w, bs, eye) >= 2) return s;
  }
  return null;
}
export function simulate(table, w, { seed = 1, seconds = 90, dt = 1 / 30, start, aspect = 384 / 672 } = {}) {
  const ok = okOf(w), pilot = createAutoPilot(table, { seed, world: { ok, floor: (e, y) => pitchFloor(e, y, aspect, w.rect, w.gMin) } });
  const st = start ?? { eye: [w.W / 2, w.H / 3, 40], yaw: 0, pitch: 220, vel: [0, 0, 0] };
  let yaw = st.yaw, pitch = st.pitch, yv = 0, pv = 0;
  pilot.start(st, 0);
  const frames = [];
  for (let t = 0; t <= seconds; t += dt) {
    const s = pilot.sample(t); if (!s) break;
    const l = lookAt(s.eye, s.aim); let ty = l.yaw + s.off[0];
    ty = yaw + ((((ty - yaw) % 360) + 540) % 360) - 180;
    const floorP = pitchFloor(s.eye, yaw, aspect, w.rect, w.gMin), tp = Math.min(DRONE.pitchMax, Math.max(l.pitch + s.off[1], floorP + 2));
    if (s.cut) { yaw = ty; pitch = tp; yv = pv = 0; }
    [yaw, yv] = follow(yaw, ty, yv, AUTO.look, AUTO.yawRate, AUTO.yawAccel, dt);
    [pitch, pv] = follow(pitch, tp, pv, AUTO.look, AUTO.pitchRate, AUTO.pitchAccel, dt);
    pitch = Math.max(pitch, floorP);
    frames.push({ t, eye: s.eye, yaw, pitch, kind: s.kind, tpl: s.shot.tpl, subject: s.shot.s.label, ok: ok(...s.eye), cut: s.cut });
  }
  return { pilot, frames, log: pilot.log() };
}
// 中央無主體：每幀判一次，連續最長幾秒、總共幾秒
export function centerStats(w, table, frames, aspect = 384 / 672, every = 3) {
  const dtF = frames.length > 1 ? frames[1].t - frames[0].t : 0.1;
  let run = 0, maxRun = 0, total = 0, n = 0;
  for (let i = 0; i < frames.length; i += every) {
    const f = frames[i], has = centerSubject(w, table.subjects, f.eye, f.yaw, f.pitch, aspect); n++;
    if (has) run = 0; else { run += dtF * every; total += dtF * every; maxRun = Math.max(maxRun, run); }
  }
  return { maxRun: +maxRun.toFixed(1), total: +total.toFixed(1), frames: n };
}
// 近似重複（PLAN §5.6）：同主體、同樣板，且兩條眼睛軌跡（每鏡 16 點）的離散 Fréchet ≤ max(4, 0.15×平均距離)
export { frechet, nearDup }; // 同一個判定（產品端用它擋重複，這裡用它量）
export function shotPaths(table, w, seed, count) { // 只跑生成（不跑每幀），快：給重複率用
  const pilot = createAutoPilot(table, { seed, world: { ok: okOf(w), floor: (e, y) => pitchFloor(e, y, 384 / 672, w.rect, w.gMin) } });
  pilot.start({ eye: [w.W / 2, w.H / 3, 40], yaw: 0, pitch: 220, vel: [0, 0, 0] }, 0);
  const out = []; let t = 0;
  while (out.length < count && t < count * 40) {
    const s = pilot.sample(t);
    if (s?.kind === 'shot' && s.rec && out.at(-1)?.rec !== s.rec) out.push({ rec: s.rec, si: s.shot.s.i, tpl: s.shot.tpl, d: s.shot.d || 20, path: shotPath(s.shot) });
    t += 0.5;
  }
  return out;
}
export function repeatStats(shots, win = 200) {
  let dup = 0;
  for (let i = 0; i < shots.length; i++) for (let j = Math.max(0, i - win + 1); j < i; j++) if (nearDup(shots[i], shots[j])) { dup++; break; }
  const tri = new Map(); let triDup = 0;
  for (let i = 2; i < shots.length; i++) { const k = `${shots[i - 2].si}-${shots[i - 1].si}-${shots[i].si}`; if (tri.has(k) && i - tri.get(k) < win) triDup++; tri.set(k, i); }
  return { shots: shots.length, R1: +(dup / Math.max(1, shots.length)).toFixed(4), R2: +(triDup / Math.max(1, shots.length - 2)).toFixed(4) };
}
export function crossStats(a, b) { let n = 0; for (const x of a) if (b.some(y => nearDup(x, y))) n++; return +(n / Math.max(1, a.length)).toFixed(4); }
