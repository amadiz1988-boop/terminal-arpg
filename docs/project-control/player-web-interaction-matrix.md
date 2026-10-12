# Player Web Interaction Matrix

Workline: `PLAYER_WEB_FULL_INTERACTION_RECOVERY_V1`
Status: `IN_PROGRESS`, stopped at the first Minimap map-target blocker.

## Inventory basis

The source inventory is bounded to the canonical Player Web entrypoints:

| Source surface | Count | Evidence |
|---|---:|---|
| `button` | 77 | `ops/ro-stack/dashboard/index.html` |
| `input` | 46 | `ops/ro-stack/dashboard/index.html` |
| `select` | 6 | `ops/ro-stack/dashboard/index.html` |
| `form` | 5 | `ops/ro-stack/dashboard/index.html` |
| `a` / `textarea` | 0 | `ops/ro-stack/dashboard/index.html` |
| `role="button"` | 1 | `ops/ro-stack/dashboard/index.html` |
| handler assignments | 63 | `ops/ro-stack/dashboard/app.js` |
| `addEventListener` occurrences | 59 | `ops/ro-stack/dashboard/app.js` |
| delegated document click handlers | 2 | `ops/ro-stack/dashboard/app.js` |

The native control total is `130` form controls plus `1` role button. Handler counts are behavior evidence and are not added to the control total.

## Matrix

Each row is a player-visible interaction family. Rows marked `NOT_TESTED` are inventoried and intentionally remain for the next bounded browser pass. A source handler alone never marks a row `PASS`.

