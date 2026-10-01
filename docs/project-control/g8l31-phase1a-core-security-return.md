# G8L-31 Phase1A core security return

WORKLINE = G8L-31
BASE = 6442cdeea656f3248f364dd00f9c641ea7c623be
CURRENT_PHASE = PHASE1A_CORE_RUNTIME_SECURITY / WAITING_DECISION
LAST_GOOD = PC accepted WinSW provenance/SCM/rollback and restore source fixture; retained without rerun
CURRENT = Blackbox direct mTLS and Prometheus isolated runtime PASS; exporter counter admission BLOCKED
FIRST_BROKEN_TRANSITION = NT SERVICE exporter start -> cpu collector PDH initialization
ROOT_CAUSE = Service token lacks performance-monitor group; PDH cannot read counter names. Sufficiency of a minimum permission correction remains untested.
MINIMAL_FIX = Correct raw cmdline gate and stored labeldrop; implement isolated real-service runtime/ACL/readback/cleanup harness. OS performance permission correction awaits bounded authorization.

## 本輪判定

| 項目 | 結果 |
| --- | --- |
| WINDOWS_EXPORTER_SERVICE_SID | PASS，SCM 啟動子程序實際 NT SERVICE token；payload 在 CPU collector 初始化失敗退出 |
| WINDOWS_EXPORTER_COLLECTORS | BLOCKED，要求 exact6 保留，未降級或改用 LocalSystem |
| RAW_CMDLINE_LABEL_COUNT / RAW_NONEMPTY_CMDLINE_VALUES | NOT_MEASURED，本輪未產生 exporter metrics |
| WINDOWS_EXPORTER_MTLS | NOT_MEASURED，本輪 listener 未啟動 |
| PROMETHEUS_SERVICE_SID | PASS，啟動 token 與真實 Prometheus payload owner SID 相同 |
| PROMETHEUS_RUNTIME | PARTIAL，真實 TSDB、四路 Blackbox ingest/query PASS；Windows metrics 缺失 |
| PROMETHEUS_TARGETS | 四個 Blackbox transport UP，Windows target DOWN |
| PROMETHEUS_STORED_CMDLINE_LABEL_COUNT | NOT_MEASURED，windows_process_info 為空；空集合不計 labeldrop PASS |
| PROMETHEUS_CONFIG_WRITE_DENIED | PASS，服務 token 實際開啟寫入遭拒 |
| BLACKBOX_SERVICE_SID / BLACKBOX_MTLS | PASS，真實 payload owner SID 與啟動 token 相同 |
| BLACKBOX_ROLE_SEPARATION / BLACKBOX_FIXED_TARGETS | PASS，隔離服務 ACL 與 runtime 固定設定、四個探測結果均通過 |
| BLACKBOX_GATEWAY_REQUIRED / CADDY_STATUS | NO / NOT_REQUIRED_PHASE1A |
| GRAFANA | PHASE1B_DEFERRED，未啟動 |
| BACKUP_EXECUTION / RESTORE_EXECUTION | HOLD / NOT_RUN，目的端與 restore host 待使用者決策 |
| PHASE1A_INSTALL_READY / INSTALL_AUTHORIZED | NO / NO |
| FORMAL_SERVICES_INSTALLED | 0 |
| READY / DONE | NO / NO，未宣告 G8L-31 完成 |

機器可讀結論與 raw evidence SHA256 索引：[phase1a-runtime-admission.json](../../ops/server-reliability/phase1a-runtime-admission.json)。主驗證 run：`.local/observability/phase1a-1d13392f8cbb47b58359401d62c9a82f`，2026-10-01 11:17:31 Taipei 收尾。

## 權限斷點與所需決策

FACT：windows_exporter0.31.8 的服務啟動身分為 `NT SERVICE\GI_TEST_WINEXP_1d13392f8cbb47b58359401d62c9a82f`，token 有 SERVICE `S-1-5-6`，沒有 Performance Monitor Users `S-1-5-32-558`。本機該群組存在且目前沒有成員。CPU collector 的 `Processor Information(*)` 計數器回報無法讀取 counter/explain text，未進入 HTTP serving。

