# REFERENCES — Autonomous Character Core (AC1 / AC1R)

Provenance record for every external concept, algorithm, architecture pattern or
implementation that materially influenced the Autonomous Character Core.

Policy:

- A source is listed under **USED** only when the implementation or design
  actually depends on it.
- Sources merely discussed in planning are listed under **REVIEWED, NOT USED**.
- No external source code or assets were copied into this module.
- `CONCEPT_REFERENCE` = idea/pattern adopted, independently reimplemented.
  `BEHAVIOR_REFERENCE` = studied for expected behavior, not adopted.
  `PORTABLE_LOGIC` = a small well-known algorithm reimplemented from its
  published description. `DIRECT_CODE_REUSE` = copied code (none external).

Access date for all records: 2026-09-18.

---

## USED

### SOURCE_ID = utility-ai-dave-mark

```text
TITLE = Behavioral Mathematics for Game AI; "Building a Better Centaur: AI at Massive Scale"
AUTHOR_OR_ORGANIZATION = Dave Mark (Intrinsic Algorithm)
SOURCE_TYPE = book + conference talk (CONCEPT_REFERENCE)
URL_OR_CANONICAL_REFERENCE = Behavioral Mathematics for Game AI (Charles River Media, 2009); GDC 2015 talk, GDC Vault
PUBLICATION_YEAR = 2009 / 2015
ACCESSED_DATE = 2026-09-18
```

- USED_FOR: `scoring.ts` (utility decomposition), `behavior-selector.ts`
  (bounded top-N + softmax selection), `target-selection.ts` (weighted utility).
- BORROWED_CONCEPT: additive utility score with separately inspectable
  components, bounded tie-breaking randomness, and "never let a low-utility
  option win" selection discipline.
- NOT_COPIED: no Dave Mark code; no response-curve library; no engine
  integration. Response curves are replaced by explicit linear normalisation
  (`normalizedTrait`, `need/100`).
- LOCAL_IMPLEMENTATION: `game/autonomous-character/scoring.ts:33-209`,
  `game/autonomous-character/behavior-selector.ts:231-246`.
- ADAPTATION_NOTES: components are named policy tables in `config.ts`; scores
  are audited (`maxTheoreticalContributionByComponent`) and emitted in a
  DecisionTrace for operators, which the generic utility-AI pattern does not
  require.
- LICENSE_OR_USAGE_NOTE: concept only; no license obligation.

### SOURCE_ID = the-sims-autonomy

```text
TITLE = The Sims series (autonomy, motives/needs, trait-driven behavior)
AUTHOR_OR_ORGANIZATION = Maxis / Electronic Arts
SOURCE_TYPE = commercial game design (CONCEPT_REFERENCE)
URL_OR_CANONICAL_REFERENCE = The Sims 3 (Maxis/EA, 2009) design; published Maxis design notes on motives and autonomy
PUBLICATION_YEAR = 2009
ACCESSED_DATE = 2026-09-18
```

- USED_FOR: trait/need model shape (`types.ts` Module 2/3), need pressure
  rising when unmet, and personality affecting action preference rather than
  permission.
- BORROWED_CONCEPT: 0..100 descriptive traits with a neutral 50; dynamic needs
  where high = unmet pressure; autonomy that decides intent but never overrides
  world authority.
- NOT_COPIED: no Sims data, tuning, animation system, relationship scalar, or
  proprietary architecture. No "aspiration" or "moodlet" mechanics.
- LOCAL_IMPLEMENTATION: `game/autonomous-character/personality.ts`,
  `game/autonomous-character/needs.ts`, `config.ts`
  (`TRAIT_DEFINITIONS`, `NEED_DEFINITIONS`, `NEED_DYNAMICS_TABLE`).
- ADAPTATION_NOTES: values are explicit, auditable policy tables; traits are
  strictly amoral and may never bypass `SAFETY_POLICY` or permissions. Needs
  drive a decomposed score, not a hidden utility.
- LICENSE_OR_USAGE_NOTE: concept only; no EA code or assets used.

### SOURCE_ID = splitmix32-mulberry32

