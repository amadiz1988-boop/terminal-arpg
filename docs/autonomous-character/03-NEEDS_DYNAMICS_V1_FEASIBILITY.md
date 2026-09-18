# 03 — Needs Dynamics V1 Feasibility

Module 3 of the AC1 Autonomous Character Core.

PURPOSE =
Define six dynamic needs in 0..100 where HIGH = STRONGER UNMET NEED
(motivational pressure), with deterministic V1 update rules and a fully
configurable `NEED_DYNAMICS_TABLE`. Needs change quickly (minutes/hours).

CURRENT_REUSE =
No needs capability exists in the project or Persistent Agent. Implemented new
in `game/autonomous-character/needs.ts` and `config.ts`.

DATA_REQUIRED =
`NeedVector`: `Safety`, `Social`, `Progress`, `Wealth`, `Novelty`, `Belonging`,
each 0..100.

`NEED_DYNAMICS_TABLE` has three rule groups, all configurable constants:

1. `passive`: per-tick pressure accrual.
2. `actions`: effect of each high-level action on each need.
3. `events`: effect of named factual events (`DEATH`, `RECOVERY`, `RESCUED`,
   `REPEATED_FAILURE`, `REPETITIVE_FARM`, `RESOURCE_SHORTAGE`, `GROUP_SUCCESS`,
   `QUEST_COMPLETED`, `LEVEL_UP`, `PARTY_REJECTED`, `LONELY`).

Required example dynamics (implemented and tested):

| Example | Rule |
| --- | --- |
| social interaction satisfies Social | `actions.SOCIALIZE.Social` negative |
| repetitive farming raises Novelty | `events.REPETITIVE_FARM.Novelty` positive |
| repeated failure/death raises Safety | `events.DEATH.Safety` positive |
| lack of progress raises Progress | `events.REPEATED_FAILURE.Progress` positive |
| successful group activity satisfies Belonging | `events.GROUP_SUCCESS.Belonging` negative |
| resource shortage raises Wealth | `events.RESOURCE_SHORTAGE.Wealth` positive |

RUNTIME_REQUIRED =
None. Pure functions. Needs snapshots are simulation data only.

RISKS =
- Hidden magic numbers. Mitigation: every coefficient lives in
  `NEED_DYNAMICS_TABLE` / `NEED_DEFINITIONS`; implementation contains no
  behavioral constants.
- Runaway feedback. Mitigation: per-need `maxDeltaPerTick` and 0..100 clamp.

V1_SCOPE =
- Six needs, create/clamp, passive tick, action effect, named event effect.
- `NEED_DYNAMICS_TABLE` as the single source of coefficients.
- `REQUIRED_NEED_EXAMPLES` documents the mandatory examples.

OUT_OF_SCOPE =
- Hunger/thirst/biological drives, mood, emotion modeling.
- Personality-driven need modulation (explicitly deferred; keeps V1 simple).

IMPLEMENTATION_HOME =
```text
game/autonomous-character/needs.ts
game/autonomous-character/config.ts (NEED_DEFINITIONS, NEED_DYNAMICS_TABLE)
```

TEST_STRATEGY =
`tests/autonomous-character/personality-needs.test.ts`: six needs; 0..100
clamp; table completeness; all six required examples; fast-but-bounded change.

DEPENDENCIES =
Personality clamping helper (`clampNeed`). Consumed by behavior scoring.

FEASIBILITY_DECISION = PASS
