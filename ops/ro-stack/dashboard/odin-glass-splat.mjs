// G8L-211 怪物噴到擋風玻璃（使用者 12/23：「不要用現實人類的血的顏色…覺得可愛有趣」「這兩種都可以混用」）：純邏輯，沒有 WebGL 與 DOM，node 可測。
// 兩種東西黏在玻璃外面：果凍團（那隻怪的顏色調成糖果色），和整隻撞上來貼扁的小怪（牠自己受傷那一格的圖，下面墊一灘牠的果汁）。
// 飛過來 → 啪、壓扁、濺開圓頭 → 黏住 → 走走停停往下滑、拖一道糖果色的痕 → 果凍乾成幾顆小亮點消失、小怪滑累了剝落掉下去。不留髒痕。
// 畫在 odin-glass-splat-gl.mjs、接 Legacy 真物件在 odin-glass-splat-stage.mjs；掛在玻璃上的接口是 odin-glass.mjs over()。
// 座標：x＝uv × 寬高比、y＝uv（往上），長度以畫布高為 1（同 odin-glass pushedDrops）。大小再乘 √寬高比：不同比例的手機佔畫面的份量一樣。
// 原廠對照：roBrowser／原版客戶端沒有東西會黏在鏡頭上；沿用的是怪自己的 SPR／ACT（疊層算法照 Renderer/Entity/EntityRender.js:1066-1160 renderLayer）。

export const SPLAT = Object.freeze({
  on: true, // 一鍵關閉（上線用：改 false 就完全不噴）
  max: 8, balls: 12, mobs: 3, // 同時最多幾團、一團最多幾顆圓（主體＋濺開的圓頭）、圖集放得下幾隻貼扁的怪
  sheet: 512, cell: 256, pad: 14, // 圖集 512×512 切四格：三隻怪＋一格暈眩星星；圖離格邊幾格（縮小取樣時不會吃到隔壁）
  area: 0.13, // 一次斷界全部加起來最多佔畫面幾成（使用者上限 15%，留一點給滑出來的痕）
  fly: Object.freeze([0.27, 0.42]), stick: Object.freeze([0.5, 1.05]), // 飛多久、黏多久才開始滑（秒）
  allS: 7.9, spreadS: 1.8, // 從第一團起飛算，幾秒內全部清空（使用者上限 8 秒）；最後一團最晚幾秒起飛
  life: Object.freeze([5.4, 6.6]), dryS: 2.0, peelS: 0.75, // 撞上後幾秒開始收；果凍慢慢縮小、變淡、剩小亮點，小怪剝落，各花多久
  strike: Object.freeze({ mobs: [1, 2, 3], jelly: [4, 6] }), // 斷界一次幾隻貼扁、幾團果凍
});
const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
// 可重現的亂數（同 odin-strike.mjs rng；那支不能從這裡載：狩獵不該拉進整個斷界）
export function rng(seed) {
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return Object.assign(f, { in: (lo, hi) => lo + (hi - lo) * f(), int: (lo, hi) => lo + Math.floor(f() * (hi - lo + 1)), sign: () => (f() < 0.5 ? -1 : 1), pick: list => list[Math.floor(f() * list.length)] });
}

