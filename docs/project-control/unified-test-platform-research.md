# Unified Test Platform V1 research

WORKLINE = G8L-97 / UNIFIED_TEST_PLATFORM_V1
REVIEWED_AT = 2026-10-01 Asia/Taipei
EXISTING_PROJECT_RESEARCH = PARTIAL
IMPLEMENTATION_AUTHORITY = user dispatch and G8L-97; source tooling only
CANONICAL_CUTOVER = PENDING_PROJECT_CONTROL_ACK

## Evidence and scope

Inventory examined canonical `docs/`, `scripts/`, `.agents/skills/`, the reuse registry, bounded Git history, and G8L-75/86/87/89/90/91/92/93/97 descriptions and latest comments. Baseline source: `3cf962046edd904919b44d5cca862dc5505288bb`, branch `fix/post-exit-web-auto-v1`. The working tree contains pre-existing unrelated modifications. Source, installed files, Linear historical results, and current live evidence remain distinct.

`docs/external-ecosystem-reuse-audit.md` and registry entries `oss-fast-check`, `oss-ajv`, `oss-artillery` already cover candidate reuse. Classification: PARTIAL, current for that narrow research scope, insufficient for a Browser/authority evidence platform. No existing complete unified testing comparison was found in the bounded scope. Existing gameplay references are KEEP_CURRENT; the old OpenKore runtime diagrams in `docs/ARCHITECTURE.md` are STALE against current AGENTS policy. No gameplay semantics are re-derived here.

## Existing tooling inventory

The columns describe inspected source, not a claim that live tests passed. UNKNOWN means the inspected evidence does not establish support.

| Tool/source | Input, state, actions, assertions | Fixture, cleanup, live support | Browser, replay, shrinking, trace, report, limits |
| --- | --- | --- | --- |
| G8L-87 `scripts/player-scenario-runner.mjs`, `lib/player-scenario/service-scenarios.mjs` | CLI scenario, identity, command parity; command lifecycle; farm, wings, merchant, storage, refine; terminal command and authoritative readback | Canonical auth and explicit execute; individual scenarios own cleanup; live coverage differs by action | Structured action trace and first broken transition; JSON; Browser separate. Refine parity failure cannot become PASS |
| G8L-89 `scripts/teleport-validation.mjs`, `lib/player-scenario/teleport-graph.mjs`, `teleport-scenarios.mjs` | Destination catalog, all-pair graph, policy classes, smoke/full/negative/wings; map, mode, Zeny, revision assertions | Exact TEST_PLAYER; approved boundary fixtures and receipt projection have recorded gaps; residual checks belong to scenario | `teleport-ui-validation.mjs` Chrome CDP; viewport/DOM/screenshot; source-tested status does not prove live; no generic minimizer |
| G8L-90 `scripts/diagnose-merchant-catalog.mjs`, `ops/ro-stack/dashboard/merchant-contract.mjs` | Catalog plus asset index; item identity, names, icons, classifications; buy/sell through shared scenario | Native prices/transaction receipt and inventory delta; no fake purchase fixture | Catalog PNG decoder reusable; Browser UI proof separate. Linear product proposal and private icon admission remain separate work |
| G8L-91 `service-scenarios.mjs` refine adapter and canonical Native profiles | Exact item/slot/generation, cost/risk, stale rejection; source contract | Dedicated account 2000165 / char 150107; M1_REFINE_SETUP_V1 and CLEANUP_V1, restore baseline | Latest inspected comment 995d6108: STANDBY; source/build historical PASS, real refine and desktop/mobile NOT_RUN. No claim of a complete local refine runner |
| G8L-92 storage service scenarios and canonical Kafra contract | Entry ready, deposit/withdraw, command identity, two-sided inventory/storage readback | Setup/test/cleanup must preserve exact identity; no SQL result mutation | Source/receipt evidence retained. S16 failed closure accepted in PC comment 247bc09c; product FAILED_NOT_APPLIED, not Storage PASS |
| G8L-93 `scripts/auto-farm-validation.mjs`, `lib/player-scenario/farm/` | State graph, ordered target/hit/kill/loot events, supply/death/recovery invariants, matrix and soak | Dedicated fixture guard reserves 150105 for others; supply matrix missing Native admission and first-cycle trace in latest comment d3927033 | Chrome projection harness, seeded stateful generator, legal-subsequence shrinking, Native log replay, JSON report; historical replay is not current live proof |
| `trace-adapter.mjs`, `trace-schema.mjs`, `trace-analyzer.mjs`, `trace-store.mjs` | Ordered layer transitions, bounded retention, failure classification | Observation only | Reuse trace vocabulary; Event Ledger commandId/traceId gap remains explicit |
| `farm/authority.mjs`, `command.mjs` | Read-only SQL, native log window, CONFIRMED-only command classification | Query original command on uncertainty; no automatic mutation resend | Receipt and readback must bind command and character; log chronology alone insufficient |
| G8L-75 Test Server Isolation | Registered exact test root/ports; isolated schema and fixtures | Latest inspected issue says source ready, governed admission pending | Do not start a game runtime or modify sentinel. Local HTTP test doubles are explicitly simulated, not a second game authority |
| `docs/debugging/debug-tool-registry.json`, `scripts/check-debug-tool-evidence.mjs` | Registered tools, GAP ownership, report digest | Final checker remains mandatory | Unified executor is registered as PARTIAL until product Browser migration proofs exist |

