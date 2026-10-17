## 分支、提交與 Linear 規則（最優先，與其他規則衝突時以這裡為準）

### 主線
- main 是唯一的主線，所有工作最後都要合併回 main。
- 整合工作依照 docs/control/MAINLINE_INTEGRATION_PLAN.md 的批次順序進行，一次只處理一批，驗收通過才進行下一批。

### Linear 對應
- 每個任務都要有 Linear 任務（編號格式 G8L-數字）。沒有 Linear 任務就不要開分支，要先請使用者建立任務。
- 一個 Linear 任務只對應一條分支。
- 分支命名：<類型>/G8L-<編號>-<簡短英文描述>，例如 feat/G8L-123-refine-ui、fix/G8L-456-login-crash。類型限 feat、fix、refactor、docs、test、chore。
- commit 訊息格式：G8L-<編號>: <中文說明>，例如 G8L-123: 修正精煉材料流程。
- PR 標題也要以 G8L-<編號> 開頭。

### 分支數量
- 每條分支都從最新的 origin/main 開出。
- 同時開啟的 PR 最多 10 個（G8L-216 23:06 裁定）；超過時，要先完成或封存舊 PR，才能開新的。分支仍依每個 Linear 任務一條管理。
- 不要開新的 worktree，除非使用者明確同意。
- Parallel Codex runs may each use one new dedicated worktree when the user requested parallel dispatch; remove it after merge.

