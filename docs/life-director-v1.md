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
- LLM provider: DeepSeek chosen (providers/deepseek.mjs); daily reflection provider instance and budget wiring belong to the process loop.
- First resident account (gi_resident_001 series), profile and live acceptance.
- Motive REST / SOCIALIZE change rhythm only (break timing and length); QUEST and trade motives wait for their executors.
- Background, early memory seeds, more temperament traits and learned disposition drift remain TBD (player-agency roadmap section 61).

## Autonomy V1.1: decision C (2026-09-29)

A resident chooses what to do from its own parameters, not from a fixed level table and not at random.

Three layers:

1. Legal window (fixed): `hunt-map.mjs` `legalHuntOptions`. Only farm-selectable maps with a safe landing from the shared world-map teleport catalog, within level - 10 to level + 5. Nothing outside it can be chosen.
2. Lived experience (per character): `experience.mjs`. Ledger facts (MONSTER_KILL, LOOT_ACQUIRED, PLAYER_DEATH) and actual farming time build a per-map record. `scoreMap` ranks legal maps by level fit, kill and loot rates, deaths weighted by (1 - risk), novelty weighted by curiosity, familiarity and route cost, with today's motive.
3. Daily intent: `day-plan.mjs` `reflectDay`. Once per game day (Asia/Taipei) ONE LLM call receives the character's temperament words, mood words, numbered day facts and the legal options, and returns `{"diary","facts","tomorrow":{"motive","maps","reason"}}`.

What the LLM output controls:

| Field | Effect |
|---|---|
| diary, facts | stored in `life_director_diary`; no action |
| tomorrow.motive | LEVEL_UP, EARN_ZENY, EXPLORE weight map ranking; REST, SOCIALIZE shorten the time before a break and lengthen it (`motiveConfig`) |
| tomorrow.maps | preferred hunt maps in order; the first one still legal at HUNT start is used (`HUNT_MAP_BY:DAY_PLAN`) |
| tomorrow.reason | intent text; next day's facts quote it as intent, never as fact |

The LLM never sends commands, coordinates, farm rules or numbers. Life Director turns the plan into the same PA actions as before. Checks: motive must be one of five codes, maps are filtered to the legal list and re-checked at HUNT start, the diary must cite fact ids and every number, map code and known name must come from the facts (`day-facts.mjs` `checkDiary`). A bad diary falls back to the factual diary and a bad plan falls back to `ruleDayPlan`, independently. Caps: the reflection counts toward the dialogue global and per-resident daily caps; temperature 0.3.

Rule plan (no LLM, over cap, error): motive from temperament and mood only, maps from experience ranking; no random or seeded variation.

Mood (`mood.mjs`, MEDIUM time scale): stress, confidence, loneliness, socialDesire. Reconciled once per day from the day summary (drift 30 % back to a temperament baseline, change capped at 0.2 per day, bounded 0.05 to 0.95). Mood never changes temperament; it nudges today's decisions through `effectiveTemperament` (risk) and `moodEffects` (rest, social). Extension point: add one entry to `MOOD_DEFS` (key, baseline, daily, words, effects); no other code changes.

Hidden values: temperament and mood numbers never reach the LLM, the diary table, decision records or player UI; the LLM receives words (`temperamentWords`, `moodWords`).

Map choice happens only when a HUNT starts, resumes after a break or recovers from death; never mid-hunt. A re-chosen map ends the old farm session through stop_farm only when the PA farm target (`live.farmMap`) differs.

Route cost (G8L-80): the release registry's `standardRouteCost` is measured from prontera for every map, so it cannot tell a resident which maps are near its home. The worker computes `homeRouteCosts` from the resident's save town with the shared planner `map-route.mjs` `planWebRelocation` over the live warp graph (20 per portal hop, 200 when unreachable) and passes it to `huntOptionsFromCatalog`; the registry value is only a fallback. `scoreMap` weighs 0.05 per hop, capped at 10 hops. Checked on real data (map-info, release registry, Native npc warps): a level 40 payon resident now ranks pay_fild09 and pay_fild04 first; a bold one may still travel for a closer level fit.

## Action permissions (user decision 2026-09-29)

`permissions.mjs` `checkAction` runs in the worker before any command is enqueued. A refused command is dropped, the decision is recorded with outcome `DENIED` and reason `PERMISSION_DENIED:<reason>:<action>`.

| Authority | equip_item, unequip_item, card_insert, service_refine_item | service_shop_sell, service_storage_deposit, service_storage_withdraw |
|---|---|---|
| AUTONOMOUS (player switched autonomy on) | never: `EQUIPMENT_RESERVED_FOR_OWNER` | only items with payload `itemKind` CONSUMABLE or ETC; unknown kind refused |
| WORLD_OWNED (native resident) | allowed in principle; refused `WORLD_OWNED_EQUIPMENT_NOT_IMPLEMENTED` until the executor exists (G8L-83) | same, equipment items wait for G8L-83 |

The Native control authority fence still decides issuer and epoch. A matching Native equipment rule for AUTONOMOUS is tracked in G8L-83.

## Test

`node scripts/test-life-director-v1.mjs` (42 checks).
