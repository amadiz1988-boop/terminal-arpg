# 單項部署流程 v2.2（deploy skill v2.2）

來源：使用者 2026-10-15 02:06 核准 astra-deploy-skill-v2-review-run RESULT.md 可貼版本；摘要在 AGENTS.md「單項部署流程」。
RETURN_TO_USER 項目（開機 ALTER guard、launcher Force／MAP_READY）不在本文件，見 G8L-230／G8L-231。
G8L-231 來源候選已補上排程安全重啟工具，操作與離線證據界線見 [map 重啟工具](g8l-231-map-restart.md)；正式採用及停機驗收另記。
2026-10-17 修訂（v2.1，G8L-211）：依使用者「範圍不要無限上綱、用最小路徑完成」檢討（P1～P11）收斂工具、改本項基準比對、加上游閘門、刪除未執行步驟；被取代原文見 git 歷史（本 PR 前版本）。
2026-10-17 修訂（v2.2，G8L-211）：吸收當日實戰教訓——deploy-211 系列入 repo、預演同補三關、runtime 鎖、Linear 分工、三種小項最小流程、restart-map .bak 只留 2 份（見文末「v2.2 補充」）；大方向不變。
不變：一次只上一項；來源＝正式現況＋只有本項增量；只備份本項；優雅停止；上線檢查；只測本項；DEPLOY START／RESULT 同文回報。

