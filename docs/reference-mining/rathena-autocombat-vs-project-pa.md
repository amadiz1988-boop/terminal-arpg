# rAthena Auto Combat versus Project Persistent Agent

| Dimension | rAthena community auto combat | Project Persistent Agent | Classification |
|---|---|---|---|
| authority | map-server custom loop plus rAthena primitives | PA intent, rAthena world authority, Event Ledger | DIFFERENT_SCOPE |
| runtime | in-process map-server status loop or source patch | persistent runtime with ownership, epoch and read model | AHEAD |
| targeting | nearby/current-map scan, whitelist or mob ID, locks | target policy, scan, retarget and authoritative combat events | PARITY |
| movement | same-map pathing, roam, bounded approach | typed relocation and route feasibility with arrival evidence | AHEAD |
| combat | normal attack, skills, buffs, cooldowns | combat runtime plus hit/kill/loot evidence | AHEAD |
| loot | pickup, filters, autoloot hooks | authoritative loot Event Ledger and inventory projection | AHEAD |
| teleport | Fly Wing/Teleport and safety decisions | project item semantics and relocation authority | DIFFERENT_SCOPE |
| offline | advertised in selected systems | persistent PA lifecycle and ownership | AHEAD |
| death | stop or conditional revive claims | native recovery state and savepoint reconciliation | AHEAD |
| cross-map | same-map biased; no public end-to-end supply proof | supported by project relocation/supply contract where accepted | AHEAD |
| supply | trigger fragments; no public complete loop | SUPPLY_LOW -> service -> return -> reacquire -> resume contract | AHEAD |
| return | no public farm reentry proof | authoritative arrival and farm target reconciliation | AHEAD |
| reconnect | no public durable command/reconnect contract | runtime instance, revision, safe pause/reconcile | AHEAD |
| command dedupe | no public idempotency contract | UUID commandId, payload hash, revision CAS | AHEAD |
| revision | no public generation contract | expectedRevision and state CAS | AHEAD |
| quarantine | no public stale-owner quarantine | quarantine on reconcile/ownership failure | AHEAD |
| support trace | no public cross-layer trace | trace/action evidence with known propagation gaps | AHEAD |
| synthetic testability | no public deterministic harness | bounded synthetic scenario runner | AHEAD |

```text
PROJECT_CAPABILITY_ABOVE_REFERENCE_FLOOR = YES
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS
REFERENCE_IS_FLOOR_NOT_CEILING = YES
```

The comparison is architectural evidence, not a claim that every current PA path has live acceptance. Current PA gaps remain governed by the existing source-of-truth documents.
