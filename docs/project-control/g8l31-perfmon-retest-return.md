# G8L-31 Exporter Performance Monitor Group Retest

WORKLINE = G8L-31
BASE = 0a9544436d00942a10083b225987f7b0176d5a14
PC_AUTHORIZATION = 909d6f34-6120-407f-b6e6-f70649b12a4e
CURRENT_PHASE = PHASE1A_INSTALL_READY_REVIEW
OWNER = 原 G8L-31 視窗，未轉移；等待 PC 審閱，未收到本輪完成 ACK
LAST_GOOD = 前輪已接受 WinSW/SCM/ACL/Blackbox direct mTLS/Prometheus Blackbox ingest；本輪沿用
CURRENT = 一次 fresh disposable run，完整 Phase1A 41/41 PASS
FIRST_BROKEN_TRANSITION = RESOLVED: exporter service token -> CPU collector PDH initialization
ROOT_CAUSE = 既有專屬服務身分缺少 Performance Monitor Users；僅增加該群組後，exact6 collectors 與完整 ingest/readback 通過
MINIMAL_FIX = 僅本輪 exporter SID 暫加 S-1-5-32-558；四份 membership receipt、actual child-token proof 與安全 cleanup 納入既有 harness

## 准入結果

EXPORTER_MINIMUM_PERMISSION = PERFORMANCE_MONITOR_USERS_ONLY_PASS
PHASE1A_INSTALL_READY = YES
INSTALL_AUTHORIZED = NO
READY / DONE = YES_FOR_PHASE1A_REVIEW / NO_FOR_G8L31

本結論限目前已鎖定版本、此主機與核定的六個 collector。「ONLY」指在已接受的專屬服務身分及隔離檔案 ACL 上，本輪唯一新增 OS 權限為 Performance Monitor Users membership。沒有加入其他群組、授與 LSA rights、修改 registry/counter ACL、counter rebuild、全機政策、防火牆或服務 token DACL。正式 install recipe 必須包含這項額外 membership，仍需另行 PC ACK。

## 群組與真實程序身分

PERFMON_GROUP_NAME = Performance Monitor Users
PERFMON_GROUP_SID = S-1-5-32-558
EXPORTER_SERVICE_NAME = GI_TEST_WINEXP_3e58fddfa0924d7bbbfeef4f785f11e0
EXPORTER_SERVICE_SID = S-1-5-80-373833912-3495100933-2501151834-1426357585-4013088958
EXPORTER_PAYLOAD_PID = 50992
EXPORTER_TOKEN_PERFMON_MEMBER = YES_ENABLED
EXPORTER_TOKEN_ADMINISTRATOR_ENABLED = NO
EXPORTER_TOKEN_LOCALSYSTEM = NO

| Fresh read，UTC | member count | SID 集合 |
| --- | ---: | --- |
| PREIMAGE 03:36:36.3783413 | 0 | 空 |
| POST_ADD 03:36:36.5073682 | 1 | 僅本輪 exporter SID |
| PRE_REMOVE 03:37:17.8603225 | 1 | 僅本輪 exporter SID |
| POST_REMOVE 03:37:17.8985331 | 0 | 空，與 preimage 相同 |

GROUP_CONCURRENT_DRIFT = NO
GROUP_EXACT_RESTORED = YES
GROUP_MEMBERSHIP_RESIDUAL = 0

先 install 且保持 Stopped，再保存 exporter SC QUERY/QC/SIDTYPE、exact service identity、binary/config/wrapper XML hash，隨後才加入群組及 start。PID50992 的 actual primary token 由同服務身分的父程序查詢，token user SID 與 CIM payload owner SID 相同，群組含 S-1-5-32-558 且 enabled；沒有使用跨帳號 observer privilege 或改 token DACL。

Cleanup 按 STOP exporter → 查核其程序樹 absent → 移除 exact own SID → fresh group readback → uninstall exporter 執行，再停止及移除 Prometheus/Blackbox。移除函式只接受本輪已記錄且 preimage 不存在的 service SID；即使 foreign member 增減，也只會移除 own SID，保留 foreign state 並回報 drift。七項 source 安全案例驗證空群組、既有成員、外部新增、外部移除、own SID 已消失，以及拒絕 preexisting own SID 與 SYSTEM SID；測試沒有 OS mutation。

## 六個 collector、raw 與入庫分層

WINDOWS_EXPORTER_START = PASS
WINDOWS_EXPORTER_COLLECTORS = cpu/memory/logical_disk/net/process/service PASS，failures=0
PROCESS_INSTANCE_COUNT = 4
PROCESS_SERIES_COUNT = 88
RAW_WINDOWS_PROCESS_INFO_COUNT = 4
RAW_ENDPOINT_CMDLINE_LABEL_COUNT = 4
RAW_CMDLINE_LABEL_COUNT = 4
RAW_NONEMPTY_CMDLINE_VALUE_COUNT = 0
PROMETHEUS_WINDOWS_TARGET = UP
PROMETHEUS_WINDOWS_SERIES = 4
STORED_WINDOWS_PROCESS_INFO_COUNT = 4
PROMETHEUS_STORED_CMDLINE_LABEL_COUNT = 0

