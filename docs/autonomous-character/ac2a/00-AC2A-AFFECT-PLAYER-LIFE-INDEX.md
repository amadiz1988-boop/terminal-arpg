# AC2A — Affect & Player-Life Reducer Index

Implementation of the GOV7 canonical policy
`docs/autonomous-character/PLAYER_LIFE_INFLUENCE_AND_AFFECT.md` on top of the
accepted AC2 Persistent Life State (and AC3 intent adapter).

```text
WORKLINE_ID:                     AC2A-AFFECT-PLAYER-LIFE-REDUCER
AC2_BASE:                        71fe834c0393467bc9dcd9122c431bd56cd032cb
AC3_BASE:                        2a5f8d5628a46025eb966f96a60041666223d3a7
GOV7_POLICY:                     c5c8d513bba72c6a7b4ec156ecc8d2c6a1a23a7f
AFFECT_MODEL_VERSION:            1
AFFECT_DIMENSIONS:               Mood, Stress, Confidence, Frustration, SocialSatisfaction
LLM_USED:                        NO
PRODUCTION_TOUCHED:              NO
LIVE_AUTONOMOUS_CHARACTERS:      NO
```

## Documents

| File | Contents |
| --- | --- |
| `01-AFFECT-MODEL-AND-APPRAISAL.md` | Affect dimensions, appraisal rule, decay, persistence, decision input |
| `02-EVENT-TAXONOMY.md` | IMPLEMENTED / DEFERRED factual event types with exact reasons |
| `03-ACCEPTANCE-AND-RESULTS.md` | Hard acceptance matrix + proof locations |
| `04-BENCHMARK.md` | Reducer/appraisal benchmark (100/500/1000/5000) |
| `05-LIVE-PROOF-STATUS.md` | Isolated live fact proof status and exact blocker |

## Architecture

```text
PLAYER MANUAL ACTION  or  AUTONOMOUS / SERVER_AGENT ACTION
        ↓
rAthena authoritative world event
        ↓
Event Ledger factual event (control source is provenance only)
        ↓
AC2 life-state reducer  ← AC2A appraisal runs inside this SAME reducer
        ↓
Needs · Affect · Relationships · Recent History · Habits
        ↓
Life Director (Affect is ONE bounded factor in the decomposable score)
        ↓
AC3 Intent Adapter
        ↓
Persistent Agent
```

Affect is not a world authority, is not computed in rAthena map ticks, and never
dispatches PA commands. There is exactly one persistent affect vector per
character; PLAYER_CLIENT, SERVER_AGENT and AUTONOMOUS_LIFE all feed it through
the same reducer and the same idempotency checkpoint.