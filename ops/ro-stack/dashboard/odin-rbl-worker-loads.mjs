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
      if (result?.frames && hasMagenta(result.palette)) return load.call(this, filename, callback, args); // 照 Legacy 轉 RGBA
      if (result?.frames) result.g211Smooth = true;
      return callback(result, error);
    }, { ...args, to_rgba: false });
  };
}

// G8L-211 M08（12/17 使用者：壓記憶體，載圖尖峰）：Legacy 的 Worker 送地圖資料（ThreadEventHandler.js:155 map.ondata）沒有移轉清單，
// 地面網格、水面、光影圖、格色、陰影、模型合併頂點、走路格整包複製一份（南門約 18 MB），兩份並存到 Worker 這邊被回收。
// 這裡只移轉「這次 compile 新建、Worker 送出後不再讀」的型別陣列：Ground.js compile 的回傳（:770-783，GND 物件不留引用；之後 loadModels 只讀
// ground.width／height，MapLoader.js:375、462）、Altitude.js:81 的 cells（GAT 物件送出後丟棄，MapLoader.js:339）、MapLoader.js:549 合併頂點
// （送出後只剩 requests.close／onload，:601-610）。整塊獨占（view 蓋滿自己的 buffer）才移轉、同一塊只列一次；貼圖、字串、動畫模型照舊複製。
// 主執行緒收到的內容逐位元組相同（scripts/test-g211-worker-transfer.mjs）。打包時由 gen-odin-rbl-bundle 接在 Worker 入口。
const OWNED = { MAP_ALTITUDE: d => [d.cells], MAP_GROUND: d => [d.mesh, d.waterMesh, d.lightmap, d.tileColor, d.shadowMap], MAP_MODELS: d => [d.buffer] };
const whole = v => ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer && v.byteOffset === 0 && v.byteLength === v.buffer.byteLength;
export const ownedBuffers = msg => { const pick = msg?.data && OWNED[msg.type]; return pick ? [...new Set(pick(msg.data).filter(whole).map(v => v.buffer))] : []; };
export function transferOwned(scope) {
  const send = scope.postMessage; // Worker 對主執行緒的 postMessage（同程序，不是網路流程）
  scope.postMessage = function postOwned(msg, transfer) {
    if (transfer !== undefined) return send.call(scope, msg, transfer);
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
  push() {
    const n = arguments.length;
    if (this.length + n > this.a.length) { const a = new Float32Array(Math.max(this.a.length * 2, this.length + n)); a.set(this.a); this.a = a; }
    for (let i = 0; i < n; i++) this.a[this.length++] = arguments[i];
  }
  done() { return this.length === this.a.length ? this.a : this.a.slice(0, this.length); }
}
export function groundFloats(gnd, WATER_LEVEL, WATER_HEIGHT) {
  const { width, height, surfaces } = gnd, top = WATER_LEVEL - WATER_HEIGHT;
  let mesh = 0, water = 0;
  for (let y = 0; y < height; ++y) {
    for (let x = 0; x < width; ++x) {
      const cell = surfaces[x + y * width], h = cell.height;
      if (cell.tile_up > -1) { mesh += 72; if (h[0] > top || h[1] > top || h[2] > top || h[3] > top) water += 30; }
      if (cell.tile_front > -1 && y + 1 < height) mesh += 72;
      if (cell.tile_right > -1 && x + 1 < width) mesh += 72;
    }
  }
  return { mesh: new Floats(mesh), water: new Floats(water) };
}
