// G8L-211 R41 R2e A（中控 12/15 23:10）：Legacy 的 Worker 一次只做一張圖的載入。
// 冷快取 netlog（REPORT R2-2 (5)）：傳送到世界樹後，出發地普隆德拉的 195 張貼圖（7.85 MB）還在 +7～26 秒下載，和世界樹搶線路。
// 主執行緒的 MapRenderer.cancelLoad（本專案加的：眼睛允許載入中換圖）只丟掉回呼；Worker 的 LOAD_MAP（ThreadEventHandler.js:137）
// 每次 new MapLoader().load()，舊的那個照樣把排隊的檔抓完。原廠不會遇到：Legacy MapRenderer.setMap 載入中直接忽略（:151），原版客戶端載圖時不能傳送。
// 這裡：新的一次 load 開始時，關掉上一次的檔案佇列（MapLoader 自己的 MapFiles.close，載完或失敗時它本來就這樣收尾）：
// 還沒開始的檔不再抓，已在路上的照常收尾並放掉 blob URL；新的那次另有自己的佇列，同名檔重新抓（每次 load 都是新的 blob URL）。
// 舊那次的結果主執行緒本來就不收（MapRenderer loadEvent／loadStep 比對 request／loadId）。
// 打包時由 scripts/gen-odin-rbl-bundle.mjs 放在 Worker 入口最前面（不改 vendor 檔）；scripts/test-g211-worker-loads.mjs 用真的 MapLoader 測。
export function oneLoadAtATime(MapLoader) {
  let current = null;
  const load = MapLoader.prototype.load;
  MapLoader.prototype.load = function loadOnly(...args) {
    if (current && current !== this) current.requests?.close();
    current = this;
    return load.apply(this, args);
  };
}

// G8L-211 mem-budget B（12/17 使用者：壓記憶體）：Legacy 把非玩家的身體圖轉成 RGBA（Renderer/Entity/EntityView.js:415、605 to_rgba → Loaders/Sprite.js
// switchToRGBA），只為了讓怪物圖走 LINEAR 平滑（Core/Client.js:320-324）；每格因此是索引圖的 4 倍（圖集與每格貼圖都是）。原版客戶端怪物圖本來就是 8-bit
// 索引＋調色盤。這裡：怪物與 NPC 資料夾的圖照樣以索引圖編譯，標 g211Smooth，主執行緒的著色器先查調色盤再做同樣的 LINEAR 內插
// （odin-rbl-sprite-smooth.mjs）。調色盤除了 0 號以外有洋紅（255,0,255）的圖照原樣轉 RGBA：索引編譯會把洋紅當透明（Sprite.js:564-571），RGBA 不會。
// 其他圖（玩家的武器盾牌飾品 EntityView.js:929、傭兵等）不動。打包時由 scripts/gen-odin-rbl-bundle.mjs 接在 Worker 入口。
export const SMOOTH_PATH = /^data[\\/]sprite[\\/](\xb8\xf3\xbd\xba\xc5\xcd|npc)[\\/]/i; // 몬스터（DB/DBManager.js:1551）、npc（:1491）
export const hasMagenta = palette => { for (let i = 4; i + 2 < (palette?.length ?? 0); i += 4) if (palette[i] === 255 && palette[i + 1] === 0 && palette[i + 2] === 255) return true; return false; };
export function indexedLooks(FileManager) {
  const load = FileManager.load;
  FileManager.load = function loadIndexed(filename, callback, args) {
    if (!args?.to_rgba || typeof filename !== 'string' || !/\.spr\s*$/i.test(filename) || !SMOOTH_PATH.test(filename.trim())) return load.call(this, filename, callback, args);
    return load.call(this, filename, (result, error) => {
      if (result?.frames && hasMagenta(result.palette)) return load.call(this, filename, (full, wrong) => { if (full?.frames) full.g8lLook = true; return callback(full, wrong); }, args); // 照 Legacy 轉 RGBA
      if (result?.frames) result.g211Smooth = result.g8lLook = true; // g8lLook：怪與 NPC 的身體圖，兩種都算（odin-actor-relief.mjs）
      return callback(result, error);
    }, { ...args, to_rgba: false });
  };
}

