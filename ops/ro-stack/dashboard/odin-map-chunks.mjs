// G8L-211 FPS-8 地圖切塊（使用者 12/23：「每一格的工作量砍一半以上，品質要維持」）：地面、房子樹木、會動的模型、水面只送鏡頭裡看得到的，畫面逐點相同。
// 原廠對照：原版客戶端的地圖檔尾就是一棵四元樹（RSW 2.1，1365 個節點各一個外框，最細 32×32 片），每格照鏡頭從上往下挑；roBrowser 讀檔時跳過它
//   （Loaders/World.js「skip quadtree (not used)」），整張地圖每格全送（Renderer/Map/Ground.js:136、Models.js:136-157、AnimatedModels.js drawModels、Water.js:165）。
//   這裡照原版的做法：切塊、每塊一個外框、照鏡頭挑。和原版不同的兩點：外框自己從頂點算（檔裡的有些偏小，prt_fild08 有三角形高出 8.2 格，照用會缺角；
//   樹會隨風擺是我們加的，原版外框沒留）；挑出來的編號接成一份再畫（手機一筆繪圖指令比多送幾個點貴，散成幾百筆反而慢）。
// 三角形的先後完全照原本：半透明的葉子邊、疊在一起的面，誰先誰後會影響顏色，所以只略過、不重排。頂點也不重排：gl_VertexID 一直是「合併後第幾個點」（樹葉擺動、窗戶發光的表照它查）。
//
// 介面（全專案的「切塊與看不看得到」只有這一套，別的東西要挑地圖也用它）：
//   切好的表 cut＝{ rel, runs, box, ends }：第 i 段＝runs[i * 2]～runs[i * 2 + 2] 這些角（起訖），編號＝rel[角] ＋ runs[i * 2 + 1]；box[i * 6]～[i * 6 + 5]＝這一段的範圍 [最小 x, y, z, 最大 x, y, z]（世界座標，y 往下為正，
//     樹擺到最遠、浪最高最低都在裡面）；ends[b]＝第 b 張貼圖到第幾段為止。背景執行緒切好放在 MAP_GROUND、MAP_MODELS 那包的 chunks（水面 waterChunks）。
//   const c = createChunks(cut)；const s = c.pick(gl, view, proj)＝這個鏡頭看得到的：s.ids＝第幾段（由小到大）、s.buffer＝接好的 32 位元編號、s.batches＝[[第幾張貼圖, 從第幾個編號起, 幾個], …]。
//     c.draw(gl, s, texture) 照著畫（頂點屬性、著色器自己先綁好）；c.free(gl) 離圖時還。c.rank([每張貼圖 1＝完全沒洞]) 之後，pick 最後一個參數 true＝沒洞的排前面：draw 最後一個參數 1＝只畫沒洞的、2＝只畫其他的（中間可以插別的東西）；不給就照原本的先後。view、proj 用畫的那兩個矩陣；正交投影（太陽看下來）也可以，用自己單獨一份、不放寬。
//   seesBall(view, proj)＝(x, y, z, 半徑) → 這顆球碰不碰得到畫面（夜燈用）。
//   地面的那一份在 Ground.g8lMesh＝{ chunks, vertices, stride }（頂點緩衝、每點幾個位元組；位置 3 個 float 在 0、法線在 12），沒有切塊資料是 null。
import { freshMesh } from './odin-fresh-mesh.mjs';
import { SUNK_STRIDE, sunkBoxes, sunken } from './odin-fresh-sunk.mjs';
import { codeSmall, codeTexture } from './odin-map-stacks.mjs';

export const CHUNK = Object.freeze({
  model: 32, ground: 16, // 一塊幾格見方
  tight: [1.05, 0.5, 0], loose: [1.1, 2, 0.08], exact: [1, 0, 0], // 挑的時候比鏡頭放寬：幾倍、多幾格、多轉多少（0.08＝左右上下各 4.5 度），鏡頭還在這個範圍裡就不用重挑。平常貼緊；才剛挑過又要挑（鏡頭在動）就放寬、少挑幾次，停下來再換回貼緊的
  eyes: 6, // 同時記得幾個鏡頭：主畫面每格畫，小窗也每格畫，漫畫的小格（最多四個，odin-hunt-comic.mjs）輪流畫；多一份給正在換的那個
  near: 0.71, // 遮擋詢問：離「眼睛到主角」那條線幾格以內的才算（著色器只認 0.7 格，Renderer/Map/OccluderFade.js QUERY_RADIUS；多 0.01 是座標的四捨五入）
  wind: 1.5, // 樹擺動的餘量照多大的風算（現在最大：暴風 1 × 陣風 1.23，odin-gfx-sky.mjs）
});