### worktree 與磁碟空間規則（2026-10-17）
因 `C:\Users\Administrator\.codex\worktrees` 曾膨脹約 250GB、`E:\codex-task-data` 曾達約 180GB（各任務資料夾常留完整 Native 編譯約 2GB，例如 g186-all 20GB、g211-reconnect-stress 14.5GB），所有 CLI 必須遵守：
1. PR 合併或關閉後立即 `git worktree remove <路徑>` 並 `git worktree prune`；刪前確認無未提交改動，有則保留並回報。
2. 同時存在的 worktree 最多 5 個（與進行中分支上限一致），超過須先收舊的才能開新的。
3. Native 編譯產物不可每個 worktree 各留一份：用共用輸出位置，或部署／測試完成後刪除該 worktree 的建置輸出（build、x64、Release/Debug、.vs、obj）。
4. 每日清理：已合併且超過 1 天未動的 worktree 自動移除；有未提交改動的只列出不刪。
5. 測試暫存一律寫 `E:\codex-task-data\<任務>\`，用完刪大檔，路徑不可漏斜線。
6. 任務資料夾只留證據（.md、日誌、JSON、截圖），不可放完整編譯輸出、repo 複本、node_modules、大量快照；需要 exe 時只留用到的那一個檔。
7. 任務結束（PR 合併或關閉）就刪該資料夾內的編譯產物與暫存，只留報告。
8. 部署備份（prev exe）只留最近一份，新版確認穩定後刪更舊的。
9. 壓力／重連測試的大量日誌要有上限或測完壓縮／刪除，只留結果摘要。
10. 單一任務資料夾超過 1 GB 要在回報中說明原因。

### 提交與推送
- 每完成一個段落，就 commit 並推到 origin，不要讓工作只留在本機。
- 任務完成並驗收通過後，合併回 main，再刪除那條分支（本機和遠端都刪）。
- 禁止 force push、對已推送的分支 rebase，以及 reset --hard，除非使用者明確同意。

### 回報
每次工作結束時，回報以下內容：
- 這次處理的 Linear 任務編號
- 動了哪些分支，以及推送結果
- 目前進行中的分支數量
- 還有哪些沒推送，以及原因

### CONTROL_LOG 與 Linear 同文回報
- 每項工作開始與完成、中止或卡住時，在 docs/control/CONTROL_LOG.md 最上方新增當下紀錄，禁止修改既有紀錄或補造過去事件。
- 每筆紀錄使用台灣時間，列出 Linear 任務、工作內容、分支與已知 commit SHA、推送結果、部署、測試、下一步及待決策事項。
- 沒有 Linear 任務時，先請使用者建立。日誌分支固定為 control-log，屬共用回報分支；產品任務分支仍依各任務命名。
- 將日誌變更單獨 commit，推送至 origin/control-log；該提交相對其父提交只可變更 docs/control/CONTROL_LOG.md，不夾帶其他工作內容。
- 推送成功後，將該筆原文完整留言到對應 Linear 任務，核對遠端 SHA 與留言內容。
- 部署、合併 main、刪除分支等高風險動作，開始紀錄推送及 Linear 留言兩者都成功後才可執行；回報失敗時保留當前狀態。
- 同步失敗時如實記錄失敗及原因；不得改寫舊紀錄、預報成功，或為重試重複執行產品操作。
- 紀錄中的 SHA 與推送結果描述寫入當下已完成的工作提交。該筆日誌自身的 SHA 在提交後才存在，推送結果在推送後才確定；開始時尚未執行者明示尚未執行。日誌自身的最終 SHA 與同步結果在當次對話回報，不遞迴產生「回報的回報」。
- 每次結束另在對話回報任務、分支、SHA、推送與同步結果、未推送項目及原因。未盤點的全專案進行中分支數明示未確認。

## 連線與通訊鐵律（G8L-211，2026-10-18，優先適用）

網頁、dashboard、relay、DB 與 Native 之間的資料交換一律照 [agents-connection.md](docs/project-control/agents-connection.md)；違反任何一條不准合併。

## AI 分工與派工規則

Grok Bot 為中控，負責理解指令、拆任務、派工、審查 PR 與追進度；審查、rebase、測試、紀錄用 `claude-sonnet-5-5` medium（先用 Cursor CLI 額度，用完改用 Claude Code CLI），只有 UI 和架構設計用 Opus；粗工實作用 Codex CLI `gpt-6.1-sol`（effort 由中控派工時指定並記錄）；專案管家定時唯讀檢查 Linear／Git。每個任務必須有 `G8L-<id>` 編號，分支為 `<type>/G8L-<id>-<slug>`，禁止 `wip/` 分支；commit 以 `G8L-<id>: ` 開頭，並記錄至 `docs/control/CONTROL_LOG.md`。PR、分支與 PR 內文不得掛在使用者手動待辦卡下。並行數由中控依狀況決定，會改到同一批檔案的任務必須依序執行，任務合併後移除其 worktree。遊戲內容與功能方向先詢問使用者，純修 bug 的正式部署由 Grok Bot（中控）決定；合併 PR 由 Grok Bot（中控）判斷執行，且必須先推送 CONTROL_LOG MERGE START 並同步 Linear 留言成功後才合併；禁止 force push。正式部署前一律先用部署工具的非正式預演（rehearsal／fixture／CI，不得另起第二套 runtime）跑到全綠；部署期間凍結 main，只允許已記錄的例外。禁止用本機儲存的 git 憑證或 token 直接呼叫 GitHub API，GitHub 寫入只走 `git push` 或核准的 GitHub 連接器；agent 工作不得終止非本次 run 啟動的程序，也不得終止 git。在使用者 PC 上執行的 Codex／Claude／Cursor CLI 與長時間工作一律隱藏視窗在背景執行（如 `Start-Process -WindowStyle Hidden`）。所有紀錄與回報時間一律用台灣時間（UTC+8）。每個 Codex／CLI 任務的 CONTROL_LOG START 條目與 Linear START 留言必須寫明實際使用的 `model=<x> effort=<y>`（依命令列或 session 記錄，不得猜測）；Opus 5.5 推理上限為 medium，超過須先告知使用者。

### 決策權與完成定義

本節取代「AI 分工與派工規則」原部署決策限制，並更新「中控成果導向持續授權」、「9. UI Policy」及「12. Completion Definition」；被取代原文見[條款異動紀錄](docs/project-control/decision-log/2026-10-12-g8l-165-decision-authority-and-done.md)。

1. 遊戲內容與功能方向屬於使用者：凡影響遊戲內容（新玩法、新系統、數值／平衡變更）必須先詢問使用者，不得自行決定。
2. 技術決策（合併 PR、分支、部署工具）與純修 bug 的正式部署由 Grok Bot（中控）決定，目標是推進專案。
3. 玩家體驗品質（Web 延遲、反應慢、卡頓、載入時間）由 AI 團隊自測自修，屬於每個功能／修正的 Definition of Done：PR 必須記錄量測值（首頁載入時間、主要 API p50/p95、操作反應時間、long task／掉幀）；出現退化自行修正，不詢問使用者；正式驗收也必須包含這些檢查。使用者只審成果。

## Complete Web promotion payload

單項部署不適用，只用於 KRM 歷史回復（單項部署見 single-item-deploy-v2）。
WEB_DEPLOYMENT_MANIFEST = COMPLETE_PROMOTION_PAYLOAD
MULTI_MANIFEST_SINGLE_PROMOTION = FORBIDDEN
PRECOPY_OUTSIDE_LEASE = FORBIDDEN
LEGACY_256_FILE_LIMIT = SUPERSEDED

Normal and first GitHub promotions require the `web-complete-v1` contract in `docs/project-control/web-atomic-full-manifest-delivery-v1.md` and the independent limits in `web-manifest-safety-policy.json`. One candidate, one complete manifest, one lease and one Web deployment receipt. Prestage, exact provenance/hashes, complete rollback and postdeploy fileset checks gate final baseline advancement. Production cannot fill missing candidate files. Historical subset manifests are retained only for historical rollback and isolated compatibility fixtures.

## Native first-promotion entry

單項部署不適用，只用於 KRM 歷史回復（單項部署見 single-item-deploy-v2）。
NATIVE_PROMOTION_PATH = AVAILABLE. Native candidates are built only through `scripts/build-native-candidate.py`, admitted with a pinned `scripts/prepare-native-candidate.mjs` manifest, and deployed only through `ops/ro-stack/deploy-native-candidate.mjs` using an owned first-promotion lease.
The default entry is read-only; actual mutation requires explicit Production
authority and `--execute true`. Native precedes Web. Exact hashes, 18-capability
superset, rollback, one runtime, ProcDump and final linked receipts are mandatory.
Canonical contract: `docs/project-control/github-first-production-promotion-protocol-v1.md`.

## GitHub canonical authority V6, 2026-09-24

SAFE_CANONICAL_GITHUB_RECONSTRUCTION_V6 supersedes older local source-authority
and V4/V5 publication-blocker declarations below for this governance cutover.
Web authority: https://github.com/amadiz1988-boop/terminal-arpg.git, refs/heads/main.
Native authority: PRIVATE https://github.com/amadiz1988-boop/ghost-island-rathena.git,
refs/heads/main, accepted source a4c736d865eeedca398aad97aeff1c1036f2dc39.
Runtime asset authority: PRIVATE ghost-island-assets immutable Release
web-runtime-assets-v1.1.0, exact package/manifest hashes in
`docs/project-control/production-release-authority.json`.
Source edits begin from fresh canonical GitHub clones. Existing dirty source,
V4 worktree, old Native bundle history and old local routing rows are retained
as evidence; they confer no future promotion authority. Active workers keep
their isolated work pending an explicit task routing update. V6 worktree:
`C:/Users/Administrator/.codex/worktrees/github-reconstruction-v6/terminal-arpg`,
branch `codex/github-reconstruction-v6`; published authority is main.
Do not copy runtime licensed assets into public Git. The 478 pre-cutover RO
binary objects are LEGACY_PUBLIC_HISTORY_EXCEPTION; normal forward commits
preserve their published ancestry. Every future licensed asset uses a pinned
private immutable release. See `docs/project-control/safe-canonical-reconstruction-v6.md`.
Production deployment remains a separately authorized manifest/receipt/lease
operation. No V6 source acceptance grants a runtime restart or deployment.

# 鬼島傳說工作規則

本文件是每個 Work／Codex 工作的第一份上下文。專案目前以 `ops/ro-stack/dashboard.mjs` 提供的 8788 Dashboard 為唯一玩家入口，rAthena Renewal、SERVER_AGENT／PA 與 MariaDB 為現行服務。OpenKore 保留為歷史參考，runtime count 維持 0。Vinext 瀏覽器 demo 與 D1 API 原型只保留為封存程式碼，接手時依 `docs/CURRENT_STATUS.md` 判斷實際執行環境。

本批 G8L-156 交付 PR 到 main，保留待審，不自行合併；[條款異動清單](docs/project-control/decision-log/2026-10-12-g8l-156-b01-rule-changes.md)記錄本批移出、改寫與退休內容。上方 main 現行權威與發布條款優先於分拆檔案中的舊 authority 宣告。

## 結構效率方向（2026-10-10）

部署成本必須與本批差異成正比；規則、程式檔、工作樹與 worktree 不得無界增長。所有開發、部署工具與治理文件變更遵守 [結構效率方向與防劣化規則 V1](docs/project-control/structure-efficiency-direction-v1.md) 的 R1～R6：發布工具進 Git 且不遞迴展開歷史；變慢時修工具或刪流程；一題一節、加一刪一；Git 與 worktree 可判讀；大檔只減不增；Schema 走 migration。收斂工作線為 STRUCT_W1～W3（Linear G8L-148～150）。

## 中控成果導向持續授權（2026-10-10，優先適用）

使用者已明示：成果出現前，既定功能結論內的工程安排與授權限制由中控決定，只有影響或偏離人類參與確認的功能結論才請人類授權。PC負責原owner協調、共享資源、必要修復、測試、發布、exact release採用、部署及验收完整接續；同scope舊逐步人工批准限制由PC依本授權消除，無須人類逐窗重授。Worker工程阻擋回PC處理；PC停止條件不自動等於人類批准條件。

保留資料、人類活動及必要source／lease／drift／容量／回復／health／Browser證據，遵守工具安全拒絕與平台限制；本授權不產生未觀測的PASS。新增或偏離既定遊戲內容、玩法、數值、費用、獎池、UI 功能方向及資料保存結果，先詢問使用者；既定功能內的技術安排、純修 bug 正式部署及玩家體驗品質修正依「決策權與完成定義」執行。完整流程見 [中控成果導向持續授權](docs/project-control/deployment-scope-stop-rules.md)。

## 規則結構與索引

本文件只放不變原則與索引（R3：上限 400 行，由 `node scripts/check-structure-budget.mjs` 經 `npm test` 的 pretest 檢查）。下表主題檔由本文件逐字移出，屬本文件 policy 的一部分，效力與本文件相同；章節編號沿用原編號。新增規則寫入對應主題檔並標明取代的章節，被取代原文移到 `docs/project-control/decision-log/`。

| 章節 | 主題檔 |
| --- | --- |
| Project Control Dispatch Standard（含 USER_RELAY_MINIMIZATION_V1、LINEAR_TRACKING_PLANE_V1、GitHub First Production 硬規則） | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| 2. Project Control Migration | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| 3. Worker Dispatch Format | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| 10. Token / Context Policy | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| 17. Canonical Workline Templates | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| CONTINUE_IN_PLACE_EXECUTION_POLICY | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| 連線與通訊鐵律（G8L-211） | [agents-connection.md](docs/project-control/agents-connection.md) |
| SYNTHETIC_FIRST_DEBUGGING_GATE_V1 | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| DEBUG_TOOLING_MANDATORY_V1 | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| 14. Default Workflow | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| 16A. Developer Diagnostics / Admin Browser Separation Policy、測試 Fixture 與開發驗證鐵律 | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| DEVELOPMENT_FLOW_EFFICIENCY_POLICY_V1 | [agents-pc-dispatch.md](docs/project-control/agents-pc-dispatch.md) |
| 13C. OPENKORE_CAPABILITY_LAYERING_POLICY_V1 | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| 16. Browser / UI Live Acceptance Policy | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| 第一性原理優先鐵律（含 Representative Evidence / Test Acceleration Rule） | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| Player-flow First 測試鐵律 | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| OpenKore Exit 驗收鐵律（含 navigation-stall-safety 讀取要求） | [agents-debugging-acceptance.md](docs/project-control/agents-debugging-acceptance.md) |
| CONTINUOUS_REFERENCE_MINING_V1 | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| Pre-Implementation Reuse Gate 鐵律（新功能先過 `PRE_IMPLEMENTATION_REUSE_GATE`；schema 只在 `docs/pre-implementation-reuse-gate.md`） | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| OPENKORE-REFERENCE / PA-RUNTIME POLICY 鐵律（1～13B） | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| rAthena Reference Atlas Lookup Gate | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| Quest Flow First Hard Gate | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| RO 來源真實性 | [agents-reference-gates.md](docs/project-control/agents-reference-gates.md) |
| 4. Search Policy | [agents-routing-context.md](docs/project-control/agents-routing-context.md) |
| Routing First 鐵律（含 Persistent Agent 單一來源權威、W1–W4 Closure Source） | [agents-routing-context.md](docs/project-control/agents-routing-context.md) |
| Execution Budget / No-Progress Circuit Breaker | [agents-routing-context.md](docs/project-control/agents-routing-context.md) |
| Context Budget / Routing Report 鐵律 | [agents-routing-context.md](docs/project-control/agents-routing-context.md) |
| 13. Current Product Decision Examples | [agents-product-direction.md](docs/project-control/agents-product-direction.md) |
| Short-Term Product North Star | [agents-product-direction.md](docs/project-control/agents-product-direction.md) |
| Character Life & Social Simulation Direction 鐵律 | [agents-product-direction.md](docs/project-control/agents-product-direction.md) |
| PLAYER WEB RESPONSE EXPERIENCE POLICY 鐵律 | [agents-product-direction.md](docs/project-control/agents-product-direction.md) |
| 新工作讀取順序 | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| Source of truth | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 修改範圍 | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 驗證流程 | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 公開版本發布閘門 | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 提交流程 | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 新 Work／Codex 啟動指令 | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 專案 Skills | [agents-repo-workflow.md](docs/project-control/agents-repo-workflow.md) |
| 部署、驗證重用、受控停機、中控協作（單一現行版本） | [deployment-scope-stop-rules.md](docs/project-control/deployment-scope-stop-rules.md) |
| Storage Growth Containment V1（容量止血旗標與規則全文） | [agents-storage-containment.md](docs/project-control/agents-storage-containment.md) |
| 被取代條文與決策歷史 | [decision-log/](docs/project-control/decision-log/) |

## 部署與容量

### 單項部署流程（2026-10-15 使用者定案，2026-10-17 v2.2 修訂；視窗一律隱藏）
一次只上一項，來源＝正式現況加本項增量；無法確認是「正式現況＋只有本項」就停報，不另組替代。開始前查 control-log 未結案 DEPLOY START 與 RESTART-LOCK，有就停等。工具只用 `ops\ro-stack\deploy-211\` 的 deploy-211 系列（Web）、restart-map.ps1（map，成功後 .bak 只留最新 2 份，PROD 部署該腳本後才生效）、backup-tables.ps1、runtime-guard.ps1；single-item-deploy.mjs、deploy-item.ps1 停用。完整九步與小項最小流程見 [single-item-deploy-v2](docs/project-control/single-item-deploy-v2.md)。
v2.2 三條：(a) 正式前同一份候選在隔離環境預演一次，同時補齊三關（審查、真 Native 重連、工具雙向），候選 SHA 變了就重預演；(b) 部署期間 `E:\codex-task-data\QUIET-WINDOW.txt` 存在＝不准啟動隔離 rathena；檔由中控排空測試 runtime 後建（內容寫項目與開始時間）、全部項目結束後由中控刪，部署工作只檢查；(c) 部署工作不呼叫 Linear、不碰 CONTROL_LOG，在 `<id>\` 寫 START.md／RESULT.md 交中控，等中控回報「START clog 已推送＋Linear START 留言成功」才可 `-Execute`。

1. 列清單：每檔／表列精確路徑、增改刪、理由、相依及載入方式；ABSENT 明記。換／重啟哪些程序由差異決定：Web 只有 node import 的檔才重啟 Dashboard（app.js 視為靜態）；Native 看 `git diff <正式 exe commit>..<候選> -- src/map src/char src/login src/common`，只動 map 就只換 map。
2. 確認來源：Web 每檔「正式機（換行正規化）＝本項基準 commit」才整檔換上；不等就先上漏掉的前序項目，正式機專有內容停報，禁止 main 整檔覆蓋（G8L-257）。Native exe 必含 `git_<完整 commit>_dirty0_` 字串，沒有就重建；record.json 記 commit、dirty、時間、SHA256；舊 exe 來源查不到記 UNKNOWN。
3. 確認啟停：`runtime-guard.ps1 -Action Inventory` 須 SINGLE_RUNTIME_OK；記命令列、PID、session、排程、工作目錄；只用優雅停止，停不下來即停報，重啟途中禁止硬殺。改啟動方式時保留原腳本全部環境變數與旗標。
4. 備份：只備份列明檔案至 `<id>/prev/<原相對路徑>`；DB 只 dump 本項寫入的表；本項改到 dashboard 啟動 SQL 時另備 18 張表：web_sessions、web_support_session_events、web_support_session_action_events、web_account_activity、web_automation、web_accounts、account_external_identity、web_oauth_state、web_account_reauth、web_account_flags、web_rate_limit_locks、web_registration_events、`char`、web_preferences、web_character_releases、web_character_grants、web_voice_messages、inventory（backup-tables.ps1 加 `-AllowTargetOverride`；char、inventory 為 MyISAM）。
5. 換上：以正式機自身副本為準，保留正式機專有差異；相依檔一起換、一起還原，部分失敗還原已動範圍並停報。換 exe 前確認 PID 退出、埠釋放、自動啟動未搶先。
6. 啟動：只啟動本項所需服務。Dashboard 經 `dashboard-service.ps1 stop` → 排程 Ready → `Start-ScheduledTask`（排程跑 `dashboard-service.ps1 start`）；map 經 `restart-map.ps1 -Action restart`。重啟 char 時，起 map 前 char err log 不得有 `PA_ATOMIC_`，否則換回舊 char。
7. 確認上線（1 分鐘內）：/api/health ok:true；新 PID、路徑、3307／6901／6122／5122／8788 OwningProcess；Dashboard 核對必要變數名稱（`GOOGLE_*`、`DISCORD_*`、`PA_*`、`WEB_EXPERIENCE_*`，只記名稱、不印值）；map 核對 connected、物品筆數不變、`AUTH_REJECTED_BY_CHAR`＝0 且無新 QUARANTINED。任一不符即 FAILED，回滾本項。
8. 只測本項：一條本項 smoke，換 map 加測傳送；smoke 不擋部署，失敗另記缺陷往前修。全功能套件與長時間觀察另開任務。
9. 紀錄：DEPLOY START／RESULT 與 Linear 依同文回報規則記 id、清單、來源比對、備份、啟停時間、新 PID、上線／smoke／還原結果，並寫「本項後這些檔的正式機＝main <commit>」；第一行列不確定事項，未完成照實記階段。

### Storage Growth Containment V1

`STORAGE_GROWTH_CONTAINMENT = ACTIVE`：新的封存、candidate build、大量測試副本與工作副本建立，必須先執行
`node scripts/storage-budget-guard.mjs --plan <exact-plan.json>` 並保存結果；缺少容量計畫或檢查失敗時停止產生新副本。
全文與完整旗標逐字移至 [agents-storage-containment.md](docs/project-control/agents-storage-containment.md)，效力與本文件相同。

## Headless Control Authority

```text
CLIENT_REQUIRED_FOR_PRODUCT_RUNTIME = NO
CLIENT_REQUIRED_FOR_TESTING = NO
CLIENT_REQUIRED_FOR_ADMIN_CONTROL = NO
NATIVE_CLIENT_REQUIRED_FOR_ACCEPTANCE = NO
OPENKORE_RUNTIME_REQUIRED = NO
OPENKORE_RUNTIME_FOR_TESTING = FORBIDDEN
TEST_CONTROL_MUST_BE_HEADLESS = YES
CANONICAL_PLAYER_CONTROL = WEB → SERVER_AGENT / PA → rAthena
CANONICAL_TEST_CONTROL = ADMIN / TEST TRANSPORT → SERVER_AGENT / TEST FIXTURE ADAPTER → rAthena authority
```

Native Client 可保留為歷史參考或選用傳輸。測試與管理控制使用已認證的伺服器端傳輸，由 rAthena 裁定指令權限及世界狀態。Fixture 設定使用 TEST_SUPERUSER；最終玩家流程驗收使用 TEST_PLAYER，GM fixture 結果不得計入玩家流程 PASS。工具用法見[測試工具手冊](docs/testing/TEST_TOOL_MANUAL.md)；Web 發現的 bug 先寫成自動重現測試，再修正並重播。

## 驗收規則

- 驗收一律先跑測試工具自動判定：g211-measure 雙向測試（伺服器數值變化→網頁 ≤1 秒跟著變）、重連次數（無反覆重連）、功能逐項 PASS/FAIL。
- 工具全部通過後，最後才用真瀏覽器確認一次（瀏覽器是玩家端）。
- 不可用瀏覽器當主要驗收，不設固定等待／觀察時間。
- 上正式機前三關：審查 PASS、真 Native 重連測試、工具雙向測試通過。（使用者 2026-10-16 21:37–21:38 定案）
- 主動通知（G8L-211）開發原則與沿革見 [G211_PUSH_PRINCIPLES.md](docs/control/G211_PUSH_PRINCIPLES.md)；新功能一律要對照這份。
- GitHub CI（2026-10-17）：PR 只有帶標籤 `ci` 才跑（省 Actions 分鐘，合併前仍須本機照 ci.yml 全跑）；push 到 main 照跑。
- 跨平台交接索引見 [HANDOFF_INDEX.md](docs/control/HANDOFF_INDEX.md)。

## Admin Access Boundary

`ADMIN_ACCESS_BOUNDARY_FROZEN = YES`。Admin Browser 的登入與身分權威為 `CLOUDFLARE_ACCESS_EDGE`；Dashboard 不另建 Admin Browser 身分系統、不要求重新登入，也不做 Gmail 地址映射；但 Host 標頭不授權，Admin 只認「直連 loopback＋`RO_LOCAL_ADMIN_TOKEN`」或 Dashboard 驗過簽的 Cloudflare Access JWT（G8L-211，2026-10-18 中控定案）；測試工具路由（test-fixture、test-identity、fixture-navigation）只收前者且 Host 須為 localhost，不收 JWT。Player host、普通 Player 與 Support-only 均不得讀取 Admin data。`server_admin_api` 的無憑證 loopback `GET /api/admin/server/status` 以 HTTP 403 視為健康，沒有 Admin data 或寫入權限。未符合明定重啟條件，不得重開 Admin Browser identity 深查。完整邊界、六項重啟條件與免密碼測試規則見 `docs/project-control/admin-access-boundary.md`；本文件仍為 policy authority。

執行 substantial Repository 工作前，先依 `.agents/skills/task-model-router/SKILL.md` 判斷建議模型、推理強度與速度，並在施工前提醒使用者。該 Skill 只負責建議，不得改變任務 scope，也不得自行宣稱已切換模型。

## World Tree Service NPC

世界樹服務規則逐字保存於 [agents-world-tree-services.md](docs/project-control/agents-world-tree-services.md)，屬本文件 policy 的一部分。

## Project Control 不變原則

本節固定 Project Control 1／2／3 歸納出的開發方法，避免更換 Project Control 對話後：開發方向遺失、已完成能力被重新實作、派工格式退化、工作線 scope 失控、大量 recursive search、infrastructure／refactor 蓋過玩家功能恢復，或功能恢復而沒有 Git checkpoint。

### 1. Development Method

所有既有功能恢復工作固定使用：

```text
LAST_GOOD
→ CURRENT
→ FIRST_BROKEN_TRANSITION
→ MINIMAL_FIX
→ BOUNDED_TEST
→ LIVE_ACCEPTANCE
→ GIT_CHECKPOINT
```

任何過去已由 OpenKore Exit docs、Gate 1A / 1B / 2 / 3、runtime proof、historical PASS、known-good commit 證明存在的能力，預設視為 `REGRESSION` / `INTEGRATION RESTORATION`，不得直接重新設計或重新實作。只有證據證明能力從未存在，才允許 new implementation。

預設問題永遠是：

```text
"Where is the first broken transition?"
```

不是：

```text
"How should we redesign this system?"
```

### 5. Canonical Source

```text
Web repo:
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\terminal-arpg

