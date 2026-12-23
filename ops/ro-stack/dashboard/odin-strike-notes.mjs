// G8L-211 諸神黃昏斷界：五種節奏手勢的畫法（使用者 12/23：「再用心設計一下，要專業一點的」「甲、乙、丙三種外觀都要，隨機出現」；規格 g211-strike-ui UI-SPEC.md）。
// 這支是三種外觀共用的編排：時間軸狀態 → 線、燈、進度、「現在」的信號各在哪、多亮。材質（鐵、墨、玻璃）由外觀那一支畫：-forge 鍛環、-ink 墨斬、-rift 裂界。
// 輸入＝時間軸狀態（收圈：odin-strike-ready.mjs 的 ring；其他四種：odin-strike-gesture.mjs 的 scene），輸出＝一份頂點。全部是純函式（node 可測），一格只畫一次（drawArrays）。
// 共用的規則（學會一種外觀，另外兩種不用重學）：
//   判定線＝一條乾淨的正圓細線，裝飾只長在線外；「現在」＝整圈燒成金色＋四個斜角十字光＋四顆燈全亮；四顆燈跟著鼓一顆顆亮，第四顆＝現在（減少動態只剩這四顆）；
//   金色只留給這一刻與正在做對的事；月白＝會動的東西、星藍＝路與進度、淡玫瑰＝失手。
// 原廠對照：roBrowserLegacy Renderer/Effects/LockOnTarget.js:81-98 的鎖定圈＝一張預先畫好的圖、等速縮小；照做（預先畫好的圖＋小方塊＋等速縮），差別只在圖存起伏不存顏色：同一張要有「還沒、現在、失手」三種樣子。
import { KIND, NOTE_MS, NOTE_TINT, RECT, TAU, TOP, arc, at, bump, clamp, corner, follow, heatAt, in2, mix, out3, pen, rand, wrap } from './odin-strike-notes-pen.mjs';
import { forge } from './odin-strike-notes-forge.mjs';
import { ink } from './odin-strike-notes-ink.mjs';
import { rift } from './odin-strike-notes-rift.mjs';
export { NOTE_CAP, NOTE_FLOATS, NOTE_LAYOUT, NOTE_MS, NOTE_TINT, heatAt } from './odin-strike-notes-pen.mjs';
const { gold, moon, star, night, white, silver, jade } = NOTE_TINT;

// ---- 外觀：每次神力集滿抽一種，不連續兩次一樣；MISS 重試用同一套（和手勢種類各抽各的）----
export const NOTE_SKINS = Object.freeze({ forge, ink, rift });
export const LOOKS = Object.freeze(Object.keys(NOTE_SKINS));
export function drawLook(last = null, rnd = Math.random) { const list = LOOKS.length > 1 ? LOOKS.filter(k => k !== last) : LOOKS; return list[Math.floor(rnd() * list.length)]; }
export const wordSet = (look, set) => (look === 'forge' ? set : `${look}-${set}`); // 等級字跟著外觀走：set 'word' 英文、'ink' 中文 → 素材表（GRADE_FILES）的鍵，檔名 strike-grade-<鍵>-<級>.webp

