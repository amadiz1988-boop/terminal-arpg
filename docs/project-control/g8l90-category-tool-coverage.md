# CI-824-TW G8L-90 category continuation evidence

Date: 2026-09-30. Source work only, original Merchant 90 thread.

CURRENT_PHASE = SOURCE_FIXED / AFFECTED_TESTS / LOCAL_BROWSER_PASS / CHECKPOINT
LAST_CONFIRMED_GOOD = accepted be5756c2637771e426cb5ea56ba815321301c708, retaining 86430f46 Login/Select and G8L-92 Storage; own merge 7248fea8
FIRST_CHECKPOINT = 431fc42b (server projection and nine-category classification)
FIRST_BROKEN_TRANSITION = full Native read model -> unbounded Web catalog -> client rows.map; category loading/cache contract absent
MINIMAL_FIX = server-selected BUY subset plus state-only reads, stable content version and scoped client category cache; original Native transaction admission retains full authoritative data
MODEL_ACTUAL = claude-opus-5-5
MODEL_REQUESTED = GPT-6.1 Sol/high; effective switch not confirmed
PRODUCTION_TOUCHED = NO
NATIVE_BUILD_RUNTIME_DEPLOY = NOT_RUN
READY / DONE = NO (canonical tool registration, private admission, exact release receipt and controlled live acceptance pending)

## TOOL_COVERAGE =

| Tool | Verified capability | Limit |
| --- | --- | --- |
| scripts/player-scenario-runner.mjs + scripts/lib/player-scenario/service-scenarios.mjs | Dry-run by default; explicit execution gate; authenticated command POST, status/receipt and authoritative state readback; BUY selects a server category, SELL/readback request view=state | Merchant plan currently fixes quantity=1. No per-rejection resource-invariance assertion for Merchant; existing Refine assertions do not cover Merchant |
| ops/ro-stack/web-latency-trace.mjs | Server-Timing: request, database, projection, bridge and serialization timing | Cannot certify item legality, receipt or rendered cache behavior. No Production telemetry enabled in this work |
| ops/ro-stack/web-experience/experience-health.mjs | Player-perceived/action latency windows and layer breakdown from existing telemetry | Aggregate observations do not prove a particular item transaction or Native export cost |
| docs/rathena-reference/debugging.md + gi_trace.hpp | Receive/accept/PA/rAthena authority probe ladder and structured semantic fields | Reference baseline is historical; Native source is authoritative. Probe foundation does not establish that a given Merchant runtime seam is instrumented/deployed |
| artifacts/ci824-g8l86/probe-merchant-cover.mjs, probe-merchant-cost.mjs | Offline saved catalog/index identity gaps and saved prices/cost | Historical saved snapshots; no current Browser, rejection or receipt proof. api-session.mjs can log in and send authenticated HTTP, but it is not an acceptance checker |
| scripts/test-merchant-category-projection.mjs | All nine selected subsets, stable content version, scope errors, metadata changes and preserved Native offer values | Source fixtures only |
| scripts/test-merchant-category-cache.mjs | Initial8, cache reuse, reopen, five scope dimensions, lifecycle/race/duplicate fetch, retry and receipt/readback cache behavior | Simulated transport and receipts; no Native gameplay |
| scripts/test-merchant-category-browser.mjs + merchant-browser-fixture.mjs | Actual Chrome Desktop/Mobile, real mounted Merchant surface/controller, real HTTP projection, bounded requests, DOM selection/errors/layout | Local synthetic fixture only, no private RO asset admission or actual teleport/transactions |

## MATRIX =

Each row labels tool capability separately from evidence executed. Actual character operations are NOT_RUN; only TEST_PLAYER 150105 is permitted for future live execution. Synthetic IDs in unit tests do not operate/provision any real character.

