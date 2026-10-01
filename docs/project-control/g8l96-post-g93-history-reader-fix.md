# G8L-96 Post-G93 History Reader Compatibility Fix

WORKLINE = G8L-96
MODE = POST_CERTIFICATION_TOOLING_EVOLUTION
OWNER = ORIGINAL_G8L96_DEPLOYMENT_TOOLING_WINDOW
PC_ROUTING = 89d9526f-2de5-403d-9069-7b5a26f96833
BASE_TOOLING_SHA = 3bf5b5d1a437ec70ae897d47d3ab85adaf951c6a
BASE_AUTHORITY_SHA = 44d87f907527d5bbf2d2a4b2106906689bd98995
G95_BLOCKER_SHA = b46b68f512e00a3254caf78326c9d0a418321718
PREVIOUS_PRODUCTION_CERTIFICATION = PASS
CURRENT_PHASE = SOURCE_READY_FOR_PC_PAIRED_SHA_ACK
READY / DONE = SOURCE_READY_FOR_PC_PAIRED_SHA_ACK / NO

## 原因與最小修正

LAST_GOOD = web-runtime-source-policy-v1 已准入 dashboard-db.mjs，G93 已 FINALIZED / PROMOTED。
CURRENT = 候選 reader 通過 isolated regression 與一次正式 composite history 唯讀驗證。
FIRST_BROKEN_TRANSITION = verifyWebOverlayChain replacement predicate 拒絕 ops/ro-stack/dashboard-db.mjs。
ROOT_CAUSE = 舊 reader 只接受 dashboard 子目錄，與已接受的 exact runtime-support policy 不一致。
MINIMAL_FIX = reader 呼叫 webRuntimeSourceClass，共用 DASHBOARD_WEB_RUNTIME_SUPPORT 分類，並要求 current 與 row 均為 GIT_SOURCE。

正式邏輯僅增加一個 policy helper import，及 replacement predicate 的 exact support 分支。
既有 dashboard 子目錄判斷完整保留。policy path list 沒有修改，reader 沒有新增 formatter
allowlist、generic sibling regex 或新的 executor。candidate SHA、current row、private asset、
deployed candidate/preimage、完整 manifest、release-data digest、profile scope、receipt identity、
terminal receipt 與 predecessor hash gates 全部保留。

POLICY_SOURCE = web-runtime-source-policy-v1
RUNTIME_SUPPORT_PATH = ops/ro-stack/dashboard-db.mjs
GENERIC_SIBLING_ALLOWANCE = NO
POLICY_PATH_LIST_CHANGED = NO

本次精確檔案為：

- ops/ro-stack/krm-executor-contract.mjs
- ops/ro-stack/diagnose-web-runtime-support-path.mjs
- ops/ro-stack/tests/krm-history-runtime-support-fixture.mjs
- ops/ro-stack/tests/test-krm-history-runtime-support.mjs
- docs/debugging/debug-tool-registry.json，僅原工具 entry
- docs/project-control/g8l96-post-g93-history-reader-fix.md

診斷工具新增 optional `--history`，沿用原 policy checks；history fixture 僅在記憶體建立
hash-bound metadata。新增測試的正向案例只將自己的 metadata 寫入隔離暫存目錄，並以
finally cleanup 清理。沒有複製 runtime、私有素材、正式 transaction 或 sealed bundle。

## 正向與拒絕矩陣

Fixture 固定 G93 release identity，以及 exact formatter before/after hashes，完整綁定
FINALIZED predecessor、manifest、release data、Dashboard receipt、final、closed 與 lease-released。
正向案例通過 predecessorLease、verifyWebOverlayChain、assertCompositeState 與 next-fence derivation。
Fixture 的 16 到 17 驗證獨立於 Production，產品程式沒有 hard-code 17。

