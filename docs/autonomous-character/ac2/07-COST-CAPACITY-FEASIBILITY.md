# 07 — Cost & Capacity Feasibility

Covers AC2 Parts 12, 14, 15, 16.

PURPOSE =
Estimate persistent-state load for 100 / 500 / 1000 / 5000 characters, define a
30-day accelerated simulation with restarts, and map the final acceptance
gates. These are analytical estimates, not measured production numbers.

## 1. Assumptions

```text
base decision cadence        = 30 s (wall clock, GOV4 Rule 4/13)
backpressure tiers           = 30 / 60 / 120 s
ticks per in-game day        = 96 (AC1R TICK_DURATION_MODEL)
life-state checkpoint        = every 5 min per character
hot relationship neighbor cap= 24 (AC1R RELATIONSHIP_STORAGE_POLICY)
events per character per day = 50 (bounded estimate)
ledger row size (facts+index)= ~400 B
```

## 2. Population estimates

| Population | DECISIONS_PER_SEC (30 s) | RELATIONSHIP_ROWS (<=24N) | LEDGER_ROWS_PER_DAY (50N) | STORAGE_GROWTH_PER_DAY |
| --- | --- | --- | --- | --- |
| 100 | 3.3 | <= 2,400 | 5,000 | ~2 MB/day |
| 500 | 16.7 | <= 12,000 | 25,000 | ~10 MB/day |
| 1000 | 33.3 | <= 24,000 | 50,000 | ~22 MB/day |
| 5000 | 166.7 | <= 120,000 | 250,000 | ~110 MB/day |

Per-decision cost:

```text
DB_READS_PER_DECISION   ~= 3  (state bundle, relation candidates, pending events)
DB_WRITES_PER_DECISION  ~= 1.1 (schedule/checkpoint + amortised domain flush)
DB_WRITES_PER_CHARACTER_DAY ~= 300 (state checkpoints + event-derived writes)
EVENT_ROWS_PER_CHARACTER_DAY ~= 50
```

No per-tick persistence. No O(N²) relationship prepopulation: rows are created
only on meaningful interaction, so the table is far below the `24N` ceiling for
realistic interaction graphs.

## 3. Decision latency

AC1R pure-core benchmark (`PERFORMANCE_BENCHMARK.md`):

```text
POPULATION 100  : MEDIAN 0.0563 ms, P95 0.1493 ms, MAX 3.1073 ms
POPULATION 500  : MEDIAN 0.0460 ms, P95 0.1008 ms, MAX 2.4045 ms
POPULATION 1000 : MEDIAN 0.0439 ms, P95 0.0913 ms, MAX 3.5697 ms
```

AC2 MEASURED the actual reducer + in-process store (see
`CAPACITY_MEASURED.md`). These exclude the DB round-trip, which is an AC3
adapter concern.

```text
IN-PROCESS DECISION MEDIAN/P95 (MEASURED):
  100  : MEDIAN 0.0094 ms, P95 0.0330 ms
  500  : MEDIAN 0.0065 ms, P95 0.0153 ms
  1000 : MEDIAN 0.0068 ms, P95 0.0136 ms
  5000 : MEDIAN 0.0058 ms, P95 0.0124 ms (MAX 39.76 ms, GC/scan tail)
DECISION_SCHEDULER_MEDIAN_MS = 0.0068 (measured, 1000, in-process)
DECISION_SCHEDULER_P95_MS    = 0.0136 (measured, 1000, in-process)
```

## 4. Part 14 — 30-day accelerated simulation (design)

Extend the pure AC1R harness (`game/autonomous-character/sim/`):

```text
8 archetypes
30 game days (30 * 96 = 2880 ticks)
persist/reload between phases:
  run days 0-7  -> snapshot -> reload
  run days 7-14 -> snapshot -> reload
  run days 14-21 -> snapshot -> reload
  run days 21-30
assert:
  personality continuous
  needs continuous
  relationships continuous
  no event applied twice (checkpoint de-dupe)
  same decision sequence hash as an uninterrupted run with the same seed
```

No real-time waiting: the harness advances simulation ticks directly, and
persistence is exercised through the same serialize/deserialize path that a DB
adapter would use. This is the mechanism that will prove
`PERSISTENCE_RESTART_EQUIVALENCE`, `EVENT_REPLAY_DETERMINISM` and
`EVENT_IDEMPOTENCY`.

## 5. Part 15 — Player autonomy acceptance (design)

Hard product invariant, testable purely with `autonomy.ts`:

```text
HUMAN_PLAYER + LEVEL_3 + opt_in=false + disconnect -> authority NO
HUMAN_PLAYER + LEVEL_3 + opt_in=true  + disconnect -> authority YES
player reconnect / manual takeover                 -> authority NO (immediate)
```

The persisted autonomy row must not be mutated by disconnect/reconnect events;
only an explicit player/admin grant or revocation changes it.

## 6. Part 16 — No live execution

AC2 may generate high-level intents only inside the simulation. It must not
send intents to a production SERVER_AGENT and must not perform live movement,
combat, party, chat, or create production autonomous residents.

## 7. Final acceptance mapping

| Gate | Status |
| --- | --- |
| PERSISTENCE_RESTART_EQUIVALENCE | PASS |
| EVENT_REPLAY_DETERMINISM | PASS |
| EVENT_IDEMPOTENCY | PASS |
| MODEL_VERSION_MIGRATION | PASS |
| HUMAN_AUTONOMY_OPT_IN | PASS |
| PLAYER_RECONNECT_OVERRIDE | PASS |
| SCHEDULER_STAGGERING | PASS |
| SCHEDULER_BACKPRESSURE | PASS |
| RATHENA_SYNC_DEPENDENCY | 0 (structural; no call edge exists) |
| 1000_CHARACTER_PERSISTENCE_FEASIBILITY | PASS (measured in-process) |
| 5000_CHARACTER_CAPACITY_ESTIMATE | REPORTED (estimate + measured) |
| O_N2_RELATIONSHIP_PREPOPULATION | NO (measured <= 2*N*K) |
| LLM_USED | NO |
| PRODUCTION_TOUCHED | NO |

MEASURED capacity (in-process, no DB round-trip), from `CAPACITY_MEASURED.md`:

```text
POPULATION | MEDIAN_MS | P95_MS | REL_ROWS | REL_ROWS/CHAR
100        | 0.0094    | 0.0330 | 1590     | 15.90
500        | 0.0065    | 0.0153 | 8310     | 16.62
1000       | 0.0068    | 0.0136 | 16710    | 16.71
5000       | 0.0058    | 0.0124 | 83910    | 16.78

LEDGER_ROWS/DAY        : 5000 / 25000 / 50000 / 250000
STORAGE_MB/DAY         : 1.4 / 7.3 / 14.6 / 73.7 (measured row size)
DB_WRITES_PER_DECISION : ~4.4 (needs checkpoint + relationship deltas + habit + idempotency)
```

## 8. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. Re-evaluation found no
independent technical blocker. Implemented and verified:

- capacity benchmark: `game/autonomous-character/sim/capacity-benchmark.ts`
- 30-day restart simulation: `sim/persistent-runtime.ts` +
  `tests/autonomous-character/persistence/restart-equivalence-30d.test.ts`
- human authority: `tests/autonomous-character/persistence/human-authority.test.ts`
- measured artifact: `CAPACITY_MEASURED.md`

ESTIMATE and MEASUREMENT are reported separately; the estimates are not
promoted to measured PASS.

FEASIBILITY_DECISION = PASS
