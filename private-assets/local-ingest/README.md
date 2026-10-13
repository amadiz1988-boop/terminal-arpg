# G8L-158 本機素材隔離區

本目錄只供私有 Git 保存與來源追溯，永不作為部署、bundle、build 輸入或 publish 成品。目錄在 Dashboard webRoot 與 public/ro 之外；部署選取另有明確 guard。保留原目錄結構，便於從 `docs/assets/G8L-158_LOCAL_ASSET_MANIFEST.json` 的 original_path 對照來源。

方案 B 將 229 筆中的 211 筆搬到本目錄。18 筆已被 Dashboard 引用的素材保留原路徑，標記 runtime-pending、followup_task=G8L-161，後續由該任務替換。本次不新增 runtime 素材來源或改 UI。LFS 分類維持原樣，全批為 208 筆 LFS、21 筆 Git。

3 份寵物 manifest 更新了 28 個相對路徑，連結可跨回原位置的 runtime 素材；manifest 留存 ingest_sha256、source_sha256 與轉換紀錄。圖像、音訊及地圖壓縮檔的內容保持原 bytes。

授權狀態沿用 unverified。私有保存與 LFS 不代表取得公開散布或正式部署授權。

排除機制與驗證：見 [部署排除清單](../../docs/assets/G8L-158_DEPLOY_EXCLUSION.md)。