// ---- 背景執行緒：載圖時切一次（gen-odin-rbl-bundle.mjs 接在 Worker 入口）
// pos：逐角的頂點，每角 stride 個數、前三個是世界座標；index：每個角用第幾個點（null＝沒有編號，就是第幾個角）；ends：每張貼圖到第幾個角為止；face：幾個角一面；size：一塊幾格。
// 照原本的順序走，連續落在同一塊的面併成一段。回傳：rel＝編號減掉那一段的底數（16 位元，比整份 32 位元編號小一半）、runs＝每段 [第一個角, 底數]（最後多一筆收尾）、box＝每段外框、ends＝每張貼圖到第幾段。
export function cutMap(pos, stride, index, ends, face, size) {
  const runs = [], box = [], last = [];
  let v = 0, big = false; // big：同一面的三個編號就差超過 16 位元（合併時用到很前面的點），那張圖整份用 32 位元
  for (const end of ends) {
    for (let key = NaN, lo = 0, hi = 0, o = 0; v < end; v += face) {
      const a = v * stride, c = a + 2 * stride, k = Math.floor((pos[a] + pos[c]) / 2 / size) + 4096 * Math.floor((pos[a + 2] + pos[c + 2]) / 2 / size);
      let l = index ? Infinity : 0, h = 0;
      if (index) for (let j = v; j < v + face; j++) { l = Math.min(l, index[j]); h = Math.max(h, index[j]); }
      big ||= h - l > 65535;
      if (k !== key || Math.max(hi, h) - Math.min(lo, l) > 65535) { key = k; lo = l; hi = h; o = box.length; runs.push(v, 0); box.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity); }
      runs[runs.length - 1] = lo = Math.min(lo, l); hi = Math.max(hi, h);
      for (let j = 0; j < face; j++) for (let i = 0; i < 3; i++) { const q = pos[a + j * stride + i]; if (q < box[o + i]) box[o + i] = q; if (q > box[o + 3 + i]) box[o + 3 + i] = q; }
    }
    last.push(runs.length / 2);
  }
  runs.push(v, 0); const rel = index && new (big ? Uint32Array : Uint16Array)(index.length);
  if (rel) for (let r = 0; r + 2 < runs.length; r += 2) for (let j = runs[r]; j < runs[r + 2]; j++) rel[j] = index[j] - runs[r + 1];
  return { rel, runs: Uint32Array.from(runs), box: Float32Array.from(box), ends: Uint32Array.from(last) };
}
// 地面的每一段是不是整段不透明（俯視也能不混色，見 groundPass）：格色取樣會摸到自己和右邊、下面那一格（Loaders/Ground.js:483-544），多看一圈，透明度都要是 255；牆沒有格色（座標 0, 0），一定不透明
export function clearRuns({ mesh, tileColor, width, height }, runs) {
  const solid = (x, y) => tileColor[(Math.min(width - 1, Math.max(0, x)) + Math.min(height - 1, Math.max(0, y)) * width) * 4 + 3] === 255;
  return Uint8Array.from({ length: runs.length / 2 - 1 }, (_, r) => {
    for (let v = runs[r * 2]; v < runs[r * 2 + 2]; v += 6) {
      let u = Infinity, w = Infinity; for (let k = v * 12; k < v * 12 + 72; k += 12) { u = Math.min(u, mesh[k + 10]); w = Math.min(w, mesh[k + 11]); }
      if (u + w > 0) for (let x = Math.round(u * width - 0.5), y = Math.round(w * height - 0.5), k = 0; k < 16; k++) if (!solid(x - 1 + k % 4, y - 1 + (k >> 2))) return 0;
    }
    return 1;
  });
}
// 樹最多擺多遠（格）：h＝離地幾格。同 odin-gfx-glsl.mjs MODEL_VS g211Sway 的 bend × sway 上限
export const swayMost = h => ((h * h) / (h + 6)) * 0.05 * CHUNK.wind * (0.55 + 0.45 + 0.18);
// 地面最低處（每 8 格一塊，y 往下為正）：頂點離地多高＝這個減掉頂點的 y，只會高估
export function lowestGround({ cells, width, height }) {
  const w = Math.ceil(width / 8), low = new Float32Array(w * Math.ceil(height / 8)).fill(-Infinity);
  for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) { const at = (x + z * width) * 5, k = (z >> 3) * w + (x >> 3); for (let i = 0; i < 4; i++) if (cells[at + i] > low[k]) low[k] = cells[at + i]; }
  return { low, w, h: low.length / w };
}
// 外框往四邊推開「這一段最多擺多遠」。會不會擺要等場景清單（主執行緒才有），這裡一律當會擺
export function swayBoxes(box, ground) {
  const cell = (q, n) => Math.min(n - 1, Math.max(0, Math.floor(q / 8)));
  for (let o = 0; o < box.length; o += 6) {
    let low = ground ? -Infinity : Infinity;
    if (ground) for (let z = cell(box[o + 2], ground.h); z <= cell(box[o + 5], ground.h); z++) for (let x = cell(box[o], ground.w); x <= cell(box[o + 3], ground.w); x++) low = Math.max(low, ground.low[z * ground.w + x]);
    const m = swayMost(Math.min(63.75, Math.max(0, low - box[o + 1] + 0.125))); // 擺動表存離地高度 × 4、最多 255（odin-gfx.mjs vertexTable），四捨五入最多多 0.125
    box[o] -= m; box[o + 2] -= m; box[o + 3] += m; box[o + 5] += m;
  }
  return box;
}

