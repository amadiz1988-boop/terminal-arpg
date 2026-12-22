// G8L-211 怪物噴到擋風玻璃：怪的圖。誰可以貼、果汁是什麼糖果色、撞暈的那格、順著玩家那一刀切開（斷面是切開的軟糖）、放進圖集的一格。純邏輯，沒有 WebGL 與 DOM，node 可測。
// 任何怪都用同一套：拿牠自己的 SPR／ACT 算，不逐隻畫圖。原廠對照：疊層算法照 Renderer/Entity/EntityRender.js:1066-1160 renderLayer。

export const CELL = Object.freeze({ w: 170, h: 256, pad: 11 }); // 圖集一格（512×512 切 3×2）；圖離格邊幾格（縮小取樣時不會吃到隔壁）
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

// ---- 誰可以貼 ----
// 使用者 12/23：「本身像植物、動物那種可愛感覺的才可以貼上去」。種族用該圖 map-info 的 race（odin-mob-hpbar.mjs race()，小王與首領、名單還沒到＝null＝不貼）；波利家族不在這五族的只有小王，所以不必另列
const RACES = new Set(['植物', '昆蟲', '動物', '魚貝', '無形']);
// 五族裡看過實際的圖才決定不貼的（圖檔名，天翼的去掉 tw_）；重看用 E:/codex-task-data/g211-glass-splat/tools/groups.mjs
const NOT = new Set([
  // 站起來像人、有人的臉或手
  '2100006 2100008 2100010 2100013 2100024 2100033 2100035 2100046 2100057 2100074 2100124 2100125 2100187 2100189 2100190 2100192 2100212 2100290 2100341 2100381 2100382 2100497 2100500 2100501 2100516 2100521 2100550 2100552 2100553 2100554 2100556 2100577 2100601 2100612 2100688 2100689 2100883 2100888 2100945 2100985 2100989 2101020 2101033 2101145 2101404 2101492 2101539 2101543 2101564 2102908 2102916 2102919 2103421 2103472 2103738 2107141 2107142 2107333 2107334 2107335 2107393 2107395 alligator ancient_mimic anolian antler_scaraba civil_servant cruiser dr_basilisk1 dr_basilisk2 dr_basilisk3 dryad e_angry_mimic evil_cloud_hermit faithful_manager galapago green_iguana hill_wind_1 horn_scaraba horn_scaraba2 iara jakk kapha karakasa kraben leaf_cat les majoruros maneater_flower mavka menblatt minorous naga obeaune parasite pinguicula pinguicula_d raggler rake_scaraba sedora spring_rabbit sting strouf tatacho tikbalang wild_ginseng wild_rose wood_goblin',
  // 像真的貓狗狐馬熊猴、小動物（切開會不舒服）
  '2100019 2100037 2100038 2100052 2100056 2100060 2100525 2100529 2100603 2100784 2100785 2100790 2100994 2100996 2101130 2101132 2101405 2101542 2102893 2102897 2102900 2102903 2103410 2103412 2103413 2103454 2107370 2107371 2107373 2107394 baby_leopard bigfoot choco comodo cornus desert_wolf desert_wolf_b dr_desert_wolf_b fur_seal galion garm_baby goat grizzly hillsrion jaguar leib_olmai matyr nine_tail roween sasquatch see_otter teddy_bear wolf yoyo zipper_bear',
  // 石頭人、機械、盔甲（沒有果汁）
  '2100071 2100082 2100083 2100102 2100127 2100188 2100234 2100258 2100383 2100694 2102912 2102914 2103077 2103086 2103095 2105170 2105190 alarm apocalips bloody_knight bradium_golem c_tower_manager clock dimik_1 dimik_2 dimik_3 dimik_4 excavator_robot fire_golem golem greatest_general ice_titan lava_golem megalith recon_robot repair_robot rotar_zairo stalactic_golem venatu_1 venatu_2 venatu_3 venatu_4 waste_stove wooden_golem',
  // 骷髏臉、大毛蜘蛛、看不出是什麼（煙、光、影子）
  '2100007 2100128 2100585 2100997 2101026 2101565 2107143 2107398 anopheles cenere iceicle lichtern_g myst plasma_b plasma_g plasma_p plasma_r plasma_y the_paper',
].join(' ').split(' '));
export const mayStick = (race, file) => RACES.has(race) && !NOT.has(String(file).split('/').at(-1).toLowerCase().replace(/^tw_|\.spr$/g, ''));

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
    const h = 60 * ((g - b) / d), k = grape ? smooth(0.12, 0.25, d / r) * smooth(-75, -60, h) * smooth(60, 50, h) : smooth(0.3, 0.48, d / r) * smooth(-58, -42, h) * smooth(38, 28, h); if (k <= 0) continue;
    const warm = smooth(12, 28, h), v = grape ? 0.42 + 0.72 * r / 255 : 0.76 + 0.24 * r / 255, to = grape ? [198, 146, 246] : [255, mix(108, 162, warm), mix(136, 78, warm)], out = to.map((c, n) => mix(data[i + n], c * v, k * 0.85)), lift = grape ? 1 : 1 + smooth(0, 0.3, k) * Math.max(0, 188 / Math.max(...out) - 1);
    for (let n = 0; n < 3; n++) data[i + n] = out[n] * lift;
  }
}