| Control / feature | Page / panel | Selector / label | Action | Expected visible result | Expected HTTP | Expected authority effect | Browser tested | Result | First broken transition | Owner | Known previous evidence | Current build retest | Fixture | Blocker layer | Retest after fix |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Login / session | Auth | login form, account/password | submit | Player Web loads authenticated shell | `/api/session` | session established | YES | PASS | none | A/B | current authenticated fixture | NO | `jobtest_assassin_gate` | none | N/A |
| Character list / select | Character | character cards and select action | select character | selected character becomes active | `/api/characters`, state refresh | active character context changes | YES | PASS | none | A/B | `AssassinGateThief` selected | NO | char 150094 | none | N/A |
| Logout | Auth | logout control | click | returns to login state | session/logout route | session cleared | NO | NOT_TESTED | unknown | A/B | source inventory only | YES | authenticated session | auth/session | pending |
| Top tabs | Main shell | hunt, quests, character, skills, equipment, inventory, mapInfo, rankings, system | click | selected panel becomes visible | none or panel read route | presentation selection only | YES | PASS | none | B | observed in browser | NO | char 150094 | none | N/A |
| Chat tabs / channel | Chat | chat tabs and channel select | click/change | selected channel and log view update | chat route on send | chat message transport | YES | NOT_TESTED | unknown | A/B | source and visible shell | YES | char 150094 | chat transport | pending |
| Chat send / emotion / voice | Chat | chat form, emotion, voice controls | submit/click | message or recording state visible | chat/recording route | chat or recording mutation | NO | NOT_TESTED | unknown | A/B | source inventory only | YES | char 150094 | chat transport | pending |
| AUTO_FARM start / stop | Hunt | start, stop controls | click | running status and disabled state reconcile | `/api/automation` | controller mode changes | YES | NOT_TESTED | unknown | A | prior chain exists, current-build retest pending | YES | char 150094 | controller/API | pending |
| AUTO_FARM canary claim | Hunt | canary control | click | ownership/status notice updates | controller claim route | control ownership mutation | NO | NOT_TESTED | unknown | A | source inventory only | YES | char 150094 | controller | pending |
| Change Farm Map | Hunt / world map | open world map, map nodes, `設定為掛機地圖` | open, select, apply | target map and navigation state reconcile | `/api/grind-target` | target map changes and controller navigates | YES | PASS | none; prior observation ended during legal route progress | A | retest `prt_fild00 -> mjolnir_07`; prior `p08 -> p07 -> p05 -> mjolnir_09` was an intermediate route | NO | char 150094 | none after retest | N/A |
| Minimap canvas visibility | Hunt | `#minimap` | enter/reload character | map canvas and legend visible | live-position polling | projected map/position shown | YES | PASS | none | B | screenshot and AX evidence | NO | char 150094 | none | N/A |
| Minimap player marker | Hunt | player marker on `#minimap` | observe | marker is visible for selected character | `/api/live-position` | authoritative position projected | YES | PASS | none | A/B | selected character and marker observed | NO | char 150094 | none | N/A |
| Minimap movement / x-y | Hunt | map coordinate text and marker | observe movement | x/y and marker move with live character | `/api/live-position` | authoritative movement reflected | YES | PASS | none | A/B | p08 `(287,195)` to `(286,182)`; later live changes | NO | char 150094 | none | N/A |
| Minimap map transition | Hunt | map label, canvas, combat log map events | observe map change | map and marker reset to new map | live-position/state polling | authoritative map transition reflected | YES | PASS | none | A/B | retest reached `mjolnir_07 (154,20)` after legal progress from `prt_fild00`; Minimap and header reconciled | NO | char 150094 | none | N/A |
| Minimap freshness | Hunt | freshness text | observe refresh | recent freshness remains visible and bounded | `/api/live-position` | current projection age shown | YES | PASS | none | B | observed about 0.48s to 5.1s, later 796ms | NO | char 150094 | none | N/A |
| Minimap reload / re-entry | Hunt | page reload / character re-entry | reload/re-enter | map, marker, and coordinates recover | session/state/live-position | selected character projection restored | YES | PASS | none | A/B | reload returned character select; re-enter restored `AssassinGateThief`, `prt_fild00`, then live state | NO | char 150094 | none | N/A |
| Farm Stats | Hunt | duration, kills, Base EXP, Job EXP, loot | observe | values render and authoritative changes appear | state polling | stats projection only | YES | NOT_TESTED | unknown | A/B | previous Browser chain PASS, current-build retest pending | YES | char 150094 | read model | pending |
| Supply lifecycle | Hunt | supply status and rules | observe/change/apply | supply phase labels and controls reconcile | supply/config routes | supply policy mutation | YES | NOT_TESTED | unknown | A/B | previous production fix PASS | YES | char 150094 | projection/controller | pending |
| Supply form controls | Hunt / supply | checkboxes, steppers, rules, apply | change/apply | selected supply policy remains visible | supply config route | policy saved | NO | NOT_TESTED | unknown | A/B | source inventory only | YES | char 150094 | supply API | pending |
| Combat Log | Hunt | log list/filter | observe/toggle | current combat/map entries appear | event/log polling | read-only event projection | YES | PASS | none | A/B | quick browser check PASS; map events visible | NO | char 150094 | none | N/A |
| Diary presentation surface | Persistent Life | `你不在的這段時間` panel | load | presentation surface is absent and surrounding layout closes the gap | latest/seen routes remain available to other consumers | no Player Web Diary panel | YES | PASS_REMOVED | none | B | current-build Browser screenshot and AX tree contain no panel; backend data contract retained | NO | char 150094 | none | N/A |
| Inventory categories / rows | Inventory | category tabs and item rows | click/select | category and item data visible | inventory/state route | read-only inventory projection | NO | NOT_TESTED | unknown | A/B | source inventory only | YES | char 150094 | read model | pending |
| Use Item | Inventory | item action | click | item result or error is visible | item-use route | server-authoritative item mutation | NO | NOT_TESTED | unknown | A/D | source inventory only | YES | char 150094 | item authority | pending |
| Equipment equip / unequip | Equipment | equipment slots/actions | click | paperdoll and slot state reconcile | equipment route | server-authoritative equipment mutation | NO | NOT_TESTED | unknown | A/D | prior native foundation known, Browser retest pending | YES | char 150094 | equipment authority | pending |
| Paperdoll rotate / showcase | Character | rotate/showcase controls | click | paperdoll presentation changes | none or asset route | presentation only | NO | NOT_TESTED | unknown | B | source inventory only | YES | char 150094 | presentation | pending |
| Quest UI | Quests | quest cards, fold controls, actions | click | existing quest state/details visible | quest read/action routes | quest runtime mutation where applicable | NO | NOT_TESTED | unknown | E | explicitly deferred by blocker | YES | char 150094 | quest runtime | pending |
| Ranking | Rankings | job select, refresh, ranking links | change/click | ranking list refreshes | ranking route | read-only ranking projection | NO | NOT_TESTED | unknown | A/B | source inventory only | YES | char 150094 | ranking API | pending |
| Settings / damage float | System | settings controls and toggles | change | setting state visibly persists | settings route/local state | presentation setting | NO | NOT_TESTED | unknown | B | source inventory only | YES | char 150094 | presentation | pending |
| Pet controls | Character | pet actions | click | pet state/action result visible | pet route | server-authoritative pet mutation | NO | NOT_TESTED | unknown | A/D | source inventory only | YES | char 150094 | pet authority | pending |
| Task section fold / job route | Hunt / quest | fold buttons, job route, job talk/resume | click | section or route state changes | task/job routes | task/job authority where applicable | NO | NOT_TESTED | unknown | A/E | source inventory only | YES | char 150094 | task/quest | pending |
| Dynamic world-map nodes | World map | generated map nodes / close | click/close | detail overlay opens/closes | map metadata and grind-target routes | target map mutation on apply | YES | PARTIAL | spawn eligibility is rendered as selectable without route-feasibility projection | A | `prontera` is fogged/disabled; `pay_fild04` remains selectable although supplied backend evidence rejects relocation | YES | char 150094 | route-feasibility projection | blocker |
| Card preview / merge | Character / inventory | card preview and merge buttons | click | preview or merge result visible | card routes | item/card mutation | NO | NOT_TESTED | unknown | A/D | source inventory only | YES | char 150094 | card authority | pending |

