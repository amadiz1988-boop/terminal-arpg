# G8L-31 容量與備份准入準備

WORKLINE = G8L-31
CURRENT_PHASE = CAPACITY_AND_BACKUP_ADMISSION_PREP
PC_SOURCE_ACK = ACCEPTED (user instruction, source acceptance only)
ACCEPTED_SOURCE = f94c9bcda24f5f4e003388cf076cedfabefad26e
ADOPTION_CHECKPOINT = d22bd73860ad86cf0f5176d4d89e06b355199158
INSTALL_AUTHORIZED = NO_FOR_NOW
CAPACITY_AUDIT_READY = YES_FOR_REVIEW
BACKUP_DESTINATION_OPTIONS_READY = YES_FOR_DECISION; no suitable existing destination found
RESTORE_PLAN_READY = YES_FOR_REVIEW; NOT_ACCEPTED
ARTIFACT_ADMISSION_READY = METADATA_PREPARATION_READY; FULL_ADMISSION_BLOCKED
PHASE1_INSTALL_READY = NO

## 結論與最新讀值

CURRENT_C_FREE = 34,935,746,560 bytes / 32.536 GiB
CURRENT_C_FREE_PERCENT = 3.4138%
CURRENT_C_TOTAL = 1,023,369,277,440 bytes / 953.087 GiB
OBSERVED_TIME = 2026-10-01T00:20:22.4900730+00:00 (Taipei 2026-10-01 08:20:22)
TARGET_FREE = lower bound 126.909 GiB + 2D; D = actual logical dump size NOT_MEASURED
STORAGE_BUDGET = FAIL; planning allowances only, dump/growth/full-dump peak unmeasured
CAPACITY_GATE = FAIL
BACKUP_DESTINATIONS = C only; no separate local/external/network destination detected in inspected scopes
RECOMMENDED_DESTINATION = separately approved off-host encrypted storage; specifications below
BACKUP_DESTINATION_STATUS = NEEDS_USER_DECISION
ESTIMATED_DB_BACKUP_SIZE = NOT_MEASURED
ESTIMATED_FILE_BACKUP_SIZE = selected-path logical lower bound 66,104,660,130 bytes / 61.565 GiB; full scope/compression/dedup NOT_MEASURED
RETENTION_BUDGET = NOT_MEASURED (7 daily / 5 weekly / 12 monthly)
RESTORE_ENVIRONMENT_PLAN = PROPOSED_NOT_ACCEPTED; isolated-restore-environment-plan.json
RESTORE_EXECUTION = NOT_RUN
WINDOWS_EXPORTER_ADMISSION = METADATA_VERIFIED_PAYLOAD_PENDING
PROMETHEUS_ADMISSION = METADATA_VERIFIED_PAYLOAD_PENDING
GRAFANA_ADMISSION = METADATA_VERIFIED_PAYLOAD_PENDING
BLACKBOX_ADMISSION = METADATA_VERIFIED_PAYLOAD_PENDING
PORT_CHECK = NO_CONFLICT_AT_SNAPSHOT (9182,9090,3000,9115; all local addresses checked)
SECURITY_CHECK = DESIGN_PREPARED; service ACL/bind/auth validation NOT_RUN
ROLLBACK_PLAN = READY_FOR_REVIEW; execution NOT_RUN
CURRENT_DEPLOYMENT_LEASE = ACTIVE
PENDING = G95_V2_GLASS_20260930T184009_a461f447
DRIFT = OPEN
PRODUCTION_TOUCHED = READ_ONLY_INSPECTION_ONLY; MUTATION=NO
FILES_DELETED = 0
FILES_MOVED = 0
SERVICES_INSTALLED = 0
NATIVE_RESTART = 0
MARIADB_RESTART = 0
LEASE_ACQUIRED = NO
BACKUP_EXECUTED = NO
AUTO_RECOVERY = OFF
READY / DONE = AUDIT_AND_PLAN_REVIEW_READY / NO
PROJECT_CONTROL_FINAL_ACK_RECEIVED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; authority/runtime unchanged

