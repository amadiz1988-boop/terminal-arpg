# 05 — Autonomy Permissions V1 Feasibility

Module 5 of the AC1 Autonomous Character Core.

PURPOSE =
Define explicit capability bounds that are separate from personality. Permission
profiles describe what a character is ALLOWED to do; personality describes what
it PREFERS to do. Personality scoring may never bypass a permission.

CURRENT_REUSE =
Persistent Agent rollout policy (`PersistentAgentRolloutPolicy`) and capability
profile docs exist, but they gate runtime rollout, not per-character autonomy.
AC1 defines a per-character permission profile as pure data.

DATA_REQUIRED =
Ten capabilities, each a boolean:

```text
CAN_SELECT_FARM_AREA
CAN_SEEK_PARTY
CAN_INVITE_PLAYER
CAN_SOCIALIZE
CAN_HELP_NEARBY
CAN_EXPLORE
CAN_ACCEPT_QUEST
CAN_SPEND_ZENY_WITHIN_LIMIT
CAN_CHANGE_PRIMARY_EQUIPMENT
CAN_MANAGE_PLAYER_ASSETS
```

Default profiles (`PERMISSION_PROFILES`):

- `HUMAN_PLAYER`: all true except
  `CAN_CHANGE_PRIMARY_EQUIPMENT = false` and `CAN_MANAGE_PLAYER_ASSETS = false`.
  Equipment choice remains player authority; psychology cannot silently
  override a human player's selected gear.
- `AUTONOMOUS_CHARACTER`: all true except `CAN_MANAGE_PLAYER_ASSETS = false`.
- `TEST_CHARACTER`: conservative; no `CAN_INVITE_PLAYER`, no `CAN_SOCIALIZE`,
  no `CAN_MANAGE_PLAYER_ASSETS`.

`ACTION_PERMISSION_REQUIREMENTS` maps actions to capabilities; actions without
an entry are always permitted (e.g. `RETURN_TOWN`, `IDLE_PERSONAL_TIME`).

RUNTIME_REQUIRED =
None. Pure data and checks.

RISKS =
- Permission checks bypassed inside scoring. Mitigation: candidate building
  filters by permission before scoring; simulation asserts zero actions outside
  the profile.
- Human gear overridden. Mitigation: `canChangePrimaryEquipment` returns
  `HUMAN_PLAYER_EQUIPMENT_AUTHORITY` for humans by default; tested.

V1_SCOPE =
- Ten capabilities and three default profiles.
- `checkActionPermission`, `canChangePrimaryEquipment`, profile validation.
- Per-kind overrides.

OUT_OF_SCOPE =
- Permission request/grant UX and admin policy editing.
- Spending-limit numeric policy beyond the boolean bound.
- Asset management for players.

IMPLEMENTATION_HOME =
```text
game/autonomous-character/permissions.ts
game/autonomous-character/config.ts (PERMISSION_PROFILES, ACTION_PERMISSION_REQUIREMENTS)
```

TEST_STRATEGY =
`tests/autonomous-character/permissions.test.ts`: all ten capabilities for all
profiles; human equipment default false with reason; autonomous profile
difference; per-action enforcement; personality cannot affect permissions.

DEPENDENCIES =
`CharacterKind` (Module 1). Consumed by behavior selection.

FEASIBILITY_DECISION = PASS
