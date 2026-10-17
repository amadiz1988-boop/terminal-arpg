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
UDP 39110 已綁定 · TCP 3307／5122／6122／6901／8788 在聽（含 owner） · `GET /api/health`＝200 且 `ok:true` · `persistent_agent_state` 的 `runtime_state='ACTIVE'` 筆數＝`-ExpectedActive`（預設 41；單一 SELECT，密碼只在子程序的 `MYSQL_PWD`，不印） · 與 `-BaselineFile` 的 map log item_db 總數相同。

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
- 只收 `.mjs .js .css .html .json .gz .svg .png .webp .jpg .woff2 .txt`；`.ps1`／`.psd1`／`.exe` 是別項。

## 回滾（只在本項服務掛掉／起不來／缺環境變數名稱時；先手動確認失敗）
- #55：`rollback-55.ps1 -DeployId <id>`（dry run）→ `-Execute`；從 `PROD\deploy-backups\<id>\prev\...` 經 `restart-map.ps1` 還原，並對照部署前 `verify-before.json` 的 item 總數。沒有紀錄時用 `-BackupExe <檔> -BackupSha256 <sha>`（如 restart-map 自己的 `.bak`）。map 沒在跑時 restart-map 無法用：停報；手動路徑＝確認 map PID 已退出且 5122 已釋放 → 覆蓋 exe 並核 hash → 等 `GhostIslandRO-CanonicalMap` Ready → `Start-ScheduledTask` → `verify.ps1`。
- #211：`rollback-211.ps1 -DeployId <id>`（dry run）→ `-Execute`；還原列明檔案、刪除新增檔，部署有重啟就經 dashboard-service／排程重啟，並重查環境變數名稱。
- PROD 的 bytes 既不是部署後也不是部署前（有人改過）時回滾拒絕：停報。

## 隨時可跑的唯讀命令
`verify.ps1 [-BaselineFile <json>] [-OutFile <json>]` · `record-version.ps1 [-OutFile <json>]`
