# AC3 — Failure Isolation and Scheduler Integration

## Part F — Failure isolation

The adapter has **no synchronous rAthena call** and **no synchronous Life
Director call**. `submit()` is synchronous and pure; all transport is injected
through `PersistentAgentPort` and awaited only in `drain()` / `reconcile()`.

| Failure | Behaviour | Evidence |
| --- | --- | --- |
| Life Director / AC2 process stops | PA task already dispatched keeps running; adapter `stop()` refuses new work and finalizes only *queued* intents. No `cancel_task` is sent for a running task. | `failure-isolation.test.ts` |
| PA unavailable | `dispatch` returns `UNAVAILABLE` (or throws, caught) -> intent `FAILED / PA_UNAVAILABLE`; adapter and queue keep running | `failure-isolation.test.ts` |
| Adapter crashes | nothing in rAthena waits on the adapter; a crashed adapter simply stops proposing intents | architectural (no inbound call edge) |
| transport throws | caught in `dispatchStep`/`reconcile`; never propagates into the caller | `failure-isolation.test.ts` |
| `RATHENA_SYNC_LIFE_DIRECTOR_DEPENDENCY` | **0** — rAthena polls only its own `persistent_agent_command` table | PA `persistent_agent.cpp:4106-4149` |

## Part G — Low-frequency scheduler integration

AC2's `LifeDirectorScheduler` is already asynchronous, staggered,
backpressure-aware and clock-injected. AC3 does not add a poll loop:

```text
LifeDirectorScheduler.dueBatch(nowMs)     (existing AC2 cadence + staggering)
        -> SchedulerIntentBridge.consumeDue(nowMs)   (bounded by maxPerPass)
        -> IntentProducer.produce(characterId)       (zero or one intent)
        -> adapter.submit(intent, context)           (synchronous gate + enqueue)
        -> adapter.drain(nowMs) / reconcile(nowMs)   (separate, bounded)
```

Bound and degradations:

- `BoundedIntentQueue`: hard `capacity`, `highWatermark`/`lowWatermark` tiers
  0/1/2, `maxDispatchPerDrain`, expiration, priority eviction.
- Backpressure: while degraded, intents below `degradedMinPriority` are refused
  with `QUEUE_BACKPRESSURE`; when full, the lowest-priority entry is interrupted
  (not silently dropped).
- Per character there is **one current high-level intent**; a newer one
  supersedes the older.
- No map-server tick is polled: the adapter is driven by the AC2 due batch and
  its own bounded drain/reconcile passes.

Proof: `bounded queue` unit cases + `scheduler-bridge.test.ts`.
