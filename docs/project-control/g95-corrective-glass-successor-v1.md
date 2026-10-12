# G95 corrective Glass successor source contract

WORKLINE = G8L-95
PHASE = CORRECTIVE_GLASS_SOURCE_PREP
AUTHORITY = PC terminal ACK 90d2753f-2b07-401d-a074-9e7df4907e13, 2026-10-01T00:42:40.988Z, and user bounded corrective dispatch
DEPLOYMENT_AUTHORIZED = NO
G8L96_CERTIFICATION = NOT_RUN

## Lineage and product scope

The candidate descends directly from reviewed `9f9c7eaf1c0dcb725ede4ce5151721ec384064dc`, itself exactly one commit after failed Glass base `10374a3ad4812ff4372c0df60bfe19fdb1c45c33`. The9f9 product patch remains intact. Full-app isolated logout exposed two additional post-revocation telemetry requests: each logout handler now disables telemetry and clears the pending queue before its first await. This adds four product lines total, with source and real Chromium regression; remaining changes are acceptance tooling/tests/docs. No executor/schema changes or second release authority.

Telemetry authentication and delayed unauthorized queue discard retain9f9; logout suspension closes the observed lifecycle gap. Endpoint auth and rate limits remain unchanged. The full LF-normalized app SHA256 is pinned by `scripts/lib/g95-app-pin.mjs` to `f071d9df9f90b65d55a9d68a58feecc347be55751603f6580e2a99d55e129cc3`. Both obsolete whole-app assertions now use that exact corrective candidate identity pending PC ACK; tests reject an added byte and authentication/render changes. Merchant/Refine frozen surface assertions remain in place.

Glass appearance remains fixed:12tabs, four mobile primary destinations plus More, sound/status/logout capsule, ten Lo-fi backgrounds/random, four heroine themes with one window-clipped character image. Login/Select/r017 compare with current accepted live-canonical amendment86430f46, including full protected styles and auth HTML. No gameplay/Native/SQL/config/private asset bytes change.

## Test identity gate

Read-only SQL census follows canonical `queryOnboardingProgress` semantics: first job class>0 or Native graduation register marks graduation. `is_test=1` alone is insufficient. Actual acceptance needs an admitted normal player identity, usable authentication, completed/graduated authoritative state, and an exact restoration contract.

Canonical fixture registry admits TEST_PLAYER account2000163/char150105. The fresh census still reports class0/stage0/not graduated. Other test-flagged graduated characters are inventoried, but this phase does not create credentials, login them, assign authority or invent restoration. Therefore future live identity remains BLOCKED_PREREQUISITE. TEST_SUPERUSER is never player proof. No onboarding advance, graduation, SQL update or GM workaround is authorized. Original409 exact guard remains UNKNOWN.

## Harness and evidence

`scripts/lib/g95-acceptance-harness.mjs` enforces confirmed command receipt plus matching authoritative character/revision readback, then a full8000ms monotonic barrier measured from terminal observation. No server cooldown changes.409/401/429/404, API request failures, timeouts and ambiguous results stop the sweep. Reconciliation only queries the same original command ID; it cannot dispatch or reopen. A later CONFIRMED readback does not automatically restart the sweep. The original three confirmed Merchant command IDs remain historical and must not be resent.

Each recorded action/request has width, phase, action start/end, request start, response time/status, command/revision/terminal status, sanitized body, Retry-After and authoritative readback. Credentials, passwords, cookies, tokens and Authorization headers are not saved. Console/page errors remain unfiltered. All resource failures, including Chromium media ERR_ABORTED, remain in raw reports; these are separately reported from API/command failures. The approved Browser gate requires zero console/page errors and zero unexpected401/409/429/404. No claim of zero failed media requests is made when raw evidence contains them.

The isolated Chromium runner clones API responses solely to consume otherwise unread bodies for network observation. It returns the original Response unmodified and does not replace responses, suppress errors, bypass auth, or alter requests. Network recording has a10second capture deadline. Earlier timeout/failure evidence remains available.

`scripts/test-g95-duplicate-browser.mjs` separately drives real double clicks in Chromium through the actual ServiceEntrySession implementation and proves duplicate POST=0. This is isolated concurrency proof, not live functional acceptance.

## Reproducible isolated presentation

Only start the explicit loopback fixture with environment:

- G95_FIXTURE_STATE: authorized external recorded `/api/state` evidence JSON
- G95_ASSET_ROOT: previously verified private materialized asset tree
- PREVIEW_PORT: isolated non8788 port, e.g.18983