// G8L-211 M08（12/17 使用者：壓記憶體，載圖尖峰）：Legacy 的 Worker 送地圖資料（ThreadEventHandler.js:155 map.ondata）沒有移轉清單，
// 地面網格、水面、光影圖、格色、陰影、模型合併頂點、走路格整包複製一份（南門約 18 MB），兩份並存到 Worker 這邊被回收。
// 這裡只移轉「這次 compile 新建、Worker 送出後不再讀」的型別陣列：Ground.js compile 的回傳（:770-783，GND 物件不留引用；之後 loadModels 只讀
// ground.width／height，MapLoader.js:375、462）、Altitude.js:81 的 cells（GAT 物件送出後丟棄，MapLoader.js:339）、MapLoader.js:549 合併頂點
// （送出後只剩 requests.close／onload，:601-610）。整塊獨占（view 蓋滿自己的 buffer）才移轉、同一塊只列一次；貼圖、字串、動畫模型照舊複製（只有它自己那份貼圖包移轉）。
// 主執行緒收到的內容逐位元組相同（scripts/test-g211-worker-transfer.mjs）。打包時由 gen-odin-rbl-bundle 接在 Worker 入口。
const cut = d => [d.chunks, d.waterChunks].concat(d.sunk?.chunks).flatMap(c => Object.values(c ?? {})).concat(d.sunk?.data, d.g8lAtlas?.bytes, d.infos?.find(i => i.texture?.g8lTex)?.texture.g8lTex.bytes); // FPS-8 切塊表（odin-map-chunks.mjs cutPosted）；河湖池泡在水裡的零件（odin-fresh-sunk.mjs）；地圖貼圖包（odin-map-textures.mjs）
const OWNED = { MAP_ALTITUDE: d => [d.cells], MAP_GROUND: d => [d.mesh, d.quads, d.index, d.kinds, d.seams, ...cut(d), d.waterMesh, d.lightmap, d.tileColor, d.shadowMap], MAP_MODELS: d => [d.buffer, d.vertices, d.index, ...cut(d)], MAP_ANIMATED_MODEL: d => (d.g8lTex ?? []).map(pack => pack?.bytes) };
const whole = v => ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer && v.byteOffset === 0 && v.byteLength === v.buffer.byteLength;
export const ownedBuffers = msg => { const pick = msg?.data && OWNED[msg.type]; return pick ? [...new Set(pick(msg.data).filter(whole).map(v => v.buffer))] : []; };
export function transferOwned(scope, last = () => {}) { // last(msg, sea)：送出前最後一步（FPS-8 cutPosted）
  const send = scope.postMessage; // Worker 對主執行緒的 postMessage（同程序，不是網路流程）
  let baked = null, wide, seas = null, sea = null; const ready = msg => last(msg, sea); // seas：舞台說的，海面開著時每張海圖的 { level, depthK, boat, surf }（odin-sea.mjs seaMaps）；sea：正在載的這張。baked：舞台開機時說的 { wide 大面的界線, maps 哪幾張圖用光影包（true＝每張；odin-gfx-glsl.mjs covers） }；wide：正在載的這張圖要不要照它
  scope.addEventListener?.('message', ({ data: m }) => {
    if (m?.type === 'G8L_BAKE') baked = m.data; else if (m?.type === 'G8L_SEA') seas = m.data;
    else if (m?.type === 'LOAD_MAP') { const map = String(m.data).replace(/\.(rsw|gat)$/i, ''); wide = baked && (baked.maps === true || baked.maps.includes(map)) ? baked.wide : undefined; sea = seas?.[map] ?? null; }
  });
  scope.postMessage = function postOwned(msg, transfer) {
    if (transfer !== undefined) return send.call(scope, msg, transfer);
    const one = msg?.arguments?.[0]; if (one?.type === 1 && whole(one.data)) return send.call(scope, msg, [one.data.buffer]); // 解好的特效圖（effectPicture），送出後這邊不再用
    if (msg?.type === 'MAP_MODELS') Object.assign(msg.data, sharedVertices(msg.data, wide));
    ready(msg);
    const owned = ownedBuffers(msg);
    return owned.length ? send.call(scope, msg, owned) : send.call(scope, msg);
  };
}