| Operation/combination | Native result / arrival / receipt / inventory or Zeny / error criterion | Capability | Current evidence |
| --- | --- | --- | --- |
| First Merchant entry, resume and post-film validation | Entry command confirmed; authoritative arrival map/NPC; state-only readiness; first BUY response and rendered rows exactly popular8; other category requests0 | Existing source tools can test bounded loading; actual entry requires existing service-entry fixture and Native runtime transport | Source48 entry cases and local Browser PASS; actual arrival NOT_RUN |
| Click each of popular/consumables/ammunition/weapons/armor/skills/cooking/pets/misc | Counts 8/15/10/106/73/25/27/29/55, sum348; each BUY offer's itemId and Native unitPrice preserved; selected subset only on wire and DOM | Existing tools can test after this bounded extension | Projection7 and Browser22 case executions PASS |
| No click on other categories | Zero category requests and zero nonpopular BUY rows in initial response | Existing tools can test | Cache/Browser PASS |
| Same category repeatedly, switch away/back, unchanged reopen | No repeated category GET; reopen checks state/version; no hidden all348 response | Existing tools can test | Cache/Browser PASS |
| Native revision/export clock/Zeny/inventory generation change only | Stable contentVersion; fresh authoritative transaction revision retained; no unnecessary category reload | Existing tools can test | Projection/cache PASS; actual periodic export cost NOT_MEASURED |
| Native offer/price/limit/classification/name/icon content changes | New stable version; invalidate all remembered categories; fetch selected category only; no stale transaction selection | Existing tools can test | Projection/cache/Browser PASS |
| Account/character/session/NPC/map change or logout | Invalidate cache; ignore late old response/receipt; immediately clear mounted rows; current identity only | Existing tools can test synthetically | Five scope cache cases and real Browser session/reset checks PASS; actual cross-role session NOT_RUN |
| Slow A -> fast B, duplicate A, old lifecycle refresh fails | Current category/state preserved; late same-version A may cache; duplicate GET coalesced; stale failure never revives old state | Existing tools can test | Cache and Browser PASS |
| Category503, retry, invalid/all/duplicate selector or wrong shop/map | Visible empty/error state, explicit retry succeeds; fail closed409/422; no stale rows or prefetch fallback | Existing tools can test | Projection/cache/Browser PASS |
| BUY representative item in each category, quantity1 | Native command final CONFIRMED; exact commandId/operation receipt; map/NPC retained; final revision/gen/Zeny/inventory readback; no category refetch when version unchanged | Existing runner can test with admitted fixture/resources and authorized runtime | Synthetic receipt/state PASS; every-category Native BUY NOT_RUN |
| BUY quantity>1, max allowed, max+1, zero/negative/noninteger, nonstackable | Native legality and quantities; exact receipt total; amount/Zeny deltas; rejected commands preserve resources | Needs tool extension: generic Merchant quantity option and expected-rejection/readback assertions | Existing contract/UI quantity path remains; systematic Native quantity matrix OPEN |
| SELL exact slot/itemId/inventoryGeneration, quantity1 | Native CONFIRMED + receipt; exact identity, amount/Zeny/gen readback; state-only response, no BUY catalog fetch | Existing runner/UI can test with a legal SELL row | Synthetic Browser/controller PASS; actual Native SELL NOT_RUN |
| SELL stale/wrong slot or generation, equipped/bound/restricted/unlisted/dropped item, insufficient amount | Native REJECTED reason; no resource mutation; same command identity; no allowlist expansion | Needs generic Merchant negative fixture and resource-invariance assertion; legal player fixture controls required | Generic stale/rejected controller/source PASS; reason-specific Native cases OPEN |
| BUY insufficient Zeny/overweight/full inventory/nonstackable capacity/shop no longer reachable | Native REJECTED reason; no receipt falsely claiming success; authoritative inventory/Zeny unchanged | Needs reason-specific legal fixtures and negative readback checker | Fixture rejection UI source PASS; Native refusal cases OPEN |
| Double submit, lost POST response, queued/unknown result, receipt mismatch, stale readback, reload pending | One command identity; no automatic new POST; UNCERTAIN until matching final receipt and authoritative readback; pending resume uses GET | Existing controller/runner can test generic behavior | Merchant source9 PASS; current Native/network fault injection NOT_RUN |
| Name and icon for all348 | Admitted metadata maps exact item identity, actual image bytes decode and render; missing assets remain visible gaps | Existing catalog diagnostic can count saved source/index gaps; Browser asset decode needs admitted private package | Saved original307 gap:23 indexed/named/icon-indexed,284 still absent; local fixture intentionally does not supply licensed assets |
| Desktop/Mobile controls, category overflow, selection reset, SELL hides categories | Actual clicks and visible rows/error/disabled state; viewport bounds, category strip height and item list height | Existing extended real Browser tool can test | Chrome1280x900 and390x844 PASS; Production Browser NOT_RUN |
| Every348 BUY on real player, all negative states concurrently | Legal Native state/fixture, enough funds/slots/weight, bounded serialized commands and cleanup; receipt for every item | Needs approved fixture plan; one real player prevents concurrent incompatible states. Sequential tools can test once those states exist | No all-item Native PASS; no manual DB provisioning authorized |
| Human visual approval of licensed art/gameplay | User acceptance of actual presented UI/art | Cannot be decided by tools: image readability metrics and Browser assertions do not constitute the user's visual approval | User approval NOT_RECORDED |

