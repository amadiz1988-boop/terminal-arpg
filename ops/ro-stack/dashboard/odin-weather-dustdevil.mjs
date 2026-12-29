// G8L-211 塵捲風互動：照路線走過空地，可以追、可以閃、可以站在前面等；走進去被帶著轉一圈再甩出來，坐下只會沾沙；三個人以上同時站進去它就散開、過幾秒在旁邊長回來。
// 路線由事件資料、hash32 與地圖能不能走算出（人人相同），一張表 2 KB 內，跟開始那則訊息一起給遊戲伺服器：畫面和推人看同一條路。
// 依據（docs/weather-interact/evidence/evidence-2.md 第八節）：來得快去得快，最強那段裡 3～5 個、每個 60～120 秒；人停下來看，沒人逃。
import { hash32 } from './odin-gfx-sky.mjs';
import { funnelAt, smooth } from './odin-gfx-funnel.mjs';
import { JOB } from './odin-gfx-weather-act.mjs';
import { PEOPLE } from './odin-weather-act.mjs';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), unit = (...p) => hash32(...p) / 4294967296, tenth = x => Math.round(x * 10) / 10;
export const DEVIL = Object.freeze({ step: 4000, speed: 0.95, roam: 11, wide: 1.3, life: Object.freeze([60000, 120000]), rest: 6000, pull: 2, core: 0.9, near: 7, look: 9, party: 3, gone: Object.freeze([700, 5000, 3000]) }); // 每 4 秒一個路點、每秒 0.95 格（走路追得上）；散掉 0.7 秒、不見 5 秒、長回來 3 秒

