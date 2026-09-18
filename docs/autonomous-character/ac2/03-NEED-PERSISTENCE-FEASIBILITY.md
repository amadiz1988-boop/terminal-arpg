# 03 — Need Persistence Feasibility

Covers AC2 Part 4.

PURPOSE =
Persist Safety, Social, Progress, Wealth, Novelty, Belonging with last
evaluation time, deterministic elapsed-time update, and restart recovery,
without per-second database writes.

## 1. Existing asset

```text
needs.ts       : createNeeds, tickPassiveNeeds, applyActionToNeeds, applyNeedEvent
config.ts      : NEED_DEFINITIONS[name].maxDeltaPerTick, NEED_DYNAMICS_TABLE
TICK_DURATION_MODEL : 96 ticks/day, 15 in-game minutes/tick
```

All need rules are pure and bounded by `maxDeltaPerTick`, which makes
elapsed-time derivation deterministic.

## 2. Preferred model — checkpoint + derive

```text
needs_state(
  character_id PK,
  safety, social, progress, wealth, novelty, belonging,   -- 0..100
  need_model_version,
  last_evaluated_at,        -- authoritative wall clock
  last_evaluated_tick,      -- in-game tick (simulation parity)
  updated_at
)
```

No row is written per second. Writes occur only when a decision/checkpoint
actually needs the derived value:

```text
on reevaluation:
  elapsed = now - last_evaluated_at
  derived = applyElapsedPassive(needs, elapsed, need_model_version)
  then apply factual event deltas for events not yet applied
  persist once
```

## 3. Deterministic elapsed update

Given stored `last_evaluated_tick` and a current authoritative tick:

```text
elapsedTicks = currentTick - last_evaluated_tick
delta[i] = clamp(passiveRate[i] * elapsedTicks,
                 -maxDeltaPerTick[i],
                 +maxDeltaPerTick[i])
next[i]  = clamp(needs[i] + delta[i], 0, 100)
```

To keep restart equivalence byte-identical, the reducer must define a bounded
catch-up policy for long offline gaps (e.g. cap `elapsedTicks` at
`NEED_CATCHUP_MAX_TICKS`). The same cap must be applied at every restart, so
the result depends only on stored state + authoritative time, never on when the
process happened to wake.

## 4. Why not per-tick writes

```text
1000 characters at 1 Hz   -> 1000 writes/sec (rejected)
1000 characters at 30 s   -> ~33 writes/sec if written every decision (borderline)
1000 characters at 5 min  -> ~3.3 writes/sec (target)
```

Thus the design writes on decision/checkpoint cadence (see
`06-SCHEDULER-FEASIBILITY.md`), and derives intermediate values instead of
storing them. This directly satisfies "avoid write amplification".

## 5. Restart recovery

After a restart the pipeline is:

```text
load needs_state
load last_applied_sequence / applied event ids
derive elapsed since last_evaluated_at
apply any not-yet-applied factual events in ledger order
persist once
```

`PERSISTENCE_RESTART_EQUIVALENCE` is provable in the pure harness (Part 14):
an uninterrupted run and a run with restarts at day 7/14/21 must produce the
same need vectors given the same seed and event history.

## 6. Risks / DEFER points

- Need float/rounding policy must be fixed (recommend integer 0..100 with a
  single documented rounding rule) or restart equivalence can fail on
  floating-point drift.
- `last_evaluated_at` wall-clock vs in-game tick: AC2 must store both and treat
  in-game tick as authoritative for parity with AC1R simulation.
- Clock skew across restart must be bounded by the catch-up cap.

## 7. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. No independent technical blocker
was found. Implemented and verified:

- checkpoint + bounded elapsed derivation: `persistence/needs-checkpoint.ts`
- determinism/idempotency/restart tests: `tests/autonomous-character/persistence/personality-needs.test.ts`
- measured in-process decision median: see `CAPACITY_MEASURED.md`

FEASIBILITY_DECISION = PASS
