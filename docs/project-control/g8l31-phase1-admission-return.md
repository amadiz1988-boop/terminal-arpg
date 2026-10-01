# G8L-31 Phase1 安裝前准入回報

日期：2026-10-01，Asia/Taipei。沿用既有工具選型，INSTALL_AUTHORIZED = NO。

本輪完成容量與部署邊界 fresh readback、四項官方下載檔 SHA256、授權檔來源與 Windows 版本查詢。**WinSW 2.12.0 缺少官方可核對的 digest／checksum，下載檔亦為 NotSigned，觸發本輪 INTEGRITY_GAP 停止條件。** 未執行 WinSW，未建立服務或帳號、修改 ACL／firewall、接管遊戲程序、dump、lock 或 restore。

PHASE1_INSTALL_READY = NO。這份回報保存已通過的項目與其範圍；安全／服務實際驗證及完整備份還原准入仍未完成，不能宣稱只差 install ACK。

## 容量重新核定

| 項目 | 2026-10-01 09:30:09 Taipei 收尾讀值 |
| --- | ---: |
| CURRENT_C_TOTAL | 1,023,369,277,440 bytes，953.086910 GiB |
| CURRENT_C_FREE | 246,058,315,776 bytes，229.159664 GiB |
| CURRENT_C_FREE_PERCENT | 24.043942% |
| TEN_PERCENT_FLOOR | 102,336,927,744 bytes，95.308691 GiB |
| PERCENT_GATE／TEN_PERCENT_GATE | PASS |
| CAPACITY_GATE | PASS_FOR_10_PERCENT_FLOOR_ONLY |
| FULL_STORAGE_BUDGET | D_NOT_MEASURED，其他峰值仍未驗證 |
| D | NOT_MEASURED |

起始09:24:58讀值為248,510,197,760 bytes／24.283531%；本輪下載與展開增加本機檔案，另有並行寫入。收尾使用較新的讀值，不把前後差額全歸因單一工作。

儲存契約沿前輪保守預算，修正已實測不足的 artifact staging：

| 預算項 | GiB | 狀態 |
| --- | ---: | --- |
| PROMETHEUS_TSDB | 2.0 | 7d／2GB retention 提案，非整個資料目錄硬限制 |
| PROMETHEUS_WAL_HEAD | 2.0 | 預留，實際峰值未量 |
| PROMETHEUS_COMPACTION | 1.0 | 預留，實際峰值未量 |
| Grafana DB／log | 1.0 | 預留 |
| windows_exporter／blackbox | 0.1／0.1 | 各自預留 |
| WinSW logs | 0.4 | 預留，wrapper 未准入 |
| Incident Bundle | 2.0 | 預留，既有證據保留 |
| Artifact／unpack staging | 3.0 | 原2.0不足；四套壓縮檔與展開檔合計2.138218，含wrapper下載檔為2.155208GiB邏輯長度 |
| OBSERVABILITY_RESERVE 合計 | 11.6 | 包含上述項目，不重複另加 TSDB／WAL |
| CRASH_DUMP_RESERVE | 20.0 | 前輪兩份各10GiB提案，最大完整dump未證明 |
| BACKUP_STAGING | 2D | D未量，維持兩份dump共存預算 |
| RESTIC_CACHE | 1.0 | 預留，實際控制未驗證 |
| GENERAL_HEADROOM | 至少95.308691 | max(磁碟10%,核定成長量)，成長量未測 |

舊下限126.909GiB+2D仍為 D_NOT_MEASURED；將staging改為3GiB後，新規劃下限為**127.908691GiB+2D**。以收尾free作數學比較，D須不大於50.625487GiB，且dump／WAL／growth等其他預留成立，才符合該下限。這項條件推算不構成FULL_STORAGE_BUDGET PASS。

本輪依指示保持D未量：既有information_schema容量與engine數是資料表metadata，無法可靠換算SQL輸出大小；未為了量D讀取全部資料列、產生dump或鎖定Production。

## 部署與端口邊界

