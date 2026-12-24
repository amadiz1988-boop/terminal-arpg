// G8L-211 角色受光（使用者 12/25 看完樣品：「要做，我主角跟怪物都想做」）：2D 圖沒有立體資訊，把輪廓當氣球吹起來，算出每一點朝哪裡。這個檔只有算法，在背景檔跑（gen-odin-rbl-bundle.mjs workerLoads），不碰畫面、不匯入別人。
// 原廠對照：Legacy 與 rAthena 都沒有角色的方向光（SpriteBatch.fs.raw.js 只乘一個亮度）；官方客戶端也沒有。做法是遊戲業 2D 打光常用的「由輪廓推法線」。主執行緒那半在 odin-actor-relief.mjs。
// 只看輪廓、不看顏色：同一張圖換調色盤（染髮、換色的怪）共用一份。大小縮半：光是大塊的明暗，縮半看不出來，記憶體剩四分之一。
// 一點兩個位元組：x（右）、y（上），128＝朝鏡頭。x 的最低位＝1：圖裡面的點；0：往外多鋪的那一圈（放大內插時邊緣才不會混到「朝鏡頭」），疊圖時不蓋別層。x＝0：圖的外面。
const room = { n: 0 }; // 共用工作陣列
function take(n) { if (room.n < n) { room.n = n; for (const k of ['u', 't', 'b']) room[k] = new Float32Array(n); room.m = new Uint8Array(n); } for (const k of ['u', 't', 'b', 'm']) room[k].fill(0, 0, n); return room; }
const EDGE = 1.6; // 輪廓外比輪廓低多少（一點）：邊緣才會朝外

// src：從 at 開始的圖（調色盤編號，0＝透明；rgba：四個一組，看透明度）；px、py：這張圖的第一點落在半格的左上（0）還是右下（1）。回 { w, h, data }
export function bulge(src, at, fw, fh, rgba, px = 0, py = 0) {
  const W = (fw + px + 1) >> 1, H = (fh + py + 1) >> 1, w = W + 2, h = H + 2, n = w * h, { u, t, b, m } = take(n);
  for (let y = 0; y < fh; y++) for (let x = 0, o = at + y * fw * (rgba ? 4 : 1) + (rgba ? 3 : 0), row = (((y + py) >> 1) + 1) * w + 1; x < fw; x++, o += rgba ? 4 : 1) if (rgba ? src[o] > 127 : src[o]) m[row + ((x + px) >> 1)] = 1;
  // 吹氣：解一次泊松方程（逐次逼近），開根號後圓的東西就是真的半球
  for (let q = Math.min(70, 12 + Math.max(W, H)); q > 0; q--) for (let y = 1; y <= H; y++) for (let i = y * w + 1, e = i + W; i < e; i++) if (m[i]) u[i] += 1.7 * ((u[i - 1] + u[i + 1] + u[i - w] + u[i + w] + 4) / 4 - u[i]);
  for (let i = 0; i < n; i++) t[i] = Math.sqrt(Math.max(0, u[i]));
  for (let y = 1; y <= H; y++) for (let i = y * w + 1, e = i + W; i < e; i++) if (m[i]) { let s = 0, k = 0; for (let v = -w; v <= w; v += w) for (let a = -1; a < 2; a++) if (m[i + v + a]) { const q = (a ? 1 : 2) * (v ? 1 : 2); s += t[i + v + a] * q; k += q; } b[i] = s / k; }
  const out = new Uint8Array(W * H * 2);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y + 1) * w + x + 1; if (!m[i]) continue; const c = b[i] - EDGE, gx = ((m[i - 1] ? b[i - 1] : c) - (m[i + 1] ? b[i + 1] : c)) / 2, gy = ((m[i + w] ? b[i + w] : c) - (m[i - w] ? b[i - w] : c)) / 2, z = 127 / Math.sqrt(gx * gx + gy * gy + 1), o = (y * W + x) * 2;
    out[o] = Math.max(1, Math.round(128 + gx * z)) | 1; out[o + 1] = Math.round(128 + gy * z);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { // 往外多鋪一圈
    const i = (y + 1) * w + x + 1; if (m[i]) continue; let a = 0, c = 0, k = 0; const o = (y * W + x) * 2;
    if (m[i - 1]) { a += out[o - 2]; c += out[o - 1]; k++; } if (m[i + 1]) { a += out[o + 2]; c += out[o + 3]; k++; } if (m[i - w]) { a += out[o - W * 2]; c += out[o - W * 2 + 1]; k++; } if (m[i + w]) { a += out[o + W * 2]; c += out[o + W * 2 + 1]; k++; }
    if (k) { out[o] = Math.max(2, Math.round(a / k) & 254); out[o + 1] = Math.round(c / k); }
  }
  return { w: W, h: H, data: out };
}
// 一批圖。frames：[寬, 高, rgba, 從第幾個位元組, 圖集第幾層（-1＝不進圖集）, 圖集 x, 圖集 y]。
// 進圖集的（怪、NPC）：同一排拼成一條，位置照圖集除以二 → strips：[層, x, y, 寬, 高, 從第幾個位元組]；不進圖集的（玩家的身體、頭、武器，疊圖時才取用）→ sizes：[寬, 高, 從第幾個位元組]
export function bakeRelief({ frames, pixels }) {
  const parts = [], strips = [], sizes = []; let total = 0; const add = data => { const at = total; parts.push(data); total += data.length; return at; };
  for (let i = 0; i < frames.length;) {
    const [w, h, rgba, at, layer, , y0] = frames[i];
    if (layer < 0) { const r = bulge(pixels, at, w, h, rgba); sizes.push([r.w, r.h, add(r.data)]); i++; continue; }
    let j = i, right = 0, tall = 0; while (j < frames.length && frames[j][4] === layer && frames[j][6] === y0) { right = Math.max(right, (frames[j][5] + frames[j][0] + 1) >> 1); tall = Math.max(tall, ((y0 + frames[j][1] + 1) >> 1) - (y0 >> 1)); j++; }
    const x0 = frames[i][5] >> 1, wide = right - x0, strip = new Uint8Array(wide * tall * 2).fill(128);
    for (; i < j; i++) { const [fw, fh, four, from, , x] = frames[i], r = bulge(pixels, from, fw, fh, four, x & 1, y0 & 1);
      for (let v = 0; v < r.h; v++) for (let q = 0, s = v * r.w * 2, d = (v * wide + (x >> 1) - x0) * 2; q < r.w; q++, s += 2, d += 2) if (r.data[s] && (r.data[s] & 1 || !(strip[d] & 1))) { strip[d] = r.data[s]; strip[d + 1] = r.data[s + 1]; } }
    strips.push([layer, x0, y0 >> 1, wide, tall, add(strip)]);
  }
  const data = new Uint8Array(total); let at = 0; for (const p of parts) { data.set(p, at); at += p.length; }
  return { strips, sizes, data };
}
// 背景檔：多收一種訊息，一次算一批就回，中間照樣輪得到載入檔案
export function reliefs(scope) {
  const receive = scope.onmessage;
  scope.onmessage = function (event) {
    const { type, uid, data } = event.data ?? {}; if (type !== 'G8L_RELIEF') return receive.call(this, event);
    const out = bakeRelief(data); scope.postMessage({ uid, arguments: [out] }, [out.data.buffer]);
  };
}
