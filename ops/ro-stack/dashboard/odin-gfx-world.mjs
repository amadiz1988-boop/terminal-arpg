// G8L-211 世界光影包（g211-bake-world 樣品）：整張地圖的光用離線光線追蹤算好，地面、房屋、樹都有；執行時只查。開關 worldOn（odin-gfx-glsl.mjs）預設開，
// 開著、而且 gfx-bake 清單裡那張圖有 world 欄才用；缺檔、解不開、原廠模型檔換過（頂點指紋不同）都照舊畫。
// 四個檔：verts＝合併後每個頂點 13 bytes（天光、夜燈、整天亮的燈、反彈光、平滑法線、燈的色相；gzip）；atlas＝大面的光影圖（天光、夜燈、整天亮的燈三張灰階上下疊）；
//   ind＝地面的原料 1024×2816（天光 1024²、夜燈 1024²、12 格 256²：0～7 是 8 個時刻的反彈色、8 夜燈色相、9 整天亮的燈、10 倍率）；sun＝日照表 256×512（每格幾點曬到幾點），角色站在影子裡要變暗用。
// 每格固定要做的只有查；三件重的（混間接光、畫影子圖、算進地面）太陽走了、鏡頭走遠才做，而且輪流，一格最多一件。著色器在 odin-gfx-world-glsl.mjs。
import { BAKE_LIGHT, covers, LOOK_PACK, NONE, QUAD_VS, WORLD_PACK, worldOf, worldUrl } from './odin-gfx-glsl.mjs';
import { createStone, LOOK, lookGround, lookLight, lookModels, lookRead } from './odin-gfx-look.mjs';
import { COMPOSE_FS, HALO_FS, HALO_VS, MERGE_FS, RESOLVE_FS, RESOLVE_VS, wetModels, worldAnimated, worldGround, worldModels, worldRead } from './odin-gfx-world-glsl.mjs';
import { SEAS } from './odin-water-pack.mjs';

export const WORLD = Object.freeze({ warm: 0.6, gray: 0.22, wall: 1.4, vtxWidth: 2048, soft: 0.012, low: 1024, near: 1024, tile: 256, cpu: 256, stepTau: 0.00075, units: Object.freeze({ near: 29, verts: 30, depth: 31 }), // units：只有這裡用的貼圖格，綁一次就一直在（0～28 都有人用：odin-map-stacks.mjs、odin-actor-shadow.mjs；手機最多 32 格）。間接光放第 3 格（原本的烘焙圖）、大面的光影圖放第 8 格（原本的頂點分類表，開著時已併進 verts），主檔每格綁
  shadow: Object.freeze({ size: 1536, blur: 1.1, lift: 0.16, step: 0.15, drift: 0.12, max: 90, near: 18 }) }); // 影子圖邊長、邊緣取樣半徑（點）、往太陽推幾格、太陽走幾度重畫、鏡頭中心走半徑的幾成重畫、最大半徑（格）、平視時近層的半徑