租約 owner=01a0e7c1-6ec0-7820-91af-7c04e2bd4aa4。state/lease 前後 SHA256 均穩定，詳見 evidence。只讀取狀態，沒有請求或修改 lease。正式安裝前仍須重新確認 RELEASED、pending=null、drift=CLOSED。

## 容量歸因

CAPACITY_BREAKDOWN = 以下互斥分類及根目錄、CSV drilldown
TOP_SPACE_CONSUMERS = Codex artifacts171.440 GiB; Path of Exile兩套201.962 GiB; Production69.064 GiB; pagefile62.500 GiB

掃描結束 2026-10-01T00:12:22.126316+00:00，417.89 秒，6,162,370 個檔案、1,553,952 個目錄。可存取 namespace 遍歷完成；16 個 permission errors、329 個 reparse entries 跳過。讀取 metadata，未讀檔案內容。掃描期間仍有其他工作寫入，這是時間窗 inventory，無 atomic snapshot。

SIZE 是檔案邏輯長度，並非 NTFS 實體配置。hardlink identity 在此 Windows DirEntry metadata 未提供；compression、sparse、inaccessible entries 均未量測。因此 920.101 GiB 不可作為可回收空間。原始 capture 的 logical_unique_known_hardlinks 欄位只代表當時可辨識 identity 的扣除值，不能視為實體 unique bytes。工具已將此語意改為 logical_after_known_duplicate_links 並加入 unavailable counter；既有 capture 保留原樣。

分類是依路徑規則做的互斥 heuristic；Production、artifact、source、worktree 路徑內的 KRM、Git、private assets 先列入各專屬類別。category 合計等於 logical total。目錄 drilldown 是另一個重疊視角，不可與 category 或父子路徑相加。

| 互斥分類 | 邏輯 bytes | GiB | 檔案數 |
| --- | ---: | ---: | ---: |
| OTHER | 423,196,810,650 | 394.133 | 652,400 |
| KRM_DEPLOYMENT_EVIDENCE | 192,820,899,328 | 179.578 | 1,705,769 |
| WINDOWS_SYSTEM | 98,302,053,255 | 91.551 | 127,375 |
| CODEX_OR_LEGACY_WORKTREES | 75,145,178,600 | 69.984 | 1,318,902 |
| BUILD_DEPENDENCIES | 65,726,251,066 | 61.212 | 651,623 |
| ARTIFACTS | 54,371,719,315 | 50.638 | 226,326 |
| TEMP_OR_PACKAGE_CACHE | 28,328,364,341 | 26.383 | 652,686 |
| PRIVATE_ASSETS | 14,795,076,056 | 13.779 | 459,737 |
| SOURCE_REPOS_OTHER | 9,685,950,880 | 9.021 | 145,347 |
| LOGS | 7,838,145,806 | 7.300 | 19,686 |
| GIT_OBJECTS | 5,445,010,238 | 5.071 | 100,645 |
| PRODUCTION_OTHER | 5,205,404,330 | 4.848 | 58,922 |
| BROWSER_APP_CACHE | 3,287,175,626 | 3.061 | 37,929 |
| CRASH_EVIDENCE | 2,884,492,878 | 2.686 | 270 |
| MARIADB | 918,449,171 | 0.855 | 4,753 |

| C 根目錄 | GiB | 檔案數 |
| --- | ---: | ---: |
| `C:\Users` | 538.228 | 5,700,412 |
| `C:\Program Files (x86)` | 226.358 | 83,043 |
| `C:\Program Files` | 38.369 | 103,125 |
| `C:\Windows` | 24.011 | 117,585 |
| `C:\ProgramData` | 9.166 | 11,920 |
| `C:\i4Tools9` | 6.614 | 18 |
| `C:\Vibe Coding` | 4.926 | 95,200 |
| `C:\SODASA0627` | 4.132 | 3,851 |
| `C:\e280b85646cfc56b560bfb15ae17dd88` | 2.684 | 2,663 |