// ---- 小怪的圖 ----
// spr／act：Legacy Client.loadFile 給的（Loaders/Sprite.js compile、Loaders/Action.js）。撞暈的表情＝受傷那個動作裡最寬的一格（被打扁的那格）、面向鏡頭；沒有就用倒下第一格、站著那格（蛹、蛋、草）
export function hurtFrame({ actions }, width) {
  for (const a of [3, 4, 0]) { const act = actions[a * 8]; if (!act?.animations?.length || (a && actions.length <= a * 8)) continue; const list = a === 4 ? act.animations.slice(0, 1) : act.animations; let best = null, w = 0;
    for (const an of list) { const v = width(an); if (v > w) { w = v; best = an; } } if (best) return best; }
  return null;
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
function* grow({ w, h, data }) {
  const from = new Uint32Array(data.buffer, data.byteOffset, w * h), out = new Uint32Array(w * h * 4), W = w * 2;
  const same = (a, b) => { a *= 4; b *= 4; return Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2]) + 3 * Math.abs(data[a + 3] - data[b + 3]) < TOL; };
  for (let y = 0; y < h; y++) { if (y % 12 === 11) yield; for (let x = 0; x < w; x++) {
    const c = y * w + x, u = y ? c - w : c, d = y < h - 1 ? c + w : c, l = x ? c - 1 : c, r = x < w - 1 ? c + 1 : c, o = y * 2 * W + x * 2; let a = c, b = c, e = c, f = c;
    if (!same(u, d) && !same(l, r)) { if (same(u, l)) a = l; if (same(u, r)) b = r; if (same(d, l)) e = l; if (same(d, r)) f = r; }
    out[o] = from[a]; out[o + 1] = from[b]; out[o + W] = from[e]; out[o + W + 1] = from[f];
  } }
  return { w: W, h: h * 2, data: new Uint8ClampedArray(out.buffer) };
}
// 縮進 mw×mh（每個點取來源那一小塊的平均，透明度先乘好）
function* shrinkTo({ w, h, data }, mw, mh) {
  const k = Math.max(w / mw, h / mh); if (k <= 1) return { w, h, data }; const W = Math.max(1, Math.round(w / k)), H = Math.max(1, Math.round(h / k)), out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) { if (y % 12 === 11) yield; for (let x = 0; x < W; x++) {
    const s = [0, 0, 0, 0]; let n = 0; for (let j = Math.floor(y * k); j < Math.min(h, Math.max(Math.floor(y * k) + 1, (y + 1) * k)); j++) for (let i = Math.floor(x * k); i < Math.min(w, Math.max(Math.floor(x * k) + 1, (x + 1) * k)); i++) { const o = (j * w + i) * 4, a = data[o + 3]; n++; s[0] += data[o] * a; s[1] += data[o + 1] * a; s[2] += data[o + 2] * a; s[3] += a; }
    const o = (y * W + x) * 4; if (s[3]) for (let c = 0; c < 3; c++) out[o + c] = s[c] / s[3]; out[o + 3] = s[3] / n;
  } }
  return { w: W, h: H, data: out };
}
// 每個點離邊多遠（格，倒角距離：直 1、斜 1.4，來回掃兩次）
function* depthOf({ w, h, data }) {
  const d = new Float32Array((w + 2) * (h + 2)), W = w + 2, at = (x, y) => (y + 1) * W + x + 1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] >= 128) d[at(x, y)] = 1e6;
  for (let y = 0; y < h; y++) { if (y % 24 === 23) yield; for (let x = 0; x < w; x++) { const i = at(x, y); if (d[i]) d[i] = Math.min(d[i], d[i - 1] + 1, d[i - W] + 1, d[i - W - 1] + 1.4, d[i - W + 1] + 1.4); } }
  for (let y = h - 1; y >= 0; y--) { if (y % 24 === 23) yield; for (let x = w - 1; x >= 0; x--) { const i = at(x, y); if (d[i]) d[i] = Math.min(d[i], d[i + 1] + 1, d[i + W] + 1, d[i + W + 1] + 1.4, d[i + W - 1] + 1.4); } }
  return (x, y) => d[at(x, y)];
}

