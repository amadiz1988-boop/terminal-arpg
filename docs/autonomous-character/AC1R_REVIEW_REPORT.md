# AC1R — Autonomous Core Review Report

```text
WORKLINE_ID = AC1R-AUTONOMOUS-CORE-REVIEW
SCOPE       = architecture / product policy / calibration / performance / clean commit
LLM_USED    = NO
PRODUCTION_TOUCHED = NO
LIVE_AUTONOMOUS_CHARACTERS_CREATED = NO
```

## Architecture decision

The accepted architecture is preserved and made explicit:

```text
Life Director        = low-frequency high-level intent selection
Social Director      = later target / social-context selection
Persistent Agent     = execution
rAthena              = world authority
Event Ledger         = factual history
LLM                  = later asynchronous interpretation / dialogue / diary
```

LLM is **never** in the synchronous behavior-selection path. `AUTHORITY_PRIORITY`
places `LLM_NARRATION` last; the decision core performs no I/O. Evidence:
`game/autonomous-character/index.ts`, `scoring.ts`, `behavior-selector.ts`.

## Review 1 — human autonomy authority

Finding: the LEVEL 0–3 model was **missing**; autonomy was implicit.

Fix (pure domain only): added `game/autonomous-character/autonomy.ts`:

- LEVEL 0 MANUAL — no Life Director authority.
- LEVEL 1 SAFETY_ASSIST — survival actions only.
- LEVEL 2 FARM_AUTONOMY — farm/economy only, no social/life direction.
- LEVEL 3 OFFLINE_LIFE_AUTONOMY — full authority, explicit opt-in only.

Rules enforced:

- player manual control always overrides (player-connected => no authority);
- disconnection alone never grants authority;
- LEVEL 3 without opt-in is downgraded, never silently granted;
- `HUMAN_PLAYER` may use `SERVER_AGENT` execution without becoming
  `AUTONOMOUS_CHARACTER`;
- `AUTONOMOUS_CHARACTER` keeps intrinsic persistent authority;
- `TEST_CHARACTER` remains separate.

Evidence: `autonomy.ts`, `tests/autonomous-character/autonomy.test.ts`.

## Review 2 — score scale audit

`MAX_THEORETICAL_CONTRIBUTION_BY_COMPONENT` is now derived from policy
(`scoring.maxTheoreticalContributionByComponent`):

| Component | Ceiling |
| --- | --- |
| PersonalityFit | 54 |
| NeedPressure | 54 |
| RelationshipPull | 4.8 |
| GoalValue | 24 (capped by `GOAL_WEIGHT_MAX`) |
| WorldOpportunity | 12 |
| Habit | < 2 |
| CurrentActionInertia | 8 |
| RiskCost | ≤ 4.8 |
| CooldownPenalty | 40 |
| RecentFailurePenalty | 10 |
| Randomness | ±2.5 |

Finding: `GoalValue` was **unbounded** (a fixture weight of 9999 would dominate)
and `GoalValue`/`WorldOpportunity` were ~10× smaller than NeedPressure, so goals
could not steer behavior. Fix: `GOAL_WEIGHT_MAX = 2`, `SCORE_SCALES.goalValue`
5→12, `worldOpportunity` 6→12, `needPressure` 4→3. Dominance guard
`SCORE_COMPONENT_MAX_SHARE = 0.5` passes. Evidence:
`tests/autonomous-character/scale-audit.test.ts`.

## Review 3 — social spam

Finding: `INVITE_COUNT ≈ 400–470 / 7 days` was real and not product-plausible.
Root cause: cooldown was a soft penalty only and one action tick was counted as
one invitation.

Fix:

- invitations are now discrete initiations with generic guardrails
  (`SOCIAL_GUARDRAIL_POLICY`): `maxInitiationsPerDay = 6`,
  `maxInitiationsPerTargetPerDay = 2`, `minTicksBetweenInitiations = 6`,
  per-target cooldown, rejection cooldown;
- `repeatInviteWithinCooldownAllowed = false`; repeated selection of the *activity*
  is allowed but no new invite is sent;
- no archetype-specific limit anywhere.

Guardrail metrics (7 days): `MAX_INITIATIONS_PER_DAY = 6`,
`REPEAT_INVITE_WITHIN_COOLDOWN = 0`, `INVITES_PER_DAY ≤ 5.43`. Evidence:
`tests/autonomous-character/social-guardrails.test.ts`.

## Review 4 — action distribution collapse

Finding: `SOLO_FARM ≈ 0` was partly **scale bias**: `REPETITIVE_FARM` fired
every farm tick and saturated Novelty immediately, and GoalValue/WorldOpportunity
could not compete.

Fixes: `REPETITIVE_FARM_STRIDE = 8` (repetition pressure per sustained streak),
score rebalance (Review 2). Counterfactual tests prove:

- SOLO_FARM is competitive/dominant for high Independence+Discipline;
- EXPLORE becomes dominant under high Novelty+Curiosity;
- RETURN_TOWN wins under a legitimate Safety condition;
- IDLE_PERSONAL_TIME is reachable;
- EARN_MONEY responds to WealthNeed;
- SocialNeed high→low shifts the sampled action distribution down substantially.

Evidence: `tests/autonomous-character/counterfactual.test.ts`.

## Review 5 — diversity metric

