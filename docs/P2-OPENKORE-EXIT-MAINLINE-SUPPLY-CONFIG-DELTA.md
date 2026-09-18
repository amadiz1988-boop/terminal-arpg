# Row 33 SUPPLY_CONFIG — production OpenKore config transport retired (fail closed)

Commit: `43b14a2cc3c89175a9af00de1c701d18d6b27f5e` (parent `be2ea89977d79bda1a4243d739c98368955e60cb`)

## Resolution

```
ROW_33_FEATURE = player supply configuration (enable, min/max red potions, return weight, buy/sell/store)
ROW_33_WEB_ENTRYPOINTS = POST /api/supply-cycle (reads via GET /api/state supplyCycle)
ROW_33_CURRENT_OPENKORE_COMMANDS = writes OpenKore control files (config.txt / items_control.txt) + queueCharacterCommand('supply_cycle_reload')
ROW_33_CMD_RESULT_PATH = .cmd producer (reload); no .result wait
ROW_33_PRODUCT_SEMANTICS =
  1. player supply configuration -> Web-persisted .json + OpenKore control files
  2. reload/apply configuration -> supply_cycle_reload .cmd
  3. actual supply execution -> P2B native (env-configured, SERVER_AGENT)
  4. shop/service actions -> native service_shop_buy/sell
  5. survival-triggered supply arbitration -> P2B native (accepted)
```

Native parity for the Web **config transport** is MISSING: the Persistent Agent supply subsystem (P2B) is
configured server-side via `PERSISTENT_AGENT_SUPPLY_*`; the contract exposes `service_shop_buy`/`sell`
for execution but no per-account native supply-config command. Actual supply execution semantics remain
P2B-accepted and are not rebuilt.

## Change (fail closed)

`POST /api/supply-cycle` in production (`runtimeMode !== 'isolated-test'`):

- SERVER_AGENT -> `501 CAPABILITY_NOT_NATIVE`.
- legacy OPENKORE -> `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`.

No OpenKore control-file write, no `supply_cycle_reload` `.cmd`, no `.result`, no worker, no fallback.
Isolated/closed-test diagnostics retain the legacy path.

## Runtime proof (production-mode isolated dashboard, db test_web_canary)

```
legacy char 150067 (OPENKORE): POST /api/supply-cycle -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED
SERVER_AGENT char 150032:      POST /api/supply-cycle -> 501 CAPABILITY_NOT_NATIVE
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0 ; DUAL_AUTHORITY 0
```

## Matrix delta

```
ROW_33_EXIT_CLASSIFICATION = PRODUCTION_FAIL_CLOSED_FEATURE_GAP
ROW_33_NATIVE_PARITY = MISSING (config transport); execution parity = accepted P2B native
ROW_33_OPENKORE_EXIT_BLOCKING = NO
ROW_33_AFTER = PRODUCTION_FAIL_CLOSED_FEATURE_GAP

ROWS_CLOSED = 0
ROWS_RECLASSIFIED = 1 (33)
ROWS_STILL_EXIT_BLOCKING = 3 (35,37,39)

PRODUCTION_EXIT_BLOCKER_BEFORE = 4
PRODUCTION_EXIT_BLOCKER_AFTER = 3
UNKNOWN_TRANSPORT_COUNT = 0

ROW_33_QUEUECHARACTERCOMMAND_BEFORE = 1 -> AFTER 0 (production-reachable)
PRODUCTION_REACHABLE_CMD_PRODUCERS_BEFORE = 9 -> AFTER 8
PRODUCTION_REACHABLE_RESULT_CONSUMERS_BEFORE = 2 -> AFTER 2 (supply never waited .result)
```

Post-Exit backlog: native per-account supply-config capability (parallel to row 8 skill-automation).