## Upstream server and game research

| Source and pinned revision | Verified testing capability | Decision and applicability |
| --- | --- | --- |
| [rAthena e9850061](https://github.com/rathena/rathena/tree/e985006171d2eb320ee512a653f4c83aea3d81b6) | `.github/workflows` has compiler/OS, packet-version, RE/PRE, VIP builds; `npc_db_validation.yml` validates NPC/database changes; `npc/test/ci` contains regression scripts | BORROW_PATTERN: dimensions, source validation, minimal named regression fixtures. This inventory does not prove exhaustive battle tests, live packet replay, or a reusable Player Web harness. GPL-3.0; no upstream code copied |
| [Hercules 04a422ce](https://github.com/HerculesWS/Hercules/tree/04a422ce60402c731d9cff0724cca9a5bc3c53e9) | GCC workflow matrices RE/client type/packet version/sanitizers and MariaDB service; Windows workflow; `src/test` tests base62, chunked structures, libconfig, spinlock | BORROW_PATTERN: bounded process checks, CI matrix and sanitizer diagnostics. Runtime replacement REJECT. Script/map/gameplay completeness UNKNOWN. GPL-3.0 boundary preserved |
| [OpenKore 51de1ddf](https://github.com/OpenKore/openkore/tree/51de1ddfc4449ae5217f6886de702f87ca934030/src/test) | Perl tests for Network, QuestReceive, InventoryList, TaskManager/Chained/TalkNPC, hooks, Shop, dynamic portals; TeleportFallbackTest builds isolated actors and checks SP/item/silence fallback | BORROW_PATTERN: deterministic actor state, expected rejection, observed packet/event transitions. Full combat/supply replay coverage UNKNOWN. LICENSE contains GPL v2 plus component notices. Runtime count remains zero; no Perl bot dependency |
| [OpenTTD badc9696 regression](https://github.com/OpenTTD/OpenTTD/tree/badc9696e22482ad9b89404bc2e3de44cf53f9e8/regression), [CMake runner](https://github.com/OpenTTD/OpenTTD/blob/badc9696e22482ad9b89404bc2e3de44cf53f9e8/cmake/scripts/Regression.cmake) | Named scenarios with saved start state, scripts and result.txt, bounded regression runner | BORROW_PATTERN: nearest legal state plus golden trace. License API returns NOASSERTION, so reference only; no save files/code imported |
| [OpenRA 7d57605b SyncReport](https://github.com/OpenRA/OpenRA/blob/7d57605bca2cbe963068d42505e00072afe19868/OpenRA.Game/Network/SyncReport.cs) | Network synchronization reports and unit tests for orders, queues, geometry, serializers | BORROW_PATTERN: identify first state divergence and preserve history around it. GPL-3.0-or-later source header; no engine import. Replay/soak patterns do not confer game authority |

## Browser comparison

Based on [Playwright introduction](https://playwright.dev/docs/intro), [traces](https://playwright.dev/docs/trace-viewer), [Cypress browser support](https://docs.cypress.io/app/references/launching-browsers), and [Cypress trade-offs](https://docs.cypress.io/app/references/trade-offs).

| Requirement | Playwright | Cypress | Existing Node + Chrome CDP |
| --- | --- | --- | --- |
| Engines, Windows | Chromium/Firefox/WebKit; documented Windows support | Chrome-family, Firefox; WebKit support documented separately | Installed Chrome/Edge only; Firefox/WebKit unsupported |
| Desktop/mobile, input/navigation | Viewport/emulation, input, keyboard, drag, pages/contexts | Viewport and input commands; different execution model | Device metrics, real input events, history/navigation; explicitly tested subset |
| Multi-tab/session | First-class contexts/pages | Core trade-offs include multi-tab limits; optional integrations are separate dependencies | Explicit isolated profiles/targets; shared session must be requested |
| Capture | Request interception, response/console/error, screenshot, video, trace viewer | Request stubs, screenshots/video and runner diagnostics | Network/console/page errors, response bodies, screenshots and JSON event trace; no packaged video/time-travel viewer |
| Visual/accessibility | Screenshot assertion/mask/tolerance, accessibility integrations | Plugins/integrations | Structural/region/pixel comparison; accessibility tree/keyboard basics, not full WCAG certification |
| Determinism/CI | Auto-wait, bounded retries, fixtures, projects, web server integration | Retryability, CI and test isolation | Must enforce waits, timeout/cancellation, exact evidence provenance in shared adapter |
| Decision | ADOPT recommendation, install NEEDS_DECISION | REJECT for V1 to avoid parallel browser stacks | KEEP_CURRENT for no-install first slice, retain Browser adapter seam |

## Visual, contract, model and property testing

| Candidate | Concrete value | V1 decision |
| --- | --- | --- |
| [Playwright screenshots](https://playwright.dev/docs/test-snapshots) | Stable screenshot assertions, masks and thresholds; environment-specific baselines | BORROW_PATTERN now; ADOPT with Browser dependency decision. Baselines require explicit approval, never self-update |
| [pixelmatch](https://github.com/mapbox/pixelmatch) | Small pixel comparison with antialias handling, ISC | ADOPT recommendation, NEEDS_DECISION for installation; first slice reuses current PNG decoder with clearly simpler per-channel tolerance |
| [BackstopJS](https://github.com/garris/BackstopJS) | Scenario/viewport configuration, reference approval and visual report | BORROW_PATTERN; README currently seeks a maintainer, another complete runner increases maintenance |
| [Argos](https://argos-ci.com/docs), [Percy](https://www.browserstack.com/docs/percy) | Separate capture, immutable build grouping and review/approval | BORROW_PATTERN; no SaaS purchase/upload, no unverified self-hosting claim |
| [Pact](https://docs.pact.io/), [pact-js LICENSE](https://github.com/pact-foundation/pact-js/blob/master/LICENSE) | Consumer expectations verified by provider | BORROW_PATTERN: require both producer envelope and real readback. Pact JS MIT; broker/native dependencies unnecessary for first slice |
| [Ajv](https://ajv.js.org/guide/getting-started.html) | Compiled JSON Schema contracts | ADOPT recommendation pending install. First slice supports a documented strict schema subset; unsupported keywords fail closed |
| [XState](https://github.com/statelyai/xstate) | Explicit statecharts, transitions and actor models | BORROW_PATTERN only; no second PA/state authority. Existing farm graph is reusable |
| [fast-check](https://fast-check.dev/docs/advanced/model-based-testing/) | Generated command sequences, preconditions, shrinking and deterministic replay | ADOPT recommendation pending install. KEEP_CURRENT seeded generator/ddmin semantics; shrink only offline, never replay uncertain live mutations |

## Dependency decision record

The local module-resolution check found none of Playwright, Cypress, fast-check, pixelmatch, pngjs or Ajv installed. No package or browser download was performed. GitHub metadata was checked on 2026-10-01; Playwright/Cypress/fast-check/pixelmatch/Ajv/XState repositories were not archived. Exact versions must be pinned and reviewed at installation time.

| Proposal | Why/gap | License, maintenance, Windows | Integration cost, existing-stack option, rollback |
| --- | --- | --- | --- |
| Playwright | Cross-engine, locator waiting, trace/video, reliable contexts | Apache-2.0; active Microsoft repo; Windows documented | MEDIUM; CDP supplies Chromium subset; remove optional adapter and exact package/browser pins |
| fast-check | Rich arbitraries and shrink paths beyond discrete sequences | MIT; active repo; JavaScript, Windows Node | LOW; reuse current mulberry32/legal-sequence ddmin; remove optional generator adapter |
| pixelmatch + PNG decoder dependency | Antialias-aware visual diffs | ISC for pixelmatch; decoder license must be checked if chosen; Node | LOW; existing PNG decoder plus explicit tolerance covers first slice; keep immutable screenshots and remove optional comparator |
| Ajv | Full JSON Schema coverage | MIT; active repo; Node | LOW; strict limited validator now; swap validation adapter with matching schema version |
| Cypress / Backstop / Pact broker | Overlapping runner/service stack | MIT core projects; component details still require adoption review | REJECT install for V1; borrow patterns without adding services |

## Architecture and gap closure

One versioned executor interprets declarative specifications and calls capability adapters. It never evaluates spec-supplied JavaScript or arbitrary shell commands. Legacy runners remain addressable evidence sources. Schemas cover L0 source, L1 unit, L2 contract, L3 model, L4 integration, L5 server, L6 Browser, L7 visual and L8 soak/recovery. Missing required layers stay BLOCKED/NOT_RUN. Replay is labelled HISTORICAL_REPLAY and cannot promote current live acceptance.

Actions, commandId, receipt, Native event, authoritative state and DOM must belong to the same run/case/character and ordered causal chain. A 202 is pending; terminal uncertainty keeps the original ID. Read-only retries may be bounded; mutation retries are disabled. Cleanup runs after failure and residual uncertainty blocks PASS. Baseline comparison requires matching spec/environment/identity and a distinct product SHA; identical existing failure remains BASELINE_FAIL, never PASS. All attempts are retained; mixed pass/fail becomes FLAKY.

Browser dimensions: 1440×900, 390×844, 360×800. Each captures DOM, screenshot, errors, failed network, API evidence and timing. Structural checks and masks handle dynamic regions. Exact visual baselines are explicit inputs, with source/browser/viewport provenance. No candidate screenshot is silently approved.

The source slice implements reusable execution/evidence/schema/matrix/model/replay facilities and migration specs. Full live migration requires accepted Native receipt/fixture contracts and noncolliding dedicated test identities. G8L-75 admission, G8L-89 receipt gaps and G8L-93 supply fixture/trace gaps cannot be solved by fabricating Browser evidence. Source work proceeds independently; these remain live acceptance boundaries.

ADOPT = optional Playwright, fast-check, pixelmatch, Ajv recommendations pending dependency approval
BORROW_PATTERN = upstream CI matrices, nearest-state golden scenarios, consumer/provider contracts, reviewed baselines, state graphs
KEEP_CURRENT = canonical scenario/receipt/readback/log/fixture/debug-checker contracts, installed Chrome
REJECT = OpenKore runtime, second game authority, overlapping test runners, SaaS purchase, unattended baseline approval
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS; adapters observe or invoke existing PA authority only
