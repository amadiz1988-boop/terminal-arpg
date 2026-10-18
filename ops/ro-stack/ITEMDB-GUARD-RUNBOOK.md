# I-41 item_db 守門安裝與回退

> 狀態：**PR A 程式與離線測試已齊，仍未開放正式機執行**。V3 入口（restart-map、map-launcher、ro-stack）、人工動作與備份／回退腳本 `ops\ro-stack\itemdb-guard-install.ps1` 都已在分支內並通過 fixture 測試；下列「啟用閘門」中的隔離 runtime 驗收、真排程與停機差量測、Native N1 對接尚未做，所以仍不得安裝正式機。正式操作只能由中控另外授權；撰寫與測試這些程式的 worker 不部署、不寫 CONTROL_LOG、不讀正式 conf、不在正式路徑執行 `itemdb-guard-install.ps1`。

依據：`E:/codex-task-data/g211-deploy-itemdb-guard/r7/DESIGN.md` §0、§3.3、§4.5～4.6、§8.1。完成前不可跳過下列啟用閘門。

## 啟用閘門

- PR A 完整入口與人工動作、T1～T38（含繼承的子案例）、關鍵變異、獨立審查、同條件前後量測全部有證據；元件 PASS 不等於驗收 PASS。
- 明確核對 Native N1 的候選 commit、健康記錄格式、T31f 共享案例；N1 尚未上線時不得在 policy 宣稱已要求 mode=2。
- V3 `Wait-MapReady` 新參數為選用；不傳時與 V2 相容。`Assert-MapTask` 預設 V2，restart/preflight 要求 V3，marker/policy 安裝接受 Any，且不得預先要求 policy。
- ro-stack 屬 KRM 追蹤設定，採用程序由中控決定；不得直接覆蓋跳過 KRM。ro-stack.ps1／runtime-guard.ps1 載入的守門 lib（`io-failure`、`rathena-conf`、`slot-identity`、`itemdb-guard`＋`-state`／`-launch`／`-ledger`／`-ticket`／`-register`、`itemdb-health`，共 10 個）與 ro-stack.ps1 一樣列入 Native candidate 的 lifecycle pins（單一來源 `ops\ro-stack\itemdb-guard-deploy-files.json`，`lifecycle-pins.mjs` 讀它；promotion contract 缺任何一個就 `LIFECYCLE_PINS_REQUIRED`）。舊的只含 5 個檔的 candidate manifest 之後不再被接受，要用新版 builder 重做。
- **E9（restart-group）**：`restart-group.ps1` 的 map 啟動改為委派 `restart-map.ps1 -Action start-map`（由它簽啟動票），restart-group 不再自己觸發排程；它要求 launcher／排程合約 V3，V2 launcher 在 preflight 就 `MAP_LAUNCHER_VERSION_MISMATCH`（什麼都沒停）。**IN-3 前不得執行 restart-group 的 restart／resume，也不得先把新版 restart-group 換上去**：它跟 V3 launcher 同一步換（IN-3），回退時一起換回（RB，已在八檔備份內）。IN-3 的前提：`test-restart-group.ps1`、`test-restart-map.ps1`（含 start-map 案例）、`test-itemdb-guard-static.mjs` 全數 PASS 的證據已附。細節見 `docs\g211\restart-group.md`。
- 操作前取得備份 receipt、逐檔 SHA256 與回退 manifest；候選相依檔清單完整，不能只換 launcher。
- 中控先記錄核准與開始事件；每一步的實際輸出與稽核鏈頭由中控抄進 CONTROL_LOG。沒有外部錨點，本機可寫入者仍可重算整條稽核鏈。

本文 `RM` 指正式 root 的 `powershell -NoProfile -File ops\ro-stack\restart-map.ps1`；所有路徑、receipt、人名與核准參照須由中控填入，不得把佔位符直接執行。

## 安裝 IN-0～IN-4

