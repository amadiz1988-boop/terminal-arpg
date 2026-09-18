# AC3 Part I — Isolated Execution Proof

Status: **EXECUTION PROVEN LIVE; LAST LEDGER LINK BLOCKED BY ISOLATED RUNTIME CONTENT**

No production was touched. The proof drove the real AC3 adapter through the real
Persistent Agent SQL command queue against a **dedicated isolated stack**.

## Isolation

| Item | Value |
| --- | --- |
| Runtime | `.tmp-pa-iso-runtime\candidate-v1-p2b` |
| Ports | login 6905, char 6126, map 5126 (production 5122/6122/6901 untouched) |
| DB | `test_p2b_isolated` (MariaDB 127.0.0.1:3307; production `ragnarok` never referenced) |
| Map-server boot | `PersistentAgent: command contract v1 loaded ... (19 actions)`; `live status read model available` |
| Fixture | char 150032 (account 2000032), allowlisted, offline, on `prt_fild05` |

Artifacts:

- `tools/ac3-life-intent/live-proof.ts` (driver; real `SqlCommandQueuePort`, no fake port)
- `tools/ac3-life-intent/start-iso-p2b.ps1`, `fixture-150032.sql`
- evidence JSON: `tmp/ac3-isolated-proof.json`

## Run (final)

```text
claim            PASS   (canonical claim_agent command → CONFIRMED)
ownership        SERVER_AGENT
liveStatusMap    prt_fild05
farmSubmit       ADMITTED
farmMode         AUTO_FARM          <- authoritative PA state
farmLifecycle    COMPLETED
idleSubmit       ADMITTED
idleMode         PERSISTENT_IDLE    <- authoritative PA state
idleLifecycle    COMPLETED
release          PASS
finalOwnership   OPENKORE
```

Map-server evidence:

```text
PersistentAgent: AUTO_FARM_STARTED aid=2000032 cid=150032 map=prt_fild05 mob=1002
  loot=1 skill=0 survival=1 death_recovery=0 hp_threshold=30 hp_safe=60 ... revision=56.
PersistentAgent: AUTO_FARM_SCAN cid=150032 range=60 scanned=3 matching=0.
PersistentAgent: AUTO_FARM_STOPPED aid=2000032 cid=150032 kills=0 ... mode=PERSISTENT_IDLE ... revision=57.
PersistentAgent: OWNERSHIP_CONFIRMED action=claim_agent ... revision=49.
PersistentAgent: OWNERSHIP_CONFIRMED action=release_agent ... owner=OPENKORE entity=0 revision=51.
```

This proves, for the implemented PASS actions:

```text
AC1R/AC2 structured life state -> LifeIntent -> AC3 adapter
  -> real SqlCommandQueuePort -> real PA command queue -> real map-server execution
  -> authoritative PA state (AUTO_FARM / PERSISTENT_IDLE) and command terminal status
```

## Ownership hygiene after run

```text
OPENKORE_CONTROLLER_COUNT = 0 live controllers for 150032 (char online=0)
SERVER_AGENT owner count  = 0 (single owner during run, cleanly released)
DUAL_AUTHORITY            = NO
QUARANTINED               = NO
```

## Known gaps (honest)

### G1 — Live MONSTER_KILL / MAP_CHANGED fact not produced (fixture config)

`AUTO_FARM_SCAN ... matching=0` because the isolated Renewal spawn table has no
`Poring 1002` on `prt_fild05`
(`candidate-v1-p2b\npc\re\mobs\fields\prontera.txt:69-73` lists only Hornet 1004,
Thief Bug 1051, Thief Bug Egg 1048, plants). The PA command was accepted and the
farm directive ran; it simply found no matching monster, so no `MONSTER_KILL`
(correct) and no map change (so no `MAP_CHANGED`).

Consequence for Part I: the **Event Ledger → AC2 reducer** link is proven at the
bridge level with real PA fact shapes (see `ledger-roundtrip.test.ts`: real
`MONSTER_KILL` → `COMBAT_SUCCESS` → `reduceLedgerEvent` → habit mutation; real
`MAP_CHANGED` → `MAP_VISITED`), and the live run proves unmapped PA facts
(`SESSION_STARTED`/`SESSION_ENDED`) are **skipped, never coerced**. A live kill
fact requires a fixture correction outside the adapter:

```text
EITHER  FARM_MAPS=prt_fild05, FARM_MOBS=1004   (Hornet is on the map)
OR      FARM_MAPS=prt_fild06, FARM_MOBS=1002   (Poring is on prt_fild06)
then    re-run tools/ac3-life-intent/live-proof.ts
```

A restart was not performed in this workline: the isolated map-server was
already restarted once to move to a mob field, and the remaining change is a
content fixture decision, not a process/runtime defect. `FARM_MOBS`/`FARM_MAPS`
are startup environment, so the fix needs a coordinated restart.

### G2 — RETURN_TOWN / EXPLORE navigation not exercised live

Implementing them needs a valid logical-town → route catalog for the isolated
world (the adapter defers `DESTINATION_UNRESOLVED` otherwise, which was observed
live for the farm route case). The adapter behaviour is unit-proven; live
navigation is deferred with the same route-catalog dependency.

## Part I report fields

```text
ROOT_CAUSE                = FARM_MOBS allowlist (1002) absent from FARM_MAPS (prt_fild05) Renewal spawns
CANONICAL_CLAIM_PATH      = persistent_agent_command INSERT 'claim_agent' -> PA OWNERSHIP_CONFIRMED
CLAIM_RESULT              = CONFIRMED (revision 45 -> 49)
OWNERSHIP_STATE           = OPENKORE (after clean release)
CONTROL_OWNER             = OPENKORE
RUNTIME_STATE             = INACTIVE
AGENT_MODE                = PERSISTENT_IDLE
OPENKORE_CONTROLLER_COUNT = 0 (live controllers for 150032)
DUAL_AUTHORITY            = NO
QUARANTINED               = NO
INTENT_STATE              = SOLO_FARM COMPLETED, IDLE_PERSONAL_TIME COMPLETED
MOVEMENT_STARTED          = NO (no matching monster in range; no route/relocation needed for a same-map farm)
EVENT_LEDGER_ROUND_TRIP   = BRIDGE_PROVEN (unit, real fact shapes); LIVE KILL FACT BLOCKED BY G1
```