Persistent native source:
C:\Users\Administrator\source\ghost-island-rathena

Production:
C:\Users\Administrator\ghost-island-production\ro-stack
```

`.tmp-*` worktree 只能作為歷史證據、patch evidence、isolated work，不得作為 canonical production source。

### 6. Single Runtime Policy
只允許 canonical `login`、`char`、`map`、`Dashboard`、`MariaDB`。禁止啟第二套 login／char／map runtime。需要 runtime proof 時，使用既有 canonical runtime。

### 7. OpenKore Policy
OpenKore runtime count 必須保持 `0`。OpenKore 不得重新成為 runtime dependency。OpenKore Exit 文件只能作 `LAST_GOOD` / historical evidence。

### 8. Project Control Priority
優先順序：

```text
1. 玩家可見功能恢復
2. 已知成功行為保留
3. 最小 regression surface
4. 最少 production disruption
5. Git 可重建性
6. architecture cleanup / tooling cleanup
```

不得讓 launcher refactor、retry harness、framework、architecture cleanup、tooling redesign 長期阻塞玩家功能恢復；除非它是當前功能真正的 `FIRST_BROKEN_TRANSITION`。

### 9. UI Policy
UI styling 預設 frozen。除非使用者明確要求，不得進行 cosmetic redesign。功能恢復優先。玩家體驗品質修正由 AI 團隊依「決策權與完成定義」自測自修。

2026-10-12 使用者決策：UI 採現行重製設計，解除原廠 UI 樣式與還原流程要求。素材來源驗證及集中索引繼續適用；歷史原廠 UI 還原規範不再作為現行 UI 工作的前置條件。

### 11. Git Checkpoint Policy
已完成工作不能長期只存在 dirty／untracked tree。重大 continuation 或 Project Control migration 前，應建立 Git checkpoint。

changes 分類：

```text
READY
WIP
UNKNOWN
UNRELATED
```

只有 `READY` 可以 commit。禁止：

```text
git add .
git add -A
git clean
git reset --hard
git checkout .
git restore .
```

逐檔 `git add <exact-file>`；mixed file 用 `git add -p <exact-file>`。commit 前執行 `git diff --cached --stat` 與 `git diff --cached`。

不得 commit：runtime log、backup、binary、secret、database、`node_modules`、`.tmp` artifact。

Production 已部署但 Git 無法 fresh-checkout 重建：不能視為真正完成。

### 12. Completion Definition
功能真正 `DONE` 必須符合適用項目，並依「決策權與完成定義」完成玩家體驗品質量測與退化修正：

```text
SOURCE FIXED
BOUNDED TEST PASS
LIVE ACCEPTANCE PASS
PRODUCTION HEALTHY
OPENKORE = 0
GIT CHECKPOINT EXISTS
```

不能只有 `source changed` 或 `production currently works` 就宣告永久完成。
面向玩家的 Web 功能與修正：
DONE 必須有 BROWSER_UI_PASS，並在 PR 與正式驗收記錄「決策權與完成定義」列出的玩家體驗量測值。
### 15. Reporting Discipline
報告分清 `FACT` / `INFERENCE` / `UNKNOWN`。Evidence 不足時寫 `UNKNOWN`，不得猜測。Worker completion report 不寫聊天式回顧，固定使用：
```text
LAST_GOOD =
CURRENT =
FIRST_BROKEN_TRANSITION =
ROOT_CAUSE =
MINIMAL_FIX =
FILES_CHANGED =
TESTS =
LIVE_ACCEPTANCE =
GIT_CHECKPOINT =
PRODUCTION_TOUCHED =
READY / DONE =
```
偵錯報告另加 `DEBUG_TOOLING_MANDATORY_V1` 欄位（`DEBUG_TOOL_GATE`、`DEBUG_TOOL_IDS`、
`DEBUG_TOOL_COMMAND`、`DEBUG_TOOL_RESULT`、`DEBUG_TOOL_EVIDENCE`、`DEBUG_TOOL_CHECK`，
不使用或缺口時另填理由與 gap 欄位），格式見 `docs/debugging/debug-tooling-policy.md`。
## Single Runtime Policy 鐵律
Project Control 於 2026-09-18 生效：`EXTRA_TEST_SERVER_ALLOWED = NO`、
`SECOND_RATHENA_STACK_ALLOWED = NO`。唯一授權 runtime 為 canonical
login 6901／char 6122／map 5122／dashboard 8788，DB `ragnarok`，穩態必須是
login／char／map 各一。
- 退休所有測試 runtime 慣例（6902／6123／5123／8792、6904／6124／5124、
  6905／6125／5125）與 `.tmp-*` rAthena live stack；任何 Workline 不得自行重建。
- 需要載入新版 binary 時，只允許受控重啟 canonical instance，不得 old + new
  同時存活或建立第二套 parallel runtime。
- 任何 canonical restart 前必須完成 `docs/single-runtime-policy.md` 的
  RESTART SAFETY 清單（範圍、binary／config、PID、graceful stop、port released、
  exactly one replacement、health gate、Persistent Agent resident gate、
  OpenKore = 0、Web smoke test）。
- destructive 測試（deliberate map crash、duplicate owner、quarantine、
  stale runtime corruption、destructive DB mutation、competing physical
  map-server）禁止在 production 進行；改用 unit／persistence-layer／
  state-machine harness／controlled claimant fixture，無法證明時 STOP 回報
  Project Control。
- `ops/ro-stack/runtime-guard.ps1` 是唯一 runtime admission control 且
  fail-closed；偵測到 login／char／map 超過一個、非 canonical runtime path 或
  retired port listener 時固定標記 `UNAUTHORIZED_RATHENA_RUNTIME`。
  `ops/ro-stack/ro-stack.ps1 start|restart` 啟動前必須通過此 guard。
- `ops/ro-stack/runtime-sentinel.ps1` 由 hidden Scheduled Task
  `GhostIslandRO-RuntimeSentinel`（`-Continuous -IntervalSeconds 10`）常駐，防止
  從 VSCode／Kilo／CMD 直接啟動繞過 launcher；只檢查 live process + TCP
  listener，不掃磁碟，fail-safe 不 kill canonical port holder，終止前寫 audit，
  cloudflared 只稽核不 kill。
完整決策、restart 清單與操作指令見 [Single Runtime Policy](docs/single-runtime-policy.md)。
