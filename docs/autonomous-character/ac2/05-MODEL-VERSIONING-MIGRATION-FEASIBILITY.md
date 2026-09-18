# 05 — Model Versioning & Migration Feasibility

Covers AC2 Parts 3 and 9.

PURPOSE =
Ensure future AC3/AC4 model changes can migrate existing characters without
recreating them. Prove at least one synthetic V1 -> V2 migration.

## 1. Version model

Four explicit, independent versions:

```text
personality_model_version
need_model_version
relationship_model_version
behavior_policy_version
```

Each is stored:

- on every state row it governs (so a partially migrated dataset is
  self-describing), and
- as a per-character summary (latest applied versions) for fast reads.

```text
life_model_state(
  character_id PK,
  personality_model_version,
  need_model_version,
  relationship_model_version,
  behavior_policy_version,
  migrated_at
)
```

## 2. Migration contract

```text
migrate(modelKind, fromVersion, record) -> { record, toVersion }
```

Rules:

1. Forward-only in production; each step migrates exactly one version.
2. Deterministic and idempotent: migrating an already-migrated record is a
   no-op that returns the same value.
3. Additive/renaming only in AC2; no irreversible V1-only schema.
4. Migration never changes behaviour silently: a policy version bump that
   changes scoring must be recorded and observable.
5. Migration runs in the same transaction that updates the version field.

## 3. Synthetic V1 -> V2 proof (required)

A harmless but real migration is defined to prove the machinery. Personality
V1 -> V2:

```text
ADD    trait_confidence (default 100, audit only)
RENAME updated_at -> last_updated_at (metadata only; value preserved)
```

- Value of every trait is preserved exactly.
- Behaviour is unchanged because `trait_confidence` and `last_updated_at` are
  not read by scoring.
- V2 readers can read V1 rows through the same migration function; V1 readers
  are not required after migration.

Test acceptance:

```text
MODEL_VERSION_MIGRATION = PASS
  given:  N characters at personality_model_version = 1
  when:   migrate to 2
  then:   all traits byte-identical, versions = 2,
          re-running migration is a no-op,
          scoring/decision output is unchanged.
```

The proof lives in the pure harness (`tests/autonomous-character/`), not in
rAthena.

## 4. No irreversible V1-only schema

- New columns are nullable / defaulted.
- Removed fields are retained as deprecated until all readers migrate.
- No destructive `DROP`/`ALTER ... NOT NULL` without a default.

## 5. Risks / DEFER points

- A scoring-affecting `behavior_policy_version` change is not behaviour-neutral;
  the test must distinguish "migration preserves data" from "policy change
  changes decisions". AC2 proves the former; the latter is an explicit,
  recorded policy change.
- Need/relationship versions must be bumped whenever their rule tables change,
  otherwise replay determinism across versions is undefined.

## 6. Resolution (GOV5)

GOV5 (cf8367a) makes the guardrails canonical. No independent technical blocker
was found. Implemented and verified:

- migration registry: `persistence/migrations.ts`
- V1 -> V2 proof (values preserved, idempotent, store-wide):
  `tests/autonomous-character/persistence/model-migration.test.ts`

FEASIBILITY_DECISION = PASS
