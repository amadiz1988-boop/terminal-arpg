// G8L-211 諸神黃昏斷界節奏手勢・外觀乙「墨斬」：毛筆一筆一筆畫的圈，和招式名稱、總傷害同一支筆（黑墨、白邊、冷白光）。燒起來是泥金。
// 筆觸預先畫好（strike-notes-ink.webp，g211-strike-ui work/src/bake_ink.py），這裡只管擺在哪。乾淨的那一邊貼著判定線，筆毛只長在線外；圓鈕、河道是半透明的淡墨，不蓋住怪和主角。介面同 -forge。
import { DIAG, KIND, NOTE_TINT, TAU, TOP, WHOLE, arc, bump, clamp, corner, in2, mix, out3, rand } from './odin-strike-notes-pen.mjs';
const { rose, white } = NOTE_TINT, INK = { kind: KIND.ink, power: 0 }, WASH = { kind: KIND.blot, power: 0 };
// 筆觸圖（512×512，3 格＝1 css px）：[x, y, 寬, 高]
const cut = ([x, y, w, h]) => [x / 512, y / 512, (x + w) / 512, (y + h) / 512], LONG = { enso0: [0, 0, 512, 72], enso1: [0, 72, 512, 72], leaf: [0, 144, 512, 64], small: [0, 208, 512, 44], rail: [0, 252, 512, 36] }, CLEAN = { enso0: 6, enso1: 6, leaf: 6.2, small: 3.6, rail: 2.6 }; // CLEAN：乾淨的那一邊在中線下面幾 css px
const PART = { tip: [0, 384, 64, 128], spike0: [64, 384, 48, 128], spike1: [112, 384, 48, 128], drip0: [160, 384, 40, 128], drip1: [200, 384, 40, 128], notch: [240, 384, 40, 104], chevron: [280, 384, 88, 72] };
for (let i = 0; i < 5; i++) PART[`splat${i}`] = [96 * i, 288, 96, 96];
for (let i = 0; i < 4; i++) PART[`dab${i}`] = [280 + 40 * i, 460, 40, 44];

// 沿著路畫一筆：乾淨的那一邊離線 gap px，s 粗細；inside＝長在線的裡面（筆毛朝裡），middle＝壓在線上
function stroke(P, seg, way, name, { s = 1, gap = 1, inside = false, middle = false, from = 0, to = 1, ...o }) {
  const rect = cut(LONG[name]), half = LONG[name][3] / 6 * s, up = half + CLEAN[name] * s, down = half - CLEAN[name] * s, [lo, hi] = middle ? [-half, half] : inside ? [gap + up, gap - down] : [-gap - up, down - gap];
  P.strip(seg, way, { ...INK, lo: lo * P.k, hi: hi * P.k, rect: [mix(rect[0], rect[2], clamp(from, 0.003, 0.997)), rect[1], mix(rect[0], rect[2], clamp(to, 0.003, 0.997)), rect[3]], ...o }); // 兩端各縮一點：貼圖橫向會繞回來
}
// 一整圈：從左下起筆、順時針寫一圈，收筆的飛白剛好接回起筆
const enso = (P, x, y, r, { spin = 0, under = 0, s = 1.12, ...o }) => {
  if (under > 0) P.strip(P.seg(r), arc(x, y, r), { ...WASH, rect: [5.5, -1, 5.5, 1], lo: -17 * s * P.k, hi: -0.6 * P.k, alpha: under * (o.alpha ?? 1), heat: o.heat, back: o.back }); // 底下先鋪一圈淡墨，濃墨再壓上去
  for (let i = 0; i < 2; i++) stroke(P, Math.ceil(P.seg(r) / 2) + 4, arc(x, y, r, 2.3 + spin + i * TAU * 0.495, TAU * 0.495), `enso${i}`, { s, ...o });
};
const ringlet = (P, x, y, r, { spin = 0, scale = 1, ...o }) => stroke(P, P.seg(r), arc(x, y, r, 2.3 + spin, TAU * 0.99), 'small', { s: scale, gap: -3.2 * scale, inside: true, ...o }); // 小圓：乾淨的那一邊朝外（判定線在外面）
const dab = (P, name, x, y, scale, face, { stretch = 1, ...o }) => P.quad(x, y, PART[name][2] / 3 * scale * P.k, PART[name][3] / 3 * scale * stretch * P.k, face, cut(PART[name]), { ...INK, ...o });
const brushTip = (P, x, y, face, scale, { heat = 0, alpha = 1, back = 0 }) => { const d = 20.5 * scale * P.k; dab(P, 'tip', x - Math.cos(face) * d, y - Math.sin(face) * d, scale, face, { heat, alpha, back }); }; // x、y＝筆鋒最尖的位置

