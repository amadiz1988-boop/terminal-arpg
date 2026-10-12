# CI824 KRM forward-port release

> UI FIDELITY HOLD：本頁的 source/isolated operation 結果不構成封版 UI acceptance。
> 使用者已指出三套 UI 差異，部署停止，直到 Project Control ACK。
> 原始差異見 [UI Fidelity Hold V1](ci824-krm-ui-fidelity-hold-v1.md)；最新 source 恢復、
> Kafra 新配置授權及未解除限制見 [UI Restoration V1](ci824-krm-ui-restoration-v1.md)。

WORKLINE_ID = CI824_M1_KRM_CONTROLLED_PRODUCTION_RELEASE_V1
REPORT_TYPE = DECISION_REQUEST
CURRENT_PHASE = SOURCE_RELEASE_CHECKPOINT / NATIVE_DEPLOYMENT_ADMISSION_BLOCKED
PRODUCTION_TOUCHED = NO

## Source authority and exact patch provenance

Release base: `3b9a02c97befd301b72ecbbe48eb603106181ed6`, verified after fresh
fetch of GitHub `main` at `94604916a769909d0bd36ee9962748f3a8e3e206`.
Release branch: `release/ci824-m1-krm-services-v1`.
Production bytes were not used as source. The dirty shared Web checkout was not edited.

| Service | PATCH_BASE | PATCH_HEAD | FILES_CHANGED | OVERLAP_WITH_PRODUCTION_BASE | OVERLAP_WITH_OTHER_SERVICE_PATCHES |
| --- | --- | --- | --- | --- | --- |
| Merchant | e334dcd20f2a2d97661ed12cd86a32a36b7bc6e9 | a81b39233a041b6a5b9d3e80f475957e31bd0e0a | dashboard.mjs; dashboard/index.html; merchant-contract.mjs; merchant-ui.css; merchant-ui.mjs; scripts/merchant-browser-fixture.mjs; scripts/test-merchant-web.mjs | dashboard.mjs, index.html | dashboard.mjs, index.html |
| Refine | a81b39233a041b6a5b9d3e80f475957e31bd0e0a | c6f7e95e03f6d9fb933a79fd41f61c6456315527 | dashboard.mjs; dashboard/index.html; refine-assets.mjs; refine-contract.mjs; refine-session.mjs; refine-ui.css; refine-ui.mjs; persistent-agent/refine-read-model.mjs; scripts/fixtures/refine.mjs; scripts/refine-browser-fixture.mjs; scripts/test-refine-web.mjs | dashboard.mjs, index.html | dashboard.mjs, index.html |
| Kafra | a81b39233a041b6a5b9d3e80f475957e31bd0e0a | 7cc06ff033d7977ab68f3a5451d0b904e88f6269 | dashboard.mjs; dashboard/index.html; kafra-contract.mjs; kafra-ui.css; kafra-ui.mjs; scripts/kafra-browser-fixture.mjs; scripts/kafra-test-data.mjs; scripts/test-kafra-browser.mjs; scripts/test-kafra-web.mjs | dashboard.mjs, index.html | dashboard.mjs, index.html |

Unqualified service module paths in the table are under `ops/ro-stack/dashboard/`;
`dashboard.mjs` and `persistent-agent/` are under `ops/ro-stack/`.
Historical candidate status documents were excluded. No whole branch history was imported.

## Non-trivial overlapping hunks

| FILE / area | PRODUCTION_BEHAVIOR | MERCHANT_BEHAVIOR | REFINE_BEHAVIOR | KAFRA_BEHAVIOR | FINAL_COMBINED_BEHAVIOR |
| --- | --- | --- | --- | --- | --- |
| dashboard.mjs imports | Fixture transport, Admin boundary and current helpers | Merchant parser | Refine parser/read adapter | Storage parser/identity helpers | All imports coexist; baseline imports retained |
| dashboard.mjs authenticated GETs | Lazy resolveRequestAccount, support checks and scoped identity | /api/merchant | /api/refine | /api/kafra | Three GETs after existing account resolver, each rejects anonymous before its reader |
| dashboard.mjs receipt | Existing ownership read | Buy/sell receipt | Refine receipt | Deposit/withdraw receipt | Exact action selects its parser; shared ownership query remains |
| dashboard.mjs enqueue | Current farm lifecycle guards, generic services and source authority | Catalog/slot selection | Refine intent validation | Full item identity and both generations | Distinct Kafra and Refine branches precede generic services; Merchant remains within generic service validation |
| dashboard.mjs insert | farmOperations.assertCurrent and start_farm activation | Existing receipt-driven path | Existing receipt-driven path | Dedupe before snapshot validation; escaped JSON payload | Kafra checks precede unchanged farm fence; only Kafra JSON gets its accepted escaping behavior |
| dashboard.mjs inventory | Existing inventory projection | Existing reader | Existing reader | Optional identity_json | includeItemIdentity defaults false; Kafra alone requests true |
| index.html | Current theme, scripts, skill/minimap/UI integration | Merchant tab/panel/module | Refine tab/panel/module | Kafra tab/panel/module | Additive service CSS and modules; baseline scripts and markup retained |

The Kafra VM test now supplies the baseline farm lifecycle dependency; no farm
production code was removed to make the old test pass.

## Preservation matrix and source acceptance

