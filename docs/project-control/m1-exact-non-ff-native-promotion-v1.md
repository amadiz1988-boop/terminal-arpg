# M1 exact non-fast-forward Native replacement

Authority: user attachment `00e8952e-9cbd-4262-b65b-4ac28e7128c1`.
Scope: deployment admission and release packaging only. Native and Web gameplay
sources and Native schema semantics are unchanged by F.

## Exact identity

- From: `2eae230904970c7368e1d1f8752bf4b1033cb2cd`.
- To: `18cc946fc21ebfaed52b7150c143afcc70351997`.
- Tree: `48f733681194961514502b7986596f88e9cab001`.
- Private canonical remote: `amadiz1988-boop/ghost-island-rathena`.
- Ref: `refs/heads/codex/m1-start-farm-profile-alignment-v1`.
- Lease: `869f1725-dbd0-452d-b9dd-37ee79cc3f9a`, owner `F｜M1 最終整合`.
- Mode: `EXACT_APPROVED_NON_FAST_FORWARD_REPLACEMENT`.

`exact-native-replacement.mjs` pins this tuple, tree, complete name/status diff,
all three binaries and schema. Ordinary main/fast-forward behavior remains.
The exception requires the real deployed predecessor and the same active owner
lease. Amendment history rejects reuse; another target, predecessor, ref, tree
or binary is rejected. Deploy rechecks source and remote before stopping runtime.
No Native main merge, force push, history rewrite or generic non-FF switch exists.

## Build provenance and schema bytes

F reuses D's approved Release artifacts without recompiling or overwriting them.
The original successful rebuild is captured tool execution
`exec-715c7005-f63c-4088-8135-13e2b8580b51`, exit 0, 138232 ms.
See `m1-18cc-build-execution-evidence.json`. This is an execution transcript,
not an original raw MSBuild log; D did not save a raw log. The committed D report,
unchanged tracked donor source, exact GitHub tree and three measured hashes bind
the approved artifact set. No byte-identical fresh rebuild is claimed.

Packaging clones the exact release ref into a new clean build boundary, copies
only the three pinned binaries and runs the real candidate test programs there.
No Production source or untracked donor outputs enter the package.
Generated test outputs are preserved outside the clean source boundary.

- Map: `8F09EE3AAB4AF7B9FAD854EAE3EFCAB594B8D3EB5C7B9235260628A633CC27EF`.
- Login: `91B2ACC936076B1374AB8FC67F32522D45981E866A58AC29F5D8EC3D8C5A2FD3`.
- Char: `468B1C48C62E8E136AE5B6FBA8EE49F9419F01A7742F7DFE686316518FA22EB7`.
- Schema Git blob: `7298bc4e44158a2a472cf3492f81978e20863a5e`.
- Schema LF SHA256: `CFFD28CC4416D8A14048823C0FBEB1772B3F9BF243BB88AF4D04AB5ED5CB3C05`.
- Clean Git CRLF SHA256: `271157B150DDC66AE8474FEB52B7BD6CF4C58F022D635F72965361EB2BF879C2`.
- D mixed-EOL reference: `0362DE7E4F7E35B4A3807ED73A9D93007BE7ACC556920B13CE9B42E9D9079511`.
- Production schema preimage: `4A7392E038F4394E5B5CE7F5EB6F3CFD4C1E835D46EEC582DC9EFA608AE6FCF2`.

Materialization uses Git `core.autocrlf=true`; normalization must reproduce the
exact LF blob hash and contractVersion 1. Deployment copies the frozen CRLF
image unchanged and pins both image and preimage. No implicit old schema reuse.

## Test coverage mapping

All 17 ordinary regression groups remain mandatory. For this exact reconstructed
release only, the old absent `Test-M1V15ExecutorFixture.ps1` is replaced by pinned
current coverage, not a unconditional PASS or restoration of retired features:

| Required boundary | Candidate test evidence |
| --- | --- |
| Settings/profile/parser/executor | build-and-test-start-farm-profile; actual Web constructor validator |
| Fixture auth and unknown payload rejection | existing PA contract C++ matrix and Test-PaCommandContract |
| Three Supply command contracts and ownership/CAS | test-m1-schema-alignment, real Web payloads |
| Current M1 direct Farm / Supply | test-m1-reconstructed-release and supply-recovery |
| Shutdown / restart / farm target | original required groups plus shutdown handoff stress |
| Missing-ammo safe idle | original source test plus Renewal/classic C++ matrix |

Retired storage/economy fixture assertions are outside the user's current M1
scope and remain unimplemented. All applicable safety boundaries above require
actual successful process exit and immutable log pins. A missing or altered log
blocks admission. Existing capability, rollback, runtime and lease gates remain.

## Predeploy evidence (2026-09-27)

- Exact policy tests: 24 PASS, including all nine requested cases.
- Amendment-chain tests: 51 PASS, including real history validation of exact
  non-FF transition and negative predecessor/target/hash/schema/lease cases.
- Native promotion: 48 PASS; active amendment: 27 PASS.
- Runtime schema artifact: 15 PASS; intermediate rollback: 3 PASS.
- Candidate real programs: 16 PASS, representing 17 required groups plus
  additional profile/Supply/shutdown/ammo coverage.
- Read-only real plan: eligible true, descendant false, rollbackReady true,
  runtimeMatchesDeployed true, shutdown PASS. Production unchanged at this gate.
- TEST_PLAYER 150105 remains PERSISTENT_IDLE before deployment.

