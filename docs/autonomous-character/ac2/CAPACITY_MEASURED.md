# AC2 Persistence Capacity — Measured vs Estimated

Generated artifact; do not hand-edit.

```text
POPULATIONS              = 100, 500, 1000, 5000
BASE_CADENCE_SECONDS     = 30
EVAL_INTERVAL_TICKS      = 40
SUBSTRATE                = in-process LifeStateStore + LifeEventLedger
```

## CAPACITY (ESTIMATED)
POPULATION | DECISIONS/S | LEDGER_ROWS/DAY | STORAGE_MB/DAY
100 | 3.3 | 5000 | 1.9
500 | 16.7 | 25000 | 9.5
1000 | 33.3 | 50000 | 19.1
5000 | 166.7 | 250000 | 95.4

## CAPACITY (MEASURED)
POPULATION | MEDIAN_MS | P95_MS | MAX_MS | REL_ROWS | REL_ROWS/CHAR | LEDGER_ROWS/DAY | STORAGE_MB/DAY | WRITES/DECISION
100 | 0.0094 | 0.0330 | 1.3868 | 1590 | 15.90 | 5000 | 1.4 | 4.38
500 | 0.0065 | 0.0153 | 1.8711 | 8310 | 16.62 | 25000 | 7.3 | 4.40
1000 | 0.0068 | 0.0136 | 6.5283 | 16710 | 16.71 | 50000 | 14.6 | 4.40
5000 | 0.0058 | 0.0124 | 39.7626 | 83910 | 16.78 | 250000 | 73.7 | 4.40

## Per-character daily load (modelled from measured row size)

| POPULATION | DB_READS/DECISION | DB_WRITES/DECISION | EVENTS/CHAR/DAY | LEDGER_ROWS/DAY | STORAGE_MB/DAY |
| --- | --- | --- | --- | --- | --- |
| 100 | 3 | 4.38 | 50 | 5000 | 1.43 |
| 500 | 3 | 4.40 | 50 | 25000 | 7.25 |
| 1000 | 3 | 4.40 | 50 | 50000 | 14.56 |
| 5000 | 3 | 4.40 | 50 | 250000 | 73.75 |

## Notes

- MEASURED values come from the actual AC2 reducer + store, not intuition.
- ESTIMATED values are the pre-implementation feasibility numbers and are
  reported separately; they are NOT promoted to measured PASS.
- No per-tick persistence: needs are checkpointed and elapsed-derived.
- Relationship rows are bounded by the 24-neighbour hot cap (O(N*K), not O(N^2)).
- No database round-trip is included; that is an AC3 adapter concern.
- LLM is never in this path.
