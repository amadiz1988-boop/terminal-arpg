# G8L-157：素材索引 skill 修訂還原

## 範圍與修改

依 Linear G8L-157、G8L-155 報告及 2026-10-12 使用者指示，從 origin/main f83ec7e1 建立 feat/G8L-157-ro-asset-index-skill，施工限定專用 worktree G8L-157-asset-skill。

SKILL.md 以 6e15f1cbf080a9ed60a9b21858447c38a622a305 為文字基準重新整理，保留 numeric ID 優先、來源分層與衝突、集中 resolver、驗證等級、missing／english-fallback、紙娃娃 View ID／slot 與未穿戴覆蓋。

移除 ro-original-ui 依賴、原廠 UI 造型前置要求、全面禁止生成圖、OpenKore 操作權威及 production-host live inventory 掃描指示。一般 UI 依現行重製設計；授權 RO 內容素材繼續記錄身份與 provenance，生成圖明記實際來源。玩家命令權威為 Web → SERVER_AGENT／PA → rAthena。

本次新增 14 個檔案，全部 UTF-8 無 BOM；7 份現有內容索引、resolver、現有 builder、package/lock、config.toml 均未改動。只補最小相依，沒有整份復原舊 tree。

## 原樣歷史依賴

以下列出 11 個依賴的原始來源 blob。9 個逐位元相同；pilot-item-icons.json 與 validate-indexes.mjs 僅移除原有末尾多餘空白行，通過 diff --check，JSON 值與 validator 邏輯不變。前 10 個來源 b0f01cf8edfaebdbefdde4817bc5a9423f434faf；validator 來源 ac6f2d4926526dfb3acd9571a65a7ddab507c3cd。路徑皆相對 `.agents/skills/ro-asset-index/`。

| 檔案 | Git blob SHA |
| --- | --- |
| references/index-schema.md | 7bb217c2181a45796105f752d5ee931fc51c7215 |
| references/pilot-item-icons.json | 74c294e32f8f4092832989875ca14f79b3a33a28 |
| references/dashboard-iteminfo-resource-overrides.json | a1c5c926caf1a474eb91707868f826295735f460 |
| references/dashboard-runtime-item-requirements.json | 39e16914b083d3d54f6ca175d38684197acb6fee |
| references/dashboard-monster-jobname-mappings.json | 6cf99ab41db9c8a4bc8fdd0b528319d532b6d192 |
| references/dashboard-headgear-view-mappings.json | 829dbd444ddba6f6370f09b1e10f62b555aaca77 |
| references/dashboard-paper-doll-visual-mappings.json | 2e6b4e5d64c69cd321f3026afb5cbcd1b8bb8d0f |
| scripts/extract-pilot-monsters.ps1 | c10fecfc1e6ddd077b0d48b28569fb6454f2ee2b |
| scripts/extract-dashboard-headgear.ps1 | 43038212d85a48b8f7bafa64e2ba146dcba7da10 |
| scripts/extract-first-job-paper-doll.ps1 | a29ebd42a972f7d8aa7acb7f1f6503ff711c133b |
| scripts/validate-indexes.mjs | 6e387a553ad09735986a0fdf63e3bc0d5f6a4698 |

Historical references 的日期及 SHA 不等同本次 Client 重新驗證。Extractor 的 ClientDir、GrfLibraryDir 與 OutDir 可由參數指定；外部 DLL、授權 GRF、mapping、map-info 為先決條件。抽取器會寫輸出，日常 validator 為唯讀。沒有執行 extraction、生成或入庫素材；資產入庫另屬 G8L-158。

Item/headgear builder、全覆蓋同步與 renderer 依賴本輪未修復，在 skill 明確標為尚不可用；不保留指向缺檔工具的可執行指令。現有 build-pilot-monsters 的 sharp／ro-client-image 依賴仍需另行確認。

## 測試與限制

- `npm ci --ignore-scripts --offline --no-audit --no-fund`：依現有 lock 離線安裝 590 個套件，只在此 worktree 的 ignored node_modules，未修改 package 或 lock。
- `npm test`：7 個 test files，114/114 通過、0 失敗；本次新增 tests/ops/ro-asset-index-skill.test.ts 的 10 項。涵蓋 7 個 resolver 的核定索引名稱、unknown missing/fallback、所有 skill 本機連結及 validator。
- `npm run test:structure-budget`：10/10 通過。
- `npm test` pretest：STRUCTURE_BUDGET PASS，AGENTS 400 行，violations=0。
- `node .agents/skills/ro-asset-index/scripts/validate-indexes.mjs`：七份 schema PASS，僅證明索引欄位完整，未驗證素材 bytes 或 Browser。
- `python -X utf8 .../skill-creator/scripts/quick_validate.py .agents/skills/ro-asset-index`：skill frontmatter PASS。預設 Python GBK 讀取會報錯，使用 UTF-8 模式通過，未修改全域工具。
- PowerShell AST parser：三支抽取器 3/3 解析通過、0 errors；未執行 GRF 操作。
- 歷史來源 bytes 比對 9/9 原樣相等，2 個只整理末尾空白行；新檔 UTF-8 無 BOM；git diff --check 通過。

初次代表性 NPC 測試的預期名稱與 main 索引不同，依現有索引更正測試為「秘書萊茵 伊貝努勒」後全通過，沒有改索引或 resolver。

沒有可見 UI 行為變更，Browser／live Client 抽取／Production 驗收 NOT RUN；本次僅交付 skill 指引、依賴及單元驗證。正式部署、PR 合併由使用者與中控另行處理；worktree 保留。