// ---- 顏色 ----
// 色相 → 糖果色（草莓、蜜桃、橘子、檸檬、萊姆、青蘋果、薄荷、汽水、藍莓、葡萄、泡泡糖）。每一格都亮、飽和；紅色那一段是粉紅與草莓，沒有深紅、棕紅可取
const CANDY = [[0, 1, 0.46, 0.57], [15, 1, 0.48, 0.52], [23, 1, 0.60, 0.36], [32, 1, 0.70, 0.24], [48, 1, 0.84, 0.24], [64, 0.95, 0.92, 0.28], [88, 0.68, 0.93, 0.30], [125, 0.42, 0.90, 0.46], [165, 0.36, 0.92, 0.77], [182, 0.35, 0.91, 0.94], [200, 0.38, 0.80, 1], [235, 0.52, 0.64, 1], [275, 0.75, 0.55, 1], [315, 1, 0.53, 0.88], [345, 1, 0.47, 0.70], [360, 1, 0.46, 0.57]];
export const SODA = Object.freeze([0.62, 0.86, 1]), MILK = Object.freeze([0.86, 0.93, 1]), GRAPE = 278; // 灰黑的（骷髏、石頭）＝汽水色、白的（瘋兔）＝牛奶色；暗紅褐的（蛹、木頭）＝葡萄，不往血色靠
export function candy(hue) {
  const h = ((hue % 360) + 360) % 360, i = CANDY.findIndex((row, k) => k && h <= row[0]), a = CANDY[i - 1], b = CANDY[i], t = (h - a[0]) / (b[0] - a[0]);
  return [1, 2, 3].map(k => mix(a[k], b[k], t));
}
const hueOf = (r, g, b, mx, d) => (mx === r ? 60 * ((g - b) / d) + 360 : mx === g ? 60 * ((b - r) / d) + 120 : 60 * ((r - g) / d) + 240) % 360;
// 一張圖的果汁色：每個像素照「多鮮豔、多亮」投票選色相（24 格，黑線、灰白不投），最多票的那一帶取平均，再換成糖果色；有顏色的不到三成＝看整體是白是灰
export function juiceOf({ data }) {
  const bins = new Float32Array(24), sx = new Float32Array(24), sy = new Float32Array(24), sv = new Float32Array(24); let solid = 0, tinted = 0, light = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue; const r = data[i], g = data[i + 1], b = data[i + 2], mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); solid++; light += mx; if (mx < 60 || d < mx * 0.2) continue; tinted++;
    const h = hueOf(r, g, b, mx, d), w = (d / mx) * (mx / 255) ** 2, k = Math.floor(h / 15) % 24; bins[k] += w; sv[k] += w * mx / 255; sx[k] += w * Math.cos(h * TAU / 360); sy[k] += w * Math.sin(h * TAU / 360);
  }
  if (!(tinted > solid * 0.3)) return [...(light > solid * 175 ? MILK : SODA)];
  const at = (a, k) => a[(k + 24) % 24], three = (a, k) => at(a, k - 1) + a[k] + at(a, k + 1); let best = 0;
  for (let k = 1; k < 24; k++) if (three(bins, k) > three(bins, best)) best = k;
  const hue = (Math.atan2(three(sy, best), three(sx, best)) * 360 / TAU + 360) % 360; return candy((hue > 320 || hue < 26) && three(sv, best) / three(bins, best) < 0.68 ? GRAPE : hue);
}
// 怪身上的深紅、棕紅、黑紅像素：紅的調成草莓、棕的調成焦糖橘，而且一定夠亮（同樣的明暗順序）——玻璃上任何情況都不准有血的顏色。果汁是葡萄的（整隻暗紅褐）整隻往葡萄紫靠，不然一條條像生肉。其他顏色與黑線不動
export function berry(data, grape = false) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], d = r - Math.min(g, b); if (!data[i + 3] || r < Math.max(g, b) || r < 38 || d < r * (grape ? 0.12 : 0.3)) continue;
    const h = 60 * ((g - b) / d), k = grape ? smooth(0.12, 0.25, d / r) * smooth(-75, -60, h) * smooth(60, 50, h) : smooth(0.3, 0.48, d / r) * smooth(-40, -28, h) * smooth(38, 28, h); if (k <= 0) continue;
    const warm = smooth(12, 28, h), v = grape ? 0.42 + 0.72 * r / 255 : 0.76 + 0.24 * r / 255, to = grape ? [198, 146, 246] : [255, mix(108, 162, warm), mix(136, 78, warm)], out = to.map((c, n) => mix(data[i + n], c * v, k * 0.85)), lift = grape ? 1 : 1 + k * Math.max(0, 188 / Math.max(...out) - 1);
    for (let n = 0; n < 3; n++) data[i + n] = out[n] * lift;
  }
}

