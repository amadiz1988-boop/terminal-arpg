// G8L-211 河、湖、池塘、護城河的水面頂點（使用者 12/26：「海跟河、湖、池塘還是不太一樣」）。進圖時在背景執行緒算一次（odin-map-chunks.mjs cutPosted）：每個角的水深、離岸多遠、河道座標。純算式，不碰 WebGL。
// 原廠對照：roBrowserLegacy 每張圖的水都是同一張會動的貼圖平鋪（Renderer/Map/Water.js），不知道哪裡深、哪裡是岸、水往哪流。
// 河道座標 (s, n)：把水面當成真的水流（沒有旋渦的流）解一次，s＝往下游走了多遠、n＝離左右岸多遠，兩者處處垂直。花紋貼在 (s, n) 上往下游推，彎處自然跟著彎、繞過小島；不必在著色器裡用流向圖兩張交替（會一脹一縮、每層多讀一次圖）。
//   湖、池塘、護城河沒有水流：(s, n)＝順風、橫風。
// 頂點和原廠水面網格一一對應（每片 6 個點，先後一樣）→ 切塊與挑塊（waterChunks）直接共用；水底也用這一份畫（同一片的地面貼圖座標也帶著），原廠地面那幾片就不送。
export const FRESH_STRIDE = 24, CORNERS = 2048, MINE = 8192; // 每個點：x（Int16 格；再加 CORNERS×哪個角＋MINE×水底誰畫：0 原廠照舊、1 我們畫、2 我們畫而且跟著波紋晃、3 沒有地面或看不到底）、z（Int16 格）、水深（Float32 格，水上是負的；和原廠地面的高度一個位元都不差，接縫才不會透光）、s、n（Int16 ÷16 格）、流向 x、z（Int8 ÷127）、多快（Int8 ÷64，1＝這條河的中位數）、離岸（Int8 ÷4 格，最多 31.75）、水底的貼圖座標（Uint16）、往東往北各走一格貼圖差多少（Int8 ×4，乘上 turn）
const CORNER = [0, 1, 3, 3, 2, 0], LINK = 0.1, SMALL = 24, EDGE = 3, OPEN = 8, WET = 0.05, NEAR = 2e-3; // 一片 6 個點各是哪個角（0 西南、1 東南、2 西北、3 東北）；兩片之間的邊至少幾格深才算相通；幾片以下的水窪不流；離圖邊幾片內算碰到（水面多半停在離邊 2 片的地方）；底下沒有地面的水（圖邊那一圈）當成幾格深：看不到底，不會露出後面的空白；四個角都在水下這麼深，水底才換我們畫；河道座標算到只差幾片就好（存的時候本來就只存到 1/16 格）
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// 第一個參數＝原廠地面那一包（mesh 每點 12 個數、waterMesh 每點 5 個數、width、height：片數，一片 2 格）。flow：要不要解水流（河）；wind：沒有水流時花紋的方向（單位向量）
export function freshMesh({ mesh, waterMesh, waterVertCount, width: W, height: H, textures = [] }, { flow = false, wind = [1, 0], shelf = [0, 0], clear = Infinity } = {}) { // shelf：離岸每格看起來再深幾格、最多幾格；clear：看起來這麼深就完全看不到底
  const N = W * H, quads = waterVertCount / 6, level = waterMesh[1], has = new Uint8Array(N), land = new Uint8Array(N), cell = new Int32Array(quads), deep = new Float32Array(N * 4), pic = new Float32Array(N * 8); // has 有水面、land 有地面的頂面（圖外、沒有地面的地方不是岸）；deep：每一片四個角在水下幾格；pic：四個角的貼圖座標
  for (let i = 0; i < quads; i++) has[cell[i] = Math.round(waterMesh[i * 30] / 2) + Math.round(waterMesh[i * 30 + 2] / 2) * W] = 1;
  for (let o = 0; o < mesh.length; o += 72) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (let a = o; a < o + 72; a += 12) { x0 = Math.min(x0, mesh[a]); x1 = Math.max(x1, mesh[a]); z0 = Math.min(z0, mesh[a + 2]); z1 = Math.max(z1, mesh[a + 2]); }
    if (x1 - x0 < 1.9 || z1 - z0 < 1.9) continue; // 牆
    const c = Math.round(x0 / 2) + Math.round(z0 / 2) * W; land[c] = 1; if (has[c]) for (let a = o; a < o + 72; a += 12) { const q = c * 4 + (mesh[a] > x0 + 1 ? 1 : 0) + (mesh[a + 2] > z0 + 1 ? 2 : 0); deep[q] = mesh[a + 1] - level; pic[q * 2] = mesh[a + 6]; pic[q * 2 + 1] = mesh[a + 7]; } // y 往下為正
  }
  for (let c = 0; c < N; c++) if (has[c] && !land[c]) for (let k = 0; k < 4; k++) { // 和有地面的那幾片共用的角照它們的深度，水色才不會切一條線
    const x = c % W, X = x + (k & 1 ? 1 : -1), z = (c - x) / W, Z = z + (k >> 1 ? 1 : -1), side = X >= 0 && X < W ? z * W + X : -1, up = Z >= 0 && Z < H ? Z * W + x : -1, both = side >= 0 && up >= 0 ? Z * W + X : -1, at = [[side, k ^ 1], [up, k ^ 2], [both, k ^ 3]].filter(([j]) => j >= 0 && land[j]).map(([j, q]) => deep[j * 4 + q]); deep[c * 4 + k] = at.length ? Math.max(...at, 0) : OPEN;
  }
  const far = shoreOf(W, H, has, deep, land), river = flow ? streamOf(W, H, has, deep) : null, data = new ArrayBuffer(quads * 6 * FRESH_STRIDE), I = new Int16Array(data), T = new Uint16Array(data), B = new Int8Array(data), Y = new Float32Array(data), main = [0, 0];
  // 哪幾片的水底換我們畫：四個角都在水下。四個角都看不到底、旁邊八片也是 → 連畫都不用畫
  const kind = new Uint8Array(N), dark = new Uint8Array(N), ring = (c, is) => { const x = c % W, z = (c - x) / W; for (let j = Math.max(0, z - 1); j <= Math.min(H - 1, z + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(W - 1, x + 1); i++) if (!is(i + j * W)) return false; return true; };
  for (let c = 0; c < N; c++) if (has[c] && land[c]) { let low = Infinity, seen = false; for (let k = 0; k < 4; k++) { low = Math.min(low, deep[c * 4 + k]); if (deep[c * 4 + k] + Math.min(far[c % W + (k & 1) + (Math.floor(c / W) + (k >> 1)) * (W + 1)] * shelf[0], shelf[1]) < clear) seen = true; } kind[c] = Number(low > WET); dark[c] = Number(!seen); } // 1 我們畫
  for (let c = 0; c < N; c++) if (kind[c] && ring(c, j => dark[j] === 1)) kind[c] = 2; // 2 看不到
  let turn = 1e-9, deepest = 0; const step = (c, k, a, b, e, f) => (pic[(c * 4 + a) * 2 + k] - pic[(c * 4 + b) * 2 + k] + pic[(c * 4 + e) * 2 + k] - pic[(c * 4 + f) * 2 + k]) / 4, steps = c => [step(c, 0, 1, 0, 3, 2), step(c, 0, 2, 0, 3, 1), step(c, 1, 1, 0, 3, 2), step(c, 1, 2, 0, 3, 1)]; for (let i = 0; i < quads; i++) if (land[cell[i]]) for (const v of steps(cell[i])) turn = Math.max(turn, Math.abs(v)); // 一片 2 格
  for (let i = 0, v = 0; i < quads; i++) { const J = steps(cell[i]).map(v => Math.round(v / turn * 127)); for (const k of CORNER) {
    const c = cell[i]; if (land[c]) deepest = Math.max(deepest, deep[c * 4 + k]); const x = c % W + (k & 1), z = Math.floor(c / W) + (k >> 1), X = x * 2, Z = z * 2, q = c * 4 + k, live = river !== null && river.on[c] === 1, w = v * FRESH_STRIDE / 2, b = v++ * FRESH_STRIDE + 12;
    I[w + 4] = clamp(Math.round((live ? river.s[q] : X * wind[0] + Z * wind[1]) * 16), -32767, 32767); I[w + 5] = clamp(Math.round((live ? river.n[q] : Z * wind[0] - X * wind[1]) * 16), -32767, 32767);
    B[b] = Math.round((live ? river.dx[q] : wind[0]) * 127); B[b + 1] = Math.round((live ? river.dz[q] : wind[1]) * 127); B[b + 2] = live ? clamp(Math.round(river.v[q] * 64), 0, 127) : 0; if (live) { main[0] += river.dx[q]; main[1] += river.dz[q]; }
    const whole = kind[c] === 1 && [c, k & 1 ? c + 1 : c - 1, k >> 1 ? c + W : c - W, (k & 1 ? c + 1 : c - 1) + (k >> 1 ? W : -W)].every(j => !(land[j] ?? 0) || kind[j] > 0); // 這個角旁邊有原廠照舊畫的地面：不折射，接得起來
    I[w] = X + CORNERS * k + MINE * (!land[c] || kind[c] === 2 ? 3 : kind[c] === 1 ? (whole ? 2 : 1) : 0); I[w + 1] = Z; Y[w / 2 + 1] = deep[q]; B[b + 3] = Math.min(127, Math.round(far[x + z * (W + 1)] * 4)); T[w + 8] = Math.round(clamp(pic[q * 2], 0, 1) * 65535); T[w + 9] = Math.round(clamp(pic[q * 2 + 1], 0, 1) * 65535); for (let j = 0; j < 4; j++) B[b + 8 + j] = J[j];
  } }
  const d = Math.hypot(...main); return { fresh: I, level: -level, size: [W * 2, H * 2], turn, deepest, sheet: [Math.max(1, Math.round(Math.sqrt(textures.length))), Math.max(1, Math.ceil(Math.sqrt(textures.length)))], hide: kind, pool: { level, W, H, has, deep, see: clear }, drift: d > 0 ? main.map(v => v / d) : [...wind] }; // drift：大致往哪邊流（細波順著它走）；deepest：水底最低比水面低幾格；sheet：地面拼圖幾欄幾列（Loaders/Ground.js）；hide：原廠地面不用再送的那幾片（odin-map-chunks.mjs sortSea，用完就丟）；pool：找泡在水裡的橋墩、樹幹用（odin-fresh-sunk.mjs，用完就丟）
}