| Capability | Preservation evidence |
| --- | --- |
| Player event/gameplay log | app.js and player-gameplay-log.mjs equal baseline; projection test; Browser renders source timestamp |
| Minimap | app.js, original-minimap.js and minimap-presence.js equal baseline; original-map tests; Browser original background and marker smoke |
| Skill UI | app.js and skill-tree-layouts.json equal baseline; 24-job / 587-placement source test; Browser skill grid |
| Navigation/world map | app.js and relocation-command-surface.mjs equal baseline; no navigation patch |
| Authenticated Player flow | Existing request-scoped auth resolver retained; three route-level anonymous/owner checks |
| Service routes | Existing supply-service route test 33 checks; KRM command identity/receipt/readback tests |
| Governance/deployment | Gate, state, Native and manifest deploy tools plus authority document equal baseline |

CURRENT_PRODUCTION_CAPABILITIES_PRESERVED = YES (source and isolated rendering scope)
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS (existing PA/rAthena authority reused)
Reference contracts reuse the accepted service checkpoints under the continuation's
explicit no-reaudit instruction. No new gameplay rules or browser transaction authority.

Merchant/Refine/Kafra source tests: 54/54. Shared route checks: 33. Active Web entry,
gameplay log projection, original minimap, skill layout and farm state canaries pass.
Combined preservation test adds baseline invariants and actual extracted route checks.
Syntax and `git diff --check` are required before checkpoint.

`scripts/test-krm-release-browser.mjs` loads actual combined index, styles, app.js and
service modules at loopback, with three synthetic transport fixtures. Desktop
1440x1000 and mobile 390x844 cover Merchant buy/sell and double click, Refine
receipt/readback, Kafra deposit/withdraw, skill tree, source-time gameplay log and
original minimap. No page exceptions or horizontal overflow. It is deliberately
render-only: the fixture entrance does not establish authenticated Player acceptance.
Evidence: `.local/krm-release/browser/results.json` and matching screenshots.
Historical M1 live gameplay was not repeated. No test acceleration was used.

Private runtime package v1.1.0 was fetched from its immutable private GitHub release
and materialized: 5107 files, missing 0, hash mismatches 0. Refine artwork is read
by the accepted fixture from private Git SHA `54929c86afac7396bfd4bf182af20727f4301c01`.
No licensed binaries are added to this public source checkpoint.

## Native and deployment stop

Canonical Native remains clean at `20f2cb41e92e1ae6c24ff87afeb754e48daf66cd`.
Authority preflight passes. Accepted Merchant, Refine and Kafra commits are ancestors.
Targeted regressions pass: Merchant source 22, native harness 140, CAS 42;
Refine source 9 + options 5, native harness 44; Kafra source 43, harness 19.
These checks do not establish a Release x64 artifact admission or real transaction.

FIRST_BROKEN_TRANSITION = combined release → governed Native successor admission
EXPECTED = one governed KRM transaction accepting a new Native SHA from current GITHUB_FIRST baseline
ACTUAL = current deployment entrypoints are restricted to older promotion scopes

Concrete source restrictions:

- `native-promotion-contract.mjs:evaluateNative` requires `legacyIdentity(state)`
  in ordinary precheck. Current Production has `baseline_mode=GITHUB_FIRST`, so
  `legacyIdentity=false`, even though `production_drift=CLOSED`. Its error label
  `PRODUCTION_DRIFT_OPEN` conflates this baseline rejection with drift; this report
  does not claim actual Production drift.
- `deploy-native-candidate.mjs:executeNative` rejects a state with an existing
  `first_promotion_phase` as `NATIVE_STAGE_ALREADY_RECORDED`. Production's phase is
  `CLOSED_ACCEPTED_WITH_OPEN_ACCEPTANCE_DEBT`; the old transaction is complete.
- `post-debt-successor-gate.mjs` pins its historical Native successor to
  `ac00001cb53bb013e52712329bbfae4539739380` and specific old baseline/debts/owner.
  It provides no KRM candidate admission.
- These four files have no changes between this release base and freshly fetched
  GitHub main `94604916a769909d0bd36ee9962748f3a8e3e206`.

NEXT_MINIMAL_ACTION = Project Control define the bounded KRM successor admission
contract for current GITHUB_FIRST baseline, one new lease, the pinned Native/schema/
private-assets/Web tuple and rollback/final receipt; extend the governed entrypoint
with that explicit scope, then resume this same release and owner.

Existing first-promotion flags, leases and hardcoded Native SHAs were not rewritten
to admit KRM. Source remains reviewable; no second runtime, direct binary copy or
manual restart was performed. Deployment tooling was not modified incidentally.

## Remaining gates

SQL census remains exactly:
`upgrade_20260927_merchant.sql`, `upgrade_20260927_kafra_storage.sql`,
`upgrade_20260927_refine_options.sql` under Native `sql-files/upgrades/`.
All are additive IF NOT EXISTS statements. Merchant precedes dependent Refine
receipt/projection; existing PA schemas precede Kafra. Live schema admission and
already-applied status remain UNKNOWN; no SQL executed. Proposed rollback retains
additive schemas while restoring the admitted prior code, subject to schema preflight.

Native Release x64 artifact admission, Refine production manifest/materialization,
combined Production preflight, real Player transactions and Production Browser
acceptance remain NOT_RUN. Preserved Web governance alone does not authorize the
missing Native successor path. M1_KRM_SERVICE_RELEASE = NOT_DONE.