// 一張圖的光影圖多大：清單的 fit＝{ low: [寬, 高], lamp: [寬, 高]（沒有燈＝一小塊黑的）, tile, shadow, near }，照地圖面積給（g211-tex-ai release128.py，每格幾點和普隆德拉一樣密）；沒寫的照 WORLD。ind 檔從上往下：天光、夜燈、12 格（4×3）
export const sizesOf = w => { const n = WORLD.low, f = w?.fit ?? {}; return { low: f.low ?? [n, n], lamp: f.lamp ?? [n, n], tile: f.tile ?? WORLD.tile, shadow: f.shadow ?? WORLD.shadow.size, near: f.near ?? WORLD.near }; };
export const PLANES = 13; // verts 檔：一種資料一整排（壓得比較小）：法線 x、y｜反彈光係數 ×3｜反彈色 r、gb｜天光、夜燈、整天亮的燈（大面＝光影圖座標 12＋12 位元）｜燈的色相 rg、b｜旗標（1 燈頭、2 大面）
export const TOP = Object.freeze([0, -0.905, -0.4254]); // 太陽每天的大圓最高點的方向（odin-gfx-sky.mjs gameSun 固定走春分；烘焙用同一個，scripts/lib/odin-world-tracer.mjs）
// 合併後頂點（odin-rbl-worker-loads.mjs sharedVertices）的指紋：每 7 點取一點的位置＋點數；第 9 個數另有用途（odin-map-stacks.mjs codeTexture），不算。對不上＝包是照別的原廠檔算的，不能用
export function crcOf(vertices) { const u = new Uint32Array(vertices.buffer, vertices.byteOffset, vertices.length); let h = 2166136261; for (let i = 0; i < u.length; i += 63) for (let k = 0; k < 3; k++) h = Math.imul(h ^ u[i + k], 16777619) >>> 0; return Math.imul(h ^ (u.length / 9), 16777619) >>> 0; }
const clamp01 = x => Math.min(1, Math.max(0, x)), smooth = x => { const c = clamp01(x); return c * c * (3 - 2 * c); };
// 這一刻誰在天上：太陽低於 1 度全淡掉、6 度全亮（之間只剩天光），夜裡換月亮（差半天、走同一個大圓）。sunVector 的格式（y 向上是負）。
// 影子用的太陽另外走一條弧線 ARC，原因有兩個：① 真的太陽正午 65 度，影子只有東西的一半長；傍晚剩幾度，影子蓋滿整個廣場（普隆德拉 8 度時 96% 的地在影子裡）。② 太陽在正南的時候，影子全落在東西背後，從南邊看過去等於沒有影子。
// 原版固定從西南 45 度照，影子在旁邊、和東西一樣長，大家看慣了。所以：最高 50 度、最低約 23 度；早上停在東南、下午停在西南（和原版幾乎同方向），正午前後幾分鐘轉過正南。東升西落、顏色、日出日落（power、real）照真的。
// top＝弧線最高點（用角度算，長度要剛好 1：寫成三位小數短十萬分之五，影子圖會以為太陽一直在動，每 3 格重畫一次）；turn、snap：正午前後轉多少、多快；rest：其他時候慢慢走。人物用的日照表（sun 檔）照 top 算好的（g211-bake-world 的 sunarc.mjs），改 top 要重算，改其他三個不用
export const ARC = Object.freeze({ top: Object.freeze([0, -Math.sin(50 * Math.PI / 180), -Math.cos(50 * Math.PI / 180)]), turn: 0.17, snap: 0.08, rest: 0.32 });
export function skyLight(sunVec, arc = null) {
  const real = Math.abs(sunVec[1]), d = sunVec[1] <= 0 ? sunVec : sunVec.map(x => -x), deg = Math.asin(Math.min(1, real)) * 180 / Math.PI, x = clamp01(Math.atan2(d[1] * TOP[1] + d[2] * TOP[2], d[0]) / Math.PI) - 0.5;
  const tau = 0.5 + (arc ? arc.turn * Math.tanh(x / arc.snap) + arc.rest * x : x), a = Math.PI * tau, dir = arc ? [Math.cos(a), arc.top[1] * Math.sin(a), arc.top[2] * Math.sin(a)] : d; return { dir, tau, power: smooth((deg - 1) / 5), up: -dir[1], real };
}
// 低角度時讓平地也吃到一點斜光（不然黃昏地面全暗、只有牆亮）：向光＝(n·l＋w)/(1＋w)，太陽越低 w 越大。合成時對亮度用同一式
export const wrapOf = up => 0.4 * (1 - smooth(up / 0.6)), facing = (d, w) => Math.max(0, (d + w) / (1 + w));
// 太陽低的時候：亮面更暖、陰影更冷（正午＝1，不改）；夜裡月亮不加。
export function golden(up, day) { const k = day ? 1 - smooth(up / 0.5) : 0, m = b => 1 + (b - 1) * k; return { sun: [m(1.16), m(0.9), m(0.6)], sky: [m(0.96), m(0.99), m(1.05)] }; }
// 野外、沒調過的城鎮：新光影的光色拉回原版（中控 12/29：線上比原版黃 10～47%）。亮度、影子一點不動，只換顏色；from＝這張圖原版的光色（有舊烘焙的是暖光，其他是原廠白光）。k：拉回幾成（陰雨、夜裡不拉）。
// 太陽低的時候直射光少拉一點，黃昏才看得出來（底光照拉，樹影才不會發藍）。沙地本來就黃，同樣的光加進去飽和度多三倍，所以沙漠、熱帶留得少。量法：飽和度比原版多一成以內
export const TONE = Object.freeze({ pull: 0.9, dusk: 0.25, sand: 0.07 }), SANDY = new Set(['desert', 'tropic']);
export function trueTone(now, from, k, low) {
  const L = lum(from); for (const n of ['sun', 'sky', 'msun', 'msky', 'bounce']) { const l = lum(now[n]) / L, a = n === 'sky' || n === 'msky' ? k : k * (1 - low); now[n] = now[n].map((c, i) => c + (l * from[i] - c) * a); } return now;
}
// 底光（不分方向的那一份）的顏色：天空色加 warm 份太陽色，亮度不變。現在的烘焙圖平均下來就是這個色；只用天空色的話，白石地的陰影、黃昏、夜裡會整片發藍（普隆德拉實測）
const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
export function ambient(sky, sun, warm = WORLD.warm) { const m = sky.map((c, i) => c + sun[i] * warm), k = lum(sky) / Math.max(lum(m), 1e-6); return m.map(c => c * k); }
export const SUN_TRIM = Object.freeze([0.97, 1.03, 1.2]); // 正午太陽色從 (1.06, .86, .58) 收成約 (1.03, .89, .70)
const at = (list, taus, tau) => { const n = taus.length - 1, x = Math.min(n, Math.max(0, (tau - taus[0]) / (taus[n] - taus[0]) * n)), i = Math.min(n - 1, Math.floor(x)); return { i, f: x - i, v: list ? list[i] * (1 - x + i) + list[i + 1] * (x - i) : 0 }; };
// 太陽低的時候正面打在牆上：直射加天光最亮收在 WORLD.wall 倍（不然整面牆爆成一片黃、紋理不見）；最多收掉一半直射，正午本來就不到，不動
export const wallCap = (sun, sky) => Math.min(1, ...sun.map((c, i) => Math.max(0.5, (WORLD.wall - sky[i]) / Math.max(c, 1e-6))));
// 地面的明暗：曝光只管平均亮度，直射與天光的比例、顏色另外拉回原版的樣子。實測（普隆德拉白石地，下午同方向）影子裡紅綠藍各剩曬到處的 23／32／60%（偏藍、輪廓清楚）；沒拉之前正午剩 53%、傍晚 75%，又偏灰，看起來像沒有影子。
// up：真的太陽高度（sin）；day：1＝晴天白天，0＝陰雨天、夜裡、洞穴（不拉）。low、high：太陽低於 9 度、高於 37 度時 [直射的紅、綠、藍各幾倍, 天光幾倍, 天光裡摻幾份太陽色（負的＝扣掉）, 房屋的直射幾倍]：曬到的地方暖、影子冷；弧線壓低後牆面多吃到直射，白天扣回來
export const PUNCH = Object.freeze({ low: Object.freeze([1.85, 1.92, 1.6, 0.57, 0.18, 1]), high: Object.freeze([1.45, 1.33, 1.05, 0.565, -0.03, 0.85]) });
export function punch(up, day, rest = WORLD.warm) { const t = smooth((up - 0.15) / 0.45), [r, g, b, sky, warm, wall] = PUNCH.low.map((x, i) => [1, 1, 1, 1, rest, 1][i] * (1 - day) + (x + (PUNCH.high[i] - x) * t) * day); return { sun: [r, g, b], sky, warm, wall }; }
// 落地影多濃（0～1）＝這一刻直射陽光有多強，連續算，不寫「雨天就關」：太陽全亮＝1，剩六成以下（陰天、下雨、濃霧、下雪）＝被雲蓋住，沒有影子；沙塵、薄雲、天氣轉換的那幾分鐘在中間。dim＝天氣表的 sunDim（odin-gfx-sky.mjs WEATHER）
export const shadowOf = dim => smooth((dim - 0.6) / 0.4);
// 陰雨天天光剩幾成：合成時量好「太陽剩 0.55（下雨）」時要剩 q，總亮度才和現在的畫法一樣（太陽低的時候天光有補亮，不一起壓的話普隆德拉傍晚下雨會亮 1.6 倍）；別種天氣照太陽剩多少內插
export const overcast = (dim, q) => 1 - (1 - q) * Math.min(1, (1 - dim) / 0.45);
// 角色腳下的底光（亮度）：和地面同一條算式（COMPOSE_FS）：天光（含最暗下限）× 倍率＋反彈光（相鄰兩個時刻混）＋整天亮的燈。D＝cpu 那份縮小的圖（load）；now.kb、kg：這一刻反彈與燈的強度（已乘亮度係數）
const texel = (u, v, size, ox, oy) => ((oy + Math.floor(v * size)) * WORLD.cpu + ox + Math.floor(u * size)) * 4, square = (D, k) => (D[k] / 255) ** 2, slotTile = (u, v, i) => texel(u, v, 64, (i % 4) * 64, WORLD.cpu * 4 + (i >> 2) * 64);
export function softAt(D, u, v, now) {
  const n = WORLD.cpu, open = D[texel(u, v, n, 0, n * 2)] / 255, { i, f } = now.slot, a = slotTile(u, v, i), b = slotTile(u, v, i + 1), g = texel(u, v, 128, 0, n * 4 + 128); let L = now.ks * (open + 0.28 * (1 - open) ** 8 + (now.fill ?? 0) * (1 - open)) * D[texel(u, v, n, 0, n * 3)] / 255 * 2.5;
  for (let c = 0; c < 3; c++) L += now.kb[c] * (square(D, a + c) * (1 - f) + square(D, b + c) * f) + now.kg[c] * square(D, g + c); return L;
}
export const slotOf = (w, tau) => at(null, w.taus, tau);
// 日照表 → 這一刻曬到幾成（起、訖、中間最大一段影子的起訖，一天＝0～1）
export function visAt([a, b, g0, g1], tau, s = WORLD.soft) { const soft = x => smooth(x * 0.5 + 0.5), gap = g1 - g0; return soft((tau - a) / s) * soft((b - tau) / s) * clamp01((b - a) / s) * (1 - (gap <= 0.004 ? 0 : clamp01(Math.min(tau - g0, g1 - tau) / s + 0.5 * clamp01(gap / (2 * s))))); }
// 影子圖要蓋住的範圍：往下看＝鏡頭中心落地那一點，半徑夠蓋住畫面；平視＝前方一大塊。半徑一級一級跳（1.25 倍），縮放時才不會一直重畫。
export function shadowArea(view, proj, groundY) {
  const S = WORLD.shadow, eye = [0, 1, 2].map(i => -(view[i * 4] * view[12] + view[i * 4 + 1] * view[13] + view[i * 4 + 2] * view[14])), f = [-view[2], -view[6], -view[10]], tan = 1 / Math.max(0.05, proj[5]);
  const d = f[1] > 0.12 ? Math.max(4, (groundY - eye[1]) / f[1]) : Infinity, r = d * tan * (1 + 0.9 / Math.max(f[1], 0.12)) + 8;
  if (r < S.max) return { center: f.map((x, i) => eye[i] + x * d), radius: 20 * 1.25 ** Math.ceil(Math.log(Math.max(20, r) / 20) / Math.log(1.25)) };
  const h = Math.hypot(f[0], f[2]) || 1; return { center: [eye[0] + f[0] / h * S.max * 0.8, groundY, eye[2] + f[2] / h * S.max * 0.8], radius: S.max };
}
// 平視時的近層：鏡頭前面一小塊。遠層已經夠細（往下看）就不用
export function nearArea(view, far) {
  const S = WORLD.shadow; if (far.radius <= S.near * 2) return null; const eye = [0, 1, 2].map(i => -(view[i * 4] * view[12] + view[i * 4 + 1] * view[13] + view[i * 4 + 2] * view[14]));
  return { center: [-view[2], -view[6], -view[10]].map((x, i) => eye[i] + x * S.near * 0.7), radius: S.near };
}
// 太陽視角（正交）的兩個矩陣（Legacy 的 modelView／projection 格式）與「世界座標 → 影子圖 0～1」；中心對齊到一點的格子，重畫時影子邊緣不會抖
export function sunMatrices(dir, center, radius, size = WORLD.shadow.size, depth = 700) {
  const norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = norm(dir), x = norm(cross(Math.abs(z[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], z)), y = cross(z, x), px = 2 * radius / size, cx = Math.round(dot(x, center) / px) * px, cy = Math.round(dot(y, center) / px) * px, cz = dot(z, center);
  const view = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -cx, -cy, -cz, 1], proj = [1 / radius, 0, 0, 0, 0, 1 / radius, 0, 0, 0, 0, -1 / depth, 0, 0, 0, 0, 1], k = 0.5 / radius, q = -0.5 / depth;
  return { view: new Float32Array(view), proj: new Float32Array(proj), look: new Float32Array([x[0] * k, y[0] * k, z[0] * q, x[1] * k, y[1] * k, z[1] * q, x[2] * k, y[2] * k, z[2] * q, -cx * k + 0.5, -cy * k + 0.5, -cz * q + 0.5 + q * WORLD.shadow.lift]) }; // look：mat4x3，已含往太陽推 lift 格
}
// 從正上方看下去的一塊地（挑地面切塊用）：[x0, z0, 寬, 深] → 兩個正交矩陣
export const topDown = ([x, z, w, h]) => [new Float32Array([1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]), new Float32Array([2 / w, 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, -1e-4, 0, -2 * x / w - 1, -2 * z / h - 1, 0, 1])];

