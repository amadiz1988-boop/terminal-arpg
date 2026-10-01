# G95 identity qualification and exact restoration review V1

AUTHORITY: PC 6017e659-644a-4913-bce5-cc092e5ed029, 2026-10-01T01:38:15.325Z and user bounded identity dispatch.
GLASS_SOURCE_ACCEPTED: 2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab. This supplementary branch changes no product files, grants no fixture authority and is not a deployment candidate.
DEPLOYMENT_AUTHORIZED = NO. No new transaction, lease, registration, login/session creation, gameplay or SQL mutation. No UI redesign or repeated Glass audit.

## Evidence and limits

Fresh read-only census contains all32 is_test characters,15 matching canonical queryOnboardingProgress graduation (class>0 or terminal_academy_graduated>0). Persisted inventory/storage includes every SQL item column, exact row/unique identities, cards/options/bound/expiry/grade. PA state and web/life session counts are captured. Web counts use canonical millisecond expiry and mean unexpired stored sessions, not active Browser ownership: TEST_PLAYER392, Refine1, Storage2 at this snapshot. The first census used an invalid SQL clock comparison; it is retained as invalid evidence and superseded by the corrected census. Online persisted SQL rows are not a coherent Native in-memory acceptance baseline; current inventory generation and live item indices still need an authorized Native readback adapter. Unknown ownership is not free ownership.

Evidence root: C:/Users/Administrator/.codex/artifacts/g95-identity-qualification-20261001-01. inventory.json contains every requested character field; identity-table.md is the readable matrix. Job is recorded as authoritative numeric CLASS_ID, without guessed localized labels. Auth review reads only credential presence and performs existing scrypt comparison in memory; hashes/passwords/cookies are never written to evidence. Offline password match does not claim successful Player Web login. No POST occurred.

## G95 acceptance identity options

| Option | Identity | Qualification / conflict | Decision |
|---|---|---|---|
| A | Existing TEST_PLAYER2000163/150105 | credential matches offline, group0/test, but class0/stage0/not graduated. Shared canonical fixture, no new G95 exclusive grant | REJECT current sweep; do not advance or mutate |
| B | Historical graduated test2000138/150094 AssassinGateThief; alternative2000035/150035 JobTestArcher | class17 / class3, idle at census, no active web/life sessions; credentials not located among the reviewed canonical keys; G95 ownership/exact restoration not established | CANDIDATE_ONLY; no reuse, no assumption that idle means unowned |
| C | Proposed CI824_G95_ACCEPTANCE_TEST | no account/character assigned; dedicated normal player/test/G95 owner would avoid cross-workline baseline pollution | PC proposal only, not an eligible existing candidate |

PC_RECOMMENDED_CANDIDATE = NONE_FULLY_QUALIFIED. Preferred decision is whether to authorize C after prerequisite contracts exist, or investigate B credentials/owner/restoration without using it. No arbitrary ID chosen.

Refine2000165/150107 and Storage2000166/150108 both class0/stage0, credential match offline, group0. Refine belongs to G91 standby; current Native source admits its Refine-only profiles, not economy. Storage belongs to G92; failed S16 did not deploy its candidate. Neither is transferred to G95. Merchant credential file exists but no matching login account or character exists. Do not infer a provisioned Merchant identity. AutoFarm G93 identity remains UNASSIGNED per PC 4fcd1db5; no reuse. Other graduated test characters remain candidate-only with unknown owner/auth/restoration.

## Existing economy fixture source review

Sources: accepted Web ops/ro-stack/test-fixture-command.mjs:createM1AcceptanceFixtureTransport and scripts/lib/economy-test-player.mjs; canonical Native2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1 src/map/m1_acceptance_fixture.hpp:140-173 and src/map/persistent_agent.cpp:10564-10692. Source semantics do not prove deployed admission.

M1_ECONOMY_SETUP_V1/CLEANUP_V1 bind only account2000163/char150105. Inputs cannot choose another target/item/Zeny/map. Setup requires inventory and storage502/503 zero, capacity/weight, loaded storage, inactive fixture, NV_BASIC unlearned level0. It saves Zeny/basic-skill preimage, grants temporary NV_BASIC6 and one502/503. Cleanup requires active fixture, each total<=1, deletes remaining recipe items from inventory/storage and restores original Zeny and basic skill. It does not preserve arbitrary preexisting item identity, original map/PA configuration, full equipment or all inventory metadata. It does not rewind revision/generation. Partial failure requires reconciliation, never blind retry.

ECONOMY_FIXTURE_REUSE = NOT_SUITABLE_AS_IS for the requested graduated G95 full exact restore. REUSE_AS_IS is limited to its existing exact identity/empty recipe and verified deployed authority; that identity is ineligible for this sweep. Bounded extension would require new PC Native/fixture authority and dedicated durable preimage/restoration, outside this phase. No extension implemented. A newly graduated character's permanent Basic Skill cannot be assumed compatible with the level0 precondition.

