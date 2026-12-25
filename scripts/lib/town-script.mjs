// G8L-211 會生活的城鎮：排劇本（離線）。一位一位排：每一趟都挑「讓主場最多地方有人走過」的路，和已經排好的人逐刻比對，不穿人；繞一圈 T 毫秒回到起點，頭尾相接。
// 不加人：走動的就是城裡原本站著的那些人，每位只有一個，離開了原位就空著，所以畫面上的總人數和不走動時一樣。熱鬧只保證在主場（玩家聚集的地方），其他地方偶爾有人路過。
import { STEP, far, lasts, pose, trace } from '../../ops/ro-stack/dashboard/odin-town-path.mjs';

const ROAM = 13, VISIT = 24; // 平常在自己家附近幾格內走動；住得離主場中心這麼近的，會走去主場辦事、碰面、再回家；更遠的只路過、不在主場停留（主場的總人數才不會變多）
const TICK = 125, SLOW = 1000; // 比對穿人用的時間格、量「看不看得到」用的時間格
// 直式手機站定時看得到誰（12/25 用真鏡頭的矩陣量：腳在畫面裡＝上 11 格、下 9 格；左右中間 3.8 格，越遠越寬）。dx、dy：人減玩家
export const VIEW = Object.freeze({ side: 3.8, up: 11, down: 9, widen: 0.04 });
export const inPhone = (dx, dy) => dy <= VIEW.up && dy >= -VIEW.down && Math.abs(dx) <= VIEW.side + VIEW.widen * dy;
export const inWide = (dx, dy) => dy <= 11 && dy >= -9 && Math.abs(dx) <= 17.8 + 0.18 * dy; // 橫放的鏡頭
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

