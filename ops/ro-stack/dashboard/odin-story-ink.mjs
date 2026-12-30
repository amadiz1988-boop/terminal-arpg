// G8L-211 手札裡的圖：載到時算一次，變成一張透明的畫布，翻頁、靜止都直接用它。沒有計時器、沒有每格回呼，也不靠 CSS 的混色、濾鏡、遮罩（iPhone 的 Safari 一樣）。
// 畫布上寫 data-as：drawn 畫在紙上（亮處透明，透出紙；四邊是每張不同的水彩邊）、photo 貼照片（舊相紙加膠帶）、face 人物（只收原圖被切斷的地方）。data-seed：同一張圖每次長一樣，不同的圖邊不重複；data-box：圖裡真的畫到的範圍。
// 圖留在 <img data-src>（看不見，放大和重算用），畫布緊接在它後面。loadArt(img) 載來畫（第二個給 false＝先抓好、先不畫）、drawArt(img) 現在畫、dropArt(img) 放掉，都可以重複叫；版面大小變了再叫一次就重算。
// 畫好的留著（drawn，舊的在前）：同一張、同樣大小、同樣裁法不重畫，內容重新載入時直接從舊的那張搬過來；tidyArt(還要用的) 超過 LIMIT 就從最久沒用的放掉，freeArt() 全部放掉。
const PAPER = [236, 214, 174], SHARP = 2, LIMIT = 24 * 1048576; // 紙的顏色；一點最多幾個像素；畫好的圖最多留幾個位元組
const drawn = new Set(), wipe = c => { drawn.delete(c); c.width = c.height = 0; delete c.dataset.done; }, bytes = () => [...drawn].reduce((n, c) => n + c.width * c.height * 4, 0);
const grain = new Float32Array(4096); for (let i = 0, s = 7; i < 4096; i++) { s = (s * 16807) % 2147483647; grain[i] = s / 2147483647; }
const noise = (x, y) => { const X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y, f = u * u * (3 - 2 * u), g = v * v * (3 - 2 * v), at = (i, j) => grain[((Y + j & 63) << 6) + (X + i & 63)]; return (at(0, 0) * (1 - f) + at(1, 0) * f) * (1 - g) + (at(0, 1) * (1 - f) + at(1, 1) * f) * g; };
const ease = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const seedOf = text => Array.from(String(text ?? '')).reduce((n, c) => (n * 31 + c.codePointAt(0)) % 9973, 17);

// 圖自己的紙有多白：每一色第 97 百分位。整張都暗的圖不硬拉亮
function white(px) { const bins = [0, 1, 2].map(() => new Uint32Array(256)); let n = 0; for (let i = 0; i < px.length; i += 28) { n++; for (let c = 0; c < 3; c++) bins[c][px[i + c]]++; } return bins.map(b => { let v = 255, left = n * 0.03; while (v > 0 && (left -= b[v]) > 0) v--; return Math.max(200, v); }); }

