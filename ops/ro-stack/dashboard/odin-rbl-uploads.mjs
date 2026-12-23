// G8L-211 g211-fps-main（12/24）：打怪時少從 2D 畫布上傳貼圖。由 gen-odin-rbl-bundle.mjs 接進原廠檔（damageNumber），畫面逐點不變。這個檔不匯入別人：原廠模組載入它時不會繞圈。
// 為什麼：正式站測試角色在 prt_fild08 自動狩獵、全螢幕，用 WebKit 27.2（和 iPhone Safari 同一個引擎）取樣 40 秒，頁面程式的一成半在出傷害數字（站著不動、只看每格的量測看不到）。
// 單獨量同樣大小的一張：來源是 2D 畫布 0.21～0.84 毫秒、偶爾跳到 2～7，來源是陣列 0.013 毫秒；整段出一個數字 1.28 → 0.08 毫秒（24 人混戰，同一台電腦）。
// 原廠對照：roBrowser 到最新版（src/Renderer/Effects/Damage.js）每個數字都先在 2D 畫布拼好再整張上傳。照它的字距、大小、位置，只換拼的地方。

// ---- 傷害數字（Renderer/Effects/Damage.js:442-469 每個數字在畫布上拼好再整張上傳）
// 0～9 的點陣載入時各讀一次，之後在陣列裡接好直接上傳：位移是整數、沒有縮放、透明度只有 0 和 255，和畫布拼的逐點相同（scripts/test-g211-sprite-uploads.mjs）。
// 同一串數字還在畫面上就共用那一張（多段技一招三下同值，原廠三張一起建），最後一個放掉才刪。
const dots = new WeakMap(), strings = new WeakMap(), users = new WeakMap(); let sheet = new Uint8Array(0); // dots：畫布 → 點陣；strings：frames → Map（字串 → 貼圖；物件加了又刪在 WebKit 會退回慢路）；users：貼圖 → { 幾個在用, of, kind }；sheet：拼的地方，共用
export const digitDots = canvas => { let d = dots.get(canvas); if (!d) dots.set(canvas, d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data); return d; };
// digits：一串字元；frames：字元 → 它的畫布（原廠 skinData.numbers）；width、height：貼圖大小；x、y：從哪裡開始排；tall：這一串最高幾點；gap：字和字隔幾點
export function numberTexture(gl, digits, frames, { width, height, x, y, tall, gap, mips }) {
  const kind = digits.join(); let of = strings.get(frames); if (!of) strings.set(frames, of = new Map());
  const same = of.get(kind); if (same) { users.get(same).n++; return same; }
  const size = width * height * 4; if (sheet.length < size) sheet = new Uint8Array(size); else sheet.fill(0, 0, size);
  for (const c of digits) {
    const f = frames[c], d = digitDots(f), row = f.width * 4, top = y + ((tall - f.height) >> 1);
    for (let r = 0; r < f.height; r++) sheet.set(d.subarray(r * row, r * row + row), ((top + r) * width + x) * 4);
    x += f.width + gap;
  }
  const t = gl.createTexture(); of.set(kind, t); users.set(t, { n: 1, of, kind }); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, sheet.subarray(0, size));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  if (mips) gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}
export function releaseNumber(gl, t) { const u = users.get(t); if (u && --u.n > 0) return; if (u) { users.delete(t); u.of.delete(u.kind); } gl.deleteTexture(t); }
