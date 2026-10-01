# G8L-31 Phase1A 正式契約 source report

日期：2026-10-01。Owner：原 G8L-31 視窗。
PC contract decision：`9f0584cb-da3c-4be6-865b-0234c6acf7c8`。
Accepted engineering base：`67045150e36df92299b98321c9ae253128a04d16`。
Source branch：`codex/g8l31-adoption-readiness-v1`。

本棒完成 source、隔離契約驗證與 Git checkpoint，停在 `STOP_FOR_PC_SOURCE_ACK`。
`INSTALL_AUTHORIZED = NO`，`PRODUCTION_MUTATION_AUTHORIZED = NO`。
本報告所屬 Git checkpoint 的 exact SHA、fresh remote exact 與 clean readback 由 PC return 提供；避免把自身 commit SHA 寫入同一 commit。

## 唯一 machine contract 與檔案

`ops/server-reliability/phase1a-formal-contract.json` 為政策數值、正式身分、版本、artifact hashes、路徑、TLS、ACL、PerfMon、shadow 與 rollback 的唯一資料來源。
Schema：`ghost-island.phase1a-formal-contract.v1`。
Manifest SHA256：`1fcda98aac0e52bf5f4012ca8472e11a73be5d4b9413405edfa56a408ec6a468`。

| 檔案 | 職責 |
| --- | --- |
| `phase1a-formal.py` | 讀 manifest，產 config/XML，驗證現有 crypto，建立或驗證 PKI，stage、guard、acceptance、owned rollback |
| `phase1a-formal-acl.ps1` | PS5/.NET Framework protected DACL，精確 owner/grants 與 SDDL readback |
| `phase1a-formal-install.ps1` | 預設 DRY_RUN；未來授權時建立 installer-owned receipt chain 與精確 SCM/group 操作 |
| `test-phase1a-formal.py` | 隔離 PKI、render、drift、guard、stage、partial failure 與檔案 rollback 矩陣 |
| `test-phase1a-formal-policy.ps1` | 隔離 WinSW 真實 SCM、虛擬服務 token、failure-none 與清理矩陣 |
| `phase1a-formal-policy-dummy.cs` | disposable payload，輸出存取結果並以 exit 23 驗證 generation count |

上述檔案位於 `ops/server-reliability/`。既有 runtime harness 與 accepted SCM helper 保持原用途。
Renderer 使用 JSON 作為 upstream YAML parser 可接受的 config representation；使用既有 `promtool check config` 驗證，無新增 YAML package。

## 沿用的 upstream patterns

