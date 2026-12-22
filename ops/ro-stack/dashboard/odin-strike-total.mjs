// G8L-211 奧丁之擊的總傷害：中文大寫、和招式名稱同一套水墨字（使用者 12/22 R30、R35）。站位、節奏、退場照中控的 ref/中文數字（num.py LAY、times；mv.py）。純函式，畫在 odin-strike.mjs。
// 小數字暗下 → 一個字一個字快速砸 → 最後一個字最大（重鼓＋阿修羅命中＋24 道光）→ 停 → 乾筆飛白沿玩家那一刀的方向掃掉。
// 字圖：1024×1024 一張距離遮罩（demo/ink_atlas.py，和招式字圖同時載）。
export const DIGITS = '零壹貳參肆伍陸柒捌玖拾佰仟萬';
export const TOTAL = Object.freeze({ stepMs: 85, landMs: 70, restMs: 100, outMs: 350, fadeMs: 220 }); // 字與字的間隔、飛進來多久、最後一個字前面多停一下、掃掉多久、小數字暗下多久
export const DIGIT_SHEET = Object.freeze({ w: 1024, h: 1024, cell: 256, out: 28 });
// ★ 數字 → 要演的字（R35；要改寫法只改這裡）：無條件捨去到仟，不進位；仟位是 0、或一千萬以上只寫到萬；未滿一萬照寫（捌仟）；不到一仟＝空字串＝不演。最多八個字
export function totalText(total) {
  if (!(total >= 1000)) return ''; const write = v => { let s = '', gap = false; [Math.floor(v / 1000), Math.floor(v / 100) % 10, Math.floor(v / 10) % 10, v % 10].forEach((d, i) => { if (!d) { gap = s !== ''; return; } if (gap) s += '零'; gap = false; s += (i === 2 && d === 1 && !s ? '' : DIGITS[d]) + ['仟', '佰', '拾', ''][i]; }); return s; };
  const wan = Math.min(9999, Math.floor(total / 10000)), qian = Math.floor(total / 1000) % 10; return (wan ? write(wan) + '萬' : '') + (qian && wan < 1000 ? DIGITS[qian] + '仟' : '');
}
// 每種字數的站位：[x, y, 大小, 傾角]（畫面寬 720 為準），最後一個字最大。七、八個字分兩排、上排四個
const LAY = { 2: [[225, 350, 235, -6], [480, 420, 330, 5]], 3: [[165, 300, 195, -6], [375, 330, 195, 4], [500, 520, 300, 4]], 4: [[180, 285, 200, -6], [420, 270, 195, 5], [175, 500, 200, 4], [480, 500, 300, -4]], 5: [[140, 280, 185, -7], [350, 262, 180, 4], [565, 285, 185, -4], [200, 500, 195, 5], [500, 515, 300, -5]], 6: [[128, 285, 180, -7], [345, 262, 176, 4], [578, 284, 186, -5], [118, 498, 176, 5], [318, 500, 180, -4], [556, 518, 290, 5]],
  7: [[98, 285, 150, -6], [268, 266, 148, 4], [440, 284, 148, -4], [614, 268, 150, 5], [130, 480, 172, 5], [326, 486, 172, -4], [554, 500, 262, 4]], 8: [[98, 285, 150, -6], [268, 266, 148, 4], [440, 284, 148, -4], [614, 268, 150, 5], [92, 474, 146, 5], [250, 482, 146, -4], [408, 474, 146, 4], [598, 492, 236, -4]] };
const GLYPHS = [[122.5, 120.0, 168.3], [120.0, 127.0, 177.0], [130.0, 127.0, 177.9], [121.5, 124.0, 152.9], [128.0, 109.5, 165.8], [129.5, 127.0, 184.4], [122.5, 126.5, 182.7], [121.5, 122.5, 172.2], [129.5, 118.0, 160.4], [122.0, 128.5, 164.5], [122.0, 121.0, 166.3], [128.5, 120.0, 174.2], [135.5, 115.5, 152.0], [127.0, 126.0, 176.2]]; // 每字墨塊本體的中心與配重（ink_atlas.py 印的）
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const landAt = (i, n) => i * TOTAL.stepMs + (i === n - 1 ? TOTAL.restMs : 0) + TOTAL.landMs; // 第 i 個字（共 n 個）落定的時刻
// 開始砸字後第 ms 毫秒，第 i 個字在哪；還沒出現＝null。S：畫面短邊／430
export function totalPose(text, i, ms, { W, S }) {
  const n = text.length, land = landAt(i, n), u = clamp((ms - land + TOTAL.landMs) / TOTAL.landMs), big = i === n - 1; if (ms < land - TOTAL.landMs) return null; const [x, y, size, tilt] = LAY[n][i], e = u * u, g = DIGITS.indexOf(text[i]), [bx, by, weight] = GLYPHS[g], q = 430 / 720 * S, k = size * q * (1 + (1 - e) * (big ? 1.5 : 0.9)) / weight;
  return { g, x: W / 2 + (x - 360) * q, y: (y + 20) * q, k, a: (tilt + (1 - e) * (tilt > 0 ? 9 : -9)) * Math.PI / 180, bx, by, soft: (1 - e) * 5 * S, alpha: clamp(u * 3), hot: u < 1 ? 0 : Math.exp(-(ms - land) * (big ? 0.009 : 0.016)) * (big ? 1 : 0.45) };
}
// 每落一個字震一下，最後一個最重；mid：24 道光的中心
export function totalShake(n, ms, S = 1) { let v = 0; for (let i = 0; i < n; i++) { const t = ms - landAt(i, n); if (t >= 0) v += (i === n - 1 ? 8.2 : 3.3) * Math.exp(-t * 0.016) * Math.cos(t * 0.075); } return { x: 0.4 * v * S, y: v * S }; }
export const totalMid = (W, S) => [W / 2 + 6 * S, 250 * S];
