# Row 8 reclassification + rows 11/38 status.json retirement

Commit: `2a015d7360d897c6d0fa9716cc9174ab8ee58a46` (parent `f9fa3c9d4bdc78387d07e079a753db87d84bdbf5`)

## Row 8 reclassification (Project Control decision)

```
ROW_8_EXIT_CLASSIFICATION = PRODUCTION_FAIL_CLOSED_FEATURE_GAP
ROW_8_NATIVE_PARITY = MISSING
ROW_8_OPENKORE_EXIT_BLOCKING = NO
```
Production is server-side fail-closed (`409 LEGACY_OPENKORE_MIGRATION_REQUIRED` / `501 CAPABILITY_NOT_NATIVE`),
cannot reach OpenKore (`.cmd`/`.result`/worker/fallback = 0). Missing native skill-automation becomes
post-Exit product backlog, not an Exit blocker. Accounting rule updated: "native parity missing" != Exit
blocker when production is fail-closed and cannot reach OpenKore.

## Rows 11 / 38

```
ROW_11_FEATURE = character HP/state mutation visibility (Web read of live character state)
ROW_11_WEB_ENTRY = GET /api/session, /api/state, /api/status-reset-info, /api/combat-snapshot
ROW_11_STATUS_JSON_ROLE = OpenKore status.json was the first-choice live snapshot source
ROW_11_NATIVE_READ_MODEL_REPLACEMENT = persistent_agent_live_status + readServerAgentReadModel (character/inventory/skill/entity/quest projections)

ROW_38_FEATURE = OpenKore status.json removal
ROW_38_WEB_ENTRY = any production Web read path
ROW_38_STATUS_JSON_ROLE = authoritative live snapshot + worker snapshot env + unlink-before-restart
ROW_38_NATIVE_READ_MODEL_REPLACEMENT = P2F SERVER_AGENT read model
```

## Changes

1. `currentCharacterLiveSnapshot(account, id)`: resolves the controller FIRST; a `SERVER_AGENT`
   character uses only the Persistent Agent read model and never reads status.json; a legacy
   `OPENKORE` controller (or unreadable agent state) returns null in production (fail closed)
   instead of falling back to status.json.
2. `currentStatusSnapshot(id)`: returns null in production (`runtimeMode !== 'isolated-test'`);
   status.json is readable only by authorized isolated/closed-test diagnostics.

## Status.json lifecycle classification

| Reference | Classification |
| --- | --- |
| read (`currentStatusSnapshot`, :3238) | PRODUCTION_REACHABLE=false after change (isolated-test only) |
| unlink-before-start (:5518, `ensureGrindHubTransitionWorker`) | PRODUCTION_REACHABLE=false (row 37 worker path production-refused) |
| snapshot path (:6468, worker spawn env) | PRODUCTION_REACHABLE=false (row 40 worker spawn production-refused) |

## Runtime proof (production-mode isolated dashboard, db test_web_canary)

```
STATUS_JSON_FILES = 0
SERVER_AGENT /api/session -> HTTP 200 (account/read-model; no status.json)
legacy OPENKORE /api/session -> HTTP 200 (account metadata; character live read fails closed, no status.json)
OPENKORE_WORKERS = 0 ; CMD 0 ; RESULT 0 ; DUAL_AUTHORITY 0
```

## Matrix delta

```
ROW_8_AFTER = PRODUCTION_FAIL_CLOSED_FEATURE_GAP (not Exit blocking)
ROW_11_AFTER = CLOSED
ROW_38_AFTER = CLOSED
ROWS_CLOSED = 2 (11,38)
ROWS_RECLASSIFIED = 1 (8)
ROWS_STILL_EXIT_BLOCKING = 4 (33,35,37,39)

PRODUCTION_EXIT_BLOCKER_INITIAL = 7
PRODUCTION_EXIT_BLOCKER_AFTER_ROW8_RECLASSIFICATION = 6
PRODUCTION_EXIT_BLOCKER_FINAL = 4
UNKNOWN_TRANSPORT_COUNT = 0

PRODUCTION_REACHABLE_STATUS_JSON_READS_BEFORE = 1 read path (+2 dependent lifecycle refs)
PRODUCTION_REACHABLE_STATUS_JSON_READS_AFTER = 0
PRODUCTION_REACHABLE_STATUS_JSON_DEPENDENCIES_AFTER = 0
```
