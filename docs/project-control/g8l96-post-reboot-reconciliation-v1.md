# G95 Post-Reboot Runtime Reconciliation V1

WORKLINE = G8L-96
TRIGGER = G95_POST_REBOOT_RUNTIME_RECONCILIATION_V1
MODE = BOUNDED_SOURCE_ONLY_TOOLING_EVOLUTION
BASE_TOOLING_SHA = 06bb48e0f355f6aad6aff82442900c17749d95c3
BASE_AUTHORITY_SHA = dd0cb9be1292652b2025681db6cc0d01066130bf
G95_RELEASE = G95_V2_GLASS_20261001T080312Z_e1f91d02
OWNER = 01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4
CURRENT_PHASE = SOURCE_CANDIDATE_PENDING_PC_EXACT_SHA_ACK
PRODUCTION_EXECUTION_AUTHORIZED = NO
G31_INSTALL = HOLD

## 斷點與來源修正

原 `nativeIdentity` 要求 ProcDump ATTACHED、精確 canonical path、單一 Native、
有效啟動時間及 `in_any_job=false`。`unchanged` 另要求目前 PID/start 等於 sealed admission。
合法主機 reboot 改變 PID/start，因此既有 identity equality 拒絕後續操作。
一般路徑完整保留上述 gates。

`native-runtime-adapter.ps1` 的 `Invoke-BoundedLauncher` 原本只對 `start` 使用既有
`Start-CimDetachedLauncher`，`recover` 所用的 `restart` 走一般子程序啟動。
這是來源可確認的 parent job inheritance 斷點。本次將 `start`、`restart` 同時導向既有
detached helper，並在 recovery 後檢查 Native `in_any_job=false`。helper 只負責有限期
canonical launcher，不直接啟動長期 Native 或 ProcDump。正式主機的 Job Object owner
需獨立證據，單憑 `in_any_job=true` 不宣稱特定 Codex parent。

canonical `ro-stack.ps1` 的 Native 啟動沒有 ProcDump 附加步驟。既有重新附加路徑是
`runtime-sentinel.ps1` Enforce 模式呼叫的 `Invoke-MapProcDumpTick`，依
`canonical-procdump-map-crash-sidecar-v1.md` 使用 ProcDump 12.01、精確 hash、十項 filters、
新 map PID 與獨立診斷目錄。2026-10-01T15:27:35Z 的 SYSTEM attachment（map 5836，
ProcDump 24704）與這條路徑相符；執行 sentinel 的排程身分本次未查證。KRM 不自行附加，
只等待並驗證 sentinel 的 receipt。

## Lifecycle continuation（來源已備，Production 未執行）

`post-reboot-lifecycle` 是同一 executor 的第六個 continuation action，需要
`--post-reboot-continuation true` 與 `--execute true`，在 canonical executor lock 下執行。
它使用原 owner、原 lease、fence 17 與 APPLIED rev2；journal、lease、pending、
production state 的 bytes 在每一階段重新比對且不寫入；產品版本維持前一個成功版本。
bridge、terminal intent 或 reconciliation receipt 已存在時拒絕。

每次嘗試先寫不可變的 `post-reboot-lifecycle/attempt-N.intent.json`，最後只會有
`attempt-N.receipt.json` 或 `attempt-N.failed.json` 其中之一，N 最多為 3。intent 已寫但
沒有結果的中斷嘗試照樣計數，不重用。開始前完整驗證 manifest、Native/config bytes、
host boot 與 authority 相同、MariaDB 不在 Job、OpenKore 為 0，以及 Native/Dashboard/MariaDB
的 path、hash 與帳號。

順序如下：

1. Native：`native-runtime-adapter.ps1 -Action post-reboot-native`。adapter 自行重讀 v2 lease、
   pending、state、journal 與該次 intent，舊 `CI824_KRM_GOVERNED_SUCCESSOR_V1` 路徑不變。
   Native 正在執行時，先以 tracked identity 驗證，再走 launcher `stop`，確認三個都停止後，
   以 detached `restart` 啟動。已全部停止時只做 `restart`；已全部脫離 Job 時不送指令。
   新程序必須是新 PID、canonical path、唯一 port owner、`in_any_job=false`。
2. ProcDump：最多輪詢 120 秒，等待 sentinel 對新 map PID 回報 ATTACHED、identity MATCH、
   SYSTEM 帳號；否則以 `stage=procdump` 失敗結束。
