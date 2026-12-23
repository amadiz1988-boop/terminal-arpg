// G8L-211 諸神黃昏斷界節奏手勢・外觀甲「鍛環」：鍛造的金工圈。平常冷鐵，燒起來是金。全部用 strike-notes.webp 裡的金工（存高低起伏，著色器打光），玻璃裡是同一片宇宙。
// 一種外觀＝下面這些函式（只管材質；線、燈、進度、「現在」的金光由 odin-strike-notes.mjs 共用的編排畫）。o 裡的 heat 冷熱、alpha 濃度、back 躲到主角後面幾成。
import { DIAG, KIND, NOTE_TINT, RECT, TAU, TOP, WHOLE, arc, bump, clamp, corner, cut, in2, mix, out3, plate, rand } from './odin-strike-notes-pen.mjs';
const { rose, star } = NOTE_TINT, BLADE = cut(RECT.blade), metal = { kind: KIND.metal, rect: BLADE };

// 金工帶子繞一圈
function band(P, name, x, y, r, { spin = 0, scale = 1, ...o }) {
  const rect = RECT[name], half = rect[3] / 6 * scale * P.k, turns = Math.max(1, Math.round(TAU * r / (rect[2] / 3 * scale * P.k))), [, v0, , v1] = cut(rect);
  P.strip(P.seg(r), arc(x, y, r, spin), { kind: KIND.metal, lo: -half, hi: half, rect: [0, v0, turns, v1], ...o });
}
const spear = (P, x, y, face, scale, o) => { const d = 21 * scale * P.k; P.part(RECT.spear, x - Math.cos(face) * d, y - Math.sin(face) * d, scale, face, o); }; // x、y＝矛尖的位置
const lens = (P, x, y, r, { alpha = 1, heat = 0, back = 0 }) => P.disc(x, y, r, { kind: KIND.glass, alpha, power: 0, heat, back });

