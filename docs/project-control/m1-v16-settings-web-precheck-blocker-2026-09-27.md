# M1 V16 Settings amendment admission

WORKLINE_ID = M1_SETTINGS_PRODUCTION_FINAL_ACCEPTANCE_V16

## Source and tests

F started clean at `411804deccd41f02b500854b8085d73ca4980ee0` on
`codex/active-web-candidate-amendment-v1`. `c5942b4fa1a9cdd38f6e03ba56464715c6fdaee8`
descends from `31ce49105bfb9cb7fff84df4508afd11e337977f`; the branch adds only
the two accepted Settings commits over Production Web `1346bd05`.
The complete lineage was merged once, retaining both CURRENT_STATUS additions.
F candidate `e4db1238fb76c34156deb155cdc41d03b3d695f3` is pushed to GitHub main
and the F candidate branch. No gameplay, Native source or schema was modified.

Source validation passed:

- Settings capability gate: 46 = 16 editable + 4 readonly + 25 disabled + 1 hidden.
- Config schema and farm execution profile tests.
- Isolated desktop 1440x900 and touch mobile 390x844 direct numeric Save,
  exactly one request per save, reload, restoration, invalid values, array
  numeric and keyboard checks. Twelve accepted fixture writes total.
- Canonical Web offline suite: 16 programs, zero failures.
- Legacy item-rule migration: 20 cases.
- Web candidate amendment governance: 54 cases.
- Native promotion isolated governance: 48 cases.
- Two syntax checks and git diff --check.

The browser source test reused the bundled Playwright dependency through
NODE_PATH; no package/source changes were needed.

## Controlled amendment and exact blocker

Lease `869f1725-dbd0-452d-b9dd-37ee79cc3f9a`, owner `F｜M1 最終整合`, remains ACTIVE.
The manifest has 5746 files, 5743 unchanged and exactly three modified paths:

- ops/ro-stack/dashboard/config-capabilities.mjs
- ops/ro-stack/dashboard/config-editor.js
- ops/ro-stack/dashboard/config-schema.mjs

There are no added/removed paths. All files have rollback coverage. The first
amendment dry run failed capabilitySuperset because the configured Native Git
mirror lacked the authorized 2eae2309 object. Fetching that exact object from
its existing GitHub remote corrected the local evidence without changing any
Native working files. The second dry run passed all seven amendment gates.
The canonical amendment tool then successfully advanced the lease/pending Web
candidate to e4db1238, preserving original receipts and Native candidate.

The subsequent canonical deploy-dashboard-manifest.ps1 -Precheck failed closed:

    LEGACY_ROLLBACK_NOT_READY
    NATIVE_CANDIDATE_PREFLIGHT_REQUIRED
    PRODUCTION_DRIFT_OPEN
    PRODUCTION_ARTIFACT_RECEIPT_MISMATCH

FIRST_BROKEN_TRANSITION = amended Web lease -> Native command-contract receipt verification

Exact root: native-promotion-contract.mjs::verifyCommandContractAmendment
requires both historical receipt.web_git_sha and manifest.web_git_sha to equal
the current lease.web_deploy_git_sha. The immutable contract receipt is bound
to 1346bd0561194da63de5132f9ea11ec820f703e7. The newly admitted lease is bound to
e4db1238fb76c34156deb155cdc41d03b3d695f3. Native identity and bytes are unchanged.

Read-only reproduction using the same files:

    currentVerification = false
    readOnlyCounterfactualOldWebIdentity = true
    productionWritten = false

The counterfactual changed only a copied in-memory lease Web SHA; it was never
written or used for deployment. verifyNativeStage subsequently returns false,
which explains the four outer precheck errors. The deploy command was not run.
No receipt was rewritten and no admission condition was bypassed.

OWNER = Project Control / deployment governance
NEXT_REQUIRED_ACTION = authorize and test same-lease historical Web lineage
verification for the immutable Native command-contract receipt, retaining
exact hash, owner, rollback, Native and amendment-chain checks. Then rerun
the existing Web precheck against the already admitted e4db1238 candidate.
This change is outside the current Settings-only source amendment and changes
release admission; no such governance source edit was made in this run.

## Player preimage and deferred acceptance

Full authenticated Production TEST_PLAYER 150105 config preimage was captured
at 2026-09-26T18:05:10.798Z, revision 20, in ignored local evidence
`.local/m1-v16-settings-preimage.json`. It came from normal authenticated GET
/api/config with ownership checked via /api/state. No setting was written.

The sixteen original values are:

| Key | Original |
| --- | --- |
| supply.enabled | false |
| supply.weightTriggerPercent | 75 |
| supply.inventorySlotTrigger | 99 |
| supply.services.storage.enabled | true |
| supply.services.sell.enabled | true |
| supply.services.buy.enabled | true |
| supply.services.buy.rules | one 501 rule, min20/max100/batch100; complete row preserved in preimage |
| supply.itemRules | all:keep0/store;501:keep100;601:keep1;602:keep1; complete rows preserved in preimage |
| combat.profile | MELEE_DAMAGE |
| combat.attack.useWeapon | true |
| combat.attack.distance | 1 |
| combat.attack.maxDistance | 1 |
| combat.travel.flyWing.enabled | true |
| combat.skills.attackSlots | [] |
| combat.skills.selfSkills | [] |
| combat.itemUse | [] |

Production persistence 0/16 tested this run. Production numeric direct-save,
readonly/disabled regression and Supply/Store/Sell runtime-effect gates are
NOT RUN, blocked by deployment. Source Browser evidence is not Production PASS.
The 40-capability reconciliation was not started because SETTINGS_FINAL_GATE
has not passed. Low HP, post-stop initiator and equipment findings remain
UNRESOLVED, not PASS. Closed map/World Map gates were not rerun.

## Final state

Health sampled 2026-09-26T18:06:53.427Z: healthy=true; DB/login/char/map/Dashboard
listeners healthy; login10752, char34708, map38252, Dashboard37196 unchanged.
ProcDump diagnostic reports ATTACHED to map38252.

PRODUCTION_WEB_SHA = 1346bd0561194da63de5132f9ea11ec820f703e7
TARGET_WEB_SHA = e4db1238fb76c34156deb155cdc41d03b3d695f3
PRODUCTION_NATIVE_SHA = 2eae230904970c7368e1d1f8752bf4b1033cb2cd
PRODUCTION_TOUCHED = YES, governance amendment audit and lease/pending only
PRODUCTION_APPLICATION_FILES_CHANGED = NO
PLAYER_SETTINGS_MUTATED = NO
PLAYER_GAMEPLAY_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
SETTINGS_WEB_DEPLOY = BLOCKED_PRECHECK
SETTINGS_FINAL_GATE = BLOCKED
CAPABILITY_FINAL_GATE = NOT_RUN
FUNCTIONAL_GATES_READY_WAIT_HEIMDALL = NO
FINAL_RECEIPT = NO
FIRST_PROMOTION_COMPLETE = NO
LEASE_RELEASED = NO
READY / DONE = BLOCKED / NO

Local sealed evidence: `%TEMP%/m1-web-e4db1238-v16-manifest.json` and
`%TEMP%/m1-first-evidence-web-e4db1238-v16.json`.
Production amendment receipt:
`.local/ro-stack/web-candidate-amendment-869f1725-dbd0-452d-b9dd-37ee79cc3f9a-e4db1238fb76.json`.