// ---- 小怪的圖 ----
// spr／act：Legacy Client.loadFile 給的（Loaders/Sprite.js compile、Loaders/Action.js）。撞暈的表情＝受傷那個動作裡最寬的一格（被打扁的那格）、面向鏡頭；沒有就退到倒下第一格、站著
export function hurtFrame({ actions }, width) {
  for (const a of [3, 4, 0]) { const act = actions[a * 8]; if (!act?.animations?.length || (a && actions.length <= a * 8)) continue; const list = a === 4 ? act.animations.slice(0, 1) : act.animations; let best = null, w = 0;
    for (const an of list) { const v = width(an); if (v > w) { w = v; best = an; } } if (best) return best; }
  return null;
}
// 受傷沒有自己的圖（蛹、蛋、草：挨打和站著是同一組圖）＝沒有撞暈的表情——不貼扁，只噴果汁
export function blank({ actions }) {
  const ids = a => new Set(actions[a * 8]?.animations?.flatMap(x => x.layers.map(l => `${l.spr_type}.${l.index}`))), idle = ids(0); return actions.length <= 24 || [...ids(3)].every(i => idle.has(i));
}
const frameOf = (spr, l) => (l.index < 0 ? null : spr.frames[l.spr_type === 1 ? l.index + spr.old_rgba_index : l.index]);
const layerBox = (f, l) => { const w = f.width * Math.abs(l.scale[0]), h = f.height * Math.abs(l.scale[1]), a = l.angle * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), bw = (w * c + h * s) / 2, bh = (w * s + h * c) / 2; return [l.pos[0] - bw, l.pos[1] - bh, l.pos[0] + bw, l.pos[1] + bh]; };
const boxOf = (spr, an) => an.layers.reduce((b, l) => { const f = frameOf(spr, l); if (!f?.data) return b; const x = layerBox(f, l); return b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : x; }, null);
// 一格疊好的圖（原尺寸，RGBA，裁到有東西的範圍）：{ w, h, data }；沒有圖＝null
export function mobPicture(spr, act) {
  if (!spr?.frames || !act?.actions) return null;
  const an = hurtFrame(act, x => { const b = boxOf(spr, x); return b ? b[2] - b[0] : 0; }), B = an && boxOf(spr, an); if (!B) return null;
  const W = Math.min(512, Math.ceil(B[2] - B[0])), H = Math.min(512, Math.ceil(B[3] - B[1])), out = new Uint8ClampedArray(W * H * 4), P = spr.palette;
  for (const l of an.layers) {
    const f = frameOf(spr, l); if (!f?.data) continue; const a = -l.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), [x0, y0, x1, y1] = layerBox(f, l), w = f.width * l.scale[0], h = f.height * l.scale[1];
    for (let y = Math.max(0, Math.floor(y0 - B[1])); y < Math.min(H, y1 - B[1]); y++) for (let x = Math.max(0, Math.floor(x0 - B[0])); x < Math.min(W, x1 - B[0]); x++) {
      const dx = x + 0.5 + B[0] - l.pos[0], dy = y + 0.5 + B[1] - l.pos[1], u = (dx * c - dy * s) * (l.is_mirror ? -1 : 1) / w + 0.5, v = (dx * s + dy * c) / h + 0.5; if (u < 0 || v < 0 || u >= 1 || v >= 1) continue;
      let n = Math.floor(v * f.height) * f.width + Math.floor(u * f.width), from = f.data, al; if (f.type === 0) { n = f.data[n] * 4; if (!n) continue; from = P; al = 1; } else { n *= 4; al = f.data[n + 3] / 255; } al *= l.color[3]; if (!(al > 0)) continue;
      const o = (y * W + x) * 4, under = out[o + 3] / 255 * (1 - al), sum = al + under; for (let k = 0; k < 3; k++) out[o + k] = (from[n + k] * l.color[k] * al + out[o + k] * under) / sum; out[o + 3] = sum * 255;
    }
  }
  return crop({ w: W, h: H, data: out });
}
function crop({ w, h, data }) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 20) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return null; const W = x1 - x0 + 1, H = y1 - y0 + 1, out = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) out.set(data.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1 + 1) * 4), y * W * 4); return { w: W, h: H, data: out };
}
// 放大一倍、斜邊補圓（EPX／Scale2x，Eric Johnston 1992；相鄰顏色差 TOL 以內當同一色，RO 的細漸層才抓得到邊）：小圖貼在玻璃上放大十倍也不是一格一格的
const TOL = 60;
export function grow({ w, h, data }) {
  const from = new Uint32Array(data.buffer, data.byteOffset, w * h), out = new Uint32Array(w * h * 4), W = w * 2;
  const same = (a, b) => { a *= 4; b *= 4; return Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]) + 3 * Math.abs(data[a + 3] - data[b + 3]) < TOL; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = y * w + x, u = y ? c - w : c, d = y < h - 1 ? c + w : c, l = x ? c - 1 : c, r = x < w - 1 ? c + 1 : c, o = y * 2 * W + x * 2; let a = c, b = c, e = c, f = c;
    if (!same(u, d) && !same(l, r)) { if (same(u, l)) a = l; if (same(u, r)) b = r; if (same(d, l)) e = l; if (same(d, r)) f = r; }
    out[o] = from[a]; out[o + 1] = from[b]; out[o + W] = from[e]; out[o + W + 1] = from[f];
  }
  return { w: W, h: h * 2, data: new Uint8ClampedArray(out.buffer) };
}
// 縮到最長邊不超過 most（每個點取來源那一小塊的平均，透明度先乘好）
function shrinkTo({ w, h, data }, most) {
  const k = Math.max(w, h) / most; if (k <= 1) return { w, h, data }; const W = Math.round(w / k), H = Math.round(h / k), out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = [0, 0, 0, 0]; let n = 0; for (let j = Math.floor(y * k); j < Math.min(h, Math.max(Math.floor(y * k) + 1, (y + 1) * k)); j++) for (let i = Math.floor(x * k); i < Math.min(w, Math.max(Math.floor(x * k) + 1, (x + 1) * k)); i++) { const o = (j * w + i) * 4, a = data[o + 3]; n++; s[0] += data[o] * a; s[1] += data[o + 1] * a; s[2] += data[o + 2] * a; s[3] += a; }
    const o = (y * W + x) * 4; if (s[3]) for (let c = 0; c < 3; c++) out[o + c] = s[c] / s[3]; out[o + 3] = s[3] / n;
  }
  return { w: W, h: H, data: out };
}
// 圖集的一格：放大四倍（放不下就縮到剛好）、置中、乘好透明度。大到連原尺寸都放不下＝null（那隻只噴果凍）。box：圖在格裡佔多少 [左, 上, 寬, 高]（格子的比例）
export function sheetCell(pic) {
  const room = SPLAT.cell - SPLAT.pad * 2; if (!pic || Math.max(pic.w, pic.h) > room) return null;
  let p = { w: pic.w, h: pic.h, data: pic.data.slice() }; berry(p.data, juiceOf(pic).join() === candy(GRAPE).join()); while (Math.max(p.w, p.h) < room && p.w < pic.w * 4) p = grow(p); p = shrinkTo(p, room);
  const n = SPLAT.cell, bytes = new Uint8Array(n * n * 4), x0 = (n - p.w) >> 1, y0 = (n - p.h) >> 1;
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const i = (y * p.w + x) * 4, o = ((y0 + y) * n + x0 + x) * 4, a = p.data[i + 3] / 255; bytes[o] = p.data[i] * a; bytes[o + 1] = p.data[i + 1] * a; bytes[o + 2] = p.data[i + 2] * a; bytes[o + 3] = p.data[i + 3]; }
  return { bytes, box: [x0 / n, y0 / n, p.w / n, p.h / n], w: pic.w, h: pic.h };
}

