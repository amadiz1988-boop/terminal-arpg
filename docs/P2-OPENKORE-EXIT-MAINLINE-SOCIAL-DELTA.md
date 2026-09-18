# Row 35 SOCIAL — production OpenKore transport retired (fail closed)

Commit: `7ad7b348e649e7cbda20ffc16c058312547c7486` (parent `6f23eae0f127232e6e3aaa44f8409630f60267cd`)

## Resolution

```
ROW_35_FEATURE = social text chat + emotion (emote); voice message post
ROW_35_WEB_ENTRYPOINTS = POST /api/social (action:chat|emotion), POST /api/social/voice, GET /api/social/voice/:id
ROW_35_CURRENT_OPENKORE_COMMANDS = queueCharacterCommand('social_${channel}' | 'social_${action}' | social_voice)
ROW_35_CMD_RESULT_PATH = .cmd producer; required OpenKore status.json snapshot to validate
ROW_35_PRODUCT_SEMANTICS =
  public chat -> OpenKore only
  private/whisper chat -> OpenKore only
  emotion/emote -> OpenKore only
  voice message -> OpenKore only
  persisted social preference -> none
```

Native parity: the Persistent Agent contract v1 has **no** chat/emotion/voice command → MISSING.
No Social Director / autonomous social system is introduced.

## Change (fail closed)

Production (`runtimeMode !== 'isolated-test'`):

- POST /api/social -> SERVER_AGENT `501 CAPABILITY_NOT_NATIVE`; legacy OPENKORE `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`.
- POST /api/social/voice -> same.

No `queueCharacterCommand`, no `.cmd`, no `.result`, no worker, no status.json, no fallback.
Isolated/closed-test diagnostics retain the legacy path. GET read endpoints unchanged.

## Runtime proof (production-mode isolated dashboard, db test_web_canary)

```
legacy char 150067 : /api/social -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED ; /api/social/voice -> 409
SERVER_AGENT 150032: /api/social -> 501 CAPABILITY_NOT_NATIVE            ; /api/social/voice -> 501
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0 ; DUAL_AUTHORITY 0
```

## Matrix delta

```
ROW_35_NATIVE_PARITY = MISSING
ROW_35_OPENKORE_EXIT_BLOCKING = NO
ROW_35_AFTER = PRODUCTION_FAIL_CLOSED_FEATURE_GAP

ROWS_CLOSED = 0
ROWS_RECLASSIFIED = 1 (35)
ROWS_STILL_EXIT_BLOCKING = 2 (37,39)

PRODUCTION_EXIT_BLOCKER_BEFORE = 3
PRODUCTION_EXIT_BLOCKER_AFTER = 2
UNKNOWN_TRANSPORT_COUNT = 0

ROW_35_QUEUECHARACTERCOMMAND_BEFORE = 2 (social chat, social emotion) -> AFTER 0 (production-reachable)
ROW_35_RESULT_CONSUMERS_BEFORE = 0 -> AFTER 0
PRODUCTION_REACHABLE_CMD_PRODUCERS_BEFORE = 8 -> AFTER 6
```