## Equipment contract

Before any action, PC must bind account/char, G95 exclusive reservation, normal group/test/graduation, usable Player auth, no competing session, and an admitted restoration contract. Capture coherent Native readback: account/char, revision/generation/epoch, slot/equip mask, inventory index, stable item instance and all metadata (itemId, amount, refine, cards, bound, expiry, options, unique ID, grade, switches and any other raw fields). Do not coerce64bit IDs to Number.

One normal Browser equip/unequip command with one commandId. Match CONFIRMED receipt and resulting revision/character, authoritative equipment/inventory content and visible Browser projection. Cleanup uses the legal inverse action against the current generation/index and the same stable item identity. The cleanup has its own commandId and receipt. Only after complete before/after comparison may content residual be zero. If equip affects HP/SP/status, baseline capture must include those restorable fields or block. No time-limited or destructive-effect equipment fixture is approved by this review.

## BUY / SELL contract

Baseline includes exact inventory and equipment instances/content, Zeny, map/x/y, storage, PA mode/config/intent and all relevant state. Capture monotonic counters separately. Choose only a PC-approved reversible recipe with a durable full preimage. BUY and SELL each use one normal Player Browser submission, terminal receipt, exact Native item/Zeny delta and visible projection; stop immediately on401/409/429/404/timeout/ambiguous. Query the original ID only, never reopen/resend or auto-cleanup an unresolved action.

BUY cleanup cannot be a resale assumption because buy/sell prices differ. SELL cleanup cannot regenerate a visually equivalent item. Approved Native fixture must restore exact preexisting instance identity or constrain the recipe to a fixture-created consumable whose original baseline was absent, restore exact Zeny and remove all recipe residue. Existing general restoration for a graduated G95 identity is NOT_IMPLEMENTED/NOT_ADMITTED. Full map/storage/PA restore remains mandatory; inverse trade alone is insufficient.

The offline capture/compare model in scripts/lib/g95-restoration-contract.mjs preserves every content field, rejects missing item metadata, identity changes, extra residue and wrong char/account, and treats only explicitly separated counters as monotonic. CONTENT_RESIDUAL=0 requires deep exact content equality. COUNTER_MONOTONIC=PASS permits increases, rejects decreases/schema changes. This verifier performs no mutation and does not make an unimplemented restore path exist. Binding a future Native snapshot adapter is a separate gate; incomplete readback blocks before dispatch.

## New dedicated identity proposal and sequencing

NEW_G95_IDENTITY_REQUIRED = PC_DECISION; no current fully qualified identity.
NEW_IDENTITY_BLOCKED_BY_FORMATTER = YES for proposed normal registration path, per G93 PC b1830487/4fcd1db5. Await G96 exact-path evolution/cutover and successful formatter release. Reconcile any prior provisioning attempt before one authorized new registration. No registration in this phase.

createCharacter (dashboard.mjs:5452-5476) creates class0/base1/job1 with normal starter items. Registration does not graduate it. DEDICATED_G95_IDENTITY_REQUIRES_ONBOARDING_FIXTURE_OR_NORMAL_LEGITIMATE_ONBOARDING = YES. PC must authorize a separate legitimate normal-player onboarding path through existing Native quest/job authority or an explicitly reviewed onboarding fixture. This review does not assert such a fixture exists. Direct job/class/stage writes, GM graduation and fake projection remain forbidden. The original409 exact guard stays UNKNOWN; qualified G95 sweep must never POST onboarding advance.

After identity decision and exact restoration authority, re-read owner/concurrency/live identity, capture baseline, bind receipt-backed adapters, then await deployment ACK. Glass fence derives from fresh canonical history; never pin16. G93/G96 dependencies do not grant G95 a lease or cutover. Storage stays BLOCKED_BASELINE/STORAGE_SCRIPT_NOT_READY; Stat NOT_RUN. Reuse accepted8000ms barrier and same-ID halt/reconcile contract. Production Browser remains NOT_RUN.

## Tests and stop

node --test scripts/test-g95-restoration-contract.mjs scripts/test-g95-acceptance-harness.mjs scripts/test-g95-functional-acceptance.mjs

Offline tests cover ordinary player, unfinished onboarding, GM, wrong char, active other workline, unknown owner/auth/session; complete equipment/economy capture, exact cleanup, item-identity residual, each content section, counter rollback/schema drift. Synthetic fixtures are explicitly test inputs, not Production proofs.

Return options/contract/source checkpoint/evidence to PC. HARDSTOP boundary is now confirmed: no fully qualified legal reversible identity and no admitted exact economy restoration. Continue only this source review, then stop; no authority expansion or live operation.
