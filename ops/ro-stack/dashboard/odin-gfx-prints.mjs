// G8L-211 沙地、雪地留下的痕跡（使用者 12/24：「玩家在走路的時候，地上可不可以有沙子的痕跡」；看過第一版：「沒看到人物走的腳印」；第二版：「蠍子應該是拖著身體…一條沿著它身體的那個線」
//   「他放那一招技能，範圍很大，卻沒有影響到那個沙漠的沙？」）。三種：一步一個的腳印、爬行的一條拖痕、大範圍技能掀過的一塊（原本的腳印抹平，留下落點坑）。
// 大招（使用者 12/24 看過第三版：「感覺就只是在地上畫幾條痕跡而已…看一下人家怎麼做的」）：記的是高低不是顏色——坑往下挖、挖出來的沙在旁邊堆成斷斷續續的矮堤，畫的時候照當下的太陽算受光面、背光面、堤的影子；
//   填平是高低慢慢變小、邊緣滑開，不是整塊變透明。作法學蝙蝠俠：阿卡漢始源的雪（GDC 2014：地面存一張高度圖、每格減一點就慢慢填回來）；沙被打中落下來是一圈鬆的沙、平地上沒有放射線（Phys. Rev. Lett. 120, 264501 圖 1）。
//   一套規則、不寫單招特例（「希望有一個共用的方式」）：半徑（odin-skill-areas.mjs，伺服器的技能資料）決定幾個坑、要不要整片翻亂；多段攻擊每一波多落幾個，先落在被打中的怪腳下。坑的高低圖離線算好（odin-sand-craters.mjs），打到的那一刻由顯示卡把幾個坑印到這一塊地的高低圖上，再照當時的太陽、還剩幾成算好「乘多少」（填平 2% 才重算一次）；每格每點只讀那一張一次。
// 做法：踩下、拖過、打到的那一刻寫幾片貼地的小四邊形（四個角照地面高度），之後不再動它；形狀在片段著色器裡算，拉多近邊緣都清楚。
//   畫在地面之後、人物之前，用「乘上去」的混色：凹下去的地方微暗、迎光那一側亮一點點，沙的紋理照樣透出來；沒有凸起來的東西。只在沙地、雪地；沒有痕跡就不畫。
// 為什麼不用一張痕跡圖（第一版）：一格 16 點畫不出鞋形，要清楚得 32 點以上＝3.2 MB 而且整片地面每個點多讀一次；小片一個 216 位元組、只畫痕跡那一點大（數字在 g211-weather-touch/REPORT.md）。
// 原廠對照：Legacy 這一版與 rAthena 都沒有腳印（上游之後的 Footprints.js 由官方客戶端轉寫，不搬）；技能的地面圖（EffectTable.js）演完就沒了，不動地面。
import { CRATER, CRATER_ART } from './odin-sand-craters.mjs';
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)

export const PRINTS = Object.freeze({
  max: 448, life: 28, gust: 1.3, // 腳印與拖痕最多幾片（滿了蓋掉最舊的）、幾秒被風填平、陣風最大時快幾倍（1＋這個）
  near: 0.26, worn: 0.35, // 新的踩在舊的上面（中心差這麼近）：舊的只剩幾成。同一塊地來回走不會越疊越深
  blasts: 5, patch: 9, pits: 24, rush: 2.2, brim: 0.7, // 大招痕跡最多幾塊、一塊最多切成幾片見方（貼著起伏的地）、全部加起來最多幾個坑；滿了就讓最舊的那塊先填平（幾秒內），新的照樣打得出來；沙塊可以滾到範圍外幾格。打在差不多同一個地方＝同一塊繼續打，不另外疊一層
});
export const KIND = Object.freeze({ shoe: 0, paw: 1, claw: 2, dots: 3, round: 4, crawl: 5, pit: 6, drag: 7, blast: 8 }); // 鞋印、獸掌、鳥爪、小點、圓印（波利）、爬行的拖痕、倒地的坑、被擊退的拖痕、大招
const SPAN = [[0.15, 0.27], [0.2, 0.2], [0.2, 0.24], [0.26, 0.2], [0.42, 0.42], null, [1.25, 1.25], [0.22, 0.62]]; // 一步一個的：大小 1 時的半寬、半長（格）；著色器裡的形狀同一個單位
const RES = 30, WIDE = 384, TALL = 0.8, HALO = 0.45; // 大招那一塊的高低圖：一格幾點、最多幾點見方、存得下的最高（格）、坑四周濺出去的沙蓋住原本地面的幾成
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const FLAT = [128 / 255, 128 / 255, 128 / 255, 0]; // 平的地
const FLOATS = 9, QUAD = FLOATS * 6, WAY = [0, 1, 2, 0, 2, 3], ROOM = PRINTS.max + PRINTS.blasts * PRINTS.patch ** 2; // WAY：四個角（左後、右後、右前、左前）怎麼排成兩個三角形

