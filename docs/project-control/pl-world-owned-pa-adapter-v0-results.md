# PL-WORLD-OWNED-LIFE-DIRECTOR-V0

## Persistent Agent Adapter V0 isolated PoC

```text
WINDOW = LIFE|WORLD_OWNED V0
CURRENT_PHASE = BUILD / PERSISTENT_AGENT_ADAPTER_V0
WORKTREE = terminal-arpg-life-director-v0
BASE_CHECKPOINT = b5a5378c23490a2633f1a2bffc39662e6bf69e64
RUNTIME = ISOLATED_DETERMINISTIC_POC_ONLY
```

### Reuse gate

```text
PRE_IMPLEMENTATION_REUSE_GATE = INHERITED_FROM_PARENT
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_BEHAVIOR_COMPARED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
RESULT_EQUIVALENT_OR_BETTER = YES_AT_CONTRACT_LEVEL
```

Evidence used by the adapter design:

- `docs/openkore-reference/reference-index.yml`: `AI_ACTION_QUEUE`,
  `SUPPLY_AUTOMATION`, `DEATH_RESPAWN`, `QUEST_AUTOMATION_PATTERNS` and
  `PROJECT_LAST_GOOD_MAPPING`.
- `docs/openkore-exit-source-of-truth.md`: Gate 1A farm continuation, Gate 1B
  death/recovery, Gate 2 supply return-to-farm, and explicit command result
  evidence.
- `docs/persistent-server-agent-roadmap.md`: `QUEUED` → `ACCEPTED` →
  `CONFIRMED`/`REJECTED`, revision CAS, and idempotency rules.
- Existing PA source: `ops/ro-stack/dashboard.mjs`,
  `ops/ro-stack/persistent-agent/web-canary.mjs`, and
  `ops/ro-stack/quest-runtime/server-agent-bridge.mjs`.

The adapter emits a high-level PA capability request. It does not execute a
command, mutate rAthena state, or replace the existing PA executor. Supply and
recovery remain PA internal/native capabilities because no standalone public
command is present in the current source.

### Contracts

```text
CONTROL_AUTHORITY = WORLD_OWNED only
PLAYER_CONTROL_PATH = NONE
ORIGIN = LIFE_DIRECTOR only
REQUEST_ID = deterministic from characterId + decisionId
EXPECTED_REVISION = worldRevision
RESULT_CLASSES = ACCEPTED | IN_PROGRESS | COMPLETED | REJECTED | BLOCKED | FAILED
IDEMPOTENCY = NEW | DUPLICATE | STALE
```

Mapping:

```text
HUNT         -> AUTO_FARM / start_farm
SUPPLY       -> SUPPLY / PA_INTERNAL_SUBSTATE
RECOVER      -> RECOVERING / PA_NATIVE_RECOVERY
QUEST        -> QUEST_RUNTIME / start_quest
SOCIAL_BREAK -> WAIT / NOOP
IDLE         -> WAIT / NOOP
CONTINUE     -> current capability / NOOP
```

Terminal result translation:

```text
SUPPLY COMPLETED -> SUPPLY_COMPLETE -> resume parent goal
RECOVER COMPLETED -> RECOVER_COMPLETE -> resume parent goal
QUEST COMPLETED -> QUEST_SESSION_COMPLETE
HUNT BLOCKED -> GOAL_BLOCKED; current goal and stack remain unchanged
```

### Scope boundary

```text
LIVE_PA_INTEGRATION = NOT_STARTED
DATABASE = NOT_TOUCHED
RATHENA_NATIVE = NOT_TOUCHED
BROWSER_UI = NOT_TOUCHED
LLM = NOT_USED
SECOND_RUNTIME = NOT_CREATED
PRODUCTION = NOT_TOUCHED
```

This PoC is ready for a later PA integration design. It is not a production
deployment claim and does not establish live runtime acceptance.

