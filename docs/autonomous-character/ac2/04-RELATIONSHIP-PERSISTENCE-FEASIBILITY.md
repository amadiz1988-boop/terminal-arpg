# 04 — Relationship Persistence Feasibility

Covers AC2 Part 5.

PURPOSE =
Persist the seven hot relationship dimensions, asymmetric per direction, with
bounded recent Event Ledger references and no unlimited transcript.

## 1. Existing asset

```text
relationship.ts       : relationshipKey, dimensions, deltas
relationship-store.ts  : BoundedRelationshipStore (neighbor pruning, durableRefsOf)
config.ts              : RELATIONSHIP_STORAGE_POLICY
                         maxTrackedNeighborsPerCharacter = 24
                         maxSharedHistory                = RELATIONSHIP_POLICY.maxSharedHistory
                         recentEventWindowTicks          = interaction cooldown
types.ts               : RELATIONSHIP_DIMENSIONS (7), SharedHistoryRef
```

AC1R already models the exact hot/durable split AC2 must persist:
hot dimensions + bounded refs, durable refs point at Event Ledger eventIds.

## 2. Model

```text
relationship_state(
  from_character_id, to_character_id,        -- PK pair (asymmetric)
  familiarity, trust, respect, reliance,
  affection, romantic_interest, conflict,    -- 0..100 each
  relationship_model_version,
  last_updated_at,
  last_interaction_tick,
  UNIQUE(from_character_id, to_character_id)
)

relationship_history_ref(
  from_character_id, to_character_id,
  event_id,                                   -- FK -> ledger event
  ordinal,
  PRIMARY KEY(from_character_id, to_character_id, event_id)
)
```

Asymmetry is preserved: A→B and B→A are distinct rows with independent
dimensions and independent histories.

## 3. Lazy creation — no O(N²) prepopulation

```text
A relationship row is created ONLY on a meaningful factual interaction
(HELP_RECEIVED, PARTY_JOINED, SOCIAL_INTERACTION, ...).
No character creation path inserts N-1 rows.
```

Result: relationship tables scale with observed interactions, not N².

```text
1000 chars, 24-neighbor hot cap   -> <= 24,000 directional rows ceiling
naive O(N²) prepopulation         -> 1,000,000 rows (rejected)
```

## 4. Bounded SharedHistory

- Warm refs per direction are capped at `maxSharedHistory`.
- On overflow, the oldest warm refs are dropped (compaction). The durable
  ledger row is NOT deleted — it simply leaves the hot/warm window.
- The reducer never copies event payloads into the relationship row; it stores
  `event_id` (and optionally `factsRef`), matching `SharedHistoryRef`.
- Compaction therefore cannot change current derived dimensions.

## 5. Interaction suppression window

`recentEventWindowTicks` is used to suppress repeated deltas from the same
interaction type. It must be persisted (or derived from `last_interaction_tick`)
so restart does not reopen a suppression window and double-apply.

## 6. Risks / DEFER points

- Neighbor pruning in `BoundedRelationshipStore` is in-memory; the persisted
  store must reproduce the same salience ordering (see `neighborSalience`) for
  restart equivalence, including tie-break by id.
- Dropping a hot neighbor is a cache eviction, not a fact deletion; the durable
  direction can be reconstructed from the ledger if needed.
- Row count grows with distinct pairs; the growth estimate is in
  `07-COST-CAPACITY-FEASIBILITY.md`.

## 7. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. No independent technical blocker
was found. Implemented and verified:

- asymmetric, lazily created, bounded relationship rows: `persistence/store.ts`,
  `persistence/reducer.ts`
- tests (lazy creation, asymmetry, bound, compaction):
  `tests/autonomous-character/persistence/relationship-persistence.test.ts`
- measured at 5000 characters: ~16.8 relationship rows/character
  (bounded O(N*K), never O(N^2)) — `CAPACITY_MEASURED.md`

FEASIBILITY_DECISION = PASS
