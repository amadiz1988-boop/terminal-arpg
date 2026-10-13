# Storage Growth Containment V1

生效：2026-10-01，使用者要求「持續處理前五名、找出膨脹原因、先固化規則止血」。
WORKLINE = STORAGE_RECLAIM / ARCHIVE_EVIDENCE_RETENTION
G8L-99 = CLOSED_UNCHANGED

## 已確認的原因

1. 已產生 s14 證據的 `krm-rollover-admission.mjs:73-79` 同時加入前代包內歷史副本與 original_path，`:147` 僅以 path 去重。`krm-release-bundle.mjs:168-174` 再逐筆 copy 到新 predecessor-evidence。登記的 pc-release-tooling-89-92 副本仍有相同行為。不同路徑下的相同 bytes 因此被再次保存；本次確認的封存大小約 3.08、5.94、11.68、23.17 GiB。
2. `build-native-candidate.py:408-414` 清理特定未忽略的測試產物後，以 Git clean 檢查來源；被忽略的 `.vs/build` 中間檔不出現在這項檢查。容量盤點發現 artifacts 內 23 份 `.vs` 共 36.69 GiB。
3. Temp 第一層觀察到 10455 個 krm-executor 與 2474 個 krm-abort 目錄，證明 fixture 殘留。個別測試的殘留原因尚未逐一定位，不能將所有殘留歸因於單一 runner。

四個大型 sealed 包共 36676 筆相同 path/hash 歷史項目，每份約 22.88 GiB；52 個抽樣檔案四份 SHA256 相符且 file identity 不同。這是冗餘證據，沒有授權改寫既有 sealed 契約或直接刪除三份。

完整本機證據：`C:/Users/Administrator/.codex/visualizations/2026/10/01/01a0f508-b4d1-73f3-9dca-048ab9d65cd0/storage-cleanup/summary-and-growth-diagnosis.json`；抽樣證據為同級上一層 `artifacts-slimming-feasibility.json`。Git 文件保存摘要與規則；原始 machine evidence 留在本機，沒有把大型封存再複製進 Git。

## 立即規則

### 新封存

- 舊的 recursive predecessor seal 暫停新增輸出。既有服務、證據、rollback 保持有效。
- 新封存使用精確 file/reference plan；禁止把整份 transaction、bundle、predecessor-evidence 再包一層。
- 單份內容只保存一個 canonical byte object，各版本的 path、identity、journal 差異以引用記錄；這是新版本契約的設計要求，目前尚未實作或部署。不得直接以 symlink/hardlink 代替既有驗證契約。
- 新格式需完成 reference 存在性、SHA256、rollback、離線還原及舊格式相容測試。原 owner 發布正式版本前，HOLD 維持。

### 建置與測試

- 開始前列出 source SHA、owner、output root、預估 output/temporary bytes、終止與清理方式。保留原始碼、exe/dll、必要符號檔、receipt、測試結果。
- 成功且輸出 hash 驗證完成、active builder=0 後，列清單清理 Git ignored compiler intermediates。Windows 使用 LiteralPath，驗證絕對路徑、reparse point、檔案未變及使用中狀態。
- 失敗建置保留有期限的必要 diagnostics；owner 必須記錄原因與到期時間，無界保留不接受。
- Test fixture 使用 finally 清理自己建立的 temporary tree；失敗時列出殘留路徑、bytes、owner。最多三次嘗試，清理失敗後停止新增同類 fixture。
- 新 worktree 先查可重用者。刪除 worktree 前確認 owner/terminal ACK、dirty/untracked/WIP、未推送 commits、Git 可重建性及必要的 ignored 證據。不得按目錄年齡直接刪。

### 容量阻擋與成長警告（2026-10-10修正）

| 項目 | 門檻與處置 |
| --- | ---: |
| 一次新增輸出加 temporary bytes | 超過 5 GiB：警告，空間足夠時續作 |
| 執行後剩餘磁碟空間 | 至少 100 GiB：現行服務與回復預留，不足時阻擋 |
| 同 hash 不同 path 的額外內容 | 超過 256 MiB：警告 |
| 相對前代 sealed 大小 | 超過 1.25 倍：警告 |
| 計畫 file rows | 100000 |
| fixture 嘗試 | 3 次 |