// ---- 順著那一刀切開 ----
// 臉大概在哪（像素）：身體裡面細節最密的一塊（眼睛、嘴巴），偏中間、偏上面的優先。切成兩半時有臉的那一半一定留著
export function faceOf({ w, h, data }) {
  const W = w + 1, sum = new Float32Array(W * (h + 1)), lum = i => data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (x && y && x < w - 1 && y < h - 1 && data[i + 3] > 128 && data[i - 1] > 128 && data[i + 7] > 128 && data[i + 3 - w * 4] > 128 && data[i + 3 + w * 4] > 128) row += Math.abs(lum(i + 4) - lum(i - 4)) + Math.abs(lum(i + w * 4) - lum(i - w * 4)); sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row; } }
  const r = Math.max(2, Math.round(0.15 * Math.min(w, h))); let best = -1, at = [w / 2, h * 0.4];
  for (let y = r; y < h - r; y += 2) for (let x = r; x < w - r; x += 2) { const v = (sum[(y + r) * W + x + r] - sum[(y - r) * W + x + r] - sum[(y + r) * W + x - r] + sum[(y - r) * W + x - r]) * (1 - 0.9 * (2 * x / w - 1) ** 2) * (1 - 2.4 * (y / h - 0.34) ** 2); if (v > best) { best = v; at = [x, y]; } }
  return at;
}
// 大圖隔幾點取一點：算線、算外框的時間不跟著圖變大（約一萬點）
const stride = ({ w, h }) => Math.max(1, Math.round(Math.sqrt(w * h) / 100));
// 這一刀切在哪：ang＝玩家的手指劃過牠的方向（弧度，畫面座標 y 往上）；q＝線的一邊佔身體幾成（照面積，不是照外框：長角、長尾巴的不會切到空的地方）→ 線：x·nx＋y·ny＝d（圖的像素，y 往下）
function lineAt(pic, ang, q) {
  const { w, h, data } = pic, st = stride(pic), nx = Math.sin(ang), ny = Math.cos(ang), lo = Math.min(0, nx * w) + Math.min(0, ny * h), n = Math.ceil(Math.abs(nx) * w + Math.abs(ny) * h) + 1, bins = new Uint32Array(n + 1); let all = 0;
  for (let y = 0; y < h; y += st) for (let x = 0; x < w; x += st) if (data[(y * w + x) * 4 + 3] >= 128) { bins[Math.floor((x + 0.5) * nx + (y + 0.5) * ny - lo)]++; all++; }
  let k = 0, seen = 0; while (k < n && seen + bins[k] < all * q) seen += bins[k++]; return { nx, ny, d: lo + k + 0.5 };
}
// 一塊：side 1 留 v > d 那邊、-1 留另一邊、0 整隻。box 這塊的外框（圖的像素，斷面多出來的也算）；chord 切口兩端、rim 八個方向身體到哪裡（都以外框的半寬半高為 1、y 往上）；thin 切成太薄的一條
function pieceOf(pic, line, side, face) {
  const { w, h, data } = pic, st = stride(pic), B = [w, h, 0, 0]; let u0 = 1e9, u1 = -1e9, deep = 0;
  const keep = (x, y) => data[(y * w + x) * 4 + 3] >= 128 && (!side || ((x + 0.5) * line.nx + (y + 0.5) * line.ny - line.d) * side > 0), grow4 = (x0, y0, x1, y1) => { B[0] = Math.min(B[0], x0); B[1] = Math.min(B[1], y0); B[2] = Math.max(B[2], x1); B[3] = Math.max(B[3], y1); };
  for (let y = 0; y < h; y += st) for (let x = 0; x < w; x += st) if (keep(x, y)) { grow4(x, y, Math.min(w, x + st), Math.min(h, y + st)); const v = Math.abs((x + 0.5) * line.nx + (y + 0.5) * line.ny - line.d); deep = Math.max(deep, v); if (side && v < 1.2 * st) { const u = (x + 0.5) * line.ny - (y + 0.5) * line.nx; u0 = Math.min(u0, u); u1 = Math.max(u1, u); } }
  if (B[2] <= B[0]) return null; let cut = null;
  if (side && u1 > u0) { // 斷面：切口那條線上一個扁扁的橢圓（斜斜看到切面），一半蓋在身上、一半露出來
    const a = (u1 - u0) / 2 + 0.6, b = clamp(0.2 * a, 1.4, 0.16 * Math.min(w, h)), u = (u0 + u1) / 2, x = u * line.ny + line.d * line.nx, y = line.d * line.ny - u * line.nx, ex = Math.hypot(a * line.ny, b * line.nx), ey = Math.hypot(a * line.nx, b * line.ny);
    cut = { ...line, side, u, a, b }; grow4(Math.floor(x - ex), Math.floor(y - ey), Math.ceil(x + ex), Math.ceil(y + ey));
  }
  const cx = (B[0] + B[2]) / 2, cy = (B[1] + B[3]) / 2, bw = (B[2] - B[0]) / 2, bh = (B[3] - B[1]) / 2, rim = Array.from({ length: 8 }, () => 0.3), local = (x, y) => [(x - cx) / bw, (cy - y) / bh];
  for (let y = Math.max(0, B[1]); y < Math.min(h, B[3]); y += st + 1) for (let x = Math.max(0, B[0]); x < Math.min(w, B[2]); x += st + 1) if (keep(x, y)) { const [p, q] = local(x + 0.5, y + 0.5), k = Math.round(Math.atan2(q, p) / TAU * 8 + 8) % 8, r = Math.hypot(p, q); if (r > rim[k]) rim[k] = r; }
  const end = u => local(u * line.ny + line.d * line.nx, line.d * line.ny - u * line.nx); return { cut, box: B, w: bw * 2, h: bh * 2, at: [cx, cy], face, rim, thin: cut !== null && deep < 0.8 * cut.a, chord: cut ? [end(cut.u - cut.a), end(cut.u + cut.a)] : null };
}
// 怎麼切：whole 整隻、half 一半（有臉的那半）、both 兩半都要（有臉的先）、corner 缺一角 → 一塊或兩塊；圖太小切了看不出來＝整隻；順著長身體切成太薄的一條＝改成缺一角
export function cutUp(pic, how, ang, rnd) {
  const { face = faceOf(pic) } = pic, side = l => (face[0] * l.nx + face[1] * l.ny > l.d ? 1 : -1), whole = () => [pieceOf(pic, { nx: 0, ny: 1, d: 0 }, 0, true)]; if (how === 'whole' || Math.min(pic.w, pic.h) < 12) return whole();
  if (how === 'corner') { const q = rnd.in(0.17, 0.27), far = [lineAt(pic, ang, q), lineAt(pic, ang, 1 - q)].map((l, i) => [l, i ? -1 : 1, (face[0] * l.nx + face[1] * l.ny - l.d) * (i ? -1 : 1)]).sort((a, b) => b[2] - a[2])[0]; return [pieceOf(pic, far[0], far[1], true)].filter(Boolean); } // 切掉離臉遠的那一角
  let l = null, s = 1, best = -1; for (let i = 0; i < 6 && best < 1; i++) { // 有臉的那半不能太小、線也不要劃過眼睛：抽幾次挑最好的
    const q = how === 'both' ? rnd.in(0.36, 0.64) : rnd.in(0.3, 0.7), m = lineAt(pic, ang, q), k = side(m), good = Math.min(1, Math.abs(face[0] * m.nx + face[1] * m.ny - m.d) / (0.16 * Math.min(pic.w, pic.h))) * Math.min(1, (k < 0 ? q : 1 - q) / 0.42); if (good > best) { best = good; l = m; s = k; }
  }
  const list = [pieceOf(pic, l, s, true)]; if (how === 'both') list.push(pieceOf(pic, l, -s, false)); return !list.every(Boolean) ? whole() : list.some(p => p.thin) ? cutUp(pic, 'corner', ang, rnd) : list;
}
const pale = (c, k) => mix(c, 255, k);
// 切掉另一邊、畫上斷面：那隻怪果汁色的軟糖，中間透亮、邊緣一圈深一點（還是糖果色）、一道亮光、幾顆小氣泡。cut 的單位已經換成 p 的像素
function* slice({ w, h, data }, { nx, ny, d, side, u, a, b }, col, rnd) {
  const C = col.map(v => v * 255), deep = [C[0] * 0.86, C[1] * 0.74, Math.max(C[2] * 0.84, C[0] * 0.42)], air = Array.from({ length: 5 }, () => [rnd.in(-0.72, 0.72), rnd.in(-0.42, 0.42), rnd.in(0.13, 0.25)]);
  for (let y = 0; y < h; y++) { if (y % 12 === 11) yield; for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, v = (x + 0.5) * nx + (y + 0.5) * ny - d; if (Math.abs(v) > b + 1) { if (v * side < 0) data[o + 3] = 0; continue; } // 離切口遠的：留或不留，不用算斷面
    const eu = ((x + 0.5) * ny - (y + 0.5) * nx - u) / a, ev = v / b, r = Math.sqrt(eu * eu + ev * ev), on = clamp((1 - r) * b + 0.5); let al = data[o + 3] * clamp(v * side + 0.5);
    if (on > 0) {
      const up = nx * 0.5 + ny > 0 ? -ev : ev, rim = smooth(0.80, 0.88, r), body = smooth(0.1, 0.8, r), lip = 0.35 * smooth(0.10, 0.02, Math.abs(r - 0.76)), gx = eu / 0.62, gy = (up - 0.42) / 0.17, gloss = 0.85 * smooth(1, 0.55, Math.sqrt(gx * gx + gy * gy)); let foam = 0;
      if (r < 0.74) for (let i = 0; i < air.length; i++) { const br = air[i][2], bx = (eu - air[i][0]) * a / b / br, by = (ev - air[i][1]) / br, m = bx * bx + by * by; if (m < 1) foam = Math.min(1, 0.55 * smooth(0.30, 0.90, m) + 0.95 * smooth(0.18, 0.04, (bx + 0.35) ** 2 + (by + (up === ev ? -0.35 : 0.35)) ** 2)); } // 氣泡：外圈亮、左上一點白
      for (let n = 0; n < 3; n++) { const c = pale(pale(pale(mix(mix(pale(C[n], 0.5), pale(C[n], 0.10), body), deep[n], rim), lip), foam), gloss); data[o + n] = al > 0 ? mix(data[o + n], c, on) : c; } al = Math.max(al, 255 * on);
    }
    data[o + 3] = al;
  } }
}
// 圖集的一格：先裁到這一塊、放大到夠細（最多四倍）、切開畫斷面，再縮到剛好、置中；寬的轉 90 度放（turned），才用得滿直的格子。
// 整件事一小段一小段做（產生器，每段不到 1 毫秒），最後回傳 { bytes, box, turned }。RGB 乘好透明度；A 前一半是透明度、後一半是離邊多遠（0.5＝邊、1＝身體中間：著色器靠它知道哪裡貼著玻璃）。box：圖在格裡佔多少 [左, 上, 寬, 高]（格子的比例）
export function* cellSteps(pic, piece = null, col = [1, 1, 1], rnd = Math.random) {
  if (!pic) return null; const { w: cw, h: ch, pad } = CELL, B = piece?.box ?? [0, 0, pic.w, pic.h], w = B[2] - B[0], h = B[3] - B[1], turned = w > h * 1.15, mw = (turned ? ch : cw) - 2 * pad, mh = (turned ? cw : ch) - 2 * pad; let p = { w, h, data: new Uint8ClampedArray(w * h * 4) }, k = 1;
  for (let y = Math.max(0, -B[1]); y < Math.min(h, pic.h - B[1]); y++) { const x = Math.max(0, -B[0]), from = ((y + B[1]) * pic.w + B[0] + x) * 4; p.data.set(pic.data.subarray(from, from + (Math.min(w, pic.w - B[0]) - x) * 4), (y * w + x) * 4); }
  berry(p.data, col.join() === candy(GRAPE).join()); while (p.w < mw && p.h < mh && k < 4) { yield; p = yield* grow(p); k *= 2; }
  const c = piece?.cut, at = q => ({ ...c, d: (c.d - B[0] * c.nx - B[1] * c.ny) * q, u: (c.u - B[0] * c.ny + B[1] * c.nx) * q, a: c.a * q, b: c.b * q }); yield; if (c) yield* slice(p, at(k), col, rnd);
  p = yield* shrinkTo(p, mw, mh); const f = c && at(p.w / w), flat = (x, y) => { if (!f) return 0; const v = ((x + 0.5) * f.nx + (y + 0.5) * f.ny - f.d) / f.b; if (v > 1.02 || v < -1.02) return 0; const u = ((x + 0.5) * f.ny - (y + 0.5) * f.nx - f.u) / f.a; return 0.75 * smooth(1.02, 0.8, Math.sqrt(u * u + v * v)); }, bytes = new Uint8Array(cw * ch * 4), W = turned ? p.h : p.w, H = turned ? p.w : p.h, x0 = (cw - W) >> 1, y0 = (ch - H) >> 1, deep = yield* depthOf(p), full = Math.max(3, 0.26 * Math.min(p.w, p.h));
  for (let y = 0; y < p.h; y++) { if (y % 12 === 11) yield; for (let x = 0; x < p.w; x++) { const i = (y * p.w + x) * 4, o = turned ? ((y0 + x) * cw + x0 + y) * 4 : ((y0 + y) * cw + x0 + x) * 4, a = p.data[i + 3] / 255; bytes[o] = p.data[i] * a; bytes[o + 1] = p.data[i + 1] * a; bytes[o + 2] = p.data[i + 2] * a; bytes[o + 3] = 127 * a + 128 * a * Math.min(1, Math.max(deep(x, y) / full, flat(x, y))); } }
  return { bytes, box: [x0 / cw, y0 / ch, W / cw, H / ch], turned };
}
