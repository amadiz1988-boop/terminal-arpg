// G8L-211 奧丁之擊（特效＋手勢原型；規格 g211-odin-strike prompt.txt R1～R5，外觀以 ref/第五版-四格.png 為準）。
// 分鏡：劃（光刃跟手指）→ 靜（整個畫面連介面失色成負片，一條白線貫穿畫面）→ 斷（刀弧撕開，後面是星雲）→ 碎（順刀勢的長楔形往鏡頭飛）→ 合（倒吸回來）
//   → 傷害數字從起筆那頭滾到另一頭 → 癒合（金色斷痕，盧恩一個個亮起、剝落飄散）。
// 省的關鍵＝定格：放手那一幀照常畫完，把畫面複製進「後製這一幀剛用完的那張緩衝」，靜～合之間不再畫場景、只切那張圖（場景成本 0、不新增全畫面緩衝）；介面在那一刻畫進同一張
//   貼圖，DOM 先隱藏（visibility），合上時還原＝整個手機畫面是同一片玻璃。主角不進那張圖，另外畫一小張疊在最前面看得清楚（只有砸字到劈開那段和畫面同一層）。
// 原廠對照：掛在 Legacy 後製的頭尾（Renderer/Effects/PostProcess.js prepare／render），畫完整個畫面才動刀＝連玻璃上的水滴、傷害數字一起切；主角單獨畫用 Legacy 自己的
//   Entity.render（EntityManager.js:447-462 同一組呼叫）；傷害數字在 odin-strike-numbers.mjs（資料由 onHit 給），音效由掛上的人放（sound、onNumber）。原廠沒有「切開畫面與介面」，這一段自製。
// 沒蓄力也沒觸發時：每幀只多兩個空判斷；星雲（一次一張）、盧恩、字圖、幾何蓄到七成才載，每幀只備一件（odin-strike-prep.mjs），演完 idleMs 就全放掉。
import * as GLSL from './odin-strike-glsl.mjs';
import { INK, UNIT, WORD, wordPose, wordShake } from './odin-strike-words.mjs';
import { ELBOW, TABLE, blur, elbow, layPath, lineTable, onPath, pathFrame, pathLength, resample, shapePath } from './odin-strike-path.mjs';
import { createPrep, strips } from './odin-strike-prep.mjs';
import { GRADES, RHYTHM, STEP, TIPS, aimStroke, createHeart, createHint, createPop, createPress, drawStyle, goalAt, tapGap, tipTop } from './odin-strike-ready.mjs';
import { createGesture, drawGesture, pressAt, shownStore } from './odin-strike-gesture.mjs';
import { drawLook, loopCut, wordSet } from './odin-strike-notes.mjs';
import { createNotePaint } from './odin-strike-notes-paint.mjs';
import { AURA_GLSL, createAura } from './odin-strike-aura.mjs';
import { BLOOM, DIGIT_SHEET, TOTAL, bloomAt, bloomPuffs, landAt, totalMid, totalPose, totalShake, totalText } from './odin-strike-total.mjs';
import { SKIP, createEnding, createSkip } from './odin-skip.mjs';
import { QUAKES, quakeAt } from './odin-strike-quake.mjs';
import { FINGER, FINGER_FS, createFinger, fits } from './odin-finger-strike.mjs';
import { nebulaBag } from './odin-strike-nebulae.mjs';
import { ATLAS, NUM, badDamage, loadNumbers, numberQuads, planNumbers } from './odin-strike-numbers.mjs';

// ★秒數全部在這張表（ms）：still 靜、word 招式名稱六個字砸下、hold 全部凍住（最後 WORD.invert 毫秒黑白反轉）、cut 斷、shatter 碎（後面約四成是懸浮）、join 倒吸、roll 合上＋傷害數字、heal 癒合。靜～倒吸之間世界定格，合上（sealAt）才恢復。
// sum 中文總傷害（R30；沒有總傷害就跳過這一拍）。std 標準約 12.4 秒、slow 更慢約 15 秒、short 短版約 6 秒（不演名稱；只給試玩頁用，正式出招每一刀都是 std：使用者 12/23）。撞擊類的瞬間（線衝出 60、字與字 170／85、錯開 120、掠過鏡頭 280）都是固定毫秒。
export const TEMPO = Object.freeze({
  std: Object.freeze({ still: 400, word: 1350, hold: 670, cut: 1400, shatter: 2400, join: 700, roll: 1600, sum: 2000, heal: 1900 }),
  slow: Object.freeze({ still: 500, word: 1500, hold: 800, cut: 1750, shatter: 3000, join: 800, roll: 1900, sum: 2300, heal: 2450 }),
  short: Object.freeze({ still: 350, word: 0, hold: 0, cut: 600, shatter: 850, join: 350, roll: 1000, sum: 1950, heal: 850 }),
});
// 換不了定格（場景的回呼被別人換走）：不定格、不位移，只有金色斷痕、數字、總傷害。合上的時刻和 T 一樣（伺服器照那一刻扣血）
export const calmed = T => ({ still: sealAt(T) - 3, word: 0, hold: 0, cut: 1, shatter: 1, join: 1, roll: 850, sum: 1000, heal: 1 });
// 字圖還沒載到：照沒有名稱的演，不等。省下的時間分給斷和碎，合上的時刻不變
export const wordless = T => { if (!T.word) return T; const spare = T.word + T.hold - T.still; return { ...T, still: T.still * 2, word: 0, hold: 0, cut: T.cut + Math.round(spare * 0.25), shatter: T.shatter + spare - Math.round(spare * 0.25) }; };
export const cutAt = T => T.still + T.word + T.hold, sealAt = T => cutAt(T) + T.cut + T.shatter + T.join, sumAt = T => sealAt(T) + T.roll, runesAt = T => sumAt(T) + T.sum, totalOf = T => runesAt(T) + T.heal;
export const OWN_PX = 1.4e6; // 沒有後製緩衝可借時，自己那張定格畫面最多幾個像素（5.6 MB）
export const RUSH = Object.freeze({ at: 0.40, gap: 0.075, ms: 440 }); // 碎的第二波：大塊在這一拍的幾成時鬆脫、一塊隔多久、幾毫秒衝過鏡頭
export const STRIKE = Object.freeze({
  stunMs: 100, // 合上後怪先僵直再跳數字
  idleMs: 3000, preload: 0.7, // 演完多久把貼圖、頂點、音效全放掉（結束 5 秒後要回到 +2 MB 內）；神力幾成開始載
  soundMs: 5000, // 音檔也備好才算可以出招；網路太慢最多等這麼久（之後才到的，那一拍還沒過就補響）。招式名稱的字圖同樣要等：從神力滿了起算
  easeMs: 60000, // 分級降過之後至少隔這麼久才回來（同畫質平衡器試升的間隔：慢的手機不會每一刀都從最重的開始）
  holdMs: 90000, // 手指停在畫面上完全不動這麼久＝當作已經放開（漏掉放手事件時的保底：不會一直停在負片裡）
  startPx: 8, minPx: 70, // 手勢（R28-B、R29）：移動超過幾 px 才算開始劃（以下＝點一下）；放手時總長不到幾 px＝不施展、不耗神力。沒有速度門檻、沒有時間上限
  crowd: Object.freeze({ show: 12, hide: 8, least: 1, showMs: 0, hideMs: 1500, everyMs: 250 }), // ★ 怪要夠多才值得出招（R32）：畫面上可打的一般怪 ≥show 隻持續 showMs 才能出招（0＝一夠就行，R47-4）；<hide 隻持續 hideMs 才收掉（兩個門檻隔開，不會忽開忽關）；多久數一次；least：真的斬出去只要還有這麼多隻（使用者 12/24：跳了神準動畫卻不見——弱怪在手勢途中死到剩不到 8 隻。伺服器 odin_strike_min_targets 要一致）
  focal: 937, slowMs: 33, // 透視焦距（css px，畫面短邊 430 時）；連續這麼慢就降一級
});
// 碎片：板塊大小倍率（越大塊數越少）、晶屑、光線各幾個。使用者選定大塊的那版（R25）；刀口與主角周圍要乾淨
export const PIECES = Object.freeze({ area: 1.9, chips: 40, streaks: 16 });
// 等級：0 標準、1 省電（也是自動降的第一級：碎片減半）、2 視差減層。靜、斷、合三拍永遠在。
export const TIERS = Object.freeze([{ chips: 1, area: 1, layers: 3, soft: 1 }, { chips: 0.5, area: 1.7, layers: 3, soft: 0 }, { chips: 0.3, area: 2.4, layers: 1, soft: 0 }]);
export const RUNE_GLYPHS = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ', RUNE_FONT = '"Segoe UI Historic","Noto Sans Runic",serif'; // odin-eye.js RUNES、RF 同一套

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;
// 可重現的亂數（同一個種子＝同一刀的裂口、碎片、取景、星塵）
export function rng(seed) { let a = seed >>> 0; const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return Object.assign(f, { in: (lo, hi) => lo + (hi - lo) * f(), sign: () => (f() < 0.5 ? -1 : 1), normal: () => Math.sqrt(-2 * Math.log(1 - f())) * Math.cos(TAU * f()), pick: list => list[Math.floor(f() * list.length)] }); }

// ---- 刀線 ----
// 手指的點 → 貫穿整個畫面的刀線（不論劃多短）。方向＝主軸（最小平方），正負號＝起筆往收筆；360 度不吸附。{ a 起筆那頭的畫面邊, b 另一頭, t, n, len, arc 刀弧（px）, power 0～1, speed }
export function fitSlash(points, W, H, rnd = rng(1)) {
  const n = points.length, first = points[0], last = points[n - 1]; let cx = 0, cy = 0, xx = 0, xy = 0, yy = 0, path = 0;
  for (const p of points) { cx += p.x / n; cy += p.y / n; }
  points.forEach((p, i) => { const dx = p.x - cx, dy = p.y - cy; xx += dx * dx; xy += dx * dy; yy += dy * dy; if (i) path += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y); });
  let ang = 0.5 * Math.atan2(2 * xy, xx - yy); if (xx + yy < 1e-6) ang = 0;
  let t = [Math.cos(ang), Math.sin(ang)]; if ((last.x - first.x) * t[0] + (last.y - first.y) * t[1] < 0) t = [-t[0], -t[1]];
  const nn = [-t[1], t[0]], S = Math.min(W, H) / 430, chord = (x, y) => { // 過 (x, y) 沿 t 的直線與畫面邊的兩個交點
    let lo = -Infinity, hi = Infinity; for (const [p, d, m] of [[x, t[0], W], [y, t[1], H]]) { if (Math.abs(d) < 1e-9) continue; const q = [(0 - p) / d, (m - p) / d].sort((a, b) => a - b); lo = Math.max(lo, q[0]); hi = Math.min(hi, q[1]); } return [lo, hi]; };
  // 刀弧：手指真的有弧就照它的彎向與彎度，否則隨機一邊、固定微彎
  const du = p => (p.x - first.x) * t[0] + (p.y - first.y) * t[1], dv = p => (p.x - first.x) * nn[0] + (p.y - first.y) * nn[1], end = Math.max(1, du(last)); let bow = 0;
  for (const p of points) { const v = dv(p) - dv(last) * du(p) / end; if (Math.abs(v) > Math.abs(bow)) bow = v; }
  let px = cx, py = cy, [lo, hi] = chord(px, py); const min = 0.62 * Math.min(W, H);
  const cramped = () => { const m = (lo + hi) / 2; return elbow(px + t[0] * m, py + t[1] * m, nn, W, H) < ELBOW * Math.min(W, H); };
  for (let i = 0; i < 40 && (hi - lo < min || cramped()); i++) { px += (W / 2 - px) * 0.08; py += (H / 2 - py) * 0.08; [lo, hi] = chord(px, py); } // 只削到角落、貼著邊：往中間挪到夠長、兩側都有地方
  const len = hi - lo, curved = Math.abs(bow) > 0.03 * end, arc = clamp(curved ? Math.abs(bow) * 1.4 : 0.041 * len, 0.028 * len, 0.06 * len) * (curved ? Math.sign(bow) : rnd.sign());
  const mid = -lo / len, lift = arc * (1 - ((mid - 0.5) / 0.95) ** 2), a = [px + lo * t[0] - nn[0] * lift, py + lo * t[1] - nn[1] * lift]; // 弧線正好經過手指那一段
  const ms = Math.max(1, last.t - first.t), speed = path / ms;
  return { a, b: [a[0] + t[0] * len, a[1] + t[1] * len], t, n: nn, len, arc, speed, power: smooth(0.9, 3.6, speed), W, H, S, bend: 0, path: null };
}
// 玩家的一筆 → 刀線：彎的照手指走過的路（L.path），夠直的（或塗抹到救不回來的）走上面的直刀。彎線時 t／n 是整刀的走向，局部的看 frameAt
export function strikeLine(points, W, H, rnd = rng(1)) {
  const L = fitSlash(points, W, H, rnd), shape = shapePath(points, L.S), P = shape && layPath(shape, W, H, L.S); L.drawn = [points[0], points.at(-1)].map(p => clamp(onLine(L, p.x, p.y).u, 0, 1)); if (!P) return L;
  const a = pathFrame(P, 0), b = pathFrame(P, 1), l = Math.hypot(b.x - a.x, b.y - a.y) || 1, t = [(b.x - a.x) / l, (b.y - a.y) / l]; let bend = 0; for (let u = 0; u <= 1; u += 0.05) { const q = pathFrame(P, u).t; bend = Math.max(bend, 1 - (q[0] * t[0] + q[1] * t[1])); }
  return { ...L, a: [a.x, a.y], b: [b.x, b.y], t, n: [-t[1], t[0]], len: P.len, arc: 0, drawn: P.drawn.map(u => clamp(u, -0.3, 1.3)), bend: clamp(bend), path: P };
}
export const frameAt = (L, u) => (L.path ? pathFrame(L.path, u) : L); // 那裡的 { t, n }
export const arcAt = (L, u) => L.arc * (1 - ((u - 0.5) / 0.95) ** 2);
export const lensAt = u => Math.max(0, Math.sin(Math.PI * clamp((u + 0.12) / 1.24))) ** 1.25;
export const onLine = (L, x, y) => { if (L.path) return onPath(L.path, x, y); const rx = x - L.a[0], ry = y - L.a[1], u = (rx * L.t[0] + ry * L.t[1]) / L.len; return { u, d: rx * L.n[0] + ry * L.n[1] - arcAt(L, u), n: L.n }; };
export const linePoint = (L, u, d = 0) => { if (L.path) { const f = pathFrame(L.path, u); return [f.x + f.n[0] * d, f.y + f.n[1] * d]; } const k = arcAt(L, u) + d; return [L.a[0] + L.t[0] * L.len * u + L.n[0] * k, L.a[1] + L.t[1] * L.len * u + L.n[1] * k]; };

// 斷口的鋒芒（v5.py tear）：順刀向的不對稱鋸齒，慢慢長出去、突然收回；四種大小混著，大小懸殊。u −0.3～1.3，值 0～1（1＝TEAR_MAX 倍的基準高）
const TEAR_MAX = 2.46;
export function tearRow(rnd, size = 1024) {
  const xs = [-0.4], ys = [0], out = new Uint8Array(size);
  while (xs.at(-1) < 1.4) { const r = rnd(), w = (r < 0.34 ? 0.008 : r < 0.68 ? 0.018 : r < 0.90 ? 0.04 : 0.085) * rnd.in(0.6, 1.3), a = (w / 0.04) ** 0.75 * rnd.in(0.25, 1.15), x = xs.at(-1); xs.push(x + w * 0.86, x + w); ys.push(a, rnd.in(0, 0.16) * a); }
  for (let i = 0, k = 0; i < size; i++) { const u = -0.3 + 1.6 * (i + 0.5) / size; while (xs[k + 1] < u) k++; out[i] = 255 * clamp(mix(ys[k], ys[k + 1], (u - xs[k]) / (xs[k + 1] - xs[k])) / TEAR_MAX); }
  return out;
}