// seats：[x, y, 地點]；nodes；cast：[{ ms, kind, same }]；ok(x, y)：站得住（或正在走進門）；cost(x, y)：找路的價錢；spots：玩家可能站的地方 [x, y, 多重要]
// tour：住戶不多的城，不靠主場排，改成每位走遍自己的城：{ at 落點, spots 落點畫面裡的位子, places 每一處地標的幾個位子 }。落點八成五的時間有人就夠，其餘時間去的地方越多越好
// dates：[{ who: [cast 第幾列], seats: [位子], stay }] 先排的約定；travel：哪幾位會出城（cast 第幾列），路口是 nodes 有 exit 的；even：每個地方一樣看重，不要大家都擠去最冷清的那幾處（人少的城）；spread：盡量錯開，同一個畫面不要擠兩位以上（每多一位在畫面裡就多一份負擔）；social：碰面聊天多重要（人少的城調低，不然大家都站著聊、路上沒人走）；rare：大半時間不在這座城的人（第幾列），看得到幾位在走時不算他們；homes：每一位住哪個位子（一人只有一個，沒有分身）；main：[[x, y, 幾格內], …] 玩家聚集的地方，可以好幾處（一條街就排成一串）；full：每一處中央一個橫放畫面裡，會走的人最多幾位
export function writeScript({ seats, nodes, cast, ok, cost, spots: places, box, T, dates = [], tour = null, travel = [], rare = new Set(), social = 1, even = false, spread = false, homes, main, full = main.map(() => Infinity), seed = 1, width = 24, rounds = 10, tries = 40, log = () => {} }) {
  const R = mulberry(seed), among = (a, b) => a + R() * (b - a), any = L => L[Math.floor(R() * L.length)], [BX, BY, BW, BH] = box, ticks = T / TICK, bins = T / SLOW, spots = places.map(v => [...v]);
  // ---- 誰在哪：每一刻、每 8 格見方一串
  const GW = Math.ceil(BW / 8) + 2, GH = Math.ceil(BH / 8) + 2, heads = new Int32Array(ticks * GW * GH).fill(-1); let size = 1 << 20, px = new Float32Array(size), py = new Float32Array(size), go = new Uint8Array(size), nx = new Int32Array(size), cl = new Int32Array(size), used = 0;
  const cell = (k, x, y) => k * GW * GH + (Math.floor((y - BY) / 8) + 1) * GW + Math.floor((x - BX) / 8) + 1;
  const hit = (k, x, y, moving) => { for (const cy of [y - 0.85, y + 0.85]) for (const cx of [x - 0.85, x + 0.85]) for (let v = heads[cell(k, cx, cy)]; v >= 0; v = nx[v]) { const d = far(px[v], py[v], x, y); if (d < (moving && go[v] ? 0.7 : 0.85)) return true; } return false; };
  const add = (k, x, y, moving) => { if (used === size) { size *= 2; const grow = (A, C) => { const n = new C(size); n.set(A); return n; }; px = grow(px, Float32Array); py = grow(py, Float32Array); go = grow(go, Uint8Array); nx = grow(nx, Int32Array); cl = grow(cl, Int32Array); } const c = cell(k, x, y); px[used] = x; py[used] = y; go[used] = moving; nx[used] = heads[c]; cl[used] = c; heads[c] = used++; };
  const drop = (from, to) => { for (let v = to - 1; v >= from; v--) { let u = heads[cl[v]]; if (u === v) heads[cl[v]] = nx[v]; else { while (nx[u] !== v) u = nx[u]; nx[u] = nx[v]; } } if (to === used) used = from; }; // 抽掉就真的拿掉，不然越排越慢
  // ---- 看得到幾位在走：每個玩家可能站的地方 × 每 1 秒
  const VW = Math.ceil(BW / 3) + 1, VH = Math.ceil(BH / 3) + 1, at = new Int32Array(VW * VH).fill(-1), n = spots.length, seen = new Uint8Array(n * bins); spots.forEach(([x, y], i) => { at[Math.floor((y - BY) / 3) * VW + Math.floor((x - BX) / 3)] = i; });
  const watch = (x, y, fn) => { for (let j = Math.max(0, Math.ceil((y - VIEW.up - 1 - BY) / 3)); j * 3 + 1 + BY <= y + VIEW.down && j < VH; j++) for (let i = Math.max(0, Math.ceil((x - 5.5 - BX) / 3)); i * 3 + 1 + BX <= x + 4.5 && i < VW; i++) if (at[j * VW + i] >= 0 && inPhone(x - i * 3 - 1 - BX, y - j * 3 - 1 - BY)) fn(at[j * VW + i]); };
  const WORTH = spread ? [24, -12, -120, -300, -500, -700] : [24, 4, 0, -3, -6, -12]; // 那裡已經有幾位在走 → 再來一位值多少
  const CROWD = 1500; // 主場中央滿了還進去，每人每秒扣多少（和 WORTH×看重幾倍同一種單位）
  const dry = new Uint8Array(spots.length * bins), value = v => { const w = WORTH[Math.min(5, seen[v])]; return (w > 0 && dry[v] && !even ? w * 5 : w) * spots[Math.floor(v / bins)][2]; }; // dry：這幾秒曾經空太久，特別需要人
  // ---- 小路：兩個位子之間，用到才找
  const price = new Float32Array(BW * BH); for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) price[y * BW + x] = cost(x + BX, y + BY);
  const lanes = new Map(), last = new Map(), S = seats.length, exit = s => nodes[seats[s][2]].exit, nearby = seats.map(([x, y], a) => { if (exit(a)) return []; const L = seats.flatMap(([i, j, m], b) => { const d = far(x, y, i, j); return !exit(b) && m !== seats[a][2] && d >= 7 && d <= 30 ? [b] : []; }); for (let k = 0; k < Math.min(60, L.length); k++) { const j = k + Math.floor(R() * (L.length - k)); [L[k], L[j]] = [L[j], L[k]]; } return L.slice(0, 60); });
  const door = s => nodes[seats[s][2]].in, inner = s => [seats[s][0] + door(s)[0], seats[s][1] + door(s)[1]];
  function walkable(P, a, b) { // 折點 → 第一個每一點都站得住的走法
    const full = [...(door(a) ? inner(a) : []), ...P, ...(door(b) ? inner(b) : [])], first = R() < 0.6 ? 0 : R() < 0.5 ? 1 : 2;
    for (const style of [first, 0, 1, 2, 3, 4, 5, 6, 7]) { const p = trace(full, style); let fine = true; for (let k = 0; k < p.n && fine; k++) fine = ok(p.x[k], p.y[k]); if (fine) return { p, P, style }; }
    return null;
  }
  function through(a, b) { // 走遠一點：經過另一個位子不停下來（轉彎不超過 90 度）
    const via = any(nearby[a]); if (door(via) || !nearby[via].includes(b)) return null;
    const [ax, ay] = seats[a], [vx, vy] = seats[via], [bx, by] = seats[b]; if ((vx - ax) * (bx - vx) + (vy - ay) * (by - vy) < 0) return null;
    const p = lane(a, via), q = p && lane(via, b); return q ? walkable([...p.P, ...q.P.slice(2)], a, b) : null;
  }
  function lane(a, b, pad) {
    const key = a * S + b; if (lanes.has(key)) return lanes.get(key);
    const [ax, ay] = seats[a], [bx, by] = seats[b], P = route((x, y) => ((x === ax && y === ay) || (x === bx && y === by) ? 1 : x < BX || y < BY || x >= BX + BW || y >= BY + BH ? 0 : price[(y - BY) * BW + x - BX]), ax, ay, bx, by, pad); let best = null;
    if (P && P.length >= 4) best = walkable(P, a, b);
    lanes.set(key, best); return best;
  }
  const within = (x, y, more = 0) => main.some(([mx, my, reach]) => far(x, y, mx, my) <= (more || reach)), visits = who => within(...seats[homes[who]].slice(0, 2), VISIT), may = (who, s) => { const inner = within(...seats[s].slice(0, 2)); return visits(who) ? inner || far(...seats[s].slice(0, 2), ...seats[homes[who]].slice(0, 2)) <= ROAM : !inner && far(...seats[s].slice(0, 2), ...seats[homes[who]].slice(0, 2)) <= ROAM; }; // width：每一步比幾條路
  const stage = spots.flatMap(([x, y], i) => (within(x, y) ? [i] : [])); // 主場裡玩家可能站的地方：保證熱鬧的只有這裡
  const agents = [];
  const out = {}, recent = (key, t) => (last.get(key) ?? []).some(v => { const d = Math.abs(v - t) % T; return Math.min(d, T - d) < 120000; });
  // 走這一趟行不行、值多少：回 null 或 { gain, t1 }。t：全城的時刻
  function trip(who, L, t) {
    const c = cast[who], t1 = Math.ceil((t + lasts(L.p.len, c.ms)) / TICK) * TICK, g = { k: 1, t0: t, t1: t + lasts(L.p.len, c.ms), p: L.p, a: 0, b: L.p.len, ms: c.ms, fit: 1, hop: c.hop ? L.p.len / Math.max(1, Math.round(L.p.len * c.gait / c.beat)) : 0 }; let gain = 0, bin = -1;
    for (let v = t; v < t1; v += TICK) {
      pose(g, v, out); if (hit(v / TICK % ticks, out.x, out.y, true)) return null;
      const b = Math.floor(v / SLOW) % bins; if (b !== bin) { bin = b; central(out.x, out.y, m => { gain -= packed(m * bins + b); }); watch(out.x, out.y, i => { gain += value(i * bins + b); }); }
    }
    return { gain, t1 };
  }
  const waits = (who, x, y, t0, t1, hidden) => { for (let v = t0; v < t1; v += TICK) { if (!hidden && hit(v / TICK % ticks, x, y, false)) return false; } return true; };
  // 主場中央橫放一個畫面裡每秒有幾位：滿了（full＝不走動時的人數）就不想再進去，走動的人才不會越聚越多
  const hall = new Uint8Array(main.length * bins), central = (x, y, f) => { for (const [m, [mx, my]] of main.entries()) if (inWide(x - mx, y - my)) f(m); }, packed = b => { const most = full[Math.floor(b / bins)]; return hall[b] >= most ? CROWD * (1 + hall[b] - most) : 0; }; // 每一處主場各記各的：第 m 處第 b 秒＝m × bins + b
  const during = (s, a, b, f) => { if (!door(s)) central(seats[s][0], seats[s][1], m => { for (let v = Math.ceil(a / SLOW); v < b / SLOW; v++) f(m * bins + v % bins); }); };
  // 碰面：每個地點每秒站著幾位。已經有人在的地方更想去，才聊得起來
  const crew = new Uint8Array(nodes.length * bins), together = (s, a, b) => { if (door(s)) return 0; let n = 0; const at = seats[s][2] * bins; for (let v = Math.ceil(a / SLOW); v < b / SLOW; v++) if (crew[at + v % bins]) n++; return n; };
  const stand = (plan, k) => { for (const [s, a, b] of plan.stays) { if (!door(s)) for (let v = Math.ceil(a / SLOW); v < b / SLOW; v++) crew[seats[s][2] * bins + v % bins] += k; during(s, a, b, v => { hall[v] += k; }); } };
  // 一位的一圈
  function live(who, home, phase, first, walker) {
    const [hx, hy] = seats[home], c = cast[who], trips = [], stays = [[home, phase, phase + first]]; if (!waits(who, hx, hy, phase, phase + first, false)) return null;
    let here = home, t = phase + first; const end = phase + T, back = s => far(...seats[s].slice(0, 2), hx, hy) * 1.35 * c.ms + 3000;
    let dead = 0;
    const undo = () => { if (!trips.length || ++dead > 20) return false; const g = trips.pop(); stays.pop(); here = g.from; t = g.t; stays.at(-1)[2] = t; return true; }; // 走進死路（下一步都會撞到人或太靠近分身）：退一趟重挑
    for (let step = 0; step < 400; step++) {
      const [x, y] = seats[here], inside = Boolean(door(here));
      if (end - t < back(here) + 7000 && here !== home) { // 該回家了
        let done = null; const L = lane(here, home);
        for (let wait = 0; L && wait < end - t - lasts(L.p.len, c.ms) - 1000 && !done; wait += 500) { if (!waits(who, x, y, t, t + wait, inside)) break; const m = trip(who, L, t + wait); if (m && m.t1 <= end && waits(who, hx, hy, m.t1, end, false)) done = [wait, m]; }
        if (!done) { if (undo()) continue; return null; }
        stays.at(-1)[2] = t + done[0]; trips.push({ t: t + done[0], from: here, to: home, L }); stays.push([home, done[1].t1, end]); return { trips, stays };
      }
      let best = null; const slack = [0, 1250, 2750].filter(v => !v || waits(who, x, y, t, t + v, inside)), L0 = nearby[here], from = Math.floor(R() * L0.length);
      for (let k = 0, good = 0; k < L0.length && good < width; k++) {
        const to = L0[(from + k) % L0.length], key = here * S + to; if (to === home || !may(who, to) || recent(key, t)) continue;
        const L = (walker && R() < 0.75 && through(here, to)) || lane(here, to); if (!L) continue; let m = null, t0 = t; for (const late of slack) if (!m) { t0 = t + late; m = trip(who, L, t0); } if (!m) continue; // 會撞到人就晚一點再出發
        const kind = nodes[seats[to][2]], stay = Math.round((door(to) ? among(6000, 25000) : walker ? (R() < 0.6 ? among(1000, 3500) : among(5000, 11000)) : kind.f ? among(28000, 75000) : among(10000, 30000)) / 250) * 250, t2 = Math.ceil(m.t1 / 250) * 250 + stay;
        if (t2 + back(to) + 2000 > end || !waits(who, ...seats[to].slice(0, 2), m.t1, t2, Boolean(door(to)))) continue;
        good++; let over = 0; during(to, m.t1, t2, b => { over += packed(b); }); const score = (m.gain * (m.gain > 0 ? 1 + 2 * social * together(to, m.t1, t2) * SLOW / stay : 1) - over) / (t2 - t) * among(0.75, 1.25); if (!best || score > best.score) best = { score, to, L, t0, t1: m.t1, t2 };
      }
      if (!best) { // 走不成：再站一下；站不住就退一趟
        if (here === home && end - t < 20000 && waits(who, x, y, t, end, false)) { stays.at(-1)[2] = end; return { trips, stays }; }
        if (R() < 0.6 && waits(who, x, y, t, t + 1000, inside)) { t += 1000; stays.at(-1)[2] = t; } else if (!undo()) return null;
        continue;
      }
      stays.at(-1)[2] = best.t0; trips.push({ t: best.t0, from: here, to: best.to, L: best.L }); stays.push([best.to, best.t1, best.t2]); here = best.to; t = best.t2;
    }
    return null;
  }
  function commit(who, home, phase, plan) {
    const mark = used, bumps = [], mid = []; // mid：走在主場中央的那幾秒
    const c = cast[who];
    for (const [s, a, b] of plan.stays) for (let v = a; v < b; v += TICK) { const [x, y] = seats[s]; if (!door(s)) add(v / TICK % ticks, x, y, 0); }
    for (const g of plan.trips) {
      const p = g.L.p, seg = { k: 1, t0: g.t, t1: g.t + lasts(p.len, c.ms), p, a: 0, b: p.len, ms: c.ms, fit: 1, hop: c.hop ? p.len / Math.max(1, Math.round(p.len * c.gait / c.beat)) : 0 }; let bin = -1;
      for (let v = g.t; v < seg.t1; v += TICK) { pose(seg, v, out); add(v / TICK % ticks, out.x, out.y, 1); const b = Math.floor(v / SLOW) % bins; if (b !== bin) { bin = b; central(out.x, out.y, m => { hall[m * bins + b]++; mid.push(m * bins + b); }); watch(out.x, out.y, i => { if (rare.has(who)) return; seen[i * bins + b]++; bumps.push(i * bins + b); }); } }
      const key = g.from * S + g.to; if (!last.has(key)) last.set(key, []); last.get(key).push(g.t);
    }
    stand(plan, 1);
    agents.push({ who, home, phase: phase % T, plan, bumps, mid, mark, till: used, trips: plan.trips.map(g => ({ t: g.t - phase, to: g.to, P: g.L.P, style: g.L.style })) });
  }
  function pull(a) { // 把一位整圈抽掉
    drop(a.mark, a.till); stand(a.plan, -1); for (const v of a.bumps) seen[v]--; for (const b of a.mid) hall[b]--;
    for (const g of a.plan.trips) { const L = last.get(g.from * S + g.to); L.splice(L.indexOf(g.t), 1); } agents.splice(agents.indexOf(a), 1);
  }
  function blank(i) { // 這個地方：幾秒看得到人在走、最久空幾秒、總共幾人秒
    let have = 0, run = 0, most = 0, total = 0; for (let b = 0; b < bins * 2; b++) { const v = seen[i * bins + b % bins]; if (b < bins) { total += v; if (v) have++; } run = v ? 0 : run + 1; if (run * SLOW > 7000 && b >= bins) for (let k = 0; k < Math.min(run, bins); k++) dry[i * bins + (b - k) % bins] = 1; most = Math.max(most, run); } return { have, most, total };
  }
  function reweigh() { // 還常常看不到人的地方，下一輪看重一點
    for (const i of stage) { const { have } = blank(i), [x, y, w] = spots[i]; if (!even) spots[i] = [x, y, Math.max(0.5, Math.min(30, have / bins < 0.85 ? w * 1.6 : w * 0.8))]; }
  }
  const worth = a => a.bumps.reduce((sum, v) => sum + value(v), 0) * (1 + social * a.plan.stays.reduce((n, [s, x, y]) => n + together(s, x, y), 0) / bins) - a.mid.reduce((n, b) => n + packed(b), 0) - a.plan.stays.reduce((n, [s, x, y]) => { during(s, x, y, b => { n += packed(b); }); return n; }, 0); // 已經抽掉時，這一圈值多少
  for (const d of dates) { // 約定：這幾位同一刻站在一起，之後各走各的
    let phase = 0; for (const [j, who] of d.who.entries()) { let plan = null; for (let k = 0; k < 400 && !plan; k++) { if (!j) phase = Math.floor(R() * T / SLOW) * SLOW; plan = live(who, d.seats[j], phase, d.stay, true); } if (!plan) throw Error('約定排不起來，換個 seed'); commit(who, d.seats[j], phase, plan); }
  }
  const promised = new Set(agents);
  // 一位：試幾種走法，挑最好的
  function better(who, home, many, best, keep) {
    let pick = keep; for (let k = 0; k < many; k++) { const phase = Math.floor(R() * T / SLOW) * SLOW, plan = live(who, home, phase, Math.round(among(2000, 15000) / 250) * 250, R() < 0.8); if (!plan) continue; commit(who, home, phase, plan); const c = agents.at(-1); pull(c); const v = worth(c); if (v > best) { best = v; pick = c; } }
    if (pick) commit(pick.who, pick.home, pick.phase, pick.plan); return pick !== null;
  }
  let top = null; // 留最好的一輪：先比空太久的地方少，再比看得到人的時間多
  const tell = why => { const q = cover(); if (!top || q.gaps < top.cover.gaps || (q.gaps === top.cover.gaps && q.some > top.cover.some)) top = { agents: agents.slice(), cover: q }; log(`${why}：${agents.length} 位、看得到人 ${(q.some * 100).toFixed(1)}%、平均 ${q.mean.toFixed(2)} 位、最差 ${(q.worst * 100).toFixed(0)}%、空窗超過 10 秒的地方 ${q.gaps}/${stage.length}、中央 ${main.map((_, m) => (hall.subarray(m * bins, (m + 1) * bins).reduce((a, v) => a + v, 0) / bins).toFixed(1)).join('、')} 位（上限 ${full.join('、')}）`); };
  // ---- 走遍全城：家 → 地標 → 落點換幾個位子 → …… → 回家休息，剛好一圈
  const here1 = tour && new Uint8Array(bins), sight = plan => { // 這一圈有哪幾秒在落點的畫面裡
    const L = new Set(), [ax, ay] = tour.at, mark = (x, y, v) => { if (inPhone(x - ax, y - ay)) L.add(Math.floor(v / SLOW) % bins); };
    for (const [s, a, b] of plan.stays) if (!door(s)) for (let v = a; v < b; v += SLOW) mark(seats[s][0], seats[s][1], v);
    for (const g of plan.trips) { const c = cast[g.who], p = g.L.p, seg = { k: 1, t0: g.t, t1: g.t + lasts(p.len, c.ms), p, a: 0, b: p.len, ms: c.ms, fit: 1, hop: 0 }; for (let v = g.t; v < seg.t1; v += SLOW) { pose(seg, v, out); mark(out.x, out.y, v); } }
    return L;
  };
  function roam(who, home, phase) {
    const c = cast[who], [hx, hy] = seats[home], end = phase + T, groups = [tour.spots, ...tour.places], first = Math.round(among(25000, 50000) / 250) * 250, trips = [], stays = [[home, phase, phase + first]]; if (!waits(who, hx, hy, phase, phase + first, false)) return null;
    let at = home, t = phase + first, now = -1, left = 0;
    for (let step = 0; step < 200; step++) {
      const back = at === home ? 0 : (() => { const L = lane(at, home, 40); return L ? lasts(L.p.len, c.ms) : Infinity; })(); if (back === Infinity) return null;
      let next = null; if (end - t < back + 4000) return null;
      if (end - t < back + 60000) { // 該回家了
        if (at === home) { if (!waits(who, hx, hy, t, end, false)) return null; stays.at(-1)[2] = end; return { trips, stays }; }
        const L = lane(at, home, 40); for (let late = 0; late < 12000 && !next; late += 500) { if (late && !waits(who, ...seats[at].slice(0, 2), t, t + late, Boolean(door(at)))) break; const m = trip(who, L, t + late); if (m && m.t1 < end && waits(who, hx, hy, m.t1, end, false)) next = { to: home, L, t0: t + late, t1: m.t1, t2: end }; }
        if (!next) return null; stays.at(-1)[2] = next.t0; trips.push({ who, t: next.t0, from: at, to: home, L: next.L }); stays.push([home, next.t1, end]); return { trips, stays };
      }
      for (let k = 0; k < 25 && !next; k++) {
        const g = left > 0 && k < 12 ? now : R() < 0.45 && now !== 0 ? 0 : R() < 0.12 ? -1 : 1 + Math.floor(R() * tour.places.length), to = g < 0 ? home : any(groups[g]); if (to === at || Math.abs(seats[to][0] - hx) > 235 || Math.abs(seats[to][1] - hy) > 235) continue; // 劇本檔一圈最多記 255 格寬
        const L = lane(at, to, 40), away = L && lane(to, home, 40); if (!L || (to !== home && !away)) continue;
        const stay = Math.round((door(to) ? among(8000, 25000) : g < 0 ? among(25000, 60000) : g === 0 ? among(10000, 32000) : among(12000, 45000)) / 250) * 250;
        for (const late of [0, 1500, 4000]) {
          if (late && !waits(who, ...seats[at].slice(0, 2), t, t + late, Boolean(door(at)))) break; const m = trip(who, L, t + late); if (!m) continue;
          const t1 = m.t1, t2 = Math.ceil(t1 / 250) * 250 + stay; if (t2 + (to === home ? 0 : lasts(away.p.len, c.ms)) + 8000 > end || !waits(who, ...seats[to].slice(0, 2), t1, t2, Boolean(door(to)))) continue;
          next = { to, L, t0: t + late, t1, t2 }; if (g !== now) { now = g; left = g === 0 ? 1 + Math.floor(R() * 4) : 0; } else left--; break;
        }
      }
      if (!next) { if (!waits(who, ...seats[at].slice(0, 2), t, t + 1000, Boolean(door(at)))) return null; t += 1000; stays.at(-1)[2] = t; continue; }
      stays.at(-1)[2] = next.t0; trips.push({ who, t: next.t0, from: at, to: next.to, L: next.L }); stays.push([next.to, next.t1, next.t2]); at = next.to; t = next.t2;
    }
    return null;
  }
  if (tour) {
    const shown = new Map(), gain = (L, plan) => { let had = 0, more = 0, full = 0; for (const v of here1) if (v) had++; for (const b of L) if (!here1[b]) more++; else if (here1[b] > 1) full += here1[b] > 2 ? 40 : 4; return Math.min(had + more, bins * 0.85) * 10 - full + new Set(plan.stays.map(([s]) => seats[s][2])).size * 60; }, tally = (L, k) => { for (const b of L) here1[b] += k; };
    const settle = (who, keep) => { let best = keep && { ...keep, score: gain(keep.L, keep.plan) + 1 }; for (let k = 0; k < tries; k++) { const phase = Math.floor(R() * T / SLOW) * SLOW, plan = roam(who, homes[who], phase); if (!plan || plan.stays.some(([, a, b], j, { length }) => b - a + (j === length - 1 ? plan.stays[0][2] - plan.stays[0][1] : 0) > 85000)) continue; const L = sight(plan), score = gain(L, plan); if (!best || score > best.score) best = { phase, plan, L, score }; } if (!best) throw Error(`第 ${who} 位排不出走遍全城的一圈`); commit(who, homes[who], best.phase, best.plan); shown.set(who, best); tally(best.L, 1); };
    for (const who of cast.keys()) settle(who, null);
    for (let round = 0; round < rounds; round++) for (const who of cast.keys()) { const was = shown.get(who); pull(agents.find(a => a.who === who)); tally(was.L, -1); settle(who, was); }
    log(`落點有人 ${(here1.reduce((n, v) => n + (v ? 1 : 0), 0) / bins * 100).toFixed(0)}%、最多 ${Math.max(...here1)} 位`);
  }
  const many = who => (visits(who) && !rare.has(who) ? tries : Math.ceil(tries / 7)), order = cast.map((_, who) => who).filter(who => !agents.some(a => a.who === who)).toSorted((a, b) => many(b) - many(a));
  for (const who of order) better(who, homes[who], many(who) * 3, -Infinity, null); // 走不開的照舊站在原位，不列進劇本
  tell('排');
  // 修：一位一位抽掉重排，比原來好才換（全部排好之後，才知道哪裡缺人）
  for (let round = 0; round < (tour ? 0 : rounds); round++) {
    reweigh(); for (const a of agents.slice()) if (!promised.has(a)) { pull(a); better(a.who, a.home, many(a.who), worth(a), a); }
    tell(`修 ${round}`);
  }
  log(`留下的：看得到人 ${(top.cover.some * 100).toFixed(1)}%、最差 ${(top.cover.worst * 100).toFixed(0)}%、空窗超過 10 秒的地方 ${top.cover.gaps}`);
  function cover() { let some = 0, sum = 0, worst = 1, gaps = 0; for (const i of stage) { const { have, most, total } = blank(i); sum += total; some += have; worst = Math.min(worst, have / bins); if (most * SLOW > 10000) gaps++; } return { some: some / stage.length / bins, mean: sum / stage.length / bins, worst, gaps, done: false }; }
  // 出門旅行的人：平常那一圈之外，另外排「走出城」「走進城」各一趟，接在圈裡站著的時候。和大家的圈、別人的出城進城都不相撞
  // 有人排不出路（前面的人把路口佔滿了）：全部重來，他改成先排；先排還是不行＝他自己那一圈停的地方都出不去，那一圈重挑
  const exits = seats.flatMap((_, s) => (exit(s) ? [s] : [])), road = who => {
    const a = agents.find(v => v.who === who); if (!a) throw Error(`要旅行的第 ${who} 位沒排進劇本`); pull(a);
    const leg = into => {
      const L = a.plan.stays.filter(([p, x, y]) => !door(p) && y - x >= 4000); for (let k = L.length - 1; k > 0; k--) { const j = Math.floor(R() * (k + 1)); [L[k], L[j]] = [L[j], L[k]]; }
      for (const [p, x, y] of L) for (const e of exits.toSorted((v, w) => far(...seats[v].slice(0, 2), ...seats[p].slice(0, 2)) - far(...seats[w].slice(0, 2), ...seats[p].slice(0, 2)))) {
        const main = lane(p, e, 60); if (!main) continue; // 沿路可以停腳的位子，照走到的先後排
        const rest = seats.flatMap(([i, j], b) => { if (door(b) || b === p) return []; let near = 6, at = 0; for (let k = 0; k < main.p.n; k++) { const d = far(main.p.x[k], main.p.y[k], i, j); if (d < near) { near = d; at = k; } } return near < 6 ? [[at + near / 10, b]] : []; }).toSorted((v, w) => v[0] - w[0]).map(v => v[1]), way = [p, ...rest, e];
        for (let v = Math.ceil(x / 250) * 250 + 1500; v <= y - 2000; v += 1000) { const trips = walk(way, v + 4 * T, into); if (trips) return pack(p, e, trips, into); } // v：動身或走到的那一刻，他本來就站在那裡
      }
      throw Error(`第 ${who} 位排不出${into ? '進' : '出'}城的路`);
    };
    // 沿著 way 走：能一口氣走多遠就走多遠，會碰到人就先站一下、或只走到近一點的位子。into：倒著排回去（t 是走到的時刻）
    const walk = (way, t, into) => {
      const from = t, trips = [];
      for (let k = 0; k < way.length - 1;) {
        let next = null; const [x, y] = seats[way[k]];
        for (let j = way.length - 1; j > k && !next; j--) {
          const L = into ? lane(way[j], way[k], 60) : lane(way[k], way[j], 60); if (!L || (L.p.len < 6 && j < way.length - 1)) continue; const long = Math.ceil(lasts(L.p.len, cast[who].ms) / 250) * 250, [i, m] = seats[way[j]], end = j === way.length - 1;
          for (let late = 0; late <= (k ? 15000 : 0) && !next; late += 500) {
            if (late && !(into ? waits(who, x, y, t - late, t, false) : waits(who, x, y, t, t + late, false))) break; const t0 = into ? t - late - long : t + late;
            if (trip(who, L, t0) && (end || (into ? waits(who, i, m, t0 - 1000, t0, false) : waits(who, i, m, t0 + long, t0 + long + 1000, false)))) next = { j, t0, long, L };
          }
        }
        if (!next) return null; const { j, t0, long, L } = next; trips.push({ t: t0, to: into ? way[k] : way[j], L }); k = j; t = into ? t0 - 1000 : t0 + long + 1000; if (Math.abs(t - from) > 230000) return null;
      }
      return into ? trips.toReversed() : trips;
    };
    const pack = (p, e, trips, into) => { // 佔住這幾趟；出城前先站一秒（轉身），進城後站一秒再接回平常那一圈
      const from = used, t = trips[0].t - (into ? 0 : 1000); let here = into ? e : p, last = t;
      for (const g of trips) {
        const s = { k: 1, t0: g.t, t1: g.t + lasts(g.L.p.len, cast[who].ms), p: g.L.p, a: 0, b: g.L.p.len, ms: cast[who].ms, fit: 1, hop: 0 }; if (!door(here)) for (let c = last; c < g.t; c += TICK) add(c / TICK % ticks, ...seats[here].slice(0, 2), 0);
        for (let c = g.t; c < s.t1; c += TICK) { pose(s, c, out); add(c / TICK % ticks, out.x, out.y, 1); } here = g.to; last = Math.ceil(s.t1 / 250) * 250;
      }
      taken.push([from, used]); return { who, home: into ? e : p, phase: t % T, trips: trips.map(g => ({ t: g.t - t, to: g.to, P: g.L.P, style: g.L.style })), ms: last - t + 1000 };
    }, leave = leg(false), arrive = leg(true); commit(a.who, a.home, a.phase, a.plan); return { who, leave, arrive };
  };
  let first = travel, legs = null, again = false; const taken = []; // taken：出城進城佔住的那幾段，重來時放掉
  for (let round = 0; !legs; round++) {
    for (const [a, b] of taken.splice(0).toReversed()) drop(a, b); for (const a of agents.slice()) pull(a); for (const a of top.agents) commit(a.who, a.home, a.phase, a.plan);
    if (again) { const a = agents.find(v => v.who === first[0]); pull(a); better(a.who, a.home, many(a.who) * 3, -Infinity, a); top = { agents: agents.slice(), cover: cover() }; again = false; }
    const made = new Map(); let stuck = null;
    for (const who of first) { try { made.set(who, road(who)); } catch (error) { if (round > 30) throw error; stuck = who; again = who === first[0]; log(`${error.message}，${again ? '這一圈重挑' : '改成先排'}`); break; } }
    if (stuck === null) legs = travel.map(who => made.get(who)); else first = [stuck, ...first.filter(v => v !== stuck)];
  }
  return { ...top, legs, lanes: lanes.size };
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
    const box = [hx - Math.min(hx, ...xs), hy - Math.min(hy, ...ys), Math.max(hx, ...xs) - hx, Math.max(hy, ...ys) - hy]; if (a.trips.length > 255 || b.length > 65535 || Math.max(...box) > 255) throw Error('一圈太長');
    all.push(a.who, ...u16(a.home), ...u16(a.phase / tick), a.trips.length, ...u16(b.length), ...box, ...b);
  }
  return Uint8Array.from(all);
}
