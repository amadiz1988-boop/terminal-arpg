// G8L-211 會生活的城鎮：路怎麼走、人在哪裡（只有幾何，沒有畫面）。產生器（scripts/gen-town-life.mjs）離線找路、驗每一點站得住，手機用同一份算式把折點變回同一條線。
// 原廠對照：Legacy 走路是一格一格直線、面向八方位（Renderer/Entity/EntityWalk.js:671-840）。小路也只用八方位的直線，圖和走的方向才對得上；只把彎道拉順、靠右走，看起來像人不像棋子。
// 面向：0 南、順時針（EntityRender.js:796-800）。位置：整數＝格子中心，和 entity.position 相同。
export const WALK = Object.freeze({
  side: 0.35, ease: 30, // 靠右幾格、彎道拉順幾遍（30 遍＝90 度的彎攤在約 4 格裡）
  ramp: 400, // 起步、停步各用多久加減速（毫秒）
  spin: 70, // 原地每轉 45 度用多久
  fade: 600, // 進出門淡出淡入多久
});
export const STEP = Object.freeze([[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1]]);
const EIGHTH = Math.PI / 4, TAU = Math.PI * 2;
export const heading = (dx, dy) => (Math.round(Math.atan2(-dx, -dy) / EIGHTH) + 8) % 8;
export const far = (ax, ay, bx, by) => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
const bent = (a, b) => Math.abs(((((a - b) % TAU) + TAU + Math.PI) % TAU) - Math.PI); // 兩個方向差多少（0～π）

// 從面向 a 轉到 b，轉了 ms 毫秒：走近的那一邊，一次 45 度
export function spin(a, b, ms) {
  const n = ((b - a + 12) % 8) - 4, k = Math.max(0, Math.floor(ms / WALK.spin) + 1);
  return Math.abs(n) <= k ? b : (a + Math.sign(n) * k + 8) % 8;
}

// 走法（劇本裡存一個數字）：靠右幾格、彎道拉順幾遍。產生器照順序試，第一個每一點都站得住的就用
export const STYLES = Object.freeze([[WALK.side, WALK.ease], [0, WALK.ease], [-WALK.side, WALK.ease], [WALK.side, 8], [0, 8], [-WALK.side, 8], [0, 2], [0, 0]]);
// 折點 → 真的走的線：每半格一點、彎道拉順、靠右（頭尾兩格內慢慢移過去）。turns：走到第幾格換成哪個面向（差超過 30 度才換，不會左右抖）
export function trace(corner, style = 0) {
  const X = [corner[0]], Y = [corner[1]], [side, rounds] = STYLES[style];
  for (let k = 2; k < corner.length; k += 2) {
    const ax = corner[k - 2], ay = corner[k - 1], dx = corner[k] - ax, dy = corner[k + 1] - ay, n = Math.ceil(far(0, 0, dx, dy) * 2);
    for (let i = 1; i <= n; i++) { X.push(ax + dx * i / n); Y.push(ay + dy * i / n); }
  }
  if (X.length < 2) return null;
  for (let i = 0; i < rounds; i++) for (let k = 1; k < X.length - 1; k++) { X[k] = X[k] / 2 + (X[k - 1] + X[k + 1]) / 4; Y[k] = Y[k] / 2 + (Y[k - 1] + Y[k + 1]) / 4; } // 每一點往前後兩點的中間靠，彎就慢慢張開
  if (side) shift(X, Y, side);
  const n = X.length, s = new Float32Array(n), turns = [];
  for (let k = 1, d = -1, at = -1; k < n; k++) {
    s[k] = s[k - 1] + far(X[k - 1], Y[k - 1], X[k], Y[k]);
    const e = Math.min(n - 1, k + 1), dx = X[e] - X[k - 1], dy = Y[e] - Y[k - 1]; // 看前後約一格的走向
    if (d >= 0 && (s[k - 1] - at < 0.4 || bent(Math.atan2(dy, dx), Math.atan2(STEP[d][1], STEP[d][0])) <= Math.PI / 6)) continue;
    const to = heading(dx, dy);
    if (to !== d) { turns.push(s[k - 1], to); d = to; at = s[k - 1]; }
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

// 貓是整隻跳著走：一跳 hop 格，只有騰空那四成時間在前進，落地時不動（不然整隻貼地滑）
function leap(s, hop) {
  const n = Math.floor(s / hop), u = Math.min(1, Math.max(0, (s / hop - n - 0.3) / 0.4));
  return (n + u * u * (3 - 2 * u)) * hop;
}
// 行程的一段：
//   站：{ k: 0, t0, t1, x, y, d 面向, was 前一刻的面向, looks: [時刻, 改看哪, …] }
//   走：{ k: 1, t0, t1, p 哪條線, a → b 第幾格, ms 每格毫秒, fit 腳步倍率（停下時剛好併腿；圖檔步幅不準的再乘 pace）, hop 一跳幾格, out 從門出來, in 走進門 }
//   在屋裡：{ k: 2, t0, t1 }
// 那一刻的樣子寫進 out：on 看不看得到、a 透明度、go 正在走、x、y、d、s 腳步走了幾格
export function pose(seg, t, out) {
  out.on = seg.k !== 2; out.a = 1; out.go = seg.k === 1; out.s = 0;
  if (seg.k === 1) {
    const s = gone(seg.b - seg.a, seg.ms, t - seg.t0);
    along(seg.p, seg.a + (seg.hop ? leap(s, seg.hop) : s), out);
    out.s = s * seg.fit;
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
