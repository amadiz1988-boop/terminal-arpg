# OpenKore Exit — final rollout preparation (NO production mutation)

## A. Combined rollout lineage — PROVENANCE NOT EXACT

```
FINAL_WEB_HEAD                = 0b5e3e0940aae8efe7fa11ea539f6ea78e57aa1d  (feature/p2-openkore-exit-mainline-v1)
FINAL_DASHBOARD_SHA           = E612A826BFA8C642A673FB94602CEA855597207E64DF53CEEF8C4FC9B098E773
FINAL_PA_SOURCE_HEAD          = DIVERGENT — no single head carries all accepted native capabilities:
                                canonical/persistent-agent-gate3-v1 ba0e4433b310e6932464700d93bd37175d71077b
                                fix/p2b-survival-supply-arbitration-v1 704a4ace4bf2a3c857efcf5c288e2245c6f2d272
                                feature/p2d-pa-equipment-action-v1 fd12d2a10ac0109a5f802be2c24107afd11f7419
                                (+ P2F / P2G / P2H / P2I lineages)
FINAL_RATHENA_SOURCE_HEAD     = e9850061 (production rathena base) + persistent-agent patches
FINAL_COMMAND_CONTRACT_SOURCE = conf/persistent_agent_commands.json v1
                                SHA256 484DB7AF3A65621E67ACA7A3DACDF049FEB4DBAA6BDEBCFA015665C2122736A5
FINAL_MIGRATION_SET           = 001-persistent-agent, 002-quest-runtime, 003-persistent-agent-restart-ownership,
                                004-persistent-agent-rollout, 005-persistent-life, 006-persistent-agent-live-status
```

### BLOCKER — deployed map-server lacks accepted native actions

Currently deployed production binary: `map-server.exe` SHA256 `99C3DB118EA671D894107F6050E1D61A8F7DEA0E8DEE719956A9F9FEAD25F00C`
(build stamp absent). String audit of that binary:

```
present : use_item, talk_to_npc, start_navigation, start_farm, start_quest_sequence, P2B markers
ABSENT  : equip_item, unequip_item, card_insert        (P2D)
          allocate_stat_point, allocate_skill_point    (P2G)
          dialog_next, dialog_select                   (P2H)
          run_server_command                           (P2I onboarding/Eden)
```

The Exit web gate routes SERVER_AGENT production flows through exactly these actions (rows 13/17/24/25 and
onboarding/Eden). Deploying the Exit web against the current binary would fail those native flows.
Per A, a clean semantic integration lineage must be built first; do NOT deploy until provenance is exact.

## B. Rollout manifest (prepared)

```
SOURCE_HEADS      : web 0b5e3e0 ; PA DIVERGENT (see A) ; rAthena e9850061
TREE_HASHES       : web be2ea89 tree 03b0104faad33b1d1d75347a5b9fb9403f55128e (0b5e3e0)
ARTIFACT_HASHES   : dashboard E612A826… (Exit) ; map-server TBD (must be rebuilt from the integrated PA lineage)
MIGRATIONS        : 001..006 (additive)
CONFIG_CHANGES    : persistent_agent_commands.json v1 (484DB7AF…) ; stack.config env allowlists
EXPECTED_PROCESS_CHANGES : stop 12 OpenKore `start.exe` workers ; keep login/char/map/DB/dashboard
ROLLBACK_ARTIFACTS: current map-server 99C3DB11… ; current dashboard FD5CFD4A2AD3A9130C8A4C5649B434B7B6FB44150414C0229EF496FB64BE8A37 ;
                    DB additive migrations (no destructive rollback required)
```

## C. Pre-rollout gate — BLOCKED

```
production login/char/map/dashboard/DB : healthy (health 200; map 10628, login 49388, char 19716)
pending migration conflict             : none observed (001..006 additive)
dual authority                         : none
OpenKore inventory                     : 12 workers known
SERVER_AGENT candidate state           : healthy (isolated evidence)
rollback binaries/config               : available
PRE_ROLLOUT_GATE                       = BLOCKED — FINAL_PA_SOURCE integration / map-server artifact missing
```

## D. Production BEFORE baseline (read-only, 3 samples, 5 s cadence)

Sample set stable across all 3 samples (min=median=max unless noted).

