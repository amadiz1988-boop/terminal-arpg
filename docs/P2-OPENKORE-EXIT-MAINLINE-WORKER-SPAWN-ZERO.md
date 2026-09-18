# Zero production OpenKore worker spawn

Commit: `79410d0fd57dd46fdcb6bbab0da422fd846df7f5` (parent `467616a8b86ee73cb4676e858fbe56ca62a7a11c`)

## Change

`startWorker(account)` choke point (single authoritative server-side guard) now:

1. `SERVER_AGENT` controller → `501 SERVER_AGENT_CAPABILITY_BLOCKED`.
2. unavailable controller → `503`.
3. `runtimeMode !== 'isolated-test'` (normal production) → `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`.

Only an explicitly authorized isolated/closed-test runtime reaches the spawn, and
`authorizeWorkerLaunch` further constrains it to the explicit allowlist. No UI gate.

## Remaining source startWorker callsites (all legacy/closed-test only)

| Callsite | Source exists | Production reachable | Closed-test only | Server-side guard |
| --- | --- | --- | --- | --- |
| :4845 `queueOnboardingResume` | YES | NO | YES | startWorker choke point (409 production / allowlist isolated) |
| :4914 `queueEdenEnrollment` | YES | NO | YES | same |
| :5093 `queueEdenTask` | YES | NO | YES | same |
| :5509 `ensureGrindHubTransitionWorker` | YES | NO | YES | same (fail closed) |
| :6694 `restoreAutomationWorkers` | YES | NO | YES | choke point + SERVER_AGENT skip |
| :6733 `reconcileAutomationWorkers` | YES | NO | YES | choke point + SERVER_AGENT skip |
| :8388 `/api/automation` | YES | NO | YES | route refusal + choke point |

`PRODUCTION_REACHABLE_STARTWORKER_CALLSITES = 0`.

## Runtime proof (isolated resources, `RO_RUNTIME_MODE=production`, DB test_web_canary)

Production-mode dashboard (`8805`) with isolated DB/instances/rAthena root:

```
startup restoreAutomationWorkers -> ~20 legacy accounts: "Unable to restore player_XXX: LEGACY_OPENKORE_MIGRATION_REQUIRED" (0 workers)
login edentest0912a (char 150067, controller OPENKORE)
POST /api/automation {action:start} -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
POST /api/onboarding/resume        -> 409 not_available (bounded, no worker)
POST /api/eden/enroll              -> 400 already-a-member (native check, no worker)
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0
```

## Matrix delta

Disabling worker spawn does not close rows that still use `.cmd`/`.result`/`status.json`.

```
ROWS_CLOSED = 0 (no row fully closes yet)
ROWS_RECLASSIFIED = 3,36,40 -> PRODUCTION_WORKER_SPAWN_REMOVED (transport still .cmd for legacy)
ROWS_STILL_BLOCKED = 11 (8,11,13,17,24,25,33,35,37,38,39)
PRODUCTION_EXIT_BLOCKER_BEFORE = 11
PRODUCTION_EXIT_BLOCKER_AFTER = 11
UNKNOWN_TRANSPORT_COUNT = 0
```

Row 37 (grind hub) remains an Exit blocker (no native replacement; now fails closed).

Next: CMD_RESULT_IPC retirement (rows 24,25,39).
