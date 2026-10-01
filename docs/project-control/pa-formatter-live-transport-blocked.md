# G8L-93 real formatter V2 release readiness

WORKLINE = G8L-93
PC_RELEASE_AUTHORIZATION = f5453a6e-9e4d-45c5-ad97-0f6cdea60736
CURRENT_PHASE = FORMATTER_REAL_V2_RELEASE / PRE_TRANSACTION_HARD_STOP
LAST_GOOD = exact formatter path capability accepted in tooling3bf5b5d1; earlier Native fixture/source checkpoint retained
FIRST_BROKEN_TRANSITION = REQUIRED_LIVE_READONLY_FORMATTER_TRANSPORT_NOT_ESTABLISHED
ROOT_CAUSE = canonical tooling validates supplied live evidence but provides no observation transport; current registration gate mutates DB
MINIMAL_FIX = no product/tooling mutation; report the missing legal transport to PC before transaction
CANONICAL_TOOLING_SHA = 3bf5b5d1a437ec70ae897d47d3ab85adaf951c6a; remote and local HEAD exact
CANONICAL_AUTHORITY_SHA = a1f74351b727082d2ff2be9324224f96998b6b10; remote and exact JSON verified; release_admissions empty
EXECUTOR_FINGERPRINT = 208B1DDB6F11696722C8CDD9C5CEA4154FB14B2F6DAB00C4013252DD9FDFA98D; computed using canonical fixedExecutorIdentity, matches authorization
PATH_CAPABILITY = dashboard-db.mjs classified DASHBOARD_WEB_RUNTIME_SUPPORT; arbitrary dashboard-other.mjs sibling returns null
FORMATTER_RELEASE_ID = NOT_CREATED
FORMATTER_OWNER = G8L-93; transaction owner ID not allocated
FORMATTER_FENCE = NOT_ALLOCATED; current state generation15; full history derivation NOT_RUN after transport stop
FORMATTER_SOURCE_SHA = 3b51746a1201ceb56673d7e452c56527fc7815a1
FORMATTER_PREIMAGE_SHA = A289CF3E12B2F7350289AFEE1385C5309BF3B7E42181220C39D78F6377E48989; fresh bytes hash this turn
FORMATTER_POSTIMAGE_SHA = NOT_MEASURED_THIS_TURN
RELEASE_MANIFEST_DIGEST = NOT_CREATED
AUTHORITY_ADMISSION_SHA = NOT_CREATED; canonical authority unchanged
PRECHECK = PATH_AND_FINGERPRINT_PASS; formal complete-release precheck NOT_RUN
ADMISSION = NOT_RUN
SEAL = NOT_RUN
APPLY = NOT_RUN
HEALTH = NOT_RUN
SOURCE_FORMATTER_CONTRACT = NOT_RUN_THIS_TURN
LIVE_FORMATTER_CONTRACT = BLOCKED_MISSING_LEGAL_READONLY_TRANSPORT
DESKTOP_ACCEPTANCE = NOT_RUN
MOBILE_ACCEPTANCE = NOT_RUN
FINALIZED = NO
FINAL_RECEIPT = NONE
LEASE_RELEASE_RECEIPT = NONE_NEW
LEASE = state RELEASED, lease file absent
PENDING = state null, pending file absent
DRIFT = state CLOSED; full preimage inventory verification NOT_RUN
ACTIVE_EXECUTOR = no node process matching krm-release-executor or krm-web-only-executor observed; full lock/history validation NOT_RUN
ACCEPTED_PRODUCT = state CI824_WEB_LOGIN_SELECT_20260930_15
LATEST_TRANSACTION = state G95_V2_GLASS_20260930T184009_a461f447 / FAILED_CLOSED / fence15
G8L96_PRODUCTION_CERTIFICATION = NOT_RUN
G8L96_CANONICAL_ADOPTION_DONE = NO
DEDICATED_ACCOUNT_ID = UNASSIGNED; no new provisioning/readback
DEDICATED_CHAR_ID = UNASSIGNED
PROVISION_RECEIPT = NONE_NEW; prior HTTP429 journal unchanged
EXACT_BINDING = BLOCKED
FINAL_NATIVE_SOURCE_SHA = NOT_CREATED
FINAL_WEB_TEST_SHA = NOT_CREATED
FINAL_MAP_BINARY_SHA = NOT_CREATED
FINAL_CHAR_BINARY_SHA = NOT_CREATED
FINAL_LOGIN_BINARY_SHA = NOT_CREATED
FINAL_RELEASE_X64 = NOT_RUN
FINAL_BUILD_RECEIPT = NONE_NEW
TESTS = NOT_RUN; read-only capability inspection only
REGRESSION = NOT_RUN_THIS_TURN
PRODUCTION_TOUCHED = READ_ONLY_SOURCE_STATE_HASH_PROCESS_INSPECTION; no mutation
NATIVE_RESTART = NO
SUPPLY_A_F = NOT_RUN
PA_PRODUCTION_BROWSER = NOT_RUN
SOAK = NOT_RUN
READY / DONE = NO / NO

## Source evidence and exact boundary

At canonical tooling3bf5b5d1,
docs/project-control/g8l96-formatter-path-admission-v1.md requires an authenticated
read-only endpoint/readback and says the tooling does not perform the API call.
ops/ro-stack/web-runtime-source-policy.mjs validates immutable readback JSON;
the only additional implementation reference is an explicitly synthetic test
in ops/ro-stack/tests/test-krm-runtime-support-path.mjs.

Current deployed ops/ro-stack/dashboard.mjs:4757 assertRegistrationAllowed issues
START TRANSACTION, DELETE registration events, INSERT registration events,
UPDATE the rate-limit lock, SELECT outcome and COMMIT. Its caller
loginOrRegister at5374 invokes it only on absent account, then inserts an account.
Calling this path cannot meet execution=READ_ONLY or registration_retried=false.
The existing G97 PA readback adapter reads identity/agent state; its provision
operation performs normal registration. Neither establishes the required live
formatter accepted/rejected observation contract. No such transport was found
in the bounded current Dashboard, registered tools, canonical formatter contract
or readback adapter scope. An unreviewed broader environment endpoint is UNKNOWN.

Importing the formatter and supplying invented responses would prove parser
behavior only. Synthetic test records, invented request IDs, unrelated HTTP200,
or direct constant SELECT results are not accepted/rejected registration evidence.
No new endpoint, DB write, transport bypass, release admission or transaction was
created. Sections9 and39 of the user authorization explicitly require stopping
before transaction when this existing legal transport cannot be established.

DEBUG_TOOL_GATE = GAP_ROUTED
DEBUG_TOOL_GAP_ID = GAP-G8L93-FORMATTER-LIVE-READONLY-TRANSPORT
DEBUG_TOOL_GAP_OWNER = Project Control / Dashboard owner
DEBUG_TOOL_NOT_USED_DETAIL = User requires existing read-only observation transport and explicitly forbids proceeding before it exists; adding a product endpoint exceeds the single dashboard-db.mjs payload and needs a separate controlled decision.
DEBUG_TOOL_EVIDENCE = exact tooling/authority and fingerprint above; deployed dashboard.mjs:4757,5374; G97 live-readback.mjs identity/provision operations
DEBUG_TOOL_CHECK = PASS sha256:13dcb02954c08dc0