五次完整 exporter scrape 都符合上述 raw 數值。process allowlist 僅見 char-server、login-server、map-server、mysqld，service allowlist 僅見 GhostIslandROMariaDB；regex 未放寬，沒有移除 cpu 或其他 collector，沒有改 binary 或 fallback account。Raw 的 `cmdline=""` 依已修訂契約允許；實際 Prometheus TSDB query 回讀四筆非空 `windows_process_info`，四筆皆無 cmdline key，並非以空集合判定 labeldrop PASS。

## mTLS 與完整五目標

WINDOWS_EXPORTER_MTLS = PASS；no cert / wrong CA / expired / ordinary HTTP 均拒絕，專屬 Prom client 成功
BLACKBOX_TARGETS = 4/4 transport UP；login/char/map/admin-health probe_success 各1
PROMETHEUS_TOTAL_TARGETS = 5/5 UP
PROMETHEUS_CONFIG_WRITE_DENIED = PASS
KEY_ROLE_SEPARATION = PASS
BLACKBOX_GATEWAY_REQUIRED = NO
CADDY = NOT_REQUIRED_PHASE1A，未下載或啟動

Exporter/Blackbox/Prometheus listeners 只綁本輪 loopback57717/57718/57719。真實 Prometheus 以 dedicated client key 抓取 exporter 與四個固定 Blackbox target。admin-health 按既有 HTTP403 契約通過；此值是 probe health，不宣稱 Browser 玩家功能驗收。

Prom 服務 token 可讀 config/client key、拒絕 config/app 寫入及其他服務 private keys；Blackbox SID 與 exporter SID 皆不能讀 Prom client key。普通 restricted token 不能讀七把隔離私鑰或寫三份 config。SYSTEM/Administrators 仍是可信維護身分。Runtime static-only、remote_write/read 無設定；admin/lifecycle/receiver disabled 契約與拒絕回應再次通過，沒有新增 gateway。

## Exporter 資源基線

WINDOWS_EXPORTER_RESOURCE_BASELINE = ISOLATED_BASELINE

| 項目 | 實測 |
| --- | ---: |
| 觀察窗 | 27.627938秒 |
| CPU User+Kernel 差 | 0.453125秒 |
| CPU 單核心比例 | 1.640097% |
| Private bytes 起／迄 | 29,622,272／36,265,984 |
| WriteTransferCount 差 | 596 bytes |

以上含本輪抓取與負向測試流量；write-transfer 為程序 I/O 計數，未宣稱實體磁碟寫入量。WinSW、測試 PowerShell launcher 與其他 payload 分開記於摘要。TSDB logical bytes 20,010→52,778，包含短期 WAL 與測試 marker；不投影 Production 長期需求。沒有延長 soak、建立全機 trace 或追加其他權限。

## 收尾與證據

TEST_SERVICES_CREATED = 3，本輪新 RUN_ID，未重用前輪24個 service names
TEST_SERVICES_REMAINING = 0
TEST_PROCESSES_REMAINING = 0
PORT_RESIDUAL = 0
SCM_RESIDUAL = 0
ACL_ROLLBACK = PASS_EXACT_PREIMAGE
GROUP_OWN_MEMBERSHIP_REMAINING = 0
FORMAL_SERVICES_INSTALLED = 0
PRODUCTION_TOUCHED = BOUNDED_HEALTH_PROBES_AND_READ_ONLY_STATE / NO_MUTATION
NATIVE_RESTART = 0
DB_RESTART = 0
GRAFANA = PHASE1B_DEFERRED
BACKUP_EXECUTION = HOLD
RESTORE_EXECUTION = NOT_RUN

11:38:21 Taipei再次收尾：test/formal observability服務、test程序及連接埠全無，群組仍空，正式phase1 root不存在。Native/MariaDB PID及建立時間與基線一致，Production deployment-state SHA256維持 `0bcd0a1e0c227bd1c9e532d79abca149259de031a3923a107d1083d8ccbd788c`，OpenKore具名程序0。隔離PKI/binary/log/TSDB保留於ignored evidence root，未入Windows trust store、Production或Git。

完整摘要：[phase1a-runtime-admission.json](../../ops/server-reliability/phase1a-runtime-admission.json)。30個證據檔附SHA256，主 run為 `.local/observability/phase1a-3e58fddfa0924d7bbbfeef4f785f11e0`。前輪24個服務的證據保留，accepted checkpoint不重寫。本輪只修改Phase1A harness/tests、admission/security summary、debug registry own entry及本報告。

FILES_CHANGED = 精確見本報告所在 Git commit；無 product/game source 變更
TESTS = 41/41 real runtime checks PASS；8/8 Python contract PASS；7/7 PowerShell group safety PASS
LIVE_ACCEPTANCE = ISOLATED_PHASE1A_RUNTIME_PASS；Production install NOT_RUN；Browser N/A
GIT_CHECKPOINT = 本報告所在commit，完整SHA與remote exact結果見最終訊息及Linear事件
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = observability-phase1a-runtime
DEBUG_TOOL_COMMAND = python -B ops/server-reliability/test-phase1a-runtime.py --execute --perfmon-authorization 909d6f34-6120-407f-b6e6-f70649b12a4e; python -B ops/server-reliability/test-phase1a-contract.py; powershell.exe -NoProfile -File ops/server-reliability/test-phase1a-group.ps1
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = ops/server-reliability/phase1a-runtime-admission.json and its 30 exact SHA256 evidence pointers
DEBUG_TOOL_CHECK = PASS sha256:ed1860731b37830b
