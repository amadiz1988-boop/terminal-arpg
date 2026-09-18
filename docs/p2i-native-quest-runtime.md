# P2I — Native Quest Runtime (OpenKore Exit)

WORKLINE_ID: `P2I-NATIVE-QUEST-RUNTIME`

Accepted source base:

- SERVER_AGENT / rAthena base: `ddbf249426ad6b8b3274e8071430fb51d7481c9c` (P2H, includes P2B/P2C/P2D/P2F/P2G/P2H).
- Player-Web base: `70bf5516bfc0e2251882bc9d1ec9d5d9fdbacf92` (P2H web).

Goal: move the six remaining Player-Web Quest Runtime actions off the
OpenKore `.pending`/`.cmd`/`.result` transport and onto the canonical
`persistent_agent_command` → SERVER_AGENT → native rAthena path, without
changing product interaction policy and without a silent OpenKore fallback.

This document is the workline record. It deliberately separates what is
implemented and statically verified from what still lacks an isolated runtime
proof.

---

## PRE_IMPLEMENTATION_REUSE_GATE = PASS

Audit order and findings:

1. **Current Quest Runtime** — `ops/ro-stack/quest-runtime/`. `QuestRuntimeService`
   (`service.mjs`) orchestrates store, `authorityReader` and
   `authoritativeCommitters`. `JobQuestService` (`job-quest-service.mjs`) drives
   adapters and dispatches objectives through a `bridge`. All four adapters
   (`assassin/rogue/knight/crusader`) already reconcile **from authority**
   (`reconcileState(state, authority)`), so orchestration is authority-driven.
2. **Current job adapters** — adapters resolve objectives `SERVER_COMMAND`,
   `GO_MAP`, `NO_KILL_ROUTE`, `SUPPLY` and expose `finalCommit.command`
   (`terminal_<job>_sync`). Job-specific sequences are correctly kept in the
   adapters.
3. **Existing SERVER_AGENT quest actions** — `conf/persistent_agent_commands.json`
   already declares `start_quest`, `start_quest_sequence`, `talk_to_npc`,
   `dialog_next`, `dialog_select`, `dialog_close`, `service_status_reset`, plus
   `start_navigation`. The Eden Course A equipment-12 slice already runs fully
   native through `start_quest_sequence`.
4. **P2H native NPC/dialog bridge** — `src/map/persistent_agent.cpp`
   (`process_talk_to_npc`, `process_dialog_*`, `npc_scriptcont`) plus
   `persistent_agent_live_dialog` and `/api/npc-dialog`. Reused unchanged.
5. **rAthena native quest/job/script mechanics** — `quest.cpp` (`quest_add`,
   `quest_check`, `quest_update_status`), the official `npc/jobs/**` scripts, and
   the server-authoritative `terminal_*` / `web_*` bound commands in
   `ops/ro-stack/templates/`. These remain the sole mutation authority.
6. **Accepted second-job vertical slices** — Assassin/Rogue/Knight/Crusader
   adapters, services and fixtures already exist and are reused.
7. **OpenKore Quest Runtime (REFERENCE_ONLY)** — `ops/ro-stack/openkore-plugins/status-export/status-export.pl`:
   `quest_runtime_apply` (Objective executor), `job_route`/`job_talk`/`job_resume`
   (first job), `onboarding_resume`, `eden_join`, `eden_equipment12/26/40`,
   `quest_server_command` (job stage / commit).

Decision: **REUSE + one bounded addition.** No Quest Runtime rebuild. The only
new Persistent Agent primitive is a generic server-command executor
(`run_server_command`), which is the direct native replacement for OpenKore's
`quest_server_command` / `SERVER_COMMAND` objective execution. Job-specific
command names stay in the Quest Runtime adapters.

---

## PHASE A — QUEST ACTION MATRIX