// G8L-211 M09（同上，載圖尖峰）：Legacy Ground.js compile（:440-777）先把網格與水面推進一般陣列（每個數 8 B，長大時再搬家），最後
// new Float32Array 再複製一份（:773-777），南門網格 285 萬個數，兩份並存。這裡先數格子（同 compile 的三個條件：上面、前面、右面，各 6 頂點 × 12 個數；
// 上面高於水面才有水，6 頂點 × 5 個數），直接寫進定長 Float32Array，寫入時同樣轉成 float32，輸出逐位元組相同。
// 數錯時照樣加長（不會寫壞），done() 回傳剛好長度的陣列。打包時由 gen-odin-rbl-bundle 改 Ground.js 的三處錨點（vendor 檔不動）。
class Floats {
  constructor(size) { this.a = new Float32Array(size); this.length = 0; }
  push(...v) {
    if (this.length + v.length > this.a.length) { const a = new Float32Array(Math.max(this.a.length * 2, this.length + v.length)); a.set(this.a); this.a = a; }
    this.a.set(v, this.length); this.length += v.length;
  }
  done() { return this.length === this.a.length ? this.a : this.a.slice(0, this.length); }
}
// 地圖最外面那一圈底色全黑的地磚（204 張玩家的圖有 154 張；休格爾沿著海一整條黑框，使用者 12/29）當成沒鋪：什麼光下都是黑的，沒有內容；不鋪，後面的海和天邊就接上來。
// 從地圖邊往內看，前面都沒鋪、輪到的又是全黑才算（原野 08 是外面兩格沒鋪、第三格黑），圖中間的黑地磚不動
export function dropFrame({ width, height, surfaces, tiles }) {
  const gone = new Set(); // 拿掉了哪幾片（mendWater）
  for (let d = 0; d < 4; d++) for (let y = d; y < height - d; y++) for (let x = d; x < width - d; x += y === d || y === height - 1 - d ? 1 : Math.max(1, width - 1 - 2 * d)) {
    const cell = surfaces[x + y * width], c = tiles[cell.tile_up]?.color, bare = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([i, j]) => { const X = x + i, Y = y + j; return X < 0 || Y < 0 || X >= width || Y >= height || (Math.min(X, Y, width - 1 - X, height - 1 - Y) < d && surfaces[X + Y * width].tile_up < 0); });
    if (c && bare && !c[0] && !c[1] && !c[2]) { gone.add(x + y * width); cell.tile_up = cell.tile_right = cell.tile_front = -1; if (x) surfaces[x - 1 + y * width].tile_right = -1; if (y) surfaces[x + (y - 1) * width].tile_front = -1; } // 四面連著的側牆也不鋪（從海底豎到水面上一點，一樣是黑的）
  }
  return gone;
}
// 原廠有地磚的地方才鋪水，黑地磚一拿掉，上面的水也跟著沒了：同一邊有的鋪到最外面、有的少幾格（斐揚南邊 120 行裡 91 行），平視圖外時中間露出一條橫的霧。
// 每一邊從裡面的水往外補，補到和那一邊最外面的一片一樣齊；只補我們拿掉的那幾片，原廠本來就沒鋪的不動。wet：哪幾片有水；回傳補了哪幾片
function mendWater(width, height, wet, gone) {
  const more = [];
  for (const [n, deep, at] of [[height, width, (i, d) => i * width + d], [height, width, (i, d) => (i + 1) * width - 1 - d], [width, height, (i, d) => d * width + i], [width, height, (i, d) => (height - 1 - d) * width + i]]) {
    let line = Math.min(4, deep - 1); const from = line; for (let i = 0; i < n; i++) for (let d = 0; d < line; d++) if (wet[at(i, d)]) line = d;
    for (let i = 0; i < n; i++) for (let d = from; d > line; d--) { const k = at(i, d - 1); if (wet[at(i, d)] && gone.has(k) && !wet[k]) { wet[k] = 1; more.push(k); } }
  }
  return more;
}
const DRY = Object.freeze({ length: 0, push() {}, done: () => new Float32Array(0) }); // 整張圖沒有一個角低於水位（玩家去得到的有 4 張）：水整片埋在地底下，看不到，不鋪
export function groundFloats(gnd, WATER_LEVEL, WATER_HEIGHT) {
  const gone = dropFrame(gnd), { width, height, surfaces } = gnd, top = WATER_LEVEL - WATER_HEIGHT, wet = new Uint8Array(width * height);
  let mesh = 0, water = 0, deep = false;
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const cell = surfaces[x + y * width], h = cell.height;
      if (cell.tile_up > -1) { mesh += 72; if (h[0] > top || h[1] > top || h[2] > top || h[3] > top) { water += 30; wet[x + y * width] = 1; deep ||= Math.max(...h) > WATER_LEVEL; } }
      if (cell.tile_front > -1 && y + 1 < height) mesh += 72;
      if (cell.tile_right > -1 && x + 1 < width) mesh += 72;
    }
  }
  if (!deep) return { mesh: new Floats(mesh), water: DRY };
  const more = mendWater(width, height, wet, gone), sheet = new Floats(water + 30 * more.length); // 補的先放，其餘由 compile 接著推；六個點的先後、座標同 compile
  for (const k of more) { const x = k % width, y = (k - x) / width; for (const [a, b] of [[0, 0], [1, 0], [1, 1], [1, 1], [0, 1], [0, 0]]) sheet.push((x + a) * 2, WATER_LEVEL, (y + b) * 2, ((x + a) % 5) / 5 || a, ((y + b) % 5) / 5 || b); }
  return { mesh: new Floats(mesh), water: sheet };
}

// G8L-211（12/23 中控裁定，bake-world stage-diag）：地面一格切成兩個三角形，沿哪條對角線切。官方客戶端沿「1-2」（右前角～左後角；上游 roBrowserLegacy #1617 的說明），
// roBrowser 沿「0-3」（Loaders/Ground.js:471）。四角不在同一平面的格子，兩種切法中間的高度不同：prt_fild08、izlude、prt_fild05 各有上千格差半單位以上（最多 3 單位），
// 舊切法岩壁多出稜線、草地像楔子插進岩石。一個面的六筆頂點原本是角 0、1、3、3、2、0，這裡換成 0、1、2、3、2、1：整筆一起搬（座標、法線、貼圖、光照），面的先後與正反面不變，
// 前牆、右牆不動。走路高度是另一個檔（GAT），不受影響。client: false＝照舊切法。
export const GROUND_CUT = Object.freeze({ client: true });
export function clientCut(mesh, on = GROUND_CUT.client) {
  if (on) for (let o = 0; o < mesh.length; o += 72) if (mesh[o + 36] > mesh[o] && mesh[o + 38] > mesh[o + 2]) { mesh.copyWithin(o + 24, o + 48, o + 60); mesh.copyWithin(o + 60, o + 12, o + 24); } // 上表面：第 4 筆（角 3）的 x、z 都比第 1 筆大，牆只有一個會
  return mesh;
}