| 案例 | 已驗證結果 |
| --- | --- |
| A exact support replacement | PASS，G93 product fence 16，current control fence 加 1 |
| B anything.mjs、dashboard-helper-outside.mjs | REJECT，共用 policy 不涵蓋 sibling |
| C unknown 或 missing support source class | REJECT |
| D baseline 或 candidate PRIVATE_ASSET_RELEASE | REJECT |
| E receipt 或 release-data predecessor preimage 不符 | REJECT |
| F Dashboard receipt candidate SHA 不符 | REJECT |
| G release profile 沒有宣告 support replacement | REJECT |
| H manifest 與 receipt 增列任意 changed sibling | REJECT |
| I complete manifest bytes 改動 | REJECT |
| J release digest 改動，即使重綁外層 receipt | REJECT |
| terminal receipt hash 改動 | final、closed、lease-released、Dashboard receipt 全部 REJECT |
| V2 receipt identity 改動 | executor SHA、release digest、product version 全部 REJECT |
| reader predicate 單獨驗證 | sibling 與兩側 invalid class 全部 REJECT，避免前段 gate 掩蓋 reader 缺口 |
| legacy dashboard opaque.bin replacement | PASS，原 path 與 class 行為保留 |

TARGETED_HISTORY_TESTS = PASS 30
TARGETED_TESTS = PASS 145; fail=0; cancelled=0; skipped=0; todo=0
FULL_KRM_NODE = PASS 968; fail=0; cancelled=0; skipped=0; todo=0
ACCEPTANCE_17 = PASS 17 IN FULL_KRM_NODE
POWERSHELL_KRM = PASS 42 + 3
PYTHON_BUILDER = PASS 33
MANIFEST_NODE = PASS 2 files; 48 + 8 checks; fail=0; skipped=0
MANIFEST_POWERSHELL = PASS 28
MANIFEST_CHECKS = PASS 84
OLD_HISTORY_REGRESSION = PASS IN FULL_KRM_NODE
G95_SAFETY_REGRESSION = PASS IN FULL_KRM_NODE

Full suite 包含 fence 13、14、15 failed closures、Login/Select overlays、live amendment、
G95 historical receipt、21 pinned MP4、2 REPLACE / 6 ADD Glass scope、private asset protection、
tombstone 與舊 overlay replacement 行為。Targeted 145 項包含 history 30 項，且與 full suite
有重疊，以上 counts 不相加宣稱新的總數。

修正前的隔離重現為 KRM_WEB_OVERLAY_FILE_CHAIN_INVALID:ops/ro-stack/dashboard-db.mjs。
首次新測試發現 fixture 的 undefined class 序列化問題，已改為真正缺欄位再 seal；
全部正式回歸在修正後執行。既有 acorn 由 NODE_PATH 引用，沒有安裝依賴。

## 一次正式歷史唯讀驗證

只有 targeted、full Node、PowerShell、manifest、Python 與 fixture cleanup 全部 PASS 後，
才執行一次 candidate `precheckCompositePredecessor(..., {details:true})`。
此讀取驗證現有 product/history，沒有建立新的 G95 release 或執行其 live precheck。
額外記錄 canonical reader 實際讀取檔案的 SHA256，沒有掃描整個 Production tree。

REAL_G93_HISTORY_READ = PASS
READ_ONLY_OBSERVED_AT = 2026-10-01T06:52:17.476Z
CURRENT_PRODUCT = G93_V2_FORMATTER_20261001T030840Z_371d7b58
PRODUCT_FENCE = 16
CURRENT_CONTROL_FENCE = 16
DERIVED_NEXT_FENCE = 17; FRESH_CONTROL_FENCE_PLUS_ONE
FORMATTER_SHA = 8F85743C85D8ED723963784581A892328039A9FC36635E5ACD939EC0B95A53F7
G93_FINAL_RECEIPT_SHA = E2FAA79154B7D19A33E378394F105B2D8387249A3942E6874DA218E689851991
G93_STATUS = FINALIZED / PROMOTED
STATE_HASH_BEFORE = 58936A08E5343400D2C3D6BF001C4672EF8D9299BFD9759513CCA016C6715630
STATE_HASH_AFTER = 58936A08E5343400D2C3D6BF001C4672EF8D9299BFD9759513CCA016C6715630
LEASE_PENDING_EXISTENCE = ABSENT_BEFORE_AND_AFTER
TRANSACTION_ENTRY_SNAPSHOT = IDENTICAL_BEFORE_AND_AFTER
COMPOSITE_FILES = 6067 PRESENT_HASH_VERIFIED; 3 ABSENT_VERIFIED
READ_FILE_IDENTITIES = 6133 HASHED_READS
LEASE_ACQUIRED = NO
PENDING_CREATED = NO
JOURNAL_CREATED = NO
EXECUTOR_CLAIM = NO
STATE_MUTATED = NO
PRODUCTION_MUTATED = NO
NATIVE_RESTART = NO
DASHBOARD_RESTART = NO
DB_RESTART = NO

