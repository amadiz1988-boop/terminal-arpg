# Production startWorker fallback retirement

Commit: `1393bebaed53b5bc297ea550a26e04623e0c5a6c` (parent `af2a92f7f56b4ce4b9e790f542596a0daf245459`)

## Changes

1. **Choke point in `startWorker`** — before spawning, resolve the controller; a
   `SERVER_AGENT` controller throws `501 SERVER_AGENT_CAPABILITY_BLOCKED`, an
   unreadable controller throws `503`. Only an explicit legacy `OPENKORE`
   controller can reach the spawn. Covers every callsite below.
2. **Recovery loops** (`restoreAutomationWorkers`, `reconcileAutomationWorkers`)
   skip `SERVER_AGENT` accounts entirely (no error churn, no worker).
3. **`/api/automation` legacy branch** — production (`runtimeMode !== 'isolated-test'`)
   refuses `start` with `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`; `stop` is always
   allowed; isolated authorized diagnostics may still start (existing gate).

## Callsite classification

| Callsite | Feature | Normal prod reachable | Controller required | Native SERVER_AGENT replacement | Closed test | Legacy only | Action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| dashboard.mjs:8388 `/api/automation` | automation start/stop | NO after change | legacy OPENKORE | `queueCanaryAutomation` (W1) | authorized isolated only | YES | REFUSE in production |
| :4845 `queueOnboardingResume` | onboarding resume | YES (legacy OPENKORE) | legacy OPENKORE | `run_server_command terminal_onboarding_resume` | — | YES | GATE (choke point) |
| :4914 `queueEdenEnrollment` | eden membership | YES (legacy OPENKORE) | legacy OPENKORE | `talk_to_npc terminal_eden_secretary` | — | YES | GATE (choke point) |
| :5093 `queueEdenTask` | eden task | YES (legacy OPENKORE) | legacy OPENKORE | `start_quest_sequence` | — | YES | GATE (already had assert; choke point) |
| :5509 `ensureGrindHubTransitionWorker` | grind-hub transition | YES (legacy OPENKORE) | legacy OPENKORE | none native yet | — | YES | GATE (fail closed 501 for SERVER_AGENT) |
| :6694 `restoreAutomationWorkers` | startup recovery | YES (legacy OPENKORE) | legacy OPENKORE | SERVER_AGENT state only | — | YES | SKIP SERVER_AGENT |
| :6733 `reconcileAutomationWorkers` | 30s recovery | YES (legacy OPENKORE) | legacy OPENKORE | SERVER_AGENT state only | — | YES | SKIP SERVER_AGENT |

No production path retains a SERVER_AGENT → OpenKore fallback. The legacy
OPENKORE branch remains only for explicitly legacy characters and is never used
as SERVER_AGENT recovery.

## Runtime proof (isolated Exit runtime, DB test_web_canary, char 150032 SERVER_AGENT)

```
POST /api/onboarding/resume -> 409 not_available (bounded, SERVER_AGENT path, no worker)
POST /api/eden/enroll       -> 202 {"executor":"SERVER_AGENT","source":"persistent_agent", ...}
POST /api/eden/task         -> 409 not_available (bounded, SERVER_AGENT path, no worker)
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0 ; persistent_agent_state unchanged (SERVER_AGENT/RELEASING_AGENT rev 5)
```

`/api/automation` production legacy refusal is source-verified (runtimeMode branch); runtime-triggered
only in isolated-test (403 isolated rejection).

## Reclassification

```
PRODUCTION_EXIT_BLOCKER_BEFORE = 14
ROWS_CLOSED = 3 (rows 3, 36, 40 — automation worker path production-refused + choke point)
ROWS_STILL_BLOCKED = 11 (8,11,13,17,24,25,33,35,37,38,39)
PRODUCTION_EXIT_BLOCKER_AFTER = 11
PRODUCTION_REACHABLE_STARTWORKER_CALLSITES_BEFORE = 7
PRODUCTION_REACHABLE_STARTWORKER_CALLSITES_AFTER = 6
UNKNOWN_TRANSPORT_COUNT = 0
```

Remaining production-reachable startWorker callsites are legacy-OPENKORE-only:
`queueOnboardingResume`, `queueEdenEnrollment`, `queueEdenTask`,
`ensureGrindHubTransitionWorker`, `restoreAutomationWorkers`,
`reconcileAutomationWorkers`.