// phone-std A2（同上）：Legacy 的地面一個面存 6 點、每點 12 個數 48 位元組（Loaders/Ground.js:471、:598、:683），其中 2 點是重複的。這裡一個面只留不同的 4 點、每點 28 位元組，另給 6 個編號
// （三角形的順序不變），主執行緒照編號畫（gen-odin-rbl-bundle GROUND_UPLOAD_SWAPS、GROUND_VS_SWAPS）；大廳 11.8 → 5.6 MB。每點：位置 3 個 float 照舊；法線 10 位元（平地與直牆剛好等於原值）；
// 三組貼圖座標（圖集、光照圖、地塊色）存成「第幾個像素」的整數倍（uv 是換算倍率），1067 張圖 99.95% 的點剛好落在整數或半個像素＝沒有誤差，其餘最多差 1/60 個像素（地塊色在最右、最下緣超出半格，夾到邊界：取樣本來就夾在最後一格，顏色一樣）。mesh 照舊送：人形影要讀地面高度（odin-actor-shadow.mjs）。
export const GROUND_STRIDE = 36;
export function packGround(mesh, { textures, lightmap, width, height }) {
  const across = n => Math.round(Math.sqrt(n)), down = n => Math.ceil(Math.sqrt(n)), t = textures.length, l = lightmap.count;
  const size = [across(t) * 258, down(t) * 258, across(l) * 8, down(l) * 8, width, height], fine = size.map((s, i) => Math.floor(65535 / (i < 4 ? s : s + 1)) & ~1), uv = Float32Array.from(size, (s, i) => 65535 / (fine[i] * s)); // fine：一個像素切幾份（偶數：半個像素也剛好）；顏色格最外一圈的座標會超過 1，多留一格，不能夾掉
  const n = mesh.length / 12, index = new Uint32Array(n), room = new ArrayBuffer(n * GROUND_STRIDE), f = new Float32Array(room), u16 = new Uint16Array(room), bits = new Int32Array(mesh.buffer, mesh.byteOffset, mesh.length);
  const same = (a, b) => { for (let k = 0; k < 12; k++) if (bits[a + k] !== bits[b + k]) return false; return true; };
  let kept = 0;
  for (let v = 0; v < n; v++) {
    const a = v * 12, face = v - (v % 6); let e = face; while (e < v && !same(a, e * 12)) e++;
    if (e < v) { index[v] = index[e]; continue; }
    const at = kept * 9; for (let k = 0; k < 6; k++) f[at + k] = mesh[a + k]; // 位置、法線逐位元照舊：原廠光照分 16 階，法線差一點就整片跳一階
    for (let k = 0; k < 6; k++) u16[at * 2 + 12 + k] = Math.min(65535, Math.max(0, Math.round(mesh[a + 6 + k] * size[k] * fine[k])));
    index[v] = kept++;
  }
  return { mesh, quads: new Uint8Array(room.slice(0, kept * GROUND_STRIDE)), index, uv };
}

// phone-std 8d（12/22 使用者：畫質不變，記憶體做到底）：Legacy 把地面圖集與光照圖的長寬各補到 2 的次方（Loaders/Ground.js:149-150、:232-233，WebGL1 的限制），
// 補出來的地方從來不畫：全部 1067 張地圖平均，圖集 12.1 MB 只用到 4.6 MB。WebGL2 可用任意長寬，這裡用剛好的尺寸；貼圖座標是「第幾個像素÷長寬」，兩邊一起換，取樣落點不變。
// 光照圖每格是 明暗（a）＋顏色（rgb）；三成的地圖（多數野外與城鎮）整張沒有顏色，只送明暗那一個位元組：著色器照樣讀 rgba，gl.ALPHA 貼圖的 rgb 就是 0（Renderer/Map/Ground.js initLightmap）。
// 主執行緒那一半（上傳的長寬與格式）由 gen-odin-rbl-bundle.mjs groundUpload 換。
export function lightmapImage({ lightmap: { count, data, per_cell: per } }) {
  const cols = Math.round(Math.sqrt(count)), rows = Math.ceil(Math.sqrt(count)), W = cols * 8;
  let plain = true;
  for (let i = 0; plain && i < count; i++) for (let k = i * 4 * per + per, end = k + 192; k < end; k++) if (data[k]) { plain = false; break; }
  const n = plain ? 1 : 4, out = new Uint8Array(W * rows * 8 * n);
  for (let i = 0; i < count; i++) {
    const from = i * 4 * per, to = (i % cols) * 8 + ((i / cols) | 0) * 8 * W;
    for (let k = 0; k < 64; k++) {
      const at = (to + (k & 7) + (k >> 3) * W) * n;
      if (n === 4) { out[at] = data[from + per + k * 3]; out[at + 1] = data[from + per + k * 3 + 1]; out[at + 2] = data[from + per + k * 3 + 2]; }
      out[at + n - 1] = data[from + k];
    }
  }
  return out;
}

