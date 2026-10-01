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

canonical `ro-stack.ps1` 的 Native 啟動沒有 ProcDump 重新附加步驟。主機 reboot 結束
既有 sidecar，因此單靠該啟動路徑不會產生新 map attachment。accepted attach 能力在
`canonical-procdump-map-crash-sidecar-v1.md`，使用已安裝 ProcDump 12.01、精確 hash、
十項 exception filters、新 map PID 與獨立診斷目錄。這是既有人工 attach/reuse 能力；
本次不安裝 observer、不宣稱已有自動 SYSTEM 重新附加服務。

正式恢復的 migration step 必須由 Production owner 在 PC 另行授權後，先以 canonical
detached lifecycle 恢復穩定 Native，再經已核准的 SYSTEM 執行身分附加既有 ProcDump，
取得既有 receipt 與 process-identity proof。若沒有可用且已核准的 SYSTEM 執行傳輸，
維持 HOLD 並回 PC；不改用 Administrator、不寫假 receipt。實際 attach transport、
Native 脫離 Job Object 的效果與 crash capture 在本次 SOURCE scope 中均未實測。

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
host boot 需晚於 admission 與所有 old Native start，新 Native/Dashboard/DB start 需落在
boot 後 86400 秒內。此時間窗只供本次 candidate 審核，不構成日後通用預設。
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
paths/hash、Native 與 service `in_any_job=false`、ProcDump ATTACHED/identity MATCH/current
map/SYSTEM。缺少任何證據即拒絕，不能放寬 gate。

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
terminal prefixes。PowerShell AST fixture 只驗證真實 launcher selection，沒有啟動 Native。
完整既有 KRM、17 acceptance、PowerShell、Python、manifest suite 全部通過後，才容許一次
Production 唯讀觀測。exact counts、觀測 hashes、fresh publication 與 final debug checker
收據存放本輪 external validation report。

本次結案為 PAIRED_SOURCE_READY，等待 PC exact SHA ACK。Production reconciliation、
ProcDump attach、Native restart、G95 acceptance/finalize 均未由本次候選發布授權。
