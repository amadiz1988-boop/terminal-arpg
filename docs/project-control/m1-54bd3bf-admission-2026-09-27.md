# M1 shutdown successor deployment admission

Workline: M1_FINAL_PRODUCTION_PLAYER_FLOW_ACCEPTANCE_V1.
Conditional deployment authority was read from user attachment
`3e4be2cf-6d6f-4a60-a710-a923cae00353`.

## Successor verification

- SHA: `54bd3bf102f9c233731afb0b4417d59afefb8665`.
- Tree: `cdb3d2ffb1cab5c919a354930e00e1d0a7be42ea`.
- Canonical GitHub ref: `refs/heads/codex/m1-native-shutdown-safety-release-v1`.
- Local HEAD/tree and live remote ref match.
- Map SHA256 independently measured:
  `811D785908D81D72DFF839791F4F0B132734273DB0BE8D00A5386F1ED55F45A6`.
- `git merge-base --is-ancestor fb2c74c1ed61fa5bc9c96c9361ead3521d516191 HEAD`: exit 0.
- Exact existing F `shutdownContract`: true. Prior shutdown blocker CLOSED.
- D's committed `tools/pa-shutdown-handoff/M1-SHUTDOWN-RELEASE.md` records source
  tests, full build and zero gameplay changes. These are source evidence only.

## Existing admission suite compatibility

No source archaeology or gameplay implementation was performed. The existing
deployment contract's required suite paths were checked, then its read-only
source predicates were evaluated against this exact candidate.

- `Test-PaRestartRestore.ps1`: PASS, 39 checks.
- `test-auto-farm-target-acquisition.mjs`: PASS, 24 checks.
- Required `Test-M1AmmoBlockedSource.ps1`: absent from new tracked tree.
- Required `Test-M1V15ExecutorFixture.ps1`: absent from new tracked tree.
- Existing build orchestrator `tools/canonical-source-validation/run-offline.ps1`:
  absent from new tracked tree.

The previous deployed release's exact `Test-M1AmmoBlockedSource.ps1` was reused
read-only with `-Root` pointing to the new candidate. Test source:
`C:/Users/Administrator/.codex/worktrees/github-reconstruction-v6/native-build-2eae-attack-observe-20260926/source/tools/pa-command-contract/Test-M1AmmoBlockedSource.ps1`.
Result: exit 1, `M1_AMMO_BLOCK_PREDICATE_SOURCE_FAILED`.

Bounded symbol lookup in candidate persistent_agent.cpp found none of:
`farm_weapon_ammo_block_reason`, `AMMO_REQUIRED`, `AMMO_UNAVAILABLE`,
`AMMO_TYPE_MISMATCH`, `COMBAT_RESOURCE_BLOCKED`.
Candidate battle.cpp retains `ARROWFAIL_NO_AMMO` and
`USESKILL_FAIL_NEED_MORE_BULLET`. Native legality evidence therefore does not
establish the older PA safe-idle transition contract. This is a source admission
mismatch; no live missing-ammo behavior or gameplay failure is claimed.

The missing V15 suite was NOT copied or run: it contains historical storage/sell
fixture assertions, so its applicability must be reconciled with current M1
before becoming a new-candidate admission requirement. No retired M1 behavior
was restored to satisfy an old test.

Other unchanged admission gaps remain: authority/ref is still main and prior
candidate; amendment is descendant-only; the new release needs an exact
artifact/build/regression bundle rather than an untracked-directory deployment.
No generic gate relaxation or hardcoded PASS was introduced.

## Outcome

FIRST_BROKEN_TRANSITION = successor release -> capability-preserving deployment admission
SHUTDOWN_CONTRACT = PASS
MISSING_AMMO_SAFE_BLOCK_ADMISSION = FAIL / source-contract mismatch
CAPABILITY_SUPERSET = NOT_PROVEN
UNTRACKED_OUTPUT_INCLUDED_IN_DEPLOYMENT = NO
PRODUCTION_TOUCHED = NO
RUNTIME_RESTARTED = NO
PLAYER_STATE_MUTATED = NO
PLAYER_FLOW / BROWSER / NORMAL_STOP = NOT_RUN
M1_LOCAL_HUNTING_DONE = NO

Native/product ownership must classify the missing PA safe-block contract as
preserved by exact replacement evidence, an explicitly approved supersession,
or a release regression requiring restoration. Deployment authorization itself
is already present; another identical authorization does not resolve this gate.
No message was sent to another thread and no Native source was changed.