// wide：世界光影包（odin-gfx-world.mjs）開著時，長邊超過幾格的面，頂點不和別的面合併——它在光影圖上有自己的一塊，共用的點放不下兩個座標（世界樹多 3.5% 的頂點）；關著＝Infinity，全部合併
const legs = (b, t) => { const e = [0, 1, 2].map(i => { const p = (t + i) * 9, q = (t + (i + 1) % 3) * 9; return Math.hypot(b[p] - b[q], b[p + 1] - b[q + 1], b[p + 2] - b[q + 2]); }).sort((x, y) => x - y); return e[1]; }; // 三角形兩條直角邊裡長的那條
// phone-std A2（12/22 使用者：畫質不變，記憶體做到底）：Legacy 的模型合併頂點（MapLoader.js:549 buffer）是一個個獨立的三角形，每點 9 個數 36 位元組，鄰面共用的點各存一份。
// 這裡在同一個貼圖批次裡把九個數逐位元相同的點只留一份（vertices），另給每個角一個編號（index），主執行緒用編號畫（gen-odin-rbl-bundle MODEL_SWAPS）：數值一個都沒改，畫面一樣；
// 大廳 26.0 → 約 11 MB。infos 補上這一批留下的點從第幾個起（keptFrom）、共幾個（kept），給畫面增強的窗戶／樹葉表用（odin-gfx.mjs buildVtx）。原本那份三角形照舊送：雨的遮擋、空拍機的碰撞要讀，讀完就放。
// 留下的點的順序、哪些面不合併（wide）凍結了：離線算好的光影包（odin-gfx-world.mjs）照這個順序存，一改就整批對不上、自動退回原本的畫法，要重跑備料與合成。改了 test-g211-odin-gfx-world.mjs「合併頂點的順序凍結」會紅。
export function sharedVertices({ buffer, infos }, wide = Infinity) {
  const n = buffer.length / 9, bits = new Int32Array(buffer.buffer, buffer.byteOffset, buffer.length), index = new Uint32Array(n), first = new Uint32Array(n);
  let most = 0, kept = 0, alone = false;
  for (const info of infos) { info.vertOffset = Math.round(info.vertOffset); info.vertCount = Math.round(info.vertCount); most = Math.max(most, info.vertCount); } // 原廠算成 長度×(1/9)，可能差最後一位
  const slots = count => 2 ** Math.ceil(Math.log2(count * 2 + 1)), table = new Uint32Array(slots(most)); // 格子 → 留下的第幾個點＋1
  for (const info of infos) {
    const mask = slots(info.vertCount) - 1, end = info.vertOffset + info.vertCount; table.fill(0, 0, mask + 1); info.keptFrom = kept;
    for (let v = info.vertOffset; v < end; v++) {
      if (wide < Infinity && (v - info.vertOffset) % 3 === 0) alone = legs(buffer, v) > wide; if (alone) { first[kept++] = v; index[v] = kept - 1; continue; }
      const a = v * 9; let h = 0, at, b, k; for (k = 0; k < 9; k++) h = Math.imul(h ^ bits[a + k], 0x9e3779b1) ^ (h >>> 13);
      let slot = (h ^ (h >>> 16)) & mask;
      while ((at = table[slot]) !== 0) { for (b = first[at - 1] * 9, k = 0; k < 9 && bits[b + k] === bits[a + k]; k++); if (k === 9) break; slot = (slot + 1) & mask; }
      if (at === 0) { first[kept++] = v; table[slot] = at = kept; }
      index[v] = at - 1;
    }
    info.kept = kept - info.keptFrom;
  }
  const vertices = new Float32Array(kept * 9); for (let i = 0; i < kept; i++) for (let k = 0, a = first[i] * 9; k < 9; k++) vertices[i * 9 + k] = buffer[a + k];
  return { vertices, index };
}

// G8L-211 M44（12/18 中控：壓記憶體）：Sprite.js:540 把每格補成 2 的次方再置中（floor），怪物圖約一半是透明空白，圖集與每格資料都放著。
// 這裡：怪物與 NPC 資料夾的圖（同 B 的 SMOOTH_PATH；玩家走合成畫布 EntityComposer，不動）編譯後裁掉多餘空白，只留：原本有空白的那一側 1 px
// （LINEAR 平滑在邊緣照樣混到透明）＋奇數時原本多出來的那 1 px 留在原本那側（右／下）。四邊形中心、每個 texel 的位置與取樣都和原本一樣。
// 原本的 2 的次方尺寸記在 g211PotWidth／g211PotHeight：施法光暈比例、bodyHeight（名牌／表情高度）、合成與 2D 路徑用它（gen-odin-rbl-bundle entityPot）。
// 一邊裁完剩幾點：w＝圖本身、W＝補到 2 的次方的。傷害數字的框也照這一條（gen-odin-rbl-bundle damageBox）
export const tightSide = (w, W) => w + 2 * Math.min((W - w) >> 1, 1) + ((W - w) & 1);
export function trimFrame(f) {
  const W = f?.width, H = f?.height, w = f?.originalWidth, h = f?.originalHeight;
  if (!f?.data || f.g211PotWidth || !(w > 0 && h > 0) || !(W >= w && H >= h)) return f;
  const L = (W - w) >> 1, T = (H - h) >> 1, l = Math.min(L, 1), t = Math.min(T, 1);
  const nw = tightSide(w, W), nh = tightSide(h, H), px = f.data.length / (W * H);
  f.g211PotWidth = W; f.g211PotHeight = H;
  if (nw === W && nh === H) return f;
  const out = new f.data.constructor(nw * nh * px), x0 = L - l, y0 = T - t;
  for (let y = 0; y < nh; y++) out.set(f.data.subarray(((y0 + y) * W + x0) * px, ((y0 + y) * W + x0 + nw) * px), y * nw * px);
  f.width = nw; f.height = nh; f.data = out;
  return f;
}
// 裁過的幀補回原本的 2 的次方樣子（只給合成畫布、2D 路徑用：它們依幀尺寸算畫布大小與位置）；一幀一份，弱參照。
const potViews = new WeakMap();
export function potView(f, need) {
  if (!need || !f?.g211PotWidth || (f.width === f.g211PotWidth && f.height === f.g211PotHeight) || !f.data) return f;
  let v = potViews.get(f);
  if (!v) {
    const W = f.g211PotWidth, H = f.g211PotHeight, px = f.data.length / (f.width * f.height), data = new f.data.constructor(W * H * px);
    const x0 = ((W - f.originalWidth) >> 1) - Math.min((W - f.originalWidth) >> 1, 1), y0 = ((H - f.originalHeight) >> 1) - Math.min((H - f.originalHeight) >> 1, 1);
    for (let y = 0; y < f.height; y++) data.set(f.data.subarray(y * f.width * px, (y + 1) * f.width * px), ((y0 + y) * W + x0) * px);
    v = { type: f.type, width: W, height: H, originalWidth: f.originalWidth, originalHeight: f.originalHeight, data };
    potViews.set(f, v);
  }
  return v;
}
export function trimLooks(FileManager) {
  const load = FileManager.load;
  FileManager.load = function loadTrimmed(filename, callback, args) {
    if (typeof filename !== 'string' || !/\.spr\s*$/i.test(filename) || !SMOOTH_PATH.test(filename.trim())) return load.call(this, filename, callback, args);
    return load.call(this, filename, (result, error) => { result?.frames?.forEach(trimFrame); return callback(result, error); }, args);
  };
}

