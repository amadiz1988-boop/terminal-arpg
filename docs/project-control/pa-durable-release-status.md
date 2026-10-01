# G8L-93 durable fixture and Release validation

CURRENT_PHASE = SOURCE_BUILD_VALIDATION / WAIT_FORMATTER_LIVE
PARENT = G8L-97; original G8L-93 owner retained
LAST_GOOD = accepted Native b5b619f911b9d05602e923345df050c307f6e745; Web 480d3776ec91d7901ad25e434ddf15f16e261600
FIRST_BROKEN_TRANSITION = FORMATTER_RELEASE_NOT_CONFIRMED → DEDICATED_IDENTITY_UNBOUND
ROOT_CAUSE = no official formatter deployment receipt and health PASS supplied; no registration retry authorized before this gate
MINIMAL_FIX = actual Native journal and bounded primitive restore callbacks; preserve accepted first-cycle observer; G97 component build integration
DURABLE_FIXTURE_JOURNAL = SOURCE_IMPLEMENTED; actual append-only file I/O and lock tests PASS; live Native persistence NOT_VERIFIED
FIXTURE_STATE_MACHINE = SETUP_PENDING / SETUP_COMPLETE / CLEANUP_PENDING / CLEANUP_COMPLETE / FAILED_RECOVERABLE
SETUP_PREIMAGE_CAPTURE = PASS_OFFLINE; complete identity, HP/SP/Zeny, map/position/save, inventory/501, PA mode/state/config, revision/generation/epoch captured before mutation
SETUP_INTERRUPTION_RECOVERY = PASS_OFFLINE; durable before/expected comparison reconciles applied mutation without repeating it
CLEANUP_RESTORE = PASS_OFFLINE; exact restorable content plus monotonic counters; live residual NOT_MEASURED
CLEANUP_INTERRUPTION_RECOVERY = PASS_OFFLINE; before, during and before-final-journal interruption hooks with file reopen
CLEANUP_IDEMPOTENT = PASS_OFFLINE; second cleanup reads and confirms without fixture mutation or journal append
INVENTORY_RESTORE_MODEL = existing Native add/remove primitive per durable intent; exact slot/item content; advancing authoritative inventory generation
RESIDUAL_MODEL = all restorable content exact, counters nondecreasing; changed inventory requires increased generation
FIRST_CYCLE_LINK_INTEGRATION = COMPILE_LINK_PASS; runtime decision hook source and compiled observer tests retained, map-server contains producer markers; live decision NOT_VERIFIED
TRACE_BOUNDING = PASS_OFFLINE; 64 records per Start, fresh Start sequence scope, Stop quiet
FULL_RELEASE_X64 = PASS; full rAthena.sln Rebuild Release x64, MSVC VS17.14.37628.2; source unchanged; 214.48 seconds
BUILD_RECEIPT = .local/g8l93-release-validation/2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1/receipt.json; G97 release-run-3 run3dbc3430-c23c-44c9-b7d0-fc04c8710dbb reportSHA256 d71c26884d7c873864ab9c63801be5a36651e58450f9a9d23bb12974399116e0
BINARY_SHA = map c088b353fef4f03ceca2fa28deb7e3f8d7abcd90a64a09fb2502469d337310a4; char be6cd154fdb1921bd6bccb41c142ca69a67981a04607fb80f7c140c7e2e7d3a7; login e46721a40d537940d6cec38143fa7765b5e4b3d9b55ba5ca77d3e36f261feeec
FORMATTER_DEPLOY_STATUS = SOURCE_ACCEPTED / LIVE_NOT_CONFIRMED; formatter 3b51746a1201ceb56673d7e452c56527fc7815a1
DEDICATED_ACCOUNT_ID = UNASSIGNED; no new provisioning or live identity readback this turn
DEDICATED_CHAR_ID = UNASSIGNED
EXACT_BINDING = BLOCKED; Native compiled binding returns null, PA profiles reject before journal I/O
NATIVE_SOURCE_SHA = 2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1
NATIVE_CANDIDATE_SHA = NOT_CREATED; source validation checkpoint only
WEB_CANDIDATE_SHA = NOT_CREATED; final exact-binding candidate deferred
TESTS = 41 Native + 252 durable journal + 99 Refine + 10 ingestion checks PASS; Native command contract 126 cases PASS; all offline. G97 run48a08364-8250-4fd7-8270-20f24c273b95 reportSHA256 70fc489f34572c266ce85b103f4725d21e2a77e0798a3019898c1f9c8848042b
REGRESSION = PA48 / readback13 / formatter4 / G9737 / Supply trigger57 / matrix40 / validation83 PASS, 282 offline checks
PRODUCTION_TOUCHED = NO
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
DEPLOYABLE = NO; DEDICATED_IDENTITY_UNBOUND
BLOCKERS = official formatter release and health; reconciled normal provisioning; real exact binding; repeat tests/build; PC deployment ACK
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; existing PA/rAthena primitives and G97 executor reused
READY / DONE = NO / NO; live Supply A-F, Browser1440/390/360 and short/10min soak NOT_RUN

## Evidence limits and recovery

The journal is Native-owned and flushes each intent using fflush plus
_commit/fsync before invoking a primitive. Chained FNV checksums detect accidental
corruption; they are not cryptographic authentication. Torn tails remain intact
and reject continuation. The tests use actual journal files and process-local
interruption hooks with reopen, while world state is a double. Actual power loss,
process termination recovery and live cross-server DB persistence are unverified.

Native char-save is asynchronous. Deployment acceptance must collect independent
authoritative DB readback. No fixture receipt proves combat, supply or gameplay.
Protected equipment/bound/expiry changes, shifted slots, merged stacks or changed
unique identity fail closed with the preimage retained. Cleanup requires the
ordinary player Stop to have returned PA to its legal idle ownership state;
the adapter does not manufacture task completion or ownership transitions.

Generation and inventoryGeneration refer to the existing Native inventory
generation authority. Revision/generation/epoch intentionally remain monotonic,
so residual zero excludes byte equality of those counters. Their observed
before/after values are journaled. No wildcard, range, runtime arbitrary target,
150105 or 150107 production admission has been introduced.

The Release component launches only MSBuild under the existing G97 executor.
It saves its compiler PID, never kills an atomic build on an outer timeout,
requires a clean unchanged exact source SHA, and records binary hashes. A build
PASS proves compile/link only. No server executable is launched. Early failed
receipts remain preserved: vswhere output encoding and JSON-to-char integration
errors were corrected before the final clean build.

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = pa-native-source-contract-v1, pa-source-release-validation-v1, unified-test-platform-v1
DEBUG_TOOL_COMMAND = node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-native-source.test-spec.json --observe; node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-durable-regression.test-spec.json --observe; node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-release-x64.test-spec.json --observe
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/g8l93-durable/source-checkpoint-final/report.json; .local/g8l93-durable/regression-final/report.json; .local/g8l93-durable/release-run-3/report.json
DEBUG_TOOL_CHECK = PASS sha256:b9493a456f76807e
