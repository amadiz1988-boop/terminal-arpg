// G8L-211 手札的墨線花飾：每章第一個字的藤蔓、兩條之間的小花。一筆一筆算出來畫在透明的畫布上（翻頁的貼圖直接拿畫布去用），沒有圖檔。
const INK = 'rgb(58 36 22)';
const random = s => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const line = (g, d, width) => { g.lineWidth = width; g.stroke(new Path2D(d)); }, P = n => n.toFixed(2);
// 挖掉底下的線再畫輪廓：葉子、花瓣蓋在藤上，紙從中間透出來
const solid = (g, d, width) => { const p = new Path2D(d); g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 1; g.fill(p); g.globalCompositeOperation = 'source-over'; g.lineWidth = width; g.stroke(p); };
function leaf(g, x, y, a, l, fat = 0.36) {
  const c = Math.cos(a), s = Math.sin(a), at = (u, v) => `${P(x + c * u - s * v)} ${P(y + s * u + c * v)}`; solid(g, `M${at(0, 0)}C${at(l * 0.25, -l * fat)} ${at(l * 0.7, -l * fat * 0.9)} ${at(l, 0)}C${at(l * 0.65, l * fat * 0.55)} ${at(l * 0.3, l * fat * 0.6)} ${at(0, 0)}Z`, 0.8);
  line(g, `M${at(l * 0.08, 0)}Q${at(l * 0.5, -l * 0.08)} ${at(l * 0.82, -l * 0.02)}`, 0.5); for (const u of [0.3, 0.45, 0.6]) line(g, `M${at(l * u, -l * 0.05)}L${at(l * (u + 0.13), -l * fat * 0.5)}`, 0.4);
}
const dot = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
function bloom(g, x, y, r, a) {
  for (let i = 0; i < 5; i++) { const t = a + i * Math.PI * 0.4, u = t - 0.55, v = t + 0.55, R = r * 1.25; solid(g, `M${P(x)} ${P(y)}C${P(x + Math.cos(u) * R)} ${P(y + Math.sin(u) * R)} ${P(x + Math.cos(v) * R)} ${P(y + Math.sin(v) * R)} ${P(x)} ${P(y)}Z`, 0.8); line(g, `M${P(x + Math.cos(t) * r * 0.25)} ${P(y + Math.sin(t) * r * 0.25)}L${P(x + Math.cos(t) * r * 0.62)} ${P(y + Math.sin(t) * r * 0.62)}`, 0.45); } dot(g, x, y, r * 0.2);
}
function curl(g, cx, cy, r, a, turn, R, [fx, fy]) { // 一圈往裡捲的藤：外側長葉子，中間一朵花，從 fx,fy 長出來
  const pts = Array.from({ length: 61 }, (_, i) => { const t = i / 60, q = r * (1 - 0.68 * t), n = a + turn * t * 8.6; return [cx + Math.cos(n) * q, cy + Math.sin(n) * q, n + turn * Math.PI / 2]; }), [x, y, n] = pts[0];
  line(g, `M${P(fx)} ${P(fy)}Q${P(x - Math.cos(n) * r * 0.8)} ${P(y - Math.sin(n) * r * 0.8)} ${pts.map(p => `${P(p[0])} ${P(p[1])}`).join('L')}`, 1.15); for (let i = 3; i < 40; i += 6 + Math.floor(R() * 2)) leaf(g, pts[i][0], pts[i][1], pts[i][2] - turn * (0.7 + R() * 0.3), r * (0.5 - i * 0.004), 0.34); bloom(g, cx, cy, r * 0.3, R() * 2);
}
function open(canvas, w, h) { const k = Math.min(2, canvas.ownerDocument.defaultView.devicePixelRatio || 1), g = canvas.getContext('2d'); canvas.width = w * k; canvas.height = h * k; g.scale(k, k); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = INK; return g; }

export const CAP = 82; // 首字佔三行
/** 每章第一個字：四圈藤蔓中間留一塊空給字 */
export function drawCap(canvas, letter, serif) {
  const s = CAP, m = 3, g = open(canvas, s + 2 * m, s + 2 * m), R = random(11), r = s * 0.2, c = [s / 2, s / 2]; g.translate(m, m); for (const [x, y, a, turn] of [[0.2, 0.2, 0.6, -1], [0.8, 0.2, 2.5, 1], [0.2, 0.8, -0.6, 1], [0.8, 0.8, -2.5, -1]]) curl(g, x * s, y * s, r, a, turn, R, c);
  g.globalCompositeOperation = 'destination-in'; g.globalAlpha = 0.72; g.fillRect(-m, -m, s + 2 * m, s + 2 * m); g.font = `700 ${s * 0.72}px ${serif}`; g.textAlign = 'center'; g.globalAlpha = 1; g.globalCompositeOperation = 'destination-out'; g.lineWidth = 5; g.strokeText(letter, s / 2, s * 0.77); g.fillText(letter, s / 2, s * 0.77); g.globalCompositeOperation = 'source-over'; g.fillStyle = 'rgb(43 29 20)'; g.fillText(letter, s / 2, s * 0.77); canvas.dataset.done = letter;
}
/** 兩條之間的小花枝，左右對稱 */
export function drawSprig(canvas, w = 132, h = 22) {
  const g = open(canvas, w, h); for (const side of [1, -1]) {
    const R = random(5); g.save(); g.translate(w / 2, h / 2); g.scale(side, 1); const pts = [[7, 0, 0.12]]; let [x, y, a] = pts[0]; for (let i = 0; i < 46; i++) { const t = i / 46, step = 40.3 / 46; a -= 0.02 + 0.2 * t * t + 0.055 * t; x += Math.cos(a) * step * (1 - t * 0.55); y += Math.sin(a) * step * (1 - t * 0.55); pts.push([x, y, a]); }
    line(g, `M${pts.map(p => `${P(p[0])} ${P(p[1])}`).join('L')}`, 1.25); for (let i = 5; i < 33; i += 5 + Math.floor(R() * 2)) leaf(g, pts[i][0], pts[i][1], pts[i][2] + (i % 2 ? 1 : -1) * (0.75 + R() * 0.25), 13 * (0.3 + R() * 0.1) * (1 - i / 46 * 0.35)); dot(g, x, y, 1.6);
    line(g, `M10 1.5C24 8 40 2 ${w / 2 - 4} 1`, 1); leaf(g, 26, 4.5, 0.5, 8); leaf(g, 38, 3, -0.6, 8); dot(g, w / 2 - 1, 1, 1.1); g.restore();
  } bloom(g, w / 2, h / 2, 5.5, -1.57); canvas.dataset.done = '1';
}
