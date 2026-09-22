# Canonical Route Authority Projection and Transport Binding

`TASK_ID = NAVIGATION_RUNTIME_AUTHORITY_PROJECTION_AND_TRANSPORT_BINDING_V1`

## Scope and boundary

This checkpoint continues Stage 4 from `356fcf9dc3612e5132e73aef7ab9d515d6a05276`.
It adds a read-only requirement projection and generic rAthena transport metadata
binding. The weighted canonical solver is unchanged. Quest progression,
completion, script VM mutation and Production deployment remain out of scope.

## Implemented contracts

- Requirement context schema v2 carries quest state, Class, BaseLevel, JobLevel,
  Zeny, inventory counts and typed named variables with scope, authority,
  revision and freshness.
- Named variable scopes are CHARACTER, ACCOUNT, ACCOUNT_GLOBAL, MAP_GLOBAL and
  INSTANCE. Missing or stale authoritative values fail closed.
- Quest predicates are eligibility checks over rAthena projections only.
- NPC declaration, dialogue and literal warp are normalized to `NPC_TRANSPORT`
  with identity, source coordinate, dialogue mode, requirements, cost,
  destination and expected authoritative result.
- Function caller provenance is preserved for generic `F_Kafra`, `F_KafTele` and
  `F_VoteKafra` call sites. Dynamic menu state is retained as an authoritative
  runtime branch and is never flattened to a guessed menu index.
- Dynamic destination and unresolved dialogue state remain
  `MISSING_EXECUTION_SEAM`.
- Execution confirmation requires authoritative arrival map, optional exact
  position, accepted dialogue result and observed cost delta where applicable.

## Evidence and lineage

`CURRENT_NATIVE_HEAD = ba299496c1048729216e8b4d544e875e86337b0e`

`CURRENT_NATIVE_BRANCH = integration/p2-openkore-exit-native-v1`

Authority source pointers used by this implementation:

- `src/map/quest.cpp`: quest log and quest state authority.
- `src/map/script.cpp`: `checkquest`, `pc_readreg`, account/global registry
  reads, instance reads and script-value boundaries.
- `src/map/pc.hpp`: read-only character parameter and registry APIs.
- `src/map/mapreg.cpp`: map-global registry reads.
- `src/map/npc.cpp` and `src/map/npc.hpp`: runtime NPC identity and coordinates.
- `npc/kafras/functions_kafras.txt` and `npc/kafras/dts_warper.txt`: Kafra and
  Vote Kafra caller/function transport authority.
- `npc/re/quests/quests_rockridge.txt:4032`: generic dialogue literal-warp
  normalization evidence.

Hash drift remains explicit. The current Native `HEAD` blob for
`npc/re/jobs/novice/academy.txt` is
`16947da9563a94d4fe611873997311d176ebe263`; the current worktree blob is
`add58bf44353f191961658fc790f7be39e93a305`. This candidate therefore carries
no Production-equivalence claim.

## Coverage and acceptance

The bounded 24-map replay reports `MAP_FARMABLE=24/24`, `ROUTE_FOUND=24/24`,
`REQUIREMENT_AUTHORITY_COMPLETE=3/24`, `EXECUTION_METADATA_COMPLETE=0/24`,
`JOURNEY_EXECUTABLE=0/24` and `AUTO_FARM_READY=0/24`. Remaining failures are
classified as named-variable authority unknown, dynamic dialogue unresolved or
proven unsupported source conditions. `OTHER_UNEXPLAINED=0` and legacy fallback
invocations remain zero.

Component regression, transport-class checks and canonical bounded replan tests
pass. Browser, Native rebuild, controlled restart, live acceptance and
Production deployment were not run.

## Provenance

Every source hunk is classified as `REQUIREMENT_PROJECTION`,
`SCRIPT_NORMALIZATION`, `NPC_CALLER_BINDING` or `EXECUTION_METADATA`; test-only
hunks are classified `TEST`. `UNKNOWN_HUNKS=NONE` and
`UNRELATED_CHANGES=NONE` are required before the checkpoint is committed.
