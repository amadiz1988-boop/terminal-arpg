# G8L-183 部署驗證加速

2026-10-13 22:07（台灣時間）。本次為來源與非正式環境驗證；正式部署六分鐘目標為 NOT_MEASURED。
範圍：單次完整驗證、Browser 與 health 並行、每輪一次 ACL 檢查；略過 E（遠端 authority 重用）。
Production、DB、gb-184、gb-gacha 均未操作，任務分支不合併 main。

已將 main `68059ad9` 合併至任務分支，提交 `c98a2268a2d066c88affda1c80862a0571d29da6`。
PR #50 與 #46 的 head diff 均未修改衝突檔 `krm-executor-contract.mjs`，因此未觸發等待。
import 同時保留目錄防護與 main 的摘要快取。executor 行數超出既有上限時，將快取生命週期移至原快取模組，未放寬上限。

## 改動

- 每次 executor action 啟用快取時做一次 owner／ACL 准入；載入及寫回仍比對目錄身分。Windows ChangeTime、inode、mode 等改變時拒絕後續持久化讀寫，下輪重新檢查 ACL。初次建立目錄另含取得 SID 與設定 ACL 的初始化。
- 完整 bundle 驗證成功後綁定整個子檔集合與 stat 身分。再次命中前做 diff；新增、刪除、替換、同大小修改都使舊結果失效。強制驗證也更新可重用結果，減少下一次重驗。
- 最終收據寫入前的強制完整檢查同時繞過 predecessor snapshot 與持久摘要快取。
- 新增 `ops/ro-stack/krm-parallel-acceptance.mjs`，以兩個隱藏子程序同時執行既有 Browser 與 v2-health CLI，保留雙方 log，等待兩者退出；任一失敗回 BLOCKED。此入口不產生 acceptance、不執行 finalize。

共享路徑政策檔仍屬 NOT_TOOLING。預演自檢起點更新為上述合併提交；既有 Production release pin 的 continuation 限制維持，採用本版需新 release／正常准入。

## 實測

同一台 Windows 主機、相同既有 fixture，各一輪，未清除作業系統檔案快取。小型 HP60-shaped fixture 比較 `c98a2268` 與本次修正，單位 ms：

| 階段 | 修正前 | 修正後 |
| --- | ---: | ---: |
| precheck | 39 | 43 |
| admit | 37 | 4 |
| apply | 1,917 | 1,115 |
| health | 771 | 613 |
| acceptance | 821 | 606 |
| finalize | 1,233 | 1,034 |

這組比較使用既有 `rt.mjs` 的 `SKIPPED_TIMING` continuation fixture，僅供計時。提交 `c106d169` 後完整非正式預演 19/19 PASS，實際 continuation 自檢 1/1 PASS。
全流程內 `verifyBundle.full` 次數由 7 降至 5，包含 fixture 前置與 apply；修正後最慢一次 45.281 ms。

另一組既有 predecessor fixture 為 3,000 個物件，共 204,000,000 bytes。一次完整物件表加 sealed-history 檢查由 7,906 ms 降至 2,274 ms。
比較用舊來源的 executor-contract、release-bundle、legacy-production-baseline、local-ingest-policy 已與 `70f4f3dc` Git blob 核對一致。
此 fixture 驗證全量 predecessor 路徑，不能替代完整 Production bundle、真實 Browser 並行或整次部署計時。

證據目錄：`C:/Users/Administrator/.codex/worktrees/gb-183-run2/`。
`measurements.json` 保存各階段與全量 span；`before-fixture.log`、`after-fixture.log`、`scaled-before.log`、`scaled-after.log` 為原始輸出。

## 驗證與處置

KRM suite：456 tests，454 PASS、0 FAIL、2 SKIP，49.978 秒。
SKIP 為保留版 HP60 產物未提供，以及當時 HEAD 等於自檢 pin。後者已於提交後補跑通過；保留版 HP60 產物仍未提供。
另補實際雙子程序失敗路徑後，並行入口 4/4 PASS；兩者均以 execute=false 拒絕執行 live action。
合併時摘要與 snapshot 測試 26/26 PASS；結構預算與 diff 檢查 PASS。

| Finding | 處置 | 原因 |
| --- | --- | --- |
| 大檔超過行數預算 | FIX_MINIMAL | 移至既有快取模組，維持原功能 |
| bundle 命中僅檢查 manifest | FIX_MINIMAL | 子檔變更會留下舊判定，新增集合與身分 diff |
| 強制完整收據仍能取持久摘要 | FIX_MINIMAL | 整合後需同時繞過兩層快取 |
| 舊 release 無法 continuation 至共享政策變更 | NO_FIX | 保留既有准入限制，本次不擴充 allowlist |
| 六分鐘正式部署與真實 Browser 並行耗時 | RETURN_TO_USER | 待中控在下一次已授部署採用及量測；本輪禁止操作轉蛋部署 |

## 並行入口

以 `node ops/ro-stack/krm-parallel-acceptance.mjs --plan <absolute-plan.json>` 執行。
plan 包含 `health`、`browser` 兩個 CLI argv 陣列及新的非 Production `output` 絕對目錄。
health 固定 `--action v2-health`；兩者須指定相同 `--production-root`。
Browser 的 `--identity`／`--identity-sha256` 須對應 health 的 `--transaction`。
其餘 release、authority、lease、scenario、帳號與明確 execute 門檻均由原 CLI 驗證。
Browser 的 `--output` 仍依原 CLI 準備為空目錄，與並行 log 目錄分開。
確認 `result.json` PASS 後，才沿既有流程產生 acceptance 並進入 finalize。
入口已提供，下一次正式部署是否採用及實際節省仍待量測。

## PR #51 獨立審查修正（2026-10-13，台灣時間）

Astra 審查 `97aa89ea..3012db9c` 及其中 13 筆提交，提出 Windows 多 scope 寫回缺陷，處置為 `FIX_MINIMAL`。
補上兩份快取均落盤及下一 action 均命中的斷言後，修正前重現第二份寫回回傳 `KRM_VERIFY_CACHE_DIRECTORY_NOT_OWNER_ONLY`。
原因為第一份寫入改變目錄 ctime，後續 scope 被自身寫入造成的戳記變動阻擋。
改為同步寫回批次開始前核對所有 scope 的准入戳記；不刷新准入戳記，後續載入與新批次維持原有拒絕規則。
`node --test ops/ro-stack/tests/test-krm-verified-digest-cache.mjs`：15/15 PASS，20.697 秒，含 ACL 變更拒絕、竄改偵測與 finalize 強制雜湊。
結構預算及 `git diff --check` PASS；修正後獨立複核及新 HEAD 的 CI 另由 PR 與 CONTROL_LOG 記錄。Production 計時仍待下次核准部署。