// verts 檔 → 顯示卡上的頂點表（每點 4 個 32 位元，欄位見 odin-gfx-world-glsl.mjs MODEL_VS）。tags：風、窗、燈的分類（odin-gfx.mjs vertexTable，每點 4 bytes），可以晚到
export function unpackVerts(bytes, count, tags, width = WORLD.vtxWidth) {
  const out = new Uint32Array(width * Math.ceil(count / width) * 4), [nx, ny, k0, k1, k2, cr, gb, q0, q1, q2, hrg, hb, flag] = Array.from({ length: PLANES }, (_, i) => bytes.subarray(i * count, (i + 1) * count)), ten = v => (v << 2) | (v >> 6); // 法線 8 位元撐成 10 位元
  for (let i = 0, o = 0; i < count; i++, o += 4) { out[o] = q0[i] | q1[i] << 8 | q2[i] << 16 | (flag[i] & 3) << 24 | cr[i] << 26; out[o + 1] = k0[i] | k1[i] << 8 | k2[i] << 16 | gb[i] << 24; out[o + 2] = ten(nx[i]) | ten(ny[i]) << 10 | hrg[i] << 20 | hb[i] << 28; out[o + 3] = tags?.[i] ?? 0; }
  return out;
}
// 會動的模型裡哪些是樹葉（櫻花、松、竹、草）：原廠把樹草花放在同一個資料夾，檔名是 EUC-KR 位元組照 latin1 讀（나무、풀、꽃）
export const leafy = data => /³ª¹«|Ç®|²É|tree|leaf|flower|grass|bush|plant/i.test([data.filename, ...(data.textures ?? [])].join());
// 會動的模型（招牌會轉的商店）原廠多半是平面法線：同一點上、夾角小於 60 度相連的面算同一組，交給原廠自己的「平滑」算法（AnimatedModels.js precalcSmoothNormals，最多 32 組）
export function soften(data, cosine = 0.5) {
  for (const node of data.nodes) {
    const seen = new Map(), same = node.vertices.map((v, i) => { const k = `${Math.round(v[0] * 100)},${Math.round(v[1] * 100)},${Math.round(v[2] * 100)}`; if (!seen.has(k)) seen.set(k, i); return seen.get(k); }), by = new Map(), F = node.faces;
    const N = F.map((f, i) => { f.vertidx = Array.from(f.vertidx, v => same[v]); for (const v of f.vertidx) { const l = by.get(v); if (l) l.push(i); else by.set(v, [i]); } const [a, b, c] = f.vertidx.map(v => node.vertices[v]), u = [0, 1, 2].map(k => b[k] - a[k]), w = [0, 1, 2].map(k => c[k] - a[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1; return n.map(x => x / l); });
    const group = new Int32Array(F.length).fill(-1); let g = 0;
    for (let i = 0; i < F.length; i++) { if (group[i] >= 0) continue; const stack = [i]; group[i] = g; while (stack.length) { const f = stack.pop(); for (const v of F[f].vertidx) for (const o of by.get(v)) if (group[o] < 0 && N[f][0] * N[o][0] + N[f][1] * N[o][1] + N[f][2] * N[o][2] > cosine) { group[o] = g; stack.push(o); } } g++; }
    F.forEach((f, i) => { f.smoothGroup = group[i] % 32; });
  }
  data.shadeType = 2; return data;
}

// ---- 顯示卡上的東西 ----
const breathe = () => new Promise(ok => setTimeout(ok, 0)); // 載入時一件一件做、中間讓主執行緒喘口氣
// glState＝odin-gfx.mjs trackGlState；floorMesh()＝這張圖的地面 { chunks, vertices, stride }（Ground.g8lMesh，odin-map-chunks.mjs 檔頭），沒有切塊資料是 null
export function createWorld({ gl, WebGL, glState, fetchBlob, floorMesh }) {
  const S = WORLD.shadow, U = WORLD.units, stats = { composed: 0, drawn: 0, resolved: 0, loadMs: 0 };
  let pack = null, tags = null, blank = null, last = null, map = null, close = null, floor = null, raw = null, quad = null, halo = null, bound = null, stale = false, turn = 0, early = null; const progs = new Map(); // turn：這一格輪到哪一件重的（0 混間接光、1 影子圖、2 算進地面），一格最多一件，誰都不會一直排不到
  const eye = new Float32Array(16), still = v => { for (let i = 0; i < 16; i++) if (Math.abs(v[i] - eye[i]) > (i < 12 ? 0.02 : 1)) return false; return true; }; // 和上次查影子範圍時比，鏡頭轉不到 1 度、走不到 1 格
  const prog = (vs, fs) => { if (!progs.has(fs)) progs.set(fs, WebGL.createShaderProgram(gl, vs, fs)); return progs.get(fs); };
  for (const [vs, fs] of [[QUAD_VS, MERGE_FS], [QUAD_VS, COMPOSE_FS], [RESOLVE_VS, RESOLVE_FS], [HALO_VS, HALO_FS]]) prog(vs, fs); // 開機（logo 期間）就編好：留到載圖、入夜才編，主程式會停 30～500 毫秒
  const texture = (fill, filter = gl.LINEAR) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); fill(); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindTexture(gl.TEXTURE_2D, null); return t; };
  const room = (format, w, h) => texture(() => gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h));
  const picture = (bitmap, inner = gl.RGBA8, format = gl.RGBA) => texture(() => { gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, inner, format, gl.UNSIGNED_BYTE, bitmap); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); bitmap.close(); });
  const uints = data => texture(() => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, Math.min(WORLD.vtxWidth, data.length / 4), Math.ceil(data.length / 4 / WORLD.vtxWidth), 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, data), gl.NEAREST);
  const depth = (n, layers) => { const t = gl.createTexture(), D = gl.TEXTURE_2D_ARRAY; gl.bindTexture(D, t); gl.texStorage3D(D, 1, gl.DEPTH_COMPONENT16, n, n, layers); for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(D, k, v); gl.bindTexture(D, null); return t; };
  const target = (tex, layer) => { const was = glState.fb, fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); if (layer === undefined) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); else { gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, tex, 0, layer); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); } gl.bindFramebuffer(gl.FRAMEBUFFER, was); return fb; }; // layer：影子圖第幾層
  // 暫時換掉畫布與狀態做一件事，做完照原樣還
  const aside = (fb, w, h, fn) => { const was = { fb: glState.fb, vp: [...glState.viewport], p: glState.program, b: glState.buffer, blend: gl.isEnabled(gl.BLEND), depth: gl.isEnabled(gl.DEPTH_TEST), mask: glState.depthMask }; gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); fn();
    gl.bindFramebuffer(gl.FRAMEBUFFER, was.fb); gl.viewport(...was.vp); if (was.blend) gl.enable(gl.BLEND); if (was.depth) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST); gl.depthMask(was.mask); gl.bindBuffer(gl.ARRAY_BUFFER, was.b); gl.useProgram(was.p); };
  const give = (p, list) => { const kind = tex => (tex === pack?.depth ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D); list.forEach(([name, tex], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(kind(tex), tex); gl.uniform1i(p.uniform[name], i); }); return () => { for (let i = list.length - 1; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(kind(list[i][1]), null); } }; };
  const cover = p => { if (!quad) { quad = gl.createVertexArray(); const b = gl.createBuffer(); gl.bindVertexArray(quad); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(p.attribute.aPosition); gl.vertexAttribPointer(p.attribute.aPosition, 2, gl.FLOAT, false, 0, 0); } gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null); };
  const free = () => { if (pack) { for (const k of ['low', 'near', 'depth', 'atlas', 'verts', 'open', 'lamp', 'tiles']) gl.deleteTexture(pack[k]); for (const f of pack.fbs) gl.deleteFramebuffer(f); } pack = last = map = close = bound = null; };
  const leave = () => { free(); if (floor) gl.deleteVertexArray(floor.v); floor = tags = null; }; // 換圖才放：分類表跟著地圖走，光影包可以單獨放掉再載回來
  return {
    // 換了新的 WebGL 環境：只建一次的這幾樣跟著舊環境沒了，丟掉、用到時重建（12/26 漏了：切去別的 App 再回來，光影圖畫不出來、地面全黑）
    lost() { free(); floor = quad = halo = raw = blank = null; },
    get pack() { return pack; }, free, leave, stats, get shadow() { return map; }, get close() { return close; }, get window() { return map?.win ?? null; },
    // 風、窗、燈的分類併進同一張頂點表；和光影包誰先到都可以
    tag(bytes) { tags = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4); if (!pack?.table) return; const t = pack.table; for (let i = 0; i < pack.w.count; i++) t[i * 4 + 3] = tags[i]; gl.deleteTexture(pack.verts); pack.verts = uints(t); pack.table = bound = null; },
    // 目的地一確定就先抓（主檔 prefetchBake）；load 拿同一份回應，失敗的那個檔再抓一次
    ahead(w) { if (early?.key !== w.verts.sha256) early = { key: w.verts.sha256, got: Object.fromEntries(WORLD_PACK.files.map(k => [k, fetchBlob(worldUrl(w[k]), { priority: 'high' }).catch(() => null)])) }; },
    // 四個檔一起到才算有；任何一個失敗就整包不用（丟出去，呼叫端照舊畫）。still()＝還在這張圖
    async load(w, crc, still = () => true) {
      const opt = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }, first = early?.key === w.verts.sha256 ? early.got : null, get = async k => (await first?.[k] ?? await fetchBlob(worldUrl(w[k]))).blob(), cut = (b, ...box) => createImageBitmap(b, ...box, opt), { low: [nw, nh], lamp: lit, tile: T, shadow: shadowSize, near: nearSize } = sizesOf(w), ty = nh + lit[1]; if (first) early = null;
      const [sun, ind, atlas, verts] = await Promise.all([get('sun').then(b => cut(b)), get('ind').then(b => cut(b)), get('atlas').then(b => cut(b)), get('verts').then(b => new Response(b.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())]), bytes = new Uint8Array(verts), all = [sun, ind, atlas];
      const parts = await Promise.all([cut(ind, 0, 0, nw, nh), cut(ind, 0, nh, ...lit), cut(ind, 0, ty, T * 4, T * 3)]), t0 = performance.now(), c = new OffscreenCanvas(WORLD.cpu, WORLD.cpu * 5), x = c.getContext('2d', { willReadFrequently: true }), m = WORLD.cpu;
      if (!still() || crc !== w.crc || bytes.length !== w.count * PLANES) { for (const b of [...all, ...parts]) b.close(); throw new Error(`world pack ${crc}/${w.crc} ${bytes.length / PLANES}/${w.count}`); } // 下載時換了圖也丟掉（不能蓋掉新圖的包）
      // 一件一件做、中間讓開：上傳要等顯示卡收，手機上擠在一起是一段長停頓（odin-gfx.mjs loadBake 同樣分開）。做到一半換了圖：做好的刪掉、整包不用
      const made = [], hold = t => { made.push(t); return t; }, rest = async () => { await breathe(); if (still()) return; for (const b of [...all, ...parts]) b.close(); for (const t of made) gl.deleteTexture(t); throw new Error('world pack: left the map'); };
      x.drawImage(sun, 0, 0); x.drawImage(ind, 0, 0, nw, nh, 0, m * 2, m, m); x.drawImage(ind, T * 2, ty + T * 2, T, T, 0, m * 3, m, m); x.drawImage(ind, 0, ty, T * 4, T * 2, 0, m * 4, m, 128); x.drawImage(ind, T, ty + T * 2, T, T, 0, m * 4 + 128, 128, 128); const cpu = x.getImageData(0, 0, m, m * 5).data; sun.close(); ind.close(); await rest(); // 主程式要查的（角色明暗，softAt）：日照表兩格、天光、倍率、8 個時刻的反彈色（各 64²）、整天亮的燈（128²）
      const open = hold(picture(parts[0], gl.R8, gl.RED)); await rest(); const lamp = hold(picture(parts[1], gl.R8, gl.RED)); await rest(); const tiles = hold(picture(parts[2])); await rest();
      const [aw, ah] = [atlas.width, atlas.height / 3], big = hold(room(gl.RGB565, aw, ah)), src = picture(atlas), fb = target(big), p = prog(QUAD_VS, MERGE_FS);
      aside(fb, aw, ah, () => { gl.useProgram(p); const done = give(p, [['uSrc', src]]); cover(p); done(); }); gl.deleteFramebuffer(fb); gl.deleteTexture(src); await rest();
      const had = tags, table = unpackVerts(bytes, w.count, had); await rest(); let points = hold(uints(table)); await rest();
      if (tags && tags !== had) { for (let i = 0; i < w.count; i++) table[i * 4 + 3] = tags[i]; gl.deleteTexture(points); points = uints(table); } // 分類剛好在這中間到
      free(); const side = n => (w.indoor ? 1 : n), low = room(gl.RGB10_A2, nw, nh), near = room(gl.RGBA8, side(nearSize), side(nearSize)), dep = depth(side(shadowSize), 2), lowFb = target(low), nearFb = target(near), depFb = [0, 1].map(k => target(dep, k)); // 洞穴、室內沒有太陽：影子圖、算進地面都用不到，只配一點（省 13 MB）
      pack = { w, size: [nw, nh], shadowSize, nearSize, px: [1 / aw, 1 / ah], cpu, open, lamp, tiles, atlas: big, low, near, depth: dep, lowFb, nearFb, depFb, fbs: [lowFb, nearFb, ...depFb], verts: points, table: tags ? null : table }; // table：分類還沒到就先留著
      stats.loadMs = Math.round(performance.now() - t0);
    },
    // 沒有包的地圖也要綁東西：頂點表是整數貼圖、影子圖是深度貼圖，取樣器對到型別不合的單元顯示卡會拒畫（整張圖的房子不見）
    bind(drawing = false) { const key = drawing ? 'draw' : pack ?? 'none'; if (key === bound) return; bound = key; blank ??= { verts: uints(new Uint32Array(4)), depth: depth(1, 1) }; for (const [k, u] of Object.entries(U)) { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(k === 'depth' ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, pack && !(drawing && k === 'depth') ? pack[k] : blank[k] ?? null); } gl.activeTexture(gl.TEXTURE0); },
    // 這一刻的光變了才把間接光重混一次：太陽每走約 0.3 度（6 秒）或顏色差 0.4%；一次 1024²，平常每幀 0
    compose(now) {
      turn = (turn + 1) % 3; if (last?.same === now) return; // 每一格都會先呼叫這裡；這一份光（一秒換一次）已經比過、不用重混
      const v = [...now.sky, ...now.bounce, ...now.lamp, ...now.glow, now.fill]; if (last && Math.abs(last.tau - now.tau) < WORLD.stepTau && v.every((x, i) => Math.abs(x - last.v[i]) <= 0.004 * Math.max(0.25, Math.abs(x)))) { last.same = now; return; } if (last && turn !== 0) return;
      last = { tau: now.tau, v, same: now }; stats.composed++; stale = true; const s = slotOf(pack.w, now.tau), p = prog(QUAD_VS, COMPOSE_FS), u = p.uniform;
      aside(pack.lowFb, ...pack.size, () => { gl.useProgram(p); const done = give(p, [['uOpen', pack.open], ['uLampI', pack.lamp], ['uTiles', pack.tiles]]); gl.uniform3f(u.uSky, ...now.sky); gl.uniform3f(u.uSun, ...now.bounce); gl.uniform3f(u.uLamp, ...now.lamp); gl.uniform3f(u.uGlow, ...now.glow); gl.uniform3f(u.uSlot, s.i, s.i + 1, s.f); gl.uniform1f(u.uFill, now.fill); cover(p); done(); });
    },
    // 直射的影子圖：太陽走了 step 度（低角度影子走得快，按比例更勤）、鏡頭中心走遠、縮放換級才重畫；draw(view, proj)＝用原廠自己的函式把地面與模型畫一遍。兩層都要重畫時一格畫一層，先遠後近
    shade({ dir, power, up }, view, proj, groundY, draw) {
      if (power <= 0 || (map && turn !== 1 && still(view))) return; eye.set(view); const a = shadowArea(view, proj, groundY), // 還沒輪到、鏡頭也沒跳：不用算
        n = nearArea(view, a), step = Math.cos(S.step * Math.min(1, up / 0.35) * Math.PI / 180), gone = (m, w) => (m ? Math.hypot(...w.center.map((x, i) => x - m.center[i])) / w.radius : Infinity);
      const old = (m, w) => gone(m, w) >= S.drift || m.radius !== w.radius || m.dir[0] * dir[0] + m.dir[1] * dir[1] + m.dir[2] * dir[2] <= step, cut = gone(map, a) > 0.5, paint = (k, w) => { const m = sunMatrices(dir, w.center, w.radius * (1 + S.drift), pack.shadowSize); stats.drawn++;
        aside(pack.depFb[k], pack.shadowSize, pack.shadowSize, () => { gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3); this.bind(true); draw(m.view, m.proj); gl.disable(gl.POLYGON_OFFSET_FILL); }); this.bind(); return { ...w, dir: [...dir], look: m.look }; };
      if (!n) close = null; if (!cut && turn !== 1) return; // 換鏡頭（跳很遠）：這一格全部做完，不讓新畫面先沒有影子
      if (cut || old(map, a)) { map = { ...paint(0, a), win: cut ? null : map.win }; stale = true; if (!cut) return; } if (n && (cut || old(close, n))) close = paint(1, n);
    },
    // 影子圖或間接光換了 → 重算鏡頭附近地面的光（1024²，16 點軟影、越遠越軟）；平常每格 0。畫的是原廠地面，直立的牆俯看面積是 0，不會有點
    resolve({ dir, veil, sky }, rect) {
      const g = floorMesh(); if (!map || !g || !stale || (map.win && turn !== 2)) return; stale = false; stats.resolved++; const p = prog(RESOLVE_VS, RESOLVE_FS), u = p.uniform, R = map.radius * (1 + S.drift);
      if (floor?.of !== g.vertices) { if (floor) gl.deleteVertexArray(floor.v); floor = { of: g.vertices, v: gl.createVertexArray() }; const was = glState.buffer; gl.bindVertexArray(floor.v); gl.bindBuffer(gl.ARRAY_BUFFER, g.vertices); for (const k of [0, 1]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, g.stride, k * 12); } gl.bindVertexArray(null); gl.bindBuffer(gl.ARRAY_BUFFER, was); }
      if (!raw) { raw = gl.createSampler(); for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.NONE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.samplerParameteri(raw, k, v); } // 同一張深度圖綁兩格：一格當影子比較、一格讀原值
      const r = map.radius * 1.3, x0 = Math.max(rect[0], map.center[0] - r), z0 = Math.max(rect[1], map.center[2] - r), w = Math.max(1, Math.min(rect[0] + rect[2], map.center[0] + r) - x0), h = Math.max(1, Math.min(rect[1] + rect[3], map.center[2] + r) - z0), seen = g.chunks.pick(gl, ...topDown([x0, z0, w, h])); map.win = [x0, z0, 1 / w, 1 / h];
      aside(pack.nearFb, pack.nearSize, pack.nearSize, () => { gl.useProgram(p); const done = give(p, [['uLow', pack.low], ['uSh', pack.depth], ['uRaw', pack.depth]]); gl.bindSampler(2, raw); gl.uniformMatrix4x3fv(u.uM, false, map.look); gl.uniform3f(u.uK, 1 / pack.shadowSize, 0.5 / R, 1400);
        gl.uniform4f(u.uWin, ...map.win); gl.uniform4f(u.uSunD, ...dir); gl.uniform4f(u.uRect, ...rect); gl.uniform2f(u.uVeil, veil, 4 / Math.max(0.01, 0.2126 * sky[0] + 0.7152 * sky[1] + 0.0722 * sky[2])); gl.bindVertexArray(floor.v); g.chunks.draw(gl, seen); gl.bindVertexArray(null); gl.bindSampler(2, null); done(); });
    },
    // 光暈：k＝夜的程度；畫在房屋之後、角色之前（加亮、照深度擋）。白天只在第一次畫（k＝0，看不見）：手機的繪圖管線第一次用才建，不留到入夜那一格
    halos(view, proj, k) {
      const L = pack?.w.halos; if (!L?.length || (k <= 0.02 && halo)) return; const p = prog(HALO_VS, HALO_FS), was = glState.program, buffer = glState.buffer, blend = gl.isEnabled(gl.BLEND), mask = glState.depthMask, f = glState.blend, f0 = f[0], f1 = f[1], f2 = f[2], f3 = f[3];
      if (!halo) { halo = { v: gl.createVertexArray(), b: gl.createBuffer(), of: null }; gl.bindVertexArray(halo.v); gl.bindBuffer(gl.ARRAY_BUFFER, halo.b); for (const [n, s, o] of [['aLamp', 4, 0], ['aColor', 3, 16]]) { const a = p.attribute[n]; gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, s, gl.FLOAT, false, 28, o); } gl.bindVertexArray(null); }
      if (halo.of !== L) { halo.of = L; gl.bindBuffer(gl.ARRAY_BUFFER, halo.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L.flat()), gl.STATIC_DRAW); }
      gl.useProgram(p); gl.uniformMatrix4fv(p.uniform.uView, false, view); gl.uniformMatrix4fv(p.uniform.uProj, false, proj); gl.uniform2f(p.uniform.uK, glState.viewport[3] / 2, k);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.bindVertexArray(halo.v); gl.drawArrays(gl.POINTS, 0, L.length); gl.bindVertexArray(null); gl.depthMask(mask); gl.blendFuncSeparate(f0, f1, f2, f3); if (!blend) gl.disable(gl.BLEND); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.useProgram(was);
    },
    // 房屋反彈光這一刻的三個係數（Σ 係數×曲線；係數量化成 0～1，這裡先把上下限乘進去）：[kx, ky, kz, 常數]
    curve(tau) { const w = pack.w, s = slotOf(w, tau), b = w.basis.map(r => (r[s.i] * (1 - s.f) + r[s.i + 1] * s.f) * w.bounce); return [...b.map((x, i) => x * (w.hi[i] - w.lo[i])), b.reduce((t, x, i) => t + x * w.lo[i], 0)]; },
    dull: (k, tau) => (pack.w.dull ? at(pack.w.dull[k], pack.w.taus, tau).v : 1), // 0 地面、1 房屋
    expo: tau => ({ sun: at(pack.w.sunK, pack.w.taus, tau).v, sky: at(pack.w.skyK, pack.w.taus, tau).v }), // 這個時刻的曝光（離線量好：平均亮度＝原本的畫面）
  };
}

