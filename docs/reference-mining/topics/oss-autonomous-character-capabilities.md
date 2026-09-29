# Mining Dossier: Open-Source Autonomous Character Capabilities

```text
TOPIC_ID = OSS_AUTONOMOUS_CHARACTER_CAPABILITIES
QUESTION = Which open-source server-side or client-side character AI capabilities (headless shell lifecycle, party companion behavior, town life, per-monster tactics, data-driven skill policy) should the Project absorb as behavior contracts for Persistent Agent, Local Hunting, Party Support and the WORLD_OWNED Life Director without importing a second runtime?
PROJECT_RELEVANCE = M1 Local Hunting AutoSkill and HEAL_SUPPORT / COMBAT_SUPPORT / FOLLOW_SUPPORT profiles, M3 Character Autonomy V1, PL2 Persistent Social PA, WORLD_OWNED Life Director V0 execution of REST / IDLE / SOCIAL_BREAK, and capacity planning for several fd=0 residents.
UPSTREAM_SOURCE_CHECKED = Population Engine vendored delta in Flux159/ragnarokoffline.app main 2677ba6a24c2112118b16a4f881fa28631cf8996 (2026-09-25; vendored upstream YlenXWalker/Population-Engine a191b70 of 2026-08-18; rAthena pin e985006171d2eb320ee512a653f4c83aea3d81b6, identical to the Project Atlas baseline). SeravySensei/rathena branch Autopilot 93c7507c00604929bb3f03c77c49e98bd9fc7823 (2020-09-15; merge base with rathena/master 752d3143f5f9cabcc5a6326db2cf75102954e887 of 2019-09-21; 151 commits ahead, 3175 behind, 14 files). SpenceKonde/AzzyAI dc0144773286d52ca5f86d774abaf3d445bc7c7b (2020-08-09). AoShinRO/AzzyAI-RE 014c3e3e8ff4665bc6bd5d217c17137fcc19bb17 (2026-05-17).
FORUM / WIKI FINDINGS = rAthena forum topics 119137 (@autopilot) and 149283 (Population Engine) were used only to locate public source. Every capability below was read from source. No forum claim was promoted without a source pointer.
CURRENT_VERSION_APPLICABLE = PARTIAL
PROJECT_LAST_GOOD_CHECKED = Population Engine compatibility review and headless shell PoC of 2026-09-12 (candidate 3ffdad1420feadde1e4d96667d7a33136bddb3c5, the root of PERSISTENT_AGENT_LINEAGE); Gate 1A / 1B / 2 / 3 evidence in docs/openkore-exit-source-of-truth.md; docs/reference-mining/topics/rathena-server-side-autocombat.md (961ac3c); docs/architecture/local-hunting-hybrid-architecture.md; docs/roadmap/persistent-social-pa-v1.md; docs/roadmap/character-autonomy-player-agency.md; WORLD_OWNED Life Director V0 PoC on worktree terminal-arpg-life-director-v0 (f5a30f40eaa4451776f52a96ffc2677fb5263ff0).
CLASSIFICATION = ADAPT
CANONICAL_SOURCE_POINTERS = Section 1 table, per-capability pointers in sections 2 to 4, machine-readable rows in docs/reference-mining/oss-autonomy-capability-matrix.yml.
PROJECT_USAGE = Shell lifecycle is already absorbed by the PA fd=0 SERVER_AGENT. Party companion, role, formation, danger and tank-pull contracts feed M1 Party Support profiles. Behavior vocabulary, daily cycle, wander and chat throttles and demand-driven population feed Life Director REST / IDLE / SOCIAL_BREAK execution and resident capacity planning. The data-driven skill condition model feeds AutoSkill tactical option design. The per-monster tactic vector feeds target policy parity with OpenKore mon_control.
KNOWN_RISKS = @autopilot code is 3175 commits behind rathena/master and hard-codes skill priority per class. Population Engine companions are runtime-only with no persistence, no supply, no quest and no self-directed cross-map travel. AzzyAI is client-side Lua carrying a distribute-unmodified-only notice. Measured Population Engine cost is bound by single-threaded map-server CPU.
STALE / VERSION CONFLICT = @autopilot is STALE_REFERENCE for code (2019 base, sc->data[] API, MAX_WALKPATH dependency); its behavior contracts remain valid. Population Engine tracks the same rAthena pin as the Project Atlas, so its structure is CURRENT, but its patches target the Flux159 fork and must be re-derived against Project native head. AzzyAI is EXTERNAL_TO_RATHENA (client Lua) and pattern only.
ATLAS_UPDATED = YES
LAST_REVIEWED = 2026-09-28
```

## 1. Sources and license gate

| Source | Pinned commit | License evidence | Gate | Allowed reuse form |
|---|---|---|---|---|
| Population Engine vendored delta (files/ plus patches/) | Flux159/ragnarokoffline.app 2677ba6a; upstream YlenXWalker/Population-Engine a191b70 | third-party/population-engine/LICENSE is GPL-3.0; README states "GPL-3.0, same as rAthena"; every source header reads "Licensed under GNU GPL" | PASS, LOW_WITHIN_EXISTING_GPL_CORE | Behavior contracts in the Web repo. C++ logic may be re-derived into Project native source with attribution and GPL obligations. |
| @autopilot | SeravySensei/rathena branch Autopilot 93c7507c | Repository is a fork of rathena/rathena and inherits the GPL-3.0 LICENSE; changes live in src/custom and src/map | PASS for native lineage, code STALE | Behavior contracts only. No line-level port without a rewrite against the current API. |
| AzzyAI and AzzyAI-RE | dc014477 and 014c3e3e | No LICENSE file in either repository; AI.lua, AI_M.lua and AI_main.lua headers grant "permission to distribute in unmodified form"; skill lists "may be distributed and used in AIs freely" | REFERENCE_ONLY, code copy is BLOCKER | Tactic vocabulary, config semantics and state names as a design pattern only. |

The vendored Population Engine files carry the rAthena copyright header. Attribution in any Project native derivation must name YlenXWalker/Population-Engine and the Flux159 RAGNAROKMAC changes.

## 2. Population Engine

### 2.1 Headless shell lifecycle (already absorbed)

Source: files/src/map/population_engine.cpp (shell spawn), patches/0001-population-engine-hooks.patch.

