// G8L-211 諸神黃昏斷界節奏手勢・外觀丙「裂界」：裂開的黑曜石玻璃，裡面是宇宙。目標環只有一半的碎片，靠近的圈帶著另外一半，到了那一刻剛好嵌進缺口、拼成一整圈，縫裡流出金色。
// 沒有自己的圖：碎片是幾何，宇宙用共用圖集。碎片只長在判定線外；命中是合攏、化成金屑，不是大塊亂飛（和斷界後面的「碎」分開）。介面同 -forge。
import { DIAG, KIND, NOTE_TINT, TAU, WHOLE, bump, clamp, corner, in2, mix, out3, rand } from './odin-strike-notes-pen.mjs';
const { moon, rose, white } = NOTE_TINT, NONE = [0, 0, 0], SLAB = { kind: KIND.rift, power: 0 };

// 一片碎片：凸多邊形 [[x, y]…]。每條邊一個三角形（中心＋兩端），離邊幾 px、邊朝哪都寫進頂點。id 編號、tone 這一片多亮 0～1
function shard(P, poly, id, tone, { heat = 0, alpha = 1, back = 0, tint = NONE, power = 0 }) {
  if (!(alpha > 0.003)) return;
  const n = poly.length; let cx = 0, cy = 0; for (const [a, b] of poly) { cx += a / n; cy += b / n; }
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], ex = b[0] - a[0], ey = b[1] - a[1], l = Math.hypot(ex, ey) || 1, d = ((cx - a[0]) * -ey + (cy - a[1]) * ex) / l, s = d < 0 ? 1 : -1, nx = -ey / l * s, ny = ex / l * s, v = id + clamp(tone, 0, 0.98);
    P.put(cx, cy, Math.abs(d), v, nx, ny, KIND.shard, heat, alpha, power, tint, back); P.put(a[0], a[1], 0, v, nx, ny, KIND.shard, heat, alpha, power, tint, back); P.put(b[0], b[1], 0, v, nx, ny, KIND.shard, heat, alpha, power, tint, back);
  }
}
const spin2 = (list, x, y, turn, size) => { const c = Math.cos(turn) * size, s = Math.sin(turn) * size; return list.map(([a, b]) => [x + a * c - b * s, y + a * s + b * c]); };
// 一圈碎片：n 個格子，part 0 只畫偶數片（目標環）、1 只畫奇數片（靠近的圈帶來的）、2 全部。同一格永遠同一個形狀，所以兩半一定嵌得起來。w 多高、gap 縫、inside 長在線的裡面、loose 0～1 鬆開多少（往外推、歪掉）
function hoop(P, x, y, r, { n = 12, w = 12, part = 2, gap = 0.9, spin = 0, inside = false, loose = 0, push = 0, size = 1, ...o }) {
  const k = P.k, h = w * k, dir = inside ? -1 : 1, edge = i => ((i + 0.36 * (rand((i % n) + n * 3.1) - 0.5)) / n) * TAU + spin + 0.2, at = (a, d) => [Math.cos(a) * (r + dir * d), Math.sin(a) * (r + dir * d)];
  for (let i = 0; i < n; i++) {
    if (part < 2 && i % 2 !== part) continue;
    const g = gap * k / r, a = edge(i) + g, b = edge(i + 1) - g, m = (a + b) / 2, z = rand(i + 7.3), q = rand(i + 31), p = mix(a, b, 0.3 + 0.4 * z), pts = [at(a, k), at(m, k), at(b, k), at(b, h * (0.62 + 0.42 * q)), at(p, h * (0.94 + 0.34 * z)), at(a, h * (0.62 + 0.42 * rand(i + 30)))]; // 裡緣三點貼著圓，外緣三點高低不一
    const [cx, cy] = at(m, h * 0.5), out = (push + 15 * loose * (0.35 + z)) * k * dir, turn = (q - 0.5) * 1.1 * loose; shard(P, spin2(pts.map(([u, v]) => [u - cx, v - cy]), x + cx + Math.cos(m) * out, y + cy + Math.sin(m) * out, turn, size), i, 0.15 + 0.7 * rand(i + 12.7), o);
  }
}
// 尖端：黑曜石刀尖，左右兩面一亮一暗。x、y＝最尖的位置
const blade = (P, x, y, face, scale, o, long = 34, wide = 6) => { const k = P.k * scale, c = Math.cos(face), s = Math.sin(face), q = (a, b) => [x - c * a * k - s * b * k, y - s * a * k + c * b * k]; shard(P, [q(0, 0), q(long * 0.62, -wide), q(long, 0)], 3, 0.75, o); shard(P, [q(0, 0), q(long, 0), q(long * 0.62, wide)], 4, 0.2, o); };
const only = ({ heat = 0, alpha = 1, back = 0 }) => ({ heat, alpha, back });