正式機根目錄 PROD＝`C:\Users\Administrator\ghost-island-production\ro-stack`。項目對照：靜態檔寫成「來源 → PROD 路徑 → URL」，dashboard 只從 `PROD\ops\ro-stack\dashboard\`（webRoot，URL `/`、`/admin/…`）與 `PROD\public\`（publicRoot，URL `/ro/…`）提供檔案，review 目錄（web-publication-review）不是正式機；dashboard 後端 mjs 在 `PROD\ops\ro-stack\`；Native 在 `PROD\.local\ro-stack\rathena\{map,char,login}-server.exe`；battle conf／NPC 要寫明生效的設定檔（`rathena\conf\battle\*.conf`，`conf\import\battle_conf.txt` 覆寫）、NPC 腳本路徑與載入方式（`@reloadbattleconf`／`@reloadscript` 或重啟 map）；DB migration 只 dump 被動到的表。

| 用途 | 唯一工具（不另寫部署腳本） |
| --- | --- |
| Web 檔（後端／靜態） | `ops\ro-stack\deploy-211\deploy-211.ps1` 系列（dry run → `-Execute`；含 `verify.ps1`、`record-version.ps1`、`rollback-211.ps1`；map 專用 `deploy-55.ps1`／`rollback-55.ps1`）；run 紀錄寫 `-RunRoot`（預設 `E:\codex-task-data\g211-tools\i3-runbooks\runs`，在 repo 外；dry run 與 `-Execute` 要用同一個）；用法見 [RUNBOOK](../../ops/ro-stack/deploy-211/RUNBOOK.md) |
| map-server.exe | PROD `ops\ro-stack\restart-map.ps1 -Action preflight`，再 `-Action restart -CandidatePath -CandidateSha256`；成功後只留最新 2 份 `map-server.exe.<guid>.bak`（失敗不清）。**修剪待部署後生效**：PROD 的 restart-map.ps1／restart-map.lib.ps1 目前沒有 `Remove-OldMapBackups`，須另開一項把兩支一起換上（.ps1 走手動最小流程）；在那之前 .bak 不會自動修剪（只換 ps1、沒換 lib 也安全，僅記 `bak_cleanup_error`） |
| char／login exe | 停 map → 停 char → 換 → 起 char → 上游閘門 → 起 map（沿用 d1-group 順序，使用前移入 repo） |
| DB 表、單一 runtime、環境名稱 | `backup-tables.ps1 … -AllowTargetOverride`；`runtime-guard.ps1 -Action Inventory`（唯讀）；PROD `check-dashboard-environment.ps1`（僅正式機） |

停用於正式部署（只保留讀舊 receipt）：`single-item-deploy.mjs`（V1）、`deploy-item.ps1`、各次一次性 run.ps1。

1. 列清單：每檔／表寫精確目的地、增改刪、理由、相依組合及載入方式；原本不存在記 ABSENT。操作維持在清單內。換／重啟哪些程序由本項差異決定：Web 只有 node 啟動時 import 的檔（`ops\ro-stack\**` 後端、被後端 import 的 dashboard 模組）才重啟 Dashboard，`dashboard\app.js` 只被拿去算遙測 hash，視為靜態；Native 以 `git diff <正式機該 exe 的 commit>..<候選> --stat -- src/map src/char src/login src/common` 判斷，只動 src/map 就只換 map，動到 src/char 或 src/common 才連 char（login 同理），正式 exe 的 commit 查不到就停報。
2. 確認來源：Web 每檔先比「正式機目前內容（換行正規化）＝本項基準 commit 同檔」，相等才整檔取本項結果，換上時保留正式機原換行；不等時以 `git log --first-parent <正式機已上 commit>..<本項基準> -- ops/ro-stack public` 找出漏上的前序項目，先各自當一項上線；正式機有任何 commit 都沒有的內容就停報，不覆蓋（G8L-257 drift）。Native 候選 exe 內必須有 `git_<候選完整 commit>_dirty0_` 字串，沒有就以 MSBuild `/p:DefineConstants=SVNVERSION=git_<commit>_dirty<0|1>_<UTC>` 重建；record.json 記來源 commit、dirty、建置時間、產物 SHA256。舊 exe 來源不追查，查不到寫 UNKNOWN。
3. 確認啟停：開始前查 control-log 無未結案 DEPLOY START／RESTART-LOCK；`runtime-guard.ps1 -Action Inventory` 須為 SINGLE_RUNTIME_OK（測試用 login／char／map／dashboard 都已停），否則停報。記本項程序命令列、PID、session、launcher／排程與工作目錄（record-version.ps1 自動記）。改啟動方式時逐項保留原腳本全部環境變數與旗標。
4. 備份：候選先齊備；只備份列明檔案至 `<id>/prev/<原相對路徑>`，確認可讀。DB 只 dump 本項會寫入或改結構的表；Dashboard 重啟且本項改到啟動 SQL（dashboard.mjs 的 CREATE／ALTER／INSERT／UPDATE／DELETE、guarded-column-alter.mjs、migration）時，另備份 AGENTS 列明的 18 張表，否則記「18 表 N/A：啟動 SQL 未變」。指令 `& .\ops\ro-stack\backup-tables.ps1 -Tables @(<本項表>) -OutputDirectory '<id>\db' -MysqldumpPath '<MariaDB bin>\mysqldump.exe' -AllowTargetOverride`，`$LASTEXITCODE -eq 0` 才接續，JSON 記路徑、bytes、SHA256；單次 `--lock-tables` 快照，char、inventory 為 MyISAM，交易不保護（[腳本用法](../../ops/ro-stack/backup-tables.md)）。
5. 換上：exe 先確認優雅停止、PID 退出、埠釋放及自動啟動未搶先，再換檔。相依檔一起換、一起還原；部分失敗還原已動範圍並記結果，已停服務用舊版原方式啟動，然後停報。
6. 啟動：只啟動本項需要的服務。Dashboard 一律 `dashboard-service.ps1 stop` → 等 `GhostIslandRO-CanonicalDashboard` Ready → `Start-ScheduledTask`（排程跑 `dashboard-service.ps1 start`，排程直接啟動 node 的方式停用）。map 一律經 restart-map.ps1（session 0 Ctrl+C、臨時排程用完即刪、等 Ready 才 Start-ScheduledTask、失敗自動回換）。上游閘門：本項重啟 char（或 login）時，起 map 前 char 本次啟動後的 err log 不得有 `PA_ATOMIC_`，且已出現 `Connected to login-server`；不符就換回舊 char 再起 map，記 FAILED。停止失敗就停報，重啟途中禁止硬殺；例外：新啟動的 map 經 item_db 檢查（靜態 S 或載入 L）判為未合格，一律強殺該程序。
7. 確認上線（生效或重啟後 1 分鐘內，未觀察到記 UNKNOWN，無關既有異常另列）：/api/health（`/health` 為 404）回 ok:true；本項程序的完整路徑、新 PID 及 3307、6901、6122、5122、8788 的 OwningProcess。Dashboard 另跑 `check-dashboard-environment.ps1`（僅正式機，尚未入 repo）核對必要變數名稱（含 `GOOGLE_*`、`DISCORD_*`、`PA_*`、`WEB_EXPERIENCE_*`、`PA_NATIVE_SUPPLY_POLICY_ENABLED`），只記名稱，不印值；靜態檔核對實際送出的 bytes＝候選。map 另查本次 connected、item_db 三項（`deploy-211/verify.ps1`）：A 逐檔 `Done reading` 筆數＝靜態數；A2 N1 開啟時 `ITEMDB_HEALTH` 的 `size=`＝S3 預期筆數；C stderr 的 `Occurred in file '…item_db…'` 行數 ≤ 登記紀錄的 `itemdb_err_lines`（無登記紀錄時 ≤ 0），再查整串 chain 等於登記紀錄或有效 pending（S7）；自 map 啟動起 `AUTH_REJECTED_BY_CHAR`＝0 且無新 `QUARANTINED`。服務起不來、少任一必要名稱、或 map 授權被整批拒絕 → 部署 FAILED，回滾本項；此檢查不受第 8 步豁免。
8. 只測本項：清單內寫一條本項 smoke（換 map 加測一次傳送）。GM 建立測試條件，玩家權限驗證使用流程。smoke 不擋部署，失敗另列缺陷，服務存活時往前修。全功能套件與長時間觀察不屬部署步驟，需要時另開任務。
9. 紀錄與回報：第一行列不確定事項；記 id、清單、來源比對結果（正式＝基準或前序項目）、建置紀錄、備份、實際啟停時間、新 PID、在線與功能結果及恢復結果，並寫「本項後這些檔的正式機＝main <commit>」，供下一項比對與計算未部署清單。只完成換檔時照實記階段。

## v2.2 補充（2026-10-17，G8L-211）

- 預演同補三關：正式前，同一份候選（同 SHA256，換了就重預演）先在隔離環境（`is_test=1`、自有 port 與 schema、不碰正式埠與真人角色）預演一次，並用這同一次預演補齊三關：審查 PASS、真 Native 重連、工具雙向（g211-measure）；同時跑部署工具 dry run（不加 `-Execute`）至 0 blocker。三關任一未過不上正式機，不另開第二輪測試。
- runtime 鎖：`E:\codex-task-data\QUIET-WINDOW.txt` 存在＝安靜時段。**建立者與刪除者都是中控**：預演與三關通過、測試 runtime 已優雅排空後，中控於 DEPLOY START 前建立（內容寫部署項目與開始時間）；全部部署項目結束（最後一項 RESULT 之後）才由中控刪除。部署工作只檢查、不建立也不刪除。順序：預演（隔離 runtime）→ 優雅關閉 → 中控建 QUIET-WINDOW → DEPLOY START。存在時不准啟動任何隔離 login／char／map（需 runtime 的測試寫「量測待安靜時段結束後補」）；已在跑的不強殺，量完優雅關閉。`runtime-guard.ps1 -Action Inventory` 因測試 runtime 回 `UNAUTHORIZED_RATHENA_RUNTIME` 是正確擋法：中控先排空測試 runtime、部署期間不派新的 runtime 測試，排空後才開始。
- Linear 與 control-log 閘門：部署工作環境沒有 `LINEAR_API_KEY`，不呼叫 Linear、不碰 CONTROL_LOG。部署工作在 `<id>\` 寫 `START.md`／`RESULT.md` 交中控；中控推 control-log（DEPLOY START／RESULT，只動 CONTROL_LOG.md）並用連接器同文發 Linear 留言、核對遠端 SHA 與留言內容。**部署工作必須等中控回報「START clog 已推送＋Linear START 留言成功」才可加 `-Execute`**（對應 AGENTS 開始紀錄推送及 Linear 留言兩者都成功才可執行高風險動作）；未收到回報就停等，不因逾時自行執行。RESULT 照同順序：部署工作交 `RESULT.md`，中控推 clog 並發留言；同步失敗由中控如實記錄。
- 小項最小流程（仍走第 1～9 步，每步縮到最小）：
  - 單檔靜態（如 `ro-asset-resolver`）：清單 1 檔；`deploy-211.ps1` dry run → `-Execute`；不重啟、不備 18 表；上線檢查＝`/api/health` 加實際送出的 bytes＝候選；smoke＝抓該 URL 一次。
  - ps1 單行（如 `dashboard-service.ps1`）：`deploy-211` 不收 `.ps1`（`FILE_TYPE_NOT_IN_211_SCOPE`），走手動最小流程：正式機本檔＝本項基準才整檔換上（G8L-257）；先備份該檔到 `<id>\prev\`；換檔後由使用它的排程重新載入（Dashboard 經 `dashboard-service.ps1 stop` → 排程 Ready → `Start-ScheduledTask`）；上線檢查＝health＋新 PID。
  - DB 索引（如 N5-0 `ix_agent_command_queued`）：只動 DB，不換檔、不重啟、18 表 N/A；用 repo 自帶 apply／rollback 腳本（`--lock-wait 5`，逾時表不變、不重試、停報）；換前後各量同一句 EXPLAIN 與 p50／p95，記 `SHOW INDEX`、`/api/health`、`SINGLE_RUNTIME_OK`；不寫測試資料，量不到的流動記 UNKNOWN。

回滾：部分換檔失敗依第 5 步處理。本項服務掛掉、起不來、第 7 步缺少任一必要名稱或 map 授權整批被拒時，標記部署 FAILED，恢復本項相依檔案與啟動設定；Dashboard 仍經 `dashboard-service.ps1 start` 啟動；map 用 restart-map 加 `.bak`。資料庫依已列的恢復計畫處理。監測失敗先核實。恢復未完成就保留備份並明記。

產物 SHA256 僅作本項來源紀錄與辨識。維持單項範圍：不增整包驗證、全專案 SHA 比對、歷史全面追查或 smoke 關卡；不列全部程序與排程。密碼以名稱表示；視窗隱藏，helper 完成後清理本次臨時工作。