A shell is a real map_session_data created without a client socket (CREATE, pc_setnewpc, pc_setpos, map_addiddb, map_addblock) and driven by rAthena unit primitives (unit_walktoxy, unit_walktobl, unit_attack, unit_skilluse_id, battle_check_target, status and LOS checks). The Project PoC of 2026-09-12 proved fd=0, WARP_COMPLETE, MAP_REATTACH through attach_map_block when sd->prev == nullptr, target selection, one kill and a clean release. Candidate commit 3ffdad1 became the first commit of PERSISTENT_AGENT_LINEAGE.

Classification: REUSE, already in PA. Nothing further to mine here.

### 2.2 Behavior, role and mode vocabulary

Source: files/src/map/population_engine/config/population_yaml_types.hpp, core/population_engine_core.hpp, core/population_shell_state.hpp, conf/battle/population_engine.conf.

| Dimension | Values | Semantics |
|---|---|---|
| Behavior (per shell, resolved per map category) | None, Wander, Combat, Support, Sit, Social, Vendor, Guard | Wander = random walk; Combat = autocombat plus wander; Sit = sit near spawn, minimal wander; Social = wander plus frequent chat and emotes; Vendor = stand at spawn with real vend; Guard = stand at spawn, attack on approach, return to post afterwards. |
| Role | None, Tank, Support, Attacker | Priority hint on the same skill set. Roles never grant class-inappropriate skills. |
| Companion mode (leader-controlled) | Passive, Defensive (default), Attack | Separate axis from Role. Passive suppresses monster acquisition but keeps follow, buff, heal and resurrection. |
| Daily cycle (town shells only) | 06:00-17:59 configured behavior; 18:00-21:59 Social; 22:00-05:59 Sit | behavior_base keeps the configured value for restore. Field and dungeon shells are unaffected. |
| Flags | immortal, mortal, attack_only, skill_only | mortal enables death and a timed respawn; skill_only bypasses the 70% basic-attack chance. |

Project mapping: Behavior maps onto Life Director macro goals (Combat to HUNT, Wander and Social to SOCIAL_BREAK, Sit to REST or IDLE, Guard to a future post-holding intent). Role maps onto the accepted M1 COMBAT_PROFILE catalog (Tank to COMBAT_SUPPORT or MELEE_DAMAGE, Support to HEAL_SUPPORT, Attacker to damage profiles). Companion mode maps onto the PLAYER_DIRECTED engagement policy a leader may set on a follower. The daily cycle is a concrete, cheap form of the Life Director "time of day changes activity" rule.

### 2.3 Movement ownership token and local navigation FSM

Source: core/population_engine_core.hpp (MovementOwner, MovementOwnerReason, LocalNavState), runtime/population_shell_runtime.cpp (population_shell_can_emit_movement), population_shell_state.hpp.

Exactly one owner may emit movement per tick: MovementOwner None, Combat, Loot or Roam, with a reason (TargetActive, LootActive, NoValidTarget, TargetSearch, PathRecovery), owner_since_tick, owner_lock_until_tick, a per-tick emitted flag, conflict counters (owner_switch_count, owner_blocked_count, owner_noop_count) and a decision trace id. The local navigation FSM steps DirectAdvance to WallFollow to Recover, remembers up to 16 blocked cells with an expiry tick, and keeps roam anti-oscillation memory (last target, last direction, last move tick). Movement is rate-limited to one walk per tick and a walk failure cooldown.

Project relevance: the same conflict exists between the Local Hunting lease, Supply journey, quest navigation and return-to-farm. The contract below is the reusable part; the FSM constants are defaults to validate, not rules.

### 2.4 Target and cadence defaults

Source: core/population_engine_core.hpp constants, conf/battle/population_engine.conf.

| Constant | Value | Meaning |
|---|---|---|
| combat tick | 100 ms | equivalent to mob_ai_hard |
| skill interval | 100 ms | minimum delay between skill uses per shell |
| basic attack chance | 70% | forced melee ticks so Rate 10000 skills cannot monopolise every tick |
| SP reserve floor | 15% | no skill below this |
| sticky target | 2000 ms | commitment window against ping-pong between equidistant enemies |
| target exclusion after forced clear | 500 ms | recently_cleared_targets map |
| stuck target attack timeout | 4000 ms | drop target with no progress |
| item pick timeout | 5000 ms | drop loot intent with no progress |
| attack fail clear count | 5 | consecutive failed attack commands clear target |
| skill fail clear target | 2000 ms | consecutive failed skill use clears target |
| approach cells | 2 | attack approach stop distance |
| mob tracker scan | 500 ms; radius 30 cells | detection cache 500 ms |
| LOS gate before cast | on | path_search_long no-wall check |
| strict skill gate | on | status_check_skilluse also required |

These are the same family as the 961ac3c autocombat matrix. They are candidate defaults for the M1 Local Hunting executor and must be confirmed by Project regression, never inherited silently.

### 2.5 AI flag set

Source: conf population_engine_ai (default 0x3D2), runtime/population_engine_combat.cpp.

| Flag | Default | Behavior read from source |
|---|---|---|
| ChaseRefresh 0x001 | off | re-evaluate chase path every step |
| TargetSwitch 0x002 | on | switch to a closer enemy mid-combat |
| SkillWhileChase 0x004 | off | evaluate skills while approaching |
| ReactiveCheck 0x008 | off | re-check skill conditions every tick |
| FleeOnLowHP 0x010 | on | non-Tank roles retreat when HP < 30% with a target; snap or walk away from the attacker; drop target at critical HP and re-acquire after recovery |
| SupportPriority 0x020 | off | support roles heal before self-buff |
| PackBehavior 0x040 | on | share a newly acquired target with nearby idle shells |
| KiteRanged 0x080 | on | ranged jobs hold max skill range |
| ComboAwareness 0x100 | on | chained skills fire in sequence |
| BossAvoidance 0x200 | on | non-Tank roles never target MD_BOSS |

Role behavior in the same tick: Tank intercepts a mob that is targeting a nearby real-party ally; Support closes healing distance when any nearby ally is below 50% HP; Attacker skips ally-targeted skills.

### 2.6 Data-driven skill policy

