# W2-1 G8L-24 Service Entry 還原時序

來源修正與隔離 Browser 驗證完成，交中控審查 PR。正式部署及 TEST_PLAYER 驗收未執行。

Linear G8L-24 完整需求已透過 get_issue 讀取。分支從當次 fetch 的 origin/main
`4439a055c2a2a326a3a89f28b983788a4152d064` 建立。

## 範圍與現況

原始需求為 GAP-G8L107-SERVICE-RESTORE-IDENTITY-TIMING：權威角色身分就緒後單次還原，
保留原指令及 receipt/readback，失敗留在服務頁。預估 3 至 5 檔；實際 5 檔。
商人、精煉、卡普拉 UI、app.js、index.html、PA、Native、設定與 DB 均無修改。

main 已包含 G24 已接受的身分等待與 microtask 身分重查。新增測試重現剩餘缺陷：
12 秒身分等待逾時只在隱藏服務面板寫入錯誤，作用中的畫面仍為掛機頁。
實際 index.html 與未修改 app.js 的 G107 fixture 在修正前明確失敗，
錯誤為 `identity failure must remain on the restored service page`。

最小修正沿用服務入口的既有錯誤容器。逾時選取服務頁並隔離掛機 DOM，
不進入 ServiceEntrySession、不送服務指令、不播放轉場。重試再次核對精確 charId；
身分晚到不自動重送。玩家明確重試時以 restore 模式重用原 pending/READY 指令與收據。
玩家主動導覽會取消尚未完成的初次還原，舊逾時回呼失效。

## 驗證

| 命令或驗證 | 結果 |
| --- | --- |
| npm test，沿用既有 npm 快取 Vitest 5.0.1 | PASS，6 檔、104 項 |
| node scripts/check-structure-budget.mjs | PASS |
| npm run test:structure-budget | PASS，10/10 |
| node --test scripts/test-service-entry-context.mjs scripts/test-world-tree-entry.mjs | PASS，29/29 |
| test-world-tree-real-app-browser.mjs --restore-only | PASS，16 步 |
| 同 runner --identity-timeout-only | PASS，6 步 |
| test-service-entry-web.mjs | 48 PASS、1 基線 FAIL |
| test-service-entry-admission.mjs | 3 PASS、16 基線 FAIL |

Browser 涵蓋 1440×900 與 390×844。正常還原驗證 bootstrap 等待、單次派送、同圖無轉場、
READY refresh 與重複 persisted pageshow 保留 commandId、pending verification 不重送。
逾時驗證服務錯誤可見、掛機與戰鬥紀錄 DOM 隔離、未就緒重試無 POST、
身分晚到不自動送指令，明確重試才走正常 authoritative receipt/readback。
另以元件測試驗證 READY 收據經身分逾時後重試仍無新 POST 或動畫。
Browser console/page errors 均為 0，fixture temporary tree 清理完成。

測試以 loopback 隔離 synthetic HTTP authority 執行。原 RO 圖片僅從既有非正式 artifact
`ci824-krm-final-assets-v1.2.0/package/assets/public` 唯讀供應，未複製入 Git。
未涵蓋的私人素材、真實 BFCache eligibility、實體手機與 Native authority 維持 NOT_MEASURED。
未使用 gameplay Test Acceleration，沒有重跑養成或導航前置流程。

本機證據：`C:/Users/Administrator/.codex/visualizations/g8l24-w2-1-20261012/`。
`red-timeout-with-assets/evidence.json` 保存修正前失敗；
`green-restore/evidence.json` 與 `green-timeout-final/evidence.json` 保存成功與來源 hash。
第一次 fixture 缺少私人角色素材而停在登入，屬測試前置阻擋，未計入缺陷重現。

## 既有基線阻擋與 review 處置

