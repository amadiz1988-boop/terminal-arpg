# 00 — Autonomous Character V1 Index

Canonical index for the AC1 Autonomous Character Core.

```text
WORKLINE_ID:                AC1-AUTONOMOUS-CHARACTER-CORE
CANONICAL_ROOT:             docs/autonomous-character/
STATUS:                     V1 feasibility + pure prototype (AC1)
IMPLEMENTATION_HOME:        game/autonomous-character/
CONFIG_HOME:                game/autonomous-character/config.ts
TEST_HOME:                  tests/autonomous-character/
LIVE_AUTONOMOUS_CHARACTERS: NOT AUTHORIZED
PRODUCTION_RUNTIME_TOUCHED: NO
LLM_USED:                   NO
```

This document is the source-of-truth pointer. Per-module feasibility documents
own their definitions; this index must not duplicate them.

## 0. Architecture guardrails (authoritative)

```text
CANONICAL_GUARDRAIL:
docs/autonomous-character/AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md
```

- Every AC1／AC1R, Life Director, Social Director, Persistent Life, Diary／LLM and
  100／500／1000-character scaling workline MUST read the canonical guardrail
  before design or implementation.
- The guardrail document is authoritative for architecture policy. If this index
  or any module document contradicts it, the guardrail wins.
- This index does not duplicate the guardrail rules.

## 0b. Player observability (authoritative)

```text
CANONICAL_OBSERVABILITY:
docs/autonomous-character/AUTONOMOUS_PLAYER_OBSERVABILITY.md
```

- Player Life Log／Current Thought／autonomous activity status／player-facing
  decision explanation／Offline Life summary 的 authoritative product UX spec 為上述文件。
- `EVENT_LEDGER`、`DECISION_TRACE`、`PLAYER_LIFE_LOG` 三層分離規則以該文件為準。
- 該文件 specialize GOV4 Rule 22，不重定義 guardrail。本 index 不複製 observability policy。

## 0c. Player life influence and affect (authoritative)

```text
CANONICAL_PLAYER_LIFE_INFLUENCE_AND_AFFECT:
docs/autonomous-character/PLAYER_LIFE_INFLUENCE_AND_AFFECT.md
```

- Player-controlled gameplay 屬於角色真實 life history；manual／autonomous 事件
  必須影響同一份 persistent life state 的 authoritative policy 為上述文件。
- `Needs`／`Affect`／`Relationship`／`Personality`／`Event Ledger` 分離與
  appraisal 規則以該文件為準。
- 該文件 specialize／延伸 GOV4 guardrail，不重定義 guardrail。本 index 不複製
  life-influence／affect policy。

## 1. Authority and principles

```text
rAthena / SERVER_AGENT            = WORLD AUTHORITY (world + action execution)
Event Ledger                      = FACTUAL HISTORY
Autonomous Character Decision Core = BEHAVIOR SELECTION (intent only)
LLM                               = LATER interpretation / dialogue / diary / narration
```

```text
LLM MUST NOT be the primary action selector in V1.
Personality is never above Survival Authority.
Equipment choice remains player authority for HUMAN_PLAYER characters.
```

## 2. Hard product decisions (binding)

1. Character identity and controller identity are separate.
   `CharacterKind` in {`HUMAN_PLAYER`, `AUTONOMOUS_CHARACTER`, `TEST_CHARACTER`}
   is durable and MUST NOT be inferred from `SERVER_AGENT` / `OPENKORE` /
   `PLAYER_CLIENT`. See `01-IDENTITY_MODEL_FEASIBILITY.md`.
2. `CAN_CHANGE_PRIMARY_EQUIPMENT = false` for `HUMAN_PLAYER` unless explicitly
   authorized. See `05-AUTONOMY_PERMISSIONS_V1_FEASIBILITY.md`.
3. Personality may influence choices only inside `AutonomyPermissions`.
4. Safety/runtime authority always overrides personality.

## 3. PRE_IMPLEMENTATION_REUSE_GATE

Task category: `NEW_SUBSYSTEM` (autonomous character decision core).

