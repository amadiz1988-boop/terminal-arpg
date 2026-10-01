# Project Slimming Tool V1 續作狀態

WORKLINE = G8L-99 / PROJECT_SLIMMING_TOOL_V1
CURRENT_PHASE = SEMANTIC_REPORT_RETURN / DYNAMIC_CLOSURE_BOUNDARY
LAST_GOOD = 原 structural scanner 23/23、G97 56/56
CURRENT = pinned analyzers 與七類 positive adapters 已執行；候選 ledger 已產出
FIRST_BROKEN_TRANSITION = positive references → complete dynamic/Native/build closure
ROOT_CAUSE = runtime string/config/RO lookup、歷史權威與 affected removal baseline 尚未閉合
MINIMAL_FIX = isolated pinned analyzers、既有 parser、保守分類與 hash-bound evidence
REMOTE_REF = refs/heads/codex/g8l99-project-slimming-v1
REMOTE_SHA = f4d4120d8a7c95e839257267ebc14d087a299cea
REMOTE_EXACT_SHA = PASS; fresh fetch verified; clean initial worktree
CONTINUATION_BRANCH = codex/g8l99-semantic-analysis
GIT_CHECKPOINT = 本文件所在續作 commit；完整 SHA 於交回訊息列出
KNIP_VERSION = 6.39.0 / ISC
KNIP_RUN = PASS; corrected config; exit 1 with valid findings JSON
KNIP_FINDINGS = 475; files 112, dependencies 20, devDependencies 15, exports 282, types 6, duplicate exports 1, unlisted 32, binaries 7
JSCPD_VERSION = 5.4.0 / MIT
JSCPD_RUN = PASS; strict and weak outputs separate
JSCPD_CLONE_GROUPS = strict 1146 pairs; weak 13248 pairs; not unique group sum
DYNAMIC_ADAPTERS = 7 / 7 positive adapters implemented and run
DYNAMIC_COVERAGE = PARTIAL; 28020 positive edges, 44480 unresolved observations
DEPENDENCIES_USED = 23 source-demand USED; 2 PROTECTED_TOOLING
DEPENDENCIES_HIGH_UNUSED = 0
DEPENDENCIES_UNKNOWN = 15
EXACT_DUPLICATE_GROUPS = 276
TRUE_DUPLICATE_CANDIDATES = 0
PATH_REQUIRED_DUPLICATES = 276 conservative policy holds
ASSET_REACHABLE = 5601 positive source references; live use NOT_PROVEN
ASSET_DYNAMIC = 0
ASSET_NO_REFERENCE = 0
ASSET_UNKNOWN = 294
CODE_HIGH_CONFIDENCE = 0
CODE_MEDIUM = 0
CODE_LOW = 0
CODE_UNKNOWN = 5952
PROTECTED_HITS = 3444 distinct records with analyzer or SHA duplicate findings
PROTECTED_RECORDS = 12221
SIMULATED_REMOVAL_BATCHES = 0; no HIGH candidates
SIMULATION_PASS = 0
SIMULATION_FAIL = 0
PC_SAFE_REMOVAL_REVIEW_CANDIDATES = 0
HIGH_CONFIDENCE_REMOVAL_BYTES = 0
EXECUTOR_ENABLED = NO
FILES_DELETED = 0
FILES_MOVED = 0
DEPENDENCIES_REMOVED = 0
PRODUCTION_TOUCHED = NO
GIT_HISTORY_REWRITTEN = NO
TESTS = scanner 23/23; semantic adapters/classifier/protection/duplicates 17/17 PASS
G8L97_REGRESSION = 56/56 PASS; local Browser fixture positive 3, navigation 1, expected stale projection FAIL detected
LIVE_ACCEPTANCE = TOOL_LOCAL_BROWSER_FIXTURE_PASS; PRODUCT / PRODUCTION / REMOVAL_ACCEPTANCE NOT_RUN
SHARED_REGISTRY_STATUS = BLOCKED_BY_FOREIGN_UNTRACKED_WORK; user-reported boundary preserved, shared registry not repaired or re-certified
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A; offline source inspection only
READY / DONE = NO / NO; readonly analysis report available; removal blocked
PROJECT_CONTROL_ACK_RECEIVED = NO
LINEAR_ISSUE = https://linear.app/g8land/issue/G8L-99

## 本次交付

既有四份報告已補續作紀錄。完整判定見 [語意分析報告](project-slimming-semantic-analysis.md)，可攜資料見 [bounded summary](project-slimming-semantic-summary.json)。機器 ledger、parser observations、dynamic graph 與 evidence 留在 `.local/project-slimming/semantic-v1/verified-final/`；容量沿用原 inventory，physical reclaim 未量測。

FILES_CHANGED = semantic CLI、tools/parser/adapters/policy/report、17 項 tests、toolchain pins、debug registry、reuse registry/gate、四份更新報告與兩份新增摘要報告

本輪 HARD STOP 已到 dynamic adapter 無法安全判定的邊界。維持原 owner，未執行正式或模擬移除，未取得 durable PC ACK。後續需指定 bounded runtime/config/manifest authority 與對應 baseline，才可重新審查候選；目前無第一批 removal 申請。

## Debug evidence

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = project-slimming-scanner-v1, project-slimming-semantic-v1
DEBUG_TOOL_GAP_ID = GAP-G8L99-STRUCTURAL-SCAN
DEBUG_TOOL_COMMAND = node scripts/project-slimming-semantic.mjs --resume .local/project-slimming/semantic-v1 --sandbox .local/project-slimming/tool-sandbox --knip-run knip-corrected --report-name verified-final
DEBUG_TOOL_RESULT = BLOCKED
DEBUG_TOOL_EVIDENCE = .local/project-slimming/semantic-v1/verified-final/evidence.json; docs/project-control/project-slimming-semantic-summary.json; semantic coverage and safe removal remain blocked
DEBUG_TOOL_REGISTRY_SCOPE = ISOLATED_G8L99_CHECKPOINT

GAP-G8L99-SEMANTIC-COVERAGE 保持 OPEN。工具報告可檢查，不代表移除准入 PASS。

DEBUG_TOOL_CHECK = PASS sha256:f6c68d0bda168b3c