// 畫上去：把圖當成透明的顏料。a＝顏料多濃，亮處是 0；疊在紙色上剛好等於「紙 × 圖」
// bleed：伸到紙邊（l r 照樣不規則淡掉，不留一刀切的直邊；t b 不用收）；low：下緣讓字，沿一道弧淡掉 [左或右比較低, 高的那一頭在幾成高, 弧有多深（幾成高）, 多彎]
export function wash(px, w, h, k, seed, { bleed = '', low = null } = {}) {
  const W = white(px), lr = bleed.includes('l'), cw = w / k, ch = h / k, reach = Math.min(16, Math.min(cw, ch) * 0.07), far = 1e4, T = bleed.includes('t') ? far : 0, B = bleed.includes('b') || low ? far : 0, bow = low && Array.from({ length: w }, (_, x) => ch * (low[1] + low[2] * (low[0] === 'right' ? x / w : 1 - x / w) ** low[3]));
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    let r = px[i] / W[0], g = px[i + 1] / W[1], b = px[i + 2] / W[2]; const l = r * 0.3 + g * 0.59 + b * 0.11, X = x / k, Y = y / k; let edge = 1, rim = 0;
    const dx = Math.min(X, cw - X), dy = Math.min(Y + T, ch - Y + B), q = 20, d = dx < q && dy < q ? q - Math.hypot(q - dx, q - dy) : Math.min(dx, dy); // 圓角
    if (d < reach + 9) { const t = d - reach * (0.05 + 0.8 * noise(X / 38 + seed, Y / 38) + 0.15 * noise(X / 11 + seed * 3, Y / 11)) + noise(X / 1.7, Y / 1.7 + seed) - 0.5, thin = d - reach * 0.7 * noise(X / 19 + seed * 5, Y / 19); edge = 0.6 * ease(-0.5, 3.2, t) + 0.4 * ease(-1, 9, thin); rim = ease(7, 1.5, t) * ease(-1, 1.5, t) * ease(0.06, 0.4, 1 - l); } // 濃的一層收在裡面、有顏料的地方邊上深一點（天空不描邊），外面再暈一層淡的
    if (lr && Math.min(X, cw - X) < 64) edge *= ease(0, 1, (Math.min(X, cw - X) - 40 * noise(Y / 52 + seed * 7, X < cw / 2 ? 3 : 9) ** 1.3 - 7 * noise(Y / 9 + seed, X / 9)) / 17); // 伸到紙邊的兩側：有深有淺慢慢淡掉
    if (bow) edge *= ease(0, 1, (Math.min(bow[x], ch - 12) - Y) / 34 + 0.5 + (noise(X / 60 + seed, Y / 60) - 0.5) * 0.5 + (noise(X / 9, Y / 9 + seed) - 0.5) * 0.16); // 下緣：一道慢慢淡掉的弧
    const deep = 0.95 * (1 - 0.1 * rim), tone = v => Math.min(1, (1 - (1 - (l + (v - l) * 0.86)) * 0.94) * deep / 0.94 + 0.012); r = tone(r); g = tone(g); b = tone(b);
    const a = 1 - Math.min(r, g, b); if (a <= 0.004 || edge <= 0) { px[i + 3] = 0; continue; }
    px[i] = PAPER[0] * (r - 1 + a) / a; px[i + 1] = PAPER[1] * (g - 1 + a) / a; px[i + 2] = PAPER[2] * (b - 1 + a) / a; px[i + 3] = 255 * a * edge;
  }
}
// 舊照片：顏色退一點、黑的變棕、整張偏黃
export function age(px) { for (let i = 0; i < px.length; i += 4) { const l = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11; for (let c = 0; c < 3; c++) px[i + c] = (26 - c * 6 + (l + (px[i + c] - l) * 0.78) * 0.87) * [1, 0.965, 0.87][c]; } }
// 人物：整個人都留著，臉不動。只有被原圖切斷的地方薄薄收掉：最下面一條（高的 16%，慢慢淡掉），和碰到左右、上緣的那幾排（2～3 點）
export function trim(px, w, h, k, seed) {
  const cw = w / k, ch = h / k, band = ch * 0.16, solid = (x, y) => px[(y * w + x) * 4 + 3] > 120, inX = Math.min(w - 1, Math.ceil(k)), left = [], right = [], head = Array.from({ length: w }, (_, x) => solid(x, Math.min(h - 1, inX))); for (let y = 0; y < h; y++) { left.push(solid(inX, y)); right.push(solid(w - 1 - inX, y)); }
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    if (!px[i + 3]) continue; const X = x / k, Y = y / k, up = ch - Y, side = Math.min(left[y] ? X : 9, right[y] ? cw - X : 9), top = head[x] ? Y : 9; let e = 1;
    if (up < band) e = ease(0, 1, up / band + 0.34 * ease(0, 0.5, up / band) * ease(1, 0.5, up / band) * (noise(X / 24 + seed, Y / 9) + 0.4 * noise(X / 3 + seed, Y / 12) - 0.7)); // 像筆上水多了慢慢淡掉，不是撕開
    if (side < 4 || top < 4) e *= ease(0, 3.4, Math.min(side, top) + 0.8 * noise(X / 3 + seed, Y / 7) - 0.4);
    px[i] *= 0.985; px[i + 1] *= 0.962; px[i + 2] *= 0.915; px[i + 3] *= e; // 紙的底色透一點上來
  }
}