```json
{
  "PRE_IMPLEMENTATION_REUSE_GATE": {
    "featureId": "ac1-autonomous-character-core",
    "featureName": "Autonomous Character Personality / Needs / Relationship / Behavior Decision Core V1",
    "scope": "NEW_SUBSYSTEM",
    "taskCategory": "NEW_SUBSYSTEM",
    "categories": ["personality", "needs", "relationship", "permissions", "behavior-selection", "simulation"],
    "openKoreRelevant": true,
    "checks": {
      "currentProject": {
        "status": "CHECKED",
        "evidence": "Persistent Agent state/action model exists (.tmp-pa-gate3-live-status-integration-v1/src/map/persistent_agent_state.hpp: PersistentAgentRecord, PersistentAgentCommand, PersistentAgentLiveStatus, PersistentAgentRolloutPolicy). Persistent Life Event Ledger exists (persistent_agent_life_* with facts_json, importance, source). DIRECT_REUSE: game/ro/core/random.ts createRandom() is the existing deterministic replay RNG and is reused as the AC1 base stream. No personality, needs, relationship, behavior-selection or weighted-score helper exists in the project."
      },
      "legacyProject": {
        "status": "CHECKED",
        "evidence": "Archived PRE_RATHENA_TERMINAL_ARPG not used as a default reuse source (AC1 instruction). terminal-arpg app/, game/server/, db/ are archived prototypes and not a reuse source. docs/roadmap/persistent-social-pa-v1.md defines PL2 relationship concepts as PLANNED, not implemented."
      },
      "reuseRegistry": {
        "status": "REGISTRY_HIT",
        "reference": "ops/research/external-reuse-registry.json; docs/external-ecosystem-reuse-audit.md"
      },
      "rAthena": {
        "status": "CHECKED",
        "evidence": "rAthena remains world/action authority (docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md). It provides no personality/need/relationship primitives. AC1 does not call or mutate rAthena."
      },
      "openKore": {
        "status": "CHECKED",
        "evidence": "docs/openkore-harvest-registry.md D9/D10/D13/D15 party/social/persistent-life capabilities are DEFERRED. OpenKore AI is behavior reference only; its AI architecture is explicitly NOT copied (AC1 instruction)."
      },
      "externalEcosystem": {
        "status": "NOT_APPLICABLE",
        "reason": "No external code, library or dependency is adopted. The decision core is self-contained pure TypeScript."
      },
      "genericOSS": {
        "status": "NOT_APPLICABLE",
        "reason": "Generic utility code (bounded RNG, softmax) is trivially reimplemented; no license obligation taken."
      }
    },
    "decision": "BUILD_NEW",
    "whyNotReuse": "No existing capability in the project provides personality traits, dynamic needs, multidimensional relationships, autonomy permissions or decomposed behavior scoring. Existing Persistent Agent/Event Ledger capabilities are execution and history layers that AC1 deliberately does not modify or integrate. AC1 is a pure policy/domain prototype, so a new bounded module is the correct home.",
    "freshResearchPerformed": false,
    "freshResearchJustification": "",
    "registryUpdateRequired": false,
    "registryUpdate": { "status": "NO_CHANGE", "entryId": "", "evidence": "No new external dependency or upstream research; registry unchanged." },
    "inheritedFrom": ""
  }
}
```

```text
PRE_IMPLEMENTATION_REUSE_GATE = PASS
```

## 4. Module status (final AC1)

| Module | Document | FEASIBILITY_DECISION |
| --- | --- | --- |
| Identity model | `01-IDENTITY_MODEL_FEASIBILITY.md` | PASS |
| Personality traits | `02-PERSONALITY_TRAITS_V1_FEASIBILITY.md` | PASS |
| Needs dynamics | `03-NEEDS_DYNAMICS_V1_FEASIBILITY.md` | PASS |
| Relationship model | `04-RELATIONSHIP_MODEL_V1_FEASIBILITY.md` | PASS |
| Autonomy permissions | `05-AUTONOMY_PERMISSIONS_V1_FEASIBILITY.md` | PASS |
| Behavior selection | `06-BEHAVIOR_SELECTION_V1_FEASIBILITY.md` | PASS |
| Simulation validation | `07-SIMULATION_VALIDATION_V1.md` | PASS |

AC1R extensions (review / calibration, no new features):

| Module | Home | Status |
| --- | --- | --- |
| Human autonomy levels | `game/autonomous-character/autonomy.ts` | PASS |
| Relationship storage model | `game/autonomous-character/relationship-store.ts` | PASS |
| Config reference | `docs/autonomous-character/08-CONFIG_REFERENCE.md` | PASS |
| Performance benchmark | `docs/autonomous-character/PERFORMANCE_BENCHMARK.md` | PASS |
| External provenance | `docs/autonomous-character/REFERENCES.md` | PASS |
| AC1R review report | `docs/autonomous-character/AC1R_REVIEW_REPORT.md` | PASS |

```text
IDENTITY_MODEL        = PASS
PERSONALITY_TRAITS    = PASS
NEEDS_DYNAMICS        = PASS
RELATIONSHIP_MODEL    = PASS
AUTONOMY_PERMISSIONS  = PASS
BEHAVIOR_SELECTION    = PASS
SIMULATION_VALIDATION = PASS
HUMAN_AUTONOMY_LEVELS = PASS (AC1R)
```

## 5. V1 constants

```text
TRAIT_COUNT              = 10
NEED_COUNT               = 6
HIGH_LEVEL_ACTION_COUNT  = 10
RELATIONSHIP_DIMENSIONS  = 7 + SharedHistory (factual reference list)
PERMISSION_CAPABILITIES  = 10
RANDOMNESS_TOP_N         = 3
```

## 6. Configuration philosophy

All V1 weights/rates live in `game/autonomous-character/config.ts` as explicit
policy data: trait/action matrix, need dynamics, cooldowns, inertia, switch
threshold, randomness temperature/top-N, relationship deltas, drift bounds and
score scales. No behavioral magic numbers are scattered in implementation code.

These are V1 tunable POLICY values, not claims of psychological truth.

## 7. Simulation results

`SIMULATION_RESULTS.md` is generated by:

```text
npx tsx game/autonomous-character/sim/generate-report.ts docs/autonomous-character/SIMULATION_RESULTS.md
```

See `07-SIMULATION_VALIDATION_V1.md` for acceptance criteria.

## 8. AC1 implementation status

```text
AC1_IMPLEMENTATION_STATUS = PURE_PROTOTYPE_COMPLETE
LIVE_AUTONOMOUS_CHARACTERS_CREATED = NO
PRODUCTION_PERSISTENT_AGENT_INTEGRATION = NO
ADMIN_UI = NOT_IMPLEMENTED (requirement recorded in 01)
```
