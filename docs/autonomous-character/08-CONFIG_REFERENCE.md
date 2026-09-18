# 08 — Configuration Reference (AC1R Review 9)

Every behavioral constant in the Autonomous Character Core lives in
`game/autonomous-character/config.ts` (plus the pure policy constants in
`autonomy.ts`). This table records **units** and **semantic reason** so an
operator can audit calibration without reading implementation code.

Rules:

- No archetype-specific limits. All limits are generic policy.
- One tick = 15 in-game minutes (96 ticks per in-game day), see `TICK_DURATION_MODEL`.
- Score components are behavior-score points unless stated otherwise.

## Identity / permissions

| Constant | Units | Reason |
| --- | --- | --- |
| `PERMISSION_PROFILES` | booleans | Per-kind capability bounds; human gear authority stays false. |
| `ACTION_PERMISSION_REQUIREMENTS` | action → capability list | Permission is eligibility, not a score. |
| `ACTION_TARGET_REQUIREMENTS` | action → target kind | Requires an explicit person target. |

## Personality

| Constant | Units | Reason |
| --- | --- | --- |
| `TRAIT_DEFINITIONS` | 0..100 semantics, drift/day | Descriptive trait meaning; explicitly amoral. |
| `PERSONALITY_ACTION_WEIGHT_MATRIX` | -3..+3 | Trait → action promotion/inhibition. |
| `PERSONALITY_DRIFT_POLICY` | trait points/day | Bounds so one event cannot rewrite personality. |
| `TRAIT_NEUTRAL` / `TRAIT_MIN` / `TRAIT_MAX` | trait points | 50 = neutral baseline. |

## Needs

| Constant | Units | Reason |
| --- | --- | --- |
| `NEED_DEFINITIONS` | 0..100, points/tick | High = stronger unmet need; documented meaning. |
| `NEED_DYNAMICS_TABLE` | need points per tick/event | Deterministic action/event effects. |
| `NEED_MIN` / `NEED_MAX` | need points | Bounds. |

## Relationship

| Constant | Units | Reason |
| --- | --- | --- |
| `RELATIONSHIP_POLICY` | dimension points, refs | Initial values, caps, per-tick rate limits, daily decay, event deltas. |
| `RELATIONSHIP_PULL_WEIGHTS` | dimensionless | Multidimensional pull; no single "好感度". |
| `RELATIONSHIP_STORAGE_POLICY` | counts/ticks | Hot neighbour bound, SharedHistory bound, durable-ledger boundary. |

## Scoring / inertia / randomness

| Constant | Units | Reason |
| --- | --- | --- |
| `SCORE_SCALES` | points per normalised unit | Component weights; audited so no component dominates (Review 2). |
| `SCORE_COMPONENT_DECLARED_MAX_ABS` | points | Declared ceilings checked by the scale audit. |
| `SCORE_COMPONENT_MAX_SHARE` | ratio 0..1 | Dominance guard for positive component ceilings. |
| `GOAL_WEIGHT_MAX` | dimensionless | Caps goal weight so GoalValue is bounded. |
| `ACTION_BASE_RISK` | 0..1 | Intrinsic risk before RiskTolerance modulation. |
| `NEED_ACTION_PRESSURE` | -3..+3 | Need → action pressure matrix. |
| `RECENT_FAILURE_BIAS` / `RECENT_SUCCESS_ACTIONS` | ratio / action list | Short-term psychological bias. |
| `HABIT_DECAY_PER_TICK` | ratio/tick | Habit counts decay toward zero. |
| `INERTIA_POLICY` | points, ticks | Current-action bonus, switch threshold, decay, min tenure. |
| `INERTIA_INTERRUPT_EVENTS` | event names | Events that may override inertia. |
| `RANDOMNESS_POLICY` | counts, points | Top-N, softmax temperature, bounded noise. |

## Cooldowns / social guardrails

| Constant | Units | Reason |
| --- | --- | --- |
| `COOLDOWN_POLICY` | ticks, points | Soft action/target cooldowns and rejection extension. |
| `SOCIAL_GUARDRAIL_POLICY` | counts, ticks | Generic daily/per-target/inter-invite limits (Review 3). |
| `REPETITIVE_FARM_STRIDE` | ticks | Repetition pressure accrues per sustained streak (Review 4). |

## Target selection

| Constant | Units | Reason |
| --- | --- | --- |
| `TARGET_SELECTION_POLICY` | points, counts, ticks | Bounded candidate count (O(K)), proximity/availability/loyalty/curiosity weights, cooldown penalty. |

## Safety / authority

| Constant | Units | Reason |
| --- | --- | --- |
| `SAFETY_POLICY` | hp ratio, action list | Survival authority overrides psychology. |
| `AUTHORITY_PRIORITY` | ordered names | Documented authority order; LLM last. |
| `AUTONOMY_LEVEL_ALLOWED_ACTIONS` / `HUMAN_AUTONOMY_LEVELS` (`autonomy.ts`) | level → actions | Human autonomy is granted by the player (Review 1). |

## Simulation / scheduling / diversity

| Constant | Units | Reason |
| --- | --- | --- |
| `SIMULATION_POLICY` | ticks/days/counts | Pure validation harness parameters. |
| `DECISION_SCHEDULING_POLICY` | ticks | Low-frequency Life Director evaluation + bounded event reevaluation. |
| `TICK_DURATION_MODEL` | minutes/tick | Explicit tick duration model. |
| `DIVERSITY_POLICY` | ratios, ticks | Multi-measure diversity + anti-thrash gates (Review 5/6). |

## Harness-local constants (not production policy)

`game/autonomous-character/sim/world.ts` and `sim/simulation.ts` contain
simulation-only world-response constants (e.g. help-need probability `0.12`,
hp/zeny deltas). These model a validation world and are intentionally not part
of the production decision policy; they are never imported by the decision core.