const pen = (w, h, doc) => { const c = doc.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return [c, c.getContext('2d', { willReadFrequently: true })]; };
function picture(img, box, w, h, work, doc) { const [c, g] = pen(w, h, doc), [x, y, bw, bh] = box; g.imageSmoothingQuality = 'high'; g.drawImage(img, x, y, bw, bh, 0, 0, c.width, c.height); const d = g.getImageData(0, 0, c.width, c.height); work(d.data, c.width, c.height); g.putImageData(d, 0, 0); return c; }
// 相紙、膠帶：樣式給的那兩張；載不到就用一塊舊紙的顏色
const papers = new Map(); function paperOf(canvas, name) { const url = /^url\((["']?)(.+)\1\)$/.exec(canvas.ownerDocument.defaultView.getComputedStyle(canvas).getPropertyValue(`--journal-${name}`).trim())?.[2]; if (!url) return null; if (!papers.has(url)) { const img = new canvas.ownerDocument.defaultView.Image(); img.src = url; papers.set(url, img.decode().then(() => img, () => { papers.delete(url); return null; })); } return papers.get(url); }
function old(img, w, h, cut, doc) { // 九宮格放大，再染黃
  const [c, g] = pen(w, h, doc), W = img.naturalWidth, H = img.naturalHeight, s = W * 0.14583, X = [[0, s, 0, cut], [s, W - 2 * s, cut, w - 2 * cut], [W - s, s, w - cut, cut]], Y = [[0, s, 0, cut], [s, H - 2 * s, cut, h - 2 * cut], [H - s, s, h - cut, cut]]; g.imageSmoothingQuality = 'high'; for (const [sx, sw, dx, dw] of X) for (const [sy, sh, dy, dh] of Y) g.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh); stain(g, w, h, 'rgb(243 224 186)'); return c;
}
const stain = (g, w, h, color) => { const [mask, m] = pen(w, h, g.canvas.ownerDocument); m.drawImage(g.canvas, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'destination-in'; g.drawImage(mask, 0, 0); g.globalCompositeOperation = 'source-over'; };
function photo(g, img, box, w, h, k, seed, frame, tape, doc) {
  const tilt = (seed % 2 ? 1 : -1) * (0.9 + seed % 5 * 0.16) * Math.PI / 180, pad = 7 * k, top = 15 * k, fw = w - 2 * pad, fh = h - top - pad, side = 17 * k, foot = 20 * k; g.save(); g.translate(w / 2, top + fh / 2); g.rotate(tilt); g.translate(-fw / 2, -fh / 2);
  g.shadowColor = 'rgb(58 34 12 / 34%)'; g.shadowBlur = 5 * k; g.shadowOffsetY = 1.5 * k; if (frame) g.drawImage(old(frame, fw, fh, 28 * k, doc), 0, 0); else { g.fillStyle = '#e9d5ab'; g.fillRect(9 * k, 9 * k, fw - 18 * k, fh - 18 * k); } g.shadowColor = 'transparent';
  const iw = fw - 2 * side, ih = fh - side - foot; g.drawImage(picture(img, box, iw, ih, age, doc), side, side); g.strokeStyle = 'rgb(70 44 18 / 32%)'; g.lineWidth = k; g.strokeRect(side + k / 2, side + k / 2, iw - k, ih - k);
  const light = g.createLinearGradient(side, side, side + iw * 0.7, side + ih * 0.7); light.addColorStop(0, 'rgb(250 226 178 / 26%)'); light.addColorStop(0.5, 'rgb(250 226 178 / 0%)'); g.fillStyle = light; g.fillRect(side, side, iw, ih); g.restore(); // 一角曬得淡一點
  const tw = Math.min(104 * k, w * 0.5), th = tw * 0.375; g.save(); g.translate(w * (0.46 + seed % 7 * 0.013), top + 7 * k); g.rotate(-2.4 * tilt); if (tape) { const [c, t] = pen(tw, th, doc); t.drawImage(tape, 0, 0, tw, th); stain(t, tw, th, 'rgb(246 228 190)'); g.globalAlpha = 0.9; g.drawImage(c, -tw / 2, -th / 2); } else { g.fillStyle = 'rgb(214 190 138 / 78%)'; g.fillRect(-tw / 2, -th / 3, tw, th * 0.66); } g.restore();
}
// 人像的輪廓：每一列最左、最右有顏料的地方（零到一），給字繞；ratio 寬高比、small 走路小圖原本多高。載到才算，一張只算一次
const outlines = new Map(); export const edgesOf = src => outlines.get(src) ?? null;
function trace(img, rows = 60) {
  const src = img.dataset.src, nw = img.naturalWidth, nh = img.naturalHeight; if (!src || !nw || outlines.has(src)) return; const w = Math.min(160, nw), h = rows * 2, [, g] = pen(w, h, img.ownerDocument), l = [], r = []; g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h); let px; try { px = g.getImageData(0, 0, w, h).data; } catch { return; }
  for (let i = 0; i < rows; i++) { let a = w, b = 0; for (const y of [i * 2, i * 2 + 1]) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 110) { a = Math.min(a, x); b = Math.max(b, x + 1); } l.push(a / w); r.push(b / w); } outlines.set(src, { l, r, ratio: nw / nh, small: nh < 200 ? nh : 0 });
}
const canvasOf = img => img.nextElementSibling?.tagName === 'CANVAS' ? img.nextElementSibling : null;
function sizeOf(img, canvas) { const { box = '', bleed = '', low = '' } = canvas.dataset, k = Math.min(SHARP, img.ownerDocument.defaultView.devicePixelRatio || 1), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k); return { k, w, h, key: w && h ? `${img.dataset.src} ${w} ${h} ${box} ${bleed} ${low}` : '' }; }
/** 畫好了、大小也對（或根本沒地方畫）：不用再畫 */
export function drawnArt(img) { const c = canvasOf(img), key = c && sizeOf(img, c).key; return !key || c.dataset.done === key; }
function reuse(img, canvas) { // 已經畫過一模一樣的：直接用，不用等圖
  const { w, h, key } = sizeOf(img, canvas); if (!key) return false; if (canvas.dataset.done !== key) { const { as, seed } = canvas.dataset, old = [...drawn].find(c => c !== canvas && c.dataset.done === key && c.dataset.as === as && c.dataset.seed === seed); if (!old) return false; canvas.width = w; canvas.height = h; canvas.getContext('2d').drawImage(old, 0, 0); if (!old.isConnected) wipe(old); canvas.dataset.done = key; } drawn.delete(canvas); drawn.add(canvas); return true;
}
async function ink(img) {
  const canvas = canvasOf(img), doc = img.ownerDocument, nw = img.naturalWidth, nh = img.naturalHeight, { as, seed: name, box: cut, bleed = '', low = '' } = canvas?.dataset ?? {}; if (!canvas || !nw || reuse(img, canvas)) return; const seed = seedOf(name), face = as === 'face', small = face && nh < 200; // small：走路小圖
  if (face) canvas.parentNode.style.aspectRatio = `${nw} / ${nh}`; // 人像：外框照原圖的比例，之後疊嘴型、眼睛的小圖塊用百分比放
  const { k, w, h, key } = sizeOf(img, canvas); if (!key) return;
  const [frame, tape] = as === 'photo' ? await Promise.all([paperOf(canvas, 'frame'), paperOf(canvas, 'tape')]) : []; if (!img.getAttribute('src') || canvas.dataset.done === key) return; canvas.width = w; canvas.height = h; const g = canvas.getContext('2d'); let box = cut?.split(',').map(Number); if (!(box?.length === 4 && box[0] + box[2] <= nw && box[1] + box[3] <= nh)) box = [0, 0, nw, nh];
  if (small) { g.imageSmoothingEnabled = false; g.drawImage(img, 0, 0, w, h); const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { d.data[i + 1] *= 0.965; d.data[i + 2] *= 0.9; } g.putImageData(d, 0, 0); } // 走路小圖一格一格放大，不糊
  else if (face) g.drawImage(picture(img, box, w, h, (px, W, H) => trim(px, W, H, k, seed), doc), 0, 0);
  else { if (bleed && as !== 'photo') { const s = Math.max(w / box[2], h / box[3]); box = [box[0] + (box[2] - w / s) / 2, box[1], w / s, h / s]; } /* 伸到紙邊的填滿，多的從下面裁 */ const s = as === 'photo' ? 1 : Math.min(w / box[2], h / box[3]), pw = box[2] * s, ph = box[3] * s; if (as === 'photo') photo(g, img, box, w, h, k, seed, frame, tape, doc); else g.drawImage(picture(img, box, pw, ph, (px, W, H) => wash(px, W, H, k, seed, { bleed, low: low ? low.split(',').map((v, i) => (i ? Number(v) : v)) : null }), doc), Math.round((w - pw) / 2), Math.round((h - ph) / 2)); }
  canvas.dataset.done = key; drawn.delete(canvas); drawn.add(canvas);
}
/** 照現在的大小畫；人像先看輪廓（traced：字照著它重新繞）再畫。soft：等到現在才好，淡淡浮出來，不硬跳 */
export async function drawArt(img, soft = false) { if (!img.naturalWidth) return; const canvas = canvasOf(img), had = canvas?.dataset.done; if (canvas?.dataset.as === 'face') { trace(img); img.traced?.(); } await ink(img); if (soft && !had && canvas?.dataset.done) canvas.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' }); }
export function loadArt(img, now = true) { if (!img.dataset.src) return; img.dueNow = now; if (!img.dataset.wait) { img.dataset.wait = '1'; img.addEventListener('load', () => { if (img.dueNow) void drawArt(img, true); }); } const canvas = canvasOf(img); if (canvas) reuse(img, canvas); if (!img.getAttribute('src')) img.src = img.dataset.src; else if (now && img.complete) void drawArt(img); }
export function dropArt(img) { img.removeAttribute('src'); const canvas = canvasOf(img); if (canvas) wipe(canvas); }
export function tidyArt(using) { let over = bytes() - LIMIT; for (const c of drawn) { if (over <= 0) return; if (using.has(c)) continue; over -= c.width * c.height * 4; if (c.isConnected) dropArt(c.previousElementSibling); else wipe(c); } }
export const freeArt = () => { for (const c of drawn) wipe(c); }, artBytes = bytes;

// 墨水記號：play 重看（一圈加三角）、say 再講一次（三角加兩道聲音）、stop 停。一筆一筆點上去，粗細不一
const arc = (x, y, r, a, b, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const t = (a + (b - a) * i / n) * Math.PI / 180; return [x + r * Math.cos(t) * (1 + 0.03 * Math.sin(t * 3)), y + r * Math.sin(t)]; });
const SHAPES = { // 48 點見方裡的座標：[筆畫, 粗細]…；fill：塗滿的
  play: { strokes: [[arc(24, 24, 17, -70, 262), 2.3]], fill: [[19.2, 15.6], [34, 24.2], [19.6, 32.8]] },
  say: { strokes: [[arc(21, 24, 9.5, -42, 42, 16), 1.9], [arc(21, 24, 14.5, -40, 38, 20), 1.6]], fill: [[13, 15.8], [26, 24], [13.4, 32]] },
  stop: { strokes: [], fill: [[16, 16.4], [31.6, 16], [32, 31.8], [16.4, 32]] } };
export function drawMark(canvas, kind) {
  const doc = canvas.ownerDocument, k = Math.min(SHARP, doc.defaultView.devicePixelRatio || 1), S = SHAPES[kind], g = canvas.getContext('2d'); canvas.width = canvas.height = 48 * k; g.scale(k, k); g.fillStyle = 'rgb(66 36 16)'; if (kind === 'play') { g.fillStyle = 'rgb(240 220 180)'; g.globalAlpha = 0.8; g.beginPath(); g.arc(24, 24, 20, 0, 7); g.fill(); g.fillStyle = 'rgb(66 36 16)'; } /* 墊一圈紙色：貼在圖上也看得清楚 */ g.globalAlpha = 0.86;
  if (S.fill) { g.beginPath(); for (const [i, [x, y]] of S.fill.entries()) { const [px, py] = S.fill.at(i - 1); for (let n = 1; n <= 12; n++) { const X = px + (x - px) * n / 12, Y = py + (y - py) * n / 12; g.lineTo(X + 1.3 * (noise(X / 3, Y / 3) - 0.5), Y + 1.3 * (noise(Y / 3, X / 3) - 0.5)); } } g.closePath(); g.fill(); g.lineJoin = 'round'; g.lineWidth = 1.5; g.strokeStyle = g.fillStyle; g.stroke(); }
  for (const [p, wide] of S.strokes) { g.beginPath(); const out = [], back = []; for (const [i, [x, y]] of p.entries()) { const [ax, ay] = p[Math.max(0, i - 1)], [bx, by] = p[Math.min(p.length - 1, i + 1)], L = Math.hypot(bx - ax, by - ay) || 1, t = i / (p.length - 1), r = wide * (0.32 + 0.4 * noise(i / 5, wide * 9)) * ease(0, 0.1, t) * (1 - 0.75 * ease(0.72, 1, t)) + 0.25; out.push([x - (by - ay) / L * r, y + (bx - ax) / L * r]); back.unshift([x + (by - ay) / L * r, y - (bx - ax) / L * r]); } for (const q of [...out, ...back]) g.lineTo(...q); g.closePath(); g.fill(); }
  canvas.dataset.mark = kind;
}