## Minimap acceptance record

| Check | Result | Evidence |
|---|---|---|
| canvas visible | PASS | `即時小地圖`, legend, terrain visible in the real Browser |
| player marker exists | PASS | marker visible on the rendered map |
| marker corresponds to selected character | PASS | selected `AssassinGateThief`, char id `150094`, current map/coordinates shown in same Player Web |
| movement changes marker/coordinates | PASS | p08 coordinates changed from `(287,195)` to `(286,182)` over observation; later coordinates continued changing |
| map change selects correct rendered map | PASS | actual map transitions p08 -> p07 -> p05 -> mjolnir_09 appeared in header, Minimap, and Combat Log |
| marker repositions after actual map change | PASS | Minimap map label and marker updated with the actual map |
| freshness visible | PASS | freshness values observed from approximately `0.48s` through `5.1s`, later `796ms` |
| stale map/marker after actual transition | PASS | no stale p08 map remained after the observed transitions |
| reload / re-enter recovery | NOT_TESTED | stopped before this step because the target-map controller blocker was reached |
| requested target map completion | FAIL | selecting `prt_fild00` updated the target UI, but runtime remained on `mjolnir_09` with `前往掛機地圖` |

## Stop boundary

`LAST_CONFIRMED_GOOD =` Browser target selection, legal intermediate navigation, target arrival, Minimap reconcile, AUTO_FARM resume, running/status and Farm Stats movement.

`EXPECTED =` after selecting a valid target, intermediate route progress is observed until authoritative target arrival, then Player Web shows the final target-map state.

`ACTUAL =` after reload/re-entry, Browser selected `mjolnir_07` from `prt_fild00`; it showed target selection, `前往掛機地圖`, current intermediate map/coordinates, then reached `mjolnir_07 (154,20)`. The final state showed `自動戰鬥中`, running farm, Minimap `mjolnir_07`, marker coordinates, kills `2 -> 4`, Base EXP `1122 -> 2172`, Job EXP `958 -> 1850`.

`FIRST_BROKEN_TRANSITION =` none in the retest. The previous classification was premature convergence observation during a legal intermediate route.

`BLOCKER_LAYER =` none for the retested Change Farm Map / Minimap chain.

`OWNER =` N/A for this retest. A confirmed the route semantics; Browser evidence now agrees.

`SOURCE_CHANGE_REQUIRED = NO`.

## Browser retest and parallel sweep evidence

Retest fixture: authenticated `AssassinGateThief`, char id `150094`. Source map was `prt_fild00`; target map was `mjolnir_07`, a level `55-59` map suitable for Base 56.

