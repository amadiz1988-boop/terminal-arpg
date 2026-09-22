# OpenKore Standard Navigation Parity V1

```text
TASK_ID = OPENKORE_PARITY_STANDARD_NAVIGATION_AND_EXCEPTION_HANDLING_V1
PARENT_CHECKPOINT = eca6feff1722b3d0bbbb3270626939f73cab0304
WEIGHTED_SOLVER_MODIFIED = NO
SECOND_ROUTE_ENGINE = NO
PER_MAP_HARDCODE = 0
PRODUCTION_TOUCHED = NO
OPENKORE_RUNTIME = 0
```

## Reuse and authority boundary

The inherited navigation reference is `docs/openkore-reference/navigation.md`
and the indexed OpenKore sources `Task/Route.pm`, `Task/MapRoute.pm` and
`Task/CalcMapRoute.pm` at commit `51de1ddfc4449ae5217f6886de702f87ca934030`.
The mature behavior retained here is destination intent, authoritative map
change, bounded retry, exact failed-edge removal, alternate route selection,
replan from current state and safe terminal failure. PA remains the intent and
execution owner; rAthena remains the authority for interaction and arrival.

## Generic edge admission

`canonical-route-execution-classification.mjs` emits:

- `KNOWN_EXECUTABLE` for source-bound static portal/dungeon edges, source-bound
  Kafra content and item-warp evidence that includes current restrictions and
  resource observations.
- `SAFE_RUNTIME_PROBE` only with source evidence for authority, executor,
  bounded interaction, no unsafe side effects, observable rejection, fresh
  expected result, exact suppression and canonical replan.
- `UNKNOWN_UNSAFE` for missing or dynamic identity, destination, cost, dialogue,
  requirement, freshness or safety proof. No guessed dialogue or destination is
  admitted.

`canonical-route-capability-filter.mjs` keeps the existing weighted solver as
the only route engine. Strict execution admission is available to the standard
parity path; the historical component filter remains compatible with its
existing metadata-only contract. Replan records the edge/source, capability,
failure code, attempt count and expiry timestamp. Parent intent is retained.

## Typed failure and safety contract

The adapter preserves `PORTAL_MISSING`, `NPC_NOT_FOUND`, `NPC_NO_RESPONSE`,
`DIALOGUE_REJECTED`, `QUEST_LOCKED`, `ZENY_INSUFFICIENT`, `ITEM_MISSING`,
`TRANSPORT_TIMEOUT`, `ARRIVAL_MISMATCH`, `CAPABILITY_UNAVAILABLE` and
`NO_ROUTE_AFTER_REPLAN`. Arrival requires a fresh rAthena observation with a
monotonic timestamp after the action begins. Dialogue retry requires settled
action and explicit dialogue cleanup. Identical retries are delayed and capped;
expired suppression is restored automatically.

## Evidence

`test-canonical-route-standard-parity.mjs` covers direct, multi-map and long
routes, already-on-target, broken and transient edges, retry delay, exact edge
and capability suppression, alternate route selection, canonical replan,
arrival validation, mid-route requirement change, PA interrupt/resume, typed
failures, safe-probe fail-closed behavior and no-infinite-retry behavior.

The 24-map coverage remains `MAP_FARMABLE=24/24` and `ROUTE_FOUND=24/24`.
`KNOWN_EXECUTABLE_COUNT=146`, `SAFE_RUNTIME_PROBE_COUNT=0`,
`UNKNOWN_UNSAFE_COUNT=59`, `SPECIAL_TRANSPORT_BLOCKED_COUNT=24`,
`STANDARD_EXECUTABLE_TARGETS=0/24`, and `FIRST_GENERIC_EXECUTABLE_TARGET=NONE`
within the legal farmable set. The generic graph-only candidate `ein_fild10`
is `UNSUPPORTED_UNKNOWN` and has no static monster spawn, so it is not a Player
Web canary or combat fixture.

`FIRST_REAL_JOURNEY_V1` is `NOT_RUN`: no legal live fixture and no moving
minimap session were available in this no-deploy continuation. Browser and
Production acceptance remain unproven.

## Normal-world standard release continuation

`NORMAL_WORLD_STANDARD_FARM_NAVIGATION_RELEASE_V1` keeps the 24-map exception
set above in the graph and projects the full 1,295-map rAthena inventory into
`ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json`.
The resulting disjoint counts are 321 legal monster maps, 136 standard-route
maps, 24 `SPECIAL_TRANSPORT_PENDING` holds, 974 non-farmable maps and 161 legal
maps whose route or authority remains unproven. The hold backlog is recorded in
`standard-farm-map-special-transport-backlog.json`.

The four canary candidates `prt_fild08`, `prt_fild07`, `prt_fild05` and
`pay_dun00` each resolve through the existing canonical weighted route engine
with standard `PORTAL` execution metadata. No second route engine, weighted
solver change or per-map navigation hardcode was introduced. Player Web and
server mutation paths accept only registry rows with
`farmSelectionAvailable=true`; the 24 hold rows remain visible for inspection
and disabled with `尚未開放` when a matching map detail projection exists.