// G8L-211 camera-polish 2：地面貼圖裡的純黑地磚（BACKSIDE.BMP、BLACK.BMP：原廠「這裡沒有地」）是第幾張，隨 MAP_GROUND 送給主執行緒——名稱到了那邊只剩 blob 網址
// （MapLoader.js:369-371）。odin-gfx 在沉浸平視時把它們淡成空氣色。打包時由 gen-odin-rbl-bundle 接在 Worker 入口。
export function markVoid(MapLoader) {
  const load = MapLoader.prototype.loadGroundTextures;
  MapLoader.prototype.loadGroundTextures = function loadMarked(world, ground, callback) {
    ground.g211Void = ground.textures.flatMap((name, i) => (/(^|[\\/])(backside|black)\.bmp\s*$/i.test(name) ? [i] : [])).slice(0, 2);
    return load.call(this, world, ground, callback);
  };
}

// G8L-211 camera-polish 1（使用者 12/22；g211-audit-camera 第 1 項）：武器刀光（檔名字尾 _검광，DB/Items/WeaponTrailTable.js；EntityRender.js:463 疊在角色上）是一張
// 由亮畫到暗的圖——素材自己用「變暗」收尾，卻整塊不透明。原廠鏡頭離人五十多格，看不出來；沉浸鏡頭只離 4～7 格，一刀就是一大塊灰紫色板子（蓋掉畫面 10～17%）。
// 這裡編譯後照亮度換成透明度：以這張圖自己用到最亮的顏色為準（劍斧 206～255、槌杖 153～206、拳套 143），越暗越透明，顏色往白靠一半；形狀、位置、幀數不變。
// 槍的同名圖（권총、기관총）是槍口火光，照原圖。主執行緒照 RGBA 幀上傳（Core/Client.js:319-330）。打包時由 gen-odin-rbl-bundle 接在 Worker 入口，vendor 檔不動。
const TRAIL_PATH = /_\xb0\xcb\xb1\xa4\.spr\s*$/i, MUZZLE = /_(\xb1\xc7\xc3\xd1|\xb1\xe2\xb0\xfc\xc3\xd1)_\xb0\xcb/;
export const isTrail = filename => typeof filename === 'string' && TRAIL_PATH.test(filename) && !MUZZLE.test(filename);
export function softTrail(spr) {
  const pal = spr?.palette, frames = pal ? (spr.frames ?? []).filter(f => f.type === 0) : []; // 0：索引幀（Loaders/Sprite.js:30）
  if (!frames.length) return spr;
  const used = new Uint8Array(256), lum = i => 0.2126 * pal[i * 4] + 0.7152 * pal[i * 4 + 1] + 0.0722 * pal[i * 4 + 2];
  for (const f of frames) for (const i of f.data) used[i] = 1;
  let top = 1; for (let i = 1; i < 256; i++) if (used[i]) top = Math.max(top, lum(i));
  const lut = new Uint8Array(1024), k = 255 / top; // 0 號＝透明
  for (let i = 1; i < 256; i++) lut.set([...[0, 1, 2].map(c => 128 + Math.min(255, pal[i * 4 + c] * k) / 2), 215 * Math.min(1, Math.max(0, (lum(i) * k - 62) / 178)) ** 1.4], i * 4);
  const rgba = new Uint32Array(lut.buffer);
  for (const f of frames) { f.data = new Uint8Array(Uint32Array.from(f.data, i => rgba[i]).buffer); f.type = 1; }
  spr.rgba_index = 0; // 同 Sprite.js switchToRGBA：不再用調色盤
  return spr;
}
export function softTrails(FileManager) {
  const load = FileManager.load;
  FileManager.load = function loadSoft(filename, callback, args) {
    return load.call(this, filename, isTrail(filename) ? (result, error) => callback(softTrail(result), error) : callback, args);
  };
}