根目錄表只列前九個子目錄；根層檔案另計。原始 root_directories 曾把 C 根本身列入，這份衍生表排除該列，工具已修正。pagefile.sys 為62.5 GiB，Windows 管理用途，保留。

[逐路徑容量摘要 CSV](g8l31-capacity-attribution.csv) 有 61 列，包含 PATH、SIZE、FILE_COUNT、LAST_MODIFIED_RANGE、OWNER_CATEGORY、CAN_DELETE、CAN_MOVE、MUST_KEEP、UNKNOWN。全部 CAN_DELETE/CAN_MOVE=NO_AUTHORIZATION。mtime 只反映檔案修改時間，不能證明無 owner、可重建或可刪。

關鍵父子路徑：

- C:\Users\Administrator\.codex\artifacts：171.440 GiB，577,997 files。其中 ci824-g8l86 80.259 GiB、ci824-g8l92 50.365 GiB。內含 transaction/predecessor evidence，整體保留待 owner 分類。
- C:\Users\Administrator\ghost-island-production\ro-stack：69.064 GiB，564,092 files。KRM transactions 55.952 GiB；CI824_KRM_SERVICE_SUCCESSOR_20260930_16 23.421 GiB。Equal size 不證明內容相同或具刪除 authority。
- C:\Users\Administrator\.codex\worktrees：40.445 GiB，594,995 files。Git 登記111個 worktree entries，各自活躍性未核定，全數保留。
- C:\Users\Administrator\AppData\Local\Temp：49.559 GiB，2,159,375 files；內含 BatonDurability 8.024 GiB。Temp 名稱不構成刪除依據。
- canonical Native C:\Users\Administrator\source\ghost-island-rathena：2,114,880,226 bytes、6,760 files。舊 Native 樹5.423 GiB仍待 owner 判定，不能當垃圾。
- Production crash-capture：2,573,192,831 bytes、195 files，全部保留；舊 crash 檔大小不證明未來最大 dump。

## 僅提案的清理與搬移分類

SAFE_DELETE_CANDIDATES = NO_UNCONDITIONALLY_APPROVED_ITEMS
SAFE_MOVE_CANDIDATES = user game installations201.962 GiB, conditional only
MUST_KEEP = KRM/transaction/deployment evidence, Production, Native binaries, private assets, MariaDB, worktrees, Git refs/objects, crashes, secrets, Baton durability artifacts

| 分類 | 對象 | 可評估容量 | 准入前置 |
| --- | --- | ---: | --- |
| SAFE_TO_DELETE_CANDIDATE | 已辨識 browser/app cache 類別 | 3.061 GiB邏輯總量，上限參考 | 逐路徑證明 cache-only、排除 profile/token/serviceworker資料、確認 process/owner，再另核准；目前零項無條件可刪 |
| SAFE_TO_ARCHIVE_CANDIDATE | Documents\Windows.iso 使用者媒體 | 5.299 GiB | 使用者確認來源、保留需求、異地副本hash/readback及目的端；不含 Baton ISO |
| SAFE_TO_MOVE_CANDIDATE | Grinding Gear Games\Path of Exile2 與 Path of Exile | 149.135 + 52.827 GiB | 使用者同意及可容納的獨立目的端；採廠商支援搬移/重裝流程；驗證完成前保留原資料 |
| NEEDS_PC_DECISION | build outputs、其餘temp、rolled logs與非保留artifacts | NOT_ESTIMATED_RECLAIMABLE | ownership、活躍PID、可重建性、evidence去重及retention未定；全數保留 |
| MUST_KEEP | KRM及所有上述protected scope、Windows/pagefile、現有Baton VM與ISO | 不列可回收 | 本輪無retirement、delete、move授權 |

