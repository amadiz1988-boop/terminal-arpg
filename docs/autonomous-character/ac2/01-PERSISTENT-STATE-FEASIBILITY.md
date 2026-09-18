# 01 — Persistent State Feasibility

Covers AC2 Parts 1, 2, 3, 7, 8, 9, 11, 13.

PURPOSE =
Define a durable life-state foundation for the accepted AC1R pure decision
core, without touching rAthena map-server ticks and without creating live
autonomous characters.

## 1. What must persist (Part 1–5 surface)

| Domain | Source (AC1R) | Durable requirement |
| --- | --- | --- |
| CharacterKind | `types.ts: CharacterKind` | survives login/logout, ownership change, death, restart, Life Director enable/disable |
| Human autonomy | `autonomy.ts: HumanAutonomyGrant` | LEVEL 0–3 + `offlineLifeOptIn`; LEVEL 3 opt-in required |
| Personality | `TRAIT_NAMES` (10) | `model_version`, `value`, `last_updated_at` per trait |
| Needs | `NEED_NAMES` (6) | last evaluation time + deterministic elapsed update |
| Personality drift | `personality.ts` | slow, bounded; not a per-event jump |
| Relationships | `RELATIONSHIP_DIMENSIONS` (7) + `sharedHistory` refs | asymmetric, bounded, hot dims + durable ledger refs |
| Model versions | (new) | 4 explicit version columns |
| Event application checkpoint | (new, Part 8) | de-dupe so one event applies once |

## 2. Part 1 — Durable CharacterKind

Feasible by construction: AC1R already separates durable identity
(`CharacterIdentity.characterKind`) from runtime `ControllerRuntime`.

```text
CharacterKind is stored on the character record.
ControlOwner / RuntimeState / automationEnabled remain runtime-only.
CharacterKind is NEVER derived from ControlOwner, controller process, or
connection state.
```

Persistence shape required:

```text
character_id (PK)
character_kind ENUM(HUMAN_PLAYER, AUTONOMOUS_CHARACTER, TEST_CHARACTER)
display_name
created_at_in_game_day
kind_schema_version
```

Risk: name/kind collision with existing rAthena `char` table. AC2 must NOT
alter rAthena's `char` table; it introduces a side table keyed by `char_id`.

## 3. Part 2 — Human autonomy state

`HumanAutonomyGrant` is already pure and testable
(`autonomy.ts: lifeDirectorAuthority`). Persistence is a straightforward
per-character row:

```text
character_id (PK)
level ENUM(LEVEL_0..LEVEL_3)
granted_by ENUM(PLAYER, ADMIN, SYSTEM_DEFAULT)
offline_life_opt_in BOOL
granted_at
autonomy_schema_version
```

Invariants proven by AC1R and re-asserted at the persistence boundary:

- disconnect alone never elevates level;
- LEVEL 3 without opt-in is downgraded (never silently upgraded);
- player return / manual control revokes authority immediately;
- HUMAN_PLAYER using SERVER_AGENT does not change CharacterKind.

## 4. Part 3 — Personality: not an opaque blob

A single JSON blob would make migration and auditing hard. AC2 records one row
per (character, trait):

```text
character_id, trait_name (PK pair)
model_version
value            -- integer 0..100
last_updated_at
```

This allows per-trait migration, audit of drift, and partial reads. Drift is
applied by the reducer only through `personality.ts` bounded rules, so the
"slow and bounded" property is preserved.

## 5. Part 4 — Need state (see `03-NEED-PERSISTENCE-FEASIBILITY.md`)

Checkpoint + elapsed derivation. No per-second writes.

## 6. Part 5 — Relationship state (see `04-RELATIONSHIP-PERSISTENCE-FEASIBILITY.md`)

Hot dimensions + bounded recent Event Ledger references. Asymmetry preserved by
keying on `(from_character_id, to_character_id)`.

## 7. Part 7 — Event → Life State reducer

Feasible as a pure function over the AC1R core:

```text
reduce(factualEvent, modelVersions, priorState) -> {
  needDelta, relationshipDelta, recentPsychologicalState, habitContribution
}
```

Required properties and how AC1R already supports them:

```text
replayable   : deterministic AC1R reducer rules + seeded RNG
deterministic: no clock reads; authoritative event timestamp is input
versioned    : four model_version fields are inputs, stored with output
observable   : AC1R DecisionTrace pattern extended with reducer delta record
```

Same event history + same model version must yield the same state. This is
testable in the pure harness (Part 14) without rAthena.

## 8. Part 8 — Idempotency

The incumbent ledger already provides the mechanism: `persistent_life_event`
has a per-session monotonic `sequence` and uses
`ON DUPLICATE KEY UPDATE event_id=event_id`, returning `duplicate = true`
(`src/map/persistent_agent_state.cpp:1334-1368`).

AC2 must add an application checkpoint so a *replayed* event is not re-applied
even when it is read again:

```text
character_event_checkpoint(character_id, last_applied_sequence)  -- or
life_state_applied_event(character_id, event_id)  with PK(event_id)
```

Every reducer application runs inside the same transaction that advances the
checkpoint. Re-processing an already-applied `event_id` is a no-op.

## 9. Part 9 — Model versioning

Four explicit, persisted versions:

```text
personality_model_version
need_model_version
relationship_model_version
behavior_policy_version
```

No V1-only irreversible schema. Migration is forward-only and additive.
See `05-MODEL-VERSIONING-MIGRATION-FEASIBILITY.md` for the required synthetic
V1→V2 proof.

## 10. Part 11 — Failure isolation

AC2 persists state; it does not run a live decision loop against rAthena.

```text
If the AC2 persistence/scheduler process is stopped:
  rAthena            -> unaffected (no synchronous dependency)
  SERVER_AGENT       -> unaffected (no synchronous dependency)
  current PA task    -> may continue
  world stall        -> none
On return: evaluation resumes from persisted checkpoints.
```

This is structurally guaranteed because AC2 is a separate, asynchronous,
low-frequency component that only reads/writes its own tables. It is proven by
a stopped-component test, not by rAthena participation.

## 11. Part 13 — Compaction

```text
HOT  : identity, autonomy, personality, needs, relationship dimensions,
       scheduler next_decision_at
WARM : bounded recent Event Ledger references (<= maxSharedHistory)
COLD : durable factual Event Ledger rows (never deleted for leaving hot)
```

Compaction must not change current derived state: hot dimensions are already
the compacted truth, and dropping old refs only reduces the warm window.

## 12. Risks / DEFER points

- Exact ledger DDL is not in the AC1R repo (only the compiled map-server
  contains it); it must be located and treated as authoritative before adding
  columns (`schema_version`). Not a blocker for feasibility.
- `autonomy.ts` `lifeDirectorAuthority` is pure but has no persisted-source
  adapter; adapter design belongs to AC2/AC3.
- Ownership changes (`SERVER_AGENT`) are runtime and must never write
  CharacterKind.

## 13. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. Re-evaluation found no
independent technical blocker. Implemented and verified:

- durable records: `game/autonomous-character/persistence/store.ts`
- identity/autonomy tests: `tests/autonomous-character/persistence/identity-autonomy.test.ts`
- restart equivalence: `tests/autonomous-character/persistence/restart-equivalence-30d.test.ts`

FEASIBILITY_DECISION = PASS