// ---- 落點 ----
// 主角整個人、按鈕要留白：x、y 是落點、R 是半徑、run 之後會往下滑多長。hero：主角的中間 [x, y]；body：他半寬、中間到腳、中間到頭頂（近景時他很大）；avoid：要避開的框 [x0, y0, x1, y1]
const BODY = [0.075, 0.07, 0.1];
export function clearOf(x, y, R, run, { hero, body = BODY, avoid = [] }) {
  const hit = (b, r) => x - r < b[2] && x + r > b[0] && y - r - run < b[3] && y + r > b[1];
  return !hit([hero[0] - body[0], hero[1] - body[1], hero[0] + body[0], hero[1] + body[2]], R) && !avoid.some(b => hit(b, R * 1.35)); // 按鈕連濺開的圓頭都不准碰到
}
// 找一個落點：在兩側與上方抽，離已經有的越遠越好。side：-1 左、1 右、0 都可以。找不到＝null（那一團不噴）
export function landing(rnd, { asp, hero, body, avoid, taken = [], side = 0, R, run = 0.2, top = 0.93, low = 0.5 }) {
  let best = null, far = -Infinity;
  for (let i = 0; i < 60; i++) {
    const x = rnd.in(R * 0.55, asp - R * 0.55), y = rnd.in(low, top); if ((side && Math.sign(x - hero[0]) !== side) || !clearOf(x, y, R, run, { hero, body, avoid })) continue;
    const edge = Math.min(Math.abs(x - hero[0]) / (asp / 2) + 0.6 * smooth(hero[1] + 0.15, 0.95, y), 1.2) * 0.12, gap = Math.min(0.5, ...taken.map(t => Math.hypot(x - t.x, y - t.y) - R - t.R)); // 靠邊、靠上的優先
    if (gap + edge > far) { far = gap + edge; best = { x, y, R }; }
  }
  return best && far > 0.02 ? best : null; // 疊到別人身上的不要（果凍蓋住小怪的臉就不好笑了）
}
// 斷界收尾：這一次噴什麼。victims：倒下的怪 [{ id, col, flat 有沒有能貼扁的圖, w、h 圖的大小（像素） , job }]；last：上一次的結果（連續兩次的隻數與第一隻的邊不重複）
// few：省電，只留一隻貼扁＋一團果凍 → { mobs, jelly, first, list: [{ kind, victim, at 幾秒後起飛, until 幾秒時一定要沒了, x, y, R, hw, hh, run }] }（照起飛順序）
export function planStrike(victims, view, rnd, last = null, few = false) {
  const { asp } = view, U = Math.sqrt(asp), S = SPLAT.strike, pool = [...victims].sort(() => rnd() - 0.5), flats = [], seen = new Set();
  for (const v of pool) if (v.flat && !seen.has(v.job)) { seen.add(v.job); flats.push(v); } // 貼扁的盡量不同種
  let mobs = Math.min(flats.length, rnd.pick(S.mobs)); if (last?.mobs === mobs && flats.length > 1) mobs = mobs > 1 ? mobs - 1 : Math.min(flats.length, mobs + rnd.int(1, 2));
  if (few) mobs = Math.min(1, flats.length); const first = last?.first ? -last.first : rnd.sign(), jelly = few ? 2 - mobs : Math.min(victims.length ? SPLAT.max - mobs : 0, rnd.int(...S.jelly)), taken = [], list = [];
  const long = [0, 0.27, 0.235, 0.2][mobs] * U; // 貼扁的長邊：隻數少就大一點
  for (let i = 0; i < mobs; i++) {
    const v = flats[i], side = i ? -first * (i % 2 ? 1 : -1) : first, big = long * rnd.in(0.88, 1.08) / Math.max(v.w, v.h);
    for (const [z, down, where] of [[1, rnd.in(0.2, 0.36), side], [0.9, 0.14, side], [0.8, 0.08, 0]]) { // 窄的手機：先縮短要滑的路，再縮小、換邊——第一隻一定要有地方貼
      const hw = v.w * big * z / 2, hh = v.h * big * z / 2, p = landing(rnd, { ...view, taken, side: where, R: Math.max(hw, hh) * (z < 1 ? 0.9 : 1.05), run: down }); if (!p) continue;
      taken.push(p); list.push({ kind: 'mob', victim: v, ...p, R: Math.min(hw, hh), hw, hh, run: Math.max(down, 0.16) }); break;
    }
  }
  // 果凍的顏色盡量不重複：同一個顏色輪完才再來
  const cols = new Map(); for (const v of pool) { const k = v.col.join(); if (!cols.has(k)) cols.set(k, []); cols.get(k).push(v); } const deck = []; for (let n = 0; deck.length < pool.length; n++) for (const g of cols.values()) if (g[n]) deck.push(g[n]);
  for (let i = 0; i < jelly; i++) {
    const R = rnd.in(0.026, 0.05) * U * (i === 0 ? 1.12 : 1), run = rnd.in(0.1, 0.3), p = landing(rnd, { ...view, taken, R: R * 1.5, run }) ?? landing(rnd, { ...view, taken, R: R * 1.2, run: 0.04, low: 0.3 });
    if (p) { taken.push(p); list.push({ kind: 'jelly', victim: deck[i % deck.length], x: p.x, y: p.y, R, run }); }
  }
  shrink(list, asp); order(list, rnd);
  return { mobs: list.filter(s => s.kind === 'mob').length, jelly: list.filter(s => s.kind === 'jelly').length, first, list };
}
// 估計佔畫面幾成（貼扁的：圖的外框 × 0.8＋一圈果汁；果凍：主體＋濺開的圓頭），超過 SPLAT.area 就整批等比縮小
export const coverOf = (list, asp) => list.reduce((s, q) => s + (q.kind === 'mob' ? q.hw * q.hh * 4 * 1.25 : Math.PI * q.R * q.R * 1.9), 0) / asp;
function shrink(list, asp) { const k = Math.sqrt(Math.min(1, SPLAT.area / Math.max(1e-6, coverOf(list, asp)))); for (const q of list) for (const f of ['R', 'hw', 'hh']) if (q[f]) q[f] *= k; }
// 先後：貼扁的是主角，前面空一拍再「啪」；果凍零零落落地到。第一個可能是果凍也可能是小怪
function order(list, rnd) {
  const mobs = list.filter(s => s.kind === 'mob'), rest = list.filter(s => s.kind !== 'mob'), out = []; let t = 0; if (rnd() < 0.55 && rest.length) out.push(rest.shift());
  while (mobs.length || rest.length) { if (mobs.length) out.push(mobs.shift()); for (let n = mobs.length ? rnd.int(1, 2) : rest.length; n > 0 && rest.length; n--) out.push(rest.shift()); }
  out.forEach((s, i) => { if (i) t += s.kind === 'mob' ? rnd.in(0.32, 0.55) : rnd.in(0.1, 0.28); s.at = t; }); const k = Math.min(1, SPLAT.spreadS / Math.max(t, 0.01)); for (const s of out) { s.at *= k; s.until = SPLAT.allS; } list.splice(0, list.length, ...out);
}