// 海面開著（odin-sea.mjs）時，每一段裡的面照用途排好（同一類的先後照舊），回傳每一段前三類各到第幾個角：
//   0 一般；1 岸邊：水線經過的那一片與牆（碼頭），有沙灘的圖再加離水四片以內的沙地（照樣畫，上面再疊水底的顏色、濕沙、牆上的濕痕）；2 整片都在水下、還看得到一點的海底（換便宜的一支畫）；3 看不到的：深到海水完全不透明、隔壁八片也都是（不送）
// sea＝{ level 水面高度（往上為正）, depthK 深度倍率, surf 有沙灘 }。一片 2 格；y 往下為正 → 水深＝y＋level。牆夾在兩片中間：兩邊都看不到才不送。看不到的那一類和離線量的（tools/shore.py deep）逐片比對過
export const SEA_SEE = 4.9, SEA_CLEAR = 0.05; // 看不到底：乘上 depthK 之後幾格深（海面著色器的 uDeep.w 用同一個數）；水線經過的那一片：最淺的角不到幾格深（整片都在水下的走便宜海底）
export function sortSea({ mesh, width, height }, cut, { level, depthK, surf, hide }) {
  const { rel, runs } = cut, n = runs[runs.length - 2] / 6, at = new Int32Array(n * 2), pier = new Float32Array(hide ? 0 : n * 4), hi = new Float32Array(width * height).fill(Infinity), lo = hi.slice(), kind = new Uint8Array(width * height); // hi、lo：這一片最淺、最深在水下幾格（水上是負的）；沒有頂面的當成很深
  for (let i = 0; i < n; i++) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let a = i * 72; a < i * 72 + 72; a += 12) { x0 = Math.min(x0, mesh[a]); x1 = Math.max(x1, mesh[a]); y0 = Math.min(y0, mesh[a + 1]); y1 = Math.max(y1, mesh[a + 1]); z0 = Math.min(z0, mesh[a + 2]); z1 = Math.max(z1, mesh[a + 2]); }
    const a = Math.floor((x0 + 0.01) / 2), b = Math.floor((x1 - 0.01) / 2), c = Math.floor((z0 + 0.01) / 2), d = Math.floor((z1 - 0.01) / 2), p = Math.min(a, b) + Math.min(c, d) * width, q = Math.max(a, b) + Math.max(c, d) * width; at[i * 2] = p; at[i * 2 + 1] = q; // 牆：兩邊各是哪一片
    if (p === q) { hi[p] = y0 + level; lo[p] = y1 + level; } else if (!hide && y0 + level < 0 && y1 + level > 0) pier.set([(x0 + x1) / 2, (z0 + z1) / 2, Number(q === p + 1), Number(q !== p + 1)], i * 4);
  }
  const around = (k, r, is) => { const x = k % width, z = (k - x) / width; for (let j = Math.max(0, z - r); j <= Math.min(height - 1, z + r); j++) for (let i = Math.max(0, x - r); i <= Math.min(width - 1, x + r); i++) if (is(i + j * width)) return true; return false; };
  const wet = k => lo[k] > 0, seen = k => wet(k) && hi[k] * depthK < SEA_SEE;
  for (let k = 0; k < kind.length; k++) kind[k] = !wet(k) ? Number(Boolean(surf) && lo[k] > -3.5 && around(k, 4, wet)) : hi[k] < SEA_CLEAR ? 1 : around(k, 1, seen) ? 2 : 3;
  if (hide) for (let k = 0; k < kind.length; k++) kind[k] = hide[k] ? 3 : 0; // 河湖池：水底自己畫的、看不到的都不送（odin-fresh-mesh.mjs freshMesh）；牆照舊
  const stands = i => pier[i * 4 + 2] + pier[i * 4 + 3] > 0, walls = []; for (let i = 0; i < n; i++) if (stands(i)) { const [x, z, nx, nz] = pier.subarray(i * 4, i * 4 + 4), s = lo[at[i * 2 + 1]] > lo[at[i * 2]] ? 1 : -1; walls.push(x, z, nx * s, nz * s); }
  const ties = new Map(), end = (o, e) => [walls[o] + Math.abs(walls[o + 3]) * e, walls[o + 1] + Math.abs(walls[o + 2]) * e].join(), tips = o => [-1, 1].map(e => { const [a, b] = ties.get(end(o, e)); return Math.sign(Math.abs(walls[o + 3]) * a + Math.abs(walls[o + 2]) * b); }); // 兩端：同一個角上的牆朝哪
  for (let o = 0; o < walls.length; o += 4) for (const e of [-1, 1]) { const k = end(o, e), t = ties.get(k) ?? [0, 0]; t[0] += walls[o + 2]; t[1] += walls[o + 3]; ties.set(k, t); }
  cut.piers = new Float32Array(walls.length); for (let o = 0; o < walls.length; o += 4) { const [a, b] = tips(o); cut.piers.set([walls[o], walls[o + 1], walls[o + 2] > 0 ? 0 : walls[o + 2] < 0 ? 1 : walls[o + 3] > 0 ? 2 : 3, a + 1 + (b + 1) * 3], o); } // 站在水裡的牆：一片一點 [x, z, 朝水的方向 0 東 1 西 2 北 3 南, 兩端往旁邊偏（轉角）]，浪拍上來的水簾立在這裡（odin-sea.mjs slap）
  const ends = new Uint32Array((runs.length / 2 - 1) * 3);
  for (let r = 0; r * 3 < ends.length; r++) {
    const from = runs[r * 2], old = rel.slice(from, runs[r * 2 + 2]), sorted = [[], [], [], []]; let to = from;
    for (let j = 0; j < old.length; j += 6) { const p = kind[at[(from + j) / 3]], q = kind[at[(from + j) / 3 + 1]]; sorted[p === 1 || q === 1 || stands((from + j) / 6) ? 1 : p === 0 || q === 0 || (hide && at[(from + j) / 3] !== at[(from + j) / 3 + 1]) ? 0 : Math.min(p, q)].push(j); }
    for (let c = 0; c < 4; c++) { for (const j of sorted[c]) { rel.set(old.subarray(j, j + 6), to); to += 6; } if (c < 3) ends[r * 3 + c] = to; }
  }
  return ends;
}
const ROCK = 6.2; // 船搖到最遠多幾格（odin-sea-swell.mjs BOAT：升降、左右、前後，算到桅頂）
const rockBoxes = ({ infos, chunks: { box, ends } }, is) => infos.forEach((o, b) => { if (is.test(o.filename)) for (let q = (b ? ends[b - 1] : 0) * 6; q < ends[b] * 6; q++) box[q] += q % 6 < 3 ? -ROCK : ROCK; });

