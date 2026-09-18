# Performance Benchmark — Pure Life Director

AC1R Review 7. Generated artifact; do not hand-edit.

```text
POPULATIONS              = 100, 500, 1000
TICKS                    = 672 (7 in-game days)
EVAL_INTERVAL_TICKS      = 40
MAX_CANDIDATES_DECISION  = 12
TICK_DURATION            = 15 in-game minutes
```

| POPULATION | EVALUATIONS | CANDIDATES/DECISION | MEDIAN_MS | P95_MS | MAX_MS | MEAN_MS | FULL_ROUND_MS | DECISIONS/DAY | CPU_MS/DAY |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 1676 | 12 | 0.0563 | 0.1493 | 3.1073 | 0.0781 | 7.8136 | 240 | 18.7527 |
| 500 | 8396 | 12 | 0.046 | 0.1008 | 2.4045 | 0.0619 | 30.963 | 1200 | 74.3113 |
| 1000 | 16800 | 12 | 0.0439 | 0.0913 | 3.5697 | 0.0562 | 56.1917 | 2400 | 134.8601 |

## Notes

- Staggered scheduling: each character evaluates every
  40 ticks, never every game tick.
- Target candidates are bounded per decision; the realtime path never scans the population.
- Relationship neighbourhoods are bounded per character, so memory is O(N*K), not O(N^2).
- LLM is never in this path.
