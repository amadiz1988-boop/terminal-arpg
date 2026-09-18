# 02 — Event Ledger Integration Feasibility

Covers AC2 Part 6.

PURPOSE =
Reuse the existing project Event Ledger / factual-history architecture as the
durable factual substrate for AC2, and store FACTS only.

## 1. Existing asset (reuse, do not rebuild)

```text
Tables : persistent_life_session, persistent_life_event
API    : src/map/persistent_agent_state.hpp:161-169
Impl   : src/map/persistent_agent_state.cpp:1264-1395
```

`persistent_life_event` columns observed:

```text
session_id, sequence, char_id, occurred_at, event_type, map, facts,
importance, source
```

Already-implemented properties that AC2 relies on:

- per-session monotonic `sequence` (`persistent_agent_life_resume_sequence`);
- idempotent insert via `ON DUPLICATE KEY UPDATE event_id=event_id` returning a
  `duplicate` flag (`:1357-1360`);
- bounded `event_type` and `source` widths (32 / 48);
- authoritative DB timestamp `CURRENT_TIMESTAMP(3)`;
- JSON `facts` payload.

## 2. Required event properties vs existing coverage

| Required (Part 6) | Existing coverage | Gap |
| --- | --- | --- |
| `event_id` | PK (`event_id`) | none |
| `character_id(s)` | `char_id` (one) | relationship events need a second actor |
| `event_type` | `event_type` | none; needs AC2 taxonomy |
| authoritative timestamp | `occurred_at` | none |
| world/context identifiers | `map` | party / instance / zone need context |
| facts payload | `facts` (JSON) | must be facts-only (policy, not column) |
| `schema_version` | absent | **additive column required** |

## 3. Multi-character facts

Relationship facts are inherently two-sided (e.g. `HELP_GIVEN` has giver and
receiver; `PARTY_JOINED` has actor and party). The incumbent row has one
`char_id`. Feasible designs, in preference order:

1. Keep one ledger row with `char_id = actor`, and put counterpart id and
   references into the `facts` JSON (factsRef-compatible). No schema change.
2. Add additive nullable `target_char_id` for indexed lookups.

AC1R's `SharedHistoryRef` already stores `eventId`, `eventType`, `inGameDay`,
`tick`, `factsRef` — i.e. it expects exactly this "reference, do not copy
payload" pattern.

## 4. Fact-only policy

The ledger stores what happened; it never stores generated emotional
interpretation.

```text
ALLOWED : PARTY_JOINED, PARTY_LEFT, HELP_RECEIVED, HELP_GIVEN,
          PLAYER_REJECTED_INVITE, DEATH, QUEST_COMPLETED, MAP_VISITED,
          COMBAT_SUCCESS, SOCIAL_INTERACTION
FORBIDDEN: "I felt betrayed", "he is now my friend", any LLM/derived text
```

Derived psychology (needs, relationship deltas, recent state) lives in the AC2
state tables, never in the factual ledger.

## 5. Event taxonomy mapping

The AC1R `SharedHistoryEventType` set (types.ts:142-157) is richer than the
Part 6 example list. AC2 must define a single canonical mapping table from
ledger `event_type` -> reducer input, and keep it in config (GOV4 Rule 10).
Unmapped event types are ignored by the reducer (no crash, no implicit delta).

## 6. Idempotency and schema version

```text
idempotency : already provided by (session_id, sequence) unique key.
              AC2 additionally stores last_applied_sequence per character.
schema_version : additive column `schema_version` (default 1) on
                 persistent_life_event; no destructive migration.
```

## 7. Risks / DEFER points

- The ledger DDL is not present as source in the AC1R repo; only the compiled
  map-server references it. The authoritative DDL must be located and frozen
  before adding `schema_version` / `target_char_id`.
- `persistent_life_event` is written by the rAthena-side Persistent Agent; AC2
  must consume it read-only or through an approved write path. AC2 must not
  mutate the PA write contract without AC3 authorization.
- Ledger `event_type` strings must be validated against a config allowlist to
  prevent arbitrary text becoming "history".

## 8. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. The DDL-location risk was
resolved as an AC3 adapter concern, not an AC2 blocker. Implemented and verified:

- factual ledger adapter + facts-only allowlist: `persistence/ledger.ts`
- idempotent append + reducer de-dupe: `tests/autonomous-character/persistence/ledger-reducer-idempotency.test.ts`

FEASIBILITY_DECISION = PASS
