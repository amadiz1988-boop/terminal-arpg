# CMD/RESULT IPC retirement — phase 2 (rows 13 / 17)

Commit: `2ad66d6bd5d81015bcbece58100f294275428b0a` (parent `2e46145cd256ba0f16d9889f656c8b3b0fd497b0`)

## Row 13 — stat / skill allocation + status reset

```
ROW_13_FEATURE = in-game stat/skill point allocation + native status (Reset Girl) reset
  WEB_ENTRY = POST /api/status-point, POST /api/skill-point, POST /api/status-reset, GET /api/status-reset-info
  CURRENT_OPENKORE_COMMAND = queueCharacterCommand('stat' | 'skill' | 'reset_stats')
  CMD_RESULT_PATH = legacy .cmd + .result wait (allocateStatusPoint / skill legacy branch / resetStatusPoints)
NATIVE_PATH = queueOwnershipCommand('allocate_stat_point' | 'allocate_skill_point') + native Reset Girl service (queueServerAgentStatusReset)
  /api/status-reset-info SERVER_AGENT = authoritative read model (zeny/reset cost)
AUTHORITATIVE_COMPLETION = stat value / remaining points (live read model + command CONFIRMED rev), skill state, Reset Girl result + zeny/state change
UNSUPPORTED_NATIVE_ACTIONS = none
AFTER = CLOSED
```

## Row 17 — equipment / item actions

```
ROW_17_FEATURE = inventory item actions (use / equip / unequip / card insert)
  WEB_ENTRY = POST /api/item-action
  CURRENT_OPENKORE_COMMANDS = queueCharacterCommand('use'|'equip'|'unequip'|'card', itemArgument)
  CMD_RESULT_PATH = legacy .cmd + .result wait
NATIVE_PATH = SERVER_AGENT snapshot -> queueOwnershipCommand('use_item' | 'equip_item' | 'unequip_item' | 'card_insert')
  identity = inventory_index + inventory_generation (stale generation still rejected by map-server)
AUTHORITATIVE_COMPLETION = P2F inventory read model generation/state + equipment state + item quantity/card state
UNSUPPORTED_NATIVE_ACTIONS = none
AFTER = CLOSED (transport); full equip/unequip/use/card runtime exercise pending a richer inventory fixture
```

## Change

Production (`runtimeMode !== 'isolated-test'`) refuses the legacy OpenKore `.cmd` path with
`409 LEGACY_OPENKORE_MIGRATION_REQUIRED` for: `/api/status-point`, `/api/skill-point`,
`/api/status-reset`, and every legacy item action in `queueItemAction` (`!serverAgent`).
SERVER_AGENT paths already use native primitives and were unchanged.

## Runtime proof (production-mode isolated dashboard, db test_web_canary)

```
legacy OPENKORE char 150067: /api/status-point -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
                             /api/skill-point  -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
                             /api/status-reset -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
SERVER_AGENT char 150032:    /api/status-point -> 202 allocate_stat_point QUEUED
                             /api/skill-point  -> 202 allocate_skill_point QUEUED
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0 ; DUAL_AUTHORITY 0
```

## Matrix delta

```
ROW_13_AFTER = CLOSED
ROW_17_AFTER = CLOSED
ROWS_CLOSED = 2
ROWS_STILL_BLOCKED = 7 (8,11,33,35,37,38,39)
PRODUCTION_EXIT_BLOCKER_BEFORE = 9
PRODUCTION_EXIT_BLOCKER_AFTER = 7
UNKNOWN_TRANSPORT_COUNT = 0

ROW_13_QUEUECHARACTERCOMMAND_BEFORE = 3 (stat, skill, reset_stats) -> AFTER 0
ROW_17_QUEUECHARACTERCOMMAND_BEFORE = 1 (item-action legacy fall-through) -> AFTER 0
Source queueCharacterCommand callsites unchanged at 27 (guarded, not removed); .result refs 5.
```
