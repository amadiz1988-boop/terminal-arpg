# AC2A — Affect Model and Appraisal

## Affect V1 dimensions

Bounded `0..100`, versioned (`AFFECT_MODEL_VERSION = 1`), deterministic,
serializable and migration-safe. Baseline is policy, not truth.

| Dimension | Initial | Baseline | Max |delta| per event | Decay / tick |
| --- | --- | --- | --- | --- |
| Mood | 50 | 50 | 20 | 0.03 |
| Stress | 20 | 20 | 25 | 0.05 |
| Confidence | 50 | 50 | 20 | 0.02 |
| Frustration | 20 | 20 | 20 | 0.04 |
| SocialSatisfaction | 50 | 50 | 25 | 0.02 |

All values live in `game/autonomous-character/affect/config.ts` (`AFFECT_POLICY`)
and are tunable policy (GOV4 Rule 10). Affect is a separate layer from
personality, needs, relationships and the Event Ledger; it is stored as its own
row in the AC2 `LifeStateStore`, never merged into personality or needs.

## Appraisal rule

```text
EVENT + Personality + Current Needs + Relationship Context + Recent History
        ↓
Appraisal (normalized context signals + bounded magnitude multiplier)
        ↓
Bounded Affect Delta
```

For each dimension:

```text
delta = clamp(base[event][dimension] * multiplier, -cap, +cap)
multiplier = clamp(1 + Σ(amplifier·signal) - Σ(dampener·signal), 0.25, 3.0)
```

There is no `DEATH => Mood -10` rule. A resilient, risk-tolerant character with
no recent deaths gets a much smaller delta than a fragile character with high
SafetyNeed and repeated recent deaths (proven in
`tests/autonomous-character/affect/appraisal-context.test.ts`).

Signals come only from real life-state layers: traits (RiskTolerance,
Adaptability), needs (Safety/Social/Belonging/Progress/Wealth/Novelty), recent
psychological state, a bounded recent-factual window (recent deaths, recent
social-negative), current affect self-state, and the AC2 relationship toward the
event's factual target.

## Bounded recent history (Part K)

Appraisal never scans the Event Ledger. A bounded ring
(`MAX_AFFECT_HISTORY_ENTRIES = 48`, `historyWindowTicks = 3 in-game days`) stores
only `{eventType, tick}`. Deaths use a 7-day window and are normalized `deaths/4`.

## Decay / recovery (Part I)

`applyAffectElapsed(affect, elapsedTicks, policy)` is a pure, bounded move toward
baseline with a 7-day catch-up clamp. It mirrors AC2 need checkpointing: the
out-of-band runtime calls `evaluateAffect` once per tick, so there are no
per-tick DB writes and restart replay is identical.

## Persistence (Part J)

- `AffectRecord` lives in the same AC2 `LifeStateStore` and the same
  `LifeStateSnapshot`; no second persistence subsystem.
- `AFFECT_SCHEMA_VERSION` / `AFFECT_MODEL_VERSION_V1` and `LifeModelVersions.affectModelVersion`.
- Forward-only, idempotent `migrateAffectRecord` / `migrateStoreAffect`; unknown
  future versions are rejected instead of silently coerced.
- Compaction keeps the history ring bounded; relationship shared-history
  compaction is unchanged.

## Idempotency and the single reducer (Parts E/F)

Appraisal is invoked inside `reduceLedgerEvent`, before that event's
need/recent/relationship/habit deltas, and shares the AC2
`EventApplicationCheckpoint`. The same `event_id` twice applies affect at most
once. `reduceAffectEvent` is the internal appraisal step; there is no second
reducer and no controller-specific affect state.

## Life Director input (Part M)

`AffectModulation` is a new bounded contribution in the existing decomposable
`ScoreContribution` and `DecisionTrace`. Weights live in
`AFFECT_DECISION_WEIGHTS`; there is no `Stress > X => RETURN_TOWN` gate. Affect
only re-weights legal candidates; permissions, safety authority and hard player
commands are untouched.

## Observability (Part O)

`affectReasonCodes` / `playerFacingAffectReasons` emit only semantic codes
(`RECENT_FAILURE`, `HIGH_STRESS`, `LOW_SOCIAL_SATISFACTION`, `SOCIAL_NEED`, …).
`adminAffectView` is the only projection that exposes raw values. The
`DecisionTrace` carries `affectReasonCodes`, never raw scores, on player
surfaces.

## LLM boundary (Part P)

Affect/appraisal is deterministic TypeScript. No LLM call exists anywhere in
this workline (`LLM_USED = NO`, `LLM_REQUIRED_FOR_AFFECT = NO`).