// ---- 接進主檔（odin-gfx.mjs）：主檔每個接點都是 lit.xxx；開關關著時全部是空的（OFF），一個 GL 呼叫都不多 ----
const OFF = Object.freeze({ on: false, kind: '', look: NONE, now: null, atlas: null, ...Object.fromEntries(['leave', 'free', 'bind', 'enter', 'ground', 'models', 'anim', 'step', 'tag', 'arrive', 'wants', 'ahead', 'scene', 'lost', 'diagnostics'].map(k => [k, () => undefined])) });
// on＝哪幾張圖用（covers）。look＝城鎮質感要哪幾件，只在 LOOK_PACK.maps 生效；stone()＝地面凹凸畫幾成（畫質平衡器）。frame()＝主檔這一刻的狀態 { state, env, bake, light, comp }。now＝這一刻的光；null＝這張圖沒有包，照舊畫
// kind：這張圖的地面、房屋、會動的模型用哪一份著色器（'' 原本的、world 光影包、town 再加城鎮質感）；換圖時（enter）決定，載圖那一刻編（Ground.js、AnimatedModels.js 留著的那支由主檔換，odin-gfx.mjs stale）
export function wireWorld({ on = WORLD_PACK.on, look = NONE, stone: stoneK = () => 1, gl, WebGL, glState, programs, put, uni, hero, Altitude, GraphicsSettings, EffectManager, Ground, Models, AnimatedModels, fetchBlob, frame }) {
  if (!on) return OFF;
  const world = createWorld({ gl, WebGL, glState, fetchBlob, floorMesh: () => Ground.g8lMesh ?? null }), render = Ground.render, drawAnim = AnimatedModels?.render, addAnim = AnimatedModels?.add, halo = EffectManager.render, bent = { ...ARC, ...LOOK.arc }, stone = look.stone ? createStone({ gl, WebGL, glState, vs: QUAD_VS }) : null;
  let here = NONE, even = 0, kind = on === true ? 'world' : '', rough = 1, soaked = 0, now = null, sun = null, winSeen = null, animTick = 0, crc = 0, modelsIn = () => {}, error = null, mine = false, stamp = 0, rect = null, dark = 0, mat = null, air = null, legacy = null; // rect：這張圖的範圍；dark：夜的程度；mat、air、legacy：這一格原廠給的法線矩陣、霧、光（畫影子圖照傳）； crc：這張圖模型頂點的指紋；stamp：光、範圍、矩陣換過第幾次，每支程式收過就不再送
  const tone = [1, 1, 1], seen = new Map(), bare = new WeakSet(), AWAY = new Float32Array(12).fill(-9), U = WORLD.units, S = WORLD.shadow, floorY = () => { const h = hero()?.position; return h ? -Altitude.getCellHeight(h[0], h[1]) : 0; };
  if (drawAnim) { AnimatedModels.render = function (...a) { animTick = a[6]; return drawAnim.apply(this, a); }; AnimatedModels.add = function (g, data) { if (!kind) return addAnim.call(this, g, data); if (leafy(data)) data.alpha += 2; return addAnim.call(this, g, soften(data)); }; } // 會動的模型：載入時先把法線平滑；animTick：原廠給它的時刻
  EffectManager.render = function (...a) { if (a[5] && now) world.halos(a[1], a[2], here.lamp ? dark * LOOK.lamp.halo : dark); return halo.apply(this, a); }; // 房屋之後、角色之前（MapRenderer.js:390）
  const units = p => { put(p, 'uG211Sh', gl.uniform1i, U.depth); put(p, 'uG211Near', gl.uniform1i, U.near); put(p, 'uG211Vw', gl.uniform1i, U.verts); put(p, 'uG211Atlas', gl.uniform1i, 8); put(p, 'uG211Bake', gl.uniform1i, 3); };
  // 地面、影子、人物影子共用的參數；models 再加房屋與會動的模型要的
  const ground = p => {
    const n = now; units(p); put(p, 'uG211World', gl.uniform1f, n ? 1 : 0); if (look.on) put(p, 'uG211Flat', gl.uniform1f, here.on ? 1 : 0); if (stone) { const K = LOOK.stone, k = stone.tex && here.stone ? rough : 0; put(p, 'uG211Stone', gl.uniform1i, K.unit); put(p, 'uG211StoneK', gl.uniform4f, K.bump * k, K.pit * k, 1 / (K.far - K.near), k > 0 ? K.near : -1e6); } if (!n) return; // 收掉時從 -1e6 格開始淡＝每一點都不讀
    put(p, 'uG211NearW', gl.uniform4f, ...(world.window ?? [0, 0, 0, 0])); put(p, 'uG211SunD', gl.uniform4f, ...n.dir);
    put(p, 'uG211ShK', gl.uniform3f, S.blur / world.pack.shadowSize, n.veil, world.shadow ? 1 : 0); if (world.shadow) gl.uniformMatrix4x3fv(uni(p, 'uG211ShM'), false, world.shadow.look);
  };
  const models = p => {
    ground(p); const n = now; gl.uniformMatrix4x3fv(uni(p, 'uG211ShN'), false, n && world.close ? world.close.look : AWAY); if (!n) return; // 近層；沒有就放到圖外
    const k = world.pack, g = (p === programs.anim ? [1, 1, 1] : tone).map((c, i) => c * k.w.gain * (k.w.tint?.[i] ?? 1)); // tint：原廠的光有顏色的洞穴（水底三層偏藍），gain 只看紅色，另外兩色補回來（compose4.py）； tone：這張圖的環境色（原廠 light.env）；房屋先乘在這裡，每點少兩個指令，會動的模型照原廠在片段乘
    const sky = n.msky.map((c, i) => c * g[i] * n.mk), direct = n.msun.map((c, i) => c * g[i]), cap = wallCap(direct, sky);
    put(p, 'uG211MSun', gl.uniform3f, ...direct.map(c => c * cap)); put(p, 'uG211MSky', gl.uniform3f, ...sky); const top = Math.max(...sky), held = 1 - n.even[1] * Math.max(top - 0.92, 0) / Math.max(top, 1e-4); put(p, 'uG211MSkyB', gl.uniform3f, ...sky.map(c => c * held)); /* 大面在片段才加的天光：先收好（同 MODEL_VS 影子那一邊），片段不多一個指令 */ put(p, 'uG211GlowK', gl.uniform3f, ...n.glowM); put(p, 'uG211LampK', gl.uniform3f, ...n.lamp);
    put(p, 'uG211Bk', gl.uniform4f, ...n.curve); put(p, 'uG211Even', gl.uniform2f, ...n.even); put(p, 'uG211AtlasPx', gl.uniform2f, ...k.px); put(p, 'uG211Floor', gl.uniform1f, floorY()); put(p, 'uG211Rect', gl.uniform4f, ...rect);
  };
  const once = send => p => { if (!bare.has(p) && seen.get(p) !== stamp) { seen.set(p, stamp); send(p); } }, toGround = once(ground), toModels = once(models), drop = () => { now = null; stamp++; };
  // 影子圖：用原廠自己的地面、模型繪製換太陽視角畫深度
  const cast = (v, p) => { const was = GraphicsSettings.occluderFade; GraphicsSettings.occluderFade = 'off'; gl.colorMask(false, false, false, false); try { render.call(Ground, gl, v, p, mat, air, legacy); Models.render(gl, v, p, mat, air, legacy); drawAnim?.call(AnimatedModels, gl, v, p, mat, air, legacy, animTick); } finally { gl.colorMask(true, true, true, true); GraphicsSettings.occluderFade = was; } };
  return {
    on: true, get now() { return now; }, get kind() { return kind; }, get look() { return here; },
    enter(name) { const packed = covers(on, name); soaked = SEAS[name]?.curb ? SEAS[name].level : 0; here = look.on && packed && covers(LOOK_PACK.maps, name) ? look : NONE; even = LOOK.even.maps[name] ?? 0; kind = !packed ? '' : here.on ? 'town' : 'world'; if (!here.stone) stone?.leave(); stamp++; }, get atlas() { return world.pack?.atlas ?? null; }, bind: () => world.bind(), ground: toGround, models: toModels,
    anim() { if (programs.anim && seen.get(programs.anim) !== stamp) { gl.useProgram(programs.anim); toModels(programs.anim); } },
    // 編著色器：地面、房屋、會動的模型換成光影包那一版；影子、人物影子只換讀烘焙圖的那一行。編好先把取樣單元指定好（編好的那一格就會畫，不同種類的貼圖不能同在第 0 格）
    shaders(what, v, f) { if (what && !kind) { mine = false; return [v, f]; } const w = { ground: worldGround, models: worldModels, anim: worldAnimated }[what]?.({ vs: v, fs: f }), t = w?.fs ?? worldRead(f); mine = t !== f; return [w?.vs ?? v, !what ? (look.on ? lookRead(t) : t) : what === 'ground' && w ? lookGround(t, here) ?? t : what === 'models' && here.depth ? lookModels(t) ?? t : what === 'models' && soaked ? wetModels(t, soaked) ?? t : t]; },
    compiled(p, what) { if (!mine) { if (what) bare.add(p); return; } const was = glState.program; gl.useProgram(p); toModels(p); gl.useProgram(was); },
    // 載入：模型和四個檔都到了才用；失敗回 null，呼叫端往下載原本那張
    // scene：只有光影包的地圖，植物／燈的清單放在 world.scene（關著的時候舊畫法才會和沒有這一欄一樣）
    wants: (entry, name) => covers(on, name) && Boolean(worldOf(entry)), ahead: entry => world.ahead(worldOf(entry)), scene: (entry, name) => { const s = covers(on, name) && worldOf(entry)?.scene; return s && !entry.scene ? { ...entry, scene: s } : undefined; }, arrive(vertices) { if (vertices) { crc = crcOf(vertices); modelsIn(true); } }, tag: bytes => world.tag(bytes),
    async load(entry, still) { try { if (!crc && !await new Promise(ok => { modelsIn(false); modelsIn = ok; })) return undefined; /* 模型還沒到就離圖：不等了，也不是失敗 */ await world.load(worldOf(entry), crc, still); rect = entry.rect; error = null; stamp++; return { entry, texture: world.pack.low }; } catch (e) { error = String(e?.message ?? e).slice(0, 120); return null; } },
    leave() { world.leave(); crc = 0; modelsIn(false); drop(); }, free() { world.free(); drop(); }, retreat() { here = NONE; stone?.leave(); world.free(); drop(); }, // retreat：這張圖退回舊畫面（下次 enter 再算）
    lost() { seen.clear(); stone?.lost(); const had = Boolean(world.pack); world.lost(); drop(); return had; },
    // 這一刻的太陽或月亮（方向、強弱）、天光、夜燈的顏色，地面／影子／模型同一組；主檔一秒算一次。時段色沿用 odin-gfx-sky；整體再乘一個曝光（這個時刻的平均亮度＝原本的畫面，離線量好）。gain：夜燈亮度（GFX.lampGain）
    // 洞穴、室內（w.indoor）：沒有太陽，只有不分方向的底光（角落變暗）和整天亮的燈
    step(gain, sunVector) {
      const { state, env, bake, light, comp } = frame(); stamp++; dark = env && !env.indoor ? env.tod.night : 0; if (!state.bake || !bake || !world.pack) { now = null; return null; }
      const w = world.pack.w, sky = state.sky && env && !env.indoor && !w.indoor; sun = w.indoor ? { dir: [0, -1, 0], tau: 0.5, power: 0, up: 1, real: 1 } : sky ? skyLight(sunVector(env.sun.elev, env.sun.az), here.sun ? bent : ARC) : skyLight(light); const e = world.expo(sun.tau), night = sky && state.lamps ? env.tod.night : 0, tint = state.sky && env ? env.tod.tint : [1, 1, 1], g = golden(sun.real, !sky || env.sun.elev > 0);
      const [dull, dullM] = [0, 1].map(k => (sky ? overcast(env.weather.sunDim, world.dull(k, sun.tau)) : 1)), veil = sky ? 1 - shadowOf(env.weather.sunDim) : 0; // veil：影子淡掉幾成；1＝沒有直射影子，改看那塊地方開不開闊
      // 房屋：照離線量好的曝光（msun、msky）。地面：總量差不多，直射拉高、天光壓低又偏藍（punch），落地影才清楚、像原版
      // rest：底光裡摻幾份太陽色；陰雨雪天太陽被雲擋住，少摻一點（WORLD.gray），不然整片地偏褐（普隆德拉實測比原版暖 7～10%）
      const rest = WORLD.warm + (WORLD.gray - WORLD.warm) * (sky ? veil * (1 - env.tod.night) : 0), P = punch(sun.real, w.indoor ? 0 : sky ? (1 - veil) * (1 - env.tod.night) : 1, rest), top = [0, 1, 2].map(i => BAKE_LIGHT.sky[i] * (sky ? env.tod.sky[i] : 1)), low = [0, 1, 2].map(i => BAKE_LIGHT.sun[i] * (sky ? env.tod.sun[i] : 1));
      const soft = (warm, k) => (w.indoor ? [1, 1, 1] : ambient(top, low, warm)).map((c, i) => c * k * g.sky[i] * e.sky * dull * (1 + 0.25 * night)), msun = low.map((c, i) => c * SUN_TRIM[i] * g.sun[i] * e.sun * (1 - 0.2 * night) * comp * sun.power * (sky ? env.weather.sunDim : 1)), K = [0.2126, 0.7152, 0.0722];
      now = { tau: sun.tau, sun: msun.map((c, i) => c * P.sun[i]), sky: soft(P.warm, P.sky), msun: msun.map(c => c * P.wall), msky: soft(rest, 1), bounce: msun.map(c => c * P.sky * w.bounce * w.bounceScale), dull, mk: w.modelSky * dullM / dull,
        lamp: tint.map(c => gain * night * w.lamp / c), glow: tint.map(c => w.glow * (1 - 0.5 * night) / Math.sqrt(c)), glowM: tint.map(c => w.glow * (sky ? 0.5 : 1) / Math.sqrt(c)), dir: [...sun.dir, wrapOf(sun.up)], curve: world.curve(sun.tau), veil, slot: slotOf(w, sun.tau), fill: 0, even: [0, 0] };
      if (!here.on && sky) trueTone(now, bake.entry?.file ? top.map((c, i) => c + low[i]) : [1, 1, 1], TONE.pull * (1 - veil) * (1 - env.tod.night), env.sun.elev > 0 ? (SANDY.has(env.climate) ? TONE.sand : TONE.dusk) * (1 - smooth(sun.real / 0.5)) : 0);
      if (here.on && sky) now = lookLight(now, here, { elev: env.sun.elev, night: env.tod.night, clear: 1 - veil, even, flat: facing(sun.up, wrapOf(sun.up)) });
      if (veil > 0.99) sun.power = 0; // 沒有直射影子：影子圖不用畫（shade 看 power）
      Object.assign(now, { ks: lum(now.sky), kb: now.bounce.map((c, i) => c * K[i]), kg: now.glow.map((c, i) => c * K[i]), kd: lum(now.sun) * facing(sun.up, wrapOf(sun.up)) }); return { sun: now.sun, sky: now.sky, sunLum: 1, skyLum: 1 }; // 主檔自己送給地面、影子（slow）；sunLum、skyLum＝1：角色的亮度 at() 已經乘好
    },
    // 每格：混光、影子圖、算進地面輪流看要不要做（大多什麼都不做）。影子圖用原廠自己的地面、模型繪製（MapRenderer.js:333、:370）換太陽視角畫深度，看不到的塊由 odin-map-chunks.mjs 挑掉；遮蔽淡化暫時關掉（不然主角旁的樹會在影子圖上破洞，也不會多問一次遮蔽查詢）
    shade(view, proj, normalMat, fog, mapLight) {
      mat = normalMat; air = fog; legacy = mapLight; if (here.stone && stone.tex !== stone.ready(Ground.g8lAtlas)) stamp++; if (rough !== (rough = stoneK())) stamp++; world.compose(now); const far = world.shadow, near = world.close; let fresh = false;
      for (let i = 0; i < 3; i++) { const c = Math.min(1, Math.max(0, mapLight.env[i])); if (c !== tone[i]) { tone[i] = c; fresh = true; } } // 比數值：原廠的入夜特效會原地改這個陣列（ScreenEffectManager.js:266）
      world.shade(sun, view, proj, floorY(), cast); world.resolve(now, rect); world.bind(); if (world.shadow === far && world.close === near && world.window === winSeen && !fresh) return; winSeen = world.window; stamp++; const prev = glState.program; // 重畫了：這一格就要用新的矩陣
      for (const [k, send] of [['ground', toGround], ['models', toModels], ['anim', toModels]]) for (const p of [programs[k], programs[k]?.g8lPlain]) if (p) { gl.useProgram(p); send(p); } gl.useProgram(prev); // g8lPlain：不會丟點的那一份（odin-map-chunks.mjs plainOf）
    },
    // 角色明暗用（主檔 bakeAt）：腳下這一格這一刻的 [直射, 底光, 1]，都是地面同一條算式的亮度，角色才會和腳下一樣亮；夜燈由主檔另外照角色算
    at(x, z) {
      if (!now) return [0, 1, 1]; const D = world.pack.cpu, n = WORLD.cpu, u = Math.min(0.9999, Math.max(0, (x - rect[0]) / rect[2])), v = Math.min(0.9999, Math.max(0, (z - rect[1]) / rect[3])), k = (Math.floor(v * n) * n + Math.floor(u * n)) * 4, step = n * n * 4;
      const s = visAt([D[k] / 255, D[k + 1] / 255, D[k + 2] / 255, D[k + step] / 255], sun.tau); return [now.kd * (s + (smooth((D[k + step * 2] / 255 - 0.3) / 0.5) - s) * now.veil), softAt(D, u, v, now), 1];
    },
    // 角色染色（odin-gfx-actor.mjs actorTone 的 air）：這裡的底光是天空色加 warm 份太陽色（ambient），陰影裡的角色照同一個顏色；原本「陰影偏冷、偏綠」只留四成，不然傍晚站在影子裡會發灰
    tone(air) { air.sunW += WORLD.warm * air.skyW; air.shade *= 0.4; },
    diagnostics: () => (world.pack ? { world: true, town: here.on, tau: sun?.tau, ...world.stats } : { worldError: error }),
  };
}
