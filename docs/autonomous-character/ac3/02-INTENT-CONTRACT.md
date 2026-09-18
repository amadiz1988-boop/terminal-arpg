# AC3 Phase B — High-Level Intent Contract

```text
INTENT_CONTRACT_VERSION = 1
LIFECYCLE = PROPOSED -> ACCEPTED -> EXECUTING -> COMPLETED | FAILED | INTERRUPTED | EXPIRED
```

Implemented in `game/autonomous-character/intent/contract.ts` and
`lifecycle.ts`.

## Boundary rules encoded in the contract

- **No low-level route steps.** `route`, `path`, `waypoints`, `portalTo`,
  `mobId`, `skillId`, `npcName` are *forbidden keys*: `validateIntent` rejects
  an intent carrying them. The Life Director states a logical destination at
  most; the adapter resolves it into PA command arguments.
- **No raw Utility score as execution authority.** `score`, `utilityScore`,
  `rawScore` are forbidden keys. Only `priority` (an ordering hint) is allowed.
- Everything is plain structured state; no functions, no live references.

## Fields

| Field | Type | Meaning |
| --- | --- | --- |
| `intentId` | string | Stable id; the idempotency key |
| `characterId` | string | Target character |
| `intentType` | AC1R `HighLevelAction` | SOLO_FARM / RETURN_TOWN / IDLE_PERSONAL_TIME / ... |
| `intentVersion` | number | Contract version (must equal 1) |
| `createdAt` / `expiresAt` | ISO-8601 | Bounded lifetime |
| `priority` | number | Ordering only (not a utility score) |
| `reasonCode` | string | Why the Life Director chose it |
| `targetCharacterId?` | string | Social target (deferred actions only) |
| `logicalDestination?` | string | e.g. `zone:poring`, `town:prontera` |
| `targetMap?` | string | Optional logical map hint |
| `goalConstraints` | object | `maxDurationMs`, `minSupplyRatio`, `avoidMaps`, `allowDeath`, `maxSpendZeny` |
| `permissionSnapshot` | object | Autonomy level/opt-in/grant revision the Life Director saw |
| `decisionTraceRef` | string | Ref to the AC1R DecisionTrace |
| `lifeStateVersion` | number | Life model version |
| `generation` | number | Monotonic Life Director generation |
| `lifeStateRevision` | number | Life-state revision (CAS) at production |

`permissionSnapshot` is **evidence, not authority**: the adapter re-checks the
live autonomy grant before executing.

## Lifecycle

```text
PROPOSED  --ACCEPTED--> ACCEPTED --EXECUTING--> EXECUTING --COMPLETED--> COMPLETED
   |                        |                        |--FAILED--> FAILED
   |--FAILED--> FAILED      |--INTERRUPTED--> INTERRUPTED
   |--INTERRUPTED--> ...    |--EXPIRED--> EXPIRED
   |--EXPIRED--> EXPIRED
```

- Terminal states are **never** reinterpreted (`IllegalIntentTransitionError`).
- Safety / player takeover may interrupt from ACCEPTED or EXECUTING.
- The PA reports a **factual** terminal outcome; the Life Director reevaluates
  later. A failed intent is never silently rewritten as a different life goal —
  `AUTHORITY_CLAMPED` is a rejection, not a silent fallback to a different
  action.

## Outcome reporting

Each intent ends with a terminal `state` + `reasonCode`:
`PA_COMMAND_COMPLETED`, `PA_COMMAND_FAILED`, `SAFETY_OVERRIDE`,
`PLAYER_TAKEOVER`, `SUPERSEDED_INTENT`, `INTENT_EXPIRED`, `PA_UNAVAILABLE`,
`DESTINATION_UNRESOLVED`, `QUEUE_BACKPRESSURE`, `EXECUTION_TIMEOUT`,
`ADAPTER_STOPPED`, `CAPABILITY_NOT_PASS`, `CAPABILITY_BLOCKED`,
`STALE_GENERATION`, `STALE_LIFE_STATE`, `AUTHORITY_LEVEL_0`,
`AUTHORITY_CLAMPED`, `DUPLICATE_INTENT`, `INVALID_INTENT`.

## Tests

- `contract-lifecycle.test.ts` — validation (forbidden keys, version, unknown
  action) and the transition guard.
