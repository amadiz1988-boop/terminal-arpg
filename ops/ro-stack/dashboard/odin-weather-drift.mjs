// G8L-211 櫻吹雪、落葉互動（純函式＋一小份每人狀態）：陣風什麼時候來、花瓣葉子被吹多遠、葉堆在哪、誰踢到葉堆、誰身上積了幾片。沒有畫面、不連線、沒有計時器；畫面在 odin-gfx-drift.mjs。
// 陣風與葉堆只由事件編號和 hash32 算，全服同一份。踢葉、身上積花是「看得到的人怎麼走」的反應，只有畫面、不送伺服器、不推人、不影響走路。
import { hash32 } from './odin-gfx-sky.mjs';

const freeze = Object.freeze;
export const DRIFT = freeze({
  big: 5000, bigs: freeze([3, 4]), // 最強的一瞬：一場三到四次、每次約五秒
  every: 16, puff: 4.5, // 平常的陣風：每 16 秒一陣、吹 4.5 秒
  calm: 1 / 3, // 陣風之間空中只剩三分之一（真實影片：平時很稀，風來才一整群）
  kinds: freeze({ petals: freeze({ base: 0.7, gust: 4.6, slide: freeze([1, 2]) }), leaves: freeze({ base: 0.5, gust: 4.2, slide: freeze([4, 8]) }) }), // 風速（格／秒）；一陣把地上的推幾格
  load: 12, fill: 2.5, drop: 0.5, rest: 40, // 身上最多幾片、停著幾秒多一片、走動幾秒掉一片、停幾秒搖頭抖一次
  move: 0.6, run: 2, // 幾格／秒以上算在走、算衝
  piles: 10, pile: 1.3, regrow: 25, stick: 2.5, // 幾堆、半徑、幾秒重新積滿、踢起來會沾到幾格內的人
  trail: 32, step: 0.7, fade: 24, // 走過的痕跡：最多幾點、幾格記一點、幾秒後又被蓋滿
});
const TAU = Math.PI * 2, clamp01 = x => Math.min(1, Math.max(0, x)), ease = x => { const t = clamp01(x); return t * t * (3 - 2 * t); };
const unit = (...k) => hash32('drift', ...k) / 4294967296;
// 櫻吹雪：從樹（事件中心）吹向觀看點；落葉每一場自己一個方向
export const windOf = event => { if (event.kind === 'petals' && event.x !== undefined) { const x = event.view.x - event.x, y = event.view.y - event.y, n = Math.hypot(x, y) || 1; return [x / n, y / n]; } const a = unit(event.id, 'way') * TAU; return [Math.cos(a), Math.sin(a)]; };

// 最強的幾次：把高峰平分成三或四段，每段裡挑一刻；前後都留空
export function gustsOf(event) {
  const { peak, fade } = event.phases, n = DRIFT.bigs[0] + (hash32('drift', event.id, 'n') % (DRIFT.bigs[1] - DRIFT.bigs[0] + 1)), slot = (fade - peak - 20e3) / n;
  return freeze(Array.from({ length: n }, (_, i) => Math.round(peak + 10e3 + slot * (i + 0.15 + 0.7 * unit(event.id, 'big', i)))));
}
// 現在在不在最強的那一瞬：env 0～1（頭尾各 0.7 秒漸進漸出）、go 0～1（從哪掃到哪）
export function bigAt(gusts, ms) { for (const at of gusts) { const e = ms - at; if (e >= 0 && e < DRIFT.big) return { env: ease(e / 700) * ease((DRIFT.big - e) / 700), go: e / DRIFT.big }; } return { env: 0, go: 0 }; }
// 平常的風：now 0～1 這一刻吹多大；air 空中的已經被帶了幾格；slide 地上的被推了幾格；amount 空中剩幾成。全部是連續的，任何時候打開畫面都接得上
const past = { id: null, k: 0, sum: 0 }; // 前面幾陣已經推了幾格：記著，不必每格從頭加
export function windAt(event, ms) {
  const K = DRIFT.kinds[event.kind], t = Math.max(0, (ms - event.phases.announce) / 1000), P = DRIFT.puff, k = Math.floor(t / DRIFT.every), push = i => K.slide[0] + (K.slide[1] - K.slide[0]) * unit(event.id, 'push', i);
  const e = t - k * DRIFT.every - 1 - (DRIFT.every - P - 2) * unit(event.id, 'puff', k), u = clamp01(e / P), done = u - Math.sin(TAU * u) / TAU, now = Math.sin(Math.PI * u) ** 2; if (past.id !== event.id || past.k > k) { past.id = event.id; past.k = past.sum = 0; } while (past.k < k) past.sum += push(past.k++); const slide = past.sum + push(k) * done;
  return { now, air: K.base * t + K.gust * P / 2 * (k + done), slide, amount: DRIFT.calm + (1 - DRIFT.calm) * now };
}
// 葉堆：觀賞點附近約 10 堆，優先靠牆（open 說不能站的旁邊）；彼此隔 4 格
export function pilesOf(event, { open = () => true, reach = 14 } = {}) {
  const { view, id } = event, out = [], tries = [];
  for (let i = 0; i < 160; i++) { const a = unit(id, 'pa', i) * TAU, r = 2 + Math.sqrt(unit(id, 'pr', i)) * (reach - 2), x = Math.round(view.x + Math.cos(a) * r), y = Math.round(view.y + Math.sin(a) * r); if (open(x, y)) tries.push({ x, y, wall: [[2, 0], [-2, 0], [0, 2], [0, -2]].some(([p, q]) => !open(x + p, y + q)) }); }
  for (const p of [...tries.filter(q => q.wall), ...tries.filter(q => !q.wall)]) if (out.length < DRIFT.piles && out.every(o => Math.hypot(o.x - p.x, o.y - p.y) >= 4)) out.push(p);
  return freeze(out.map(({ x, y }) => freeze({ x, y })));
}