// ---- 碎片 ----
export function clipPoly(poly, p, n) { const out = [], s = poly.map(q => (q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1]); poly.forEach((q, i) => { const j = (i + 1) % poly.length, r = poly[j]; if (s[i] >= 0) out.push(q); if (s[i] * s[j] < 0) { const k = s[i] / (s[i] - s[j]); out.push([q[0] + (r[0] - q[0]) * k, q[1] + (r[1] - q[1]) * k]); } }); return out; }
export const areaOf = poly => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
const mean = poly => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
// 兩截各自一直切：刀痕多半順著刀向（±0.3 弧度）、少數橫切；越靠近刀口切得越細，遠處是大片（v5.py split）
export function shardPolys(L, rnd, area = 1) {
  const m = 40, box = [[-m, -m], [L.W + m, -m], [L.W + m, L.H + m], [-m, L.H + m]], out = [], S2 = L.S * L.S;
  const split = (poly, depth) => {
    const c = mean(poly), { u, d } = onLine(L, ...c); if (depth > 8 || areaOf(poly) < (1577 * S2 + d * d * 0.62) * area) { out.push(poly); return; }
    const t = frameAt(L, u).t, ang = Math.atan2(t[1], t[0]) + (rnd() < 0.62 ? rnd.normal() * 0.27 : rnd.sign() * rnd.in(0.6, 1.3)), w = poly.map(() => rnd() + 0.25), sum = w.reduce((a, b) => a + b), p = [0, 1].map(k => poly.reduce((s, q, i) => s + q[k] * w[i], 0) / sum), n = [-Math.sin(ang), Math.cos(ang)];
    for (const k of [1, -1]) { const q = clipPoly(poly, p, [n[0] * k, n[1] * k]); if (q.length > 2 && areaOf(q) > 1) split(q, depth + 1); }
  };
  if (!L.path) { for (const k of [1, -1]) split(clipPoly(box, linePoint(L, 0.5), [L.n[0] * k, L.n[1] * k]), 0); return out; }
  // 彎的刀線：先沿著它分成幾節（每節內彎不到 24 px＝幾乎是直的；切口斜斜的、每刀不同），每節再照直刀的辦法切成兩側。每一塊都是凸的，拼起來剛好是整個畫面
  const P = L.path, cuts = [0]; let rest = box; for (let i = 1, from = 0; i < P.n - 1; i++) { const ex = P.x[i + 1] - P.x[from], ey = P.y[i + 1] - P.y[from], l = Math.hypot(ex, ey) || 1; let far = 0; for (let j = from + 1; j <= i; j++) far = Math.max(far, Math.abs((P.x[j] - P.x[from]) * ey - (P.y[j] - P.y[from]) * ex) / l); if (far > 24 * L.S) { cuts.push(i); from = i; } } cuts.push(P.n - 1);
  for (let c = 1; c < cuts.length; c++) {
    const i = cuts[c - 1], j = cuts[c], ex = P.x[j] - P.x[i], ey = P.y[j] - P.y[i], l = Math.hypot(ex, ey) || 1, at = [P.x[j], P.y[j]], a = Math.atan2(P.axis[1], P.axis[0]) + rnd.in(-0.3, 0.3), n = [Math.cos(a), Math.sin(a)], last = c === cuts.length - 1, part = last ? rest : clipPoly(rest, at, [-n[0], -n[1]]); if (!last) rest = clipPoly(rest, at, n);
    if (part.length > 2) for (const k of [1, -1]) { const q = clipPoly(part, at, [-ey / l * k, ex / l * k]); if (q.length > 2 && areaOf(q) > 1) split(q, 0); } if (rest.length < 3) break;
  }
  return out;
}
export const SHARD_LAYOUT = Object.freeze([['aPos', 2], ['aCen', 2], ['aOut', 2], ['aRim', 1], ['aMove', 3], ['aTurn', 3], ['aLook', 4], ['aWhen', 2]]);
const FLOATS = 19;
function pushPoly(out, poly, c, move, turn, looks) {
  for (const look of looks) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], ex = q[0] - p[0], ey = q[1] - p[1], l = Math.hypot(ex, ey) || 1, h = (c[0] - p[0]) * -ey / l + (c[1] - p[1]) * ex / l, o = h > 0 ? [ey / l, -ex / l] : [-ey / l, ex / l];
    for (const [v, rim] of [[c, Math.abs(h)], [p, 0], [q, 0]]) out.push(v[0], v[1], c[0], c[1], o[0], o[1], rim, ...move, ...turn, ...look);
  }
}
// 大片（影子＋本體，由遠到近排好）與晶屑兩份頂點。split＝大片畫到第幾個頂點時插入晶屑。hero：主角在畫面的位置（碎片往外讓開，周圍留乾淨）
export function strikeMesh(L, rnd, { area = PIECES.area, chips = PIECES.chips, rush = 3, rushDur = 0.14, hero = [L.W / 2, L.H / 2] } = {}) {
  const S = L.S, force = 0.8 + 0.4 * L.power, items = shardPolys(L, rnd, area).map(poly => {
    const c = mean(poly), { u, d } = onLine(L, ...c), F = frameAt(L, u), f = Math.exp(-Math.abs(d) / (138 * S)), side = d < 0 ? -1 : 1, a = 0.05 + 0.72 * f, hx = c[0] - hero[0], hy = c[1] - hero[1], hd = Math.hypot(hx, hy) + 1, away = 70 * S * Math.exp(-hd / (80 * S));
    const z = S * (4.4 + 540 * f ** 1.8 * rnd.in(0.12, 1.1)) * force * (hd < 95 * S ? 0.45 : 1), ng = clamp(f * 1.5 - 0.12 + rnd.in(-0.3, 0.3)), neg = rnd() < 0.75 ? (ng > 0.5 ? 0.9 : 0) : ng;
    const when = [0.36 * clamp(u, -0.05, 1.05) + (areaOf(poly) < 2600 * S * S ? 0.09 : 0) + rnd.in(0, 0.05), 0.5]; // 由起筆往收筆依序剝落，大塊先、小塊後
    return { poly, c, z, when, move: [S * (17 + 128 * f * rnd.in(-0.2, 1.5)) * force + away * (hx * F.n[0] + hy * F.n[1]) / hd * side, S * rnd.in(-22, 66) * f + away * (hx * F.t[0] + hy * F.t[1]) / hd, z], turn: [rnd.in(-a, a), rnd.in(-a, a), rnd.in(-a, a) * 0.45], neg };
  });
  // 主次分明：挑 rush 片又大又方正的，直接衝過鏡頭（近大、景深糊、飛出畫面邊）；彼此分散。目標在鏡頭中心旁邊一點：透視會把偏的東西越推越外，不往中間靠就還沒變大就出畫面了
  const stout = poly => { let around = 0; poly.forEach((q, i) => { const n = poly[(i + 1) % poly.length]; around += Math.hypot(n[0] - q[0], n[1] - q[1]); }); return areaOf(poly) / around ** 2; }; // 越方正越大（正方形 0.0625，細針趨近 0）
  const weight = s => Math.min(areaOf(s.poly), 16000 * S * S) * Math.max(0.004, 0.03 - Math.abs(stout(s.poly) - 0.036)), far = items.filter(s => { const d = Math.abs(onLine(L, ...s.c).d), [x, y] = s.c; return d > 14 * S && d < 250 * S && stout(s.poly) > 0.02 && stout(s.poly) < 0.055 && x > -10 && x < L.W + 10 && y > -10 && y < L.H + 10; }).sort((p, q) => weight(q) - weight(p)), taken = [];
  for (const s of far) { if (taken.length >= rush) break; if (taken.some(q => Math.hypot(q.c[0] - s.c[0], q.c[1] - s.c[1]) < 170 * S)) continue; taken.push(s); s.when = [RUSH.at + (taken.length - 1) * RUSH.gap, -rushDur]; s.z = S * STRIKE.focal * 1.25; const ox = s.c[0] - L.W / 2, oy = s.c[1] - L.H / 2, ol = Math.hypot(ox, oy) || 1, near = rnd.in(24, 56) * S, gx = ox / ol * near - ox, gy = oy / ol * near - oy, o = onLine(L, ...s.c), side = o.d < 0 ? -1 : 1, F = frameAt(L, o.u); s.move = [(gx * F.n[0] + gy * F.n[1]) * side, gx * F.t[0] + gy * F.t[1], s.z]; s.turn = [rnd.sign() * rnd.in(0.4, 0.9), rnd.sign() * rnd.in(0.3, 0.8), rnd.in(-0.5, 0.5)]; }
  items.sort((p, q) => p.z - q.z);
  const big = [], small = []; let split = 0;
  items.forEach((s, i) => { const r = rnd(); pushPoly(big, s.poly, s.c, s.move, s.turn, [[s.neg, 0, 1, r, ...s.when], [s.neg, 0, 0, r, ...s.when]]); if (i <= items.length * 0.62) split = big.length / FLOATS; });
  let made = 0;
  for (let i = 0; i < chips * 3 && made < chips; i++) {
    const u = rnd.in(-0.08, 1.08), side = rnd.sign(), l = S * rnd.in(5, 32) * (rnd() < 0.10 ? rnd.in(1.6, 2.7) : 1), w = l * rnd.in(0.10, 0.26), k = side * S * (5 - Math.log(1 - rnd()) * 13), c = linePoint(L, u, k), F = frameAt(L, u);
    const move = [S * rnd.in(6, 86) * force, S * rnd.in(10, 190) * (0.7 + 0.6 * L.power), S * (rnd() < 0.07 ? rnd.in(300, 620) : rnd.in(0, 210))], ex = c[0] + F.n[0] * side * move[0] + F.t[0] * move[1] - hero[0], ey = c[1] + F.n[1] * side * move[0] + F.t[1] * move[1] - hero[1];
    if (Math.hypot(ex, ey) < 62 * S || Math.hypot(c[0] - hero[0], c[1] - hero[1]) < 40 * S) continue; // 主角周圍留乾淨
    const an = Math.atan2(F.t[1], F.t[0]) + rnd.normal() * 0.30, e = [Math.cos(an), Math.sin(an)], n = [-e[1], e[0]], at = (x, y) => [c[0] + e[0] * x + n[0] * y, c[1] + e[1] * x + n[1] * y], r = rnd();
    pushPoly(small, [at(-l * rnd.in(0.7, 1), 0), at(l * rnd.in(-0.3, 0.3), w), at(l * rnd.in(0.8, 1.3), 0), at(l * rnd.in(-0.3, 0.3), -w * rnd.in(0.3, 1))], c, move, [rnd.in(-1.5, 1.5), rnd.in(-1.5, 1.5), rnd.in(-0.5, 0.5)], [[r < 0.30 ? 0.9 : 0, r > 0.66 ? 1 : 0, 2, rnd(), 0.14 * clamp(u, 0, 1), 1]]);
    made++;
  }
  return { big: new Float32Array(big), small: new Float32Array(small), split, shards: items.length, chips: made };
}

// ---- 時間軸 ----
const outExpo = x => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - 2 ** (-10 * x)), bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
// 放手後第 ms 毫秒畫什麼（純函式，測試與逐格截圖用同一支）。R10：慢→停→極快→慢動作→極快→餘韻；不准等速，慢動作段也一直有細微的動。
export function strikeFrame(ms, T = TEMPO.std) {
  const b = ms - cutAt(T), froze = Math.min(ms, T.still + T.word), s = b - T.cut, j = s - T.shatter, h = ms - sealAt(T), g = ms - runesAt(T), beat = b < 0 ? (ms < T.still ? 'still' : ms < T.still + T.word ? 'word' : 'hold') : s < 0 ? 'cut' : j < 0 ? 'shatter' : h < 0 ? 'join' : ms < sumAt(T) ? 'roll' : g < 0 ? 'sum' : ms < totalOf(T) ? 'heal' : 'done';
  const cu = clamp(b / T.cut), su = clamp(s / T.shatter), q = clamp(j / T.join), on = b > 0 ? 1 : 0;
  const back = j <= 0 ? 1 : q < 0.24 ? 1 + 0.05 * Math.sin(Math.PI * q / 0.24) : 1 - ((q - 0.24) / 0.76) ** 2.8; // 倒吸：先往外頓一下，再越飛越快
  const pop = on * Math.exp(-b / 55) * Math.sin(Math.min(1, b / 40) * Math.PI / 2), glide = 0.62 * outExpo(b / 170) + 0.38 * (1 - (1 - cu) ** 1.8), rush = [0, 1, 2].map(i => s - T.shatter * (RUSH.at + i * RUSH.gap) - RUSH.ms * 0.88), near = Math.max(0, ...rush.map(x => bump(x, 0, 52)));
  return { beat, frozen: h < 0, word: b < 0 && T.word && ms >= T.still ? froze - T.still : -1, invert: b < 0 && T.hold > 0 && b >= -WORD.invert, // word：砸字開始後幾毫秒（凍住後不再走）；−1＝沒有字
    front: on ? 1.6 * clamp(b / 95) ** 0.8 : 0, open: on * (0.55 * outExpo(b / 150) + 0.37 * (1 - (1 - cu) ** 2) + 0.12 * su) * back, slide: on * (glide + 0.35 * su) * back, jolt: pop,
    negR: b <= 0 ? 1e4 : 82 * 24 ** (1 - smooth(0.10, 0.82, cu)), peel: su, drift: s > 0 ? s / 1000 * Math.min(1, back) : 0, back, spray: on * (0.26 * outExpo(b / 200) + 0.16 * cu + 0.34 * (s > 0 ? 1 - Math.exp(-su * 5) : 0) + 0.24 * su) * back,
    zoom: (1 + 0.012 * clamp(froze / (T.still + T.word)) + 0.030 * on * outExpo(b / 160) + 0.012 * cu + 0.015 * su) * (h < 0 ? 1 : 0) + (h < 0 ? 0 : 1) - 0.03 * (j > 0 ? 1 - Math.min(1, back) : 0), z: 0.35 * cu * on + 1.25 * su + 0.3 * q, roll: on * (0.035 * outExpo(b / 260) + 0.012 * Math.sin((b / 1000) * 0.9)) * back, yaw: on * (0.05 * smooth(0, 1, cu) + 0.035 * Math.sin((b / 1000) * 0.7)) * back,
    spread: 0.25 + 0.75 * smooth(0, 0.75, cu), line: b < 0 ? 1 : h < 0 ? mix(0.66, 0.40, smooth(0, 0.5, su)) * (1 + 1.6 * (1 - Math.min(1, back))) : 0, lineW: b < 0 ? mix(1.25, 1, smooth(0, 90, ms)) + 0.03 * Math.sin(froze / 90) : 0.58, reach: smooth(0, 60, ms),
    hero: b <= 0 ? 1 : 1 - smooth(20, 260, b), shown: T.word && b >= 0 ? smooth(0, 350, s) : 1, // 主角另外畫的那一張幾成看得到
    streak: on * (h < 0 ? (0.45 + 0.55 * Math.exp(-b / 420)) * Math.min(1, back) : 0), dark: h < 0 ? 0.30 * near : 0, shake: h < 0 ? 5 * near : 0, rush: s >= T.shatter * RUSH.at,
    flash: h < 0 ? 0 : 0.62 * Math.exp(-h / 42), punch: h < 0 ? 1 : 1 + 0.035 * Math.exp(-h / 120) * Math.cos(h / 42), shockR: h < 0 ? 0 : 30 + 900 * (1 - Math.exp(-h / 230)), shockA: h < 0 ? 0 : Math.exp(-h / 170), seam: h < 0 ? 0 : Math.exp(-h / 90),
    gold: h < 0 ? 0 : smooth(40, 260, h) * (1 - 0.35 * smooth(0.7, 1, g / T.heal)), healed: smooth(0.30, 1, g / T.heal), dim: h < 0 ? 0 : smooth(60, 400, h) * (1 - smooth(0.65, 1, g / T.heal)) };
}
// 畫面上的怪全部打到（R26），照起筆那頭到另一頭排（原型的假伺服器用；正式版打到誰由伺服器決定）。每段數字何時跳在 odin-strike-numbers.mjs planNumbers
export const strikeTargets = (mobs, L) => mobs.filter(m => m.x > -20 && m.x < L.W + 20 && m.y > -20 && m.y < L.H + 40).map(m => ({ ...m, ...onLine(L, m.x, m.y) })).sort((p, q) => p.u - q.u);

// ---- 盧恩（合→癒合才出現）----
// 每個字：亮起的時刻、沿斷痕的位置；先刻在斷痕上（cling），再剝落往上飄、越飄越小越淡。飄動＝奧丁之眼開場那套（odin-eye.js:107 rune()、:427-433：往上 14～30 px/s、sin(s*1.6+sway)*2 的擺、
// 亮度前 1/6 淡入、後段淡出）；這裡時間短，速度 ×3。少數大而糊的掠過鏡頭（lod）。
export function runePlan(L, rnd, T = TEMPO.std) {
  const out = [], tilt = u => { const t = frameAt(L, u).t; let a = Math.atan2(t[1], t[0]); if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI; return a; }, bag = Array.from(RUNE_GLYPHS).map((_, i) => i).sort(() => rnd() - 0.5), S = L.S, R0 = runesAt(T), H = T.heal, step = 0.30 * H / 11, cling = 0.24 * H, life = 0.46 * H, k = 1000 / life * 0.9; // k：壽命越短飄得越快，飄的距離差不多
  const make = (u, at, size, extra) => ({ g: bag[out.length % 24], u, at, size: size * S, a: tilt(u) + rnd.in(-0.07, 0.07), spin: rnd.in(-0.5, 0.5), vx: (rnd() - 0.3) * 24 * S * k, vy: -(14 + rnd() * 16) * 3.1 * S * k, sway: rnd() * TAU, peak: 1, cling, life, lod: 0, ...extra });
  for (let i = 0; i < 12; i++) out.push(make((i + 0.5) / 12, R0 + i * step, 42));
  for (let i = 0; i < 16; i++) { const u = rnd.in(0.03, 0.97), at = u * 11 * step + cling * rnd.in(0.5, 1); out.push(make(u, R0 + at, rnd.in(17, 29), { cling: 0, peak: 0.85, vx: (rnd() - 0.4) * 50 * S * k, vy: -(14 + rnd() * 16) * 5 * S * k, life: Math.min(H - at, life * rnd.in(0.7, 1.05)) })); }
  for (let i = 0; i < 2; i++) out.push(make(i ? 0.8 : 0.25, R0 + H * (0.24 + 0.14 * i), 70, { cling: 0, peak: 0.42, lod: 1.9, vx: (i ? 1 : -1) * 130 * S * k, vy: -120 * S * k, life: 0.45 * H, grow: 1.1 }));
  for (let i = 0; i < 18; i++) { const at = rnd.in(0, T.roll + T.sum); out.push(make(rnd(), sealAt(T) + at, rnd.in(3, 7), { g: 24, cling: 0, peak: 0.8, vx: (rnd() - 0.5) * 60 * S, vy: rnd.in(10, 46) * S, life: rnd.in(900, 1700) })); } // 星塵飄落
  return out;
}
export function runeAt(r, L, ms) { // 這一刻這個字畫在哪；沒出現＝null
  const age = ms - r.at; if (age < 0 || age > r.cling + r.life) return null;
  const free = Math.max(0, age - r.cling), k = free / r.life, s = free / 1000, [x, y] = linePoint(L, r.u), lit = r.cling ? smooth(0, 90, age) * (1 + 0.9 * Math.exp(-age / 70)) : Math.min(1, k * 6);
  return { x: x + r.vx * s + Math.sin(s * 1.6 + r.sway) * 2 * smooth(0, 0.2, s), y: y + r.vy * s, a: r.a * (1 - k) + r.spin * k, size: r.size * (r.grow ? 1 + r.grow * k : 1 - 0.55 * k), alpha: r.peak * lit * Math.min(1, (1 - k) * 2.2) };
}

// ---- 星雲取景 ----
// thumb：{ size, m } 縮圖的平均亮度（0～1）。隨機旋轉、倍率、翻轉、位置；過濾：刀口後面要有亮部、畫面至少三成深黑（星雲調亮後由四成放寬）、不能有一大塊過曝；太亮的圖每 8 次降一級曝光再抽；抽 tries 次取第一個合格的（都不合格＝取分數最高）
export function frameNebula(thumb, L, rnd, tries = 80) {
  const R = Math.hypot(L.W, L.H) / 2, w = 0.23 * Math.min(L.W, L.H) * 2, dist = []; let best = null; for (let gy = 0.5; gy < 22; gy++) for (let gx = 0.5; gx < 12; gx++) dist.push(onLine(L, L.W * gx / 12, L.H * gy / 22).d);
  for (let i = 0; i < tries; i++) {
    const expo = [1, 0.93, 0.86, 0.78, 0.70][Math.floor(i / 8) % 5], s = rnd.in(0.25, 0.43) / R, a = rnd() * TAU, flip = rnd.sign(), free = 0.47 - R * s, oa = rnd() * TAU, or = free * Math.sqrt(rnd()), o = [Math.cos(oa) * or, Math.sin(oa) * or], M = [Math.cos(a) * s * flip, Math.sin(a) * s * flip, -Math.sin(a) * s, Math.cos(a) * s];
    let cell = 0, dark = 0, all = 0, lit = 0, near = 0, burnt = 0;
    for (let gy = 0.5; gy < 22; gy++) for (let gx = 0.5; gx < 12; gx++) {
      const x = L.W * gx / 12, y = L.H * gy / 22, qx = x - L.W / 2, qy = y - L.H / 2, tx = Math.floor((M[0] * qx + M[2] * qy + o[0] + 0.5) * thumb.size), ty = Math.floor((M[1] * qx + M[3] * qy + o[1] + 0.5) * thumb.size);
      const m = (thumb.m[ty * thumb.size + tx] ?? 0) * expo, d = dist[cell++], band = Math.exp(-d * d / (w * w)), v = m * clamp(0.80 + m, 0.8, 1.6) * clamp((m - 0.05) * 3, 0.06, 1) * (0.36 + 1.05 * band); // 同著色器 key、band
      all++; if (v < 0.07) dark++; if (v > 0.95) burnt++; if (Math.abs(d) < 0.14 * Math.min(L.W, L.H)) { near++; lit += v; }
    }
    const f = { M, o, expo, dark: dark / all, lit: lit / Math.max(1, near), tries: i + 1 }; f.burnt = burnt / all; f.ok = f.dark >= 0.3 && f.lit >= 0.20 && f.burnt <= 0.05; f.score = Math.min(f.dark, 0.55) + 2.2 * Math.min(f.lit, 0.25) - 3 * f.burnt;
    if (f.ok) { best = f; break; } if (!best || f.score > best.score) best = f;
  }
  return best;
}
// 這張星雲最亮的一塊在圖上哪裡（−0.5～0.5）：總傷害背後的星雲把它對準字。取一塊平均最亮的；接近白的地方不要（襯在黑字後面像煙），離圖中心越遠扣越多（圖的四角是黑的）
export function nebulaCore({ size: n, m }) {
  const e = Math.round(n / 5), w = Math.round(n / 5.2), h = Math.round(n / 7.2); let best = -1, at = [0, 0];
  for (let y = e; y < n - e; y += 2) for (let x = e; x < n - e; x += 2) { let v = 0, k = 0; for (let j = -h; j <= h; j += 2) for (let i = -w; i <= w; i += 2) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= n || Y >= n) continue; const l = m[Y * n + X]; v += Math.min(l, 0.5) - 2 * Math.max(l - 0.55, 0); k++; } v = v / k * (1 - 0.5 * Math.hypot(x / n - 0.5, y / n - 0.5)); if (v > best) { best = v; at = [x / n - 0.5, y / n - 0.5]; } }
  return at;
}
// ---- 怪夠多嗎（R32）----
// 兩個門檻加上持續時間：來回跳動不會忽隱忽現。update(現在幾隻, 毫秒) → 該不該出現
export function crowdGate(o = STRIKE.crowd) {
  let on = false, since = null; return { on: () => on, reset() { on = false; since = null; }, update(count, t) { const want = on ? count < o.hide : count >= o.show; if (!want) since = null; else { since ??= t; if (t - since >= (on ? o.hideMs : o.showMs)) { on = !on; since = null; } } return on; } };
}

