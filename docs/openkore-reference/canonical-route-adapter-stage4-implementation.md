# Canonical Navigation Requirement and Execution Metadata Adapter

```text
TASK_ID = NAVIGATION_REQUIREMENT_EXECUTION_METADATA_ADAPTER_IMPLEMENTATION_V1
BASE_CHECKPOINT = 62dcf641d825df19ff31b5a24873637a0353d21b
IMPLEMENTATION_MODE = CLEAN_IMMUTABLE_CANDIDATE
WEIGHTED_SOLVER_MODIFIED = NO
MAP_FARMABILITY_MODIFIED = NO
SECOND_ROUTE_ENGINE = NO
PRODUCTION_TOUCHED = NO
OPENKORE_RUNTIME = 0
```

## Reuse and authority gates

- `PRE_IMPLEMENTATION_REUSE_GATE = PASS` through the inherited Stage 3 gate in
  `canonical-route-adapter-reuse-gate.json`.
- `OPENKORE_REFERENCE_TRIGGERED = YES`.
- `OPENKORE_BEHAVIOR_COMPARED = YES`: `NAVIGATION_ROUTE` and
  `PORTAL_MAP_TRANSITION` were compared with the pinned 51de1dd source,
  `navigation.md`, and Project Last-Good.
- `SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES`: rAthena remains authoritative
  for map, quest, NPC, item, Zeny, save-point and arrival results.
- `REFERENCE_CONFLICT_RESOLVED = YES`: guessed portal/NPC/command metadata is
  rejected and unresolved scripts remain fail-closed.
- `GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES`.
- `RESULT_EQUIVALENT_OR_BETTER = YES` for bounded filtering, source
  suppression and canonical-only replan semantics.

## Implemented contracts

| Contract | Candidate implementation | Boundary |
| --- | --- | --- |
| `ROUTE_REQUIREMENT_CONTEXT` | `canonical-route-requirement-context.mjs` | Fresh authoritative values only; stale, unavailable and unknown values return `CONTEXT_UNAVAILABLE` or `LOCKED_REQUIREMENT`. |
| Script predicate normalization | `normalizeRequirementPredicates` and `normalizeCoarseQuestOrJobScript` | Only direct, source-proven item/Zeny/level predicates are normalized. Quest, instance and global script variables without a proven predicate remain unknown. |
| Execution metadata | `canonical-route-execution-metadata.mjs` | Describes entry, NPC, interaction, requirements, cost, destination, result and retry/rejection policy. It never executes gameplay. |
| rAthena extractor | `canonical-route-script-extractor.mjs` | Emits `STATIC_WARP`, `NPC_DIALOGUE_WARP`, `SCRIPTED_CONDITIONAL_WARP`, `SERVICE_TRANSPORT`, `AIRSHIP` and `UNRESOLVED_COMPLEX_SCRIPT`. |
| Capability filter | `canonical-route-capability-filter.mjs` | Excludes unavailable capabilities before the existing weighted solver and preserves unrelated graph components. |
| Bounded replan | `createBoundedCanonicalReplan` | Suppresses the observed source edge, invokes the canonical solver only, and stops after the bounded attempt limit. |

## Bounded coverage result

The coverage harness reused the accepted 1,295-map inventory, canonical enriched
graph and immutable rAthena source manifest. It inspected all 24 farmable targets
without starting a second runtime or mutating the live database.

```text
MAP_FARMABLE = 24/24
ROUTE_FOUND = 24/24
JOURNEY_EXECUTABLE = 0/24
AUTO_FARM_READY = 0/24
FAILURE_CLUSTER_COUNTS =
  REQUIREMENT_AUTHORITY_UNSUPPORTED = 16
  SCRIPT_PATTERN_UNSUPPORTED = 3
  NPC_METADATA_UNRESOLVED = 3
  AIRSHIP_METADATA_UNRESOLVED = 0
  OTHER_PROVEN = 0
```

