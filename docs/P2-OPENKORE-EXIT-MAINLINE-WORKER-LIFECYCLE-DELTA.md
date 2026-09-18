# Worker lifecycle delta — /api/automation SERVER_AGENT-first

Commit: `8788703637e0430ef99195932a7dc2cabbcfdf18`

## Rows 3 / 36 / 40

| Row | Feature | Player entry | Current startWorker path | OpenKore role | SERVER_AGENT capability available | Reuse decision |
| ---: | --- | --- | --- | --- | --- | --- |
| 3 | AUTO_FARM start | `POST /api/automation` | `startWorker` in legacy branch | worker + `.cmd` | YES (`SERVER_AGENT`/AUTO_FARM via `queueCanaryAutomation`) | SERVER_AGENT-first; worker path legacy-only |
| 36 | Dashboard automation start/stop | `POST /api/automation` | `startWorker`/`stopWorker` | worker lifecycle | YES (`W1_ACTION.START_FARM`/`STOP_FARM`) | same |
| 40 | OpenKore worker/start.exe removal | `POST /api/automation` | `startWorker` spawn | `start.exe` | YES (SERVER_AGENT never spawns a worker) | same |

## Change

`POST /api/automation` now:

1. `controllerStatus.controller === SERVER_AGENT` → `queueCanaryAutomation` (existing SERVER_AGENT transport).
2. `!controllerStatus.available` → fail closed 503 (bounded).
3. `controllerStatus.controller !== OPENKORE_OWNER` → `409 CAPABILITY_NOT_NATIVE / CONTROLLER_UNSUPPORTED` (fail closed, no worker).
4. Only an explicitly legacy `OPENKORE` controller reaches `startWorker`/`stopWorker`.

Native-unavailable can no longer fall through to `startWorker`.

## Runtime proof (isolated Exit runtime, DB test_web_canary)

Character 150032 / account 2000032 (`control_owner=SERVER_AGENT`, transitional `RELEASING_AGENT`):

```
POST /api/automation {action:start} -> 409 {"error":"invalid_transition"}   (queueCanaryAutomation; authoritative bounded error)
POST /api/automation {action:stop}  -> 409 {"error":"invalid_transition"}
CMD_FILES 0 -> 0 ; RESULT_FILES 0 -> 0 ; OPENKORE_WORKERS 0
persistent_agent_state unchanged (SERVER_AGENT / RELEASING_AGENT / rev 5); web_automation desired_running 0
```

SERVER_AGENT path used, no OpenKore spawn, no `.cmd`/`.result`, no automation-intent write.

## Reclassification

- Rows 3 / 36 / 40: the SERVER_AGENT silent-fallback leak is CLOSED; the legacy worker branch remains, explicitly classified as legacy-only.
- The matrix counts do not change while real legacy OPENKORE characters exist on the production path.

```
PRODUCTION_EXIT_BLOCKER_BEFORE = 14
PRODUCTION_EXIT_BLOCKER_AFTER  = 14
UNKNOWN_TRANSPORT_COUNT = 0
```

## Remaining production-reachable startWorker callsites (not in this pass)

| Callsite | Function | Normal production reachable | Matrix row | Next action |
| --- | --- | --- | --- | --- |
| dashboard.mjs:4847 | `queueOnboardingResume` | YES (first-job/onboarding) | 24/25/26 | SERVER_AGENT branch or fail-closed |
| dashboard.mjs:4916 | `queueEdenEnrollment` | YES | 26 | SERVER_AGENT branch or fail-closed |
| dashboard.mjs:5095 | `queueEdenTask` | YES (eden fallback) | 26 | remove OpenKore fallback |
| dashboard.mjs:5511 | `ensureGrindHubTransitionWorker` | YES | 37 | native grind-hub transition |
| dashboard.mjs:6678 | `restoreAutomationWorkers` | YES (startup recovery) | 36/40 | skip SERVER_AGENT chars |
| dashboard.mjs:6712 | `reconcileAutomationWorkers` | YES (30s recovery) | 36/40 | skip SERVER_AGENT chars |
| dashboard.mjs:/api/automation | route | YES (legacy OPENKORE only, guarded) | 3/36/40 | remove after legacy migration |
