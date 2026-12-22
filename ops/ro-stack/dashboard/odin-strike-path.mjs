// G8L-211 奧丁之擊：玩家自己畫的刀線（使用者 12/22 R28-B、R29）。手指走過的路徑 → 一條把畫面分成兩半、不會打結的曲線，兩端衝出螢幕。純函式，node 可測。
// 保證漂亮的方法：把路徑變成「方向隨距離變化」，方向相對整體走向最多偏 ±75 度 → 這條線一定不會自己交叉、兩端的延伸線也不會（它是沿著整體走向的函數圖形）。
//   正常畫（直、彎、S）偏不到 75 度＝照手指原樣；幾乎繞一圈、打結的會被拉開成大弧；來回塗抹救不回來的回傳 null，由 odin-strike.mjs fitSlash 取主方向的一刀。
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = x => { const t = clamp(x); return t * t * (3 - 2 * t); };
export const PATH = Object.freeze({ step: 5, soft: 14, radius: 60, fan: 75 * Math.PI / 180, bow: 0.045, off: 0.16, reach: 1.45, knot: 10 }); // 取樣幾 px；抹平幾 px；最小轉彎半徑；方向最多偏多少；彎度（弦長的比例）低於這個＝當直線；整理後離原路徑多遠就放棄（畫面短邊的比例）；兩端延伸（對角線倍數）；節點間距
export const TABLE = Object.freeze({ w: 96, h: 96, from: -0.35, span: 1.7 }); // 查表涵蓋畫面外一圈（板子會傾斜露邊）：畫面寬高的 −0.35～1.35