// ================ 共用的零件 ================
// 四顆燈：lamps 亮幾顆（跟著鼓一顆顆亮），燒起來時一起變金
function gems(P, { x, y, r }, { alpha = 1, heat = 0, lamps = 0, scale = 1, back = 0 }) {
  for (let i = 0; i < 4; i++) {
    const [gx, gy, a] = corner(i, r), lit = i < lamps ? 1 : 0;
    if (lit && heat < 0.99) P.spot(x + gx, y + gy, 19 * scale * P.k, 0.8 * alpha * (1 - heat), star, back);
    P.part(RECT.gem, x + gx, y + gy, scale, a, { heat, alpha, power: Math.max(lit * 1.5, heat * 1.5, 0.12), back });
  }
}
// 「現在！」：兩道白熱的邊、四個斜角拉出十字光（一圈金光 P.shine 要先畫，墊在材質下面）。lines 兩道邊離半徑幾 px
function ignite(P, { x, y, r }, heat, { flash = 0, lines = P.skin.hot, back = 0, size = 1 } = {}) {
  if (heat < 0.01 && flash < 0.01) return;
  for (const d of lines) P.line(x, y, r + d * P.k, 5 * size, { alpha: heat, tint: gold, power: 1.3, back });
  if (flash > 0) P.line(x, y, r, 15 * size, { alpha: flash, tint: gold, power: 1.5, back });
  for (let i = 0; i < 4; i++) { const [gx, gy] = corner(i, r); P.glint(x + gx, y + gy, mix(20, 46, heat) * size * P.k, heat ** 1.3); }
}
const TIGHT = [5, -5]; // 小圓燒起來的兩道邊
// 目標環。beat 每一下鼓輕輕亮一下；lift 背後是負片（很暗）時亮一點
function target(P, c, { alpha = 1, heat = 0, lamps = 0, back = 1, flash = 0, beat = 0, lift = 0 }) {
  const { x, y, r } = c;
  P.dark(x, y, r, 36, 0.80 * alpha, back); P.shine(x, y, r, 52, heat * alpha, gold, back); P.shine(x, y, r, 32, (0.22 + 0.34 * lift) * alpha * (1 - heat), star, back);
  P.skin.big(P, x, y, r, { heat, alpha, power: mix(1.25 + 0.55 * lift + 0.7 * beat, 1.8, heat), back });
  for (const d of P.skin.edges) P.line(x, y, r + d * P.k, 2.5, { alpha: alpha * Math.min(1, 0.85 + 0.15 * lift + 0.3 * beat) * (1 - heat), tint: moon, power: 1.1 + 0.4 * lift, back }); // 冷的時候也有一道月光邊：在夜裡、負片裡才站得住
  gems(P, c, { alpha, heat, lamps, back: back * 0.7 }); ignite(P, c, heat, { flash, back: back * 0.8 });
}
// 靠近的圈：等速縮，判定線（最亮的那條細線、四個尖端）在最前面，材質全部長在線外。near 是目標的幾倍（far → 1）；kind disc｜iris｜ring；size 大環 1、小圓 0.56；plates 大環才帶的那一圈
function approach(P, { x, y, r }, near, { kind = 'disc', alpha = 1, t = 0, size = 1, far = 4, heat = 0, back = 0, plates = false }) {
  if (alpha <= 0.004) return;
  const p = r * near, close = clamp((far - near) / (far - 1)), s = size * mix(0.66, 1, close), push = clamp((1.6 - near) / 0.6), away = clamp((near - 1) * 5), k = P.k;
  P.dark(x, y, p, 21 * size, 0.74 * alpha * away); // 襯在線的正下方：雪地、亮石板上也分得出那條線
  for (const [q, a] of size < 1 ? [[0.07, 0.42]] : [[0.055, 0.42], [0.12, 0.20]]) P.line(x, y, p * (1 + q * (1.5 - close * 0.7)), 2.2 * size, { alpha: a * alpha * away }); // 後面拖著殘影
  P.skin.coming(P, x, y, p, { kind, near, s, size, push, t, plates, heat, alpha, back });
  P.line(x, y, p, 3.6 * size * mix(0.9, 1.25, push), { alpha: alpha * (1 - 0.7 * heat), tint: moon, power: 1 + 0.5 * push, back });
  for (let i = 0; i < 4; i++) {
    const [gx, gy, a] = corner(i, p), [cx, cy] = corner(i, p + 30 * s * k);
    if (kind === 'disc') P.skin.tip(P, x + gx, y + gy, a + Math.PI, mix(0.80, 1.06, close) * size, { heat, alpha, power: 0.9 + push, back });
    if (kind === 'ring') P.skin.arrow(P, x + cx, y + cy, a + Math.PI, 0.78 * s, { heat, alpha, power: 1.2 + push });
  }
}
const crumble = (P, c, m) => { if (m < 1) P.skin.fall(P, c, m); };
// 命中三段（ms＝命中後幾毫秒）：停住（整圈白金）→ 炸開（材質碎開、光柱、衝擊圈、碎片飛出去）→ 收（一片片被吸進刀路）
// into(亂數 0～1) → [x, y] 收去哪；strong 1 神準、小一點＝漂亮、不錯；big 大環還是小圓；quick 命中就出招的那四種
function burst(P, c, ms, { into = null, count = 24, tint = gold, strong = 1, big = true, quick = false }) {
  const { x, y, r } = c, { stop } = NOTE_MS, { burst: open, settle } = quick ? NOTE_MS.quick : NOTE_MS, k = P.k, hot = tint === gold ? 1 : 0, still = ms < stop;
  const e = out3((ms - stop) / open), left = 1 - e, s = clamp((ms - stop - open * 0.8) / settle), grow = strong ** 0.5;
  P.spot(x, y, r + 130 * k * grow, (still ? 1 : left ** 0.8) * strong, tint, 1); P.dark(x, y, r, 34, still ? 0.7 : 0.7 * left); P.shine(x, y, r + 26 * k * e, 84 * grow, (still ? 1 : left ** 0.6) * strong, tint);
  if (still || left >= 0.02) {
    P.skin.shatter(P, c, { ms, stop, still, e, left, grow, big, hot, tint });
    for (let i = 0; i < 4; i++) { const [gx, gy] = corner(i, r); P.glint(x + gx, y + gy, (still ? 60 : 84 * left) * k * grow, still ? 1 : left ** 0.6); }
  }
  if (!still && left > 0.01) {
    P.line(x, y, r + 96 * k * grow * e, 16 * left + 2, { alpha: clamp(left * 2.4) * strong, tint, power: 1.8 }); const beams = Math.round((P.eco ? 13 : 26) * strong);
    for (let i = 0; i < beams; i++) { // 光柱
      const z = rand(i + 61), a = (i + z) / beams * TAU, d = r + (2 + 58 * z * e) * k, l = (34 + 110 * rand(i + 77) ** 1.5) * k * left ** 0.4 * (0.35 + e);
      P.trace(x + Math.cos(a) * d, y + Math.sin(a) * d, x + Math.cos(a) * (d + l), y + Math.sin(a) * (d + l), 3.5 + 6 * rand(i + 88), { alpha: clamp(left * 2.6) * strong, tint: i % 4 ? tint : white, power: 1.8 });
    }
  }
  for (let i = 0; i < count; i += P.eco ? 2 : 1) { // 碎片：盧恩牌、墨點、玻璃屑
    const z = rand(i + 1.7), q = rand(i + 9.1), a = TOP + (i + 0.5) / count * TAU + (z - 0.5) * 0.6 * e, d = r + (8 + (20 + 84 * z) * e) * k * grow, bx = x + Math.cos(a) * d, by = y + Math.sin(a) * d;
    const go = in2(clamp(s * 1.35 - 0.35 * q)), to = into?.(z) ?? [x, y], px = mix(bx, to[0], go), py = mix(by, to[1], go), a0 = clamp((ms - stop * 0.5) / 30) * (go < 0.85 ? 1 : (1 - go) / 0.15) * mix(0.6, 1, strong);
    if (a0 <= 0) continue;
    if (go > 0.02) { const was = Math.max(0, go - 0.14); P.trace(mix(bx, to[0], was), mix(by, to[1], was), px, py, 5, { alpha: a0, tint, power: 1.4 }); }
    P.spot(px, py, 26 * k * mix(1, 0.5, go), 0.75 * a0, tint); const roll = e * (2.4 + 5 * q) + go * 3;
    P.skin.chip(P, i * 7 + 3, px, py, (1.45 + 0.75 * q) * mix(1, 0.35, go) * grow, a + (z - 0.5) * 2.4 * e + go * 2, { heat: hot, alpha: a0, power: 1.8, tint }, Math.max(0.2, Math.abs(Math.cos(roll))));
  }
}