Package: `C:/Users/Administrator/AppData/Local/Temp/m1-exact-18cc-20260927-f4`.
Build receipt SHA256: `7EDC3546CC64D9090572D2D2DFA1A5969D8BC3E334AE2871842EA50F252984E2`.
Candidate manifest SHA256: `859F0B05337A357EA953DE62090C2E585BCBED6F48D1891B1B55948429A8B375`.
Rollback covers the three currently deployed binaries and exact schema preimage.
Earlier failed packaging attempts remain local evidence, excluded from deployment.

## Controlled deployment and actual Player failure (2026-09-27)

Governance checkpoint `94e66a38e3a346e62f1772691ad5cea0b6f8e605` was pushed by
normal fast-forward to Web governance main. Native main was not changed.
The real `amend` and `deploy` actions passed under the same F lease.
Production receipt: `.local/ro-stack/native-promotion-receipt-18cc946fc21e.json`.
The old runtime retired gracefully, with no forced termination. The mandatory
new-candidate `graceful-cycle` also passed in 10085 ms, with its separate receipt
`.local/ro-stack/native-graceful-shutdown-live-869f1725-dbd0-452d-b9dd-37ee79cc3f9a-18cc946fc21e.json`.
The original deploy receipt retains its initial PENDING graceful status; the
new immutable graceful receipt and pending-state reference supply final evidence.

At `2026-09-27T02:54:48.785Z`, the real adapter snapshot passed:
login 36560, char 43556, map 50184, Dashboard 38068; one canonical Native
instance each, OpenKore 0. ProcDump is attached to map 50184. All three deployed
binary hashes and the CRLF schema hash match the pins above. Dashboard and DB
were not restarted. No gameplay source or schema semantics were edited by F.

### Bounded Player evidence

- Legal existing TEST_PLAYER account 2000163 / char 150105, group-0 player flow.
- Natural state: morocc (156,47), PERSISTENT_IDLE, HP 71/71, SP 17/17,
  supplyRequired false and saved supply.enabled false. No fixture mutation,
  inventory manufacture, settings edit or test acceleration was performed.
- Browser selected prt_fild01 and confirmed exactly one Farm request.
- Native command `6b615c0b-3d28-4030-88d6-4f6700cd44f6`, requested at
  `2026-09-27T02:53:10.199Z`: `world_map_teleport`, REJECTED, `invalid_payload`.
- Dashboard log: `WORLD_MAP_TELEPORT_BLOCKED char=150105 reason=invalid_payload`.
- FIRST_BROKEN_TRANSITION = Native command received -> payload accepted.
  The specific invalid field is not established by this bounded run.
- Browser first showed waiting for authoritative arrival, then timed out with
  `伺服器尚未確認傳送，請查看角色目前地圖`. No second Farm/Start was submitted.
- No arrival, AUTO_FARM, SCAN or TARGET occurred. Browser LOG/minimap success
  is NOT_REACHED; the player remained at morocc. Supply is NOT_REACHED /
  CURRENT_STATE_NOT_ELIGIBLE, not a demonstrated Supply failure.
- Final state remains PERSISTENT_IDLE, empty task and farm target, no pending
  relocation file. Browser Stop is disabled. NORMAL_STOP = NOT_REACHED;
  POST_STOP_RESTART_COUNT = NOT_MEASURED (no Stop action). The bounded action
  window shows no new start_farm command or automatic restart.

Evidence directory: `C:/Users/Administrator/AppData/Local/Temp/m1-exact-18cc-20260927-f4`.
Files: `player-settings-preimage.json`, `player-pre-farm.json`,
`farm-observation.jsonl`, `final-evidence.json`, `browser-farm-rejected.png`,
`browser-final-idle.png`. The legacy helper used for player-pre-farm reports a
disagreeing DB listener flag; its health result is not used as acceptance.
Current F console health and the canonical deploy adapter independently pass.

### Final gate

DEPLOY_TOOL_ROOT_CAUSE = Fixed-main descendant-only admission excluded exact reconstructed release.
EXACT_NON_FF_REPLACEMENT_AUTHORIZED = YES.
ARBITRARY_NON_FF_DEPLOY_ALLOWED = NO.
BYPASSED_EXISTING_GATE_COUNT = 0 (applicable coverage mapping above).
SOURCE_SHA_LOCKED_REBUILD = PASS, D approved build evidence reused; no F fresh rebuild claimed.
EXACT_NON_FF_ADMISSION_TEST = PASS; ARBITRARY_NON_FF_DENIAL = PASS.
ROLLBACK_READY = YES, exact old three binaries plus schema preserved.
LEASE_ACQUIRED = PASS; MAIN_MUTATED_FOR_ADMISSION = NO.
DEPLOYED_NATIVE_SHA = 18cc946fc21ebfaed52b7150c143afcc70351997.
DEPLOYED_SCHEMA_PROVENANCE_SHA = same candidate; SCHEMA_CONTRACT_VERSION = 1.
PLAYER_FLOW = FAIL; BROWSER_ACCEPTANCE = FAIL.
ROLLBACK_EXECUTED = NO (startup/health passed).
LEASE_RELEASED = NO (neither successful acceptance nor rollback receipt exists).
M1_LOCAL_HUNTING_DONE = NO; PRODUCTION_TOUCHED = YES; READY / DONE = BLOCKED / NO.

The remaining command-contract failure is outside the user's deployment-tool-only
edit scope. No Native/Web gameplay changes were attempted. Project Control must
authorize the exact Web/Native world_map_teleport contract closure or direct a
controlled rollback. The lease remains held; final promotion is not finalized.
Future unapproved non-FF deployment remains DENY, with no wildcard authorization.