// ---- 動起來 ----
// 往下滑的路：慢慢左右飄。著色器 TRAIL 用同一個式子畫痕，改了要一起改
export const wander = (s, down) => s.x0 + 0.010 * (Math.sin(14 * down + s.seed * TAU) - Math.sin(s.seed * TAU)) + 0.004 * (Math.sin(37 * down + s.seed * 40) - Math.sin(s.seed * 40));
const out3 = x => 1 - (1 - clamp(x)) ** 3;
// 撞上之後像果凍一樣彈幾下：1＝平常的大小
const bounce = (t, k, w = 25) => 1 + k * Math.exp(-7.2 * t) * Math.cos(w * t);
// on：hit(s) 撞上那一刻、slide(s) 又開始滑、fall(s) 小怪剝落（聲音、震動）。env（每幀，odin-glass.mjs around）：asp、rain 0～1、fog(u, v) 那一點的霧、clear(ax, ay, bx, by, r) 把玻璃裡面的霧擦開（沿用手指的擦痕圖）
export function createSplats({ rnd = rng(1), on = {} } = {}) {
  const list = []; let calm = false;
  // q：planStrike 的一筆；from：起飛的地方 { x, y, k }（k＝那時看起來是撞上時的幾倍大）；cell：圖集哪一格（貼扁的才有）
  function add(q, { from, cell = null, box = null, col, asp }) {
    if (list.length >= SPLAT.max) return null; const mob = q.kind === 'mob', n = mob ? 7 : 6, turn = rnd() * TAU, hw = q.hw ?? q.R, hh = q.hh ?? q.R;
    const s = { kind: q.kind, col, cell, box, asp, x0: q.x, y0: q.y, x: q.x, y: q.y, R: q.R, hw, hh, run: q.run, seed: rnd(), wait: q.at ?? 0, age: 0, until: q.until ?? Infinity, fly: rnd.in(...SPLAT.fly) * (from.k > 0.45 ? 0.75 : 1), from, t: -1, tilt: mob ? rnd.in(0.1, 0.42) * rnd.sign() : 0, spin: rnd.sign() * rnd.in(0.9, 1.4) * TAU,
      stick: rnd.in(...SPLAT.stick) + (mob ? 0.3 : 0), life: rnd.in(...SPLAT.life), slip: 0, gone: 0, v: 0, want: 0, hold: 0, go: false, st: 1, stv: 0, mass: 1, film: 0, thin: 0, dry: 0, off: null, grip: 1, dead: false, back: 0, side: 0, rubbed: -1, smear: null, veil: 0, said: false };
    s.life = Math.max(1.5, Math.min(s.life, s.until - s.wait - s.fly - (mob ? SPLAT.peelS : SPLAT.dryS))); // 晚到的早一點開始收：全部在同一個時限前清空
    s.slip = s.run / Math.max(1, (s.life - s.stick - 0.6) * 0.72); // 走走停停（大約一半時間在滑、越滑越快），剛好滑到收掉的時候走完 run
    s.near = mob ? [[0, -0.42, 0.66], [-0.62, -0.18, 0.5], [0.62, -0.24, 0.48], [0.1, 0.42, 0.52], [-0.28, 0.2, 0.55]].map(([x, y, r]) => [x * hw * rnd.in(0.9, 1.12), y * hh * rnd.in(0.9, 1.15), r * q.R]) // 小怪底下那一灘：從身體四周露出一圈
      : [[0, 0, 1], [rnd.in(0.2, 0.5) * rnd.sign(), rnd.in(-0.5, -0.2), rnd.in(0.5, 0.7)], [rnd.in(-0.3, 0.3), rnd.in(0.25, 0.5), rnd.in(0.45, 0.62)]].map(b => b.map(v => v * q.R));
    s.far = Array.from({ length: n }, (_, i) => { const a = turn + (i + rnd.in(-0.32, 0.32)) * TAU / n, d = mob ? rnd.in(0.98, 1.36) : rnd.in(1.3, 2.05); return { x: q.x + Math.cos(a) * hw * d, y: q.y + Math.sin(a) * hh * d, r: q.R * (mob ? rnd.in(0.13, 0.3) : rnd.in(0.15, 0.36)), drip: rnd.in(0.25, 1.5), v: rnd.in(0.03, 0.09), keep: 1, down: 0 }; }); // 濺開的圓頭與小滴：小的先往下掉
    list.push(s); list.sort((a, b) => a.wait + a.fly - b.wait - b.fly); return s;
  }
  function land(s, { asp, clear }) { s.t = 0; s.x = s.x0; s.y = s.y0; if (!s.said) { s.said = true; on.hit?.(s); } if (s.veil > 0.05) clear?.(s.x / asp, s.y, s.x / asp, s.y, s.hw * 0.9); }
  function step(dt, env) {
    for (const s of list) { advance(s, dt, env); s.age += dt; const left = s.until - s.age; if (left < 1.6) s.film = Math.min(s.film, Math.max(0, left / 1.6)); if (left <= 0) s.dead = true; } // 痕在最後 1.6 秒慢慢淡掉；時限到一定清掉
    for (let i = list.length - 1; i >= 0; i--) if (list[i].dead) list.splice(i, 1);
  }
  function advance(s, dt, env) {
    const { asp, rain = 0, fog = () => 0, clear } = env; if (s.wait > 0) { s.wait -= dt; return; }
    if (s.kind === 'mob' && s.cell === null) return; // 圖還沒備好：等下一格
    if (calm) { s.t = Math.max(0, s.t) + dt; s.film = 0; if (s.t > 3.6) s.dead = true; return; } // 減少動態、省電：不飛、不滑，淡入、停、淡出
    if (s.t < 0) { s.at = (s.at ?? 0) + dt / s.fly; s.veil = fog(s.x0 / asp, s.y0); if (s.at >= 1) land(s, env); return; }
    s.t += dt; s.back += dt; if (s.smear && (s.smear.a -= dt / 0.9) <= 0) s.smear = null; s.thin = Math.min(1, s.thin + rain * dt / 3.4); s.veil = fog(s.x / asp, s.y);
    for (const b of s.far) { if (s.t < b.drip) continue; b.v = Math.min(0.4, b.v + (0.05 + 0.5 * rain) * dt); b.down += b.v * dt; b.keep = Math.max(0, b.keep - dt * (0.62 + 1.3 * rain)); }
    if (s.off !== null) { s.off += dt / SPLAT.peelS; s.v += 1.7 * dt; s.y -= s.v * dt; s.x += s.push * dt; if (s.off >= 1 || s.y < -0.3) { if (s.film < 0.03) s.dead = true; else s.y = Math.min(s.y, -0.3); } s.film *= Math.exp(-dt / 0.5); return; } // 剝落：離開玻璃、翻著掉下去；痕很快乾掉
    if (s.t > s.stick && !s.dry) {
      s.hold -= dt; const late = clamp((s.t - s.stick) / 4);
      if (s.hold <= 0) { s.go = !s.go && s.gone < s.run * (1.25 + rain); s.hold = s.go ? rnd.in(0.28, 0.75) : rnd.in(0.2, 0.62) * (1 - 0.45 * late) / (1 + 2 * rain); s.want = s.go ? s.slip * rnd.in(0.7, 1.35) * (1 + 0.8 * late) * (1 + 1.6 * rain) : 0; if (s.go) on.slide?.(s); }
      s.v += (s.want - s.v) * Math.min(1, dt / (s.go ? 0.15 : 0.06));
      const d = s.v * dt, was = [s.x / asp, s.y]; s.gone += d; s.y -= d; s.x = wander(s, s.gone) + s.side; if (s.veil > 0.05 && d > 0) clear?.(...was, s.x / asp, s.y, s.hw * 0.8); s.film = Math.min(1, s.film + d / (1.2 * s.R)); s.mass = Math.max(0.62, s.mass - d * 0.55 - rain * dt * 0.09);
    }
    s.stv += ((1 + (s.kind === 'mob' ? 1.5 : 3.4) * s.v - s.st) * 520 - s.stv * 13) * dt; s.st = clamp(s.st + s.stv * dt, 0.8, s.kind === 'mob' ? 1.22 : 1.55); // 滑的時候拉長、停下來彈一下
    s.film *= Math.exp(-dt / mix(11, 1.5, rain));
    if (s.y < -s.hh * 1.3) { if (s.film < 0.04) s.dead = true; s.film *= Math.exp(-dt / 0.6); return; }
    if (s.t > s.life - 2.4 * rain || s.grip <= 0) { if (s.kind === 'mob') { s.off = 0; s.v = 0.02; s.push = rnd.in(-0.06, 0.06); on.fall?.(s); } else s.dry = Math.min(1, s.dry + dt / SPLAT.dryS); } // 時間到（或被抹掉）：小怪剝落、果凍乾掉
    if (s.dry) { s.film *= Math.exp(-dt / 0.8); if (s.dry >= 1) s.dead = true; }
  }
  // 手指擦過（uv，R 以畫布高為 1）：碰到的果凍被帶著走、越抹越薄到沒有；濺開的小滴直接抹掉；小怪黏在手指上被拖一下就掉。回傳有沒有擦到
  function rub(ax, ay, bx, by, R, asp) {
    const A = [ax * asp, ay], B = [bx * asp, by], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); let any = false;
    const near = (x, y, r) => { const k = L > 0 ? clamp(((x - A[0]) * dx + (y - A[1]) * dy) / (L * L)) : 0; return Math.hypot(x - A[0] - dx * k, y - A[1] - dy * k) < r + R; };
    for (const s of list) {
      if (s.t < 0 || s.wait > 0) continue; let hit = false;
      for (const b of s.far) if (b.keep > 0 && near(b.x, b.y - b.down, b.r)) { b.keep = 0; hit = true; }
      if (s.off === null && s.grip > 0 && near(s.x, s.y, s.kind === 'mob' ? Math.min(s.hw, s.hh) * 0.8 : s.R * 0.9)) {
        hit = true; const k = s.kind === 'mob' ? 0.85 : 0.6; s.x += dx * k; s.side += dx * k; s.y += dy * k; s.y0 = Math.max(s.y0, s.y); s.gone = s.y0 - s.y; s.grip -= L / (s.kind === 'mob' ? 0.16 : 5 * s.R); s.v = 0; s.hold = 0.35; s.go = false; if (s.kind !== 'mob') s.mass = Math.max(0.3, s.mass - L / (6.5 * s.R)); s.stv += L * 22;
      } else if (s.film > 0.02 && near(wander(s, s.y0 - clamp(B[1], s.y, s.y0)), clamp(B[1], s.y, s.y0), s.R * 0.6)) hit = true;
      if (hit) { any = true; s.back = 0; const m = s.smear; s.smear = m && s.rubbed >= 0 ? { ax: mix(m.ax, B[0], Math.min(0.5, Math.max(0, Math.hypot(B[0] - m.ax, B[1] - m.ay) - 0.16) * 6)), ay: mix(m.ay, B[1], Math.min(0.5, Math.max(0, Math.hypot(B[0] - m.ax, B[1] - m.ay) - 0.16) * 6)), bx: B[0], by: B[1], a: 1 } : { ax: A[0], ay: A[1], bx: B[0], by: B[1], a: 1 }; s.rubbed = s.t; }
    }
    return any;
  }
  // 手指按在這裡是不是按到黏著的東西（＝擦，不轉鏡頭）
  const at = (u, v, asp) => list.some(s => s.t >= 0 && s.wait <= 0 && s.off === null && (Math.hypot((u * asp - s.x) / (s.hw * 1.5), (v - s.y) / (s.hh * 1.5)) < 1 || (s.film > 0.1 && v < s.y0 && v > s.y && Math.abs(u * asp - wander(s, s.y0 - v)) < s.R)));
  // 鏡頭切走：全部在 S 秒內淡掉
  const fade = (S = 0.35) => { for (const s of list) s.cut ??= S; };
  return { list, add, step, rub, at, fade, clear() { list.length = 0; }, calm(on) { calm = Boolean(on); }, live: () => list.length > 0, isCalm: () => calm };
}

