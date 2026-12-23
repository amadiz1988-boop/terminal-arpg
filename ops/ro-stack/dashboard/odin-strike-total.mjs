// G8L-211 奧丁之擊的總傷害：中文大寫、和招式名稱同一套水墨字（使用者 12/22 R30、R35）。站位、節奏、退場照中控的 ref/中文數字（num.py LAY、times；mv.py）。純函式，畫在 odin-strike.mjs。
// 小數字暗下 → 一個字一個字快速砸 → 最後一個字最大（重鼓＋岩漿噴發＋同一張星雲從字背後炸開）→ 停 → 乾筆飛白沿玩家那一刀的方向掃掉。
// 字圖：1024×1024 一張距離遮罩（demo/ink_atlas.py，和招式字圖同時載）。
export const DIGITS = '零壹貳參肆伍陸柒捌玖拾佰仟萬';
export const TOTAL = Object.freeze({ stepMs: 85, landMs: 70, restMs: 100, outMs: 350, fadeMs: 220 }); // 字與字的間隔、飛進來多久、最後一個字前面多停一下、掃掉多久、小數字暗下多久
export const DIGIT_SHEET = Object.freeze({ w: 1024, h: 1024, cell: 256, out: 28 });
// ★ 數字 → 要演的字（R35；要改寫法只改這裡）：無條件捨去到仟，不進位；仟位是 0、或一千萬以上只寫到萬；未滿一萬照寫（捌仟）；不到一仟＝空字串＝不演。最多八個字
export function totalText(total) {
  if (!(total >= 1000)) return ''; const write = v => { let s = '', gap = false; [Math.floor(v / 1000), Math.floor(v / 100) % 10, Math.floor(v / 10) % 10, v % 10].forEach((d, i) => { if (!d) { gap = s !== ''; return; } if (gap) s += '零'; gap = false; s += (i === 2 && d === 1 && !s ? '' : DIGITS[d]) + ['仟', '佰', '拾', ''][i]; }); return s; };
  const wan = Math.min(9999, Math.floor(total / 10000)), qian = Math.floor(total / 1000) % 10; return (wan ? write(wan) + '萬' : '') + (qian && wan < 1000 ? DIGITS[qian] + '仟' : '');
}
// 每種字數的站位：[x, y, 大小, 傾角]（畫面寬 720 為準），最後一個字最大
const LAY = { 2: [[225, 350, 235, -6], [480, 420, 330, 5]], 3: [[165, 300, 195, -6], [375, 330, 195, 4], [500, 520, 300, 4]], 4: [[180, 285, 200, -6], [420, 270, 195, 5], [175, 500, 200, 4], [480, 500, 300, -4]], 5: [[140, 280, 185, -7], [350, 262, 180, 4], [565, 285, 185, -4], [200, 500, 195, 5], [500, 515, 300, -5]], 6: [[128, 285, 180, -7], [345, 262, 176, 4], [578, 284, 186, -5], [118, 498, 176, 5], [318, 500, 180, -4], [556, 518, 290, 5]] };
const GLYPHS = [[122.5, 120.0, 168.3, 82.5, 82.5], [120.0, 127.0, 177.0, 87.0, 87.0], [130.0, 127.0, 177.9, 89.0, 89.0], [121.5, 124.0, 152.9, 70.5, 74.5], [128.0, 109.5, 165.8, 91.0, 90.0], [129.5, 127.0, 184.4, 94.5, 94.5], [122.5, 126.5, 182.7, 86.5, 86.5], [121.5, 122.5, 172.2, 80.5, 83.5], [129.5, 118.0, 160.4, 82.5, 82.5], [122.0, 128.5, 164.5, 89.0, 96.0], [122.0, 121.0, 166.3, 87.0, 91.0], [128.5, 120.0, 174.2, 84.5, 88.5], [135.5, 115.5, 152.0, 85.5, 76.5], [127.0, 126.0, 176.2, 81.0, 81.0]]; // 每字墨塊本體的中心、配重、中心往左右各多寬（ink_atlas.py 印的）
// 七、八個字分兩排、上排四個：依每個字墨塊的實際寬度排（不黏、不出 26～694），超寬整排等比縮小（ref/字體3-數字/排版-num.py row()）
const WIDE = { 7: [[150, 150, 150, 150, 276], [172, 172, 262, 484]], 8: [[165, 165, 165, 165, 285], [185, 185, 185, 215, 500]] };
function row(text, sizes, y) {
  const left = 26, right = 694, gap = 0.07, ws = sizes.map((z, i) => { const [, , weight, a, b] = GLYPHS[DIGITS.indexOf(text[i])]; return [z / weight * a, z / weight * b]; }), all = ws.reduce((s, [a, b]) => s + a + b, 0) + gap * sizes.slice(1).reduce((s, z) => s + z, 0), k = Math.min(1, (right - left) / all); let x = left + (right - left - all * k) / 2;
  return ws.map(([a, b], i) => { const at = [x + a * k, y + (i % 2 ? 8 : -8), sizes[i] * k, [-5, 4, -4, 5][i % 4]]; x += (a + b + gap * (sizes[i + 1] ?? 0)) * k; return at; });
}
const place = text => { const wide = WIDE[text.length]; if (!wide) return LAY[text.length]; const [top, low] = wide.map(r => [r.slice(0, -1), r.at(-1)]); return [...row(text.slice(0, 4), ...top), ...row(text.slice(4), ...low)]; };
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const landAt = (i, n) => i * TOTAL.stepMs + (i === n - 1 ? TOTAL.restMs : 0) + TOTAL.landMs; // 第 i 個字（共 n 個）落定的時刻
// 開始砸字後第 ms 毫秒，第 i 個字在哪；還沒出現＝null。S：畫面短邊／430
export function totalPose(text, i, ms, { W, S }) {
  const n = text.length, land = landAt(i, n), u = clamp((ms - land + TOTAL.landMs) / TOTAL.landMs), big = i === n - 1; if (ms < land - TOTAL.landMs) return null; const [x, y, size, tilt] = place(text)[i], e = u * u, g = DIGITS.indexOf(text[i]), [bx, by, weight, left, right] = GLYPHS[g], q = 430 / 720 * S, k = size * q * (1 + (1 - e) * (big ? 1.5 : 0.9)) / weight;
  return { g, x: W / 2 + (x - 360) * q, y: (y + 28) * q, k, a: (tilt + (1 - e) * (tilt > 0 ? 9 : -9)) * Math.PI / 180, bx, by, left, right, soft: (1 - e) * 5 * S, alpha: clamp(u * 3), hot: u < 1 ? 0 : Math.exp(-(ms - land) * (big ? 0.009 : 0.016)) * (big ? 1 : 0.45) };
}
// 每落一個字震一下，最後一個最重；mid：整串字的正中
export function totalShake(n, ms, S = 1) { let v = 0; for (let i = 0; i < n; i++) { const t = ms - landAt(i, n); if (t >= 0) v += (i === n - 1 ? 8.2 : 3.3) * Math.exp(-t * 0.016) * Math.cos(t * 0.075); } return { x: 0.4 * v * S, y: v * S }; }
export const totalMid = (W, S) => [W / 2 + 6 * S, 255 * S];