| Control | Browser tested | Result | Expected | Actual | First broken transition | Owner |
|---|---|---|---|---|---|---|
| Change Farm Map + navigation | YES | PASS | selected target converges after legal intermediate progress | target `mjolnir_07` reached; intermediate state was observed without premature failure | none | A/B boundary closed by Browser evidence |
| Minimap map change | YES | PASS | map label and rendered map switch at arrival | Minimap and header showed `mjolnir_07 (154,20)` after route completion | none | B presentation confirmed |
| Minimap marker reconcile | YES | PASS | marker corresponds to current character position | coordinates changed on `mjolnir_07`; freshness `4.3s` then `1.1s` was visible | none | A/B |
| AUTO_FARM resume | YES | PASS | navigation ends in active farm | canary changed from `前往掛機地圖` to `自動戰鬥中`; normal status `掛機中` | none | A/B |
| Running/Farm Stats after arrival | YES | PASS | values continue updating | kills `2 -> 4`, Base EXP `1122 -> 2172`, Job EXP `958 -> 1850` | none | A/B |
| Reload / re-enter character | YES | PASS | authenticated character state restores | reload returned character select; re-enter restored `AssassinGateThief` and live state | none | A/B |
| Inventory panel / item detail | YES | PASS | inventory row, quantity, detail, metadata, close and reopen reconcile | `紅色藥草` item 507 showed `持有 × 9`; detail showed image, name, `類型 消耗品`, `插槽 0`, description and `重量: 3`; close and reopen both passed | none | B |
| Ranking panel | YES | PASS | ranking data loads | `共 5 名` loaded; panel and podium visible | none | A/B |
| Ranking job dropdown | YES | PASS | selecting a job refreshes ranking | selecting `盜賊` loaded `共 3 名` with thief entries | none | A/B |
| System settings | YES | PASS | settings panel and controls visible | sliders, toggles, pet controls, server status visible | none | B |
| Settings checkbox toggle | YES | PASS | toggle visibly changes | `顯示傷害跳字` changed from Value `1` to `0` | none | B |
| Chat filter modal | YES | PASS | filter settings open and expose toggles | `顯示頻道設定` opened with channel checkboxes | none | B |
| Logout | YES | PASS | session returns to login form | login form became visible after logout | none | A/B |
| Chat send / voice record | YES | WAITING_FOR_ISOLATED_FIXTURE | enabled input, permission, and safe output | controls were disabled in the current fixture; no message was sent and no permission was requested | disabled fixture state | A/B |

`PASS_NEEDS_FINAL_FULL_REGRESSION = YES` for all PASS rows because A may later deploy Web/controller changes.

`PREVIOUS_FAILURE_CLASSIFICATION = PREMATURE_CONVERGENCE_OBSERVATION`.

## Inventory item-detail acceptance follow-up

`GateTwoNovice03` / char id `150023` was not authenticated in the current Player Web tab at the start of this attempt. The tab was at the login form, and no password or authenticated session for this fixture was supplied. The only other authenticated tab was `E2E260919A`, an unrelated novice/E fixture, so it was not used.

`INVENTORY_ITEM_DETAIL = PASS`

`FIRST_BROKEN_TRANSITION =` none. Existing authenticated login flow reached char 150023 and the Inventory detail chain completed.

`OWNER =` N/A

Retest evidence: account `gate2_03` authenticated through the existing Player Web login flow using the designated local credentials file. Selected `GateTwoNovice03`, char id `150023`. Inventory showed 29 kinds and item 507 `紅色藥草` with quantity 9. The detail panel opened with image alt/name `紅色藥草`, type `消耗品`, slots `0`, factual description, and weight `3`. The panel closed via `cardArtPreviewClose` and reopened without stale selection or overlay residue. Use Item was not invoked.
## Inventory item-action button acceptance

Retest fixture: authenticated `gate2_03`, `GateTwoNovice03`, char id `150023`.
No E fixture was used. Production Dashboard was reloaded after a bounded Web
asset deployment of the current canonical Web files; rAthena and Native were
not restarted.

| Control | Browser tested | Result | Expected | Actual | First broken transition | Owner |
|---|---|---|---|---|---|---|
| `INVENTORY_QUANTITY_DISPLAY` | YES | PASS | cell and detail show factual stack quantity | `紅色藥草` item 507 showed `持有 × 9`; detail showed `數量 9` | none | B |
| `USE_ITEM_BUTTON` | YES | PASS_UI_WAITING_MUTATION | usable detail exposes 使用 and action remains authoritative | detail exposed `使用道具`; click preserved quantity 9 because the fixture identity guard blocked command dispatch | inventory projection → `nodeInventoryIdentity` | A |
| `EQUIP_BUTTON` | YES | WAITING_FOR_AUTHORITATIVE_IDENTITY | equipable detail exposes 裝備 and reconciles slot | safe fixture equipment rows had no `binId`, `itemKey`, or `inventoryIndex`; mutation was not attempted | inventory projection → `nodeInventoryIdentity` | A |
| `UNEQUIP_BUTTON` | YES | WAITING_FOR_AUTHORITATIVE_IDENTITY | equipped detail exposes 卸下 and reconciles slot | equipped fixture row had no `binId`, `itemKey`, or `inventoryIndex`; mutation was not attempted | inventory projection → `nodeInventoryIdentity` | A |
| `MOBILE_ITEM_ACTION` | YES | PASS_UI_WAITING_MUTATION | touch detail action is visible and usable without hover | current Browser touch mode showed the actionable detail and `使用道具` button; close/reopen passed | none in presentation | B/A |
| `INVENTORY_DETAIL_CLOSE_REOPEN` | YES | PASS | close and reopen retain current item state | detail closed and reopened with name, action label, and quantity 9; no stale overlay | none | B |

