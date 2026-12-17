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
