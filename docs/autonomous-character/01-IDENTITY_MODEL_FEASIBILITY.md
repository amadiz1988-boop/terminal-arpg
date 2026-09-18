# 01 — Identity Model Feasibility

Module 1 of the AC1 Autonomous Character Core.

PURPOSE =
Define a durable character identity model in which `CharacterKind` is a
first-class durable attribute and is NEVER inferred from the controller or the
runtime process. Define the separate runtime/control dimensions `ControlOwner`
and `RuntimeState`.

CURRENT_REUSE =
- Existing Persistent Agent identity is runtime-only: `PersistentAgentRecord`
  (`char_id`, `account_id`, `control_owner`, `ownership_state`, `agent_mode`,
  `runtime_state`). It conflates controller and lifecycle and has no durable
  `CharacterKind`.
- `docs/roadmap/persistent-social-pa-v1.md` requires an initial Social PA
  population but does not define identity.
- Result: no reusable durable character-kind model. Implemented new in
  `game/autonomous-character/identity.ts` and `types.ts`.

DATA_REQUIRED =
```text
character_id            durable
character_kind          HUMAN_PLAYER | AUTONOMOUS_CHARACTER | TEST_CHARACTER
display_name            durable
created_at_in_game_day  durable
control_owner           runtime: NONE | PLAYER_CLIENT | OPENKORE | SERVER_AGENT
runtime_state           runtime: OFFLINE | ONLINE | IDLE | ACTIVE | DEAD | QUARANTINED | RESTARTING
automation_enabled      runtime
last_revision           runtime
```
Durability: `character_kind` persists across login/logout, death,
SERVER_AGENT claim/release, automation start/stop, map change and runtime
restart. `applyRuntimeTransition` cannot mutate identity.

RUNTIME_REQUIRED =
None for AC1. Pure data model. Future persistence (PA/DB) is out of scope; only
schema feasibility is proven.

RISKS =
- Adding `character_kind` to `persistent_agent_*` may require backfill/migration.
  Mitigation: header-only model in AC1, no DB.
- Operators could mistakenly derive kind from the controller. Mitigation:
  `isValidKindControllerPair` documents every valid pair and tests assert that
  `HUMAN_PLAYER + SERVER_AGENT` is valid.

V1_SCOPE =
- `CharacterKind`, `ControlOwner`, `RuntimeState`, `CharacterRecord`.
- Identity and runtime kept as separate records.
- Admin filter groups recorded: `[全部] [真人玩家] [自主角色] [測試角色]`.
- Valid kind/controller pairs documented and tested.

OUT_OF_SCOPE =
- Admin UI implementation (requirement recorded only; read-only recording).
- Database migration.
- Live character creation.

IMPLEMENTATION_HOME =
```text
game/autonomous-character/types.ts
game/autonomous-character/identity.ts
```

TEST_STRATEGY =
`tests/autonomous-character/identity.test.ts`:
1. exactly three kinds;
2. admin filter labels and order;
3. kind is not inferred from the controller (all valid pairs);
4. kind durable across the six required transitions;
5. admin filter matching.

DEPENDENCIES =
None. Pure TypeScript, no runtime dependency.

FEASIBILITY_DECISION = PASS
