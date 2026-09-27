# CI-824-TW final UI closure: lease disposition gate

Workline: M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1.
Authorization: user attachment 21f937b1-2e25-4a35-9d70-d68ee9c60aee.
Requested disposition: ACCEPTED_BASELINE_WITH_OPEN_UI_ACCEPTANCE_DEBT.
Status: BLOCKED_NEEDS_PROJECT_CONTROL_DECISION at LEASE_DISPOSITION.

## Current verification

At 2026-09-27T07:43:38Z, existing canonical snapshot and hash verifier passed:

- Native 6b87b345f18049d4cbba6d68cc1fee0447f6081e; Web c514feca8042157393060c054631ab7f1c440221.
- Runtime login/char/map each one; Dashboard and database healthy; OpenKore zero.
- All Native deployed artifact/config hashes match the accepted Native receipt.
- Existing verifyLegacyBaseline reports rollbackReady=true; legacy baseline match=false as expected after candidate deployment. This verifies the preserved legacy rollback, not restoration.
- TEST_PLAYER 150105 ACTIVE/PERSISTENT_IDLE, empty farm/task/error, HP 0/71. No gameplay mutation this continuation.
- Same lease remains ACTIVE, owned by F; pending first-promotion record remains present.
- State phase FIRST_PROMOTION_NATIVE_STAGE_COMPLETE; drift OPEN / FIRST_PROMOTION_PENDING_FINAL_RECEIPT. This journal has not been finalized. Do not assert no pending promotion transaction.

## Exact executable gap

Fresh fetched origin/main = 3a14f0372da5b0a443763b4738df2f2137a287f5, matching F source. Bounded git search in ops/ro-stack and docs/project-control finds no ACCEPTED_BASELINE_WITH_OPEN_UI_ACCEPTANCE_DEBT / OPEN_UI_ACCEPTANCE_DEBT implementation.

Existing ops/ro-stack/production-deployment-state.mjs:

- receiptComplete requires live_acceptance_results.pass=true.
- finalize requires result PROMOTED and every first-promotion gate, including live_acceptance, to pass.
- commitAcceptedBaseline repeats these checks before writing the accepted state.
- release-failed requires actual restoration of the legacy baseline and intact rollback.

Neither existing route expresses accepted deployment with explicitly open UI acceptance debt. Direct lease removal would leave the pending first-promotion journal and legacy state unreconciled. Calling finalize with false full acceptance would fabricate evidence. Neither action was performed.

FIRST_BROKEN_TRANSITION = authorized disposition -> supported governance state transition.
REQUIRED_NEXT_ACTION = provide/authorize the exact bounded governance transition for the requested disposition, preserving hash/provenance/rollback/owner gates and explicit UI debt without a full M1 PASS assertion. This is a governance admission decision; no general lease bypass is requested.

## Scope retained

No accepted Farm/arrival/AUTO_FARM/target/Stop gates reopened. No recovery changes, potion grants, SQL HP edits, new fixture, production deployment or restart. Moving-marker flow not started because phase-one disposition has no supported execution path. A handoff is conditional on marker PASS and has not been sent.

LEASE_RELEASED=NO; M1_LOCAL_HUNTING_DONE=NO; CURRENT_BATON_OWNER=F; ACTIVE_BATON_OWNER_COUNT=1.
Existing marker and Player LOG debts remain unchanged. Local read-only evidence: .local/ci824-ui-current-evidence.json.