// 從 a 到 b 一路都走得過去（左右與終點前方各留 1.3 格）
function clear(open, a, b) {
  const d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(...d) || 1, s = [-d[1] / n * DEVIL.wide, d[0] / n * DEVIL.wide];
  for (let i = 0; i <= (n + DEVIL.wide) * 2; i++) { const t = i / (n * 2), x = a[0] + d[0] * t, z = a[1] + d[1] * t; for (const k of [-1, -0.5, 0, 0.5, 1]) if (!open(Math.floor(x + s[0] * k), Math.floor(z + s[1] * k))) return false; }
  return true;
}
// 事件開始時算一次。e：{ id, pos: [x, z] 大家站的空地, wind, phases, strength, ground? }；open(x, z)：這一格能不能走
export function devilTable(e, open = () => true) {
  const { peak, fade } = e.phases, room = Math.max(0, fade - peak), n = clamp(3 + hash32(e.id, 'count') % 3, 1, Math.max(1, Math.floor(room / (DEVIL.life[0] + DEVIL.rest)))), slot = room / n, list = [];
  for (let k = 0; k < n; k++) {
    const life = Math.min(slot - DEVIL.rest, DEVIL.life[0] + unit(e.id, 'life', k) * (DEVIL.life[1] - DEVIL.life[0])); if (life < 20000) break;
    const start = Math.round(peak + slot * k + unit(e.id, 'start', k) * (slot - DEVIL.rest - life)), steps = Math.ceil(life / DEVIL.step), far = DEVIL.step / 1000 * DEVIL.speed; let at = [...e.pos];
    for (let i = 0; i < 16; i++) { const a = (unit(e.id, 'from', k) + i / 16) * Math.PI * 2, r = i < 8 ? 9 : 5, p = [e.pos[0] + Math.cos(a) * r, e.pos[1] + Math.sin(a) * r]; if (clear(open, p, e.pos)) { at = p; break; } }
    const path = [at.map(tenth)]; let head = Math.atan2(e.pos[1] - at[1], e.pos[0] - at[0]);
    for (let i = 1; i <= steps; i++) {
      const w = unit(e.id, 'goal', k, i >> 2) * Math.PI * 2, goal = [e.pos[0] + Math.cos(w) * 5, e.pos[1] + Math.sin(w) * 5], want = Math.atan2(goal[1] - at[1], goal[0] - at[0]); // 每 16 秒換一個人群附近的目標：一直在大家腳邊晃
      const turn = Math.atan2(Math.sin(want - head), Math.cos(want - head)), base = head + clamp(turn, -1, 1) + (unit(e.id, 'veer', k, i) - 0.5) * 0.7; // 一次最多轉 57 度，走起來是彎的
      const next = [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI].map(b => [base + b, [at[0] + Math.cos(base + b) * far, at[1] + Math.sin(base + b) * far]]).find(([, p]) => Math.hypot(p[0] - e.pos[0], p[1] - e.pos[1]) < DEVIL.roam && clear(open, at, p));
      if (next) { head = next[0]; at = next[1]; } path.push(at.map(tenth)); // 四面都不通：原地轉
    }
    list.push({ start, end: Math.round(start + life), path });
  }
  return { id: e.id, strength: e.strength ?? 1, wind: [...e.wind], list };
}
// 這一刻的塵捲風：{ k, u, pos, start, end, strength }；沒有＝null。scatters：伺服器說散掉了 [{ k, at }]
export function devilAt(T, now, scatters = []) {
  const k = T.list.findIndex(d => now >= d.start && now < d.end); if (k < 0) return null;
  const d = T.list[k], f = (now - d.start) / DEVIL.step, i = Math.min(d.path.length - 2, Math.floor(f)), t = clamp(f - i), P = j => d.path[clamp(j, 0, d.path.length - 1)], [a, b, c, e] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
  const m0 = [0, 1].map(m => (c[m] - a[m]) * 0.25), m1 = [0, 1].map(m => (e[m] - b[m]) * 0.25), t2 = t * t, t3 = t2 * t; // 轉彎順，但離兩點連線不到半格：路點只驗過連線左右 1.3 格，急彎不能切進牆角
  const pos = [0, 1].map(m => (2 * t3 - 3 * t2 + 1) * b[m] + (t3 - 2 * t2 + t) * m0[m] + (3 * t2 - 2 * t3) * c[m] + (t3 - t2) * m1[m]), [off, hold, grow] = DEVIL.gone;
  let strength = T.strength; for (const s of scatters) { const g = now - s.at; if (s.k === k && g >= 0 && g < off + hold + grow) strength *= g < off ? 1 - smooth(0, off, g) : smooth(off + hold, off + hold + grow, g); }
  return { k, u: (now - d.start) / (d.end - d.start), pos, start: d.start, end: d.end, strength };
}
// 交給 installFunnel／installDebris 的事件：漏斗自己會慢慢飄（funnelAt），先扣掉那一段，畫出來才正好在路線上
export function devilEvent(T, d, now, ground = 0) {
  if (!d) return null;
  const e = { id: `${T.id}-${d.k}`, kind: 'devil', pos: [0, 0], wind: T.wind, ground, strength: d.strength, start: d.start, end: d.end }, drift = funnelAt(e, now)?.pos ?? [0, 0];
  return { ...e, pos: [d.pos[0] - drift[0], d.pos[1] - drift[1]] };
}
// 在它的哪裡：'core' 會被帶著轉一圈甩出來、'pull' 被拉一格、null。伺服器推人用同一條；坐著的人不動，只沾沙。剛冒出來、快散掉、散開時不算
export function reachOf(d, [x, z], sitting = false) {
  if (!d || sitting || d.strength < 0.5 || d.u < 0.08 || d.u > 0.9) return null;
  const r = Math.hypot(x - d.pos[0], z - d.pos[1]); return r <= DEVIL.core ? 'core' : r <= DEVIL.pull ? 'pull' : null;
}
// 同時站進去幾個人；到 DEVIL.party 個就該散（由伺服器決定並推給大家）
export const crowdIn = (d, people) => (d ? people.filter(p => Math.hypot(p.x - d.pos[0], p.z - d.pos[1]) <= DEVIL.pull).length : 0);
// 沾沙多快（給 createCoat）：坐在裡面也會
export const dustRate = (d, p) => (d ? 8 * d.strength * (1 - smooth(0.8, 2.6, Math.hypot(p.x - d.pos[0], p.z - d.pos[1]))) : 0);
// 城裡的居民轉頭看它：回要面向的方向；太遠＝null。shy：很近，可以演遮臉
export function gazeOf(d, p) {
  if (!d || d.strength < 0.3) return null; const v = [d.pos[0] - p.x, d.pos[1] - p.z], r = Math.hypot(...v); return r > DEVIL.look || r < 0.01 ? null : { dir: v.map(x => x / r), shy: r < 3 };
}
export function devilHint(d, me) {
  if (!d || d.strength < 0.5) return null; const r = Math.hypot(me.x - d.pos[0], me.z - d.pos[1]); return r < 6 && !me.sitting ? '塵捲風過來了！走進去會被帶著轉一圈，坐下就只沾沙' : null;
}
// 這一格要畫的東西（交給 installAct）。o：{ devil（devilAt 的結果）, now, hero, people（≤24，含自己）, reactions?, shed?, scatters?: [{ k, at, pos }], calm? }
export function devilJobs({ devil: d, now, hero, people, reactions = null, shed = [], scatters = [], ground = null, calm = false }) {
  const jobs = [], soft = calm ? 0.5 : 1, floor = ground ?? hero.ground;
  for (const s of shed) { const t = (now - s.at) / 1000; if (t >= 0 && t < 1) jobs.push({ kind: JOB.shed, x: s.x, z: s.z, ground: s.ground, t, size: 1, amount: 0.35 + 0.5 * s.amount, seed: s.id % 9973 }); }
  for (const m of reactions?.active(now) ?? []) {
    const p = people.find(q => q.id === m.id); if (!p) continue; const t = (now - m.at) / 1250, v = [m.to[0] - m.from[0], m.to[1] - m.from[1]], n = Math.hypot(...v), up = p.ground ?? floor;
    if (m.kind === 'spin') jobs.push({ kind: JOB.swirl, x: m.from[0], z: m.from[1], ground: up, t: 0.5, size: 0.85, amount: 0.95 * soft * smooth(0, 0.12, t) * (1 - smooth(0.7, 1, t)), seed: m.id % 9973 });
    if (n > 0 && (m.kind !== 'spin' || t > 0.6)) jobs.push({ kind: JOB.skid, x: m.to[0], z: m.to[1], ground: up, dir: v.map(x => x / n), t: clamp(m.kind === 'spin' ? (t - 0.6) / 0.4 : (now - m.at) / 900), size: n, amount: 0.7, seed: m.id % 9973 });
  }
  for (const s of scatters) { const t = (now - s.at) / 1100; if (s.pos && t >= 0 && t < 1) for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.4; jobs.push({ kind: JOB.skid, x: s.pos[0] - Math.cos(a) * 0.4, z: s.pos[1] - Math.sin(a) * 0.4, ground: floor, dir: [-Math.cos(a), -Math.sin(a)], t, size: 1 + 2.4 * t, amount: 0.95, seed: hash32('scatter', s.k, i) % 9973 }); } }
  if (!d || !(d.strength > 0.02)) return jobs;
  const live = d.strength * smooth(0, 0.1, d.u) * (1 - smooth(0.85, 0.98, d.u)), mine = Math.hypot(hero.x - d.pos[0], hero.z - d.pos[1]);
  jobs.push({ kind: JOB.swirl, x: d.pos[0], z: d.pos[1], ground: floor, t: 0.5, size: 1.5, amount: 0.75 * live, seed: 11 + d.k }); // 紙屑、葉子跟著飛
  if (mine < 3) for (let i = 0; i < 2; i++) jobs.push({ kind: JOB.swirl, x: hero.x, z: hero.z, ground: floor, t: 0.5, size: 1.9 + 0.9 * i, amount: 0.8 * live * soft * (1 - smooth(0.6, 2.6, mine)), seed: 40 + i }); // 走進去：四周全是轉的沙
  for (const p of people.slice(0, PEOPLE)) { // 腳邊的沙往它那邊跑：還沒靠近就看得出它在哪
    const v = [d.pos[0] - p.x, d.pos[1] - p.z], r = Math.hypot(...v); if (r > DEVIL.near || r < 0.6) continue;
    jobs.push({ kind: JOB.inflow, x: p.x, z: p.z, ground: p.ground ?? floor, dir: v.map(x => x / r), t: 0.5, size: Math.min(2.2, r), amount: 0.7 * live * soft * (1 - smooth(2.5, DEVIL.near, r)), seed: p.id % 9973 });
  }
  return jobs;
}
