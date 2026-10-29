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
// G8L-211 W2-B: re-pinned for the command-result push frontend in app.js (C7 service-event row, C8 one read of pending commands
// on first full / new epoch / cr:1 / lost>0, app.js:9675 quarantine text), merged over main 870706bdd; previous identity (W3a #239):
// 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 W2-B r1: re-pinned for the review fixes in app.js (hunt/stop refusal text via StateDelta.automationReasonText, world-tree-return
// import ?v=g197-v5); previous identity (W2-B): 1ca4ab955fee7d5b571bfe0a212822f4786a5a36aed998c133d4edcb3c09b656.
// G8L-211 W-UI: openWorldMap ends a waiting travel presentation so the rainbow bridge reopens after close (app.js +6); previous identity: 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 W-RELOC: automation error table shows Chinese text for farm_relocation_in_progress (app.js +1); previous identity: 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 #244 merge main (#245 W-UI + #247): re-pinned to the merged app.js (W-UI +6 and W-RELOC +1); previous identities: fda188608cf38c5dcc7aaea4ff148586f1c8f3f0c3f5de10c7b9ff2ee4e94d8d (main), cd6f52fcc19723a6f3e3903eddb6f7d7384878a0de916f7a21c298366194c052 (W-RELOC).
// G8L-211 W2-B sync-main (20261017): merged #244/#245 (W-RELOC, W-UI) with W2-B; re-pinned to the merged app.js (W2-B r1 automationReasonText + #245 openWorldMap + #244 text now in state-delta.js); previous identities: 8c848f9997291d1c25aec56608e93d2931f54450e55ecaff6153b46d40c9b1c8 (W2-B r1), dd8e87032319d95e7783bedf4345e5e0b17c4f8340b87fc71ebe7a16f8992316 (main).
// G8L-211 P-RENDER: setLoot no longer looks up the empty-list placeholder as an item name, and the ro-asset-resolver.js cache-bust moved to r007-g211-item-name-index (app.js +4/-2); previous identity: dd8e87032319d95e7783bedf4345e5e0b17c4f8340b87fc71ebe7a16f8992316.
// G8L-211 P-EQUIP: confirmItemAction carries the pushed bag generation to every slot (app.js only); previous identity: 57aab4d0a7640c5f0c9d64c54859a35199588346d1704cd36669fff90f470312.
// G8L-211 P-EQUIP review r1: confirmItemAction comment only (generation is an observed value since Native #66); previous identity: 0b68b3bd1e07c601a2ecc904564a4076c631c208f17c33735b2ab73fc0114187.
// G8L-211 P-EQUIP merge main 6f2ce3caf: re-pinned to the merged app.js (main P-RENDER + P-EQUIP); previous identities: c59211312637c118a8b83c0b52371a61e5445d651473a9582a0825eeb140cbb4 (main), 1dc5faa6be4d4f368c25f0ee5c598e0c0fa5fee12c7b22e7b0f3079010b3e27c (P-EQUIP).
// G8L-211 W2-B sync3 merge W2-A 5052ceae9 (main bc50a504: #251 P-RENDER + #252 P-EQUIP): re-pinned to the merged app.js (W2-B + P-RENDER + P-EQUIP); previous identities: 968219ae81dbea0e7c136824b8c4e33b9345fa6f61a7b099093619ca1380b77f (W2-B), bb0e057ce43f2a11e1fab75b1796b9c5c1244fa3111d42d1af6300916169f48b (main).
// G8L-211 W2 rehearsal A3: World Map refusals show the reason from body.code (worldMapRefusalText, two catches) and the hunt notice passes error.code (app.js +22/-3); previous identity: 7da00777c02fada0d086310e59c0fbc0e253dbc7dae008872529237e04585a10.
// G8L-211 W2 review MINOR: worldMapRefusalText reads the shared StateDelta.knownReasonText table (the local worldMapRefusalMessages table is removed); previous identity: 66f6bca52530c45341daa58491c66c4dde1746c92d8ac46fabbe8817f97f5968.
// G8L-211 W2 fix3 (整合預演 r2 §3): item actions follow the pushed command row (raceItemCommand: REJECTED shows itemRefusalText at once; awaitPushed is abortable; the 202 row goes to the command bus); previous identity: 73b1ad556e6ab80b175b55a5ed6f3d58472e5f83402872f4a3cb38460d45f0f2.
// G8L-211 I-43: minimap freshness from the push stream's health (minimapPushLive/minimapPushAgeMs), not a read's derived.freshness.ageMs (app.js only); previous identity: bb0e057ce43f2a11e1fab75b1796b9c5c1244fa3111d42d1af6300916169f48b.
// G8L-211 I-43 review r1: live = the current stream delivered a frame (stateStreamSeenStream), not the connection lock; previous identity: 05b5cb0963611a9886fc42ddfae997aa9d7d27f39badbe134e81026a27c6d7dd.
// G8L-211 I-43 review rv-274: minimap live = a frame or heartbeat on the current stream within one liveness window (stateStreamHeartbeatMs), so a withheld heartbeat (hub down) shows 資料延遲 without waiting for the watchdog's two windows; previous identity: 78057787c079718ca7ca88f59b911c5b9433025666cda51118947f01f423bb3d.
// G8L-211 W2 fix4: merge W2-A 6536bf1ce (origin/main 81fe64997: I-43 minimap freshness + P-IR-0) into W2-B; re-pinned to the merged app.js; previous identities: 299f11da691ca57bf4087989dced08740a6c0925075416975f8bc1382ab0b9ca (W2-B), d5a78628a68c7859bb0d97655a5b6d7559864a29762cd78d6137c5c202ed5109 (main).
// G8L-211 W2 fix4 (中控決定, 連線鐵律 8): a deadline is not a failure: item actions show 結果確認中 and keep awaiting the push (rollback only on REJECTED/closed), chat / skill / reset use StateDelta.followResult, awaitPushed(null) has no timer; previous identity: f6884bfb8219ca11fee15aa00c22367b8df390f78a8748a78508ef7adccd9bd7.
// G8L-211 W2 fix5 (審查 rv-w2-fix34 MAJOR-2): a refused or failed item action withdraws only its own projection (withdraw(): the pushed
// lastState.inventory with the other pending actions on top, no click-time snapshot); a confirmed action writes only its slot into the
// pushed base (GhostIslandItemOptimistic.confirmSlot); previous identity: 0101e747b0931ab7b8d59978cc64624d14b22dc64242a1e962459db3badd0fa3.
// G8L-211 W2 fix6: app scope cancellation, stat C8 observer and skill terminal-only projection (no full read). Previous identity: 18fa2fc15812e7590010f7b86ae9c953c072171252f9b2e108b51b3eadbbd723.
// G8L-211 W2 fix9: same-ID unknown acceptance, upfront observers and owner-scoped continuation.
// G8L-211 W2 fix10: rejectAppCommand takes the refusal code from payload.code/data.code too; cache version fix10 for command-post.mjs (x-command-resend on resends only); previous identity: fd1a512aca5b6b64b92bf23e6a323d326947fb22dda053b8d50a4b878c3f1b24.
// G8L-211 W2 fix11: rejectAppCommand carries the server's own sentence (reasonText) so an unmapped refusal code shows the server's words; skillRefusalText uses it as fallback; cache version fix11; previous identity: afcf2b5beba57fc0d699cc866e5c282486049143339c0d3a6ce0396d2352c92a.
// G8L-211 W2 fix19: settleNoopAppCommand ends the wait for a 停止掛機 the server answered settled:'noop' (nothing farming; no command, no pushed row); cache version fix19; previous identity: 7c7ed2e2f32fe58a3fd4ee441f76a6a3615fb60292a3b9062565771f02760ae6.
// G8L-211 W2 fix21 (整合預演 r4 M2-3): rejectAppCommand ends the wait for a manual travel press the server answered settled:'ended' (it ended before its teleport and could not be called refused; no row is ever pushed); command-post cache version fix21; previous identity: 5b11f45680830acc1dd78c8cae8478231d70ab9d08ea5547136192984e7b8da6.
// G8L-211 W2 fix22 (review21 m-1): rejectAppCommand closes a manual travel press the server answered settled:'closed' (it ended after its stop was sent) as UNKNOWN_CLOSED (結果未定（已結案）), not REJECTED; cache version fix22; previous identity: 1b4f8827c72a6fcacb95530033eb9d84a4cc76e68ee92287cb3a75cc48d5870c.
// G8L-211 W2 fix27 (整合預演 r6 M-A): rejectAppCommand ends a manual travel press the server answered settled:'stopped_only' (stop confirmed, teleport not sent) as REJECTED with MANUAL_TRAVEL_STOPPED_ONLY, not 結果未定; cache version fix27; previous identity: d87826e04cb32755bd280908a37f574a558c1ecdd5e8c8ba9539ea620fb4a36d.
// G8L-211 P-INVHYDRATE: the entry hydrate (refresh entry:true, api entryHydrate) is not held back by inventoryLoading (app.js +12/-8); previous identity: b7d88c82a9b073c7a2702dbfedd3242af3e36a223ae1f471ab2a3fcb60a86e6d.
// G8L-211 P-INVHYDRATE review rv-256 MINOR-1: refresh() waits for an in-flight non-entry read before running the entry hydrate, so it is not swallowed (app.js only); previous identity: c64b3ca3d8f1bcfd69b3d56549b3fdc75eb3167f8bb2364836f2866dc0e4f749.
// G8L-211 P-INVHYDRATE #256 storm fix: app.js listens for the stream's itemfacts events (item facts by item id, handled in state-delta.js; +9 lines only); previous identity: 9fcb24790adfffe31a85a923da58a843ff0b0e2e3cfdd3ceaa04b5f203a165e3.
// G8L-211 tp-reason-text (merge main e4a9bae1f): farmTargetBlockedMessage maps teleport refusal codes through teleportReasonMessage (app.js +1/-1, one line); previous identity: b7d88c82a9b073c7a2702dbfedd3242af3e36a223ae1f471ab2a3fcb60a86e6d.
// G8L-211 tp-reason-text review fix (rv-sync MAJOR-B1): the hunt Start/Stop buttons (farmTargetBlockedMessage) look up W2's plain table before the teleport table, and the World Map paths use the new teleportBlockedMessage (app.js only); previous identity: 9d803e2d93ca19c7e90e668bbed4704e695b62a9fd464eb32709a9e0e7d9d0f2.
// G8L-211 P0 W-P0a (429): the state stream's onerror passes the Retry-After of a 429 as well as a 503 to connectionDropped (app.js +1/-1); previous identity (merge main 4b041e27c): b4162857c36ffe88928fe63403f002eb601d473d48f4f05264679d0047a5f068.
// G8L-211 P0 W-P0b (F167): the state stream's `reject` frame (Native owner table full) closes the page's stream and reconnects through connectionDropped(retryMs); cache version p0b; previous identity (merge W-P0a 7152c2db3): cf570c71c895aa42e9f381ea7e3ce8598b8b9e039cda5c659a649dc95d77f7ee.
// G8L-211 W-RESULT-a: app.js reads the single reason table (ReasonText): farmTargetRouteBlockerMessages and skillRefusalText query it, K2 a stat 202 is not a confirmation, K3 a refused reset shows a plain sentence; cache version wra; previous identity: 58ad8ed2fd6b7354c22ae3b40bfbd07ad687659c863337d95eec2e5384469dbd.
// G8L-211 W-RESULT-a review m1/m6: farmTargetBlockedMessage never returns an unworded code (same body as #294); a refused reset reads the base chain only (app.js only); previous identity: 89cec9612c0dfddfcce41d80bce928f660899f4c9968ff513c77d9a208cac42e.
// G8L-211 P-ASYNC-1 sync main #4 (2026-10-20): merged origin/main a91d7cba6 (W-P0a/P0b app.js) with the branch's supplyTravelRefused (button check via SupplyTravelGuard.refusedByPush); re-pinned to the merged app.js; previous identity (main): 58ad8ed2fd6b7354c22ae3b40bfbd07ad687659c863337d95eec2e5384469dbd.
// G8L-211 P-ASYNC-Q (F040): a refused stat press (admission:'refused', the 429 rate cap included) always ends the press-and-hold repeat (app.js only); previous identity: b4162857c36ffe88928fe63403f002eb601d473d48f4f05264679d0047a5f068.
// G8L-211 P-ASYNC-Q merge origin/main a91d7cba6 (R10 merge prep, 2026-10-20): re-pinned to the merged app.js (main W-P0a/P0b + P-ASYNC-Q stat refusal ends the hold); previous identities: 0773c1b1d4ec79b4806379a465345a1b908a854ed541dcd7075f28ac11b03c8c (P-ASYNC-Q), 58ad8ed2fd6b7354c22ae3b40bfbd07ad687659c863337d95eec2e5384469dbd (main).
// G8L-211 P-ASYNC-Q merge #276 P-ASYNC-1 + #292 G6 (6a05bd610; R10 merge prep, 2026-10-20): re-pinned to the merged app.js (P-ASYNC-1 supplyTravelRefused + P-ASYNC-Q stat refusal ends the hold); previous identities: 67f8e8b318e2e2052ec7904f91eab506792bcbda4a0357809699d53c85e5ce31 (P-ASYNC-Q merge main), b58565ecf5855bba63c75f240ec8013c097d3bb5022ddb5008bdcbd57527072a (P-ASYNC-1).
// G8L-211 PR-W1 (補給開關拿掉): setSupplyCycle shows only the phase/stage text (no 尚未啟用 branch) and the dead legacy supply form code (render branch, submit handler, rule labels) is removed from app.js (-118 lines); previous identity (merge main a91d7cba6): 58ad8ed2fd6b7354c22ae3b40bfbd07ad687659c863337d95eec2e5384469dbd.
// G8L-211 PR-W1 fix2 (D7=D): farmTargetBlockedMessage no longer returns a raw reason code (a code nobody words shows the generic line), and a refused or failed World Map press goes back to the press-ready state while the map is still open (settleWorldMapPressFailure; the two catch blocks call it) so a full bag can be fixed and the button pressed again; previous identity: 1f6448068b27e4739d884127542223a01368ab601267e95ac2b14f1da522f048.
// G8L-211 W1 hotfix v2: act() tells settleAutomationCommand whether the wait is a bfcache restore (resumed: late) so a restored older press never takes the notice or the press lock back (app.js +1/-1); cache version w1-hf2; previous identity: e491c46e5897812d26abff360ac2ebbc7e98cf3cfd4ca4577bd55f5afc253ecf.
// G8L-211 R10 narrow fixes: merge main #294 with P-ASYNC-1; previous identities b58565ecf5855bba63c75f240ec8013c097d3bb5022ddb5008bdcbd57527072a / e491c46e5897812d26abff360ac2ebbc7e98cf3cfd4ca4577bd55f5afc253ecf.
// G8L-211 R10 narrow fixes: merge main #294 and #292 with P-ASYNC-Q; previous identities a81f2be0ac68337e9d924f139d173bda46b3bf0671d86c424ce75400bd1c70e4 / d058567c80def4a92c12a880543dc9bc8aca7002f4526cd22addb6d0253c516b.
// G8L-211 W2-F: shared classic asset deadline covers module loading, headers, body and decoding.
// Classic HTTP import/headers/decode share one attempt deadline; later command attempts keep their own.
// Classic account/read adoption and bounded local microphone lifetime; Hunt mount remains separate.
// G8L-211 W-RESULT-a realign: merge main 3989d9c33 (W1 / P-ASYNC-1 / P-ASYNC-Q / G6), preserving W-RESULT-a reason text and stat acceptance fixes.
// G8L-211 cardsyn-free fix1: dispatch the accepted inventory projection to the open synthesis surface (no new transport/read).
// Previous identity: 5c20f8b6deb210e95da73819989455ea2edeed52c0598d5a39819bc78ad4bd5d.
// G8L-211 W-RESULT-a merge main 0eccd2d4b (#302 cardsyn-free): the branch's app.js plus main's inventory-state dispatch in applyStateBody (app.js +2, no other change); previous identities: 55fece6e0af36131cd5071d1ea9ad998392528dc2715ca7449325405450e70cb (W-RESULT-a), b3272fb944c03472866790401deae8b65c571d39e89681875eaa45f8a92597e9 (main).
// G8L-211 review-realign: close watermarked historical success without replaying arrival; ordinary route receipts still wait for current position. Previous identity: 111544dd8c2099f09878351206865140e756e1a8d34e0d7f20de3bf81504c4c1.
// G8L-211 W2-F main integration: retain shared deadline/owner isolation and watermarked historical settlement.
// G8L-211 W2-F I-54: command transport carries charId and C8 uses the existing ownership control for abandon;
// previous identity: 5c20f8b6deb210e95da73819989455ea2edeed52c0598d5a39819bc78ad4bd5d.
// G8L-211 W2-F: bounded classic headers/body, composed cancellation and command-current guard.
// Scoped recording resources, reset read/action intents and map/ranking account adoption.
// Hunt mount identity, ABANDONED arrival termination and immediate command-owner cancellation cleanup.
// Exact classic non-delivery identity/text and one-shot deferred script deadline/cleanup.
// The classic asset deadline now includes loading its HTTP module, with cancellation before transport.
// Durable delivery recovery takes account/character identity from the authenticated entry, not a remembered login name.
// Classic HTTP attempts share the import/headers/decode deadline; command resends keep separate later-attempt deadlines.
// G8L-211 W2-F restored Hunt mount scope over main 605c8c0d9; exact LF-normalized identity.
// G8L-211 W-HUNT-a: the rainbow-bridge farm press plays the travel film only on Native's pushed stage 'travel' frame (worldMapFarmRoute),
// not on the 202; NEXT_DESTINATION_UNCHANGED answers the page wait (I-75). Previous identity: 9224786db47b34f00225fecc3dbb273310b3c75872696ecc10283370bce855ea.
// G8L-211 W-HUNT-a fix1: journey progress/refusal sentences now come from the single ReasonText table.
// Previous identity: 169976bb5e0d6a93bde151a33da35451f45f8db8e4af6182b06c49873b0605a6.
// G8L-211 W2-F merge main 662f73589: shared HTTP lifecycle, abandon and W-HUNT-a pushed journey settlement.
// G8L-211 W2-F fix33: shorten comments only; Acorn AST unchanged.
// G8L-211 W2-F reload: clear the rainbow bridge waiting status only at ARRIVED.
// Previous identity: c429879ae7782b85a0a6272b4610f171ecdaede688c3c29fc4120026e4ae5f43.
// G8L-211 gone display: keep Native's last behavior; only non-running/cold gone writes standby.
// Previous identity: a1c092dad0e34e6a39b45a183746367f0e7ace531acbfb773874e3e8f2435121.
// G8L-211 D08: cold availability keeps loading outside the three-state title; Native behavior unlocks presentation.
// Previous identity: 4535ea3c2e5020df0c17f953698b23bd1929dd039b604a6735b2ddb7bb0eee12.
// G8L-211 D08 budget: delegate Native behavior gating to the existing state-delta module; presentation unchanged.
// Previous identity: d133620a93ce8ca6bd26b20fdced4c9a43cecb49592def46f2121ad2d16b43f4.
// G8L-211 Web perf1: readonly catalog reuse and lazy shared SFX assets only.
// G8L-211 P-RETIRE p2: remove only the producerless aux reset listener/consumer.
// G8L-211 C8: transport closes retain same-owner recovery obligations; permanent pagehide/timeout still cancel.
// G8L-211 merge main e970cb49 (PR377 r4) into D7; exact LF identity.
// Previous identity: 57f44a7d284e47cfad1b90ebf2d516b704a56fb4fbdb62892ad00dfc84475a5d.
// G8L-211 relay convergence ①a–e: healthy full-wait, capacity retry and combat gap handling; exact LF-normalized app identity.
// Previous identity: 99000d125edf1827175bc4c91a88c974ae6bf4938b2754072ddb80c17ee8303a.
// G8L-211 review fixes: heartbeat healthy-wait and watchdog open grace; exact LF identity.
// G8L-211 merge main e970cb49 (PR377 r4) into relay; exact LF identity.
// Previous identity: 617202bef3fdd8b2ee66388deb98d2c5d46db65ece44bbe861f5603935f44cb5.
// G8L-211 r5: received frames end open-only watchdog grace; receive watermark still judges silence.
// Previous identity: afd2a13b93db28e3d87e2cadbf3a80545aa52bf87b411c2dab2608e33a008e09.
// G8L-211 F052 merged onto main ca221a0c (relay PR379): fixed refusal local cleanup module; exact LF identity.
// Previous identity: 62ba344b28239812ded6ec7fe31cf06e7acfe475ae5ed083c769a98adbb49ac2.
// G8L-211 D7 merged onto main 664c87ad (F052 PR380): shared UI lane quotas and stat receipt join; exact LF identity.
// Previous identity: b1c58fcaf511dfda3cd6261fb3e6fe648c73efa8d4c03cd51efab3209f261a93.
// G8L-211 F008 merged onto main 5c9e5734 (D7 PR378): retire server-degraded consumer; exact LF identity.
// Previous identities: 3a85aba4bd81e612a02d69be2f8fab5bbf1a5d1304ca0fe7c706eadcb15b45e6 (F008), 5a8353b46d8a2309653fe6ef5046d3b7efff3a5e0cf68a406b0881bc3b38b8a0 (main).
// G8L-211 F098 merged with main ad913b10 (F008 PR382): remove retired Eden UI and caller; exact LF identity.
// Previous identities: d7b64ccb6fb77103c7f2afa49416e483d9abc08057d04fc428d5fc4aecb8a88a (F098), 0a475ad3dd6f41ee92cebc898cb3733b5e49f0a668634e0d3c70739503540f5b (main).
// G8L-211 F091/F097: the legacy first-job click no longer posts /api/job-target or refreshes, and a real onboarding render no longer sends advance/graduate; exact LF identity.
// Previous identity: 6014f14c4d14ceb174dbfc7f62a318b1eb071cb69ab8a220a5296737589e6082.
// G8L-211 F028 W-B merged onto F018 cleanup: the text log follows the bottom only when it was already there (roBrowser 5px), sharing the combat log's function; exact LF identity.
// Previous identities: abce0b6b63c6f7c01ee14912a4bab9b084ce86fc1efc8cb32005d5a5b21ed0f3 (F018 cleanup main), 9453142d60b952faba70e6141a011622231d18384808b2d7c4c5caa6c997eb76 (F028 W-B before merge), cc666e9ee7a8e9ff7f79d1432990694127a9010700b717b14607915919d4cdc5 (F091/F097 main).
// G8L-211 pos-retire: app.js on the F156 base (position listener removed, 25c0445a...) plus a comment-only edit naming the epoch+seq rule; exact LF identity.
// G8L-211 P4 W-c: retired quest client removed (hidden task log, job-quest renderers, onboarding resume, mission stage loader); taskInProgress keeps only the command hold.
// G8L-211 F052 RETIRE (G-d): the skill-automation toggles in the skill tree and their change handler (the only caller of POST /api/skill-automation) are deleted with the route. Both changes are applied in this identity; exact LF identity.
// Previous identities: 42489359084bceab50f48d5e3cd96fb4f406452cc89200b2d3c7646f062c6cdf (W-c alone, on main 4acd01416 / W-b), 676f4a11d967ca43007fa8d311e9615341602c1a59cde9a68d96ff54f4343448 (F052 alone, on main), af4ac27b7ee22199b741c8495f86a297161d37cf15caa3bb0ada4782dcaa1083 (common base), 38e6c3bdfa92c10847ddb48e835c969feb935cd3f60b4a1a1f1196e632ed4279 (main before pos-retire).
// Recomputed 10/28 on the app.js merged with origin/main (LF-normalised sha256 of ops/ro-stack/dashboard/app.js).
// G8L-211 奧丁之眼 MVP: app.js +9 lines only (globalThis.roOdinEye?.mount over minimapLive/tracks/mapField/paperdoll layers,
// right after the minimap resize listener); exact LF identity. Previous identity (main 0d4c740aa): 827cb43d33d2cae6131734783dd254c825783467432c9f36ab0acb8e68bc9bcd.
// G8L-211 A0 stage3: own paperdoll RAP1 mount and legacy-loop guard only; exact LF identity.
// Previous identity: 71a465165fe2e9e4d26c6c318b226693b8202390ceb4da8535332dfabd74f014.
export const G95_APP_SHA256 = 'ff5d3f640e4a0b8a805211f8788d3a9ab637acc7dea741b1178cb7e5bf895ff8';
export function assertG95AppIdentity(source) {
  assert.equal(createHash('sha256').update(source.replaceAll('\r\n','\n')).digest('hex'), G95_APP_SHA256, 'UNAUTHORIZED_APP_IDENTITY');
}
