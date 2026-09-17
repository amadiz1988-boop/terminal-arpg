# PROJECT_GENERATIONS

> Canonical authority for `terminal-arpg` repository generation boundaries.
> This file is the single definition. Other governance documents MUST reference
> this file instead of redefining the model.

```text
PRE_RATHENA_TERMINAL_ARPG_LAST_COMMIT = 4030fb846989a92b31447606817613abe24b4b34
ARCHIVE_TAG                            = archive/pre-rathena-terminal-arpg-v0
```

## 1. Generation model

| Generation | Range | Status | Default behavior |
| --- | --- | --- | --- |
| `PRE_RATHENA_TERMINAL_ARPG` | `c98a399..4030fb8` | `ARCHIVED / HISTORICAL_REFERENCE_ONLY` | `EXCLUDED` |
| `RO_TRANSITIONAL_GENERATION` | `9b2adee..a23ab22` | `TRANSITIONAL / NON_CURRENT` | not an active workline |
| `CURRENT_RO_ARCHITECTURE` | `696e516` onward (formal pivot); `1e72c70` onward (actual rAthena / OpenKore runtime) | `CURRENT` | active |

## 2. PRE_RATHENA_TERMINAL_ARPG

```text
RANGE:  c98a399 .. 4030fb846989a92b31447606817613abe24b4b34
STATUS: ARCHIVED / HISTORICAL_REFERENCE_ONLY
TAG:    archive/pre-rathena-terminal-arpg-v0  (annotated, -> 4030fb8)
```

Original Terminal ARPG generation: pure TypeScript / Vinext local simulation,
pre-rAthena server, pre-OpenKore runtime, pre-SERVER_AGENT.

Default behavior for every agent and workline:

- Do **not** search it during normal Current Project reuse.
- Do **not** treat it as architecture precedent.
- Do **not** treat it as runtime authority.
- Do **not** reuse its code unless Project Control explicitly authorizes
  historical research.

It has no active worktree, no routing target and no default search target. It is
preserved as an annotated Git tag only.

## 3. RO_TRANSITIONAL_GENERATION

```text
RANGE:  9b2adee3b0da885c2ca4fcaa1dc57e9b8efd15fe .. a23ab22693d5b58bcffb070420e13401229bba17
STATUS: TRANSITIONAL / NON_CURRENT
```

This generation keeps the ARPG simulation core while adopting partial
rAthena-derived rules. It is **not** part of `PRE_RATHENA_TERMINAL_ARPG`, and it
is **not** an active workline. `GOV2-LEGACY-TERMINAL-ARCHIVE` does not delete,
archive, move or modify it.

## 4. CURRENT_RO_ARCHITECTURE

```text
FORMAL_RO_PIVOT:            696e516 onward
RATHENA_OPENKORE_RUNTIME:   1e72c70 onward
```

The current canonical architecture continues to be defined by accepted
rAthena / SERVER_AGENT / Dashboard / Quest Runtime governance. See
`docs/ARCHITECTURE.md`, `docs/openkore-exit-source-of-truth.md` and
`docs/PROJECT_ROADMAP.md`.

## 5. Reuse scope

```text
LEGACY_REUSE_SCOPE =
  approved legacy systems that are technically relevant to the current RO
  architecture and explicitly listed by governance.

PRE_RATHENA_TERMINAL_ARPG = NOT IN DEFAULT LEGACY_REUSE_SCOPE.
```

- The pre-implementation reuse gate `legacyProject` check is bounded by
  `LEGACY_REUSE_SCOPE`; see `docs/pre-implementation-reuse-gate.md`.
- OpenKore remains the incumbent/reference implementation while
  `OPENKORE_REMOVED = NO` and is **not** excluded.
- rAthena native primitives, Current Project reuse and approved current
  legacy/reference systems remain in scope.
