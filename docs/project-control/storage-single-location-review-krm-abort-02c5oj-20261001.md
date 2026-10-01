# 單一位置保留性檢查：krm-abort-02c5oj

檢查日期：2026-10-01，Asia/Taipei。工作線：G8L-100 / STORAGE_RECLAIM / ARCHIVE_EVIDENCE_RETENTION。G8L-99 維持 CLOSED。

結論：確認此位置存放隔離測試資料，列為清理候選；原測試結案與失敗證據退役尚未確認，整個目錄維持保留。本輪完成單一位置查核，刪除量為 0。

目標位置：`C:/Users/Administrator/AppData/Local/Temp/krm-abort-02c5oj`。

## 已確認事實

| 查核項目 | 證據與結果 |
| --- | --- |
| 完整盤點 | 67 個檔案、42 個子目錄、56042 logical bytes，約 54.7 KiB；未發現 reparse point |
| 測試身分 | child bundle 為 test_mode=true，production_root 指向上述 Temp 位置，交易為 isolated-abort-child / isolated-product |
| 固定測試內容 | 12/12 個指定 payload 與現存測試程式的字串或 byte literal 完全一致；exe 名稱檔案內容為測試文字 |
| 專案引用 | canonical tracked source 的名稱、完整路徑與 bundle hash 精確搜尋為 0；範圍不含 untracked 檔案 |
| 現行部署引用 | current deployment state、current final receipt 及其明列的 consumed_failed_evidence 共 42 份 metadata，精確搜尋為 0；讀取期間 state 未變 |
| 當下使用狀態 | 67/67 檔案以唯讀及 FileShare.None 開啟成功；可讀取的程序 command line / executable path 無匹配，排除本次檢查程序及其 ancestors |
| 前後一致性 | 67/67 SHA256、大小及 mtime_ns 與原始盤點相同；前後檔名及子目錄名集合相同 |
| 本輪操作 | 原資料未寫入、未刪除；未建立新 fixture，未執行 runtime 或 Production mutation |

當下使用狀態檢查時間為 2026-10-01 14:57:13 +08:00。387 個程序中，12 個 command line 無法取得；本結果不能證明全機沒有使用者、工作目錄或未來引用。

固定測試內容核對只涵蓋指定的 12 個檔案。其餘 metadata 已讀取及雜湊，完整 fixture 的重新產生與歷史失敗重播未執行。

## 保留條件與阻擋原因

child journal 記錄 READY、revision 8；fixture lease 記錄 ACTIVE、fence 6。失敗紀錄為 STOP_RECOVER / FAILED，web rollback 記錄 PREIMAGE_RESTORED。這些狀態存在於 test_mode=true 的隔離資料內，沒有證明目前 Production 的 lease 狀態。

| 必要條件 | 判定 |
| --- | --- |
| 資料屬性與精確位置 | CONFIRMED_SYNTHETIC_FIXTURE |
| 已查範圍內的直接引用 | NO_MATCH_IN_BOUNDED_SCOPE |
| 全部外部與間接引用 | 【資料不足，無法確認】；未認證 untracked、其他 worktree、歷史 transaction 或全機引用 |
| 原測試案例及 terminal PASS / 結案紀錄 | 【資料不足，無法確認】；目錄內未找到 terminal abort receipt，無原案例對照 |
| owner 的失敗診斷保留原因、期限及退役紀錄 | 【資料不足，無法確認】；bundle 的測試 owner 字串不構成當前保留決策 |
| 全部資料的重建／還原與失敗重播 | NOT_RUN；只完成 12 個 literal payload 的記憶體內比對 |
| 實體可回收容量 | NOT_MEASURED；inventory 的 Windows link-count 值不可作為有效 hardlink 證據 |
| 整個目錄直接刪除 | HOLD_PENDING_RETENTION_EVIDENCE |

兩個 `.json` 名稱檔案無法解析成 JSON，內容分別為測試程式的固定 new/old config 文字，且 literal hash 比對通過。此項未證明正式設定損壞。

