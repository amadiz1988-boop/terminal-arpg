# Row 8 SKILL_AUTOMATION — production OpenKore transport retired; native capability gap remains (STOP)

Commit: `4ab9dc64ce333c61b631c9799b921d2504e95d9c` (parent `5fa4de2c16a8250064d388e8af95d9145096193a`)

## Resolution

```
ROW_8_FEATURE = skill automation configuration (attack / selfRecovery / selfBuff)
ROW_8_WEB_ENTRYPOINTS = POST /api/skill-automation
ROW_8_CURRENT_OPENKORE_COMMANDS = queueCharacterCommand('skill_auto_attack' | 'skill_auto_self' | 'skill_auto_buff')
ROW_8_CMD_RESULT_PATH = .cmd producer (no .result wait); prerequisites read from OpenKore status.json
ROW_8_CURRENT_PRODUCT_SEMANTICS =
  1. skill-point allocation -> separate row 13 (already native, CLOSED)
  2. skill automation config (attack/selfRecovery/selfBuff + level/minimumSp/hpBelow/weapon/ammo) -> ONLY OpenKore
  3. enable/disable skill use -> ONLY OpenKore (skill_auto_* off)
  4. skill id / policy -> ONLY OpenKore (skillAutomationDefinitions)
  5. persisted automation preference -> ONLY OpenKore
```

Native parity audit: the Persistent Agent command contract (v1, `conf/persistent_agent_commands.json`) has
**no** skill-automation config command. `start_farm` carries only optional `skillEnabled`/`skillId` for a
single attack skill, which cannot express attack/selfRecovery/selfBuff modes, level, minimum SP, HP
threshold, per-level zeny cost, required weapon/ammo, or buff status.

`ROW_8_UNSUPPORTED_NATIVE_OPTIONS = attack, selfRecovery, selfBuff (config/enable/disable/skill-id/persistence)`

## Change (fail closed, no fallback)

`POST /api/skill-automation` in production (`runtimeMode !== 'isolated-test'`):

- SERVER_AGENT controller -> `501 CAPABILITY_NOT_NATIVE`.
- legacy OPENKORE controller -> `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`.

No `queueCharacterCommand`, no `.cmd`, no `.result`, no OpenKore fallback. Isolated/closed-test
diagnostics retain the legacy path.

## Runtime proof (production-mode isolated dashboard, db test_web_canary)

```
legacy char 150067 (OPENKORE):  POST /api/skill-automation -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
SERVER_AGENT char 150032:       POST /api/skill-automation -> 501 CAPABILITY_NOT_NATIVE
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0 ; DUAL_AUTHORITY 0
```

## Matrix delta

```
ROW_8_AFTER = OPEN (production OpenKore transport removed; native capability gap remains)
ROWS_CLOSED = 0
ROWS_STILL_BLOCKED = 7 (8,11,33,35,37,38,39)
PRODUCTION_EXIT_BLOCKER_BEFORE = 7
PRODUCTION_EXIT_BLOCKER_AFTER = 7
UNKNOWN_TRANSPORT_COUNT = 0

ROW_8_QUEUECHARACTERCOMMAND_BEFORE = 4 -> AFTER 0 (production-reachable)
ROW_8_RESULT_CONSUMERS_BEFORE = 0 -> AFTER 0
PRODUCTION_REACHABLE_CMD_PRODUCERS_BEFORE = 13 -> AFTER 9
```

Row 8 remains an Exit blocker in the sense that its public product behavior (skill automation config)
has no native replacement; per the stop condition, no OpenKore fallback is used to preserve it.
Next workline should either extend the PA command contract with a native skill-automation config, or
proceed to a row with native parity (assess row 35 social / 33 supply / 37 grind hub / 11-38 status.json).
