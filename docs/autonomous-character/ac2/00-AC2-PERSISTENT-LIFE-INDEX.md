# 00 — AC2 Persistent Life State Index

Canonical index for the AC2 Persistent Life State workline.

```text
WORKLINE_ID:                AC2-PERSISTENT-LIFE-STATE
CANONICAL_ROOT:             docs/autonomous-character/ac2/
AC1R_SOURCE:                .tmp-ac1-autonomous-character-core-v1
AC1R_BRANCH:                feature/ac1-autonomous-character-core-v1
AC1R_COMMIT:                9fa4f61f7a58035ad876f4c38b1ea13c5ce02965
TASK_TYPE:                  PERSISTENCE / DOMAIN FOUNDATION (AC2)
RUNTIME_CODE_CHANGED:       NO
PRODUCTION_RUNTIME_TOUCHED: NO
LLM_USED:                   NO
LIVE_AUTONOMOUS_CHARACTERS: NOT CREATED
```

This index is a pointer plus status record. Per-module feasibility documents own
their definitions; this file must not duplicate them.

## 0. GOVERNANCE PREREQUISITE — BLOCKED

The AC2 mandate states:

> If `docs/autonomous-character/AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` has not
> yet been canonically committed: STOP implementation after feasibility analysis
> and report `AC2_GOVERNANCE_PREREQUISITE_GAP`.

Verification result (evidence, 2026-09-18):

```text
AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md committed at:
  governance/gov4-autonomous-architecture-guardrails  @ b2628dd

In main:                        NO
In origin/main:                 NO
In terminal-arpg (SHARED_GOVERNANCE_ROOT): NO
In AC1R canonical source (9fa4f61):        NO
GOV3 TEST_EXECUTION_POLICY in canonical lineage: NO
```

The guardrails document is therefore **committed but not canonically merged**
into the accepted governance lineage. AC2 implementation is not authorized.

## 1. Module status

| Document | Module | FEASIBILITY_DECISION |
| --- | --- | --- |
| `01-PERSISTENT-STATE-FEASIBILITY.md` | Durable identity, autonomy, personality, need, relationship persistence, reducer, idempotency, model versions, failure isolation, compaction | BLOCKED |
| `02-EVENT-LEDGER-INTEGRATION-FEASIBILITY.md` | Reuse of the existing project Event Ledger | BLOCKED |
| `03-NEED-PERSISTENCE-FEASIBILITY.md` | Checkpoint + elapsed-time need derivation | BLOCKED |
| `04-RELATIONSHIP-PERSISTENCE-FEASIBILITY.md` | Hot relationship dims + bounded ledger refs | BLOCKED |
| `05-MODEL-VERSIONING-MIGRATION-FEASIBILITY.md` | Versioned models + V1→V2 migration proof | BLOCKED |
| `06-SCHEDULER-FEASIBILITY.md` | Out-of-band Life Director scheduler | BLOCKED |
| `07-COST-CAPACITY-FEASIBILITY.md` | 100/500/1000/5000 estimates, 30-day simulation | BLOCKED |

All modules are BLOCKED by the same unique root cause (`AC2_GOVERNANCE_PREREQUISITE_GAP`),
not by independent technical defects. Technical assessment is recorded in each
document so that unblocking is purely a governance action.

## 2. Scope boundaries (bindings carried from AC1R and GOV4)

```text
rAthena                       = WORLD AUTHORITY
Life Director                 = HIGH-LEVEL INTENT (pure domain)
SERVER_AGENT / Persistent Agent = CONTROLLER / EXECUTION
Event Ledger                  = FACTUAL HISTORY (facts only)
LLM                           = NOT PRESENT IN AC2 AT ALL
```

AC2 must NOT:

- integrate Life Director into rAthena map-server ticks;
- create live production autonomous characters;
- add LLM;
- send any intent to a production SERVER_AGENT;
- store generated emotional interpretation as factual history.

## 3. Existing assets AC2 must reuse (not rebuild)

```text
decision core          game/autonomous-character/*        (AC1R, pure TS)
autonomy levels        game/autonomous-character/autonomy.ts
relationship store     game/autonomous-character/relationship-store.ts
recent state           game/autonomous-character/recent-state.ts
Event Ledger tables    persistent_life_session, persistent_life_event
Event Ledger API       src/map/persistent_agent_state.{hpp,cpp}
deterministic RNG      game/ro/core/random.ts
test harness           vitest; tests/autonomous-character/
```

AC2's own persistence must be modeled on the incumbent ledger pattern
(`ON DUPLICATE KEY` idempotency, per-session monotonic `sequence`, `facts`
payload, `schema_version` field to be added). It must not invent a parallel
factual-history subsystem.

## 4. Wall-clock vs simulation-tick finding

AC1R scheduling is expressed in simulation ticks
(`DECISION_SCHEDULING_POLICY.lifeDirectorEvaluationIntervalTicks = 40`,
`TICK_DURATION_MODEL` = 96 ticks/day, 15 in-game minutes/tick). GOV4 Rule 4
requires *real* cadence of tens of seconds / minutes. AC2 must therefore define
a real-time `next_decision_at` independent of the in-game tick, and must not
tie evaluation to rAthena ticks. This is recorded as a design requirement in
`06-SCHEDULER-FEASIBILITY.md`; it is not itself a blocker.

## 5. References

Feasibility concepts borrowed (event sourcing, snapshot+delta, idempotency
keys, backpressure, bounded hot state) are recorded in
`docs/autonomous-character/REFERENCES.md` under "AC2 feasibility (REVIEWED, NOT
USED)". No external code is adopted. No unattributed logic is introduced.

FEASIBILITY_DECISION = BLOCKED
