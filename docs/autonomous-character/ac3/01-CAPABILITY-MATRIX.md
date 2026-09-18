# AC3 Phase A — Capability Matrix

`PRE_IMPLEMENTATION_REUSE_GATE = PASS` (no new subsystem: the adapter reuses the
accepted PA command contract, AC2 autonomy/ledger/reducer/scheduler and AC1R
types; the only new code is the intent boundary itself).

Method: audited the accepted PA source (read-only) at
`.tmp-pa-gate3-live-status-integration-v1` @ `ba0e443` and its single source of
truth `conf/persistent_agent_commands.json` (contractVersion 1). Every
`CURRENT_PA_CAPABILITY` below is a real admitted action. Nothing is invented to
make a row pass.

PA admitted actions: `claim_agent`, `release_agent`, `start_farm`,
`start_navigation`, `talk_to_npc`, `dialog_next`, `dialog_select`,
`dialog_close`, `service_shop_buy`, `service_shop_sell`,
`service_storage_deposit`, `service_storage_withdraw`, `service_save_point`,
`service_transport`, `start_quest`, `start_quest_sequence`, `cancel_task`,
`stop`, `stop_farm`.

Known PA facts that drive the decisions:

- `start_farm` requires caller-supplied `targetMap` + `mobId`; PA never selects
  a farm map/mob. It then owns combat, loot, supply, survival and death
  recovery (`persistent_agent.cpp:843-867`, `:3652-3655`, `:1810-1868`,
  `:2587-2744`).
- `start_navigation` requires a fully-specified route array (1..16 steps of
  `{map,x,y,portalTo}`); there is no server-side goal->route planner
  (`conf/persistent_agent_commands.json:100-116`, `persistent_agent.cpp:910-940`).
- There is **no** butterfly-wing / return-to-save-point / teleport command. PA
  itself returns to town for supply/death using env-configured explicit routes
  of exactly the `start_navigation` shape (`persistent_agent.cpp:482-484`,
  `:777-785`, `:2209-2252`).
- `start_quest` is genuinely authoritative (native dialog + native `quest` row
  checkpoint + reward delta verification), not a stub
  (`persistent_agent.cpp:3926-3941`, `:4723-4874`).
- There is **no** party, friend, chat, assist or invite command.

## Matrix

| ACTION | REQUIRED_PA_CAPABILITIES | CURRENT_CAPABILITIES | MISSING_PA_CAPABILITIES | WORLD_DATA_REQUIRED | SOCIAL_DATA_REQUIRED | SAFE_TO_IMPLEMENT_NOW | FEASIBILITY_DECISION |
| --- | --- | --- | --- | --- | --- | --- | --- |
| SOLO_FARM | start_navigation, start_farm, cancel_task | all present | none | farm zone catalog (logical -> `{targetMap,mobId}`), PA farm map/mob allowlist, route when elsewhere | none | YES | **PASS** |
| SEEK_PARTY | (none exist) | none | party formation/invite/state | none | party roster / nearby partners | NO | **BLOCKED** |
| JOIN_FRIEND | (none exist) | none | party join | none | friend list + reachability | NO | **BLOCKED** |
| HELP_NEARBY | (none exist) | none | assist/party | none | nearby-ally distress feed | NO | **BLOCKED** |
| QUEST | start_quest, start_quest_sequence, talk_to_npc, start_navigation, cancel_task | all present | none (execution) | quest selection policy + quest profile snapshot | none | NO | **DEFER** |
| EXPLORE | start_navigation, cancel_task | all present | none (execution) | world-map graph/frontier, safe destination policy, route | none | NO | **DEFER** |
| EARN_MONEY | service_shop_sell, start_farm, cancel_task | all present | none (execution) | none | none | NO | **DEFER** |
| RETURN_TOWN | start_navigation, service_transport, cancel_task | all present | none | logical town -> explicit route catalog, service NPC coords | none | YES | **PASS** |
| SOCIALIZE | (none exist) | none | conversation/emote/chat transport | none | chat transport | NO | **BLOCKED** |
| IDLE_PERSONAL_TIME | stop, cancel_task | all present | none | none | none | YES | **PASS** |

`ACTION_CAPABILITY_MATRIX` in
`game/autonomous-character/intent/capability-matrix.ts` is the executable copy of
this table; `capability-matrix.test.ts` asserts it covers the AC1R action set
exactly and that no PASS row has a missing PA capability.

## Why QUEST / EXPLORE / EARN_MONEY are DEFER, not forced PASS

- **QUEST** — PA execution is authoritative, but AC3 has no authoritative
  AC-side quest selection/objective policy, and the OpenKore Exit quest
  migration is not accepted complete. A forced PASS would encode a guessed quest.
- **EXPLORE** — the objective explicitly says this must not become random map
  wandering. Safe destination selection needs a world-map graph; the AC-side
  world route planner is a separate, unmerged lineage and PA has no goal planner.
- **EARN_MONEY** — "farm more" is not an economic strategy. No price floors,
  sell/keep policy or market model exists.

## Why the three PASS rows are honest

- **SOLO_FARM** — adapter resolves the logical zone into `start_farm` arguments
  and, if the character is elsewhere, a `start_navigation` step. Preparation of
  that world data is declared and injected (`DestinationCatalog`); the default
  policy is empty, so an unpopulated runtime defers rather than guesses.
- **RETURN_TOWN** — adapter emits a `start_navigation` route. The PA supply/death
  loops already consume routes of exactly this shape, so this is reuse, not a
  new executor. If no route exists the intent defers.
- **IDLE_PERSONAL_TIME** — adapter drives PA to `PERSISTENT_IDLE` with `stop`
  (tolerating the benign `invalid_transition` when already idle) or no-ops.

## Runtime gate

`feasibility !== 'PASS'` is rejected at submit time with
`CAPABILITY_NOT_PASS` (DEFER) or `CAPABILITY_BLOCKED` (BLOCKED). The adapter
cannot dispatch a non-PASS action.
