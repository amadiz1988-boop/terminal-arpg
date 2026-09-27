# M1 shutdown successor deployment admission

## Successor 0ac986d follow-up

Authorization attachment `0ef6816d-8540-4582-8131-cc4a11ae0a18` was read.
Verified live remote/local SHA `0ac986d7569bbce7504a97e5037283a7e4c90070`,
tree `c9796d76552bebf7519fd2651ecfe0202e0da3f4`, ancestry from 54bd3bf exit 0,
map SHA256 `1853F55987C9288A9C076C820880F6937D99FEF48A33B94890731544330CE15C`.
Existing F shutdownContract=true; candidate's original ammo source gate PASS.
The missing-ammo blocker below is CLOSED for this successor.

Remaining first broken transition is the matched release command-schema
admission, before executing today's required Supply commands. Parsed exact
`conf/persistent_agent_commands.json` from candidate and read-only Production:

| Action | Candidate registered | Production registered/admitted |
| --- | --- | --- |
| configure_supply_policy | NO | YES |
| prepare_farm_switch | NO | YES |
| resume_paid_farm_switch | NO | YES |
| prepare_m1_acceptance_fixture | NO | YES |

Candidate persistent_agent.cpp contains the first three processors and dispatch
branches. F Web dashboard.mjs calls these commands. The candidate contract header
states the JSON is the common authority for admitted-action SQL, validation and
test builders. The runtime loads it from conf/persistent_agent_commands.json.
Therefore processor existence alone does not prove command admission.

Candidate start_farm also lacks current Production schema fields attackDistance,
attackMaxDistance, selfRecoverySkillSlots, supplyPolicy, shopNpcName and
shopServiceRoute. Storage/sell fields are not requested for restoration.
Candidate set_saved_town lacks Production optional saveX/saveY. These are recorded
as compatibility differences, not instructions to expand this workline.

No full paired-schema/live test was performed. Production still has its original
schema; this finding does not claim that a live request has failed. Replacing it
with the candidate schema would remove the listed registrations. Retaining old
schema with this new binary requires explicit matched-contract evidence, which
has not been supplied or established here. No schema was copied or modified.

Bundled remaining admission work: exact release/config compatibility above;
replacement for old V15 suite including retired economy assertions; missing
offline orchestrator/build-regression receipt bundle; release-ref and
non-descendant amendment support. Existing lease/rollback/single-runtime checks
remain mandatory. No additional gameplay capability was implemented, and no
gate was converted to unconditional PASS.

Current outcome: authorization YES; exact artifact verification PASS; shutdown
PASS; missing-ammo PASS; matched-command-contract NOT_PROVEN; controlled deploy
NOT_RUN; Player/Browser/Stop acceptance NOT_RUN; Production/restart/player mutation
NO; M1 done NO. Native ownership must deliver the aligned command contract or
exact compatibility evidence before F can safely deploy this source/artifact
pair. This does not request another identical deployment authorization.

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