// ---- 手勢：就緒時，單指按在畫面上拖＝斬擊，光縫照手指走過的路長出來，放手才出招；兩指＝轉鏡頭（R28-B、R29）----
// 一根手指的判定（純邏輯）：watch 按下還沒動 → slash 開始劃（可以一直按著、停著、改方向）→ 放手 'strike'，太短 'fizzle'；沒動過就放手＝'pass'（點一下，照舊給底下）
export function slashGate(o = STRIKE) {
  let pts = [], state = 'idle';
  return { points: () => pts, state: () => state, reset() { state = 'idle'; pts = []; }, down(x, y, t) { pts = [{ x, y, t }]; state = 'watch'; return state; },
    move(x, y, t) {
      if (state !== 'watch' && state !== 'slash') return state; const p = pts.at(-1); if (Math.hypot(x - p.x, y - p.y) < 0.5) return state; pts.push({ x, y, t }); if (pts.length > 900) pts = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1); // 一直塗：點數減半，形狀不變
      if (state === 'watch' && Math.hypot(x - pts[0].x, y - pts[0].y) >= o.startPx) state = 'slash'; return state; },
    up() { const was = state; state = 'idle'; return was !== 'slash' ? 'pass' : pathLength(pts) >= o.minPx ? 'strike' : 'fizzle'; } };
}
// 接到頁面：在 window 的捕獲階段先看（只有 armed() 時）。開始劃＝對底下補一個 pointercancel（鏡頭、點地、擦玻璃都收手），之後這根手指歸斬；
// 第二根手指落下＝取消這一刀、兩指轉鏡頭（look 兩指中點、zoom 兩指距離變化）；來電、切走、失去焦點＝取消。滑鼠同一條；觸控事件（擦玻璃聽的是 touchmove）一起扣。
// 抓節奏：press(按下的時刻) → 命中了嗎。沒命中＝這根手指後面怎麼拖都不算（也不會變成轉鏡頭），放開才能再試；lift(放開的嗎)：命中後沒劃就放開＝還能再落指劃（false＝被打斷：第二根手指、來電、切走，立刻收）；end 的第三個也是；pardon()：第二根手指落下＝兩指轉鏡頭，剛才那一下不算按偏
// gesture（可以不給＝都是收圈）：別的玩法 { active(), down(x, y, 時刻), move(x, y, 時刻), up(時刻), cancel() }。active() 為真時這根手指整段交給它，底下收不到；第二根手指落下、來電、切走＝cancel()，不算 MISS
export function bindSlash({ view = globalThis, armed, takes, start, draw, end, look, zoom, press, lift, pardon, gesture = null, now = () => performance.now() }) {
  const gate = slashGate(), at = { capture: true, passive: true }, two = new Map(); let id = null, target = null, quiet = false, dud = false, theirs = false, spot = null, gap = 0; const off = []; // dud 按偏了、theirs 歸別的玩法、spot 這根手指現在在哪
  const stamp = e => (Math.abs(now() - e.timeStamp) < 500 ? e.timeStamp : now()); // 用手指碰到的時刻，不是程式輪到的時刻：畫面忙的時候才不會冤枉人
  const on = (type, fn, where = view) => { where.addEventListener(type, fn, at); off.push(() => where.removeEventListener(type, fn, at)); }, held = () => id !== null && (gate.state() === 'watch' || gate.state() === 'slash') || quiet || two.size > 0;
  const real = e => e.isTrusted || e.odinTest, letGo = e => target?.dispatchEvent(new view.PointerEvent('pointercancel', { pointerId: id, pointerType: e?.pointerType ?? 'touch', bubbles: true })), drop = () => { id = null; target = null; dud = theirs = false; gate.reset(); };
  const middle = () => { const [a, b] = [...two.values()]; return [(a.x + b.x) / 2, (a.y + b.y) / 2, Math.hypot(a.x - b.x, a.y - b.y)]; };
  const cancel = e => { if (id === null) { lift?.(false); return; } if (theirs) gesture.cancel(); else if (gate.state() === 'slash') end('fizzle', gate.points(), false); else { letGo(e); if (dud) pardon(); else lift(false); } drop(); };
  on('pointerdown', e => {
    if (!real(e)) return; if (two.size || quiet) { e.stopPropagation(); return; }
    if (id !== null) { if (e.pointerId === id) return; two.set(id, spot); two.set(e.pointerId, { x: e.clientX, y: e.clientY }); cancel(e); e.stopPropagation(); const [x, y, g] = middle(); gap = g; look?.(x, y); return; }
    if (e.button > 0 || !armed() || !takes(e)) return; spot = { x: e.clientX, y: e.clientY }; theirs = Boolean(gesture?.active()); dud = !theirs && !press(stamp(e)); if (theirs) gesture.down(e.clientX, e.clientY, stamp(e)); if (theirs || dud) e.stopPropagation(); id = e.pointerId; target = e.target; gate.down(e.clientX, e.clientY, now()); });
  on('pointermove', e => {
    if (two.has(e.pointerId)) { e.stopPropagation(); two.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (two.size === 2) { const [x, y, g] = middle(); look?.(x, y); if (Math.abs(g - gap) > 2) { zoom?.(g - gap); gap = g; } } return; }
    if (e.pointerId !== id) return; spot = { x: e.clientX, y: e.clientY }; const was = gate.state(), t = now(), list = e.getCoalescedEvents?.() ?? []; let s = was; e.stopPropagation(); // 沒動過就放手才是點一下：動了就不給底下
    if (theirs) for (const q of list.length ? list : [e]) gesture.move(q.clientX, q.clientY, stamp(q)); if (theirs || dud) return;
    if (list.length > 1) { const p = gate.points().at(-1); list.forEach((q, i) => { s = gate.move(q.clientX, q.clientY, p.t + (t - p.t) * (i + 1) / list.length); }); } else s = gate.move(e.clientX, e.clientY, t);
    if (s !== 'slash') return; if (was === 'watch') { letGo(e); start(gate.points()); } else draw(gate.points()); });
  for (const type of ['pointerup', 'pointercancel']) on(type, e => {
    if (!real(e)) return; if (two.delete(e.pointerId)) { e.stopPropagation(); if (two.size) look?.(null); quiet = two.size > 0; if (quiet) { two.clear(); two.set(-1, null); } else { two.clear(); } return; }
    if (quiet) { e.stopPropagation(); quiet = false; two.clear(); return; } if (e.pointerId !== id) return; if (theirs || dud) { e.stopPropagation(); if (theirs) { if (type === 'pointerup') gesture.up(stamp(e)); else gesture.cancel(); } drop(); return; } const mine = gate.state() === 'slash', pts = gate.points(), r = type === 'pointerup' ? gate.up() : 'fizzle'; if (mine) { e.stopPropagation(); end(r, pts, type === 'pointerup'); } else lift(type === 'pointerup'); drop(); });
  // 只認整個視窗失焦：捕獲階段也收得到按鈕失焦，剛按過「沉浸」再劃，按鈕失焦會把這一刀取消
  on('touchmove', e => { if (held()) e.stopPropagation(); }); on('blur', e => { if (e.target === view) cancel(); }); on('pagehide', () => cancel()); if (view.document) on('visibilitychange', () => { if (view.document.hidden) cancel(); }, view.document);
  return { state: () => gate.state(), destroy() { off.forEach(f => f()); } };
}

