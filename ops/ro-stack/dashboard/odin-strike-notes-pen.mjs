// G8L-211 諸神黃昏斷界：節奏手勢的畫筆與共用常數（毫秒、顏色、圖集、頂點格式）。編排在 odin-strike-notes.mjs，三種外觀各一支 -forge／-ink／-rift，著色器在 -glsl。
export const TAU = Math.PI * 2, DIAG = Math.PI / 4, TOP = -Math.PI / 2;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
export const out3 = x => 1 - (1 - clamp(x)) ** 3, in2 = x => clamp(x) ** 2, bump = t => Math.sin(Math.PI * clamp(t));
export const rand = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }; // 同一個編號永遠同一個亂數
export const wrap = (x, n) => ((x % n) + n) % n;

// ★ 毫秒。ignite 燒亮（兩格）、hold 亮多久、cool 退回冷的；miss 失手多久散掉（＝RHYTHM.ghostMs）；命中三段：stop 停住（三格）→ burst 炸開 → settle 收進刀路。
// 收圈命中後玩家還要自己畫，合計 700（＝RHYTHM.burstMs）；其他四種命中就出招，quick 壓在斷界「靜」那 400 毫秒裡演完，接著砸字
export const NOTE_MS = Object.freeze({ appear: 180, ignite: 33, hold: 110, cool: 260, miss: 520, stop: 50, burst: 280, settle: 370, quick: Object.freeze({ burst: 170, settle: 180 }) });
// ★ 顏色（0～1）。gold 現在、moon 會動的東西、star 路與進度、rose 失手、night 襯底；silver 漂亮、jade 不錯
export const NOTE_TINT = Object.freeze({ gold: [1, 0.78, 0.34], moon: [0.80, 0.88, 1], star: [0.42, 0.80, 1], rose: [1, 0.60, 0.72], night: [0.012, 0.016, 0.045], white: [1, 0.98, 0.94], silver: [0.66, 0.82, 1], jade: [0.56, 0.93, 0.70] });
const { moon, star, night, white } = NOTE_TINT;
// 「現在！」燒到幾成：dt 離那一刻幾毫秒（負＝還沒到）
export function heatAt(dt) {
  if (dt < 0) return 0;
  if (dt < NOTE_MS.ignite) return dt / NOTE_MS.ignite;
  return dt < NOTE_MS.hold ? 1 : clamp(1 - (dt - NOTE_MS.hold) / NOTE_MS.cool) ** 1.6;
}

// ---- 圖集 strike-notes.webp（g211-strike-ui work/src/bake_atlas.py，512×640，3 格＝1 css px）：每一塊 [x, y, 寬, 高]。三種外觀共用（寶石、宇宙），鍛環另外用裡面的金工 ----
const ART = [512, 640];
export const cut = ([x, y, w, h]) => [x / ART[0], y / ART[1], (x + w) / ART[0], (y + h) / ART[1]];
export const RECT = Object.freeze({
  band0: [0, 0, 512, 72], band1: [0, 72, 512, 72], band2: [0, 144, 512, 72], // 大環三段，一段八個盧恩（帶寬 20 px，上下各留 2）
  small: [0, 216, 512, 40], rail: [0, 256, 512, 32], blade: [4, 288, 56, 32], // 小環 10 px、軌道邊 5.6 px、刃 8 px
  spear: [0, 320, 64, 136], gem: [64, 320, 64, 64], chevron: [128, 320, 88, 72], notch: [216, 320, 40, 104],
});
export const plate = i => [264 + (i % 6) * 40, 324 + Math.floor(i / 6) * 44, 40, 44]; // 二十四片盧恩牌
// 著色器認得的畫法：共用 0～5；墨斬 10～11、裂界 20～21
export const KIND = Object.freeze({ metal: 0, dark: 1, glow: 2, glass: 3, beam: 4, glint: 5, ink: 10, blot: 11, shard: 20, rift: 21 });
// 一個頂點 14 個數字：位置｜貼圖座標｜走向｜畫法、冷熱、濃度、鑲嵌（光暈）多亮｜顏色、躲到主角後面幾成
export const NOTE_LAYOUT = Object.freeze([['aPos', 2], ['aUv', 2], ['aDir', 2], ['aLook', 4], ['aTint', 4]]), NOTE_FLOATS = 14, NOTE_CAP = 6600;