// 痕跡表（沒有 WebGL，node 直接測）。height(x, z)＝那一點地面多高（往上為正）；sandy(x, z)＝那一點是不是沙（坑只在沙地，到草地、石板的邊上就慢慢沒了）
export function createPrints(height, sandy = () => true) {
  const T = PRINTS, data = new Float32Array(ROOM * QUAD), born = new Float64Array(ROOM).fill(-Infinity), at = new Float32Array(ROOM * 2), kinds = new Uint8Array(ROOM), blasts = Array.from({ length: T.blasts }, () => ({ x: 0, z: 0, R: 0, n: 0, born: -Infinity, late: 0, hurry: false, pits: [], jobs: [], fresh: false, lit: -1 })), dirty = [];
  let head = 0, clock = 0, dice = 11; const roll = () => { dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0; return dice / 4294967296; };
  const touched = i => { let r = dirty.find(d => i >= d[0] - 8 && i <= d[1] + 8); if (!r) { if (dirty.length < 8) { dirty.push([i, i]); return; } r = dirty.at(-1); } r[0] = Math.min(r[0], i); r[1] = Math.max(r[1], i); }; // 要重傳的幾段 [從, 到]，最多 8 段
  // 第 i 片：四個角 [世界 x, z, 形狀座標 u, v, 什麼時候留下的]、種類（＋0.5＝左腳／有腳的爬行）、多深、往前的角度
  function quad(i, corners, kind, ink, angle) {
    let x = 0, z = 0, t = -Infinity; for (const c of corners) { x += c[0] / 4; z += c[1] / 4; t = Math.max(t, c[4]); } born[i] = t; at[i * 2] = x; at[i * 2 + 1] = z; kinds[i] = kind;
    for (let k = 0, o = i * QUAD; k < 6; k++, o += FLOATS) { const c = corners[WAY[k]]; data[o] = c[0]; data[o + 1] = -height(c[0], c[1]); data[o + 2] = c[1]; data[o + 3] = c[2]; data[o + 4] = c[3]; data[o + 5] = kind; data[o + 6] = c[4]; data[o + 7] = c[5] ?? ink; data[o + 8] = angle; }
    touched(i);
  }
  const next = () => { const i = head; head = (head + 1) % T.max; return i; }, fade = (i, k) => { for (let o = i * QUAD + 7, c = 0; c < 6; c++, o += FLOATS) data[o] *= k; touched(i); };
  // 一塊方的切成 n×n 片：中心、往前的方向、半寬半長（世界）、形狀座標的半寬半長。only：四個角各自照那裡是不是沙（四角都不是的、整片在圓圈外的寫 -1＝不畫）
  function patches(n, slot, x, z, fx, fz, w, l, hw, hl, kind, ink, angle, only = null) {
    const corner = (a, b) => { const u = 2 * a / n - 1, v = 2 * b / n - 1, X = x + v * l * fx - u * w * fz, Z = z + v * l * fz + u * w * fx; return [X, Z, u * hw, v * hl, clock, only ? Number(only(X, Z)) : ink]; }; // 右手邊＝(−fz, fx)
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) { const q = [corner(a, b), corner(a + 1, b), corner(a + 1, b + 1), corner(a, b + 1)]; if (only && (q.every(c => !c[5]) || Math.hypot(Math.max(0, 2 * a / n - 1, 1 - 2 * (a + 1) / n), Math.max(0, 2 * b / n - 1, 1 - 2 * (b + 1) / n)) > 1)) for (const c of q) c[5] = -1; quad(slot(b * n + a), q, kind, ink, angle); }
  }
  const age = b => clock - b.born + b.late, held = b => !b.hurry && age(b) < T.life; // late：趕著填平的那幾塊多老了幾秒；held：還佔著名額的
  const left = b => { const u = Math.min(1, Math.max(0, (age(b) / T.life - 0.15) / 0.75)); return 1 - u * u * (3 - 2 * u); }; // 還剩幾成：前 4 秒不變、約 25 秒填平
  const oldest = not => blasts.filter(b => b !== not && held(b)).sort((a, b) => a.born - b.born)[0];
  return {
    data, left, get clock() { return clock; }, get dirty() { return dirty.length > 0; },
    // 走一格：風大填得快
    step(dt, gust) { clock += dt * (1 + T.gust * Math.max(0, gust - 0.35)); for (const b of blasts) if (b.hurry) b.late += dt * T.life / T.rush; },
    // 一步一個的（鞋、掌、爪、點、圓印）與倒地、被擊退。side：左右腳（±1）；ink：多深（0～1）
    stamp(kind, x, z, fx, fz, size = 1, ink = 1, side = 1) {
      const [hw, hl] = SPAN[kind], reach = T.near * size; if (kind <= KIND.round) for (let i = 0; i < T.max; i++) if (kinds[i] <= KIND.round && clock - born[i] < T.life && Math.hypot(at[i * 2] - x, at[i * 2 + 1] - z) < reach) fade(i, T.worn);
      patches(kind === KIND.pit && size > 0.5 ? 3 : 1, next, x, z, fx, fz, hw * size, hl * size, hw, hl, kind + (side < 0 ? 0.5 : 0), ink, Math.atan2(fz, fx));
    },
    // 拖痕的一段：a、b＝{ x, z, nx, nz（往右手邊半個寬）, v（拖了幾格）, t（那時候的 clock） }，兩段共用同一個接頭所以轉彎是連的。legs：兩側有腳點
    strip(a, b, ink, legs) {
      const wide = legs ? 1.9 : 1.15; quad(next(), [[a.x - a.nx * wide, a.z - a.nz * wide, -wide, a.v, a.t], [a.x + a.nx * wide, a.z + a.nz * wide, wide, a.v, a.t], [b.x + b.nx * wide, b.z + b.nz * wide, wide, b.v, b.t], [b.x - b.nx * wide, b.z - b.nz * wide, -wide, b.v, b.t]], KIND.crawl + (legs ? 0.5 : 0), ink, Math.atan2(b.z - a.z, b.x - a.x));
    },
    // 大範圍技能的一波：半徑 R（格）裡原本的痕跡抹平，再挖幾個坑。spots：這一波打中的怪在哪 [[x, z], …]
    blast(x, z, R, spots = []) {
      for (let i = 0; i < T.max; i++) if (clock - born[i] < T.life) { const d = Math.hypot(at[i * 2] - x, at[i * 2 + 1] - z); if (d < R) fade(i, d < R * 0.8 ? 0 : 0.35); }
      let k = blasts.findIndex(b => held(b) && Math.hypot(b.x - x, b.z - z) < 0.5 * b.R && R < b.R + 0.6); const again = k >= 0; if (!again) { k = 0; blasts.forEach((b, i) => { if (age(b) > age(blasts[k])) k = i; }); }
      const b = blasts[k], first = T.max + k * T.patch ** 2, F = again ? b.F : R + T.brim; if (!again) { const n = Math.min(T.patch, Math.max(3, Math.ceil(2 * F / 1.2))); Object.assign(b, { x, z, R, F, n: n * n, wave: 0, late: 0, hurry: false, turned: false, pits: [], jobs: [], fresh: true, lit: -1 }); patches(n, i => first + i, x, z, 1, 0, F, F, 1, 1, KIND.blast + Math.min(F, 15) / 16, 1, 0, sandy); }
      b.born = clock; b.wave++; for (let i = first; i < first + b.n; i++) { born[i] = clock; for (let c = 0, o = i * QUAD + 6; c < 6; c++, o += FLOATS) data[o] = clock; touched(i); }
      // 小（1～2 格）一個坑；中（3～5 格）錯開幾個；大（6 格以上，或同一個地方打到第三波）整片翻亂再落 8～12 個。一波一波來，不是一次全出現；沙塊撒在每個坑邊，大的外圈再散一些
      const strew = (cx, cz, half) => { const c = Math.min(1, Math.max(0, F - half * 0.85) / Math.max(1e-6, Math.hypot(cx, cz))); b.jobs.push([cx * c, cz * c, half, 3, roll() * 6.2832]); };
      const big = R >= 6 || b.wave >= 3, mid = R >= 3, most = big ? 12 : mid ? 5 : 3; if (big && !b.turned) { b.turned = true; b.jobs.push([0, 0, F, -1, roll() * 9]); for (let i = 0; i < 9; i++) { const a = (i + roll()) / 9 * 6.2832, d = R * (0.72 + 0.3 * roll()); strew(Math.cos(a) * d, Math.sin(a) * d, 0.8 + 0.7 * roll()); } }
      const near = spots.map(([a, c]) => [a - x, c - z]).filter(([a, c]) => Math.hypot(a, c) < R * 0.8 && sandy(a + x, c + z)); let add = Math.min(most - b.pits.length, b.wave === 1 ? (big ? 4 : mid ? 3 : 1) : big ? 3 : 1);
      const rush = () => { const o = oldest(b); if (o) o.hurry = true; return o; }; while (blasts.reduce((n, q) => n + (q === b || held(q) ? q.pits.length : 0), add) > T.pits && rush()); if (blasts.filter(q => held(q)).length >= T.blasts) rush(); // 名額滿了、或下一塊沒地方放：最舊的先填平
      for (; add > 0; add--) {
        const r = big ? Math.min(1.9, Math.max(0.6, R * (0.09 + 0.16 * roll() ** 1.3))) : mid ? R * (0.17 + 0.15 * roll() ** 1.3) : R * (b.pits.length ? 0.28 : 0.5); let to = b.pits.length || mid || big ? near.shift() : [0, 0];
        if (!to) { let far = -1; for (let go = 0; go < 6; go++) { const a = roll() * 6.2832, d = Math.sqrt(roll()) * (R - r * 1.5), q = [Math.cos(a) * d, Math.sin(a) * d], gap = Math.min(9, ...b.pits.map(o => Math.hypot(o[0] - q[0], o[1] - q[1]) - o[2])); if (gap > far && sandy(q[0] + x, q[1] + z)) { far = gap; to = q; } } } // 沒有怪的地方：挑離別的坑最遠的
        if (!to) continue; const d = Math.hypot(...to), lim = Math.max(0, R - r * 1.5); if (d > lim) to = [to[0] * lim / d, to[1] * lim / d]; b.pits.push([...to, r]); b.jobs.push([to[0], to[1], r, Math.floor(roll() * 3), roll() * 6.2832]);
        for (let i = r > 0.9 ? 3 : 2; i > 0; i--) { const a = roll() * 6.2832, e = r * (1.0 + 0.7 * roll()); strew(to[0] + Math.cos(a) * e, to[1] + Math.sin(a) * e, 0.7 + 0.6 * roll()); }
      }
    },
    blasts, // jobs：還沒印到圖上的 [中心 x, z, 半徑, 第幾款（0～2 坑、3 散落的沙塊、-1 整片翻亂）, 轉幾度]，installPrints 的 bake 拿去印
    // 還看得見的在哪幾段：[第一片, 幾片]
    live() {
      const out = []; let n = 0; while (n < T.max && clock - born[(head - 1 - n + T.max) % T.max] < T.life) n++;
      for (const [k, b] of blasts.entries()) if (left(b) > 0.01) out.push([T.max + k * T.patch ** 2, b.n]);
      if (n) { const first = (head - n + T.max) % T.max; if (first + n <= T.max) out.push([first, n]); else out.push([first, T.max - first], [0, first + n - T.max]); } return out;
    },
    take() { return dirty.splice(0).map(([a, b]) => [a, b - a + 1]); }, // 要上傳的那幾段 [第一片, 幾片]；拿走就清空
    resend() { dirty.length = 0; dirty.push([0, ROOM - 1]); },
    clear() { born.fill(-Infinity); for (const b of blasts) { b.born = -Infinity; b.late = 0; b.hurry = false; b.lit = -1; b.jobs = []; } head = clock = dirty.length = 0; },
  };
}

