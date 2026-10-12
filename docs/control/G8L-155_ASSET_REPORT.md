# G8L-155：ro-asset-index 還原方案與本機素材盤點

查核日期：2026-10-12 18:10:49 +08:00。狀態：報告交付；實作、素材入庫與清理待決策。

## 範圍與證據口徑

- 原始需求：只寫還原方案與素材分類報告，推送 docs/G8L-155-asset-inventory；開工與完工同文同步 CONTROL_LOG 與 Linear。
- 驗收：歷史 skill 可追溯、流程影響與依賴缺口明列；素材逐筆大小、用途、分類；僅報告及必要日誌提交。問題等級：正確。
- 最小解：本報告主表 229 筆、附表 78 筆、還原步驟與決策表；不修改 skill／程式、不搬刪素材、不部署、不合併 main。預估單一報告 350 至 500 行，另兩筆日誌。
- 工作樹 HEAD：`80457695b7673768d9d75e310d9fc70c47fc6ef1`；報告分支基線 origin/main：`94604916a769909d0bd36ee9962748f3a8e3e206`。兩者分開核對，保留既有 dirty/untracked 內容。
- 歷史清單為 307 個**檔案實例**，223 種 SHA256 內容；本輪 307/307 存在且大小、SHA256 與清單一致。
- 使用者指定 229；目前可核實的對帳是 **307 減去 78 個可重建 .fld2.bin = 229**。本報告依此口徑列主表；78 個另列附表，沒有漏列或刪除。229 的原始命名清單尚未提供，此口徑屬明示工作假設。
- 「只在本機」是原盤點的排除提交標籤，不能等同全 Git 歷史均無備份。145 筆 Dashboard 檔中，144 筆 blob 已存在本機 Git object DB；22 筆可由本機 remote-tracking refs 歷史到達，表內逐筆標明。只讀取該兩個素材子目錄，未做全遠端 fetch 或全機獨有性判定。
- 主表總量：47536298 bytes（45.334 MiB）；附表 8655768 bytes（8.255 MiB）。位元組為檔案邏輯大小，未估算磁碟配置區或 LFS 計費。

## 報告一：skill 還原方案

### 已確認現況

歷史入口為 `6e15f1cbf080a9ed60a9b21858447c38a622a305:.agents/skills/ro-asset-index/SKILL.md`，104 行。現工作樹及報告基線 main 都沒有此入口。現行 agents-repo-workflow.md 與 agents-reference-gates.md 仍引用它。

此 skill 管理 ID、繁中名稱、alias、來源、圖片身份與 resolver；2026-10-12 使用者決策保留這些職責。歷史原文同時引用已退休的 ro-original-ui，含全面禁止替代生成圖、OpenKore 操作權威及 production-host live inventory 等舊敘述，直接復原會把過時要求重新帶回流程。

以下為實際路徑存在性，僅代表檔案存在，不代表工具可執行或已通過測試。

| 路徑 | 本機工作樹 | main 基線 | 6e15f1cb |
| --- | --- | --- | --- |
| `.agents/skills/ro-asset-index/SKILL.md` | 缺 | 缺 | 有 |
| `.agents/skills/ro-asset-index/references/index-schema.md` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/references/pilot-item-icons.json` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/references/dashboard-iteminfo-resource-overrides.json` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/references/dashboard-runtime-item-requirements.json` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/references/dashboard-monster-jobname-mappings.json` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/references/dashboard-headgear-view-mappings.json` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/references/dashboard-paper-doll-visual-mappings.json` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/scripts/validate-indexes.mjs` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/scripts/extract-pilot-monsters.ps1` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/scripts/extract-dashboard-headgear.ps1` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/scripts/extract-first-job-paper-doll.ps1` | 缺 | 缺 | 缺 |
| `.agents/skills/ro-asset-index/scripts/build-dashboard-item-index.mjs` | 缺 | 缺 | 有 |
| `.agents/skills/ro-asset-index/scripts/build-dashboard-headgear.mjs` | 缺 | 缺 | 有 |
| `.agents/skills/ro-asset-index/scripts/build-pilot-monsters.mjs` | 有 | 有 | 有 |
| `.agents/skills/ro-asset-index/scripts/normalize-monster-names.mjs` | 有 | 有 | 有 |
| `scripts/sync-ro-dashboard-asset-coverage.mjs` | 缺 | 缺 | 有 |
| `scripts/test-ro-asset-index.mjs` | 缺 | 缺 | 有 |
| `ops/ro-stack/ro-asset-resolver.mjs` | 有 | 有 | 有 |
| `docs/ro-asset-index/items.json` | 缺 | 有 | 缺 |
| `docs/ro-asset-index/equipment.json` | 缺 | 有 | 缺 |
| `docs/ro-asset-index/skills.json` | 有 | 有 | 有 |
| `docs/ro-asset-index/monsters.json` | 有 | 有 | 有 |
| `docs/ro-asset-index/npcs.json` | 缺 | 有 | 缺 |
| `docs/ro-asset-index/maps.json` | 缺 | 有 | 缺 |
| `docs/ro-asset-index/paper-doll.json` | 缺 | 有 | 缺 |

### 建議方案：修訂歷史入口，再補最小依賴

1. 以 6e15f1cb 的 SKILL.md 為文字基準，逐段移植；保留數字 ID 優先、Client／鎖定 rAthena／OpenKore 參考來源順序、來源衝突記錄、A/B/C/D/X 證據等級、missing 與 english-fallback。
2. 移除 ro-original-ui 呼叫及原廠造型前置要求。原廠 RO 內容素材仍需身份驗證；重製 UI 與使用者指定生成圖依各自來源標籤處理，不得標成已驗證官方素材。
3. OpenKore 保留繁中名稱及歷史語意參考；玩家控制權威文字改為 Web → SERVER_AGENT／PA → rAthena。skill 本身不授予交易、部署或 production 寫入權限。
4. 以 main 的七份索引為整合基礎；當前工作樹缺的五份在 main 已存在，禁止從缺檔的歷史 tree 整體覆蓋造成刪除。共用 resolver 已存在，沿用其七個 resolve API，不另建頁面映射表。
5. 缺少的 references 與抽取器在 `b0f01cf8edfaebdbefdde4817bc5a9423f434faf` 的 skill 目錄可讀取；validator 亦有 `ac6f2d4926526dfb3acd9571a65a7ddab507c3cd` 版本。逐檔比對 schema 與目前索引後選最小相容版本，這兩個 SHA 是候選來源，沒有宣稱驗收通過。
6. item/headgear builder、sync-coverage 及 test-ro-asset-index 可從 6e15f1cb 取候選。先補對應 references 再接命令；歷史 builder 直接讀缺少的 dashboard-iteminfo-resource-overrides.json，單補 builder 仍不完整。
7. 把只讀索引驗證與會抽取／生成資產的同步命令明確分開。歷史 sync-coverage 會執行 PowerShell extraction、builder 並設定 RO_ASSET_INCLUDE_LIVE_INVENTORY=1；不可列作無副作用日常檢查。輸出位置與私有保存依現行政策選定，Client 保持唯讀。
8. 後續還原驗收順序：schema／引用檢查 → 代表性 ID、名稱與 fallback → 未穿戴裝備及共用 View ID 覆蓋 → 逐檔來源/hash → 受影響 Dashboard 測試；有可見行為變更再做 Browser 驗收。本任務不執行這些還原操作。

只還原入口可恢復 agent 指引，無法宣稱抽取、覆蓋同步與驗證工具可用；建議在補齊依賴前把相關命令標為 BLOCKED。完整舊 tree 原樣恢復不採用，理由為缺檔與退休政策衝突。

### 還原後影響的流程

| 流程 | 對應現況／入口 | 預定影響與界線 |
| --- | --- | --- |
| RO 內容修改前查核 | agents-reference-gates.md、agents-repo-workflow.md | 恢復可讀 skill；保留重製 UI 決策 |
| 物品、背包、裝備、掉落、補給清單 | resolveItemAsset／resolveEquipmentAsset | 名稱、slot alias、圖示走集中索引；交易成功仍由 rAthena 判定 |
| 技能、怪物、NPC、地圖顯示 | 四個對應 resolve API | 使用可追溯名稱與素材；缺資料回傳明確狀態 |
| 紙娃娃、選角、排行榜 | resolvePaperDollAsset 與 showcase manifest | 共用 View ID／job／sex／action，逐檔 hash 版本；涵蓋未穿戴物品 |
| 道具詳情與卡片圖 | 歷史 schema 的 item-icon／card-art 語意 | 保留語意區別；collection art 欄位相容性列後續查核，不據歷史記憶宣稱已完成 |
| 素材抽取與覆蓋同步 | assets:dashboard:sync-coverage、assets:index:dashboard-items | 先補依賴；會產生輸出與讀取 inventory 的操作另列實際副作用 |
| CI／本機驗證 | test:ro-asset-index | 當前 package.json 有入口但目標缺檔；main 的 scripts 命令集合另行整合，不原封沿用當前 package.json |
| 素材發布 | 私有 package／hash manifest／現行 release gate | 本 skill 提供來源資料，不繞過既有發布與容量 gate；不觸發部署 |

## 報告二：素材分類

### 分類原則與合計

分類是保存建議，沒有執行 git add、LFS import、上傳或刪除素材。

| 分類 | 實例數 | bytes | MiB |
| --- | ---: | ---: | ---: |
| 該進 Git | 21 | 372433 | 0.355 |
| 該進 LFS 或外部儲存 | 208 | 47163865 | 44.979 |
| 可以丟，附表且附條件 | 78 | 8655768 | 8.255 |

- **Git 21 筆**：6 個應用圖示／SVG／設定與 15 個寵物來源 manifest。文字來源、hash 與參數適合 code review，4 個 PNG 合計尺寸小，涵蓋入口圖示及標誌來源，無需只因二進位就引入 LFS。已有相同 blob 的檔案復用既有內容；manifest 的絕對路徑與來源授權標籤在實際入庫前確認。此分類不替使用者裁定再散布權。
- **LFS／外部 208 筆**：124 個寵物圖像、3 個 BBOnline 封包、78 個地圖 .gz 副本、3 個 MP3。優先現有私有儲存及 content hash 索引；公開 repository 的 LFS 不作為私有授權素材的保存方案。需要版本化且具保存／散布授權的來源才選私有 LFS。未確認權利或 rebuild 的檔案保留現有位元組。
- **主表 229 筆中，可以丟為 0**。附表 78 個 .bin 全部由同目錄 .gz 解壓逐位元重建，列作可丟候選。實際清理仍需該 worktree owner 確認無活動 reader／工作依賴，保留 .gz 並確認使用前生成步驟；本輪沒有檢查 runtime 活動，也沒有刪檔。
- SHA256 相同不代表路徑可刪。兩組 map worktree 有相同內容副本，三個 BBOnline 封包亦同內容，但尚未核定共享路徑與 consumer，全部保留；舊寵物／預覽圖也未因「舊版」直接丟棄。
- 寵物來源：兩份 bulbasaur manifest 共 7 筆來源路徑目前不存在；其餘存在性不是重建 PASS。build-ro-style-pets.py 與 build-ro-rig-pets.py 已找到，未執行。
- 4 個 app-icon 檔在實際遠端 codex/app-icon-20261010（85fc947c3b0fd3ceb48c33e5047b6226e0f3b6bd）有對應內容；原始 logo PNG／SVG 的精確產製鏈尚未驗證。

