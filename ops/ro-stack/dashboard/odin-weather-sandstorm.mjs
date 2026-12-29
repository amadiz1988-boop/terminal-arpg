// G8L-211 沙塵暴互動：牆真的衝過來、陣風一股一股推、坐下或躲到牆後就站得住、滿身沙要抖掉、兩人靠近跳一下靜電、路燈在沙裡暈開、最後下泥雨。
// 時刻全部由事件資料與 hash32 算出（不用亂數、不看手機時間），畫面和遊戲伺服器看同一張表（sandTable，約 1 KB），才不會「風打在左邊、人從右邊飛出去」。
// 依據（docs/weather-interact/evidence/evidence-2.md 第三節）：最後 75 秒從 150 格外走到身邊、每秒 2 格＝最後 40 格 20 秒（中控定案第 2 點）。
import { hash32 } from './odin-gfx-sky.mjs';
import { WALL, dustAir, dustWallAt } from './odin-gfx-dustwall.mjs';
import { smooth } from './odin-gfx-funnel.mjs';
import { JOB } from './odin-gfx-weather-act.mjs';
import { PEOPLE, shelterOf } from './odin-weather-act.mjs';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const SAND = Object.freeze({ reach: 150, past: 40, speed: 2, first: 8000, gap: Object.freeze([10000, 15000]), most: 96, omen: 1500, front: 14, sparkMs: 3000, sparkLife: 260, rainMs: 60000 });
const RUN = SAND.reach / SAND.speed * 1000, PAST = SAND.past / SAND.speed * 1000;

