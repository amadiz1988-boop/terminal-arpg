// G8L-211 會生活的城鎮：路怎麼走、人在哪裡（只有幾何，沒有畫面）。產生器（scripts/gen-town-life.mjs）離線驗每一條路，頁面用同一份算式走，兩邊不會不一樣。
// 原廠對照：Legacy 走路是一格一格直線、面向八方位（Renderer/Entity/EntityWalk.js:671-840）。小路也只用八方位的直線，圖和走的方向才對得上；只把轉角切圓、靠右走，看起來像人不像棋子。
// 面向：0 南、順時針（EntityRender.js:796-800）。位置：整數＝格子中心，和 entity.position 相同。
export const WALK = Object.freeze({
  side: 0.35, round: 1.8, // 靠右幾格、轉角從幾格前開始彎
  ramp: 400, // 起步、停步各用多久加減速（毫秒）
  spin: 70, // 原地每轉 45 度用多久
  into: 1.3, fade: 600, // 進門多走幾格、淡出淡入多久
});
export const STEP = Object.freeze([[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1]]);
const EIGHTH = Math.PI / 4, TAU = Math.PI * 2;
export const heading = (dx, dy) => (Math.round(Math.atan2(-dx, -dy) / EIGHTH) + 8) % 8;
export const far = (ax, ay, bx, by) => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
const bent = (a, b) => Math.abs(((((a - b) % TAU) + TAU + Math.PI) % TAU) - Math.PI); // 兩個方向差多少（0～π）
export const flip = p => { const q = []; for (let k = p.length - 2; k >= 0; k -= 2) q.push(p[k], p[k + 1]); return q; };

// 從面向 a 轉到 b，轉了 ms 毫秒：走近的那一邊，一次 45 度
export function spin(a, b, ms) {
  const n = ((b - a + 12) % 8) - 4, k = Math.max(0, Math.floor(ms / WALK.spin) + 1);
  return Math.abs(n) <= k ? b : (a + Math.sign(n) * k + 8) % 8;
}

// 站得住的格子，一格一個位元（牆、站著不動的人周圍一格都算站不住）→ free(x, y)
export function readGrid({ x, y, w, h, bits }) {
  const set = Uint8Array.from(atob(bits), c => c.charCodeAt(0));
  return (px, py) => {
    const i = Math.floor(px + 0.5) - x, j = Math.floor(py + 0.5) - y, k = j * w + i;
    return i >= 0 && j >= 0 && i < w && j < h && ((set[k >> 3] >> (k & 7)) & 1) === 1;
  };
}
// 一條小路存成一串「方向、走幾格」，各一個字（從 '0' 起算）。from：起點格。回折點 [x, y, x, y, …]
export function readLane(text, from) {
  const p = [from[0], from[1]];
  for (let i = 0; i < text.length; i += 2) {
    const [dx, dy] = STEP[text.charCodeAt(i) - 48], n = text.charCodeAt(i + 1) - 48;
    p.push(p[p.length - 2] + dx * n, p[p.length - 1] + dy * n);
  }
  return p;
}