// 灰階小圖（odin-sand-craters.mjs，解開後一點一個位元組）→ 顯示卡要的四格 [坡度 x, 坡度 z, 高低, 蓋住原本地面的幾成]：三款坑＋散落的沙塊一張、翻亂的沙一張。坡度 1＝45 度，和坑多大無關（坑越大越深）
export function mould(gray) {
  const S = CRATER.size, W = 2 * S, E = CRATER.edge, pits = new Uint8Array(W * W * 4), sand = new Uint8Array(S * S * 4), code = v => 128 + Math.round(Math.min(1, Math.max(-1, v)) * 127), at = (x, y) => (gray[y * W + x] - 128) / CRATER.scale;
  const kp = CRATER.deep * E * S / 4, kl = CRATER.lump * S / 4, ks = CRATER.tall * S / CRATER.cells / 2;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const i = x % S, j = y % S, lump = x >= S && y >= S, k = lump ? kl : kp, v = at(x, y), gx = (at(Math.min(x + 1, x - i + S - 1), y) - at(Math.max(x - 1, x - i), y)) * k, gz = (at(x, Math.min(y + 1, y - j + S - 1)) - at(x, Math.max(y - 1, y - j))) * k, q = Math.hypot((i + 0.5) / S * 2 - 1, (j + 0.5) / S * 2 - 1), o = (y * W + x) * 4;
    pits[o] = code(gx); pits[o + 1] = code(gz); pits[o + 2] = gray[y * W + x]; pits[o + 3] = Math.round(255 * Math.min(1, Math.max(Math.hypot(gx, gz) * 1.1, Math.abs(v), lump ? smooth(0.04, 0.3, v) : Math.max(smooth(0.02, 0.14, -v), HALO * (1 - smooth(E * 1.1, 0.96, q))))));
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const o = (y * S + x) * 4, Y = 2 * S; sand[o] = code((at((x + 1) % S, Y + y) - at((x + S - 1) % S, Y + y)) * ks); sand[o + 1] = code((at(x, Y + (y + 1) % S) - at(x, Y + (y + S - 1) % S)) * ks); sand[o + 2] = gray[(Y + y) * W + x]; sand[o + 3] = 255; }
  return { pits, sand };
}