```text
TITLE = splitmix32 / mulberry32 public-domain PRNG snippets
AUTHOR_OR_ORGANIZATION = Tommy Ettinger (published snippets, public domain)
SOURCE_TYPE = algorithm (PORTABLE_LOGIC)
URL_OR_CANONICAL_REFERENCE = widely published public-domain splitmix32/mulberry32 snippets
PUBLICATION_YEAR = 2016-2017
ACCESSED_DATE = 2026-09-18
```

- USED_FOR: `rng.ts` `splitmix32` stream salt for deterministic sub-stream
  forking (`hashSeed`).
- BORROWED_CONCEPT: small, fast, public-domain 32-bit mixing functions.
- NOT_COPIED: the base generator is NOT taken from here — it directly reuses the
  project's existing `game/ro/core/random.ts` `createRandom` (see below).
- LOCAL_IMPLEMENTATION: `game/autonomous-character/rng.ts:10-21`.
- ADAPTATION_NOTES: used only to derive a deterministic child-stream seed from a
  label; the parent stream is the project RNG.
- LICENSE_OR_USAGE_NOTE: public-domain snippets; independently reimplemented.
  No attribution obligation, recorded for diligence.

### SOURCE_ID = project-random-reuse

```text
TITLE = game/ro/core/random.ts (deterministic replay RNG)
AUTHOR_OR_ORGANIZATION = 鬼島傳說 / terminal-arpg project (internal)
SOURCE_TYPE = internal direct code reuse (DIRECT_CODE_REUSE, same repository)
URL_OR_CANONICAL_REFERENCE = game/ro/core/random.ts
PUBLICATION_YEAR = n/a (project code)
ACCESSED_DATE = 2026-09-18
```

- USED_FOR: `rng.ts` base random stream, preserving the project's existing
  deterministic replay semantics.
- BORROWED_CONCEPT: reuse the incumbent deterministic RNG rather than invent a
  new one (Pre-Implementation Reuse Gate).
- NOT_COPIED: external code not used.
- LOCAL_IMPLEMENTATION: `game/autonomous-character/rng.ts:1-8`.
- ADAPTATION_NOTES: AC1 wraps it with seeded sub-stream forking; it does not
  modify `game/ro/core/random.ts`.
- LICENSE_OR_USAGE_NOTE: internal project file, same repository/license.

---

## REVIEWED, NOT USED

These were considered for the autonomous-character decision core and are
explicitly **not** part of AC1. Listed to prevent later mis-attribution.

| Source | Type | Why not used |
| --- | --- | --- |
| Versu (social practices / social affordances) | BEHAVIOR_REFERENCE | AC1 has no social-practice engine; social behavior is a simple weighted action + target utility. Revisit for Social Director. |
| F.E.A.R. / GOAP (goal/action planning separation) | BEHAVIOR_REFERENCE | AC1 selects intent per evaluation; there is no planner/search. GOAP is a candidate for a future execution layer, not AC1. |
| Behavior Trees | BEHAVIOR_REFERENCE | AC1 is utility selection, not a tree scheduler. BTs may suit execution/safety decomposition later. |
| Generative Agents (memory stream, reflection, diary) | BEHAVIOR_REFERENCE | AC1 stores bounded factual refs + a short recent-event window; it has no reflection, embedding retrieval or diary. LLM narration/diary is explicitly later work. |
| OpenKore AI | BEHAVIOR_REFERENCE | Explicitly not copied (AC1 instruction). OpenKore remains an execution/reference system; its AI architecture is not adopted. |

---

## Code-level traceability map

| Reference | Implementation |
| --- | --- |
| `#utility-ai-dave-mark` | `behavior-selector.ts`, `scoring.ts`, `target-selection.ts` |
| `#the-sims-autonomy` | `personality.ts`, `needs.ts`, `config.ts` |
| `#splitmix32-mulberry32` | `rng.ts` (`splitmix32`, `hashSeed`) |
| `#project-random-reuse` | `rng.ts` (imports `game/ro/core/random.ts`) |

External direct code reuse count: **0**. No external license review required.

---

## AC2 persistence (USED — concept references, independently reimplemented)

AC2 Persistent Life State is implemented (GOV5 base cf8367a). The following
concepts materially shaped the persistence/reducer/scheduler design and are
independently reimplemented in `game/autonomous-character/persistence/` and
`game/autonomous-character/sim/persistent-runtime.ts`. No external code was
copied and no external dependency was added.