// a 直線走到 b，一路（連左右各 wide 格）都站得住
function clear(free, ax, ay, bx, by, wide) {
  const d = far(ax, ay, bx, by), n = Math.max(1, Math.ceil(d * 4)), px = d ? (by - ay) / d * wide : 0, py = d ? (ax - bx) / d * wide : 0;
  for (let k = 0; k <= n; k++) {
    const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n;
    if (!free(x, y) || !free(x + px, y + py) || !free(x - px, y - py)) return false;
  }
  return true;
}
// 站在 (x, y) 的人從哪裡接上這條小路最順：直線看得到的點裡，多走最少、少轉彎、方向靠近八方位。回 [接點 x, 接點 y, 下一個折點的位置]；接不上回 null
const REACH = 20, SIGHT = 14; // 只找小路前幾格、離這個人幾格內的點
function joint(open, lane, x, y) {
  const free = (px, py) => open(px, py, x, y);
  let best = null, least = Infinity, walked = 0;
  for (let k = 0; k + 3 < lane.length && walked <= REACH; k += 2) {
    const ax = lane[k], ay = lane[k + 1], dx = lane[k + 2] - ax, dy = lane[k + 3] - ay, len = far(0, 0, dx, dy), n = Math.max(1, Math.round(len));
    for (let i = 0; i < n && walked + len * i / n <= REACH; i++) {
      const qx = ax + dx * i / n, qy = ay + dy * i / n, d = far(x, y, qx, qy);
      if (d > SIGHT) continue;
      let cost = d - walked - len * i / n;
      if (cost >= least) continue;
      if (d >= 0.3) {
        const a = Math.atan2(qy - y, qx - x);
        cost += bent(a, Math.atan2(dy, dx)) * 1.1 + bent(a, Math.round(a / EIGHTH) * EIGHTH) * d * 0.7;
      }
      if (cost < least && (d < 0.3 || clear(free, x, y, qx, qy, 0.2))) { least = cost; best = [qx, qy, k + 2]; }
    }
    walked += len;
  }
  return best;
}
// 位子 a → 小路 → 位子 b，兩頭各自抄近路接上（小路本身從 a 走到 b，所以一定接得上）。open(x, y, 自己的 x, y)：近路能不能經過這裡。回折點
export function join(open, lane, a, b) {
  const on = joint(open, lane, a[0], a[1]), back = flip([on[0], on[1], ...lane.slice(on[2])]), off = joint(open, back, b[0], b[1]);
  return [a[0], a[1], ...flip([b[0], b[1], off[0], off[1], ...back.slice(off[2])])];
}

// 折點 → 真的走的線：轉角切圓、靠右（side 可以是負的＝靠左；頭尾兩格內慢慢移過去）、每半格一點，一路有一點站不住就回 null。
// before、after：進出門時屋裡那一點，不檢查站不站得住。turns：走到第幾格換成哪個面向（差超過 30 度才換，不會左右抖）
export function trace(free, corner, side = WALK.side, before = null, after = null) {
  const X = [corner[0]], Y = [corner[1]], last = corner.length - 2;
  const put = (x, y) => { if (far(X[X.length - 1], Y[Y.length - 1], x, y) > 0.02) { X.push(x); Y.push(y); } };
  const line = (x, y) => { const k = X.length - 1, ax = X[k], ay = Y[k], n = Math.ceil(far(ax, ay, x, y) * 2); for (let i = 1; i <= n; i++) put(ax + (x - ax) * i / n, ay + (y - ay) * i / n); };
  for (let k = 2; k < last; k += 2) {
    const bx = corner[k], by = corner[k + 1], ax = corner[k - 2] - bx, ay = corner[k - 1] - by, cx = corner[k + 2] - bx, cy = corner[k + 3] - by, la = far(0, 0, ax, ay), lc = far(0, 0, cx, cy);
    if (la < 0.05 || lc < 0.05) continue;
    let arc = null;
    for (let r = Math.min(WALK.round, la / 2, lc / 2); r > 0.15 && !arc; r /= 2) {
      arc = [];
      for (let i = 0; i <= 6 && arc; i++) {
        const u = i / 6, a = (1 - u) * (1 - u) * r / la, c = u * u * r / lc, x = bx + ax * a + cx * c, y = by + ay * a + cy * c;
        if (free(x, y)) arc.push(x, y); else arc = null;
      }
    }
    if (!arc) { line(bx, by); continue; }
    line(arc[0], arc[1]);
    for (let i = 2; i < arc.length; i += 2) put(arc[i], arc[i + 1]);
  }
  line(corner[last], corner[last + 1]);
  if (X.length < 2) return null;
  if (side) shift(X, Y, side);
  for (let k = 0; k < X.length; k++) if (!free(X[k], Y[k])) return null;
  if (before) { X.unshift(before[0]); Y.unshift(before[1]); }
  if (after) { X.push(after[0]); Y.push(after[1]); }
  const n = X.length, s = new Float32Array(n), turns = [];
  for (let k = 1, d = -1; k < n; k++) {
    const dx = X[k] - X[k - 1], dy = Y[k] - Y[k - 1];
    s[k] = s[k - 1] + far(0, 0, dx, dy);
    if (d >= 0 && bent(Math.atan2(dy, dx), Math.atan2(STEP[d][1], STEP[d][0])) <= Math.PI / 6) continue;
    const to = heading(dx, dy);
    if (to !== d) turns.push(s[k - 1], d = to);
  }
  return { x: Float32Array.from(X), y: Float32Array.from(Y), s, n, len: s[n - 1], turns, k: 1 };
}
function shift(X, Y, side) {
  const n = X.length, S = [0], move = [];
  for (let k = 1; k < n; k++) S.push(S[k - 1] + far(X[k - 1], Y[k - 1], X[k], Y[k]));
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1), d = far(X[a], Y[a], X[b], Y[b]) || 1, u = Math.min(1, S[k] / 2, (S[n - 1] - S[k]) / 2), o = side * u * u * (3 - 2 * u) / d;
    move.push((Y[b] - Y[a]) * o, (X[a] - X[b]) * o);
  }
  for (let k = 0; k < n; k++) { X[k] += move[k * 2]; Y[k] += move[k * 2 + 1]; }
}
// 走到第 b 格想回頭：照原路走回起點
export function retrace(p, b) {
  const at = along(p, b, {}), c = [at.x, at.y];
  for (let k = p.n - 1; k > 0; k--) if (p.s[k] < b && k % 3 === 0) c.push(p.x[k], p.y[k]);
  return trace(() => true, [...c, p.x[0], p.y[0]], 0);
}
// 走到第 s 格的位置與面向，寫進 out。k：上次在哪一段，每格往前找一點就到
export function along(p, s, out) {
  let k = s < p.s[p.k - 1] ? 1 : p.k;
  while (k < p.n - 1 && p.s[k] < s) k++;
  p.k = k;
  const u = Math.min(1, Math.max(0, (s - p.s[k - 1]) / (p.s[k] - p.s[k - 1] || 1)));
  out.x = p.x[k - 1] + (p.x[k] - p.x[k - 1]) * u;
  out.y = p.y[k - 1] + (p.y[k] - p.y[k - 1]) * u;
  out.d = p.turns[1];
  for (let i = 2; i < p.turns.length && p.turns[i] <= s; i += 2) out.d = p.turns[i + 1];
  return out;
}