// 沒洞的房子先畫（MAP.first）時照原本先後的貼圖：和另一張疊在同一平面上（差不到 0.002 格）。深度一樣時後畫的贏，先後一換，贏的那張就不同。
// 名單是離線把全部地圖組出來找的（scripts/odin-map-ties.mjs，2026-12-24 掃 1,076 張：197 張圖有，共 117 張貼圖），換了客戶端檔要重掃。別的圖用到同一張貼圖也跟著照舊：不會畫錯，只是少省一點。
export const TIED = new Set('a_railing_02.bmp|abyss_j_05.bmp|alde-inirn01.bmp|alde_we_01.bmp|box2-side.bmp|busi_soja.bmp|c-gibon(side).bmp|ch_b01.bmp|ch_bd01.bmp|cmd_w03.bmp|com_tra3 copy.bmp|cursed_gate04.bmp|des_min210.bmp|dic_a02.bmp|dic_a03.bmp|dic_dgri01.bmp|dic_o02.bmp|gevent_z_07.bmp|glst-cstle7_1.bmp|heroage_y_17.bmp|hyper_s_18.bmp|ia_j_01.bmp|ildesk-side1.bmp|ilus_j_110.bmp|ilus_j_48.bmp|ilus_j_70.bmp|ilus_s_102.bmp|ilus_s_117.bmp|ilus_s_121.bmp|ilus_s_14.bmp|ilus_s_34.bmp|ilus_s_56.bmp|ilus_s_61.bmp|ilus_s_66.bmp|ilus_y_15.bmp|ilus_y_21.bmp|ilus_y_23.bmp|ilus_y_24.bmp|ind_house07.bmp|invasion_s_03.bmp|j_bo2.bmp|j_yatai02.bmp|job4for_j_05.bmp|jt_campob3.bmp|kung_ca_01.bmp|lion ring.bmp|lt_o004.bmp|ma_house016.bmp|ma_house08.bmp|mal_07.bmp|mal_08.bmp|mdesk3.bmp|mo-castle-st1.bmp|mo-fie02.bmp|mo-sang.bmp|mo-tree-block.bmp|ni_mar06.bmp|odin_j_04.bmp|odin_j_05.bmp|one-side1.bmp|pe_kingch_05.bmp|prihouse12.bmp|pron-ctwr4.bmp|pron_kan2_01 copy.bmp|prt_h_13.bmp|prt_h_14.bmp|prt_j_17.bmp|prt_k_11.bmp|prt_k_12.bmp|prt_k_24.bmp|prt_s_16.bmp|prt_s_21.bmp|rachel_arch.bmp|rc_st003.bmp|ridge_j_15.bmp|ridge_s_05.bmp|ridge_s_06.bmp|ridge_s_15.bmp|ridge_s_26.bmp|sage_ta003.bmp|sage_ta005.bmp|st_fieldso02_a.bmp|st_infactory04.bmp|st_ino016.bmp|st_ydoor1 copy.bmp|stone-down.bmp|table-up.bmp|tanaweapon_4nd_02.bmp|te_boway.bmp|te_juwall.bmp|te_juwall02.bmp|tera_s_03.bmp|tera_s_16.bmp|tera_s_19.bmp|tn_ino007.bmp|tor_ob002.bmp|tor_ob003.bmp|tr-side1.bmp|tr3-side1.bmp|uno_centr04.bmp|uno_cup.bmp|uno_table.bmp|ver_h_06.bmp|ver_h_13.bmp|ver_h_14.bmp|ver_h_27.bmp|ver_h_36.bmp|ver_j_03.bmp|ver_j_08.bmp|ver_j_19.bmp|ver_k_38.bmp|ver_k_41.bmp|whi_dunf4 copy.bmp|winebarrel.bmp|xmas_box02.bmp|xmas_bread.bmp|xmas_bread0.bmp'.split('|'));
// 小東西（佔地 3 格以內、不超過 7.5 格高：繫船柱、木箱、燈柱）擋到主角時整個一起淡（中控 12/29：繫船柱的柱身變透明、蓋子還是實的，浮在空中）。原廠與「腳下的面不淡」都是一點一點判斷，朝上的蓋子和直的柱身答案不同，
// 所以每個點多帶「自己這個東西的頂端中心在哪」，頂點著色器替整個東西算一個答案（odin-map-stacks.mjs WHOLE_VS）。
export const SMALL = Object.freeze({ wide: 3, tall: 7.5 });
let small = []; // 這張圖的小東西：[從第幾個角, 到第幾個角, 頂端中心 x, y（往下為正）, z]
export function smallThings(Model, MapLoader) { // 接在 Worker 入口
  const { compile } = Model.prototype, { mergeMeshes } = MapLoader.prototype;
  Model.prototype.compile = function compileSmall() { // 一次出全部實例：第 k 份網格屬於第 k % 實例數 個
    const out = compile.call(this), n = this.instances.length;
    for (let j = 0; j < n; j++) {
      const own = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let k = j; k < out.meshes.length; k += n) own.push(...Object.values(out.meshes[k]));
      for (const m of own) for (let v = 0; v < m.length; v += 9) for (let i = 0; i < 3; i++) { if (m[v + i] < lo[i]) lo[i] = m[v + i]; if (m[v + i] > hi[i]) hi[i] = m[v + i]; }
      if (hi[0] - lo[0] <= SMALL.wide && hi[2] - lo[2] <= SMALL.wide && hi[1] - lo[1] <= SMALL.tall) for (const m of own) m.g8lTop = [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2, Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 2];
    }
    return out;
  };
  MapLoader.prototype.mergeMeshes = function mergeSmall(objects, size) { // 原廠在裡面照貼圖排好先後、接成一份；貼圖載完才送出去
    const got = mergeMeshes.call(this, objects, size); let v = 0; small = [];
    for (const { mesh } of objects) { const end = v + mesh.length / 9; if (mesh.g8lTop) small.push([v, end, ...mesh.g8lTop]); v = end; } return got;
  };
}
// Worker 送出地圖資料的那一刻切（odin-rbl-worker-loads.mjs transferOwned）；切好就不用再送整份編號。送的順序：高度表 → 世界（水的浪高）→ 地面 → 模型（Loaders/MapLoader.js）
let low = null, wave = 0, legs = null; // legs：正在載的這張圖有河湖池 → 模型到了要從裡面找泡在水裡的
export function cutPosted(msg, sea = null) { // sea：這張圖開著海面（{ level, depthK, surf, boat 船的貼圖名 }；河湖池多一個 fresh，見 odin-fresh.mjs freshMaps），沒有＝null
  const d = msg?.data;
  if (msg?.type === 'MAP_MODELS' && legs) { const got = legs(d); if (got) { d.sunk = { ...got, chunks: cutMap(got.data, SUNK_STRIDE / 4, null, [got.count], 3, CHUNK.ground) }; sunkBoxes(d.sunk.chunks.box); } legs = null; } // 河湖池：泡在水裡的橋墩、樹幹、岸壁
  if (msg?.type === 'MAP_ALTITUDE') low = lowestGround(d);
  else if (msg?.type === 'MAP_WORLD') wave = Math.abs(d.water?.waveHeight || 0);
  else if (msg?.type === 'MAP_GROUND') {
    const still = sea?.fresh && d.waterVertCount ? freshMesh(d, sea.fresh) : null, hide = still?.hide; legs = still && sunken(still.pool, d.mesh); if (still) delete still.hide; if (still) delete still.pool; // 河湖池：水面與水底的頂點
    if (d.index?.length) { d.chunks = cutMap(d.mesh, 12, d.index, [d.index.length], 6, CHUNK.ground); if (d.tileColor) d.chunks.clear = clearRuns(d, d.chunks.runs); if (sea) d.chunks.sea = sortSea(d, d.chunks, sea.fresh ? { ...sea, level: still?.level ?? -1e4, hide } : sea); d.index = null; }
    if (d.waterVertCount) { d.waterChunks = cutMap(d.waterMesh, 5, null, [d.waterVertCount], 6, CHUNK.ground); const { box } = d.waterChunks; for (let o = 0; o < box.length; o += 6) { box[o + 1] -= wave; box[o + 4] += wave; box[o + 4] += still?.deepest ?? 0; } if (still) Object.assign(d.waterChunks, still); } // 浪：Water.vs 上下最多一個浪高；河湖池的水底用同一份切塊
  } else if (msg?.type === 'MAP_MODELS' && d.index?.length) { d.chunks = cutMap(d.buffer, 9, d.index, d.infos.map(i => i.vertOffset + i.vertCount), 3, CHUNK.model); swayBoxes(d.chunks.box, low); if (sea?.boat) rockBoxes(d, sea.boat); codeTexture(d.vertices, d.infos); if (d.infos.length < 1024) codeSmall(d.vertices, d.index, small); small = []; for (const i of d.infos) if (TIED.has(String(i.filename).split('\\').pop().toLowerCase())) i.thin = true; d.index = null; }
}

