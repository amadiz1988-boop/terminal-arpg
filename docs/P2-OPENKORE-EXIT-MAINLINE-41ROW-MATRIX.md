# P2-OPENKORE-EXIT-MAINLINE — 41-row production reachability classification

Enumeration source: `terminal-arpg/docs/openkore-exit-source-of-truth.md` Capability Matrix.
Audit source: `.tmp-p2-openkore-exit-mainline-v1/ops/ro-stack` @ `14dad86` (base `c656db2`).

Legend — `NPR` = NORMAL_PRODUCTION_PLAYER_REACHABLE (player-action rows only; `SYS` = runtime/system capability without a direct player route). `XPORT` = OPENKORE_TRANSPORT. `EXIT` = EXIT_CLASSIFICATION.

Gate references: **G-SJ** = `assertSecondJobClosedTestAuthorized` (commit `14dad86`). No other server-side gate exists in this lineage.

| ID | FEATURE | PLAYER_WEB_ENTRY | NPR | XPORT | STARTWORKER | CMD_RESULT | STATUS_JSON | EXIT | ACTION_REQUIRED |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Character claim / ownership | `/api/ro/agents/*` (ownership) | NO (privileged) | NONE (PA native) | NO | NO | NO | NATIVE_CLOSED | NONE |
| 2 | fd=0 SERVER_AGENT entity | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 3 | AUTO_FARM start | `/api/automation` | YES | worker (legacy OpenKore path) | YES | NO | NO | PRODUCTION_EXIT_BLOCKER | native automation start for SERVER_AGENT; block legacy worker path |
| 4 | Mob scan | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 5 | Target selection | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 6 | Movement to target | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 7 | Normal attack | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 8 | Skill attack | `/api/skill-automation`, `/api/skill-point` | YES | queueCharacterCommand | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | native skill automation |
| 9 | Monster HP mutation | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 10 | Character receives damage | (runtime) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 11 | Character HP mutation | (runtime/state) | SYS | status.json (legacy read) | NO | NO | YES | PRODUCTION_EXIT_BLOCKER | remove status.json dependency on SERVER_AGENT paths |
| 12 | HP recovery / Red Potion | (runtime PA) | SYS | NONE (PA native) | NO | NO | NO | NATIVE_CLOSED | NONE |
| 13 | SP recovery | `/api/status-reset`? (stat/sp) | YES | queueCharacterCommand (`stat`,`reset_stats`) | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | native stat/SP path or gate |
| 14 | Fly Wing | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 15 | Butterfly Wing | none | NO | NONE | NO | NO | NO | LEGACY_UNREACHABLE | NONE |
| 16 | Loot pickup | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 17 | Equipment / equip change | `/api/item-action` (equip/use/card) | YES | queueCharacterCommand | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | native item/equip (PA item action) |
| 18 | Death detection | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 19 | Respawn | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 20 | Death recovery | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 21 | Same-map navigation | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 22 | Multi-map navigation | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 23 | Route planning | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 24 | NPC talk | `/api/npc-dialog`, `/api/job-change` (talk) | YES | queueCharacterCommand (legacy) | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | legacy `job_talk`/`npc_*` OpenKore path for non-SERVER_AGENT |
| 25 | NPC dialog | `/api/npc-dialog`, `/api/job-change` (next/select/close) | YES | queueCharacterCommand (legacy) | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | same as 24 |
| 26 | Quest progression | `/api/quest-runtime/*`, `/api/eden/*` | YES | OpenKoreQuestBridge / queueCharacterCommand | YES (legacy) | YES | NO | CLOSED_TEST_ONLY | G-SJ gate (second job); first-job native |
| 27 | Quest USE_ITEM | `/api/quest-runtime/*` | YES | OpenKoreQuestBridge | NO | YES | NO | CLOSED_TEST_ONLY | G-SJ gate |
| 28 | Shop buy | (runtime PA supply) | SYS | NONE (PA native) | NO | NO | NO | NATIVE_CLOSED | NONE |
| 29 | Shop sell | none | NO | NONE | NO | NO | NO | LEGACY_UNREACHABLE | NONE |
| 30 | Kafra storage deposit | none | NO | NONE | NO | NO | NO | LEGACY_UNREACHABLE | NONE |
| 31 | Kafra storage withdraw | none | NO | NONE | NO | NO | NO | LEGACY_UNREACHABLE | NONE |
| 32 | Save point | none | NO | NONE | NO | NO | NO | LEGACY_UNREACHABLE | NONE |
| 33 | Supply cycle | `/api/supply-cycle` | YES | queueCharacterCommand (`supply_cycle_reload`) | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | native supply config (PA) |
| 34 | Return to farm after supply | (runtime PA) | SYS | NONE | NO | NO | NO | NATIVE_CLOSED | NONE |
| 35 | Social send | `/api/social`, `/api/social/voice` | YES | queueCharacterCommand (`social_*`) | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | native social (or gate) |
| 36 | Dashboard automation start/stop | `/api/automation` | YES | worker (`startWorker`) | YES | NO | YES | PRODUCTION_EXIT_BLOCKER | SERVER_AGENT-first automation; block OpenKore worker fallback |
| 37 | Dashboard grind target | `/api/grind-target` | YES | worker reload / DB | YES | NO | YES | PRODUCTION_EXIT_BLOCKER | native grind target |
| 38 | OpenKore status.json removal | `/api/state`, `/api/session` | NO (internal) | status.json | NO | NO | YES | PRODUCTION_EXIT_BLOCKER | remove status.json dependency |
| 39 | OpenKore .cmd/.result removal | (IPC) | NO (internal) | queueCharacterCommand / OpenKoreQuestBridge | NO | YES | NO | PRODUCTION_EXIT_BLOCKER | retire .cmd/.result IPC |
| 40 | OpenKore worker/start.exe removal | `/api/automation` | YES | worker | YES | NO | NO | PRODUCTION_EXIT_BLOCKER | retire worker lifecycle |
| 41 | Live runtime status export | `/api/state`, `/api/combat-snapshot` | SYS | NONE (PA read model) | NO | NO | YES (legacy fallback) | NATIVE_CLOSED (with legacy status.json fallback) | finish removing legacy status.json fallback |