// 把一個坑（或整片翻亂的沙）印到那一塊地的圖上：只在打到的那一格畫，之後每格只讀印好的。蓋住幾成就把原本的留下幾成，所以後打的蓋住先打的、濺出去的沙只加一層
export const PIT_VS = [
  '#version 300 es',
  '// g8l pit vs',
  'precision highp float; uniform vec4 uAt; uniform vec4 uTurn; out vec2 vA; out vec2 vP; // uAt：中心 x, z、半寬（都除以這一塊的半徑）、第幾款（3＝散落的沙塊、-1＝翻亂的沙）；uTurn：cos, sin, 這一塊的半徑, 多深（翻亂的沙：亂數）',
  'void main() { vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0, p = uAt.xy + uAt.z * vec2(c.x * uTurn.x - c.y * uTurn.y, c.x * uTurn.y + c.y * uTurn.x); vA = c; vP = p * uTurn.z; gl_Position = vec4(p, 0.0, 1.0); }',
].join(NL);
export const PIT_FS = [
  '#version 300 es',
  '// g8l pit fs',
  'precision highp float; uniform sampler2D uArt; uniform vec4 uAt; uniform vec4 uTurn; in vec2 vA; in vec2 vP; out vec4 o;',
  'vec4 un(vec4 t) { return vec4((t.rg * 255.0 - 128.0) / 127.0, (t.b * 255.0 - 128.0) / ' + CRATER.scale.toFixed(1) + ', t.a); }',
  'void main() {',
  '  vec4 t; if (uAt.w >= 0.0) { if (dot(vA, vA) > 0.98) discard; t = un(texture(uArt, (vA * 0.5 + 0.5 + vec2(mod(uAt.w, 2.0), floor(uAt.w * 0.5))) * 0.5)); t = vec4(t.x * uTurn.x - t.y * uTurn.y, t.x * uTurn.y + t.y * uTurn.x, t.z * uTurn.w, t.w); }',
  '  else { // 翻亂的沙：同一張圖兩種大小、兩個方向，照大塊的起伏換著用，看不出重複；外緣不規則地沒掉',
  '    float s = uTurn.w, a = atan(vP.y, vP.x), far = length(vP) / uTurn.z + 0.07 * sin(a * 3.0 + s) + 0.05 * sin(a * 7.0 - s * 2.0) + 0.03 * sin(a * 13.0 + s); vec2 p = vP / ' + CRATER.cells.toFixed(1) + ' + s; vec4 A = un(texture(uArt, p)), B = un(texture(uArt, vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8) * 0.77)); B.xy = vec2(B.x * 0.8 + B.y * 0.6, B.y * 0.8 - B.x * 0.6);',
  '    float n = texture(uArt, p * 0.31).b * 2.55 - 1.28, bite = clamp(un(texture(uArt, p * 1.7 + 0.37)).z * 0.55 + 0.5, 0.0, 1.0); t = mix(A, B, smoothstep(-0.1, 0.1, n)); t.z *= ' + (CRATER.tall / TALL).toFixed(4) + '; // bite：外圈被一塊一塊咬掉，越外面剩越少',
  '    float body = 1.0 - smoothstep(0.42, 0.96, far); t.w = smoothstep(bite * 0.72, bite * 0.72 + 0.28, body) * (1.0 - smoothstep(0.88, 1.0, length(vP) / uTurn.z));',
  '    t.xyz *= t.w * 0.55; o = vec4(t.w * 128.0 / 255.0 + t.xyz * 127.0 / 255.0, t.w); return;',
  '  }',
  '  o = vec4(clamp(t.w * 128.0 / 255.0 + t.xyz * 127.0 / 255.0, 0.0, 1.0), t.w);',
  '}',
].join(NL);

