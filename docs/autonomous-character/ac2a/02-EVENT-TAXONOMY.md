# AC2A — V1 Appraisal Event Taxonomy

Only factual event types already backed by the AC2 Event Ledger allowlist (or
explicit factual aliases for the same real world signal) are implemented.
Nothing was invented to feed Affect.

## IMPLEMENTED

Canonical AC2 factual types:

```text
DEATH  RECOVERY  RESCUED  REPEATED_FAILURE  REPETITIVE_FARM  RESOURCE_SHORTAGE
GROUP_SUCCESS  QUEST_COMPLETED  LEVEL_UP  COMBAT_SUCCESS  HELP_GIVEN
HELP_RECEIVED  SOCIAL_INTERACTION  PARTY_JOINED  PARTY_LEFT
PLAYER_REJECTED_INVITE  PARTY_REJECTED  LONELY  MAP_VISITED
```

Factual aliases added for the GOV7 Part D names (same real signal):

```text
MONSTER_KILL      -> COMBAT_SUCCESS / kill attribution
HEAL_RECEIVED     -> RECOVERY
PARTY_SHARED      -> shared party activity
MAP_DISCOVERED    -> MAP_VISITED (first discovery)
INVITE_ACCEPTED   -> PARTY_JOINED
INVITE_REJECTED   -> PLAYER_REJECTED_INVITE
ACTIVITY_SUCCESS  -> COMBAT_SUCCESS / QUEST_COMPLETED (success class)
ACTIVITY_FAILURE  -> REPEATED_FAILURE
```

Requested list coverage: DEATH, COMBAT_SUCCESS/MONSTER_KILL, QUEST_COMPLETED,
HELP_RECEIVED, HEAL_RECEIVED, PARTY_SHARED, INVITE_ACCEPTED, INVITE_REJECTED,
RESOURCE_SHORTAGE, MAP_DISCOVERED/EXPLORATION, REPETITIVE_FARM, ACTIVITY_SUCCESS,
ACTIVITY_FAILURE — all IMPLEMENTED.

## DEFERRED (with exact reasons)

| Event | Reason |
| --- | --- |
| TRADE_COMPLETED / CRAFT_SUCCESS / VENDOR_SALE | No factual Event Ledger producer exists in the current PA command contract; adding one would invent a fact. |
| QUEST_REWARD_CLAIMED | Reward confirmation is not emitted as a distinct factual event; `QUEST_COMPLETED` already covers the outcome. |
| SOCIAL_CHAT_SENT / FRIEND_ADDED / GUILD_JOINED | AC3 Phase A social actions are BLOCKED by the capability matrix and there is no factual ledger type. |
| DEATH_OF_OTHER / PARTY_WIPE | No per-character factual attribution in the ledger; would require a new factual producer. |
| MAP_ACTIVITY_DURATION | Duration is derivable from tick deltas but no dedicated factual event exists; `REPETITIVE_FARM` already carries repetition pressure. |
| EXPLORATION_FRONTIER | `frontierRemaining` is a world input, not an Event Ledger fact; no factual event to appraise. |
| ZENY_MILESTONE / LEVEL_DOWN | No factual signal produced. |

Deferred types are ignored by appraisal today (unmapped factual types are marked
applied and never re-enter), so they cannot fabricate affect.

## Control provenance

`LedgerEventInput.controlSource?: PLAYER_CLIENT | SERVER_AGENT | AUTONOMOUS_LIFE`
is recorded as provenance. Appraisal ignores it: the same event with the same
context produces the same delta regardless of control source
(`tests/autonomous-character/affect/player-life-influence.test.ts`).