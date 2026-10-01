# G8L-31 WinSW 可驗證來源與剩餘准入

日期：2026-10-01。CHECKPOINT_BASE：`e50cec327949c36e1bfc74e0daf85d75204be126`。本輪為原視窗續作，安裝授權仍為 NO。

## 結論

WinSW 2.11.0 官方 NuGet repository signature、時間戳信任鏈與套件完整性驗證 PASS。套件內 NET461 執行檔通過 13 項實際元件測試，CLI version/status 成功。版本差異未顯示本案必須使用 2.12.0 的功能，可提交降版提案。SCM、虛擬服務帳號、正常關閉與重啟等服務層驗收未執行，完整 compatibility 尚未 PASS。

四項原有 artifact PASS 保留。安全設計、備份鎖定測試規格與 restore 環境規格已收斂；blackbox 固定目標入口、Grafana 本機 origin 隔離、帳號權限、目的端與 host 尚待准入。因此 `PHASE1_INSTALL_READY = NO`。

## 官方來源與信任鏈

官方 [WinSW README](https://raw.githubusercontent.com/winsw/winsw/v2.12.0/README.md) 連向 NuGet。核對 [WinSW 2.11.0 package page](https://www.nuget.org/packages/WinSW/2.11.0) 與套件 nuspec，官方 gallery owner 與 repository signature owner 都為 `oleg-nenashev`；nuspec 歷史 owners 為 Oleg Nenashev、Kohsuke Kawaguchi，兩種欄位分開保存。

| 項目 | 實際證據 |
| --- | --- |
| PACKAGE_SOURCE / ID / VERSION | NuGet.org / WinSW / 2.11.0 |
| PACKAGE_URL | `https://api.nuget.org/v3-flatcontainer/winsw/2.11.0/winsw.2.11.0.nupkg` |
| PACKAGE_SIZE | 910,443 bytes |
| NUPKG_SHA256 | `b73c6c10ee634a782cb74024a4d802a6214647e44c432a2cc34b360c64f84766` |
| EXECUTABLE_PATH in package | `lib/net461-full/WinSW.NET461.exe` |
| EXECUTABLE_SHA256 | `31dca0d9bd3c5ab7e119172bdb927b90c9da935d0f4963335eaf60e7d8f7aabf` |
| EXECUTABLE_SIZE / VERSION | 655,872 bytes / CLI `WinSW 2.11.0.0` |
| LICENSE | MIT，signed nupkg 內 nuspec license expression；另保存 exact tag LICENSE.txt |
| HOST FRAMEWORK | 登錄唯讀值 .NET Framework 4.8.09032 / Release 533320；CLI 實際成功 |
| AUTHOR_SIGNATURE | ABSENT，套件主簽章為 Repository；未宣稱作者直接簽章 |
| REPOSITORY_SIGNATURE | PASS，NuGet.org，service index `https://api.nuget.org/v3/index.json` |
| CERTIFICATE SHA256 | `0e5f38f57dc1bcc806d8494f4f90fbcedd988b46760709cbeec6f4219aa6157d` |
| CERTIFICATE chain | NuGet.org Repository by Microsoft → DigiCert SHA2 Assured ID Code Signing CA → DigiCert Assured ID Root CA |
| TIMESTAMP | 工具本機時間 `03/18/2021 01:30:13`；Symantec SHA256 TimeStamping Signer G3 → Symantec SHA256 TimeStamping CA → VeriSign Universal Root Certification Authority |
| TIMESTAMP signer SHA256 | `c474ce76007d02394e0da5e4de7c14c680f9e282013cfef653ef5db71fdf61f8` |

依 [Microsoft NuGet 工具說明](https://learn.microsoft.com/en-us/nuget/install-nuget-client-tools) 下載獨立 nuget.exe 至隔離目錄，未安裝 SDK、改 PATH 或專案 dependencies。工具版本 7.9.0.83，Microsoft Corporation Authenticode `Valid`，SHA256 `992d70cac5b06c38efec91806caba64cdcc07e6d963a0959dbbbaf264d33b800`。

實際執行官方 [verify -All](https://learn.microsoft.com/en-us/nuget/reference/cli-reference/cli-ref-verify)，使用本輪空 packageSources NuGet.Config，exit 0 且 `Successfully verified package`。未停用撤銷檢查、未匯入自製 trust root、未忽略 certificate failure。套件簽章憑證本身有效期至 2021-04-14，歷史時間戳驗證通過，完整 log 保留兩條 certificate chain。

PACKAGE_CONTENT_HASH = `PVUALXpWjtcS1S8C5MuBvq1MDe+05eqQnW9ZDJqgOEbkhCDI4QwoenoIv7TnrBm5MGfAkrHAZ4g4LkU9TgGsnw==`，此為 NuGet 輸出的 content hash，與整份 nupkg SHA256 分列。只有官方驗證成功後才解開套件；驗證 package entry 解析路徑落在指定 sandbox，再建立 package → entry bytes → executable SHA 的關係。

WinSW 2.12.0 GitHub binary 維持 NOT_ADMITTED。舊本機 SHA 僅為 byte identity，不改成 vendor trust root。SOURCE_BUILD_2_12 = NOT_REQUIRED_BY_CURRENT_CONTRACT / NOT_RUN。

## 2.11 → 2.12 差異與必要語意

已保存官方 [exact compare](https://github.com/winsw/winsw/compare/v2.11.0...v2.12.0) API 全文。base `e380e6c64e961c77e679f16bb315aa9f88fe289a`，head `eef5bade59fca0254e387ac73ed7625ba6aa7147`，3 commits、11 changed files。

| Commit | 差異 | 本案適用判定 |
| --- | --- | --- |
| 20846238 | .NET 5 → .NET 6，移除 self-extraction 封裝 | 本案取 NET461 package entry，沒有使用 self-contained Core binary |
| 9bfc0348 | startup download ignore-error handling | 本案禁止 download、extensions、copies、動態更新，沒有該路徑 |
| eef5bade | build pipeline 修正 | 無新增本案 wrapper contract |

[2.12 release notes](https://github.com/winsw/winsw/releases/tag/v2.12.0) 與 compare 相符。判定限本案列出的功能及本輪來源差異，不構成全面漏洞掃描或長期支援承諾。

REQUIRED_2_12_FEATURE = NO
WINSW_2_11_DOWNGRADE_PROPOSAL = READY_FOR_PC_REVIEW
WINSW_DECISION = PROPOSE_2_11
VERSION_ADOPTED = NO

已比對 [2.11 XML contract](https://raw.githubusercontent.com/winsw/winsw/v2.11.0/doc/xmlConfigFile.md)、Program.cs、WrapperService.cs、ProcessHelper.cs 的 exact tag source；支持 install/uninstall/start/stop、XML、workingdirectory、arguments、env、logpath、rotation、failure actions、serviceaccount、delayedAutoStart、stoptimeout。Source 支持與服務層實測分開列示：

| 必要檢查 | 本輪結果與層級 |
| --- | --- |
| config parse / wrong config | verified assembly parser PASS；malformed XML 確實拒絕 |
| wrong executable | actual ProcessHelper 對不存在檔案拋錯 PASS |
| workingdir / arguments / env | WinSW 實際啟動隔離 dummy，子程序讀回 PASS |
| stdout / stderr / log path | WinSW actual log handler，指定隔離目錄兩種輸出 PASS |
| rotation | 實際解析 sizeThreshold=1024 / keepFiles=3 PASS；rollover NOT_RUN |
| restart policy | restart 10s、最後 none 的實際解析 PASS；SCM recovery NOT_RUN |
| stop timeout | 實際解析 2s PASS |
| stop semantics | WinSW actual leaf stop 終止本輪無主控台 dummy PASS；Ctrl+C graceful、完整服務停止 NOT_RUN |
| service identity | actual parser 接受 NT SERVICE\G8L31CandidateDummy、null password、allowservicelogon=false；實際服務 token NOT_RUN |
| child failure | child exit 23 可讀回 PASS；wrapper exit propagation / SCM recovery NOT_RUN |
| install / uninstall / start / stop | source contract present；SCM_TEST=NOT_AUTHORIZED |
| delayed start | source 支持 Automatic + delayedAutoStart，本輪 Manual proposal 不需要；SCM NOT_RUN |
| duplicate / existing overwrite | source Program.cs install 先 ServiceExists 並拋 ERROR_SERVICE_EXISTS，再 CreateService；僅 SOURCE_VERIFIED，SCM rejection NOT_RUN |
| rollback completeness | 下列欄位已列全；正式 install preimages、rollback 演練 NOT_RUN |
| CLI | version 正確、dummy status=NonExistent；兩次 exit0 |

測試起點為 exact verified package，層級 VERIFIED_BINARY_COMPONENT，不重驗四項已接受 artifact。TEST_ACCELERATION=NONE，無等待型 gameplay。13 個 assertion PASS，未呼叫 WrapperService.test，因來源顯示該路徑寫 Windows EventLog。工具預設 dry-run，`-Execute` 才建立本機 fixture；無服務註冊、listener、系統事件來源、帳號、全機子程序清理。

服務 wrapper 只允許 GhostIslandObservabilityBlackbox、GhostIslandObservabilityPrometheus、GhostIslandObservabilityGrafana。windows_exporter 使用 native service。login/char/map/MariaDB 不進 wrapper 管理。

## 安全准入設計

候選設定集中於 `ops/server-reliability/config/phase1-proposed/`，全部 PROPOSED_ONLY。舊 `config/windows-exporter/flags.txt` 的 defaults/textfile 與舊 Prometheus 未核定 health target 均不可用於本輪 install。未修改歷史 baseline 文件來抹除原證據。

### HTTP 與 blackbox 固定目標

[Prometheus 官方 security model](https://prometheus.io/docs/operating/security/) 明列 blackbox 呼叫者能提供任意 target。固定 scrape config、file ACL、127.0.0.1 各自不能證明 HTTP caller 已授權。

候選採成熟 reverse-proxy 的固定 route → 固定 upstream URI 模式，參考 [Caddy reverse_proxy rewrite](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) 與 [request matchers](https://caddyserver.com/docs/caddyfile/matchers)。只研究 pattern，未選定／下載／安裝第五個服務。新增 proxy artifact、owner、service name、port、resource budget 均須 PC 核定，本輪沒有自行授權。

| 只准 GET 的路徑 | 由 gateway 完整覆寫的 backend URI |
| --- | --- |
| /canonical/login | /probe?module=canonical_tcp&target=127.0.0.1%3A6901 |
| /canonical/char | /probe?module=canonical_tcp&target=127.0.0.1%3A6122 |
| /canonical/map | /probe?module=canonical_tcp&target=127.0.0.1%3A5122 |
| /canonical/admin-health | /probe?module=admin_boundary_health&target=http%3A%2F%2F127.0.0.1%3A8788%2Fapi%2Fadmin%2Fserver%2Fstatus |

最後一項沿 frozen Admin boundary，未帶憑證的 403 才是該機器健康合約，不讀 Admin data。本輪只驗 config，未執行 probe。

Gateway 提案：loopback 9116、只接納 Prometheus client certificate、拒絕全部 inbound query/body/其他 path/method，覆寫 target/module/Host，不傳入使用者 URL/header/cookie，不 follow redirects，無動態 DNS target。Backend 9115 以 exporter-toolkit mTLS 只信任 gateway 專用 CA/client certificate，私鑰只讓 gateway SID 讀；Prometheus 不持有 backend key。缺 gateway 或證書即不啟動 blackbox。不能讓一般 local caller 直達無認證 backend。

[Exporter toolkit web config](https://raw.githubusercontent.com/prometheus/exporter-toolkit/master/docs/web-configuration.md) 提供 TLS client certificate 驗證；本輪為候選方案，尚未生成 Production PKI。Windows exporter 及 Prometheus 各使用不同 scope 的 mTLS client CA，憑證 SAN 包含 127.0.0.1，禁止 insecure_skip_verify。沒有把 TLS 認證當成 blackbox target allowlist，固定 URI enforcement 由 gateway 單獨承擔。

未來負向矩陣：未帶憑證、錯憑證、Player/Support、本機普通使用者、直打 backend、任意 target、重複／編碼 query、外網／metadata IP、redirect、IPv6、Host spoof、POST、雙斜線與未知 path 都需拒絕；四條固定 route 通過，且讀回 backend 只收到核定 URI。這些 HTTP runtime tests 本輪 NOT_RUN，`BLACKBOX_SECURITY = DESIGN_READY / ADMISSION_BLOCKED`。

### Windows exporter

候選 collectors exactly cpu,memory,logical_disk,net,process,service。禁 defaults/textfile，明列 `--no-collector.process.cmdline`。[Exact process flags](https://raw.githubusercontent.com/prometheus-community/windows_exporter/v0.31.8/docs/collector.process.md) 要求處理 `#N` suffix；使用 anchored 四種 executable allowlist，不放泛用 node。Service allowlist 為 MariaDB 與四個 observability service exact names；[service include flag](https://raw.githubusercontent.com/prometheus-community/windows_exporter/v0.31.8/docs/collector.service.md) 與本機 --help 核對。

CARDINALITY = NOT_MEASURED。提案：先在核定虛擬身份測 5 次 scrape，記錄總 series、各 collector、process/service 實體數、cmdline label 數=0；windows job sample_limit=10000、label_limit=20、body_size_limit=5MB，超限失敗不能當正常資料。10,000 是保護上限提案，非實測值。PID churn 與機器 CPU/NIC/disk 數影響實際數量。Metrics listener 未啟動；runtime 驗收待准入。

### Prometheus

候選 loopback9090、固定 scrape、no remote_write / remote_read / arbitrary SD / rule execution / alertmanager；admin API、lifecycle、remote-write receiver flags 明確關閉。5 jobs 為 windows + 4 個固定 gateway path。`promtool check config --syntax-only` PASS， referenced PKI 檔案尚未建立，因此 FULL_CONFIG_VALIDATION=NOT_RUN。mTLS 保護 endpoint，Grafana 只有 Prometheus query 專用 client key。

data path 按服務分隔，TSDB 7d/2GB、WAL/head2GiB、compaction1GiB。2GB retention 不等於整個目錄硬上限，沿用 [Prometheus storage](https://prometheus.io/docs/prometheus/latest/storage/) 的 WAL/compaction 分項預算。資料寫入、有效 ACL、磁碟上限與查詢授權仍待實測。各候選 config SHA 在 `phase1-artifact-admission.json` 的 remainingAdmission 欄位保存。

### Grafana Admin integration

exact 13.2.2 defaults.ini 靜態核對候選鍵皆存在。loopback3000、anonymous=false、signup=false、basic/login form=false、初始 admin creation=false、alert enabled/execute=false、plugin preinstall/auto-update/admin=false、analytics/update checks=false。候選目前 auth.proxy=false，維持封閉且無可用登入，沒有宣稱 Admin 已可存取。

[Grafana auth proxy](https://grafana.com/docs/grafana/latest/setup-grafana/configure-access/configure-authentication/auth-proxy/) 提供受信任代理登入。候選授權鏈為既有 Cloudflare owner allowlist → 已接受的 Admin-only proxy → 固定 Grafana Viewer projection。角色不依 client header/email決定；代理剝除外來 identity headers 後才注入固定 projection，不新增 application password/JWT/Gmail mapping，也不改 frozen Dashboard Admin authority。

必須先證明 origin 只接受該代理。Grafana IP whitelist=127.0.0.1 無法分辨同機普通使用者；本輪未取得可用的本機 origin OS/transport enforcement，禁止直接打開 auth.proxy。需 PC 核定成熟隔離／代理接入方式及 scope，再測 Admin success、Player/Support/local spoof denial 與真實 Browser。GRAFANA_SECURITY=BLOCKED_BY_TRUSTED_ORIGIN_ADMISSION，ADMIN_IDENTITY_DEEP_DIVE=NOT_REOPENED。

## 服務身分、ACL 與 rollback

每個服務使用 `NT SERVICE\<ServiceName>`，禁止 fallback LocalSystem。帳號是能力設計，未建立、未驗 token。[Microsoft service account 說明](https://learn.microsoft.com/en-us/windows-server/identity/ad-ds/manage/understand-service-accounts) 不表示所有 collector 自動取得所需權限。

R(S)=`C:\ProgramData\GhostIsland\reliability\phase1\<ServiceName>`。下表全部為 required rights，不宣稱已套用。

| ServiceName | READ_EXECUTE_PATHS | WRITE_PATHS | NETWORK_RIGHTS | SCM_RIGHTS |
| --- | --- | --- | --- | --- |
| GhostIslandObservabilityWindowsExporter | R/app；自身server key唯讀；必要OS perf APIs | R/logs；有需要才開R/data | listen9182 loopback+mTLS；不需外連 | connect/enumerate + query allowlisted services，無 start/stop/config/create |
| GhostIslandObservabilityBlackbox | R/app；gateway-only server PKI唯讀 | R/logs | listen9115 mTLS gateway only；connect固定6901/6122/5122/8788 | 不需管理其他服務 |
| GhostIslandObservabilityPrometheus | R/app、自己的scrape client keys | R/data、R/logs | listen9090 mTLS Grafana；connect9182/核定gateway9116 | 不需管理其他服務 |
| GhostIslandObservabilityGrafana | R/app、built-in plugins、Prometheus client key | R/data、R/logs | listen3000可信Adminproxy only；connect9090；external plugin/update/SMTP off | 不需管理其他服務 |

共同 DENIED_PATHS 要求：Production DB/datadir/secrets/deployment state、Native/Web canonical source 寫入、其他服務 private keys/data、備份金鑰。現有 ACL 的 actual effective access 尚未測；不得以虛擬帳號名稱推導 DENY。SYSTEM/Administrators 保留管理；dedicated SID 對 app RX、對 data/logs Modify，data 不承載可執行 code。取消 inherited broad grants 的操作須在 future install receipt 保存 preimage，勿以 Users group deny 蓋掉 legitimate service grant。

windows_exporter 的 Performance Monitor/WMI access 逐 collector 最小准入，若不足記錄明確缺權，禁止升 LocalSystem。服務帳號不授網域／SMB access；network deny 需要有效 enforcement，僅列 NETWORK_RIGHTS 不構成防火牆已生效。

09:58 Taipei 快照：ProgramData/GhostIsland、reliability、phase1 皆不存在，SDDL preimage=NULL/ABSENT；四服務與測試 dummy 都不存在；9182/9115/9116/9090/3000 無 listener。未創建正式目錄、ACL或服務。

Install preimage receipt 必填：transaction/owner/baseSHA、package及entry hash、wrapper/config hashes、exact service/display name、先前存在性、SCM qc/qfailure/qsidtype/sdshow/startmode/account/dependencies 或 ABSENT、每層路徑 exists/SDDL、port/address/owner、PID+creationtime、前後 hash、rollback 範圍。任何同名服務或 baseline drift 都拒絕覆寫，讀取preimage需緊接正式操作前再做。

Rollback 順序：核驗 receipt/owner/新增service identity → 只停止本次新增服務 → 只解除該 SCM registration → 對照 preimage 回復本次 config/ACL → 保留 data/log/evidence → 核對 port/process/receipt。保留新建資料目錄；不碰遊戲、MariaDB、其他 owner's changes。不得卸載本來就存在的同名服務。ACL_ADMISSION=PLAN_READY_EFFECTIVE_ACCESS_NOT_RUN；ROLLBACK=PLAN_COMPLETE_EXERCISE_NOT_RUN。

## 備份目的端與 DB 一致性計畫

BACKUP_DESTINATION=NEEDS_USER_DECISION。最低規格：OFF_HOST、與現機磁碟／主機分離故障域、restic 支援的已核定 storage backend、repository encryption、傳輸安全、backup identity 最小權限、獨立保管的 password/key 與 recovery custodian、從另一主機實際 read-data/readback及restore receipt。金鑰不得只留被備份C槽或同一repo，log/Git不保存秘密。

容量提案：初次可用空間至少 `1.3 × (61.564762 + D + U) GiB`，其中61.564762是前輪已知檔案集合下界，D=完整未壓縮SQL dump，U=尚未納入的必要資料。結果 `80.034191 + 1.3(D+U) GiB` 尚不能作採購定值。保留7 daily/5 weekly/12 monthly再加成長／prune工作空間；零dedup、24份不同fullsets場景為 `24 × 1.3 × (61.564762+D+U)`，僅已知部分1920.821GiB。需目的端決策及D/U實測後核定容量，未查帳號／購買／連線repo。

前輪 ragnarok engine inventory 為45 InnoDB+57 MyISAM；備份範圍另含必要的ragnarok_log。`single-transaction only = REJECT_FOR_COMPLETE_BACKUP`。[MariaDB dump](https://mariadb.com/docs/server/clients-and-utilities/backup-restore-and-import-clients/mariadb-dump) 的 lock-all-tables 保持全域鎖整段dump，不能宣稱立即解鎖仍完整一致。本輪不查 Production credentials、不執行 DB SQL、不掃 datadir，`D=NOT_MEASURED`。

GLOBAL_LOCK_FULL_LOGICAL_DUMP 隔離測試提案：只在核定 offline guest，建立混合 engine 和兩schema的同版本 fixture。每個fixture成對寫入已知序號，保存schema/row/query基準。可用容量控制的0.1/1/5GiB三檔假資料驗證lock/release機制；fixture速度不直接推估Production D或p95。

| 欄位 | 具體提案，全部未核定／未執行 |
| --- | --- |
| MAX_LOCK_WINDOW_PROPOSAL | 30s，從取得global read lock到UNLOCK/connection close；不是已達成SLO |
| ABORT_TIMEOUT | lock acquisition5s；取得鎖後25s啟動abort，目標30s內釋放；35s仍無釋鎖證據立即FAIL，禁止Production准入 |
| LOCK_OWNER | guest adapter用獨立lock connection先記CONNECTION_ID，再FLUSH TABLES WITH READ LOCK；鎖定跨越完整dump |
| DUMP | 另一guest connection以mariadb-dump、--quick、--skip-lock-tables、--skip-single-transaction、--routines、--events、--triggers、--hex-blob，一次dump兩schema；外部global lock維持到exit及輸出封存完成 |
| WATCHDOG | 獨立guest watchdog connection/process，綁定唯一run、lock connection id、server identity；不得靠dump子程序timeout推定lock已釋放 |
| LOCK_RELEASE_PROOF | finally UNLOCK TABLES並close lock connection；獨立連線確認該ID消失／不再持鎖，原先被阻擋的InnoDB/MyISAM fixture writer皆完成；需實際時序receipt |
| DUMP_FAILURE_RELEASE | 測 nonexistent output、quota/disk-full、child非零退出；觸發finally，部分dump標INVALID，保留診斷，實測writer恢復 |
| CONNECTION_FAILURE_RELEASE | graceful close、強制結束lock-owner、socket interruption分開測；以獨立watchdog僅KILL本輪已驗identity的connection，取得server-side消失和writer恢復證據 |
| WATCHDOG_FAILURE | watchdog先死、lock-owner再死均測；任何無法在預算內證明釋鎖的組合FAIL，不能接受無限等待 |
| IMPACT | acquisition/hold/release三段時間、每engine writer最大block時間、dumpbytes、CPU/I/O、結果schema及query一致性 |

這是待核定的 adapter contract，未建立第二executor，未實作／執行Productionlock。採外部顯式鎖擁有者的目的，是可精確追蹤和終止本輪連線；若PC選stock `--lock-all-tables`，必須另證dump connection身份可可靠追蹤與釋鎖，不混用兩種鎖。MariaDB [FLUSH contract](https://mariadb.com/docs/server/reference/sql-statements/administrative-sql-statements/flush-commands/flush) 的session鎖生命週期不保證網路故障即時被server偵測，因此connection loss不得直接當release PASS。

DB_BACKUP_STRATEGY=ISOLATED_TEST_PLAN_READY_FOR_PC_REVIEW，PRODUCTION_BACKUP_READY=NO。超時即退回physical/snapshot方案決策，不能把30s提案改寫為Production保證。

## Restore 環境與 G8L-97

RESTORE_PLAN=READY_FOR_HOST_DECISION；GI-Restore-Lab01尚未取得host/storage。HOST_REQUIREMENT：獨立核定Windows x64 VM主機、無Productionmount或路由、guest無NIC、可附唯讀備份媒體、有足夠主機自身餘裕。2vCPU/8GiB guest為提案；不把現主機可用RAM視為預留。

STORAGE_REQUIREMENT：guest OS40GiB + `max(40GiB,1.3×(expandedSQL+restoredDatadir+largestTableTemp/index+4GiBevidence))`。80GiB只為最低預留，D未知時不能核定足夠。guest D:\GI-Restore-Lab\RUN_ID 和唯讀X:來源，均不是現主機磁碟聲明。

ISOLATED_DB_ADAPTER：同版本MariaDB12.3.3准入binary、guest loopback13307、event_scheduler OFF、binlog OFF，單一run-owned child，獨立temporaryguestidentity。只restore指定backup hash，import→integrity no-repair→schema/backup-time query digest→cleanup receipt。無login/char/map runtime。

本輪 exact read `scripts/lib/unified-test/adapters.mjs` 與既有incident-replay-adapter：目前factory沒有ISOLATED_DB_RESTORE adapter。G8L97_RECEIPT=CONTRACT_SPECIFIED_ADAPTER_NOT_IMPLEMENTED_IN_CURRENT_FACTORY。後續沿既有executeSpec admission/receipt，不新增executor；需核定bound adapter工作，不能宣稱現有runner已能restore。

Receipt欄位：run/spec/schema版本、executor SHA、approved VM id、network/readonly mount證據、input snapshot/hash/keycustody reference、engine/exe/config hash、schema/engine/query基準、每階段開始結束時間/exit/bytes、guest PID+creationtime/port/datadir、lock failure/release證據（如有）、actual RTO、residual與cleanup結果。缺任一必填不得RESTORE_PASS。

CLEANUP：先保存durable receipt，再以PID+creationtime停本輪guestDB，卸唯讀media；僅經核定、resolvedpath fence且拒reparse的per-run guest sandbox可刪。failure保留證據，input backup、repo、host與Production不可刪。RESTORE_EXECUTION=NOT_RUN。

## 容量、邊界與最終 gate

09:58:24 Taipei C free228.019882GiB /23.924354%，10%floor95.308691GiB，TEN_PERCENT_GATE=PASS。Production deployment state SHA `0bcd0a1e0c227bd1c9e532d79abca149259de031a3923a107d1083d8ccbd788c` 與前輪一致；Native/MariaDB PID及creationtime不變。此快照只證明量測時狀態。

FULL_STORAGE_BUDGET=`127.908691GiB + 2D + P` 下界：沿前輪 observability11.6、crash20、resticcache1、10%headroom95.308691、DBstaging2D；P為本輪代理／PKI等新增能力尚未核定的空間，不得填0冒充完整budget。若headroom成長量超過10%floor取較大值。D/P未測，FULL_STORAGE_GATE=BLOCKED。沒有再次清理容量。

| Gate | 狀態 |
| --- | --- |
| TEN_PERCENT / FOUR_ARTIFACTS / PORT_SNAPSHOT | PASS / 保留前輪PASS / PASS |
| WINSW_INTEGRITY | PASS_2_11_NUGET_CANDIDATE；version adoption仍待PC |
| WINSW_COMPATIBILITY | COMPONENT_PASS / SERVICE_NOT_RUN |
| SECURITY / SERVICE_IDENTITY / ACL | PLAN_READY / EFFECTIVE_RUNTIME_NOT_RUN |
| BLACKBOX_TARGET_POLICY | FIXED_ROUTE_DESIGN_READY / GATEWAY_NOT_ADMITTED |
| PROMETHEUS_STORAGE | BUDGET_AND_SYNTAX_ONLY / DYNAMIC_NOT_RUN |
| GRAFANA_SECURITY | TRUSTED_ORIGIN_BLOCKED / BROWSER_NOT_RUN |
| ROLLBACK | PLAN_COMPLETE / EXERCISE_NOT_RUN |
| BACKUP_DESTINATION | NEEDS_USER_DECISION |
| DB_BACKUP_STRATEGY | ISOLATED_TEST_PLAN_READY_FOR_REVIEW |
| RESTORE_PLAN | READY_FOR_HOST_DECISION / ADAPTER_PENDING |

WORKLINE = G8L-31
CHECKPOINT_BASE = e50cec327949c36e1bfc74e0daf85d75204be126
WINSW_2_12_STATUS = NOT_ADMITTED
NUGET_WINSW_VERSION = 2.11.0
NUGET_PACKAGE_SIGNATURE = PASS_REPOSITORY_TIMESTAMP_AND_INTEGRITY
NUGET_PACKAGE_SHA = b73c6c10ee634a782cb74024a4d802a6214647e44c432a2cc34b360c64f84766
NUGET_EXE_SHA = 31dca0d9bd3c5ab7e119172bdb927b90c9da935d0f4963335eaf60e7d8f7aabf
WINSW_2_11_COMPATIBILITY = COMPONENT_PASS / SERVICE_NOT_RUN
SCM_TEST = NOT_AUTHORIZED
SERVICE_IDENTITY_ADMISSION = PLAN_READY_TOKEN_NOT_RUN
ACL_ADMISSION = PLAN_READY_EFFECTIVE_ACCESS_NOT_RUN
WINDOWS_EXPORTER_SECURITY = CONFIG_DEFINED_CARDINALITY_AND_ACCESS_NOT_RUN
BLACKBOX_SECURITY = DESIGN_READY_GATEWAY_NOT_ADMITTED
PROMETHEUS_SECURITY = SYNTAX_PASS_MTLS_AND_STORAGE_NOT_RUN
GRAFANA_SECURITY = BLOCKED_BY_TRUSTED_ORIGIN_ADMISSION
BACKUP_DESTINATION = NEEDS_USER_DECISION
DB_CONSISTENCY_STRATEGY = GLOBAL_LOCK_FULL_LOGICAL_DUMP_ISOLATED_TEST_PLAN
D = NOT_MEASURED
RESTORE_PLAN = READY_FOR_HOST_DECISION
RESTORE_EXECUTION = NOT_RUN
PHASE1_INSTALL_READY = NO
INSTALL_AUTHORIZED = NO
PRODUCTION_TOUCHED = READ_ONLY_STATE_PORT_PROCESS_INVENTORY / MUTATION_0
SERVICES_INSTALLED = 0
FILES_DELETED = 0
FILES_MOVED = 0
NATIVE_RESTART = 0
DB_RESTART = 0
TESTS = NuGet official verify PASS; WinSW component13/13 PASS; CLI2/2 exit0; Prometheus syntax PASS; blackbox config PASS; Grafana exact default key check PASS; service/ACL/HTTP/Browser/backup/restore NOT_RUN
READY / DONE = SOURCE_AND_PLAN_REVIEW_READY / NO

本輪可核定事項：WinSW2.11候選降版；固定route代理與Grafana可信origin的安全實作scope；隔離SCM/service測試；off-host備份目的端與restore host。尚無正式安裝權限，不能用本報告代替後續PC ACK。

完整raw evidence位於 `.local/observability/winsw-nuget-20261001/`；hash索引、package chain、source compare及candidate config hashes存於artifact admission JSON。未將下載binary、fixture、rawlogs或secrets提交Git。

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = observability-winsw-candidate
DEBUG_TOOL_COMMAND = powershell.exe -NoProfile -NonInteractive -File ops/server-reliability/test-winsw-candidate.ps1 -Execute
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/observability/winsw-nuget-20261001/component-6e1596ac348f4a4886d0202076eca6c0/result.json; 13/13 verified binary component assertions only, SCM not authorized
DEBUG_TOOL_GAP_ID = GAP-G8L31-WINSW-CANDIDATE
DEBUG_TOOL_CHECK = PASS sha256:e917a39815fb45a0