// ---- 會動的模型（風車、旗子、會搖的樹）：Map/AnimatedModels.js 一張貼圖一筆，那種模型的每一個實例每格全送。這裡一節（node）一個實例算一段，
// 外框＝那一節在整段動畫裡到得了的地方（一顆球 [x, y, z, 半徑]）。照 updateModelBuffer 的順序往外套：縮放 → 轉 → 移 → 上一節的 → 擺正（_boxMat）→ 實例。
const cover = balls => { // 包住每一顆的一顆：關鍵格之間是直線內插，不會跑出去
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; let r = 0;
  for (const b of balls) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b[k]); hi[k] = Math.max(hi[k], b[k]); }
  const c = lo.map((v, k) => (v + hi[k]) / 2); for (const b of balls) r = Math.max(r, Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]) + b[3]);
  return [...c, r];
};
const moved = (m, [x, y, z, r]) => [0, 1, 2].map(k => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]).concat(r * Math.max(...[0, 4, 8].map(k => Math.hypot(m[k], m[k + 1], m[k + 2])))); // 矩陣都是轉＋縮放＋移：最長那一軸就是放大倍數
function swing(node, ball) {
  const [x, y, z, r] = cover((node.scaleKeyFrames.length ? node.scaleKeyFrames.map(k => k._vec) : [node.scale]).map(s => [ball[0] * s[0], ball[1] * s[1], ball[2] * s[2], ball[3] * Math.max(...Array.from(s, Math.abs))]));
  const turned = node.rotKeyframes.length || node.rotangle ? [0, 0, 0, Math.hypot(x, y, z) + r] : [x, y, z, r]; // 有轉的（不管轉幾度）：繞軸心一整圈都算
  return cover((node.posKeyframes.length ? node.posKeyframes.map(k => k._vec) : [node.pos]).map(p => [turned[0] + p[0], turned[1] + p[1], turned[2] + p[2], turned[3]]));
}
// model：AnimatedModels.add 建好的那一個（nodes、instances、_nodeMap、_boxMat）；groups：每張貼圖的寫入順序 { writePlan: [{ nodeIndex, instanceIndex, faceCount, targetOffset }] }（每點 10 個數）
export function cutAnimated(model, groups) {
  const reach = model.nodes.map(node => {
    const spots = node.vertices.map(v => moved(node._cachedSuffix, [v[0], v[1], v[2], 0])); let ball = cover(spots.length ? spots : [[0, 0, 0, 0]]);
    for (let n = node, k = 0; n && k <= model.nodes.length; k++) { ball = swing(n, ball); n = n.parentname && n.parentname !== n.name ? model._nodeMap[n.parentname] : null; }
    return moved(model._boxMat, ball);
  });
  const runs = [], box = [], ends = []; let v = 0;
  for (const { writePlan } of groups) {
    for (const p of writePlan) { const [x, y, z, r] = moved(model.instances[p.instanceIndex], reach[p.nodeIndex]); v = p.targetOffset / 10; runs.push(v, 0); box.push(x - r, y - r, z - r, x + r, y + r, z + r); v += p.faceCount * 3; }
    ends.push(runs.length / 2);
  }
  runs.push(v, 0);
  return { rel: null, runs: Uint32Array.from(runs), box: Float32Array.from(box), ends: Uint32Array.from(ends) };
}

