# 02 — Personality Traits V1 Feasibility

Module 2 of the AC1 Autonomous Character Core.

PURPOSE =
Define ten bounded personality traits (0..100, 50 = neutral) with explicit
semantics, affected/not-affected behaviors, natural drift bounds and prohibited
interpretations. Traits describe tendencies; they are never moral judgments.

CURRENT_REUSE =
No personality capability exists in the project or in Persistent Agent. PL2
(`docs/roadmap/persistent-social-pa-v1.md`) lists PL2-A "personality" as
PLANNED / NOT AUTHORIZED, without a trait model. Implemented new in
`game/autonomous-character/personality.ts` and `config.ts`.

DATA_REQUIRED =
`TraitVector`: `Sociability`, `Initiative`, `Independence`, `RiskTolerance`,
`Discipline`, `Curiosity`, `Empathy`, `Ambition`, `Loyalty`, `Adaptability`,
each integer 0..100.

Trait semantics (full text in `TRAIT_DEFINITIONS`):

| Trait | 0 | 50 | 100 | Behaviors affected | Natural drift/day | Prohibited interpretation |
| --- | --- | --- | --- | --- | --- | --- |
| Sociability | strongly prefers solitude | comfortable either way | strongly drawn to company | SEEK_PARTY, JOIN_FRIEND, SOCIALIZE, HELP_NEARBY, SOLO_FARM | 0.15 | Not kindness/worth/mental health |
| Initiative | reactive | balanced | proactively starts | QUEST, EXPLORE, SEEK_PARTY, EARN_MONEY, IDLE | 0.15 | Not productivity or moral diligence |
| Independence | relies on others | flexible | self-directs | SOLO_FARM, EXPLORE, SEEK_PARTY, JOIN_FRIEND, SOCIALIZE | 0.12 | Not antisociality |
| RiskTolerance | avoids danger | ordinary risk | seeks high risk/reward | SOLO_FARM, EXPLORE, QUEST, EARN_MONEY, RETURN_TOWN | 0.18 | Never overrides safety authority |
| Discipline | spontaneous | moderate routine | sustains long routine | SOLO_FARM, EARN_MONEY, QUEST, IDLE | 0.12 | Not obedience or virtue |
| Curiosity | prefers familiar | occasional novelty | seeks discovery | EXPLORE, QUEST, SOCIALIZE, SEEK_PARTY | 0.20 | Not intelligence |
| Empathy | rarely oriented to others | attentive when relevant | strongly oriented to others | HELP_NEARBY, JOIN_FRIEND, SOCIALIZE, SEEK_PARTY | 0.12 | Not self-sacrifice or romance |
| Ambition | content | ordinary drive | strongly driven | EARN_MONEY, QUEST, SOLO_FARM, IDLE | 0.18 | Not greed as moral judgment |
| Loyalty | weak attachment | honors when convenient | prioritizes companions | JOIN_FRIEND, HELP_NEARBY, SEEK_PARTY, SOCIALIZE | 0.12 | Not ownership of another character |
| Adaptability | persists with plan | adjusts when clearly better | readily changes | all actions | 0.15 | Not indecisiveness |

RUNTIME_REQUIRED =
None. Pure function of stored traits.

RISKS =
- Trait semantics can drift into moral judgment. Mitigation:
  `prohibitedInterpretation` is mandatory for every trait and tested.
- Personality drift could rewrite identity after one event. Mitigation:
  bounded drift policy (normal day <= 0.25; single major event <= 2.0; daily
  total <= 3.0), enforced and tested.

V1_SCOPE =
- Ten traits, getters/clampers, normalized mapping (50 -> 0, range -1..+1).
- Bounded drift with `NORMAL_DAY` and major-event kinds.
- Trait definitions as data, not code branches.

OUT_OF_SCOPE =
- Trait acquisition/creation UX, archetype stereotypes, moral alignment.
- Any claim that the first trait values are psychologically "true".

IMPLEMENTATION_HOME =
```text
game/autonomous-character/personality.ts
game/autonomous-character/config.ts (TRAIT_DEFINITIONS, PERSONALITY_DRIFT_POLICY)
```

TEST_STRATEGY =
`tests/autonomous-character/personality-needs.test.ts`: ten traits; full
semantics present; 0..100 clamp; normalization; prohibited interpretation
non-empty; drift bounds; matrix weights bounded -3..+3.

DEPENDENCIES =
None. Consumed by scoring, needs and behavior selection.

FEASIBILITY_DECISION = PASS
