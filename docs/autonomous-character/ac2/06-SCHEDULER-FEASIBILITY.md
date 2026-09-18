# 06 — Life Director Scheduler Feasibility

Covers AC2 Parts 10 and 11.

PURPOSE =
Design a Life Director scheduler that runs OUTSIDE the rAthena high-frequency
world tick, is asynchronous, low-frequency, staggered, backpressure-aware, and
degrades safely.

## 1. Boundary

```text
rAthena map-server tick  ->  never calls Life Director
Life Director scheduler  ->  reads persisted state, writes high-level intent
                             to an out-of-band intent store
SERVER_AGENT             ->  unchanged; AC2 does not send production intents
```

Normal evaluation cadence is tens of seconds / minutes (wall clock), not game
ticks. AC2 defines `next_decision_at` in real time; AC1R's tick-based
`DECISION_SCHEDULING_POLICY` remains the simulation-time analogue.

## 2. Required properties

| Property | Design |
| --- | --- |
| asynchronous | scheduler owns its own loop/worker; no rAthena call blocks it |
| low-frequency | default interval in the tens-of-seconds to minutes range |
| staggered | per-character `next_decision_at` jittered at enrollment |
| backpressure-aware | if the pending queue exceeds a watermark, cadence slows |
| pause/resume | global `pause` flag; resume continues from persisted `next_decision_at` |
| per-character `next_decision_at` | persisted column; surviving restart |
| event-triggered reevaluation | important ledger event enqueues a bounded reevaluation |
| graceful degradation | 30s -> 60s -> 120s under load |

## 3. Scheduling model

```text
decision_schedule(
  character_id PK,
  next_decision_at,
  cadence_seconds,
  backpressure_tier,      -- 0 normal, 1 slowed, 2 degraded
  paused BOOL,
  last_decision_at
)
```

Staggering: at enrollment, `next_decision_at = now + hash(character_id) % cadence`.
This spreads load and avoids synchronized spikes (GOV4 Rule 13). For 1000
characters at a 30 s cadence, the average rate is ~33 decisions/sec, but it is
distributed rather than bursty.

Event-triggered path: a qualifying ledger event (DEATH, PARTY_JOINED,
PLAYER_REJECTED_INVITE, ...) sets `next_decision_at = min(existing, now)` at
most once per event, bounded by `maxReevaluationPerEvent` (AC1R config).

## 4. Backpressure and graceful degradation

```text
tier 0: cadence 30 s
tier 1: cadence 60 s
tier 2: cadence 120 s, low-priority characters deferred

Enter a higher tier when queue backlog > high watermark.
Leave when backlog < low watermark for a sustained interval.
```

Combat, survival and rAthena world progression are never delayed by a life
decision; if the scheduler is saturated it slows itself, it does not push back
on rAthena.

## 5. Pause / resume

- Global pause stops new evaluations; in-flight work finishes or is abandoned
  safely.
- On resume, each character's `next_decision_at` is reloaded from persistence;
  no burst of catch-up decisions is issued (bounded catch-up, like needs).

## 6. Failure isolation (Part 11)

```text
Stop scheduler  -> rAthena OK, SERVER_AGENT OK, current PA task OK, no world stall
Start scheduler -> resumes from persisted state + next_decision_at
```

Test shape: run the pure harness, stop the scheduler component, assert no
component depends on it synchronously; restart and assert evaluation resumes
from the same persisted state. `RATHENA_SYNC_DEPENDENCY = 0` is structural:
there is no synchronous call edge in either direction.

## 7. Risks / DEFER points

- The scheduler must not be implemented inside the map-server; host choice
  (separate Node/PowerShell worker vs future service) is an AC3/adapter
  decision. AC2 only needs the contract and the persisted fields.
- Median/p95 decision latency must be measured in the pure harness for
  100/500/1000; see `07-COST-CAPACITY-FEASIBILITY.md`.
- Clock source must be monotonic for backlog decisions and authoritative for
  stored timestamps; the two must not be confused.

## 8. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. No independent technical blocker
was found. The host-process choice remains an AC3 adapter concern; the AC2
contract, staggering, backpressure and failure isolation are implemented:

- scheduler: `persistence/scheduler.ts`
- staggering/backpressure/pause-resume/event-trigger:
  `tests/autonomous-character/persistence/scheduler.test.ts`
- failure isolation: `tests/autonomous-character/persistence/failure-isolation.test.ts`

FEASIBILITY_DECISION = PASS