Microsoft 明定非互動登入讀取效能資料需要 performance-monitor 群組；同時指出群組本身須搭配物件 ACL。這確認目前服務缺少的最低存取條件；是否加入後足以支援六個 collector，仍為【資料不足，無法確認】。未把推論寫成已驗證修復，也未宣稱只有 LocalSystem 可用。[非互動帳號效能資料規則](https://learn.microsoft.com/en-us/windows/win32/perfctrs/limited-user-access-support)、[Performance security groups 與 ACL](https://learn.microsoft.com/en-us/windows/win32/perfctrs/restricting-access-to-performance-extension--dlls)

PC_DECISION_REQUIRED = YES
PROPOSED_BOUNDED_AUTHORIZATION = 僅將下一輪唯一 disposable exporter SID 暫時加入既有 Performance Monitor Users（S-1-5-32-558），事前保存 exact membership，完成後僅移除本輪新增成員並比對 preimage；重跑 exact6 collectors、raw 非空值0、mTLS、真實入庫 labeldrop 及 cleanup。
AUTHORITY_BOUNDARY = 本次指示第32節只列 test services / isolated dirs / isolated PKI / test ports；未列本機群組 membership mutation，因此本輪沒有加入群組或修改 registry/counter ACL/global policy。
CONTINUATION_STOP = 加入該單一群組後仍缺權限，保存精確錯誤再回 PC；保留 LocalSystem 禁令，禁止自行授與其他群組、LSA privilege 或全機 counter ACL。

## 已完成的隔離安全證據

1. 三個 payload 都是已准入 exact hash 的真實 binaries，使用 WinSW2.11、unique disposable SCM name、Manual start、no failure recovery。每輪最多三個服務；無第二套遊戲 runtime。
2. WinSW 啟動測試 launcher，以服務自身 token 執行檔案存取測試後啟動真實元件。Blackbox/Prom payload 的 CIM owner SID 再次比對；exporter token 在啟動前取得，未宣稱其持續運行。launcher 使用 process-only ExecutionPolicy，沒有修改持久化執行政策。
3. Prom SID 可讀自己的 client/server keys 與 config，不能讀 exporter/Blackbox/operator keys；Blackbox、exporter SID 無法讀 Prom client key。三者 config/app 寫入遭拒，data/log 寫入開啟成功。普通 restricted token 的七把私鑰讀取與三份 config 寫入均拒絕。SYSTEM/Administrators 保留可信維護 full control，此測試不宣稱防禦系統管理員。
4. Blackbox 只信 dedicated Prom-client CA；無憑證、不同 CA、過期 client、普通 HTTP 均拒絕。合法 client 對四個固定 targets 成功。Prom API 另信 operator CA，無憑證/錯誤/過期/HTTP 同樣拒絕；operator keys 對三個服務全部拒讀。CA 私鑰只存在測試主程序記憶體，未存檔或匯入 trust store。
5. 真實 Prometheus 以自己的 client key 抓取 Blackbox，query `probe_success` 回讀四個值皆1。login6901、char6122、map5122 均通；admin health 回 HTTP403，符合既有健康契約。這是 endpoint health 與 mTLS transport 證據，沒有延伸為玩家 Browser 功能 PASS。
6. Runtime config exact5 jobs、static only、remote_write/read 無設定。admin/lifecycle/remote-write-receiver flags=false；retention runtime 正規化為1w/2GiB，等同輸入7d/2GB。reload403、remote-write404、admin snapshot500加 exact `admin APIs disabled` 都實際驗證。最後一項是3.15.0 upstream disabled契約，普通500不算通過。[Prometheus3.15.0 原始碼](https://raw.githubusercontent.com/prometheus/prometheus/v3.15.0/web/api/v1/api.go)
7. Raw gate 已改為只拒絕非空 cmdline，stored gate 要求非空樣本且每筆都沒有 cmdline。Prom設定加入 labeldrop；exporter失敗使本輪 stored windows series=0，維持 BLOCKED。八項 source contract regressions 包含空標籤、非空及 escaped 值、混合洩漏、空入庫拒絕、入庫空標籤拒絕、有效入庫、disabled API exact response 與預設 dry-run。

## 資源基線與限制

25.074185秒觀察窗，CPU 取 CIM UserModeTime+KernelModeTime 差值，百分比以單核心時間計；記憶體是 PrivatePageCount。所有數字僅為短暫隔離基線，包含測試 API 流量，不投影長期 Production。

| 真實 payload | CPU time差 | 最後 private bytes | process write-transfer差 |
| --- | ---: | ---: | ---: |
| Blackbox | 0s（取樣計數差） | 24,637,440 | 596 bytes |
| Prometheus | 0.0625s，單核0.24926% | 82,550,784 | 3,235 bytes |
| windows_exporter | NOT_MEASURED，啟動即失敗 | NOT_MEASURED | NOT_MEASURED |

兩個 WinSW wrapper 最後 private bytes 合計40,148,992；兩個測試 PowerShell launcher 合計160,321,536，另列於JSON，不計作正式安裝成本。WriteTransferCount 包含程序I/O，不等於實體磁碟寫入；PHYSICAL_DISK_WRITE_BYTES=NOT_MEASURED。

TSDB data目錄 logical bytes由20,010至停機後52,778，差32,768；包括短期 WAL/檔案資料及測試用 write-proof，不是 retention 尺寸預估。網卡 Ethernet 收/送差884,131/1,057,603 bytes 為共享全機資料，不含 loopback，不能歸給此兩個元件。PER_PROCESS_NETWORK_BYTES=NOT_MEASURED；有保存實際loopback listener/connection快照。沒有為補數據擴增 ETW/global counter 權限。

## 回復、追溯與留存

TEST_SERVICES_CREATED = 24（8輪各3個唯一服務；另2次 preflight在install前失敗，建立0）
TEST_SERVICES_REMAINING = 0
SCM_RESIDUAL = 0
ACL_ROLLBACK = PASS_EXACT_PREIMAGE_ALL_8_RUNS
PORT_RESIDUAL = 0
PRODUCTION_TOUCHED = READ_ONLY_PROBES_AND_STATE_OBSERVATION / NO_MUTATION
NATIVE_RESTART = 0
DB_RESTART = 0
OPENKORE_RUNTIME = 0

第一輪 cleanup 的 inherited ACE 排序與原始SDDL不同，先修復精確DACL及auto-inherit旗標，再回讀相等；最初失敗receipt保留為 `cleanup-first-attempt.json`，更新後的 `cleanup.json` 與索引記錄正式修復結果。後續全部精確回復。原始 SetFileSecurity/auto-inherit 處理參考 [Microsoft ACL規則](https://learn.microsoft.com/en-us/windows/win32/secauthz/automatic-propagation-of-inheritable-aces) 與 [pciutils Win32 helper source](https://raw.githubusercontent.com/pciutils/pciutils/master/lib/win32-helpers.c)，沒有新增套件。

其餘 harness 缺陷在隔離範圍修正，包括PowerShell版本模組路徑、跨程序token讀取、服務腳本執行、retention值正規化及disabled API response判讀。跨程序token方式已移除，最終工具採服務自身測試，不改服務token DACL或全機privilege。最後一輪31項 runtime checks為28 PASS、3 FAIL，三個FAIL是 exporter payload、stored labeldrop、five transports UP；沒有其他測試例外或cleanup錯誤。

11:18:22 Taipei唯讀收尾：全部test與formal observability服務不存在、test PID/listener0、formal root不存在、Native/MariaDB PID與建立時間維持原基線。Production deployment-state SHA256維持 `0bcd0a1e0c227bd1c9e532d79abca149259de031a3923a107d1083d8ccbd788c`。C free222.999481GiB /23.397602%。隔離binaries/PKI/log/TSDB保留於ignored evidence root，不入Git，未自動刪除既有備份或封存副本。

FILES_CHANGED = Phase1A harness/config/security matrix/admission summary/registry/status/report only
TESTS = 8 source contract PASS; final real SCM runtime28 PASS/3 admission FAIL; 8 cleanup receipts PASS
LIVE_ACCEPTANCE = ISOLATED_RUNTIME_PARTIAL; Browser N/A for this admission; Production rollout NOT_RUN
GIT_CHECKPOINT = 本報告所在commit；最終訊息及Linear事件另記完整SHA
READY / DONE = NO / NO
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = observability-phase1a-runtime
DEBUG_TOOL_COMMAND = python -B ops/server-reliability/test-phase1a-runtime.py --execute; python -B ops/server-reliability/test-phase1a-contract.py
DEBUG_TOOL_RESULT = BLOCKED
DEBUG_TOOL_EVIDENCE = ops/server-reliability/phase1a-runtime-admission.json; immutable raw hashes and cleanup receipts
DEBUG_TOOL_GAP_ID = GAP-G8L31-PHASE1A-RUNTIME
DEBUG_TOOL_CHECK = PASS sha256:9f6ebe84cb02b83b