export const forge = {
  extra: null, // 另外要載的圖（沒有）
  veil: 1, // 小圓、河道、轉盤底下那片暗暈幾成（材質半透明的外觀要淡，後面的怪才看得到）
  edges: [9.7, -9.7], hot: [9.4, -9.4], // 目標環平常的亮邊、燒起來時兩道白熱的邊，離半徑幾 px
  // 目標環、轉盤的大環：盧恩大帶三段接成一圈，二十四個字各一次
  big(P, x, y, r, { spin = 0, ...o }) { for (let i = 0; i < 3; i++) P.strip(Math.ceil(P.seg(r) / 3) + 3, arc(x, y, r, spin + TOP + i * TAU / 3, TAU / 3), { kind: KIND.metal, lo: -12 * P.k, hi: 12 * P.k, rect: cut(RECT[`band${i}`]), tint: star, ...o }); },
  small: (P, x, y, r, o) => band(P, 'small', x, y, r, o), // 小圓、手指下的圈、滑條尾端：絞絲環
  thin: (P, x, y, r, o) => band(P, 'rail', x, y, r, o), // 跟隨圈、球
  face: lens, // 圓鈕裡面：一扇看得到宇宙的窗
  tip: spear, // 尖端（四個斜角、滑條的指向）
  arrow: (P, x, y, face, scale, o) => P.part(RECT.chevron, x, y, scale, face, o),
  mark: (P, x, y, scale, o) => P.part(RECT.notch, x, y, scale, TOP, o), // 一道刻痕
  chip: (P, i, x, y, scale, face, o, flip) => P.part(plate(i % 24), x, y, scale, face, o, flip), // 命中時飛的：盧恩牌

  // 靠近的圈長在線外的東西：kind disc 四把彎刃｜iris 八片刃像眼瞼合上｜ring 絞絲環；plates 再帶一圈盧恩牌，越近排得越密，到了剛好接成一整圈
  coming(P, x, y, p, { kind, near, s, size, push, t, plates, heat, alpha, back }) {
    const k = P.k, thick = f => (0.24 + 0.76 * bump(f) ** 1.7) * s * k;
    if (kind === 'disc') {
      for (let i = 0; i < 4; i++) P.strip(Math.ceil(P.seg(p) / 4) + 4, arc(x, y, p, DIAG * (2 * i + 1) - 0.70, 1.40), { ...metal, heat, back, lo: f => -9.3 * thick(f), hi: f => 1.3 * thick(f), alpha: f => alpha * clamp(bump(f) * 5) });
    } else if (kind === 'iris') {
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * TAU + DIAG + (near - 1) * 0.42, long = (46 + 30 * near) * k * size, d0 = a + Math.PI / 2 - 0.42, x0 = x + Math.cos(a) * p, y0 = y + Math.sin(a) * p, w = f => 0.85 * s * k * (1 - f) ** 0.8;
        P.strip(10, (f, q) => { const m = d0 - 0.275 * f, d = d0 - 0.55 * f; q[0] = x0 + Math.cos(m) * long * f; q[1] = y0 + Math.sin(m) * long * f; q[2] = Math.cos(d); q[3] = Math.sin(d); }, { ...metal, heat, back, lo: f => -9.3 * w(f), hi: f => 1.3 * w(f), alpha: f => alpha * (1 - f) ** 0.8 });
      }
    } else band(P, 'small', x, y, p + 5.2 * s * k, { spin: -t / 2600, scale: s * 0.95, alpha, heat, back });
    if (!plates) return;
    const n = 48, d = p + (kind === 'ring' ? 18 : 15.5) * s * k, spin = kind === 'ring' ? t / 5200 : 0;
    for (let i = 0; i < n; i++) { const a = (i + 0.5) / n * TAU + spin; P.part(plate(i % 24), x + Math.cos(a) * d, y + Math.sin(a) * d, s, a, { heat, alpha: alpha * 0.95, power: 0.9 + 0.7 * push + 0.6 * heat, back }); }
  },
  // 蓄力時從主角往外長的圈：同樣四把彎刃，刃口朝外
  growing(P, x, y, r, { grow, heat, alpha, back }) { const w = f => (0.24 + 0.76 * bump(f) ** 1.7) * P.k * grow; for (let i = 0; i < 4; i++) P.strip(12, arc(x, y, r, DIAG * (2 * i + 1) - 0.7, 1.4), { ...metal, heat, back, lo: f => -1.3 * w(f), hi: f => 9.3 * w(f), alpha: f => alpha * clamp(bump(f) * 5) }); },

  // 滑條的河道：玻璃＋兩邊的金工（一整圈連著，頭尾是圓的）
  river(P, C, { shown, head, tail, wide, u, open, heat, alpha }) {
    const k = P.k, glass = { alpha, heat, back: 1 }; lens(P, head[0], head[1], wide, glass); lens(P, tail[0], tail[1], wide, glass); P.strip(40, shown, { kind: KIND.glass, rect: [2, -1, 3, 1], lo: -wide, hi: wide, ...glass });
    if (open <= 0.98) return;
    const E = C.edge, m = E.length - 1, spot = f => Math.min(m, Math.round(f * m)), edge = (f, q) => { const e = E[spot(f)]; q[0] = e[0]; q[1] = e[1]; q[2] = e[2]; q[3] = e[3]; };
    P.strip(m, edge, { kind: KIND.metal, rect: cut(RECT.rail), along: f => C.run[spot(f)] / (170.7 * k), lo: -5.33 * k, hi: 5.33 * k, heat, alpha: alpha * clamp((u - 200) / 160), back: 1 }); P.strip(m, edge, { lo: -5 * k, hi: -1.4 * k, alpha: 0.5 * alpha * (1 - heat), back: 1 });
  },
  // 折返的鉤：一把往回勾的彎刃（尖端由編排畫）
  hook: (P, way, { alpha }) => { const w = f => (0.35 + 0.75 * f) * P.k; P.strip(18, way, { ...metal, lo: f => -5 * w(f), hi: f => 5 * w(f), alpha: f => alpha * clamp(f * 5) }); },
  // 轉盤裡面：星雲漩渦（power ≥ 9＝轉成漩渦）＋六片刃，轉滿一份燒亮一片
  whirl(P, x, y, R, { angle, power, p, fast, won, alpha }) {
    P.quad(x, y, R * 1.86, R * 1.86, angle, WHOLE, { kind: KIND.glass, alpha: alpha * mix(0.7, 1, power), power: 9 + power, heat: won ? 0.7 : 0, back: 0.95 });
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + angle, w = f => (0.20 + 0.80 * bump(f * 0.86 + 0.07) ** 0.9) * P.k * mix(1.25, 1.75, fast);
      P.strip(20, (f, q) => { const g = a + 1.25 * f, d = R * mix(0.36, 0.84, f ** 0.86), e = g + Math.PI / 2 - 0.52; q[0] = x + Math.cos(g) * d; q[1] = y + Math.sin(g) * d; q[2] = Math.cos(e); q[3] = Math.sin(e); }, { ...metal, lo: f => -5.3 * w(f), hi: f => 5.3 * w(f), heat: clamp((p * 6.2 - i) * 4), alpha: f => alpha * clamp(f * 6) * clamp((1 - f) * 9 + 0.25), back: 0.95 });
    }
  },
  // 命中那一下環怎麼碎：停住時四段接成一圈（白金）、四支矛刺進去；炸開時四段各自往外翻
  shatter(P, { x, y, r }, { ms, stop, still, e, left, grow, big, hot, tint }) {
    const k = P.k, whole = cut(big ? RECT.band1 : RECT.small), w = (big ? 12 : 6.7 * r / (31 * k)) * (1 - 0.35 * e) * k;
    for (let i = 0; i < 4; i++) {
      const mid = DIAG * (2 * i + 6), d = 34 * k * grow * e, turn = (i % 2 ? -0.34 : 0.34) * e;
      P.strip(14, arc(x + Math.cos(mid) * d, y + Math.sin(mid) * d, big ? r : r * 0.9, mid + turn - DIAG * (1 - 0.10 * e), 2 * DIAG * (1 - 0.10 * e)), { kind: KIND.metal, rect: [i * 0.25, whole[1], i * 0.25 + 0.75, whole[3]], lo: -w, hi: w, heat: hot ? mix(1.85, 1, e) : 0, alpha: still ? 1 : clamp(left * 3.2), power: 2, tint });
      if (!big || ms >= stop + 70) continue;
      const [gx, gy, a] = corner(i, r), into = 1 - 0.30 * out3(ms / 60); spear(P, x + gx * into, y + gy * into, a + Math.PI, 1.1, { heat: hot ? 1.5 : 0, alpha: 1 - clamp((ms - stop) / 70), power: 2, tint });
    }
  },
  // 失手：圈鬆成八段、邊緣一線淡玫瑰，歪著往下掉，不刺眼。m 0～1
  fall(P, { x, y, r }, m) {
    const k = P.k, fade = (1 - m) ** 0.7, w = 6.7 * clamp(r / (78 * k), 0.5, 1) * 0.8 * k, row = cut(RECT.small);
    for (let i = 0; i < 8; i++) {
      const e = in2(m) * (0.5 + rand(i + 21)), a = i / 8 * TAU + 0.2, way = arc(x + Math.cos(a + 0.33) * (4 * m + 12 * e) * k, y + (Math.sin(a + 0.33) * 4 * m + 52 * e) * k, r, a + (rand(i + 5) - 0.5) * 0.9 * e, TAU / 8 * 0.84);
      P.strip(7, way, { kind: KIND.metal, rect: [i * 0.13, row[1], i * 0.13 + 0.36, row[3]], lo: -w, hi: w, alpha: fade }); P.strip(7, way, { lo: -5 * k, hi: 5 * k, alpha: fade, tint: rose, power: 1.6 });
    }
  },
};