## Executor identity 與候選 lineage

NEW_EXECUTOR_FINGERPRINT = 8B71DC3698FEC98EA43CBAB00EE239D887C04485725E30FAE5B9E504349AC6C3
EXECUTOR_SCHEMA = krm-fixed-executor-v2
EXECUTOR_FILES = 47
GIT_FILTERED_MATERIALIZATION = PASS 47; INDEX_GIT_FILTERED_BYTES_EQUAL_TESTED_BYTES
TOOLING_BRANCH = codex/g8l96-post-g93-history-reader-v1
AUTHORITY_BRANCH = codex/g8l96-post-g93-history-authority-v1
AUTHORITY_BASE_FRESH_RESOLVE = PASS 44d87f907527d5bbf2d2a4b2106906689bd98995
PAIRED_RETURN_RECEIPT = EXTERNAL_EVIDENCE_ROOT/paired-candidate-return.json

Tooling exact SHA 為包含本報告的 commit。另行 authority candidate 必須直接以 fresh current
canonical authority 為單一 parent，僅更新此次 executor/tooling/source-validation metadata，
並封存先前 source_validation。G93 release_admissions 與 certification projection 必須保持
原始 JSON value bytes 及 semantic equality。候選 parent、tree diff、remote exact、clean tree
與兩個 canonical ref 的前後比對，保存於 paired return receipt，不把候選發布當成 cutover。

CANONICAL_TOOLING_REF_MOVED = NO
CANONICAL_AUTHORITY_REF_MOVED = NO
CANONICAL_CUTOVER_AUTHORIZED = NO
G95_RELEASE_RESUMED = NO
EXTERNAL_DEPENDENCY_REQUIRED = NO_NEW_DEPENDENCY

## 證據、容量與限制

EVIDENCE_ROOT = C:/Users/Administrator/Documents/Codex-Research/g8l96-post-g93-reader-20261001
EVIDENCE_INDEX_SHA256 = 60C90D42DD6B3295D204760A2E8973A99D9C8DEB97C4086A6A7C780ECF5DE69B
STORAGE_PREFLIGHT = PASS; OWNED_TEST_TEMP_ONLY; 4_GIB_BOUNDED_PLAN
FIXTURE_CLEANUP = PASS ALL_FIVE_VALIDATION_MODES
WORKSPACE_ROOT = C:/Users/Administrator/.codex/worktrees/g8l96-safe-deployment-v2/terminal-arpg
NEW_WORKTREE_OR_WINDOW = NO
PROJECT_ROOT_RECURSIVE_SEARCH = NO
C_DRIVE_RECURSIVE_SEARCH = NO
LARGE_TOOL_OUTPUT_OCCURRED = YES; INITIAL_CANONICAL_READS_THEN_BOUNDED_FIELD_OUTPUT
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A; DEPLOYMENT_HISTORY_READER_ONLY

Source、isolated file mutation tests 與正式 read-only history 證據分開保存。
本次沒有新的 Production deploy、service health probe、Player Browser 驗收或斷電持久性驗證。
既有 certification PASS 保留；fresh authority 的舊 certification projection 在本棒保持 exact。
唯讀觀察有效時間為上列 timestamp，後續 release 需再次由合法 owner fresh derive。
完成 paired candidates 後停下，等待 PC paired exact SHA ACK 與 canonical cutover authorization。

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l96-web-runtime-support-path
DEBUG_TOOL_COMMAND = node ops/ro-stack/diagnose-web-runtime-support-path.mjs --history
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = C:/Users/Administrator/Documents/Codex-Research/g8l96-post-g93-reader-20261001/diagnostic.log; history-before.log; real-history-read-only.json
DEBUG_TOOL_CHECK = PASS sha256:00eff16291b0d6fa
