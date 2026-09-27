# M1 shutdown successor deployment admission

## Successor 18cc946f: contract closed, deployment admission blocked

Authority: user attachment `bb2928cd-be22-477a-b678-144a328ae947`.
F to D handoff and D to the same F completion return both succeeded.
D returned source/component PASS; this is not Production acceptance.

Independently verified on 2026-09-27:

- Local HEAD and live GitHub `refs/heads/codex/m1-start-farm-profile-alignment-v1`:
  `18cc946fc21ebfaed52b7150c143afcc70351997`.
- Tree: `48f733681194961514502b7986596f88e9cab001`.
- Map binary SHA256:
  `8F09EE3AAB4AF7B9FAD854EAE3EFCAB594B8D3EB5C7B9235260628A633CC27EF`.
- Materialized command schema SHA256:
  `0362DE7E4F7E35B4A3807ED73A9D93007BE7ACC556920B13CE9B42E9D9079511`.
- Existing real-Web default payload diagnostic: PASS, validator exit 0,
  undeclared fields empty, strict unknown-field validation retained.
- Existing untracked test output directories preserved and not deployed.

Read-only invocation of the actual `verifyNativeRemote` admission function
returns `NATIVE_SHA_NOT_APPROVED`. The current governance authority still pins
`2eae230904970c7368e1d1f8752bf4b1033cb2cd` and `refs/heads/main`.
This is a mismatch between the newly authorized release and the machine-readable
admission policy, not withdrawal of the user's deployment authorization.

The candidate is not a descendant of deployed `2eae2309`:
`git merge-base --is-ancestor <deployed-sha> <candidate-sha>` exits 1.
`validateNextNativeAmendment` requires `descendant === true`; remote verification
and manifest/build validation additionally require main. These are separate
gates: changing the accepted SHA alone cannot admit this release truthfully.
The existing mandatory V15 suite and build receipt requirements also remain
unresolved as recorded below. No gate was removed or represented as PASS.

Required next decision is the governance scope for an exact, non-fast-forward
replacement admission, including its applicable test receipt mapping. Such a
path must preserve exact source/artifact/config pins, capability coverage,
rollback, same-owner lease and single-runtime checks. No second deployment
authorization is requested. No change to gameplay or Native source is needed
to close the now-passing start_farm contract.

FIRST_BROKEN_TRANSITION = authorized successor -> machine-readable deployment admission
START_FARM_CONTRACT = PASS / component only
BIDIRECTIONAL_WORKER_HANDOFF = PASS
DEPLOYMENT_ADMISSION = BLOCKED / NATIVE_SHA_NOT_APPROVED
CONTROLLED_DEPLOY = NOT_RUN
PLAYER_FLOW / BROWSER / NORMAL_STOP = NOT_RUN
PRODUCTION_TOUCHED = NO
RUNTIME_RESTARTED = NO
PLAYER_STATE_MUTATED = NO
M1_LOCAL_HUNTING_DONE = NO

## Successor 18eba1e follow-up

Read conditional authority `e8d0937b-8b89-445c-8519-933fdc86955a`.
Live remote ref/local HEAD=`18eba1e6ba03bd1cbd360eb8646d1d5746878efd`;
tree=`9e470b3a6d9c15d3c96ab7c7a8b12dee66ae1c14`.
Measured map SHA256=`586C0ED35C7D963EDBA2EC729BF08B930A753A4113A4DD5237CE61FE7FEA1E0A`;
schema artifact SHA256=`95AD5DF2FBECA9ECBD88F017A993EFEDC89BBF206A3714DA6161A993D86A2D1D`.
These match the handoff. Three Supply command registration gap is CLOSED.
Exact candidate schema is required; whole old Production schema reuse is not
authorized by D's three-command compatibility proof.

Executed `scripts/check-m1-release-start-farm-contract.mjs <candidate-root>`.
It uses real Web defaultCanonicalConfig/resolveFarmExecutionProfile and the
candidate compiled test_pa_contract.exe, with a unique temporary JSON matrix.
No server, DB, credentials, fixture mutation or Production write is involved.

Result: validator exit 1, PA_COMMAND_CONTRACT_FAIL 1. Expected valid Web
start_farm payload was rejected as unknown_field / invalid_payload, with exactly
`attackDistance` and `attackMaxDistance` undeclared. Both are unconditionally
produced by current Web resolveFarmExecutionProfile, including defaults 1/1;
buildCanonicalFarmRules merges that profile into start_farm payload. Candidate
start_farm has strictUnknownFields=true. The outcome assertion fails while
class/reason/unknown-field assertions pass. This is an actual component boundary
failure, not a claim of an executed live Player failure.

First diagnostic attempt exposed a test-harness assumption: unexpected INVALID
still reads expect.class/reason. Missing those fields caused the diagnostic
executable to assert. Diagnostic matrix now provides them while still requiring
PASS, and the rerun exits normally with the single intended outcome failure.
No map-server was executed or crashed by this test.

FIRST_BROKEN_TRANSITION = Web start_farm payload -> Native schema validation
NATIVE_VERSION / BINARY / SCHEMA_HASH = PASS
THREE_SUPPLY_COMMAND_REGISTRATIONS = PASS
DIRECT_FARM_START_CONTRACT = FAIL
PRODUCTION_TOUCHED / RUNTIME_RESTARTED / PLAYER_STATE_MUTATED = NO
LIVE_ACCEPTANCE / BROWSER / NORMAL_STOP = NOT_RUN
M1_LOCAL_HUNTING_DONE = NO

Other previously recorded optional-field/parser compatibility and governance
bundle/ref/amendment requirements remain unresolved. Do not infer all start_farm
fields are compatible merely by adding two declarations: Native parsing and
execution must match the Web's accepted contract. No Native patch, Web field
stripping, old-schema implicit reuse or gameplay redesign was performed.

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