### 路徑根目錄

表中「根＋相對路徑」唯一決定實體檔案；相同相對路徑分屬不同根時分開計數。

| 根 | 完整目錄 |
| --- | --- |
| R1 | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/` |
| R2 | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-hunt-settings-v3/` |
| R3 | `C:/Users/Administrator/.codex/visualizations/2026/10/07/01a11628-d21f-7b01-a63d-48aac279a41a/refine-web-source-0b5/` |
| R4 | `C:/Users/Administrator/.codex/worktrees/forge-brothers-refine-v1/terminal-arpg/` |
| R5 | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/` |
| R6 | `C:/Users/Administrator/.codex/worktrees/ro-style-bgm-playlist-v1/terminal-arpg/` |
| R7 | `C:/Users/Administrator/.codex/worktrees/ui-background-theme-v1/terminal-arpg/` |

### 主表：229 個檔案實例

Git 可達欄的「遠端追蹤 ref」只代表本機已保存的遠端歷史可達；未證實者維持 UNKNOWN，不據此宣稱伺服器完全沒有該內容。

| 編號 | 根 | 相對路徑 | bytes | 分類 | 用途與保留理由 | Git 證據 | SHA256 |
| --- | --- | --- | ---: | --- | --- | --- | --- |
| A001 | R1 | `ops/ro-stack/dashboard/app-icon/apple-touch-icon.png` | 25936 | 該進 Git | iOS 主畫面圖示；index.html 直接引用 | 遠端追蹤 ref 可達 | `1ece0cd8e543c4e1cf270971029e458598a7c48931a9f86077696987e8ca45e4` |
| A002 | R1 | `ops/ro-stack/dashboard/app-icon/g8land-logo.png` | 79584 | 該進 Git | 專案標誌點陣來源；保留原檔 | 未證實遠端可達 | `f25404b16a228d87099e2b354c8af3a5d0542727cfba36232221b74164e4c830` |
| A003 | R1 | `ops/ro-stack/dashboard/app-icon/g8land-logo.svg` | 3581 | 該進 Git | 專案標誌向量來源；PNG 重建鏈未驗證 | 未證實遠端可達 | `d571d62c1c67d964a9bc1c37d469a61d2873fd4f46a061303891d1e9b6b6d4df` |
| A004 | R1 | `ops/ro-stack/dashboard/app-icon/icon-192.png` | 25198 | 該進 Git | Web app 192 圖示；manifest 引用 | 遠端追蹤 ref 可達 | `15517d32468fab3387d676cc71a2f60e44ddd247516c48806e42d914f4971f98` |
| A005 | R1 | `ops/ro-stack/dashboard/app-icon/icon-512.png` | 62320 | 該進 Git | Web app 512 圖示；manifest 引用 | 遠端追蹤 ref 可達 | `b53683282c9c57c5a0ec9052c0e7117b080b1126b2b4371f56a7f47d9e7b5aa4` |
| A006 | R1 | `ops/ro-stack/dashboard/app-icon/manifest.json` | 454 | 該進 Git | Web app 名稱、色彩與 192／512 圖示路徑 | 遠端追蹤 ref 可達 | `3f2714b2fd9927daa7e0b4054ee45eb0c262bb3fc09d1095901ad9ae83798ef7` |
| A007 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/angry.webp` | 15508 | LFS／外部 | blastoise 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `57c67a250fd7f92d5ae7174e466fbbe58731c42307c8f1f4cf3557dbb1eb704b` |
| A008 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/happy.webp` | 9778 | LFS／外部 | blastoise 高興；現行 ro-v2 renderer | 未證實遠端可達 | `e4b894582e4926819cec32647d0befaaf8985aa17db6437bdae9ae1ae8a2ab03` |
| A009 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/idle.webp` | 4958 | LFS／外部 | blastoise 待機；現行 ro-v2 renderer | 未證實遠端可達 | `981679faab3541796e4d21aa185af8d27c77caae75621e95e3df3e4b7a84cdb3` |
| A010 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/manifest.json` | 5579 | 該進 Git | blastoise 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `4a04d131f85ff3df3e566512da967db2a41159d851e99d7823277c62aeda1206` |
| A011 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/pant.webp` | 5354 | LFS／外部 | blastoise 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `002413a72cb94035749f91d6bffedd2d38ddfe4e747bb41ed5c9ba4550a89509` |
| A012 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/play.webp` | 8648 | LFS／外部 | blastoise 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `a303672ec85f6bd411530101fb569c58fb0507d0eae592c989257a68dc6472c9` |
| A013 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/run.webp` | 5382 | LFS／外部 | blastoise 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `36fa57956b750b22cd4f11628212ca67924d11997b387dc0156914ff501e1e7c` |
| A014 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/sad.webp` | 19570 | LFS／外部 | blastoise 難過；現行 ro-v2 renderer | 未證實遠端可達 | `6b8a5d67706f17b43407034d6e3837b38bbfab97b52c63f5181bd81cd3291064` |
| A015 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/sleep.webp` | 16918 | LFS／外部 | blastoise 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `0fedf35a6266c0c50fd47eb9f75452cddc660bbbcebfde3a66ef9161d43faf4e` |
| A016 | R1 | `ops/ro-stack/dashboard/assets/pets/blastoise/ro-v2/walk.webp` | 5054 | LFS／外部 | blastoise 走路；現行 ro-v2 renderer | 未證實遠端可達 | `756a8580b51c9f0a1badf4e373aedfc35ec0394a682c7eb0d9e333c3e5343483` |
| A017 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/authored-directions.grok-preview.webp` | 4592 | LFS／外部 | bulbasaur 方向預覽；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `971d6d61bd1a45b63c1c7664722b966314561fd38c024f83c71dfb5328238545` |
| A018 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/authored-directions.webp` | 5276 | LFS／外部 | bulbasaur 方向預覽；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `017a388eed7e5551913ba384b28d9737b79fd3857790b0556ed3e230be19bcd1` |
| A019 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/happy.webp` | 19402 | LFS／外部 | bulbasaur 高興；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `ec0598435dde55f02c9babe3d6446b52dd1ca2ebcee67c16b2e9bfd9679f11a8` |
| A020 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/idle.webp` | 10414 | LFS／外部 | bulbasaur 待機；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `31b717c5694d75f97f8eef725f71b44aa6e0beb9de73aaa28d25c4c8aa8dc7df` |
| A021 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/manifest.json` | 89963 | 該進 Git | bulbasaur 來源、hash、動畫參數；舊版／預覽／來源，保留證據 | main 同內容 | `8cbe840a6ee7a783c1ed0dfc3f90ed9c1909ed8f0ba11d2050b7265a7822f8b3` |
| A022 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/pant.webp` | 12884 | LFS／外部 | bulbasaur 喘氣；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `93b1019b555fc541d102c6f6c00236c33717b3c2cc2c696c297607092702bd91` |
| A023 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/run.webp` | 21160 | LFS／外部 | bulbasaur 跑步；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `a63d3232c810a75e2690df69cffa0d8caca50bc44c1cc6f104d61fbfa4afa8f0` |
| A024 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/sleep.webp` | 9286 | LFS／外部 | bulbasaur 睡覺；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `704957101c2853e80a471babf4c82992660eaace14c6d36a715f7d48b5257170` |
| A025 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/grok-v1/walk.webp` | 15006 | LFS／外部 | bulbasaur 走路；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `f7e05fe74042bc22b7c9df84f8ef57e1bb287ac9745fe335d1564bd92fb77ec9` |
| A026 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/happy.webp` | 14866 | LFS／外部 | bulbasaur 高興；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `a84aa3750882ca8b30bbc167e78a989c142b9b6ade7a7dd6d2e7506d20a1d088` |
| A027 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/idle.grok-preview.webp` | 8458 | LFS／外部 | bulbasaur 待機；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `ea5881f4e87f13f7bd1dac5be8d878a1359cc0675eb3684976ede17da47173e7` |
| A028 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/idle.webp` | 13508 | LFS／外部 | bulbasaur 待機；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `e44fda8101566532b1d3547a0280f301218a1339ecfd93a8b8a1bdb3eba9c662` |
| A029 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/manifest.json` | 10826 | 該進 Git | bulbasaur 來源、hash、動畫參數；舊版／預覽／來源，保留證據 | main 同內容 | `513130e71cbd08fe21faa02b0425a1c1ad82ae8d9fc4e7474559b15004dd49dc` |
| A030 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/angry.webp` | 10844 | LFS／外部 | bulbasaur 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `58b71b6e2dfc792002c3f816d0b638b756f5942a15336d026569f2de8cbcfdd2` |
| A031 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/happy.webp` | 6988 | LFS／外部 | bulbasaur 高興；現行 ro-v2 renderer | 未證實遠端可達 | `13156ebd350e45d8c285e37d1a8f4e12b813028d8809dd2e95c1377693de4d31` |
| A032 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/idle.webp` | 3394 | LFS／外部 | bulbasaur 待機；現行 ro-v2 renderer | 未證實遠端可達 | `9d09187d25c09ff26b7e8f3e5c1c3f02d2ebcd509639f8a2db95badf702d52cb` |
| A033 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/manifest.json` | 5588 | 該進 Git | bulbasaur 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `5dacb76f3145ea9179dac65ae39240767da2c364024896d9ee82b2407e7141ad` |
| A034 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/pant.webp` | 4152 | LFS／外部 | bulbasaur 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `bccf947da0a226b88a73a0972be36bea1a14ad294d25bfa440b0eb8afb1674ec` |
| A035 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/play.webp` | 6970 | LFS／外部 | bulbasaur 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `43e7007cdd1b34253546809668632f6f44a349b2ed9aaff2f69c60cfd1e150cd` |
| A036 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/run.webp` | 3644 | LFS／外部 | bulbasaur 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `ff8a98e66e038d53a9e00bf6b34203dcd5c01513c30f8aa4dbd81ecb6f4394bb` |
| A037 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/sad.webp` | 14556 | LFS／外部 | bulbasaur 難過；現行 ro-v2 renderer | 未證實遠端可達 | `05f18f64a015363d1f18ba3e89026e9ab109ec3397a346cbf3e586b119fd7562` |
| A038 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/sleep.webp` | 12166 | LFS／外部 | bulbasaur 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `39c484c78246fcdd7197422a4d5316c160fece05b984d7863372bc3ad57a2902` |
| A039 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/ro-v2/walk.webp` | 3656 | LFS／外部 | bulbasaur 走路；現行 ro-v2 renderer | 未證實遠端可達 | `fd92f6e2ec463630a68fe5ffa4b5ec1ca315bce42fe3d579d593a3c41b014899` |
| A040 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/shadow.png` | 592 | LFS／外部 | bulbasaur 陰影；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `fd636bd78721dacc62755034610cc3897f049db5b1e212ceb6a141508b8f54ef` |
| A041 | R1 | `ops/ro-stack/dashboard/assets/pets/bulbasaur/walk.webp` | 12844 | LFS／外部 | bulbasaur 走路；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `506f36c15612e0a3c1b58c3e36799200f79cfecceee3704fcdd6d1c97aa4206f` |
| A042 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/angry.webp` | 20266 | LFS／外部 | charizard 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `779634d40d2b6667ba80a8c13fed8767045d266bf7e899f05d63927ace35bc57` |
| A043 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/happy.webp` | 12258 | LFS／外部 | charizard 高興；現行 ro-v2 renderer | 未證實遠端可達 | `20d3c5a3e06161090ba648a145b85b5d99a3bdf29b231b9356354df01d6dbe8a` |
| A044 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/idle.webp` | 7458 | LFS／外部 | charizard 待機；現行 ro-v2 renderer | 未證實遠端可達 | `1cecc365dc95aa4771639df97850ec06a83e83e89bb65419eb8c18163f1ac9f4` |
| A045 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/manifest.json` | 5773 | 該進 Git | charizard 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `03048c80468dfc9277606ad3c3b9270438940fa973e326a004fb9a52dc65ecbb` |
| A046 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/pant.webp` | 6922 | LFS／外部 | charizard 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `8c92e4bb064b9a3d2a77f8de4f497c681a65422641f6bd93ae30c9540cbb7ff1` |
| A047 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/play.webp` | 10494 | LFS／外部 | charizard 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `c13ab3888dfb6733d42e1d83d8acb671aa2bc371caa8f2f6a02ea7debe8f8369` |
| A048 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/run.webp` | 6646 | LFS／外部 | charizard 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `533d2929bd2f4506e765034de5a78572e53859d8db829cc03b133c6d39dd383c` |
| A049 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/sad.webp` | 26288 | LFS／外部 | charizard 難過；現行 ro-v2 renderer | 未證實遠端可達 | `54cc5b03b072f2eeabcb005c1b3a2b0f2cef9434c12e463ba4a5caa94d5bc296` |
| A050 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/sleep.webp` | 22712 | LFS／外部 | charizard 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `5edb9eb2cee625dee9638602bd2c1a4841bf120711d625bcfe990c7c3822cff4` |
| A051 | R1 | `ops/ro-stack/dashboard/assets/pets/charizard/ro-v2/walk.webp` | 6700 | LFS／外部 | charizard 走路；現行 ro-v2 renderer | 未證實遠端可達 | `af5625208b5c98e7cf79f86f6ae2f84261c07b4199b4b59df6eb223555243a96` |
| A052 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/angry.webp` | 8746 | LFS／外部 | charmander 生氣；小火龍舊版，保留來源 | 未證實遠端可達 | `41609dd52df375c603328436804ef9bc96518e982762fa46ebfa1c64a4eee96a` |
| A053 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/happy.webp` | 6102 | LFS／外部 | charmander 高興；小火龍舊版，保留來源 | 未證實遠端可達 | `a1ddcfce7584031a11238fcf75d216edd217999c94ceed1962567707d5a254ae` |
| A054 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/idle.webp` | 2736 | LFS／外部 | charmander 待機；小火龍舊版，保留來源 | 未證實遠端可達 | `9732fa2e97e945af5ed00b10afcec21880b14dfe261674ae17be2d30ade70a16` |
| A055 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/manifest.json` | 5580 | 該進 Git | charmander 來源、hash、動畫參數；小火龍舊版，保留來源 | 未證實遠端可達 | `b908f37999e4ed7b4eace5e71b932016fd7f557799a113a9e3a93caf0262b93e` |
| A056 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/pant.webp` | 3496 | LFS／外部 | charmander 喘氣；小火龍舊版，保留來源 | 未證實遠端可達 | `974294d644cfb2010279ad39ec3288146667ad715b0af31668ea7ac89d502de0` |
| A057 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/play.webp` | 5786 | LFS／外部 | charmander 玩耍；小火龍舊版，保留來源 | 未證實遠端可達 | `1d3a419d029c242f7e80d59162481a924124eb9304e24e6b848a0fbd5e594bdc` |
| A058 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/run.webp` | 3114 | LFS／外部 | charmander 跑步；小火龍舊版，保留來源 | 未證實遠端可達 | `107618e7214976ef9c03be750cb2cce5c283e43de07410b42752ba8ea3b30547` |
| A059 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/sad.webp` | 11030 | LFS／外部 | charmander 難過；小火龍舊版，保留來源 | 未證實遠端可達 | `c0da71b1acbd29d9e4d33d5d4b95402ba2ca731dc8868639ef4672142adf8af5` |
| A060 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/sleep.webp` | 9332 | LFS／外部 | charmander 睡覺；小火龍舊版，保留來源 | 未證實遠端可達 | `1ba970e166064181afa677986160ab67bdbd2e8f18b13594e16b9961b73a9625` |
| A061 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v2/walk.webp` | 3072 | LFS／外部 | charmander 走路；小火龍舊版，保留來源 | 未證實遠端可達 | `edd32b28b1b5440079a4cf4880a4ff3b492d5d70a7ad431a70e846a12088941d` |
| A062 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/angry.webp` | 16432 | LFS／外部 | charmander 生氣；小火龍現行 renderer | 未證實遠端可達 | `9168d8b71803cda760483e748340bc64293925ef263bbcd10fa464586be2ff35` |
| A063 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/happy.webp` | 21524 | LFS／外部 | charmander 高興；小火龍現行 renderer | 未證實遠端可達 | `cb304bf79675f140baa11191ff4d7c6d5ae95564aec9251986956faafa913c48` |
| A064 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/idle.webp` | 16276 | LFS／外部 | charmander 待機；小火龍現行 renderer | 未證實遠端可達 | `0d1aaee17b4a1e323b251b23258875476315b3eff0f51c6bd3768b40199eca8b` |
| A065 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/manifest.json` | 5666 | 該進 Git | charmander 來源、hash、動畫參數；小火龍現行 renderer | 未證實遠端可達 | `d7cabb9080f8865d33f3cac5e5e7d647ff26f259048ce796789dfed0aeeec629` |
| A066 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/pant.webp` | 7834 | LFS／外部 | charmander 喘氣；小火龍現行 renderer | 未證實遠端可達 | `610019580e92d30ed69ff9f795223faa45df3a4180c42112c9f5deb5fa2b0762` |
| A067 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/play.webp` | 13304 | LFS／外部 | charmander 玩耍；小火龍現行 renderer | 未證實遠端可達 | `7b255e904eef04382baf15264d121b9c1ac76e45d4b8482069dbb359551a0184` |
| A068 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/run.webp` | 15748 | LFS／外部 | charmander 跑步；小火龍現行 renderer | 未證實遠端可達 | `b6c7b25664165305cd19c176e237708142dfce02c529953569a7fdf5f1f94612` |
| A069 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/sad.webp` | 20394 | LFS／外部 | charmander 難過；小火龍現行 renderer | 未證實遠端可達 | `403a4b945a2e2c26719d09210f1c8c2bad082c2733fc8e1a62a9d85454258930` |
| A070 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/sleep.webp` | 17780 | LFS／外部 | charmander 睡覺；小火龍現行 renderer | 未證實遠端可達 | `9fb8f8fdd1ab1e4d8f33079e73845f3bd539014e21afe20c6b336aa3d6891b50` |
| A071 | R1 | `ops/ro-stack/dashboard/assets/pets/charmander/ro-v3/walk.webp` | 15566 | LFS／外部 | charmander 走路；小火龍現行 renderer | 未證實遠端可達 | `158edb62836943d9695e9f2023b7de24583259fc8de86584dd39c8e6d24a3620` |
| A072 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/angry.webp` | 10578 | LFS／外部 | charmeleon 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `d0f1227bae286f85fdf99820fb88642a1b8620d15725733e3b99cbc85f8a94d9` |
| A073 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/happy.webp` | 6964 | LFS／外部 | charmeleon 高興；現行 ro-v2 renderer | 未證實遠端可達 | `f8f0383d5c720c5bb7e50e00fe568b5a9635f438293806d34f441c91a60cce46` |
| A074 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/idle.webp` | 3678 | LFS／外部 | charmeleon 待機；現行 ro-v2 renderer | 未證實遠端可達 | `d29270231810a5545f18d6210c713f9d9faab23c19acafad3b114541c920bb89` |
| A075 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/manifest.json` | 5676 | 該進 Git | charmeleon 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `215a574a493c897645486c70f5c924ec9cb553e0d0e0a30b63814c8686dcc4fc` |
| A076 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/pant.webp` | 3916 | LFS／外部 | charmeleon 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `bc9a3fafec7aef93271a84da7d3b82ae985b002332686a97b429027fa91caaa8` |
| A077 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/play.webp` | 6952 | LFS／外部 | charmeleon 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `143ca6552b7f971aa5c5f6b081afac07935848e074ecbf8242b775dd057c8efb` |
| A078 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/run.webp` | 3744 | LFS／外部 | charmeleon 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `efa235fc63b6e01f7db8dcc7f708e0dd26f25eade6d9de213030a97b0049f9fc` |
| A079 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/sad.webp` | 13316 | LFS／外部 | charmeleon 難過；現行 ro-v2 renderer | 未證實遠端可達 | `7e1dd334791b8b59596ad1966a52ff10635cf36cb79d02dddef7ea128cb3a23e` |
| A080 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/sleep.webp` | 11664 | LFS／外部 | charmeleon 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `30cc7afcc6eaf95678ecfdff9fa7db66b4f046774e37ed6f80e5c48d611ba49d` |
| A081 | R1 | `ops/ro-stack/dashboard/assets/pets/charmeleon/ro-v2/walk.webp` | 3890 | LFS／外部 | charmeleon 走路；現行 ro-v2 renderer | 未證實遠端可達 | `5d66bbe1afefadf80ce1780e7e48b7f9eebe117c87aba00fad152a8182c644ea` |
| A082 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/angry.webp` | 11866 | LFS／外部 | ivysaur 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `3a1c84b8bc176d1b6cf0584b7eca30e76341e50cc987ebcd7314d6be90e1b8fe` |
| A083 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/happy.webp` | 7560 | LFS／外部 | ivysaur 高興；現行 ro-v2 renderer | 未證實遠端可達 | `0ad9ea37d32931e2baffe747ff91862a6e4ff08cde6cf6cc855e0d829d53ad29` |
| A084 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/idle.webp` | 4164 | LFS／外部 | ivysaur 待機；現行 ro-v2 renderer | 未證實遠端可達 | `34a2a776df4778a7abed6550be4bda48c07d5f8edaf224172e0e933e00f08ba9` |
| A085 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/manifest.json` | 5578 | 該進 Git | ivysaur 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `626bb502979c49c1537ae7a4609e03b6a274d1ad962d34055cbebe56a4ce3751` |
| A086 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/pant.webp` | 4476 | LFS／外部 | ivysaur 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `6de52c429c72cb30443b83462a657426690098330c7a92a57b23920c8312a20f` |
| A087 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/play.webp` | 7328 | LFS／外部 | ivysaur 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `88f9a7a360d79b663335e4d58b34333d7c5ba03fce8bb5ee29b9d1bcd4b32023` |
| A088 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/run.webp` | 4062 | LFS／外部 | ivysaur 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `9255da949441cbd00722a7b92d2e469ffbc8bc65f9a41fdd20acb2e848437762` |
| A089 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/sad.webp` | 15434 | LFS／外部 | ivysaur 難過；現行 ro-v2 renderer | 未證實遠端可達 | `d1ba03bf1a6d259f30aacf72cb2a157033be01b1cd2c8f6f188d18c83f7a5b93` |
| A090 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/sleep.webp` | 13068 | LFS／外部 | ivysaur 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `8b6486eb6502bdc633867f50b53a014a6bb38086f9139cf43326cf16970ed57f` |
| A091 | R1 | `ops/ro-stack/dashboard/assets/pets/ivysaur/ro-v2/walk.webp` | 3946 | LFS／外部 | ivysaur 走路；現行 ro-v2 renderer | 未證實遠端可達 | `e4fc078af0d888d2fca615f7a60707304bad1fc2dcdf23d9f3167d6187e91b69` |
| A092 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/angry.webp` | 7480 | LFS／外部 | pikachu 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `56af0627ada0f6c396c36e718cd8f85b8540d1e800df5fbc582e888051bf5950` |
| A093 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/happy.webp` | 5452 | LFS／外部 | pikachu 高興；現行 ro-v2 renderer | 未證實遠端可達 | `7860282078d4258289fccbff17369f78dbfcabdcf710f4f4d4ba18c955360f2d` |
| A094 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/idle.webp` | 2526 | LFS／外部 | pikachu 待機；現行 ro-v2 renderer | 未證實遠端可達 | `c9575766e0db12b41ff7c28fdadb8601444b4efb0a31c293f97184e352a7883b` |
| A095 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/manifest.json` | 5674 | 該進 Git | pikachu 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `6b1fe452623387add07c3c319289df9ec2db5a9beda2b3e0e373d9f19196b8b2` |
| A096 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/pant.webp` | 2986 | LFS／外部 | pikachu 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `4cccfed9d5d6e487716a54b8a7b54865ecd57152eba7b832ab5e40b8e6f67bd7` |
| A097 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/play.webp` | 5326 | LFS／外部 | pikachu 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `37f89551a6394040f7f59bf7eee35ff39e1be208f97e0a2aed8ddc151d109e4d` |
| A098 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/run.webp` | 2618 | LFS／外部 | pikachu 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `a96262e3e2d2f8f875ba06ad62c20878f26d8bf366ee29b2f1b21a19a1ce89cc` |
| A099 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/sad.webp` | 9616 | LFS／外部 | pikachu 難過；現行 ro-v2 renderer | 未證實遠端可達 | `59411dc522124f20639889c8fa29b3b88af24615224c11f5d1b3bd2bcec85bb1` |
| A100 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/sleep.webp` | 8278 | LFS／外部 | pikachu 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `368e2837715988775e8053ea28736e1d092af02be4ee8cb74b9dba768b17406a` |
| A101 | R1 | `ops/ro-stack/dashboard/assets/pets/pikachu/ro-v2/walk.webp` | 2808 | LFS／外部 | pikachu 走路；現行 ro-v2 renderer | 未證實遠端可達 | `626c77ee9375f28194c30d8399b7ff3cb2f13299eb426b710193177151481967` |
| A102 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/angry.webp` | 8992 | LFS／外部 | squirtle 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `15236474a6ba84b274290978730b7c470d7822260044acf01d47eafbb6dcf7b1` |
| A103 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/happy.webp` | 5884 | LFS／外部 | squirtle 高興；現行 ro-v2 renderer | 未證實遠端可達 | `0a89fde5df301511c0795116083c3c29ee0ea00f336fd541d2691abed64c2b1b` |
| A104 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/idle.webp` | 3110 | LFS／外部 | squirtle 待機；現行 ro-v2 renderer | 未證實遠端可達 | `5a0841fdd33e3a70589d987e9065325e5c42858f6136dfdf4392dd86109731e4` |
| A105 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/manifest.json` | 5579 | 該進 Git | squirtle 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `de55d75662c7ffab2380c22e570b62ac44521aded9ebf3f76812f1a740991f02` |
| A106 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/pant.webp` | 3424 | LFS／外部 | squirtle 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `0b54731ac1249707ab77d6628075b0edfe50e4699a32a6324f8fd6a1f81c70a5` |
| A107 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/play.webp` | 6226 | LFS／外部 | squirtle 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `c744c3ddabb599b5f8304cecd62056d874a51e3c3e665d2992b7aaeee4e32a64` |
| A108 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/run.webp` | 3158 | LFS／外部 | squirtle 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `4df9ff019e74dccb3d141fd2720318e5e4ab1473669b2b0567d09a1f3fd27ef0` |
| A109 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/sad.webp` | 11396 | LFS／外部 | squirtle 難過；現行 ro-v2 renderer | 未證實遠端可達 | `a5bf63a26c561dd22389c39a7f89242d01ca880f4f99f5530d8934e31274e976` |
| A110 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/sleep.webp` | 9808 | LFS／外部 | squirtle 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `2bfaf1462e9adb1aa51f59db24969edb6b0583cce5498156225ab7e585f8d593` |
| A111 | R1 | `ops/ro-stack/dashboard/assets/pets/squirtle/ro-v2/walk.webp` | 3304 | LFS／外部 | squirtle 走路；現行 ro-v2 renderer | 未證實遠端可達 | `97e5736648b6c6b1e0d90a4eec1a5f75da4b0564138d530db2c4f67f2f0c5b38` |
| A112 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/happy.webp` | 42222 | LFS／外部 | terasoid 高興；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `a7edc8734685e68edef838ea8ed16a54cb17f41750dba2ebba30882502ccd090` |
| A113 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/idle.webp` | 41904 | LFS／外部 | terasoid 待機；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `f5247e26d72b359d1f9ea87dce05a245be82f47864a2ce07d0a961f1f6aec82a` |
| A114 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/manifest.json` | 6691 | 該進 Git | terasoid 來源、hash、動畫參數；舊版／預覽／來源，保留證據 | 未證實遠端可達 | `79a86c76f018880ae4f0d6cbe071130b5234727ab26bf4ca7e9e8d1e49f81dd0` |
| A115 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/angry.webp` | 43342 | LFS／外部 | terasoid 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `dc199c178b4dc65cc1056868a0ee153ab94a8f347ffef8808a8955d83f0e02ff` |
| A116 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/happy.webp` | 47208 | LFS／外部 | terasoid 高興；現行 ro-v2 renderer | 未證實遠端可達 | `e8ba1ad01443e1ff494fb0043188f42ec13fcaf74a5a495bed5dbaf859e70579` |
| A117 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/idle.webp` | 43264 | LFS／外部 | terasoid 待機；現行 ro-v2 renderer | 未證實遠端可達 | `1bb48eafd496c19f1be4eb87fb32f5f971c01bf8b20043829e1178e6e6e6e334` |
| A118 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/manifest.json` | 6026 | 該進 Git | terasoid 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `df9b8cecf88181600ccb0f61ba6fd0519375324f7343b263e2eb9c64c1dd237e` |
| A119 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/pant.webp` | 12242 | LFS／外部 | terasoid 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `d66be0c8accf0ed86be629dd950bdfd7c63c61733be5660723dbf7b19100c104` |
| A120 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/play.webp` | 25890 | LFS／外部 | terasoid 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `302586b1c0b54d2f5947baa2fdcd6d7a1fe3e7cdbcc8251dfa3e49ae1a5ef7f5` |
| A121 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/run.webp` | 41068 | LFS／外部 | terasoid 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `43583ee90a50f3450b896ef6994f5d6ac5409994ec52e84b0e6b225eace2b205` |
| A122 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/sad.webp` | 55076 | LFS／外部 | terasoid 難過；現行 ro-v2 renderer | 未證實遠端可達 | `ae8a753e970f78630eeaa239b56f74954220595e41d9c56b494ef6d0f8afe5b5` |
| A123 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/sleep.webp` | 49396 | LFS／外部 | terasoid 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `f0f3ccdfdf0cbcdf71762250e835cbf1a6f1223f731d644d2d272e0f19970239` |
| A124 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/ro-v2/walk.webp` | 41198 | LFS／外部 | terasoid 走路；現行 ro-v2 renderer | 未證實遠端可達 | `dd7e3ff44a475d58a17e7f7c1bd40ac4f9a8f81976261ee9d8b7f6ffb5cebe1b` |
| A125 | R1 | `ops/ro-stack/dashboard/assets/pets/terasoid/walk.webp` | 40074 | LFS／外部 | terasoid 走路；舊版／預覽／來源，保留證據 | 遠端追蹤 ref 可達 | `a72af666c7d9f6a63e6e904d641fccef545292d62dbe965a7a937624d78a25a1` |
| A126 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/angry.webp` | 16456 | LFS／外部 | venusaur 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `e184f23119ad011ddad1ce0af1f3d557a21c53da341944253ffc246ac4ac107e` |
| A127 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/happy.webp` | 9710 | LFS／外部 | venusaur 高興；現行 ro-v2 renderer | 未證實遠端可達 | `e352749f9cc221127909a43bccc480211a07ed2d0d128fa3890de7044e13511b` |
| A128 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/idle.webp` | 5202 | LFS／外部 | venusaur 待機；現行 ro-v2 renderer | 未證實遠端可達 | `06fb690e4d0fb2d49e626ee572dd19277e6ed82a29cec2fd34a14e4ab59dafce` |
| A129 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/manifest.json` | 5582 | 該進 Git | venusaur 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `d9f16894ecf55ff188026c8af66b11d94bf49ce690344c8d7ee0133c486b07ef` |
| A130 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/pant.webp` | 5342 | LFS／外部 | venusaur 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `f75b1f1c48af4f059e15fc9387412a772baadcfe9c6fb2fd79cfb9d543907754` |
| A131 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/play.webp` | 8502 | LFS／外部 | venusaur 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `6aff893d90e4a11ffcea5624d588c5952e6ffe713b1e27be6a9926a9a111d548` |
| A132 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/run.webp` | 5338 | LFS／外部 | venusaur 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `4579ef8b90d9a78f31bbc442888c2d4aa203dec16caea7ef508a2f798b9ea917` |
| A133 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/sad.webp` | 20912 | LFS／外部 | venusaur 難過；現行 ro-v2 renderer | 未證實遠端可達 | `a3c675f1454854591081b841b25dbfb48a345fd1edd56de56b3aa05ba301e837` |
| A134 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/sleep.webp` | 18228 | LFS／外部 | venusaur 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `744aeea4aa31015b94106b957283a4e4d014c0eb651c3f165870f3686927d35c` |
| A135 | R1 | `ops/ro-stack/dashboard/assets/pets/venusaur/ro-v2/walk.webp` | 5282 | LFS／外部 | venusaur 走路；現行 ro-v2 renderer | 未證實遠端可達 | `4fbf3944f9ff0e7a688de2cfbe3f4bc3b69e0d051083a18af880245308d589ba` |
| A136 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/angry.webp` | 11264 | LFS／外部 | wartortle 生氣；現行 ro-v2 renderer | 未證實遠端可達 | `b368ed8e47779ef94f1fce9cebf998bda94ae7fc472016f9a956876bc6f415e6` |
| A137 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/happy.webp` | 7484 | LFS／外部 | wartortle 高興；現行 ro-v2 renderer | 未證實遠端可達 | `0eb9645bbaf6cff22cbfe7234d9f5461e0fc116d319d83f15fc5e3eec44f9ffa` |
| A138 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/idle.webp` | 4012 | LFS／外部 | wartortle 待機；現行 ro-v2 renderer | 未證實遠端可達 | `93eb48ab7eeebf3a47cd06816d67f0b6926dbd79e9d62b3069ea0c20d7724980` |
| A139 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/manifest.json` | 5579 | 該進 Git | wartortle 來源、hash、動畫參數；現行 ro-v2 renderer | 未證實遠端可達 | `49629b8fc0bac403c923173f8d4daef1524cc22252642f456ebed9894e924daf` |
| A140 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/pant.webp` | 4102 | LFS／外部 | wartortle 喘氣；現行 ro-v2 renderer | 未證實遠端可達 | `d213bcfea0383bf942d2eea724b19c93c7e6190dbb92f13b92339623b94073f1` |
| A141 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/play.webp` | 6738 | LFS／外部 | wartortle 玩耍；現行 ro-v2 renderer | 未證實遠端可達 | `88d495ffa09e19dd1828ffd7df97bb6359bbfc52ac59d2f853911d316c491d75` |
| A142 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/run.webp` | 3918 | LFS／外部 | wartortle 跑步；現行 ro-v2 renderer | 未證實遠端可達 | `8a202c1a60250d0543e87931cb769cea1e5eede2832397ddf5f41cc35334e0b5` |
| A143 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/sad.webp` | 14232 | LFS／外部 | wartortle 難過；現行 ro-v2 renderer | 未證實遠端可達 | `9810d3fa0bbfde1b49e122c065166d851734fa05e58f528353dd827613f3618b` |
| A144 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/sleep.webp` | 12242 | LFS／外部 | wartortle 睡覺；現行 ro-v2 renderer | 未證實遠端可達 | `89e878d99b08bf695817bbad5800ff3a92bd939b2bda664d29e1ba7e0a92f75b` |
| A145 | R1 | `ops/ro-stack/dashboard/assets/pets/wartortle/ro-v2/walk.webp` | 3848 | LFS／外部 | wartortle 走路；現行 ro-v2 renderer | 未證實遠端可達 | `fc50cd667504d95aafca2761522c920ab94ac34ab5e0e0227649489c6beef55b` |
| A146 | R2 | `public/ro/client/effects/bbonline-card-synthesis/assets.json` | 8585565 | LFS／外部 | 卡片合成特效 resources/materials/textures 封包；產製鏈未驗證 | 未證實遠端可達 | `2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170` |
| A147 | R3 | `public/ro/client/effects/bbonline-card-synthesis/assets.json` | 8585565 | LFS／外部 | 卡片合成特效 resources/materials/textures 封包；產製鏈未驗證 | 未證實遠端可達 | `2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170` |
| A148 | R4 | `public/ro/maps/alb2trea.fld2.gz` | 617 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7f7df7b3b0f1db3300bd33e0ea387070480d687b17245ceb8d55fe238409e75c` |
| A149 | R4 | `public/ro/maps/alberta.fld2.gz` | 2146 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `c813923e04ba7a6747edea52401bd3a6a27a647be175e023f78719ad5ed3a613` |
| A150 | R4 | `public/ro/maps/aldebaran.fld2.gz` | 3192 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5d2460175826a27467f330b477bdd79955c52b5118cd340205b8756434c52882` |
| A151 | R4 | `public/ro/maps/amatsu.fld2.gz` | 2730 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `54ce54f24c10cad7041e4dd155f6ac5f7a99864d747c7845f48ed748cf282807` |
| A152 | R4 | `public/ro/maps/ayothaya.fld2.gz` | 1617 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `568c7d8a60ad47dfe94df60e148f56a231a3a1009f5fd520e10dd729ac268d43` |
| A153 | R4 | `public/ro/maps/brasilis.fld2.gz` | 4000 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `71ef7c6cc838192f59a1839b65a1473a5a0669bb32d5be75cdb6cba04f600782` |
| A154 | R4 | `public/ro/maps/cmd_fild07.fld2.gz` | 3647 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `f02e161f178bba0fc60f2d44acff3089655081cd51a698818d785be4956707a5` |
| A155 | R4 | `public/ro/maps/comodo.fld2.gz` | 4751 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `9d81b343bcc54954d1ad21659e7d41502d5501072c3b0bb2cbc4417f9d13cf15` |
| A156 | R4 | `public/ro/maps/dewata.fld2.gz` | 3377 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `a56295f00f66187453ffeb7bce3d1aa60370050928f07dd885db98d9868029e4` |
| A157 | R4 | `public/ro/maps/dicastes01.fld2.gz` | 3140 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `696ef6ebf9ec2e97ad99079b0dd76e541bf981e4edfcf71860c05db9c3fc6da6` |
| A158 | R4 | `public/ro/maps/einbech.fld2.gz` | 2161 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `ab774d109043f80405b569961254c2d263861ef08c7a7f9e5f61059ea7c360ba` |
| A159 | R4 | `public/ro/maps/einbroch.fld2.gz` | 2759 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `93d1342746960d0229eba9870874893d8c71283dba4ffa2ac8c45ad0e8ee32b6` |
| A160 | R4 | `public/ro/maps/gef_fild10.fld2.gz` | 3957 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `0454b47fe91eec1d4c80fb85fd0ad7d85eaa6d4438c2327d42225e627ef022c0` |
| A161 | R4 | `public/ro/maps/gonryun.fld2.gz` | 3070 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `edf79477ad2f52f6f7bdf4768c471b74f804056478404c87bd215dcc175b296d` |
| A162 | R4 | `public/ro/maps/harboro1.fld2.gz` | 2952 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `3c7907e23c3bd82a48ca457ab620bbdb08cf8d3d208fc6fffa7b982a6f62ada7` |
| A163 | R4 | `public/ro/maps/hugel.fld2.gz` | 2610 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `d627b4cec7b3df8d404d0f2b03df30a944260d3ed6697dcf2d0f2b4004ee2bae` |
| A164 | R4 | `public/ro/maps/icecastle.fld2.gz` | 2553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `f5f57db87038e808daea7ddeffbb0ae0c73dffbbdfaf83a8d7f0ca7327b0caca` |
| A165 | R4 | `public/ro/maps/izlu2dun.fld2.gz` | 1006 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `96637ccdfafe3721d55c1daf5ff811224899c3d56e4bcdbd1947c9df928f1a68` |
| A166 | R4 | `public/ro/maps/jor_albe.fld2.gz` | 1541 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `4521d921ab5c14683c8038f4063ac50f9b3d2d2a5c0fa1011d532f1265a66a33` |
| A167 | R4 | `public/ro/maps/jor_mbase.fld2.gz` | 3353 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `b2e440c7359b727e873a058d60d79641962844e037d3887b86c1ab088b80de1d` |
| A168 | R4 | `public/ro/maps/lasagna.fld2.gz` | 5101 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7616a1d809dbab6e50b3918488b1eb899bf2f04ba5f8db7f2f754e4d3c2e6ab1` |
| A169 | R4 | `public/ro/maps/lighthalzen.fld2.gz` | 4001 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `ea6d1d783bff32c77620cdcd653ef4edf913cb11db86f82200bc9c10c9b76669` |
| A170 | R4 | `public/ro/maps/louyang.fld2.gz` | 3589 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `eec994cc5c12d4c5244c3cbf17e1baa50cbe7ad723dcf186d50c3b907f60eb7d` |
| A171 | R4 | `public/ro/maps/malangdo.fld2.gz` | 2147 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `c65c53f90371cec0890c6eac2675c874caa3d5b0f89bae82f70c0d752adff39d` |
| A172 | R4 | `public/ro/maps/malaya.fld2.gz` | 4806 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7e4b16118a7cddb9d29775d1d700f202a92931c5d96d1bb7a3fd7153c3b26209` |
| A173 | R4 | `public/ro/maps/mjolnir_02.fld2.gz` | 4631 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `8b3f99d297305addbf5f2e421c752cf94440b7e6dc998e1d65ead00dd29573fe` |
| A174 | R4 | `public/ro/maps/mora.fld2.gz` | 1212 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `eecd76dad24b22077959afffb9655b789d3c6eb46b43412d51db6973cf308585` |
| A175 | R4 | `public/ro/maps/moscovia.fld2.gz` | 2420 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ec861bebbfd33fb65a6839fa83a57d066cb8ecb0be6eca05c5edb70e11c3876` |
| A176 | R4 | `public/ro/maps/niflheim.fld2.gz` | 4580 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `377ce79a3a3026cae25acecd283438ec604d569b8552988da05c5f8ecf26e6c1` |
| A177 | R4 | `public/ro/maps/prt_in.fld2.gz` | 1554 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `bfdd51b3fbb7c295376b6408adffeb2d5dde298cef7394259ed03b546cf66283` |
| A178 | R4 | `public/ro/maps/prt_mk.fld2.gz` | 1185 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `aa1c2be16fb31acf6a3ee6b25af836c933331cd1ffc9021c31b55df41c1fdd87` |
| A179 | R4 | `public/ro/maps/rachel.fld2.gz` | 2986 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7642c88e8c9b1debaa816fd9bebc05163d46de29684dbab3d7a00381115c95e0` |
| A180 | R4 | `public/ro/maps/tra_fild01.fld2.gz` | 553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ba9f210b86d9bba4dfa4235868d00e0904c81c23351bd94ff2058b30132045d` |
| A181 | R4 | `public/ro/maps/tra_fild02.fld2.gz` | 553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ba9f210b86d9bba4dfa4235868d00e0904c81c23351bd94ff2058b30132045d` |
| A182 | R4 | `public/ro/maps/tra_fild03.fld2.gz` | 553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ba9f210b86d9bba4dfa4235868d00e0904c81c23351bd94ff2058b30132045d` |
| A183 | R4 | `public/ro/maps/umbala.fld2.gz` | 1930 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `6a2da9cce2ba9ff9dff76a4cb05297727898b74756b2945141c51661173497b8` |
| A184 | R4 | `public/ro/maps/veins.fld2.gz` | 4318 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `a04fc034cb93f242f13d70ba775709f6f767bd57211072b5579e4960c5365af2` |
| A185 | R4 | `public/ro/maps/xmas.fld2.gz` | 3266 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `bc3ed2052df5af5b1598a673e6555d16755ed904114cb772a1fe1164b5a1ad3d` |
| A186 | R4 | `public/ro/maps/yuno.fld2.gz` | 5189 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `e01afa552848be66bc80e13c32a675e8254d667e66ef489c933bd8750ef12f0c` |
| A187 | R5 | `public/ro/client/effects/bbonline-card-synthesis/assets.json` | 8585565 | LFS／外部 | 卡片合成特效 resources/materials/textures 封包；產製鏈未驗證 | 未證實遠端可達 | `2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170` |
| A188 | R6 | `public/ro/custom/bgm/hioriyitai.mp3` | 7785835 | LFS／外部 | 自訂 BGM 錄音；不可由程式重建，保存原檔 | 未證實遠端可達 | `aa56d2489cdd88fdc50368fa7386f7b62a6a10b0e27ca9324d24cf77b6602edc` |
| A189 | R6 | `public/ro/custom/bgm/homura-the-first-take.mp3` | 5938272 | LFS／外部 | 自訂 BGM 錄音；不可由程式重建，保存原檔 | 未證實遠端可達 | `c2bfeed472c931f238320425cab2d50d5b54e4b8207fb12fb16018a715b967a5` |
| A190 | R6 | `public/ro/custom/bgm/let-it-out.mp3` | 5955019 | LFS／外部 | 自訂 BGM 錄音；不可由程式重建，保存原檔 | 未證實遠端可達 | `3f77b6404b94fa0d7fea63a836cae15bc50f96aa81b1ae25dc42478b8166def5` |
| A191 | R7 | `public/ro/maps/alb2trea.fld2.gz` | 617 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7f7df7b3b0f1db3300bd33e0ea387070480d687b17245ceb8d55fe238409e75c` |
| A192 | R7 | `public/ro/maps/alberta.fld2.gz` | 2146 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `c813923e04ba7a6747edea52401bd3a6a27a647be175e023f78719ad5ed3a613` |
| A193 | R7 | `public/ro/maps/aldebaran.fld2.gz` | 3192 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5d2460175826a27467f330b477bdd79955c52b5118cd340205b8756434c52882` |
| A194 | R7 | `public/ro/maps/amatsu.fld2.gz` | 2730 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `54ce54f24c10cad7041e4dd155f6ac5f7a99864d747c7845f48ed748cf282807` |
| A195 | R7 | `public/ro/maps/ayothaya.fld2.gz` | 1617 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `568c7d8a60ad47dfe94df60e148f56a231a3a1009f5fd520e10dd729ac268d43` |
| A196 | R7 | `public/ro/maps/brasilis.fld2.gz` | 4000 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `71ef7c6cc838192f59a1839b65a1473a5a0669bb32d5be75cdb6cba04f600782` |
| A197 | R7 | `public/ro/maps/cmd_fild07.fld2.gz` | 3647 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `f02e161f178bba0fc60f2d44acff3089655081cd51a698818d785be4956707a5` |
| A198 | R7 | `public/ro/maps/comodo.fld2.gz` | 4751 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `9d81b343bcc54954d1ad21659e7d41502d5501072c3b0bb2cbc4417f9d13cf15` |
| A199 | R7 | `public/ro/maps/dewata.fld2.gz` | 3377 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `a56295f00f66187453ffeb7bce3d1aa60370050928f07dd885db98d9868029e4` |
| A200 | R7 | `public/ro/maps/dicastes01.fld2.gz` | 3140 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `696ef6ebf9ec2e97ad99079b0dd76e541bf981e4edfcf71860c05db9c3fc6da6` |
| A201 | R7 | `public/ro/maps/einbech.fld2.gz` | 2161 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `ab774d109043f80405b569961254c2d263861ef08c7a7f9e5f61059ea7c360ba` |
| A202 | R7 | `public/ro/maps/einbroch.fld2.gz` | 2759 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `93d1342746960d0229eba9870874893d8c71283dba4ffa2ac8c45ad0e8ee32b6` |
| A203 | R7 | `public/ro/maps/gef_fild10.fld2.gz` | 3957 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `0454b47fe91eec1d4c80fb85fd0ad7d85eaa6d4438c2327d42225e627ef022c0` |
| A204 | R7 | `public/ro/maps/gonryun.fld2.gz` | 3070 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `edf79477ad2f52f6f7bdf4768c471b74f804056478404c87bd215dcc175b296d` |
| A205 | R7 | `public/ro/maps/harboro1.fld2.gz` | 2952 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `3c7907e23c3bd82a48ca457ab620bbdb08cf8d3d208fc6fffa7b982a6f62ada7` |
| A206 | R7 | `public/ro/maps/hugel.fld2.gz` | 2610 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `d627b4cec7b3df8d404d0f2b03df30a944260d3ed6697dcf2d0f2b4004ee2bae` |
| A207 | R7 | `public/ro/maps/icecastle.fld2.gz` | 2553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `f5f57db87038e808daea7ddeffbb0ae0c73dffbbdfaf83a8d7f0ca7327b0caca` |
| A208 | R7 | `public/ro/maps/izlu2dun.fld2.gz` | 1006 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `96637ccdfafe3721d55c1daf5ff811224899c3d56e4bcdbd1947c9df928f1a68` |
| A209 | R7 | `public/ro/maps/jor_albe.fld2.gz` | 1541 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `4521d921ab5c14683c8038f4063ac50f9b3d2d2a5c0fa1011d532f1265a66a33` |
| A210 | R7 | `public/ro/maps/jor_mbase.fld2.gz` | 3353 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `b2e440c7359b727e873a058d60d79641962844e037d3887b86c1ab088b80de1d` |
| A211 | R7 | `public/ro/maps/lasagna.fld2.gz` | 5101 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7616a1d809dbab6e50b3918488b1eb899bf2f04ba5f8db7f2f754e4d3c2e6ab1` |
| A212 | R7 | `public/ro/maps/lighthalzen.fld2.gz` | 4001 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `ea6d1d783bff32c77620cdcd653ef4edf913cb11db86f82200bc9c10c9b76669` |
| A213 | R7 | `public/ro/maps/louyang.fld2.gz` | 3589 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `eec994cc5c12d4c5244c3cbf17e1baa50cbe7ad723dcf186d50c3b907f60eb7d` |
| A214 | R7 | `public/ro/maps/malangdo.fld2.gz` | 2147 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `c65c53f90371cec0890c6eac2675c874caa3d5b0f89bae82f70c0d752adff39d` |
| A215 | R7 | `public/ro/maps/malaya.fld2.gz` | 4806 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7e4b16118a7cddb9d29775d1d700f202a92931c5d96d1bb7a3fd7153c3b26209` |
| A216 | R7 | `public/ro/maps/mjolnir_02.fld2.gz` | 4631 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `8b3f99d297305addbf5f2e421c752cf94440b7e6dc998e1d65ead00dd29573fe` |
| A217 | R7 | `public/ro/maps/mora.fld2.gz` | 1212 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `eecd76dad24b22077959afffb9655b789d3c6eb46b43412d51db6973cf308585` |
| A218 | R7 | `public/ro/maps/moscovia.fld2.gz` | 2420 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ec861bebbfd33fb65a6839fa83a57d066cb8ecb0be6eca05c5edb70e11c3876` |
| A219 | R7 | `public/ro/maps/niflheim.fld2.gz` | 4580 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `377ce79a3a3026cae25acecd283438ec604d569b8552988da05c5f8ecf26e6c1` |
| A220 | R7 | `public/ro/maps/prt_in.fld2.gz` | 1554 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `bfdd51b3fbb7c295376b6408adffeb2d5dde298cef7394259ed03b546cf66283` |
| A221 | R7 | `public/ro/maps/prt_mk.fld2.gz` | 1185 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `aa1c2be16fb31acf6a3ee6b25af836c933331cd1ffc9021c31b55df41c1fdd87` |
| A222 | R7 | `public/ro/maps/rachel.fld2.gz` | 2986 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `7642c88e8c9b1debaa816fd9bebc05163d46de29684dbab3d7a00381115c95e0` |
| A223 | R7 | `public/ro/maps/tra_fild01.fld2.gz` | 553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ba9f210b86d9bba4dfa4235868d00e0904c81c23351bd94ff2058b30132045d` |
| A224 | R7 | `public/ro/maps/tra_fild02.fld2.gz` | 553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ba9f210b86d9bba4dfa4235868d00e0904c81c23351bd94ff2058b30132045d` |
| A225 | R7 | `public/ro/maps/tra_fild03.fld2.gz` | 553 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `5ba9f210b86d9bba4dfa4235868d00e0904c81c23351bd94ff2058b30132045d` |
| A226 | R7 | `public/ro/maps/umbala.fld2.gz` | 1930 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `6a2da9cce2ba9ff9dff76a4cb05297727898b74756b2945141c51661173497b8` |
| A227 | R7 | `public/ro/maps/veins.fld2.gz` | 4318 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `a04fc034cb93f242f13d70ba775709f6f767bd57211072b5579e4960c5365af2` |
| A228 | R7 | `public/ro/maps/xmas.fld2.gz` | 3266 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `bc3ed2052df5af5b1598a673e6555d16755ed904114cb772a1fe1164b5a1ad3d` |
| A229 | R7 | `public/ro/maps/yuno.fld2.gz` | 5189 | LFS／外部 | 地圖 field 壓縮資料，保留可重建來源 | 未證實遠端可達 | `e01afa552848be66bc80e13c32a675e8254d667e66ef489c933bd8750ef12f0c` |

### 附表：78 個可重建 .fld2.bin

本輪全部通過 gunzip(bytes(gz)) 等於 bytes(bin)。同根同名的 .gz 是保留來源；「可以丟」只描述重建證據，執行清理前仍需上述 owner／consumer 確認。

| 編號 | 根 | 相對路徑 | bytes | 分類 | 用途／重建來源 | SHA256 |
| --- | --- | --- | ---: | --- | --- | --- |
| B001 | R4 | `public/ro/maps/alb2trea.fld2.bin` | 19604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/alb2trea.fld2.gz` 逐位元重建 | `803b36076da566a6bfe6caaab001c1fda18466989344acab6be5f9fea31a2278` |
| B002 | R4 | `public/ro/maps/alberta.fld2.bin` | 78404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/alberta.fld2.gz` 逐位元重建 | `b90a0046c6fca770d4dcdd91f4f5bb824b08a8b524ee7cc29e79535fe9b34493` |
| B003 | R4 | `public/ro/maps/aldebaran.fld2.bin` | 78404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/aldebaran.fld2.gz` 逐位元重建 | `60a67937147f815dbdc06dbdf42f42bd1293212b167a30f6c8d6bc460cb77c33` |
| B004 | R4 | `public/ro/maps/amatsu.fld2.bin` | 99860 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/amatsu.fld2.gz` 逐位元重建 | `1b863824b70a228e7cbb534abb89eb9695dbd31fc7285151791d314ba68bd874` |
| B005 | R4 | `public/ro/maps/ayothaya.fld2.bin` | 102404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/ayothaya.fld2.gz` 逐位元重建 | `39109f29d381aeb6927424ba30b213feba774dfe12d10816c49c47e390695dde` |
| B006 | R4 | `public/ro/maps/brasilis.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/brasilis.fld2.gz` 逐位元重建 | `1da20f34068f65e61b6d10204c2f1a8c03315117e99b7f74507cd472a1bfe6e9` |
| B007 | R4 | `public/ro/maps/cmd_fild07.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/cmd_fild07.fld2.gz` 逐位元重建 | `72d373614463a0a3644d3d272fdf0018498940e2bfc9695e525dfad2f89933f5` |
| B008 | R4 | `public/ro/maps/comodo.fld2.bin` | 136804 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/comodo.fld2.gz` 逐位元重建 | `eee6fd5b6823b6a76cab866fc9f904b68972ebb9e18b015a51252793da7eb76e` |
| B009 | R4 | `public/ro/maps/dewata.fld2.bin` | 115604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/dewata.fld2.gz` 逐位元重建 | `01308b5ac76bacb7d0a2051d788f5f3584f41e8a6df0ce0374fe394e7551fb0f` |
| B010 | R4 | `public/ro/maps/dicastes01.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/dicastes01.fld2.gz` 逐位元重建 | `7163ac2baf1a6da83185c005b48bf1618388d9ff3bd4230606bd0ebc456db663` |
| B011 | R4 | `public/ro/maps/einbech.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/einbech.fld2.gz` 逐位元重建 | `18fbe2ed164b88f5741660d8229a0c55df092cf22999f3793ce8b8957de8f79c` |
| B012 | R4 | `public/ro/maps/einbroch.fld2.bin` | 129204 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/einbroch.fld2.gz` 逐位元重建 | `157ed9e8faa767c61b8ce75f21f48b8e23289c495330dcd387d55443634b7009` |
| B013 | R4 | `public/ro/maps/gef_fild10.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/gef_fild10.fld2.gz` 逐位元重建 | `7a071d82cfdfb2e990c794edb9e00397bf308cbd6e0c7dd2a382ab18d4a73464` |
| B014 | R4 | `public/ro/maps/gonryun.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/gonryun.fld2.gz` 逐位元重建 | `454e46c1b1555b072505810b918b32fed311b0ff93b11d06635b719b6fe8163e` |
| B015 | R4 | `public/ro/maps/harboro1.fld2.bin` | 144004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/harboro1.fld2.gz` 逐位元重建 | `3efb84b60c2eaaac47744ef6e5fa4b5409577a6a6b2870c4731ff6a7aeca6bbb` |
| B016 | R4 | `public/ro/maps/hugel.fld2.bin` | 75044 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/hugel.fld2.gz` 逐位元重建 | `153c7ccd675302685448d7ece7c13e312c566cfa9da2f99ce54d10537eec5d24` |
| B017 | R4 | `public/ro/maps/icecastle.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/icecastle.fld2.gz` 逐位元重建 | `9c514a53584ec8be20d7b14dd611e36b6dc5f34660f57cd9370a35987577e964` |
| B018 | R4 | `public/ro/maps/izlu2dun.fld2.bin` | 50116 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/izlu2dun.fld2.gz` 逐位元重建 | `5e6adab57d620f20e76ceea5f9270d29fd57eafffe4297153c414f83362f6809` |
| B019 | R4 | `public/ro/maps/jor_albe.fld2.bin` | 78404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/jor_albe.fld2.gz` 逐位元重建 | `02fa03c568dd7ca70901f8063c7d4afb9fea90afeb14f2ab90bec2e301eddf16` |
| B020 | R4 | `public/ro/maps/jor_mbase.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/jor_mbase.fld2.gz` 逐位元重建 | `b6473ad9ac62e56dd263aeac1463e8e5dbcf2771d3792eb19789c1390045ea04` |
| B021 | R4 | `public/ro/maps/lasagna.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/lasagna.fld2.gz` 逐位元重建 | `8397ab6c14b538f613df1c1b475581390b0c99662abd074b89c633f348f7df76` |
| B022 | R4 | `public/ro/maps/lighthalzen.fld2.bin` | 144004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/lighthalzen.fld2.gz` 逐位元重建 | `5cf9adc6643eaf4fb9314d75547472e02d9b9c4c376f172ea600209643822cef` |
| B023 | R4 | `public/ro/maps/louyang.fld2.bin` | 129604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/louyang.fld2.gz` 逐位元重建 | `c310e6670750760b871d63e8f0a3ef932e2fb6fbef07511689052f80e20e74ee` |
| B024 | R4 | `public/ro/maps/malangdo.fld2.bin` | 136804 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/malangdo.fld2.gz` 逐位元重建 | `47f33651ba903bfdd86bd402b5263e33774276eded253a2bbaf01d333a089ca4` |
| B025 | R4 | `public/ro/maps/malaya.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/malaya.fld2.gz` 逐位元重建 | `e6e4a212fc6baf50a8f1de15ed86aef97cb6c6fc4c2011ef9a0e91cb9e165f51` |
| B026 | R4 | `public/ro/maps/mjolnir_02.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/mjolnir_02.fld2.gz` 逐位元重建 | `bf20f73eaa33bfed696f1a15731dd8ce9d062c373643c3fac4d4e3e8a19a5160` |
| B027 | R4 | `public/ro/maps/mora.fld2.bin` | 57604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/mora.fld2.gz` 逐位元重建 | `519a170a3cd2de175d911a91ee96555f5c2d1931105615974a40b89225ac86dc` |
| B028 | R4 | `public/ro/maps/moscovia.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/moscovia.fld2.gz` 逐位元重建 | `0b4fd24bdd0fa19b727c02fb5c93a0fab6b4a244d568c4f034c2a523fede967e` |
| B029 | R4 | `public/ro/maps/niflheim.fld2.bin` | 120004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/niflheim.fld2.gz` 逐位元重建 | `b6c393a1f718568c0ecb1c3a3542aa42d1927da5d65c93bf1eef8b682864dd65` |
| B030 | R4 | `public/ro/maps/prt_in.fld2.bin` | 60004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/prt_in.fld2.gz` 逐位元重建 | `9822e81029bd4a725d4cab2e8f3989b5b33b7a25d3bcc15af107012cf6975232` |
| B031 | R4 | `public/ro/maps/prt_mk.fld2.bin` | 102404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/prt_mk.fld2.gz` 逐位元重建 | `2a01b2cbc7e9f51f4550b8e00b144f0db0f25c1a3ffddb79e95e07db1d886615` |
| B032 | R4 | `public/ro/maps/rachel.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/rachel.fld2.gz` 逐位元重建 | `012600f1bb87ae906558ea3fd6220c10be4527dd81cc3cd5b8b44fb0cd0d8650` |
| B033 | R4 | `public/ro/maps/tra_fild01.fld2.bin` | 48404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/tra_fild01.fld2.gz` 逐位元重建 | `0916f039207598913e84085398926e4836242dfa6deca8b91e22e04cf1059443` |
| B034 | R4 | `public/ro/maps/tra_fild02.fld2.bin` | 48404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/tra_fild02.fld2.gz` 逐位元重建 | `0916f039207598913e84085398926e4836242dfa6deca8b91e22e04cf1059443` |
| B035 | R4 | `public/ro/maps/tra_fild03.fld2.bin` | 48404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/tra_fild03.fld2.gz` 逐位元重建 | `0916f039207598913e84085398926e4836242dfa6deca8b91e22e04cf1059443` |
| B036 | R4 | `public/ro/maps/umbala.fld2.bin` | 96324 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/umbala.fld2.gz` 逐位元重建 | `bae3eb0180085c95ab3ef87ff7490b8205444e9a7bcc6546aa117a8dd6faae43` |
| B037 | R4 | `public/ro/maps/veins.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/veins.fld2.gz` 逐位元重建 | `71f712bbf7f65b13731bb8b4327bbbd106641e2086a535e43ab2792a3c90fb43` |
| B038 | R4 | `public/ro/maps/xmas.fld2.bin` | 108004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/xmas.fld2.gz` 逐位元重建 | `e982190a82ce683f2b972ddd439f9b166ee7744347059e540fdfd3997a93f341` |
| B039 | R4 | `public/ro/maps/yuno.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/yuno.fld2.gz` 逐位元重建 | `5af5934fdc28ad1aeb3b8e66072acb6461eb768908b59602082e43d9cf3bc63f` |
| B040 | R7 | `public/ro/maps/alb2trea.fld2.bin` | 19604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/alb2trea.fld2.gz` 逐位元重建 | `803b36076da566a6bfe6caaab001c1fda18466989344acab6be5f9fea31a2278` |
| B041 | R7 | `public/ro/maps/alberta.fld2.bin` | 78404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/alberta.fld2.gz` 逐位元重建 | `b90a0046c6fca770d4dcdd91f4f5bb824b08a8b524ee7cc29e79535fe9b34493` |
| B042 | R7 | `public/ro/maps/aldebaran.fld2.bin` | 78404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/aldebaran.fld2.gz` 逐位元重建 | `60a67937147f815dbdc06dbdf42f42bd1293212b167a30f6c8d6bc460cb77c33` |
| B043 | R7 | `public/ro/maps/amatsu.fld2.bin` | 99860 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/amatsu.fld2.gz` 逐位元重建 | `1b863824b70a228e7cbb534abb89eb9695dbd31fc7285151791d314ba68bd874` |
| B044 | R7 | `public/ro/maps/ayothaya.fld2.bin` | 102404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/ayothaya.fld2.gz` 逐位元重建 | `39109f29d381aeb6927424ba30b213feba774dfe12d10816c49c47e390695dde` |
| B045 | R7 | `public/ro/maps/brasilis.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/brasilis.fld2.gz` 逐位元重建 | `1da20f34068f65e61b6d10204c2f1a8c03315117e99b7f74507cd472a1bfe6e9` |
| B046 | R7 | `public/ro/maps/cmd_fild07.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/cmd_fild07.fld2.gz` 逐位元重建 | `72d373614463a0a3644d3d272fdf0018498940e2bfc9695e525dfad2f89933f5` |
| B047 | R7 | `public/ro/maps/comodo.fld2.bin` | 136804 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/comodo.fld2.gz` 逐位元重建 | `eee6fd5b6823b6a76cab866fc9f904b68972ebb9e18b015a51252793da7eb76e` |
| B048 | R7 | `public/ro/maps/dewata.fld2.bin` | 115604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/dewata.fld2.gz` 逐位元重建 | `01308b5ac76bacb7d0a2051d788f5f3584f41e8a6df0ce0374fe394e7551fb0f` |
| B049 | R7 | `public/ro/maps/dicastes01.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/dicastes01.fld2.gz` 逐位元重建 | `7163ac2baf1a6da83185c005b48bf1618388d9ff3bd4230606bd0ebc456db663` |
| B050 | R7 | `public/ro/maps/einbech.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/einbech.fld2.gz` 逐位元重建 | `18fbe2ed164b88f5741660d8229a0c55df092cf22999f3793ce8b8957de8f79c` |
| B051 | R7 | `public/ro/maps/einbroch.fld2.bin` | 129204 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/einbroch.fld2.gz` 逐位元重建 | `157ed9e8faa767c61b8ce75f21f48b8e23289c495330dcd387d55443634b7009` |
| B052 | R7 | `public/ro/maps/gef_fild10.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/gef_fild10.fld2.gz` 逐位元重建 | `7a071d82cfdfb2e990c794edb9e00397bf308cbd6e0c7dd2a382ab18d4a73464` |
| B053 | R7 | `public/ro/maps/gonryun.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/gonryun.fld2.gz` 逐位元重建 | `454e46c1b1555b072505810b918b32fed311b0ff93b11d06635b719b6fe8163e` |
| B054 | R7 | `public/ro/maps/harboro1.fld2.bin` | 144004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/harboro1.fld2.gz` 逐位元重建 | `3efb84b60c2eaaac47744ef6e5fa4b5409577a6a6b2870c4731ff6a7aeca6bbb` |
| B055 | R7 | `public/ro/maps/hugel.fld2.bin` | 75044 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/hugel.fld2.gz` 逐位元重建 | `153c7ccd675302685448d7ece7c13e312c566cfa9da2f99ce54d10537eec5d24` |
| B056 | R7 | `public/ro/maps/icecastle.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/icecastle.fld2.gz` 逐位元重建 | `9c514a53584ec8be20d7b14dd611e36b6dc5f34660f57cd9370a35987577e964` |
| B057 | R7 | `public/ro/maps/izlu2dun.fld2.bin` | 50116 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/izlu2dun.fld2.gz` 逐位元重建 | `5e6adab57d620f20e76ceea5f9270d29fd57eafffe4297153c414f83362f6809` |
| B058 | R7 | `public/ro/maps/jor_albe.fld2.bin` | 78404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/jor_albe.fld2.gz` 逐位元重建 | `02fa03c568dd7ca70901f8063c7d4afb9fea90afeb14f2ab90bec2e301eddf16` |
| B059 | R7 | `public/ro/maps/jor_mbase.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/jor_mbase.fld2.gz` 逐位元重建 | `b6473ad9ac62e56dd263aeac1463e8e5dbcf2771d3792eb19789c1390045ea04` |
| B060 | R7 | `public/ro/maps/lasagna.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/lasagna.fld2.gz` 逐位元重建 | `8397ab6c14b538f613df1c1b475581390b0c99662abd074b89c633f348f7df76` |
| B061 | R7 | `public/ro/maps/lighthalzen.fld2.bin` | 144004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/lighthalzen.fld2.gz` 逐位元重建 | `5cf9adc6643eaf4fb9314d75547472e02d9b9c4c376f172ea600209643822cef` |
| B062 | R7 | `public/ro/maps/louyang.fld2.bin` | 129604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/louyang.fld2.gz` 逐位元重建 | `c310e6670750760b871d63e8f0a3ef932e2fb6fbef07511689052f80e20e74ee` |
| B063 | R7 | `public/ro/maps/malangdo.fld2.bin` | 136804 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/malangdo.fld2.gz` 逐位元重建 | `47f33651ba903bfdd86bd402b5263e33774276eded253a2bbaf01d333a089ca4` |
| B064 | R7 | `public/ro/maps/malaya.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/malaya.fld2.gz` 逐位元重建 | `e6e4a212fc6baf50a8f1de15ed86aef97cb6c6fc4c2011ef9a0e91cb9e165f51` |
| B065 | R7 | `public/ro/maps/mjolnir_02.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/mjolnir_02.fld2.gz` 逐位元重建 | `bf20f73eaa33bfed696f1a15731dd8ce9d062c373643c3fac4d4e3e8a19a5160` |
| B066 | R7 | `public/ro/maps/mora.fld2.bin` | 57604 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/mora.fld2.gz` 逐位元重建 | `519a170a3cd2de175d911a91ee96555f5c2d1931105615974a40b89225ac86dc` |
| B067 | R7 | `public/ro/maps/moscovia.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/moscovia.fld2.gz` 逐位元重建 | `0b4fd24bdd0fa19b727c02fb5c93a0fab6b4a244d568c4f034c2a523fede967e` |
| B068 | R7 | `public/ro/maps/niflheim.fld2.bin` | 120004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/niflheim.fld2.gz` 逐位元重建 | `b6c393a1f718568c0ecb1c3a3542aa42d1927da5d65c93bf1eef8b682864dd65` |
| B069 | R7 | `public/ro/maps/prt_in.fld2.bin` | 60004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/prt_in.fld2.gz` 逐位元重建 | `9822e81029bd4a725d4cab2e8f3989b5b33b7a25d3bcc15af107012cf6975232` |
| B070 | R7 | `public/ro/maps/prt_mk.fld2.bin` | 102404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/prt_mk.fld2.gz` 逐位元重建 | `2a01b2cbc7e9f51f4550b8e00b144f0db0f25c1a3ffddb79e95e07db1d886615` |
| B071 | R7 | `public/ro/maps/rachel.fld2.bin` | 90004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/rachel.fld2.gz` 逐位元重建 | `012600f1bb87ae906558ea3fd6220c10be4527dd81cc3cd5b8b44fb0cd0d8650` |
| B072 | R7 | `public/ro/maps/tra_fild01.fld2.bin` | 48404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/tra_fild01.fld2.gz` 逐位元重建 | `0916f039207598913e84085398926e4836242dfa6deca8b91e22e04cf1059443` |
| B073 | R7 | `public/ro/maps/tra_fild02.fld2.bin` | 48404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/tra_fild02.fld2.gz` 逐位元重建 | `0916f039207598913e84085398926e4836242dfa6deca8b91e22e04cf1059443` |
| B074 | R7 | `public/ro/maps/tra_fild03.fld2.bin` | 48404 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/tra_fild03.fld2.gz` 逐位元重建 | `0916f039207598913e84085398926e4836242dfa6deca8b91e22e04cf1059443` |
| B075 | R7 | `public/ro/maps/umbala.fld2.bin` | 96324 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/umbala.fld2.gz` 逐位元重建 | `bae3eb0180085c95ab3ef87ff7490b8205444e9a7bcc6546aa117a8dd6faae43` |
| B076 | R7 | `public/ro/maps/veins.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/veins.fld2.gz` 逐位元重建 | `71f712bbf7f65b13731bb8b4327bbbd106641e2086a535e43ab2792a3c90fb43` |
| B077 | R7 | `public/ro/maps/xmas.fld2.bin` | 108004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/xmas.fld2.gz` 逐位元重建 | `e982190a82ce683f2b972ddd439f9b166ee7744347059e540fdfd3997a93f341` |
| B078 | R7 | `public/ro/maps/yuno.fld2.bin` | 160004 | 可以丟（候選） | 地圖解壓快取；同根 `public/ro/maps/yuno.fld2.gz` 逐位元重建 | `5af5934fdc28ad1aeb3b8e66072acb6461eb768908b59602082e43d9cf3bc63f` |