// ---- 字背後的星雲（使用者 12/23：不要那一圈線條爆炸，改成當下同色系同款的星雲）----
// 前面的字在砸：很淡的星塵往最後那個字的位置聚。最後一個字落下的同一格：這一刀的星雲從字背後像墨在水裡炸開，約 120 毫秒撐到最大，之後慢慢翻動當底；退場跟著字一起順刀的方向被帶走。
// ★ rx、ry 撐到最大的橫、直半徑（畫面短邊 430 為準；使用者看過樣片選奔放的這一種）；openMs 炸開的快慢（三倍時間到 95%）；slowMs 之後慢慢移到整串字的正中；k 多濃；most 橢圓最多佔畫面幾成（實際看到的約 1.2 倍，合起來不超過 45%；橫向、電腦的畫面會縮小）；puffs 幾團雲、dust 幾顆星塵
export const BLOOM = Object.freeze({ rx: 304, ry: 164, openMs: 42, slowMs: 420, k: 0.86, most: 0.355, puffs: 9, dust: 40 });
// 這一刀九團雲各往哪裡鼓：[方向, 多遠, 多大, 慢慢轉的快慢]，第一團留在正中
export const bloomPuffs = rnd => Array.from({ length: BLOOM.puffs }, (_, i) => [i * 2.39996 + rnd() * 1.4, i ? 0.41 + 0.456 * rnd() : 0, 0.46 + 0.2 * rnd(), rnd() - 0.5]);
// 開始砸字後第 ms 毫秒：at 中心與半徑（css px）、open 撐開幾成、age 炸開後幾秒、k 濃度、puffs 每團 [x, y, 1÷大小, 0]（中心為原點、半徑為 1）、dust 星塵的濃度與聚到幾成。still：減少動態、省電＝不炸不翻，淡淡一層直接淡入
export function bloomAt(text, ms, L, puffs, still = false) {
  const n = text.length, t = ms - (still ? 0 : landAt(n - 1, n)), p = totalPose(text, n - 1, 1e4, L), mid = totalMid(L.W, L.S), open = still ? 1 : t < 0 ? 0 : 1 - Math.exp(-t / BLOOM.openMs), slow = still ? 1 : 1 - Math.exp(-Math.max(t, 0) / BLOOM.slowMs), age = still ? 0 : Math.max(t, 0) / 1000, u = clamp(ms / landAt(n - 1, n)), w = BLOOM.rx + 18, h = BLOOM.ry + 16, big = L.S * Math.min(1, Math.sqrt(BLOOM.most * L.W * L.H / (0.785 * Math.min(2 * w * L.S, L.W) * 2 * h * L.S)));
  return { open, age, k: still ? 0.5 * clamp(t / 250) : clamp(t / 16) * (1 + (BLOOM.k - 1) * slow),
    at: [p.x + (mid[0] - p.x) * (0.55 * open + 0.3 * slow), p.y + (mid[1] - p.y) * (0.45 * open + 0.35 * slow), (45 + (BLOOM.rx - 45) * open + 18 * slow) * big, (37 + (BLOOM.ry - 37) * open + 16 * slow) * big],
    puffs: puffs.flatMap(([a, far, size, turn]) => { const w = a + age * 0.12 * turn, r = far * (0.82 + 0.18 * open + 0.09 * age); return [Math.cos(w) * r, Math.sin(w) * r, 1 / (size * (0.6 + 0.4 * open) * (1 + 0.08 * age)), 0]; }),
    dust: still ? 0 : clamp((ms - 20) / 200) * (1 - clamp(t / 60)), dustIn: u, dustAt: [p.x, p.y, 235 * L.S, 150 * L.S] };
}
