# G8L-93 formatter readonly probe source return

WORKLINE = G8L-93
PC_DECISION = 40715259-829c-4827-8508-895efe639186
BLOCKER_SOURCE = bb419405056e82b2f72dcd81cb14bd6d1a3a20c6
CURRENT_PHASE = STOP_FOR_PC_SOURCE_ACK
LAST_GOOD = exact V2 path/fingerprint accepted; no release transaction created
FIRST_BROKEN_TRANSITION = OLD_FORMATTER_HEADER_FIRST_RESULT_SERIALIZES_ROW_WITH_COMMAS
ROOT_CAUSE = old resultSets inspects first ResultSetHeader and misclassifies outer statement results; actual readonly SQL returns comma-separated rows
MINIMAL_FIX = acceptance tooling and binder only; product formatter remains immutable 3b51746a1201ceb56673d7e452c56527fc7815a1
PROBE_BRANCH = codex/g93-formatter-readonly-live-probe-v1
CURRENT_PRODUCTION_FORMATTER_SHA = A289CF3E12B2F7350289AFEE1385C5309BF3B7E42181220C39D78F6377E48989
OLD_ACCEPTED_READBACK = 1,3,2
OLD_REJECTED_READBACK = 0,3,2
OLD_DEFECT_REPRODUCED = YES; both FAIL_EXPECTED relative to exact TAB outputs
CANDIDATE_FORMATTER_SHA = 8F85743C85D8ED723963784581A892328039A9FC36635E5ACD939EC0B95A53F7
CANDIDATE_ACCEPTED_READBACK = 1\t3\t2 (literal TAB bytes in core JSON)
CANDIDATE_REJECTED_READBACK = 0\t3\t2 (literal TAB bytes in core JSON)
CANDIDATE_LIVE_PROTOCOL_PASS = YES; SOURCE_CANDIDATE_LIVE_PROTOCOL_CHARACTERIZATION, not deployed acceptance
NORMAL_RESULT = PASS old and candidate; 1\ttwo\tNULL
HEADER_FIRST_RESULT = PASS old and candidate; 1
EMPTY_RESULT = PASS old and candidate; empty string
DB_CONNECTION_AUTHORITY = existing Dashboard .local/ro-stack/secrets.json databasePassword injection, fixed loopback3307/ragnarok profile
DB_SERVER_IDENTITY = loopback / 3307 / ragnarok / 12.3.3-MariaDB
READONLY_ENFORCEMENT = exact source SQL map plus machine-checked grammar; no SQL/credential CLI argument; readonly transactions and ROLLBACK; fixed SELECT identity/normal cases
MUTATION_STATEMENTS_EXECUTED = 0
REGISTRATION_RETRIED = false
AUTOFARM_IDENTITY_CREATED = false
CORE_PROBE_EVIDENCE = .local/g93-formatter-probe/1790823041228/preimage.json; candidate.json
PREIMAGE_CORE_SHA256 = CD05FB5720248E14D7D8F0C9AC0B7415A8A164E158A0BA0E595CAAD7AAB4CFF8
CANDIDATE_CORE_SHA256 = 3AE76DF5505D336A0593A48C8089DFF83448300D0FA22EF9A736B96342BD0E65
BINDER = pure data; core hash + future exact release identity + deployed formatter hash required; candidate/preimage rejected
TESTS = probe/binder25 PASS, formatter11 PASS, G97 platform37 PASS; total73, 0FAIL, 0SKIP
FORMATTER_7_CASES = PASS; accepted_1 / rejected / normal_result / header_first_result / empty_result / malformed_result / unexpected_shape
SOURCE_RECEIPT = .local/g93-formatter-probe-source-final/report.json; runf70dd570-df41-4160-8b0e-5e0139b9392c; SHA256 7ef57e1fabd38013d7e63103c62c3ad7d3140f8e3e8d332071de7f8b96e0bb7f
CHARACTERIZATION_RECEIPT = .local/g93-formatter-probe-live-run2/report.json; run76d0c5ab-8f0c-4f9e-a771-0b15f0d7b04c; SHA256 f31b9930ee36382261de6417a4e1e9cd5ca5a05eb4730ae2349438ec1b7e9192
EVIDENCE_CREDENTIAL_SCAN = PASS; captured files contain neither credential value nor DB username
PRODUCTION_TOUCHED = READ_ONLY_ONLY; source import/hash plus readonly MariaDB protocol, no file or service mutation
RELEASE_CREATED = NO
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
READY / DONE = YES / NO; source review ready, overall formatter release and PA task incomplete