優先決策是擴充獨立儲存，或核准搬移使用者遊戲安裝。兩套遊戲的201.962 GiB僅為當前邏輯量，不能直接承諾釋放相同實體容量。沒有自動清理、移檔、調整pagefile、prune或刪除測試fixtures。

## Phase1 容量預算

本表是准入規劃 allowance，尚未完成 resident workload sizing。GiB=2^30 bytes。10%底線=102,336,927,744 bytes=95.309 GiB；距離這條底線尚缺 62.772 GiB。最新實測低於10%，可直接判定 FAIL。

| 項目 | 提案 GiB | 證據／限制 |
| --- | ---: | --- |
| PROMETHEUS_TSDB_CAP | 2.0 | 未啟用；後續設定retention.size上限，仍須量測series/sample rate |
| PROMETHEUS_WAL_HEAD | 2.0 | 額外預留；WAL/head不以TSDB retention.size作硬保證 |
| GRAFANA_DB_LOG | 1.0 | proposed data/log cap，rotation尚未安裝驗證 |
| WINDOWS_EXPORTER | 0.1 | proposed data/operational allowance |
| BLACKBOX | 0.1 | proposed data/operational allowance |
| WIN_SW_LOGS | 0.4 | proposed bounded logs |
| INCIDENT_BUNDLE_RESERVE | 2.0 | proposed bounded collection；不得剪除既有事故證據 |
| PROMETHEUS_COMPACTION_SCRATCH | 1.0 | 額外空間提案，實際峰值未量測 |
| ARTIFACT_UNPACK_STAGING | 2.0 | 壓縮檔與解壓共存，實際展開量未量測 |
| CRASH_DUMP_RESERVE | 20.0 | 暫列兩份各10 GiB；最大預期full dump NOT_MEASURED，不能據此通過 |
| DB_DUMP_STAGING | 2D | 前一份與新dump同時存在；D NOT_MEASURED |
| RESTIC_CACHE | 1.0 | proposed cap；實際cache/stream行為待准入驗證 |
| GENERAL_HEADROOM | 至少95.309 | max(10% volume, measured growth horizon)；Production growth NOT_MEASURED |

REQUIRED_OBSERVABILITY = 10.6 GiB proposed (含artifact與compaction)
REQUIRED_BACKUP_STAGING = 2D + 1 GiB restic cache; D NOT_MEASURED
REQUIRED_CRASH_RESERVE = 20 GiB provisional; two-largest-expected NOT_PROVEN
REQUIRED_HEADROOM = >= 95.309 GiB; growth measurement pending
CURRENT_FREE = 32.536 GiB

各reserve採互不共用的保守加總，TARGET_FREE下限=126.909 GiB+2D，需新增至少94.372 GiB+2D free，並補足超出暫列值的dump/WAL/growth峰值。這個下限不等於容量PASS。File backup提案以restic串流至off-host，不在C建立完整61GiB級file mirror。