## 驗收、決策與停止線

| 項目 | 本輪結果 |
| --- | --- |
| 實體素材完整性 | 307/307 大小及 SHA256 與既有清單一致；229 主表、78 附表，總和 56192066 bytes |
| 可重建證據 | 78/78 gzip 在記憶體解壓後相同，沒有輸出素材副本 |
| 文件檢查 | 307 筆路徑／大小／hash／用途欄核對；git diff --cached --check 與 staged structure budget 通過 |
| skill 還原／產品測試／Browser／部署 | NOT RUN，本任務僅報告 |
| Git 交付 | 任務分支只包含本報告；CONTROL_LOG 分支只包含每筆日誌，實際 SHA 另回報 |

| # | 待決策／finding | 處置 | 理由與最小後續 |
| --- | --- | --- | --- |
| 1 | 採用修訂版 skill，或先保留報告 | RETURN_TO_USER | 授權限報告；採用後先補入口與必要 references／validator，再按功能補生成工具 |
| 2 | 素材保存去向 | RETURN_TO_USER | 確認 21 筆 Git 建議與 208 筆私有外部保存；選私有 LFS 時沿用既有服務，不在此任務建設儲存系統 |
| 3 | 78 個可重建產物何時清理 | RETURN_TO_USER | 已有位元重建證據；使用者明令不刪，後續 owner 確認後另行授權 |
| 4 | 229 的分母與「只在本機」描述 | FIX_MINIMAL | 明列 307-78 工作假設及既有 Git blob 證據，完整附列 307，避免把未知說成獨有 |
| 5 | 已退休 UI 限制、schema／抽取器缺口 | RETURN_TO_USER | 報告已提出最小還原方案；程式及 skill 修正超出本輪範圍 |
| 7 | 寵物表格用途欄的物種名稱 | FIX_MINIMAL | 已依精確路徑修正欄位解析，核對小火龍 ro-v2 舊版與 ro-v3 現行 renderer |
| 6 | 更換儲存框架、全機去重與素材再生成 | NO_FIX | 無本輪需求，保留目前檔案與來源 |