// 走 cells 格、每格 ms 毫秒（頭尾加減速）要多久；走了 u 毫秒到第幾格
export const lasts = (cells, ms) => cells * ms + WALK.ramp;
export function gone(cells, ms, u) {
  const T = lasts(cells, ms), r = WALK.ramp;
  if (u <= 0) return 0;
  if (u >= T) return cells;
  if (T < 2 * r) { const k = u / T; return cells * k * k * (3 - 2 * k); }
  if (u < r) return u * u / (2 * r * ms);
  if (u > T - r) return cells - (T - u) * (T - u) / (2 * r * ms);
  return (u - r / 2) / ms;
}

// 行程的一段：
//   站：{ k: 0, t0, t1, x, y, d 面向, was 前一刻的面向, looks: [時刻, 改看哪, …] }
//   走：{ k: 1, t0, t1, p 哪條線, a → b 第幾格, ms 每格毫秒, fit 腳步倍率（停下時剛好併腿）, out 從門出來, in 走進門 }
//   在屋裡：{ k: 2, t0, t1 }
// 那一刻的樣子寫進 out：on 看不看得到、a 透明度、go 正在走、x、y、d、s 腳步走了幾格
export function pose(seg, t, out) {
  out.on = seg.k !== 2; out.a = 1; out.go = seg.k === 1; out.s = 0;
  if (seg.k === 1) {
    const s = seg.a + gone(seg.b - seg.a, seg.ms, t - seg.t0);
    along(seg.p, s, out);
    out.s = (s - seg.a) * seg.fit;
    if (seg.in) out.a = Math.min(1, Math.max(0, (seg.t1 - t) / WALK.fade));
    if (seg.out) out.a = Math.min(out.a, Math.max(0, (t - seg.t0) / WALK.fade));
    return out;
  }
  if (seg.k === 2) return out;
  let d = seg.d, was = seg.was, since = seg.t0;
  for (let i = 0; i < seg.looks.length && seg.looks[i] <= t; i += 2) { was = d; d = seg.looks[i + 1]; since = seg.looks[i]; }
  out.x = seg.x; out.y = seg.y; out.d = spin(was, d, t - since);
  return out;
}
