# CMD/RESULT IPC retirement — phase 1 (rows 24 / 25)

Commit: `eda1d7dc273e32471c3850c2d024c1a9eb772fdf` (parent `4b274b7d80da07262635dcc37a0deb0926309b8a`)

## Rows

```
ROW_24_FEATURE = NPC talk (approach + click)
  WEB_ENTRY = POST /api/npc-dialog (action:talk), POST /api/job-change (action:route|talk)
  CURRENT_COMMAND = legacy: queueCharacterCommand('job_route'|'job_talk'|npc_talk)
  RESULT_WAIT = legacy .result for queued dialog commands
  NATIVE_CAPABILITY = queueServerAgentNpcDialog -> queueOwnershipCommand('talk_to_npc')

ROW_25_FEATURE = NPC dialog (next/select/input/close)
  WEB_ENTRY = POST /api/npc-dialog (next|select|input|close), POST /api/job-change (next|select|close)
  CURRENT_COMMAND = legacy: queueCharacterCommand('npc_next'|'npc_select'|'npc_close')
  RESULT_WAIT = legacy .result
  NATIVE_CAPABILITY = queueServerAgentNpcDialog -> dialog_next/dialog_select/dialog_input/dialog_close
```

`.cmd` producers / `.result` consumers belonging to these rows: the legacy branches of
`/api/npc-dialog` and `queueJobChangeAction` only.

## Change

Production (`runtimeMode !== 'isolated-test'`) now refuses the legacy OpenKore `.cmd`
branch for NPC dialog with `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`:

- `/api/npc-dialog` POST legacy branch (npc_next / npc_select / npc_close; 3 calls).
- `queueJobChangeAction` legacy branch (job_route / job_talk / npc_next / npc_select /
  npc_close / job_resume; 6 calls).

SERVER_AGENT characters already used the native path; unchanged. Isolated/closed-test
diagnostics may still use `.cmd`.

## Authoritative completion

- Row 24/25 SERVER_AGENT completion = authoritative dialog read model
  `GET /api/npc-dialog` → `serverAgentNpcDialog(readServerAgentDialog(charId))`
  (dialog phase / stage / message / responses), not `.result`.

## Runtime proof (production-mode isolated dashboard, DB test_web_canary)

```
legacy char 150067 (OPENKORE): POST /api/npc-dialog {action:next} -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
                               POST /api/job-change {action:resume} -> 400 (offline; no .cmd)
SERVER_AGENT char 150032:      POST /api/npc-dialog {action:next} -> 202 {action:next, command dialog_next QUEUED}
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0 ; DUAL_AUTHORITY 0
```

## Matrix delta

```
ROW_24_AFTER = CLOSED
ROW_25_AFTER = CLOSED
ROWS_CLOSED = 2
ROWS_STILL_BLOCKED = 9 (8,11,13,17,33,35,37,38,39)
PRODUCTION_EXIT_BLOCKER_BEFORE = 11
PRODUCTION_EXIT_BLOCKER_AFTER = 9
UNKNOWN_TRANSPORT_COUNT = 0
```

Row 39 remains open (umbrella `.cmd`/`.result`); it closes only when all production
`.cmd` producers are gone. Next candidates after 24/25: legacy OpenKore branches of
onboarding/eden (row 26) and skill/supply/social/item/stat (8,13,17,33,35).

## Callsite delta (measured)

```
Source queueCharacterCommand( callsites = 27 total (26 non-def) ; .result refs = 5 ; OpenKoreQuestBridge refs = 3
Production-reachable queueCharacterCommand callsites: BEFORE 26 (upper bound) -> AFTER 17
  (9 guarded calls: npc-dialog legacy x3 + job-change legacy x6)
Production-reachable OpenKoreQuestBridge.dispatch: BEFORE 1 -> AFTER 1 (rows 26/27, closed-test only)
```
