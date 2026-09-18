# AC2A — Acceptance Matrix and Results

Command: `npx vitest run` in the AC2A worktree.

```text
Test Files  53 passed | 1 pre-existing governance-doc failure (unrelated, also fails on AC3 base)
Tests       346 passed | 1 pre-existing failure
Lint        npx oxlint game tests -> clean
```

| Acceptance field | Result | Proof |
| --- | --- | --- |
| PLAYER_MANUAL_EVENT_UPDATES_LIFE_STATE | YES | `affect/player-life-influence.test.ts` |
| AUTONOMOUS_EVENT_UPDATES_LIFE_STATE | YES | same, SERVER_AGENT/AUTONOMOUS_LIFE |
| CONTROL_HANDOFF_PRESERVES_LIFE_STATE | YES | same |
| PLAYER_RECONNECT_PRESERVES_AFFECT | YES | same (serialize/restore) |
| PLAYER_MANUAL_AUTHORITY_BLOCKED_BY_EMOTION | NO | same (hard command wins at max stress) |
| SAME_EVENT_DIFFERENT_PERSONALITY_CAN_PRODUCE_DIFFERENT_AFFECT | YES | `appraisal-context.test.ts` |
| EVENT_LEDGER_CONTAINS_GENERATED_EMOTION_AS_FACT | NO | `persistence/ledger.ts` allowlist + `ledger-reducer-idempotency.test.ts` |
| LLM_REQUIRED_FOR_AFFECT | NO | no LLM import in `game/autonomous-character/affect` |
| AFFECT_RESET_ON_CONTROLLER_CHANGE | NO | `player-life-influence.test.ts` handoff |
| DUPLICATE_EVENT_DOUBLE_APPLY | NO | `persistence-restart.test.ts` same event_id twice |
| AFFECT_SEPARATE_FROM_PERSONALITY_NEEDS_RELATIONSHIP_LEDGER | YES | `affect-model.test.ts` |
| ONE_EVENT_REWRITES_PERSONALITY | NO | reducer never calls personality drift |
| AFFECT_DECAY_BOUNDED | YES | `decay-recovery.test.ts` |
| AFFECT_IN_RATHENA_MAP_TICKS | NO | AC2A only runs in `reduceLedgerEvent` / out-of-band runtime |
| RESTART_REPLAY semantic equality | YES | `persistence-restart.test.ts` (30-day runtime + checkpoints) |
| EVENT_IDEMPOTENCY | YES | shared AC2 checkpoint |
| MODEL_MIGRATION | YES | `migrateAffectRecord` / `migrateStoreAffect` |
| RAW_AFFECT_PLAYER_VISIBLE | NO | `observability.test.ts` |
| RATHENA_MAP_TICK_AFFECT_DEPENDENCY | 0 | no map-server source touched |
| PRODUCTION_TOUCHED | NO | only `game/autonomous-character/*` + tests + docs |
| LIVE_AUTONOMOUS_CHARACTERS_CREATED | NO | no runtime stack started |

## Note on the pre-existing failure

`tests/governance/autonomous-architecture-guardrails.test.ts` fails on the AC3
base commit `2a5f8d5` as well (asserted doc string differs). It is not caused by
AC2A and no guardrail file was modified.