Run `node scripts/g95-isolated-preview.mjs`. This synthetic fixture has no Production HTTP proxy, DB connection or Native runtime. Its identity, service receipts, completed onboarding and projection are synthetic. They prove presentation/wiring only, never actual onboarding, player auth, service economics or relocation.

Run `scripts/test-g95-corrective-browser.cjs` with explicit G95_ISOLATED_ORIGIN and G95_BROWSER_EVIDENCE. Production8788 is rejected; explicit fixture marker is mandatory. Matrix:1440x900,390x844,360x800, Login/Select/enter,12tabs with default and Roxy, all backgrounds/heroine themes, More reopen/Escape/backdrop, dialogs, sound, status, reload/persistence and logout. Save original screenshots/DOM/requests. Do not substitute this for the next actual Production Browser gate.

## Next functional acceptance contract

`scripts/lib/g95-functional-acceptance.mjs` is a transport-free, tested orchestration contract. It requires PC ACK plus exact restoration ID and explicit Browser/readback adapters before calling any operation. This phase supplies no live dispatcher and performs no Production mutation.

Equipment: preserve character/inventory generation and exact equipped item identity. Use the actual equipment target, wait for disabled/loading where applicable, one item-action submission, same commandId CONFIRMED receipt, authoritative inventory/equipment readback and visible projection. Restore via the inverse normal-player action and verify the exact baseline. Do not reuse a stale inventory index/generation.

BUY/SELL: save inventory identities/generations/amounts, Zeny, location, storage and ownership baseline. Select a sanctioned reversible economy fixture; each normal-player Browser trade submits once, observes terminal receipt, checks exact authoritative item/Zeny delta and visible disabled/loading/result. Exact cleanup uses the approved Native fixture contract with its own receipt and readback. A buy/sell pair is not economically reversible by assumption. No fixture mutation occurs in this source phase. Future binding must preserve full request timing and the8000ms service barrier.429/404/timeout prevents further mutations, including automatic cleanup, until same-ID reconciliation and explicit legal disposition.

Selectors and prior evidence are in the retained equipment-browser.cjs/shop-browser.cjs under g95-v2-production-20261001-01; these old files are historical, not safe new runners. No blind reuse of their fixture setup/retry behavior.

STORAGE = KNOWN_BASELINE_BLOCKED / STORAGE_SCRIPT_NOT_READY
STAT_ALLOCATION = NOT_RUN / no exact restoration and8hour cooldown

## Complete manifest and rollback review package

`node scripts/g95-corrective-package.mjs <source> <read-only-production> <external-output> <exact-e359-recovery-tooling>` verifies canonical terminal history and every current preimage, including6ABSENT, before building a source-review package. Use trusted acorn NODE_PATH recorded in evidence. It does not acquire a lease or create a transaction/admission/release.

Mutation scope derives from exact candidate versus accepted86430f46 amendment, then compares fresh live raw bytes. Unchanged inherited rows retain exact live bytes, including16EOL-only checkout differences. No wholesale branch copy is allowed. Manifest contains all6059rows, canonical pinned21private MP4, per-file hash/size/class, before state/hash, changed candidate bytes and complete rollback preimages. Recomputed changed count is8, including app.js, not a hardcoded scope assumption.

`pwsh -NoProfile -File scripts/test-g95-corrective-rollback.ps1 -Package <external-package> -ReadOnlyProduction <canonical-root>` performs a real isolated changed-file byte/ACL/time restoration and verifies6ABSENT. It never mutates the live tree. Preserve metadata JSON and proof beside the review manifest. This is candidate-specific isolated rollback proof; it does not reuse the old fence15 rollback receipt as the new candidate's rollback proof.

Review package is explicitly NON_DEPLOYABLE. A future PC-accepted candidate needs fresh canonical V2 release data, full candidate materialization, runtime/source/private-asset gates, new legal transaction and new seal. Current fence15 remains consumed FAILED_CLOSED/rev4. PC coordination c27f5509-169f-4f04-99fc-737763006840 (2026-10-01T01:06:59.163Z) supersedes the fixed next-fence expectation: G8L-93 formatter may publish first. The review snapshot computes current generation+1 for information only. Deployment must freshly derive its fence from canonical terminal history; never hard-code16. No production lifecycle, cutover, new lease or release is authorized by this source document.

## Publication and stop

Exact staged files only; commit/push/fresh-fetch/CLEAN. Preserve all initial fixture/dependency failures, original live Browser FAIL, current tests and exact package hashes. Return the corrective SHA/ref, separate source/isolated/live gates, remaining identity prerequisite, and source-review package to PC for exact SHA ACK. Stop after return; do not create the next release or claim G8L96 Production certification.
