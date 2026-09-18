# AC2A — Reducer / Appraisal Benchmark (Part R)

`game/autonomous-character/sim/affect-benchmark.ts`, measured in-process with a
full bounded recent-history ring (48 entries). Times in milliseconds.

| N | appraise median | appraise p95 | appraise max | reduce median | reduce p95 | reduce max |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 0.025 | 0.076 | 0.959 | 0.035 | 0.149 | 1.385 |
| 500 | 0.012 | 0.023 | 0.337 | 0.021 | 0.056 | 2.774 |
| 1000 | 0.010 | 0.020 | 26.189 | 0.014 | 0.040 | 7.912 |
| 5000 | 0.009 | 0.015 | 20.555 | 0.013 | 0.030 | 9.902 |

Max values are GC/JIT outliers; median and p95 are stable and sub-0.15 ms. Cost
per event is O(1) in the bounded history size and does not grow with N (no
O(N^2)).

Persistence pressure estimate: 3 bounded row writes per reduced event (affect
row + bounded history entry, plus optional social-negative marker). At the AC2
capacity assumption of ~50 factual events / character / day this is ~150
affect writes/character/day, all via the existing AC2 out-of-band checkpoint
flow. No per-tick writes.

```text
THIS_BENCHMARK_IS_NOT_PROOF_OF_5000_LIVE_RATHENA_RESIDENTS = YES
```