使用者於2026-10-10明示：小量輸出不應因容量工具的範圍限制阻擋效率；真正異常膨脹或耗盡磁碟風險須回報。此節優先於舊 NON_PRODUCTION-only 與所有數值一律阻擋的規則。

- 唯讀容量檢查接受 NON_PRODUCTION 與 PRODUCTION；正式路徑如實標示 PRODUCTION。PASS 不新增部署、刪除、寫入或角色操作權限，原部署流程繼續驗證授權、來源與回復。
- 預留空間足夠、計畫完整的小量輸出直接 PASS，owner 接續已授工作，無須另送普通 ACK 或人工批准。
- 單次新增量、重複量、相對成長超過上述保守門檻時，輸出 warnings、capacityAlerts 與 requiresCapacityReport=true；無阻擋錯誤仍為 PASS/exit 0。owner 保存原因與容量數據交中控，回報不阻塞已授接續。反覆增長須由中控核實原因與剩餘峰值，不能以每次 PASS 宣稱長期容量安全。
- 預留不足、容量未知或溢位、非法計畫、遞迴複製歷史封存維持 BLOCKED/exit 2。停止本項新輸出並回報，其他合法獨立工作續行。
- 100 GiB 暫沿既有服務與回復預留，尚無量測證明可安全降低；它是預留不足門檻，不代表磁碟已耗盡。調整須依實際服務、回復與並行輸出峰值，由中控決定並記錄依據。
- 不為每個小封存建立專用授權流程，不改標路徑繞檢查，不新增排程或容量 framework。

### 執行 preflight

`node scripts/storage-budget-guard.mjs --plan <exact-plan.json>`

計畫 schema=storage-plan-v1；必填 operation(seal/build/test/worktree/backup)、owner、scope=NON_PRODUCTION或PRODUCTION、absolute outputRoot、extraBytes（完整列入暫存及尚未產生的中間輸出）、files。每筆 files 必填相對 path、非負 bytes、SHA256。CLI 從 output volume 取得實際 freeBytes，忽略計畫中的 free-space 聲明。測試用 evaluator 可注入 freeBytes。

Seal 另需 previousBytes、evidenceContract=REFERENCE_ONLY_V1、referenceVerification=PASS。Build 需 cleanupAfterVerifiedSuccess=true 與 preserve=[binary,symbols,receipt,sourceIdentity,testEvidence]。Test 需 finallyCleanup=true 與 maxAttempts。Worktree 需 existingReuseChecked=true。

Backup 使用明確的 operation=backup，沿用 storage-plan-v1 與上述阻擋／警告分級，scope 依實際目的地標示。
每個 volume 提供該次備份的完整批次 plan；同槽所有 Server／DB 輸出、暫存與還原驗證的新增容量尖峰完整計入 files／extraBytes，不得拆計畫規避上限或剩餘空間保留量。
跨獨立 volume 的加密 replicas 各自完整計費，共享 hash 不抵減任何目的地容量；每份 plan 內的同 hash 不同 path 重複超過 256 MiB 觸發警告，recursive history 禁令仍阻擋。
備份及 DB bytes 未量測時維持 BLOCKED；files.bytes／extraBytes 的 null、NaN 或缺值沿用既有非負 safe integer 檢查，未知容量不得填零或漏列。
同槽其他在途輸出、尚未產生的剩餘階段峰值及必要回復輸出，須納入 files/extraBytes，避免重複計入已實際占用的空間。
上述每 volume 完整計費是 caller plan 的要求；guard 仍只檢查單份 plan，沒有跨計畫彙總引擎、例外或 bypass。

Guard 為唯讀容量與結構檢查，信任完整的 caller plan；不驗證所列 SHA256 是否符合磁碟內容，也不證明外部 reference resolver 已驗收。PASS 不授予 backup、還原、build、deploy、刪除或 Production 權限。自報 plan 欄位不能取代真實 evidence。

## 接線狀態與限制

