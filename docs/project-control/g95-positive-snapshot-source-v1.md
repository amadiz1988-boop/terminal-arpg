# G95 positive coherent snapshot source v1

PC scope ee9ac9f8-facf-41ff-8fb8-647e90423885 (2026-10-01T02:26:04.953Z).
Accepted Glass product stays 2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab; product diff0.
Native reference 2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1.
Native semantic patch 520dabc3fb73fc878efbd8f12eb06e6459f20975, refs/heads/codex/g95-coherent-snapshot-source-v1.
This is an isolated published descendant for Native owner review. Do not replace a newer canonical tree with the old base. Review/reconcile only the exact persistent_agent.cpp hunk.

## Producer and positive evidence

The actual C++ storage_item_identity/storage_slot_array/storage_inventory_slots/storage_slots and inventory_fingerprint are reused, not reimplemented in JavaScript.
pa_fixture_read_content extracts the original fixture snapshot's serialization body. The fixture wrapper retains refresh_inventory_generation. G95 const observer does no refresh/counter update/SQL/callback/dispatch.
Synchronous map-thread confinement is a call-site precondition; no live caller is installed. Native-owned account/char/runtime instance/map-session/epoch/revision/generation bind one observation; final tuple/fingerprint check rejects changed state.
Inventory preserves internalId, uniqueId string, slot index/order/null slots and all existing raw identity fields. Equipment is derived from the same inventory. All battle-status scalar fields, conditional Renewal fields, weapon stats and effect entries are serialized. Existing PA record state/config, HP/SP/Zeny, location/save are preserved.
Consumer checks tuple, partial slots/fields, status/HP/SP consistency, epoch/session, generation and derived equipment. Compare retains all raw content and observation binding, excluding only observation time and monotonic counters. Live binding remains null.

Actual compiled C++ functions with offline state doubles emit before/equipped/restored/loaded snapshots. Producer output and the exact three source file hashes are verified by consumer tests. The existing normal-player equipment plan and roundtrip harness consume those snapshots with synthetic receipts, fresh inverse generation, same command ID and 8000ms barrier. No Native action or Browser was executed.
Unchanged G97 executeSpec/component adapter issues source-only L2 PASS and TEST_EVIDENCE_ONLY receipt; L5 NOT_RUN and DEPLOYMENT_AUTHORITY=false. No executor/core/schema change.

Storage remains KNOWN_BASELINE_BLOCKED/STORAGE_SCRIPT_NOT_READY. Only already-loaded owner/type/stor_id/capacity metadata and raw slots are read. UNAVAILABLE is null, never an invented empty array. A compare with UNAVAILABLE certifies only the represented unavailable state, not actual persisted Storage content. No Storage operation or restoration is added.

## Exact remaining gates

Canonical reservation path was freshly checked at shared .local/project-control/baton-v1/state.json and was absent. No authority replacement or global census was attempted.
2000138/150094 and 2000035/150035 remain owner/auth/reservation UNKNOWN, no live admission. No secrets or sessions were read/created.
Native snapshot observation is independent of Character Life control: no additional controller/runtime, command or autonomous state transition. CHARACTER_LIFE_DIRECTION_COMPATIBILITY=PASS.
The G93 latest formal scope f5453a6e-9e4d-45c5-ad97-0f6cdea60736 is a Web-only formatter release. Native canonical remained clean at the reference during this patch. Its worktree was not changed.

## Bounded restoration proposal, disabled

Proposed recipe only, pending exact admission: item501, quantity1, baseline-absent across inventory, permanent/plain/no equip/card/options/bound/expiry. Record exact shop identity, buy P and sell S from authoritative shop receipt; require 0<=S<=P<=1000 Zeny and baseline Zeny sufficient for P. If actual approved shop facts do not satisfy these bounds, no action is admitted. No price is asserted here.
Before buy require no item501, known free slot and coherent baseline. After buy require exactly one new admitted unit at its returned slot/identity and Zeny B-P. SELL may target only that unit; expect B-P+S and its absence. Any additional inventory or Zeny delta blocks cleanup.
Future Journal preimage/intent/completion would bind exact recipe hash, account/char/owner/session/profile, baseline tuple and command receipts. Cleanup uses existing pa_fixture_set primitives only after independently accepted G95 authority: remove a remaining admitted new unit, and restore Zeny exactly B (bounded receipt-accounted delta). It never recreates baseline items.
All other inventory/equipment/storage/PA/status/HP/SP/location/save are VERIFY_UNCHANGED. Normal equipment inverse remains normal equip/unequip. No PA_AUTOFARM authority/run or mutation profile is adopted, implemented or activated.
Native binary publication and live binding require a new explicit deployment decision. This source deliverable does not expand G95 Web-only deployment or request a broad fixture grant.

## Reproduction

1. Run Native tools/pa-command-contract/test-g95-coherent-snapshot.py --output <fresh external dir>.
2. Set G95_CPP_EVIDENCE to that dir, G95_NATIVE_SOURCE_ROOT to its exact Native checkout, G95_G97_ROOT to raw-byte G97 07e17a closure, G95_POSITIVE_EVIDENCE and G95_READBACK_EVIDENCE to fresh artifact prefixes.
3. Run node --test scripts/test-g95-coherent-snapshot.mjs scripts/test-g95-native-readback.mjs scripts/test-g95-restoration-contract.mjs scripts/test-g95-acceptance-harness.mjs scripts/test-g95-functional-acceptance.mjs.
4. Affected existing Native fixture regression: test-pa-autofarm-fixture.py. Compile receipt and full build are separate from these offline assertions.
