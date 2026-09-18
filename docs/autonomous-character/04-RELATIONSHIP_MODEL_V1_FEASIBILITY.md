# 04 — Relationship Model V1 Feasibility

Module 4 of the AC1 Autonomous Character Core.

PURPOSE =
Define a multidimensional, directional, event-derived relationship model in
which relationship values are COMPRESSED STATE derived from real history, and
`SharedHistory` references factual Event Ledger entries rather than synthesized
memory.

CURRENT_REUSE =
PL2 (`docs/roadmap/persistent-social-pa-v1.md` sections 3 and 4) requires the
same dimensions and event-derived changes but is PLANNED / NOT AUTHORIZED and
has no implementation. The Persistent Life Event Ledger
(`persistent_agent_life_*`, `facts_json`, `event_type`, `source`) is the future
factual source. AC1 consumes plain event references and does not read the DB.

DATA_REQUIRED =
Per ordered pair:

```text
Familiarity, Trust, Respect, Reliance, Affection, RomanticInterest, Conflict : 0..100
SharedHistory : bounded list of SharedHistoryRef
                { event_id, event_type, in_game_day, tick, facts_ref? }
last_updated_tick, last_interaction_tick
```

Supported `SharedHistoryEventType`: `PARTY_JOINED`, `PARTY_MEMBER_LEFT`,
`HUNTED_TOGETHER`, `QUEST_COMPLETED_TOGETHER`, `HEALED_BY`, `RESCUED_BY`,
`HELPED_OTHER`, `PROMISE_KEPT`, `PROMISE_BROKEN`, `SUDDEN_DEPARTURE`,
`DEATH_WITNESSED`, `RECOVERY_WITNESSED`, `MEANINGFUL_CONVERSATION`,
`REJECTED_INVITATION`, `CONFLICT_EVENT`.

RUNTIME_REQUIRED =
None. Pure functions. Persistence of relationship state is future work.

RISKS =
- Fabricated relationship memory. Mitigation: `SharedHistory` stores only
  factual `event_id`/`event_type` references; the core never generates events.
- "Romance by chatting". Mitigation: `RomanticInterest` is never granted by any
  V1 event delta and is tested to stay 0 after chat/party history. Future
  eligibility/preferences are separate product policy.
- One-dimensional 好感度. Mitigation: seven dimensions plus factual history.

V1_SCOPE =
- Directional relationships (A may trust B more than B trusts A).
- `event -> delta` rules in `RELATIONSHIP_POLICY.eventDeltas` (config data).
- Per-tick positive/negative rate limits (6 / 6) and per-dimension caps 0..100.
- Slow daily decay toward baseline (Conflict fades fastest).
- Bounded `SharedHistory` (24 most recent factual refs).
- Bounded `relationshipPull` used as a scoring modifier, never a dominant term.

OUT_OF_SCOPE =
- Romance eligibility, dialogue, courtship mechanics.
- PA-to-PA social graph runtime, guild/family structures.
- Database schema/migration (Event Ledger schema feasibility already exists).

IMPLEMENTATION_HOME =
```text
game/autonomous-character/relationship.ts
game/autonomous-character/config.ts (RELATIONSHIP_POLICY, RELATIONSHIP_PULL_WEIGHTS)
```

TEST_STRATEGY =
`tests/autonomous-character/relationship.test.ts`: seven dimensions plus
factual history; event-derived deltas with real references; asymmetry; caps and
rate limits; decay; multidimensional pull; direction keys; RomanticInterest not
universally activated.

DEPENDENCIES =
Event Ledger contract (future). Consumed by target selection and behavior
scoring.

FEASIBILITY_DECISION = PASS
