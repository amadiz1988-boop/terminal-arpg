# G8L-93 live continuation receipt

CURRENT_PHASE = LIVE_GAPS_CLOSURE / WAITING_PC_AUTHORITY_AND_RELEASE
SOURCE_ACCEPTED_SHA = d638559b724d3eace3040eacfcf198ca0fa3be29
PARENT = G8L-97；original owner retained
FIRST_BROKEN_TRANSITION = NORMAL_PLAYER_REGISTRATION → HTTP_429 → DEDICATED_IDENTITY_MISSING
LAST_GOOD = accepted PA source/model; no prior dedicated live PASS
ROOT_CAUSE = deployed resultSets formatter has the reproduced header-first result parsing defect; Native dedicated fixture admission is independently absent
MINIMAL_FIX = formatter patch plus existing-executor identity/readback/provision/ingest/soak modules
FILES_CHANGED = exact Git commits; no shared checkout or Native source writes

## Requested results

DEDICATED_TEST_IDENTITY = BLOCKED；fresh DB readback accountMatches=0, characterMatches=0
DEDICATED_FIXTURE = BLOCKED；Native fixed allowlist has only 150105 and Refine150107
FIXTURE_SETUP = NOT_RUN
FIXTURE_CLEANUP = NOT_RUN
RESIDUAL = Native fixture NOT_MEASURED；dedicated account/character absent; registration rate-limit bookkeeping was not reset
FIRST_CYCLE_TRACE = Native producer NOT_READY；strict raw ingestion implemented, never substitutes inference
DECISION_CYCLE_TRACE = BLOCKED；requires actual Native decision/time/start-command fields
SUPPLY_A = NOT_RUN
SUPPLY_B = NOT_RUN
SUPPLY_C = NOT_RUN
SUPPLY_D = NOT_RUN
SUPPLY_E = NOT_RUN
SUPPLY_F = NOT_RUN
AUTO_FARM_E2E = NOT_RUN
WEB_TO_PA = NOT_RUN
PA_TO_RATHENA = NOT_RUN
RATHENA_TO_PA = NOT_RUN
PA_TO_WEB = NOT_RUN
DESKTOP_1440 = NOT_RUN
MOBILE_390 = NOT_RUN
MOBILE_360 = NOT_RUN
WEB_PROJECTION_CONTRACT = existing offline assertions retained; live NOT_RUN
RESTART_RECOVERY = live NOT_RUN
PLAYER_INTERRUPT = live NOT_RUN
FAULT_INJECTION = existing offline regressions PASS；destructive runtime faults NOT_RUN
SOAK_SHORT = readback capture plan ready；live NOT_RUN
SOAK_10MIN = readback capture plan ready；live NOT_RUN
SOAK_1H = BLOCKED_BY_VERSIONED_DURATION_CHECKPOINT_EXTENSION
SOAK_6H = NOT_RUN；long-duration collector not READY
SOAK_24H = NOT_RUN；long-duration collector not READY
P50 = NOT_MEASURED
P95 = NOT_MEASURED
P99 = NOT_MEASURED
EVENT_TIME_SOURCE = Native first-cycle source unavailable; DB_NOW sampling supported
ORDERING_SOURCE = producer epoch/sequence required; no fabricated sequence
CLOCK_OFFSET = NOT_MEASURED
REPLAY = existing L3 replay retained; raw ingestion keeps SHA256 and source order
SHRINKING = existing failure-preserving shrinker retained
G8L97_TEST_RECEIPT = .local/g8l93-pa-live/identity-checkpoint/report.json and provision-reconciled/report.json
G8L97_INTEGRATION = one executor, 1.1.1 candidate; PA_LIVE_READBACK adapter; canonical cutover PENDING_PC_ACK
TESTS = 102/102 PASS: live-readback/provision/ingest/soak13 + formatter4 + PA48 + platform37
REGRESSION = registration formatter before fix 2 FAIL/2 PASS → 4 PASS; existing83/57/40 not rerun, six source blobs preserved
LIVE_ACCEPTANCE = BLOCKED at provisioning; no gameplay PASS
PRODUCTION_TOUCHED = YES；SELECT-only readbacks, two ordinary registration POST attempts, exact formatter source read
LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
DEPLOYMENT = NOT_RUN
NEW_WINDOWS = 0
QUOTA_EXHAUSTED = NO_CURRENT_EVIDENCE；HTTP429 is the application registration response, not model/provider quota evidence
BLOCKERS = registration formatter deployment; Native fixture authority; Native first-cycle producer; authenticated gameplay admission and deployed tuple
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS；one PA/rAthena authority, no second runtime
READY / DONE = NO / NO

