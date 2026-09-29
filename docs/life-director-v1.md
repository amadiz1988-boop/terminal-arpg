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

- Live run on the isolated test server with a real map-server (G8L-81; needs the G8L-75 deployment).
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

## MariaDB adapter and process loop (G8L-78)

| Module | Role |
|---|---|
| `ops/ro-stack/persistent-agent/world-map-teleport-context.mjs` | Shared assembly of the world-map teleport catalog inputs (map flags, source index, rAthena map cache, warp graph, map names). Same steps as dashboard.mjs; Dashboard switches to it in G8L-79 (until then `parseRathenaMapCache` exists twice, tracked debt). |
| `world.mjs` | Legal hunt options per home town from the catalog, map levels and `homeRouteCosts`; cached per process. |
| `mariadb-io.mjs` | io contract for runTick. SELECT only on Native tables (control authority, Discord link, live status, PA state, ledger, inbox, command status); writes Life Director tables and fenced `persistent_agent_command` rows. |
| `run.mjs` | Process loop (`--once` for one pass). Refuses Production: port 3307 or database `ragnarok` exit 2 `LIFE_DIRECTOR_START_REFUSED`. Separate LLM settings for chat (80 tokens) and daily reflection (400 tokens). |

New tables in `schema.sql`: `life_director_control` (kill switch, default off; shared LLM usage) and `life_director_resident` (explicit registration; still needs a WORLD_OWNED or AUTONOMOUS authority row).

Observation mapping: `live.revision` is `persistent_agent_state.revision` (the value Native compares with `expected_revision`); `farmMap` is `persistent_agent_state.target_map` while AUTO_FARM; `reflexActive` when `runtime_phase` starts with SUPPLY, RECOVER, RETURN, DEATH, RESPAWN, STORAGE or RELOCATION; FAILED commands count as REJECTED.

Bugs found by the database test and fixed: command ids must be canonical UUIDs (`command_id` is CHAR(36); `ld-` prefixed ids were silently truncated by INSERT IGNORE), so `commandInsertSql` now validates the id and uses a plain INSERT; JSON-checked columns may arrive as objects, so `parseJson` accepts strings, Buffers and objects.

## Character voice for the intent panel (G8L-85, L side)

`voice.mjs` turns each pass into short first-person lines with fixed templates (no LLM); the worker writes them to `life_director_thought` (kind PLAN, THOUGHT or MOOD; newest 200 per character). Player Web will read kind, text and time only; `source_reason` stays for debugging.

Travel is narrated as help from the keeper **海姆·馬斯克·達爾** (user decision 2026-09-29; name with first, middle and last part; one constant `TRAVEL_HELPER_NAME`):

| Moment | Line |
|---|---|
| world_map_teleport issued (farm) | 請求海姆·馬斯克·達爾協助，傳送至〈地圖〉 |
| world_map_teleport issued (town) | 請求海姆·馬斯克·達爾協助，傳送回〈城鎮〉 |
| trip to the World Tree (g8l_hub), for social or any service, from another map | 請求海姆·馬斯克·達爾協助，前往世界樹（找商人／倉庫／精煉師） |
| service_enter inside the hub | 走去世界樹的〈商人／倉庫／精煉師〉那裡 |
| Native CONFIRMED (service_enter only with receipt entryMode CROSS_MAP) | 在海姆·馬斯克·達爾的協助下，抵達〈地點〉 |
| rejected: cooldown / Zeny / supply | 海姆·馬斯克·達爾要我稍等一下再出發／盤纏不夠，海姆·馬斯克·達爾沒辦法送我／補給不夠，先整理一下再出發 |

Other lines: day plan reason (PLAN), daily mood words after reflection (MOOD), supply trip start, social break start and end by temperament, death recovery, blocked goal. Other rejections stay silent. Lines never contain player or control words (`FORBIDDEN_WORDS`), internal codes or hidden numbers, and the same line is not written twice in a row. The daily reflection prompt tells the LLM that long-distance travel in this world is helped by 海姆·馬斯克·達爾.

## Test

`node scripts/test-life-director-v1.mjs` (47 checks).

`node scripts/test-life-director-mariadb.mjs` (8 checks) on the isolated test server MariaDB 3308 with `LIFE_DIRECTOR_TEST_DB_PASSWORD`: random scratch database with the Production structure reference, Native control-authority and inbox upgrades (ed51cb1) and this schema; dropped afterwards. Production is refused.