export const PRINT_VS = [
  '#version 300 es',
  '// g8l print vs',
  'precision highp float; layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aMark; layout(location = 2) in vec2 aInk; // 位置｜(形狀座標 u, v, 種類＋0.5, 留下的時刻)｜(多深, 往前的角度)',
  'uniform mat4 uMV; uniform mat4 uP; uniform vec4 uNow; uniform vec3 uSun; // (現在, 幾秒填平, 霧起, 霧迄)｜光從哪邊來（世界 x, z）、多斜（水平是垂直的幾倍）',
  'out vec4 vP; out vec4 vK;',
  'void main() {',
  '  float age = (uNow.x - aMark.w) / uNow.y, u = clamp((age - 0.15) / 0.75, 0.0, 1.0), k = aInk.x * (aMark.z > 7.5 ? 1.0 : 1.0 - u * u * (3.0 - 2.0 * u)); vec4 e = uMV * vec4(aPos, 1.0); float far = length(e.xyz), kind = floor(aMark.z); // 前 4 秒不變，後半段淡得快，約 25 秒看不見',
  '  k *= 1.0 - smoothstep(uNow.z, uNow.w, far); vec4 p = uP * e, q = uP * vec4(e.xyz * (1.0 - (kind > 7.5 ? 0.6 : 0.3) / far), 1.0); p.z = q.z / q.w * p.w; gl_Position = aInk.x > (kind > 7.5 ? -0.5 : 0.0) ? p : vec4(2.0, 2.0, 2.0, 1.0); // 往鏡頭靠一點：不會和地面搶',
  '  vec2 f = kind > 7.5 ? vec2(1.0, 0.0) : vec2(cos(aInk.y), sin(aInk.y)); vP = vec4(aMark.xy, dot(uSun.xy, vec2(-f.y, f.x)), dot(uSun.xy, f)); vK = vec4(kind, k, kind > 7.5 ? fract(aMark.z) * 16.0 : fract(aMark.z) > 0.25 ? -1.0 : 1.0, kind == 5.0 ? 0.0 : kind > 7.5 ? aInk.y : fract(aMark.w * 0.731 + aInk.y) * 6.2832);',
  '}',
].join(NL);
export const PRINT_FS = [
  '#version 300 es',
  '// g8l print fs',
  'precision highp float; precision highp int; in vec4 vP; in vec4 vK; out vec4 o; uniform sampler2D uField; uniform vec3 uShade; // uField：大招那一塊算好的「乘多少」（LIT_FS）；uShade：凹下去的地方往哪個顏色暗（沙偏褐、雪偏藍）',
  'vec2 grit(vec2 p) { ivec2 c = ivec2(floor(p)); uint n = uint(c.x) * 0x9E3779B1u ^ uint(c.y) * 0x85EBCA77u; n ^= n >> 15; n *= 0x2C1B3C6Du; n ^= n >> 13; n *= 0x297A2D39u; n ^= n >> 16; return vec2(n & 0xffffu, n >> 16) / 65535.0 - 0.5; } // 一粒一粒的沙：坑緣是沙粒咬出來的，不是一條糊邊',
  'float el(vec2 p, vec2 c, vec2 r) { return (length((p - c) / r) - 1.0) * min(r.x, r.y); }',
  'float both(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }',
  'float toe(vec2 p, vec2 b) { float h = clamp(dot(p, b) / dot(b, b), 0.0, 1.0); return length(p - b * h) - 0.026 + 0.012 * h; } // 一根趾頭：從掌心到趾尖，越來越細',
  'float deep(vec2 p) { // 這一點壓多深 0～1',
  '  float k = vK.x, s = vK.w; if (k < 4.5) p += 0.005 * vec2(sin(p.y * 31.0 + s), sin(p.x * 37.0 + s * 1.7));',
  '  if (k < 0.5) { p.x *= vK.z; return 1.0 - smoothstep(-0.034, 0.018, both(el(p, vec2(0.012, 0.075), vec2(0.086, 0.125)), el(p, vec2(-0.006, -0.128), vec2(0.066, 0.084)), 0.07)); }', // 鞋：前掌＋腳跟，中間收腰
  '  if (k < 1.5) { float d = el(p, vec2(0.0, -0.045), vec2(0.075, 0.062)); d = min(d, el(p, vec2(0.0, 0.082), vec2(0.03, 0.038))); d = min(d, el(vec2(abs(p.x), p.y), vec2(0.072, 0.05), vec2(0.027, 0.034))); return 0.9 * (1.0 - smoothstep(-0.02, 0.014, d)); }', // 獸掌：一塊肉墊、三個小點
  '  if (k < 2.5) { float d = min(toe(p, vec2(0.0, 0.17)), toe(vec2(abs(p.x), p.y), vec2(0.105, 0.115))); return 0.95 * (1.0 - smoothstep(-0.014, 0.012, min(d, toe(p, vec2(0.0, -0.085))))); }', // 鳥爪：前三趾、後一趾
  '  if (k < 3.5) { vec2 a = vec2(abs(p.x) - 0.15, p.y); float d = min(length(a - vec2(0.02, 0.075)), min(length(a + vec2(0.0, 0.01)), length(a - vec2(0.025, -0.095)))) - 0.024; return 0.95 * (1.0 - smoothstep(-0.016, 0.012, d)); }', // 小點：左右各三個
  '  if (k < 4.5) return 0.75 * (1.0 - smoothstep(0.16, 0.36, length(p * vec2(1.0, 1.08)) + 0.02 * sin(atan(p.y, p.x) * 3.0 + s))); // 波利：淺淺一個圓印',
  '  if (k < 5.5) { float a = abs(p.x), t = 0.62 * (1.0 - smoothstep(0.15, 1.0, a + 0.07 * sin(p.y * 7.0) + 0.05 * sin(p.y * 17.0))); if (vK.z < 0.0) t = max(t, 0.5 * (1.0 - smoothstep(0.1, 0.24, length(vec2((a - 1.5) * 0.7, fract(p.y * 3.6 + step(0.0, p.x) * 0.5) - 0.5))))); return t; } // 爬行：一條淺拖痕，中間最深、邊緣柔；有腳的兩側淡淡的點',
  '  if (k < 6.5) return 0.6 * (1.0 - smoothstep(0.25, 1.12, length(p * vec2(1.0, 1.15)) + 0.09 * sin(atan(p.y, p.x) * 3.0 + s) + 0.05 * sin(atan(p.y, p.x) * 7.0 - s))); // 倒地：一片淺坑，邊緣慢慢沒掉',
  '  float t = p.y / 0.6; return 0.75 * (1.0 - smoothstep(0.02, 0.055, abs(abs(p.x) - 0.115))) * (1.0 - smoothstep(0.5, 1.0, abs(t))); // 被擊退：兩道短痕',
  '}',
  'void main() {',
  '  float kind = vK.x, k = vK.y; if (k < 0.01) discard; if (kind > 7.5) { o = vec4(mix(vec3(0.5), texture(uField, vP.yx * 0.5 + 0.5 + grit(vP.yx * vK.z * 36.0) * 0.03 / vK.z).rgb, k), 1.0); return; } vec2 p = vP.xy, l = vP.zw * (kind > 5.5 ? 0.05 : kind > 4.5 ? 0.12 : 0.016); float a = deep(p + l), b = deep(p - l), d = 0.5 * (a + b), s = a - b;', // 往光那邊走一點點還在坑裡＝這面牆迎著光
  '  float up = max(s, 0.0), dark = d * (0.22 + (kind > 4.5 ? 0.0 : 0.7) * dot(p, vP.zw)) * (1.0 - 0.7 * up) + 0.2 * max(-s, 0.0); vec3 m = 1.0 - k * clamp(dark, 0.0, 0.4) * uShade + k * 0.24 * up;',
  '  o = vec4(clamp(m, 0.0, 2.0) * 0.5, 1.0); // 混色是 2 × 這裡 × 畫面：0.5＝不變',
  '}',
].join(NL);

