# G95 Browser acceptance bounded diagnosis

PC instruction: 2026-09-30 21:18 UTC, Linear comment eee504b4-738c-44f7-a8b2-121eaabc0d00.
Source base: 10374a3ad4812ff4372c0df60bfe19fdb1c45c33.
Scope: isolated source, tests, evidence. No Production request, replay, deployment, lease or sealed-input mutation in this phase.
Original transaction G95_V2_GLASS_20260930T184009_a461f447 remains APPLIED rev2/fence15 per retained evidence. This document grants no transaction transition.

## Evidence and limits

Original directory: `C:/Users/Administrator/.codex/artifacts/g95-v2-production-20261001-01`.
New directory: `C:/Users/Administrator/.codex/artifacts/g95-browser-diagnosis-20261001-01`.
`request-matrix.json` contains all25 original errors with response timestamps, method/path, width/context, nearest earlier same-endpoint POST and original command readback. Original report remains FAIL.
The old harness did not capture request bodies, response bodies, cookies, request-start times or per-click timestamps. Those fields remain NOT_CAPTURED. Response-time deltas are not exact request-start or Native-acceptance deltas. No baseline Browser exemption is claimed.

|Status|Observed evidence|Diagnosis / disposition|
|---|---|---|
|401 x13|Anonymous LOGIN phase telemetry POSTs|Product source accepts canary eligibility independently of authentication. Isolated Chromium reproduces the anonymous POST; endpoint still rejects it. Patch app.js to bind eligibility to authenticated session and discard pending unauthorized batches.|
|409 x3|One automatic onboarding advance per width|Source emits novice intent for class0/stage0 even when quests are locked. Fixture reproduces intent. Backend has multiple409 guards including controller/state/spawn. Original error body absent; exact guard UNKNOWN. No onboarding rule/authority change.|
|429 x6|Previous202 response to same endpoint only2782/4081/5587/3869/3568/4053ms earlier|Admission has account-wide pending guard and8000ms cooldown. Harness lacks settlement/cooldown barrier and treats ERROR as progress. Exact rejected rule UNKNOWN without response body. Preserve rate policy.|
|404 x3|Persisted MERCHANT command IDs later CONFIRMED, original receipts retained|Existing session code retains429 identity; reopening GET404 can repost same ID. Isolated characterization reproduces that chain. Original harness did not capture POST bodies, so individual original429-to-ID binding UNKNOWN. Do not replay or discard these receipts.|

## Patch and tests

Product patch only `ops/ro-stack/dashboard/app.js`: update authenticated state before applying telemetry config; require authenticated eligibility; prevent delayed unauthorized batch dispatch. No endpoint permissions, server limits, UI art or deployment code changes.

`scripts/test-g95-telemetry-session.mjs`: 6 tests. Original source1PASS/5FAIL; patched6PASS. Includes actual isolated Chromium, unchanged anonymous HTTP401 negative authority control, authenticated200 and zero UI console errors.
`scripts/test-g95-rejection-diagnosis.mjs`:3 diagnostic characterizations PASS. These record existing problematic intent/replay paths and are not feature acceptance.
Affected suite:70PASS/1FAIL; original candidate64PASS/1FAIL for same preexisting65 tests. Failure is frozen whole-app comparison at test-service-entry-web.mjs:280. New app delta is separately reviewed; this is not a claim that full suite passed or that every failure byte is identical.

Registry: isolated complete tracked checkout38152224e51ac99a2e5c0c62eacbd8d739337c25 validates PASS. Shared dirty registry and its prior FAIL retained. Registered test command test-experience-health.mjs is absent in that exact checkout; attempted invocation preserved as MODULE_NOT_FOUND, not PASS.

## Proposed revalidation contract, subject to PC

1. Payload patch is required for anonymous telemetry. Do not run it against the current sealed candidate. Do not replace admission/source/tooling hashes in the active transaction.
2. PC selects the existing canonical post-apply rollback/terminal disposition supported by exact tooling. Review its contract and full rollback coverage before any invocation. If unsupported, request bounded versioned tooling; never edit journal/state or invent a transition. Keep active lease until canonical terminal release.
3. Only after valid terminal receipts and PC exact-SHA acceptance may a new manifest/transaction carry the reviewed UI successor. Preserve all6059 baseline rows, the original8 UI scope, Login/Select/r017 and every asset/Native/config/SQL invariant. Fresh preflight/admission; no old receipt reuse.
4. Use an approved TEST_PLAYER with an authoritative completed/graduate onboarding projection for UI acceptance, or first obtain an explicit reversible onboarding-fixture contract. Keep novice onboarding behavior as a separate reported defect; fixture selection does not grant a baseline exemption. If only the existing unfinished novice is available, stop that prerequisite instead of auto-advancing it in a sweep.
5. Harness logs each action with monotonic/start/end timing, width, page phase and sanitized response body; record commandId/action/revision, response status and Retry-After. Never persist passwords, cookies, tokens or authorization headers. Preserve every console error unchanged.
6. Before switching service kinds, await original command terminal receipt plus authoritative readback. Then observe at least8000ms from confirmed terminal observation, which is conservative relative to accepted time, without raising limits. Repeated same-tab clicks remain tested during a single in-flight operation and must produce no duplicate POST. Test rejection/rapid cross-service behavior separately in isolated fixtures; do not count it as zero-console Production PASS.
7. On any429/404/ambiguous command result, stop the sweep and query the original ID. Do not reopen the service, generate another ID or invoke the existing automatic replay path. Known original three commands need no resubmission.
8. Re-run full real Desktop1440/Mobile390/Mobile360 requirements only after PC authorizes next phase. Zero-console gate, actual functionality receipts and exact fixture restoration remain mandatory. No current Browser PASS/finalize claim.

READY / DONE = NO / NO for G95 deployment. Source checkpoint is reviewable; PC decision required for payload adoption and APPLIED transaction disposition.