The route result remains available for every farmable map. The executable
journey gate remains closed where current rAthena source does not expose a
complete requirement, NPC identity, dialogue contract or allowlisted command.

## Transport class regression

```text
PORTAL = PASS
MULTI_PORTAL = PASS
KAFRA = PASS
BUTTERFLY = PASS
DUNGEON_TRANSITION = PASS
SCRIPTED_TRANSFER = FAIL_CLOSED_PASS
NPC_TRANSPORT = FAIL_CLOSED_PASS
```

The last two classes pass by rejecting incomplete metadata. Complete command,
Kafra, NPC, item and airship metadata produce typed contracts without inventing
identity or destination data.

## Candidate provenance

The candidate starts at the immutable Stage 3 checkpoint. New files are additive
Stage 4 implementation files; no dirty canonical Web or PA worktree was used as
runtime source.

| File | Source commit / exact origin | Candidate SHA-256 | Semantic purpose |
| --- | --- | --- | --- |
| `ops/ro-stack/persistent-agent/canonical-route-requirement-context.mjs` | `62dcf641d825df19ff31b5a24873637a0353d21b` base; Stage 4 authorized implementation | `cc57012e75719d5334ec8e11ac095c2764c42531b790c7c09b28993ea3a267be` | Normalize authoritative requirement context and fail closed on stale/unknown state |
| `ops/ro-stack/persistent-agent/canonical-route-execution-metadata.mjs` | `62dcf641d825df19ff31b5a24873637a0353d21b` base; Stage 4 authorized implementation | `e71590683a90c823117140476de50134d1d88b22f854db788ec67d46d9656f61` | Normalize generic transport execution metadata |
| `ops/ro-stack/persistent-agent/canonical-route-script-extractor.mjs` | `62dcf641d825df19ff31b5a24873637a0353d21b` base; current rAthena source patterns | `a580ed8186b65202e1da3af5fd07b99fcd3b55ca22020ced1c5b18931dd5bf0b` | Extract safe script transport metadata and classify unresolved scripts |
| `ops/ro-stack/persistent-agent/canonical-route-capability-filter.mjs` | `62dcf641d825df19ff31b5a24873637a0353d21b` base; OpenKore bounded replan behavior | `2d006aeacfb9d0272100d0649763d39a14e3a516d32400ee06a938d7717c8470` | Pre-solver capability filtering and bounded canonical replan |
| `ops/ro-stack/persistent-agent/test-canonical-route-requirement-context.mjs` | Exact Stage 4 test addition | `f931272803ce98e04fcae8668d32599322fef7f928878646258690bbc11a8245` | Requirement context and fail-closed regression |
| `ops/ro-stack/persistent-agent/test-canonical-route-execution-metadata.mjs` | Exact Stage 4 test addition | `396fdaa98a11682df04d13f4c35ce365458205fbfe28e24a27f2bce51594f02f` | Transport metadata class regression |
| `ops/ro-stack/persistent-agent/test-canonical-route-script-extractor.mjs` | Exact Stage 4 test addition | `47be89a5f465dd673511d44c19092c97ebd2738b495969b47b0ac84867c314aa` | rAthena script pattern and unknown predicate regression |
| `ops/ro-stack/persistent-agent/test-canonical-route-capability-filter.mjs` | Exact Stage 4 test addition | `984a890594492bf45af42ca05fcd39df607c0fda347d77dd6488838902de9e29` | Metadata isolation, pre-filter and canonical-only replan regression |
| `ops/ro-stack/persistent-agent/test-canonical-route-stage4-coverage.mjs` | Exact Stage 4 test addition | `c4b01a6f85a3285854298efe21e39be3b0c1b2931270ad5acc6b5bb08bffedc8` | All 24 farmable target coverage and transport matrix |

```text
UNKNOWN_HUNKS = NONE
UNRELATED_CHANGES = NONE
SEMANTIC_PROVENANCE = PASS
LEGACY_FALLBACK_INVOCATIONS = 0
```
