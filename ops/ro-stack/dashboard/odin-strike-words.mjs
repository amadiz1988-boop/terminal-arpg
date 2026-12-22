// G8L-211 奧丁之擊的招式名稱「諸神黃昏斷界」（使用者 12/22 R18～R23）：負片定格後六個水墨大字砸下來。排版與時刻照中控的 ref/anim4.py（COLM／COR／MID／HITT／PUSH／pose）。
// 前四字由上到下逐字砸成一直排 →「斷」從正中央撐大、把四字推開一半 →「界」衝出、把「斷」往上頂、四字縮小擠到四角 → 全部凍住無聲半秒 → 黑白反轉一下 → 一刀連字帶畫面劈開。
// 字圖：一張 1536×1024 的距離遮罩（demo/ink_atlas.py 從中控產的字圖做的，43 KB，蓄力時才載）：放大不糊，白邊、白光直接由距離算。純函式，WebGL 在 odin-strike.mjs。
export const NAME = '諸神黃昏斷界';
export const WORD = Object.freeze({ at: Object.freeze([0, 170, 340, 510, 660, 830]), grow: 240, invert: 120, lag: Object.freeze([30, 30, 30, 30, 50, 50]) }); // 每字何時砸下、「斷」「界」幾毫秒撐到最大、劈開前反轉多久、鼓聲比字晚多少（字落定才響）
export const UNIT = 430 / 780; // 基準影片的白光、白邊、震動是以畫面寬 780 畫的；這裡 css px 以 430 為準
export const INK = Object.freeze({ w: 1536, h: 1024, cell: 512, out: 58, in: 10 }); // 遮罩：一格多大、筆畫外／內各記到幾 px
const GLYPHS = [[252, 257.5, 369], [258, 223, 316.8], [224, 255.5, 356.1], [272, 260, 359.6], [246.5, 241, 359.7], [277, 242.5, 323.2]]; // 每字墨塊本體的中心與配重（不算細長尖刺，六字看起來才一樣重）
// 直式的位置：[x, y, 寬（佔畫面短邊）, 角度]；橫式把長短邊對調（四字橫排、「斷界」左右並列）
const COLUMN = [[0.5, 0.128, 0.69, -3], [0.5, 0.376, 0.69, 3], [0.5, 0.624, 0.69, -3], [0.5, 0.872, 0.69, 3]], CORNER = [[0.17, 0.085, 0.38, -11], [0.83, 0.09, 0.38, 10], [0.17, 0.915, 0.38, 9], [0.83, 0.91, 0.38, -10]], CENTER = [[0.485, 0.345, 0.9, -4], [0.515, 0.665, 0.9, 3]];
const clamp = x => Math.min(1, Math.max(0, x)), mix = (a, b, t) => a + (b - a) * t, back = x => { const v = clamp(x) - 1; return 1 + 2.4 * v ** 3 + 1.4 * v * v; }; // 衝過頭一點再回來

// 砸字開始後第 q 毫秒，第 i 個字在哪：{ x, y（css px，墨塊中心）, kx, ky（遮罩一格 px 等於幾 css px）, a（弧度）, bx, by（遮罩裡的中心）, hot（剛砸下的亮度 1→0） }；還沒出現＝null
export function wordPose(i, q, { W, H }) {
  const from = WORD.at[i]; if (q < from - (i > 3 ? 20 : 0)) return null;
  const p1 = back((q - WORD.at[4]) / WORD.grow), p2 = back((q - WORD.at[5]) / WORD.grow), p = 0.5 * p1 + 0.5 * p2, wide = W > H, turn = ([x, y, w, a]) => (wide ? [y, x, w, a] : [x, y, w, a]); let r, tall;
  if (i < 4) { const [cx, cy, cw, ca] = CORNER[i], m = Math.min(cx, 1 - cx), n = Math.min(cy, 1 - cy), to = wide ? [cx < 0.5 ? n : 1 - n, cy < 0.5 ? m : 1 - m, cw, ca] : CORNER[i]; r = turn(COLUMN[i]).map((v, k) => mix(v, to[k], p)); r[2] *= 1 + 1.5 * Math.exp(-(q - from) * 0.032); tall = mix(wide ? 1 : 1.36, 1, clamp(p)); }
  else { const [x, y, w, a] = CENTER[i - 4]; r = i === 4 ? [x, mix(0.5, y, p2), w * (0.40 + 0.52 * p1 + 0.08 * p2), a * p1] : [x, mix(0.56, y, p2), w * (0.40 + 0.60 * p2), a * p2]; r = turn(r); tall = 1.12; }
  const [bx, by, weight] = GLYPHS[i], k = r[2] * Math.min(W, H) / weight; return { x: r[0] * W, y: r[1] * H, kx: k * Math.sqrt(tall), ky: k / Math.sqrt(tall), a: -r[3] * Math.PI / 180, bx, by, hot: Math.exp(-Math.max(q - from, 0) * 0.009) };
}
// 每砸一下畫面震一下（六下同一個模樣），完全靜止前收乾淨：{ x, y（css px）, zoom }。hold：第幾毫秒起要全部凍住
export function wordShake(q, hold, S = 1) {
  let x = 0, y = 0, zoom = 0; WORD.at.forEach((h, i) => { const v = q - h - (i > 3 ? 40 : 0); if (v < 0) return; const k = [20, 20, 20, 20, 28, 32][i] * UNIT * S * Math.exp(-v * 0.014) * clamp((hold - q) / 120); x += 0.35 * k * Math.sin(v * 0.095 + i); y += k * Math.cos(v * 0.084); zoom += (i < 4 ? 0.022 : 0.04) * Math.exp(-v * 0.013) * clamp((hold - q) / 120); }); return { x, y, zoom };
}
