# AC3 — Player Authority, Safety Override, Idempotency

## Part C — Player authority

| Level | AC3 execution scope |
| --- | --- |
| `LEVEL_0_MANUAL` | **forbidden** — rejected with `AUTHORITY_LEVEL_0` |
| `LEVEL_1_SAFETY_ASSIST` | only `RETURN_TOWN`, `IDLE_PERSONAL_TIME` (safety-authorized) |
| `LEVEL_2_FARM_AUTONOMY` | `SOLO_FARM`, `EARN_MONEY`, `RETURN_TOWN`, `IDLE_PERSONAL_TIME` |
| `LEVEL_3_OFFLINE_LIFE_AUTONOMY` | all actions, only while explicit opt-in remains valid |

Implementation: the AC2 `AUTONOMY_LEVEL_ALLOWED_ACTIONS` table is the single
scope authority (`clampToAutonomyLevel`). AC3 additionally treats:

- a connected player client, `controlOwner=PLAYER_CLIENT`, or an OPENKORE owner
  as `PLAYER_TAKEOVER`;
- `LEVEL_3` without `offlineLifeOptIn` is already downgraded to `LEVEL_2` by
  `createHumanAutonomyGrant`, so a disconnect never silently enables offline
  life autonomy;
- clamping to a *different* action is a **rejection** (`AUTHORITY_CLAMPED`),
  never a silent substitution.

Player reconnect / manual takeover:

```text
adapter.interruptForPlayerTakeover(characterId)
  -> best-effort PA cancel_task
  -> lifecycle INTERRUPTED reason PLAYER_TAKEOVER
  -> player authority marked active; new intents rejected until release
```

Proven in `player-authority.test.ts`.

## Part D — Safety override

`Survival / Supply / rAthena legality` outrank the Life Director (priority order
from GOV4 Rule 9). The adapter uses the AC2 `SAFETY_POLICY` emergency HP ratio
and the `WorldSafetyContext` (dead / survivalEmergency / supplyOk / hpRatio).

- A new intent while unsafe is refused and reported
  `INTERRUPTED reason=SAFETY_OVERRIDE` (no PA dispatch).
- An in-flight intent is interrupted: `interruptForSafety` sends a best-effort
  `cancel_task`, marks `INTERRUPTED / SAFETY_OVERRIDE`, and the PA's own safety
  authority remains the executor.
- `RETURN_TOWN` and `IDLE_PERSONAL_TIME` are allowed through at low HP because
  they are the survival actions.
- A PA-originated interruption maps to `INTERRUPTED / SAFETY_OVERRIDE`.
- The personality decision is **not mutated** to hide the interruption; the
  interruption is a lifecycle fact.

Proven in `safety-override.test.ts`.

## Part E — Idempotency / stale intents

| Hazard | Protection |
| --- | --- |
| duplicate delivery | `intentId` seen-set; a repeat returns `DUPLICATE_INTENT` and never re-dispatches (PA command id is also `${intentId}#stepN`, idempotent via `command_id`) |
| old Life Director generation | `generation < latestGeneration(character)` -> `STALE_GENERATION` |
| changed life state | `lifeStateRevision < latestRevision(character)` -> `STALE_LIFE_STATE` |
| superseded intent | newer generation/higher priority interrupts the current one with `SUPERSEDED_INTENT`; a same-generation lower-priority intent is rejected |
| character reconnect / player takeover | interrupt epoch bump discards in-flight poll results; intents rejected while player authority is active |
| autonomy-level change | re-clamped on every submit from the live grant, not the snapshot |
| changed world state | planning is re-derived from the injected catalog/observation; unresolved world data defers |
| queue pressure | bounded queue with watermark backpressure and priority eviction |

`interruptEpoch` (per character) is captured at dispatch; `reconcile` discards
any poll whose epoch moved, so a superseded/cancelled task can never finalize
the new one.

Proven in `idempotency-stale.test.ts`, `queue-backpressure.test.ts`,
`player-authority.test.ts`.