3. Dashboard：`-Action post-reboot-dashboard`。Production `dashboard-service.ps1` 的 bytes 不變；
   先以 `dashboard/state.json` 與快照身分做 identity-bound stop，再沿用
   `Start-DashboardWithCallerJob`。Dashboard 的判定沿用 G8L-69 已接受的合約
   （PC 52cb383e；本輪 PC 41b584eb）：authority 是 exact caller-job exclusion 加 caller-end
   survival，單看 `in_any_job` 不能判定。`ownership_state` 由既有 `Get-DashboardJobClass` 分類，
   `NO_JOB` 與 `SELF_OWNED_JOB` 只有在 `dashboard-caller-job-v1` proof 完整通過時才接受；
   `CALLER_JOB_MEMBER`、`UNKNOWN`、類別與實際 job 狀態不一致或 survival 不成立，都會停止剛啟動的
   node 並失敗結束。KRM executor 以既有 `verifyDashboardCallerProof` 驗證完整 proof，service 雜湊取自
   sealed complete manifest 的 `dashboard-service.ps1`，再把 proof 綁定到目前 Dashboard 的 PID、
   start、path、hash、account、parent 與實際 job 狀態。沒有對應 proof 的 Dashboard，即使不在 Job，
   也會重新啟動。2026-10-02T00:32:46Z 第 2 次 live attempt 取得 `SELF_OWNED_JOB`
   （node 12840，caller 排除與 survival 成立），當時舊規則只接受 `NO_JOB` 而失敗結束；
   Web 中斷約 39 秒，由既有 watchdog 恢復。
   `dashboard/state.json` 由 Windows PowerShell 5.1 的 `Set-Content -Encoding utf8` 寫入，帶 UTF-8 BOM；
   讀取它使用與 caller-job helper 相同的 `Read-LaunchEvidence`。governance JSON 仍以
   `Read-GovernanceJson` 嚴格拒絕 BOM。2026-10-01T23:49:59Z 第 1 次 live attempt 在此處以
   `GOVERNANCE_JSON_BOM_FORBIDDEN` 失敗，發生在任何 Dashboard stop 之前。
4. Health：重跑 owner、bytes、durable anchors 與既有 `health`。Native 與 MariaDB 必須
   `in_any_job=false`，ProcDump 已附加，Dashboard 必須有綁定目前程序的 continuation ownership proof，
   之後才寫 receipt；receipt 記錄 Dashboard 的 `ownership_state`、實際身分與 proof 參照。

失敗恢復時，下一次嘗試會依照實際狀態判斷：Native 全停時只做 start，部分執行時用 tracked
stop 再 start，已脫離 Job 時跳過；Dashboard 已停止時只做 start。lifecycle 不 reconcile、不 apply、
不 finalize。完成後仍須另跑唯讀 `post-reboot-preflight`。

## 同一 executor 的明確 continuation

入口仍為 `krm-release-executor.mjs`，委派既有 `krm-web-only-executor.mjs`。
新增 evidence contract module，沿用 canonical lock、lease、fence、transaction、
manifest、SQL classification、完整檔案比對、history reader 與 terminal CAS。

正常 action 保持原 executor exact SHA/fingerprint 及 PID/start equality。
continuation 要求明確 `--post-reboot-continuation true`；允許的 action 僅為：

```text
v2-post-reboot-preflight
v2-post-reboot-reconcile
v2-health
v2-acceptance
v2-finalize
```

`post-reboot-preflight` 沒有 `--execute`，不建立 lock、lease、receipt 或 output；
相同 immutable inputs 與穩定 runtime identity 產生相同 evidence，`created_at=null`。
`post-reboot-reconcile` 另需 `--execute true`，使用現有 lease17、owner 與 canonical
executor lock；只建立 immutable intent/bridge，不 reapply Web、不 restart Native。
此 action 的 Production 執行仍等待 PC exact SHA ACK 及後續 owner 授權。

## 配對 authority 與不可變邊界

配對候選的 tooling SHA 與 authority SHA 分別發布至 dedicated branch，不移動 canonical
refs。authority 保留 G93/G95 `release_admissions` 原始 JSON bytes，只新增本次 release
的 `runtime_continuations`。正常 `NO_ACTIVE_V2_TRANSACTION_DEPENDING_ON_PREVIOUS_TOOL_SHA`
規則保留；這一筆 versioned authorization 為唯一明確限定的 continuation exception。

