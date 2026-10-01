# 原前三名容量資料的保留依據查核

日期：2026-10-01。WORKLINE = G8L-100 / STORAGE_RECLAIM / ARCHIVE_EVIDENCE_RETENTION。

## 結論與範圍

前三名剩餘資料的全量必要性：【資料不足，無法確認】。
已確認有重複歷史內容、隔離測試副本及具體收據引用。檔案存在、交易完成、交易失敗、日期或資料夾名稱，均不足以單獨決定保留或刪除。

本輪接續既有容量證據，唯讀查核目前部署收據、四份封存的 bundle 身分、固定十二份 fixture 及已登記的 pinned 工具來源。容量與名次採 2026-10-01 初始盤點，早於既有清理；本輪沒有重掃整顆硬碟，也沒有重新量測整個前三名資料夾。

| 原排名與資料夾 | 已確認事實 | 整包判定 |
| --- | --- | --- |
| 1 `.codex/artifacts` | 四份封存有 36676 筆相同 path/hash 歷史內容，三份額外邏輯容量約 68.63 GiB；各包頂層 release 身分有差異 | 重複內容候選，整包可移除性尚未驗證 |
| 2 `ghost-island-production` | 交易歷史初始約 55.99 GiB；目前收據引用 40 個失敗證據檔案，40/40 雜湊相符 | 被引用項目有驗證用途；全部歷史 bytes 的保留必要性尚未證明 |
| 3 `AppData/Local/Temp` | 第一層有 10455 個 executor 與 2474 個 abort 目錄；固定抽查 12 份 bundle 均為 test_mode=true | 抽樣已證明是測試資料；全量退役與安全清理條件仍待確認 |

本輪新增安全移除容量 = 0 bytes；移除執行 = NONE。G8L-99 維持既有 terminal 決定。

## 逐項保留證據

### 1. Artifacts 的冗餘內容

查核對象：`ci824-g8l86/sealed-13`、`sealed-14`、`ci824-g8l92/sealed-g92`、`sealed-s16`。

既有 manifest 比較確認相同 path/hash 歷史內容每份 24562693924 bytes，額外三份共 73688081772 bytes，約 68.6274 GiB。先前 52 檔抽樣的四份 SHA256 相符，file identity 分別存在。此數值衡量歷史內容重疊，仍缺少全量 payload 驗證、引用清除與保留契約退役證據。

本輪四份 `bundle.json` 重新計算雜湊。`sealed-s16/bundle.json` 與 Production 交易 16 的 `bundle/bundle.json` 均為：

`bbcced4f0fbb1e8f0722bd6b5a211e61f6af5daf50e9d2525068e5cc0be70246`

這證明相同 bundle 身分另有一份，提供優先查核的替代候選。完整目錄可互換、artifact 原位置無消費者、離線還原成功：尚未驗證。四包頂層 release 不同，不能直接把三個完整目錄視為相同備份。

已登記 pinned `krm-rollover-admission.mjs:78-80` 會重新讀取歷史項目的 `original_path` 並比對 SHA256。另一位置有相同 bytes，仍需完成原路徑引用的正式遷移或退役，才能移除被依賴的位置。既有 sealed bytes、manifest、journal 與 rollback 依現行 policy 保持原契約。

### 2. Production 的失敗封存與回復用途

唯讀查核時部署為 `G93_V2_FORMATTER_20261001T030840Z_371d7b58`。部署狀態記錄的收據 SHA256 與磁碟收據相符，查核前後狀態檔雜湊未變。

目前收據的 predecessor 指向交易 15，交易 15 的正式收據指向交易 12。這條鏈以收據本身核對，未將 state 中較早的 `product_predecessor` 欄位單獨當成完整依賴。

目前收據 `consumed_failed_evidence` 列出 40 個精確路徑及 SHA256，本輪 40/40 實檔相符。其中 14 個位於：

`CI824_KRM_SERVICE_SUCCESSOR_20260930_16`

該交易初始容量 25148433334 bytes，約 23.4213 GiB。被引用項目包括 bundle 身分、journal、failed-closure 與 SQL/config stage 證據。引用證明這些身分與路徑仍有現行證據用途；尚未證明整個 23.42 GiB 每個檔案都須保留，亦未建立永久保留依據。

另有 rollback 契約會核對 Native/Web/config preimage 的雜湊，見 pinned `krm-executor-contract.mjs:538-542`。回復所需 bytes、唯一診斷證據與重複內嵌歷史，須分別辦理保留判定。單憑 APPLIED、FINALIZED、FAILED_CLOSED、ABORTED 或缺少 journal，不能判定整包可刪。

### 3. Temp 的測試殘留

本輪僅列第一層名稱並讀取固定樣本，未掃全量 fixture 內容。

- executor 樣本：`00plx3`、`00xuZd`、`VDqujx`、`VEMBTc`、`zzGopN`、`zzaeZX`。六份 admitted bundle 均為 `test_mode=true`，production_root 指向各自 Temp runtime。
- abort 樣本：`02c5oj`、`045FOq`、`VRkIqM`、`VSKbHQ`、`zrmgew`、`zy8aA5`。六份 child bundle 均為 `test_mode=true`，交易身分為 `isolated-abort-child` 與 `isolated-product`。

具體產生機制已定位至已登記 pinned source：

- `tests/krm-executor-fixture.mjs:11` 每次建立新的 `krm-executor-*` 目錄；`:217` 的 restoreSpec 恢復環境與 rollover，helper 檔案沒有清除自己建立的樹。所有 caller 的 cleanup 尚未逐一查核。
- `tests/test-krm-abort.mjs:49-50` 每次建立 `krm-abort-*`，fixture 的 t.after 僅恢復 rollover。該檔另一處 cleanup 屬不同 authority fixture，沒有清除這個 abort root。