// G8L-211 g211-fps-main（12/24）：特效圖（data/texture/effect 的 .bmp、.tga）在這裡就解成能直接上傳的點陣：洋紅底色變透明、長寬放大到 2 的次方。主執行緒只剩上傳（odin-rbl-textures.mjs）。
// 為什麼：原廠主執行緒收到 .bmp 的網址，請瀏覽器解碼、畫進畫布、讀回來去底色、壓成 PNG 文字存著（Core/Client.js:284-288）；要用時再解一次碼、再去一次底色、放大、從畫布上傳（Utils/WebGL.js:187-224）。
// 正式頁打怪（WebKit，和 iPhone Safari 同一個引擎）：一個 .str 特效第一次播，兩三秒裡主執行緒卡掉 320 毫秒、一次最久 59；30 秒沒放就清掉，下次再來一遍。本機同樣十招第一次播：4,817 → 26 毫秒，一次最久 145 → 1。
// 每一點照走畫布的算法：先乘透明度、四捨五入到整數，上傳時除回來；放大用同一種雙線性（中心對中心、邊緣重複）。真素材 300 張和原廠那條路逐點比（WebKit、Chrome 各 700 萬點）最多差 2／255。
// 原廠對照：原版客戶端讀進來就是點陣，載入時去底色；網頁請瀏覽器解碼要繞另一個程序，所以自己讀。認得沒壓縮的 24／8 位元 BMP（素材 16,453 張裡 16,436 張）和 Targa.js 讀得懂的，別種照原廠走。
// zz、idun_apple、heart_2 不轉：Renderer/Effects/Tiles.js:23 把原尺寸畫進 64×64 的畫布，先放大會差一點。
const EFFECT_IMAGE = /^\s*data[\\/]texture[\\/]effect[\\/](?!(?:zz|idun_apple|heart_2)\.bmp).*\.(bmp|tga)\s*$/i, size2 = n => 2 ** Math.ceil(Math.log2(n));
function bmpImage(buffer) {
  if (buffer.byteLength < 54) return null; const v = new DataView(buffer), at = v.getUint32(10, true), head = v.getUint32(14, true), w = v.getInt32(18, true), tall = v.getInt32(22, true), h = Math.abs(tall), bits = v.getUint16(28, true), row = (w * bits + 31 >> 5) * 4;
  if (v.getUint16(0) !== 0x424D || head < 40 || v.getUint32(30, true) !== 0 || (bits !== 24 && bits !== 8) || !(w > 0 && w <= 4096 && h > 0 && h <= 4096) || at + row * h > buffer.byteLength) return null;
  const src = new Uint8Array(buffer), data = new Uint8ClampedArray(w * h * 4), pal = new Uint8Array(1024); if (bits === 8) pal.set(src.subarray(14 + head, Math.min(at, 14 + head + (v.getUint32(46, true) || 256) * 4, 14 + head + 1024))); // 調色盤沒給到的顏色＝黑
  const from = bits === 24 ? src : pal;
  for (let y = 0, to = 0; y < h; y++) for (let x = 0, p = at + row * (tall > 0 ? h - 1 - y : y); x < w; x++, to += 4, p += bits >> 3) { // 高度是正的＝從最下面一列開始存
    const q = bits === 24 ? p : src[p] * 4, b = from[q], g = from[q + 1], r = from[q + 2]; if (r > 230 && g < 20 && b > 230) continue; // 底色（Utils/Texture.js:172 同一條）：四個值都留 0
    data[to] = r; data[to + 1] = g; data[to + 2] = b; data[to + 3] = 255;
  }
  return { width: w, height: h, data };
}
// G8L-211 g211-glow-edge（12/25，使用者沙漠夜的截圖）：發光圖的四邊沒有收到 0，暗的地面上看得到方框。原廠的圖就這樣：打擊白光 pok3.tga 四邊的透明度停在 30／255，一次疊四張、大小不同，就是一層層框。
// 做法：把「最外一圈的那一點亮」減掉，邊剛好到 0。整條邊都有的淡光（到中位數的兩倍為止）往內四分之一慢慢減完；圖案剛好碰到邊的那一小段（圓環貼著邊）多出來的只收最外六十四分之一，不挖進圖案裡。
// 減掉的不超過邊上的那一點，中間一半完全不動。載圖時在背景檔做一次，每格不多花。
// 只收淡的邊：實心畫到邊的（圓筒要左右接起來的 ring_*、鏡射拼起來的翅膀、冰柱、石頭）不動。哪一邊算淡：四分之一以上有亮的，過半亮（128）的不到 5%；沒那麼長的，最亮不到 96。
// 原廠對照：Renderer/Effects/ThreeDEffect.js、StrEffect.js 直接畫，沒有收邊。
export function softEdges(px, W, H) {
  if (W < 16 || H < 16) return;
  let solid = true; for (let i = 3; i < px.length && solid; i += 4) solid = px[i] === 255;
  const lit = i => (solid ? Math.max(px[i], px[i + 1], px[i + 2]) : px[i + 3]); // 沒有透明度的圖是疊加上去的，黑＝看不到
  const side = (n, at) => { // 回 [每一點的亮, 其中算整片淡光的]；不用收回 null
    const v = Float32Array.from({ length: n }, (_, i) => lit(at(i) * 4)), over = than => v.filter(x => x > than).length, some = over(0), most = 2 * v.slice().sort()[n >> 1];
    if (!some || (some < n / 4 ? over(96) > 0 : over(128) > n / 20)) return null;
    return [v, v.map(x => Math.min(x, most))];
  };
  const top = side(W, x => x), low = side(W, x => (H - 1) * W + x), left = side(H, y => y * W), right = side(H, y => y * W + W - 1); if (!top && !low && !left && !right) return;
  const fade = (edge, i, d, n) => (edge && d < n / 4 ? Math.max(edge[1][i] * (1 - d * 4 / n), edge[0][i] * (1 - d * 64 / n)) : 0);
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
    const cut = Math.max(fade(top, x, y, H), fade(low, x, H - 1 - y, H), fade(left, y, x, W), fade(right, y, W - 1 - x, W)); if (!cut) continue;
    const v = lit(i); px[i + 3] = v > cut ? px[i + 3] * (1 - cut / v) : 0;
  }
}
// kind：bmp 或 tga；Targa：Loaders/Targa.js。回 { type: 1, width, height, data }，和一格 RGBA 精靈圖同一種樣子（Core/Client.js:318-338 照它上傳）；不認得的 BMP 回 null。
export function effectPicture(kind, buffer, Targa) {
  let image; if (kind.toLowerCase() === 'bmp') image = bmpImage(buffer); else { const tga = new Targa(); tga.load(new Uint8Array(buffer)); image = tga.getImageData(); }
  if (!image) return null;
  const { width: w, height: h, data: src } = image, W = size2(w), H = size2(h); let px = src;
  for (let i = 0; i < src.length; i += 4) { const a = src[i + 3]; if (a !== 255) for (let k = i; k < i + 3; k++) src[k] = Math.round(src[k] * a / 255); }
  if (W !== w || H !== h) {
    px = new Uint8ClampedArray(W * H * 4); const at = new Int32Array(W * 2), part = new Float32Array(W); for (let x = 0; x < W; x++) { const u = (x + 0.5) * w / W - 0.5, i = Math.floor(u); part[x] = u - i; at[x * 2] = Math.max(0, i) * 4; at[x * 2 + 1] = Math.min(w - 1, i + 1) * 4; }
    for (let y = 0, to = 0; y < H; y++) {
      const v = (y + 0.5) * h / H - 0.5, j = Math.floor(v), f = v - j, up = Math.max(0, j) * w * 4, low = Math.min(h - 1, j + 1) * w * 4;
      for (let x = 0; x < W; x++) { const l = at[x * 2], r = at[x * 2 + 1], g = part[x]; for (let k = 0; k < 4; k++) { const a = src[up + l + k], b = src[up + r + k], c = src[low + l + k], d = src[low + r + k], top = a + (b - a) * g; px[to++] = top + (c + (d - c) * g - top) * f; } }
    }
  }
  for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]; if (a && a !== 255) for (let k = i; k < i + 3; k++) px[k] = Math.round(px[k] * 255 / a); }
  softEdges(px, W, H);
  return { type: 1, width: W, height: H, data: new Uint8Array(px.buffer) };
}
export function effectPictures(FileManager, Targa) {
  const load = FileManager.load;
  FileManager.load = function loadPicture(filename, callback, args) {
    const kind = typeof filename === 'string' && EFFECT_IMAGE.exec(filename)?.[1];
    if (!kind) return load.call(this, filename, callback, args);
    return FileManager.get(filename, (buffer, error) => {
      if (!buffer?.byteLength) { callback(null, error); return; } // 同 Core/FileManager.js:398
      let picture = null; try { picture = effectPicture(kind, buffer, Targa); } catch { /* 壞檔：照原廠走一遍，由它報錯 */ }
      if (picture) callback(picture, null); else load.call(this, filename, callback, args);
    });
  };
}