export const rift = {
  extra: null, veil: 0.8, edges: [0], hot: [0, 15],
  big(P, x, y, r, { spin = 0, whole = false, heat = 0, alpha = 1, back = 0 }) { const full = whole || heat > 0.02, o = { w: 14.5, spin, back }; hoop(P, x, y, r, { ...o, part: full ? 2 : 0, heat, alpha }); if (!full) hoop(P, x, y, r, { ...o, part: 1, gap: 1.6, alpha: 0.24 * alpha }); }, // 目標環平常缺一半（缺口留淡影）；轉盤的大環是完整的
  small: (P, x, y, r, { spin = 0, scale = 1, ...o }) => hoop(P, x, y, r + 3 * scale * P.k, { n: 8, w: 6.4 * scale, gap: 0.7, spin, inside: true, ...only(o) }),
  thin: (P, x, y, r, { spin = 0, scale = 1, ...o }) => hoop(P, x, y, r, { n: 10, w: 5.2 * scale, gap: 1.6, spin, ...only(o) }),
  face: (P, x, y, r, { alpha = 1, heat = 0, back = 0 }) => P.disc(x, y, r, { ...SLAB, alpha, heat, back }),
  tip: (P, x, y, face, scale, o) => blade(P, x, y, face, scale, only(o)),
  arrow(P, x, y, face, scale, { heat = 0, alpha = 1, back = 0 }) { // 兩片淺色玻璃拼成箭頭
    const k = P.k * scale, c = Math.cos(face), s = Math.sin(face), q = (a, b) => [x + c * a * k - s * b * k, y + s * a * k + c * b * k], o = { heat, alpha, back, tint: moon, power: heat > 0.5 ? 0 : 1.15 };
    shard(P, [q(6.5, 0), q(-3.5, -9.5), q(-8, -9), q(0.5, 0)], 1, 0.8, o); shard(P, [q(6.5, 0), q(0.5, 0), q(-8, 9), q(-3.5, 9.5)], 2, 0.45, o);
  },
  mark(P, x, y, scale, { heat = 0, alpha, power, onto = 0 }) { // 刻痕＝一道發光的裂縫；底下那塊已經是金的就用深色
    const h = 13 * scale * P.k, w = f => 6.4 * bump(f * 0.86 + 0.07) * scale * P.k, dark = onto > 0.5;
    P.strip(4, (f, q) => { q[0] = x + (0.5 - f) * 2.6 * scale * P.k; q[1] = y + (f - 0.5) * 2 * h; q[2] = -0.1; q[3] = 0.995; }, dark ? { kind: KIND.dark, lo: f => -w(f), hi: w, tint: [0.13, 0.05, 0], alpha } : { lo: f => -w(f), hi: w, tint: heat > 0.5 ? NOTE_TINT.gold : white, power: 1.5, alpha: alpha * clamp(0.4 + power * 0.45) });
  },
  chip(P, i, x, y, scale, face, { heat, alpha, tint }, flip = 1) { // 命中時飛的：小小的玻璃屑
    const z = 4 * scale * P.k * (0.7 + 0.6 * rand(i + 2)), q = [0, 2.2 + rand(i), 4.1 + rand(i + 5)].map((a, j) => [Math.cos(a) * z * flip, Math.sin(a) * z * (0.8 + 0.4 * rand(i + j))]); shard(P, spin2(q, x, y, face, 1), 5, 0.6, { heat, alpha, tint: heat > 0 || !tint ? NONE : tint, power: heat > 0 ? 0 : 0.9 });
  },

  coming(P, x, y, p, { kind, near, s, size, push, t, plates, heat, alpha, back }) {
    const k = P.k, far = clamp((near - 1) / 2.4), o = { heat, alpha, back }, n = size < 1 ? 8 : 12, w = size < 1 ? 8 : 14.5;
    if (kind === 'iris') for (let i = 0; i < 8; i++) { // 八片刃像眼瞼合上
      const a = i / 8 * TAU + DIAG + (near - 1) * 0.42, long = (40 + 26 * near) * k * size, d = a + Math.PI / 2 - 0.40, x0 = x + Math.cos(a) * p, y0 = y + Math.sin(a) * p, c = Math.cos(d), e = Math.sin(d), q = (u, v) => [x0 + c * u + e * v, y0 + e * u - c * v]; // v 往外
      shard(P, [q(0, 0), q(long * 0.42, 9.5 * s * k), q(long, 3 * k)], i, 0.7, o); shard(P, [q(0, 0), q(long * 0.02, 10.5 * s * k), q(long * 0.42, 9.5 * s * k)], i + 8, 0.25, o);
    } else hoop(P, x, y, p, { n, w: w * mix(0.9, 1, s), part: 1, gap: 0.9 + 2.6 * far, loose: far, spin: kind === 'ring' ? -t / 2600 * clamp((near - 1) * 6) : 0, ...o }); // 帶著缺的那一半，越近收得越整齊
    if (!plates) return;
    const m = 36, d = p + (kind === 'ring' ? 21 : 24) * s * k; // 最外一圈細碎的玻璃渣，越近越密
    for (let i = 0; i < m; i++) { const z = rand(i + 0.4), a = (i + 0.5 * z) / m * TAU + (kind === 'ring' ? t / 5200 : 0), e = d + (6 * z + 2 * push) * s * k, l = (1.8 + 2.4 * rand(i + 9)) * s * k, g = a + (rand(i + 4) - 0.5) * 1.2; shard(P, [[x + Math.cos(a) * e + Math.cos(g) * l * 1.7, y + Math.sin(a) * e + Math.sin(g) * l * 1.7], [x + Math.cos(a) * e + Math.cos(g + 2.4) * l, y + Math.sin(a) * e + Math.sin(g + 2.4) * l], [x + Math.cos(a) * e + Math.cos(g - 2.2) * l, y + Math.sin(a) * e + Math.sin(g - 2.2) * l]], 6, 0.3 + 0.6 * z, o); }
  },
  growing: (P, x, y, r, { grow, heat, alpha, back }) => { if (r > 20 * P.k) hoop(P, x, y, r, { w: 10 * grow, inside: true, gap: 1.2, heat, alpha, back }); },

  river(P, C, { shown, wide, u, open, heat, alpha }) { // 一條裂開的路：斜接的玻璃板，兩岸各一道亮邊
    const k = P.k; P.road(shown, wide, { ...SLAB, power: C.total * open, alpha, heat, back: 1 }); if (open <= 0.98) return;
    const E = C.edge, m = E.length - 1, spot = f => Math.min(m, Math.round(f * m)); P.strip(m, (f, q) => { const e = E[spot(f)]; q[0] = e[0]; q[1] = e[1]; q[2] = e[2]; q[3] = e[3]; }, { lo: -3.6 * k, hi: 3.6 * k, alpha: alpha * clamp((u - 200) / 160) * 0.9, tint: heat > 0.5 ? NOTE_TINT.gold : moon, power: 1.1, back: 1 });
    for (let i = 0; i < 14; i++) { const j = Math.floor((i + 0.5) / 14 * m), e = E[j], z = rand(i + 3), l = (3 + 4 * z) * k, c = e[0] + e[3] * (3 * k + l * 0.5), d = e[1] - e[2] * (3 * k + l * 0.5); shard(P, [[c + e[3] * l, d - e[2] * l], [c - e[2] * l * 0.9, d - e[3] * l * 0.9], [c + e[2] * l * 0.8, d + e[3] * l * 0.8]], 6, 0.3 + 0.6 * z, { heat, alpha: alpha * 0.9, back: 1 }); } // 岸邊幾片碎渣
  },
  hook(P, way, { alpha }) { const w = f => (0.35 + 0.75 * f) * P.k, a = [0, 0, 0, 0], b = [0, 0, 0, 0]; for (let i = 0; i < 6; i++) { const f = i / 6 + 0.012, g = (i + 1) / 6 - 0.012, p = (q, z) => [q[0] - q[3] * z, q[1] + q[2] * z]; way(f, a); way(g, b); shard(P, [p(a, -5.5 * w(f)), p(b, -5.5 * w(g)), p(b, 5.5 * w(g)), p(a, 5.5 * w(f))], i, 0.3 + 0.5 * rand(i), { alpha: alpha * clamp(g * 5) }); } },
  whirl(P, x, y, R, { angle, power, p, fast, won, alpha }) { // 宇宙漩渦＋六把刀片，轉滿一份燒亮一把
    P.quad(x, y, R * 1.86, R * 1.86, angle, WHOLE, { ...SLAB, alpha: alpha * mix(0.7, 1, power), power: 9 + power, heat: won ? 0.7 : 0, back: 0.95 });
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + angle, z = mix(0.9, 1.2, fast), q = (g, d) => [x + Math.cos(a + g) * d * R, y + Math.sin(a + g) * d * R], o = { heat: clamp((p * 6.2 - i) * 4), alpha, back: 0.95 }; shard(P, [q(0, 0.32), q(0.42 * z, 0.52), q(0.98, 0.86), q(0.50, 0.62)], i, 0.8, o); shard(P, [q(0, 0.32), q(0.50, 0.62), q(0.98, 0.86), q(0.40, 0.70 + 0.05 * z)], i + 8, 0.25, o); }
  },
  // 命中：十二片合攏成完整一圈（白金）→ 就地縮小、化成金屑（碎屑由編排那一層飛出去），沒有大塊往外飛
  shatter(P, { x, y, r }, { ms, stop, still, e, left, big, hot, tint }) {
    const k = P.k, o = { heat: hot ? mix(1.9, 1, e) : 0, tint: hot ? NONE : tint, power: hot ? 0 : 0.8, alpha: still ? 1 : clamp(left * 2.6) }; hoop(P, x, y, r, { n: big ? 12 : 8, w: big ? 14.5 : 8 * r / (31 * k), gap: still ? 0.2 : 0.2 + 5 * e, push: 9 * e, size: mix(1, 0.55, e), ...o });
    if (big && ms < stop + 70) for (let i = 0; i < 4; i++) { const [gx, gy, a] = corner(i, r), into = 1 - 0.30 * out3(ms / 60); blade(P, x + gx * into, y + gy * into, a + Math.PI, 1.05, { heat: hot ? 1.5 : 0, alpha: 1 - clamp((ms - stop) / 70) }); }
  },
  // 失手：拼不起來，靠近的那幾片失去光、歪著往下沉；邊上一線淡玫瑰，不刺眼
  fall(P, { x, y, r }, m) {
    const k = P.k, fade = (1 - m) ** 0.7, s = clamp(r / (78 * k), 0.5, 1), o = { alpha: fade, tint: rose, power: 0.5 };
    for (let i = 0; i < 7; i++) { const z = rand(i + 21), e = in2(m) * (0.5 + z), a = (i + 0.3 * z) / 7 * TAU, d = r + 6 * s * k, w = 11 * s * k, l = Math.min(20 * s * k, r * 0.34); shard(P, spin2([[-l, -w * 0.4], [l * 0.8, -w * 0.5], [l, w * 0.4], [-l * 0.3, w * 0.6]], x + Math.cos(a) * (d + 5 * m * k), y + Math.sin(a) * (d + 5 * m * k) + 50 * e * k, a + Math.PI / 2 + (z - 0.5) * 2 * e, 1), i, 0.4, o); }
    P.line(x, y + 14 * in2(m) * k, r, 3, { alpha: 0.7 * fade * (1 - m), tint: rose });
  },
};