| Source | Type | Used for |
| --- | --- | --- |
| Event sourcing / append-only event log (Fowler, *Event Sourcing*, 2005) | CONCEPT_REFERENCE | AC2 reuses the incumbent `persistent_life_event` ledger as factual history and reduces it into derived state. |
| Snapshot + delta persistence / checkpointing | CONCEPT_REFERENCE | `needs-checkpoint.ts` checkpoint + bounded elapsed derivation, avoiding per-tick writes. |
| Idempotency keys / exactly-once processing | CONCEPT_REFERENCE | `ledger.ts` + `reducer.ts` checkpoint de-dupe, mirroring the `ON DUPLICATE KEY` + monotonic `sequence` pattern in `persistent_agent_state.cpp`. |
| Backpressure / adaptive rate limiting (Reactive Streams glossary) | CONCEPT_REFERENCE | `scheduler.ts` 30 s -> 60 s -> 120 s degradation tiers. |
| Bounded caches / salience eviction | PORTABLE_LOGIC | Asymmetric bounded relationship rows reproducing AC1R `BoundedRelationshipStore` salience ordering. |
| Forward-only additive schema migration | CONCEPT_REFERENCE | `migrations.ts` V1 -> V2 personality migration. |

```text
AC2_EXTERNAL_CODE_REUSE = 0
AC2_EXTERNAL_DEPENDENCIES_ADDED = 0
AC2 new dependencies added = 0
```

---

## AC3 Life Intent Adapter

AC3 introduced **no new external source**. Every concept it depends on is
internal to this repository (direct code reuse of the accepted lineage) or is
already recorded above for AC1/AC2.

### Internal direct reuse (DIRECT_CODE_REUSE, same repository)

| Source | Used for | Local implementation |
| --- | --- | --- |
| `game/autonomous-character/types.ts` (`HighLevelAction`) | intent types + capability matrix key | `intent/contract.ts`, `intent/capability-matrix.ts` |
| `game/autonomous-character/autonomy.ts` (`lifeDirectorAuthority`, `clampToAutonomyLevel`, `AUTONOMY_LEVEL_ALLOWED_ACTIONS`, `createHumanAutonomyGrant`) | Part C player authority + clamping; no reimplementation | `intent/adapter.ts` |
| `game/autonomous-character/config.ts` (`SAFETY_POLICY`) | Part D emergency HP ratio | `intent/adapter.ts` |
| `game/autonomous-character/persistence/ledger.ts` + `reducer.ts` | Part I factual outcome -> Event Ledger -> AC2 reducer | `intent/ledger-bridge.ts` (sink injected; tests use `LifeEventLedger` + `reduceLedgerEvent`) |
| `game/autonomous-character/persistence/scheduler.ts` | Part G due-batch consumption | `intent/scheduler-bridge.ts` |

### External PA boundary (read-only provenance, no code copied)

| Source | Type | Used for |
| --- | --- | --- |
| Persistent Agent command contract `conf/persistent_agent_commands.json` @ `ba0e443` (contractVersion 1) | CONCEPT_REFERENCE (external subsystem contract, same monorepo lineage) | Phase A capability matrix, command planning, real SQL transport. No C++ copied; the JSON contract is referenced by value. |
| Command-queue + CAS/revision ownership pattern (`persistent_agent_state.cpp`) | CONCEPT_REFERENCE | Adapter `commandId = intentId#stepN` idempotency and expected_revision pass-through. |
| Bounded queue / watermark backpressure | PORTABLE_LOGIC (already recorded for AC2) | `intent/queue.ts` tiers 0/1/2 + priority eviction. |

### External sources considered and NOT used

| Source | Why not used |
| --- | --- |
| Behavior-tree / GOAP planners | AC3 is an adapter, not a planner; PA owns execution. |
| OpenKore AI / OpenKore command transport | Not adopted; PA is the execution system. |
| Any LLM / narration service | Explicitly out of scope; no LLM in any AC3 path. |

```text
AC3_EXTERNAL_CODE_REUSE = 0
AC3_EXTERNAL_DEPENDENCIES_ADDED = 0
AC3_LLM_DEPENDENCIES = 0
```
