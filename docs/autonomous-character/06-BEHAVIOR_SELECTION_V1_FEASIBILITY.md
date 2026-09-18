# 06 — Behavior Selection V1 Feasibility

Modules 6–12 of the AC1 Autonomous Character Core.

PURPOSE =
Define intent-level behavior selection over ten high-level actions using a
decomposable, inspectable score, with behavior inertia, bounded cooldowns,
bounded top-N randomness, short-term derived state, separate target selection
and a mandatory explainable decision trace. The decision core selects intent;
it never executes movement, combat, items or NPC actions.

CURRENT_REUSE =
Persistent Agent command contract exposes execution-level actions
(`start_farm`, `start_navigation`, `start_npc`, `start_service`, `start_quest`)
with ownership/lifecycle authority. AC1 does not call or modify them; it emits
intent that a future adapter would translate. No existing scoring, inertia,
cooldown or trace capability exists. Implemented new.

DATA_REQUIRED =
High-level actions (intent level, never execution steps):

```text
SOLO_FARM, SEEK_PARTY, JOIN_FRIEND, HELP_NEARBY, QUEST, EXPLORE,
EARN_MONEY, RETURN_TOWN, SOCIALIZE, IDLE_PERSONAL_TIME
```

Execution actions (`walk`, `use wing`, `talk next`, `buy potion`, portal
transition) are explicitly NOT personality-level actions.

`PERSONALITY_ACTION_WEIGHT_MATRIX`: ten traits x ten actions, bounded
-3 (strong inhibition) .. +3 (strong promotion), stored as config data. First
weights are V1 tunable policy, not psychological truth.

Score decomposition (every component inspectable):

```text
BehaviorScore = PersonalityFit + NeedPressure + RelationshipPull + GoalValue
              + WorldOpportunity + Habit + CurrentActionInertia
              - RiskCost - CooldownPenalty - RecentFailurePenalty
              + BoundedRandomness
```

Inertia (Module 9): current activity receives inertia; an ordinary new action
must satisfy `NewActionScore > CurrentActionScore + SwitchThreshold`.
`INERTIA_INTERRUPT_EVENTS` (`DEATH`, `SURVIVAL_EMERGENCY`, `SUPPLY_FAILURE`,
`QUEST_COMPLETED`, `PARTY_REQUEST`, `TRUSTED_FRIEND_EMERGENCY`,
`DIRECT_COMMAND`) may override inertia.

Cooldowns (Module 10): action-scoped and target-scoped cooldowns in config;
combined with `max()` so social actions cannot be rotated across targets;
rejection adds `rejectionExtra`.

Randomness (Module 11): score legal candidates -> take bounded top-N (3) ->
softmax-weighted selection using a seeded RNG. Same seed + same state
reproduces the exact decision sequence. Bounded noise cannot let an unsafe
low-ranked action win.

Recent psychological state (Module 12): `RecentSuccess`, `RecentFailure`,
`SocialSatisfaction`, `Frustration`, `Confidence`, derived from factual recent
events and decayed over a short window. Time scales: needs minutes/hours,
relationships/habits days/weeks, personality weeks/months.

Target selection is separate from behavior selection: relationship dimensions +
availability + distance + recent-interaction cooldown; `Loyalty` and
`Curiosity` modify tendency. Not a single 好感度.

Decision trace: every important decision emits `ACTION`, `TARGET`,
`FINAL_SCORE`, all `CONTRIBUTIONS`, `ALTERNATIVES`, `TOP_FACTORS` and
`authorityNotes`. Administrative/debug observability only; raw psychological
internals are not exposed to ordinary players by default.

Safety/authority priority (highest first): player/admin hard command, survival
authority, world/rAthena legality, autonomy permissions, high-level behavior
policy, LLM narration.

RUNTIME_REQUIRED =
None. Pure functions over plain structured state; seeded RNG only.

RISKS =
- Action thrashing. Mitigation: inertia + switch threshold; simulation asserts
  bounded switches.
- Unsafe personality override. Mitigation: safety authority filters candidates
  before scoring; tested with a maximally reckless character.
- Unbounded/opaque scoring. Mitigation: every component is emitted in the trace
  and asserted complete for all simulated decisions.
- Dominant attractor actions collapsing diversity. Mitigation: exclusive need
  pressure mapping, cooldowns and bounded relationship pull; diversity is a
  hard acceptance check.

V1_SCOPE =
- Ten actions, personality matrix, need pressure mapping.
- Full decomposed score, inertia, cooldowns, top-N bounded randomness.
- Recent state derivation, separate target selection, complete trace.
- Deterministic seeded RNG with `fork`.

OUT_OF_SCOPE =
- LLM selection or LLM-shaped scores.
- Execution/runtime actions, pathfinding, combat, NPC scripts.
- Production integration and persistence.
- Full social PA, guild, economy overhaul.

IMPLEMENTATION_HOME =
```text
game/autonomous-character/scoring.ts
game/autonomous-character/behavior-selector.ts
game/autonomous-character/target-selection.ts
game/autonomous-character/recent-state.ts
game/autonomous-character/trace.ts
game/autonomous-character/rng.ts
game/autonomous-character/config.ts
```

TEST_STRATEGY =
`tests/autonomous-character/behavior-selection.test.ts`: full decomposition and
additivity; cooldown penalty; trace completeness; anti-thrash retain/switch;
illegal/unavailable never selected; survival authority and dead filtering; hard
command; target selection by multidimensional relationship.
`tests/autonomous-character/reproducibility.test.ts`: identical seed ->
identical decision sequence; different seed -> different.

DEPENDENCIES =
Modules 2–5, plus plain world/relationship input. No runtime dependency.

FEASIBILITY_DECISION = PASS