| 步驟 | 動作與必要結果 | 不符時 |
|---|---|---|
| IN-0 | 中控執行 `powershell -NoProfile -File ops\ro-stack\itemdb-guard-install.ps1 -Action backup -ProductionRoot <正式根> -Receipt <receipt>`（`-ProductionRoot` 沒有預設值，必須明寫）。它把 `ops\ro-stack\` 的 `map-launcher.ps1`、`restart-map.ps1`、`restart-map.lib.ps1`、`ro-stack.ps1`、`demo-watchdog.ps1`、`map-console.lib.ps1`、`restart-group.ps1`、`char-lifecycle.lib.ps1` 複製到 `.local\ro-stack\rollback\pr-a-<receipt>\`，並寫 `rollback-manifest.json`（八檔 SHA256、位元組數、當時 launcher 合約）；預期輸出 `BACKUP_OK n=8`。receipt 只能用一次（`BACKUP_EXISTS`）；缺任何來源檔 `BACKUP_SOURCE_MISSING:<檔>` 且不建立資料夾。接著 `-Action verify-backup` 預期 `BACKUP_VERIFY_OK n=8`。 | 停止，不進 IN-1。 |
| IN-1a | 舊 map 保持執行。先放 V3 相容 lib、restart-map 與所有新 helper（V2 都不載入）：`io-failure.lib.ps1`、`rathena-conf.lib.ps1`、`slot-identity.lib.ps1`、`itemdb-guard-state.lib.ps1`、`itemdb-guard-launch.lib.ps1`、`itemdb-guard-ledger.lib.ps1`、`itemdb-guard-ticket.lib.ps1`、`itemdb-guard-register.lib.ps1`、`itemdb-guard.lib.ps1`、`restart-map-itemdb.lib.ps1`、`restart-map-admin.lib.ps1`、`restart-map.lib.ps1`（V3，向下相容）、`restart-map.ps1`（V3，含 `-Action start-map`）、`itemdb-guard-install.ps1`；與核准檔清單逐一核 hash。**此時不放 `restart-group.ps1`／`char-lifecycle.lib.ps1`（E9 版要 V3 launcher，跟 IN-3 一起換）。**`itemdb-health.lib.ps1`、`runtime-guard.ps1`、`deploy-211\verify.ps1`、`deploy-55.ps1`、`rollback-55.ps1`、`deploy\scope.mjs` 要等 IN-2 登記完成後才放（它們在沒有 policy／登記時會把 dry run 判成 `PROD_ITEMDB_NOT_HEALTHY`）。 | 不停止舊 map；走 RB。 |
| IN-1b | `RM -Action production-marker-install -Reason "PR A install" -ApprovedBy <核准人>`；預期 `PRODUCTION_MARKER_CREATED`，固定位置 `C:\ProgramData\GhostIsland\production-slot.json`。此時 V2 launcher、policy 不存在也必須能安裝。唯讀 `icacls` 核對 Everyone R、Administrators F、SYSTEM F，無繼承項。 | 停止並保存原因；不得手改或刪標記降低身分。 |
| IN-1c | `RM -Action itemdb-policy-install` 加原因與核准人；預期 `POLICY_INSTALLED`。再 Q1：三入口 STRICT/PRODUCTION、相同根、marker=OK、baseline_writes=ALLOWED。此時 launcher/ro-stack 身分由路徑推算。 | 不符合便走 RB。 |
| IN-1d | IN-3 前 V3 restart/preflight 必須因 V2 launcher 回 `MAP_LAUNCHER_VERSION_MISMATCH`，舊 PID 不變；開機/手動 V2 launcher 加相容 lib 仍維持原行為。 | 安裝驗證失敗，禁止繼續。 |
| IN-2 | 舊 map 仍在跑時，`RM -Action itemdb-register -FromRunningMap -ExpectedChainManifest <核准來源manifest> -Reason <原因> -ApprovedBy <核准人>`。首次 R2 要 origin chain/mtime、程序世代及真實 log，預期 `REGISTRATION_BOOTSTRAP`。**「首次安裝」的定義（中控 2026-10-19 裁定）**：沒有登記、沒有任何 `REGISTRATION_*` 稽核動作、沒有 lastlaunch、沒有快照目錄；IN-1b／IN-1c 寫的 `PRODUCTION_MARKER_*`（marker 建立／修復）與 `POLICY_INSTALLED` 稽核行**不算**（它們是安裝前置動作），其他任何稽核類型出現就不是首次安裝（fail-closed，走 lastlaunch 路徑並被 `REGISTER_SOURCE_UNVERIFIED:lastlaunch` 擋下）。 | 停，不進 IN-3；V2 照跑，不自動造基準。 |
| IN-3 | 按中控核准流程整組換 V3 launcher、ro-stack、watchdog、`restart-group.ps1`、`char-lifecycle.lib.ps1`（八檔備份內的那組；E9）。換完先 `restart-group.ps1 -Action preflight`（不動遊戲狀態、只寫 receipt；含 `restart-map preflight`；必須用絕對路徑執行，否則 `GROUP_SELF_COMMAND_LINE_NOT_ABSOLUTE_FILE`）預期 PASS。分別執行 launcher `-IdentityOnly`、ro-stack `itemdb-identity`：STRICT/PRODUCTION、marker=OK、exit 0；Q1 三入口一致。這些唯讀動作不得建目錄、寫 state、拿鎖或查 DB。 | 立即 RB，不能靠重啟修身分。 |
| IN-4 | 受控 `RM -Action restart`（不換資料）；receipt ready=true、Q1 chain=REGISTERED、lastlaunch verdict=PASS、ticket_id 等於該次票。核對 lastlaunch 生效時 launcher 已關閉全部 guard handles。 | 按下方分類處理；V3 擋住且無法就地修則 RB。 |

IN-1a 明列新拆出的相依 helper，不能只照早期設計表複製兩個新 lib。新 helper 本身不改 V2 行為，V2 不載入它們。`itemdb-guard.lib.ps1` 載入同目錄其餘守門 lib；少放任何一個，V3 入口會在載入時失敗而不是靜默放行。

## 回退 RB-1～RB-7（整組回 V2）

1. **RB-1**：中控記錄回退核准。排程 `GhostIslandRO-CanonicalMap` 必須 Ready；lifecycle.lock 不存在，或已確認持有程序退出。仍被持有時不得刪鎖、強殺他人的程序或觸發排程。
2. **RB-2**：`itemdb-guard-install.ps1 -Action verify-backup -ProductionRoot <正式根> -Receipt <receipt>`；重算 IN-0 八個備份 hash，全部等於 rollback-manifest（`BACKUP_VERIFY_OK n=8`）；不等 `ROLLBACK_BACKUP_MISMATCH:<檔>` 就停，不拿別處檔案頂替。manifest 記的 launcher 合約不是 V2（備份是 V3 之後才做的）→ `ROLLBACK_BACKUP_NOT_V2`，不能當回退目標。
3. **RB-3**：`itemdb-guard-install.ps1 -Action rollback -ProductionRoot <正式根> -Receipt <receipt>` 一次做 RB-1（排程必須 Ready：`ROLLBACK_TASK_NOT_READY:<狀態>`；lifecycle.lock 被持有：`ROLLBACK_LIFECYCLE_HELD`，不刪鎖）、RB-2、八檔一起換回並逐檔核 hash（`ROLLBACK_FILES_OK n=8`）。尤其 launcher、restart-map.lib 與 restart-group 合約必須同版（E9 版 restart-group 只認 V3）。新 helper 留著即可；V2 不載入。不刪守門資料、標記、稽核或 guard lock。
4. **RB-4**：腳本結尾核 launcher 合約恰有一行 `MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2`（輸出 `LAUNCHER_CONTRACT=V2`），並寫 `rollback-done-<guid>.json`（備份路徑、八檔 hash）；排程 action 路徑與 principal 檢查維持有效。
5. **RB-5**：按下方 S 啟動。預期 MAP_READY、health exit 0。仍失敗交中控，不再反覆重試。
6. **RB-6**：保留 policy、registration、pending、lastlaunch、audit、marker 等狀態，供後續重新安裝查驗；V2 不讀它們。**回退期間不准換 item_db**；PR B 已部署時僅剩 N1 保護。
7. **RB-7**：中控記錄備份路徑、八檔 hash、map PID、receipt 與 audit_head_sha256/seq；修好 V3 後重新從 IN-0 開始。

## 查詢與啟動（Q1/Q2/Q3/S）

- **Q1**：`RM -Action itemdb-status`；唯讀、不拿 lock、不寫檔。記三入口身分、marker、baseline_writes、chain、差異、pending、override、suspend、refusal、lastlaunch、audit head/seq。
- **Q2**：`ro-stack.ps1 health`；exit 0 代表 login/char/map 健康。
- **Q3**：該次 launcher telemetry、ro-stack-result.json、map restart receipt；依 run_id 對應，不用舊 log 猜目前狀態。
- **S**：先 Q2。login/char 在、只有 map 不在，才觸發 canonical map task；整組都沒在才走 ro-stack start。map 不在時不能使用要求舊 PID 的 restart-map restart。同原因人工重起最多一次，第二次失敗交中控。

## 故障處理與稽核錨點

| 類別 | 操作規格 |
|---|---|
| A/B 候選 exe/資料失敗 | 確認 OLD_VERSION_READY；資料部署還須 pending_deleted=true、chain=REGISTERED。未合格子程序才可 recovery_kill；已合格者必須優雅停止。舊版未起就回到 Q1/Q3 查碼，不連續觸發。 |
| C/D 未登記換檔 | 舊 map 在就維持執行。撤回用 R4 `itemdb-restore-registered`，快照 hash 不合就停；R4 可在 map 執行中還原，不重啟。要保留僅新增 ID 的資料，核准後 R3 `itemdb-register -FromCurrentFiles -Reason -ApprovedBy -ApprovalRef` 產生 REGISTER pending，守門啟動後才升級。PR C 前刪 ID 拒絕。 |
| F L 內容拒絕 | 記錄 key/碼，R4 還原後再 S。key 含 exe/chain/guard conf，不能清全部記號來繞過；若已是登記原檔，交中控檢查誤判。 |
| G TIMEOUT/EXITED/LATE/非內容例外 | 強殺自己尚未合格子程序，但不寫永久 refusal。讀該 run err log，人工最多再起一次；不把 timeout 當 item_db 內容壞。 |
| H ops 誤判 | 核准後單次 override；有效期與配額照 policy，不能豁免不可覆寫碼。用後不更新基準/登記/拒絕記號。記 override_id、waived、audit head/seq，交中控修檢查程式。 |
| I N1 誤判 | 核准後 n1-suspend 最長24h；完整圖 effective mode=0 與稽核匹配才能使用。期限內可多次，只有 APPLIED、不寫 USED、不改名、不升級。不得以 override 繞過 Native 不可豁免條件。 |
| J reload 降級 | R4 修回資料；stop-map 只優雅停 map，不動 login/char；停不下交中控。再 S，核對 Q1/Q2。不得與 R4 同時執行 reload。 |
| K waived map 正式化 | 走 R3 pending → 守門啟動 → Q1 REGISTERED；不能直接把 waived lastlaunch 變成登記。 |
| L 前提或 V3 本身壞 | policy 缺失先查 marker；task設定不符需核准修復；lock busy 等持有者結束，不刪鎖。無法就地修才走完整 RB。 |
| M marker ABSENT/UNREADABLE/INVALID | **item_db 合格仍可啟動**；身分不降低、基準凍結、setup 拒絕。核准後 absent 用 marker-install，其餘先唯讀核 ACL，再 `-Repair` 留 broken 檔。不得手動改 ACL/刪標記來放寬。修後 Q1 marker=OK、baseline_writes=ALLOWED。 |
| N ready 但未升級 | map 在跑時立即處理。DEPLOY pending 會隨該次期限失效，R2 不可替代。修凍結原因、取得核准後 R3（ApprovalRef 指向原 deploy receipt）→ restart → REGISTERED；不保留資料就 R4。獨占 promotion 最多4次，200/400/800ms 加0～20%抖動且不超 ready deadline，失敗不得假報 promoted。 |

每次 marker/policy 安裝、R2/R3/R4、override、suspend 及部署/回退，都保存 receipt 的 `audit_head_sha256`、`seq` 與操作時間，由中控抄到外部 CONTROL_LOG。核對時驗指定行到目前 head，包含 ROTATE；找不到已被刪的錨點就不能當成已驗證。輪替上限現行1MB加4份，刪第5份必須 AUDIT_DROPPED。不設對帳輪詢器。

## 資源與方向

本項不新增 Web route/SSE/fetch/timer/Native frame。啟動第一段每50ms只看自己程序 handle 與 log 新增 bytes，有總期限；不查 API/DB/CIM/TCP。人工/啟動前身分、conf、hash、audit 讀取與在線人數無關。**INFERENCE：N=1000 玩家熱路徑新增 SQL=0、傳輸=0 bytes**；這不是實測延遲。runtime/排程/停機量測仍待完整入口與中控資源允許；不得以元件 fixture 取代。
