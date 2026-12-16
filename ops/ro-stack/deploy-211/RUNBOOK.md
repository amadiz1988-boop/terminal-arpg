# deploy-211 系列用法（單項部署：Web dashboard #211、map-server #55）

流程與規則見 [single-item-deploy-v2](../../../docs/project-control/single-item-deploy-v2.md)；map 重啟見 [g8l-231-map-restart](../../../docs/project-control/g8l-231-map-restart.md)。本檔只講這六支腳本怎麼用。
腳本在本資料夾（`deploy-211`、`rollback-211`、`deploy-55`、`rollback-55`、`verify`、`record-version`，皆 `.ps1`）；在 repo 目錄執行時請寫 `ops\ro-stack\deploy-211\<腳本>`。

## 安全模型（四支部署／回滾腳本共通）
- **預設是 DRY RUN**：沒有 `-Execute` 只寫 `<RunRoot>\<DeployId>\`，只跑唯讀探測。`-DryRun -Execute` 同時給會報錯。
- `-RunRoot`（預設 `E:\codex-task-data\g211-tools\i3-runbooks\runs`）放 run 紀錄，**在 repo 外**；dry run、`-Execute`、回滾要用同一個 RunRoot（換位置就找不到 plan／record）。
- `-Execute` 只在該 id 的 dry run plan 存在、0 blocker、PROD／候選 hash 都沒變時才執行；dry run 的 `verify.ps1` 不是 PASS 會有 `VERIFY_NOT_PASS_NOW`。
- `-Execute` 會**脫離執行**：重新檢查後以 `Win32_Process.Create` 隱藏啟動自己（`-Worker`），寫 `worker.pid` 後立刻返回；進度在 `<RunRoot>\<id>\deploy.log`（回滾為 `rollback.log`），結果在 `result.json`（回滾為 `rollback-result.json`）。
- 同一個 deploy id 只能用一次（`BACKUP_DIR_ALREADY_EXISTS`）；備份不會被刪。

## 檢查（verify.ps1，唯讀；exit 0＝全 PASS）
TCP 3307／5122／6122／6901／8788／39112（Native notify hub）在聽（含 owner） · `GET /api/health`＝200 且 `ok:true` · `persistent_agent_state` 的 `runtime_state='ACTIVE'` 筆數＝`-ExpectedActive`（預設 41；單一 SELECT，密碼只在子程序的 `MYSQL_PWD`，不印） · 與 `-BaselineFile` 的 map log item_db 總數相同。

## 執行版本紀錄（record-version.ps1，唯讀）
login／char／map 的 PROD 路徑程序：PID、啟動時間、session、exe SHA256、內嵌 SVNVERSION、開機印出的 revision、啟動後 exe 有無被換；Dashboard：listener PID、命令列、後端檔 hash 與「啟動後是否被改」、實際送出的 bundle hash。部署會寫 `version-before.json`／`version-after.json`。

## map-server（#55）
1. 開始前：control-log 無未結案 `DEPLOY START`／`RESTART-LOCK`；`QUIET-WINDOW.txt` 由中控建立與刪除（部署工作只檢查），規則見 v2.2 補充；**`-Execute` 前須已收到中控回報「START clog 已推送＋Linear START 留言成功」**；無非 PROD 的 `map-server.exe` 在跑（restart-map 依程序名計數，會回 `MAP_IDENTITY_MISMATCH`）。
2. 以 `/p:DefineConstants=SVNVERSION=git_<commit>_dirty0_<UTC>` 建置，exe 放在 PROD 之外。
3. `deploy-55.ps1 -DeployId G8L211-55-<commit7>-<yyyymmdd-hhmm> -CandidateExe <exe> -ExpectedCommit <commit>` → 讀 `dry_run.log`、`plan.json`，必須 0 blocker。
4. 同命令加 `-Execute`，看 `deploy.log`；`result.json` 的 status `DEPLOYED_VERIFIED`＝完成。
5. 只測本項 smoke（含一次傳送）。smoke 失敗不擋部署，記缺陷。
- char-server.exe 不在 #55 內。

## Web dashboard（#211）
1. 開始前同上。備好 `<CandidateDir>`：路徑同 PROD，內容＝**PROD 自己現在的副本＋本項 patch**（不可整檔取自 main）。寫 `base.json`＝`{"ops/ro-stack/state-sse.mjs":"<patch 所依 PROD 的 sha256>", ...}`。
2. `deploy-211.ps1 -DeployId G8L211-211-<commit7>-<ts> -CandidateDir <dir> -SourceCommit <40hex> -BaseManifest base.json` → 看 plan：每檔動作、URL、`node_load`、要不要重啟、0 blocker。
3. 同命令加 `-Execute`。後端檔會讓 Dashboard 停約 10–30 秒；缺必要環境變數名稱或沒起來 → 自動還原（`FAILED_*`）。
- 只收 `.mjs .js .css .html .json .gz .svg .png .webp .jpg .woff2 .txt`；登記在 `ops-lifecycle-scripts.json` 的 `.ps1` 走 ops 項（見下節），其他 `.ps1`／`.psd1`／`.exe` 是別項。

## ops 項（ops_lifecycle：#608 起停腳本）
- **哪些檔**：只有 `ops-lifecycle-scripts.json` 列的腳本（相對 `ops/ro-stack/`）。目前 12 支：A 相容層 `restart-map.lib.ps1`、`char-lifecycle.lib.ps1`、`map-launcher.ps1`、`restart-map.ps1`、`restart-map-conf.lib.ps1`、`boot-tasks.lib.ps1`、`login-launcher.ps1`、`char-launcher.ps1`、`register-boot-tasks.ps1`、`cutover-login-char-boot-tasks.ps1`；B 切換綁定 `ro-stack.ps1`、`restart-group.ps1`。`runtime-guard.ps1`、`stack.config.psd1` 是 KEEP，不在清單，照舊擋 `FILE_TYPE_NOT_IN_211_SCOPE`。`make-web-manifest` 把清單內的路徑標 `OPS`（清單取自 target commit）。
- **分批**：A 可先放；B 只在 cutover `-Execute` 前一刻放，退也要等 cutover 回退完成（cutover `-Rollback` 要用 B 的 `ro-stack.ps1`）。同一窗口時 A 先放、先驗，再放 B。
- **候選**：每支＝正式機原檔＋本次 patch；行尾跟正式機原檔一致（正式機都是 CRLF），新檔用 CRLF，不一致擋 `OPS_LINE_ENDINGS_DIFFER`。`base.json` 用**正式機實測 hash**（不是 commit 推算），新檔寫 `"ABSENT"`。
- **只能單獨成項**：同一項混 Dashboard 檔（含 `dashboard-service.ps1`）擋 `OPS_ITEM_MIXED`；沒帶 `-BaseManifest` 擋 `OPS_BASE_MANIFEST_REQUIRED`（單檔、只刪檔的項也一樣）。ops 項**不重啟 Dashboard**，新腳本在各自下次啟動時生效；帶 `-RestartDashboard` 擋 `OPS_RESTART_DASHBOARD_REFUSED`。
- **DRY RUN 多三項**：(a) 每支候選 PowerShell 語法檢查，錯擋 `OPS_SCRIPT_SYNTAX`；(b) 有 PowerShell 正在跑正式機那份「入口腳本」就擋 `OPS_SCRIPT_RUNNING`（它們之後才 dot-source 其他檔，會讀到新舊混版）。入口＝`ops-lifecycle-scripts.json` 的 `scripts` 扣掉 `notEntry` 標的（只被 dot-source 的函式庫，每支寫理由）；目前 8 支：`ro-stack`、`restart-map`、`restart-group`、`cutover-login-char-boot-tasks`、`register-boot-tasks`、`login-launcher`、`char-launcher`、`map-launcher`。清單新增腳本預設就是入口，不是入口才要標 `notEntry`；launcher 有活著的子程序（server）＝常駐，只列 UNCERTAIN 不擋；讀不到命令列的 PowerShell（沒權限讀別的使用者／較高權限的程序）一律當成在跑，擋 `OPS_SCRIPT_RUNNING(powershell.exe pid=N command line unreadable)`，所以要用系統管理員身分跑；(c) `<PROD>\.local\ro-stack\lifecycle.lock` 被佔擋 `LIFECYCLE_BUSY`（dry run 只開不建檔）；鎖檔內容是 `ro-stack.ps1` 寫的 `{mode,pid}` 且該 pid 活著也擋 `LIFECYCLE_BUSY(ro-stack <mode> pid=N)`（與 ro-stack `Enter-LifecycleLock` 同規則：pid 已死、空檔、壞 JSON＝殘留，不擋）。
- **Execute**：worker 在備份前用和 `restart-map.ps1`／`restart-group.ps1`／cutover 同一把 `lifecycle.lock`（OpenOrCreate、FileShare None）取鎖，取不到、或鎖檔裡 ro-stack 的 pid 還活著＝`FAILED_NOTHING_CHANGED`；取到後再查一次 (b)，有人在跑也是 `FAILED_NOTHING_CHANGED`。鎖一直握到 worker 結束（換檔、核 hash、換上後再做一次語法檢查、失敗時整組放回）。換到一半失敗照原規則整組放回並核 hash（`FAILED_SWAP_RESTORED`）。持鎖期間 restart-map／restart-group／cutover 會在開鎖時失敗、不動任何東西，`ro-stack.ps1` 寫鎖檔時會共用違規失敗；Dashboard／RoServerManager 收到失敗後重按即可。
- **指令**（DeployId：`G8L211-OPS-A-<commit7>-<yyyymmdd-hhmm>`、`G8L211-OPS-B-…`）：
```
.\deploy-211.ps1 -DeployId <id> -CandidateDir <dir> -SourceCommit <40hex> -BaseManifest base.json   # 0 blocker
.\deploy-211.ps1 -DeployId <id> -CandidateDir <dir> -SourceCommit <40hex> -BaseManifest base.json -Execute
.\rollback-211.ps1 -DeployId <id> -CheckRollback   # 只准前/後兩種狀態；ops 紀錄同樣查 (b)(c)
.\rollback-211.ps1 -DeployId <id> -Execute         # 同一把鎖、放回 prev、刪掉原本不存在的檔、核 hash
```
- 備份 `PROD\deploy-backups\<id>\prev\ops\ro-stack\<檔>`，原本不存在的列 `ABSENT.txt`；`record.json` 每檔記 `scope=ops_lifecycle`，回退據此走 ops 檢查。
- **工具壞了的手動備案**：取 `lifecycle.lock`（獨佔），照 `record.json` 的 `prev_sha256` 從 `prev\` 逐檔 Copy 回去並核 hash，刪掉 `ABSENT.txt` 列的檔，最後放鎖。
- 自動測試：`tests/ops/deploy-211-ops-lifecycle.test.ts`（`npm test`，Windows）；`scripts/test-make-web-manifest-ops.mjs`（notify）。手動變異：`node --max-old-space-size=1024 scripts/mutate-deploy-211-ops-lifecycle.mjs <log 目錄>`（只因 EBUSY／READY_TIMEOUT 紅、沒有 AssertionError 的記 FLAKE 重跑，不算殺）。

## 回滾（只在本項服務掛掉／起不來／缺環境變數名稱時；先手動確認失敗）
- #55：`rollback-55.ps1 -DeployId <id>`（dry run）→ `-Execute`；從 `PROD\deploy-backups\<id>\prev\...` 經 `restart-map.ps1` 還原，並對照部署前 `verify-before.json` 的 item 總數。沒有紀錄時用 `-BackupExe <檔> -BackupSha256 <sha>`（如 restart-map 自己的 `.bak`）。map 沒在跑時 restart-map 無法用：停報；手動路徑＝確認 map PID 已退出且 5122 已釋放 → 覆蓋 exe 並核 hash → 等 `GhostIslandRO-CanonicalMap` Ready → `Start-ScheduledTask` → `verify.ps1`。
- #211：`rollback-211.ps1 -DeployId <id>`（dry run）→ `-Execute`；還原列明檔案、刪除新增檔，部署有重啟就經 dashboard-service／排程重啟，並重查環境變數名稱。整組還原完成後，重啟／環境／驗證任一不過只標 `ROLLED_BACK_VERIFY_NOT_PASS`＋`not_pass`，**不停服務**（12/08 n32 停服務造成 502）；只有還原不完整才保持停機（`ROLLBACK_PARTIAL_SERVICE_STOPPED`）。`active_chars`（線上角色數）在回滾驗證只列 `verify_after.warnings`，不算不過。
- PROD 的 bytes 既不是部署後也不是部署前（有人改過）時回滾拒絕：停報。

## npm 相依（同一份 Web item）
- 候選根目錄可放成對 `package.json`、`package-lock.json`；仍禁止直接放 `node_modules`。lock 有變才在 `<RunRoot>/<id>/npm-stage` 執行真正 `npm ci --omit=dev --no-audit --no-fund`，安裝腳本照 npm 原規則執行。
- changed-lock 第一次 dry-run 另給 `-StoragePlan <json>`：先用既有 `scripts/storage-budget-guard.mjs --plan` 准入，保存 `npm-capacity.json`／`npm-storage-plan.json`。計畫的 `outputRoot` 必須是該 stage 絕對路徑，`operation=build`；其餘欄位依 storage-plan-v1（容量要含完整新樹、產物與安裝暫存，不是只有 lock 大小）。未提供或容量不足就擋，不在正式目錄跑 npm。
- dry-run 的 `dependencies.actions` 列 ci → 備份整組 → 整樹換上 → 驗樹；`npm-stage.json` 固定前樹、後樹及兩份 package hash。Execute、worker 都重查原計畫，候選／stage／目標 drift 任一不同就停。
- lock 未變時不建 stage、不備份或寫入 node_modules；其餘一般 item 照原流程。package 檔保留原始位元組，不改換行或相依版本。
- 相依有變時，先經原 dashboard-service 停 Dashboard／等埠釋放，再備份整組並驗 hash；以驗證過的暫存樹 rename 換上（不先遞迴刪舊樹），成功後才重啟。node_modules 包含隱藏檔與空目錄，全部精確比對；連結拒絕，沒有檔案例外。
- `rollback-211.ps1 -DeployId <id> -CheckRollback` 等同 rollback dry-run：驗完整備份、目前樹只准前／後狀態；之後 `-Execute` 還原整組再驗前樹。未知改動拒絕，不覆蓋後續部署。
- 若換樹時 worker／機器中斷，目標可能暫時不存在；只有保存的 `node_modules.g211-swap-previous` 精確等於 record 前樹時，check-rollback 才准從已驗證備份回復。中斷留下的 `g211-*-next/previous` 保留作診斷，後續部署遇到同名路徑會擋；中控比對 record 後清理，工具不盲刪未知殘留。
- 備份與 package 檔沿用 `<ProductionRoot>/deploy-backups/<id>/prev`，record.json 同時記 `dependencies`。普通舊 record 沒這個欄位也照原檔案回退。

### 離線 fixture 預演（不是 runtime 驗收）
使用獨立容器，例如 `E:/codex-task-data/<task>/fixture`，內含互不涵蓋的 `target`、`candidate`、`runs`；target 至少建立空的 `ops/ro-stack`。三者均不能含任何連結，fixture 根不能是正式目錄或其祖先／後代。
所有入口（含 Node helper CLI）與動作共用 `paths.ps1` 的 `Normalize-DeployPath`：先 GetFullPath，再拒絕最近存在祖先鏈上的 reparse point，以 metadata-only handle／GetFinalPathNameByHandleW 展開 8.3 與 DOS 磁碟別名，補回尚未建立的尾端；只有 OS 確認同一長路徑、僅大小寫相異時保留輸入大小寫，身分比較仍不分大小寫。之後才做 root／重疊／正式路徑守門，單檔 scope 也由正規 target 回推相對路徑；PS→Node 批次結果明訂 UTF-8，保留非 ASCII 路徑。只支援正規化後的本機 DOS 磁碟路徑；UNC／device namespace（含 extended prefix）以 `PATH_NOT_LOCAL` 拒絕，不把它們交給另一個檔案 API 解讀。正式預設位置只定義在同檔，兩支 PowerShell 與 Node 的保護邊界由此取得。
```
$common=@('-DeployId','fixture','-ProductionRoot',"$root/target",'-RunRoot',"$root/runs",'-FixtureRoot',$root)
$deploy=@('-CandidateDir',"$root/candidate",'-SourceCommit',$sha,'-StoragePlan',"$root/storage-plan.json")
.\deploy-211.ps1 @common @deploy
.\deploy-211.ps1 @common @deploy -Execute
.\rollback-211.ps1 @common -CheckRollback
.\rollback-211.ps1 @common -Execute
```
fixture Execute 同步走原 worker 的備份／換上／還原，不碰服務、排程、HTTP 或 DB；結果只標 `DEPLOYED_FILESYSTEM_VERIFIED`／`ROLLED_BACK_FILESYSTEM_VERIFIED`，失敗回非零，不標 runtime 健康。正式模式不採用此分支，照原健康驗證與隱藏 worker。自動測試由 Windows 的 `npm test` 收錄 `tests/ops/deploy-211-dependencies.test.ts` 及 `tests/ops/deploy-211-path-guards.test.ts`；非 Windows 沒有 Windows PowerShell/CIM，明確不執行此平台專用 suite。手動變異：`node --max-old-space-size=1024 scripts/mutate-deploy-211-dependencies.mjs`（registerHooks 記憶體變異，0 存活才通過）。

## 隨時可跑的唯讀命令
`verify.ps1 [-BaselineFile <json>] [-OutFile <json>]` · `record-version.ps1 [-OutFile <json>]`
