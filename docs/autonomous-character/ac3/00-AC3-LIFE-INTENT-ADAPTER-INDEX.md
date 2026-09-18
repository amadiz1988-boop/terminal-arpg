# AC3 — Life Intent Adapter (index)

```text
WORKLINE_ID:              AC3-LIFE-INTENT-ADAPTER
STATUS:                   ISOLATED ADAPTER VALIDATION
TASK_TYPE:                DESIGN + FEASIBILITY GATE + IMPLEMENTATION
PRODUCTION_TOUCHED:       NO
LIVE_AUTONOMOUS_CHARACTERS_CREATED: NO
LLM_USED:                 NO
```

AC3 answers one question:

> When the Life Director decides **WHAT** the character wants to do, can the
> current accepted Persistent Agent safely execute **HOW** to do it?

AC3 is an **adapter, not a second executor**.

```text
Life Director (AC1R/AC2 high-level intent)
  -> High-Level Intent  (versioned contract, no route steps, no raw utility score)
  -> AC3 Adapter        (gate, clamp, safety, identity, plan, report)
  -> Persistent Agent   (accepted command contract; owns execution)
  -> rAthena            (sole world authority)
```

The Life Director never issues map-server internals, never pathfinds, never
touches inventory, quest state or NPC dialogs, and never bypasses Survival /
Supply authority.

## Accepted foundations (read-only provenance)

```text
AC1R decision core:       9fa4f61f7a58035ad876f4c38b1ea13c5ce02965
AC2 persistent life:      71fe834c0393467bc9dcd9122c431bd56cd032cb
GOV5 canonical:           cf8367abef773c8e02955a4cee05efb9658f97ce
Persistent Agent (PA):    ba0e4433b310e6932464700d93bd37175d71077b
PA contract:              conf/persistent_agent_commands.json (contractVersion 1)
GOV4 guardrails apply (docs/autonomous-character/AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md)
```

AC3 branches from AC2 (`71fe834`). No Persistent Agent source is modified. PA is
consumed only through an injected `PersistentAgentPort`.

## Documents

| Doc | Covers |
| --- | --- |
| [01-CAPABILITY-MATRIX.md](01-CAPABILITY-MATRIX.md) | Phase A: every AC1R action -> PASS / DEFER / BLOCKED with evidence |
| [02-INTENT-CONTRACT.md](02-INTENT-CONTRACT.md) | Phase B: versioned contract + lifecycle |
| [03-AUTHORITY-SAFETY-IDEMPOTENCY.md](03-AUTHORITY-SAFETY-IDEMPOTENCY.md) | Parts C / D / E |
| [04-FAILURE-ISOLATION-SCHEDULER.md](04-FAILURE-ISOLATION-SCHEDULER.md) | Parts F / G |
| [05-ISOLATED-EXECUTION-PROOF.md](05-ISOLATED-EXECUTION-PROOF.md) | Part I: real PA execution proof |
| [06-OBSERVABILITY-PERFORMANCE.md](06-OBSERVABILITY-PERFORMANCE.md) | Parts J / K |

## Implementation surface

```text
game/autonomous-character/intent/
  capability-matrix.ts   Phase A gate (data + pure functions)
  contract.ts            Phase B versioned intent contract + validation
  lifecycle.ts           PROPOSED..EXPIRED state machine
  destinations.ts        logical destination -> world data (injected catalog)
  planner.ts             intent -> PA command-contract plan
  port.ts                PersistentAgentPort + real SQL command-queue transport
  queue.ts               bounded queue, watermark backpressure, expiration
  adapter.ts             the adapter
  scheduler-bridge.ts    AC2 scheduler -> intent -> adapter
  ledger-bridge.ts       factual outcome -> AC2 Event Ledger
  observability.ts       Part J projection
game/autonomous-character/sim/intent-benchmark.ts   Part K
tests/autonomous-character/intent/**               60 tests
```

## Scope limits (unchanged by AC3)

Still prohibited and not implemented here: permanent live autonomous
characters, production social residents, production Life Director scheduler,
production DB migration, live autonomous chat, LLM integration.