`krm-post-reboot-continuation-authority-v1` 固定 old admission/manifest SHA、release digest、
original executor SHA/fingerprint、successor SHA/fingerprint、owner、transaction、fence、
lease、host UUID、boot timestamp、complete/mutation/MP4 counts 與精確 actions。
host boot 需晚於 admission 與所有 old Native start。`recovery_window_seconds=86400`
只檢查每個新 Native/Dashboard/DB 程序的 `started_at` 與該次 `boot_utc` 的距離，
必須介於 0 到 86400 秒；它不是操作授權，也沒有授權到期時間。
`max_reconciliations=1`；同一 bridge 可 idempotent resume，再次 boot 或 runtime identity
改變會拒絕，不自行產生第二筆 bridge。

舊 admission 未記錄 Dashboard/MariaDB executable SHA 時，只能使用 paired authority
明列的 service baseline。這些新 pins 來自本次限定唯讀觀測，屬於 PC 待審的 compatibility
補充，並非歷史 admission 已有的證據；缺少 pins 即拒絕。不能補寫 admission。

## Bridge 與完整產品證明

`krm-post-reboot-runtime-reconciliation-v1` 保存 old/new Native identity、主機 reboot proof、
admission/manifest/journal/lease/pending/production-state byte hashes、release-data digest/hash、
original executor identity、complete manifest inventory hash、config/SQL/private asset identity、
Dashboard/MariaDB identity、ProcDump/current map proof、Job Object proof、created_at、
successor tooling SHA、authority SHA 與 continuation authorization hash。

發布前重新驗證 ownership、runtime 與檔案；6059 complete files、8 mutation files、21 inherited
MP4 由候選 authority 固定，所有 manifest paths 及 Native/config/tombstones exact。
SQL 沿用 read-only applied-schema classification。formatter、Login/Select、r017 與私有素材
透過完整 manifest 同樣驗證，不能以其他 API 或 health PASS 代替。

receipt 要求 login/char/map/Dashboard/MariaDB 各1、OpenKore0、目前 port owner、canonical
paths/hash、Native 與 MariaDB `in_any_job=false`、ProcDump ATTACHED/identity MATCH/current
map/SYSTEM。Dashboard 記錄實際 `in_any_job`、`ownership_state`、continuation proof 參照，以及
`caller_job_exclusion=PASS`、`caller_end_survival=PASS`；歷史 G95 deploy ownership proof 保留原樣，
與 continuation proof 分開引用。缺少任何證據即拒絕，不能放寬 gate。

old admission、manifest、release data、Dashboard receipt 與 APPLIED rev2 在 reconciliation
階段保持 bytes。產品版本維持 G93；新 runtime bridge 不代表 G95 成功。
finalize 的原 receipt `executor_sha` 與 `native_identity` 保留歷史值，另附
`runtime_reconciliation` hash reference 與 `continuation_native_identity`。
acceptance 仍要求原 source/Browser、runtime support 與正式 live evidence。

## 中斷、回復與驗收

intent/bridge 使用既有 immutable install。intent 已寫、bridge 未寫時，resume 必須再驗證
完全相同 anchors、boot、processes、authority 後才補齊。舊 lease/fence 或變動 identity
不得重用 intent。finalize 維持既有順序 CAS；terminal intent 固定 APPLIED snapshot，
各持久化 prefix 先驗證 old/planned exact 值，再驗證 bridge，之後繼續剩餘 prefix。
不手動清除 lock/lease，不自動 rollback，不將失敗結案變成產品成功。

新增隔離 suite 覆蓋合法 reboot 正向、A 至 V 拒絕、Dashboard/DB duplicate/job、舊 service
欄位缺省、authority mismatch、一般 pre-reboot health/finalize、intent/receipt 中斷與全部
terminal prefixes。lifecycle Node fixture 覆蓋正向、明確旗標、過期 fence、競爭 lease、owner、
journal、另一次 boot、binary/asset drift、DB Job、OpenKore、ProcDump 未附加後續作、中斷與
三次上限、SELF_OWNED_JOB 經 proof 通過、缺少 caller 排除時失敗、沒有 proof 的 Dashboard 阻擋 bridge，
以及 Dashboard ownership 的 A 至 Q 純函式案例。PowerShell 離線 command fixture 由 AST 載入真實 guard、
兩個 action 與 `Get-DashboardJobClass`，以替身記錄每個指令，不啟動或停止任何程序。
完整既有 KRM、17 acceptance、PowerShell、Python、manifest suite 全部通過後，才容許一次
Production 唯讀觀測。exact counts、觀測 hashes、fresh publication 與 final debug checker
收據存放本輪 external validation report。

本次結案為 PAIRED_SOURCE_READY，等待 PC exact SHA ACK。Production reconciliation、
ProcDump attach、Native restart、G95 acceptance/finalize 均未由本次候選發布授權。
