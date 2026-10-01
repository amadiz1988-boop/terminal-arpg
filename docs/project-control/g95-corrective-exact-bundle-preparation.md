# G95 exact bundle preparation: authority ordering stop

WORKLINE = G8L-95
CURRENT_PHASE = HARDSTOP_AUTHORITY_ORDERING
PC_SOURCE = 096e2b3c-e934-4f4b-812f-674f9e0d24ab
DISPATCH = C:/Users/Administrator/.codex/attachments/597b8f23-59fe-4013-8d20-1b3a007c535d/貼上的文字.txt
CORRECTIVE_SOURCE_SHA = 2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab
HARNESS_SOURCE_SHA = c950fd0eb89193b0db5ca9fe14739e289e2e971b
CANONICAL_TOOLING_SHA = 3bf5b5d1a437ec70ae897d47d3ab85adaf951c6a
CANONICAL_AUTHORITY_SHA = 44d87f907527d5bbf2d2a4b2106906689bd98995
REMOTE_EXACT = PASS; fresh ls-remote and fetch of all four specified refs. Tooling and harness worktrees CLEAN. Product ref exact; fresh product checkout not materialized before stop.

## Verified predecessor

Fresh read of Production .local/ro-stack/production-deployment-state.json: current_deploy_id and successful product G93_V2_FORMATTER_20261001T030840Z_371d7b58, product/control fence16, latest transaction FINALIZED rev3, deployment_lease RELEASED, pending_krm_transaction null, production_drift CLOSED.
Exact final-receipt.json raw SHA256 E2FAA79154B7D19A33E378394F105B2D8387249A3942E6874DA218E689851991 matches PC. Live ops/ro-stack/dashboard-db.mjs raw SHA256 8F85743C85D8ED723963784581A892328039A9FC36635E5ACD939EC0B95A53F7 matches protected formatter. G93 dependency cleared; parent G93 completion not inferred.
Native/sole-runtime fresh probe, complete history verification and next-fence derivation were not run after the contract stop. No hard-coded next fence.

## Exact first blocker

FIRST_BROKEN_TRANSITION = required pre-admission v2-precheck -> mandatory canonicalLiveAuthority -> published release admission prerequisite
ROOT_CAUSE = Dispatch sections31/32 require no formal authority admission while requiring v2-precheck PASS. Exact canonical implementation requires that admission before dispatching any v2-precheck.

At tooling3bf5b5d1 ops/ro-stack/krm-release-executor.mjs:998-1006, every v2-* action except separately handled v2-preflight loads release data, calls canonicalLiveAuthority(releaseData), and only then dispatches to the Web precheck. krm-v2-authority.mjs::validateToolingAuthority requires authority.release_admissions[d.release_id] ACTIVE with exact owner_task_id, manifest_digest and product_version; failure code V2_RELEASE_NOT_ADMITTED. canonicalLiveAuthority loads the current published authority ref, so an unapproved local proposal cannot satisfy it.

Fresh authority44d87f9 contains only G93_V2_FORMATTER_20261001T030840Z_371d7b58. Reusing that release identity or its admission is prohibited. This is source-proven ordering conflict, not a fabricated executed precheck failure. No lower-level precheck was substituted, no test-mode or override was used.

The current V2 payload expressiveness has not been rejected. The stop concerns the requested gate order. No executor/schema/policy change was made.

## Minimum decision

Recommended: PC permits a first-stage exact release-data/manifest/rollback plus offline v2-preflight review package with live v2-precheck explicitly pending authority admission. After PC accepts that exact digest, a separately authorized phase publishes the formal admission and runs canonical v2-precheck before any lease/seal/apply. No new authority or executor required by this option.

If live v2-precheck PASS must precede formal admission, PC must separately authorize a bounded canonical tooling review. This window has not implemented one.

## Unexecuted scope and retained evidence

RELEASE_ID / MANIFEST / DERIVED_NEXT_FENCE = NOT_CREATED / NOT_CREATED / NOT_DERIVED
SOURCE_INTEGRATION / COMPLETE_MANIFEST / PRIVATE_LOCK / MATERIALIZATION / ROLLBACK = NOT_RUN_AFTER_HARDSTOP
LOGIN_SELECT / R017 / PRIVATE_ASSET_GATE = NOT_RUN; no files changed
SOURCE_TESTS = NOT_RUN; prior49 PASS referenced at C:/Users/Administrator/.codex/artifacts/g95-per-case-admission-20261001-01/affected.tap, accepted by PC9e589054. No product integration performed, so no affected tests repeated.
IDENTITY_RESERVATION / AUTH / M1_ECONOMY / EQUIPMENT / BUY / SELL = NOT_RUN_AFTER_HARDSTOP; no assumed free identity, no reservation created, no login or credentials read
STORAGE = KNOWN_BASELINE_BLOCKED / STORAGE_SCRIPT_NOT_READY
STAT = NOT_RUN / exact cooldown restoration absent
UI_SWEEP_ELIGIBILITY = NOT_REEVALUATED; inherited incomplete novice auto-onboarding restriction remains
ORIGINAL_409 = UNKNOWN; original FAIL retained, no resend
V2_PREFLIGHT = NOT_RUN
V2_PRECHECK = BLOCKED_BEFORE_EXECUTION
PRODUCTION_ACCESS = read-only state, journal prefix, final-receipt hash and formatter hash
LEASE_ACQUIRED / PENDING_CREATED / JOURNAL_CREATED / PRODUCTION_MUTATED = NO / NO / NO / NO
NATIVE_CHANGED / SQL_CHANGED / CONFIG_CHANGED / ASSETS_CHANGED = NO / NO / NO / NO
DEPLOYMENT_PACKAGE_READY / DEPLOY_AUTHORIZED = NO / NO
READY / DONE = NO / NO

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = Static canonical contract review and read-only existing receipt comparison only; stopped before running release control flow; this checkpoint changes only report documents.
DEBUG_TOOL_EVIDENCE = exact tooling source and authority refs above; machine-readable adjacent report; raw evidence in external g95-exact-bundle-preparation-20261001-01 artifact

COMPLETED_UTC = 2026-10-01T05:51:37.4979920+00:00
COMPLETED_TAIWAN = 2026-10-01T13:51:37.4979920+08:00
DEBUG_TOOL_CHECK = PASS sha256:196c25b4d6c416d3
