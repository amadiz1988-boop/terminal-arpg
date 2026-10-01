# G95 per-case admission review

PC scope: 0a63ed58-133e-4d2e-a746-a7f083251c1d (2026-10-01T03:01:04.190Z). Source/harness only.
Glass product2fb04f833bbbca093a30ca75a38e8ce2d9bb35ab unchanged. Native remains untouched this turn; no coherent producer added to Web payload.

## Original409: exact limits

production-browser-v2/report.json recorded three POST /api/onboarding/advance responses at 2026-09-30T20:46:33.792Z (1440), 20:47:07.396Z (390), 20:47:39.256Z (360), phase GAME.
Full origin in console locations: http://127.0.0.1:8788/api/onboarding/advance.
Raw request body, response body, commandId and per-action correlation were not captured. Original production-browser.cjs response handler records only width/phase/path/status/method/time. No HAR/trace/raw body artifact exists in that bounded evidence directory. Preserve original Browser FAIL. Exact guard/root cause UNKNOWN.
Current corresponding queueOnboardingAdvance has multiple distinct409 branches: already_completed, server_agent_required, agent_state_unavailable, novice_spawn_unsupported and later normalization/dispatch guards. Without raw body, none is attributed to the three original responses.
app.js maybeAutoFirstJob constructs '{}' and renderOnboarding invokes it, but source construction is not original raw request evidence. Graduation is not established as409 root cause.

## Minimal matrix

| Test | Actual authority constraints | Graduation finding | Historical150105 evidence / current limit |
| --- | --- | --- | --- |
| Equipment | Authenticated selected char; allowed action and exact item; SERVER_AGENT snapshot; equip legality/identified/job and existing equipped state; Native resident fd0/not releasing/alive/owner+enabled; generation/index; ownership revision CAS; pc_equipitem/pc_unequipitem | No universal graduated guard | unequip e5560397-4bf6-4f16-99a4-bd32a212cfac rev1146 and equip f85bd60b-36c6-4fb5-8286-470d8665539d rev1147 CONFIRMED; current ownership/auth/reservation UNKNOWN |
| Service entry | Account/char ownership; intent schema; same-ID/hash replay; agent owner+enabled; revision; account-wide pending/cooldown; Native NPC/service availability and start-service CAS | No universal graduated guard | 103d37e1-3296-4b42-8abe-af7704888544 CONFIRMED rev1151; no current live permission |
| BUY | Service/NPC context, authoritative shop listing/price/quantity, capacity/weight/Zeny, native npc_buysellsel/npc_buylist and exact delta receipt | No universal graduated guard | 3a817479-51b7-4c96-96fb-ebc33de4ef32 CONFIRMED rev1154: item501 qty1, Zeny9693→9683 |
| SELL | Same service context; exact item slot/generation and quantity; native npc_selllist legality; exact inventory/Zeny delta | No universal graduated guard | 1cf6f85b-bead-4674-be1a-612711257367 CONFIRMED rev1157: item501 qty1, Zeny9683→9688 |
| M1_ECONOMY | Fixed account2000163/char150105/profile plus legal local fixture session; setup inactive; NV_BASIC0 permanent unlearned; loaded closed storage; inventory/storage502+503 zero; two free slots/weight/capacity; cleanup active1 and valid recorded Zeny/basic preimage, temporary Basic6 or restored0, at most1 each recipe item | Designed for zero-Basic novice; graduation is not equivalent to this recipe | setup c1d18c04-d01b-4547-9d98-bf5fe7287901 PREREQUISITES_READY; cleanup44e6b5f5-41e4-49e8-8d3b-c105bf4a4c58 CLEANED, both historical CONFIRMED; fresh facts/session unverified |
| Passive UI sweep | Same test identity gates plus passive execution: current renderOnboarding auto-POSTs for incomplete novices | Graduation check retained ONLY as UI auto-mutation risk stop, not server gameplay authority | Incomplete/unknown onboarding stops before UI sweep; no interception/fake graduation/error suppression |
| Storage / Stat | Existing canonical operation-specific guards | No blanket inference | Storage known STORAGE_SCRIPT_NOT_READY; Stat NOT_RUN / exact restoration and cooldown unchanged |

Native pointers: persistent_agent.cpp process_equipment_command, execute_equip_item/execute_unequip_item, service_shop_buy/service_shop_sell handling, process_economy_test_fixture; m1_acceptance_fixture.hpp fixed authorization and recipe.
Web pointers: dashboard.mjs queueItemAction, queueServiceEntryCommand, queueOnboardingAdvance, /api/item-action; app.js maybeAutoFirstJob/renderOnboarding.
Source inspection does not establish present live success.

## Historical restoration and ownership

shop-browser.json records fixed M1_ECONOMY setup/cleanup plus ordinary item501 trade. The recipe provisions502/503; historical501 trade is NOT a new fixture recipe or authorization for arbitrary item restore. Cleanup restores recorded Zeny/basic and removes its recipe units, not a full character rollback platform.
Navigation restore48de3fc7-100c-446f-aa92-e09f94d62703 CONFIRMED rev1159; test-baseline-final.json pass=true, recorded ownership rev1162 and original character/inventory projection restored. This is the recorded projection's historical proof, not complete coherent Native/storage metadata proof.
Current canonical reservation .local/project-control/baton-v1/state.json is absent. Thus150105 owner/exclusive reservation/auth are UNKNOWN. G93 issue explicitly describes shared150105 serialization; G90 latest comment supplies no current reservation/release. Idle/test status/historical successful sessions confer no current access.

## Patch and next step

assertAcceptanceIdentity and offline qualifyIdentity now take an explicit reviewed case. EQUIPMENT/BUY/SELL/SERVICE_ENTRY omit only graduation; unknown cases reject. Functional runner passes its case. UI_SWEEP is the default and still rejects unfinished onboarding BEFORE any sweep. Identity flags remain offline contract inputs, never actual live admission.
Preserved all other identity/restoration, server guard, receipt/readback, same-ID reconciliation and8000ms cooldown behavior. No server/UI/Native mutation.
49 affected tests PASS. Native producer/build/large UI audits were not rerun.

Next within existing admission model: after PC supplies exact current150105 exclusive reservation/release and lawful auth/fixture scope, read fresh owner/revision/recipe preimage and reconcile prior receipts; only a separate live authorization permits any operation. No new character/profile/Native producer is required solely by ungraduated status.
For a PASSIVE full Browser sweep on an incomplete novice, current automatic onboarding behavior is an independent product boundary. Removing the sweep safeguard requires an explicit bounded product decision to make onboarding user-initiated, or a genuinely qualified existing UI identity; this source turn does neither. It cannot be solved by hiding errors or inventing graduation.
G93 latest PC39dc08e7-c241-485b-8a4a-48f1f3a52739 accepts readonly probe7db2dcb9 and authorizes formatter release continuation. No newer FINALIZED receipt was supplied by this bounded read; formatter terminal success remains NOT_VERIFIED, not inferred from source ACK. Source correction proceeds independently.