// 把那一塊的高低圖算成「乘多少」：有新的坑、填平 2%、鏡頭轉了才重算一次；之後每格每點只讀它一次
export const LIT_FS = [
  '#version 300 es',
  '// g8l lit fs',
  'precision highp float; uniform sampler2D uField; uniform vec3 uLamp; uniform vec2 uHow; in vec2 vA; out vec4 o; // uField：高低圖（坡度 x, 坡度 z, 高低, 翻出來的沙）；uLamp：光從哪邊來（世界 x, z）、多斜；uHow：還剩幾成、這一塊的半徑',
  // 大招：高低 × 還剩幾成（填平），用坡度算受光、往光那邊看過去有沒有更高的擋著（堤的影子）、越深越暗；越久取越粗的那一層＝邊緣滑開
  'float high(vec4 t) { return (t.b * 255.0 - 128.0) / 127.0 * ' + TALL.toFixed(1) + '; }',
  'void main() {',
  '  float R = uHow.y, k = uHow.x, lod = (1.0 - k) * 2.6; vec2 uv = vA * 0.5 + 0.5; vec4 t = textureLod(uField, uv, lod); float h = high(t) * k; vec2 g = (t.rg * 255.0 - 128.0) / 127.0 * k * 1.25; float lit = max(0.0, 1.0 - uLamp.z * dot(g, uLamp.xy)) / sqrt(1.0 + dot(g, g));',
  '  float shade = smoothstep(0.0, 0.1, high(textureLod(uField, uv + uLamp.xy * 0.1 / R, lod)) * k - h - 0.2 / uLamp.z), m = 0.52 + 0.48 * lit * (1.0 - 0.4 * shade); m += 0.2 * max(m - 1.0, 0.0) + 0.1 * max(1.0 - m, 0.0);',
  '  m *= (1.0 - 0.24 * clamp(-h * 2.6, 0.0, 1.0)) * (1.0 + 0.16 * clamp(h * 6.0, 0.0, 1.0)); // 坑裡照不到天光、堤頂照得到：不管太陽在哪一邊都看得出哪裡凹、哪裡凸',
  '  o = vec4(clamp(m, 0.53, 1.4) * mix(vec3(1.0), vec3(0.912, 0.9, 0.888), t.a * min(1.0, 1.3 * k)) * 0.5, 1.0); // 翻出來的沙略深一點；混色是 2 × 這裡 × 畫面',
  '}',
].join(NL);