`FIRST_BROKEN_TRANSITION =` Inventory state projection to `nodeInventoryIdentity`; existing frontend fail-closed guard correctly prevents an unauthoritative mutation.

`ROOT_CAUSE =` current `150023` Browser projection exposes item names and quantities but no command identity fields. This is an A-side fixture/read-model prerequisite, not a reason to add optimistic UI behavior.

`EXISTING_USE_ITEM_REUSED = YES`; `EXISTING_EQUIP_REUSED = YES`; `EXISTING_UNEQUIP_REUSED = YES`.

`PASS_NEEDS_FINAL_FULL_REGRESSION = YES` for the UI-pass rows because the Dashboard asset deployment can affect the current-build regression surface.

## Current task continuation evidence

`TASK_ID = CHANGE_FARM_MAP_REAL_BROWSER_RECOVERY_AND_WORLD_MAP_FOG_V1`

Latest Browser asset: `/app.js?v=r089-player-ui-cleanup-wing-rule` and
`/styles.css?v=r069-player-ui-cleanup`. Production static assets were synced
without Dashboard or rAthena restart.

| Evidence | Browser result | First broken transition | Owner |
|---|---|---|---|
| Change Farm Map known-good route | PASS | none observed in the accepted `moc_fild01 -> mjolnir_07` run; target, arrival, AUTO_FARM and combat evidence remained valid | A/B |
| 蕭美琴 Start Farm on target | FAIL supplied by user | click -> request/controller/native result is not independently visible in this Browser; no reaction was observed | UNKNOWN pending same-account trace |
| World Map fog | PASS for spawn-ineligible maps | static map summary -> fog class/disabled state | B |
| `pay_fild04` selectability | FAIL | spawn-only farm eligibility -> missing authoritative relocation-feasibility projection | A |
| Diary panel removal | PASS_REMOVED | presentation DOM/layout reservation -> absent panel | B |
| Fly Wing 601 | FAIL in current Browser | detail action -> no observed authoritative position change after one request window; quantity stayed 84 | A/D pending command evidence |

`WORLD_MAP_SELECTABILITY_CONTRACT =` current Web data exposes farm spawn
eligibility, while the Dashboard route planner owns relocation feasibility. The
two contracts are not yet unified. `pay_fild04` therefore remains a confirmed
selectability mismatch and must receive authoritative route support data before
it is presented as a valid choice.

`UNREACHABLE_MAP_PREVENTED_BEFORE_REQUEST = NO` for `pay_fild04`.
`START_FARM_REAL_BROWSER_PASS = UNKNOWN` from this Browser; the supplied
蕭美琴 evidence records a visible no-reaction failure without the request
boundary capture. `STOP_FARM_REAL_BROWSER_PASS = UNKNOWN` for that fixture.
`CHANGE_FARM_MAP_REAL_BROWSER_PASS = PARTIAL` because the supported route
passed, while the unsupported-map preflight contract remains open.

`FLY_WING_REAL_BROWSER_REPRODUCED = YES` for char 150094: before map
`mjolnir_08`, position `(32,346)`, count `84`; after one detail action and a
bounded wait, map/position stayed unchanged and count stayed `84`. No false
success was shown. The frontend now preserves the project rule that 601/602
must not be judged by quantity decrement; this live attempt still lacks
authoritative teleport success evidence. `BUTTERFLY_WING_CONTRACT_STATUS =`
SOURCE_RULE_CONFIRMED, BROWSER_NOT_RUN.

`DIARY_SOURCE =` `persistentLifeWindow` in `index.html`, `renderPersistentLife`
in `app.js`, factual `/persistent-life/latest` data retained. The Player Web
panel and layout reservation were removed; backend data and seen route remain.