| FEATURE | WEB_UI_ENTRY | API | CURRENT_OPENKORE_ACTION | CURRENT_OPENKORE_ROLE | EXISTING_QUEST_RUNTIME_LOGIC | EXISTING_PA_CAPABILITY | RATHENA_AUTHORITY | MISSING_BRIDGE | REUSE_DECISION | FEASIBILITY |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| FIRST_JOB_ROUTE_APPLY | Job change window | `POST /api/job-change` (`route`/`talk`/`next`/`select`/`close`) + `/api/npc-dialog` | `job_route`, `job_talk` | Walk to academy NPC; open/advance dialog | none (not in Quest Runtime) | `start_navigation`, `talk_to_npc`, `dialog_next/select/close` | `iz_ac01` 學院結業導師#terminal script (`jobchange`) | Cross-map route to `iz_ac01 (60,67)` + CJK NPC name plumbing + native dialog sequencing | REUSE primitives; port `%job_routes` content and relax NPC-name validation | DEFER (bounded) |
| JOB_TALK_RESUME | Job change window | `POST /api/job-change` (`resume`) | `job_resume` | Return to recommended grind map / resume dialog | none | `start_navigation` | grind maps `prt_fild08` / `moc_fild11` / `pay_dun00` | Resume target resolution is in the OpenKore plugin (`job_resume_target`) | REUSE `start_navigation` after content port | DEFER (bounded) |
| ONBOARDING_RESUME | Novice onboarding | `POST /api/onboarding/resume` | `onboarding_resume` | OpenKore AI resumes the novice chain | progress read via `queryOnboardingProgress` only | `run_server_command` (new) | `#terminal_onboarding_recovery::OnResume` (`terminal_onboarding_resume`) | none — the bound command already owns the checkpoint decision | REUSE bound command via `run_server_command` | PASS (source); runtime proof pending |
| EDEN_TASK (member / 12 / 26 / 40) | Eden journey | `POST /api/eden/enroll`, `POST /api/eden/task` | `eden_join`, `eden_equipment12`, `eden_equipment26`, `eden_equipment40` | OpenKore AI drives official Eden NPCs | `eden_course_a_v1` sequence (equipment 12) | `start_quest_sequence` (12) | `npc/eden/**` official scripts | member / 26 / 40 sequences are not expressed as native sequences | REUSE sequence engine; port remaining chains | EDEN_12 PASS (native, prior); EDEN_26/40 DEFER (bounded) |
| JOB_QUEST_STAGE_ACTION | Second-job quest UI | `POST /api/quest-runtime/job-action` | `quest_runtime_apply` (objectives) | Executes `SERVER_COMMAND` / `GO_MAP` / `NO_KILL_ROUTE` / `SUPPLY` | adapter `applyAction`/`reconcileState` | `run_server_command`, `start_navigation`; no native no-kill/trial primitive | `terminal_<job>_sync` bound scripts + official quest state | native no-kill/trial/route-threat executor | REUSE for `SERVER_COMMAND`; fail closed otherwise | PARTIAL → CAPABILITY_BLOCKED |
| JOB_COMMIT | Second-job quest UI | `POST /api/quest-runtime/job-commit` | `quest_server_command` | Runs `terminal_<job>_sync commit` | `QuestRuntimeService.commit` + `createAuthoritativeJobChangeCommitter` | `run_server_command` (new) | `terminal_<job>_sync` → `Job_Change`, rewards, quest completion | none — bounded command allowlist + revision CAS | REUSE bound command via `run_server_command` | PASS (source); runtime proof pending |

`DEFER` rows are bounded capability gaps, not architecture gaps: each fails
explicitly for SERVER_AGENT and keeps the OpenKore path only for OPENKORE-owned
characters.

---

## IMPLEMENTATION

### Persistent Agent (rAthena)

New generic execution primitive `run_server_command`:

- `conf/persistent_agent_commands.json`: strict payload `{ command: string,
  arguments?: string }`, category `quest`, dispatcher `process_run_server_command`.
- `src/map/persistent_agent.cpp`:
  - server-side allowlist `PERSISTENT_AGENT_SERVER_COMMANDS` (comma separated);
  - payload/argument validation (`[a-z][a-z0-9_]{0,30}`, ≤16 safe tokens);
  - requires the name to resolve to a **player-level bound NPC command**
    (`get_atcommandbind_byname`, `level == 0`) — the same path a player uses;
  - ownership/resident/revision CAS through the accepted shared guard
    `resident_player_mutation_runtime` + `persistent_agent_state_begin_player_mutation_command`;
  - executes via native `is_atcommand`, then `pc_makesavestatus` / `chrif_save`;
  - the bound script is the only mutator and revalidates the persisted
    `web_quest_runtime` phase itself, so duplicate/out-of-phase commands are
    native no-ops.

The primitive is generic: it knows no job, quest, item or Zeny rule.

### Player Web

- `ops/ro-stack/quest-runtime/server-agent-bridge.mjs` (new):
  `ServerAgentQuestBridge` translates a resolved objective into
  `run_server_command` / `start_navigation` and enqueues it at the authoritative
  agent revision. `translateQuestObjective` fails closed
  (`QUEST_OBJECTIVE_NOT_NATIVE` / `QUEST_GO_MAP_THREAT_POLICY_NOT_NATIVE`) for
  objectives with no native primitive.
- `ops/ro-stack/dashboard.mjs`:
  - controller-aware `questRuntimeDispatchBridge`: SERVER_AGENT → native bridge;
    OPENKORE → incumbent file bridge; unknown schema → incumbent;
  - `sendQuestCommitCommand`: native `run_server_command` for SERVER_AGENT, legacy
    `quest_server_command` for OPENKORE, explicit 503 when agent status is
    unreadable;
  - `queueOnboardingResume`: native `terminal_onboarding_resume` for SERVER_AGENT;
  - `queueJobChangeAction` / `queueEdenEnrollment` / `queueEdenTask` fallback
    paths now call `assertNotServerAgentOpenKoreFallback`, so a SERVER_AGENT
    character can never be turned into an OpenKore worker for these actions.

### Idempotency

- Web: `idempotencyKey` / command id; `persistent_agent_command` `INSERT IGNORE`
  + payload-hash equality check; Quest Runtime `claimCommit` CAS.
- Server: expected-revision CAS; bound scripts gate on `web_quest_runtime` phase
  and native quest state, so a duplicate `commit` cannot double-change job,
  double-grant reward, or double-spend Zeny.

### Player-manual critical steps

Unchanged. The native path does not add any automation: the academy graduation
requires the player's explicit `select("完成結業。:…")`; quiz/choice/trial stages
remain adapter-driven; `JOB_COMMIT` stays behind the adapter's
`finalCommit.validate` and the UI confirmation. No previously manual step is
silently automated.

### No silent OpenKore fallback

For SERVER_AGENT characters: native path or explicit failure. `startWorker` is
not reachable from any of the six actions for SERVER_AGENT.

---

## VERIFICATION STATUS

