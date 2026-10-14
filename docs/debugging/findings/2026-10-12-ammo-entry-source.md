# 子彈正常裝備入口來源修復

LAST_GOOD = Native Bullet13200 TypeAmmo and pc_equipitem authority already exist; accepted equipment atlas topic16 selects owned item, sends intent and confirms server state.
CURRENT = Web inventoryCatalog classified Bullet13200 as etc and rejected ordinary equip before Native enqueue.
FIRST_BROKEN_TRANSITION = Static catalog category -> inventory equippable=false -> queueItemAction rejection.
ROOT_CAUSE = inventoryCatalog13200 overrides equip-capable ammo metadata with category etc.
MINIMAL_FIX = Change only Bullet13200 category to equipment; reuse existing item-action server-resolved equip_item path.
FILES_CHANGED = dashboard.mjs one runtime line; existing projection runner --ammo mode; named registry tool/gap entries; this finding.
TESTS = Parent427 reproduced API failure; fixed actual-function regression7/7; original weight regression6/6; Node syntax and diff checks pass. Inventory/state/SQL and final command rows are doubles.
LIVE_ACCEPTANCE = NOT_RUN. No actor, SQL connection, Native execution, Browser, hunt or Production operation.
GIT_CHECKPOINT = Commit containing this finding; exact child/ref and hashes are recorded in the PC source receipt. Parent4272b63059566e18898a79be4dd179f1014bd54d.
PRODUCTION_TOUCHED = NO
READY = YES_FOR_SOURCE_ONLY
DONE = NO_FOR_DEPLOYED_PLAYER_FEATURE
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = g106-ammo-entry-source
DEBUG_TOOL_COMMAND = node scripts/test-hunt-live-weight-projection.mjs --ammo
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = Source runner JSON7 checks; PC artifact ammo-entry-fix holds parent red, fixed green and flat exact child receipt. Registry is the inherited candidate fragment; PC appends only named tool/gap semantics.
DEBUG_TOOL_GAP_ID = GAP-G106-AMMO-ENTRY-SOURCE

Regression preserves server-resolved itemId13200 despite request itemId909, fresh index/generation and state revision, ordinary etc rejection, caller-observed stale generation for Native rejection, missing index/state and existing restriction rejection, and QUEUED versus final revision projection. No Native compatibility, identity, CAS or receipt contract changes were made.

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_INHERITED = YES; existing equipment atlas topic16 and preceding read-only Native contract diagnosis.
OPENKORE_REFERENCE_GATE = PASS_FOR_REUSE_MAPPING_SOURCE_SCOPE
BEHAVIOR_MAPPING = ADAPT owned -> equip intent -> server equipped/rejected; keep inventory refresh and final server confirmation. No new transport or item rule.
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES; only Web category changed, Native source untouched.
OPTIMIZATION_APPLIED = NO_NOT_NEEDED; restore existing ordinary equipment admission.
PLAYER_FLOW_EQUIVALENCE = NOT_TESTED; post-deploy CR1 owner must obtain fresh identity, CONFIRMED/revision and ammo bit0x008000 before actual Browser hunt acceptance.

Review disposition: FIX_MINIMAL for Bullet classification (source red reproduced); NO_FIX for direct ownership endpoint empty equip payload (PC explicitly excludes it; ordinary item-action supplies trusted payload); NO_FIX for unrelated UI/supply/Native expansion (outside this checkpoint).
DEBUG_TOOL_CHECK = PASS sha256:bd92ac871eb16e34