| finding | 證據 | 處置及理由 |
| --- | --- | --- |
| 身分逾時仍顯示掛機頁 | 實際首頁 red fixture、context test | FIX_MINIMAL，屬原始失敗隔離驗收 |
| 玩家導覽後舊逾時仍寫錯誤 | context test | FIX_MINIMAL，使原初次還原取消後不再接管畫面 |
| frozen UI 測試仍比對 42f2bd5d 舊 dispatch | service-web.txt，merchant-frozen-ui.mjs 差異 | NO_FIX，測試與商人/精煉 UI 均與 origin/main 完全相同；本次不改服務 UI 或更新舊 UI pin |
| admission VM 缺少 httpErrorStatus | targeted.txt，16 項 ReferenceError | NO_FIX，測試、Dashboard handler 及所有直接 import 與 origin/main 相同；不擴修未變動的 API fixture |
| main 缺少 debug checker | git ls-files scripts/check-debug-tool-evidence.mjs 無檔案 | NO_FIX，沿用既有本機 checker 驗證本任務 registry fragment，未將其他 owner 工具納入 PR |

上列基線失敗無新增；npm test 與本次受改動的 source/Browser 驗收均通過。
全專案 READY 仍須中控處理既有測試基線與正式驗收。

## 參考與權威

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_REFERENCE_INHERITED = YES
REFERENCE_DOSSIER = docs/openkore-reference/reference-index.yml topic40; docs/reference-mining/topics/reconnect-session-character-lifecycle.md; G24 source ACK eb29e0b7a741c43000e45dac61cba2e38377634f
OPENKORE_REFERENCE_COMMIT = 51de1ddfc4449ae5217f6886de702f87ca934030 historical reference
OPENKORE_BEHAVIOR_COMPARED = YES; authoritative state loaded before owned-phase restore, no blind replay
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES; serviceEntryReady still requires final command, exact identity, receipt, owner, revision and current readback
REFERENCE_CONFLICT_RESOLVED = YES; no change to PA/rAthena service or transaction rules
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = NO_NOT_NEEDED; preserve accepted readiness and reconciliation implementation
RESULT_EQUIVALENT_OR_BETTER = YES_FOR_ISOLATED_WEB_RESTORE; live gameplay NOT_PROVEN

LAST_GOOD = G24 accepted identity gate integrated into current main
CURRENT = bounded restoration failure presentation and exact-identity retry guard
FIRST_BROKEN_TRANSITION = held homepage identity reaches deadline but leaves Farm active
ROOT_CAUSE = timeout only annotates an inactive panel and consumes the restore marker
MINIMAL_FIX = select existing service error surface without entry; explicit retry uses saved character and restore reconciliation
FILES_CHANGED = service-entry.mjs; test-service-entry-context.mjs; test-world-tree-real-app-browser.mjs; G24 registry fragment; this report
LIVE_ACCEPTANCE = NOT_RUN
GIT_CHECKPOINT = fix/G8L-24-service-restore-timing; exact SHA is the PR head
PRODUCTION_TOUCHED = NO
SOURCE_READY = YES_FOR_SCOPED_RESTORE
READY / DONE = NO_FOR_FULL_PRODUCT; SOURCE_AND_PR_HANDOFF_ONLY
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = g24-service-restore-context, g24-service-restore-realapp
DEBUG_TOOL_COMMAND = node --test scripts/test-service-entry-context.mjs scripts/test-world-tree-entry.mjs; node scripts/test-world-tree-real-app-browser.mjs --restore-only --output C:/Users/Administrator/.codex/visualizations/g8l24-w2-1-20261012/green-restore; same runner --identity-timeout-only --output C:/Users/Administrator/.codex/visualizations/g8l24-w2-1-20261012/green-timeout-final
DEBUG_TOOL_RESULT = PASS for registered scoped restore tools; unrelated baseline failures listed above
DEBUG_TOOL_EVIDENCE = source-final.txt; green-restore/evidence.json; green-timeout-final/evidence.json under the evidence root
DEBUG_TOOL_GAP_ID = GAP-G8L107-SERVICE-RESTORE-IDENTITY-TIMING
DEBUG_TOOL_CHECKER = existing local scripts/check-debug-tool-evidence.mjs outside main; task-specific registry fragment only
DEBUG_TOOL_CHECK = PASS sha256:c5d0735004ca2bd2