| Check | Result |
| --- | --- |
| `tools/pa-command-contract/build-and-test-pa-contract.ps1` | PASS — `PA_COMMAND_CONTRACT_PASS cases=66` (includes 6 new `run_server_command` cases) |
| `cl /c src/map/persistent_agent.cpp` (Release defines, map-server include set) | PASS — no errors |
| `node --check` on `dashboard.mjs`, `server-agent-bridge.mjs`, `job-adapter-contract.mjs` | PASS |
| Bridge translation/enqueue unit logic (plain node assertions) | PASS — `SERVER_AGENT_QUEST_BRIDGE_UNIT_PASS` |
| Full map-server link + isolated runtime acceptance | NOT RUN in this session |

The isolated runtime acceptance required by PART K (1 first-job flow action,
onboarding resume, Eden variants, one job-quest stage, one manual dialog/exam,
one authoritative job commit, restart/resume) is **not run**. No
`OPENKORE_DEPENDENT_AFTER` reduction may be claimed from source change alone:
source presence is not capability completion.

---

## P2E DELTA (bounded, source-based)

```
FIRST_JOB_ROUTE_APPLY = CAPABILITY_BLOCKED (native route/dialog content not ported)
JOB_TALK_RESUME       = CAPABILITY_BLOCKED (resume target content not ported)
ONBOARDING_RESUME     = SOURCE_COMPLETE, RUNTIME_NOT_RUN
EDEN_TASK             = EDEN_12 PASS(native, prior); EDEN_26 CAPABILITY_BLOCKED; EDEN_40 CAPABILITY_BLOCKED
JOB_QUEST_STAGE_ACTION= PARTIAL (SERVER_COMMAND native), TRIALS CAPABILITY_BLOCKED
JOB_COMMIT            = SOURCE_COMPLETE, RUNTIME_NOT_RUN

OPENKORE_DEPENDENT_BEFORE = 10
OPENKORE_DEPENDENT_AFTER  = 10  (not reduced: no runtime proof)
UNKNOWN_TRANSPORT_COUNT   = 0
```

---

## FINAL DECISION

`P2I_QUEST_CAPABILITY_BLOCKER`

The architecture is sound and the missing transport bridge (`run_server_command`)
now exists and is statically verified, but three actions have no native
capability yet (first-job route/apply, job talk/resume, Eden 26/40), the job-quest
trial objectives have no native executor, and no isolated runtime proof was run.
Production is untouched.

---

# P2I FOLLOW-UP (P2I-NATIVE-QUEST-RUNTIME, second pass)

This follow-up continues from `PA d9ad0e6` / `WEB 435a60f`. It closes four of the
six P2I rows with isolated runtime proof and leaves two bounded blockers.

## PART 1 — FIRST-JOB ROUTE / TALK CONTENT (NATIVE)

Content was moved out of the OpenKore plugin into canonical Quest Runtime
content; no route table was added to `persistent_agent.cpp`.

- New canonical content `ops/ro-stack/persistent-agent/quest-content/first-job.json`
  (`contentId: first_job_v1`): the ten `%job_routes` entries (`iz_ac01 60,67`),
  the three `job_resume_target` level tiers (`pay_dun00 73,78` /
  `moc_fild11 180,253` / `prt_fild08 170,374`), and the academy identity.
- New validator/resolver `ops/ro-stack/quest-runtime/first-job-content.mjs`
  (strict parse, job coverage, descending exhaustive resume tiers).
- `dashboard.mjs` `queueJobChangeAction` is now controller-aware: SERVER_AGENT
  characters run `start_navigation` / `talk_to_npc` / `dialog_next` /
  `dialog_select` / `dialog_close`; OPENKORE characters keep `job_route` /
  `job_talk` / `npc_next` / `npc_select` / `npc_close`; unreadable agent status
  fails closed with 503. Eligibility and the creation-time job lock are checked
  before controller routing for both transports.

### CJK NPC identity resolution

`學院結業導師#terminal` is 33 UTF-8 bytes, above the Persistent Agent's 31-byte
NPC identity bound, and the native dialog payload is ASCII-only
(`/^[A-Za-z0-9_]{1,31}$/`). Rather than widen the byte bound or add a generic
Unicode workaround, the content adds a stable ASCII `duplicate()` alias in
`templates/terminal_academy_job_change.txt`:

```
iz_ac01,60,67,3	duplicate(學院結業導師#terminal)	terminal_academy_guide	4_F_01
```

The original CJK script remains the sole owner of graduation, rewards and
`jobchange`; the alias is addressed only by the transport.

## PART 2 — EDEN 26/40 CONTENT

Audited both the OpenKore reference and the native rAthena scripts
(`npc/re/quests/eden/eden_quests.txt`, `eden_common.txt`, `db/re/quest_db.yml`).

- The native NPC scripts already implement both chains and membership: equipment26
  `7138→7139→7140→7141` (Skeleton 15 / Poporing 10 on `pay_dun00`), equipment40
  `7147→7148→7149→7150→7151` (Orc Baby / Orc Warrior / Orc Lady, 10 each on
  `gef_fild10`), accept/report via `Instructor Boya#para01`, field mentors
  `Eden Member Karl#para05` / `Eden Member Hooksha`, reward via
  `Administrator Michael`. Membership is a distinct item-based mutation
  (`getitem 22508` at `Secretary Lime Evenor`), only guarded by, never folded
  into, the equipment chains.
- Portable content (quest ids, mob ids, counts, NPC coords, fixed menu indices,
  reward item sets, level gates) is available. **Not portable verbatim:** the
  cross-map route waypoint arrays. The OpenKore plugin used live pathfinding, and
  the native sequence engine requires explicit `route` waypoints for
  `GO_NPC`/`GO_MAP` (`persistent_agent.cpp:1561-1586`), which do not exist in any
  canonical source for 26/40.