// ---- 路 ----
export const FLAT = [0, -1, 0, 1], WHOLE = [-1, -1, 1, 1], at = [0, 0, 0, 0]; // at：量一點用的暫存 [x, y, 走向 x, 走向 y]
// 圓弧：走向＝順時針，右轉 90 度＝往圓心
export const arc = (x, y, r, from = 0, span = TAU) => (t, q) => {
  const a = from + span * t, c = Math.cos(a), s = Math.sin(a), d = span < 0 ? -1 : 1;
  q[0] = x + c * r; q[1] = y + s * r; q[2] = -s * d; q[3] = c * d;
};
// 沿著一串點走（t 0～1）：走向取前後幾點的平均再內插，帶子在轉彎的地方才不會打結
export function follow(points, reach = 1) {
  const n = points.length, dirs = points.map((_, i) => { const a = points[Math.max(0, i - reach)], b = points[Math.min(n - 1, i + reach)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
  const way = (t, q) => { const p = clamp(t) * (n - 1), i = Math.min(n - 2, Math.floor(p)), v = p - i, a = points[i], b = points[i + 1], d = dirs[i], e = dirs[i + 1]; q[0] = mix(a[0], b[0], v); q[1] = mix(a[1], b[1], v); q[2] = mix(d[0], e[0], v); q[3] = mix(d[1], e[1], v); };
  return { way, dirs };
}
export const corner = (i, r) => { const a = DIAG * (2 * i + 5); return [Math.cos(a) * r, Math.sin(a) * r, a]; }; // 四個斜角，從左上開始順時針

// ---- 畫筆：把帶子、方塊寫進一份頂點。k 尺寸倍率（畫面短邊／393）、eco 省電、shy 躲到主角後面的都乘上這個（鏡頭近、主角大到把東西擋住時收小，改畫在身上）----
const last = new Float32Array(12), here = new Float32Array(12), val = (q, t) => (typeof q === 'function' ? q(t) : q);
export function pen(data, k, eco, shy = 1) {
  let n = 0;
  function put(x, y, u, v, dx, dy, kind, heat, alpha, power, tint, back) {
    if (n >= NOTE_CAP) return;
    const o = n++ * NOTE_FLOATS;
    data[o] = x; data[o + 1] = y; data[o + 2] = u; data[o + 3] = v; data[o + 4] = dx; data[o + 5] = dy; data[o + 6] = kind;
    data[o + 7] = heat; data[o + 8] = alpha; data[o + 9] = power; data[o + 10] = tint[0]; data[o + 11] = tint[1]; data[o + 12] = tint[2]; data[o + 13] = back * shy;
  }
  // 一條帶子。way(t, q)：t 0～1 → q＝[x, y, 走向 x, 走向 y]；lo、hi：往走向右轉 90 度那邊從幾 px 到幾 px；rect [u 起, v 起, u 終, v 終]。lo、hi、heat、alpha、power 可以是 t 的函式（粗細、亮度有變化）
  function strip(seg, way, { kind = KIND.beam, lo, hi, rect = FLAT, along = null, heat = 0, alpha = 1, power = 1, tint = moon, back = 0 }) {
    for (let i = 0; i <= seg; i++) {
      const t = i / seg; way(t, at);
      const l = val(lo, t), h = val(hi, t);
      here[0] = at[0] - at[3] * l; here[1] = at[1] + at[2] * l; here[2] = at[0] - at[3] * h; here[3] = at[1] + at[2] * h;
      here[4] = along ? along(t) : mix(rect[0], rect[2], t); here[5] = at[2]; here[6] = at[3]; here[7] = val(heat, t); here[8] = val(alpha, t); here[9] = val(power, t);
      if (i && (here[8] > 0.003 || last[8] > 0.003)) {
        for (const [p, far] of [[last, 0], [last, 1], [here, 0], [here, 0], [last, 1], [here, 1]]) put(p[far * 2], p[far * 2 + 1], p[4], far ? rect[3] : rect[1], p[5], p[6], kind, p[7], p[8], p[9], tint, back);
      }
      last.set(here);
    }
  }
  // 一塊方形：w、h css px，face 上緣朝哪（弧度）
  function quad(x, y, w, h, face, rect, { kind = KIND.metal, heat = 0, alpha = 1, power = 1, tint = star, back = 0 } = {}) {
    if (!(alpha > 0.003)) return;
    const dx = -Math.sin(face), dy = Math.cos(face);
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [0, 1], [1, 0], [1, 1]]) {
      const p = (a - 0.5) * w, q = (b - 0.5) * h;
      put(x + dx * p - dy * q, y + dy * p + dx * q, mix(rect[0], rect[2], a), mix(rect[1], rect[3], b), dx, dy, kind, heat, alpha, power, tint, back);
    }
  }
  const seg = r => Math.round(clamp(4.2 * Math.sqrt(Math.max(r, 1)), 18, 76));
  // 圖集裡的一個零件（flip：翻面時變窄，在空中翻滾用）
  const part = (rect, x, y, scale, face, o, flip = 1) => quad(x, y, rect[2] / 3 * scale * k * flip, rect[3] / 3 * scale * k, face, cut(rect), o);
  const ring = (x, y, r, half, o, soft = 1) => { // 光暈比半徑寬：往裡只畫到圓心。soft 柔邊的段數可以少（至少 20 段），看不出來
    const h = half * k; if (r > 0.5) strip(soft < 1 ? Math.max(20, Math.ceil(seg(r) * soft)) : seg(r), arc(x, y, r, o.from ?? 0, o.span ?? TAU), { lo: -h, hi: Math.min(h, r), rect: h > r ? [0, -1, 0, r / h] : FLAT, ...o });
  };
  const disc = (x, y, r, o) => quad(x, y, r * 2, r * 2, 0, WHOLE, o);
  return {
    k, eco, seg, strip, quad, part, put, disc, count: () => n,
    line: (x, y, r, half, o) => ring(x, y, r, half, o), // 發光的細線（half 含光暈，亮芯約三成）
    dark: (x, y, r, half, alpha, back = 0) => ring(x, y, r, half, { kind: KIND.dark, alpha, tint: night, back }, 0.55), // 襯底的暗暈
    shine: (x, y, r, half, alpha, tint, back = 0) => { if (alpha > 0.004) ring(x, y, r, half, { kind: KIND.glow, alpha, tint, back }, 0.55); },
    spot: (x, y, r, alpha, tint, back = 0) => disc(x, y, r, { kind: KIND.glow, alpha, tint, back }),
    shade: (x, y, r, alpha, back = 0) => disc(x, y, r, { kind: KIND.dark, alpha, tint: night, back }),
    glint: (x, y, r, alpha, turn = 0, tint = white) => quad(x, y, r * 2, r * 2, turn, WHOLE, { kind: KIND.glint, alpha, tint }),
    // 半透明的路：整條只蓋一次（頭尾是圓的，由著色器算）。u 5～6 是路、兩頭各多出 1 是圓頭，v −1～1
    road(way, wide, o, seg = 48, cap = 4) {
      const a = [0, 0, 0, 0], b = [0, 0, 0, 0], long = seg - 2 * cap; way(0, a); way(1, b);
      strip(seg, (t, q) => { const i = t * seg, end = i < cap ? a : i > seg - cap ? b : null; if (!end) { way((i - cap) / long, q); return; } const d = (end === a ? i / cap - 1 : (i - seg + cap) / cap) * wide; q[0] = end[0] + end[2] * d; q[1] = end[1] + end[3] * d; q[2] = end[2]; q[3] = end[3]; },
        { rect: [0, -1, 0, 1], along: t => { const i = t * seg; return i < cap ? 4 + i / cap : i > seg - cap ? 6 + (i - seg + cap) / cap : 5 + (i - cap) / long; }, lo: -wide, hi: wide, ...o });
    },
    // 一小段拖尾：前面亮、後面淡
    trace(x0, y0, x1, y1, half, o) {
      const l = Math.hypot(x1 - x0, y1 - y0), a = o.alpha; if (l < 0.5) return;
      strip(3, (t, q) => { q[0] = mix(x0, x1, t); q[1] = mix(y0, y1, t); q[2] = (x1 - x0) / l; q[3] = (y1 - y0) / l; }, { lo: -half * k, hi: half * k, ...o, alpha: t => a * t * t });
    },
  };
}
