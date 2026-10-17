import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
// Reviewed9f9 plus bounded pre-logout telemetry suspension; corrective dispatch authority; LF canonicalization only, no semantic masking.
// Previous G95 identity: f071d9df9f90b65d55a9d68a58feecc347be55751603f6580e2a99d55e129cc3.
// CI-824 2026-10-02 (user-authorised): character creation glass card, required
// first-job aspiration, submit lock, draft restore; character select empty slot,
// create entry and password-confirmed voluntary release (刪除角色 -> FREE_AGENT),
// limited to once per account; Google and Discord sign-in, OAuth re-authentication
// for 刪除角色 (requires both Google and Discord linked) and account-settings
// Google linking.
// G8L-108 integration: glass create without the first-job aspiration (PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE),
// plus the user-requested whole-list hair picker with original-palette hair colours.
// G8L-102: accepted main 6726f3f8d774f3372cb09543c7651f49527e0888, including subsequent integrations.
// G8L-268: re-pinned to main 3548b590 (PR #159). app.js changes since the G8L-102 pin all came from merged cards:
// G8L-201 #116, G8L-198 #112, G8L-238 #122, G8L-236 #117, G8L-203 #127, G8L-240 #129, G8L-252 #135, G8L-241 #137,
// G8L-244 #139, G8L-239 #144, G8L-258 #152, G8L-267 #159.
// Previous identity: 82890c6ec3657136ed8ec866a9af2c81ebc27abd2415ebdf2e2b98092170045d.
// G8L-270 (PR #163, eb3d476d): re-pinned after removing the player-Web claim_agent/controller sync and canary UI from app.js
// (-250 lines; no other app.js change). Previous identity (G8L-268): 7c9ecbad07370e7ed0a52772c6e53aa02f51aad79421900509db3e223d3093fd.
// G8L-273: re-pinned for the three-state AFK status label (afkStatusLabel; app.js only; now reads derived.supplyPhase, no hub-only guard; standby comes from running=false). Previous identity (G8L-270): fe47c010e82064e277ca1e4aa98599dae6551249b746ec032ef3d60298202f3b.
// G8L-271: pet feature gates only; previous G8L-273 identity 3710e8f32765ec4b8f291aba32b174cebba3111826fe6e88e5405d47440b2d6b.
// G8L-211: re-pinned for the /api/state SSE client (poll suspended while the stream is healthy) and the single three-label #status writer (setAfkStatus). Previous identity (G8L-271): 89576c753f6745150c11475f2ea99712156c148026941e8c04fa55c9cd149d53.
// G8L-171 (PR #178, 046599b6): re-pinned for the /?return=world-tree close path (consumeWorldTreeReturnParam/returnToWorldTreePage; app.js +28/-3, no other change). #178 merged without updating this pin (G8L-112). Previous identity (G8L-211): bf45610a93782a64f5e4bc65922d792d6b316baf24892900a2520de906d28421.
// G8L-269: approved World Tree minimap presentation and round-1 alignment/fallback fixes only.
// Previous G8L-211 identity: bf45610a93782a64f5e4bc65922d792d6b316baf24892900a2520de906d28421.
// G8L-112: merge origin/main b18b8933, retaining G8L-171 return, G8L-269 minimap and G8L-211 stat reconciliation.
// Re-pin the exact merged main app (unchanged by this PR); previous minimap pin: a3883552e3f45f80983ad3f41a9c03f0a68829f75db5da9749851646d47ccf48.
// G8L-211 (stale-test repair): re-pinned to the merged main app.js at 09d269fdd (LF-normalised sha256 below). The pin had last matched
// 475c39231; every app.js change since then arrived through merged cards (G8L-211 #211/#216/#218/#219, G8L-285, G8L-257, G8L-112 #213),
// none through this change (app.js untouched here). Previous identity (G8L-112): 3815bb1493cf7dd6b4fd2b87b2c89050b2ce42ddf69e41e800e4c211429c96cd.
// G8L-211 W3a #239: merge origin/main and re-pin the merged app.js; previous identity: 3815bb1493cf7dd6b4fd2b87b2c89050b2ce42ddf69e41e800e4c211429c96cd.
// G8L-211 W-UI: openWorldMap ends a waiting travel presentation so the rainbow bridge reopens after close (app.js +6); previous identity: 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 W-RELOC: automation error table shows Chinese text for farm_relocation_in_progress (app.js +1); previous identity: 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 #244 merge main (#245 W-UI + #247): re-pinned to the merged app.js (W-UI +6 and W-RELOC +1); previous identities: fda188608cf38c5dcc7aaea4ff148586f1c8f3f0c3f5de10c7b9ff2ee4e94d8d (main), cd6f52fcc19723a6f3e3903eddb6f7d7384878a0de916f7a21c298366194c052 (W-RELOC).
// G8L-211 P-RENDER: setLoot no longer looks up the empty-list placeholder as an item name, and the ro-asset-resolver.js cache-bust moved to r007-g211-item-name-index (app.js +4/-2); previous identity: dd8e87032319d95e7783bedf4345e5e0b17c4f8340b87fc71ebe7a16f8992316.
// G8L-211 P-EQUIP: confirmItemAction carries the pushed bag generation to every slot (app.js only); previous identity: 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 P-EQUIP review r1: confirmItemAction comment only (generation is an observed value since Native #66); previous identity: 0b68b3bd1e07c601a2ecc904564a4076c631c208f17c33735b2ab73fc0114187.
// G8L-211 P-EQUIP merge main 6f2ce3caf: re-pinned to the merged app.js (main P-RENDER + P-EQUIP); previous identities: c59211312637c118a8b83c0b52371a61e5445d651473a9582a0825eeb140cbb4 (main), 1dc5faa6be4d4f368c25f0ee5c598e0c0fa5fee12c7b22e7b0f3079010b3e27c (P-EQUIP).
// G8L-211 I-43: minimap freshness from the push stream's health (minimapPushLive/minimapPushAgeMs), not a read's derived.freshness.ageMs (app.js only); previous identity: bb0e057ce43f2a11e1fab75b1796b9c5c1244fa3111d42d1af6300916169f48b.
// G8L-211 I-43 review r1: live = the current stream delivered a frame (stateStreamSeenStream), not the connection lock; previous identity: 05b5cb0963611a9886fc42ddfae997aa9d7d27f39badbe134e81026a27c6d7dd.
// G8L-211 I-43 review rv-274: minimap live = a frame or heartbeat on the current stream within one liveness window (stateStreamHeartbeatMs), so a withheld heartbeat (hub down) shows 資料延遲 without waiting for the watchdog's two windows; previous identity: 78057787c079718ca7ca88f59b911c5b9433025666cda51118947f01f423bb3d.
// G8L-211 P-ASYNC-1: town travel and character reset buttons call the shared 補給中 check (supplyTravelRefused, app.js only).
// The pin was already stale on main 479600e3e (merged app.js a9ae720c2cf1edfad41b5dd52b450c7be07eb84a52a772f54f6ca8c162bd5872); previous identity: bb0e057ce43f2a11e1fab75b1796b9c5c1244fa3111d42d1af6300916169f48b.
// G8L-211 P-ASYNC-1 fix1 (review rv-276 MINOR-2): supplyTravelRefused hands the pushed supply owner flag (derived.supplyFlowOwns) to the shared check (app.js +2/-2). Previous identity: e419fccefb5a537383b1bbab02c95c9b7f667f2a0409d177bc2bf49952d5c6b4.
// G8L-211 P-ASYNC-1 fix1 merge main 81fe64997 (review rv-276 MINOR-4): re-pinned to the merged app.js (main I-43 + P-ASYNC-1 supplyTravelRefused); previous identities: d5a78628a68c7859bb0d97655a5b6d7559864a29762cd78d6137c5c202ed5109 (main), f6353126ea15ecd6b2b7954253cbbac91c030b2dff9cded53b9ff3efc9171a10 (P-ASYNC-1).
export const G95_APP_SHA256 = '127e1b267c0a2e98daf4f7323b3241c4c3cc61fc8873bf0a565d838ce7ee21fb';
export function assertG95AppIdentity(source) {
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), G95_APP_SHA256, 'UNAUTHORIZED_APP_IDENTITY');
}
