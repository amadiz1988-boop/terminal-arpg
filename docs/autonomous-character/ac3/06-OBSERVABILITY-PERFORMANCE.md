# AC3 — Observability and Performance

## Part J — Player observability

AC3 emits structured, factual observability data (no UI, no narrative). Each
intent has an `IntentObservation`:

| Field | Source |
| --- | --- |
| `characterId`, `intentId`, `intentType`, `intentVersion` | contract |
| `lifecycle` | lifecycle state machine |
| `executionState` | `QUEUED` / `DISPATCHED` / `COMPLETED` / `FAILED` / `INTERRUPTED` / `EXPIRED` |
| `reasonCode` | adapter reason code (never an LLM string) |
| `decisionTraceRef` | AC1R DecisionTrace reference |
| `eventLedgerRef` | factual Event Ledger event id for the terminal outcome |
| `logicalDestination`, `generation`, `priority` | contract |
| `updatedAt`, `sequence` | deterministic ordering |

`formatIntentObservation()` / `pairObservationWithWorld()` produce an operator
line, e.g. `intent=... type=SOLO_FARM state=COMPLETED exec=COMPLETED
reason=PA_COMMAND_COMPLETED trace=trace:... ledger=...`. No narrative is
generated.

## Part K — Performance

Adapter overhead is measured separately from Life Director decisions and from
rAthena execution, using a no-I/O port
(`game/autonomous-character/sim/intent-benchmark.ts`).

Measured (Node v24, `vitest run`, 5000 samples, no-I/O port):

```text
INTENT_ADAPTER_MEDIAN_MS   = 0.0048   (submit)
INTENT_ADAPTER_P95_MS      = 0.0108   (submit)
INTENT_ADAPTER_MAX_MS      = 1.5019   (submit, first-sample JIT outlier)
DRAIN_MEDIAN_MS            = 0.0018   DRAIN_P95_MS = 0.0048
RECONCILE_MEDIAN_MS        = 0.0016   RECONCILE_P95_MS = 0.0039
```

Adapter cost is microseconds per intent: it is not the bottleneck and it cannot
consume a 1000 ms map-server tick.

### Execution-load estimate (queue simulation)

`estimateExecutionLoad()` is an **analytical** model — execution load is not
decision load, and this is **not** an rAthena capacity claim.

Default model: 30 s cadence, farm 120 s, navigation 45 s, town 30 s,
shares 0.6 / 0.25 / 0.15, 10% idle, 64 dispatches / 5 s pass.

```text
QUEUE_100           = active 90.0, combat 54.0, nav 22.5, town 13.5, queued 0,    tier 0, not saturated
QUEUE_500           = active 450.0, combat 270.0, nav 112.5, town 67.5, queued 99, tier 0, saturated
QUEUE_1000          = active 900.0, combat 540.0, nav 225.0, town 135.0, queued 774, tier 1, saturated
QUEUE_5000_ESTIMATE = active 4500.0, combat 2700.0, nav 1125.0, town 675.0, queued 4096, tier 2, saturated
```

Interpretation: the adapter itself is cheap; the binding constraint is the
bounded dispatch capacity (64 per 5 s pass = 12.8/s) versus intent arrival
(`population * activeShare / cadence`). At 1000+ characters the queue degrades to
tier 1/2 and must be tuned (larger batch, longer cadence, or per-shard
schedulers) before any live rollout. This is exactly the GOV4 Rule 16/17 gate;
no rAthena 1000-resident capacity is claimed from these numbers.
