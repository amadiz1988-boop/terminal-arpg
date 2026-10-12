# G8L-158 本機素材入庫

依 G8L-155 報告 22aef584 的 229 個檔案實例入庫。21 個 Git 檔案原始總量為 372433 bytes，修正 15 份 manifest 後為 380886 bytes；208 個 LFS 路徑的總量為 47163865 bytes。LFS 按 SHA256 去重共有 165 個物件，來源副本皆保留。

- R1 的 Dashboard 圖示與寵物保留原 repo 相對路徑。
- R2～R7 入庫至 assets/local-ingest/<根代號小寫>/<來源相對路徑>。此目錄保存來源實例，不接入遊戲；同內容副本與既有 main 檔案不互相覆蓋。
- .gitattributes 只列出 208 個精確 LFS 路徑，不新增全域副檔名規則。寵物圖片雖在 .gitignore 中，仍依使用者指定清單精確入庫。
- docs/assets/G8L-158_LOCAL_ASSET_MANIFEST.json 列出每筆 path、SHA256、size、storage、來源位置與原始 hash、授權證據及改動。
- 15 份寵物 manifest 的來源路徑及來源 dictionary key 改為 repo-root-relative，sourceReferences 明記存在性。assets/source-references/ 是可攜引用命名，沒有複製或虛構該處檔案。
- 30 個獨立外部來源引用中，11 個 missing、19 個 external-not-ingested。missing 的原位置與對照保留於入庫清單，沒有補造素材。兩份 bulbasaur 歷史來源不可宣稱可重建。
- license_status 全部保留 unverified；sourcePolicy 原文另存 license_evidence，不將既有「User-licensed」或「authorized」描述轉成再散布核准。待中控審閱類別：寵物、應用圖示／標誌、BBOnline、地圖、MP3。
- 78 個 .fld2.bin 不在本批，原工作窗與來源檔案維持原狀。

使用前執行 git lfs pull 取得本批指標對應的物件。正式部署與玩法／UI 變更均不在本批範圍。

驗證：npm test 7 個檔案、114/114 通過；structure-budget 專用測試 10/10 通過，pretest agentsLines=400、violations=0。229/229 staged Git blob／LFS 指標的 SHA256、大小與 storage 相符。15 份寵物 manifest 無絕對路徑、11 個缺失來源保留 missing；未進行授權裁定或遊戲部署。
