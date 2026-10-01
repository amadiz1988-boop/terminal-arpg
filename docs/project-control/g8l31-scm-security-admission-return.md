# G8L-31 SCM 與安全准入回報

日期：2026-10-01，Asia/Taipei。沿用 PC ACK `91e2397ecf2f6288292ffb17cf354f301f7b6bc7`。
本輪授權為 disposable dummy SCM、隔離 exporter 抓取、離線設定檢查及 source-only adapter。正式安裝維持禁止。

```text
WORKLINE = G8L-31
OWNER = 原 G8L-31 視窗
CURRENT_PHASE = SECURITY_ADMISSION_BLOCKED / PC_REVIEW
LAST_GOOD = WinSW 2.11 official NuGet integrity + 13 component checks at acknowledged base
CURRENT = Real SCM lifecycle and isolated ACL PASS; endpoint admission incomplete
FIRST_BROKEN_TRANSITION = windows_exporter process info emits four empty cmdline labels despite disabled value collection
ROOT_CAUSE = Exact 0.31.8 process descriptor always declares cmdline; disabled collection yields empty values
MINIMAL_FIX = Preserve FAIL and request contract decision; no version substitution or exporter fork
WINSW_VERSION = 2.11.0 NET461
WINSW_SCM_INSTALL = PASS
WINSW_SCM_START = PASS
WINSW_SCM_STOP = PASS_GRACEFUL_0.7287982_SECONDS
WINSW_FAILURE_POLICY = PASS_RESTART_2000MS_THEN_NONE / ONE_ACTUAL_RESTART_CYCLE
WINSW_DUPLICATE_INSTALL = REJECT_1073
WINSW_UNINSTALL = PASS_QUERY_1060
SCM_RESIDUAL = 0
WINSW_FINAL_ADMISSION = PASS_2_11
WINSW_2_12 = NOT_ADMITTED / NOT_REQUIRED_FOR_THIS_SCOPE
SERVICE_SID_TEST = PASS_ACTUAL_NT_SERVICE_TOKEN
SERVICE_IDENTITY_ADMISSION = PASS_DUMMY_SCOPE / TOOL_SPECIFIC_PRIVILEGES_PENDING
ACL_EFFECTIVE_TEST = PASS_SERVICE_TOKEN_AND_RESTRICTED_USERS_TOKEN
ACL_ROLLBACK = PASS_EXACT_SDDL
ACL_ADMISSION = PASS_ISOLATED_HIERARCHY
ROLLBACK_EXERCISE = PASS_OWNED_DUMMY_SERVICE
WINDOWS_EXPORTER_SECURITY = FAIL_CMDLINE_LABEL_COUNT
WINDOWS_EXPORTER_SERIES = 568_EACH_OF_5 / UNIQUE_SERIES_568_EACH
CMDLINE_LABEL_COUNT = 4_EACH / NONEMPTY_VALUE_COUNT_0
BLACKBOX_GATEWAY_RESEARCH = COMPLETE_EXISTING_REUSE_PLUS_CADDY_NGINX
BLACKBOX_SELECTED_PATTERN = BORROW_PATTERN_CADDY_FIXED_ROUTE_PLUS_ROLE_SEPARATED_MTLS / NOT_INSTALLED
BLACKBOX_NEGATIVE_MATRIX = PREPARED_15_NEGATIVE_AND_4_FIXED_ROUTES / ALL_NOT_RUN
BLACKBOX_SECURITY = BLOCKED_BY_GATEWAY_ADMISSION_AND_BACKEND_ISOLATION
PROMETHEUS_SECURITY = OFFLINE_CONFIG_PASS / RUNTIME_IDENTITY_AND_STORAGE_NOT_RUN
PROMETHEUS_CONFIG_VALIDATION = PASS_FULL_PROMTOOL_WITH_TEST_PKI
GRAFANA_TRUSTED_ORIGIN = NOT_PROVEN
GRAFANA_NEGATIVE_MATRIX = PREPARED_7 / ALL_NOT_RUN
GRAFANA_SECURITY = BLOCKED_BY_TRUSTED_ORIGIN_ADMISSION
BACKUP_DESTINATION = NEEDS_USER_DECISION
DB_BACKUP_STRATEGY = GLOBAL_LOCK_FULL_LOGICAL_DUMP_ISOLATED_PLAN / PRODUCTION_LOCK_NOT_AUTHORIZED
D = NOT_MEASURED
G8L97_RESTORE_ADAPTER = SOURCE_FILE_FIXTURE_PASS / GUEST_DB_TRANSPORT_NOT_ADMITTED
RESTORE_HOST = NEEDS_USER_DECISION
RESTORE_PLAN = READY_FOR_HOST_DECISION
RESTORE_EXECUTION = NOT_RUN
FULL_STORAGE_BUDGET = BLOCKED_D_AND_GATEWAY_P_NOT_MEASURED
PHASE1_INSTALL_READY = NO
INSTALL_AUTHORIZED = NO
PRODUCTION_TOUCHED = READ_ONLY_OBSERVATION_ONLY / NO_MUTATION
FORMAL_SERVICES_INSTALLED = 0
TEST_SERVICES_CREATED = 5_TOTAL / SEQUENTIAL / 3_HARNESS_FAILURES_AND_2_SUCCESSFUL_RUNS
TEST_SERVICES_REMAINING = 0
NATIVE_RESTART = 0
DB_RESTART = 0
TESTS = 65/65_SOURCE_REGRESSION; SCM_15_LIFECYCLE_CHECKS_PLUS_10_MANIFEST_CHECKS_PASS; EXPORTER_GATE_FAIL
LIVE_ACCEPTANCE = ISOLATED_SCM_AND_EXPORTER_ONLY / PRODUCT_BROWSER_NOT_RUN
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A_NO_GAMEPLAY_OR_AUTHORITY_CHANGE
READY / DONE = NO
PROJECT_CONTROL_ACK_RECEIVED = NO_FOR_THIS_RETURN
```