後續處理以此精確目錄為單位，補齊原測試結果及 owner 的退役／保留決策，並建立明確引用查核範圍。符合條件後再制定刪除清單與刪除前覆核。本報告不授予其他 fixture 或大型 sealed archive 的刪除資格。

## 殘留產生機制

現存 pinned `tests/test-krm-abort.mjs:49-50` 使用 mkdtemp 建立新的 krm-abort 目錄；該 fixture 的 t.after 只恢復 KRM.rollover，沒有清除這個 root。`:57-61` 定義固定測試內容，`:132-142` 定義 READY 及模擬 runtime 行為。這份原始碼證明該版本存在反覆建立並留下 temporary tree 的機制。

來源：`C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.local/pc-release-tooling-89-92/ops/ro-stack/tests/test-krm-abort.mjs`。

來源 SHA256：`b9d5ff740273a59874942edece0c39d95e9cf470879f72eacfda310f3d2892ef`。此目錄當初使用的完整工具版本尚未確認；本輪未改動 pinned producer。

## 查核證據

原始 machine evidence 位置：`C:/Users/Administrator/.codex/visualizations/2026/10/01/01a0f508-b4d1-73f3-9dca-048ab9d65cd0/single-location-review-krm-abort-02c5oj/`。

- `inventory.json`：完整 67 檔盤點與 SHA256。
- `content-and-references.json`：bundle 身分、12 個 literal 比對、引用查核範圍與限制。
- `access-and-stability.json`：獨佔唯讀檢查、程序匹配與檔案集合覆核。
- `mtime-verification.json`：以原始整數 mtime_ns 覆核修改時間，同時再次比對 67 個 hash / size。前一份證據以 PowerShell DateTime 經 locale 字串轉換造成精度遺失，mtime 判定以本份為準；原證據保留供核對。

適用規則：`docs/project-control/storage-growth-containment-v1.md` 的 fixture cleanup 與失敗診斷保留要求，以及 `storage-top3-retention-review-20261001.md` 的逐項保留條件。本輪結果只適用一個 54.7 KiB 目錄，未推論全部 Temp fixture 或前三大資料夾。

LAST_GOOD = Top-three retention review checkpoint 659ea3d321751bf92620853cb8035c0c71ebb47e
CURRENT = One exact fixture inspected; synthetic identity confirmed; cleanup held
FIRST_BROKEN_TRANSITION = Current pinned fixture allocates its Temp root without root cleanup
ROOT_CAUSE = Current fixture t.after restores KRM.rollover only; historical generator version remains unverified
MINIMAL_FIX = Read-only inspection completed; no producer or runtime changes
FILES_CHANGED = docs/project-control/storage-single-location-review-krm-abort-02c5oj-20261001.md
TESTS = Inventory 67 files; literal payload 12/12; scoped deployment metadata 42; exclusive reads 67/67; content/size/mtime_ns 67/67 unchanged
LIVE_ACCEPTANCE = N/A; static fixture retention audit
GIT_CHECKPOINT = This document commit on codex/storage-growth-containment-v1
PRODUCTION_TOUCHED = READ_ONLY_NO_MUTATION
REMOVAL_EXECUTION = NONE
REMOVAL_THIS_RUN_BYTES = 0
SINGLE_LOCATION_REVIEW_COMPLETED = YES
CLEANUP_READY = NO
READY / DONE = NO; overall retention closure remains OPEN
PROJECT_CONTROL_ACK = NOT_RECEIVED
DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 本輪為靜態 artifact 身分、引用、檔案內容與 pinned source 的保留依據查核，僅保存報告與唯讀結果；未修改 runtime、control-flow 或 producer，未建立 fixture 或刪除資料。
DEBUG_TOOL_EVIDENCE = Exact local inventory.json, content-and-references.json, access-and-stability.json and mtime-verification.json in the evidence directory listed above
DEBUG_TOOL_CHECK = PASS sha256:42cdbf44639cb2c7
