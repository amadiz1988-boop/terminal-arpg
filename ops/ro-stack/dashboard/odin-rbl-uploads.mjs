// G8L-211 g211-fps-main（12/24）：打怪時少從 2D 畫布上傳貼圖。由 gen-odin-rbl-bundle.mjs 接進原廠檔（damageNumber、composerStack），畫面不變。這個檔不匯入別人：原廠模組載入它時不會繞圈。
// 為什麼：正式站測試角色在 prt_fild08 自動狩獵、全螢幕，用 WebKit 27.2（和 iPhone Safari 同一個引擎）取樣 40 秒，頁面程式的一成半在出傷害數字、一半以上在玩家換動作時重疊重傳（站著不動、或場上只有怪的量測看不到）。
// 單獨量同樣大小的一張：來源是 2D 畫布 0.21～0.84 毫秒、偶爾跳到 2～7，來源是陣列 0.013 毫秒；整段出一個數字 1.28 → 0.08 毫秒（24 人混戰，同一台電腦）。
// 原廠對照：roBrowser 到最新版（src/Renderer/Effects/Damage.js）每個數字都先在 2D 畫布拼好再整張上傳。照它的字距、大小、位置，只換拼的地方。

// ---- 傷害數字（Renderer/Effects/Damage.js:442-469 每個數字在畫布上拼好再整張上傳）
// 0～9 的點陣載入時各讀一次，之後在陣列裡接好直接上傳：位移是整數、沒有縮放、透明度只有 0 和 255，和畫布拼的逐點相同（scripts/test-g211-sprite-uploads.mjs）。
// 同一串數字還在畫面上就共用那一張（多段技一招三下同值，原廠三張一起建），最後一個放掉才刪。
const dots = new WeakMap(), strings = new WeakMap(), users = new WeakMap(); let sheet = new Uint8Array(0); // dots：畫布 → 點陣；strings：frames → 字串 → 貼圖（用 Map：普通物件加了又刪，WebKit 會退回慢路）；users：貼圖 → { 幾個在用, of, kind }；sheet：拼的地方，共用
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

