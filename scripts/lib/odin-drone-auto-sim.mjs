// G8L-211 城鎮自動探索的軌跡量尺（g211-town-auto 驗收）：真的 createDrone＋真的自動駕駛（ops/ro-stack/dashboard/odin-drone.mjs、odin-drone-auto.mjs），
// 世界用烘焙入口抽出的原始資料（柱高圖、地面、飛行框），每 1/30 秒一幀、假時鐘。量的是交給 Legacy 鏡頭的那一份 view（眼睛、偏航、俯仰、鏡片），不看內部狀態。
import * as DroneMod from '../../ops/ro-stack/dashboard/odin-drone.mjs';
import * as AutoMod from '../../ops/ro-stack/dashboard/odin-drone-auto.mjs';

export const ASPECT = 430 / 932, FPS = 30;
const DEG = Math.PI / 180;
// 沒有表時舞台的粗估（odin-hunt-stage.mjs kind）：離可走處兩塊（16 格）以外的空地＝黑地，高出地面 5 格＝房子
function roughKind(raw, w) {
  const cw = Math.ceil(raw.W / 8), lit = new Uint8Array(cw * Math.ceil(raw.H / 8)); for (let y = 0; y < raw.H; y++) for (let x = 0; x < raw.W; x++) if (w.walkable(x, y)) lit[(y >> 3) * cw + (x >> 3)] = 1;
  return (x, y) => { if (w.solid(x, y) - w.cellG(x, y) > 5) return 2; const i = Math.floor(x / 8), j = Math.floor(y / 8); for (let b = j - 2; b <= j + 2; b++) for (let a = i - 2; a <= i + 2; a++) if (a >= 0 && a < cw && lit[b * cw + a]) return 0; return 1; };
}
// 原始資料 → 舞台交給空拍機的世界（odin-hunt-stage.mjs world()）
export function stageWorld(raw, w) {
  const topR = w.topR, anims = raw.anims ?? [], animAt = DroneMod.boxIndex(anims); let topMax = anims.reduce((v, b) => Math.max(v, b[4]), -Infinity); for (const v of topR) if (v !== DroneMod.EMPTY) topMax = Math.max(topMax, v / DroneMod.DRONE.unit);
  return { ground: (x, y) => { const g = w.cellG(x, y); return Number.isFinite(g) ? g : 0; }, pillar: (x, y) => Math.max(DroneMod.pillarAt(topR, raw.W, raw.H, x, y), animAt(x, y)), topMax, box: raw.box, gMax: raw.gMax, gMin: w.gMin, map: { W: raw.W, H: raw.H }, kind: roughKind(raw, w), real: { ground: (x, y) => w.cellG(x, y), pillar: (x, y) => w.solid(x, y), size: { W: raw.W, H: raw.H } } };
}
// 人物站的地方：照種子抽一格可走的（框內縮 6 格）
export function stand(raw, w, seed) { const R = AutoMod.rng(seed * 7919), b = raw.box; for (let k = 0; k < 5000; k++) { const x = R.range(b.x0 + 6, b.x1 - 6), y = R.range(b.y0 + 6, b.y1 - 6); if (w.walkable(x, y)) return [x, y]; } return null; }
// 從人物站的地方（可走格）用角色視角的鏡頭起飛，跑 secs 秒自動探索；act(t, drone)：中途動手（拖曳…）
export function fly(world, table, { seed = 1, secs = 90, at = null, walkers = () => [], aspect = ASPECT, drone: D = DroneMod, auto: A = AutoMod, act = () => {}, slow = 1 } = {}) {
  const [x, y] = at ?? [(world.box.x0 + world.box.x1) / 2, (world.box.y0 + world.box.y1) / 2], g = world.ground(x, y);
  let pilot = null;
  const drone = D.createDrone({ world: () => world, aspect: () => aspect, auto: { createAutoPilot: (...a) => (pilot = A.createAutoPilot(...a)), seed: () => seed, walkers: () => walkers(drone.diagnostics().auto.frames / FPS) } });
  drone.start([x, y - 12, g + 14], 0, 225, 1, { eye: [x, y - 37, g + 41], yaw: 0, pitch: 225, fov: 15 }); drone.table(table); drone.explore(true); // from：角色視角（鏡片 15°、離人物約 50 格）
  const frames = [];
  for (let k = 0; k <= secs * FPS; k++) {
    act(k / FPS, drone);
    const t0 = performance.now(), out = drone.frame(1 + ((k + 1) * 1000 * slow) / FPS), v = out.view;
    frames.push({ t: k / FPS, eye: v.eye, yaw: v.yaw, pitch: v.pitch, fov: v.fov, kind: out.auto?.kind ?? null, rec: out.auto?.rec ?? null, ms: performance.now() - t0 });
  }
  return { drone, frames, subjects: pilot?.subjects?.() ?? [], log: drone.diagnostics().auto.log, stats: drone.diagnostics().auto };
}
// 畫面正中央那條視線打到地面或建物的距離＝「看多遠」（尺度節奏用）
export function reach(world, f, max = 260) {
  const y = f.yaw * DEG, p = (f.pitch - 180) * DEG, d = [-Math.sin(y) * Math.cos(p), Math.cos(y) * Math.cos(p), -Math.sin(p)];
  for (let r = 2; r < max; r += 1.5) { const x = f.eye[0] + d[0] * r, yy = f.eye[1] + d[1] * r, h = f.eye[2] + d[2] * r; if (h <= world.ground(x, yy) || h <= world.pillar(x, yy)) return r; }
  return max;
}
export function measure(world, table, frames, { subjects = table?.subjects ?? [], gates = table?.gates ?? [], aspect = ASPECT, mod = DroneMod, auto = AutoMod, skip = t => t < 2, kinds = table?.kinds } = {}) {
  const box = { x0: 0.5, y0: 0.5, x1: world.map.W - 1.5, y1: world.map.H - 1.5 }, rect = { ...box, ground: DroneMod.edgeGround(world.ground, box) }, dt = 1 / FPS, w = { ...world, floor: () => 0 };
  const o = { cuts: 0, still: 0, wall: 0, blank: 0, v: 0, a: 0, yawV: 0, yawA: 0, pitchV: 0, pitchA: 0, cycles: 0, known: 0, unknownMax: 0, kinds: [], far: 0, near: 0, facing: 0, slow: 0, black: 0, blackSec: 0, house: 0, bare: 0, crowd: 0 };
  let still = 0, un = 0, face = 0, slow = 0, bare = 0, crowd = 0, shots = 0, phase = null, farSeen = 0; const vel = [];
  frames.forEach((f, i) => {
    if (skip(f.t)) return; // 剛按下那兩秒：畫面還在從角色視角滑過去（起訖都不是自動駕駛的）
    const g = mod.inGate(gates, f.eye[0], f.eye[1], f.eye[2]), body = world.real ?? world;
    if (!g && [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => f.eye[2] < Math.max(body.pillar(f.eye[0] + a, f.eye[1] + b), body.ground(f.eye[0] + a, f.eye[1] + b)) + 0.3)) o.wall++; // 真的建物與地面，四周各留 1 格
    if (i % 6 === 0) { // 每 0.2 秒一次的貴項目：露白、認得出、看多遠
      if (mod.blankFrac(f.eye, f.yaw, f.pitch, aspect, rect, world.gMin, 8, 14, f.fov) > 0) o.blank++;
      const seen = subjects.filter(s => auto.inFrame(w, f.eye, f.yaw, f.pitch, s)), toGate = gates.some(o => { const c = [(o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2, o.g + 5], l = auto.lookAt(f.eye, c); return Math.hypot(c[0] - f.eye[0], c[1] - f.eye[1]) < 45 && Math.abs(auto.turn(f.yaw, l.yaw)) < 9 && f.kind === 'gate'; }), ok = seen.length || g || toGate || f.kind === 'follow'; if (ok) { o.known += 0.2; un = 0; } else o.unknownMax = Math.max(o.unknownMax, un += 0.2);
      face = !g && f.kind !== 'gate' && auto.walled(world, f.eye, f.yaw, f.pitch) >= 3 ? face + 0.2 : 0; o.facing = Math.max(o.facing, face); // 滿畫面都是 10 格內的牆，連續最長幾秒（正要穿過的城門不算：柱高圖看不出門洞是空的）
      const kindAt = kinds ? (x, y) => kinds.data[(Math.max(0, y) >> 2) * kinds.cw + (Math.max(0, x) >> 2)] ?? 1 : world.kind, v = world.real ? auto.survey(world.real, kindAt, f.eye, f.yaw, f.pitch, 13, aspect, f.fov / 2, 0, 0.03) : { sky: 0, black: 0, near: 0, house: 1 };
      o.black = Math.max(o.black, v.black * 100); if (v.black > 0.002) o.blackSec += 0.2; o.house += v.house * 100; shots++; // 黑面最多佔幾％、出現幾秒；房子與地標平均佔幾％
      bare = v.house < 0.08 && !(ok && v.sky < 0.7) ? bare + 0.2 : 0; o.bare = Math.max(o.bare, bare); crowd = v.near > 0.3 && !g ? crowd + 0.2 : 0; o.crowd = Math.max(o.crowd, crowd); // 房子不到 8%、也沒有認得出的主體（只剩牆、天空、地板；或天空佔七成以上）最長幾秒；近物貼滿三成以上最長幾秒
      const r = reach(world, f), far = Math.min(60, 0.24 * Math.min(world.box.x1 - world.box.x0, world.box.y1 - world.box.y0));
      const close = g || r <= 27 || seen.some(s => Math.hypot(s.x - f.eye[0], s.y - f.eye[1]) <= auto.closeTo(s) * 1.35); // 近：正中央 27 格內，或入鏡的主體快佔滿直式畫面
      if (close) { o.near += 0.2; if (phase === 'far') phase = 'near'; } else if (r >= far) { o.far += 0.2; if (phase === 'near' && farSeen) o.cycles++; phase = 'far'; farSeen = 1; }
    }
    const q = frames[i - 1]; if (!q || skip(q.t)) return;
    const step = f.eye.map((x, k) => x - q.eye[k]), dy = auto.turn(q.yaw, f.yaw), dp = f.pitch - q.pitch;
    if (Math.hypot(...step) > 2 || Math.abs(dy) > 3 || Math.abs(dp) > 3) { o.cuts++; vel.push(null); return; }
    const v = [...step.map(x => x / dt), dy / dt, dp / dt], u = vel.at(-1); vel.push(v);
    still = Math.hypot(v[0], v[1], v[2]) < 0.3 && Math.hypot(v[3], v[4]) < 0.3 ? still + dt : 0; o.still = Math.max(o.still, still);
    slow = Math.hypot(v[0], v[1], v[2]) < 3 && Math.hypot(v[3], v[4]) < 1.5 ? slow + dt : 0; o.slow = Math.max(o.slow, slow); // 看起來像停住：每秒不到 3 格、也沒在轉
    o.v = Math.max(o.v, Math.hypot(v[0], v[1], v[2])); o.yawV = Math.max(o.yawV, Math.abs(v[3])); o.pitchV = Math.max(o.pitchV, Math.abs(v[4]));
    if (u) { o.a = Math.max(o.a, Math.hypot(v[0] - u[0], v[1] - u[1], v[2] - u[2]) / dt); o.yawA = Math.max(o.yawA, Math.abs(v[3] - u[3]) / dt); o.pitchA = Math.max(o.pitchA, Math.abs(v[4] - u[4]) / dt); }
  });
  o.house /= Math.max(1, shots);
  o.kinds = [...new Set(frames.map(f => f.kind).filter(k => k && k !== 'drift'))]; o.drift = frames.filter(f => f.kind === 'drift').length * dt;
  const ms = frames.map(f => f.ms).sort((a, b) => a - b); o.ms99 = ms[Math.floor(ms.length * 0.99)]; o.msMax = ms.at(-1);
  for (const k of Object.keys(o)) if (typeof o[k] === 'number') o[k] = +o[k].toFixed(2);
  return o;
}
