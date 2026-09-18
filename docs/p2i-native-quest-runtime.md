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
