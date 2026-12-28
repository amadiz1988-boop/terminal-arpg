// G8L-211 會生活的城鎮：排劇本（離線）。先有目的，才有路線（使用者 12/26：原本一直在玩家附近折返，很怪）。
// 每位一天（T 毫秒）的行程：從門口出來 → 找人聊天、辦事、看東西 → 進屋休息 → 再出來。每一趟先抽目的地，再找路；不走三分鐘內走過的路，和已經排好的人逐刻比對，不穿人。頭尾相接。
// 不為玩家多排人：站在哪裡看，看到的都是剛好路過或在那裡有事的人，偶爾沒人很正常。
import { STEP, far, lasts, pose, trace } from '../../ops/ro-stack/dashboard/odin-town-path.mjs';
import { PLAN } from '../../ops/ro-stack/dashboard/odin-town-plan.mjs';

const TICK = 125; // 比對穿人用的時間格
// 直式手機站定時看得到誰（12/25 用真鏡頭的矩陣量：腳在畫面裡＝上 11 格、下 9 格；左右中間 3.8 格，越遠越寬）。dx、dy：人減玩家
export const VIEW = Object.freeze({ side: 3.8, up: 11, down: 9, widen: 0.04 });
export const inPhone = (dx, dy) => dy <= VIEW.up && dy >= -VIEW.down && Math.abs(dx) <= VIEW.side + VIEW.widen * dy;
export const inWide = (dx, dy) => dy <= 11 && dy >= -9 && Math.abs(dx) <= 17.8 + 0.18 * dy; // 橫放的鏡頭
// 站在 (x, y) 不動，直式畫面裡看得到居民的時間比例，每十分鐘一格（同一座城不同十分鐘差很多，只量一格不準）。測試和上線檢查都用這一支：從 from 起算一整個遊戲天
export function presence(town, x, y, from, spans = 12) {
  const o = {}; return Array.from({ length: spans }, (_, k) => { let n = 0; for (let s = 0; s < 600; s += 2) { const t = from + (k * 600 + s) * 1000; if (town.agents.some(lap => { const a = town.now(lap, t); return a && town.where(a, town.time(t), o).on && inPhone(o.x - x, o.y - y); })) n++; } return n / 300; });
}
// 找一條路：八方位、轉彎加價，走出來是幾段長直線。cost(x, y)：那一格多貴（站不住回 0）；只在兩端外圍 pad 格裡找。回折點 [x, y, x, y, …]，走不到回 null
export function route(cost, ax, ay, bx, by, pad = 10) {
  const X = Math.min(ax, bx) - pad, Y = Math.min(ay, by) - pad, W = Math.abs(ax - bx) + pad * 2 + 1, H = Math.abs(ay - by) + pad * 2 + 1, size = W * H;
  const best = new Float32Array(size).fill(Infinity), pre = new Int32Array(size).fill(-1), way = new Int8Array(size).fill(-1), shut = new Uint8Array(size), heap = [], keys = [];
  const push = (v, key) => { let i = heap.length; heap.push(v); keys.push(key); while (i) { const p = (i - 1) >> 1; if (keys[p] <= key) break; keys[i] = keys[p]; heap[i] = heap[p]; i = p; } keys[i] = key; heap[i] = v; };
  const pop = () => { const v = heap[0], k = keys.pop(), e = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && keys[c + 1] < keys[c]) c++; if (keys[c] >= k) break; keys[i] = keys[c]; heap[i] = heap[c]; i = c; } keys[i] = k; heap[i] = e; } return v; };
  const ahead = (x, y) => { const dx = Math.abs(x - bx), dy = Math.abs(y - by); return dx + dy - 0.586 * Math.min(dx, dy); }, start = (ay - Y) * W + ax - X, end = (by - Y) * W + bx - X;
  best[start] = 0; push(start, ahead(ax, ay));
  while (heap.length) {
    const v = pop(); if (shut[v]) continue; shut[v] = 1;
    if (v === end) { const p = []; let d = -2; for (let u = v; u >= 0; u = pre[u]) { if (way[u] !== d || u === start) p.push(Math.floor(u / W) + Y, (u % W) + X); d = way[u]; } return p.toReversed(); }
    const x = (v % W) + X, y = Math.floor(v / W) + Y;
    for (let e = 0; e < 8; e++) {
      const [dx, dy] = STEP[e], nx = x + dx, ny = y + dy; if (nx < X || ny < Y || nx >= X + W || ny >= Y + H) continue;
      const u = (ny - Y) * W + nx - X; if (shut[u]) continue;
      const w = cost(nx, ny); if (!w || (dx && dy && (!cost(nx, y) || !cost(x, ny)))) continue;
      const turn = way[v] < 0 ? 0 : Math.abs(((e - way[v] + 12) % 8) - 4), g = best[v] + (dx && dy ? Math.SQRT2 : 1) * w + [0, 0.8, 4, 9, 20][turn];
      if (g < best[u]) { best[u] = g; pre[u] = v; way[u] = e; push(u, g + ahead(nx, ny)); }
    }
  }
  return null;
}

