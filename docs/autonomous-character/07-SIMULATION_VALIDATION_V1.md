# 07 — Simulation Validation V1

Phase D + Phase E of the AC1 Autonomous Character Core.

PURPOSE =
Prove that different personalities produce distinguishable, explainable lives
under the SAME RO world conditions using a pure simulation harness. No LLM, no
production runtime, no real clock waits, no production character creation.

CURRENT_REUSE =
Reuses the pure decision core only. Does not reuse or modify any production
runtime. Persistent Agent and Event Ledger are not called.

DATA_REQUIRED =
Eight deterministic V1 archetype fixtures (`game/autonomous-character/fixtures/archetypes.ts`):

| # | Name | Tendency summary |
| --- | --- | --- |
| 1 | 熱心祭司 | high empathy/sociability/loyalty, low independence |
| 2 | 獨行刺客 | high independence/risk, low sociability |
| 3 | 功利騎士 | high ambition/discipline |
| 4 | 冒險商人 | high curiosity/adaptability/initiative |
| 5 | 害羞法師 | low sociability/initiative, high curiosity |
| 6 | 社交型獵人 | highest sociability, cooperative |
| 7 | 佛系服事 | lowest ambition/initiative/risk, high empathy |
| 8 | 野心盜賊 | highest ambition/risk, low discipline/empathy |

Profession labels are descriptive only and never force personality. All eight
run through the SAME policy engine; only inputs differ (traits, needs,
relationships, goals, permissions/history). No character-specific rules.

Simulation parameters: 8 characters, 7 in-game days, 96 ticks/day
(5376 decisions), fixed seed `SIMULATION_POLICY.defaultSeed`.

RUNTIME_REQUIRED =
None. Accelerated in-memory simulation.

RISKS =
- Overfitting archetypes. Mitigation: single shared engine, no per-character
  behavior branches; only fixture inputs differ.
- False diversity from randomness. Mitigation: bounded top-N randomness and
  fixed seed; acceptance compares distributions and switch counts.
- Silent regression. Mitigation: full acceptance evaluation in tests.

V1_SCOPE =
Tracked per character: solo/party/social/quest/explore time, active and
accepted invitations, help events, explored areas, quests, money actions,
social interactions, preferred partners, action switches, relationship
evolution, needs over time and decision traces.

Hard acceptance requirements:

| # | Requirement | Test |
| --- | --- | --- |
| 1 | Reproducibility (same state + seed -> byte-equivalent decision sequence) | `reproducibility.test.ts` |
| 2 | Explainability (every major action has a complete factor trace) | `reproducibility.test.ts`, `behavior-selection.test.ts` |
| 3 | Permission safety (no action outside profile) | `permissions.test.ts`, `report.test.ts` |
| 4 | Safety priority (unsafe preference never overrides safety) | `behavior-selection.test.ts` |
| 5 | Anti-thrash (no pathological flipping) | `anti-thrash.test.ts`, `report.test.ts` |
| 6 | Diversity (archetypes do not collapse) | `diversity.test.ts`, `report.test.ts` |
| 7 | World opportunity response (adapt, do not retry forever) | `report.test.ts` |
| 8 | Relationship effect (history alters future target selection) | `behavior-selection.test.ts`, `report.test.ts` |

Diversity report and results: `docs/autonomous-character/SIMULATION_RESULTS.md`
(generated, not hand-edited).

A passing result must state, for every character: `TOP_ACTIONS`,
`SOLO_PERCENT`, `PARTY_PERCENT`, `SOCIAL_PERCENT`, `QUEST_PERCENT`,
`EXPLORE_PERCENT`, `HELP_COUNT`, `INVITE_COUNT`, `UNIQUE_PARTNERS`,
`MOST_FREQUENT_PARTNER`, `ACTION_SWITCH_COUNT`, plus a summary of which
personality/need factors explain the differences.

OUT_OF_SCOPE =
- Live autonomous production characters.
- 1–2 week real player experiment (PL2-F, NOT AUTHORIZED).
- LLM narration/diary, romance, guild, economy overhaul, admin UI.

IMPLEMENTATION_HOME =
```text
game/autonomous-character/sim/world.ts
game/autonomous-character/sim/simulation.ts
game/autonomous-character/sim/report.ts
game/autonomous-character/sim/run.ts
game/autonomous-character/sim/generate-report.ts (dev artifact writer)
```

TEST_STRATEGY =
`tests/autonomous-character/report.test.ts` runs the full simulation and asserts
the report renders and acceptance is YES.
`tests/autonomous-character/anti-thrash.test.ts` asserts the duration model and
switch bounds. `counterfactual.test.ts`, `social-guardrails.test.ts`,
`diversity.test.ts`, `performance.test.ts`, `relationship-scalability.test.ts`,
`autonomy.test.ts`, `scale-audit.test.ts`, `config-reference.test.ts` and
`trace-explainability.test.ts` cover the AC1R review requirements. See
`AC1R_REVIEW_REPORT.md` for the consolidated findings.

DEPENDENCIES =
Phases A–D and the pure decision core. No runtime, network, DB or LLM.

## FEASIBILITY_DECISION

FEASIBILITY_DECISION = PASS