// 大招的光：左右照真的太陽，上下固定當成從畫面上方來。台灣的太陽整年大半在南邊＝畫面下方，照實打的話坑會看成土堆（人眼預設光從上面來；12/24 盲測真的看反）
export function lampOf(view, sun) {
  const n = Math.hypot(view[2], view[10]) || 1, fx = -view[2] / n, fz = -view[10] / n, away = sun[0] * fx + sun[1] * fz, side = sun[0] * -fz + sun[1] * fx, up = Math.max(Math.abs(away), 0.35), k = Math.hypot(side, up); // (fx, fz)＝畫面往上那個方向在地上是哪邊
  return [(side * -fz + up * fx) / k, (side * fx + up * fz) / k, sun[2]];
}
// 解開坑的小圖（WebP）成一點一個位元組
async function openArt() {
  const img = await createImageBitmap(new Blob([Uint8Array.from(atob(CRATER_ART), c => c.charCodeAt(0))], { type: 'image/webp' })), c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0); img.close(); const d = x.getImageData(0, 0, c.width, c.height).data, out = new Uint8Array(d.length / 4); for (let i = 0; i < out.length; i++) out[i] = d[i * 4]; return out;
}
export function installPrints({ gl, glState, WebGL, height, sandy, art: read = openArt }) {
  const T = PRINTS, prints = createPrints(height, sandy), prog = WebGL.createShaderProgram.call(WebGL, gl, PRINT_VS, PRINT_FS), loc = {}; let vao = null, buf = null, art = null, asked = false, pit = null, eye = null, sky = null; // art：mould 好的坑；pit：印坑、算亮暗用的程式、貼圖、空的頂點設定（第一次打到才建）；eye、sky：上一格的鏡頭與太陽
  for (const k of ['uMV', 'uP', 'uNow', 'uSun', 'uShade', 'uField']) loc[k] = gl.getUniformLocation(prog, k);
  function build() {
    vao = gl.createVertexArray(); buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, prints.data.byteLength, gl.DYNAMIC_DRAW); prints.resend();
    for (const [i, n, off] of [[0, 3, 0], [1, 4, 12], [2, 2, 28]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, FLOATS * 4, off); }
    gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  const sheet = (n, levels, wrap, px = null) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, n, n); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap]]) gl.texParameteri(gl.TEXTURE_2D, k, v); if (px) { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.generateMipmap(gl.TEXTURE_2D); } return t; };
  const drop = b => { if (b.tex) { for (const t of [b.tex, b.skin]) gl.deleteTexture(t); for (const f of [b.fb, b.skinFb]) gl.deleteFramebuffer(f); } b.tex = b.fb = b.skin = b.skinFb = null; }; // tex：高低圖；skin：算好的「乘多少」
  const target = t => { const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return f; };
  function tools() {
    const make = (fs, names) => { const p = WebGL.createShaderProgram.call(WebGL, gl, PIT_VS, fs); return Object.fromEntries([['p', p], ...names.map(n => [n, gl.getUniformLocation(p, n)])]); };
    return { dig: make(PIT_FS, ['uAt', 'uTurn', 'uArt']), lit: make(LIT_FS, ['uAt', 'uTurn', 'uField', 'uLamp', 'uHow']), vao: gl.createVertexArray(), pits: sheet(2 * CRATER.size, 4, gl.CLAMP_TO_EDGE, art.pits), sand: sheet(CRATER.size, 6, gl.REPEAT, art.sand) };
  }
  // 清畫面之前叫（PostProcess.prepare，和角色影子的遮罩同一個時機：不會把畫到一半的畫面存出去再讀回來）：把這一格新打出來的坑印上去，亮暗過時的重算
  function bake() {
    let lamp = null; const due = []; for (const b of prints.blasts) { const k = prints.left(b); if (b.jobs.length) due.push([b, k]); else if (b.tex && k > 0.01) { lamp ??= eye ? lampOf(eye, sky) : [0, 1, 1]; if (Math.abs(k - b.lit) > 0.02 || lamp[0] * b.lamp[0] + lamp[1] * b.lamp[1] < 0.99) due.push([b, k]); } }
    if (!due.length) return 0; if (!art) { load(); return 0; } lamp ??= eye ? lampOf(eye, sky) : [0, 1, 1]; const { fb, program } = glState, view = [...glState.viewport], func = [...glState.blend], blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST); let n = 0;
    gl.activeTexture(gl.TEXTURE11); pit ??= tools(); gl.bindVertexArray(pit.vao); gl.disable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const [b, k] of due) {
      const size = Math.min(WIDE, Math.ceil(2 * b.F * RES / 16) * 16); if (b.size !== size) drop(b); if (!b.tex) { b.size = size; b.tex = sheet(size, 4, gl.CLAMP_TO_EDGE); b.fb = target(b.tex); b.skin = sheet(size, 1, gl.CLAMP_TO_EDGE); b.skinFb = target(b.skin); b.fresh = true; }
      gl.viewport(0, 0, size, size); if (b.jobs.length) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); if (b.fresh) { b.fresh = false; gl.clearBufferfv(gl.COLOR, 0, FLAT); } const { dig } = pit; gl.useProgram(dig.p); gl.uniform1i(dig.uArt, 11); gl.enable(gl.BLEND);
        for (const [x, z, r, kind, turn] of b.jobs.splice(0)) { gl.bindTexture(gl.TEXTURE_2D, kind < 0 ? pit.sand : pit.pits); gl.uniform4f(dig.uAt, x / b.F, z / b.F, (kind < 0 || kind === 3 ? r : r / CRATER.edge) / b.F, kind); if (kind < 0) gl.uniform4f(dig.uTurn, 1, 0, b.F, turn); else gl.uniform4f(dig.uTurn, Math.cos(turn), Math.sin(turn), b.F, (kind === 3 ? CRATER.lump : CRATER.deep) * r / TALL); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); n++; }
        gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.generateMipmap(gl.TEXTURE_2D);
      }
      const { lit } = pit; b.lit = k; b.lamp = lamp; gl.useProgram(lit.p); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, b.skinFb); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform1i(lit.uField, 11); gl.uniform4f(lit.uAt, 0, 0, 1, 0); gl.uniform4f(lit.uTurn, 1, 0, b.F, 0); gl.uniform3f(lit.uLamp, ...lamp); gl.uniform2f(lit.uHow, k, b.F); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(...view); gl.blendFuncSeparate(...func); gl.useProgram(program); if (blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND); if (depth) gl.enable(gl.DEPTH_TEST); return n;
  }
  function load() { if (asked) return; asked = true; read().then(g => { art = mould(g); }).catch(e => { console.warn('[touch] craters', e); }); } // 解不開就沒有坑，腳印照舊
  let drawn = 0;
  return {
    prints, bake, load, get drawn() { return drawn; },
    free() { for (const b of prints.blasts) drop(b); prints.clear(); if (vao) { gl.deleteVertexArray(vao); gl.deleteBuffer(buf); } vao = buf = null; }, // 換圖：下一次踩到沙地再建
    lost() { vao = buf = pit = null; for (const b of prints.blasts) { b.tex = b.fb = b.skin = b.skinFb = null; b.born = -Infinity; b.jobs = []; } }, // 換新的 WebGL 環境：印好的圖沒了，那幾塊就不畫
    // 地面畫完之後叫。sun：光從哪邊來 [世界 x, z（合起來長 1）, 多斜]；fog：[起, 迄]；snow：雪地
    draw(view, proj, sun, fog, snow) {
      eye = view; sky = sun; drawn = 0; const live = prints.live(); if (!live.length) return; if (!vao) build();
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.bindVertexArray(vao); if (prints.dirty) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); for (const [i, n] of prints.take()) gl.bufferSubData(gl.ARRAY_BUFFER, i * QUAD * 4, prints.data, i * QUAD, n * QUAD); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
      gl.useProgram(prog); gl.uniformMatrix4fv(loc.uMV, false, view); gl.uniformMatrix4fv(loc.uP, false, proj); gl.uniform3f(loc.uSun, sun[0], sun[1], sun[2]); gl.uniform4f(loc.uNow, prints.clock, T.life, fog[0], fog[1]); gl.uniform1i(loc.uField, 11);
      if (snow) gl.uniform3f(loc.uShade, 1.15, 1, 0.72); else gl.uniform3f(loc.uShade, 0.88, 1, 1.12);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.DST_COLOR, gl.SRC_COLOR, gl.ZERO, gl.ONE);
      for (const [first, n] of live) {
        if (first >= T.max) { const { skin } = prints.blasts[(first - T.max) / T.patch ** 2]; if (!skin) continue; gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, skin); gl.activeTexture(gl.TEXTURE0); } gl.drawArrays(gl.TRIANGLES, first * 6, n * 6); drawn += n;
      }
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
    },
  };
}