// ================ 一、收圈 ================
// q：odin-strike-ready.mjs 的 ring（一格）；x、y 目標環的圓心；kind 三種樣式；into 命中的碎片收去哪（沒給＝主角身上）
function paintRing(P, t, { q, x, y, kind = 'disc', into = null }) {
  const r = q.goal, c = { x, y, r }, near = q.edge / (r || 1);
  if (q.burst >= 0) { burst(P, c, q.burst * 700, { into }); return; }
  const count = 4 - near + 0.02, lamps = q.lamp >= 0 ? q.lamp : q.edgeA > 0 ? Math.min(4, Math.floor(count) + 1) : 0, heat = q.lamp >= 4 ? 1 : clamp(q.hot * 2.4), beat = q.lamp >= 0 || q.edgeA <= 0 ? 0 : Math.exp(-wrap(count, 1) * 7);
  if (q.edgeA > 0) approach(P, c, near, { kind, alpha: q.edgeA, t, heat, back: 0.4, plates: true });
  if (q.goalA > 0) target(P, c, { alpha: clamp(q.goalA) ** 0.7, heat, lamps: q.goalA > 0.5 ? lamps : 0, beat, lift: q.dark ? 0 : 1, flash: clamp((q.hot - 0.72) * 3.2) });
  if (!(q.ghostA > 0)) return;
  const m = 1 - q.ghostA, [red] = q.tint ?? white; // 你按在這裡
  if (red > 0.9) { crumble(P, { x, y, r: Math.max(q.ghost, r * 0.4) }, m); return; }
  burst(P, c, m * NOTE_MS.miss, { into, ...(red > 0.6 ? { tint: silver, strong: 0.72, count: 16 } : { tint: jade, strong: 0.5, count: 10 }) }); if (q.ghost > 0) P.line(x, y, q.ghost, 4, { alpha: q.ghostA, tint: q.tint });
}

// ================ 小圓（連點的一下、滑條的頭）================
// state 0 還早、1 下一個、2 現在這個、3 點過了；dt 離它那一刻幾毫秒（負＝還沒到）；marks 幾道刻痕；ago 點過多久了
function coin(P, t, { x, y, r }, { state, dt, marks = 0, alpha = 1, lead = 1000, far = 3.1, ago = 0 }) {
  const k = P.k, S = P.skin, big = r / (31 * k), now = state === 2, done = state === 3, heat = done ? 1 - 0.45 * clamp(ago / 600) : heatAt(dt), size = state > 1 ? 1 : state === 1 ? 0.88 : 0.76, s = r * size, a = alpha * (state > 1 ? 1 : state === 1 ? 0.92 : 0.72);
  P.shade(x, y, s * 1.8, 0.85 * a * S.veil); if (!done) P.shine(x, y, s, 34, heat * a, gold); S.face(P, x, y, s * 0.93, { alpha: a, heat: done ? 0.9 : heat }); if (now) P.shine(x, y, s * 0.95, 22, 0.55 * a * (1 - heat), star);
  S.small(P, x, y, s * 0.90, { spin: now ? t / 2400 : 0, scale: mix(0.76, 0.94, size) * big, heat, alpha: a }); P.line(x, y, s * 1.03, 2.3, { alpha: a * (now ? 1 : 0.6) * (1 - heat), power: 1.2 });
  for (let i = 0; i < marks; i++) S.mark(P, x + (i - (marks - 1) / 2) * 10.6 * k * big * size, y, 1.06 * big * size, { heat, alpha: a, power: done ? 1.4 : now ? 1.7 : 0.7, onto: heat }); // onto：底下那塊燒到幾成（材質自己決定要不要換成深色）
  if (now) gems(P, { x, y, r: s * 0.92 }, { alpha: a, heat, lamps: heat > 0 ? 4 : 0, scale: 0.42 * big });
  if (!done && state > 0 && dt < 60) approach(P, { x, y, r: s }, 1 + (far - 1) * Math.max(0, -dt) / lead, { alpha: alpha * clamp((dt + lead) / 160) * (now ? 1 : 0.36) * (dt > 0 ? 1 - dt / 60 : 1), size: 0.58, far, t, heat });
  if (!done && heat > 0) ignite(P, { x, y, r: s }, heat * alpha, { lines: TIGHT, size: 0.62 });
  if (!done || ago > 420) return;
  const m = ago / 420, e = out3(ago / 260); // 點中：停一下、一圈光推開、幾片碎片跳起來
  P.spot(x, y, s * 2, (1 - m) ** 2, gold); P.spot(x, y, s, (1 - m) ** 4, white); P.line(x, y, s * (1.05 + 1.1 * e), 7 * (1 - e) + 1, { alpha: (1 - e) ** 0.8, tint: white }); P.glint(x, y, 62 * k * (1 - 0.5 * m), (1 - m) ** 2);
  for (let i = 0; i < 7; i++) {
    const z = rand(i + marks * 11), g = (i + z) / 7 * TAU, d = s * (0.9 + 1.25 * e * (0.6 + z));
    S.chip(P, i * 5 + marks * 7, x + Math.cos(g) * d, y + Math.sin(g) * d, 0.95 * (1 - 0.5 * m), g + e * (z - 0.5) * 3, { heat: 1, alpha: (1 - m) ** 0.8, power: 1.6, tint: star }, Math.max(0.2, Math.abs(Math.cos(e * 5 * z))));
  }
}

