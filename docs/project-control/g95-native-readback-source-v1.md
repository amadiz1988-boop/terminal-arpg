# G95 Native readback source boundary v1

PC scope: G8L-95 comment bf71e441-4c42-43f1-8515-ed572ce27de2, created 2026-10-01T02:00:06.862Z, updated 02:00:45.555Z.
Identity spec: 13dfa46dafc3ee633b48fcbf1c1854de9547f535. Glass product: 2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab, unchanged.

## Qualification

2000138/150094 and 2000035/150035 remain CANDIDATE_ONLY.
The existing identity-qualification inventory is historical persisted evidence, not a fresh coherent Native snapshot. Previous is_test, graduation, idle and zero-session observations confer no ownership.
Exact canonical .local/project-control/baton-v1/state.json was absent at this readback. No matching current G95 ownership/reservation/release grant or lawful existing Player session evidence was found in the bounded canonical fixture records. This does not prove no owner exists.
No new login, credential read/reset, session creation, SQL query or character takeover was performed in this continuation. Both candidates lack complete existing admission. Fresh auth validity and current conflict freedom remain UNKNOWN.

## G97 reuse and bounded gaps

Reuse G97 1.1.0 source 07e17a17653b69e482c6801679441b05fcec9515.
Exact 73-file closure digest: ed5035778659b45a3b97ba3b3035655a6a51c4833fe4a6b47ed13b88e326bcd4.
Reconstruct bytes from Git blobs and verify each closure hash; a CRLF checkout must not be described as matching this digest.
The existing executeSpec createAdapters seam runs G95_READBACK at L2 with mutates=false. Core/schema/authority are unchanged. A real G97 BLOCKED report and verified TEST_EVIDENCE_ONLY receipt are produced, with L5 NOT_RUN. This proves rejection wiring only.

G97 live admission lists refine/storage/merchant/teleport/auto-farm, with no G95 full identity/restoration profile. Its SQL reader requires secret access and does not yield a coherent full Native baseline. Neither path was invoked.
The adapter reads referenced files only inside an evidence root and verifies raw hash plus exact account/char/workline binding. Existing canonical test receipt verification is reused, then rejected as identity authority. No accepted G95 owner/session/graduation/restore reference reader was located. Other documents are rejected with CANONICAL_G95_AUTHORITY_READER_UNAVAILABLE, even if caller flags or ACK strings are nonempty. This is an incomplete, fail-closed admission seam, not a live qualification implementation.

## Native producer evidence

dashboard.mjs parseLiveInventoryRows omits instance/unique identity, bound, expiry, options, grade and switches. serverAgentInventoryItems does not restore these fields.
The Promise.all character/read-model/dialog reads do not establish one coherent observation across character, inventory, equipment, storage, PA config/intent and HP/SP/status.
inspectProjection preserves the entire supplied raw object, unknown metadata and 64-bit ID strings. Missing identity/metadata and all current projections yield BLOCKED, baseline=null. No synthetic defaults or SQL-to-Native authority upgrade are permitted.

Needed producer contract: exact account/char, native epoch plus snapshot sequence/observation, revision and inventory generation; all inventory/equipment/storage raw metadata (instanceId/uniqueId strings, itemId, amount, index, equip masks, refine/cards/bound/expiry/options/grade/switches); Zeny, map/x/y, PA mode/config/intent, HP/SP/status. Atomic observation or documented producer consistency protocol must cover all fields. Missing or inconsistent components must block.

## Equipment and economy offline coverage

Existing /api/item-action maps equip/unequip to equip_item/unequip_item with expectedRevision, inventoryIndex, itemId and inventoryGeneration. equipmentOfflinePlan produces no transport and preserves metadata; an inverse plan uses fresh generation/revision.
An explicitly synthetic permanent-item fixture exercises existing roundtrip receipt/readback/barrier and full-content comparator. Unknown/expiring/irreversible item effects reject. HP residual fails; counters remain monotonic. No synthetic receipt is represented as live evidence.
Existing BUY/SELL transport-free tests and same-commandId/no-resubmit guards remain unchanged. 8000ms barrier preserved. No Native restoration profile is activated.

## Proposed full-restore scope, not enabled

Recommend one bounded SOURCE authorization: Native/G97 owner defines a G95-specific coherent readback and full-content restoration contract for a future dedicated G95 TEST_PLAYER identity. Exact account/char assignment, lawful auth transport and durable exclusive reservation require separate PC admission before any live use. Do not borrow either unresolved candidate.

The source proposal is restricted to:
- one exact account/char, group 0, legitimately graduated; no onboarding rewrite;
- one permanent equipment instance, exact instance/unique IDs and original slot/masks, no refining/cards/enchant or expiring effects;
- BUY/SELL limited to PC-listed item/quantity and bounded Zeny delta, only after exact identity-preserving compensation is proven;
- full preimage of inventory/equipment/storage, metadata, Zeny, location, PA mode/config/intent, HP/SP/status; no regeneration equivalence;
- baseline document with source/profile/version/hash, producer snapshot binding, owner/reservation/auth references, admission and command receipts;
- cleanup through canonical native authority, receipt plus coherent readback, content exact and counters monotonic; unrelated item or session drift blocks;
- raw before/after residual report; timeout/ambiguous command reconciles only same ID, never blind resend.

Profile M1_ECONOMY does not satisfy graduated G95 full restoration. Items/Zeny restoration remains DISABLED. Negative tests required before future admission include wrong owner/account/char/profile/hash/epoch, expired auth, incomplete graduation, concurrent session, partial snapshot, dropped metadata, rounded IDs, missing restore adapter, ambiguous receipt, nonzero residual and replay. No deployment, permissions expansion, lease or transaction is authorized by this proposal.

## Reproduction

Set G95_G97_ROOT to a verified raw-byte G97 closure and G95_READBACK_EVIDENCE to a new artifact prefix.
Run node --test --test-reporter=tap scripts/test-g95-native-readback.mjs scripts/test-g95-restoration-contract.mjs scripts/test-g95-acceptance-harness.mjs scripts/test-g95-functional-acceptance.mjs.
Each G97 run creates a unique output directory, preserving prior failure evidence.