// 每人、每堆的狀態。step(秒, people)：people [{ id, x, z }]（世界座標，最多 24 人，主角第一個）。只記看得到的人；離開名單就忘掉
export function createDrift({ kind, piles = [] }) {
  const men = new Map(), heaps = piles.map(p => ({ x: p.x + 0.5, z: p.y + 0.5, full: 1, age: 99, dx: 0, dz: 0 })), trail = []; let round = 0, steps = 0;
  const shed = (m, keep) => { if (m.load <= keep) return; m.was = m.load; m.load = keep; m.fall = 0; };
  function step(dt, people) {
    round++;
    for (const p of people) {
      let m = men.get(p.id); if (!m) men.set(p.id, m = { x: p.x, z: p.z, vx: 0, vz: 0, idle: 0, load: 0, was: 0, fall: 9, shake: 9, tick: 0, px: p.x, pz: p.z, seen: 0 }); m.seen = round;
      const jump = Math.hypot(p.x - m.x, p.z - m.z) > 4, k = Math.min(1, dt * 8), vx = jump || !dt ? 0 : (p.x - m.x) / dt, vz = jump || !dt ? 0 : (p.z - m.z) / dt; m.vx += (vx - m.vx) * k; m.vz += (vz - m.vz) * k; m.x = p.x; m.z = p.z; m.fall += dt; m.shake += dt; // 傳送不算衝
      const v = Math.hypot(m.vx, m.vz);
      if (v > DRIFT.move) { m.idle = 0; m.tick += dt; if (m.tick >= DRIFT.drop) { m.tick = 0; shed(m, m.load - 1 < 0 ? 0 : m.load - 1); } } else { m.idle += dt; m.tick += dt; if (m.tick >= DRIFT.fill) { m.tick = 0; if (m.load < DRIFT.load) m.load++; } if (m.idle >= DRIFT.rest) { m.idle = 0; m.shake = 0; shed(m, 2); } }
      if (jump) { m.px = p.x; m.pz = p.z; } else if (Math.hypot(p.x - m.px, p.z - m.pz) >= DRIFT.step) { m.px = p.x; m.pz = p.z; trail.push({ x: p.x, z: p.z, age: 0, slot: steps++ % DRIFT.trail }); if (trail.length > DRIFT.trail) trail.shift(); } // 滿了丟最舊的
      if (v > DRIFT.run) for (const h of heaps) if (h.full > 0.35 && Math.hypot(h.x - p.x, h.z - p.z) < DRIFT.pile * 0.8) {
        h.dx = m.vx / v; h.dz = m.vz / v; h.age = 0; h.full = 0.12; for (const q of people) { const n = men.get(q.id), ax = q.x - h.x, az = q.z - h.z; if (n && q.id !== p.id && Math.hypot(ax, az) < DRIFT.stick && ax * h.dx + az * h.dz > -0.3) n.load = Math.min(DRIFT.load, n.load + 4); }
      }
    }
    for (const [id, m] of men) if (m.seen !== round) men.delete(id);
    for (const h of heaps) { h.age += dt; if (h.age > 4 && people.every(p => Math.hypot(p.x - h.x, p.z - h.z) > DRIFT.pile)) h.full = Math.min(1, h.full + dt / DRIFT.regrow); }
    for (const t of trail) t.age += dt; while (trail[0]?.age > DRIFT.fade) trail.shift();
  }
  return { kind, step, of: id => men.get(id) ?? null, heaps, trail, clear() { men.clear(); trail.length = 0; } };
}
// 搖頭：抖落那一下頭左右晃多少（弧度）；畫人的那邊拿去用，0＝沒在搖
export const shakeOf = m => (m && m.shake < 0.8 ? Math.sin(m.shake * TAU * 3.75) * 0.22 * (1 - m.shake / 0.8) : 0);