// g211-fps-main（12/24 正式站：新舞台配到快取裡的舊背景檔，地面每格丟錯、眼睛永遠停在載入圖）：舞台和背景檔要同一份。打包時兩邊寫進同一個號碼（build），背景檔一起來就報號碼
// （Core/ThreadEventHandler.js 最後一行 THREAD_READY，它送來的第一個訊息）。對不上或載不起來：關掉它，換一個沒被快取過的網址重抓一次，之前送過去的照順序再送。
// 還是不行：載圖一律回失敗，走舞台現有的失敗畫面（odin-rbl-stage.mjs watchMapLoad → 地圖準備中），格式不合的資料不進畫面。打包時由 gen-odin-rbl-bundle.mjs workerPair 接在 Core/Thread.js init。
// 原廠對照：roBrowser 的程式與背景檔一起發行、原版客戶端由更新程式一次換齊，都不會各拿一版；網頁的兩個檔是分開快取的。
const workerAt = url => new Worker(url, { type: 'module' });
export function pairWorker(worker, { build, base, receive, replace }) {
  let sent = [], again = false; // sent：報到之前送過去的；null＝對上了，之後直接收送
  const listen = w => {
    const direct = w.postMessage;
    w.postMessage = function (...args) { sent.push(args); return direct.apply(this, args); };
    const wrong = () => {
      const held = sent; sent = []; w.terminate();
      let next = { postMessage({ type, uid }) { if (type === 'LOAD_MAP') queueMicrotask(() => receive({ data: { uid, arguments: [false, 'worker build'] } })); } };
      if (!again) { again = true; next = workerAt(new URL(`ThreadEventHandler.js?v=${build}&again=1`, base)); listen(next); }
      replace(next); for (const args of held) next.postMessage(...args);
    };
    w.addEventListener('message', event => {
      if (sent === null || event.data.type !== 'THREAD_READY') return receive(event);
      if (event.data.data !== build) return wrong();
      sent = null; w.postMessage = direct;
      return receive(event);
    });
    w.addEventListener('error', () => { if (sent !== null) wrong(); });
  };
  listen(worker);
}