- Result: `EDEN_12 = existing native`; `EDEN_26`/`EDEN_40` remain **OPEN**. The
  bounded next step is either a live waypoint capture or a generic
  destination-resolved sequence navigation mode (NAV4 already paths cross-map);
  neither was implemented to avoid an unproven architecture change.

## PART 3 — JOB-QUEST OBJECTIVE EXECUTOR AUDIT

Bounded reuse audit (no new objective executor added in this pass):

| Objective | Existing implementation | Reuseable | Missing delta | Decision |
| --- | --- | --- | --- | --- |
| `NO_KILL_ROUTE` | Adapters (`assassin-adapter.mjs:427`, `crusader-adapter.mjs:114`); PA `start_navigation` + `run_server_command`; PA only attacks in the farm tick, so a navigating agent does not retaliate | PARTIAL | Bridge translation + a generic hostile-avoid/reroute policy on `start_navigation` | MINIMAL_GENERIC_EXTENSION |
| threat-avoid `GO_MAP` | `rogue-adapter.mjs:493`; bridge fails closed at `server-agent-bridge.mjs:124-133`; PA has no threat scan | PARTIAL | `blockedThreatRange`/`unavoidableThreatPolicy` field + nav-tick scan/reroute | MINIMAL_GENERIC_EXTENSION |
| `SUPPLY` | Adapters; PA `service_shop_buy`/`service_transport`/`start_navigation`; P2B `handle_supply` is farm-bound (`persistent_agent.cpp:3133`, called only from the farm tick) | PARTIAL | Bridge translation to existing service/nav primitives + quest-scoped orchestration | MINIMAL_GENERIC_EXTENSION |

PA has no combat-suppression/no-kill/threat-avoidance primitive, and the native
`combatPolicy` carried in the command is not consumed. These three remain **OPEN**.

## PART 6 — ISOLATED BUILD

`rAthena.sln` (`Release|x64`, VS 2022 BuildTools) builds clean with the P2I
`run_server_command` primitive. Prepared map-server SHA-256:
`7CE30EE7EFC19CCA4D1659A771462720161802ECCF3E98C3A3BF882350D8F177`.

## PARTS 4/5/7/9 — ISOLATED RUNTIME ACCEPTANCE

Harness: `.tmp-pa-iso-runtime/p2i-native-quest-runtime-run.ps1` (isolated
candidate `candidate-v1-p2i`, DB `test_web_canary`, ports 6900/6121/5121, DB
guard + production-port assertion). Each scenario is a real rAthena mutation;
fixtures only set legitimate preconditions.

| Proof | Result | Evidence |
| --- | --- | --- |
| FIRST_JOB_ROUTE_APPLY / JOB_TALK_RESUME | PASS | `start_navigation` → `DESTINATION_REACHED`; `talk_to_npc terminal_academy_guide` → `NPC_DIALOG_OPEN`; 2×`dialog_next` → `NPC_WAIT_MENU`; `dialog_select 1` → `class 0→1` (Swordman). `npc=terminal_academy_guide` confirms the ASCII alias; no CJK identity was sent. |
| ONBOARDING_RESUME | PASS | `run_server_command terminal_onboarding_resume` → `SERVER_COMMAND_CONFIRMED`; `last_map prontera→iz_int` from the first legitimate checkpoint. |
| JOB_COMMIT | PASS | `run_server_command terminal_assassin_sync commit` → `class 6→12`, quest `8007→8008` COMPLETE, Frozen Heart `1008` consumed once. |
| JOB_COMMIT_IDEMPOTENCY (duplicate/retry) | PASS | Two further identical commands: class stays 12, item stays 0, quest stays COMPLETE — no double Job Change, reward or checkpoint. |
| EDEN_12 / EDEN_26 / EDEN_40 | NOT RUN | EDEN_26/40 content blocked (Part 2). |
| NO_KILL_ROUTE / threat-avoid GO_MAP / SUPPLY | NOT RUN | objective executors not implemented (Part 3). |

All scenarios: `OPENKORE_CONTROLLER_COUNT = 0`, `DUAL_AUTHORITY = 0`, cleanup
PASS, production ports still up. The Web→bridge translation for commit is
covered by `tests/ops/server-agent-quest-bridge.test.ts`; the live proofs exercise
the canonical `persistent_agent_command` transport and native execution.

## PART 10 — SERVER_AGENT FALLBACKS

For the two migrated Eden-adjacent paths above, a SERVER_AGENT character cannot
reach `startWorker`; `assertNotServerAgentOpenKoreFallback` still guards the
unmigrated Eden membership / Eden 26/40 handlers, so they fail explicitly (501)
rather than spawning OpenKore. `QUEST_SERVER_AGENT_OPENKORE_FALLBACK = 0`.

## FOLLOW-UP DELTA

```
FIRST_JOB_ROUTE_CONTENT_NATIVE = YES
JOB_TALK_RESUME_CONTENT_NATIVE = YES
CJK_NPC_IDENTITY_RESOLUTION     = ASCII duplicate alias (terminal_academy_guide)

EDEN_12 = existing native;  EDEN_26 = OPEN;  EDEN_40 = OPEN
NO_KILL_ROUTE_EXECUTOR   = OPEN (reuse audit: MINIMAL_GENERIC_EXTENSION)
THREAT_AVOID_GO_MAP      = OPEN (reuse audit: MINIMAL_GENERIC_EXTENSION)
SUPPLY_PREREQUISITE      = OPEN (reuse audit: MINIMAL_GENERIC_EXTENSION)

FIRST_JOB_ROUTE_APPLY = CLOSED
JOB_TALK_RESUME       = CLOSED
ONBOARDING_RESUME     = CLOSED
EDEN_TASK             = OPEN  (EDEN_12 native; 26/40 content blocked)
JOB_QUEST_STAGE_ACTION = OPEN (SERVER_COMMAND already native; trials blocked)
JOB_COMMIT            = CLOSED

P2E_OPENKORE_DEPENDENT_BEFORE = 10
P2E_OPENKORE_DEPENDENT_AFTER  = 6
UNKNOWN_TRANSPORT_COUNT       = 0
```

