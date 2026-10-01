# G8L-93 formatter V2 release preparation

WORKLINE = G8L-93
CURRENT_PHASE = FORMATTER_V2_RELEASE_PREP / HARD_STOP
LAST_GOOD = Native source 2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1; Web/test 4a1b6983352933e713eaa184658e163709651b35
FIRST_BROKEN_TRANSITION = FORMATTER_PATH_OUTSIDE_CANONICAL_V2_WEB_ONLY_BOUNDARY
ROOT_CAUSE = canonical validator restricts WEB_ONLY changes to ops/ro-stack/dashboard/ descendants; ops/ro-stack/dashboard-db.mjs does not match
MINIMAL_FIX = none applied; controlled tooling capability extension requires G8L-96 / PC, followed by canonical cutover
FORMATTER_SOURCE_SHA = 3b51746a1201ceb56673d7e452c56527fc7815a1
EXECUTOR_SHA = 313c6fecfb1a3b748727f0715db95e92118cc5bd; fresh origin ls-remote verified
AUTHORITY_SHA = ed1e5ba2adb02a9793868f4992557d019fbd8553; fresh origin ls-remote and exact JSON verified
FORMATTER_TRANSACTION = NOT_CREATED
FORMATTER_FENCE = NOT_ALLOCATED; state generation15 observed, full canonical history derivation NOT_RUN
FORMATTER_PRECHECK = BLOCKED_STATIC_CAPABILITY_GATE; official transaction precheck NOT_RUN
FORMATTER_ADMISSION = NOT_RUN
FORMATTER_APPLY = NOT_RUN
FORMATTER_HEALTH = NOT_RUN
FORMATTER_ACCEPTANCE = NOT_RUN
FORMATTER_FINALIZED = NO
FORMATTER_FINAL_RECEIPT = NONE
LEASE_RELEASED = state deployment_lease RELEASED; active lease file absent
PENDING = state pending_krm_transaction null; pending file absent
DRIFT = state production_drift CLOSED; full file inventory verification NOT_RUN
ACCEPTED_PRODUCT = state current_deploy_id and last_successful_product_version both CI824_WEB_LOGIN_SELECT_20260930_15; successful fence12
LATEST_TRANSACTION = state G95_V2_GLASS_20260930T184009_a461f447 / FAILED_CLOSED / fence15; not used as successful product
CURRENT_FORMATTER_PREIMAGE_SHA256 = A289CF3E12B2F7350289AFEE1385C5309BF3B7E42181220C39D78F6377E48989
EXACT_CHANGED_PATHS = NOT_FINALIZED; source commit changes formatter and test, test excluded from intended Production payload; full baseline delta not computed after hard stop
G8L96_PRODUCTION_CERTIFICATION = NOT_RUN
CANONICAL_ADOPTION_DONE = NO
DEDICATED_ACCOUNT_ID = UNASSIGNED; fresh DB readback NOT_RUN after earlier capability stop
DEDICATED_CHAR_ID = UNASSIGNED
PROVISION_RECEIPT = NONE_NEW; retained HTTP429 journal untouched, registration not resent
EXACT_BINDING = BLOCKED
FINAL_NATIVE_SOURCE_SHA = NOT_CREATED
FINAL_WEB_TEST_SHA = NOT_CREATED
FINAL_MAP_BINARY_SHA = NOT_CREATED
FINAL_CHAR_BINARY_SHA = NOT_CREATED
FINAL_LOGIN_BINARY_SHA = NOT_CREATED
FINAL_RELEASE_X64 = NOT_RUN
FINAL_BUILD_RECEIPT = NONE_NEW
TESTS = NOT_RUN; stopped before release preparation at canonical capability boundary
REGRESSION = NOT_RUN_THIS_TURN
PRODUCTION_TOUCHED = READ_ONLY_STATE_AND_FORMATTER_HASH; no mutation
NATIVE_RESTART = NO
LEASE_ACQUIRED = NO
SUPPLY_A_F = NOT_RUN
BROWSER = NOT_RUN
SOAK = NOT_RUN
READY / DONE = NO / NO

The current exact tooling blob ops/ro-stack/krm-release-data.mjs contains:

```js
if(d.kind==='WEB_ONLY')fail(/^ops\/ro-stack\/dashboard\/.+\.(js|mjs|json|css|html)$/.test(r.path)&&
  (!row||row.source_class==='GIT_SOURCE'),'WEB_ONLY_BOUNDARY');
```

This is a source-proven unsupported path, not a fabricated preflight receipt.
No release manifest, admission, lease or transaction was created. The current
validator also requires player-web-controls-v1 with health/desktop/mobile gates;
isolated parser evidence must not silently replace those formal acceptance gates.
The only current authority admission is the prior G95 release. A future formatter
release must obtain its own exact digest/owner/product admission after the path
capability is accepted. Fixed executor source, authority ref and Production state
were not edited. The user attachment explicitly requires HARD STOP on a formatter
V2 gate failure. This report requests bounded capability routing, not a new task
or an independently spawned executor.

DEBUG_TOOL_GATE = GAP_ROUTED
DEBUG_TOOL_GAP_ID = GAP-G8L93-FORMATTER-V2-PATH-ADMISSION
DEBUG_TOOL_GAP_OWNER = G8L-96 / Project Control
DEBUG_TOOL_NOT_USED_DETAIL = User requires canonical fixed V2 only and HARD STOP on formatter gate failure; extending its path boundary and acceptance policy needs controlled exact-SHA tooling cutover outside this release scope.
DEBUG_TOOL_EVIDENCE = canonical Git blobs at executor313c6fec and authorityed1e5ba2; fresh Production state and formatter SHA above
DEBUG_TOOL_CHECK = PASS sha256:ff68adc6b5a69203
