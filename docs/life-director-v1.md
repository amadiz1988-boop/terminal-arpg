# Life Director V1

```text
STATUS            = SOURCE + DETERMINISTIC TESTS ONLY
LIVE_RUNTIME      = NOT CONNECTED (no process loop, no MariaDB adapter wired)
NATIVE_DEPENDENCY = ghost-island-rathena codex/m1-combat-engagement-v1 (61a3beb, 5f29bb9, 0414a4c, 5f994ce, ed51cb1)
DESIGN            = terminal-arpg docs/research/character-autonomy-pre-implementation-research-v1.md §14
```

## Modules (`ops/life-director/`)

| File | Role |
|---|---|
| policy.mjs | Pure decision: authority, ledger events, freshness, pending command, PA reflex, Return Contract, continuity with minimum dwell and hysteresis, one command per decision |
| genesis.mjs | Minimal Character Genesis (option A): 5 hidden traits, reproducible seed and version, bounded normal distribution, weak effects, no drift |
| dialogue.mjs | LLM replies with caps (resident 20/h 100/day, player 10/h per resident, global daily, 10 s pair cooldown), timeout, output checks, template fallback |
| worker.mjs | One scheduling pass with injected I/O: kill switch, CAS save before enqueue, decision record for every outcome |
| store.mjs | SQL builders; every PA command carries issuer LIFE_DIRECTOR and authority_epoch |
| schema.sql | life_director_state, life_director_decision |

## Behavior

| Situation | Outcome |
|---|---|
| Authority not WORLD_OWNED or AUTONOMOUS | STAND_DOWN |
| AUTONOMOUS without Discord | STAND_DOWN DISCORD_IDENTITY_REQUIRED |
| Authority epoch changed | pending command dropped, new epoch used |
| Live status older than 15 s or not resident | WAIT |
| Previous command not finished | WAIT |
| PA supply, death or recovery reflex running | OBSERVE |
| GOAL_BLOCKED fact | goal cooldown 30 min, choose another goal |
| Boundary or heartbeat, under minimum dwell or inside hysteresis | CONTINUE |
| Hunted long enough (90 min at neutral sociability) | SOCIAL_BREAK pushed over HUNT: stop farm, go to town, walk to a spot, one emotion, then resume HUNT |
| QUEST | never chosen until M2 executor is accepted |
| Same step keeps failing | retry budget, then cooldown |

Genesis effects at V1 (neutral 0.5 equals the base config): sociability shortens the time before a break (x1.4 to x0.6), lengthens the break (x0.5 to x1.5), adds up to ±0.1 to the break score and enables replies to area chat that names the resident; diligence scales the minimum dwell (x0.7 to x1.3). risk, curiosity and sensitivity are stored for later slices. Values stay hidden: not in decision records, not in player UI; the LLM persona receives words only.

## Not yet done

- MariaDB adapter and process loop (reads live status, ledger, inbox, control authority, Discord link; writes through store.mjs).
- Canonical farm rules: start_farm must use the Dashboard `buildCanonicalFarmRules` output (supply policy, skills); V1 takes a prebuilt profile.
- LLM provider selection and budget.
- First resident account (gi_resident_001 series), profile and live acceptance.

## Test

`node scripts/test-life-director-v1.mjs` (20 checks).