## GAPS =

1. Canonical debug-tool-registry.json is another owner's dirty file. Proposed additive tool/gap records are in docs/debugging/merchant-category-tools.json. Overlay checker PASS is review evidence only; canonical registration/admission remains pending.
2. Exact saved metadata evidence: shared .local/pc-release-evidence-89-92/g8l90-current-index-gap.json. Saved asset Git SHA591f755faef9cc235c2d4d5f009ca072dbcbf7e9, private manifest SHA256f4586d070b0565fcc2e7ba3615433c8ded52cd57280a4c4f2912f537e4d912c7, published candidate1a8d7ec590bf2509a0d2020e92679481f334e7bb. Formal admission=false; current Production application unverified. Reuse valid same-tuple private PASS; do not invent the remaining284 assets.
3. Exact clean Native78964bb Release receipt is not established by old b8 Release PASS. Build prohibited in this continuation; receipt remains a preparation dependency.
4. Item712 cleanup actual operation NOT_RUN; dedicated test identity not provisioned and no manual DB provisioning permitted. Preserve existing legacy150105 cleanup and dedicated fixture permission boundaries; nonHub and actual service-entry Browser still depend on legal fixtures/runtime.
5. Native periodic export source research identifies the1s poll/read_model/export path with full catalog and no shop-open gate. Category API reduces Web payload; this work does not change or measure Native export cost. Native revision authority remains separate from stable Web contentVersion.
6. Baseline existingFAIL remains separately recorded: historical Login Browser401/private access, historical DB-pool module resolution failure. The accepted-base frozen-content test was updated for approved Login/Storage semantics, not to claim those runtime failures fixed.

## PROPOSED_TOOL_CHANGES =

| Exact path | Size/scope | Fixture |
| --- | --- | --- |
| scripts/merchant-browser-fixture.mjs | Existing fixture bounded rewrite, about100 lines; real projection/controller in local HTTP fixture | Server-only348 item/category map,150105 identity, in-memory receipts/inventory/session/version/delay/failure |
| scripts/test-merchant-category-browser.mjs | New about140-line fixed two-viewport Browser checker | Existing local Chrome/Playwright; no Production URL or private asset substitution |
| scripts/fixtures/merchant-category.mjs | Small shared fixture generator, original classification preserved | Native-shaped revision/inventory/shop snapshot; synthetic prices not product authority |
| scripts/test-merchant-category-cache.mjs and test-merchant-category-projection.mjs | About180 and80 lines; affected contract assertions | Deferred requests, stable-content mutations, five synthetic scope dimensions |
| scripts/lib/player-scenario/service-scenarios.mjs | Existing runner: one selected-category BUY and state-only SELL/readback, about12 added lines | Existing authenticated player scenario transport; default dry-run unchanged |
| docs/debugging/debug-tool-registry.json | Proposed additive registration of one tool and one closed local capability gap; merge through PC owner | Fragment supplied; preserve all existing records |
| scripts/player-scenario-runner.mjs + scripts/lib/player-scenario/service-scenarios.mjs (future) | NOT_IMPLEMENTED; estimate60-120 lines for explicit quantity and Merchant expected-rejection/resource-invariance checks | Authorized Native rejection fixtures and legal player resources; about12-20 bounded tests |

Product implementation files: ops/ro-stack/merchant-category-projection.mjs, ops/ro-stack/merchant-category-map.json, ops/ro-stack/dashboard.mjs, dashboard/merchant-contract.mjs, merchant-ui.mjs, merchant-frozen-ui.mjs, service-entry-session.mjs and app.js. app.js changes only three Merchant scope-reset hooks. index.html, styles.css, krm-frozen.css, frozen shared presentation, Refine and combat content remain at the accepted base.

## NEEDS_DECISION =

No new product/cache decision requested; the latest approved scope is implemented. PC must merge additive registration, resolve private metadata/admission and exact build-receipt dependencies, and schedule live acceptance behind F's existing Storage/89 deployment order. Future Native negative fixtures/quantity matrix and periodic export optimization are separate scopes; no implementation started. Actual model setting cannot be confirmed by this worker. No thread creation, lease transfer, provider switch or Production operation is part of this checkpoint.
