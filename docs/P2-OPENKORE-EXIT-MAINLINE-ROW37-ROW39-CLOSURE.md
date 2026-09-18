# Row 37 GRIND_HUB + Row 39 CMD/RESULT umbrella — production transport retired

Commits: `b96bf795a4f60f89e545a5cfd02327a0bc9876b2` (row 37), `a6c1cffa4279cad41e12ec5df47ec6f880b0e555` (row 39)

## Row 37

```
ROW_37_FEATURE = grind target selection + grind-hub transition (relocation + farm activation)
ROW_37_WEB_ENTRYPOINTS = POST /api/grind-target
ROW_37_CURRENT_PRODUCT_BEHAVIOR = select farm map; legacy path rewrites OpenKore control config (supply hub),
  queues `grind_hub_transition` / `supply_cycle_reload` and restarts the worker (ensureGrindHubTransitionWorker)
ROW_37_CURRENT_OPENKORE_TRANSPORT = queueCharacterCommand('grind_hub_transition' | 'supply_cycle_reload'), .cmd,
  status.json unlink, startWorker
ROW_37_WORKER_DEPENDENCY = ensureGrindHubTransitionWorker (startWorker; production-refused since row 36/40)
ROW_37_CMD_RESULT_DEPENDENCY = .cmd producer (no .result wait)
NATIVE_PATH = queueServerAgentRelocation (W4: stop_farm -> start_navigation(server route) -> start_farm)
```

Change: `/api/grind-target` legacy branch in production -> `409 LEGACY_OPENKORE_MIGRATION_REQUIRED`
(no `.cmd`, no worker, no status.json). SERVER_AGENT already routed to the native relocation coordinator.

```
ROW_37_NATIVE_PARITY = PRESENT for SERVER_AGENT relocation (native W4); grind-hub config persistence parity not required for Exit
ROW_37_OPENKORE_EXIT_BLOCKING = NO
ROW_37_AFTER = CLOSED
```

Runtime proof (production-mode isolated dashboard, db test_web_canary):

```
legacy /api/grind-target -> 409 LEGACY_OPENKORE_MIGRATION_REQUIRED ; no .cmd
SERVER_AGENT /api/grind-target -> native relocation path reached (bounded 400) ; no .cmd
legacy /api/onboarding/resume -> 409 not_available ; no .cmd
CMD 0 -> 0 ; RESULT 0 -> 0 ; OPENKORE_WORKERS 0
```

## Row 39 — production-wide CMD/RESULT audit

Producer choke points added:

1. `queueCharacterCommand()` throws `409 LEGACY_OPENKORE_MIGRATION_REQUIRED` in production (single `.cmd`/`.result` producer).
2. `questRuntimeDispatchBridge.dispatch()` legacy fall-through throws in production; SERVER_AGENT uses the native bridge.

Every other producer route already had a route-level production refusal (rows 8/13/17/24/25/33/35/37) or was unreachable
because `startWorker` throws first (onboarding/eden legacy branches).

```
PRODUCTION_REACHABLE_CMD_PRODUCERS = 0
PRODUCTION_REACHABLE_RESULT_CONSUMERS = 0
PRODUCTION_REACHABLE_OPENKOREQUESTBRIDGE = 0
PRODUCTION_REACHABLE_QUEUECHARCOMMAND = 0
Row 39 = CLOSED

PRODUCTION_EXIT_BLOCKER_BEFORE = 2
PRODUCTION_EXIT_BLOCKER_AFTER_ROW37 = 1
PRODUCTION_EXIT_BLOCKER_FINAL = 0
UNKNOWN_TRANSPORT_COUNT = 0
```

Cross-checks already green: production worker spawn = 0, production status.json deps = 0, silent fallback = 0,
production dual authority = 0.

## Next milestone (prepared, not executed)

OPENKORE EXIT FINAL ROLLOUT / REMOVAL AUDIT: combined rollout manifest; production OpenKore process count -> 0;
`.cmd`/`.result` creation -> 0; status.json dependency -> 0; worker spawn -> 0; RAM before/after (Working Set +
Private Memory, RO stack process enumeration, >=3 samples, min/median/max); latency before/after (UI5 freshness
median/p95/max; position->Web; command->authoritative; command->Web); rollback procedure; no dual authority;
final OPENKORE_REMOVED decision. No production deployment in this pass.