CURRENT_DEPLOYMENT_LEASE = RELEASED
PENDING = null
DRIFT = CLOSED
G95 = FAILED_CLOSED rev4 fence15 / FAILED_ROLLED_BACK

起始與收尾state SHA256相同：`0bcd0a1e0c227bd1c9e532d79abca149259de031a3923a107d1083d8ccbd788c`。這是觀測窗口一致性，未取得lease。

PORT_CHECK = PASS_NO_CONFLICT_AT_SNAPSHOT。9182、9115、9090、3000在全部本機listen address均無listener；正式安裝仍需即時再查。未新增public inbound或firewall rule。

既有127.0.0.1服務維持8788 Dashboard、6901 login、6122 char、5122 map、3307 MariaDB。起始與收尾login／char／map／mysqld的PID及creation time相同：13824／34348／24776／22792。這不替代完整服務健康驗收。

## 四項正式下載檔准入

下表PASS範圍為：官方來源、鎖定版本／檔名、下載bytes、完整檔案SHA256、官方LICENSE來源保存、安全展開及Windows 11 Pro 10.0.22621 amd64上的`--version` exit0。未啟動常駐collector／TSDB／Grafana，也未驗SCM、服務身份、ACL或實際資源負載。

| 工具 | 版本與exact artifact | SHA256 | ARTIFACT_ADMISSION |
| --- | --- | --- | --- |
| windows_exporter | 0.31.8，windows_exporter-0.31.8-amd64.exe | 03bb0fe80b8ad0b4e39606b96c4c5cc56b1f766760011ea2b00111157c6ef077 | PASS |
| blackbox_exporter | 0.28.0，blackbox_exporter-0.28.0.windows-amd64.zip | f79af4599679d05a4976e78596c8bfed6a088eeef3baced100128921fdee3ac5 | PASS |
| Prometheus | 3.15.0，prometheus-3.15.0.windows-amd64.zip | 5d333b385557d9adc2ff015d13da9809baccc52fb800a82d1e5c94b79258f87e | PASS |
| Grafana OSS | 13.2.2，grafana_13.2.2_34846740809_windows_amd64.tar.gz | 3372d0577aa271b7d724fba7e402bc90f49653f86827900fea4a12ad67b46da5 | PASS |