export function mulberry(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// 個性：想做什麼（門、找站著的人、辦事、看東西、回自己的老位子）、停多久的倍數、多愛約朋友
export const MIND = Object.freeze({
  shy: { door: 1.2, friend: 0.6, shop: 0.8, sight: 2.2, home: 2, slow: 1.3, meet: 0.6 }, quick: { door: 1.4, friend: 0.8, shop: 2.4, sight: 0.6, home: 1, slow: 0.7, meet: 0.8 }, chatty: { door: 0.8, friend: 2.6, shop: 1, sight: 0.8, home: 1, slow: 1.15, meet: 1.4 },
  stroll: { door: 0.7, friend: 1, shop: 0.8, sight: 2.4, home: 1, slow: 1.1, meet: 1 }, march: { door: 1, friend: 0.7, shop: 1, sight: 2, home: 1, slow: 0.8, meet: 0.6 }, pet: { door: 0.8, friend: 2, shop: 0.8, sight: 1.6, home: 1, slow: 0.9, meet: 1 }, cat: { door: 0.8, friend: 1.2, shop: 0.5, sight: 2.6, home: 2, slow: 1.2, meet: 0.6 },
});
// 停幾秒；一次出門多久內要進屋一次（下雨換行程只在屋裡換，雨最短下 20 分鐘，所以兩次進屋之間不超過 gap）；走過的路多久內不再走；多遠算順路
export const HABIT = Object.freeze({ stay: { friend: [30, 85], shop: [15, 40], sight: [20, 60], home: [30, 80], door: [30, 100] }, outing: 330000, gap: 570000, fresh: 180000, near: [13, 75], rest: 15000 });
const NIGHT = h => h >= 22 || h < 5;

// seats：[x, y, 地點]；nodes：k＝door 門／gate 城門／friend 站著的人旁邊／shop 辦事／sight 看東西／meet 約見面／home 自己的老位子；cast：[{ ms, kind, gait, beat, hop }]；ok(x, y)：站得住（或正在走進門）；cost(x, y)：找路的價錢
// homes：每一位從哪個位子開始一天（有門的城＝門）；own：自己的老位子（沒有的 -1）；weight：每個位子多常有人去；anchors：[{ who, s 位子, t0 幾時前要到, early 最多早到多久, stay 待多久, meet 第幾場約會, must 一定要到 }]；wet：排雨天那一份；soon：多久內去過的地方很少再去；patience：試幾次赴不了就算了；idle：在外面沒事做最多多站多久（死巷要等三分鐘才走得回去）；ease：閒著的時間（看東西、老位子）幾倍，找人聊天跟著短一點，玩家才找得到有空的人
export function writeScript({ seats, nodes, cast, ok, cost, box, T, homes, own = homes.map(() => -1), weight = seats.map(() => 1), anchors = [], phases = null, seed = 1, wet = false, soon = 2400000, idle = 60000, patience = 25, ease = 1, day = 7200000, log = () => {} }) {
  const R = mulberry(seed), among = (a, b) => a + R() * (b - a), any = L => L[Math.floor(R() * L.length)], draw = (L, f) => { const W = L.map(f); let r = R() * W.reduce((a, b) => a + b, 0); return L[W.findIndex(v => (r -= v) < 0)] ?? -1; }, [BX, BY, BW, BH] = box, ticks = T / TICK, up = v => Math.ceil(v / 250) * 250, S = seats.length;
  const kind = seats.map(v => nodes[v[2]].k), into = seats.map(([x, y, n]) => (nodes[n].in ? [x + nodes[n].in[0], y + nodes[n].in[1]] : null)), pace = cast.map(c => Math.round(c.ms * (wet ? PLAN.wet : 1))), doors = kind.flatMap((k, s) => (k === 'door' ? [s] : [])), town = doors.length > 0;
  // ---- 誰在哪：每一刻、每 16 格見方一串
  const GW = Math.ceil(BW / 16) + 2, GH = Math.ceil(BH / 16) + 2, heads = new Int32Array(ticks * GW * GH).fill(-1); let size = 1 << 20, px = new Float32Array(size), py = new Float32Array(size), go = new Uint8Array(size), nx = new Int32Array(size), cl = new Int32Array(size), used = 0;
  const cell = (k, x, y) => k * GW * GH + (Math.floor((y - BY) / 16) + 1) * GW + Math.floor((x - BX) / 16) + 1;
  const hit = (k, x, y, moving) => { let was = -1; for (const cy of [y - 0.85, y + 0.85]) for (const cx of [x - 0.85, x + 0.85]) { const c = cell(k, cx, cy); if (c === was) continue; was = c; for (let v = heads[c]; v >= 0; v = nx[v]) if (far(px[v], py[v], x, y) < (moving && go[v] ? 0.72 : 0.88)) return true; } return false; };
  const add = (k, x, y, moving) => { if (used === size) { size *= 2; const grow = (A, C) => { const n = new C(size); n.set(A); return n; }; px = grow(px, Float32Array); py = grow(py, Float32Array); go = grow(go, Uint8Array); nx = grow(nx, Int32Array); cl = grow(cl, Int32Array); } const c = cell(k, x, y); px[used] = x; py[used] = y; go[used] = moving; nx[used] = heads[c]; cl[used] = c; heads[c] = used++; };
  const drop = (from, to) => { for (let v = to - 1; v >= from; v--) { let u = heads[cl[v]]; if (u === v) heads[cl[v]] = nx[v]; else { while (nx[u] !== v) u = nx[u]; nx[u] = nx[v]; } } if (to === used) used = from; };
  // ---- 小路：兩個位子之間，用到才找。第 0 條最順，第 1、2 條避開前面走過的（同一條街不來回走）
  const price = new Float32Array(BW * BH); for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) price[y * BW + x] = cost(x + BX, y + BY);
  const lanes = new Map(), at = (x, y) => (y - BY) * BW + x - BX;
  function walkable(P, a, b) { // 折點 → 第一個每一點都站得住的走法
    const full = [...(into[a] ?? []), ...P, ...(into[b] ?? [])], first = R() < 0.6 ? 0 : R() < 0.5 ? 1 : 2;
    for (const style of [first, 0, 1, 2, 3, 4, 5, 6, 7]) { const p = trace(full, style); let fine = true; for (let k = 0; k < p.n && fine; k++) fine = ok(p.x[k], p.y[k]); if (fine) return { p, P, style, heavy: null }; }
    return null;
  }
  function lane(a, b, n = 0) {
    const key = (a * S + b) * 3 + n; if (lanes.has(key)) return lanes.get(key);
    let best = null; const [ax, ay] = seats[a], [bx, by] = seats[b], less = n ? lane(a, b, n - 1) : null;
    if (!n || less) {
      if (n) { less.heavy = new Map(n > 1 ? lane(a, b, 0).heavy : []); for (let k = 0; k < less.p.n; k++) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) less.heavy.set(at(Math.round(less.p.x[k]) + i, Math.round(less.p.y[k]) + j), 5); }
      const gx = BX, gy = BY, P = route((x, y) => { if ((x === ax && y === ay) || (x === bx && y === by)) return 1; if (x < gx || y < gy || x >= gx + BW || y >= gy + BH) return 0; const c = price[at(x, y)]; return c && less?.heavy.has(at(x, y)) ? c + 5 : c; }, ax, ay, bx, by, far(ax, ay, bx, by) > 80 ? 45 : 16);
      if (P && P.length >= 4) best = walkable(P, a, b); if (best && n && best.p.len > lane(a, b, 0).p.len * 1.7) best = null; // 繞太遠就不像真的要去那裡
    }
    lanes.set(key, best); return best;
  }
  const apart = (a, b) => { const dx = Math.abs(seats[a][0] - seats[b][0]), dy = Math.abs(seats[a][1] - seats[b][1]); return dx + dy - 0.586 * Math.min(dx, dy); }, eta = (who, a, b) => { const L = lanes.get((a * S + b) * 3); return (L ? L.p.len + 1 : apart(a, b) * 1.3 + 4) * pace[who] + 1000; };
  const list = new Map(), around = (s, k) => { const key = `${s}${k}`; if (!list.has(key)) list.set(key, seats.flatMap((v, b) => { const d = kind[b] === k && v[2] !== seats[s][2] ? apart(s, b) : 0; return d >= HABIT.near[0] && d <= (k === 'door' ? 999 : weight[b] > 5 ? 170 : HABIT.near[1]) ? [b] : []; }).toSorted((a, b) => apart(s, a) - apart(s, b)).slice(0, k === 'door' ? 5 : 400)); return list.get(key); };
  const toDoor = seats.map((_, s) => (town ? Math.min(...doors.map(d => apart(s, d))) * 1.25 + 4 : 0));
  // ---- 一趟：路上每一刻都不撞人
  const out = {}, legOf = (who, L, t) => { const c = cast[who]; return { k: 1, t0: t, t1: t + lasts(L.p.len, pace[who]), p: L.p, a: 0, b: L.p.len, ms: pace[who], fit: 1, hop: c.hop ? L.p.len / Math.max(1, Math.round(L.p.len * c.gait / c.beat)) : 0 }; }, tick = t => (Math.round(t / TICK) % ticks + ticks) % ticks;
  const clear = (who, L, t) => { const g = legOf(who, L, t); for (let v = t; v < g.t1 + TICK; v += TICK) { pose(g, v, out); if (hit(tick(v), out.x, out.y, true)) return false; } return true; };
  const waits = (s, a, b) => { if (into[s]) return true; for (let v = a; v < b; v += TICK) if (hit(tick(v), seats[s][0], seats[s][1], false)) return false; return true; };
  // 這條路和三分鐘內走過的重疊幾格（起點旁邊四格、門口九格不算：總得走出來；交叉而過最多三格）
  const again = (who, legs, L, t, skip) => {
    let n = 0; const ms = pace[who]; for (let k = legs.length - 1; k >= 0 && legs[k].t1 > t - HABIT.fresh; k--) { const q = legs[k].L.p; for (let i = 0; i < L.p.n; i += 2) { if (L.p.s[i] < skip) continue; const then = t + L.p.s[i] * ms - HABIT.fresh; if (legs[k].t1 < then) break; for (let j = q.n - 1; j >= 0 && legs[k].t + q.s[j] * ms > then; j -= 2) if (Math.abs(q.x[j] - L.p.x[i]) < 1.3 && Math.abs(q.y[j] - L.p.y[i]) < 1.3) { if (++n > 3) return true; break; } } }
    return false;
  };
  const turn = (p, q) => { const ax = p.x[p.n - 1] - p.x[0], ay = p.y[p.n - 1] - p.y[0], bx = q.x[q.n - 1] - q.x[0], by = q.y[q.n - 1] - q.y[0]; return (ax * bx + ay * by) / (Math.sqrt((ax * ax + ay * ay) * (bx * bx + by * by)) || 1); };
  // ---- 一位的一天
  function live(who, home, phase, plans) {
    const mind = MIND[cast[who].kind], legs = [], stays = [{ s: home, a: phase, b: phase + (into[home] ? 1000 * Math.round(among(5, 40)) : 20000), x: -1 }], end = phase + T, been = to => { for (let k = stays.length - 1; k >= 0; k--) if (seats[stays[k].s][2] === seats[to][2]) return stays[k].b; return -1e9; }, pairs = new Set(), last = { s: home, t0: end - 20000, early: 260000, stay: 20000, must: true }; let budget = 2500; const skip = [], miss = new Map(); let stall = 0, top = 0;
    const X = [...plans, last];
    const undo = (n, v) => { stall++; if (v.t0 - stays.at(-1).b < 240000) miss.set(v, (miss.get(v) ?? 0) + 1); if (miss.get(v) > patience && !v.must) { X.splice(X.indexOf(v), 1); skip.push(v); return; } // 一直赴不了的約就算了
       n += Math.floor(stall / 25 * R()); /* 卡越久退越多趟 */ for (; n > 0 && legs.length; n--) { const g = legs.pop(); pairs.delete(g.from * S + g.to); stays.pop(); stays.at(-1).b = g.free; } }, x = () => stays.reduce((m, v) => Math.max(m, v.x), -1) + 1;
    const leave = () => { for (let k = legs.length - 1; k >= 0; k--) if (into[legs[k].from]) return legs[k].t; return phase - 60000; };
    const push = (to, L, t, a, b, i = -1) => { const g = { from: stays.at(-1).s, to, L, t, t1: t + lasts(L.p.len, pace[who]), free: stays.at(-1).b }; stays.at(-1).b = t; legs.push(g); stays.push({ s: to, a, b, x: i, v: i < 0 ? undefined : X[i] }); pairs.add(g.from * S + to); };
    const fit = (to, departs, skip = 9) => { // 找一條走得成的路：[路, 幾時出發]
      const from = stays.at(-1), prev = legs.at(-1);
      for (let n = 0; n < 3; n++) {
        const L = lane(from.s, to, n); if (!L || L.p.len < 6) { if (n) continue; return null; } const back = prev && !into[from.s] && turn(prev.L.p, L.p) < -0.45; if (back && skip < 60) return null; // 沒進屋就不往回走；有約在身的，辦完事站滿一分鐘才換方向
        for (const t of departs(lasts(L.p.len, pace[who]))) { if (t < from.b || again(who, legs, L, t, into[from.s] ? skip : 4.5) || (!into[from.s] && t - from.a < (back ? 60000 : HABIT.rest) && legs.length) || !waits(from.s, from.b, t)) continue; if (clear(who, L, t)) return [L, t]; }
      }
      return null;
    };
    while (budget-- > 0) {
      const i = x(), aim = X[i]; if (!aim) return { legs, stays, skip };
      const here = stays.at(-1), t = here.b; if (t > top + 1000) { top = t; stall = 0; } const inside = Boolean(into[here.s]), left = aim.t0 - t - eta(who, here.s, aim.s), since = t - leave();
      if (aim.s === here.s) { if (inside && aim.t0 - here.b < 900000) { here.b = up(aim.t0 + aim.stay); here.x = i; continue; } if (aim.t0 - t < 300000) { undo(1 + Math.floor(R() * 3), aim); continue; } } // 同一個門口：隔不久就待在裡面，隔很久先去別的地方再回來
      if (left < 0 && -left > 1500) { if (!legs.length && aim.must) return null; undo(1 + Math.floor(R() * 3), aim); continue; }
      const long = inside ? 150000 : 25000;
      if (left < aim.early + long && (left < 60000 || R() < 0.5)) { // 該去赴約了
        const got = fit(aim.s, len => { const a = Math.max(t, up(aim.t0 - aim.early - len)), b = aim.t0 - len, L = []; const step = Math.max(3000, up((b - a) / 14)); for (let v = a; v <= b; v += step) L.push(v); return L; }, 60), a = got && got[1] + lasts(got[0].p.len, pace[who]);
        if (got && (!town || into[aim.s] === null || inside || a - leave() < HABIT.gap) && waits(aim.s, a, aim.t0 + aim.stay)) { push(aim.s, got[0], got[1], a, up(aim.t0 + aim.stay), i); continue; }
        if (left < 60000) { undo(1 + Math.floor(R() * 3), aim); continue; }
      }
      const hour = (t % day + day) % day / day * 24, night = NIGHT(hour), must = town && since > HABIT.outing && !inside && left > 200000; let done = false;
      const want = { door: town && (inside || must || since > (wet ? 90000 : 200000)) ? (kind[here.s] === 'gate' ? 4 : inside ? 0.05 : 1) * mind.door * (wet ? 3 : 1) * (night ? 2.5 : 1) : 0, friend: must ? 0 : mind.friend * (wet ? 0.5 : 1) * (night ? 0.5 : 1), shop: must ? 0 : mind.shop, sight: must ? 0 : mind.sight * ease * (wet ? 0.15 : 1), home: must || own[who] < 0 ? 0 : mind.home * ease * (wet ? 0.3 : 1) }, sum = Object.values(want).reduce((a, b) => a + b, 0);
      const lately = new Set(stays.flatMap(v => (t - v.b < soon ? [seats[v.s][2]] : []))); // 剛去過的地方很少再去
      for (let k = 0; k < 26 && !done; k++) {
        let r = R() * sum, what = 'sight'; for (const [n, v] of Object.entries(want)) if ((r -= v) < 0) { what = n; break; }
        const L0 = what === 'home' ? [own[who]] : around(here.s, what); if (!L0.length) continue; const to = what === 'home' || what === 'door' ? any(L0) : draw(L0, v => weight[v] * (lately.has(seats[v][2]) ? 0.06 : 1)); if (to < 0 || to === here.s || pairs.has(here.s * S + to) || (left < 300000 && apart(to, aim.s) > apart(here.s, aim.s) + 8) || /* 快要赴約了：只做順路的事 */ (what === 'home' && t - been(to) < 600000)) continue;
        const [s0, s1] = HABIT.stay[what], stay = up(among(s0, s1) * 1000 * (what === 'door' ? (night ? 1.6 : 1) : mind.slow) * (what === 'sight' || what === 'home' ? ease : what === 'friend' ? 1 / ease : 1)); if (t + eta(who, here.s, to) + stay + eta(who, to, aim.s) > aim.t0) continue;
        const got = fit(to, () => (inside ? [0, 4000, 9000, 16000, 28000] : [0, 750, 1750, 3500, 6000]).map(v => t + v), must ? 60 : 9); if (!got) continue;
        const a = got[1] + lasts(got[0].p.len, pace[who]), b = up(a + stay); if (town && (what === 'door' ? b : b + toDoor[to] * pace[who] + 60000) - (inside ? got[1] : leave()) > HABIT.gap) continue; if (b + eta(who, to, aim.s) > aim.t0 || !waits(to, a, b)) continue;
        push(to, got[0], got[1], a, b); done = true;
      }
      if (done) continue;
      const more = inside ? 12000 : idle / 20; if (t + more - here.a < (inside ? 330000 : own[who] === here.s || !town ? Math.max(90000, idle) : idle) * (night ? 1.2 : 1) && R() < 0.85 && waits(here.s, t, t + more) && left > more) { here.b = t + more; continue; }
      if (!legs.length && aim.must) return null; undo(1 + Math.floor(R() * 3), aim);
    }
    return null;
  }
  const agents = [];
  function commit(a) {
    a.mark = used; for (const v of a.plan.stays) if (!into[v.s]) for (let t = v.a; t < v.b; t += TICK) add(tick(t), seats[v.s][0], seats[v.s][1], 0);
    for (const g of a.plan.legs) { const w = legOf(a.who, g.L, g.t); for (let t = g.t; t < w.t1; t += TICK) { pose(w, t, out); add(tick(t), out.x, out.y, 1); } } a.till = used; agents.push(a);
  }
  const pull = a => { drop(a.mark, a.till); agents.splice(agents.indexOf(a), 1); };
  // 一位一位排。約會有一方到不了就取消，另一方已經排好的重排一次
  const off = new Set(), mine = who => anchors.filter(v => v.who === who && !(v.meet !== undefined && off.has(v.meet)));
  function settle(who) {
    const phase = phases?.[who] ?? Math.floor(R() * T / 250) * 250; let L = mine(who).map(v => { let t0 = v.t0; if (t0 < phase + (v.must ? 0 : 240000)) t0 += T; return { ...v, t0 }; }).filter(v => v.must || v.t0 + v.stay + 60000 < phase + T).toSorted((a, b) => a.t0 - b.t0); const redo = new Set();
    for (let tries = 0; ; tries++) {
      const plan = live(who, homes[who], phase, L); if (!plan) { if (tries > 80) throw Error(`第 ${who} 位排不出一天`); if (tries % 4 === 3) L = L.filter((v, j) => v.must || j % 3); continue; }
      const went = new Set(plan.stays.flatMap(v => (v.v?.meet === undefined ? [] : [v.v.meet]))); for (const v of anchors) if (v.who === who && v.meet !== undefined && !went.has(v.meet) && !off.has(v.meet)) { off.add(v.meet); redo.add(v.meet); }
      commit({ who, home: homes[who], phase, plan }); break;
    }
    return [...redo].flatMap(m => anchors.filter(v => v.meet === m && v.who !== who).map(v => v.who));
  }
  const queue = cast.map((_, k) => k).toSorted((a, b) => mine(b).filter(v => v.must).length - mine(a).filter(v => v.must).length); let round = 0;
  while (queue.length) { if (round++ > cast.length * 12) throw Error('約會排不攏'); const who = queue.shift(), had = agents.find(a => a.who === who); if (had) pull(had); for (const v of settle(who)) if (agents.some(a => a.who === v) && !queue.includes(v)) queue.push(v); }
  agents.sort((a, b) => a.who - b.who);
  const meets = new Set(anchors.flatMap(v => (v.meet !== undefined && !off.has(v.meet) ? [v.meet] : [])));
  log(`${wet ? '雨天' : '晴天'}：${agents.length} 位、每位一天 ${(agents.reduce((n, a) => n + a.plan.legs.length, 0) / agents.length).toFixed(0)} 趟、約成 ${meets.size} 次（取消 ${off.size}）、找過 ${lanes.size} 條路`);
  return { agents: agents.map(a => ({ who: a.who, home: a.home, phase: (a.phase % T + T) % T, plan: a.plan, trips: a.plan.legs.map(g => ({ t: g.t - a.phase, to: g.to, P: g.L.P, style: g.L.style })) })), meets: meets.size };
}
// 劇本 → 位元組（讀法在 odin-town-plan.mjs createTown）
export function encode(agents, seats, tick = 250) {
  const all = [], u16 = v => [v & 255, v >> 8];
  for (const a of agents) {
    const b = [], xs = a.trips.flatMap(g => g.P.filter((_, k) => k % 2 === 0)), ys = a.trips.flatMap(g => g.P.filter((_, k) => k % 2 === 1)), [hx, hy] = seats[a.home];
    for (const g of a.trips) {
      b.push(...u16(g.t / tick), ...u16(g.to));
      for (let k = 2; k < g.P.length; k += 2) { const dx = g.P[k] - g.P[k - 2], dy = g.P[k + 1] - g.P[k - 1], c = Math.max(Math.abs(dx), Math.abs(dy)), d = STEP.findIndex(([i, j]) => i * c === dx && j * c === dy); if (d < 0) throw Error('不是八方位的直線'); for (let left = c; left > 0; left -= 31) b.push(d << 5 | Math.min(31, left)); }
      b.push(g.style << 5);
    }
    const box = [hx - Math.min(hx, ...xs), hy - Math.min(hy, ...ys), Math.max(hx, ...xs) - hx, Math.max(hy, ...ys) - hy]; if (a.trips.length > 255 || b.length > 65535) throw Error('一圈太長');
    all.push(a.who, ...u16(a.home), ...u16(a.phase / tick), a.trips.length, ...u16(b.length), ...box.map(v => Math.min(255, v)), ...b);
  }
  return Uint8Array.from(all);
}