// ---- 玩家疊好的圖（Renderer/Entity/EntityComposer.js end：身體、頭、頭飾、武器先疊成一張，動作每換一格就重疊、重傳）
// 正式站兩分鐘的打怪記錄：重疊 995 次，955 次每一層都是整數位移、沒旋轉、沒縮放：照抄就好（copy 那一段）。其他的自己取樣（下面 sample）。都在陣列裡疊好上傳，不碰畫布。
// 同一次重疊兩種做法緊接著各做一次（24 種職業混戰，電腦 92% 忙）：WebKit 畫布中位 2.0、九成 47 毫秒（停下來等另一個程序），陣列平均 0.09；Chrome 0.36 對 0.12。
// 顏色照原廠 fillImageData 的算式；不透明的點蓋上去，半透明的（刀光、淡出中的人）照畫布的算法：先乘透明度、四捨五入到整數再疊，最後除回來。貼圖讀回來逐點比：Chrome 2,600 萬點差 0；
// WebKit 沒有半透明圖層的差 0，刀光疊過的點最多差 2／255。
// 原廠對照：roBrowser 最新版（src/Renderer/Entity/EntityComposer.js shouldCompose）在成批畫圖時乾脆不疊，一層一層直接畫，但要連它的深度與半透明排序一起搬，而且我們的亮邊會在頭和身體的接縫畫出線，
// 所以照舊疊成一張，只換疊的地方。
// key、layers、minX、minY、width、height：EntityComposer.end 算好的。回傳的陣列是共用的，下一次就會被蓋掉。
let stack = new Uint32Array(0), inks = null; const ink = new Uint32Array(256); // stack：疊的地方；ink：現在這個調色盤換成一點四個位元組的樣子（inks：哪一個調色盤，染過色的不留）
const over = (a, b) => Math.round(a * b / 255), pack = (r, g, b, a) => (a << 24) | (b << 16) | (g << 8) | r;
const fits = ({ frame: f, angle, width: w, height: h, x, y }, minX, minY) => !angle && Math.abs(w) === f.width && Math.abs(h) === f.height && Number.isInteger(x - minX - f.width / 2) && Number.isInteger(y - minY - f.height / 2); // 照抄就好的一層
export function stackLayers(key, layers, minX, minY, width, height) {
  if (layers.some(l => l.frame.type !== 1 && !l.palette)) return null; // 沒有調色盤的：照原廠用畫布
  const plainly = layers.every(l => fits(l, minX, minY)), name = plainly ? '' : named(key), had = kept.get(name); if (had) { kept.delete(name); kept.set(name, had); return had; } // 剛用過的排到最後
  const size = width * height; if (stack.length < size) stack = new Uint32Array(size); else stack.fill(0, 0, size);
  for (const l of layers) {
    const { frame: f, palette, color: c, width: w, height: h, x, y } = l, left = x - minX - f.width / 2, top = y - minY - f.height / 2, step = w < 0 ? -1 : 1, data = f.data, flat = f.type !== 1, plain = c[0] === 1 && c[1] === 1 && c[2] === 1 && c[3] === 1;
    if (flat && !(plain && inks === palette)) { inks = plain ? palette : null; for (let i = 1; i < 256; i++) ink[i] = pack(palette[i * 4] * c[0], palette[i * 4 + 1] * c[1], palette[i * 4 + 2] * c[2], 255 * c[3]); } // 0 號＝透明
    if (!plainly && !fits(l, minX, minY)) { sample(l, x - minX, y - minY, width, height); continue; }
    for (let r = 0; r < f.height; r++) {
      let from = (h < 0 ? f.height - 1 - r : r) * f.width + (w < 0 ? f.width - 1 : 0), to = (top + r) * width + left;
      if (flat && plain) { for (let n = f.width; n > 0; n--, from += step, to++) if (data[from]) stack[to] = ink[data[from]]; continue; }
      for (let n = f.width; n > 0; n--, from += step, to++) {
        const o = from * 4, px = flat ? ink[data[from]] : pack(data[o] * c[0], data[o + 1] * c[1], data[o + 2] * c[2], data[o + 3] * c[3]), a = px >>> 24;
        if (a === 255) { stack[to] = px; continue; }
        if (!a) continue;
        const under = stack[to], ua = under >>> 24, rest = 255 - a, all = a + over(ua, rest); let mix = all << 24;
        for (let k = 0; k < 24; k += 8) mix |= Math.min(255, Math.round((over((px >>> k) & 255, a) + over(over((under >>> k) & 255, ua), rest)) * 255 / all)) << k;
        stack[to] = mix;
      }
    }
  }
  const px = new Uint8Array(stack.buffer, 0, size * 4); return plainly ? px : keep(name, px.slice());
}