Source: files/db/population_skill_db.yml (58 jobs, 1369 entries), config/population_skill_db.hpp (PopSkillCondition), expanded_ai/*.hpp, runtime/population_engine_combat.cpp (population_engine_shell_reactive_cast).

Entry fields: SkillId, Level, Rate per 10000, State (any, has_target, no_target), Target (current, self, ally), Cooldown ms, Condition, CondValue, AroundRange and AroundTarget for ground skills. Load priority: population_skill_db.yml, then population_engine.yml Skills, then compiled job defaults, then skill tree scan.

Flat conditions (35): always; hp_below, hp_above, sp_below, sp_above; enemy_hp_below, enemy_hp_above; enemy_status, not_enemy_status, self_status, not_self_status, ally_status, not_ally_status; distance_below, distance_above; enemy_count_nearby, ally_count_nearby; map_zone; melee_attacked, range_attacked; ally_hp_below; has_sphere; enemy_hidden, enemy_casting, enemy_casting_ground, cell_has_skill_unit; self_targeted (3 s window, also non-mob attackers); enemy_element, enemy_race, enemy_is_boss; after_skill (sequential combo), damaged_gt (single hit above N% max HP), skill_used (specific skill used against the shell within 3 s), self_being_cast_on (proactive dodge).

Expanded conditions: a boolean tree of AND, OR, NAND, NOR, XOR, NXOR gates over predicates: any legacy token, <target>_<scname> status checks, and <target>_(hp_pct|sp_pct|hp|sp|distance)_(lt|le|gt|ge|eq)<n> numeric checks for self, enemy or ally, each with a not_ inversion.

Reactive cast: on every damage event the shell immediately evaluates self and ally buff skills whose condition passes now, mirroring rAthena mob_skill_db closedattacked and longrangeattacked.

Representative Priest policy from the shipped data: Heal self below 40%, Heal ally below 60%, Blessing and Increase AGI when the ally lacks the status, Kyrie and Aspersio likewise, Safety Wall when melee_attacked and self HP under 70% and no Safety Wall, Pneuma when range_attacked, Magnus when two or more enemies nearby, Turn Undead and Holy Light on Undead element, Lex Aeterna when the target lacks it, emergency Heal on damaged_gt 15, Pneuma when Asura Strike was used against the shell, town-only idle buffs on allies.

Project relevance: this schema is a mature floor for the M1 CLASS_AWARE_COMBAT_PROFILE tactical options and for the AutoSkill target and ground execution gate. rAthena mob_skill_db is its ancestor and already exists in Project native, so ADAPT means "express Project AutoSkill policy as data with these condition families", not "vendor this file".

### 2.7 Party companion contract

Source: population_engine.cpp (recruitment, consent, ownership, formation, command parsing, death lifecycle), runtime/population_engine_combat.cpp (role-aware combat, Resurrection), patches/0003-companion-loot-owner.patch, and the upstream companion development guide (ragnarokoffline.app docs/COMPANION_DEVELOPMENT.md at the same pin).

Recruitment: a real player whispers party, pt, join or invite to a shell. Consent binds to that account for 60 seconds; during the window the shell stops walking and fighting. A formal rAthena party invitation is still required and the server completes acceptance directly because the shell has no socket. The shell clears its synthetic population party id before joining the real char-server party. Default cap is four companions per party (configurable to eleven; MAX_PARTY is twelve including the leader). Removing a companion releases the binding and the shell.

Ownership and follow: companion_owner_account identifies the owner. The shell walks toward the owner at ordinary distances and teleports to a free cell nearby when it leaves the visible area or the owner changes map. Server-side placement performs the work a client LoadEndAck would finish. Idle companions take deterministic, unobstructed formation cells around the owner; combat, support movement and owner movement take priority over formation.

Commands: only the current real-player party leader, only in party chat. attack or atk, defensive or def, passive or pass; roles tank or tk, support or supp, attacker or dd. Long words may sit inside a sentence; short aliases must be the whole message. Role assignment requires the exact shell name and exactly one role token and is confirmed by the shell in party chat. Conflicting mode words in one message are rejected.

Modes: Attack selects the closest valid monster within 12 cells of the owner. Defensive follows the owner's target and reacts to monsters threatening party members. Passive clears monster targets while follow, buff, heal and resurrection continue.

Death: a dead companion remains the same player actor, in the party and targetable, while the owner stays on the map. Priest-line shells cast fixed level 3 Resurrection with an intentionally unlimited virtual Blue Gemstone; Yggdrasil Leaf by a real player also works. If the owner leaves the map while the companion is dead, cleanup releases it. Ambient mortal shells keep their timed respawn.

Loot and ammunition: patch 0003 attributes a recruited shell's drop ownership to its recruiter on the same map and excludes shells as item-share recipients. Ranged ammunition is virtual: population_shell_ammo provisions arrows, bullets, spheres, shuriken or kunai through pc_isequip and pc_equipitem, selects useful elemental ammo for the current target, repairs the stack after map changes, and never stocks past the first overweight threshold.

Upstream invariants worth inheriting: recruitment requires the owner binding, never a real-looking party id alone; consent is one player, one shell, time-limited; the companion cap must survive kick and recruit cycles; a dead same-map companion keeps its actor and GID; a dead companion cannot follow across maps; party commands are leader-only and party-chat-only; passive suppresses acquisition but never support; roles never invent skills.

Upstream limitations stated in its own guide: companion identity, role and mode are runtime-only and do not survive a server restart; no hiring UI; no level-gap refusal; behavior coverage depends on YAML content.

### 2.8 Ambient life and population economics

Source: runtime/population_engine_path.cpp (wander), population_engine.cpp (chat timer, demand-driven fill), files/db/population_chat.yml, third-party/population-engine/README.md measurements.

Wander: timer 500 ms, at most 50 shells start a step per tick, radius 12 cells, cooldown 1000 ms plus 0-1000 ms jitter, and only on maps where a real player is present.

Chat: 19 categories and 362 lines (greet, idle, hunt, grind, lost, shop, party, reaction, question, banter, job_flavor, whisper_vibe, night_day, pvp, pvp_kill, pvp_taunt, party_invite_accept, party_invite_decline, vendor_call) with {name} {map} {job} placeholders and a name blocklist. Timer 1500 ms, at most 10 speakers per tick, per-shell cooldown 15000 ms plus 0-5000 ms jitter. Category selection is context-aware: vendors call out, arena shells taunt, hunters talk hunt, Social or Wander shells use idle, then the profile pool. A shell whispers back when addressed by name.

Demand-driven population: an occupied-map set is refreshed at most once per second from the pc list; fill and vendor placement skip unoccupied maps; shells on maps vacated longer than five minutes are released; autosummon interval drops from 10 s to 2 s. density_pct (10-500) scales category totals and per-map caps without a rebuild.

Measured cost (Alpine musl arm64, map-server only, packetver 20221005, 4 GiB guest): engine off 439 MiB and about 1% CPU; engine on with nobody logged in 435 MiB and 0.9%; cap 200 gives 163-184 shells at 510 MiB and 5.7%; cap 2000 gives 1855 shells at 960 MiB and 22-25% of one core. Resident cost is about 0.3-0.4 MB per shell. CPU is the constraint because the map server is single-threaded. Cost with a real player online was not measured upstream.

### 2.9 Confirmed gaps

Source reading confirms these are absent, so NO_PUBLIC_EVIDENCE becomes NOT_PRESENT for this pin: no supply trigger, buy, sell or storage journey; no self-directed cross-map travel (only owner-follow teleport; ambient shells drift back to their spawn map); no quest or NPC dialogue; no restart or reconnect resume for companions; ambient loot is primarily vendor stock and companion loot is routed to the owner; no Event Ledger equivalent. Population tables load from a single db path with no import merge.

## 3. @autopilot (SeravySensei)

### 3.1 Scope statement from source

A unit.cpp comment states the feature is meant for controlling secondary characters in a party led by a human, not for botting. A solo branch exists (leader is self or no party: seek the nearest reachable mob within MAX_WALKPATH) and the author accepts that a solo leader may get stuck when no enemies remain nearby.

### 3.2 Command and state model

Source: src/custom/atcommand.inc, src/custom/atcommand_def.inc, src/map/pc.hpp.

@autopilot Tank, Tank+, Skill, Support or Off sets autopilotmode 1 (Tank; Tank+ also sets specialtanking), 2 (Skill: ranged attacks, ranged DPS and support skills) or 3 (Support: support skills only, never attacks). @autopilothom applies the same three modes to the homunculus. @autopilotsp 0-100 sets the SP percentage at which SP items are used. @autopilotdist sets the preferred distance between party members and the leader. @autosong, @autosong2 and @autosong3 select Bard, Dancer, Minstrel and Wanderer songs. @autospec toggles conditional skills such as Concentration and Heat Barrel. @autoelem picks an elemental with a three-character code. All state lives in sd->state and is lost on logout; nothing is persisted.

### 3.3 Tick contract

Source: unit.cpp TIMER_FUNC(unit_autopilot_timer).

Skip when mode is 0, while warping, when the block is not a PC, when dead or when pc_cant_act. Resolve the party leader on the same map, its distance and the leader's autopilotdist. Stand when the leader stands. Mount or dismount to match the leader (RA_WUGRIDER level 3 or item 12622). Collect reachable targets. If the leader has left the map and a warp NPC is reachable, walk into the nearest warp and return. Return while sitting. Recover SP toward the configured goal. Emit party-chat complaints. Compute danger. Use an HP item at 50%. Run the class skill chains. Then either the tank branch (acquire and fight) or the follow branch.

### 3.4 Danger model

Source: finddanger, finddanger2, inDanger, inDangerLeader.

A mob within 14 cells counts only when its target_id is the character. The mob is ignored when the character is already protected against it: Pneuma or Tatami against range above 3, Safety Wall against range 3 or less, or a Firewall standing between them. Danger is the mob distance minus the mob attack range; the smallest value wins. inDanger returns 999 under Kyrie. inDangerLeader ignores protections and is used to decide whether non-tanks may approach the leader.

### 3.5 Tank pull

Source: provokethis and the tanking skill block.

A tank pulls a mob only when it is not already provoked by the tank, has a target, the target is not the tank, the mob is neither undead nor boss, the current victim is not another Tank-mode character, and the victim is a Wizard-line character or has HP below five times the mob attack. The nearest reachable candidate wins. Pull skills are preferred in this order: Phantom Thrust, Cannon Spear, Banishing Point, Vulcan Arm, Axe Boomerang, Shield Boomerang, Spear Boomerang; Provoke is the last resort because it raises mob ATK.

### 3.6 Tank targeting

With no party, or when the character is the leader, target the nearest walkable mob within MAX_WALKPATH. With a leader, target the nearest mob within the leader's range cap and discard it when the path length exceeds 29 cells because it is probably behind a wall. Ranged normal attack is used only when the leader is within 12 cells; arrows and ammo are switched by target element and an ASPD potion is used before attacking.

### 3.7 Follow and formation

A tank stands 2 plus autopilotdist cells ahead of the leader along the leader's facing direction with one cell of jitter. A non-tank whose leader is safe keeps the autopilotdist offset along the leader's facing and adds two cells of jitter only while the leader is stationary, because diagonal walking is slower and jitter makes followers fall behind. A non-tank whose leader is under attack holds at most six cells and steps one cell along the path toward the leader when farther away or when line of sight to the leader or to the dangerous mob is blocked, which prevents the party from being stuck behind a corner. Followers sit when the leader sits within 14 cells (Tension Relax when known). When the leader has left the map, the follower walks to the nearest warp NPC.

### 3.8 Self maintenance

recoversp: Ancilla (12333) is always used when SP is below the goal or below 25%; otherwise the first available of Grape Juice 533, Honey 518, Grape 514, Strawberry 578, Orange 582, Blue Potion 505, Light Blue Potion 11502, Yggdrasil Seed 608, Yggdrasil Berry 607. usehpitem at 50% HP: Novice Potion 569 and 11567, then 501, 502, 503, 504, 512, 515, 513, 520, 521, 522, 529, 530, 538, 539; skipped when Potion Pitcher 5 is known and SP is at least 50 because the item will be thrown instead. aspdpotion uses 657, 656 or 645 when no ASPD status is active. Party-chat complaints are throttled by a random draw (one in 50 or one in 100 ticks): overweight at 50%, SP below 10%, no armor, no weapon, no shield for non-Taekwon, and low Blue Gemstones for Resurrection.

### 3.9 Skill policy shape

The remaining roughly 8000 added lines are hard-coded per-class if-chains covering every class through the third jobs, homunculus, Star Emperor, Soul Reaper and Rebellion. Element gating uses elemstrong and elemallowed on the mob defense element; AOE priority counts enemies around the tank or human party members; emergency spells fire when inDanger (Frost Diver, Napalm Beat, Safety Wall, White Imprison and similar); the character complains when SP is low instead of stopping. Population Engine expresses the same knowledge as YAML data, and the Project should follow the data-driven form.

### 3.10 Stale and gaps

The code uses the sc->data[] status API that current rAthena replaced with getSCE, requires a raised MAX_WALKPATH and disabled official walkpath in client.conf, and has no persistence, supply, quest, storage or reconnect handling. Warp following is a heuristic toward the nearest NPC. The author acknowledged stuck behavior on the forum. Code is REJECT_LEGACY; the contracts in 3.3 to 3.8 are ADAPT.

## 4. AzzyAI and AzzyAI-RE

### 4.1 Where it runs

Lua under the RO client AI/USER_AI folder; the client executes it for homunculus and mercenary only. This is EXTERNAL_TO_RATHENA and cannot run inside the Project headless runtime. AzzyAI-RE keeps compatibility with 2017 to 2025 ragexe clients and adds Homunculus S and mercenary skill delay maps.

### 4.2 Per-monster tactic vector

MyTact[mobid] is a vector of basic tactic, skill use, kite policy, cast reaction, pushback, debuff, skill class, rescue, an aggro threshold, snipe, kill-steal policy, weight and chase policy. The basic scale is TACT_IGNORE 0, ATTACK_L/M/H 2 to 4, REACT_L/M/H 5 to 8, REACT_SELF 9, SNIPE_L/M/H 10 to 12, ATK_L_REACT_M 13, ATTACK_LAST 14, ATTACK_TOP 15, TANK -1 and TANKMOB -2. Kite is never, react or always. Cast is passive or react, with specific reactions for provoke, sandman, freeze, decrease AGI, Lex Divina and breeze. Chase is normal or always.

### 4.3 Config semantics worth keeping

AggroHP 60 (attack only above this HP), FleeHP 20, RescueOwnerLowHP 80, HealSelfHP 80, HealOwnerHP 90, FollowStayBack 2, StationaryAggroDist 14 against MobileAggroDist 7, StationaryMoveBounds 15 against MobileMoveBounds 3, IdleWalkDistance 14, AttackSkillReserveSP 80, AutoMobCount 5, TankMonsterLimit 5, AttackTimeLimit 10000 ms and ChaseSPPause. The stationary against mobile split, where an owner who sits allows a wider aggro and movement radius than an owner who walks, is the reusable idea for FOLLOW_SUPPORT.

### 4.4 Selection

GetEnemyList filters by tactic, aggro mode (snipe, aggro, nonaggro, tank, rescue), a kill-steal check and move bounds measured from the owner. SelectEnemy converts tactic plus whether the mob is aggressive to a friend into a priority, breaks ties by distance, keeps the current target unless it is within three cells (opportunistic switching) and skips targets whose unreachable count exceeds one. GetFriendTargets assists what friends are attacking. DoIdleTasks drains a command queue, heals, buffs and rests when the owner sits.

### 4.5 Applicability

Pattern only: per-monster policy (parity with OpenKore mon_control, an open gap in the combat dossier), owner-relative bounds and kite policy. No code reuse. Classification: pattern ADAPT, code NOT_APPLICABLE.

## 5. Capability ownership map

| Capability | Source | Reuse form | Project owner | Milestone |
|---|---|---|---|---|
| Headless shell lifecycle | Population Engine | REUSE, absorbed | PA native | done |
| Movement ownership token and local navigation FSM | Population Engine | ADAPT contract | Local Hunting executor and PA journey | M1 |
| Target and cadence defaults | Population Engine, 961ac3c | ADAPT defaults | Local Hunting executor | M1 |
| Data-driven skill policy schema | Population Engine | ADAPT schema | AutoSkill tactical options | M1 |
| Reactive cast on damage | Population Engine | ADAPT | Local Hunting executor | M1 |
| Role model Tank, Support, Attacker | Population Engine, @autopilot | ADAPT | COMBAT_PROFILE HEAL_SUPPORT, COMBAT_SUPPORT, FOLLOW_SUPPORT | M1 Stage 3C |
| Tank intercept and pull rules | Population Engine, @autopilot | ADAPT | Party Support | M1 Stage 3C |
| Leader follow, formation, sit with leader | @autopilot, Population Engine | ADAPT | FOLLOW_SUPPORT | M1 Stage 3C |
| Danger distance model | @autopilot | ADAPT | survival and recovery decision inputs | M1 |
| Consent-based recruitment | Population Engine | ADAPT | PL2 Social PA invitation policy | PL2 |
| Leader-only party chat commands | Population Engine | ADAPT | player interaction runtime | PL2 |
| Behavior vocabulary and daily cycle | Population Engine | ADAPT | Life Director REST, IDLE, SOCIAL_BREAK | M3 / WORLD_OWNED V0 |
| Wander and chat throttles | Population Engine | ADAPT | PA town-life execution for Life Director | M3 |
| Demand-driven population and cost figures | Population Engine | ADAPT as planning input | resident capacity planning | M3 / PL2 |
| Self-maintenance item lists | @autopilot | REFERENCE only; Project Supply and Recovery are authoritative | PA Supply and Recovery | done |
| Party-chat complaints | @autopilot | ADAPT as Event Ledger facts feeding Diary | Life Director and Diary | PL1 |
| Per-monster tactic vector | AzzyAI, OpenKore mon_control | ADAPT pattern | target policy | M1 |
| Owner-relative aggro and move bounds | AzzyAI | ADAPT pattern | FOLLOW_SUPPORT | M1 Stage 3C |

## 6. Behavior contracts ready for acceptance drafting

Each contract records input, state, success, failure, timeout and resume in the OpenKore reference format. They are specifications for Project acceptance tests, not implementation orders.

MOVEMENT_OWNERSHIP_TOKEN. Input: a movement request from Combat, Loot, Roam or Journey with a reason. State: current owner, owner since, lock until. Success: one walk per tick from the owner; a higher-priority owner (parent intent, then Journey, then Combat, then Loot, then Roam) may take the token and the switch is counted and traced. Failure: a lower-priority request while locked is counted as blocked and emits nothing. Timeout: lock expiry releases the token. Resume: the previous owner re-requests on its next tick.

COMPANION_CONSENT. Input: a whisper containing party, pt, join or invite from a real player. State: consent bound to that account with a 60 s expiry; wander and combat paused. Success: a formal party invite from that account is accepted server-side and the shell becomes a companion of that owner. Failure: another account's invite is ignored; a full companion cap refuses. Timeout: consent expires and normal behavior resumes. Resume: none required.

TANK_INTERCEPT. Input: a mob targeting a party ally, the ally's HP and job, the mob's boss and undead flags. State: current target. Success: the tank redirects the mob to itself using a pull skill before Provoke. Failure: boss, undead, an ally that can absorb five hits or a victim that is another tank leaves the target unchanged. Timeout: attack fail count clears the target. Resume: re-scan next tick.

LEADER_FOLLOW. Input: leader position, facing, sitting state, danger to the leader, configured distance. State: follower role. Success: tank holds ahead of the leader; non-tank holds the configured offset when the leader is safe and at most six cells with line of sight when the leader is under attack; follower sits when the leader sits. Failure: no leader on the map triggers the warp-follow heuristic. Timeout: none. Resume: recompute every tick.

DANGER_DISTANCE. Input: mobs within 14 cells whose target is the character, their attack range, the character's protective statuses. State: none. Success: the smallest distance minus range, or 999 when protected. Failure: none. Timeout: none. Resume: recompute every tick.

DAILY_LIFE_CYCLE. Input: server hour, configured base behavior, map category. State: current behavior and behavior_base. Success: town residents switch to Social in the evening and Sit at night and restore the base behavior in the morning. Failure: field and dungeon residents keep their configured behavior. Timeout: none. Resume: recompute on the hour boundary.

CHAT_THROTTLE. Input: eligible shells, context category. State: per-shell last line tick. Success: at most ten speakers per 1500 ms tick, each shell at least 15 to 20 s apart, category chosen by context. Failure: names on the blocklist are skipped. Timeout: none. Resume: none.

SKILL_CONDITION_GATE. Input: a skill entry with State, Target, Rate, Cooldown and Condition. State: per-skill next-use tick, global skill cooldown, last cast, last skill used on self. Success: a cast only when the condition tree, LOS, status_check_skilluse, SP reserve and cooldowns all pass. Failure: a failed cast clears the target after 2 s of repeated failure. Timeout: cooldown expiry. Resume: re-evaluate next tick or immediately on damage for reactive entries.

## 7. Risks

| Risk | Consequence | Mitigation |
|---|---|---|
| Copying @autopilot code into current rAthena | compile failures from the retired status API, hidden walkpath dependencies, stuck behavior | contracts only; implement against Project native head with bounded tests |
| Treating Population Engine companions as persistence proof | resident identity lost on restart | Project PA already persists agent state; keep resident state in PA and Life Director stores |
| Inheriting cost figures as Project capacity | wrong resident cap | measure on the canonical map server with the Project rAthena build before planning population |
| Copying AzzyAI Lua | license notice permits unmodified distribution only | pattern extraction, no code |
| Advertising town life as autonomy | AUTO_FARM plus wander is still not a Life product | Life Director remains the decision layer; these are execution primitives |

## 8. Version and stale table

| Source | UPSTREAM_BASELINE | LAST_REVIEWED | VERSION_CONFLICT | STALE_REFERENCE |
|---|---|---|---|---|
| Population Engine | 2677ba6a (vendored a191b70; rAthena e985006) | 2026-09-28 | Patches target the Flux159 rAthena fork; re-derive against Project native head | NO |
| @autopilot | 93c7507c (base 752d3143) | 2026-09-28 | sc->data[] API, MAX_WALKPATH, 2019 skill data | YES for code, NO for contracts |
| AzzyAI | dc014477 | 2026-09-28 | client-side only | YES (2020, unmaintained) |
| AzzyAI-RE | 014c3e3e | 2026-09-28 | client-side only | NO |

## 9. Application to current M1 stabilization rows

The mined contracts are usable now, before any autonomy work, because the M1 required closure contract in docs/openkore-reference/m1-core-hunting-closure.md already names the transitions that are unproven. Each row below pairs a PARTIAL M1 row with the source-verified floor a worker can turn into the bounded fixture that row demands. The floor is a starting value to validate against Project regression, never a value to inherit silently.

| M1 row | FIRST_BROKEN_TRANSITION (closure table) | Mined floor | Fixture it enables |
|---|---|---|---|
| H02 Retarget | give-up reasons and TTL differ | Population Engine sticky target 2000 ms, target exclusion 500 ms after forced clear, recently_cleared_targets map, target_lost_tick; AzzyAI Unreachable counter cap | reason-specific bounded retarget proof with a typed RETARGET reason per clear |
| H03 Same-map path | deviation and repath parity unproven | Population Engine local navigation FSM DirectAdvance, WallFollow, Recover with 16 blocked cells and expiry, path_exec_fail_count, last_move_fail cooldown, one walk per tick | bounded no-progress fixture that asserts state progression instead of blind re-walk |
| C05 Skill fallback | no legal live hit or no-hit proof | Population Engine 70% forced basic attack, skill fail clears target after 2000 ms, SP reserve 15%, LOS gate before cast | wait, retarget or explicit fallback fixture with a deterministic branch per failure |
| C06 Attack retry | failure reasons and limits unclassified | Population Engine attack_fail_count clear at 5, move_fail_count, last_skill_fail plus last_failed_target; @autopilot path length over 29 discarded as wall | separate approach, cast and target retry tests with explicit ceilings |
| C07 Lost target | lost, unreachable and killed unproven | Population Engine target_lost_tick and exclusion window; AzzyAI unreachable versus killed handling in SelectEnemy | typed reason and rescan proof |
| C08 LOS and unreachable | LOS and wall cases untested | Population Engine path_search_long pre-cast gate; @autopilot shootable and reachable split (isshootable, isreachable) | bounded legal range and LOS fixtures |
| C13 Conditions | enabled-action predicate subset stops before command | Population Engine 35 condition families plus boolean trees; State has_target or no_target; Target self, ally or current | transport a supported condition subset and disable the remainder explicitly |
| C19 Target priority | aggressive, party and clean priority unproven | AzzyAI priority raises when the mob is aggressive to a friend or self, tie-break by distance, kill-steal check; Population Engine Defensive mode reacts to monsters threatening party members | M1 target matrix without a monster picker |
| R01 HP threshold | native 30/60 and stack 70/80 differ from pinned 40/100 | Population Engine non-tank flee at 30%; @autopilot HP item at 50%; AzzyAI FleeHP 20 and HealSelfHP 80 | evidence table for the accepted action-specific gate; the decision stays with Project Control |
| R05 Recovery skill | stored self-skill row conditions stop before action | Population Engine buff maintenance recasts when the status expires (not_self_status) and reactive cast on damage | enabled-row predicate and cast effect proof |
| R15 Retry and timeout | per-action retry ceilings unproven | Population Engine PE_SHELL_DEFER_MAX_ATTEMPTS 150 at 200 ms (about 30 s), attack timeout 4000 ms, item pick timeout 5000 ms | deterministic no-progress limit tests |
| R16 Stuck | legal fallback and terminal state unproven | Population Engine blocked-cell memory, Recover state and walk failure cooldown; @autopilot acknowledged stuck is the negative example | no rapid identical retry and a safe terminal |
| R19 Quarantine | safe failure terminal not covered in core flow | Population Engine typed start rejection codes (MAP_TOWN_BLOCKED, OVERWEIGHT_BLOCKED, INVALID_MAP, NOT_ACTIVE_OR_WARPING and others), manual_stop_requested, action_on_end none, return-to-savepoint or relog | explicit blocker code per terminal instead of a generic failure |

Rows outside this table (world travel, supply, loot, weight, state projection, factual events) keep their existing owners; the mined sources add nothing above the Project Last-Good there.

Status of the autonomy line while stabilization runs: the WORLD_OWNED Life Director V0 and PA adapter V0 PoC remain on worktree terminal-arpg-life-director-v0 at f5a30f40eaa4451776f52a96ffc2677fb5263ff0 (branch feature/world-owned-life-director-v0), unmerged and parked. Their known design corrections (interrupt ownership belongs to the PA reflex layer, GOAL_BLOCKED escalation, persisted state with revision CAS) are recorded in docs/project-control/pl-world-owned-pa-adapter-v0-results.md on that branch and are not scheduled until Project Control reopens the line.

## 10. Commercial closed-source reference: ronovelty.com (Shakto)

```text
SOURCE = https://ronovelty.com (WooCommerce public Store API /wp-json/wc/store/v1/products)
SNAPSHOT_DATE = 2026-09-29
CATALOG = 70 products (plus 1 test item), USD 3-800, all rAthena source modifications
LICENSE = COMMERCIAL_CLOSED_SOURCE; no source was obtained or read
CLASSIFICATION = REFERENCE_ONLY (feature list as specification input; no code, no purchase, no copy)
EVIDENCE_STRENGTH = VENDOR_MARKETING_TEXT; every row below is an author claim, not verified behavior
```

The Project may use these feature lists to check M1, Party Support and population specifications for missing behavior. It may not treat them as proof that a behavior works, and no product is adopted.

### 10.1 Products relevant to Project worklines

| Product | Price | Claimed features worth comparing | Project owner and use |
|---|---|---|---|
| Enhanced Autoattack System V2 | USD 125 | server-side farm with the client closed (@afk); random-coordinate path calculator on worker threads; walk straight until obstacle; closest-first ring scan over map buckets; heal skill, HP/SP potion and sit/stand thresholds; auto-detected attack and buff skills; status-based rebuff without timers; buff items; pickup all/none/list and card-only mode; monster ignore list and "ignore aggressive monsters not on list"; teleport by Fly Wing or skill on low HP, on idle timeout, or when more than N monsters target the player; Token of Siegfried or save-point return on death; end action none, save point or logout; melee only when SP below a value; per-mode enable in town/PvP/GvG/BG; separate EXP and drop ratio while active; concurrent-use cap per IP or Gepard ID; auto quiver opening; element-aware ammo switch; Sage autospell; Taekwon and Monk combos; start/stop/configure through a rental item | M1 Local Hunting; see 10.2 |
| Enhanced Autoattack System V1.0.5 | USD 40 | same family up to rAthena 2024; teleport away when an MVP appears; loot-first or fight-first priority; configurable minimum move distance; name prefix while active | M1 Local Hunting |
| Autosupport / Autobuff System | USD 350 | heal and buff target selection (self, party leader, selected members, whole party) with skill level and HP threshold; buff items; follow a chosen player at a distance with same-map or cross-map teleport, also while AFK; auto resurrection of nearby party members; private-message commands (follow me, bless me, pneuma you, warp 1, safety me) with an allowlist of who may command; auto shutdown when the support character is the last party member online; party-chat alerts when too far from the leader or out of Blue Gemstones; death response by save point or Token of Siegfried; Priest, Bard/Dancer songs, Crusader devotion, Alchemist Potion Pitcher/FCP | M1 Stage 3C Party Support (HEAL_SUPPORT, FOLLOW_SUPPORT); PL2 player interaction |
| Fake Players (bundles Autoattack V2) | USD 500 | weekday and weekend hourly population curves with smoothing and optional weekend boost; weighted town rectangles to avoid clumping; class profiles with stats, gear, skills, hats and preferred hunting maps; grind or AFK-in-town behaviors; intent-matched short chat replies (greet, price, WTB/WTS, LFG, help) with typing delay, per-player and global cooldowns and placeholders (name, map, level, direction, nearby mob); optional staging on empty maps before fanning out to avoid visible pop-in; YAML configuration | M3 / PL2 population and Life Director town life; compare with Population Engine sections 2.8 and 5 |
| Rental Offline Vending System | USD 80 | vend or buy shop for any job while playing or offline; 3-5 items; rental period; 5% commission above 10,000,000 zeny; items and zeny returned through RoDEx; one shop per character | future economy or Life activity; not M1 |

Smaller products that match player-visible farm feedback: @session (experience meter), @killcounter, @showrare (message when a drop or steal is below a chosen rate), @nolootid (exclude items from autoloot), @partybuff (party member buffs in the party window), @ltp (last position before teleport on the minimap). World and event systems in the catalog (MVP tracker, MVP tomb top damage and drops, MVP state restore after restart, Town Relations, Guild Contribution, Faction, ranked PvP, WoE statistics, GearScore, card and item collection, Noitem/NoSkill/skillconso mapflags, per-map and global drops) are outside current worklines and are listed for later product planning only.

### 10.2 Gap check against current Project specifications

| Claimed behavior | Project status | Suggested owner |
|---|---|---|
| Teleport when more than N monsters target the player | Not in the M1 closure table; H05 covers only no-target Fly search | M1 H05 / R16 extension, requires Project Control decision |
| Leave the area when an MVP or boss appears | Not specified; Population Engine BossAvoidance only skips targeting | M1 target policy (C19) |
| End action after farm stops: none, save point, logout | R19 safe terminal is unproven; this is a candidate terminal set | M1 R19 |
| Status-based rebuff without timers | R05 recovery skill row is PARTIAL | M1 R05 |
| Melee only below an SP value; skill-only jobs | C05 skill fallback is PARTIAL | M1 C05 |
| Ignore aggressive monsters not on the list | Project AUTO_FARM is map-only with no monster picker by product decision | NOT_APPLICABLE to player UI; internal policy only |
| Support follow with cross-map catch-up, command allowlist, last-member-online shutdown, low-catalyst alert | Party Support profiles accepted, PARTY_HEAL and PARTY_FOLLOW not implemented | M1 Stage 3C Party Support |
| Separate EXP and drop ratio while automated; concurrent automation cap per IP or device | No Project policy | Product and operations decision, not an engineering default |
| Population time curve, weighted town areas, staged spawning | No Project policy | M3 / PL2 population planning |


### 10.4 Fake Players demo videos (observed 2026-09-29)

Two vendor videos are embedded on the Fake Players product page: "Fake Players - Plugged with autoattack" (https://youtu.be/JFgFVyEqVN8, 12:45, published 2025-09-28) and "Fake players - Training ground" (https://youtu.be/aByUrDmCv4I, 2:27, published 2025-10-02). Neither has captions and both descriptions only link the product page. Observation used the public YouTube storyboard previews (320x180 frames every 5 s and every 2 s), so text in chat bubbles and the chat log is not readable; only on-screen behavior is recorded.

| Time | Observed behavior | Maps to |
|---|---|---|
| Training ground 0:00-0:30 | Several hundred shells packed on a small island map, then removed | Staging on large empty maps before fan-out |
| Training ground 0:36-1:30 | Shells inside indoor rooms casting area skills together | Class skill use at scale |
| Training ground 1:50-2:27 | Shells spread across a field around monsters, a few chat boxes | Grind behavior after fan-out |
| Autoattack 0:00-2:10 | Town square, a handful of shells walking, speech bubbles over heads while the recorder stands still | Town wander plus ambient and reply chat |
| Autoattack 3:00-4:30 | Dungeon, shells and the recorder fighting with skill effects and damage numbers | Shell autoattack in combat |
| Autoattack 4:30-5:10 | Field maps with shells fighting | Field grind |
| Autoattack 6:00-12:00 | Town market area, recorder stands next to shells, chat bubbles appear repeatedly and the chat log grows | Player-to-shell chat replies with typing delay and cooldown |
| Autoattack 12:00-12:45 | Field with skill effects | Combat |

Assessment: the videos show nothing the vendor text does not claim, and nothing beyond the source-verified Population Engine floor except time-of-day population curves, intent-matched replies and staged spawning. Those three are configuration and scheduling logic on top of a headless shell, and the Project already has the shell lifecycle (PA lineage root 3ffdad1) and a GPL-3.0 reference implementation of population, wander and chat (section 2).

### 10.3 Rules for use

Cite a row here as "vendor claim, ronovelty.com, 2026-09-29" when it motivates a requirement. Before any implementation, the requirement still passes PRE_IMPLEMENTATION_REUSE_GATE against rAthena source, Project Last-Good and the open-source floors in sections 2 to 6. Do not purchase, decompile or copy any product without a separate Project Control decision and license review.

## 11. Fake player ecosystem survey (2026-09-29)

```text
QUESTION = Is there an open-source implementation closer to the Shakto Fake Players feature set than Population Engine?
ANSWER = NO. Population Engine remains the only lawful, source-available and feature-complete reference.
MODE = EVALUATION_ONLY (no implementation authorized by this survey)
```

| Source | Verified facts | Classification |
|---|---|---|
| YlenXWalker/Population-Engine (https://github.com/YlenXWalker/Population-Engine) | Public, GPL-3.0, single branch main, 5 commits, head a191b70c "fix build in linux" 2026-05-28. The 2026 forum statement that the GitHub repository is private is outdated. | ADOPT_PATTERN. This head is exactly the vendored base in Flux159/ragnarokoffline.app, so sections 2.1 to 2.9 already cover the latest upstream; track upstream here for future changes. |
| Flux159/ragnarokoffline.app third-party/population-engine (2677ba6a) | Upstream plus RAGNAROKMAC changes: recruitable companions, demand-driven spawning, density setting, virtual ammunition, appearance and naming fixes. | ADOPT_PATTERN; already mined in section 2. |
| lnfernu/Frankenstein-Ro (https://github.com/lnfernu/Frankenstein-Ro, head 4ecc37ee) | GPL-3.0. README describes an experimental Fake Player system inspired by OfflineRO, disabled by default and enabled through npc/re/mobs/cust_wsm.txt. That file is 290 lines of permanent monster spawns that use player-look monster IDs (for example Anya 20022, Cenia 20024, Nano 2551, Lando 20021, Knight Arms 20826) on fields and dungeons. | REFERENCE_ONLY. Lowest-cost crowd illusion with monsters; no shell, chat, party or life behavior. |
| OfflineRO Pre-Renewal Pack (https://ragnarokoffline.github.io/) | Search results mention fake-player related files. Frankenstein-Ro names OfflineRO as its inspiration. Contents and license were not opened. | UNVERIFIED, expected to be the same monster-spawn approach. Open and license-check before any citation. |
| Zell [SCRIPT COMMAND] Fake Player (https://rathena.org/board/topic/120751-release-script-command-fake-player/) | Forum post 2019-08-26 adding a fakeplayer(...) script command that creates a fake player and returns its GID; 2019-09-01 follow-up fakeplayercommand.txt wrapper. No GitHub repository confirmed; license unknown. | NOT_APPLICABLE. Spawn only, no AI; Project PA shell already exceeds it. |
| rAthena forum topic 69703 (about setting a fake player online) | Historical discussion of reusing the login path (clif_parse_WantToConnection); current rAthena requires building and maintaining map_session_data directly. | NOT_APPLICABLE; historical background solved by the PA fd=0 shell. |
| dastgirp/HPM-Plugins, Hercules forum topic 21970, Hercules Plugin Manager wiki | No autonomous fake-player plugin found; forum thread is about appearing AFK; HPM plugins are Hercules-only C sources. The @autoattack plugin controls a real logged-in character. | NOT_APPLICABLE (Hercules plugin API is not rAthena). |
| hendra814 GitHub | Only rathena-1 (GPL-3.0 fork, 2024-06), my-script and ROenglishRE. No standalone fake-player project. | NOT_APPLICABLE. |
| GitHub repository search "fake player rathena", "fakeplayer ragnarok" | No results. | Search exhausted for repositories; Hercules-specific repository search was not run. |

Shakto-only behaviors with no open-source implementation found: weekday and weekend population time curves, intent-matched chat replies with placeholders and typing delay, and staged spawning on empty maps before fan-out (section 10.4). These remain Project design work on top of the PA shell and the Population Engine patterns.