## SCM、身分與 rollback 證據

exact executable SHA256：`31dca0d9bd3c5ab7e119172bdb927b90c9da935d0f4963335eaf60e7d8f7aabf`，沿用已驗證 NuGet 2.11.0。每次新服務均為 `GI_TEST_WINSW_<GUID>`；query/qc/qfailure/qsidtype/sdshow 五項 preimage 全部 1060，服務與同名 EventLog source 不存在。新資料夾、原始 ACL、ports、local-user SID 集合、config/binary hash 均留存。

完整 lifecycle run：`scm-97119255e3c84bcb92f48cec59467c18`，15 checks PASS。
補充 manifest/ordinary-token run：`scm-6caab81385364592bc85137f9ec8ca71`，10 checks PASS；此 run 未啟動 dummy，未追加 restart cycle。
失敗嘗試 `b393321f6819431b9c7a83ddd316bbd2`、`282af9a0c40b4625a3d353038a70cd96`、`d979b1f150b149bfa2c88a1b7b0d8548` 分別為 harness 的 NTAccount 建構、ACL SID 建構及 ServiceController assembly 載入錯誤。修正後補測；三次均 uninstall、query1060、ACL rollback、residual0。沒有抹除失敗紀錄。

實際 readback：

- 手動啟動、無 dependencies、exact quoted binary path、description、config hash 符合 manifest。
- account `NT SERVICE\GI_TEST_WINSW_97119255e3c84bcb92f48cec59467c18`；dummy token User SID `S-1-5-80-2365631751-992199019-921258517-2814915449-3160859276`，未使用 LocalSystem。
- SID type 經本輪專屬 `sc sidtype ... unrestricted` 設定再讀回；此項屬部署 recipe，未宣稱 WinSW 預設啟用。
- Windows SCM 原生 QueryServiceConfig2 讀回 reset3600s、action[0] restart/type1/delay2000ms、action[1] none/type0/delay0；reboot/command 均 null。
- DACL 只有 SYSTEM 與 Administrators、mask983551。Windows 將 XML generic full access 正規化為 service full access，另保留預設 audit SACL；未宣稱 SDDL 文字逐字等同輸入。
- dummy 實際 args `dummy|two words`、env `isolated-only`、cwd=data、stdout/stderr 指定 logs 均 PASS。
- 第一次 dummy PID25284，creationUTC `2026-10-01T02:19:33.2645996Z`。正常 stop 起迄 `02:19:33.6535809Z` 至 `02:19:34.3823791Z`，0.7287982s，收到 CancelKeyPress 正常退出，低於設定5s。故意拒絕停止以觸發 force-kill timeout 的情境 NOT_RUN。
- 全輪只有一次 abnormal exit23 與一次自動重啟；marker 防止再次 abnormal exit，隨即 stop。所有 dummy/wrapper PID、creation time、命令原文保存在 result。
- app 實際讀取成功、寫入拒絕；data/log 寫入成功；protected 寫入拒絕。
- 普通權限補證採 Windows restricted token，限制 SID 為 BUILTIN Users 並停用最大權限，實際 app read 與四目錄 write 全拒絕。這是 OS 實際存取測試，未宣稱另建一般帳號登入驗收。[Microsoft restricted-token 規則](https://learn.microsoft.com/en-us/windows/win32/secauthz/restricted-tokens)
- duplicate install exit1073，明確 already exists，binary path/config 不變。
- WinSW 2.11 uninstall 本身保留 EventLog source；本輪 cleanup 僅移除 preimage 不存在的唯一同名 source。歷史 EventLog 事件留作證據。正式導入 rollback 必須沿用此處理。
- 五個服務全部 query1060、無 PID/listener/task/firewall/account 殘留，ACL exact preimage 相等；config未變，新增隔離檔案保留證據。

## Exporter 與 Prometheus

`security-61d097630b204c5d8aa3f492f1f48117`：單次 foreground exporter，PID23172，ephemeral loopback60580，未建 SCM service。test CA/server/client/wrong-client 僅存在 Admin/SYSTEM ACL 的隔離目錄，未加入 Windows trust store。沒有憑證及錯誤憑證實際 TLS 拒絕；合法憑證五次抓取成功。

五次各568 samples、568 unique series，collector 完整集合為 cpu/memory/logical_disk/net/process/service，collector failure0。process只見 login-server、char-server、map-server、mysqld；service只見 GhostIslandROMariaDB。候選 anchored regex 保留原 exact allowlist；defaults/textfile未啟用。這次測量使用管理員 test process，正式 exporter service 的最低權限仍未證明。

每次四個 `windows_process_info` 都含 `cmdline=""`。非空 cmdline 值0；raw label count4。因此使用者指定 `CMDLINE_LABEL_COUNT=0` 判 FAIL。
[0.31.8 exact process source](https://raw.githubusercontent.com/prometheus-community/windows_exporter/v0.31.8/internal/collector/process/process.go) descriptor 固定列出 cmdline；旗標關閉值收集，不移除 descriptor label。

可供 PC 決策的限縮方向：

1. 接受「命令列值不收集，raw 空標籤可存在」契約；需要 PC 明確修訂。
2. 僅對儲存端追加 Prometheus labeldrop，讓入庫標籤0；raw endpoint 仍4，仍需 PC 決定原驗收指的是 raw 或入庫。本輪未套用，也未宣稱驗證入庫。
3. 若 raw label 必須完全不存在，現版准入保持 FAIL，再核定版本或元件範圍。沒有擅自 fork/升版/取消 process collector。

相同隔離 PKI 路徑代入完整 Prometheus YAML，verified promtool3.15.0 `check config` exit0，非 syntax-only。exact5 targets：9182 exporter 加9116四個固定route，無 remote_write/read、SD。flags為7d、2GB、禁admin/lifecycle/remote-write-receiver。
WAL/head2GiB、compaction1GiB仍為預留量，尚未量測；2GB retention不構成TSDB目錄硬上限。Prometheus server未啟動。測試 exporter 已終止，收尾快照中實測60580及所有正式ports均無listener。

## 既有代理盤點與成熟方案

Bounded source 查核：`ops/ro-stack/demo-tunnel.ps1`、`dashboard.mjs:4796` 與 tracked proxy/tunnel 檔案。現行 Cloudflare Access frozen Admin authority 保留；沒有重開 Admin Browser 身分調查，也未讀憑證或輸出程序 command line。

10:31 Taipei 觀察到 cloudflared PID47548/58016。IIS W3SVC先前唯讀查詢 Running；applicationHost.config 的 globalModules 無 RewriteModule/ARR，proxy.enabled未設定、rewrite不存在，Default Web Site http*:80。沒有現成 fixed-target gateway enforcement 證據。此盤點限已宣告範圍，未宣稱全機不存在其他軟體。

Cloudflared ingress可以hostname/path選擇service，但完整path繼續轉送，URL重寫須edge rule或其他reverse proxy。現有路由不等於本案的固定query與本機caller隔離。[Cloudflare官方契約](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/)

| 評估 | Caddy | NGINX Windows |
| --- | --- | --- |
| Windows | 官方 Windows 執行與服務操作文件 | 官方標 beta；Win32原生，單worker實際工作 |
| 固定route/rewrite | exact path/method match，加完整URI重寫；仍需拒絕raw query/body/Host | exact location、固定proxy_pass與request處理；仍需負向實測 |
| mTLS | listener client_auth及upstream client cert | ssl_verify_client與proxy SSL client cert |
| ACL | 私鑰與config需NTFS專屬SID，另驗backend不可繞行 | 相同Windows ACL要求 |
| service | 可沿用已准入WinSW；新service仍未授權 | console application，需WinSW；無原生Windows service |
| provenance | 官方Sigstore簽章流程，需exact version/asset/checksum/issuer/workflow綁定 | 官方Windows發行；exact version/signature/key/hash鏈尚未做准入 |
| maintenance | 標準modules、固定版本、停用未授權管理入口；升版另審 | Windows功能限制及升版回歸成本列為風險 |
| rollback | 保留binary/config/ACL/PKI preimages，僅停卸新增gateway | 同樣需明確wrapper/process與config rollback |
| resource cost | 未下載未啟動，CPU/RSS/disk = NOT_MEASURED | 未下載未啟動，CPU/RSS/disk = NOT_MEASURED |
| 分類 | BORROW_PATTERN，推薦下一輪先做隔離准入；ADOPT尚未成立 | REJECT_FOR_CURRENT_WINDOWS_SCOPE，保留對照 |

Primary sources：[Caddy Windows服務](https://caddyserver.com/docs/running)、[Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)、[Caddy TLS](https://caddyserver.com/docs/caddyfile/directives/tls)、[Caddy簽章](https://caddyserver.com/docs/signature-verification)、[NGINX Windows限制](https://nginx.org/en/docs/windows.html)、[NGINX proxy](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)、[NGINX mTLS](https://nginx.org/en/docs/http/ngx_http_ssl_module.html)。

### Blackbox 邊界

四條路由與15個負向案例已寫入 `security-admission-matrix.json`，全數 NOT_RUN。
enforcement必須精確拒絕query/body/Host/encoded或duplicate變體，再固定重寫module/target/method/headers，不透傳 caller指定值。backend9115必須mTLS且只信任gateway角色；Prometheus合法client cert不能直接使用backend。單一共享CA而不區分角色不足以證明此條件。
private key NTFS只允許指定service SID。admin-health關閉redirect並只接受403，實際需要correlated backend request與零非預期outbound證據，單看HTTP拒絕碼不計PASS。
正式proxy install/firewall均未授權，停在此邊界。

### Grafana 邊界

exact13.2.2 defaults已查核；候選 auth.proxy仍false，anonymous/signup/basic/login form仍false。
沒有Grafana origin只接受既定Adminproxy的實證。loopback source IP whitelist不能區分不同本機caller。[Grafana auth proxy官方說明](https://grafana.com/docs/grafana/latest/setup-grafana/configure-access/configure-authentication/auth-proxy/)
新增一層TLS gateway只保護gateway入口；若仍有可直連Grafana HTTP origin，不能解除阻擋。需要經核定且實測的origin OS/IPC/network隔離。Windows protected Unix socket適用性未驗證，不採作已可用方案。
未啟Grafana，未啟auth.proxy，七例Player/Support/local/header-spoof/Admin-Viewer矩陣NOT_RUN。Cloudflare Access仍是唯一Browser身份權威；可信proxy日後須strip來自caller的identity欄位再注入固定Viewer；最後Admin Browser驗收仍必要。

## 備份目的端、還原與容量

目的端決策包：OFF_HOST、獨立故障域、encrypted restic repository、獨立key custodian、可readback/restore；需決定儲存位置、權限管理人、保留期與可供離線guest讀取的流程。未購買服務、開帳號、建立share或寫credentials。

沿用 `isolated-restore-environment-plan.json` 的offline guest/no NIC/no Production mount、loopback13307、8GiB RAM、2vCPU與guest root提案。沒有核定host、VM或backup input。D為完整未壓縮SQL量，NOT_MEASURED；不填假值。
完整本機預算沿用已列下限127.908691GiB + 2D + P；P為gateway/PKI等新增需求。off-host候選容量沿用1.3*(61.564762+D+U)GiB，均為提案公式。10:31 Taipei C空間227.578976GiB、23.878093%，只證明當時10%門檻通過。

GLOBAL_LOCK_FULL_LOGICAL_DUMP維持isolated impact plan：acquire5s、hold30s、abort25s、35s仍未證明release判FAIL，需讀回lock connection與writer恢復。Production SQL/lock/dump全未執行，Production timing=NOT_MEASURED。

### Source-only ISOLATED_DB_RESTORE

先通過 `isolated-restore-reuse-gate.json`，再以既有 `executeSpec`、receipt與custom adapter factory整合；未變更G8L-97 executor。

- default DRY_RUN；mutation僅EXECUTE且整個plan admission後執行，最多一次。
- 核對可信caller提供的approval、exact guest/root、loopback13307、isolation flags、backup SHA256、realpath containment，拒絕Production路徑、volume root、junction/symlink/hardlink、超限與改寫。
- Source fixture上限16MiB；使用已驗證bytes傳給fixture transport，不交可再次開啟的原始path。
- OS temp檔案fixture實際讀入、寫出、比對readback、僅刪除自己新建的fixture輸出並保留input/report；G8L97 receipt及adapter source SHA保存。
- 18項測試涵蓋hash/path/host/port/reparse/admission/retry/abort/readback，以及G8L97產生receipt；加既有incident回歸共65/65。
- approval fixture標記TEST-ONLY-NOT-PC-APPROVAL。任意JSON布林值不構成PC授權。真實guest mode刻意拒絕；guest attestation/transport、MariaDB process、schema/table/query驗證、DB residual仍未接通。
- 所以只報 SOURCE_FILE_FIXTURE_PASS，未報 G8L97_RESTORE_ADAPTER_READY，也未把JSON檔案還原當作DB restore。正式guest integration依host決策接續，完整restore plan不變。

## 收尾與證據

Raw位置：本worktree `.local/observability/`，每個SCM run保存preimage/manifest/installed/result；安全run保存5份prom、testPKI、promtool log及result。私鑰、binary、raw log均不入Git。摘要與SHA索引記在 `phase1-artifact-admission.json.scmSecurityAdmission`。

10:31:12 Taipei唯讀收尾：
Native/MariaDB PID22792/13824/34348/24776及creation time維持既有值；
Production deployment-state SHA256 `0bcd0a1e0c227bd1c9e532d79abca149259de031a3923a107d1083d8ccbd788c`不變。
五個test service與observability formal service均不存在；test process0，正式9182/9115/9116/9090/3000與test60580無listener，正式phase1 root不存在。OpenKore具名process0，未啟動OpenKore。

FILES_CHANGED = 本checkpoint精確source、security matrix、reuse gate、admission與本報告；見Git diff
GIT_CHECKPOINT = 本報告所在commit，最終訊息與Linear事件保存完整SHA
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = observability-winsw-scm observability-phase1-security observability-isolated-restore
DEBUG_TOOL_COMMAND = powershell -NoProfile -File ops/server-reliability/test-winsw-scm.ps1 -Execute; additional -ManifestOnly; python -B ops/server-reliability/test-phase1-security.py --execute; node --test ops/server-reliability/test-isolated-restore.mjs ops/server-reliability/test-incident-adoption.mjs ops/server-reliability/test-incident-bundle.mjs
DEBUG_TOOL_RESULT = FAIL (exporter literal label gate; other independent results retained)
DEBUG_TOOL_EVIDENCE = phase1-artifact-admission.json.scmSecurityAdmission plus preserved raw SCM/security/closeout evidence; 65 source regression PASS
DEBUG_TOOL_CHECK = PASS sha256:678bac5ab4e9bb65