## FINAL DECISION (FOLLOW-UP)

`P2I_QUEST_CAPABILITY_BLOCKER`

Four of six P2I rows are now closed with isolated runtime proof. The remaining
two are bounded capability gaps (Eden 26/40 route content; no-kill/threat/supply
native executor), not architecture gaps. Production is untouched.

---

# P2I FINAL CAPABILITY FOLLOW-UP (third pass)

Continues from `PA 87ad8b2` / `WEB c19ee3e`. Closes the Assassin persisted-state
defect and proves restart/resume. Eden 26/40 route content and the three generic
objective executors remain OPEN; no transport redesign and no job-specific PA
logic was added.

## C — ASSASSIN VARIABLE-NAME DEFECT (FIXED)

`terminal_assassin_precision_active` is 33 characters, above rAthena's 32-char
variable-name limit, so it raised
`set_reg: Variable name length is too long ... sz=34` and was never persisted.

```
OLD_ASSASSIN_VARIABLE = terminal_assassin_precision_active   (33 chars)
NEW_ASSASSIN_VARIABLE = terminal_assassin_precision          (27 chars)
ALL_REFERENCES_UPDATED = YES
SET_REG_ERROR_AFTER_FIX = NO
```

References updated (repo-wide search over non-generated sources):

| File | Lines | Role |
| --- | --- | --- |
| `ops/ro-stack/templates/terminal_assassin_web.txt` | 96, 193 | native script set; unchanged semantics (1 on `precision_start`, 0 on `commit`) |
| `ops/ro-stack/quest-runtime/assassin-adapter.mjs` | 148 | `ASSASSIN_SOURCE.variables` authority manifest |

No read site was removed or added; the flag is still set/cleared at the same
points, so restart/resume semantics are preserved. Live re-run of JOB_COMMIT:
`set_reg_errors = 0`, `set_reg_error_after_fix = NO`, job change still exactly
once.

## D — RESTART / RESUME (PASS)

Isolated `restart` scenario (`tools/p2i-native-quest-runtime/run-p2i-native-quest-acceptance.ps1`)
on the second-job Assassin path, whose continuation depends on persisted state
(`web_quest_runtime` phase, quest 8007, Frozen Heart 1008, char vars):

1. Fixture a legitimate `FINAL_READY` checkpoint and persisted SERVER_AGENT
   ownership; agent auto-loads (`IDLE_READY`).
2. Capture checkpoint: `class=6`, item `1008=1`, quest `8007` ACTIVE, phase
   `FINAL_READY`.
3. Interrupt: release ownership, stop the isolated map-server, restart it.
4. Restore: re-engage the agent; the checkpoint is byte-for-byte preserved
   (same class/item/quest/phase) — no replay of earlier stages.
5. Continue: `run_server_command terminal_assassin_sync commit` → `class 6→12`,
   item `1008` consumed once, quest `8008` COMPLETE.

`QUEST_RESTART_RESUME = PASS`; `OPENKORE_CONTROLLER_COUNT = 0`,
`DUAL_AUTHORITY = 0`.

## A / B — REMAINING OPEN (no new implementation this pass)

**A — Eden 26/40 route content.** Reuse audit before adding any route data:

1. NAV4 native navigation (`start_navigation`, `walk_exact_path`): execution
   engine exists; it consumes explicit routes.
2. PA scripted transport route source (`eden-course-a.json`): contains
   `moc_para01`/`moc_fild11` waypoints only.
3. Portal graph / portal tables (`openkore/tables/portals.txt`,
   `buildPhysicalMapGraph`): usable to compute inter-map hops, but not yet
   compiled into per-step waypoint arrays.
4. Accepted Eden12 content: covers `7128-7132` only.
5. rAthena map/NPC/warp scripts: warp coordinates exist, not a routable route.
6. OpenKore routes (last reference): dynamic `move` only; no static waypoints.

No new route segment was authored, so no provenance table is claimed. The
bounded next step is to compile portal-graph hops + warp targets into canonical
route waypoints (or add a generic destination-resolved sequence navigation step).

**B — Objective executors.** The bounded reuse audit from the previous pass
stands: `NO_KILL_ROUTE`, threat-avoid `GO_MAP` and `SUPPLY` are each
`MINIMAL_GENERIC_EXTENSION` over existing navigation / `service_*` /
`run_server_command` primitives. Not implemented this pass; no job-specific PA
action was added.

## DELTA

```
OLD_ASSASSIN_VARIABLE = terminal_assassin_precision_active
NEW_ASSASSIN_VARIABLE = terminal_assassin_precision
SET_REG_ERROR_AFTER_FIX = NO
QUEST_RESTART_RESUME = PASS

EDEN_26 = OPEN   EDEN_40 = OPEN
NO_KILL_ROUTE_EXECUTOR = OPEN
THREAT_AVOID_GO_MAP_EXECUTOR = OPEN
SUPPLY_PREREQUISITE_EXECUTOR = OPEN
EDEN_TASK = OPEN
JOB_QUEST_STAGE_ACTION = OPEN

OPENKORE_CONTROLLER_COUNT_DURING_PROOF = 0
DUAL_AUTHORITY = 0
UNKNOWN_TRANSPORT_COUNT = 0

P2E_OPENKORE_DEPENDENT_BEFORE = 6
P2E_OPENKORE_DEPENDENT_AFTER  = 6
```