// ---- 介面畫進貼圖 ----
// 把介面元件照它現在的樣子畫到一張小畫布（底色、圓角、邊框、畫布、圖示、文字、::before 文字）。畫不出來的部分略過：這一刻畫面同時變成負片，看不出差別。
// 圖示（svg）要先解碼：蓄力時 prepare 一次、結果快取。
export function hudPainter(doc) {
  const icons = new Map(), view = doc.defaultView, clear = c => !c || c === 'transparent' || /, 0\)$|\/ 0\)$/.test(c);
  const iconKey = (el, color) => `${color}|${el.outerHTML}`;
  function icon(el, color) {
    const key = iconKey(el, color); if (!icons.has(key)) { const c = el.cloneNode(true), r = el.getBoundingClientRect(); c.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); c.setAttribute('width', Math.max(1, r.width) * 3); c.setAttribute('height', Math.max(1, r.height) * 3); c.removeAttribute('style'); c.style.color = color; // 不用 setAttribute('style')：正式機的 CSP（style-src 'self'）會擋
      for (const [i, n] of [...el.querySelectorAll('*')].entries()) if (view.getComputedStyle(n).display === 'none') c.querySelectorAll('*')[i]?.setAttribute('display', 'none');
      const img = new view.Image(); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new view.XMLSerializer().serializeToString(c))}`; icons.set(key, img); }
    return icons.get(key);
  }
  const walk = (el, fn) => { const cs = view.getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.02) return; fn(el, cs); if (el.localName !== 'svg') for (const c of el.children) walk(c, fn); };
  function text(ctx, s, cs, x, y, align) { ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; ctx.fillStyle = cs.color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y); }
  function paint(root, scale) {
    const b = root.getBoundingClientRect(), pad = 2; if (!(b.width > 0 && b.height > 0) || b.right < 0 || b.bottom < 0) return null; const box = { x: Math.max(-40, b.left - pad), y: Math.max(-40, b.top - pad) }; box.w = Math.min(view.innerWidth + 40, b.right + pad) - box.x; box.h = Math.min(view.innerHeight + 40, b.bottom + pad) - box.y;
    const c = doc.createElement('canvas'); c.width = Math.ceil(box.w * scale); c.height = Math.ceil(box.h * scale); const ctx = c.getContext('2d'); if (!ctx || !c.width || !c.height) return null; ctx.scale(scale, scale); ctx.translate(-box.x, -box.y); let any = false;
    walk(root, (el, cs) => {
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return; const bw = parseFloat(cs.borderTopWidth) || 0, rad = Math.min(cs.borderTopLeftRadius.endsWith('%') ? parseFloat(cs.borderTopLeftRadius) / 100 * r.width : parseFloat(cs.borderTopLeftRadius) || 0, r.width / 2, r.height / 2);
      ctx.globalAlpha = Number(cs.opacity); const shape = i => { ctx.beginPath(); if (ctx.roundRect && rad > 0) ctx.roundRect(r.left + i, r.top + i, r.width - 2 * i, r.height - 2 * i, Math.max(0, rad - i)); else ctx.rect(r.left + i, r.top + i, r.width - 2 * i, r.height - 2 * i); };
      if (!clear(cs.backgroundColor)) { shape(0); ctx.fillStyle = cs.backgroundColor; ctx.fill(); any = true; } if (bw > 0 && cs.borderTopStyle !== 'none' && !clear(cs.borderTopColor)) { shape(bw / 2); ctx.strokeStyle = cs.borderTopColor; ctx.lineWidth = bw; ctx.stroke(); any = true; }
      if (el.localName === 'canvas' && el.width) { try { ctx.drawImage(el, r.left, r.top, r.width, r.height); any = true; } catch { /* 畫不進來就略過 */ } } else if (el.localName === 'img' && el.complete && el.naturalWidth) { ctx.drawImage(el, r.left, r.top, r.width, r.height); any = true; }
      else if (el.localName === 'svg') { const i = icon(el, cs.color); if (i.complete && i.naturalWidth) { ctx.drawImage(i, r.left, r.top, r.width, r.height); any = true; } return; }
      const before = view.getComputedStyle(el, '::before'); if (/^"[^"]+"$/.test(before.content)) { text(ctx, before.content.slice(1, -1), before, r.left + r.width / 2, r.top + r.height / 2, 'center'); any = true; }
      for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) { const g = doc.createRange(); g.selectNodeContents(n); const q = g.getBoundingClientRect(); text(ctx, n.data.trim(), cs, q.left + q.width / 2, q.top + q.height / 2, 'center'); any = true; }
    });
    return any ? { canvas: c, ...box } : null;
  }
  return { paint, prepare(roots) { for (const root of roots) walk(root, (el, cs) => { if (el.localName === 'svg') icon(el, cs.color); }); }, ready: () => [...icons.values()].every(i => i.complete), forget() { icons.clear(); } };
}
// 介面先藏起來（只動行內 visibility），回傳還原：原本的行內值一字不差放回去；元件原本沒有 style 屬性就連屬性一起拿掉
export function hideHud(roots) {
  const was = roots.map(el => ({ el, had: el.hasAttribute('style'), v: el.style.getPropertyValue('visibility'), p: el.style.getPropertyPriority('visibility') })); for (const { el } of was) el.style.setProperty('visibility', 'hidden', 'important');
  return () => { for (const { el, had, v, p } of was.splice(0)) { if (v) el.style.setProperty('visibility', v, p); else el.style.removeProperty('visibility'); if (!had && el.getAttribute('style') === '') el.removeAttribute('style'); } }; // 先讀再刪：Chromium 的 style 屬性是延遲寫回的，剛改完直接 removeAttribute 會刪到空、之後又冒出 style=""
}

// ---- WebGL ----
const mul3 = (a, b) => { const o = new Float32Array(9); for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) o[c * 3 + r] = a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2]; return o; };
const euler = (x, y, z) => { // 欄優先，同 SHARD_VS euler
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
  return mul3(mul3([1, 0, 0, 0, cx, sx, 0, -sx, cx], [cy, 0, -sy, 0, 1, 0, sy, 0, cy]), [cz, sz, 0, -sz, cz, 0, 0, 0, 1]); };
const TONE = [0.62, 0.52, 1]; // 沒有星雲圖時的光縫顏色
const AURA_DOWN = 0.78; // 主角那一小塊往腳下多留幾個身高：身上星雲腳下那片（半徑 2.07 格、身高算 2.9 格）從正上方看也裝得下
const SOURCES = { ...GLSL, ...AURA_GLSL, FINGER_FS }, PROGRAMS = { finger: ['FULL_VS', 'FINGER_FS'], aura: ['AURA_VS', 'AURA_FS'], still: ['FULL_VS', 'STILL_FS'], space: ['FULL_VS', 'SPACE_FS'], live: ['FULL_VS', 'LIVE_FS'], half: ['HALF_VS', 'HALF_FS'], shard: ['SHARD_VS', 'SHARD_FS'], blade: ['BLADE_VS', 'BLADE_FS'], streak: ['STREAK_VS', 'STREAK_FS'], sprite: ['SPRITE_VS', 'SPRITE_FS'], rune: ['RUNE_VS', 'RUNE_FS'], seam: ['SEAM_VS', 'SEAM_FS'], edge: ['FULL_VS', 'EDGE_FS'], pulse: ['FULL_VS', 'PULSE_FS'], ring: ['RING_VS', 'RING_FS'], number: ['NUMBER_VS', 'NUMBER_FS'], ink: ['INK_VS', 'INK_FS'], bloom: ['BLOOM_VS', 'BLOOM_FS'], dust: ['DUST_VS', 'DUST_FS'] };

// env：gl、PostProcess（Legacy）；size() 畫布現在的 { w, h, left, top }（css px）；view() 只要寬高時用，不必每幀量版面（沒給就用 size）；hero() 主角在畫面的 { x, y, w, h }（css px，h 是人物高）或 null；heroHide(on)、heroDraw(gl) 單獨畫主角；mobs() [{ id, x, y }]；
// hud() 要一起被切的介面根元件；freeze(fn) 把 Legacy 的場景回呼換成 fn、回傳還原（換不了回 null）；assets { nebulae: NEBULAE 每張加上 url, words、digits：招式名稱與中文數字的字圖位址, grades 等級字, notes 節奏手勢外觀的圖（沒給＝只出收圈、用舊的環） }；onCast({ tempo, word }) 出招了、該送指令（word 有沒有演招式名稱；tempo 'std'｜'slow'｜'short' 要一起送，伺服器才知道何時合上；被拒絕就呼叫 refuse()）；onHit(targets, line) → 這一刀的傷害資料（形狀見 odin-strike-numbers.mjs；null＝沒有＝不演數字；undefined 或沒給＝還在路上，之後呼叫 result(data)，正式版走這條）；onPlay() 數字排好了；onTouch() 手指開始劃；onEnd() 這一刀收掉了（演完、取消、換圖、出錯都會叫）；asleep() 神力是 0 時每幀叫一次；onNumber(q, 0～1) 每跳一個數字叫一次（q.last 是那隻的最後一段、q.dead 伺服器說牠死了）；mobs() 的 tw＝天翼怪；sound(name, 這一拍幾毫秒；'drum'、'digit' 時是第幾個字，'breath' 時是第幾口)；duck(k) 音樂壓低 0～1（劃漸悶、靜起全無、癒合淡回）；tempo() 指定 std｜slow｜short（不給＝每一刀都是 std）；style() 指定抓節奏那一組的幾欄 { gesture, kind, pace, set, look }（沒指定的照抽）；gesture 別的玩法（同 bindSlash 的那一個；進行中導演不換鏡）；danger() 角色有危險就提早合上；side() 主畫面現在不是主角那一幕（離場空拍、漫畫分格）：小跳先記著、不能出招；hidden() 現在該收起來（用服務、開視窗、空拍機…）；crowd() 打得到的一般怪有幾隻（沒給就數畫面上的）；ready(on) 可以斬了／不行了；spare() 這一幀後製借過、已經用完的全畫面貼圖（沒有後製在跑＝null）；postSize() 後製緩衝的 [寬, 高]；preload()／unload() 音效的載入與釋放（回傳的 Promise 完成＝全部載好）；reduced()；quality() 'std'|'eco'；rested() 畫質平衡器說現在不吃力（沒給＝分級降了不回來）；
// mount() 就緒提示掛在哪個元件；glow() 奧丁之眼的發光小圖工廠（roOdinEyeGlow）；tilt() 裝置傾斜 [x, y] −1～1。
export function installStrike(env) {
  const { gl, PostProcess, doc = globalThis.document, now = () => performance.now() } = env, view = doc.defaultView, hud = hudPainter(doc), prog = {}, recent = [], deal = nebulaBag(env.assets?.nebulae ?? [], rng(view.crypto?.getRandomValues?.(new Uint32Array(1))[0] ?? Date.now()));
  let quads = null, most = 0; // 數字的頂點暫存（用到才建）；同時最多幾個數字
  let R = null; // 這次載入的資源 { neb, thumb, runes, tear, buffers }
  let pick = null; // 這一輪輪到的星雲（出過一刀才換）
  // 節奏手勢的外觀（odin-strike-notes.mjs LOOKS）：和手勢種類各抽各的，不連續兩次一樣；記在 style.look，MISS、伺服器不准都沿用。七成就先抽好下一種（nextLook）、備好、暖過（warmed）。
  // 沒備好、這支手機編不過＝style.look 是 null：這一輪只出收圈、用舊的環（ringsAt）
  let notes = env.assets?.notes ? createNotePaint({ urls: env.assets.notes }) : null, nextLook = null; const warmed = new Set();
  const nextUp = () => (!notes ? null : used ? (nextLook ??= call(env.style)?.look ?? drawLook(style?.look)) : style?.look ?? null), dressed = (look = style?.look) => Boolean(look && warmed.has(look) && notes?.ready(look));
  const bare = () => { const look = nextUp(); return look && !dressed(look) ? look : null; }, dress = () => { const look = bare(); if (look && !notes.ready(look)) void prep.turn().then(() => notes?.prepare(gl, look)); }; // bare：抽到了、還沒備好的那一種
  function soak(look) { // 第一次畫驅動程式才真的編：在暫存的小畫布先畫一次（五種手勢同一支程式）。編不過＝不用新外觀，遊戲照跑
    try { warmUp(null, () => notes.ring({ gl, q: { goal: 78, goalA: 1, band: 0, edge: 90, edgeA: 1, hot: 0, ghost: 0, ghostA: 0, tint: null, burst: -1, side: -1, dark: 0 }, at: { x: 196, y: 400, over: 0 }, kind: 'disc', box: { w: 393, h: 852 }, t: 0, look })); warmed.add(look); } catch (error) { console.error('[odin-strike] notes', error); notes.destroy(); notes = null; }
  }
  let S = null, level = 0, seedNext = null, idle = null, tier = 0, lowered = 0, fullAt = Infinity, warm = [], loadingNeb = null, spent = 0; const slow = [], prep = createPrep(); // lowered：上次降級的時刻；fullAt：神力滿的那一刻；warm：送去編、還沒畫過一次的程式 { ok, run }
  const call = (fn, ...a) => { try { return fn?.(...a); } catch (error) { console.warn('[odin-strike]', error); return undefined; } };
  function build(name) { // 一支程式：編譯、連結都不等結果，編好了（ok）再輪它畫第一次
    if (prog[name]) return; const par = gl.getExtension('KHR_parallel_shader_compile'), p = gl.createProgram();
    PROGRAMS[name].forEach((k, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, SOURCES[k]); gl.compileShader(s); gl.attachShader(p, s); }); gl.linkProgram(p);
    const P = prog[name] = { name, p, loc: new Map() }; warm.push({ ok: () => !par || gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR), run: () => { if (name === 'aura') gl.disable(gl.BLEND); /* 雲的小圖那一趟不混色：iPhone 每種混色要各編一次，在這裡先編好；warmUp 會還原 */ warmUp(P); } });
  }
  function shade(P, values) {
    if (!P.checked) { P.checked = true; if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) throw new Error(`odin-strike ${P.name}: ${gl.getProgramInfoLog(P.p)} ${gl.getAttachedShaders(P.p).map(s => gl.getShaderInfoLog(s)).join(' ')}`); }
    gl.useProgram(P.p);
    for (const [k, v] of Object.entries(values)) { if (!P.loc.has(k)) P.loc.set(k, gl.getUniformLocation(P.p, k)); const l = P.loc.get(k); if (!l) continue;
      if (typeof v === 'number') gl.uniform1f(l, v); else if (v.unit !== undefined) { gl.activeTexture(gl.TEXTURE0 + v.unit); gl.bindTexture(gl.TEXTURE_2D, v.tex); gl.uniform1i(l, v.unit); } else if (v.m3) gl.uniformMatrix3fv(l, false, v.m3); else if (v.m2) gl.uniformMatrix2fv(l, false, v.m2); else if (v.v2) gl.uniform2fv(l, v.v2); else if (v.v3) gl.uniform3fv(l, v.v3); else if (v.v4) gl.uniform4fv(l, v.v4); else gl[`uniform${v.length}fv`](l, v); }
  }
  const setTex = (min, wrap = gl.CLAMP_TO_EDGE) => { for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, min], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v); };
  function texture(source, { premultiply = false, mip = false, one = false, wrap } = {}) { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply); if (one) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); if (mip) gl.generateMipmap(gl.TEXTURE_2D); setTex(mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, wrap); gl.bindTexture(gl.TEXTURE_2D, null); return t; }
  function geometry(P, layout, stride, each = 0) { const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); let o = 0; for (const [name, n] of layout) { const i = gl.getAttribLocation(P.p, name); if (i >= 0) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, o * 4); if (each) gl.vertexAttribDivisor(i, each); } o += n; } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { vao, buf, n: 0, bytes: 0, fill(data, mode = gl.DYNAMIC_DRAW) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data, mode); gl.bindBuffer(gl.ARRAY_BUFFER, null); this.n = data.length / stride; this.bytes = data.byteLength; return this; }, draw(mode = gl.TRIANGLES, from = 0, count = this.n) { if (count <= 0) return; gl.bindVertexArray(vao); if (each) gl.drawArraysInstanced(mode, 0, 4, count); else gl.drawArrays(mode, from, count); gl.bindVertexArray(null); }, free() { gl.deleteBuffer(buf); gl.deleteVertexArray(vao); } }; }

  // 指滅（odin-finger-strike.mjs，env.finger 開著才建）：連點打成功時取代斷界
  const finger = env.finger ? createFinger({ gl, crack: env.crack, ...env.audio, host: { shade, prog: () => prog.finger, grab: (...a) => grab(...a), blit: tex => { shade(prog.sprite, { uRes: [1, 1], uBox: [0, 0, 1, 1], uFlip: 1, uNeg: 0, uInv: 0, uK: 1, uTex: { unit: 0, tex } }); gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); },
    own() { const q = ownScene(); if (!q.fb) { q.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, q.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, q.tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); } return q; } } }) : null;
  // 資源：神力七成時開始（星雲在背景下載、解碼，出招不等圖）；一次只留一張星雲
  function resources() {
    if (R) return R; R = { asked: false, tone: TONE, neb: null, nebPx: 0, thumb: null, name: '', dark: null, runes: null, numbers: null, words: null, digits: null, tear: null, line: null, geo: {}, hero: null };
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.dark = gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 34, 66, 255])); setTex(gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, R.tear = gl.createTexture()); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, 1024, 2); setTex(gl.LINEAR); gl.bindTexture(gl.TEXTURE_2D, R.line = gl.createTexture()); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, TABLE.w, TABLE.h); setTex(gl.LINEAR); gl.bindTexture(gl.TEXTURE_2D, null);
    return R;
  }
  const bitmap = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return createImageBitmap(await r.blob()); };
  // 要備的東西一律排進 prep，每幀做一件（before()）；下載中、還沒做完＝prepared() 是假的，不就緒
  let loadingSound = null; // 音效自己載、不用輪到（R43-A：手指一按下就不再叫號，跟著叫號的會整招不響）
  function sounds() { const mine = loadingSound = {}, done = () => { if (loadingSound === mine) loadingSound = null; }; Promise.resolve(call(env.preload)).then(done, done);
    view.setTimeout(done, STRIKE.soundMs); }
  let loadingNumbers = false; const loadingInk = new Set(), prepared = () => R !== null && !prep.left() && !warm.length && !loadingNeb && !loadingNumbers && !loadingSound && (!loadingInk.size && !bare() || now() - fullAt > STRIKE.soundMs);
  function numberAtlas() { // 傷害數字的圖集（512×256）；沒載到就不演數字，下次蓄力再要
    if (R.numbers || loadingNumbers) return; loadingNumbers = true; const canvas = (w, h) => Object.assign(doc.createElement('canvas'), { width: w, height: h });
    void loadNumbers(url => prep.turn().then(() => bitmap(url)), canvas).then(async a => { await prep.turn(); if (R && !R.numbers) R.numbers = { tex: texture(a.canvas, { premultiply: true }), rects: a.rects }; a.canvas.width = a.canvas.height = 0; }).catch(error => console.warn('[odin-strike] numbers', error)).finally(() => { loadingNumbers = false; });
  }
  async function upload(img, options) { const { tex, jobs } = strips(gl, img, options); prep.add(...jobs); await prep.turn(); if (R) return tex; gl.deleteTexture(tex); return null; } // 切條上傳；傳完時已經收掉了＝不要
  function inkSheet(key, url) { // 大字的字圖（一個像素一位元組）：words 招式名稱、digits 中文數字。只在蓄力時載。載不到隔 1 秒、2 秒再試，還在試＝還沒備好：不直接演沒有字的版本
    if (R[key] || loadingInk.has(key) || !url) return; loadingInk.add(key); const get = (wait = 1000) => bitmap(url).catch(async error => { if (wait > 2000) throw error; await new Promise(ok => { view.setTimeout(ok, wait); }); return get(wait * 2); });
    void prep.turn().then(() => get()).then(async img => { await prep.turn(); const tex = R && await upload(img, { one: true }); img.close(); if (!tex) return; if (R[key]) gl.deleteTexture(tex); else R[key] = tex; }).catch(error => console.warn('[odin-strike]', key, error)).finally(() => { loadingInk.delete(key); });
  }
  const shrink = (img, n, options) => { const c = Object.assign(doc.createElement('canvas'), { width: n, height: n }), g = c.getContext('2d', options); g.drawImage(img, 0, 0, n, n); return [c, g]; };
  const round = () => { pick = env.assets?.nebulae?.length ? deal() : null; };
  let early = false; // 小跳要用的備了沒
  function first() { // 有神力：負片與身上星雲的著色器、小跳那顆輕鼓（星雲的小圖自己載）。其他七成才備
    if (!pick) round(); if (early) return; early = true; for (const name of ['edge', 'pulse', 'aura']) if (!prog[name]) prep.add(() => build(name)); void Promise.resolve(call(env.preload, 'step')).catch(() => {});
  }
  function loadNebula() { // 這一輪的大張；傳完才換掉舊的，還沒好就沿用上一張換取景
    if (loadingNeb || !pick || (R?.neb && R.name === pick.name)) return loadingNeb; const mine = pick;
    loadingNeb = (async () => { try {
      await prep.turn(); const img = await bitmap(mine.url); await prep.turn(); if (!R) { img.close(); return; }
      const n = 72, d = shrink(img, n, { willReadFrequently: true })[1].getImageData(0, 0, n, n).data, m = new Float32Array(n * n); for (let i = 0; i < m.length; i++) m[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 765;
      await prep.turn(); const px = img.width * img.height, tex = await upload(img); img.close(); if (!tex) return;
      if (R.neb) gl.deleteTexture(R.neb); R.neb = tex; R.nebPx = px; R.thumb = { size: n, m, core: nebulaCore({ size: n, m }) }; R.name = mine.name; R.tone = mine.tone ?? TONE; recent.push(mine.name); if (recent.length > 13) recent.shift();
    } catch (error) { console.warn('[odin-strike] nebula', mine.name, error); } finally { loadingNeb = null; } })();
    return loadingNeb;
  }
  function runeJobs() { // 5×5 格、每格 102 px：24 個字＋一顆光點，一格畫三個字。字形、發光照奧丁之眼（odin-eye.js:433、odin-eye-glow.js rune）
    if (!R || R.runes) return []; const N = 512, C = N / 5, mine = R, c = Object.assign(doc.createElement('canvas'), { width: N, height: N }), g = c.getContext('2d'), th = { step: 0, rune: '255,255,255' }, chars = Array.from(RUNE_GLYPHS); g.fillStyle = '#000'; g.fillRect(0, 0, N, N); g.textAlign = 'center'; g.textBaseline = 'middle'; g.globalCompositeOperation = 'lighter';
    const glow = env.glow?.()?.create?.((w, h) => Object.assign(doc.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) }), RUNE_FONT), draw = i => { const ch = chars[i], x = (i % 5 + 0.5) * C, y = (Math.floor(i / 5) + 0.5) * C, r = { g: ch, size: 58 }; g.save(); g.beginPath(); g.rect(x - C / 2, y - C / 2, C, C); g.clip(); glow?.frame(th, 1); g.font = `bold 58px ${RUNE_FONT}`; for (const [blur, a] of [[22, 0.42], [9, 0.40]]) { g.shadowColor = `rgba(255,255,255,${a})`; g.shadowBlur = blur; g.fillStyle = `rgba(255,255,255,${a * 0.5})`; g.fillText(ch, x, y); } g.shadowBlur = 0; if (!glow?.rune(g, r, x, y, th, 0.5)) g.fillText(ch, x, y); g.globalAlpha = 1; g.lineWidth = 2.6; g.strokeStyle = g.fillStyle = '#fff'; g.strokeText(ch, x, y); g.fillText(ch, x, y); g.restore(); };
    return [...Array.from({ length: 8 }, (_, k) => () => { for (let i = k * 3; i < k * 3 + 3; i++) draw(i); }), () => {
      const x = 4.5 * C, y = 4.5 * C, d = g.createRadialGradient(x, y, 0, x, y, C / 2 - 2); d.addColorStop(0, '#fff'); d.addColorStop(0.16, 'rgba(255,255,255,.7)'); d.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = d; g.fillRect(x - C / 2, y - C / 2, C, C); if (R === mine && !R.runes) R.runes = texture(c, { mip: true, one: true }); }];
  }
  function dropHero() { if (R?.hero) { gl.deleteTexture(R.hero.tex); gl.deleteFramebuffer(R.hero.fb); R.hero = null; } }
  function free() { quads = null; view.clearTimeout(idle); idle = null; if (R) dump(); finger?.free(); dropMask(); notes?.free(); warmed.clear(); call(env.unload); pop.free(); early = false; if (level > 0) first(); else aura.free(); } // 還有神力：只留小跳與身上星雲要的
  function dump() { for (const t of [R.neb, R.dark, R.runes, R.tear, R.line, R.words, R.digits, R.numbers?.tex]) if (t) gl.deleteTexture(t); Object.values(R.geo).forEach(g => g.free()); dropHero(); R = null; hud.forget(); }
  const rest = () => { view.clearTimeout(idle); idle = view.setTimeout(() => { if (S || level >= STRIKE.preload) rest(); else free(); }, STRIKE.idleMs); }; // 演完、神力還沒蓄到七成：全部放掉（程式留著，很小）；下次蓄力再載
  const forget = () => { early = false; warm = []; prep.clear(); loadingNumbers = false; loadingInk.clear(); loadingNeb = loadingSound = null; fullAt = level >= 1 ? now() : Infinity; }; // 還沒備完的不要了（換了 WebGL 環境、總開關關掉）
  function ensure() { // 神力七成起：該備的排進來
    resources(); loadNebula(); numberAtlas(); inkSheet('words', env.assets?.words); inkSheet('digits', env.assets?.digits); dress(); rest(); if (finger && fits(box().w, box().h)) finger.load(); if (R.asked) return; R.asked = true;
    prep.add(sounds, ...Object.keys(PROGRAMS).filter(name => !prog[name] && (finger || name !== 'finger')).map(name => () => build(name)), ...(call(env.hud) ?? []).map(el => () => hud.prepare([el])), () => prep.next(...runeJobs()));
  }

  // ---- 一刀 ----
  const box = env.view ?? env.size, std = () => (call(env.quality) === 'eco' ? 1 : 0), lod = () => TIERS[Math.min(2, Math.max(std(), tier))];
  const local = (pts, b = env.size()) => pts.map(p => ({ x: p.x - b.left, y: p.y - b.top, t: p.t }));
  function begin(pts) { ensure(); prep.finish(); hud.prepare(call(env.hud) ?? []); call(env.onTouch); S = { mode: 'draw', pts: local(pts), t0: now(), moved: now() }; call(env.sound, 'draw'); heart.touch(now()); hint.hide(); }
  function release(pts, lay = null, plan = TEMPO[call(env.tempo)] ?? TEMPO.std) { // lay：哪一種手勢排在哪（odin-strike-gesture.mjs layout）；收圈、鍵盤沒有
    ensure(); prep.finish(); const b = env.size(), seed = (seedNext ?? (view.crypto?.getRandomValues?.(new Uint32Array(1))[0] ?? Date.now())) >>> 0; seedNext = null; const T = R.words ? plan : wordless(plan), rnd = rng(seed), L = strikeLine(local(pts, b), b.w, b.h, rnd), h = call(env.hero), hero = h ? [h.x, h.y - h.h * 0.45] : [b.w / 2, b.h / 2], q = lod(), D = PIECES;
    S = { mode: 'run', finger: plan === FINGER, t0: now(), T, L, seed, hero, calm: call(env.calm) === true, reduced: false, pts: local(pts, b), said: {}, streaks: [], frames: 0, rows: 0 }; level = 0; grace = 0; held = false; heart.reset(); hint.hide(); holdTip.hide(); open = false; used = true; call(env.ready, false);
    // 本體只劈得了一條線：折返的第二刀、轉盤其餘的一整圈交給同一支 ribbon（paint），同一格落下、一樣亮
    const two = lay?.cross ? strikeLine(lay.cross.map(([x, y], i) => ({ x, y, t: i * 12 })), b.w, b.h, rng(seed + 1)) : null, hoop = lay?.kind === 'spin' ? { c: lay.c, R: lay.R } : null, arc = S.pts.map(p => [p.x, p.y]);
    S.more = (w, reach) => (two ? [bladePoints(two, w, reach)] : hoop ? loopCut(hoop, arc, w * L.S + 0.33, reach) : []); S.wide = two && !two.path ? 150 : 54;
    S.neb = { expo: 1, M: [1 / 900, 0, 0, 1 / 900], o: [0, 0] }; S.mesh = null; let mesh; const G = R.geo; // 下面這些到「斷」才用得到：一格做一件，放手那一格才不會卡（順序固定＝同種子同一刀）
    S.todo = [() => { if (R.thumb) S.neb = frameNebula(R.thumb, L, rnd); },
      () => { mesh = strikeMesh(L, rnd, { area: D.area * q.area, chips: Math.round(D.chips * q.chips), rushDur: RUSH.ms / T.shatter, hero }); S.mesh = { split: mesh.split, shards: mesh.shards, chips: mesh.chips }; },
      () => { S.runes = runePlan(L, rnd, T); for (let i = 0; i < D.streaks * (q.chips < 1 ? 0.6 : 1); i++) { const d = rnd.normal() * 83 * L.S; S.streaks.push({ d, u: rnd.in(-0.5, 0.9), l: rnd.in(0.08, 0.5), w: rnd.in(0.4, 2) * Math.exp(-Math.abs(d) / 143), a: rnd.in(0.25, 0.95), v: rnd.in(0.5, 1.6) }); } },
      () => { G.big ??= geometry(prog.shard, SHARD_LAYOUT, FLOATS); G.small ??= geometry(prog.shard, SHARD_LAYOUT, FLOATS); G.big.fill(mesh.big, gl.STATIC_DRAW); G.small.fill(mesh.small, gl.STATIC_DRAW); mesh = null; },
      () => { const t = new Uint8Array(2048); t.set(tearRow(rnd), 0); t.set(tearRow(rnd), 1024); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.tear); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 2, gl.RED, gl.UNSIGNED_BYTE, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.bindTexture(gl.TEXTURE_2D, null); }];
    S.safety = view.setTimeout(finish, totalOf(T) + 4000); // 畫面停了（切走、換圖）也一定把介面還回去
    call(env.vibrate, 12); return { tempo: Object.keys(TEMPO).find(k => TEMPO[k] === plan) ?? 'std', word: T.word > 0, seed, line: L };
  }
  let ice = null; // 畫面現在是誰定格的。萬一那一刀沒收就被換掉，frozen 靠它把畫面和介面還回去，不會一直黑著
  function thaw(s = S) { if (!s) return; if (s.finger && !s.skip) finger.stop(); ice = null; s.unfreeze?.(); s.unfreeze = null; s.scene = null; dropEdge(); /* 合上之後不再有負片 */ if (s.own) { gl.deleteTexture(s.own); s.own = null; s.ownBytes = 0; } s.showHud?.(); s.showHud = null; dropHero(); }
  function finish() { if (!S) return; const kept = S.refused, spentOne = S.mode === 'run' && !kept; view.clearTimeout(S.safety); skipper.hide(); dropShot(); thaw(); finger?.stop(); if (S.hidden) call(env.heroHide, false); S = null; settle(1); spent++; call(env.onEnd); if (spentOne) round(); if (R) { if (level >= STRIKE.preload) loadNebula(); rest(); } tell(); if (kept) watchOn(); } // 演完、換圖、切走、出錯：負片立刻沒有（不收放），下一格就是彩色。換下一輪的星雲（不重複）
  // 合上那一刻：傷害資料對得上才演（各段相加＝總和），演的位置照怪現在在哪、由起筆往收筆
  function hit() {
    if (S.hit) return; S.hit = true; S.hitAt = now(); S.next = 0; call(env.vibrate, [18, 24, 46]); const data = S.refused ? null : S.data !== undefined ? S.data : env.onHit ? call(env.onHit, strikeTargets(call(env.mobs) ?? [], S.L), S.L) : undefined; if (data !== undefined) { S.data = data; play(data); } // undefined＝結果還在路上：等 result()
  }
  function play(data) { // 結果到了：傷害數字、中文總傷害。比合上晚到幾毫秒，後面就順延幾毫秒
    const L = S.L, bad = data ? badDamage(data) : null, late = now() - S.hitAt; if (bad) console.warn('[odin-strike] damage', bad); const good = data && !bad, from = sumAt(S.T); S.hitAt = now(); S.played = true; S.roll = S.T.roll;
    S.text = good && R?.digits ? totalText(data.total) : ''; const move = (S.text ? late : -S.T.sum); S.T = { ...S.T, roll: S.T.roll + (S.text ? late : 0), sum: S.text || S.finger ? S.T.sum : 0 }; for (const r of S.runes ?? []) if (r.at >= from) r.at = Math.max(from, r.at + move); // 沒有總傷害：跳過那一拍，直接接癒合
    if (good) S.numbers = planNumbers(data, (call(env.mobs) ?? []).map(m => ({ id: m.id, x: m.x, y: m.y, tw: m.tw, u: onLine(L, m.x, m.y).u })), rng(S.seed ^ 0x5bd1e995), { roll: S.T.pops ?? S.roll, startMs: S.T.stun ?? STRIKE.stunMs, S: L.S });
    call(env.onPlay);
  }
  function numbers() { // 數字：到時間的叫一次 onNumber（聲音、怪的反應），再一次畫完
    const P = S.numbers; if (!P) return; const t = now() - S.hitAt, L = S.L; while (!S.skip && S.next < P.list.length && P.list[S.next].at <= t) { call(env.onNumber, P.list[S.next], S.next / P.list.length, S.finger); S.next++; }
    if (!R.numbers) return; quads ??= new Float32Array(NUM.quads * NUM.floats); const { n, live } = numberQuads(P, t, R.numbers.rects, { S: L.S * (S.T.small ?? 1), calm: S.reduced, dim: S.text ? (t - S.roll) / TOTAL.fadeMs : 0 }, quads); S.live = live; most = Math.max(most, live); if (!n) return;
    const G = R.geo.number ??= geometry(prog.number, [['aBox', 4], ['aRot', 1], ['aRect', 4], ['aLook', 3]], NUM.floats, 1); shade(prog.number, { uRes: [L.W, L.H], uAtlas: [ATLAS.w, ATLAS.h], uTex: { unit: 0, tex: R.numbers.tex } }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); G.fill(quads.subarray(0, n * NUM.floats)).draw(gl.TRIANGLE_STRIP);
  }
  const span = name => { const T = S.T; return { cut: T.cut, shatter: T.shatter * RUSH.at, second: T.shatter * (1 - RUSH.at), join: T.join, seal: T.roll, total: T.sum }[name] ?? 0; }, say = name => { if (mute()) return; if (!S.said[name]) { S.said[name] = true; call(env.sound, name, S.T ? span(name) : 0); } }; // 聲音由畫面的那一刻觸發，附上這一拍多長
  const mute = () => S.finger && !S.skip; // 指滅：整支聲音已經混好，斷界的打擊聲都不出
  function pace(ms) { slow.push(ms); if (slow.length > 8) slow.shift(); if (slow.length === 8 && [...slow].sort((a, b) => a - b)[4] > STRIKE.slowMs && tier < 2) { tier = Math.max(tier, std()) + 1; lowered = now(); slow.length = 0; } } // 連續慢：降一級（先減碎片，再減視差層）；忙完會回來（look）

  // 介面貼進留著的那一幀：借它當一次繪製目標；小貼圖用完就刪
  function composeHud(scene, W, H) {
    const roots = (call(env.hud) ?? []).filter(el => el?.isConnected); if (!roots.length) return; const b = env.size(), fb = gl.createFramebuffer(), scale = Math.min(3, W / b.w); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0); gl.viewport(0, 0, W, H); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const parts = roots.flatMap(el => { const r = el.getBoundingClientRect(); return r.width * r.height > 0.35 * b.w * b.h ? [...el.children] : [el]; }); // 滿版的容器（名字、血條疊層）一個個孩子畫，不開滿版小畫布
    for (const el of parts) { const p = call(hud.paint, el, scale); if (!p) continue; let t = null; try { t = texture(p.canvas, { premultiply: true }); shade(prog.sprite, { uRes: [b.w, b.h], uBox: [p.x - b.left, p.y - b.top, p.w, p.h], uFlip: 0, uNeg: 0, uK: 1, uTex: { unit: 0, tex: t } }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } finally { if (t) gl.deleteTexture(t); p.canvas.width = p.canvas.height = 0; } }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); S.showHud = hideHud(roots);
  }
  function cutHero(W, part, up = 1.35, down = AURA_DOWN) { // 主角單獨畫進一張小貼圖（最多 2 倍像素密度、每邊最多 1600 點：鏡頭很近就降密度，不能不畫——這時場景裡的他已經藏起來了）
    const h = call(env.hero), b = box(); if (!h || !env.heroDraw) return; const bw = Math.ceil(h.h * 1.9), bh = Math.ceil(h.h * (up + down)), k = Math.min(2, W / b.w, 1600 / bw, 1600 / bh), x = h.x - bw / 2, y = h.y - h.h * up, w = Math.ceil(bw * k), hh = Math.ceil(bh * k); if (!(w > 0 && hh > 0)) return;
    const old = part !== 'back' && R.hero?.w === w && R.hero.hh === hh ? R.hero : null, tex = old?.tex ?? gl.createTexture(), fb = old?.fb ?? gl.createFramebuffer(); if (!old) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, hh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); setTex(gl.LINEAR); } gl.bindFramebuffer(gl.FRAMEBUFFER, fb); if (!old) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.viewport(Math.round(-x * k), Math.round(-(b.h - y - bh) * k), Math.round(b.w * k), Math.round(b.h * k)); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); call(env.heroDraw, gl, part); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (part === 'back') { gl.deleteFramebuffer(fb); return tex; } if (!old) dropHero(); R.hero = { tex, fb, w, hh, box: [x, y, bw, bh], bytes: w * hh * 4 }; return tex;
  }

  // ---- 畫 ----
  const lineU = L => ({ uRes: [L.W, L.H], uT: L.t, uN: L.n, uLine: { unit: 3, tex: R.line }, uInk: S?.inked ? 1 : 0 });
  const fill = rgba => { shade(prog.ink, { uRes: [S.L.W, S.L.H], uFill: rgba, uSheet: [1, 1, 1, 1] }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
  function words(q, { zoom = 1, x: dx = 0, y: dy = 0, glow = 1, inv = 0 } = {}) { // 六個水墨大字：後砸的蓋在先砸的上面
    const L = S.L; gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (let i = 0; i < 6; i++) { const p = wordPose(i, q, L); if (!p) continue; shade(prog.ink, { uRes: [L.W, L.H], uFill: [0, 0, 0, 0], uSheet: [INK.cell, INK.w, INK.h, INK.out], uSoft: 0, uPass: 0, uWipe: [0, 0, 0, 0], uCell: [i % 3 * INK.cell, Math.floor(i / 3) * INK.cell], uBody: [p.bx, p.by], uPose: [L.W / 2 + (p.x - L.W / 2) * zoom + dx, L.H / 2 + (p.y - L.H / 2) * zoom + dy, p.kx * zoom, p.ky * zoom], uRot: p.a, uHot: p.hot, uGlow: glow, uInv: inv, uUnit: L.S * UNIT, uTex: { unit: 0, tex: R.words } }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  }
  const sumMs = ms => ms - sumAt(S.T), sumOut = ms => clamp((sumMs(ms) - S.T.sum + TOTAL.outMs) / TOTAL.outMs); // 中文總傷害：這一拍過了幾毫秒、退場掃掉幾成
  function total(ms) { // 同一支字圖著色器；整串字先畫完白光白邊、再畫墨
    const L = S.L, out = sumOut(ms), wide = 330 * L.S, mid = totalMid(L.W, L.S), at = mid[0] * L.t[0] + mid[1] * L.t[1]; gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); if (R.neb && !mute()) bloom(ms, [out, at - wide, 1 / (wide * 2)]);
    for (const pass of [1, 2]) for (let i = 0; i < S.text.length; i++) { const p = totalPose(S.text, i, S.reduced ? 1e4 : sumMs(ms), L); if (!p) continue; shade(prog.ink, { uRes: [L.W, L.H], uT: L.t, uFill: [0, 0, 0, 0], uSheet: [DIGIT_SHEET.cell, DIGIT_SHEET.w, DIGIT_SHEET.h, DIGIT_SHEET.out], uCell: [p.g % 4 * DIGIT_SHEET.cell, Math.floor(p.g / 4) * DIGIT_SHEET.cell], uBody: [p.bx, p.by], uPose: [p.x, p.y, p.k, p.k], uRot: p.a, uHot: p.hot, uGlow: p.alpha, uPass: pass, uInv: 0, uSoft: p.soft, uWipe: out > 0 ? [out, at - wide, 1 / (wide * 2), 0] : [0, 0, 0, 0], uUnit: L.S * UNIT, uTex: { unit: 0, tex: R.digits } }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  }
  function bloom(ms, wipe) { // 字背後的星雲（odin-strike-total.mjs）：這一刀的那一張，已經在顯示卡裡
    const L = S.L, seed = (S.seed >>> 8) % 1000 / 1000, b = bloomAt(S.text, sumMs(ms), L, S.puffs ??= bloomPuffs(rng(S.seed ^ 0x2545f491)), S.reduced || std() > 0);
    if (b.dust > 0.004) { shade(prog.dust, { uRes: [L.W, L.H], uAt: b.dustAt, uGo: [b.dustIn, b.dust, seed, L.S], uTone: R.tone }); gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, BLOOM.dust); }
    if (b.k <= 0.004) return; const r = 0.001015 / L.S, a = seed * TAU, c = Math.cos(a) * r, s = Math.sin(a) * r;
    shade(prog.bloom, { uRes: [L.W, L.H], uT: L.t, uNeb: { unit: 1, tex: R.neb }, uNebM: { m2: [c, s, -s, c] }, uNebO: R.thumb.core, uAt: b.at, uGo: [b.open, b.age, b.k, seed], uPuff: { v4: b.puffs }, uWipe: wipe, uUnit: L.S }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function person({ z = 1, x = 0, y = 0, neg = 0, inv = 0, k = 1 } = {}) { // 主角那一小張
    if (!R.hero) return; const { W, H } = S.L, [bx, by, w, h] = R.hero.box; shade(prog.sprite, { uRes: [W, H], uBox: [W / 2 + (bx - W / 2) * z + x, H / 2 + (by - H / 2) * z + y, w * z, h * z], uFlip: 1, uNeg: neg, uInv: inv, uK: k, uTex: { unit: 0, tex: R.hero.tex } }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function ink() { // 劈開的那一刻：把主角和字寫進留著的那一幀 → 板子和碎片上都帶著字的殘骸
    S.inked = true; const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, S.scene, 0); gl.viewport(0, 0, S.sw, S.sh); gl.disable(gl.DEPTH_TEST); person(); words(S.T.word, { glow: 0.3 }); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); edges(S.scene);
  }
  function strip(points, half) { // points：[x, y, 芯寬] → 一條三角帶的頂點
    const data = new Float32Array(points.length * 8);
    points.forEach(([x, y, w], i) => { const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * half, ny = dx / l * half; data.set([x + nx, y + ny, 1, w, x - nx, y - ny, -1, w], i * 8); }); return data;
  }
  const BAND = [['aPos', 2], ['aV', 1], ['aW', 1]];
  function ribbon(points, k, half, dir = null, ms = 0) {
    const G = R.geo.blade ??= geometry(prog.blade, BAND, 4), data = strip(points, half), b = box(); const px = gl.drawingBufferWidth / b.w; shade(prog.blade, { uRes: [b.w, b.h], uK: k, uHalf: half, uFlow: dir ? [dir[0] * 0.021 / px, -dir[1] * 0.021 / px, ms * 0.0105] : [0, 0, 0] }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); G.fill(data).draw(gl.TRIANGLE_STRIP);
  }
  // 刀線的查表：放手後分幾幀算（靜、砸字時還用不到），劈開前一定算完
  function chores(all) { if (all) while (S.todo.length) S.todo.shift()(); else if (S.todo.length) { S.todo.shift()(); return; } lineRows(all ? TABLE.h : 16); }
  function lineRows(rows) { const T = S.rows; if (T >= TABLE.h) return; const n = Math.min(rows, TABLE.h - T), L = S.L; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.line); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, T, TABLE.w, n, gl.RGBA, gl.FLOAT, lineTable((x, y) => onLine(L, x, y), L.W, L.H, T, n)); gl.bindTexture(gl.TEXTURE_2D, null); S.rows = T + n; }
  const bladePoints = (L, width, reach = 1) => { const out = [], n = L.path ? 110 : 40, lo = mix(L.drawn[0], -0.32, reach), hi = mix(L.drawn[1], 1.32, reach); for (let i = 0; i <= n; i++) { const q = i / n; out.push([...linePoint(L, mix(lo, hi, q)), width * Math.sin(Math.PI * q) ** (L.path ? 0.8 : 1.4) * L.S + 0.33]); } return out; }; // 從手指畫到的那一段往兩端衝出畫面
  function streaks(L, f, ms) {
    const G = R.geo.streak ??= geometry(prog.streak, [['aPos', 2], ['aK', 4]], 6), out = [], pad = 7;
    for (const s of S.streaks) { const u = s.u + s.v * (1.1 * (1 - Math.exp(-(ms - cutAt(S.T)) / 380)) + (ms - cutAt(S.T)) / 9000), len = s.l * f.streak; if (len < 0.01) continue; const h = s.w * L.S + pad, parts = L.path ? 8 : 1; for (let i = 0; i < parts; i++) for (const [e, v] of [[0, 1], [0, -1], [1, 1], [1, 1], [0, -1], [1, -1]]) { const k = (i + e) / parts, c = linePoint(L, u + len * k, s.d + h * v); out.push(c[0], c[1], k * 2 - 1, h * v, s.w * L.S, s.a * f.streak); } }
    shade(prog.streak, { uRes: [L.W, L.H] }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); G.fill(new Float32Array(out)).draw();
  }
  function runes(L, ms) {
    if (!R.runes) for (const job of runeJobs()) job(); const G = R.geo.rune ??= geometry(prog.rune, [['aPos', 2], ['aUv', 2], ['aA', 2]], 6), out = [], C = 1 / 5;
    for (const r of S.runes) { const p = runeAt(r, L, ms); if (!p || p.alpha < 0.01) continue; const h = p.size * (102.4 / 58) / 2, c = Math.cos(p.a) * h, s = Math.sin(p.a) * h, u = (r.g % 5) * C, v = Math.floor(r.g / 5) * C; for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]]) out.push(p.x + c * x - s * y, p.y + s * x + c * y, u + (x + 1) / 2 * C, v + (y + 1) / 2 * C, p.alpha, r.lod); }
    if (!out.length) return; shade(prog.rune, { uRes: [L.W, L.H], uTex: { unit: 0, tex: R.runes } }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); G.fill(new Float32Array(out)).draw();
  }
  function paint(scene, ms) { // 畫到目前綁著的目標（已設好 viewport）
    const L = S.L, f = strikeFrame(ms, S.T), q = lod(), LU = { ...lineU(L), uEdge: EDGE }, uScene = { unit: 0, tex: scene }, F = STRIKE.focal * L.S; gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    if (!f.frozen || S.reduced) {
      const on = !S.reduced; if (!scene) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } shade(prog.live, { ...LU, ...(scene ? { uScene } : {}), uMix: scene ? 1 : 0, uShockR: f.shockR * L.S, uShockA: on ? f.shockA : 0, uSeam: f.seam, uGold: S.reduced ? 0.7 * smooth(0, 200, ms) * (1 - smooth(sealAt(S.T) + 500, sealAt(S.T) + 1100, ms)) : f.gold, uFrom: on ? mix(-0.4, 0.55, f.healed) : -0.4, uTo: on ? mix(1.4, 0.55, f.healed) : 1.4, uDim: on ? f.dim : 0, uFlash: on ? f.flash : 0, uZoom: on && scene ? f.punch : 1, uShift: scene ? [quake(ms).x, quake(ms).y] : [0, 0] }); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (S.reduced) ribbon(bladePoints(L, 2.5), 1 - smooth(120, 700, ms), (L.path ? 54 : 150) * L.S); else runes(L, ms); return;
    }
    const lead = ms < cutAt(S.T), jolt = f.word < 0 ? { x: 0, y: 0, zoom: 0 } : wordShake(f.word, S.T.word, L.S), zoomed = f.zoom + jolt.zoom, inv = f.invert ? 1 : 0; // 黑白反轉的那一下，每一層自己反（刀線那時不畫）
    if (lead) { shade(prog.still, { ...LU, uScene, uNeg: 1, uZoom: zoomed, uShift: [jolt.x, jolt.y], uInv: f.invert ? 0.6 : 0 }); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    else {
      // 劈開那一下整張重震（板子、碎片、裂縫後面、刀光、主角一起挪，接縫不會錯開）。定格時原廠的鏡頭不更新，Camera.setQuake 看不到，所以在這裡挪。照短的那一邊算：橫著拿就換成左右為主
      const wide = S.w > S.h, unit = Math.min(S.w, S.h), jar = quakeAt(QUAKES.rift, (ms - cutAt(S.T)) / 1000, { aspect: Math.max(S.w, S.h) / unit, calm: S.calm }); if (jar) { const w = Math.ceil(S.w * jar.scale) + 2, h = Math.ceil(S.h * jar.scale) + 2; gl.viewport(Math.round((S.w - w) / 2 + (wide ? jar.y : jar.x) * unit), Math.round((S.h - h) / 2 - (wide ? jar.x : jar.y) * unit), w, h); }
      const calm = 1 - 0.75 * L.bend, force = 0.72 + 0.56 * L.power, sl = f.slide * force * L.S * calm, open = 44 * f.open * (0.85 + 0.35 * L.power) * L.S, par = call(env.tilt) ?? [0, 0], n = S.neb, neb = { uNeb: { unit: 1, tex: R.neb ?? R.dark }, uNebM: { m2: n.M }, uNebO: n.o, uTint: [n.expo, n.expo, n.expo], uTone: R.tone };
      shade(prog.space, { ...LU, ...neb, uTime: ms / 1000, uZ: f.z, uGlow: 0.28, uLayers: q.layers, uWide: 0.46 * Math.min(L.W, L.H) * f.spread, uGain: (0.35 + 0.65 * f.spread) * (1 - f.dark), uPar: [par[0] + L.t[0] * f.z * 0.55 - f.yaw * 6, par[1] + L.t[1] * f.z * 0.55 + f.roll * 5] }); gl.drawArrays(gl.TRIANGLES, 0, 3);
      const mid = linePoint(L, 0.5), C = [-1, 1].map(k => [mid[0] + L.n[0] * k * 231 * L.S, mid[1] + L.n[1] * k * 231 * L.S]), rot = [euler(-0.05 * f.slide, 0.06 * f.slide, 0.022 * f.slide), euler(0.03 * f.slide, -0.05 * f.slide, -0.022 * f.slide)], tr = [-1, 1].map(k => [k * sl * (13 * L.n[0] + 15 * L.t[0]), k * sl * (13 * L.n[1] + 15 * L.t[1]), k * -30 * sl]);
      // 斷開那一下整體往刀向錯開、鏡頭反向小轉（板子看得出是立體的）、大塊掠過時震一下：併進兩截的旋轉與位移
      const cam = euler(0.5 * f.yaw * -L.t[1], 0.5 * f.yaw * L.t[0] + f.yaw, -f.roll * Math.sign(L.arc || 1)), cx = L.W / 2, cy = L.H / 2, shx = Math.sin(ms * 0.21) * f.shake * L.S, shy = Math.cos(ms * 0.27) * f.shake * L.S;
      [0, 1].forEach(i => { const k = i ? 1 : -1, v = [C[i][0] - cx + tr[i][0] + k * f.jolt * 30 * force * calm * L.S * L.t[0], C[i][1] - cy + tr[i][1] + k * f.jolt * 30 * force * calm * L.S * L.t[1], tr[i][2]], w = [0, 1, 2].map(a => cam[a] * v[0] + cam[3 + a] * v[1] + cam[6 + a] * v[2]); tr[i] = [w[0] + cx - C[i][0] + shx, w[1] + cy - C[i][1] + shy, w[2]]; rot[i] = mul3(cam, rot[i]); });
      const plate = { uTone: R.tone, uTear: { unit: 2, tex: R.tear }, uOpen: open, uNegR: f.negR * L.S, uTearPx: 26 * L.S, uSeed: S.seed % 97 };
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (f.beat === 'cut') { for (const k of [1, 0]) { shade(prog.half, { ...LU, uScene, ...plate, uC: C[k], uR: { m3: rot[k] }, uTr: tr[k], uF: F, uZoom: f.zoom, uSide: k ? 1 : -1, uFront: f.front }); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } }
      const shard = { ...LU, ...neb, ...plate, uScene, 'uHR[0]': { m3: new Float32Array([...rot[0], ...rot[1]]) }, 'uHT[0]': { v3: tr.flat() }, 'uHC[0]': { v2: C.flat() }, uF: F, uPeel: f.peel, uDrift: f.drift, uBack: f.back, uSpray: f.spray, uZoom: f.zoom, uSoft: q.soft, uLit: 1 - f.dark }, G = R.geo;
      if (f.beat !== 'cut') { shade(prog.shard, shard); G.big.draw(gl.TRIANGLES, 0, S.mesh.split); }
      shade(prog.shard, shard); G.small.draw();
      if (f.beat !== 'cut') { shade(prog.shard, shard); G.big.draw(gl.TRIANGLES, S.mesh.split, G.big.n - S.mesh.split); }
      streaks(L, f, ms);
    }
    const early = lead ? f.reach : 1, wide = 2.55 * f.lineW, lit = f.line * (f.word < 0 ? 1 : 0.75), flow = lead ? Math.min(ms, S.T.still + S.T.word) : ms, also = lit * (lead ? 1 : 1 - smooth(0, 220, ms - cutAt(S.T))); // also：畫面只沿著本體那條裂開，另外的刀光那時就退掉
    if (!inv) { ribbon(bladePoints(L, wide, early), lit, (L.path ? 54 : 150) * L.S, L.t, flow); if (also > 0.01) for (const p of S.more(wide, early)) ribbon(p, also, S.wide * L.S, L.t, flow); }
    // 主角：平常疊在最前面；有招式名稱時，砸字到劈開這段和畫面同一層（被字蓋住、一起被劈開，照 v10），碎開後才又清楚浮現在前面
    if (f.shown > 0) { const z = lead ? zoomed : mix(1.012, 1, 1 - Math.min(1, f.back)); person({ z, x: jolt.x, y: jolt.y, neg: lead ? smooth(0, 180, ms) : f.hero, inv, k: f.shown }); }
    if (f.word >= 0) { gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); const deep = 0.38 * clamp((f.word - WORD.at[4]) / 80); if (deep > 0 && !inv) fill([0, 0, 0, deep]); words(f.word, { zoom: zoomed, x: jolt.x, y: jolt.y, inv }); }
    if (!lead) gl.viewport(0, 0, S.w, S.h);
  }
  function drawing(c, scene) { // 拖曳中：主角以外整個世界停在負片，光縫留在手指走過的路上；放棄時光縫從尾巴縮回去、負片收回主角
    const b = box(), k = S.fade ? 1 - smooth(0, S.gone ? 260 : 170, now() - S.fade) : 1, u = Math.min(b.w, b.h) / 430, t = now() / 1000, all = pathLength(S.pts); if (c) pulse(c, scene);
    gl.disable(gl.DEPTH_TEST); if (S.pts.length < 2 || all < 3) return;
    const step = Math.max(5 * u, all / 220), raw = resample(S.pts, step), sigma = 9 * u / step, xs = blur(raw.map(p => p[0]), sigma, true), ys = blur(raw.map(p => p[1]), sigma, true), n = raw.length, from = Math.floor(n * (1 - k)), m = n - from; if (m < 2) return;
    const wide = (2.6 + 3.4 * Math.min(1, all / (230 * u))) * u * (0.35 + 0.65 * k), pts = Array.from({ length: m }, (_, i) => { const q = i / (m - 1); return [xs[from + i], ys[from + i], wide * Math.min(1, q * 2.2) ** 0.62 * Math.sqrt(Math.max(0, 1 - clamp((q - 0.88) / 0.12) ** 2.2))]; }), half = 34 * u;
    const G = R.geo.seam ??= geometry(prog.seam, BAND, 4); shade(prog.seam, { uRes: [b.w, b.h], uK: k, uHalf: half, uTime: t % 600, uTone: R.tone, uNeb: { unit: 1, tex: R.neb ?? R.dark } }); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); G.fill(strip(pts, half)).draw(gl.TRIANGLE_STRIP);
    const out = []; for (let i = 0; i < 46; i++) { const h = v => { const q = Math.sin(i * 127.1 + v * 311.7) * 43758.5453; return q - Math.floor(q); }, f = h(1); if (f * 900 * u > all) continue; const v = (t * (0.5 + 0.45 * h(2)) + h(3)) % 1, at = clamp(f * 900 * u / step - from, 1, m - 1), j = Math.floor(at), p = pts[j], q = pts[j - 1], l = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1, tx = (p[0] - q[0]) / l, ty = (p[1] - q[1]) / l, d = (h(4) < 0.5 ? -1 : 1) * (wide + (14 + 38 * h(5)) * v * u), x = p[0] - ty * d + tx * 10 * v * u, y = p[1] + tx * d + ty * 10 * v * u - 12 * v * u, r = (1.2 + 1.8 * h(6)) * (1 - v) * u, g = (1 - v) ** 1.2 * k; for (const [e, s] of [[-1, 1], [-1, -1], [1, 1], [1, 1], [-1, -1], [1, -1]]) out.push(x + tx * e * r * 2.4 - ty * s * (r + 5), y + ty * e * r * 2.4 + tx * s * (r + 5), e, s * (r + 5), r, g); } // 光屑從縫的兩側飄出來
    if (out.length) { const C = R.geo.streak ??= geometry(prog.streak, [['aPos', 2], ['aK', 4]], 6); shade(prog.streak, { uRes: [b.w, b.h] }); gl.blendFunc(gl.ONE, gl.ONE); C.fill(new Float32Array(out)).draw(); }
  }
  // ---- 負片的擴開與收回 ----
  // 圓心與目標環多大（odin-strike-ready.mjs goalAt）；full：蓋滿畫面要擴多遠（離最遠的角，留給不整齊的邊）
  function middle() { const b = box(), g = goalAt(call(env.hero) ?? { x: b.w / 2, y: b.h / 2, h: 0 }, b.w, b.h); return { ...g, goal: g.r, short: Math.min(b.w, b.h), full: 1.4 * Math.max(...[[0, 0], [b.w, 0], [0, b.h], [b.w, b.h]].map(([p, q]) => Math.hypot(p - g.x, q - g.y))) }; }
  // 主角的遮罩：場景剛畫完、後製還沒開始時，把主角（和擋在前面的怪、身上的星雲）再畫一次進一張小貼圖。深度用「還沒畫任何人之前」的那份（keep）：被樹和房子擋住的地方照樣擋住；
  // 不能用畫完之後的，怪的圖是像素圖，深度的邊是一格一格的，主角會被切出鋸齒（正式機 12/23）。場景直接畫在畫面上時（沒有後製）拿不到深度，就不判斷遮擋
  let mask = null, masked = null; // mask { tex, fb, rb, w, h, kind }：左右兩半各 w 寬；masked：這一格的 { tex, box: css px, span }
  let lean = Boolean(env.lean), kept = null, thin = null; // 省的做法（outline）：kept 留下來的深度 { fb, rb, …, t 幾時留的, at 場景的哪一塊 }；thin 剛好裝得下主角的剪影
  const scrap = s => { if (s) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fb); gl.deleteRenderbuffer(s.rb); } return null; };
  function dropMask() { mask = scrap(mask); kept = scrap(kept); thin = scrap(thin); masked = null; dropFlat(); dropOwn(); dropEdge(); }
  function sheet(s, w, h, kind, parts = 1) { // 裝得下 w × h 的小圖（parts 幾份並排；0＝只要深度）：夠大就沿用。大小取 64 的倍數：鏡頭慢慢拉近時不用每格重建
    if (s && s.w >= w && s.h >= h && s.kind === kind) return s; scrap(s); const W = Math.ceil(w / 64) * 64, H = Math.ceil(h / 64) * 64, all = W * Math.max(1, parts), q = { tex: parts ? gl.createTexture() : null, fb: gl.createFramebuffer(), rb: gl.createRenderbuffer(), w: W, h: H, kind };
    if (parts) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, q.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, all, H); setTex(gl.LINEAR); gl.bindTexture(gl.TEXTURE_2D, null); } gl.bindRenderbuffer(gl.RENDERBUFFER, q.rb); gl.renderbufferStorage(gl.RENDERBUFFER, kind, all, H); gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, q.fb); if (parts) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, q.tex, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, q.rb); return q;
  }
  function depthKind(fb) { // 深度只能搬到同一種格式，直接問幾位元：Legacy 的緩衝 16（PostProcess.js:283）、景深的貼圖 24（odin-dof.mjs）、手機沒有後製的格也是 24（odin-rbl-post-lazy.mjs：頂替畫布的深度）。每格問也不用等：odin-gfx.mjs trackGlState 記著答案，深度真的換過才去問瀏覽器
    return fb && gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE) === 24 ? gl.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT16; }
  function region() { // 主角的框在場景那張緩衝的哪一塊；沒有主角、版面不對＝null
    const h = call(env.hero), b = box(); if (!h || !env.heroDraw) return null; const from = gl.getParameter(gl.FRAMEBUFFER_BINDING), [W, H] = from ? call(env.postSize) ?? [gl.drawingBufferWidth, gl.drawingBufferHeight] : [gl.drawingBufferWidth, gl.drawingBufferHeight], kx = W / b.w, ky = H / b.h;
    const x0 = clamp(Math.floor((h.x - h.h * 0.95) * kx), 0, W), x1 = clamp(Math.ceil((h.x + h.h * 0.95) * kx), 0, W), y0 = clamp(Math.floor((h.y - h.h * 1.4) * ky), 0, H), y1 = clamp(Math.ceil((h.y + h.h * AURA_DOWN) * ky), 0, H);
    return x1 - x0 >= 4 && y1 - y0 >= 4 ? { from, W, H, kx, ky, x0, x1, y0, y1 } : null; // 畫布藏起來的時候版面是 0×0，算出來是 NaN（12/24 壓測頁）：一樣不做
  }
  const wipe = fb => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.disable(gl.SCISSOR_TEST); gl.depthMask(true); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); };
  function room() { // 備好遮罩、把深度搬進來（左半、右半各一份）
    masked = null; const q = region(); if (!q) return; const { from, W, H, kx, ky, x0, x1, y0, y1 } = q, w = x1 - x0, t = y1 - y0, low = H - y1; mask = sheet(mask, w, t, depthKind(from), 2); wipe(mask.fb);
    if (from) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from); for (const x of [0, mask.w]) gl.blitFramebuffer(x0, low, x0 + w, low + t, x, 0, x + w, t, gl.DEPTH_BUFFER_BIT, gl.NEAREST); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, from); gl.viewport(0, 0, W, H); masked = { tex: mask.tex, box: [x0 / kx, y0 / ky, w / kx, t / ky], span: [w / mask.w / 2, t / mask.h], at: [x0, low, w, t, W, H] };
  }
  const toss = () => { if (lean && gl.getParameter(gl.FRAMEBUFFER_BINDING) && !PostProcess.depthReaders?.some(f => f())) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); }; // 場景畫完了：深度趁還綁著先丟（同 odin-rbl-post-lazy.mjs render），不然一換畫布就整張存出去
  function maskHero(neg) { // neg 這一格有負片：前面的怪、身上的星雲也要；四種手勢沒有負片，只要主角的輪廓
    if (!masked) return; const [x0, low, w, t, W, H] = masked.at, from = gl.getParameter(gl.FRAMEBUFFER_BINDING); toss(); gl.bindFramebuffer(gl.FRAMEBUFFER, mask.fb); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.enable(gl.SCISSOR_TEST);
    for (const [part, x] of neg ? [['mask', 0], ['cloud', mask.w]] : [['hero', 0]]) { gl.scissor(x, 0, w, t); gl.viewport(x - x0, -low, W, H); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); call(env.heroDraw, gl, part); }
    gl.disable(gl.SCISSOR_TEST); if (lean) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); gl.bindFramebuffer(gl.FRAMEBUFFER, from); gl.viewport(0, 0, W, H); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
  // 等玩家出招（R-once，12/24；使用者：算一次、大家共用、隔一陣子才更新）：掛機會在這裡停幾小時。沒有負片的格，剪影只用來讓圈躲到主角後面，舊的做法卻每格在場景中途換兩次畫布留深度（手機的分塊顯示卡每次要把整張顏色和深度存出去、再讀回來），還把整團星雲再畫一遍、遮罩照星雲的大小開（沉浸時比螢幕還寬）。
  // 省的做法（預設開；關：網址 ?strike=old，或執行中 strike.lean = false）：貴的是留深度，一秒 12 次；剪影每格照這一刻的姿勢、位置重畫，但圖只有主角那麼大。真的有負片的格照舊。近鏡頭環直接畫在身上（over），剪影沒有用就不畫。
  // 深度一定要「還沒畫任何人」那一刻的，和舊的一樣。試過更省的，長相都會變：場景畫完才搬，裡面已經有他自己和怪，剪影缺一塊；原廠說沒擋（OccluderFade）就不看，可是它只看一條線，屋頂蓋住腳、樹葉蓋住頭都說沒擋；剪影也一秒 12 次，揮刀換姿勢的那幾格環會壓到臉上
  const strong = c => Boolean(c && (c.k > 0 || c.glow > 0)), KEEP_MS = 80, due = () => middle().over < 1 && (!kept || now() - kept.t >= KEEP_MS); // 80 比 60 格的五格少一點點：一秒剛好 12 次
  function stash() { // 留深度。場景直接畫在畫面上時（沒有後製）沒有深度可留；上一張還新（玻璃這一格剛好直接畫到畫布，見下面 sceneReaders）就先用著，下一格補
    const q = region(); if (!q?.from) { if (!q || !(kept && now() - kept.t < 500)) kept = scrap(kept); return; } const w = q.x1 - q.x0, t = q.y1 - q.y0, low = q.H - q.y1; kept = Object.assign(sheet(kept, w, t, depthKind(q.from), 0), { t: now(), at: [q.x0, low, q.x1, low + t] });
    gl.bindFramebuffer(gl.FRAMEBUFFER, kept.fb); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, q.from); gl.disable(gl.SCISSOR_TEST); gl.blitFramebuffer(...kept.at, 0, 0, w, t, gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, q.from);
  }
  function outline(c) {
    if (mask && (!c || heart.resting())) mask = scrap(mask); // 負片用的大遮罩（沉浸時約 45 MB）：休息中、節奏手勢都沒有負片，掛機會停在這裡幾小時，先還；真的要用時 room 再建
    masked = null; const q = middle().over < 1 ? region() : null; if (!q) return; const { from, W, H, kx, ky } = q;
    call(env.heroDraw, gl, c ? 'mask' : 'hero', ([l, t, r, b]) => { // 主角的圖記好了、還沒畫：這時才知道有多大
      const x0 = Math.max(q.x0, Math.floor(l * kx) - 2), x1 = Math.min(q.x1, Math.ceil(r * kx) + 2), y0 = Math.max(q.y0, Math.floor(t * ky) - 2), y1 = Math.min(q.y1, Math.ceil(b * ky) + 2), low = H - y1, w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0); toss(); thin = sheet(thin, w, h, kept?.kind ?? gl.DEPTH_COMPONENT16); wipe(thin.fb);
      if (kept) { const [a0, b0, a1, b1] = kept.at, i0 = Math.max(x0, a0), i1 = Math.min(x1, a1), j0 = Math.max(low, b0), j1 = Math.min(low + h, b1); if (i1 > i0 && j1 > j0) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, kept.fb); gl.blitFramebuffer(i0 - a0, j0 - b0, i1 - a0, j1 - b0, i0 - x0, j0 - low, i1 - x0, j1 - low, gl.DEPTH_BUFFER_BIT, gl.NEAREST); } }
      gl.viewport(-x0, -low, W, H); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); masked = { tex: thin.tex, box: [x0 / kx, y0 / ky, w / kx, h / ky], span: [w / thin.w, h / thin.h] };
    });
    if (masked) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); gl.bindFramebuffer(gl.FRAMEBUFFER, from); gl.viewport(0, 0, W, H); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
  // 這一格有沒有負片。場景畫到「還沒畫任何人」時接線端先叫 keep()：有負片才留深度；沒叫（或沒留到）就在後製前才留
  // main：現在畫的是主畫面。沉浸的子畫面、漫畫小格是同一格多畫一次（odin-hunt-stage.mjs second，跳過 PostProcess 的 prepare／render）：那一次不能留深度、不能換畫布範圍，不然小格裡的人會放大、跑位
  let ahead, main = false; const beatNow = () => (S?.mode === 'run' || wounded > 2 || !heart.busy() ? null : heart.at(now(), middle)), noting = () => S?.mode !== 'run' && gesture.scene(now()) !== null, keep = () => { if (!main) return; ahead = beatNow(); if (S?.mode !== 'run') masked = null; if (ahead || noting()) if (!lean || strong(ahead)) guard(room); else if (due()) guard(stash); }; // noting：有手勢在畫面上（圈從主角腳下、身上長出來，要躲到他後面）；定格時留著上一格的剪影
  (PostProcess.sceneReaders ??= []).push(() => S !== null || noting() || (heart.busy() && (!lean || !heart.resting() || due()))); // 這一格要不要場景留在貼圖裡（拿它的深度、借它放畫面）：不要的話乾玻璃就直接畫到畫布（odin-glass.mjs planChoice 'dry'）
  let edge = null; const EDGE = { unit: 4 }; // 負片輪廓線的小圖 { tex, fb, w, h }；單元 4 每幀都有人重綁（odin-gfx.mjs bindLight），借用完解綁就好
  function dropEdge() { if (edge) { gl.deleteTexture(edge.tex); gl.deleteFramebuffer(edge.fb); edge = EDGE.tex = null; } }
  function edges(scene, at = [0, 0], zoom = 1, most = 1.5) { // 每點讀畫面 12 次的那一步只在這裡做。會動的畫面每格一次；定格的畫面整刀兩次（留住那一幀、大字寫進去）。一個版面像素至少算 1.5 點，再粗就看得出差別：手機 3 倍的畫面減半＝四分之一的點。電腦 1 倍的：定格會慢慢推近，算 1.5 倍細；心跳照推近後的位置算（at、zoom），一點對一點就夠
    const b = box(), k = Math.min(most, Math.max(0.5, 1.5 * b.w / gl.drawingBufferWidth)), w = Math.ceil(gl.drawingBufferWidth * k), h = Math.ceil(gl.drawingBufferHeight * k); if (edge && (edge.w !== w || edge.h !== h)) dropEdge();
    if (!edge) { edge = { tex: gl.createTexture(), fb: gl.createFramebuffer(), w, h }; gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, edge.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, w, h); setTex(gl.LINEAR); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, edge.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, edge.tex, 0); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, edge.fb); gl.viewport(0, 0, w, h); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); shade(prog.edge, { uRes: [b.w, b.h], uScene: { unit: 0, tex: scene }, uC: at, uZoom: zoom }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); EDGE.tex = edge.tex;
  }
  function pulse(c, scene) { // 畫一格負片：圈外不動
    const b = box(), g = middle(); edges(scene, [g.x, g.y], c.zoom, 1); shade(prog.pulse, { uRes: [b.w, b.h], uScene: { unit: 0, tex: scene }, uEdge: EDGE, uHero: { unit: 1, tex: masked?.tex ?? null }, uBox: masked?.box ?? [0, 0, 0, 0], uSpan: masked?.span ?? [1, 1], uC: [g.x, g.y], uR: c.r, uAll: c.full ? 1 : 0, uK: c.k, uZoom: c.zoom, uSeed: c.seed % 97, uUnit: g.short / 430, uGlow: 0.20 * c.glow, uFlip: c.flip ?? 0, uCore: c.core ?? 0, uWave: c.wave ?? 1, ...ringU(c.ring, g) });
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, 3); if (dressed()) rings(c.ring); // 新外觀的環另外疊在負片上面
  }
  // 節奏手勢的外觀要的共同資料（odin-strike-notes-paint.mjs）；wake：命中的收尾，出招之後接著散（收圈散 0.7 秒；命中就出招的那四種 0.4 秒，壓在「靜」那一拍）。每一格都要叫，包括剛定格的那一格，不然會空一格、閃一下；要在 grab 之後，光才不會印進定格的圖
  const strokes = more => ({ gl, box: box(), t: now(), eco: call(env.quality) === 'eco', over: middle().over, look: style?.look, mask: masked, word: pop.box(), ...more });
  const wake = () => { rings(heart.ring(now())); const hit = gesture.scene(now())?.hit; if (hit) notes?.paint(strokes({ scene: { kind: hit.lay.kind, lay: hit.lay, hit, live: false } })); };
  // 抓節奏的環（q：odin-strike-ready.mjs ring）→ 著色器要的數字；有負片的格子併在 pulse 那一趟畫
  const runeH = (q, u) => 15 * u * clamp(Math.sqrt(q.edge / (q.goal || 1)), 0.9, 2), ringU = (q, g) => (q && !dressed() && R?.runes ? { uRing: 1, uGoal: [q.goal, q.band, q.goalA, q.hot], uShrink: [q.edge, q.edgeA, runeH(q, g.short / 430), 0], uGhost: [q.ghost, q.ghostA, 0, 0], uTint: q.tint ?? [1, 1, 1], uSide: q.side, uDark: q.dark, uOver: g.over, uSpin: now() / 90000 % 1, uBurst: q.burst, uRunes: { unit: 2, tex: R.runes } } : { uRing: 0 });
  function rings(q) { // 只有環的格子（空拍、省電、丙）：只畫環附近那一塊，不用留畫面的副本
    if (q && dressed()) { notes.ring(strokes({ q, at: middle(), kind: style.kind })); return; } if (!q || !prog.ring || !R?.runes) return; const b = box(), g = middle(), u = g.short / 430, h = runeH(q, u), far = Math.max(q.goalA || q.hot ? q.goal + q.band + 40 * u : 0, q.edgeA ? q.edge + h + 14 * u : 0, q.ghostA ? q.ghost + 14 * u : 0, q.burst >= 0 ? q.goal + 170 * u : 0); if (!(far > 0)) return; const m = S?.mode === 'run' ? null : masked;
    shade(prog.ring, { uRes: [b.w, b.h], uC: [g.x, g.y], uFar: far, uUnit: u, ...ringU(q, g), uHero: { unit: 1, tex: m?.tex ?? null }, uBox: m?.box ?? [0, 0, 0, 0], uSpan: m?.span ?? [1, 1] });
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  // 引導的短句：現在該做什麼、貼在哪。收圈的字在環和等級字的上面，手指擋不到；一句（一圈）只算一次位置
  let note = null, pin = null, ask = TIPS.slash; // note 為什麼沒出招 { text, until }；pin 這一句固定的位置 { key, v }；ask 按中之後叫他做什麼
  const waiting = () => !S && open && heart.mode() === 'beat' && !heart.resting(), why = text => { note = { text, until: now() + TIPS.ms }; }, fixed = (key, make) => (pin?.key === key ? pin : pin = { key, v: make() }).v;
  function guide(show) {
    const over = (text, lit = false, key = text) => holdTip.at(fixed(key, () => { const c = middle(), h = call(env.hero), b = box(); return [c.x, tipTop(c, h, pop.slot(h ?? { x: b.w / 2, y: b.h / 2, h: 0 }, c.y - c.r - 24))]; }), text, 0, lit);
    if (S?.mode !== 'run' && !(S?.fade && !grace) && heart.mode() === 'touch') { note = null; over(ask, true, pin?.key.startsWith('ring') ? pin.key : 'ring'); return; } if (note && S?.mode !== 'run' && now() < note.until && !call(env.hidden)) { over(note.text); return; } note = null; const lay = show?.live ? show.lay : null;
    if (waiting()) { const p = heart.phase(now()); over(wounded > 2 ? TIPS.slash : TIPS.ring, p?.turn >= 0 && Math.abs(p.dt) <= RHYTHM.great, `ring${p?.turn}`); return; }
    if (lay?.spots) { const n = show.deadAt === null ? show.dts.length : 0, text = TIPS.tap[n], at = lay.spots[n]; if (!text) { holdTip.at(null); return; } // 連點：跟著現在該點的那一個走
      holdTip.at(at, text, fixed(text, () => tapGap(lay, n, call(env.hero), box().w, box().h))); return; }
    pin = null; if (lay?.c) holdTip.at(show.ghost || (show.u === null && show.open) ? pressAt(lay) : null); else holdTip.at(null);
  }
  const aim = () => { const b = box(), c = middle(); return aimStroke([c.x, c.y], (call(env.mobs) ?? []).filter(m => m.prey !== false && m.x > 0 && m.x < b.w && m.y > 0 && m.y < b.h), b.w, b.h); };
  // 沒有任何後製在跑（玻璃、增強都關）時沒有緩衝可借：自己一張縮小的，跳完就刪
  let own = null; const dropOwn = () => { if (own) { gl.deleteTexture(own.tex); if (own.fb) gl.deleteFramebuffer(own.fb); own = null; } }; function ownScene() { const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, k = Math.min(1, Math.sqrt(OWN_PX / (W * H))), w = Math.round(W * k), h = Math.round(H * k); if (own && (own.w !== w || own.h !== h)) dropOwn(); if (!own) { own = { tex: gl.createTexture(), w, h }; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, own.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB8, w, h); setTex(gl.LINEAR); } return own; }
  function restore() { for (let i = 4; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); } gl.useProgram(null); gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.DEPTH_TEST); }
  let wounded = 0; // 負片連續出錯三次就不再跳（照樣可以出招）
  function guard(fn) { try { fn(); } catch (error) { console.error('[odin-strike]', error); wounded++; cancel(); restore(); } } // 特效自己出事：收掉、介面還原，遊戲照跑
  const beats = f => { if (f.word >= 0 && pop.shown()) pop.hide(); /* 第一個字砸下：等級字讓開，不壓在招式名稱上（命中就出招的那四種，字才跳 0.4 秒） */ if (f.word >= 0) WORD.at.forEach((at, i) => { if (f.word >= at + WORD.lag[i] && !S.said[`drum${i}`]) { S.said[`drum${i}`] = true; call(env.sound, 'drum', i); call(env.vibrate, 16); } }); if (f.beat === 'cut') say('cut'); else if (f.beat === 'shatter') { say('shatter'); if (f.rush) { say('second'); if (!S.shook) { S.shook = true; call(env.vibrate, [14, 40, 22]); } } } else if (f.beat === 'join') say('join'); else if (f.beat === 'sum' && S.text) sums(); else if (f.beat === 'heal') say('heal'); };
  function sums() { // 每落一個字一聲輕鼓，最後一個字＝重鼓＋岩漿噴發＋短震動
    const n = S.text.length, t = sumMs(now() - S.t0); for (let i = 0; i < n - 1; i++) if (t >= landAt(i, n) && !S.said[`digit${i}`]) { S.said[`digit${i}`] = true; call(env.sound, 'digit', i); } if (t >= landAt(n - 1, n) && !S.said.total) { say('total'); call(env.vibrate, [30, 30, 60]); }
  }

  // 定格中的一幀：不畫場景，只對留著的那一幀動刀。到合上的那一刻放開世界，同一幀就接著畫活的場景
  function frozen(tick, g, live) {
    if (S !== ice) { thaw(ice); live(tick, g); return; }
    const t = now(), ms = S.skip ? S.at : t - S.t0; if (S.last && !S.finger) pace(t - S.last); S.last = t; if (gl.drawingBufferWidth !== S.w || gl.drawingBufferHeight !== S.h) { finish(); live(tick, g); return; } // 畫布換了大小：留著的那一幀沒了
    if (S.finger) { fingered(ms, tick, g, live); return; }
    if (ms >= sealAt(S.T) || (!S.skip && call(env.danger))) { if (ms < sealAt(S.T)) { S.t0 = t - sealAt(S.T); S.brief = true; } thaw(); live(tick, g); return; } // 角色有危險：立刻合上
    guard(() => { const f = strikeFrame(ms, S.T), held = f.beat !== 'hold' ? 0 : f.invert ? 2 : 1; if (!S.skip) beats(f); if (S.T.word && !S.inked && ms >= cutAt(S.T)) ink(); chores(ms >= cutAt(S.T));
      if (!held || held !== S.held || S.skip) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, S.w, S.h); paint(S.scene, ms); wake(); S.held = held; } // 全部凍住（hold）：每一層都釘在同一個值、命中的光（最長 0.7 秒）也早散完了，只有最後黑白反轉換一次，所以同一張只畫一次。畫布這一格沒人動，瀏覽器就留著上一張
      if (S.skip) shoot(); else skipper.step(ms); restore(); S.frames++; });
    if (S?.skip) { thaw(); fadeHud(); live(tick, g); } // 世界馬上接著走，剛才那一張疊在上面淡掉；介面跟著淡進來
  }
  const fadeHud = () => { for (const el of call(env.hud) ?? []) el?.animate?.([{ opacity: 0, offset: 0 }], { duration: SKIP.outMs }); };
  // ---- 指滅（odin-finger-strike.mjs）：世界從放手停到光環開始收；傷害、總傷害、跳過、收據都走斷界的同一條路 ----
  function sums2(ms) { // 觸地扣血、數字、總傷害；回 true＝畫面上有字在動
    if (ms >= sealAt(S.T) && !S.hit) hit(); if (!S.played && ms >= sumAt(S.T)) play(null); const n = S.numbers && now() - S.hitAt < S.roll + 400, sum = S.text && ms >= sumAt(S.T) && ms < runesAt(S.T); return Boolean(n || sum);
  }
  function overlay(ms) { gl.disable(gl.DEPTH_TEST); numbers(); if (S.text && ms >= sumAt(S.T) && ms < runesAt(S.T)) total(ms); if (!S.skip) { if (!S.refused && ms < sumAt(S.T)) skipper.step(ms); else skipper.hide(); } }
  function fingered(ms, tick, g, live) {
    if (!S.skip && (call(env.danger) || !finger.alive())) { finish(); live(tick, g); return; } // 倒地、影片壞了：立刻收掉，傷害照伺服器的
    if (!S.skip && ms >= S.T.open) { ice = null; S.unfreeze?.(); S.unfreeze = null; S.scene = null; live(tick, g); return; } // 光環要收了：世界先動起來，底片還蓋著（after 接著畫）
    if (finger.bare()) { S.bare = true; try { call(env.bare, () => live(tick, g)); } finally { if (S) S.bare = false; } if (!S) return; guard(() => { const n = gl.drawingBufferWidth, k = Math.min(1, 512 / n); finger.ground(picture(Math.round(n * k), Math.round(gl.drawingBufferHeight * k), gl.MIRRORED_REPEAT), cutHero(n, 'back', 1.35, 0.15)); }); if (!S) { live(tick, g); return; } } // 第二格：同一個鏡頭再畫一次沒有人和怪的地圖，馬上被蓋掉
    guard(() => { const busy = sums2(ms); if (ms > 400 && pop.shown()) pop.hide(); if (finger.paint(ms / 1000, k => person({ k }), busy || S.busy || Boolean(S.skip) || ms < 750)) overlay(ms); else if (!S.skip) skipper.step(ms); S.busy = busy; if (ms < 750) wake(); if (S.skip) shoot(); restore(); S.frames++; });
    if (S?.skip) { finger.skip(); thaw(); fadeHud(); live(tick, g); } else if (!S) live(tick, g);
  }
  function picture(w, h, wrap) { const tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGB8, w, h); setTex(gl.LINEAR_MIPMAP_LINEAR, wrap); grab(tex, w, h); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.generateMipmap(gl.TEXTURE_2D); gl.bindTexture(gl.TEXTURE_2D, null); return tex; } // 現在的畫面 → 一張縮小的圖（要縮到很小看，所以帶各級縮圖）
  // 每幀場景開始前：暖機、收尾、這一幀先藏主角（主角另外畫）
  function before() {
    if (grace && !held && now() >= grace) { letGo(); why(TIPS.late); } // 按中了一直沒劃
    gesture.tick(now()); call(aura.brew);
    if (!level) call(env.asleep); // 神力 0 或還沒醒：接線端看一眼畫面好了沒
    if (S || !prep.step()) { const look = level >= STRIKE.preload ? bare() : null, i = warm.findIndex(p => p.ok()); if (look && notes.ready(look)) soak(look); else if (i >= 0) call(warm.splice(i, 1)[0].run); } // 沒在出招時一格備一件；都備完了才一支支畫第一次（驅動程式第一次畫才真的編）。外觀插隊：排在十幾支後面，開頁就滿神力的慢手機會等過期限、那一輪變舊環
    if (!S) return; if (S.mode === 'draw') { if (!S.fade && now() - S.moved > STRIKE.holdMs) letGo(); if (S.fade && now() - S.fade > (S.gone ? 270 : 170)) { S = null; if (!grace) call(env.onEnd); tell(); } return; }
    if (S.skip) return; const ms = now() - S.t0; if (ms >= totalOf(S.T)) { if (!S.refused && !S.reduced && !S.brief) skipper.watched(); finish(); return; } /* 從頭到尾演完才算看過 */ if (!S.reduced && !S.scene && ms < sealAt(S.T) && !S.tried) { S.hidden = true; if (!S.finger) call(env.heroHide, true); }
  }
  // 畫面 → 貼圖（同大小直接複製，不同大小用縮放）。電腦（DPR 不到 2）的畫布有 4 倍取樣，不准縮著 blit（貼圖留全黑，同 odin-glass-water-gl.mjs grab）：先原尺寸複製到 flat（會併成一般畫面），再從它縮。放畫面的貼圖一律 RGB：遊戲的畫布沒有 alpha，不准拷進 RGBA（odin-hunt-panes.mjs texture）
  let flat = null; const dropFlat = () => { if (flat) { gl.deleteTexture(flat.tex); gl.deleteFramebuffer(flat.fb); flat = null; } };
  function grab(tex, w, h) {
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight; gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (w === W && h === H) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, W, H); return; }
    if (gl.getContextAttributes?.()?.antialias) {
      if (flat?.W !== W || flat.H !== H) { dropFlat(); flat = { tex: gl.createTexture(), fb: gl.createFramebuffer(), W, H }; gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, flat.tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB8, W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, flat.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, flat.tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, flat.tex); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, W, H); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, flat.fb);
    }
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.blitFramebuffer(0, 0, W, H, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb);
  }
  // 每幀整個畫完之後（場景、玻璃、數字都在畫面上）。seen（env.spare）：這一幀後製剛用完的那張緩衝（內容已經沒人要，下一幀 prepare 才會再被借走）＝拿來放畫面的副本，不新增全畫面緩衝；
  // 沒有任何後製在跑（玻璃、增強都關）時沒有這張：活的畫面只疊光，定格才自己建一張縮小的（≤ OWN_PX）
  function after(c) { if (S?.bare) return; const seen = call(env.spare) ?? null; const quiet = c?.duck ?? (gesture.steady(now()) ? RHYTHM.duck : 0); if (S?.mode !== 'run' && quiet !== ducked) { ducked = quiet; call(env.duck, quiet); }
    if (!c) dropFlat(); if (!c && !S?.finger) dropOwn(); if (!S && heart.mode() === 'off') dropEdge(); if (c && !S) guard(() => { if (c.k > 0 || c.glow > 0) { const mine = seen ? null : ownScene(), [w, h] = seen ? call(env.postSize) ?? [gl.drawingBufferWidth, gl.drawingBufferHeight] : [mine.w, mine.h]; grab(seen ?? mine.tex, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); pulse(c, seen ?? mine.tex); } else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); rings(c.ring); } restore(); }); // 只有環（空拍、省電、丙）：不用複製畫面
    const show = S ? null : gesture.scene(now()); guide(show); if (!S) { if (show) guard(() => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); notes?.paint(strokes({ scene: show })); restore(); }); return; } // 收圈以外的四種手勢
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, ms = S.skip ? S.at : now() - S.t0, size2 = call(env.postSize) ?? [W, H];
    guard(() => {
      const screen = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); }, copy = () => { if (seen) grab(seen, ...size2); screen(); return seen; }, lend = () => { if (seen) return copy(); const mine = ownScene(); grab(mine.tex, mine.w, mine.h); screen(); return mine.tex; };
      if (S.mode === 'draw') { drawing(c, lend()); restore(); return; }
      if (S.hidden) { // 放手後的第一幀：定格
        S.hidden = false; S.tried = true; call(env.heroHide, false); S.unfreeze = call(env.freeze, frozen) ?? null;
        if (S.unfreeze && S.finger) { ice = S; const b = box(), h = call(env.hero) ?? { x: b.w / 2, y: b.h * 0.526, h: b.h * 0.08 }, k = Math.min(1, Math.sqrt(OWN_PX / (W * H))); cutHero(W, 'body'); S.scene = true; S.w = W; S.h = H; S.last = 0; finger.start({ map: picture(Math.round(W * k), Math.round(H * k)), W: b.w, H: b.h, man: h, seed: S.seed, calm: S.calm }); S.showHud = hideHud((call(env.hud) ?? []).filter(el => el?.isConnected)); call(env.duck, 1); restore(); return; } // 頭兩格是原來的畫面
        if (S.unfreeze) { ice = S; cutHero(W); let tex = seen, [w, h] = size2; if (!tex) { const k = Math.min(1, Math.sqrt(OWN_PX / (W * H))); w = Math.round(W * k); h = Math.round(H * k); tex = S.own = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB8, w, h); setTex(gl.LINEAR); S.ownBytes = w * h * 4; }
          grab(tex, w, h); composeHud(tex, w, h); edges(tex); S.scene = tex; S.sw = w; S.sh = h; S.w = W; S.h = H; S.last = 0; slow.length = 0; say('still'); call(env.duck, 1); } else { S.reduced = true; S.T = calmed(S.finger ? TEMPO.std : S.T); S.finger = false; }
      }
      if (S.shot !== undefined) { screen(); skipped(); restore(); return; }
      if (S.finger) { sums2(ms); cutHero(W, 'body'); screen(); finger.ring(ms / 1000, k => person({ k })); overlay(ms); if (S.showHud && ms >= S.T.shut) { S.showHud(); S.showHud = null; fadeHud(); } call(env.duck, 1 - smooth(0, 0.7, (ms - runesAt(S.T)) / S.T.heal)); restore(); return; }
      if (!S.scene || ms >= cutAt(S.T)) chores(true);
      if (ms >= sealAt(S.T) && !S.skip) { if (!S.hit) { say('seal'); hit(); } if (!S.played && ms >= sumAt(S.T)) play(null); if (S.reduced) { if (S.text && ms >= sumAt(S.T)) sums(); } else { beats(strikeFrame(ms, S.T)); call(env.duck, 1 - smooth(0, 0.7, (ms - runesAt(S.T)) / S.T.heal)); } }
      const live = !S.scene, f = live && !S.reduced ? strikeFrame(ms, S.T) : null; const scene = live ? (f && (f.shockA > 0.03 || Math.abs(f.punch - 1) > 0.002 || Math.abs(quake(ms).y) > 0.25) ? copy() : null) : S.scene; screen(); paint(scene, ms); if (live) { const sum = S.text && sumMs(ms) >= 0 && ms < runesAt(S.T); if (sum) veil(ms); numbers(); if (sum) total(ms); } wake(); if (S.skip) shoot(); else if (!S.refused && ms < sumAt(S.T)) skipper.step(ms); else skipper.hide(); restore();
    });
  }
  const veil = ms => { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); fill([0, 0, 0, 0.3 * clamp(sumMs(ms) / TOTAL.fadeMs) * (1 - sumOut(ms))]); }; // 總傷害背後的畫面暗一點
  // ---- 玩家按跳過（odin-skip.mjs）----
  // 按下那一刻的畫面留一張縮小的（≤ OWN_PX，淡完就刪），世界同一格就接著走，那一張在上面淡掉：不論停在哪一拍，負片只會直接淡回彩色，不經過白、不會再反一次。淡完世界照走，畫面上什麼都不留；伺服器說已經提前落下（landed，中控 12/30「按下就落」）就在淡完那一格跳總傷害、怪同一格倒。沒有這一聲（舊伺服器、斷線、沒趕上）：等扣血那一刻（sealAt）或死亡通知到齊，一樣同一格。
  // 斷界的收據出招時就到了（Native odin_strike.cpp odin_strike_start：先回收據、6.92 秒才扣血；odin_strike_land 把那一刻提前到現在），所以時候一到就有數字；真的還沒到就等，最多等到沒跳過時也會放棄的那一刻
  const [rift, tip] = ['rift', 'finger'].map(id => createSkip({ id, doc, press: skip, store: env.watched, mount: env.mount, edge: () => { const b = env.size(); return { right: view.innerWidth - b.left - b.w + 10, bottom: view.innerHeight - Math.min(b.top + b.h - 10, call(env.floor) ?? Infinity) }; } })), skipper = { step: ms => (S.finger ? tip : rift).step(ms), hide() { rift.hide(); tip.hide(); }, shown: () => rift.shown() || tip.shown(), watched: () => (S.finger ? tip : rift).watched() };
  const dropShot = () => { if (S?.shot) { gl.deleteTexture(S.shot); S.shot = null; } }, shoot = () => { const q = ownScene(); if (q.fb) gl.deleteFramebuffer(q.fb); own = null; grab(q.tex, q.w, q.h); S.shot = q.tex; };
  function skip() {
    const ms = now() - (S?.t0 ?? 0); if (S?.mode !== 'run' || S.skip || S.refused || S.hidden || ms >= sumAt(S.T)) return false;
    S.at = S.finger ? ms : S.unfreeze ? Math.min(ms, sealAt(S.T) - 1) : Math.max(ms, S.reduced ? 0 : sealAt(S.T) + 180); const real = S.finger ? TEMPO.std : S.T, due = S.t0 + sumAt(real), land = S.t0 + sealAt(real) /* 指滅送的也是標準節奏：伺服器扣血的時刻照它 */, fell = () => (S.data?.mobs ?? []).filter(m => m.dead).map(m => m.id); // 合上那一下的閃光不留進淡出的那一張
    S.skip = createEnding({ now, aim() { if (S.data === undefined && env.onHit) S.data = call(env.onHit, strikeTargets(call(env.mobs) ?? [], S.L), S.L); }, rest: () => (!S.finger || finger.healed()) && (S.refused || now() >= due || (S.data !== undefined && (S.landed || now() >= land || (fell().length > 0 && call(env.fallen) >= fell().length)))),
      fade(k) { call(env.duck, k); if (S.finger) finger.level(k); if (k > 0) { shade(prog.sprite, { uRes: [S.L.W, S.L.H], uBox: [0, 0, S.L.W, S.L.H], uFlip: 1, uNeg: 0, uInv: 0, uK: k, uTex: { unit: 0, tex: S.shot } }); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); } else dropShot(); },
      over() { S.played = true; S.numbers = null; S.text = !S.refused && S.data && !badDamage(S.data) && R?.digits ? totalText(S.data.total) : ''; S.t0 = now() - sumAt(S.T); call(env.onPlay, fell()); } });
    call(env.onSkip, SKIP.outMs); return true;
  }
  function skipped() { if (!S.skip.step()) { if (call(env.danger)) finish(); return; } /* 還沒跳總傷害主角就倒了：收掉 */ const ms = now() - S.t0; if (S.text && ms < runesAt(S.T)) { gl.disable(gl.DEPTH_TEST); sums(); veil(ms); total(ms); } else { say('heal'); finish(); } }
  const quake = ms => (S.text && sumMs(ms) >= 0 && !S.reduced ? totalShake(S.text.length, sumMs(ms), S.L.S) : { x: 0, y: 0 });
  function warmUp(P, draw = () => { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); shade(P, { uRes: [1, 1] }); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); gl.deleteVertexArray(vao); }) { // 先在 1×1 的暫存目標各畫一次
    const vp = gl.getParameter(gl.VIEWPORT), fb = gl.createFramebuffer(), t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); setTex(gl.LINEAR); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, 1, 1); gl.bindTexture(gl.TEXTURE_2D, null);
    try { draw(); } finally { restore(); gl.deleteFramebuffer(fb); gl.deleteTexture(t); gl.viewport(...vp); } // 緩衝不用還原：接著 PostProcess.prepare 就會綁自己的
  }
  // 掛點：Legacy 每幀 PostProcess.prepare（MapRenderer.js:312 場景開始）與 render（:427 最後一步）前後；不登記成後製模組（多一個效果就多一張全畫面緩衝，odin-rbl-post-lazy.mjs）。
  const { prepare, render, clean } = PostProcess; // oxlint-disable-line typescript/unbound-method -- 存著原本的，用 .apply(this) 呼叫
  PostProcess.prepare = function (...a) { main = true; before(); return prepare.apply(this, a); };
  PostProcess.render = function (...a) { main = false; const early = ahead !== undefined, c = early ? ahead : beatNow(); ahead = undefined; if (c || noting()) guard(() => { const still = lean && !strong(c); if (!early && (!still || due())) (still ? stash : room)(); if (still) outline(c); else maskHero(c); }); const r = render.apply(this, a); after(c); return r; };
  PostProcess.clean = function (...a) { cancel(); return clean.apply(this, a); }; // 換圖

  // 身上的星雲（odin-strike-aura.mjs）：什麼時候畫、畫在場景的哪一層由接線端決定（odin-strike-stage.mjs）；負片的遮罩與定格時的主角那一張也一起畫，所以跟主角一樣一直是彩色
  // 這一刀演完之前身上先沒有：這招打倒的怪會馬上算進下一輪，舊的那張不要在跳數字時又長回來；演完換下一張才從頭長
  let mood = 'full', rough = false; // 省電、出招時一直慢（降到最低那級）＝只留腳下；rough 開始吃力（自己降了一級、或平衡器降到第二級以下）＝雲的小圖先減半。跟著 look() 隔一陣子看一次，不每格問
  const aura = createAura({ gl, now, bitmap, texture, turn: () => prep.turn(), ground: env.ground, level: () => (S?.mode === 'run' ? 0 : level), art: () => pick, program: () => (prog.aura?.checked ? prog.aura : null),
    look: () => mood, main: () => main, rough: () => rough, lit() { const c = heart.shown(); return c ? Math.max(c.glow ?? 0, c.full ? 0.7 : 0.4) : 0; } });

  // 累積的小跳、抓節奏（odin-strike-ready.mjs）：負片與環、鼓、手機輕震。style：這一次集滿抽到的 { gesture, kind, pace, set, look }；MISS、畫太短、伺服器拒絕都沿用同一組，真的斬出去才算用掉（used）
  let style = null, row = null, used = true, prior = null; // row 收圈抽到哪一列（連續兩次不完全一樣）；prior 上一刀是哪一種
  const buzz = (pattern, wait = 0) => { view.setTimeout(() => call(env.vibrate, pattern), wait); }; // 鼓是提早排進聲音時鐘的：震動等到真的響的那一刻
  const hint = createHint({ doc, box: () => env.size(), mount: env.mount }), holdTip = createPress({ doc, box: () => env.size(), view: box, mount: env.mount }), pop = createPop({ doc, box: () => env.size(), mount: env.mount, art: env.assets?.grades }), heart = createHeart({ beat(name, i, ahead = 0) { call(env.sound, name, i, ahead); buzz(name === 'lub' ? 22 : 10, ahead); }, hint: () => { if (!S) hint.show(aim()); }, style: () => style,
    aside: () => Boolean(call(env.side)) || (level >= 1 && gate.on()) || Boolean(call(env.hidden)) }); // 小跳先等著：主畫面是離場空拍、漫畫分格；滿了而且怪夠多（節拍優先）；收起來
  // 負片、等級字立刻沒有、音樂回來（不收放）：演完、換圖、關眼、切走、出錯都走這裡，下一格就是彩色
  const settle = again => { heart.reset(); hint.hide(); holdTip.hide(); note = pin = null; grace = 0; held = false; pop.hide(); view.clearTimeout(pardoned); if (ducked || again) { ducked = 0; call(env.duck, 0); } }, cancel = () => { finish(); settle(); gesture.reset(); };
  // 收圈以外的四種手勢（odin-strike-gesture.mjs）。外觀沒備好、圈畫不出來＝一律收圈
  const playing = () => (dressed() && wounded <= 2 ? style.gesture : 'ring');
  const gesture = createGesture({ now, env: { size: () => env.size(), view: box, goal: () => (call(env.hero) ? middle() : null), mobs: () => call(env.mobs) ?? [], shown: env.shown ?? shownStore(), land: r => api.land(r), redraw() { style = { ...style, gesture: drawGesture(prior, Math.random, g => g !== 'tap') }; tell(); },
    beat(name, i, ahead) { call(env.sound, name, i, ahead); buzz(name === 'lub' ? 22 : 10, ahead); } } });
  const lot = () => { prior = style?.gesture ?? null; row = drawStyle(row); const look = nextUp(); nextLook = null; return { ...row, gesture: drawGesture(prior, Math.random, gesture.can), look }; }; // 每次集滿抽一次：玩法、收圈的樣式、外觀各抽各的
  let open = false, ducked = 0; // open：現在可以出招（滿了、備好了、怪夠多、主畫面是主角那一幕、沒有收起來）；休息中也算（碰一下就從頭開始數）
  function tell() {
    const full = level >= 1 && prepared() && gate.on() && !call(env.hidden); call(env.ready, full); open = full && !call(env.side) && S?.mode !== 'run'; if (open && style.look && !dressed()) style = { ...style, gesture: 'ring', look: null }; /* 等到期限還沒備好：這一輪就用舊的環，途中才到也不換 */ const kind = playing(); heart.set(open && kind === 'ring', now(), call(env.quality) === 'eco'); gesture.set(open, kind); if (!open) hint.hide();
  }
  // 按中之後放開、劃太短：節奏已經中了，負片與等級照留，graceMs 內再落指劃一刀照樣出招（使用者 12/25：點一下就放開，什麼都沒發生）。從第一次放開算，真的劃過（太短）才重新算
  let grace = 0, held = false; const linger = (text, again) => { held = false; ask = text; if (!grace || again) grace = now() + TIPS.graceMs; };
  const letGo = () => { grace = 0; held = false; hint.hide(); heart.drop(now()); if (S) S.fade = now(); else call(env.onEnd); }; // 沒出招就放開：光縫縮回去、負片收回主角、鏡頭接著走
  const cast = (pts, lay) => { if (S?.mode === 'run') return null; /* 還在演就再出一刀＝定格的還原弄丟，畫面回不來 */ if (prey() < STRIKE.crowd.least) { letGo(); why(TIPS.none); return null; } const b = box(), mine = finger && lay?.kind === 'tap' && fits(b.w, b.h) && finger.ready() && prog.finger?.checked; const r = mine ? release(pts, lay, FINGER) : release(pts, lay); call(env.onCast, r); return r; }; // 出招、送指令；怪不夠多＝不出招、神力還在
  const gate = crowdGate(); let watcher = null, pardoned = null;
  const prey = () => { if (env.crowd) return call(env.crowd) ?? 0; const b = box(); return (call(env.mobs) ?? []).filter(m => m.prey !== false && m.x > 0 && m.x < b.w && m.y > 0 && m.y < b.h).length; }; // 打得到的一般怪（王、別人正在打的、死的不算）
  function look() { // 有神力時隔一陣子看一次要不要收起；蓄到七成起才數怪
    if (!S && tier && call(env.rested) && now() - lowered > STRIKE.easeMs) { tier = 0; slow.length = 0; } // 忙完了：分級回到玩家選的。演到一半不變樣；要在算 mood 之前，身上的星雲才同一次就回到完整
    first(); mood = call(env.quality) === 'eco' || tier > 1 ? 'feet' : 'full'; rough = tier > 0 || call(env.rested) === false; if (level >= STRIKE.preload && !gesture.engaged()) gate.update(prey(), now()); if (!S) tell();
  }
  const watchOn = () => { if (watcher !== null) return; const beat = () => { watcher = null; if (!level) return; look(); watcher = view.setTimeout(beat, level < STRIKE.preload ? 1000 : STRIKE.crowd.everyMs); }; beat(); };
  const back = () => { S = { mode: 'draw', pts: [], fade: now(), gone: 1 }; heart.fill(middle().full); heart.drop(now()); level = 1; tell(); watchOn(); }; // 伺服器拒絕：退回就緒的樣子
  const api = {
    charge(v, quiet = false) { // 神力 0～1；quiet：只是畫面剛回來、不是剛打倒怪（過關也不跳）
      const was = level; level = clamp(Number(v) || 0); if (level < 1) fullAt = Infinity; else if (was < 1) fullAt = now(); if (level >= 1 && used) { style = { ...lot(), ...call(env.style) }; used = false; pop.ready(style.look ? wordSet(style.look, style.set) : style.set); } if (level > 0) { first(); watchOn(); } if (level >= STRIKE.preload) ensure(); else { gate.reset(); if (R || !level) rest(); } tell();
      const i = quiet || S || level <= was || level >= 1 ? -1 : STEP.at.findLastIndex(k => was < k && level >= k); if (level < was) heart.skip(); else if (i >= 0 && prog.pulse?.checked && !call(env.hidden)) heart.step(i, now());
    },
    armed: () => level >= 1 && !call(env.side) && (grace ? !S || Boolean(S.fade) : open && !S), busy: () => S !== null, begin, draw(pts) { if (S?.mode === 'draw') { S.pts = local(pts); S.moved = now(); } }, end(kind, pts, mine = false) { if (S?.mode !== 'draw') return null; if (kind === 'strike') return cast(pts); if (mine && !S.fade && heart.mode() === 'touch') { S.fade = now(); linger(TIPS.short, true); } else letGo(); return null; }, // 太短：光縫縮回去、還能再劃；取消：整個收掉。都不送指令、神力還在
    // 伺服器不准這一刀：畫面平順收回、神力還在、不演傷害。還沒劈開＝顏色退回來；已經劈開＝直接倒吸合上
    result(data) { if (S?.mode !== 'run' || S.refused || S.data !== undefined) return; S.data = data; if (S.hit && !S.played && !S.skip) play(data); }, // 伺服器算好的結果（strikeReceipt 解碼後）：什麼時候到都可以，合上時才演
    holding(id) { const m = S?.mode === 'run' && !S.refused && !(S.played && !S.numbers) ? (S.data ?? null)?.mobs?.find(q => q.id === id) : null; return Boolean(m?.dead) && !(S.numbers && S.numbers.list.findLastIndex(q => q.id === id) < S.next); }, // 這隻的第 10 段還沒落下：死亡封包先到也先別讓牠倒
    landed() { if (S?.mode === 'run') S.landed = true; }, // 按了跳過，伺服器把這一刀提前落下了（odin-strike-link.mjs）
    refuse() { if (S?.mode !== 'run') return; const ms = now() - S.t0; S.refused = true; used = false; skipper.hide(); if (S.skip) level = 1; if (S.hit || S.skip) return; /* 已經按了跳過：淡完就收，神力還在 */ if (S.finger || ms < cutAt(S.T) || S.reduced) { view.clearTimeout(S.safety); thaw(); if (S.hidden) call(env.heroHide, false); call(env.duck, 0); back(); } else { S.t0 = Math.min(S.t0, now() - (sealAt(S.T) - S.T.join)); level = 1; } },
    // 鍵盤：穿過怪群主軸的一刀（怪不夠就斜斜一刀），左右輪流起筆
    // 別的手勢沒辦法用鍵盤做：第一下先換成收圈，之後照收圈的節拍按
    auto() { if (!api.armed()) return null; if (playing() !== 'ring') { style = { ...style, gesture: 'ring' }; tell(); return null; } if (!api.press()) return null; const b = env.size(), m = (call(env.mobs) ?? []).filter(p => p.x > 0 && p.x < b.w && p.y > 0 && p.y < b.h); let a = -0.9, c = [b.w / 2, b.h * 0.55]; if (m.length > 2) { const L = fitSlash(m.map((p, i) => ({ ...p, t: i })), b.w, b.h); a = Math.atan2(L.t[1], L.t[0]); c = mean(m.map(p => [p.x, p.y])); } const k = spent % 2 ? -1 : 1, d = [Math.cos(a) * 130 * k, Math.sin(a) * 130 * k]; return cast([-1, -0.5, 0, 0.5, 1].map((s, i) => ({ x: b.left + c[0] + d[0] * s, y: b.top + c[1] + d[1] * s, t: i * 30 }))); },
    // 每種玩法的結果都從這裡進（這一刀是哪一種＝style().gesture）：記下來、頭上跳等級字、響一聲、震一下。{ grade 哪一級, dt 差幾毫秒, cuts 刀路 }
    // MISS＝不出招、神力還在，回 false。命中＝鏡頭停住；cuts 是 null（收圈）＝等玩家自己畫，回 true；有給＝馬上出招（每條一串頁面座標 { x, y, t }，現在只劈第一條）；lay 那種手勢排在哪（字要讓開大環、另外的刀光）
    land({ grade, dt, cuts = null, lay = null }) {
      const g = GRADES[grade], show = () => { const h = call(env.hero), b = box(); call(env.sound, grade, 0); call(env.vibrate, g.buzz); const c = middle(), r = lay ? lay.R ?? lay.goal : c.r; pop.show(grade, h ?? { x: b.w / 2, y: b.h / 2, h: 0 }, r ? c.y - r - 24 : Infinity); };
      call(env.onTap, { grade, dt, ...style, gesture: playing() }); if (g.hit) { if (!S && prey() < STRIKE.crowd.least) { letGo(); why(TIPS.none); return false; } /* 一隻都不剩：不跳等級字，免得跳了卻沒有招式 */ show(); call(env.onTouch); return cuts ? cast(cuts[0], lay) !== null : true; }
      pardoned = view.setTimeout(show, 70); return false; // MISS 晚 70 毫秒才跳：第二根手指跟著落下＝要轉鏡頭，不是按偏
    },
    // 收圈：手指按下那一刻就判定。true＝命中：世界停在負片等玩家畫；false＝這根手指不算（MISS、或這一圈已經 MISS 過），神力還在、節拍照走
    press(t = now()) {
      if (grace && heart.mode() === 'touch') { held = true; if (S?.fade) S = null; return true; } // 已經按中、還在等他劃：不重判
      if (wounded > 2) { heart.touch(t); call(env.onTouch); } else { const p = heart.press(t); if (p === null || !api.land(p)) return false; } // 圈畫不出來了（負片連錯三次）：不考節奏，照樣可以斬
      held = true; ask = TIPS.slash; return true;
    },
    pardon() { view.clearTimeout(pardoned); heart.forgive(); },
    lift(mine = false) { if (heart.mode() !== 'touch' || (S && !S.fade)) return; if (mine) linger(grace ? ask : TIPS.slash); else letGo(); }, // 命中之後沒有劃就放開：留著等他劃；被打斷：負片收回，神力還在
    get lean() { return lean; }, set lean(v) { lean = v; }, // 省的做法開不開：執行中可以切（手機測試頁 ?ab=strike 交替比）
    aura, keep, gesture, steady: () => S !== null || heart.steady(now()) || gesture.steady(now()), phase: heart.phase, style: () => style, seed(v) { seedNext = v; }, tier(v) { if (v !== undefined) tier = v; return tier; }, cancel, free, loading: () => loadingNeb,
    contextRestored() { finger?.lost(); if (S) { S.unfreeze?.(); S.unfreeze = null; S.showHud?.(); skipper.hide(); S = null; call(env.onEnd); } R = null; for (const k of Object.keys(prog)) delete prog[k]; forget(); mask = masked = kept = thin = own = edge = flat = null; aura.lost(); notes?.lost(); warmed.clear(); wounded = 0; settle(1); if (level > 0) first(); if (level >= STRIKE.preload) ensure(); tell(); }, // 舊環境的東西都沒了：神力還在就重新備
    diagnostics() { const g = R ? Object.values(R.geo).reduce((s, x) => s + x.bytes, 0) : 0, d = L => L && ({ a: L.a, b: L.b, arc: L.arc, power: L.power, speed: L.speed }); return { mode: S?.mode ?? 'idle', armed: api.armed(), beat: S?.mode === 'run' ? strikeFrame(now() - S.t0, S.T).beat : null, frozen: Boolean(S?.unfreeze), finger: finger && { on: Boolean(S?.finger), ...finger.diagnostics() }, skip: skipper.shown() ? 'shown' : S?.skip ? 'pressed' : null, reduced: S?.reduced ?? false, tier, loaded: R !== null, nebula: R?.name ?? '', recent: [...recent], frame: S?.neb ? { dark: S.neb.dark, lit: S.neb.lit, ok: S.neb.ok, tries: S.neb.tries } : null, mesh: S?.mesh ?? null, line: d(S?.L), warm: warm.length, prep: prep.left(), prepared: prepared(), ready: { level, open, beat: heart.mode(), r: Math.round(heart.shown()?.r ?? 0), full: heart.shown()?.full ?? false, hint: hint.shown(), resting: heart.resting(), style: style && [playing(), style.kind, style.pace, style.set, style.look].filter(Boolean).join('-'), dt: heart.phase(now())?.dt ?? null, crowd: gate.on(), prey: level >= STRIKE.preload ? prey() : null }, numbers: { live: S?.live ?? 0, most, left: S?.numbers ? S.numbers.list.length - S.next : 0, ready: Boolean(R?.numbers) }, words: Boolean(R?.words), digits: Boolean(R?.digits), aura: aura.state(), total: S?.text ?? '',
      bytes: R ? { nebula: R.nebPx * 4, runes: R.runes ? Math.round(512 * 512 * 4 / 3) : 0, numbers: R.numbers ? ATLAS.w * ATLAS.h * 4 : 0, words: R.words ? INK.w * INK.h : 0, digits: R.digits ? DIGIT_SHEET.w * DIGIT_SHEET.h : 0, hero: R.hero?.bytes ?? 0, own: S?.ownBytes ?? 0, geometry: g, tear: 2048, notes: notes?.bytes() ?? 0 } : null }; },
    destroy() { level = 0; cancel(); free(); view.clearTimeout(watcher); watcher = null; forget(); for (const [k, { p }] of Object.entries(prog)) { gl.getAttachedShaders(p)?.forEach(s => gl.deleteShader(s)); gl.deleteProgram(p); delete prog[k]; } notes?.destroy(); }, // 總開關關掉：連程式也還
  };
  return api;
}