## Live evidence and correction

All live calls used `scripts/unified-test-executor.mjs`. Initial identity read returned missing. First registration returned HTTP400: the new tool generated a password longer than the existing 32-character limit. Corrected to 27 characters, added a regression, and proved the account absent before a single reconciled request. That request returned HTTP429. No further registration requests were issued. HTTP429/timeout/ambiguous attempts preserve the journal; even an old HTTP400 report cannot reset a newer rejected or uncertain attempt.

Final authoritative readback: RUN_ID `e786f3f6-63b6-4f7c-bf65-cf95180cad5e`, report SHA256 `29309c448fa1454322485ac5059d65c0208c161b408c3701f8ea4c7ea14d2573`, accountMatches=0 and matches=0. This is a genuine L5 BLOCKED result, not synthetic identity evidence. A later source checkpoint binds the final executor closure separately; original run digests are preserved unchanged.

HTTP429 run: `4ffeefda-c81c-49ba-ae9e-2f53e8a13cd9`, receipt SHA256 `95d81953ce092c61fcdfa7e99478867e8e5bcc2f92236019f2b38f452459b0aa`. Existing registration gap was reproduced against the actual pure source formatter: headers preceding SELECT turn the expected tab-separated `1\t3\t2` into `1,3,2`; the parser cannot read accepted=1. Production's formatter body matches that old implementation after newline normalization. Its whole-file hash differs from the accepted source, so this is not a clean deployed-tuple claim. Production file SHA256: `a289cf3e12b2f7350289afee1385c5309bf3b7e42181220c39d78f6377e48989`.

The isolated formatter correction is commit `3b51746a1201ceb56673d7e452c56527fc7815a1` (two files only). No application limiter, proxy identity, forwarded address, DB record or Native permission was bypassed or changed to allow registration. This is a known baseline defect, but a formal BASELINE_FAIL comparison still requires exact deployed tuples; the current executor receipt stays BLOCKED.

## Concrete PC boundary

1. F/release owner reviews and promotes the two-file formatter fix through the existing lease and manifest procedure. This worker does not acquire a lease, restart or deploy.
2. User's HARD STOP item 2 applies: `fixture authority 擴張`. Native source `src/map/m1_acceptance_fixture.hpp` currently admits only 150105/150107. PC must authorize a dedicated exact char/account binding for `PA_AUTOFARM_SETUP` and `PA_AUTOFARM_CLEANUP` before adding it. Proposed source scope: that header and `src/map/persistent_agent.cpp`; capture baseline HP/SP,501,Zeny,map/save point,inventory identity/generation,PA state/config; restore with exact readback. Never grant arbitrary account/profile access or fabricate effects. IDs remain unassigned until legal provisioning succeeds.
3. Native decision producer is still required in the PA authoritative decision path: case/char/session/start-command, first/current cycle, before/after mode/revision/generation/epoch/target, supply decision, delay, attack fence and native clock. Consumer input omissions stay BLOCKED; this patch does not manufacture that event.

Independent work completed while these boundaries were closed: strict NDJSON ingest, same-executor readback sampling, SHORT_SMOKE/10_MIN capture plan generation, readback identity guards and no-blind-retry provisioning. Case cap becomes 660000ms in version1.1.1 to permit a real 10-minute capture plus bounded overhead. 1h/6h/24h remain explicitly unimplemented as long-running collectors. Readback-only capture never claims combat/soak acceptance.

Private credential/journal files remain under ignored `.local/ro-stack/`. They are not committed or printed. The requested durable account is not automatically deleted; no account was created in this run. Native fixture residual cannot be replaced by Browser session teardown residual.

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = pa-live-readback-v1, pa-runtime-verification-v1, unified-test-platform-v1
DEBUG_TOOL_COMMAND = node scripts/unified-test-executor.mjs --spec specs/unified-test/pa-identity-readback.test-spec.json --observe --out .local/g8l93-pa-live/identity-checkpoint
DEBUG_TOOL_RESULT = BLOCKED
DEBUG_TOOL_EVIDENCE = .local/g8l93-pa-live/identity-checkpoint/report.json; .local/g8l93-pa-live/provision-reconciled/report.json; .local/g8l93-pa-live/affected-tests.txt
DEBUG_TOOL_CHECK = PASS sha256:85ec0bc360a3097c