## FINAL DECISION (THIRD PASS)

`P2I_QUEST_CAPABILITY_BLOCKER`

The Assassin defect is fixed and restart/resume is proven; Eden 26/40 route
content and the three generic objective executors remain bounded OPEN. No
production change.

---

# P2I BOUNDED FOLLOW-UP A — EDEN 26/40 ROUTE CONTENT

Continues from `PA e31b55f` / `WEB 6ccee06`. Scope limited to Eden 26/40
canonical cross-map route content. No objective executor, no transport redesign,
no production change.

## REUSE AUDIT (before any data was authored)

1. NAV4 execution engine: `start_navigation` accepts `route[] {map,x,y,portalTo}`.
2. PA scripted transport: `persistent-agent/map-route.mjs` resolves routes from
   rAthena-owned warp scripts only and is the existing (W4) relocation resolver.
3. rAthena warp/NPC scripts: `npc/re/warps/**`, `npc/scripts_warps.conf`,
   `npc/re/scripts_warps.conf`; Eden HQ transports in
   `npc/re/quests/eden/eden_common.txt`.
4. Eden12 content: `persistent-agent/quest-sequences/eden-course-a.json`.
5. Canonical map/portal data: the same warp scripts (no second graph created).
6. OpenKore: not consulted for routes; `OPENKORE_SOURCE_REQUIRED_AT_RUNTIME = NO`.

## DELIVERED CONTENT

- Generator: `ops/ro-stack/quest-runtime/eden-route-content.mjs` — computes every
  walk segment with `findWarpPath`/`buildRouteSteps`; refuses to emit a walk
  segment it cannot derive (`EDEN_ROUTE_NOT_DERIVABLE`), so no coordinate is
  guessed.
- Generated content: `ops/ro-stack/persistent-agent/quest-content/eden-26-40-routes.json`
  (13 segments, each with provenance and `openKoreSourceRequiredAtRuntime: false`).

Route provenance (every segment):

| Segment | FROM → TO | ROUTE_SOURCE | TRANSPORT/PORTAL IDENTITY | WHY_CANONICAL |
| --- | --- | --- | --- | --- |
| 26_enter_hq | prontera → moc_para01 | `eden_common.txt` | `Eden Teleport Officer#1` (124,76) | native script warp |
| 26_hq_to_payon | moc_para01 → payon | `eden_common.txt` | `#eden_out` menu case 12 (30,10) | native script menu warp |
| 26_payon_to_pay_arche | payon → pay_arche | `npc/re/warps/**` via map-route.mjs | payon(228,330,→pay_arche) | rAthena physical warp |
| 26_pay_arche_to_pay_dun00 | pay_arche → pay_dun00 | `npc/re/warps/**` via map-route.mjs | pay_arche(36,131,→pay_dun00) | rAthena physical warp |
| 26_pay_dun00_to_pay_arche | pay_dun00 → pay_arche | `npc/re/warps/**` via map-route.mjs | pay_dun00(21,186,→pay_arche) | rAthena physical warp |
| 26_pay_arche_to_payon | pay_arche → payon | `npc/re/warps/**` via map-route.mjs | pay_arche(81,18,→payon) | rAthena physical warp |
| 26_return_hq | payon → moc_para01 | `eden_common.txt` | `Eden Teleport Officer#12` (177,111) | native script warp |
| 40_hq_to_geffen | moc_para01 → geffen | `eden_common.txt` | `#eden_out` menu case 3 (30,10) | native script menu warp |
| 40_geffen_to_gef_fild10 | geffen → gef_fild10 | `npc/re/warps/**` via map-route.mjs | geffen(26,119,→gef_fild07) → … 4 hops | rAthena physical warps |
| 40_gef_fild10_to_in_orcs01 | gef_fild10 → in_orcs01 | `npc/re/warps/**` via map-route.mjs | gef_fild10(136,331,→in_orcs01) | rAthena physical warp |
| 40_in_orcs01_to_gef_fild10 | in_orcs01 → gef_fild10 | `npc/re/warps/**` via map-route.mjs | in_orcs01(108,86,→gef_fild10) | rAthena physical warp |
| 40_gef_fild10_to_geffen | gef_fild10 → geffen | `npc/re/warps/**` via map-route.mjs | gef_fild10(251,371,→gef_fild09) → … 4 hops | rAthena physical warps |
| 40_return_hq | geffen → moc_para01 | `eden_common.txt` | `Eden Teleport Officer#3` (132,66) | native script warp |

## MEMBERSHIP

`EDEN_MEMBERSHIP_ROLE = prerequisite represented by authoritative native state
(Eden Group Mark item 6219/22508, `F_HasEdenGroupMark`), granted by a distinct
native NPC transaction (Secretary Lime Evenor `getitem 22508`).`
`SEPARATE_WEB_MUTATION = YES` — equipment26/40 only guard on the mark and never
grant it, so membership is not folded into either chain.

## ISOLATED ACCEPTANCE (route execution)

Isolated stack (`candidate-v1-p2i`, `test_web_canary`, 6900/6121/5121), agent
claimed, `OPENKORE_CONTROLLER_COUNT = 0`, no injected success.