```
login-server  pid 49388   WS 6.7 MB    PM 7.8 MB
char-server   pid 19716   WS 7.7 MB    PM 11.6 MB
map-server    pid 10628   WS 49.9 MB   PM 468.7 MB
mysqld        pid 22792   WS 40.1 MB   PM 4565.1 MB
dashboard     pid (node)  NOT CAPTURED (process path access failed this pass) — must be captured before rollout
OpenKore x12  start.exe   WS sum 400.1 MB (27.6–47.8 per worker, median ~31) ; PM sum 1718.5 MB

TOTAL_RO_STACK_WORKING_SET_MB   = 504.5 (incl. mysqld; excludes dashboard)
TOTAL_RO_STACK_PRIVATE_MEMORY_MB = 6716.9 (map 468.7 + char 11.6 + login 7.8 + mysqld 4565.1 + OpenKore 1718.5)
OPENKORE_ONLY_WORKING_SET_MB    = 400.1
OPENKORE_ONLY_PRIVATE_MEMORY_MB = 1718.5
RAM_BEFORE_SAMPLE_COUNT         = 3 (>=3)
```

## E. Latency BEFORE — not captured

The matched latency harness (UI5 freshness; position→Web; command→authoritative; command→Web) was not run in
this pass; method must be fixed and run BEFORE the rollout so AFTER can repeat it identically. Historical
OpenKore-era UI5 reference (min ~2 ms / median ~132 ms / max ~314 ms) is retained separately and must NOT
substitute for a matched baseline unless methodology is proven identical.

## F. Process-exit acceptance (to execute later)

```
OPENKORE_PROCESS_COUNT = 0 ; OPENKORE_WORKER_PROCESS_COUNT = 0
PRODUCTION_CMD_CREATED = 0 ; PRODUCTION_RESULT_CREATED = 0
PRODUCTION_STATUS_JSON_REQUIRED = NO ; PRODUCTION_STARTWORKER_REACHABLE = 0 ; DUAL_AUTHORITY = 0
SERVER_AGENT production flows healthy
```

## G/H. AFTER method (fixed now)

Stop all 12 OpenKore workers, wait an explicit settle period (>=120 s), then re-sample with the SAME process
enumeration, sample count (3), cadence (5 s), Working Set and Private Memory definitions; then repeat the
identical latency tests. Compute saved MB/% from medians, never from a single transient sample.

## I. Rollback plan

```
ROLLBACK_TRIGGER          = any SERVER_AGENT native flow failure, dual authority, or process-count nonzero after rollout
ROLLBACK_WEB_ARTIFACT     = restore production dashboard.mjs FD5CFD4A… (pre-gate) or the accepted pre-Exit web artifact
ROLLBACK_MAP_SERVER       = restore map-server.exe 99C3DB11… (binary swap during a bounded map-only restart)
ROLLBACK_COMMAND_CONTRACT = restore conf/persistent_agent_commands.json (484DB7AF… if unchanged)
ROLLBACK_CONFIG           = restore stack.config.psd1 allowlists + env projection
ROLLBACK_DB_MIGRATION_POLICY = ADDITIVE ONLY — 001..006 need no destructive reversal; SERVER_AGENT state rows
                              remain readable by the pre-Exit PA binary
ROLLBACK_PROCESS_ORDER    = (1) stop Exit dashboard, (2) restore dashboard artifact, (3) map-only restart with
                              restored map-server, (4) restore config, (5) verify login/char/map/dashboard health,
                              (6) verify no dual authority, (7) leave SERVER_AGENT-owned characters as-is (they are
                              readable by the prior PA binary) or release to OPENKORE if required
```

Characters already SERVER_AGENT-owned are NOT destroyed by rollback: ownership rows are additive and the
prior PA binary understands OPENKORE/SERVER_AGENT ownership states; rollback does not force re-claim.

## J. Deployment order (do not execute yet)

1 final safety gate → 2 additive DB migrations (already present) → 3 Web/dashboard artifact (Exit 0b5e3e0)
→ 4 map-server/native artifact (must be built from integrated PA lineage) → 5 controlled map-only restart
→ 6 SERVER_AGENT ownership validation → 7 stop 12 OpenKore workers → 8 prove process count 0
→ 9 functional smoke → 10 settle (>=120 s) → 11 RAM AFTER → 12 latency AFTER → 13 final removal decision

## K. Post-rollout smoke plan

Web state/read model; first-job native bounded step; NPC dialog; inventory/item mutation; automation/farm;
navigation; supply/survival; second-job public CLOSED_TEST gate. No long production quests.

## L. Decision rule

`OPENKORE_REMOVED` only after actual production rollout proves all process/IPC/status.json/dual-authority
zeroes, SERVER_AGENT smoke PASS, RAM and latency before/after documented, and rollback known. Until then
`OPENKORE_EXIT_HARD_GATE_READY = YES`, `OPENKORE_REMOVED = NO`.