## Counts (source classification)

```
TOTAL_CAPABILITIES_AUDITED = 41
TOTAL_KNOWN_OPENKORE_DEPENDENCIES = 16
  rows with an OpenKore transport/legacy dependency: 3,8,11,13,17,24,25,26,27,33,35,36,37,38,39,40
PRODUCTION_REACHABLE_OPENKORE_DEPENDENCIES = 14
  (TOTAL 16 minus CLOSED_TEST_ONLY 2)
CLOSED_TEST_ONLY_OPENKORE_DEPENDENCIES = 2 (26, 27)
LEGACY_UNREACHABLE_OPENKORE_DEPENDENCIES = 5 (15, 29, 30, 31, 32)
UNKNOWN_TRANSPORT_COUNT = 0
```

> NOTE: the exact per-row NPR/transport flags above are source-derived best evidence from the
> c656db2 lineage route+transport inventory. Rows where the flag depends on runtime behaviour
> (e.g. whether `/api/supply-cycle` still opens a worker for SERVER_AGENT characters) are marked
> PRODUCTION_EXIT_BLOCKER conservatively. A bounded runtime confirmation pass is required before
> these counts are frozen (see ACTION_REQUIRED).

## Matrix coverage gaps

None at the row level (all 41 enumerated). Cross-check of callsites → rows:
`startWorker` (8) → rows 26,36,37,40; `queueCharacterCommand` (26) → rows 8,13,17,24,25,26,33,35,39;
`OpenKoreQuestBridge.dispatch` → rows 26,27; `status.json` → rows 11,36,37,38,41; `.result` → row 39.
No callsite was found without a matrix row.