| Primary source | 本棒採用的語義 |
| --- | --- |
| [WinSW v2.11.0 XML](https://raw.githubusercontent.com/winsw/winsw/v2.11.0/doc/xmlConfigFile.md) | `Automatic`、明寫 `onfailure action="none"`、虛擬服務帳號、`allowservicelogon=false`、size-based log rotation |
| [WinSW v2.11.0 XmlServiceConfig](https://raw.githubusercontent.com/winsw/winsw/v2.11.0/src/WinSW.Core/Configuration/XmlServiceConfig.cs) | `none` 對應 SCM failure action type 0；實際 SCM readback 驗證，無 restart/reboot/command |
| [exporter-toolkit v0.15.0 web config](https://raw.githubusercontent.com/prometheus/exporter-toolkit/v0.15.0/docs/web-configuration.md) | file-based server/client CA、`RequireAndVerifyClientCert`、TLS12 |
| [Prometheus v3.15.0 config](https://raw.githubusercontent.com/prometheus/prometheus/v3.15.0/docs/configuration/configuration.md) | scrape `tls_config` 指定 CA/cert/key、`insecure_skip_verify=false`、`min_version=TLS12` |

未增加 service manager、TLS protocol、certificate daemon、recovery supervisor 或新依賴。

## PC 鎖定的服務與模式

正式 root：`C:\ProgramData\GhostIsland\reliability\phase1`。本棒未建立此 root。

| Role / version | 正式服務與虛擬帳號 | Listener |
| --- | --- | --- |
| windows_exporter 0.31.8 | `NT SERVICE\GhostIslandObservabilityWindowsExporter` | `127.0.0.1:9182` |
| blackbox_exporter 0.28.0 | `NT SERVICE\GhostIslandObservabilityBlackbox` | `127.0.0.1:9115` |
| Prometheus 3.15.0 | `NT SERVICE\GhostIslandObservabilityPrometheus` | `127.0.0.1:9090` |

Wrapper：WinSW 2.11.0，沿用已接受且 hash 固定的本機 artifact。三個 exact service SID 存於 manifest；程式依服務名稱推導 SID 並比對。
每個 service root 下為 `app/`、`data/`、`logs/`。App 包含 wrapper.exe/XML、native payload、web.yml；Blackbox 與 Prometheus 各有自身 config。

三服務均 `Automatic`、`onfailure=none`、無 SCM dependencies。安裝與啟動順序為 Exporter、Blackbox、Prometheus；停止與 uninstall 為反向。
本棒僅驗 SCM Auto 與 XML Automatic，`HOST_REBOOT_BEHAVIOR = CONFIG_CONTRACT_ONLY`，未 reboot 主機。
非零退出測試在各 disposable service 的三秒觀察期內均 generation=1、restart=0。

Metrics/probes 開啟；notifications、auto recovery、Native restart、DB restart、gameplay mutation 關閉。
無 firewall 操作。Grafana `PHASE1B_DEFERRED`；Backup `HOLD`；Restore `NOT_RUN`。

Exporter collectors exact6：cpu、memory、logical_disk、net、process、service。
沿 accepted process/service allowlist，禁用 process cmdline；Prometheus `labeldrop=^cmdline$`。
五個 target 包含 Windows metrics、固定 login/char/map TCP probes 與 Admin loopback status HTTP 403 probe。
Scrape 30 秒、timeout 5 秒；retention flags 為已接受 `7d`、`2GB`，normalization 為 `1w / 2GiB`。
Prometheus lifecycle/admin/remote-write receiver 關閉，無 alert rule 或 Alertmanager。

## PKI hierarchy、paths 與 ACL

現有能力 exact readback：`C:\Python311\python.exe`，Python `3.11.4`、cryptography `46.0.3`。
來源 `EXISTING_ALREADY_PRESENT`，未 pip/winget/choco/npm install、未下載 OpenSSL。
Python 僅用於 bounded install-time materialization；三個 runtime payload 均為已接受 native executables，無 Python runtime dependency。

RSA 2048；CA validity 1825 天、leaf 365 天、not-before skew 5 分鐘。
三組獨立 CA：server trust、Prometheus client trust、operator trust。三張 service server leaf 由 server CA 簽發，僅 serverAuth、SAN exact `127.0.0.1`。
Prom scrape client 由 Prom-client CA 簽發，僅 clientAuth；operator client 由 operator CA 簽發，僅 clientAuth。
Exporter/Blackbox server 僅信任 Prom-client CA；Prometheus API 僅信任 operator CA。

| 路徑，relative to formal root | 用途與服務權限 |
| --- | --- |
| `pki/trust/{server,prom-client,operator}-ca.pem` | public CA cert，限必要 service READ；operator CA 僅 Prometheus 需要 |
| `pki/ca-private/{server,prom-client,operator}-ca.key` | 三 CA private keys，僅 SYSTEM/Administrators FullControl |
| `pki/servers/{winexp,blackbox,prom}/server.{pem,key}` | 各 service 獨立 server pair；private key 僅自己的 SID READ |
| `pki/prom-client/client.{pem,key}` | Prom scrape identity；僅 Prometheus SID READ |
| `operator/client.{pem,key}` | operator query identity；僅 SYSTEM/Administrators |
| `receipts/` | public identity/hash/ACL、installer evidence；僅 SYSTEM/Administrators |
| `<service>/app/` | own SID ReadAndExecute，config write denied |
| `<service>/{data,logs}/` | own SID Modify，其餘 service 無授權 |

全部 protected DACL、owner Administrators、SYSTEM/Administrators FullControl，服務權限為明列 allow ACE；cross-role 與 ordinary restricted token 的有效存取均實測拒絕。
建立 private material 前先保護 parent directories。無 LocalMachine/CurrentUser Root store 安裝；TLS 使用明確 file paths。

PKI 僅三種正常判定：`CREATE_NEW_EXACT`、`REUSE_EXISTING_EXACT`、`HARD_STOP_DRIFT`。
Reuse 驗 cert/key match、RSA、subject/issuer/signature、CA constraints、單一 EKU、SAN、有效日期、固定 validity、expected paths、receipt hashes、roles 與 exact SDDL。
Partial、foreign file、issuer/key/SAN/EKU/expiry/ACL/hash drift 立即拒絕，無覆寫。
`verify-pki` 為唯讀，缺 material 不會建立。
Rotation 僅 `EXPLICIT_FUTURE_OPERATION`；receipt 輸出 notBefore/notAfter/daysRemaining，expired 會拒絕。

PKI receipt 保存 materialization_id、mode、public cert SHA256、public-key identity hash、private-file SHA256、subject/issuer、SAN/EKU、validity、ACL SDDL/hash、逐檔 ownership、trustStoreMutation=false。
Intent、failure、normal receipt 均無 PEM、private key bytes 或 base64 secret。生成材料僅在 ignored 隔離 roots，Git 僅保存邏輯與政策。

## 未來正式 installer 與 rollback

預設 `DRY_RUN`，`-Execute` 缺 source-defined exact flag 時在任何 guard/write 前拒絕。
未來 PC 正式授權的 invocation 還須 source origin、branch、clean tracked tree 與 GitHub exact SHA。
本棒僅執行 DRY_RUN/authorization-denial path，未執行 formal mode。

未來 sequence：

1. Fresh serialization/product guard、source identity、exact crypto/artifact capability。
2. SCM、EventLog source、ports、group membership preimage。存在 partial failure receipt、foreign/unreceipted root、unowned group/service 即停止。
3. 對已有 root/PKI/stage 先做唯讀 exact verification。完整 accepted 三服務可唯讀 reuse；partial service set 不自動接管。
4. 建立 maintenance-only transaction evidence，exclusive-write preimage 與 plan。
5. 建立或 exact reuse PKI；stage 14 個 static config/binary files，exclusive create/hash/ACL receipt。
6. 每個 service install 前重新 guard，先落 own-name/path intent，再 WinSW install、SID type/readback。
7. PerfMon group `S-1-5-32-558` fresh preimage，僅加入 exporter SID，保存 intent/post-readback。
8. installed receipt，依序 start，各階段 guard/readback。
9. Operator cert 查 Prometheus，bounded 95 秒 acceptance：五 targets UP、四 probe_success=1、CPU series 非空、stored nonempty cmdline=0；另驗 loopback listener/payload PID exact。
10. acceptance receipt 及其 hash，再寫 accepted-install marker。完成即保護 accepted material。

Rollback 先驗 contract/root、manifest exact service names/SIDs/paths、exact exporter group SID 與 preimage ownership、逐檔 ownership/hash/ACL，再停止自己的服務；PID/process 必須消失。
依 reverse order stop/uninstall own services，清理本次新建 own EventLog source。
PerfMon 僅移除自己的 SID，保留 foreign members；foreign add/remove drift 記錄 hard stop。
最後重新驗全部 owned file hash/ACL，整組通過才 exact unlink `CREATED_THIS_INSTALL`。
Reuse PKI/stage、historical TSDB、data、logs、receipts/evidence 與空目錄均保留；無 recursive purge。
Partial PKI/stage failure 保存已完成檔案的 hash/ACL ownership receipt，隔離注入失敗已驗實際 exact deletion。
Acceptance 已落盤的安裝禁止一般 rollback；future uninstall/purge/rotation 需另行 PC 決策。

## Serialization 與 successor guard

只讀 canonical Production state、lease/pending/競爭 deploy lock、bounded transaction directories/journals/claim basenames、final/closure receipts 與 formatter hash。
要求 latest transaction FINALIZED/FAILED_CLOSED、lease released/absent、pending absent、drift CLOSED、executor claim absent。
任何新 APPLIED、非 terminal、unknown handoff/claim、改動中的 directory/state/receipt 都阻擋。

沿 canonical `3bf5b5d1a437ec70ae897d47d3ab85adaf951c6a:ops/ro-stack/krm-executor-contract.mjs:assertNoLiveTransaction` 既有歷史 journal 語義。
十份已存在 APPLIED/ABORTED historical journals 以 exact path/status/hash 固定在 manifest，變動即阻擋；不將新 APPLIED 認為 terminal。
FAILED_CLOSED 驗 canonical closure receipt binding/hash 與 terminal identity，不修改 KRM authority。

Current product 必須具備 GitHub-first final receipt lineage；驗 current deploy id、web SHA、journal/final/closed receipt 綁定與 hashes。
Formatter `ops/ro-stack/dashboard-db.mjs` SHA256 `8f85743c85d8ed723963784581a892328039a9fc36635e5acd939ec0b95a53f7` 必須存在。
允許保留該能力的後續合法 successor；新 formatter hash 需 future PC-reviewed override，無固定 G93 deploy_id forever。

本棒 DRY_RUN fresh readback：product `G93_V2_FORMATTER_20261001T030840Z_371d7b58`、FINALIZED、lease ABSENT、pending null、drift CLOSED、bounded canonical executor claim NONE。
State SHA256：`58936a08e5343400d2c3d6bf001c4672ef8d9299bfd9759513cca016c6715630`。
此 readback 僅為 source guard 證據；future install 必須重新讀取。

## 驗證結果與證據

| Evidence layer | 結果 | 範圍 |
| --- | --- | --- |
| 新 PKI/contract/stage/guard/rollback matrix | 64/64 PASS | Fresh/reuse、partial pair、issuer/key/SAN/EKU/expiry/foreign/ACL drift、promtool、五 TLS targets、guard、partial failure、all-or-nothing file rollback、exact group/service rollback ownership |
| 新 disposable formal-policy SCM/security matrix | 41/41 PASS | 三服務 Auto/account/SID、failure none、無 dependency、真 token key ACL/config write denial/data/log write、exit23 不 restart、reverse uninstall、residual 0 |
| 既有 source regression | 15/15 PASS | Python contract 8，加 pure group plan 7；既有 source 未改動 |
| 既有 accepted 全 runtime suite | RETAINED 41/41 | 沿 base，不重跑，本棒新 policy 41 與此套分開 |
| Formal installer syntax/default/unauthorized path | PASS | AST parse、唯讀 DRY_RUN、缺 explicit flag 拒絕 |
| Formal Production installation | NOT_RUN | 本棒無授權 |
| Actual host reboot | NOT_RUN | CONFIG_CONTRACT_ONLY |

隔離 roots 均位於本 worktree 的 `.local/observability/`：contract matrix 為 `formal-db943efd5bf146029399d931b652483f`，disposable SCM/security 為 `formal-043507ea3455450fab0d4e405d6338a6`。
完整 worktree：`C:\Users\Administrator\.codex\worktrees\g8l31-adoption-readiness\terminal-arpg`。
以下 receipt 僅含 public proof；fixture private material 不在 Git。

| Isolated root | Receipt | SHA256 |
| --- | --- | --- |
| `formal-db943efd5bf146029399d931b652483f` | `receipts/pki-test-result.json` | `2c0b2e95b7318792bfae676d2d05eca7d147223d67daf50f162394a52c967192` |
| `formal-043507ea3455450fab0d4e405d6338a6` | `receipts/policy-test-result.json` | `7f772cc60a3313b34e8b1962c11392e9fc06160570fee80286474d73aa22cb86` |

真實三個 disposable service 與 process/EventLog source residual=0。Formal service/root/PKI/PerfMon member=0。
LocalMachine/CurrentUser Root stores pre/post hash unchanged；private-output scan PASS；Production read-only，無 mutation。

執行命令：

```text
C:\Python311\python.exe -B ops/server-reliability/test-phase1a-formal.py --execute
powershell.exe -NoProfile -File ops/server-reliability/test-phase1a-formal-policy.ps1 -Execute -Root .local/observability/formal-043507ea3455450fab0d4e405d6338a6
C:\Python311\python.exe -B ops/server-reliability/test-phase1a-contract.py
powershell.exe -NoProfile -File ops/server-reliability/test-phase1a-group.ps1
powershell.exe -NoProfile -File ops/server-reliability/phase1a-formal-install.ps1
```

## 已知限制與維持的邊界

1. Formal installer orchestration 尚未在正式 root/services 執行；證據為 source/default denial 與隔離元件/SCM/security/file rollback。正式安裝後仍需 fresh exact acceptance。
2. Fresh guard 只觀察 bounded canonical files，無 KRM lease/claim/CAS。讀取完成後的跨工作線競爭，須由 PC single-owner serialization 保護。
3. Exact execution flag 為操作意圖 fence，無簽章 PC receipt。正式 invocation 仍須另有 PC 明確 install authorization。
4. Receipt/fsync 支援正常錯誤的 owned cleanup；power-loss/process-kill 自動恢復未驗。本 V1 保留 interrupted/unreceipted/ACL-drift evidence 並停止，無自動修復、盲目覆寫或 purge。
5. Key/file 的 hash/ACL 改變時 rollback 停止並保留 bytes；這是安全停止結果。無法完成 cleanup 時不宣稱零殘留。
6. 非零 exit 的 no-restart 是 bounded 三秒觀察與 SCM action type 0 readback；主機重開、長時間壓力、future rotation/revocation 尚未驗。
7. Crypto/artifacts 來源為已接受本機 cache；fresh checkout 可重建邏輯，正式執行前仍需取得 exact pinned artifacts 與相同已存在 crypto 能力；不自動安裝依賴。
8. 原 admission exporter/mTLS/TSDB evidence 沿 base 保留；本棒無新增 Production runtime PASS，無 Native/DB/Dashboard/gameplay 修改。

## Worker return

```text
WORKLINE = G8L-31
BASE = 67045150e36df92299b98321c9ae253128a04d16
FORMAL_CONTRACT_SOURCE_SHA = SEE_EXACT_PC_CHECKPOINT_RETURN
FORMAL_BRANCH = codex/g8l31-adoption-readiness-v1
FORMAL_CONTRACT_SCHEMA = ghost-island.phase1a-formal-contract.v1
FORMAL_ROOT = C:\ProgramData\GhostIsland\reliability\phase1
FORMAL_SERVICE_NAMES = GhostIslandObservabilityWindowsExporter, GhostIslandObservabilityBlackbox, GhostIslandObservabilityPrometheus
STARTMODE = Automatic
ON_FAILURE = none
SERVICE_DEPENDENCIES = none
HOST_REBOOT_BEHAVIOR = CONFIG_CONTRACT_ONLY
AUTO_RECOVERY = OFF
PKI_MATERIALIZER = EXISTING_PYTHON_3.11.4_CRYPTOGRAPHY_46.0.3_INSTALL_TIME_ONLY
PKI_RUNTIME_DEPENDENCY = NONE
PKI_NEW_DEPENDENCY_INSTALLED = NO
CA_VALIDITY_DAYS = 1825
LEAF_VALIDITY_DAYS = 365
TRUST_STORE_MUTATION = NO
PKI_CREATE = PASS_ISOLATED
PKI_REUSE = PASS_ISOLATED
PKI_DRIFT_FAIL = PASS_ISOLATED
KEY_ROLE_SEPARATION = PASS_ACTUAL_DISPOSABLE_SERVICE_TOKENS
ACL_TESTS = PASS_CONFIG_DENY_DATA_LOG_ALLOW_CROSS_ROLE_DENY
PERFMON_CONTRACT = EXACT_OWN_SID_PREIMAGE_REMOVE_OWN_PRESERVE_FOREIGN
PROMETHEUS_TLS_CONFIG = PASS_PROMTOOL_FILE_BASED_TLS12_VERIFY_ENABLED
LOOPBACK_BINDINGS = PASS_RENDERED_CONFIG_127.0.0.1_ONLY
FORMAL_INSTALL_DEFAULT = DRY_RUN
SERIALIZATION_GUARD_CONTRACT = PASS_READ_ONLY_NO_KRM_MUTATION
ROLLBACK_CONTRACT = PASS_ISOLATED_OWN_HASH_ACL_REUSE_DATA_EVIDENCE_PRESERVED
PKI_TESTS = 64/64_PASS_CONTRACT_MATRIX
SERVICE_POLICY_TESTS = 41/41_PASS_NEW_DISPOSABLE_POLICY_MATRIX
SECURITY_TESTS = PASS_ACTUAL_TOKEN_KEY_ROLES_AND_CONFIG_WRITE_DENIAL
EXISTING_REGRESSION = 15/15_PASS_SOURCE_ACCEPTED_RUNTIME_41_RETAINED
FORMAL_ROOT_CREATED = NO
FORMAL_CERT_CREATED = NO
FORMAL_SERVICE_CREATED = NO
PERFMON_FORMAL_MEMBER_ADDED = NO
PRODUCTION_MUTATED = NO
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = observability-phase1a-formal-contract
DEBUG_TOOL_GAP_ID = GAP-G8L31-PHASE1A-FORMAL-CONTRACT
DEBUG_TOOL_COMMAND = C:\Python311\python.exe -B ops/server-reliability/test-phase1a-formal.py --execute; powershell.exe -NoProfile -File ops/server-reliability/test-phase1a-formal-policy.ps1 -Execute -Root .local/observability/formal-043507ea3455450fab0d4e405d6338a6
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/observability/formal-db943efd5bf146029399d931b652483f/receipts/pki-test-result.json sha256:2c0b2e95b7318792bfae676d2d05eca7d147223d67daf50f162394a52c967192; .local/observability/formal-043507ea3455450fab0d4e405d6338a6/receipts/policy-test-result.json sha256:7f772cc60a3313b34e8b1962c11392e9fc06160570fee80286474d73aa22cb86
FORMAL_CONTRACT_SOURCE_READY = YES
INSTALL_AUTHORIZED = NO
READY / DONE = SOURCE_READY / G8L31_NOT_DONE
NEXT = STOP_FOR_PC_SOURCE_ACK
```
DEBUG_TOOL_CHECK = PASS sha256:26d6a8fc4b4f3627