## Probe contract and execution

The probe imports the exact selected dashboard-db.mjs after checking its SHA256,
then invokes that module's createDashboardDatabase().queryText(). Both old and
candidate calls used real MariaDB and existing mysql2, not mocked results.
Accepted/rejected are FORMATTER_PROBE_CASE_ACCEPTED/REJECTED. Their request IDs
are probe run IDs, never registration IDs. No account/session/rate-limit function
is called and no registration authority decision is claimed.

CLI accepts only --production-root, --candidate-root, --mode, --expected-sha,
--out and --observe. Without --observe it verifies paths/hash and returns a plan
without importing the module, reading credentials or connecting to DB. Modes
preimage/candidate/deployed are separate evidence scopes. The Production root
is exact and the credential path/profile fixed. Candidate must match the pinned
Git-filtered formatter blob. Output must be outside Production with a non-reparse
parent. Unknown options, wrong SHA, source/path mismatch and changed bytes fail
closed; raw DB exceptions are withheld from CLI/G97 output.

The SQL map has exactly six entries: DB identity, accepted, rejected, normal,
header-first and empty. Transaction cases use START TRANSACTION READ ONLY and
ROLLBACK. The two nontransaction cases are fixed SELECTs. No caller-supplied SQL,
external protocol injection, mutable expected values or mysql2 patch is present.
DB factory close executes in finally. This is out-of-process acceptance tooling;
the running Dashboard process is not reconfigured or introspected.

The source checkout reused installed Production mysql2 through an ignored local
node_modules junction. No dependency was installed and Production modules were
not modified. Candidate bytes were materialized in the ignored evidence folder
from the exact Git-filtered blob; this is not a Production copy or release.
The first characterization retained its preimage evidence but rejected candidate
before SQL because the editable checkout contained mixed CRLF/LF bytes. The
materialization fix retained product source and used its canonical filtered bytes.
Failed run1 receipt is preserved; successful run2 above is the final evidence.

## Binder and future release

formatter-probe-binder.mjs has no filesystem, DB or API calls. It verifies the
provided core bytes/hash, exact successful deployed-mode observations, request
IDs, formatter hash and required release/owner/manifest identity before emitting
dashboard-formatter-readback-v1. Its semantic_scope explicitly excludes actual
registration. Offline unit records are labeled unit-only.

No readback was bound to a release this turn. Future apply requires a fresh
deployed-mode probe whose expected hash is the actual release postimage. The
current candidate capture cannot be converted into deployed live acceptance.
That release still requires canonical admission, seal, apply, health, formatter
contract, desktop/mobile and finalize. This checkpoint grants none of them.

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_GAP_ID = GAP-G8L93-FORMATTER-LIVE-READONLY-TRANSPORT
DEBUG_TOOL_IDS = g93-formatter-readonly-probe-v1, unified-test-platform-v1
DEBUG_TOOL_COMMAND = node scripts/unified-test-executor.mjs --spec specs/unified-test/g93-formatter-probe-source.test-spec.json --observe --out .local/g93-formatter-probe-source-final; node scripts/unified-test-executor.mjs --spec specs/unified-test/g93-formatter-probe-characterization.test-spec.json --observe --out .local/g93-formatter-probe-live-run2
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = source and characterization receipts plus exact core hashes above; no deployed acceptance or registration proof
DEBUG_TOOL_CHECK = PASS sha256:7c422d30af0df1ea
