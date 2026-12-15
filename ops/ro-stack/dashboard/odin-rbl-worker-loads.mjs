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
