# G8L-93 PC fixture ACK source return

CURRENT_PHASE = NATIVE_SOURCE_CHECKPOINT / DEDICATED_PROVISIONING_BLOCKED
PARENT = G8L-97; original owner retained, no new work window
PC_DECISION = BOUNDED_FIXTURE_AUTHORITY_AUTHORIZED
LAST_GOOD = Web 975d6ff160c9684d854dae9f3300e4e8ba969f3a; Native d29ee97cc4dac714c843ec0f9a77dec27851fd8d
FIRST_BROKEN_TRANSITION = NORMAL_REGISTRATION_HTTP429 → DEDICATED_IDENTITY_MISSING (retained live evidence; no new registration attempt)
ROOT_CAUSE = accepted formatter source fix not confirmed deployed; exact fixture binding therefore unavailable
MINIMAL_FIX = observation-only Native producer, unbound admission/preimage contract, G97 native-decision ingestion and offline component specs
FIRST_CYCLE_PRODUCER = SOURCE_IMPLEMENTED / EXTRACTED_NATIVE_COMPILE_PASS; full-server linkage and live behavior NOT_VERIFIED
FIXTURE_SOURCE = PARTIAL; admission predicate and coordinator ready for review; actual durable Native journal/restore callbacks not wired
FIXTURE_TESTS = 38 Native source checks PASS; 99 existing Refine fixture checks PASS; all offline doubles
FORMATTER_DEPLOY_STATUS = NOT_CONFIRMED_DEPLOYED; accepted fix 3b51746a1201ceb56673d7e452c56527fc7815a1 retained
DEDICATED_ACCOUNT_ID = UNASSIGNED; last authoritative readback accountMatches=0, not refreshed this turn
DEDICATED_CHAR_ID = UNASSIGNED; last authoritative readback matches=0, not refreshed this turn
NATIVE_FIXTURE_BINDING = BLOCKED; no placeholder, wildcard, shared 150105 or Refine150107 admission
BUILD = offline extracted C++17 harness PASS; full Release x64 NOT_RUN; production candidate NOT_CREATED
NATIVE_SHA = b5b619f911b9d05602e923345df050c307f6e745; pushed and remote exact verified
SUPPLY_A = NOT_RUN
SUPPLY_B = NOT_RUN
SUPPLY_C = NOT_RUN
SUPPLY_D = NOT_RUN
SUPPLY_E = NOT_RUN
SUPPLY_F = NOT_RUN
DESKTOP_1440 = NOT_RUN
MOBILE_390 = NOT_RUN
MOBILE_360 = NOT_RUN
SOAK_SHORT = NOT_RUN; existing same-executor capture plan retained
SOAK_10MIN = NOT_RUN; existing same-executor capture plan retained
G8L97_RECEIPT = .local/g8l93-native-ack/source-run-3/report.json; .local/g8l93-native-ack/regression-run-2/report.json
TESTS = 38 Native + 99 Refine + 10 ingestion + 102 existing PA/platform checks PASS (249 total, offline)
REGRESSION = PA48, live-readback13, formatter4, platform37 PASS; existing Supply source blobs unchanged
PRODUCTION_TOUCHED = NO mutation this turn; local release reports read only; prior registration receipts preserved
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
BLOCKERS = formatter release; normal dedicated provisioning; exact binding and actual durable rAthena restore integration; later Native deployment ACK
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; observes existing PA/rAthena and reuses G97; no second engine
READY / DONE = NO / NO

## Producer and fixture limits

The probe records actual runtime fields at the authoritative decision cycle and
uses the real confirmed start command as its Native case/session binding.
`caseIdSource=NATIVE_START_COMMAND` is explicit. G97 must correlate the observed
command receipt with its own case envelope; no G97 case ID is invented inside
Native. The first record has cycle=1 and sequence=1; missing generation/policy
remains BLOCKED. Records are bounded to 64 per start.

`initialDelayMs` is the remaining Native grace gate at decision time, not
command-to-decision latency or Browser arrival time. Actual melee/offensive
skill invocation counters prove attack initiation deltas. Before/after target
does not prove absence of an intermediate target acquisition; ingestion marks
that invariant NOT_MEASURED. No missing Butterfly, purchase, return, death or
cleanup events are synthesized. File captures remain L3 and do not grant live
acceptance or complete Supply proof.

The two fixture profiles remain rejected by production admission. Synthetic
900001/900002 values are compiled offline test inputs only. Preimage coordinator
tests prove ordering and exact comparison with doubles. They do not prove DB
durability, actual rAthena restoration, or fixture residual zero. Inventory
generation comparison is retained; rolling a generation fence backwards is not
implemented or authorized. Complete legal restoration must be demonstrated
before fixture readiness. Native source status is documented alongside tests in
`tools/pa-command-contract/PA_AUTOFARM_SOURCE_STATUS.md`.

## Evidence and continuation

Native/ingestion receipt run `179669c7-a406-4eab-aa61-5e7eafbc454f`, report SHA256
`4bd7f4b17afdd67b6745f83e53e329a74876a24d8f73725374c62e194c0b791d`.
Regression receipt run `738c2fe8-5e3e-4d08-a293-2321a8d77af5`, report SHA256
`8cb2a23ce9d963d28125901696e364ed6e6668867e90f37bd0fa59f1efd87516`.
Final executor closure at regression time:
`11f1d5c24aa5006c7653c485f49813bc484e351c84d9829ca3faf61c6f504e2a`.
Both receipts retain their own source hashes. Failed intermediate runs are
preserved: source-run-2 parsed the harness JSON envelope incorrectly, corrected
before source-run-3; regression-run-1 exposed the existing sourceClosure regex
reading quoted test fixture imports as dependencies. A fixed offline platform
component hashes the test as data and the executor closure separately. No
dependency scanner or platform authority was redesigned.

G95 tracking and its local `g95-closure-health-20261001/FINAL_REPORT.md` now report
FAILED_NOT_APPLIED / FAILED_CLOSED rev2 fence14, lease RELEASED and unchanged
product. This is owner evidence, not a new G93 live lease check. Its exact
tooling 313c6fecfb1a3b748727f0715db95e92118cc5bd awaits PC ACK. No formatter
release receipt was supplied. Only F/sole release owner may advance the separate
registration formatter release through the governed V2 contract.

After formatter release is proven: reconcile the retained HTTP429 provisioning
journal against authoritative identity state, execute the authorized single
normal provisioning flow, bind the real identity, finish Native restore and
affected tests/full Release, push a new candidate, stop for PC Native deployment
ACK. Supply A–F, 1440/390/360 Browser and short/10min soak follow that deployment.
No registration resend or manual journal deletion was performed this turn.

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = pa-native-source-contract-v1, pa-runtime-verification-v1, unified-test-platform-v1
DEBUG_TOOL_COMMAND = node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-native-source.test-spec.json --observe --out .local/g8l93-native-ack/source-run-3; node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-native-ack-regression.test-spec.json --observe --out .local/g8l93-native-ack/regression-run-2
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/g8l93-native-ack/source-run-3/report.json; .local/g8l93-native-ack/regression-run-2/report.json
DEBUG_TOOL_CHECK = PASS sha256:7a8e2a3fefbd5829