// 身上有一層要縮放、旋轉，或因此落在小數位置（刀光、挨打、披風、戴聖誕帽的女生每一步）：照畫布的算法自己取樣，相鄰四點照距離混（先乘透明度），圖的外面當透明。cx、cy：這一層的中心在整張圖的哪裡。
// g211-fps-actors 12/24：以前這幾次照原廠用畫布疊，iPhone 的引擎再讀回來留著；只留得下 30 張，旁邊有二十幾個玩家就一直重來，每次停下來等另一個程序。25 個玩家走路，同一頁兩種做法輪流：
// WebKit 每格平均 4.13 → 2.00 毫秒、p95 15 → 5；Chrome 7.34 → 2.01、p95 35.5 → 5.9。和畫布逐點比 963 張：差超過 1 階的點 WebKit 0.024%（最多 10）、Chrome 0.11%（只有一點大的圖層邊緣算法不同）。
function sample({ frame: f, color: c, angle, width: w, height: h }, cx, cy, width, height) {
  const { data, width: fw, height: fh } = f, flat = f.type !== 1, t = angle / 180 * Math.PI, cos = Math.cos(t), sin = Math.sin(t), kx = fw / w, ky = fh / h; // w、h 是負的＝翻面
  const dot = (i, j) => { if (i < 0 || j < 0 || i >= fw || j >= fh) return 0; const o = j * fw + i, q = o * 4; return flat ? ink[data[o]] : pack(data[q] * c[0], data[q + 1] * c[1], data[q + 2] * c[2], data[q + 3] * c[3]); };
  const bx = (Math.abs(w * cos) + Math.abs(h * sin)) / 2 + 1, by = (Math.abs(w * sin) + Math.abs(h * cos)) / 2 + 1, x1 = Math.min(width, Math.ceil(cx + bx)), y1 = Math.min(height, Math.ceil(cy + by));
  for (let j = Math.max(0, Math.floor(cy - by)); j < y1; j++) for (let i = Math.max(0, Math.floor(cx - bx)); i < x1; i++) {
    const dx = i + 0.5 - cx, dy = j + 0.5 - cy, u = (dx * cos + dy * sin) * kx + fw / 2 - 0.5, v = (dy * cos - dx * sin) * ky + fh / 2 - 0.5, p = Math.floor(u), q = Math.floor(v); if (p < -1 || q < -1 || p >= fw || q >= fh) continue;
    const a = dot(p, q), b = dot(p + 1, q), d = dot(p, q + 1), e = dot(p + 1, q + 1); if (!((a | b | d | e) >>> 24)) continue;
    const fu = u - p, fv = v - q, wa = (1 - fu) * (1 - fv) * (a >>> 24), wb = fu * (1 - fv) * (b >>> 24), wd = (1 - fu) * fv * (d >>> 24), we = fu * fv * (e >>> 24), mine = wa + wb + wd + we; if (mine < 0.5) continue;
    const o = j * width + i, under = stack[o], rest = (under >>> 24) * (1 - mine / 255), all = mine + rest; let mix = Math.round(all) << 24;
    for (let k = 0; k < 24; k += 8) mix |= Math.min(255, Math.round((wa * ((a >>> k) & 255) + wb * ((b >>> k) & 255) + wd * ((d >>> k) & 255) + we * ((e >>> k) & 255) + rest * ((under >>> k) & 255)) / all)) << k;
    stack[o] = mix;
  }
}
// 自己取樣的留著，同一組圖層再出現就直接上傳：主角刀光那兩格一直重複，兩分鐘 40 次只有 8 種。主角一張約 35 KB，坐騎職業大一點；全部加起來最多 KEPT（1 MB，主角約 30 張，夠一把武器八個方向），滿了先丟最久沒用的。
// 圖和調色盤用編號當鑰匙，不會抓住圖檔不放。
export const KEPT = 1 << 20; const kept = new Map(), ids = new WeakMap(); let last = 0, held = 0;
const named = key => key.map(v => { if (v === null || typeof v !== 'object') return v; let n = ids.get(v); if (!n) ids.set(v, n = ++last); return `#${n}`; }).join(); // key：EntityComposer makeKey 那一串
function keep(name, px) { held += px.length; for (const [k, old] of kept) { if (held <= KEPT) break; kept.delete(k); held -= old.length; } kept.set(name, px); return px; }
// TURNS.on：換動作時兩張貼圖輪流（gen-odin-rbl-bundle.mjs COMPOSER_STACK_SWAPS）。平常一直開著；手機一鍵量（phone-lab）關掉它，量「改同一張」多花多少。
export const TURNS = { on: true };

// ---- .str 特效放完留著（Core/MemoryManager.js clean：30 秒沒用到就清，下次再放同一招，檔案和每一張圖從頭載）
// 最近放過的留著，貼圖加起來最多 EFFECTS；超過的從最久沒放的開始清。30 秒內用過的照舊不清、不算在裡面。解好的大小：一到二轉與進階二轉有 .str 的 99 招中位 0.36 MB、九成在 0.94 MB 以下，三轉以上中位約 0.9 MB。
// 原廠對照：roBrowser 自己註明 30 秒是給共用主機設的，一般建議留 120～300 秒（MemoryManager.js:23-24）。手機記憶體小，所以不是放長時間，是設總量上限。
export const EFFECTS = 4 << 20;
const weigh = str => [...new Set(str.layers.flatMap(l => l.materials ?? []))].reduce((n, t) => n + (t?.g8lSize ? t.g8lSize[0] * t.g8lSize[1] * 4 : 0), 0); // 同一張圖共用一張貼圖，只算一次
export function keptEffects(memory, tick) { // memory：檔名 → MemoryItem；回傳要留的檔名。讀 _data：data 那個取值會把它記成剛用過（MemoryItem.js:63-66）
  const kept = new Set(); let room = EFFECTS;
  for (const name of Object.keys(memory).filter(k => memory[k]._data?.layers && memory[k].lastTimeUsed < tick).sort((a, b) => memory[b].lastTimeUsed - memory[a].lastTimeUsed)) { room -= weigh(memory[name]._data); if (room < 0) break; kept.add(name); }
  return kept;
}
