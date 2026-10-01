# G95 offline package: canonical history HARD STOP
WORKLINE = G8L-95
CURRENT_PHASE = OFFLINE_PACKAGE_HARDSTOP_CANONICAL_HISTORY
BASE_PC_ACK = d92718a5bc55d02f85c77c13015a6bf0fbf89551
PC_ORDERING_ACK = 583e4720-e489-4a3e-be9f-70f09f313f58
CORRECTIVE_PRODUCT_SHA = 2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab
HARNESS_SHA = c950fd0eb89193b0db5ca9fe14739e289e2e971b
CANONICAL_TOOLING_SHA = 3bf5b5d1a437ec70ae897d47d3ab85adaf951c6a
CURRENT_AUTHORITY_SHA = 44d87f907527d5bbf2d2a4b2106906689bd98995
REMOTE_EXACT = PASS; fresh fetch/ls-remote of all four refs
PRODUCT_CHECKOUT = C:/Users/Administrator/.codex/worktrees/g95-offline-product-2fb/terminal-arpg; fresh exact detached2fb / CLEAN
FIRST_BROKEN_TRANSITION = precheckCompositePredecessor -> verifyWebOverlayChain -> G93 formatter replacement
OBSERVED_ERROR = KRM_WEB_OVERLAY_FILE_CHAIN_INVALID:ops/ro-stack/dashboard-db.mjs
ROOT_CAUSE = krm-executor-contract.mjs:147 requires replacement row.path.startsWith('ops/ro-stack/dashboard/'); admitted formatter is outside this prefix.
SOURCE_POINTER = exact3bf5b5d1 ops/ro-stack/krm-executor-contract.mjs:147-150; krm-rollover-admission.mjs:283

Canonical unchanged reader was actually invoked with canonical S15 amendment plus exact G93 transaction/final receipt hash. It exited1 before returning next_fence. No manual history PASS, hard-coded fence, bypass or authority write. Earlier first invocation failed before history import because the new shell lacked NODE_PATH; next invocation used the already verified trusted acorn path and reached this real failure. No dependency installation. Tool output excerpts are retained, not presented as a second run.

CURRENT_PRODUCT = G93_V2_FORMATTER_20261001T030840Z_371d7b58
PRODUCT_FENCE / CONTROL_FENCE = 16 / 16
G93_FINAL_RECEIPT_SHA = E2FAA79154B7D19A33E378394F105B2D8387249A3942E6874DA218E689851991
FORMATTER_LIVE_SHA = 8F85743C85D8ED723963784581A892328039A9FC36635E5ACD939EC0B95A53F7
G93 final/deploy receipt before hash: A289CF3E12B2F7350289AFEE1385C5309BF3B7E42181220C39D78F6377E48989; candidate hash:8F85743C85D8ED723963784581A892328039A9FC36635E5ACD939EC0B95A53F7; deploy receipt SHA:D67E7DA78A514A2B6E9E908DF5859E02339D4EC9AFC9117591358A26B611FF9C.
STATE = RELEASED / pending null / drift CLOSED; state-before bytes equal current state after diagnostics, see no-state-mutation.json.

Existing registered source-policy diagnostic passes7/7 and admits exact dashboard-db.mjs as DASHBOARD_WEB_RUNTIME_SUPPORT. That PASS does not cover history replacement validation. This is a next-release history reader incompatibility; G93 finalized product is not reopened or reapplied.

NEXT = PC route bounded canonical history-reader correction to tooling owner, preserving exact support path/source class/before-after hash/complete manifest/receipt/profile. No generic sibling allowance. Require versioned isolated post-G93 history and relevant regression/exact SHA ACK/canonical cutover before this window retries. No tooling code/schema/validator changes made here.
ORDERING = offline package -> v2-preflight -> PC digest ACK -> formal authority admission -> live v2-precheck -> later deploy ACK; previous ordering blocker is resolved.
DERIVED_NEXT_FENCE / RELEASE_ID / RELEASE_DATA_DIGEST / MANIFEST_DIGEST = NOT_DERIVED / NOT_CREATED / NOT_CREATED / NOT_CREATED
COMPLETE_MANIFEST / MATERIALIZATION / ROLLBACK / PRIVATE_ASSET_VALIDATION = NOT_RUN_AFTER_HARDSTOP
LOGIN_SELECT / R017 = NOT_RUN; no product files changed
V2_PREFLIGHT = NOT_RUN_HISTORY_HARDSTOP
V2_PRECHECK = NOT_RUN_PENDING_FORMAL_AUTHORITY_ADMISSION
V2_PRECHECK_CLASSIFICATION = DEFERRED_BY_CANONICAL_ORDERING
PROPOSED_AUTHORITY_ADMISSION = NOT_CREATED
IDENTITY_RESERVATION_STATE / AUTH_AVAILABLE = NOT_RECHECKED / UNKNOWN
M1_ECONOMY_READY / EQUIPMENT_READY_FOR_LIVE / BUY_READY_FOR_LIVE / SELL_READY_FOR_LIVE = NO / NO / NO / NO
IDENTITY_ACTIONS = NONE; no reservation, secret, login, session refresh or fixture operation
UI_SWEEP_ELIGIBILITY = NOT_RECHECKED; prior incomplete-novice safeguard retained
STORAGE = KNOWN_BASELINE_BLOCKED / STORAGE_SCRIPT_NOT_READY
STAT = NOT_RUN
ORIGINAL_409 = UNKNOWN; original FAIL retained, no replay
SOURCE_TESTS = HISTORICAL_ACCEPTED c950fd49/49; not rerun
FRESH_CHECKS = exact refs/source materialization; canonical history FAIL; source-policy diagnostic7/7 PASS
AFFECTED_TESTS / LOGIN_REGRESSION / ISOLATED_BROWSER = NOT_RUN_AFTER_HARDSTOP
NATIVE_CHANGED / SQL_CHANGED / CONFIG_CHANGED / ASSETS_CHANGED = NO / NO / NO / NO
LEASE_ACQUIRED / PENDING_CREATED / JOURNAL_CREATED / PRODUCTION_MUTATED = NO / NO / NO / NO
DEPLOYMENT_PACKAGE_READY / DEPLOY_AUTHORIZED = NO / NO
READY / DONE = NO / NO
EVIDENCE_ROOT = C:/Users/Administrator/.codex/artifacts/g95-offline-exact-20261001-01/
EVIDENCE = overlays.json; state-before.json; read-history.mjs (data/evidence caller, not executor); tool-output-transcript.json; g93-final-receipt.json; g93-dashboard-receipt.json; canonical-contract.mjs.txt; source-policy-diagnostic.json; no-state-mutation.json; evidence-hashes.json
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l96-web-runtime-support-path
DEBUG_TOOL_COMMAND = node ops/ro-stack/diagnose-web-runtime-support-path.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = source-policy-diagnostic.json; source-only7 checks; real canonical history FAIL separately retained
COMPLETED_UTC = 2026-10-01T06:02:49.5956715+00:00
COMPLETED_TAIWAN = 2026-10-01T14:02:49.5956715+08:00

DEBUG_TOOL_CHECK = PASS sha256:25e2bd84d4f602fb