// ---- 主執行緒：每格挑（gen-odin-rbl-bundle.mjs 接進 Renderer/Map/ 的 Ground.js、Models.js、AnimatedModels.js、Water.js）
let list = new Uint32Array(0), seen = new Uint32Array(0); // 共用的暫存：接好的編號、這次看得到的段。離圖就放掉
const eye = new Float64Array(3), corner = new Float64Array(12), side = new Float64Array(16); // 目前鏡頭：眼睛、四個角的方向、放寬後的四個面
// 鏡頭的眼睛與四個角的方向。view＝旋轉＋平移（Renderer/Camera.js:536-546）；proj＝透視，中心可以偏（小窗與漫畫分格，odin-hunt-director.mjs eyeProjection）
function look(m, p) {
  for (let i = 0; i < 3; i++) eye[i] = -(m[i * 4] * m[12] + m[i * 4 + 1] * m[13] + m[i * 4 + 2] * m[14]);
  for (let c = 0; c < 4; c++) { const x = ((c & 1 ? 1 : -1) + p[8]) / p[0], y = ((c & 2 ? 1 : -1) + p[9]) / p[5]; for (let i = 0; i < 3; i++) corner[c * 3 + i] = m[i * 4] * x + m[i * 4 + 1] * y - m[i * 4 + 2]; }
}
// 放寬後的左右下上四個面（裡面為正），透視、正交都適用。不看遠近：遠處一律算看得到，透視時眼睛後面的兩邊都會落在外面
function widen(m, p, [wide, slack, turn]) {
  for (let s = 0; s < 4; s++) {
    const axis = s >> 1, sign = s & 1 ? -1 : 1, k = wide + turn * p[axis * 5], [a, b, c, d] = [0, 4, 8, 12].map(i => k * p[i + 3] + sign * p[i + axis]);
    for (let i = 0; i < 4; i++) side[s * 4 + i] = a * m[i * 4] + b * m[i * 4 + 1] + c * m[i * 4 + 2] + (i === 3 ? d : 0);
    side[s * 4 + 3] += slack * Math.hypot(side[s * 4], side[s * 4 + 1], side[s * 4 + 2]);
  }
}
// 一顆球（夜燈、火把照得到的範圍）碰不碰得到這個鏡頭的畫面：同上面那四個側面，多留 0.1 格
export function seesBall(view, proj) {
  widen(view, proj, CHUNK.exact); const p = side.slice(), n = [0, 4, 8, 12].map(s => Math.hypot(p[s], p[s + 1], p[s + 2]));
  return (x, y, z, r) => n.every((k, i) => p[i * 4] * x + p[i * 4 + 1] * y + p[i * 4 + 2] * z + p[i * 4 + 3] + (r + 0.1) * k >= 0);
}
// FPS-9（12/23 手機實測「地面天空不混色」約省一成）：沉浸時地面輸出的透明度一定是 1（odin-gfx-glsl.mjs AIR_EDGE），混色只是白讀一次畫面，畫的時候關掉；一般俯視的地圖邊是半透明的，照原廠。
// 第二步：完全沒洞的房子先畫（Models.g8lSolids，gen-odin-rbl-bundle MODEL_SWAPS），被它擋住的地面、天空就不用算。地面改成「更近才畫」：和房子剛好同一個深度的地方還是房子贏，同原本地面先、房子後的 LEQUAL（Renderer.js:180）
export function groundOpaque(gl, draw, Models, args) {
  const first = Models?.g8lSolids?.(...args) === true; if (first) gl.depthFunc(gl.LESS);
  gl.disable(gl.BLEND); const r = draw(); gl.enable(gl.BLEND); if (first) gl.depthFunc(gl.LEQUAL); return r;
}
// 地圖的三刀，各自能開關（中控 12/24 新規矩：會影響畫圖順序的刀要能單獨開關、在手機上分開量；省力玻璃電腦上變快、手機反而慢 0.9～4.6 毫秒）：
//   first＝完全沒洞的房子先畫，再畫地面與天空；plain＝沒洞的房子、地面換成不會丟點的那一份著色器；top＝俯視時鏡頭裡的地面全都不透明，也照沉浸那一套畫（房子先畫、不會丟點在俯視要一起開才有）
// 三刀預設全開（使用者 12/25）。網址 ?map=old 全關、?map=new 全開、?map=first,plain 只開這幾刀，記在這支裝置上，之後不用再加（同 odin-glass.mjs leanChoice）；執行中也能直接改（gfx.map，不必重開頁），下一格就換過去
const KNIVES = ['first', 'plain', 'top'];
export function mapChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; const on = v => (v === 'new' ? KNIVES : (v ?? '').split(',').filter(k => KNIVES.includes(k)));
  try { q = new URLSearchParams(search).get('map'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || on(q).length) store.setItem('g8l-map', q); else q = store.getItem('g8l-map'); } catch { /* 存不了：只照網址 */ }
  return Object.fromEntries(KNIVES.map(k => [k, on(q ?? 'new').includes(k)]));
}
export const MAP = mapChoice();
// 一格的地面（odin-gfx.mjs 每格叫）。opaque：沉浸，或俯視但鏡頭裡的地面全都不透明（Ground.g8lClear；主要地圖九成以上的地方都是，只有地圖最外圈不是）→ 照上面那套；其他照原廠混色。
// 沒用到的那一套先在畫面外畫一次：手機的繪圖管線連「混不混色」、哪一份程式一起編，留到第一次抬頭、第一次走到地圖邊才編會頓一下（同 odin-sky.mjs warm）。視埠放在畫面外，一個點都不會動到。
// 地面的程式整個遊戲只編一次，兩套各暖一次就好（drawn）；先畫的房子要等模型貼圖都到了、鏡頭裡有模型（Models.g8lCold），每張圖一次
const drawn = new Set(), aside = (gl, paint) => { const view = gl.getParameter(gl.VIEWPORT); if (!view) return; /* 環境被收走時問不到 */ gl.viewport(-2, -2, 1, 1); paint(); gl.viewport(...view); };
export function groundPass(gl, opaque, draw, { Ground, Models }, args) {
  const first = MAP.first ? Models : null, r = opaque ? groundOpaque(gl, draw, first, args) : draw(), cold = !opaque && first?.g8lCold?.(...args); drawn.add(opaque);
  if (cold || !drawn.has(!opaque)) aside(gl, () => {
    if (cold) first.g8lSolids(...args, true); Ground.g8lUse?.(gl, !opaque && MAP.plain); if (!opaque) gl.disable(gl.BLEND); draw(); gl.enable(gl.BLEND); Ground.g8lUse?.(gl, false);
  });
  drawn.add(!opaque); return r;
}
// C8（12/24）：同一支程式另外編一份「不會丟點」的，畫沒洞的房子與地面用。iPhone 的顯示晶片會先挑出最前面的點才上色，但著色器裡只要有 discard 就不行
// （Apple WWDC20 10632「feedback fragments」：先畫不透明的、再畫會丟點的），一排排的房子每一層都算。貼圖完全沒洞、沒有要淡化、不在洞穴俯瞰的時候，那幾句 discard 本來就不會成立，拿掉畫面一樣。
export function opaqueOnly(fs) { // 有一句拿不掉就回 null：不做這一份，照舊
  const out = fs.replace(/if \((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*(?:\{\s*discard;\s*\}|discard;)/g, ''); return /\bdiscard\s*;/.test(out) ? null : out;
}
// main.g8lMake()：編那一份（WebGL.createShaderProgram 第四個參數 true，odin-gfx.mjs 接）。要用到（MAP.plain）才編，關著不多花載圖的時間。兩份共用同一個頂點排法（VAO），屬性位置排得不一樣就不用；編不出來也不用
export function plainOf(gl, main) {
  if (!MAP.plain || !main?.g8lMake) return null; if (main.g8lPlain !== undefined) return main.g8lPlain;
  main.g8lPlain = null; try { const p = main.g8lMake(); if (Object.entries(main.attribute).every(([name, at]) => p.attribute[name] === at)) { main.g8lTell?.(p); main.g8lPlain = p; } else gl.deleteProgram(p); } catch { /* 沒有這一份就照舊 */ }
  return main.g8lPlain;
}
// 有原廠雲的圖（朱諾、昆侖…；Renderer/Effects/Sky.js:55 同一個判斷）照原本的順序畫，沒洞的房子不先畫：雲疊在天空上、再被房子蓋掉
export function cloudsKeepOrder(Sky, Models, skies) {
  const { init } = Sky, { g8lSolids } = Models; let clouds = false;
  Sky.init = (gl, map) => { clouds = Boolean(skies[map]); return init(gl, map); }; Models.g8lSolids = (...a) => (!clouds || a[6] === true) && g8lSolids(...a); // a[6]：暖機那一次（groundPass，畫在畫面外），不擋，不然每格都以為還沒暖過
}
// 現在的鏡頭還整個在上次放寬的範圍裡嗎
function holds(w) {
  for (let s = 0; s < 16; s += 4) {
    const a = w[s], b = w[s + 1], c = w[s + 2];
    if (!(a * eye[0] + b * eye[1] + c * eye[2] + w[s + 3] >= 0)) return false;
    for (let k = 0; k < 12; k += 3) if (!(a * corner[k] + b * corner[k + 1] + c * corner[k + 2] >= 0)) return false;
  }
  return true;
}
const NONE = Object.freeze([0, 0]);
// cut＝切好的 { rel, runs, box, ends }；沒有就回 null，呼叫端照舊整張送
export function createChunks(cut) {
  if (!cut?.box?.length) return null;
  const { rel, runs, box, ends, clear, sea } = cut, count = box.length / 6; let sunk = false, last = null; // sea：每一段四類面的分界（sortSea）；sunk：海面整片接手了，深的海底不用照原樣畫；last：最近挑的那一份
  const edge = (r, k) => (k === 0 ? runs[r * 2] : k === 4 ? runs[r * 2 + 2] : sea[r * 3 + k - 1]); // 第 r 段的第 k 類從哪開始
  const slot = () => ({ buffer: null, side: new Float64Array(16).fill(NaN), used: -Infinity, made: 0, lens: NaN, loose: false, split: false, ids: null, batches: [], ahead: 0, clear: false, shore: NONE, bed: NONE }); // used、made：最近一次用、挑是第幾次；lens：哪個鏡片（投影的長寬與中心）；ids：挑中哪幾段；batches：[第幾張貼圖, 從第幾個編號起, 幾個]；split：沒洞的排前面，前 ahead 批就是；shore、bed：岸邊、便宜的海底 [從第幾個編號起, 幾個]
  let front = null; // 每張貼圖是不是完全沒洞（rank）
  const views = Array.from({ length: CHUNK.eyes }, slot), sight = slot(), sun = slot(); let clock = 0, made = -Infinity; // views：每個鏡頭一份（主畫面、小窗、漫畫的小格），用到才開緩衝；sight：遮擋詢問；sun：正交投影（畫影子圖）；made：最近一次重挑（哪個鏡頭都算）
  function fill(gl, s, n) { // 把挑中的 n 段照原本的順序接起來送上去；和上次挑中的一樣就不用再送
    let same = s.ids?.length === n; for (let i = 0; same && i < n; i++) same = s.ids[i] === seen[i];
    if (same) return;
    s.ids = seen.slice(0, n); s.batches.length = s.ahead = 0; s.shore = s.bed = NONE; s.clear = Boolean(clear) && s.ids.every(r => clear[r] === 1); // clear：這個鏡頭裡的地面全都不透明
    let total = 0, at = 0; const sorted = sea && s !== sun; // 從正上方畫小圖的（太陽的影子、水底的照片）整份都要
    for (let i = 0; i < n; i++) total += edge(seen[i], sorted && sunk ? 3 : 4) - runs[seen[i] * 2];
    if (!total) return;
    const step = total > 16384 ? 16384 : 2048, size = Math.ceil(total / step) * step; // 大小只用固定幾種：iPhone 的顯示層照「一樣大」回收舊的，每次都差一點就會一直堆（ANGLE mtl_buffer_manager）
    if (list.length < size) list = new Uint32Array(size);
    if (sorted) { // 地面一筆畫完（一般＋岸邊；海底也要照原樣畫的時候排在兩者中間），岸邊那一截再疊一次。海面還在淡進淡出：看得到一點的海底也算岸邊
      const put = (a, b) => { const from = at; for (let i = 0; i < n; i++) { const base = runs[seen[i] * 2 + 1]; for (let j = edge(seen[i], a), end = edge(seen[i], b); j < end; j++) list[at++] = base + rel[j]; } return [from, at - from]; };
      put(0, 1); if (!sunk) put(3, 4); s.shore = put(1, sunk ? 2 : 3); s.batches.push([0, 0, at]); if (sunk) s.bed = put(2, 3);
    } else for (const part of s.split ? [1, 0] : [0]) { // 沒洞的先、其他的後；各自照原本的順序
      let b = 0, open = null;
      for (let i = 0; i < n; i++) {
        const r = seen[i], base = runs[r * 2 + 1], end = runs[r * 2 + 2];
        if (r >= ends[b]) { while (r >= ends[b]) b++; open = null; }
        if (s.split && front[b] !== part) continue;
        if (!open) s.batches.push(open = [b, at, 0]);
        if (rel) for (let j = runs[r * 2]; j < end; j++) list[at++] = rel[j] + base; else for (let j = runs[r * 2]; j < end; j++) list[at++] = j;
        open[2] = at - open[1];
      }
      if (part) s.ahead = s.batches.length;
    }
    s.buffer ??= gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.buffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, list, gl.DYNAMIC_DRAW, 0, size); // 整塊重給，不用 bufferSubData：還在畫的那份不能動，後者會逼手機中途收尾重來
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  }
  // 放寬後的範圍碰得到哪幾段：放進 seen，回幾段
  function choose(view, proj, room) {
    widen(view, proj, room); if (seen.length < count) seen = new Uint32Array(count);
    const [a0, a1, a2, a3, b0, b1, b2, b3, c0, c1, c2, c3, d0, d1, d2, d3] = side, far = v => (v > 0 ? 3 : 0); // 每個面只看外框離它最裡面的那個角
    const ax = far(a0), ay = 1 + far(a1), az = 2 + far(a2), bx = far(b0), by = 1 + far(b1), bz = 2 + far(b2), cx = far(c0), cy = 1 + far(c1), cz = 2 + far(c2), dx = far(d0), dy = 1 + far(d1), dz = 2 + far(d2);
    let n = 0;
    for (let i = 0, o = 0; i < count; i++, o += 6) {
      if (a0 * box[o + ax] + a1 * box[o + ay] + a2 * box[o + az] + a3 < 0 || b0 * box[o + bx] + b1 * box[o + by] + b2 * box[o + bz] + b3 < 0) continue;
      if (c0 * box[o + cx] + c1 * box[o + cy] + c2 * box[o + cz] + c3 < 0 || d0 * box[o + dx] + d1 * box[o + dy] + d2 * box[o + dz] + d3 < 0) continue;
      seen[n++] = i;
    }
    return n;
  }
  return {
    piers: cut.piers ?? null,
    dry(on) { if (!sea || sunk === on) return; sunk = on; for (const s of [...views, sight]) { s.side.fill(NaN); s.ids = null; } }, // 海面整片接手了嗎：每個鏡頭下一次都重挑
    // 剛畫完的那個鏡頭（地面畫完馬上叫）：岸邊 'shore'、便宜的海底 'bed' 那一截；回傳幾個編號，draw false 只問有沒有
    sea(gl, part, draw = true) { const [from, n] = last?.[part] ?? NONE; if (n && draw) { gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, last.buffer); gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, from * 4); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null); } return n; },
    // 這個鏡頭看得到的：還在哪一份的範圍裡就沿用；都不在就重挑：先放回同一個鏡片那一份（同一個鏡頭在動；小窗、小格的長寬與位置都不同），再找沒人在用的（12 次內沒用到；漫畫一輪是 8 次），全都在用就換掉最久沒用的
    pick(gl, view, proj, ahead = false) {
      if (proj[15] === 1) { fill(gl, sun, choose(view, proj, CHUNK.exact)); return sun; } // 正交：每次照當下的範圍挑，不擠掉畫面用的那兩份
      const split = ahead && front !== null; look(view, proj); let s = views.find(v => v.split === split && holds(v.side));
      clock++;
      if (!s || (s.loose && clock - s.made > 90)) {
        const lens = proj[0] + proj[8]; s ??= views.find(v => v.lens === lens) ?? views.find(v => v.used < clock - 12) ?? views.reduce((a, b) => (b.used < a.used ? b : a)); s.lens = lens; if (s.split !== split) { s.split = split; s.ids = null; } s.loose = clock - made < 20; made = s.made = clock;
        fill(gl, s, choose(view, proj, s.loose ? CHUNK.loose : CHUNK.tight)); s.side.set(side);
      }
      last = s; s.used = clock; return s;
    },
    // 遮擋詢問：只有「眼睛到主角」那條線旁邊的點算數，其他的著色器一律丟掉（OccluderFade.glsl 模式 4），所以外框碰不到那條線的不用送；一段都沒碰到（batches 是空的）＝沒擋，連顯示卡都不用問（odin-occluder-ask.mjs）
    near(gl, view, focus) {
      const r = CHUNK.near, lo = [0, 0, 0], hi = [0, 0, 0], d = [0, 0, 0]; let n = 0;
      if (seen.length < count) seen = new Uint32Array(count);
      for (let i = 0; i < 3; i++) { eye[i] = -(view[i * 4] * view[12] + view[i * 4 + 1] * view[13] + view[i * 4 + 2] * view[14]); d[i] = focus[i] - eye[i]; lo[i] = Math.min(eye[i], focus[i]) - r; hi[i] = Math.max(eye[i], focus[i]) + r; }
      for (let i = 0, o = 0; i < count; i++, o += 6) {
        if (box[o] > hi[0] || box[o + 3] < lo[0] || box[o + 2] > hi[2] || box[o + 5] < lo[2] || box[o + 1] > hi[1] || box[o + 4] < lo[1]) continue;
        let a = 0, b = 1; // 線段在（放大 r 的）外框裡的那一截
        for (let k = 0; k < 3 && a <= b; k++) {
          const from = box[o + k] - r - eye[k], to = box[o + 3 + k] + r - eye[k];
          if (Math.abs(d[k]) < 1e-9) { if (from > 0 || to < 0) b = -1; continue; }
          a = Math.max(a, Math.min(from / d[k], to / d[k])); b = Math.min(b, Math.max(from / d[k], to / d[k]));
        }
        if (a <= b) seen[n++] = i;
      }
      fill(gl, sight, n); return sight;
    },
    // 照挑好的畫。texture(第幾張貼圖)：那一張的貼圖，還沒載好回 null＝先不畫（同原廠載入中的畫法）；地面、水面只有一批、貼圖外面綁好了，不給。
    // stacks：疊好的貼圖（odin-map-stacks.mjs），連著的幾批併成一筆
    draw(gl, s, texture, stacks, part = 0) {
      const i0 = part === 2 ? s.ahead : 0, i1 = part === 1 ? s.ahead : s.batches.length; if (i0 >= i1) return;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.buffer); if (stacks) gl.bindTexture(gl.TEXTURE_2D, stacks.map);
      let first = 0, more = 0; // 併到一半的那一筆：從第幾個編號起、幾個
      for (let i = i0; i < i1; i++) {
        const [b, from, n] = s.batches[i];
        if (stacks?.has(b)) { if (!more) first = from; more += n; continue; }
        if (more) { gl.drawElements(gl.TRIANGLES, more, gl.UNSIGNED_INT, first * 4); more = 0; }
        if (texture) { const t = texture(b); if (!t) continue; gl.bindTexture(gl.TEXTURE_2D, t); }
        gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, from * 4);
      }
      if (more) gl.drawElements(gl.TRIANGLES, more, gl.UNSIGNED_INT, first * 4);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    },
    rank(list) { front = list; }, // 貼圖都載好才知道哪幾張沒洞
    free(gl) { for (const s of [...views, sight, sun]) if (s.buffer) gl.deleteBuffer(s.buffer); list = new Uint32Array(0); seen = new Uint32Array(0); },
  };
}