// 每個角離岸幾格（兩趟倒角距離）。岸＝旁邊有「有地面但沒有水」的片，或這個角本身露出水面
function shoreOf(W, H, has, deep, land) {
  const w = W + 1, h = H + 1, D = new Float32Array(w * h).fill(1e4), at = (x, z) => (x < 0 || z < 0 || x >= w || z >= h ? 1e4 : D[x + z * w]);
  for (let c = 0; c < W * H; c++) if (land[c]) for (let k = 0; k < 4; k++) if (!has[c] || deep[c * 4 + k] <= 0) D[c % W + (k & 1) + (Math.floor(c / W) + (k >> 1)) * w] = 0;
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) { const i = x + z * w; D[i] = Math.min(D[i], at(x - 1, z) + 2, at(x, z - 1) + 2, at(x - 1, z - 1) + 2.828, at(x + 1, z - 1) + 2.828); }
  for (let z = h - 1; z >= 0; z--) for (let x = w - 1; x >= 0; x--) { const i = x + z * w; D[i] = Math.min(D[i], at(x + 1, z) + 2, at(x, z + 1) + 2, at(x + 1, z + 1) + 2.828, at(x - 1, z + 1) + 2.828); }
  return D;
}

// 水流：每一塊相連的水各解一次。出口＝碰到圖邊最寬的那一處（沒有就是最寬的水面），源頭＝離出口夠遠的其他門、每一條支流的盡頭。
//   1. 當成水從源頭流到出口（岸不透水），窄的地方水比較好走（導水度＝1／河寬）→ 走一格的落差到處都差不多，花紋的大小與速度也就差不多；主流彎道外側快、內側慢，和真的河一樣。
//   2. 落差的方向＝往下游。照這個方向各配一張最貼合的座標：s 往下游、n 往左岸（最小平方；轉彎、分岔處的誤差攤開來，看不出接縫）。
// 回傳每一片四個角的 s、n、流向（單位向量）、多快（1＝這條河的中位數，窄處快、死水灣慢）；on＝這一片有沒有解
export function streamOf(W, H, has, deep) {
  const N = W * H, L = new Int32Array(N * 4).fill(-1), edge = (c, a, b) => Math.max(deep[c * 4 + a], deep[c * 4 + b]); // L：東、西、北、南相通的那一片
  for (let c = 0; c < N; c++) {
    if (!has[c]) continue; const e = c + 1, n = c + W;
    if (e % W && has[e] && Math.min(edge(c, 1, 3), edge(e, 0, 2)) > LINK) { L[c * 4] = e; L[e * 4 + 1] = c; } if (n < N && has[n] && Math.min(edge(c, 2, 3), edge(n, 0, 1)) > LINK) { L[c * 4 + 2] = n; L[n * 4 + 3] = c; }
  }
  const four = () => new Float32Array(N * 4), out = { on: new Uint8Array(N), s: four(), n: four(), dx: four(), dz: four(), v: four() }, seen = new Uint8Array(N), wide = widthOf(W, H, has);
  for (let start = 0; start < N; start++) {
    if (!has[start] || seen[start]) continue; const list = [start]; seen[start] = 1; for (let a = 0; a < list.length; a++) for (let i = list[a] * 4, e = i + 4; i < e; i++) { const j = L[i]; if (j >= 0 && !seen[j]) { seen[j] = 1; list.push(j); } }
    if (list.length >= SMALL) flowOf(list, { W, H, L, wide, out });
  }
  return out;
}
function widthOf(W, H, has) { // 每一片所在的水道多寬（片）：量得到的最大一個圓蓋到它。圖邊外當成水還在繼續
  const N = W * H, D = new Float32Array(N), R = new Float32Array(N), at = (x, z) => (x < 0 || z < 0 || x >= W || z >= H ? 1e4 : D[x + z * W]), near = (x, z) => Math.min(x, z, W - 1 - x, H - 1 - z) < EDGE;
  for (let c = 0; c < N; c++) D[c] = has[c] || near(c % W, Math.floor(c / W)) ? 1e4 : 0;
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) { const i = x + z * W; D[i] = Math.min(D[i], at(x - 1, z) + 1, at(x, z - 1) + 1, at(x - 1, z - 1) + 1.414, at(x + 1, z - 1) + 1.414); }
  for (let z = H - 1; z >= 0; z--) for (let x = W - 1; x >= 0; x--) { const i = x + z * W; D[i] = Math.min(D[i], at(x + 1, z) + 1, at(x, z + 1) + 1, at(x + 1, z + 1) + 1.414, at(x - 1, z + 1) + 1.414); }
  for (let c = 0; c < N; c++) {
    const r = Math.min(D[c], 40), x = c % W, z = (c - x) / W; if (!has[c] || r < Math.max(at(x - 1, z), at(x + 1, z), at(x, z - 1), at(x, z + 1)) - 0.5) continue; const k = Math.ceil(r); // 只從水道中線往外畫圓
    for (let j = Math.max(0, z - k); j <= Math.min(H - 1, z + k); j++) for (let i = Math.max(0, x - k); i <= Math.min(W - 1, x + k); i++) if (Math.hypot(i - x, j - z) <= r) { const q = i + j * W; if (R[q] < r) R[q] = r; }
  }
  for (let c = 0; c < N; c++) R[c] = Math.max(1, 2 * R[c] - 1); return R;
}
function flowOf(list, { W, H, L, wide, out }) {
  const n = list.length, at = new Map(list.map((c, i) => [c, i])), link = new Int32Array(n * 4), dist = new Int32Array(n), Q = new Int32Array(n), w = list.map(c => wide[c]); for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { const j = L[list[i] * 4 + k]; link[i * 4 + k] = j < 0 ? -1 : at.get(j); } // 以下的編號都是這一塊水裡的第幾片
  const spread = from => { dist.fill(-1); let a = 0, b = 0; for (const c of from) { dist[c] = 0; Q[b++] = c; } while (a < b) { const c = Q[a++]; for (let i = c * 4; i < c * 4 + 4; i++) { const j = link[i]; if (j >= 0 && dist[j] < 0) { dist[j] = dist[c] + 1; Q[b++] = j; } } } return dist[Q[b - 1]]; };
  const side = c => { const x = list[c] % W, z = (list[c] - x) / W; return Math.min(x, z, W - 1 - x, H - 1 - z) < EDGE; }, all = list.map((_, i) => i), doors = [], left = new Set(all.filter(side));
  for (const c of left) { const g = [c]; left.delete(c); for (let a = 0; a < g.length; a++) for (let k = 0; k < 4; k++) { const j = link[g[a] * 4 + k]; if (left.delete(j)) g.push(j); } doors.push(g); }
  doors.sort((a, b) => b.length - a.length); let gate = doors[0]; if (!gate) { const top = Math.max(...w), wideOnes = all.filter(i => w[i] > top * 0.95); gate = [wideOnes[wideOnes.length >> 1]]; }
  const long = spread(gate); if (long < 6) return; const fixed = new Int8Array(n); for (const c of gate) fixed[c] = 2; // 1 源頭、2 出口
  for (const g of doors.slice(1)) if (Math.min(...g.map(c => dist[c])) > Math.max(6, 2 * w[g[0]])) for (const c of g) fixed[c] = 1;
  for (const [tip, reach] of tips(all, dist, link, w)) if (reach > Math.max(5, 1.5 * w[tip])) for (const c of all) if (dist[c] >= dist[tip] - 1 && !fixed[c] && Math.hypot(list[c] % W - list[tip] % W, Math.floor(list[c] / W) - Math.floor(list[tip] / W)) <= w[tip]) fixed[c] = 1;
  if (!fixed.includes(1)) { for (const c of all) if (dist[c] >= long - 1 - long * 0.05) fixed[c] = 1; }
  // 第 1 步：落差
  const phi = new Float64Array(n), one = new Float64Array(n * 4); for (let c = 0; c < n; c++) { phi[c] = fixed[c] === 1 ? 0 : fixed[c] === 2 ? 1 : 1 - dist[c] / long; for (let k = 0; k < 4; k++) { const j = link[c * 4 + k]; if (j >= 0) one[c * 4 + k] = 2 / (w[c] + w[j]); } }
  solve(layersOf(list, W, link, one, fixed), phi, link, one, null, NEAR / long);
  const slopes = u => { const g = new Float64Array(n * 2); for (let c = 0; c < n; c++) for (let k = 0; k < 2; k++) { const a = link[c * 4 + k * 2], b = link[c * 4 + k * 2 + 1]; g[c * 2 + k] = a < 0 ? (b < 0 ? 0 : u[c] - u[b]) : b < 0 ? u[a] - u[c] : (u[a] - u[b]) / 2; } return g; }; // 每一片往東、往北各差多少
  // 第 2 步：照落差的方向配座標。兩邊是岸的那個方向沒有水流
  const gx = new Float64Array(n), gz = new Float64Array(n), size = []; for (let c = 0; c < n; c++) { const f = k => (link[c * 4 + k] >= 0 ? phi[link[c * 4 + k]] - phi[c] : 0); gx[c] = (f(0) - f(1)) / 2; gz[c] = (f(2) - f(3)) / 2; if (!fixed[c]) size.push(Math.hypot(gx[c], gz[c])); }
  size.sort((a, b) => a - b); const mid = size[size.length >> 1]; if (!(mid > 0)) return;
  const fast = new Float64Array(n), t = new Float64Array(n * 4), u = new Float64Array(n * 4); for (let c = 0; c < n; c++) { const g = Math.hypot(gx[c], gz[c]), k = g > 0 ? Math.min(Math.max(g / mid, 0.6), 1.5) / g : 0; fast[c] = fixed[c] && side(c) ? 1 : g / mid; gx[c] *= k; gz[c] *= k; } // 圖邊的門落差是定死的，量不出多快：當成照常在流
  const trust = c => (fixed[c] ? 0.02 : Math.min(1, 0.05 + fast[c])), pull = new Float64Array(n * 4); // 源頭、出口、死水灣的方向不可靠：照旁邊的順過去
  for (let c = 0; c < n; c++) for (let k = 0; k < 4; k++) { const j = link[c * 4 + k]; if (j < 0) continue; const a = trust(c), b = trust(j), X = (gx[c] * a + gx[j] * b) / (a + b), Z = (gz[c] * a + gz[j] * b) / (a + b), dx = k === 0 ? 1 : k === 1 ? -1 : 0, dz = k === 2 ? 1 : k === 3 ? -1 : 0; pull[c * 4 + k] = Math.min(a, b); t[c * 4 + k] = X * dx + Z * dz; u[c * 4 + k] = X * dz - Z * dx; }
  const S = new Float64Array(n), T = new Float64Array(n); spread([gate[0]]); for (let a = 1; a < n; a++) { const c = Q[a]; for (let k = 0; k < 4; k++) { const j = link[c * 4 + k]; if (j >= 0 && dist[j] === dist[c] - 1) { S[c] = S[j] - t[c * 4 + k]; T[c] = T[j] - u[c * 4 + k]; break; } } } // 起步值：沿著路一片一片加過去
  const pin = new Uint8Array(n); pin[0] = 1; const layers = layersOf(list, W, link, pull, pin); solve(layers, S, link, pull, t, NEAR); solve(layers, T, link, pull, u, NEAR); const low = S.reduce((a, b) => Math.min(a, b), Infinity);
  const P = slopes(S), R = slopes(T), usual = Math.sqrt(median(w)), quick = w.map(v => usual / Math.sqrt(v)); for (let c = 0; c < n; c++) for (let k = 0; k < 4; k++) { // 每個角：圍著它、繞得到的那幾片，各自沿自己的坡度推到這個角再平均（哪一片來算都是同一組，接縫才接得起來）
    const x = k & 1 ? 1 : -1, z = k >> 1 ? 1 : -1, X = x > 0 ? 0 : 1, Z = z > 0 ? 2 : 3, to = (j, d) => (j >= 0 ? link[j * 4 + d] : -1), q = list[c] * 4 + k; let a = to(c, X), b = to(c, Z), e = to(a, Z), s = 0, m = 0, vx = 0, vz = 0, v = 0, i = 0; if (e < 0) e = to(b, X); if (a < 0) a = to(e, Z ^ 1); if (b < 0) b = to(e, X ^ 1); // a 左右、b 上下、e 斜對面那一片
    for (const [j, X, Z] of [[c, x, z], [a, -x, z], [b, x, -z], [e, -x, -z]]) if (j >= 0) { s += S[j] + (P[j * 2] * X + P[j * 2 + 1] * Z) / 2; m += T[j] + (R[j * 2] * X + R[j * 2 + 1] * Z) / 2; vx += P[j * 2]; vz += P[j * 2 + 1]; v += fast[j] * quick[j]; i++; }
    const d = Math.hypot(vx, vz) || 1; out.s[q] = (s / i - low) * 2; out.n[q] = m / i * 2; out.dx[q] = vx / d; out.dz[q] = vz / d; out.v[q] = v / i; // 一片 2 格
  }
  for (const c of list) out.on[c] = 1;
}
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];
function tips(all, dist, link, w) { // 每一條支流的盡頭、那條支流多長（片）：從最遠的往回收，兩條碰在一起時短的那條到這裡為止
  const root = new Int32Array(all.length).fill(-1), peak = new Int32Array(all.length), found = [], find = c => { while (root[c] !== c) c = root[c] = root[root[c]]; return c; };
  for (const c of [...all].sort((a, b) => dist[b] - dist[a])) { root[c] = c; peak[c] = c; for (let k = 0; k < 4; k++) { const j = link[c * 4 + k]; if (j < 0 || root[j] < 0) continue; let a = find(c), b = find(j); if (a === b) continue; if (dist[peak[a]] < dist[peak[b]]) [a, b] = [b, a]; if (peak[b] !== c) found.push([peak[b], dist[peak[b]] - dist[c] - w[c] / 2]); root[b] = a; } } // 減半個河寬：併進大河時，走到大河中間才碰頭
  found.push([peak[find(all[0])], dist[peak[find(all[0])]]]); return found;
}
// 每一片＝四周的加權平均（t：到隔壁應該差多少），整塊水一起解。一片一片往外傳的話，河越長要傳越多趟（幾百到上千趟，圖邊還會沒傳到、花紋被拉長）；
// 這裡把格子 2×2、4×4… 越併越粗，整條河的大方向在粗的那幾層一次算對，細的只修近處（多層格子當預處理的共軛梯度法），河多長都只要十幾趟
export function layersOf(list, W, link, pull, fixed) { // fixed：答案已經知道的那幾片。每一層：n 幾格、x z 在哪、to w 鄰居與力道（從 at[c] 到 at[c + 1]）、own 自己的總力道、g 併到下一層的哪一格
  const n = list.length, fine = { n, x: Int32Array.from(list, c => c % W), z: Int32Array.from(list, c => Math.floor(c / W)), at: new Int32Array(n + 1), to: new Int32Array(n * 4), w: new Float64Array(n * 4), own: new Float64Array(n) }, out = [fine]; let m = 0;
  for (let c = 0; c < n; c++) { if (!fixed[c]) for (let q = c * 4; q < c * 4 + 4; q++) { const j = link[q]; if (j < 0) continue; fine.own[c] += pull[q]; if (!fixed[j]) { fine.to[m] = j; fine.w[m++] = pull[q]; } } fine.at[c + 1] = m; }
  for (let L = fine; L.n > 8;) { // 同一個 2×2 裡接在一起的才併
    const g = L.g = new Int32Array(L.n).fill(-1), x = [], z = [], row = [], at = [0], to = [], w = [], own = []; let k = 0; // row：照新的格子排好
    for (let a = 0; a < L.n; a++) if (g[a] < 0 && L.own[a] > 0) { const X = L.x[a] >> 1, Z = L.z[a] >> 1; g[a] = x.length; row.push(a); for (; k < row.length; k++) for (let q = L.at[row[k]]; q < L.at[row[k] + 1]; q++) { const j = L.to[q]; if (g[j] < 0 && L.x[j] >> 1 === X && L.z[j] >> 1 === Z) { g[j] = x.length; row.push(j); } } x.push(X); z.push(Z); }
    if (x.length > L.n * 0.9) break; const seen = new Int32Array(x.length).fill(-1);
    for (let a = 0; a < row.length;) { const id = g[row[a]], from = to.length; let sum = 0; for (; a < row.length && g[row[a]] === id; a++) { const c = row[a]; sum += L.own[c]; for (let q = L.at[c]; q < L.at[c + 1]; q++) { const j = g[L.to[q]]; if (j === id) { sum -= L.w[q]; continue; } if (seen[j] < from) { seen[j] = to.length; to.push(j); w.push(0); } w[seen[j]] += L.w[q] / SOFT; } } own.push(sum / SOFT); at.push(to.length); }
    out.push(L = { n: x.length, x, z, at, to, w, own });
  }
  for (const L of out) { L.e = new Float64Array(L.n); L.r = new Float64Array(L.n); } return out; // e 要再補多少、r 還差多少
}
const SOFT = 1.8; // 直接併起來的粗格子太硬，補得不夠：力道除以 1.8（Braess 1995）
function sweep({ n, at, to, w, own, e, r }, back) { for (let i = 0; i < n; i++) { const c = back ? n - 1 - i : i; if (!(own[c] > 0)) continue; let s = r[c]; for (let q = at[c]; q < at[c + 1]; q++) s += w[q] * e[to[q]]; e[c] = s / own[c]; } }
function cycle(all, k) { // 這一層先抹平近處，剩下的交給更粗的一層，補回來再抹一次（來回對稱，共軛梯度法才成立）
  const L = all[k], N = all[k + 1], { n, at, to, w, own, e, r, g } = L; e.fill(0); sweep(L, false); if (!N) { for (let i = 1; i < 8; i++) sweep(L, i % 2 === 1); return; }
  N.r.fill(0); for (let c = 0; c < n; c++) if (g[c] >= 0) { let s = r[c] - own[c] * e[c]; for (let q = at[c]; q < at[c + 1]; q++) s += w[q] * e[to[q]]; N.r[g[c]] += s; }
  cycle(all, k + 1); for (let c = 0; c < n; c++) if (g[c] >= 0) e[c] += N.e[g[c]]; sweep(L, true);
}
export function solve(all, u, link, pull, t, near) { // u 進來是猜的起點；一趟下來最多只再動 near 就算好了。回傳跑了幾趟
  const { n, at, to, w, own, e, r } = all[0], p = new Float64Array(n), v = new Float64Array(n); let was = 1;
  for (let c = 0; c < n; c++) { let s = 0; if (own[c] > 0) for (let q = c * 4; q < c * 4 + 4; q++) if (link[q] >= 0) s += pull[q] * (u[link[q]] - (t ? t[q] : 0) - u[c]); r[c] = s; }
  for (let i = 0; ; i++) {
    cycle(all, 0); let d = 0, a = 0, most = 0; for (let c = 0; c < n; c++) d += r[c] * e[c]; if (!(d > 0)) return i; const b = i ? d / was : 0; was = d; for (let c = 0; c < n; c++) p[c] = e[c] + b * p[c];
    for (let c = 0; c < n; c++) { let s = own[c] * p[c]; for (let q = at[c]; q < at[c + 1]; q++) s -= w[q] * p[to[q]]; v[c] = s; a += s * p[c]; } a = d / a;
    for (let c = 0; c < n; c++) { const s = a * p[c]; u[c] += s; r[c] -= a * v[c]; most = Math.max(most, Math.abs(s)); } if (most < near || i > 60) return i + 1;
  }
}