export const ink = {
  extra: 'ink', veil: 0.3, edges: [0], hot: [0, 14],
  big: (P, x, y, r, { spin, heat, alpha, back }) => enso(P, x, y, r, { spin, heat, alpha, back, under: 0.8 }),
  small: (P, x, y, r, { spin, scale, heat, alpha, back }) => ringlet(P, x, y, r, { spin, scale, heat, alpha, back }),
  thin: (P, x, y, r, { spin, scale = 1, heat, alpha, back }) => ringlet(P, x, y, r, { spin, scale: scale * 0.62, heat, alpha, back }),
  face: (P, x, y, r, { alpha = 1, heat = 0, back = 0 }) => P.disc(x, y, r, { ...WASH, alpha, heat, back }),
  tip: brushTip,
  arrow: (P, x, y, face, scale, { heat, alpha, back }) => dab(P, 'chevron', x, y, scale, face, { heat, alpha, back, power: 1, tint: white }), // 胡粉白，壓在淡墨上
  mark: (P, x, y, scale, { heat = 0, alpha, power, onto = 0 }) => dab(P, 'notch', x, y, scale, TOP, { heat: onto > 0.5 ? 0 : heat, alpha: alpha * clamp(0.45 + power * 0.4), power: 1, tint: onto > 0.5 ? [0.07, 0.04, 0.03] : white }), // 刻痕：胡粉白 → 泥金；底下那塊已經是金的就用墨
  chip: (P, i, x, y, scale, face, { heat, alpha, tint }) => dab(P, `splat${i % 5}`, x, y, scale * (0.24 + 0.36 * rand(i + 0.3) ** 1.5), face, { heat, alpha, power: heat > 0 || !tint ? 0 : 0.85, tint }), // 命中時飛的：墨點、金點

  coming(P, x, y, p, { kind, near, s, push, t, plates, heat, alpha, back }) {
    const k = P.k, o = { heat, alpha, back };
    if (kind === 'disc') for (let i = 0; i < 4; i++) stroke(P, Math.ceil(P.seg(p) / 4) + 4, arc(x, y, p, DIAG * (2 * i + 1) - 0.78, 1.46), 'leaf', { s: 1.12 * s, ...o });
    else if (kind === 'iris') for (let i = 0; i < 8; i++) { // 八筆往裡收，像眼瞼合上
      const a = i / 8 * TAU + DIAG + (near - 1) * 0.42, long = (66 + 34 * near) * k * s, d0 = a + Math.PI / 2 - 0.42, x0 = x + Math.cos(a) * p, y0 = y + Math.sin(a) * p;
      stroke(P, 10, (f, q) => { const m = d0 - 0.275 * f, d = d0 - 0.55 * f; q[0] = x0 + Math.cos(m) * long * f; q[1] = y0 + Math.sin(m) * long * f; q[2] = Math.cos(d); q[3] = Math.sin(d); }, 'leaf', { s: 1.12 * s, gap: 0, from: 0.06, ...o });
    } else enso(P, x, y, p, { spin: -t / 2600, s: 0.66 * s, ...o });
    if (!plates) return;
    if (kind === 'disc') for (let i = 0; i < 4; i++) { const a = DIAG * (2 * i + 1) + 0.80; dab(P, `splat${i}`, x + Math.cos(a) * (p + 9 * s * k), y + Math.sin(a) * (p + 9 * s * k), 0.42 * s, a, o); } // 收筆甩出去的墨點
    const n = 48, d = p + (kind === 'ring' ? 17 : 21) * s * k, spin = kind === 'ring' ? t / 5200 : 0; // 最外一圈短墨毛，越近越密
    for (let i = 0; i < n; i++) { const a = (i + 0.5) / n * TAU + spin, z = rand(i + 0.5), e = d + (z * 3 + 2 * push) * k * s; dab(P, `dab${i % 4}`, x + Math.cos(a) * e, y + Math.sin(a) * e, s * (0.72 + 0.4 * z), a + (z - 0.5) * 0.3, o); }
  },
  growing(P, x, y, r, { grow, heat, alpha, back }) { for (let i = 0; i < 4; i++) stroke(P, 12, arc(x, y, r, DIAG * (2 * i + 1) - 0.76, 1.44), 'leaf', { s: 0.86 * grow, inside: true, heat, alpha, back }); },

  river(P, C, { shown, wide, u, open, heat, alpha }) { // 淡墨的河道＋兩岸各一筆
    const k = P.k, a = [0, 0, 0, 0], b = [0, 0, 0, 0], cap = 4, seg = 48; shown(0, a); shown(1, b); // 前後各 4 節是圓頭
    P.strip(seg, (f, q) => { const i = f * seg, end = i < cap ? a : i > seg - cap ? b : null; if (!end) { shown((i - cap) / (seg - 2 * cap), q); return; } const d = (end === a ? i / cap - 1 : (i - seg + cap) / cap) * wide; q[0] = end[0] + end[2] * d; q[1] = end[1] + end[3] * d; q[2] = end[2]; q[3] = end[3]; }, { ...WASH, rect: [0, -1, 0, 1], along: f => { const i = f * seg; return i < cap ? 4 + i / cap : i > seg - cap ? 6 + (i - seg + cap) / cap : 5 + (i - cap) / (seg - 2 * cap); }, lo: -wide, hi: wide, alpha, heat, back: 1 });
    if (open <= 0.98) return;
    const E = C.edge, m = E.length - 1, spot = f => Math.min(m, Math.round(f * m));
    stroke(P, m, (f, q) => { const e = E[spot(f)]; q[0] = e[0]; q[1] = e[1]; q[2] = e[2]; q[3] = e[3]; }, 'rail', { s: 1.05, gap: -2.4, along: f => C.run[spot(f)] / (170.7 * k), heat, alpha: alpha * clamp((u - 200) / 160), back: 1 });
  },
  hook: (P, way, { alpha }) => stroke(P, 18, way, 'leaf', { s: 0.80, middle: true, alpha, from: 1, to: 0 }),
  whirl(P, x, y, R, { angle, power, p, fast, won, alpha }) { // 淡墨漩渦＋六筆，轉滿一份燒亮一筆
    P.quad(x, y, R * 1.86, R * 1.86, angle, WHOLE, { ...WASH, alpha: alpha * mix(0.75, 1, power), power: 9 + power, heat: won ? 0.8 : 0, back: 0.95 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + angle;
      stroke(P, 20, (f, q) => { const g = a + 1.25 * f, d = R * mix(0.34, 0.86, f ** 0.86), e = g + Math.PI / 2 - 0.52; q[0] = x + Math.cos(g) * d; q[1] = y + Math.sin(g) * d; q[2] = Math.cos(e); q[3] = Math.sin(e); }, 'leaf', { s: mix(0.92, 1.25, fast), middle: true, heat: clamp((p * 6.2 - i) * 4), alpha, back: 0.95, from: 1, to: 0 });
    }
  },
  // 命中：停住時一整圈白金、四支筆鋒刺進去；炸開時筆觸斷成四段往外翻，墨刺往四面八方甩
  shatter(P, { x, y, r }, { ms, stop, still, e, left, grow, big, hot, tint }) {
    const k = P.k, heat = hot ? mix(1.8, 1, e) : 0, o = hot ? { heat } : { power: 0.85, tint }, fade = still ? 1 : clamp(left * 3.2);
    if (still) { if (big) enso(P, x, y, r, o); else ringlet(P, x, y, r, { scale: r / (31 * k), ...o }); }
    else for (let i = 0; i < 4; i++) { const mid = DIAG * (2 * i + 6), d = 34 * k * grow * e, turn = (i % 2 ? -0.34 : 0.34) * e; stroke(P, 14, arc(x + Math.cos(mid) * d, y + Math.sin(mid) * d, r, mid + turn - DIAG * 0.95, DIAG * 1.9), 'leaf', { s: (big ? 1.15 : 0.62) * (1 - 0.3 * e), alpha: fade, ...o }); }
    const n = P.eco ? 9 : 18; for (let i = 0; i < n; i++) { const z = rand(i + 31), a = (i + 0.7 * z) / n * TAU + 0.2, long = (big ? 1 : 0.72) * (0.55 + 0.9 * z) * grow, d = r + (4 + (18 + 30 * z) * e) * k * grow; if (still) continue; dab(P, `spike${i % 2}`, x + Math.cos(a) * (d + 21 * long * k), y + Math.sin(a) * (d + 21 * long * k), long, a, { stretch: 0.5 + 0.8 * e, alpha: clamp(left * 2.6), ...(i % 3 || !hot ? o : {}) }); }
    if (big && ms < stop + 70) for (let i = 0; i < 4; i++) { const [gx, gy, a] = corner(i, r), into = 1 - 0.30 * out3(ms / 60); brushTip(P, x + gx * into, y + gy * into, a + Math.PI, 1.05, { heat, alpha: 1 - clamp((ms - stop) / 70) }); }
  },
  // 失手：墨乾了，圈一段段鬆開往下沉，下緣掛幾滴墨往下流；帶一點淡玫瑰，不刺眼
  fall(P, { x, y, r }, m) {
    const k = P.k, fade = (1 - m) ** 0.7, s = clamp(r / (78 * k), 0.5, 1);
    for (let i = 0; i < 6; i++) { const e = in2(m) * (0.5 + rand(i + 21)), a = i / 6 * TAU + 0.2; stroke(P, 8, arc(x + Math.cos(a + 0.45) * (4 * m + 10 * e) * k, y + (Math.sin(a + 0.45) * 4 * m + 40 * e) * k, r, a + (rand(i + 5) - 0.5) * 0.6 * e, TAU / 6 * 0.86), 'leaf', { s: 0.72 * s, alpha: fade, power: 0.72, tint: rose }); }
    for (let i = 0; i < 5; i++) { const z = rand(i + 51), a = Math.PI * (0.16 + 0.17 * (i + 0.5 * z)), long = s * (0.35 + (0.55 + 0.5 * z) * out3(m * 1.3)), top = y + Math.sin(a) * (r + 3 * k); dab(P, `drip${i % 2}`, x + Math.cos(a) * (r + 3 * k), top + (18 * long + 26 * in2(m) * z) * k, 0.62 * s, TOP, { stretch: long / (0.62 * s), alpha: fade * bump(clamp(m * 1.05 + 0.04)) ** 0.4, power: 0.72, tint: rose }); }
  },
};