// 站在 (x, y)、往法線兩邊看，離畫面邊最近幾 px：貼著邊的一刀要往中間挪，兩側才都有東西可以裂
export function elbow(x, y, n, W, H) { let near = Infinity; for (const k of [1, -1]) { let far = Infinity; for (const [p, d, m] of [[x, n[0] * k, W], [y, n[1] * k, H]]) if (Math.abs(d) > 1e-6) far = Math.min(far, Math.max((0 - p) / d, (m - p) / d)); near = Math.min(near, far); } return near; }
export const ELBOW = 0.17; // 至少留短邊的幾成
export function pathLength(points) { let d = 0; for (let i = 1; i < points.length; i++) d += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y); return d; }
// 等距重新取樣 [[x, y]]
export function resample(points, step) {
  const out = [[points[0].x, points[0].y]]; let left = step;
  for (let i = 1; i < points.length; i++) { let { x, y } = points[i - 1]; const p = points[i]; let d = Math.hypot(p.x - x, p.y - y); while (d >= left) { x += (p.x - x) * left / d; y += (p.y - y) * left / d; out.push([x, y]); d -= left; left = step; } left -= d; }
  const e = points.at(-1), l = out.at(-1); if (Math.hypot(e.x - l[0], e.y - l[1]) > step * 0.4 || out.length < 2) out.push([e.x, e.y]); return out;
}
// 一維高斯抹平；odd：兩端用奇反射（位置用，端點不縮），否則用端點值延伸（方向用）
export function blur(a, sigma, odd = false) {
  if (sigma < 0.3) return a.slice(); const r = Math.min(Math.ceil(sigma * 2.5), 400), w = Array.from({ length: r + 1 }, (_, i) => Math.exp(-i * i / (2 * sigma * sigma))), n = a.length, at = i => (i < 0 ? (odd ? 2 * a[0] - a[Math.min(n - 1, -i)] : a[0]) : i >= n ? (odd ? 2 * a[n - 1] - a[Math.max(0, 2 * n - 2 - i)] : a[n - 1]) : a[i]);
  return a.map((_, i) => { let s = a[i], t = 1; for (let k = 1; k <= r; k++) { s += w[k] * (at(i - k) + at(i + k)); t += 2 * w[k]; } return s / t; });
}
// 手指的點 → 整理好的折線 [[x, y]]；太直（交給原本的直刀）或救不回來＝null
export function shapePath(points, S = 1) {
  if (points.length < 3) return null; const step = PATH.step * S, raw = resample(points, step), n = raw.length; if (n < 8) return null;
  const a = raw[0], b = raw[n - 1], chord = Math.hypot(b[0] - a[0], b[1] - a[1]), xs = blur(raw.map(p => p[0]), PATH.soft * S / step, true), ys = blur(raw.map(p => p[1]), PATH.soft * S / step, true);
  let bow = 0; for (let i = 0; i < n; i++) bow = Math.max(bow, Math.abs((xs[i] - a[0]) * (b[1] - a[1]) - (ys[i] - a[1]) * (b[0] - a[0])) / Math.max(chord, 1)); if (chord > 0.6 * step * n && bow < PATH.bow * chord) return null;
  let turn = []; for (let i = 1, last = 0; i < n; i++) { let t = Math.atan2(ys[i] - ys[i - 1], xs[i] - xs[i - 1]); if (i > 1) t += TAU * Math.round((last - t) / TAU); turn.push(last = t); }
  const most = step / (PATH.radius * S); for (let k = 0, s = 2; k < 14 && turn.some((t, i) => i && Math.abs(t - turn[i - 1]) > most); k++, s *= 1.45) turn = blur(turn, s); // 太急的彎越抹越緩
  const lo = Math.min(...turn), hi = Math.max(...turn), mid = (lo + hi) / 2, half = (hi - lo) / 2, k = half > PATH.fan ? PATH.fan / half : 1; let vary = 0; turn.forEach((t, i) => { if (i) vary += Math.abs(t - turn[i - 1]); });
  const out = [[0, 0]]; for (const t of turn) { const v = mid + (t - mid) * k, p = out.at(-1); out.push([p[0] + Math.cos(v) * step, p[1] + Math.sin(v) * step]); }
  const move = [0, 1].map(j => (raw.reduce((s, p) => s + p[j], 0) - out.reduce((s, p) => s + p[j], 0)) / n); for (const p of out) { p[0] += move[0]; p[1] += move[1]; }
  const off = Math.sqrt(out.reduce((s, p, i) => s + (p[0] - raw[i][0]) ** 2 + (p[1] - raw[i][1]) ** 2, 0) / n), round = vary < 1.15 * (hi - lo) && half > 1.7; // 一路往同一邊繞（畫圈）：拉開成大弧也算數
  return off > PATH.off * 430 * S && !round ? null : Object.assign(out, { axis: [Math.cos(mid), Math.sin(mid)] }); // axis：整體走向（這條線是沿著它的函數圖形）
}
// 整理好的折線 → 兩端延伸到畫面外的刀線資料：節點、沿線距離、每個節點的法線。u 0＝第一次進畫面、1＝最後一次出畫面
export function layPath(shape, W, H, S = 1) {
  const m = shape.length, dir = (i, j) => { const x = shape[j][0] - shape[i][0], y = shape[j][1] - shape[i][1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; }, tail = Math.min(m - 1, 5), h = dir(0, tail), e = dir(m - 1 - tail, m - 1), far = PATH.reach * Math.hypot(W, H);
  const inside = p => p[0] >= 0 && p[1] >= 0 && p[0] <= W && p[1] <= H, every = Math.max(1, Math.round(PATH.knot * S / (PATH.step * S))), knots = []; for (let i = 0; i < m; i += every) knots.push(shape[i].slice()); if ((m - 1) % every) knots.push(shape[m - 1].slice());
  // 延伸線也切成幾節（近密遠疏），u 才平滑
  const grow = []; for (let d = 14 * S; d < far; d *= 1.7) grow.push(d); grow.push(far); const pts = [...grow.map(d => [shape[0][0] - h[0] * d, shape[0][1] - h[1] * d]).reverse(), ...knots, ...grow.map(d => [shape[m - 1][0] + e[0] * d, shape[m - 1][1] + e[1] * d])], N = pts.length;
  let s0, s1, s; const measure = () => { s = [0]; for (let i = 1; i < N; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); s0 = s1 = null; for (let i = 1; i < N; i++) { const l = s[i] - s[i - 1], q = Math.ceil(l / (3 * S)); for (let j = 0; j <= q; j++) { const f = j / q; if (inside([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f])) { s0 ??= s[i - 1] + l * f; s1 = s[i - 1] + l * f; } } } };
  const tight = () => { const i = Math.max(1, Math.min(N - 2, s.findIndex(v => v >= (s0 + s1) / 2))), x = pts[i + 1][0] - pts[i - 1][0], y = pts[i + 1][1] - pts[i - 1][1], l = Math.hypot(x, y) || 1; return elbow(pts[i][0], pts[i][1], [-y / l, x / l], W, H) < ELBOW * Math.min(W, H); };
  measure(); for (let k = 0; k < 40 && (s0 === null || s1 - s0 < 0.62 * Math.min(W, H) || tight()); k++) { const c = pts[N >> 1], dx = (W / 2 - c[0]) * 0.08, dy = (H / 2 - c[1]) * 0.08; for (const p of pts) { p[0] += dx; p[1] += dy; } measure(); } // 貼著邊、只削到角落：往中間挪到夠長、兩側都有地方
  if (s0 === null) return null; const seg = i => { const x = pts[i + 1][0] - pts[i][0], y = pts[i + 1][1] - pts[i][1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; }, nx = new Float64Array(N), ny = new Float64Array(N);
  for (let i = 0; i < N; i++) { const p = seg(Math.max(0, i - 1)), q = seg(Math.min(N - 2, i)), x = p[0] + q[0], y = p[1] + q[1], l = Math.hypot(x, y) || 1; nx[i] = -y / l; ny[i] = x / l; }
  const far3 = []; for (let i = 0; i < N; i += 3) far3.push(pts[i][0], pts[i][1], s[i], s[Math.min(N - 1, i + 2)] - s[Math.max(0, i - 1)], nx[i], ny[i]); // 離線遠時取加權平均用的稀疏節點
  return { far: Float64Array.from(far3), n: N, x: Float64Array.from(pts, p => p[0]), y: Float64Array.from(pts, p => p[1]), s: Float64Array.from(s), nx, ny, s0, len: s1 - s0, axis: shape.axis, drawn: [(s[grow.length] - s0) / (s1 - s0), (s[N - 1 - grow.length] - s0) / (s1 - s0)] }; // drawn：手指畫到的那一段（u）
}
// 沿線位置 u → 線上那一點與那裡的法線
export function pathFrame(P, u) {
  const d = clamp(P.s0 + u * P.len, 0, P.s[P.n - 1]); let lo = 0, hi = P.n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P.s[m] <= d) lo = m; else hi = m; } const f = (d - P.s[lo]) / (P.s[hi] - P.s[lo] || 1), mix = a => a[lo] + (a[hi] - a[lo]) * f, x = mix(P.nx), y = mix(P.ny), l = Math.hypot(x, y) || 1;
  return { x: mix(P.x), y: mix(P.y), n: [x / l, y / l], t: [y / l, -x / l] };
}
// 一點 → { u 沿線位置, d 有號距離, n 那裡的法線 }。離線遠的地方 u 取附近的加權平均：彎的內側才不會有一條突然跳號的接縫
export function onPath(P, x, y, out = {}) {
  let best = Infinity, k = 0; const { n, x: X, y: Y, s, nx: NX, ny: NY } = P; for (let i = 0; i < n; i++) { const dx = x - X[i], dy = y - Y[i], q = dx * dx + dy * dy; if (q < best) { best = q; k = i; } }
  let D = Infinity, at = 0, ax = 0, ay = 0, sign = 1;
  for (let i = k ? k - 1 : 0; i < k + 1 && i < n - 1; i++) { const ex = X[i + 1] - X[i], ey = Y[i + 1] - Y[i], f = clamp(((x - X[i]) * ex + (y - Y[i]) * ey) / (ex * ex + ey * ey || 1)), dx = x - X[i] - ex * f, dy = y - Y[i] - ey * f, q = dx * dx + dy * dy; if (q < D) { D = q; at = s[i] + (s[i + 1] - s[i]) * f; ax = NX[i] + (NX[i + 1] - NX[i]) * f; ay = NY[i] + (NY[i + 1] - NY[i]) * f; sign = dx * ax + dy * ay < 0 ? -1 : 1; } }
  const d = Math.sqrt(D), far = smooth((d - 24) / 60);
  if (far > 0) { const F = P.far, r = 1 / (0.09 * D + 60); let w = 0, sw = 0, wx = 0, wy = 0; for (let i = 0; i < F.length; i += 6) { const dx = x - F[i], dy = y - F[i + 1], g = 1 / (1 + Math.max(0, dx * dx + dy * dy - best) * r), v = F[i + 3] * g * g * g; w += v; sw += v * F[i + 2]; wx += v * F[i + 4]; wy += v * F[i + 5]; } at += (sw / w - at) * far; ax += (wx / w - ax) * far; ay += (wy / w - ay) * far; }
  const l = Math.sqrt(ax * ax + ay * ay) || 1; out.u = (at - P.s0) / P.len; out.d = d * sign; out.n = [ax / l, ay / l]; return out;
}
// 著色器查的表（RGBA：u、d、法線 x、y），放手時算一次。line(x, y) → { u, d, n }
export function lineTable(line, W, H, row = 0, rows = TABLE.h) { // 只算 row 起的 rows 列（分幾幀算完）
  const { w, h, from, span } = TABLE, out = new Float32Array(w * rows * 4); for (let j = row, k = 0; j < row + rows; j++) for (let i = 0; i < w; i++, k += 4) { const q = line((from + span * i / (w - 1)) * W, (from + span * j / (h - 1)) * H); out[k] = q.u; out[k + 1] = q.d; out[k + 2] = q.n[0]; out[k + 3] = q.n[1]; } return out;
}