報告交付停止於上述決策清單；本輪不據此自動還原 skill、上傳素材、刪檔或合併 main。

## 來源與重現

- [G8L-155](https://linear.app/g8land/issue/G8L-155) 的任務描述及本次使用者指示。
- 原始盤點：`C:/Users/Administrator/Documents/Codex-Research/project-cleanup-assets-20261012-classification.json`；原檔 SHA256：`9fde8dff02a205b289f84d30349df3767db4065422e29d5bbd45db5b54786603`。此檔保留本機；本報告包含逐筆根路徑、bytes 與 hash，讀者無需取得原檔即可核對素材。
- 歷史說明：`C:/Users/Administrator/Documents/Codex-Research/project-cleanup-followup-20261012-report.md`；指出 307 筆、223 hash、78 bin 可重建及 7 筆來源缺失；本輪已重新驗證上述素材與來源存在性。
- skill：`git show 6e15f1cb:.agents/skills/ro-asset-index/SKILL.md`；依賴候選：`git ls-tree -r b0f01cf8 -- .agents/skills/ro-asset-index`；validator：`git show ac6f2d49:.agents/skills/ro-asset-index/scripts/validate-indexes.mjs`。
- 原始政策與現況：目前工作樹 AGENTS.md、docs/project-control/agents-reference-gates.md、agents-repo-workflow.md、.gitignore、THIRD_PARTY_NOTICES.md；它們屬工作樹證據，未宣稱與 main 相同。
- 使用點：ops/ro-stack/dashboard/index.html、pet-sprite-source.js、app-icon/manifest.json、15 份寵物 manifest；build-ro-style-pets.py、build-ro-rig-pets.py；ops/ro-stack/ro-asset-resolver.mjs 與歷史 sync／test 原文。
- 存在性：`git ls-tree <SHA> -- <exact-path>` 與本機 fs.existsSync；大小取 fs.readFileSync 的 bytes；hash 用 SHA256。Git blob 用 SHA1("blob "+bytes+NUL+content)，配合 git cat-file 與限定素材路徑的 git rev-list --objects --remotes 核對。
- 解壓驗證：對每個 .fld2.bin 讀取同根同名 .fld2.gz，以 node:zlib.gunzipSync 在記憶體比對 Buffer.equals。未解壓至磁碟。
