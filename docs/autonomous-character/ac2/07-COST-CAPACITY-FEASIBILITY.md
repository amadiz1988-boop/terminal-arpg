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

AC2 scheduler latency including persistence I/O is **NOT MEASURED** because
implementation is blocked. The AC1R numbers bound the pure decision cost; DB
round-trips dominate and must be measured once unblocked.

```text
DECISION_SCHEDULER_MEDIAN_MS = NOT_MEASURED (governance blocked)
DECISION_SCHEDULER_P95_MS    = NOT_MEASURED (governance blocked)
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
| PERSISTENCE_RESTART_EQUIVALENCE | NOT RUN (blocked) |
| EVENT_REPLAY_DETERMINISM | NOT RUN (blocked) |
| EVENT_IDEMPOTENCY | NOT RUN (blocked) |
| MODEL_VERSION_MIGRATION | NOT RUN (blocked) |
| HUMAN_AUTONOMY_OPT_IN | NOT RUN (blocked) |
| PLAYER_RECONNECT_OVERRIDE | NOT RUN (blocked) |
| SCHEDULER_STAGGERING | NOT RUN (blocked) |
| SCHEDULER_BACKPRESSURE | NOT RUN (blocked) |
| RATHENA_SYNC_DEPENDENCY | 0 (structural; no call edge exists) |
| 1000_CHARACTER_PERSISTENCE_FEASIBILITY | NOT VALIDATED (blocked) |
| 5000_CHARACTER_CAPACITY_ESTIMATE | REPORTED (above) |
| O_N2_RELATIONSHIP_PREPOPULATION | NO (design) |
| LLM_USED | NO |
| PRODUCTION_TOUCHED | NO |

## 8. Blocker

The canonical `AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` (Rules 16, 17, 23, 24)
is not merged, so none of the above may be implemented or measured yet.

FEASIBILITY_DECISION = BLOCKED