// ================ 二、連點：順序＝大小、亮度、刻痕數、連線上跑的光 ================
function paintTap(P, t, s) {
  const { spots, r } = s.lay, hits = s.plan.at, u = s.u ?? -1e4, done = s.dts.length, dead = s.deadAt !== null, k = P.k, gone = dead ? clamp((t - s.deadAt) / NOTE_MS.miss) : 0, a0 = dead ? 1 - gone : clamp((u - hits[0] + 1000) / NOTE_MS.appear);
  if (a0 <= 0) return;
  for (let i = 0; i < 2; i++) { // 連線：上一下點到了，一道光沿著線跑，剛好在下一下的時候跑到
    const [p, q] = [spots[i], spots[i + 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, dx = (q[0] - p[0]) / l, dy = (q[1] - p[1]) / l, e0 = r * 1.02, e1 = l - r * 0.92; if (e1 <= e0 + 4) continue;
    const way = (f, w) => { const d = mix(e0, e1, f); w[0] = p[0] + dx * d; w[1] = p[1] + dy * d; w[2] = dx; w[3] = dy; };
    const lit = done > i + 1, run = done > i && !dead && !lit, g = clamp((u - hits[i]) / (hits[i + 1] - hits[i])), dim = a0 * (i <= done ? 1 : 0.6);
    P.strip(8, way, { kind: KIND.dark, lo: -13 * k, hi: 13 * k, alpha: 0.8 * dim, tint: night, back: 1 }); P.strip(8, way, { lo: -3 * k, hi: 3 * k, alpha: 0.7 * dim, tint: star, back: 1 });
    if (lit || run) P.strip(10, (f, w) => way(f * (lit ? 1 : g), w), { lo: -5 * k, hi: 5 * k, alpha: a0, tint: gold, power: 1.5, back: 1 });
    const n = Math.max(2, Math.round((e1 - e0) / (15 * k))), face = Math.atan2(dy, dx);
    for (let j = 1; j < n; j++) { way(j / n, at); P.skin.arrow(P, at[0], at[1], face, 0.42, { heat: lit || (run && j / n < g) ? 1 : 0, alpha: dim, power: 1.4, back: 1 }); }
    if (!run) continue;
    way(Math.max(0, g - 0.3), at); const [x0, y0] = at; way(g, at); const [x1, y1] = at;
    P.trace(x0, y0, x1, y1, 8, { alpha: a0, tint: gold, power: 1.5 }); P.glint(x1, y1, 22 * k, a0);
  }
  for (let i = 2; i >= 0; i--) {
    const c = { x: spots[i][0], y: spots[i][1], r }, hit = i < done;
    if (!dead) coin(P, t, c, { state: hit ? 3 : Math.max(0, 2 - i + done), dt: u - hits[i], marks: i + 1, alpha: a0, ago: hit ? Math.max(0, u - hits[i] - s.dts[i] + 40) : 0 });
    else if (!hit) { P.shade(c.x, c.y, r * 1.6, 0.6 * a0); crumble(P, { ...c, r: r * 0.92 }, gone); }
  }
}

// ================ 三、滑條：一條河道，方向一路亮過去，刀光跟在球後面 ================
const shapes = new WeakMap(); // 每一條軌道只算一次外框（一邊走到底、繞過尾巴、另一邊走回來、繞過頭）
function shapeOf(track, wide) {
  const known = shapes.get(track); if (known?.wide === wide) return known;
  const n = track.length, far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), edge = [], run = [0], { way, dirs: dir } = follow(track); let total = 0;
  const side = (i, s) => edge.push([track[i][0] - dir[i][1] * wide * s, track[i][1] + dir[i][0] * wide * s, -dir[i][0] * s, -dir[i][1] * s]);
  const cap = (i, from) => { for (let j = 1; j < 12; j++) { const g = Math.atan2(dir[i][1], dir[i][0]) + from + Math.PI * j / 12; edge.push([track[i][0] + Math.cos(g) * wide, track[i][1] + Math.sin(g) * wide, -Math.sin(g), Math.cos(g)]); } };
  for (let i = 1; i < n; i++) total += far(track[i - 1], track[i]);
  for (let i = n - 1; i >= 0; i -= 2) side(i, 1); // 軌道 49 點，外框隔一點取一點就夠順
  cap(0, Math.PI / 2);
  for (let i = 0; i < n; i += 2) side(i, -1);
  cap(n - 1, -Math.PI / 2); edge.push(edge[0]);
  for (let i = 1; i < edge.length; i++) run.push(run[i - 1] + far(edge[i - 1], edge[i]));
  const made = { wide, dir, way, total, edge, run }; shapes.set(track, made); return made;
}
// 折返：尾巴外面一支往回勾的尖端，跟著拍子跳
function hook(P, [x, y], [dx, dy], alpha, beat, near) {
  if (alpha <= 0.01) return;
  const k = P.k, R = 36 * k * beat, from = Math.atan2(dy, dx) + 1.75, span = -3.1, way = arc(x, y, R, from, span), e = from + span, h = e - Math.PI / 2;
  P.dark(x, y, R, 18, 0.7 * alpha); P.skin.hook(P, way, { alpha, long: R * 3.1 }); P.strip(18, way, { lo: -3 * k, hi: 3 * k, alpha: f => alpha * f, tint: star, power: 1 + near });
  P.skin.tip(P, x + Math.cos(e) * R + Math.cos(h) * 27 * k, y + Math.sin(e) * R + Math.sin(h) * 27 * k, h - 0.1, 0.78 * beat, { alpha, power: 1.2 + near });
}
// 要抵達的那一頭：最後一拍有圈收上來，到了一樣燒成金色
function gate(P, t, [x, y], r, dt, alpha, coming) {
  const g = { x, y, r }, heat = heatAt(dt);
  P.shine(x, y, r, 38, heat * alpha, gold); P.skin.small(P, x, y, r, { spin: t / 3000, scale: 0.84, heat, alpha }); P.line(x, y, r + 5 * P.k, 1.9, { alpha: 0.7 * alpha * (1 - heat) }); gems(P, g, { alpha, heat, lamps: dt >= 0 ? 4 : 0, scale: 0.42 });
  if (coming && dt > -500 && dt < 60) approach(P, g, 1 + 1.7 * Math.max(0, -dt) / 500, { alpha: alpha * clamp((dt + 500) / 120), size: 0.55, far: 2.7, t });
  ignite(P, g, heat * alpha, { lines: TIGHT, size: 0.7 });
}
function paintSlide(P, t, s) {
  const { track, r, reach } = s.lay, { head, run } = s.plan, back = s.lay.kind === 'back', k = P.k, S = P.skin, u = s.u ?? -1e4, end = head + run, dead = s.deadAt !== null;
  const gone = dead ? clamp((t - s.deadAt) / NOTE_MS.miss) : clamp((u - end - 160) / 220), a0 = clamp(u / 260) * (1 - gone); if (a0 <= 0) return;
  const wide = r * 1.06, C = shapeOf(track, wide), { way } = C, n = track.length, H = track[0], Z = track[n - 1];
  const p = clamp((u - head) / run), pos = back ? 1 - Math.abs(1 - 2 * p) : p, second = back && p > 0.5, open = out3(u / 420), live = u >= head && !dead, hot = heatAt(u - end), now = heatAt(u - head), shown = (f, q) => way(f * open, q);
  way(pos, at); const [bx, by, dx, dy] = at; way(open, at); const tail = [at[0], at[1]];
  P.strip(40, shown, { kind: KIND.dark, lo: -wide * 2.1, hi: wide * 2.1, alpha: 0.9 * a0 * S.veil, tint: night, back: 1 }); S.river(P, C, { shown, head: H, tail, wide, u, open, heat: hot, alpha: a0 });
  if ((live && pos > 0.004) || second) { // 走過的路＝刀光：越靠近球越亮；跟丟了就褪成月白
    const tint = s.on || hot > 0 ? gold : moon;
    const f0 = second ? pos : 0, f1 = second ? 1 : pos, path = (f, q) => way(mix(f0, f1, f), q), near = f => (second ? 1 - f : f), w = f => (4 + 7 * near(f) ** 2) * k;
    P.strip(32, path, { kind: KIND.glow, lo: -wide * 1.2, hi: wide * 1.2, alpha: f => a0 * (0.35 + 0.65 * near(f)) * clamp((second ? 1 - f : f) * 6), tint, back: 1 }); P.strip(32, path, { lo: f => -w(f), hi: w, alpha: a0, tint, power: 1.6, back: 1 });
  }
  // 方向：箭頭一路往前亮過去；出發前先有一道光跑兩遍、頭上一個尖端指著要拖的方向
  const count = Math.floor(C.total / (31 * k)), pass = (u - 160) / ((head - 200) / 2), scout = pass < 0 ? 0 : pass < 2 ? pass % 1 : 1, wave = live ? pos : scout * 1.1, turn = second ? Math.PI : 0;
  for (let i = 1; i < count; i++) {
    const f = i / count; if (f > open || (live && (second ? f > pos : f < pos))) continue;
    way(f, at); const glow = Math.exp(-(((f - wave) * C.total / (44 * k)) ** 2));
    P.spot(at[0], at[1], mix(15, 26, glow) * k, a0 * mix(0.35, 0.9, glow), star, 1); S.arrow(P, at[0], at[1], Math.atan2(at[3], at[2]) + turn, mix(1.0, 1.22, glow), { alpha: a0, power: mix(2.1, 3, glow), tint: moon, back: 1 });
  }
  if (!live && !dead && scout > 0 && scout < 1) { P.strip(14, (f, q) => way(scout - 0.30 * (1 - f), q), { lo: f => -13 * f * k, hi: f => 13 * f * k, alpha: f => a0 * f * f, tint: star, power: 1.6, back: 1 }); way(scout, at); P.glint(at[0], at[1], 24 * k, a0); }
  // 頭尾：和連點同一種小圓
  gate(P, t, Z, r * 0.96, u - (back ? head + run / 2 : end), a0 * open ** 4, live && !second); if (back && !second) hook(P, Z, C.dir[n - 1], a0 * open ** 4, 1 + 0.14 * Math.exp(-wrap(u, 500) / 110), clamp((u - head) / (run / 2)));
  if (u < head) {
    const [hx, hy] = C.dir[0], push = r + (30 + 9 * Math.exp(-wrap(u, 500) / 120)) * k; coin(P, t, { x: H[0], y: H[1], r }, { state: 2, dt: u - head, alpha: a0, far: 3.2 });
    S.tip(P, H[0] + hx * push, H[1] + hy * push, Math.atan2(hy, hx), 0.82, { alpha: a0 * open, power: 2.4, tint: moon });
  } else if (second) gate(P, t, H, r * 0.96, u - end, a0, true);
  else if (now > 0) { P.shine(H[0], H[1], r, 34, now * a0, gold); ignite(P, { x: H[0], y: H[1], r }, now * a0, { lines: TIGHT, size: 0.62 }); } // 該出發了：有沒有按都亮
  if (dead) { crumble(P, { x: bx, y: by, r: r * 1.6 }, gone); return; }
  if (u < head - 60) return;
  // 球在手指下面，所以外圈比手指大；跟到＝張開、燒金，沒跟到＝縮起來變冷
  const on = s.on, R = on ? mix(r * 1.05, Math.min(reach, 48 * k), out3((u - head) / 200)) : r * 1.35, Q = R * (1 + 0.05 * Math.exp(-wrap(u - head, 500) / 90)), face = Math.atan2(dy, dx) + turn, heat = on ? 1 : now;
  P.dark(bx, by, Q, 18, 0.75 * a0); P.spot(bx, by, Q * 1.5, (on ? 0.6 : 0.25) * a0, on ? gold : moon); S.thin(P, bx, by, Q, { spin: t / 900, scale: 1.15, heat, alpha: a0 * (on ? 1 : 0.8) });
  P.line(bx, by, Q + 8 * k, 1.8, { alpha: 0.4 * a0 }); P.line(bx, by, Q + 8 * k, 5, { from: TOP, span: Math.max(0.01, TAU * clamp(s.held / run)), alpha: a0, tint: star, power: 1.6 }); // 藍弧＝跟到幾成
  S.tip(P, bx + Math.cos(face) * (Q + 20 * k), by + Math.sin(face) * (Q + 20 * k), face, 0.60, { heat, alpha: a0, power: 1.6 }); // 圈上的尖端＝接下來往哪走
  S.face(P, bx, by, 15 * k, { alpha: a0, heat }); S.thin(P, bx, by, 15 * k, { spin: -t / 700, scale: 0.8, heat, alpha: a0 }); P.spot(bx, by, 22 * k, a0, white); P.glint(bx, by, 34 * k, a0 * (on ? 1 : 0.4), t / 1400);
}

// ================ 四、轉盤：越轉越亮，三道門檻 ================
// spin { speed 每秒幾圈（平滑過）, angle 盤面轉到哪（弧度）, goals 不錯、漂亮、神準各要幾圈 }
function paintSpin(P, t, s, { speed = 0, angle = 0, goals = [1, 1.6, 2.2] }) {
  const { c: [x, y], R } = s.lay, ms = s.plan.ms, u = s.u, k = P.k, S = P.skin, idle = u === null, dead = s.deadAt !== null, gone = dead ? clamp((t - s.deadAt) / NOTE_MS.miss) : 0, a0 = (idle && !s.open ? 0.45 : 1) * (1 - gone * 0.65);
  const full = goals[2], p = clamp(s.turns / full), fast = clamp(speed / 1.6), power = clamp(0.3 + 0.7 * Math.max(p, fast)), dt = idle ? -1e4 : u - ms, heat = heatAt(dt), won = p >= 1, tone = won ? gold : star;
  P.shade(x, y, R * 1.45, 0.75 * a0 * S.veil, 0.95); S.whirl(P, x, y, R, { angle, power, p, fast, won, alpha: a0 });
  P.dark(x, y, R, 36, 0.8 * a0, 0.4); P.shine(x, y, R, 60, heat, gold, 0.4); S.big(P, x, y, R, { spin: angle, whole: true, heat, alpha: a0, power: 0.6 + 1.2 * power, back: 0.4 });
  for (const d of S.edges) P.line(x, y, R + d * k, 2.4, { alpha: 0.9 * a0 * (1 - heat), power: 1.2, back: 0.4 });
  // 外圈的槽：轉到哪亮到哪；三顆寶石＝不錯、漂亮、神準；下面的刻痕＝轉滿幾圈
  const G = R + 20 * k, e = TOP + TAU * p; P.dark(x, y, G, 13, 0.85 * a0); P.line(x, y, G, 1.8, { alpha: 0.45 * a0 });
  if (p > 0) { P.shine(x, y, G, 20, 0.5 * a0 * p, tone); P.line(x, y, G, 6.5, { from: TOP, span: TAU * p, alpha: a0, tint: tone, power: 1.6 }); if (!won) P.glint(x + Math.cos(e) * G, y + Math.sin(e) * G, 18 * k, a0); }
  goals.forEach((g, i) => { const a = TOP + TAU * g / full, on = s.turns >= g, gx = x + Math.cos(a) * G, gy = y + Math.sin(a) * G; P.part(RECT.gem, gx, gy, 0.72 + i * 0.14, a, { heat: on ? 1 : 0, alpha: a0, power: on ? 1.6 : 0.15 }); if (on) P.glint(gx, gy, 26 * k, a0); });
  for (let i = 0; i < 2; i++) { const on = s.turns >= i + 1, nx = x + (i - 0.5) * 13 * k, ny = Math.min(y + R + 46 * k, P.view.h - 16 * k); P.shade(nx, ny, 20 * k, 0.6 * a0); if (on) P.spot(nx, ny, 20 * k, 0.8 * a0, gold); S.mark(P, nx, ny, 0.86, { heat: on ? 1 : 0, alpha: a0, power: on ? 1.5 : 0.35 }); }
  if (idle && s.open) for (let i = 0; i < 2; i++) { // 還沒按：兩道帶箭頭的光繞著跑＝繞圈
    const a = t / 620 + i * Math.PI, h = a + Math.PI / 2, ax = x + Math.cos(a) * R, ay = y + Math.sin(a) * R, w = f => (2 + 13 * f * f) * k;
    P.strip(18, arc(x, y, R, a - 1.7, 1.7), { lo: f => -w(f), hi: w, alpha: f => f * f, tint: moon, power: 1.5 }); S.arrow(P, ax + Math.cos(h) * 5 * k, ay + Math.sin(h) * 5 * k, h, 1.5, { power: 2.4, tint: moon }); P.glint(ax, ay, 26 * k, 0.9);
  }
  if (!idle && !dead) { // 最外面一圈收上來＝時間
    const Q = (R + 31 * k) * (1 + 0.62 * Math.max(0, -dt) / ms); P.line(x, y, Q, 3, { alpha: (dt > 0 ? clamp(1 - dt / 160) : 1) * 0.85 });
    if (dt < 0) for (let i = 0; i < 4; i++) { const [cx, cy, a] = corner(i, Q + 9 * k); S.arrow(P, x + cx, y + cy, a + Math.PI, 0.55, { alpha: 0.9, power: 1.4 }); }
  }
  if (s.finger && !dead) {
    const f = Math.atan2(s.finger[1] - y, s.finger[0] - x), dir = s.sum < 0 ? -1 : 1, long = mix(0.4, 1.9, fast), hx = x + Math.cos(f) * R, hy = y + Math.sin(f) * R, w = q => (2 + 13 * q * q) * k;
    P.strip(22, arc(x, y, R, f - dir * long, dir * long), { lo: q => -w(q), hi: w, alpha: q => q * q * mix(0.65, 1, fast), tint: tone, power: 1.6 }); P.spot(hx, hy, 34 * k, 1, tone); P.glint(hx, hy, (28 + 18 * fast) * k, 1, f);
    for (let i = 0; i < Math.round((P.eco ? 0 : 14) * fast); i++) { const z = rand(i + 3), q = wrap(t / (260 + 200 * z) + rand(i + 40), 1), a = f - dir * (0.25 + 0.5 * z + 0.4 * q), b = a + dir * 0.08, d = R + (4 + 52 * q) * k; P.trace(x + Math.cos(a) * (d - 10 * k), y + Math.sin(a) * (d - 10 * k), x + Math.cos(b) * d, y + Math.sin(b) * d, 2.6, { alpha: (1 - q) * fast, tint: won ? gold : white }); } // 轉得快：火星往外甩
  }
  ignite(P, { x, y, r: R }, heat, { back: 0.3 }); if (dead) crumble(P, { x, y, r: R + 6 * k }, gone);
}

// ================ 五、蓄力放手：力量聚在手指下，圈從主角身上往外長 ================
const lampsAt = p => Math.min(4, Math.floor(p * 3 + 0.02) + 1);
// 手指底下：一圈（比手指大）＋填滿的弧＋被吸進來的光。p 0～1；idle 還沒按＝一圈圈往裡收（按這裡）
function pad(P, t, x, y, p, { alpha = 1, heat = 0, idle = false }) {
  const k = P.k, R = (44 + 5 * p) * k, tone = heat > 0.3 ? gold : star;
  P.shade(x, y, R * 1.6, 0.85 * alpha * P.skin.veil); P.skin.face(P, x, y, R * 0.95, { alpha: 0.85 * alpha, heat }); P.spot(x, y, R * mix(0.7, 1.5, p), alpha * mix(0.3, 1, p), tone); P.shine(x, y, R, 40, heat * alpha, gold);
  P.skin.small(P, x, y, R, { spin: t / mix(2600, 700, p), alpha, heat }); P.dark(x, y, R + 11 * k, 9, 0.7 * alpha); P.line(x, y, R + 11 * k, 1.8, { alpha: 0.5 * alpha });
  if (!idle) P.line(x, y, R + 11 * k, 6.5, { from: TOP, span: TAU * clamp(p), alpha, tint: tone, power: 1.6 });
  gems(P, { x, y, r: R }, { alpha, heat, lamps: idle ? 0 : lampsAt(p), scale: 0.52 });
  if (idle) for (const d of [0, 0.5]) { const q = wrap(t / 1300 + d, 1); P.line(x, y, R * mix(1.75, 0.35, q), 3.4, { alpha: alpha * bump(q), tint: moon, power: 1.3 }); }
  else for (let i = 0; i < Math.round((8 + 14 * p) * (P.eco ? 0.5 : 1)); i++) {
    const q = wrap(t / mix(900, 420, p) + rand(i + 17), 1), a = rand(i + 5) * TAU + q * 0.9, d = R * mix(2.1, 0.5, in2(q)), e = d + (15 * (1 - q) + 4) * k;
    P.trace(x + Math.cos(a - 0.1) * e, y + Math.sin(a - 0.1) * e, x + Math.cos(a) * d, y + Math.sin(a) * d, 3, { alpha: alpha * bump(q) * mix(0.6, 1, p), tint: heat > 0.3 ? gold : moon });
  }
  P.spot(x, y, mix(14, 26, p) * k, alpha, white); if (!idle) P.glint(x, y, mix(16, 56, p) * k, alpha * mix(0.4, 1, p), t / 1800);
  ignite(P, { x, y, r: R }, heat, { lines: TIGHT, size: 0.85 });
}
function paintHold(P, t, s, press) {
  const { c: [x, y], goal } = s.lay, ms = s.plan.ms, u = s.u, k = P.k, S = P.skin, idle = u === null, dead = s.deadAt !== null, gone = dead ? clamp((t - s.deadAt) / NOTE_MS.miss) : 0, a0 = (idle && !s.open ? 0.45 : 1) * (1 - gone * 0.6);
  const p = idle ? 0 : clamp(u / ms), dt = idle ? -1e4 : u - ms, late = dt > 160 ? 1 - clamp((dt - 160) / 400) * 0.6 : 1, heat = heatAt(dt), r = goal * (dt > 0 ? 1 + 0.7 * dt / ms : 0.3 + 0.7 * p), tint = heat > 0.3 ? gold : star; // 圈從三成大開始長：一按下就看得到
  if (s.finger && !dead) { // 等一下的刀路：從手指穿過主角
    const [fx, fy] = s.finger, l = Math.hypot(x - fx, y - fy) || 1, dx = (x - fx) / l, dy = (y - fy) / l, e1 = l + goal * 2.1, w = f => (2 + 6 * p * (1 - f)) * k, way = (f, q) => { const d = mix(50 * k, e1, f); q[0] = fx + dx * d; q[1] = fy + dy * d; q[2] = dx; q[3] = dy; };
    P.strip(16, way, { kind: KIND.dark, lo: -14 * k, hi: 14 * k, alpha: f => 0.6 * late * (1 - f), tint: night, back: 0.9 }); P.strip(16, way, { lo: f => -w(f), hi: w, alpha: f => late * (0.35 + 0.65 * p) * (1 - f) ** 0.6, tint, power: 1.4, back: 0.9 });
    for (let i = 0; i < 6; i++) { const q = wrap(t / 700 + i / 6, 1); way(q, at); S.arrow(P, at[0], at[1], Math.atan2(dy, dx), 0.6, { heat, alpha: late * bump(q) * (0.4 + 0.6 * p), power: 1.6, back: 0.9 }); }
  }
  const grow = mix(0.45, 1, p), out = !idle && !dead && r > 6;
  if (out) { // 往外長的圈：從裡面頂到環上
    P.shine(x, y, r, 30, 0.55 * late * (1 - heat), star, 0.9); S.growing(P, x, y, r, { grow, heat, alpha: late, back: 0.95 });
    P.line(x, y, r, 4.4, { alpha: clamp(u / 120) * late, tint: heat > 0.5 ? gold : moon, power: 1.3, back: 0.9 });
  }
  if (!idle && !dead && heat < 0.5) { // 目標先亮出輪廓：一圈亮線、四個尖端會頂到的位置、從圈到環的四道淡線
    const cue = (0.35 + 0.65 * (1 - clamp(u / 420))) * late; P.shine(x, y, goal, 46, 0.75 * cue, star, 0.8);
    for (let i = 0; i < 4; i++) { const [gx, gy, a] = corner(i, 1); P.trace(x + gx * r, y + gy * r, x + gx * (goal - 11 * k), y + gy * (goal - 11 * k), 2.6, { alpha: 0.8 * cue, tint: moon, back: 0.9 }); S.tip(P, x + gx * goal, y + gy * goal, a, 0.92, { alpha: 0.42 * cue, power: 1.6, back: 0.9 }); }
  }
  target(P, { x, y, r: goal }, { alpha: a0 * (idle ? 0.86 : 1), heat, lamps: idle || dead ? 0 : lampsAt(p), beat: idle ? 0 : Math.exp(-wrap(p * 3, 1) * 7), flash: clamp(1 - Math.abs(dt - 20) / 40) });
  if (idle) { if (s.open && press) pad(P, t, press.x, press.y, 0, { idle: true, alpha: a0 }); return; }
  if (dead) { crumble(P, { x, y, r: clamp(r, goal * 0.3, goal * 1.6) }, gone); return; }
  if (out && r > 24 * k) for (let i = 0; i < 4; i++) { const [gx, gy, a] = corner(i, r); S.tip(P, x + gx, y + gy, a, grow * 0.92, { heat, alpha: late * clamp((r - 24 * k) / (18 * k)), power: 1 + p, back: 0.95 }); }
  if (s.finger) pad(P, t, s.finger[0], s.finger[1], p, { alpha: late, heat });
}

// ================ 示範：引路的光（不是手指圖示，三種外觀一樣）================
// x、y、down；trail 最近走過的點 [[x, y]…]（舊 → 新）；since 按下或放開多久了
function paintGuide(P, t, { x, y, down, trail = [], since = 1e3 }) {
  const n = trail.length - 1, k = P.k, e = out3(since / 260), tint = down ? gold : moon, w = f => (1 + 11 * f * f) * k;
  if (n > 1) P.strip(n, (f, q) => { const i = Math.round(f * n), a = trail[Math.max(0, i - 1)], b = trail[Math.min(n, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; q[0] = trail[i][0]; q[1] = trail[i][1]; q[2] = (b[0] - a[0]) / l; q[3] = (b[1] - a[1]) / l; }, { lo: f => -w(f), hi: w, alpha: f => f * f * (down ? 1 : 0.55), tint, power: 1.5 });
  P.shade(x, y, 50 * k, 0.6); P.spot(x, y, (down ? 40 : 28) * k, down ? 1 : 0.8, tint); P.line(x, y, (down ? mix(44, 27, e) : mix(27, 38, e)) * k, down ? 5 : 3, { alpha: down ? 1 : 0.75, tint: down ? white : moon });
  if (since < 320) P.line(x, y, mix(27, 66, e) * k, 3.4, { alpha: 1 - e, tint: white });
  P.spot(x, y, 12 * k, 1, white); P.glint(x, y, (down ? 34 : 22) * k, down ? 1 : 0.6, t / 1500);
}

// ================ 命中之後（連點、滑條、轉盤、蓄力）：環碎開、碎片收進刀路 ================
// 刀本身是斷界本體畫的（odin-strike.mjs ribbon），出招第一格就亮。本體只劈得了一條；折返的第二刀（lay.cross）、轉盤的整圈也交給同一支 ribbon ＝ 同一格落下、同一種亮度，看起來就是一次出招。
// 轉盤：本體走的是主角腳下那段弧（line），這裡給出其餘的一段，從兩個接點往上合成一整圈（接點收尖，疊在本體的刀上不會變兩倍亮）。width 刀多寬、reach 0～1 衝出去幾成（＝strikeFrame 的 reach）→ 兩條 [[x, y, 寬]…]
export function loopCut({ c: [x, y], R }, line, width, reach = 1) {
  const angle = ([p, q]) => Math.atan2(q - y, p - x), a = angle(line[line.length - 1]), sign = wrap(angle(line[1]) - angle(line[0]), TAU) < Math.PI ? 1 : -1, all = sign * wrap(sign * (angle(line[0]) - a), TAU);
  return [[a, all / 2], [a + all, -all / 2]].map(([from, span]) => Array.from({ length: 41 }, (_, i) => { const g = from + span * reach * i / 40; return [x + Math.cos(g) * R, y + Math.sin(g) * R, width * Math.min(1, i / 6) ** 0.6]; }));
}
// ms 命中後幾毫秒、grade、lay、line 刀路 [[x, y]…]、hoop 環形刀 [x, y, r]（兩個擇一）
function paintHit(P, view, { ms, grade, lay, line = null, hoop = null }) {
  if (grade === 'miss' || ms > NOTE_MS.stop + NOTE_MS.quick.burst + NOTE_MS.quick.settle) return;
  const strong = grade === 'perfect' ? 1 : grade === 'great' ? 0.72 : 0.5, tint = grade === 'perfect' ? gold : grade === 'great' ? silver : jade, tail = lay.track && (lay.kind === 'back' ? lay.track[0] : lay.track[lay.track.length - 1]), [x, y] = lay.spots?.[2] ?? tail ?? lay.c, r = lay.R ?? lay.goal ?? lay.r;
  const ways = hoop ? [] : [line, lay.cross].map(list => list?.filter(p => p[0] > -60 && p[0] < view.w + 60 && p[1] > -60 && p[1] < view.h + 60)).filter(list => list?.length > 1).map(list => follow(list, 2).way);
  const into = hoop ? z => [hoop[0] + Math.cos(z * TAU) * hoop[2], hoop[1] + Math.sin(z * TAU) * hoop[2]] : ways.length ? z => { const q = z * ways.length, i = Math.min(ways.length - 1, Math.floor(q)); ways[i](q - i, at); return [at[0], at[1]]; } : null;
  burst(P, { x, y, r }, ms, { into, count: Math.round(24 * strong * clamp(r / (52 * P.k), 0.6, 1)), tint, strong, big: r > 50 * P.k, quick: true });
}

// ================ 入口 ================
// look 哪一種外觀（LOOKS）、view { w, h } 畫面 css px、t 現在（毫秒，和 deadAt 同一個時鐘）、eco 省電（火星、光柱、碎片減半，其他一樣）、over 近鏡頭主角把環擋住幾成（goalAt）。以下可以同時給、都可以不給：
//   ring { q, x, y, kind, into }｜act 手勢的 scene()（＋ spin { speed, angle }、press { x, y } 蓄力建議按哪）｜hit { ms, grade, lay, line, hoop }｜guide { x, y, down, trail, since }
// 頂點寫進 data（Float32Array(NOTE_CAP × NOTE_FLOATS)），回傳有幾個
export function noteMesh(data, { look = 'forge', view, t = 0, eco = false, over = 0, ring = null, act = null, spin = null, press = null, hit = null, guide = null }) {
  const P = pen(data, clamp(Math.min(view.w, view.h) / 393, 0.86, 1.5), eco, 1 - clamp(over)); P.skin = NOTE_SKINS[look] ?? forge; P.view = view; if (ring?.q) paintRing(P, t, ring);
  if (act?.lay && act.live !== false) {
    const { kind } = act.lay;
    if (kind === 'tap') paintTap(P, t, act); else if (kind === 'spin') paintSpin(P, t, act, spin ?? {}); else if (kind === 'hold') paintHold(P, t, act, press); else paintSlide(P, t, act);
  }
  if (hit) paintHit(P, view, hit);
  if (guide) paintGuide(P, t, guide);
  return P.count();
}