Finding: `maxPairwiseSimilarity = 0.9784` vs threshold 0.98 was a
near-threshold PASS that ignored targets and time.

Fix: multi-measure V1 report (`sim/report.ts`, `DIVERSITY_POLICY`):

| Measure | Value |
| --- | --- |
| ACTION_DISTRIBUTION_DISTANCE (mean pairwise TV, min pairwise 0.1875) | 0.7113 |
| TARGET_SELECTION_DIVERSITY | 0.3806 |
| TEMPORAL_PATTERN_DIVERSITY | 0.7136 |
| RELATIONSHIP_NETWORK_DIVERSITY | 0.6018 |
| MAX_PAIRWISE_SIMILARITY (retained, no longer the sole gate) | 0.9491 |
| DISTINCT_TOP_ACTIONS | 5 |

`diversityPass` is a conjunction of all measures. Evidence:
`tests/autonomous-character/diversity.test.ts`.

## Review 6 — anti-thrash

Tick model: `TICK_DURATION_MODEL = 1 tick = 15 in-game minutes` (96 ticks/day).

Fixes: minimum action tenure 8 ticks (2 in-game hours), tenure keyed to the
ACTION not the target, softer thrash under interrupts.

Result: max switches **92 / 672** (below the 96 cap, but now mediated by real
duration, not just the cap). Median action duration ≥ 8 ticks for every
archetype (≥ 2 in-game hours). Evidence:
`tests/autonomous-character/anti-thrash.test.ts`,
`docs/autonomous-character/SIMULATION_RESULTS.md`.

## Review 7 — performance / scalability

Bounded target candidates (`TARGET_SELECTION_POLICY.maxCandidatesPerDecision = 12`),
staggered scheduling (`DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks = 40`).

| Population | Median | P95 | Max | CPU ms / in-game day |
| --- | --- | --- | --- | --- |
| 100 | 0.0563 ms | 0.1493 ms | 3.1073 ms | 18.75 |
| 500 | 0.0460 ms | 0.1008 ms | 2.4045 ms | 74.31 |
| 1000 | 0.0439 ms | 0.0913 ms | 3.5697 ms | 134.86 |

Per-decision latency is flat across populations ⇒ bounded path, no O(N²).
Evidence: `sim/benchmark.ts`, `tests/autonomous-character/performance.test.ts`,
`docs/autonomous-character/PERFORMANCE_BENCHMARK.md`.

## Review 8 — relationship scalability

Finding: relationship state was implicitly N² in the harness and SharedHistory
needed an explicit model.

Fix: `relationship-store.ts` (`BoundedRelationshipStore`) + 
`RELATIONSHIP_STORAGE_POLICY`:

- HOT STATE = compressed dimensions + SharedHistory refs ≤ 24;
- RECENT WINDOW = interaction-suppression ticks;
- DURABLE REFS = Event Ledger `factsRef`/`eventId` only (no transcript);
- COMPACTION = drop oldest refs beyond the bounded window;
- bounded neighbours per character (`maxTrackedNeighborsPerCharacter = 24`);
- no LLM summarisation implemented.

Evidence: `tests/autonomous-character/relationship-scalability.test.ts`.

## Review 9 — config quality

All behavioral constants are named and documented in
`config.ts` / `autonomy.ts`. Hardcoded values previously in
`target-selection.ts` (`18`, `30`, `20`, `12`, `8`, `10`, `25`, `-40`, `30`,
`-60`, `1.2`, `60`) and the failure-bias table in `scoring.ts` were moved to
policy. `TICK_DURATION_MODEL` replaces hardcoded `96`. Reference table:
`docs/autonomous-character/08-CONFIG_REFERENCE.md`. Evidence:
`tests/autonomous-character/config-reference.test.ts`.

## Review 10 — explainability

`DecisionTrace` now carries real, factor-derived answers:
`whyThisAction`, `whyNotAlternatives` (score + gap + top factor),
`whyThisTarget` (target contributions), `sinceLastDecision`
(previous action, switch, score delta, notes). No post-hoc prose.
`assertTraceComplete` enforces them. Evidence:
`tests/autonomous-character/trace-explainability.test.ts`.

## Review 11 — clean source control

Canonical worktree/branch created from the clean tip `6c5667a`; only the
AC1/AC1R files are committed. See final report fields below.

## Review 12 — no production integration

AC1R is pure domain. No live residents, no DB migration, no SERVER_AGENT
adapter, no rAthena tick integration, no LLM, no diary, no social PA, no gear
optimization. The decision core imports no production module except the
existing deterministic RNG `game/ro/core/random.ts`.

## Final acceptance

```text
HUMAN_AUTONOMY_LEVEL_MODEL = PASS
PLAYER_AUTHORITY_OVERRIDE  = PASS
SCORE_SCALE_AUDIT          = PASS
SOCIAL_SPAM_GUARDRAILS     = PASS
COUNTERFACTUAL_BEHAVIOR_TESTS = PASS
DIVERSITY_REVIEW           = PASS
ANTI_THRASH_REVIEW         = PASS
O_N2_REALTIME_PATH         = NO
RELATIONSHIP_STORAGE_MODEL = PASS
CONFIG_REFERENCE           = PASS
TRACE_REVIEW               = PASS
LLM_USED                   = NO
PRODUCTION_TOUCHED         = NO
LIVE_AUTONOMOUS_CHARACTERS_CREATED = NO
```
