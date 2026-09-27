# CI-824-TW gameplay interim evidence receipt

Date: 2026-09-27. Owner: F. Workline: M1_RECOVERY_OBSERVABILITY_STOP_FINAL_CLOSURE_V1.
Status: PARTIAL_ACCEPTANCE / BLOCKED_NEEDS_PROJECT_CONTROL_DECISION.
This is an evidence checkpoint, not a successful final promotion receipt.

## Promotion and provenance

- Native: `6b87b345f18049d4cbba6d68cc1fee0447f6081e`, successor of `b5938a67832c4f6826b3718ec9cf1ff7c35095bb`.
- Web unchanged: `c514feca8042157393060c054631ab7f1c440221`.
- Same lease: `869f1725-dbd0-452d-b9dd-37ee79cc3f9a`, owner F｜M1 最終整合.
- Successor verification, same-lease amendment and controlled promotion: PASS.
- Native source root exception: CI824-M1-RRQR-B593-01. No global source authority change.
- Map binary SHA256: `FAD8381601C57D98D7751D2F068B94236D63B9B8903E89690AC34CE00324FC92`.
- D final build receipt SHA256: `8E892F1BDD4BAA20AB6DD072D7892F089CFAD0EC3B27401F25A948EB5697095A`.
- Production native receipt: `.local/ro-stack/native-promotion-receipt-6b87b345f180.json`.
- Mandatory graceful-cycle receipt: `.local/ro-stack/native-graceful-shutdown-live-869f1725-dbd0-452d-b9dd-37ee79cc3f9a-6b87b345f180.json`; PASS, 10719 ms.
- Recovery classification remains VALID_POLICY_RESULT; no Recovery policy changes.
- Respawn regression: SOURCE_COMPONENT_PASS and deployed. Full Death Return live E2E not rerun.

## TEST_PLAYER and one Farm / Stop run

Character 150105, group-0 existing test player. UTC timestamps below.

1. Canonical `recover_quarantined_to_idle` command `bed28280-8f18-4632-92e9-becc204d2d09`: CONFIRMED. ACTIVE / PERSISTENT_IDLE observed.
2. TEST ACCELERATION: existing Player consumable used twice through normal item UI to establish HP 71/71. No grants, SQL changes, policy changes or Recovery PASS claim.
3. One Farm map selection, then its normal confirmation at 04:53:35.227. No separate Start or harness start.
4. `world_map_teleport` `9bde4ac3-48b5-4341-91d7-fee6ee17c36f`: CONFIRMED. Arrival prt_fild01 (23,292).
5. Automatic `start_farm` `d1ce60b9-6978-4b99-928d-b516e30e7b43`: CONFIRMED. AUTO_FARM and target selection observed. Native diagnostic log contains AUTO_FARM_TARGET and scanning/shadow observations. No new Combat HIT acceptance claim.
6. One enabled Stop click at 04:53:53.324. `stop_farm` `e77effb8-d061-4cf5-a6b3-79ac5bb80d6c`: CONFIRMED. PERSISTENT_IDLE at (59,336) observed at 04:53:54.501.
7. Post-Stop observer: 20 samples, 04:54:12.479 through 04:55:11.815, all PERSISTENT_IDLE with empty farm target. No subsequent start_farm requests in command ledger; observed restart count 0. No claim about uninstrumented internal callback execution.

## Browser evidence correction

- Frame A 04:53:44.294: minimap heading prt_fild01 (45,309).
- Frame B 04:53:53.219: minimap heading prt_fild01 (55,332).
- Authoritative movement and Browser coordinate projection: PASS.
- Visual inspection of both PNGs shows the minimap canvas/character marker below the viewport crop. The heading is visible; marker movement is NOT proven.
- MINIMAP_MOVING_MARKER = INCOMPLETE_CAPTURE, not PASS and not a proven product defect.
- FIRST_BROKEN_EVIDENCE_TRANSITION = Browser capture framing -> visible marker comparison.
- No second Farm run was started after discovering this, preserving the exactly-one-run instruction. Request a narrowly authorized healthy-state marker recapture if required.

## Player LOG

PLAYER_LOG_FARM_HANDOFF = BLOCKED_NEW_PROJECTION_AUTHORIZATION.
No new projection, fake Life session, raw stdout feed, substring ownership filter or fabricated timestamp was created. D classification remains NEW_AUTHORIZED_PROJECTION_REQUIRED.

## Final read-only health at 05:33:15 UTC

- Native snapshot PASS; deployed artifact/config hashes all match receipt.
- login PID 28604, char PID 41564, map PID 33900; one of each. Dashboard PID 38068; DB PID 22792; health listeners and API healthy. OpenKore count 0.
- ProcDump attached to map PID 33900, process identity PASS; current generation dump folder contains no .dmp files. This is a generation-specific check, not a whole-history dump census.
- Player ACTIVE / resident / PERSISTENT_IDLE; empty farm target, task and last error; HP 0/71. Post-Stop observation began at HP 2 and ended at HP 0. Stopped mode does not establish survival or recovery PASS. No additional heal or gameplay mutation performed.
- `relocation-pending.json` exists as `{cancelled:true,characterId:150105,createdAt:1790484833384}`. It is a cancellation tombstone, not a pending destination. Dashboard readPersistedRelocation and restore paths honor cancelled=true. No new activation command observed.

## Lease disposition and remaining decision

LEASE_RELEASED = NO. Rollback = NO. No additional restart/deploy in the continuation verification.
Existing production-deployment-state receiptComplete requires live_acceptance_results.pass=true; finalize requires all first-promotion gates. release-failed requires restoration of the legacy baseline. Neither is satisfied by this partial evidence receipt. No manual lease deletion or fabricated full-PASS receipt.

M1_GAMEPLAY_CORE_DONE = NO (visual marker proof incomplete).
M1_LOCAL_HUNTING_DONE = NO (marker proof and Player LOG authorization remain).
NEXT_DECISION_REQUIRED: authorize a bounded healthy TEST_PLAYER moving-marker recapture, dispose/authorize the separate Player-safe LOG projection, and provide lease finalization disposition if partial acceptance is to be admitted. Do not leave the lease indefinitely without an owner decision.
BATON_GOVERNANCE_READY_TO_SOLIDIFY = NO; no governance/template mutation.

## Evidence retained locally

F worktree `.local/`: `ci824-6b87-player-window.jsonl`, `ci824-6b87-post-stop.jsonl`, `ci824-6b87-browser-proof.json`, `ci824-6b87-active-a.png`, `ci824-6b87-active-b.png`, `ci824-6b87-final-evidence.json`. These runtime artifacts are not committed.

Source checkpoint prior to this receipt: `c8e1dbaf9f77cafc0bb8a462f64d5f97e058f74d`.
Preserved source tests: D 61 executor + 33 scope + 19 regression groups; F 26 exact-root + 6 source guard + 25 exact replacement + 51 amendment + 48 promotion + 3 rollback. No repeated suites in this evidence-only continuation.