- **EDEN 26 leg PASS**: generated `26_pay_arche_to_pay_dun00` route executed by
  NAV4 → `MAP_TRANSITION_CONFIRMED`, `DESTINATION_REACHED` on `pay_dun00`; return
  route `26_pay_dun00_to_pay_arche` → back on `pay_arche`. `route_cross_map_pass = PASS`.
- **EDEN 40 leg BLOCKED**: outbound `40_gef_fild10_to_in_orcs01` PASS
  (`MAP_TRANSITION_CONFIRMED gef_fild10→in_orcs01`, landed 122,171). The generated
  return segment `40_in_orcs01_to_gef_fild10` selects the canonical warp
  `in_orcs01(108,86)`, but from the outbound landing cell `in_orcs01(122,171)` the
  NAV4 exact path returns `PATH_INVALID` and exhausts retries. `gef_fild10` and
  `in_orcs01` are linked by five redundant canonical warps
  (`npc/re/warps/fields/geffen_fild.txt:56-60`, `npc/warps/dungeons/orcsdun.txt:16-20`);
  the resolver picks a warp per map pair without an in-map reachability or
  reciprocal-warp check, so the chosen return warp is not reachable from the
  landing cell.

Stop condition met: the canonical warp graph is ambiguous for this pair (multiple
authoritative warps to the same destination map with different landing cells), so
no further route data was guessed.

## RESULT

```
EDEN_MEMBERSHIP_ROLE = native-state prerequisite (Eden Group Mark)
SEPARATE_WEB_MUTATION = YES

EDEN_26_ROUTE_PROVENANCE = canonical (7 segments; live round-trip PASS)
EDEN_40_ROUTE_PROVENANCE = canonical (6 segments; outbound PASS, return BLOCKED)

EDEN_26 = BLOCKED   (route leg PASS; native quest-progress acceptance not run)
EDEN_40 = BLOCKED   (redundant-warp reachability; native quest-progress acceptance not run)
EDEN_TASK = OPEN
OPENKORE_CONTROLLER_COUNT = 0
DUAL_AUTHORITY = 0
SERVER_AGENT_OPENKORE_FALLBACK = 0
P2E_OPENKORE_DEPENDENT_BEFORE = 6
P2E_OPENKORE_DEPENDENT_AFTER  = 6
```

Concrete next step: make cross-map route content select a reachable reciprocal
warp pair (or add an in-map reachability check) before re-running the Eden 26/40
native quest-progress acceptance.

## FINAL DECISION (BOUNDED FOLLOW-UP A)

`P2I_EDEN_ROUTE_BLOCKER`

---

# P2I BOUNDED EDEN ROUTE RESOLUTION FOLLOW-UP

Continues from `PA b8cd743` / `WEB 4c67534`. Route resolution fixed; native
quest-progress acceptance still outstanding.

## A/B — GENERIC REDUNDANT-WARP RESOLUTION (PASS)

`src/map/persistent_agent.cpp`:

- `exact_path_reachable(map_data*, sx,sy, tx,ty, cost)` — reachability probe that
  mirrors `walk_exact_path` exactly (same `CELL_CHKNOPASS` predicate, same
  corner-safe A*, same expansion budget). This is the NAV4 walkability source, so
  a candidate is only accepted when the walker that follows can actually reach it.
- `select_navigation_warp(sd, step)` — for a `portalTo` step, enumerates every
  canonical rAthena warp NPC on the current map whose destination map matches,
  scans each warp's trigger rectangle, rejects unreachable candidates, and picks
  the shortest reachable path with a stable identity tie-break
  (`exname`/`name`). No map/quest/job names inside the resolver.
- The navigation tick uses the selected warp's reachable trigger cell instead of
  the statically authored cell; it logs
  `ROUTE_PORTAL_SELECTED ... candidates= reachable= warp= target= cost=` and
  fails with `ROUTE_PORTAL_UNREACHABLE` when no candidate is reachable.
  `navigation_warp` (first-match) is removed.

`ops/ro-stack/persistent-agent/map-route.mjs` gains `listWarpCandidates(graph,
from, to)` (canonical candidate enumeration, stable order) and captures the warp
`name`; `eden-route-content.mjs` records the worst per-hop `candidateCount` as
content provenance. No second navigation graph; OpenKore is not consulted.

## C — GENERIC REGRESSION

| Case | Evidence |
| --- | --- |
| one candidate → unchanged | `pay_arche↔pay_dun00`: `candidates=1 reachable=1 warp=pay005`, route unchanged (live). |
| multiple candidates, one reachable | `in_orcs01→gef_fild10`: `candidates=5 reachable=1 warp=orc002 target=(123,169) cost=44` (live). |
| multiple reachable → deterministic shortest/stable | selection sorts by reachable path cost then warp identity; `listWarpCandidates` test returns `['gef018','gef019']` in trigger-cell order. |
| zero reachable → explicit failure | `ROUTE_PORTAL_UNREACHABLE` (no silent fallback to the first portal). |
| no NAV4 route regression | `scripts/test-persistent-agent-web-map-route.mjs` → `W4 map-route policy: 11/11 passed`. |

## D — EDEN 40 LIVE RETEST (PASS)

Isolated `route` scenario, `P2I_ROUTE=40`, starting legal state `in_orcs01(122,171)`
(the real outbound landing cell), behavior under test = return route resolution +
NAV4 walk + real map transition:

- `ROUTE_PORTAL_SELECTED cid=150071 ... candidates=5 reachable=1 warp=orc002 target=(123,169) cost=44`
- `PORTAL_REACHED in_orcs01 → gef_fild10 (138,329)`, `MAP_TRANSITION_CONFIRMED`
- `DESTINATION_REACHED map=gef_fild10 x=223 y=203`
- `OPENKORE_CONTROLLER_COUNT=0`, `DUAL_AUTHORITY=NO`, production untouched.

No direct position injection; the harness sends the committed route unchanged.

## E — NATIVE QUEST-PROGRESS ACCEPTANCE (NOT RUN)

The route/content/transport layer is now proven for both Eden tiers, but the
authoritative rAthena quest-progress acceptance (native NPC/dialog/script step
producing real quest state for 26 and 40) was not executed in this pass.
`EDEN_26`/`EDEN_40` therefore remain **BLOCKED** at the quest-state gate.

## F — EDEN MEMBERSHIP CLASSIFICATION

The original P2E/Phase-A matrix lists EDEN_TASK as one row whose OpenKore actions
include `eden_join` together with `eden_equipment12/26/40`
(`docs/p2i-native-quest-runtime.md` Phase A), so membership is already counted
inside the EDEN_TASK row.

```
EDEN_MEMBERSHIP_ALREADY_INCLUDED_IN_EDEN_TASK_ROW = YES
CURRENT_WEB_MEMBERSHIP_PATH = POST /api/eden/enroll -> queueEdenEnrollment
CURRENT_TRANSPORT = OpenKore `eden_join` for OPENKORE-owned; explicit 501
                    (assertNotServerAgentOpenKoreFallback) for SERVER_AGENT
SERVER_AGENT_NATIVE_PATH = none wired; primitives exist (talk_to_npc +
                    dialog_select to Secretary Lime Evenor, moc_para01 -> 22508)
OPENKORE_DEPENDENT = YES
```

No classification inconsistency: membership was never counted as a separate row,
so no baseline correction is requested. EDEN_TASK cannot fully close while the
membership transport remains OpenKore-only for SERVER_AGENT.

## RESULT

```
REDUNDANT_WARP_RESOLVER = exact_path_reachable + select_navigation_warp (PA/NAV4)
REACHABILITY_SOURCE = native NAV4 walkability (CELL_CHKNOPASS + A*)
DETERMINISTIC_SELECTION = shortest reachable cost, then warp identity (exname/name)
EDEN_40_RETURN_ROUTE = PASS (4c67534 content + PA resolver)
EDEN_40_SELECTED_WARP = orc002 (in_orcs01 124,171 area; target 123,169)
EDEN_26_NATIVE_QUEST_PROGRESS = NOT RUN
EDEN_40_NATIVE_QUEST_PROGRESS = NOT RUN
EDEN_26 = BLOCKED   EDEN_40 = BLOCKED   EDEN_TASK = OPEN
OPENKORE_CONTROLLER_COUNT = 0   DUAL_AUTHORITY = 0
SERVER_AGENT_OPENKORE_FALLBACK = 0
P2E_OPENKORE_DEPENDENT_BEFORE = 6   P2E_OPENKORE_DEPENDENT_AFTER = 6
```

## FINAL DECISION

`P2I_EDEN_QUEST_STATE_BLOCKER`

---

# PAUSED — CLOSED_TEST HANDOFF (second-job automation)

Product decision: second-job automation is now `CLOSED_TEST` and is **not** an
OpenKore Exit blocker. Work is paused, not continued; the NO_KILL defect is
recorded for a later closed-test continuation. No product changes were made.

## PRODUCT DEFECT (must fix before resuming NO_KILL)

The Assassin adapter advances `NAVIGATING -> RECONCILING` when
`authority.map === currentObjective.map`. This is invalid for a same-map route:
the Assassin no-kill trial starts at `in_moc_16 (87,102)` and its destination is
the Barcardi area `in_moc_16 (87,48)`, so map equality is already true before
any traversal begins. Observed live: `no_kill_start` CONFIRMED and
`ASSIN_Q 3->4`, then `NAVIGATING -> RECONCILING` with
`navigation_start_position == navigation_end_position == in_moc_16:87,102`
(no movement), `ASSIN_Q` stuck at 4, quest `8005` absent.

Required future fix: `NAVIGATING -> RECONCILING` must require authoritative
arrival at/near the objective destination, not same-map equality alone.

## HARNESS DEFECT (must fix before resuming NO_KILL)

The live harness injects `RESTART_MAP` at the first `NAVIGATING` cycle, i.e.
immediately after the navigation command confirms and before traversal progress.
It therefore cancels navigation. Future fix: inject the restart only after
authoritative movement/progress is observed while still `NAVIGATING`.

## CLOSED-TEST SOURCE OF TRUTH

```
EDEN_TASK = CLOSED
NO_KILL_ROUTE = SOURCE_COMPLETE_RUNTIME_BLOCKED
NO_KILL_PRODUCT_BLOCKER = SAME_MAP_ARRIVAL_PREDICATE
NO_KILL_HARNESS_BLOCKER = RESTART_INJECTED_BEFORE_TRAVERSAL_PROGRESS
THREAT_AVOID_GO_MAP = OPEN
SUPPLY_PREREQUISITE = OPEN
SECOND_JOB_PUBLIC_STATUS = CLOSED_TEST
OPENKORE_EXIT_BLOCKING = NO
```

Heads at handoff: PA `66f38fd`, WEB `b83e7ac`. Owned isolated stack stopped
(runner STOP); production and other worklines untouched.
