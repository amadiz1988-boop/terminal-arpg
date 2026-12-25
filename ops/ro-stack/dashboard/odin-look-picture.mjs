// G8L-211 沒有人像的本地人（中控 12/25）：拿舞台已經解好的走路圖，把正面站著那一格組成一張小圖，當橫幅和聊天的人像。不另外下載、不存檔。
// spr、act：Legacy 解好、編譯過的檔（Loaders/Sprite.js compile、Loaders/Action.js）。每層的擺法照 EntityRender.js renderLayer：位置是圖的中心，左右翻面、縮放；像素由上到下。旋轉的層照沒轉的放（這些人沒有）。
export function lookPixels(spr, act, action = 0) {
  const parts = []; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of act?.actions?.[action]?.animations?.[0]?.layers ?? []) {
    const f = l.index < 0 ? null : spr.frames[l.index + (l.spr_type === 1 && spr.rgba_index !== 0 ? spr.old_rgba_index : 0)]; if (!(f?.width > 0 && f.height > 0) || !f.data?.length) continue;
    const w = Math.round(f.width * Math.abs(l.scale[0])), h = Math.round(f.height * Math.abs(l.scale[1])), x = Math.round(l.pos[0] - w / 2), y = Math.round(l.pos[1] - h / 2); if (w < 1 || h < 1) continue;
    parts.push({ f, x, y, w, h, flip: Boolean(l.is_mirror), a: l.color?.[3] ?? 1 }); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
  }
  if (!parts.length || (x1 - x0) * (y1 - y0) > 4e6) return null;
  const W = x1 - x0, H = y1 - y0, out = new Uint8ClampedArray(W * H * 4);
  for (const { f, x, y, w, h, flip, a } of parts) for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const sx = Math.floor((flip ? w - 1 - c : c) * f.width / w), s = Math.floor(r * f.height / h) * f.width + sx; let R, G, B, A;
    if (f.type === 1) { [R, G, B, A] = f.data.subarray(s * 4, s * 4 + 4); } else { const i = f.data[s]; if (!i) continue; [R, G, B] = spr.palette.subarray(i * 4, i * 4 + 3); A = 255; } // 0 號＝透明
    A *= a; if (A < 8) continue; const o = ((y - y0 + r) * W + x - x0 + c) * 4, k = A / 255; for (const [n, v] of [R, G, B].entries()) out[o + n] = out[o + 3] ? out[o + n] * (1 - k) + v * k : v; out[o + 3] = Math.max(out[o + 3], A);
  }
  let l = W, t = H, r = -1, b = -1; for (let i = 0; i < W * H; i++) if (out[i * 4 + 3]) { const c = i % W, d = (i - c) / W; l = Math.min(l, c); r = Math.max(r, c); t = Math.min(t, d); b = Math.max(b, d); } // 貼齊內容：四邊不留白，腳踩在最底一排
  if (r < 0) return null; const width = r - l + 1, height = b - t + 1, data = new Uint8ClampedArray(width * height * 4); for (let d = 0; d < height; d++) data.set(out.subarray(((d + t) * W + l) * 4, ((d + t) * W + l + width) * 4), d * width * 4);
  return { width, height, data };
}
// 橫幅底色：衣服最多的那種顏色，壓到橫幅用的深淺。偏紅到橘黃的不算（膚色、頭髮、皮靴都在這裡）；剩下的太少就給灰藍
export function lookTone({ data }) {
  const bins = new Float64Array(18); let all = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue; all++; const [r, g, b] = data.subarray(i, i + 3), hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); if (hi < 48 || d < hi * 0.2) continue;
    const h = ((hi === r ? (g - b) / d : hi === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360; if (h >= 40 && h < 340) bins[Math.floor(h / 20)]++;
  }
  const most = Math.max(...bins); return most < all * 0.06 ? '#6f7f9a' : `hsl(${bins.indexOf(most) * 20 + 10} 41% 51%)`;
}
// → { color, url }，url 是內嵌圖（一張幾 KB，不用等、不用回收）；圖不在手上回 null
export function lookPicture(spr, act, doc = document) {
  const p = spr && act && lookPixels(spr, act); if (!p) return null; const c = doc.createElement('canvas'); c.width = p.width; c.height = p.height; c.getContext('2d').putImageData(new ImageData(p.data, p.width, p.height), 0, 0);
  return { color: lookTone(p), url: c.toDataURL() };
}