上述原始碼證明可重複累積殘留的機制。磁碟上全部 12929 份目錄的來源版本、退役狀態、最後使用與唯一失敗證據尚未逐一證明。修正 pinned producer 需正式版本與驗收；本輪只記錄定位。

Temp 的 `CI824-Baton-Durability/WinServer2025-Eval-en-us.iso` 為 8152356864 bytes，約 7.593 GiB。Baton 文件仍記錄 2026-09-27 接受的 power-loss durability 延後工程債，見 `baton-governance-protocol-v1.md:427-428`。ISO 的明確保留用途、期限、替代下載或重建驗證：【資料不足，無法確認】。

## 如何證明需要，如何證明可清

每個候選建立一列保留紀錄，填入精確路徑與 hash、owner、具體消費者或驗證用途、對應 release/receipt、保留期限或複查條件。分為：

1. **有引用保留**：列出實際使用或驗證的檔案與契約；整個上層目錄仍逐項判定。
2. **重複或可重建候選**：替代副本 hash 相符，重建或還原驗證成功，引用可正式解除。
3. **保留依據未明**：用途、owner、期限或重建證據缺漏，記錄 UNKNOWN 與待補項目。

移除前完成以下現有規則要求：

- 核對目前使用、直接與間接引用，包括 bundle 原始路徑、receipt、rollback、測試引用及整組候選的交互依賴。
- 保留唯一成品、符號、source SHA、收據及必要診斷；替代 bytes 與還原能力均以驗證結果記錄。
- 確認 owner/terminal 決定與保留條件；既有不可變封存先完成正式遷移或退役。
- 列出精確移除清單，檢查路徑範圍、reparse、使用中狀態、size/mtime/hash 未變，執行後驗證相關契約及剩餘證據。

UNKNOWN 表示欠缺證據；需補齊用途或退役證明，不能當作永久保留需求。現有新輸出容量預檢與 fixture cleanup 規則保持生效，舊 producer 的全面接線與格式修復仍 OPEN。

## 證據與驗證

本機完整 machine evidence：
`C:/Users/Administrator/.codex/visualizations/2026/10/01/01a0f508-b4d1-73f3-9dca-048ab9d65cd0/top3-retention-review/summary.json`

Evidence SHA256：`568b9a2b99fd0bc1810a8ab96bc73d7d6591ef7e0ce6e76fcd376ba05afeb55f`。

初始容量來源：同級上層 `disk-capacity-top10.json`，及其 compact inventory。重複內容來源：同級上層 `artifacts-slimming-feasibility.json`。容量一律為 logical bytes，並非此輪可實際回收磁碟空間的承諾。

Production 收據來源：
`C:/Users/Administrator/ghost-island-production/ro-stack/.local/ro-stack/krm-transactions/G93_V2_FORMATTER_20261001T030840Z_371d7b58/final-receipt.json`

Pinned source 根目錄：
`C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.local/pc-release-tooling-89-92/ops/ro-stack`

本輪 final checker 在乾淨的 `codex/storage-growth-containment-v1` worktree 執行，registry 與報告均 PASS。報告同步至共用 checkout 後，額外檢查的 report 部分 PASS，registry 部分 FAIL：`scripts/storage-budget-guard.mjs` 與 `ops/server-reliability/incident-bundle.mjs` 在該 checkout 尚未 Git tracked。完整共用工作區驗收維持未完成，兩項跨工作線變更依各自 owner 保留。本輪容量與引用查核結果仍由上列原始證據支持。

LAST_GOOD = G8L-100 policy checkpoint 1b3f96a4 and previous cleanup receipts
CURRENT = Read-only top-three retention evidence review completed; full retention closure remains OPEN
FIRST_BROKEN_TRANSITION = Referenced historical paths and recursively embedded history are retained without a completed retirement contract; exact sampled test sources create temporary roots without self-cleanup
ROOT_CAUSE = Verified original_path dependency, repeated historical content and bounded fixture source findings; all-folder lifetime necessity remains UNKNOWN
MINIMAL_FIX = Evidence and retention prerequisites documented; no producer or runtime modification
FILES_CHANGED = docs/project-control/storage-top3-retention-review-20261001.md
TESTS = 40/40 failed-evidence hashes match; 14/14 transaction-16 refs match; current receipt identity matches deployment state; 12/12 sampled bundles test_mode=true; report checker recorded below
LIVE_ACCEPTANCE = N/A; static retention/reference review
PRODUCTION_TOUCHED = READ_ONLY_NO_MUTATION
REMOVAL_EXECUTION = NONE
ADDITIONAL_SAFE_REMOVAL_BYTES = 0
REVIEW_COMPLETED = YES
READY / DONE = NO; overall storage retention closure and shared-workspace registry acceptance remain OPEN
RETENTION_CLOSURE = OPEN
PROJECT_CONTROL_ACK = NOT_RECEIVED
DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 本輪為 artifact 身分、靜態引用、檔案雜湊與 pinned source 的保留依據研究，只新增文件；未修改 runtime、control-flow 或 producer，也未執行測試副本與刪除。
DEBUG_TOOL_EVIDENCE = Local top3-retention-review/summary.json, exact current receipt, static pinned sources and previous capacity/manifest evidence
DEBUG_TOOL_CHECK = PASS sha256:5902bb1727e31294