AGENT_POLICY = ACTIVE_IN_SHARED_AGENTS
CAPACITY_GUARD = IMPLEMENTED_READ_ONLY
LEGACY_PRODUCER_AUTOMATIC_INTERCEPT = NOT_INSTALLED
KRM_FORMAT_REPAIR = NOT_IMPLEMENTED
PRODUCTION_MUTATION = NONE

舊工具被 release SHA/hash 綁定；本輪不修改其 bytes、不更新 release identity、不停止服務、不接管 owner。後續 Agent 必須執行 guard；已在跑的程序與繞過規則的舊 script 未被 OS 強制攔截。不能把 policy 已生效寫成所有 producer 已自動修復。

## 前五名處理紀錄

| 目錄 | 本輪已刪除邏輯容量 | 狀態 |
| --- | ---: | --- |
| .codex/artifacts | 13.3561 GiB | 2295 個 .obj/.iobj/.ipdb；成品、receipt、tracked 狀態驗證通過 |
| ghost-island-production | 0 | 已讀 journal，逐批保留契約未建立，保持原狀 |
| AppData/Local/Temp | 8.8289 GiB | 1530 個中間檔，驗證通過 |
| .codex/worktrees | 17.6647 GiB | 3060 個中間檔，驗證通過，未刪 worktree |
| .codex/.chatgpt-projects | 0 | 已查 build；缺 receipt 或未滿 48 小時，保持原狀 |

兩批累計 6885 檔、39.8497 GiB。這是已完成清理的紀錄，不代表所有可清資料皆已清除。後續沿同一清單處理，禁止為湊容量擴大到 source/private assets 或重啟 G8L-99 analyzer。


第二批結果及累計：同一 evidence 根目錄 `storage-cleanup-pass2/cumulative-summary.json`。兩批僅清理 .obj/.iobj/.ipdb；.pdb/.lib、最終 binary 與 receipt 均保留。容量為刪除檔案的 logical bytes，實際 volume free space 另受同時寫入影響。

## 驗證紀錄

LAST_GOOD = G8L-99 terminal accepted source 8398055d; independent storage scope
CURRENT = Shared policy plus read-only preflight and two verified cleanup batches
FIRST_BROKEN_TRANSITION = Admission deduplicates history by path then sealer copies all references
ROOT_CAUSE = Repeated predecessor embedding plus retained ignored build intermediates
MINIMAL_FIX = New-output HOLD and budget guard; versioned legacy producer repair remains open
FILES_CHANGED = AGENTS.md; policy; budget guard; tests; tool registry
TESTS = 18/18; observed history paths BLOCKED; 6885 cleanup postchecks passed at batch level
LIVE_ACCEPTANCE = N/A non-runtime storage policy; no game service changes
GIT_CHECKPOINT = codex/storage-growth-containment-v1 (resolve exact commit on branch)
PRODUCTION_TOUCHED = NO_MUTATION
READY = YES_FOR_POLICY_AND_PREFLIGHT_ONLY
DONE = NO_FOR_AUTOMATIC_PRODUCER_REPAIR
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = storage-budget-guard-v1
DEBUG_TOOL_COMMAND = node scripts/storage-budget-guard.mjs --plan C:/Users/Administrator/.codex/visualizations/2026/10/01/01a0f508-b4d1-73f3-9dca-048ab9d65cd0/storage-cleanup-pass2/observed-history-plan.json
DEBUG_TOOL_RESULT = PASS (expected BLOCKED for actual historical paths; no output copied)
DEBUG_TOOL_EVIDENCE = storage-cleanup-pass2/observed-history-plan.result.json; node --test scripts/test-storage-budget-guard.mjs PASS 18/18
DEBUG_TOOL_CHECK = PASS sha256:85f9bd898f9b3c85

### PC9 backup source 擴充驗證（2026-10-03）

`node --test scripts/test-storage-budget-guard.mjs` 一次通過 24/24（原有 18 例加新增 6 例）。本輪僅加入 backup operation 與計費政策，未執行真實備份或還原；G8L-99 維持 CLOSED，Git checkpoint 由 PC 收取這三檔 patch 後建立。
