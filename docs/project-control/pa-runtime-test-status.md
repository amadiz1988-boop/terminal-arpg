# G8L-93 PA Runtime source return

PA_RESEARCH_REPORT = docs/project-control/pa-runtime-test-research.md
CURRENT_PHASE = PA_RUNTIME_MODEL_READY / SOURCE_CANDIDATE_REVIEW
PARENT = G8L-97；原 owner 保留；PC canonical cutover ACK 尚未取得
EXISTING_CAPABILITIES = farm state/model/seed/shrinking/replay/command/Supply A–F 保留
EXTERNAL_FINDINGS = FoundationDB/Temporal/Akka/fast-check 方法；G8L97 upstream 研究沿用；無安裝
PA_COMMUNICATION_CONTRACT = Web→API→PA→rAthena→receipt/event→readback→Web/DOM，三層權威分開
AUTHORITATIVE_STATE_MODEL = 21 Native enum + orthogonal control/epoch/revision/generation/supply/target/map
STATE_COUNT = 27 verification states；Native enum 21
TRANSITION_COUNT = 118 verification edges，包含 7 expected reject edges；非完整 Native transition census
INVARIANTS = 供給即時/no-new-combat、wing、readback、target binding、effect/kill 去重、stop/yield、Web freshness；缺資料 BLOCKED
COMMAND_SEMANTICS = submit once；CONFIRMED/REJECTED terminal；REJECTED side effect fail
UNCERTAIN_HANDLING = 保留 commandId，查原結果；不重送
DUPLICATE_PROTECTION = intent/command/effect/death identity 與 delivery dedupe 分開
TRACE_SCHEMA = schemas/unified-test/pa-trace.schema.json；digest/binding/producer order，L3 only
SERVER_TIME_MODEL = combat DB UTC write timestamp + runtime/epoch/sequence；decision timestamp/跨時鐘延遲仍 GAP
REPLAY = 可執行純離線 oracle，historical/source evidence 不提升為 live PASS
SHRINKING = 既有 bounded shrinker；相同 failure signature，保留決策與 projection 前置
FAULT_INJECTION = DROP/DUPLICATE/REORDER/STALE_PROJECTION 可執行；20 項 fault matrix 已設計，runtime faults NOT_RUN
RESTART_RECOVERY = 新 epoch 需 attach/readback，pending command 不重送；離線 invariant，實際 restart NOT_RUN
PLAYER_INTERRUPT = authoritative fence、yield、explicit reauthorisation 契約；實際競態 NOT_RUN
LONG_RUN_SOAK = 60s/10min/1h/6h/24h profiles；摘要工具可測 stuck/session/target lease；真實 soak NOT_RUN
PERFORMANCE_METRICS = 同 clock-domain P50/P95/P99 + count；跨 domain NOT_MEASURED；CPU/recovery loop/oscillation 監控待實作
AUTOFARM_MODULE = PA_RUNTIME adapter 匯入既有 A–F plan；83/57/40 suite 與 matrix/fixture/replay 原始 blob 未變
SUPPLY_MODULE = 501 mandatory、min20/max100、21/20 NO、19/0 YES、lowHP delay0、built-in wing 原規則保留
DEDICATED_FIXTURE = 設計/guard 保留；未擴 Native admission，未建立帳號；GAP-1 OPEN
BROWSER_E2E = Desktop1440/Mobile390/360 contract 與 hook 已定義；PLAYER real Browser NOT_RUN
WEB_PROJECTION_CONTRACT = pure oracle 可攔 stale、wrong mode/map/session/generation；無 UI 改版
G8L97_INTEGRATION = 同 executor 的 PA_RUNTIME adapter；1.1.0 candidate，schema V1 相容；canonical cutover PENDING_PC_ACK
EXTERNAL_DEPENDENCIES = NONE_ADDED
TESTS = PA module 48/48 PASS；共用 executor 37/37 PASS；reuse gate PASS；L3 CLI prototype PASS，dry-run NOT_RUN
NEGATIVE_PROOF = 注入 stale projection 後 same executor 回 FAIL / WEB_FRESHNESS，.local/g8l93-pa-runtime-source/negative-final/report.json
REGRESSION = 六個既有 Auto Farm/Supply/replay 檔案 Git blob identity PASS；未重跑既有83/57/40
PRODUCTION_TOUCHED = NO
LEASE_ACQUIRED = NO
GIT_CHECKPOINT = containing commit；完整 SHA 與 push verification 收於本機 receipt 與 Linear milestone
BRANCH = codex/g8l93-pa-runtime-verification
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS；純 module 沿用 PA/rAthena，不新增 runtime/autonomy
SOURCE_CANDIDATE_READY = YES
READY / DONE = NO / NO；Native fixture/trace、真實 Browser/closed loop/soak 與 PC ACK 未完成

## 可重現與證據

預設 `node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-runtime.test-spec.json` 只產生 NOT_RUN plan。加 `--observe` 執行此 L3 spec；所有 PA_RUNTIME operations 都是本機純模型或檔案讀取，沒有 auth/DB/HTTP/game mutation。既有平台 live mutation admission 保持原設定。

本 checkout 的 `.local/g8l93-pa-runtime-source/dry-final/report.json`、`model-final/report.json` 記錄 dry-run 與 L3 結果，執行 source digest `a13e1ff5e17edf09a05a85a1e4b1ddff31e0cfe5dda5c7bf05c8d31fc0f95a88`，spec digest `bedde432b3f5d6b3367d3ecd7baac287db9634b72483578c0fab888d6a4cd7e2`。這是未提交工作樹的完整 executor dependency hash；最終 Git SHA 另由 checkpoint receipt 綁定。Native/product deployed SHA 均未偽填。

Migration 先合併 G8L97 `1485db13` 與 G8L93 `49b43c0b`，保留兩個 parent。只有 registry 同區塊新增項衝突，兩側條目完整保留；其餘變更皆逐檔對照已知 parent blob。新增 PA patch 隨後獨立 commit，可單獨審查。共享 checkout 與 Native source 均未寫入。

## Debug evidence

LAST_GOOD = G8L93 49b43c0b source receipt + G8L97 1485db13 platform
CURRENT = research/model/trace/replay/fault/projection source prototype through one executor
FIRST_BROKEN_TRANSITION = live dedicated fixture admission / authoritative first-cycle producer missing
ROOT_CAUSE = current legal transport does not supply dedicated setup/restore and decision-cycle evidence
MINIMAL_FIX = scoped PA pure adapter, evidence model and negative regressions; authority extension remains OPEN
FILES_CHANGED = PA module/spec/schema/research/status, exact G8L97 adapter/version hooks, registry/reuse records
LIVE_ACCEPTANCE = NOT_RUN
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = pa-runtime-verification-v1, unified-test-platform-v1
DEBUG_TOOL_COMMAND = node --test scripts/test-pa-runtime-verification.mjs; node --test scripts/test-unified-test-platform.mjs; node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-runtime.test-spec.json --observe --origin http://127.0.0.1:1 --out .local/g8l93-pa-runtime-source/model-final
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/g8l93-pa-runtime-source/model-final/report.json; .local/g8l93-pa-runtime-source/dry-final/report.json; source tests and six-file Git blob migration checks
DEBUG_TOOL_CHECK = PASS sha256:a7a5308ed340dbc3