// 牆自己只認得「0 走到 1」（odin-gfx-dustwall.mjs）：把四個階段對上去。peak＝牆腳推到事件地點的那一刻，前 150 格、後 40 格都是每秒 2 格；其餘時間慢慢逼近、慢慢過去。
export function wallPoints({ warn, peak, fade, clear }) {
  const C = WALL.cross, a = C * (1 - SAND.reach / WALL.ahead), b = C + (1 - C) * SAND.past / WALL.behind;
  return [[Math.min(warn, peak - RUN - 1), 0], [peak - RUN, a], [peak, C], [peak + PAST, b], [Math.max(fade, peak + PAST + 1), b + 0.04], [Math.max(clear, fade + 2, peak + PAST + 2), 1]];
}
// 這一刻要交給 installDustWall／dustAir 的事件。e：{ id, pos: [x, z], wind: [x, z] 往哪裡吹, ground?, strength, phases }
export function sandEvent(e, now) {
  const P = wallPoints(e.phases); if (!(now >= P[0][0] && now < P.at(-1)[0])) return null;
  const i = P.findIndex(p => now < p[0]), [a, ua] = P[i - 1], [b, ub] = P[i], span = (b - a) / (ub - ua), start = a - ua * span;
  return { id: e.id, kind: 'wall', pos: e.pos, wind: e.wind, ground: e.ground ?? 0, strength: e.strength, start, end: start + span };
}
// 時刻表：事件開始時算一次，跟開始那則訊息一起給遊戲伺服器。gusts：第幾股風在 peak 之後幾毫秒吹到事件地點
export function sandTable(e) {
  const n = Math.hypot(...e.wind) || 1, dir = e.wind.map(v => v / n), gusts = [], { peak, fade } = e.phases; let t = PAST + SAND.first;
  for (let k = 0; k < SAND.most && peak + t < fade; k++) { gusts.push(t); t += SAND.gap[0] + hash32(e.id, 'gust', k) % (SAND.gap[1] - SAND.gap[0] + 1); }
  return { id: e.id, pos: [...e.pos], dir, peak, fade, clear: e.phases.clear, gusts };
}
const along = (T, at) => dot([at[0] - T.pos[0], at[1] - T.pos[1]], T.dir);
// 牆腳碰到這個位置的時刻（撞退兩格就在這一刻，一場一次）；太前面或太後面＝null（牆走得慢，沒有撞擊感，不推）
export function hitAt(T, at) { const a = along(T, at); return a < -SAND.reach || a > SAND.past ? null : T.peak + a / SAND.speed * 1000; }
// 第 k 股風吹到這個位置的時刻：風是一道前緣，每秒走 14 格，所以上風的人先被推
export const gustAt = (T, k, at) => T.peak + T.gusts[k] + along(T, at) / SAND.front * 1000;
// 離這個位置最近的一股：{ k, at, wait 還有幾毫秒（負＝已經過了） }
export function gustNear(T, at, now) {
  let best = null; for (let k = 0; k < T.gusts.length; k++) { const t = gustAt(T, k, at), wait = t - now; if (wait > 6000) break; if (!best || Math.abs(wait) < Math.abs(best.wait)) best = { k, at: t, wait }; }
  return best;
}
// 打到前 1.5 秒的預兆：'wall'、'gust'；null＝現在沒有要打來的
export function omenOf(T, at, now) {
  const hit = hitAt(T, at); if (hit !== null && hit - now > 0 && hit - now <= SAND.omen) return { what: 'wall', left: hit - now };
  const g = gustNear(T, at, now); return g && g.wait > 0 && g.wait <= SAND.omen ? { what: 'gust', left: g.wait } : null;
}
// 給玩家的一句話。站得住就不吵他
export function sandHint(T, at, now, shelter) {
  const hit = hitAt(T, at), left = hit === null ? Infinity : hit - now; if (shelter) return null;
  if (left > 0 && left <= 20000) return '沙牆來了！坐下，或躲到房子後面就不會被推走'; const o = omenOf(T, at, now); return o ? '強風！坐下或躲到牆後' : null;
}
// 環境連帶（影片依據）：lamp 路燈該多亮（沙最濃時像夜裡）、rain 泥雨（減弱期下一分鐘）、mud 玻璃水的顏色
export function sandAfter(T, now) {
  const a = T.fade + (T.clear - T.fade) * 0.35, t = (now - a) / SAND.rainMs;
  return { lamp: smooth(T.peak - 12000, T.peak + 4000, now) * (1 - smooth(T.fade, T.fade + 60000, now)), rain: t > 0 && t < 1 ? 0.35 * smooth(0, 0.2, t) * (1 - smooth(0.75, 1, t)) : 0, mud: [0.55, 0.42, 0.28] };
}
// 靜電：沙裡兩個人靠到一格半內，「啪」一下。每人一場一次、兩次至少隔 3 秒（小電光，不是全畫面的閃）。一格 3 秒，同一格裡選哪一對用 hash32
export function createSparks() {
  const used = new Set(); let slot = -1, live = null;
  return {
    step(T, people, now, inside) {
      const k = Math.floor((now - T.peak) / SAND.sparkMs); if (live && !(now - live.at >= 0 && now - live.at < SAND.sparkLife)) live = null;
      if (k === slot || k < 0) return live; slot = k; let best = null;
      const list = people.slice(0, PEOPLE).filter(p => !used.has(p.id) && inside(p));
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const [a, b] = [list[i], list[j]]; if (Math.hypot(a.x - b.x, a.z - b.z) > 1.5) continue; const h = hash32(T.id, 'spark', Math.min(a.id, b.id), Math.max(a.id, b.id)); if (!best || h < best.h) best = { h, a, b }; }
      if (best) { used.add(best.a.id); used.add(best.b.id); live = { at: now, h: best.h, a: { ...best.a }, b: { ...best.b } }; }
      return live;
    },
    clear() { used.clear(); live = null; slot = -1; },
  };
}
// 這一格要畫的東西（交給 installAct 的 jobs；前面的優先）。
// o：{ table, event（sandEvent 的結果）, now, hero: { x, z, ground }, people（≤24，含自己）, reactions?, shed?（最近抖下來的，外面留 1 秒）, spark?, lamps?: [[x, 高, z]], solid?, calm? }
export function sandJobs({ table: T, event, now, hero, people, reactions = null, shed = [], spark = null, lamps = [], solid = null, calm = false }) {
  const jobs = [], wall = event && dustWallAt(event, now), dir = T.dir, side = [-dir[1], dir[0]], soft = calm ? 0.5 : 1;
  for (const s of shed) { const t = (now - s.at) / 1000; if (t >= 0 && t < 1) jobs.push({ kind: JOB.shed, x: s.x, z: s.z, ground: s.ground, t, size: 1, amount: 0.35 + 0.5 * s.amount, seed: s.id % 9973 }); }
  for (const m of reactions?.active(now) ?? []) { // 被推的人：腳底一道塵，畫在滑過的路上
    const d = [m.to[0] - m.from[0], m.to[1] - m.from[1]], n = Math.hypot(...d); if (!n || m.kind === 'spin') continue; const who = people.find(p => p.id === m.id);
    jobs.push({ kind: JOB.skid, x: m.to[0], z: m.to[1], ground: who?.ground ?? hero.ground, dir: d.map(v => v / n), t: clamp((now - m.at) / 900), size: n, amount: 0.75, seed: m.id % 9973 });
  }
  if (!wall) return jobs;
  if (spark) jobs.push({ kind: JOB.spark, x: spark.a.x, z: spark.a.z, ground: spark.a.ground ?? hero.ground, dir: [spark.b.x - spark.a.x, spark.b.z - spark.a.z], t: clamp((now - spark.at) / SAND.sparkLife), size: 1, amount: 0.9 * soft, seed: spark.h % 9973 });
  const airOf = p => dustAir(event, now, [p.x, p.z])?.inside ?? 0;
  for (const p of people.slice(0, PEOPLE)) { // 每個人身邊的沙：站著往後拖，站得住的從兩旁分開
    const inside = airOf(p); if (inside < 0.15) continue;
    const g = gustNear(T, [p.x, p.z], now), blow = g ? Math.exp(-(((g.wait + 250) / 700) ** 2)) : 0, held = shelterOf(p, people, dir, solid);
    if (held === 'lee') continue; // 牆後沒有風
    jobs.push({ kind: held ? JOB.part : JOB.tail, x: p.x, z: p.z, ground: p.ground ?? hero.ground, dir, t: 0.5, size: held ? 1 : 0.5 + blow, amount: inside * (held ? 0.5 + 0.5 * blow : 0.3 + 0.55 * blow) * soft, seed: p.id % 9973 });
  }
  const mine = along(T, [hero.x, hero.z]), across = dot([hero.x - T.pos[0], hero.z - T.pos[1]], side), here = airOf(hero), g = gustNear(T, [hero.x, hero.z], now);
  const lanes = (front, tag, strong) => { // 前緣上的幾股沙，照世界座標排，大家看到同一股在同一個地方
    const base = Math.floor(across / 1.8);
    for (let i = -7; i <= 7; i++) { const lane = base + i, h = hash32(T.id, tag, lane), a = front - (h % 100) / 28, s = (lane + 0.5 + ((h >>> 8) % 100) / 130) * 1.8, near = a - mine; if (Math.abs(near) > 20) continue;
      jobs.push({ kind: JOB.gust, x: T.pos[0] + dir[0] * a + side[0] * s, z: T.pos[1] + dir[1] * a + side[1] * s, ground: hero.ground, dir, t: clamp((near + 20) / 40), size: 2.2, amount: strong, seed: h % 9973 }); }
  };
  if (g && Math.abs(g.wait) < 1600) lanes(mine - g.wait / 1000 * SAND.front, `g${g.k}`, 0.62 * Math.max(0.3, here) * soft);
  const hit = hitAt(T, [hero.x, hero.z]); if (hit !== null && Math.abs(hit - now) < 1500) lanes(mine - (hit - now) / 1000 * SAND.front, 'wall', 0.8 * soft); // 牆到的前一刻，一排貼地的沙先竄過腳邊
  const { lamp } = sandAfter(T, now); if (lamp > 0.02) lamps.slice(0, 8).forEach(([x, y, z], i) => jobs.push({ kind: JOB.halo, x, z, ground: y, t: 0.5, size: mix(1.2, 3.4, here), amount: lamp * mix(0.4, 0.65, here), seed: i }));
  return jobs;
}