// ---- 這一刻每一團的樣子 ----
// 飛行：在鏡頭空間走直線、加一點往上拋，所以看起來是「小小的 → 最後幾格突然變大」
export function flight(s) {
  const p = clamp(s.at ?? 0), k = 1 / (1 / s.from.k + (1 - 1 / s.from.k) * p); // 看起來的倍率＝1 ÷ 距離
  return { k, x: (s.from.x * (1 - p) / s.from.k + s.x0 * p) * k, y: (s.from.y * (1 - p) / s.from.k + s.y0 * p + 0.30 * 4 * p * (1 - p)) * k, turn: s.tilt + s.spin * (1 - p) };
}
const cutOf = (s, dt) => { if (s.cut === undefined) return 1; s.cutAt = (s.cutAt ?? 0) + dt; if (s.cutAt >= s.cut) s.dead = true; return 1 - clamp(s.cutAt / s.cut); };
export const ROWS = 9; // 每團 9 個 vec4（odin-glass-splat-gl.mjs uS）
// 寫進 uniform 用的陣列：S 每團 ROWS×4、B 每團 balls×4、X 外框（uv）：先是每一團的痕、再來是每一團的身體。回傳要畫幾團
export function pack(splats, { asp, dt = 0, slots }, S, B, X) {
  let n = 0; const show = splats.list.filter(s => s.wait <= 0 && (s.kind !== 'mob' || s.cell !== null)).slice(0, SPLAT.max), m = 0.012; // m：陰影露在外面的寬度
  const frame = (b, i) => { if (b[2] < b[0]) X.fill(0, i * 4, i * 4 + 4); else X.set([(b[0] - m) / asp, b[1] - m, (b[2] + m) / asp, b[3] + m], i * 4); };
  for (const s of show) {
    const o = n * ROWS * 4, mob = s.kind === 'mob', calm = splats.isCalm(), fly = s.t < 0, f = fly ? flight(s) : null; let bi = n * SPLAT.balls * 4, count = 0, box = [9, 9, -9, -9];
    let under = [9, 9, -9, -9]; const wide = (b, x, y, rx, ry) => [Math.min(b[0], x - rx), Math.min(b[1], y - ry), Math.max(b[2], x + rx), Math.max(b[3], y + ry)], reach = (x, y, rx, ry = rx) => { box = wide(box, x, y, rx, ry); }, trace = (x, y, r) => { under = wide(under, x, y, r, r); };
    const ball = (x, y, r, st = 1) => { if (count >= SPLAT.balls || r <= 0.0004) return; B[bi++] = x; B[bi++] = y; B[bi++] = r; B[bi++] = st; count++; reach(x, y, r * 1.25, r * st * 1.25); };
    let x = s.x, y = s.y, sx = 1, sy = 1, turn = s.tilt, k = 1, lens = 0, alpha = cutOf(s, dt), spark = 0, stun = 0; const t = Math.max(0, s.t);
    if (fly) { ({ x, y, k } = f); turn = f.turn; sx = sy = k; if (!mob) { ball(x, y, s.R * 0.86 * k); ball(x - (s.x0 - s.from.x) * 0.05 * k, y - (s.y0 - s.from.y) * 0.05 * k - 0.3 * s.R * k, s.R * 0.5 * k); } } else {
      const amp = calm ? 0 : mob ? 0.34 : 0.4, w = Math.sqrt(s.st), melt = 1 - 0.66 * smooth(0, 0.95, s.dry), peel = s.off ?? 0;
      sx = bounce(t, amp) / w * (mob ? 1.06 : 1); sy = bounce(Math.max(0, t - 0.03), amp * 0.62) * s.st * (mob ? 0.97 : 1); lens = mob ? 0.30 + 0.35 * Math.exp(-t * 5) : 0; if (calm) alpha *= smooth(0, 0.5, t) * smooth(3.6, 2.9, t);
      if (mob && s.off !== null) { k = 1 - 0.3 * peel; turn += s.push * 26 * peel * peel; lens *= 1 - clamp(peel * 4); alpha *= smooth(1, 0.72, peel); }
      if (mob) stun = calm ? 0 : smooth(0.1, 0.3, t) * smooth(2.7, 2.2, t);
      const e = calm ? 1 : out3(t / 0.11), over = calm ? 1 : 1 + 0.1 * Math.sin(Math.PI * clamp((t - 0.06) / 0.24)), body = s.mass * melt * (mob ? (s.off === null ? 1 : Math.max(0, 1 - 3 * peel)) : 1);
      if (y > -0.4) for (const [i, b] of s.near.entries()) { const apart = 1 + (i ? 1.5 * s.dry : 0), lag = i === 2 && !mob ? 0.9 * s.R * (s.st - 1) * 2 : 0; ball(x + b[0] * sx * k * apart, y + (b[1] * sy + lag) * k * apart, b[2] * body * mix(1, 0.55, clamp(e < 1 ? 1 - e : 0)) * Math.sqrt(sx * sy), sy / sx > 1 ? Math.min(1.5, sy / sx) : 1); }
      for (const b of s.far) { const m = e * over; ball(s.x0 * 0 + mix(s.x0, b.x, m), mix(s.y0, b.y, m) - b.down, b.r * Math.sqrt(b.keep) * mix(0.5, 1, e) * (1 - 0.7 * s.dry), 1 + Math.min(0.6, b.v * 4 * (b.down > 0 ? 1 : 0))); }
      spark = Math.sin(Math.PI * clamp((s.dry - 0.42) / 0.58)); if (s.dry) alpha *= smooth(1, 0.62, s.dry); // 先縮小、變透明，最後剩幾顆小亮點
    }
    for (; count < SPLAT.balls; count++) { B[bi++] = 0; B[bi++] = 0; B[bi++] = 0; B[bi++] = 1; }
    const hw = s.hw * k, hh = s.hh * k; if (mob) { const r = Math.hypot(hw * sx, hh * sy) * 1.15; reach(x, y, r, r); if (stun > 0) reach(x, y + hh * sy + 0.02, hw * 1.25, 0.035); }
    const w0 = mob ? 0.62 * s.hw : 0.8 * s.R, g = s.smear, slot = mob && slots ? slots(s.cell) : null;
    if (s.film > 0.003) { trace(s.x0, s.y0, w0 + 0.018); trace(s.x0, Math.max(0, y), w0 + 0.018); trace(s.x0 + s.side, Math.max(0, y), w0 + 0.018); } if (g) { trace(g.ax, g.ay, s.R * 0.8); trace(g.bx, g.by, s.R * 0.8); } if (!fly && t < 0.26) trace(x, y, Math.max(s.hw, s.hh) * 2.8);
    S.set([x, y, s.R * k, mob ? 1 : 0, ...s.col, alpha, sx, sy, turn, lens, s.x0, s.y0, w0, s.film, s.seed, Math.min(1, s.thin + 0.75 * s.dry), spark, 0], o);
    if (slot) S.set([slot[0] + s.box[0] * slot[2], slot[1] + s.box[1] * slot[2], s.box[2] * slot[2], s.box[3] * slot[2]], o + 20); else S.fill(0, o + 20, o + 24);
    S.set([hw, hh, stun, fly || calm ? -1 : t, g ? g.ax : 0, g ? g.ay : 0, g ? g.bx : 0, g ? g.by : 0, g ? g.a : 0, s.R * 0.75, s.rubbed < 0 ? 0 : Math.min(0.4, s.back / 14), s.side], o + 24);
    frame(under, n); frame(box, show.length + n); n++;
  }
  return n;
}