三項GitHub來源皆核對release asset digest、官方sha256sums與現檔；Grafana核對指定OSS下載頁及現檔。全部與前輪expected hash一致，VERSION_DRIFT=NONE。Grafana頁顯示已有較新版本，本輪維持13.2.2。[windows_exporter](https://github.com/prometheus-community/windows_exporter/releases/tag/v0.31.8)、[blackbox](https://github.com/prometheus/blackbox_exporter/releases/tag/v0.28.0)、[Prometheus](https://github.com/prometheus/prometheus/releases/tag/v3.15.0)、[Grafana OSS與官方SHA](https://grafana.com/grafana/download/13.2.2?edition=oss&platform=windows)。

LICENSE分別為MIT、Apache-2.0、Apache-2.0、AGPL-3.0；各鎖定tag的LICENSE檔與hash已保存於admission evidence。Prometheus、blackbox及Grafana的exe為NotSigned，使用官方checksum來源完成檔案完整性驗證，不將其描述為簽章通過。

windows_exporter簽章subject=`CN=windows_exporter Code Signing`，thumbprint=`A5A9E97BFAEB629D755EA507FED51073BA605D78`；Authenticode回UnknownError／不受信任根。官方README說明其使用自簽憑證；本輪以官方SHA來源驗真，未匯入信任根，未宣稱憑證鏈PASS。[鎖定版本說明](https://raw.githubusercontent.com/prometheus-community/windows_exporter/v0.31.8/README.md)。

四個主要exe及promtool共5次版本查詢皆exit0。Archive檔案路徑／link／大小界線檢查完成；下載與展開檔保留於工作線.local，全部未加入Git。可重現資料記於[artifact admission JSON](../../ops/server-reliability/phase1-artifact-admission.json)。

## WinSW 完整性停止條件

既有accepted pattern鎖定WinSW 2.12.0。Fresh official release共有7項asset，WinSW-x64.exe 18,243,033 bytes，asset digest為null，清單沒有checksum檔。取得的exe為NotSigned；未取得其他官方可核對的獨立checksum／signature來源。[官方release](https://github.com/winsw/winsw/releases/tag/v2.12.0)。

本機計算SHA256=`05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da`，僅識別本次下載檔，不能作為自己替自己背書的信任來源。

WINSW_ADMISSION = INTEGRITY_GAP
WINSW_EXECUTED = NO
HARD_STOP = ARTIFACT_INTEGRITY_NOT_VERIFIABLE

PC下一步需指定可核驗的wrapper artifact准入依據，或正式決定另一個已驗證來源／版本策略。未自行升版、重建、安裝wrapper或接管任何遊戲服務。以下保存既有計畫的收斂內容及未驗證項，不越過此停止條件進行服務實驗。

## 服務身份與ACL計畫

每套目錄根為`C:\ProgramData\GhostIsland\reliability\phase1\<ServiceName>`，下分`app`、`data`、`logs`；正式帳號、資料夾與ACL均未建立。精確目錄見artifact JSON。

| 工具 | ServiceName | 身份提案 | 服務方式 | 個別rollback |
| --- | --- | --- | --- | --- |
| windows_exporter | GhostIslandObservabilityWindowsExporter | NT SERVICE\GhostIslandObservabilityWindowsExporter | 官方native service能力，規劃使用standalone SCM registration以避開MSI firewall副作用，註冊參數待驗 | 只停卸本次新增exporter服務，保留config與log |
| blackbox | GhostIslandObservabilityBlackbox | NT SERVICE\GhostIslandObservabilityBlackbox | WinSW，完整性阻擋 | 只停卸本次blackbox wrapper |
| Prometheus | GhostIslandObservabilityPrometheus | NT SERVICE\GhostIslandObservabilityPrometheus | WinSW，完整性阻擋 | 只停卸本次Prometheus wrapper，保留TSDB |
| Grafana | GhostIslandObservabilityGrafana | NT SERVICE\GhostIslandObservabilityGrafana | WinSW，完整性阻擋 | 只停卸本次Grafana wrapper，保留DB／provisioning |

ACL_PLAN：SYSTEM及Administrators管理；每項service SID對自身app/config僅Read／Execute，對自身data/log必要Modify；其他服務及ordinary user／Player／Support沒有授權。先保存繼承與SDDL preimage再核定精確ACL，不直接沿用父目錄寬鬆權限。Exporter所需Perflib／SCM query權限須用最小身份隔離驗證；權限不足不自動改LocalSystem、不啟lodctr修復。

秘密採受限檔案或既有核定secret通道，命令列只帶檔案路徑，Git／log／metrics／dashboard不帶值。帳號／密碼／service SID權限與rollback尚未實際驗收。

SERVICE_IDENTITY_PLAN = PROPOSED_NOT_VALIDATED
ACL_PLAN = SPECIFIED_NOT_APPLIED
SECURITY_CHECK = PARTIAL_NOT_ACCEPTED

## 最小收集與安全契約

WINDOWS_EXPORTER_COLLECTORS提案=`cpu,memory,logical_disk,net,process,service`，明列allowlist，移除舊模板的`[defaults]`及未准入textfile。Process只包含login-server、char-server、map-server、mysqld及實際驗證的數字instance suffix，關閉cmdline label。Service只取既有MariaDB與本次四項observability service；磁碟限制已核定volume，網卡依實測後明列。collector權限、參數解析與series量驗收未跑。[process設定來源](https://raw.githubusercontent.com/prometheus-community/windows_exporter/v0.31.8/docs/collector.process.md)、[service設定來源](https://raw.githubusercontent.com/prometheus-community/windows_exporter/v0.31.8/docs/collector.service.md)。

BLACKBOX_TARGET_ALLOWLIST提案：TCP `127.0.0.1:6901`、`:6122`、`:5122`；HTTP只取已存在的Dashboard健康端點，exact path需canonical endpoint readback後固定。舊模板`/api/internal/health`尚未在本輪驗證，不能直接當已准入URL。Timeout上限2.5s，HTTP redirect關閉，沒有使用者可傳入的URL介面、外部掃描或open proxy。

固定Prometheus static_targets僅限制正常scrape設定，尚未證明blackbox的`/probe?target=`會拒絕其他輸入。鎖定版本的HTTP handler會將probe request交給prober；需要核定並驗證存取／target限制，才能宣稱allowlist安全成立。V1不得向Player／Support暴露probe端點。[官方handler來源](https://raw.githubusercontent.com/prometheus/blackbox_exporter/v0.28.0/main.go)。本輪沒有建立新proxy、firewall或提供假PASS。

GRAFANA_SECURITY提案：loopback `127.0.0.1:3000`、anonymous OFF、public signup OFF、通知OFF、alert execution先OFF、插件安裝／自動下載OFF。Admin仍由既有Cloudflare Access edge負責；不新增Admin身分系統、不要求新identity header／JWT／Gmail映射，也不要求使用者重新登入。現有入口如何安全呈現Grafana及後端存取仍待准入，未改route。Grafana只展示觀測資料，沒有gameplay mutation權限。

四項loopback bind不等同本機HTTP授權；檔案ACL也不能單獨阻止本機一般使用者請求HTTP。Exporter／Prometheus／blackbox的工具支援驗證方式及credential provisioning需在後續隔離驗證後核定。此處只列需求，SECURITY_ADMISSION_PASS未達成。

## Prometheus 儲存與低磁碟保護

TSDB_ROOT=`C:\ProgramData\GhostIsland\reliability\phase1\GhostIslandObservabilityPrometheus\data`。初期retention.time=7d、retention.size=2GB，WAL/head reserve=2GiB、compaction reserve=1GiB；scrape interval=30s、scrape timeout=5s提案。固定targets，無remote write、admin API、lifecycle reload或任意service discovery。

Retention限制保留資料，不保證整個目錄不超標；WAL/head及compaction共存仍需額外空間。[Prometheus儲存契約](https://prometheus.io/docs/prometheus/latest/storage/)。

LOW_DISK_FAILSAFE提案：free低於max(10%磁碟,已核定剩餘峰值預算)即阻擋新install／新增capture／collector擴張並保存小型metadata；TSDB總目錄接近5GiB預留時，不進下一安裝步驟。常駐限制失效時，由核定owner只停止本次Prometheus收集，保留資料，禁止刪除KRM或其他歷史evidence。此控制尚未實作／驗證，不能稱硬容量cap已成立。既有Sentinel／ProcDump流程保持原權威。

## 備份一致性與目的端

Fresh disk／volume／logical drive／SMB mapping盤點只有Disk0與C槽，另兩個無drive letter的EFI／recovery partition不作目的端。SMB mappings空。未連線搜尋外部網路，也不推定沒有未掛載的遠端儲存。

BACKUP_DESTINATION = NEEDS_USER_DECISION
BACKUP_DESTINATION_STATUS = NO_ADMITTED_SEPARATE_DESTINATION_IN_INSPECTED_SCOPE

前輪已確認ragnarok混合InnoDB與MyISAM；本輪未重新查DB。官方文件明確指出single-transaction只保障支援transaction snapshot的引擎，其他engine仍可改變；lock-all-tables則持有global read lock直到整個dump完成，不能稱為短暫鎖定而省略實測時間。[MariaDB dump契約](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)。

| 方案 | 一致性與影響 | 本輪決定 |
| --- | --- | --- |
| 僅single-transaction | MyISAM一致性不足 | 不准作完整備份PASS |
| 核定窗口內global read lock涵蓋完整logical dump | 混合engine跨schema捕獲較直接；整段dump阻擋寫入，時間與影響未量 | 最少新增元件的待審方案；先在隔離代表資料量測並核定上限，Production未執行 |
| MariaDB官方physical backup flow | 採官方工具的engine協調／prepare流程；需要相容平台artifact、權限與restore驗證 | Windows 12.3相容artifact未准入，本輪不安裝，不宣稱無鎖或較短 |
| 短鎖窗口配合一致性storage snapshot | 必須有同時涵蓋資料與必要log的官方支援流程及restore proof | 本機snapshot能力與流程未准入，不能只提前解鎖繼續dump |

DB_CONSISTENCY_STRATEGY = PROPOSED_BOUNDED_APPROVED_GLOBAL_LOCK_FULL_LOGICAL_DUMP；不是已接受執行方案。若隔離實測超過PC核定的鎖定預算，回PC改核官方physical／snapshot路徑，不能執行超時全鎖備份。鎖等待、dump失敗與連線中斷的釋鎖證據也需驗收。[MariaDB備份總覽](https://mariadb.com/docs/server/server-usage/backup-and-restore/backup-and-restore-overview)。

備份／restore所需新增credentials、host／storage或Production lock均留待PC決定。本輪沒有建立帳號、鎖、dump、備份排程或目的端。

## Restore 計畫最終檢視

沿用GI-Restore-Lab01，2vCPU、8GiB、DB-only offline VM，無遊戲runtime。主機可用RAM09:27快照約7.64GiB，不能視為已為8GiB guest保留資源。Get-VM命令不可用，VM存在性UNKNOWN；未宣稱已證實不存在。

| 要求 | 收斂結果 |
| --- | --- |
| HOST | 尚未指定與准入，NEEDS_USER_DECISION |
| STORAGE | 獨立核定host／storage，guest OS40GiB，data/scratch沿既有公式；80GiB只是底線提案 |
| RAM | 8GiB guest提案，host須另預留自身與Production負載，實際未配置 |
| PORT | Guest loopback127.0.0.1:13307，不連host3307 |
| NETWORK_ISOLATION | Guest無NIC、無Production mount／route |
| CREDENTIAL_MODEL | Guest獨立臨時身份，正式restore授權後配置，不沿用Production秘密 |
| INPUT_MEDIA | X:\approved-readonly-backup-media\<BACKUP_ID>，accepted SHA／snapshot，現無已准入媒體 |
| OUTPUT_DATADIR | D:\GI-Restore-Lab\<RUN_ID>\data，guest內新目錄 |
| CLEANUP | 保存durable receipt後僅核定guest per-run sandbox，當前不執行 |
| G8L97_RECEIPT | 沿用executeSpec及既有receipt契約；isolated DB adapter availability未驗證 |

RESTORE_ENVIRONMENT_PLAN = PLAN_READY / EXECUTION_BLOCKED
RESTORE_PLAN_ACCEPTED = NO
RESTORE_EXECUTION = NOT_RUN

詳細環境文件已補[FINAL_REVIEW](../../ops/server-reliability/isolated-restore-environment-plan.json)。缺少host、input backup、adapter驗收與DB一致性核定，不能宣稱restore plan已可實際執行。

## Shadow 與資源基線契約

SHADOW_ONLY固定：metrics collection ON、probe collection ON；notifications／auto recovery／Native restart／DB restart／gameplay mutation全部OFF。Alloy／Loki保留Phase2，不安裝。

PRE_INSTALL_RESOURCE_BASELINE提案：正式第一項安裝前10分鐘，逐項smoke後以相近工作量再量15分鐘，1秒取樣、10秒彙整。記錄CPU總核心正規化、每新服務private bytes、磁碟write bytes/sec與資料目錄成長、網路bytes/sec、Dashboard固定健康GET latency/error，以及Native PID＋creation time＋binary hash。

MAX_ACCEPTABLE_OVERHEAD待PC核定：四項總平均CPU不超過整機10%，private bytes合計不超過2GiB，穩態平均磁碟write不超過5MiB/s、network不超過1MiB/s；Dashboard p95增加不超過max(原baseline20%,50ms)，5xx／timeout不增加，Native身份完全不變。磁碟使用遵守前述預算，成長速度須能支持保留期。這些是驗收門檻提案，無實測PASS；任何超標停止下一項，按owner rollback本次新增工具。

## 個別回復與安裝順序

每項install receipt必須保存：exact admitted source／binary hash、service存在性與設定preimage、config hash與preimage、ACL SDDL preimage、port state、data/log路徑、owner／transaction identity、安裝後process identity。既有同名service不自動覆寫。

Rollback固定先驗證receipt與新增服務ownership，只停止本次服務，移除該新增SCM registration，回復本次變更的config／ACL；保留收集到的data/log/evidence。資料夾與其他服務保持原狀。Grafana單項失敗只回退Grafana，不要求整套移除。Wrapper hash未准入及服務未建立，因此rollback僅PLAN，實際演練NOT_RUN。

未來順序維持windows_exporter → blackbox → Prometheus → Grafana；每項service／metrics或probe／storage或auth smoke、resource compare、receipt與rollback readiness通過後，才能下一項。禁止接管login／char／map／MariaDB，禁止新增第二executor。

G8L-97既有Incident Bundle → OBSERVABILITY_INCIDENT_ADAPTER／INCIDENT_REPLAY_ADAPTER維持；未改既有adapter。未來Phase1 metrics只是帶時間與來源的evidence input，不將其轉為gameplay成功。G8L-96 PRE／POST_DEPLOY_OBSERVABILITY_SNAPSHOT繼續要求snapshot ID、hash、generation、receipt reference；未改KRM。實際Phase1輸入整合NOT_RUN。

## 最終狀態與證據

WORKLINE = G8L-31
CURRENT_PHASE = PHASE1_ARTIFACT_ADMISSION / INTEGRITY_GAP_RETURN_TO_PC
ARTIFACT_ADMISSION = PASS_FOUR_PRIMARY_TOOLS / WINSW_BLOCKED
SECURITY_ADMISSION = PARTIAL_NOT_ACCEPTED
SERVICE_PLAN = PROPOSED_WRAPPER_BLOCKED
ROLLBACK_PLAN = SPECIFIED_EXECUTION_NOT_RUN
RESOURCE_BASELINE_PLAN = SPECIFIED_NOT_MEASURED
PHASE1_INSTALL_READY = NO
INSTALL_AUTHORIZED = NO
PRODUCTION_TOUCHED = READ_ONLY_STATE_PORT_PROCESS_INVENTORY
FILES_DELETED = 0
FILES_MOVED = 0
SERVICES_INSTALLED = 0
NATIVE_RESTART = 0
DB_RESTART = 0
TESTS = four full official payload checks PASS; five isolated version commands exit0; archive path/link/size validation PASS; state and port closeout PASS. Service/security/backup/restore/live tests NOT_RUN.
READY / DONE = PARTIAL_ADMISSION_REVIEW_READY / NO

Evidence根：`C:/Users/Administrator/.codex/worktrees/g8l31-adoption-readiness/terminal-arpg/.local/observability/phase1-admission-20261001/`。`payload-verification.json`、`isolated-compatibility.json`、`authenticode.json`、`winsw-official-assets.json`、`environment.json`與`closeout.json`的SHA已列於artifact admission JSON，raw binary／license／source-page evidence保留本機且不進Git。

停止依據為使用者本輪continuation第5、29節的artifact integrity規則。回PC需先解決WinSW可核驗來源；後續續作仍須完成安全邊界、完整儲存及備份／restore條件，不能把四項artifact PASS投影成PHASE1_INSTALL_READY。

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 本輪為安裝前artifact來源與計畫准入，僅執行離線版本查詢；未偵錯或變更服務runtime/control-flow，未啟動常駐服務。
DEBUG_TOOL_CHECK = PASS sha256:fe5ff8cd0cf5fab6