mysqld private pages為4,821,204,992 bytes，map為496,775,168 bytes。ProcDump full dump含private、mapped、image與metadata，故private pages不能證明最大dump；virtual address reservation也不等於dump大小。此輪不生成dump。[ProcDump官方文件](https://learn.microsoft.com/en-us/sysinternals/downloads/procdump)；[Prometheus本機儲存規則](https://prometheus.io/docs/prometheus/latest/storage/)。

## 現有備份目的端盤點

2026-10-01T00:07:39Z 唯讀Get-Disk/Get-Volume/CIM、Get-SmbMapping/Get-SmbConnection、HKCU Network remembered mappings與FileSystem PSDrive。僅見一顆NVMe Disk0；Temp PSDrive也映射至C，不是另一個磁碟。RESTIC_REPOSITORY/RESTIC_PASSWORD_FILE/GI_RESTIC_EXE 在Process/User/Machine的存在性檢查均為false，未讀取憑證值。其他未指定軟體私有設定與未連線儲存帳號：UNKNOWN。

| DESTINATION | TYPE | TOTAL / FREE | AVAILABLE | FAILURE_DOMAIN_SEPARATE_FROM_C | ENCRYPTION_AVAILABLE | WRITE_TEST / RESTORE_TEST | SECURITY_BOUNDARY | SUITABLE |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C: | Disk0 NTFS system | 953.087 / 32.536 GiB最新值 | YES | NO | volume state NOT_VERIFIED | NOT_RUN / NOT_RUN | 現有Production同機 | NO |
| Disk0 EFI volume | FAT32系統分割 | 100,663,296 / 67,873,792 bytes | NO_BACKUP_PATH | NO | NOT_VERIFIED | NOT_RUN / NOT_RUN | protected system | NO |
| Disk0 Recovery volume | NTFS系統分割 | 716,173,312 / 89,497,600 bytes | NO_BACKUP_PATH | NO | NOT_VERIFIED | NOT_RUN / NOT_RUN | protected system | NO |
| 其他local/external disk | none detected | N/A | NO | N/A | N/A | NOT_RUN / NOT_RUN | 未新增 | NO_CANDIDATE |
| 已掛載／連線／記住的SMB | empty in queried scopes | N/A | NO | UNKNOWN | UNKNOWN | NOT_RUN / NOT_RUN | 未新增share/credentials | NO_CANDIDATE |

需要使用者核准的規格：C以外、獨立實體故障域的現有或另備儲存；restic encrypted repository；專用最小權限identity；write/readback可驗證；key於另一個受控故障域保存；避免同一誤刪權限同時毀掉Production與backup；retention容量需等daily change/dedupe/完整scope量測後核定。目的端連線、分享、cloud account、credential、firewall、outbound設定本輪均未建立。

## 備份尺寸與一致性

MariaDB12.3.3、port3307；exact Production conf DB-name fields確認 ragnarok及ragnarok_log。information_schema近似DATA_LENGTH+INDEX_LENGTH合計446,878,841 bytes，其中 ragnarok102tables、ragnarok_log10tables。這個metadata值不等於SQL序列化dump大小，也不能作壓縮／dedupe估計。

| 已盤點目標 | 邏輯 bytes | GiB | files |
| --- | ---: | ---: | ---: |
| MariaDB_datadir | 911,518,957 | 0.8489 | 4,276 |
| Web_dashboard | 81,213,998 | 0.0756 | 264 |
| Native_config | 789,328 | 0.0007 | 99 |
| KRM_receipts_and_bundles | 60,077,470,646 | 55.9515 | 262,878 |
| Web_deploy_receipts | 5,927,642,825 | 5.5205 | 231,288 |
| Native_binaries | 7,959,552 | 0.0074 | 3 |
| critical_state | 19,099 | 0.0000 | 5 |
| private_asset_manifests | 9,564,682 | 0.0089 | 9 |

上述file lower bound排除datadir；datadir911,518,957 bytes只作對照，不採raw live datadir copy。範圍尚未涵蓋所有Web入口、所有private asset內容與完整災難重建清單，因此ESTIMATED_FULL_BACKUP_SIZE=NOT_MEASURED。Manifest不能取代實際私有素材。critical state只讀metadata，secrets內容未揭露；未來備份需加密和key custody admission。

ESTIMATED_FULL_BACKUP_SIZE = NOT_MEASURED
ESTIMATED_DAILY_CHANGE = NOT_MEASURED
ESTIMATED_7D = NOT_MEASURED
ESTIMATED_5W = NOT_MEASURED
ESTIMATED_12M = NOT_MEASURED

7+5+12是retention bucket數，不保證24份互異完整副本，restic snapshot會共享chunks。選定完整scope、實測D與daily change後，才計算實際留存。零dedupe規劃情境可列1.3×24×(完整file bytes+D)，只供情境上限討論，不能宣稱已測容量需求；當資料增長或scope擴張時仍須重估。

ragnarok含45 InnoDB、57 MyISAM。只用single-transaction不能證明全部MyISAM資料的一致性。需PC另核准一致性capture窗口／鎖定／其他MariaDB支援方案，先評估Production影響。此輪只查metadata，沒有鎖表、dump或backup。[MariaDB dump官方契約](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump)。

## 隔離還原 exact plan

[機器可讀計畫](../../ops/server-reliability/isolated-restore-environment-plan.json)：

- 位置：另核准host/storage上的offline VM GI-Restore-Lab01；actual host=NEEDS_USER_DECISION，不重用現有Baton VM。
- 資源：2vCPU、8GiB RAM提案；data/scratch=max(40GiB,1.3×(expanded dump+restored datadir+largest-table temp/index+4GiB evidence))，另40GiB OS；80GiB只是提案底線。
- DB only：MariaDB12.3.3、guest127.0.0.1:13307、event_scheduler OFF、binary logging OFF；無NIC、不掛Production路徑、不用Production密碼、不啟遊戲runtime。
- 輸入：guest X:\approved-readonly-backup-media\<BACKUP_ID>；新datadir D:\GI-Restore-Lab\<RUN_ID>\data。D/X是guest提案，沒有冒充目前host可用volume。
- 載入：驗證backup/artifact/environment SHA與fences後，以既有MariaDB client的stdin匯入，explicit guest config/port；不在host3307操作。
- integrity：mariadb-check --check，無repair/optimize。schema：backup-time表／engine／SHOW CREATE digest、routine/event/trigger、migration version比對。
- known queries：login/char/inventory/PA command/live-state/event表的backup-time count與排序digest；先核對實際schema allowlist，不把事後Production結果當baseline。
- G8L-97：沿既有executeSpec與verified receipt，附vmId/datadir/port/processIdentity、backup/schema/querydigest、timing及cleanup receipt。隔離DB adapter未准入，執行BLOCKED；無第二executor。
- cleanup：未來僅停止captured PID+creationtime對應guestDB；保留失敗evidence與backup；durable receipt及owner cleanup核准後才刪該run guest sandbox。此次沒有cleanup。

RPO24h/RTO4h為accepted operational targets，尚無successful restore，ACHIEVED=NOT_VERIFIED。

## Artifact、security與rollback准入

[四項artifact metadata](../../ops/server-reliability/phase1-artifact-admission.json)保留官方來源、完整檔名、expected SHA256、license、Windows compatibility、port、service identity、data directory、ACL與rollback。四個官方metadata有校對；payload、signature、runtime compatibility全部NOT_RUN。Grafana明確選OSS13.2.2的Windows tar.gz，避免default Enterprise分流。

windows_exporter採standalone EXE；固定版本README描述self-signed，未匯入trust root。MSI預設firewall side effect不進本計畫。WinSW2.12.0 release API asset digest=null且release assets未列checksum，EXPECTED_SHA256=UNKNOWN；需後續PC核定pin/integrity admission。此輪無大型binary下載。

四服務皆提案綁127.0.0.1，ports9182/9090/3000/9115；每服務專用NT SERVICE identity；SYSTEM/Administrators full，service僅data modify與binary/config read-execute，一般Player/Support無權。尚未建立身份、目錄ACL、firewall或服務。Grafana anonymous OFF，既有Cloudflare Access Admin邊界沿用，routing/auth/ACL實測NOT_RUN。

Rollback文件只涵蓋新增observability service/config/artifact manifest；先保存原service/firewall/ACL inventory，逐一停止／取消新增service、保留data與receipt。正式移除前依approved manifest驗證exclusive ownership。不得碰login/char/map/MariaDB。ROLLBACK_PLAN_READY只代表可審，無演練PASS。

未來shadow COLLECT_ONLY：先驗metrics/probe正確性、resource overhead與incident trigger inputs；notifications、auto recovery、gameplay mutation、Native/DB restart維持OFF。Alloy/Loki仍需log rate量測及storage admission，未開始Phase2。

## 安裝 gate

| Gate | 此次結果 |
| --- | --- |
| C_FREE>=10% | FAIL |
| STORAGE_BUDGET | FAIL：dump/growth/WAL峰值與足額空間未證明 |
| BACKUP_DESTINATION ACCEPTED | NO：NEEDS_USER_DECISION |
| RESTORE_ENVIRONMENT_PLAN ACCEPTED | NO：只完成plan |
| CURRENT_DEPLOYMENT_LEASE RELEASED | FAIL：ACTIVE |
| pending=null | FAIL：G95 transaction存在 |
| drift=CLOSED | FAIL：OPEN |
| ARTIFACT_ADMISSION PASS | NO：payload/signature/wrapper integrity未完成 |
| PORT_CONFLICT NONE | YES_AT_SNAPSHOT |
| SECURITY PASS | NOT_VALIDATED |
| ROLLBACK_PLAN PASS | REVIEW_PENDING |
| INSTALL_AUTHORIZED | NO_FOR_NOW |

FIRST_BROKEN_TRANSITION = Phase1 installation admission: capacity floor fails; independent destination/restore/artifact/security/deployment gates unresolved
ROOT_CAUSE = C volume free below10%; ownership-protected evidence remains; no suitable off-host destination in inspected scopes
MINIMAL_FIX = completed read-only attribution and admission plans; no cleanup or installation authorized
TESTS = capacity audit7/7 PASS; dry-run NOT_RUN; metadata JSON parse and required SHA256/port validation PASS
LIVE_ACCEPTANCE = READ_ONLY_AUDIT_ONLY; metrics services, Browser, backup, restore NOT_RUN
GIT_CHECKPOINT = exact report/source commit recorded by Git and Linear milestone; original accepted ref unchanged

## Evidence與工具

本機evidence根：C:/Users/Administrator/.codex/worktrees/g8l31-adoption-readiness/terminal-arpg/.local/observability。Runtime JSON留本機、不入Git；文件/CSV保存bounded摘要。SHA256是檔案完整性指紋，無法取代來源authority。

| Evidence | SHA256 |
| --- | --- |
| g8l31-capacity-20261001.json | ff83083aec1a796e83944bed37da5b4ed07e25c95e5ea26449b10694fda03bca |
| g8l31-capacity-host.json | 8408208fa46694fc0d2884b85871985e14604d42ad1f23ff04f5b7127f6281d8 |
| g8l31-capacity-db.json | 735f98110df010abc2615d5de5c5667e46bcbe2b2e90688b341e2da201699335 |
| g8l31-selected-backup-sizes.json | 10c4bf5d08499fc05af4cfaba6c7656972003d458a3f207dd07eee6d54fd7203 |
| g8l31-capacity-final-refresh.json | 059936081005af4ebafd01637988c6cb5c40dc577cade09b7382708de43c02a5 |
| g8l31-artifact-metadata.json | b13389228e18ff831f18e925a77e6c818f42a85726148c26753ccc9c9768e020 |
| g8l31-checksum-metadata.json | ef4a27b20d7f31a3250ddf9380d6de8a20f88957dfc2f3667655de37a366ac30 |

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_GAP_ID = GAP-G8L31-CAPACITY-ATTRIBUTION
DEBUG_TOOL_IDS = observability-capacity-audit
DEBUG_TOOL_COMMAND = python ops/server-reliability/capacity-audit.py --scan --root C:\ --name g8l31-capacity-20261001 --seconds 900; python -B ops/server-reliability/test-capacity-audit.py
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/observability/g8l31-capacity-20261001.json; .local/observability/g8l31-capacity-final-refresh.json;7 fixture checks passed. PASS means audit capture, not capacity admission.

DEBUG_TOOL_CHECK = PASS sha256:15942c047e6d1fed
