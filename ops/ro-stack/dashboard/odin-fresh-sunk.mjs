// G8L-211 泡在水裡的橋墩、柱子、樹幹、岸壁（使用者 12/26：「橋墩泡在水裡的部分看不到了，像被切斷，會補回來」）。原廠的水整片同一個透明度，水下的柱子一直看得到；我們的水照河床多深決定透明度，水深的地方柱子就被蓋掉。
// 做法：進圖時在背景執行緒把「泡在水裡的那幾面」挑出來、切在水面那一條線，水面畫完再用一筆補上，越深越淡、越偏水色（著色器在 odin-fresh-glsl.mjs legsCode，深淺每個像素自己算）。純算式，不碰 WebGL。
// 每個點 28 位元組：x、y（往下為正）、z（Float32）、貼圖座標（Float32 × 2）、法線（Int8 × 3）、離河床還有幾格（Int8 ÷16，負的＝在河床下面）、第幾張貼圖（Uint16；0＝地面拼圖，n＋1＝模型的第 n 張，同 odin-map-stacks.mjs codeTexture）
export const SUNK_STRIDE = 28;
const MOST = 20000, OPEN = 8; // 最多幾個點（547 KB；超過就先不要小片的）；沒有地面的水當成幾格深

// 第一個參數：odin-fresh-mesh.mjs freshMesh 算好的水（level 水面高、W H 幾片、has 哪幾片有水、deep 每片四個角在水下幾格、see 幾格深就看不到）；mesh 原廠地面（每點 12 個數，岸壁從這裡來；送出去之後就讀不到了，所以先挑好）。
// 回傳一個函式：模型那一包到了再叫（{ buffer 每角 9 個數, infos }，沒有＝只有岸壁），得到 { data, count }，一面都沒有＝null
export function sunken({ level, W, H, has, deep, see }, mesh) {
  const out = [], wet = (x, z) => { const i = Math.floor(x / 2), j = Math.floor(z / 2); return i >= 0 && j >= 0 && i < W && j < H && has[i + j * W] === 1 ? i + j * W : -1; };
  const bed = (x, z) => { // 這個位置的河床在水下幾格：四個角內插；不在水裡的（貼著岸的牆、柱子的邊、池子的轉角）照旁邊最深的那一片
    const c = wet(x, z); if (c >= 0) { const u = x / 2 - Math.floor(x / 2), v = z / 2 - Math.floor(z / 2), q = c * 4; return (deep[q] * (1 - u) + deep[q + 1] * u) * (1 - v) + (deep[q + 2] * (1 - u) + deep[q + 3] * u) * v; }
    let most = -OPEN; for (const [a, b] of [[-0.1, 0], [0.1, 0], [0, -0.1], [0, 0.1], [-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1], [-2, 0], [2, 0], [0, -2], [0, 2]]) { const k = wet(x + a, z + b); if (k >= 0) most = Math.max(most, deep[k * 4], deep[k * 4 + 1], deep[k * 4 + 2], deep[k * 4 + 3]); if (most > 0 && Math.abs(a + b) < 1) break; } return most;
  };
  const near = (x0, z0, x1, z1) => { let most = -1; for (let j = Math.max(0, Math.floor((z0 - 0.05) / 2)); j <= Math.min(H - 1, Math.floor((z1 + 0.05) / 2)); j++) for (let i = Math.max(0, Math.floor((x0 - 0.05) / 2)); i <= Math.min(W - 1, Math.floor((x1 + 0.05) / 2)); i++) { const c = i + j * W; if (has[c]) for (let k = 0; k < 4; k++) most = Math.max(most, deep[c * 4 + k]); } return most; }; // 碰得到的水最深幾格
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const cut = (poly, y, below) => { const r = []; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], p = below ? a[1] - y : y - a[1], q = below ? b[1] - y : y - b[1]; if (p >= 0) r.push(a); if ((p > 0 && q < 0) || (p < 0 && q > 0)) r.push(mix(a, b, p / (p - q))); } return r; }; // 留水下（below）或水上那一半
  function face(tri, code) { // 一個三角形：[x, y, z, 法線 3, 貼圖座標 2] × 3
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const p of tri) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]); }
    if (!(y1 > level + 0.02) || y0 > level + see || (code && tri[0][4] > 0.7 && tri[1][4] > 0.7 && tri[2][4] > 0.7)) return; const most = Math.min(near(x0, z0, x1, z1), see); if (most < 0.1 || y0 - level > most) return; // 朝下的面從水上看不到；沒碰到水、整個在河床下面
    const p = cut(cut(tri, level, true), level + most + 0.1, false); for (let k = 1; k + 1 < p.length; k++) { const [a, b, c] = [p[0], p[k], p[k + 1]], u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; out.push({ tri: [a, b, c], code, size: Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2 }); }
  }
  // 岸壁：地面裡直立的面（一片兩個三角形），只看貼著水的
  for (let o = 0; o < mesh.length; o += 72) { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = -Infinity; for (let a = o; a < o + 72; a += 12) { x0 = Math.min(x0, mesh[a]); x1 = Math.max(x1, mesh[a]); z0 = Math.min(z0, mesh[a + 2]); z1 = Math.max(z1, mesh[a + 2]); y1 = Math.max(y1, mesh[a + 1]); } if ((x1 - x0 > 1.9 && z1 - z0 > 1.9) || y1 <= level) continue; for (let t = o; t < o + 72; t += 36) face([0, 12, 24].map(k => [mesh[t + k], mesh[t + k + 1], mesh[t + k + 2], mesh[t + k + 3], mesh[t + k + 4], mesh[t + k + 5], mesh[t + k + 6], mesh[t + k + 7]]), 0); }
  return models => {
    if (models?.buffer) { const p = models.buffer; models.infos.forEach((o, b) => { for (let v = o.vertOffset * 9, end = v + o.vertCount * 9; v < end; v += 27) if (p[v + 1] > level || p[v + 10] > level || p[v + 19] > level) face([v, v + 9, v + 18].map(k => [p[k], p[k + 1], p[k + 2], p[k + 3], p[k + 4], p[k + 5], p[k + 6], p[k + 7]]), b + 1); }); }
    if (!out.length) return null; const list = out.length * 3 > MOST ? out.toSorted((a, b) => b.size - a.size).slice(0, Math.floor(MOST / 3)) : out, n = list.length * 3;
    const data = new ArrayBuffer(n * SUNK_STRIDE), F = new Float32Array(data), B = new Int8Array(data), S = new Uint16Array(data), q = v => Math.max(-127, Math.min(127, Math.round(v))); let k = 0;
    for (const { tri, code } of list) for (const p of tri) { const f = k * SUNK_STRIDE / 4, b = k++ * SUNK_STRIDE, l = Math.hypot(p[3], p[4], p[5]) || 1; F[f] = p[0]; F[f + 1] = p[1]; F[f + 2] = p[2]; F[f + 3] = p[6]; F[f + 4] = p[7]; for (let a = 0; a < 3; a++) B[b + 20 + a] = q(p[3 + a] / l * 127); B[b + 23] = q((bed(p[0], p[2]) - (p[1] - level)) * 16); S[b / 2 + 12] = code; }
    return { data: F, count: n };
  };
}
// 切塊用的外框（odin-map-chunks.mjs cutMap 算的是原本的位置）：邊緣會跟著水波晃一點
export function sunkBoxes(box) { for (let o = 0; o < box.length; o += 6) { box[o] -= 0.1; box[o + 2] -= 0.1; box[o + 3] += 0.1; box[o + 5] += 0.1; } }
