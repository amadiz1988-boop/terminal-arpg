# rAthena Server-Side Auto Combat Reference

```text
TOPIC_ID = RATHENA_SERVER_SIDE_AUTOCOMBAT
RESEARCH_DATE = 2026-09-21
QUESTION = What server-side auto-combat floor is publicly evidenced in rAthena community work, and where must Ghost Island PA keep its own lifecycle contract?
PROJECT_RELEVANCE = AUTO_FARM combat, target/retarget, loot, teleport, death, offline behavior and cross-map Supply boundary.
UPSTREAM_SOURCE_CHECKED = rAthena native source at project head ff72578f608935d1df5d664b3e9df9d436361043; Atlas baseline e985006171d2eb320ee512a653f4c83aea3d81b6.
SOURCE_PRIORITY = current project source -> authoritative upstream -> official docs -> high-value rAthena forum evidence
FORUM / WIKI FINDINGS = Six public community implementations provide attributed feature claims; source attachments and runtime correctness were not independently compiled in this pass.
CURRENT_VERSION_APPLICABLE = PARTIAL
PROJECT_LAST_GOOD_CHECKED = docs/reference-mining/topics/monster-ai-combat-target-retarget.md, docs/reference-mining/topics/navigation-warp-portal-pathfinding.md, docs/reference-mining/topics/item-loot-inventory-storage-weight.md, docs/reference-mining/topics/reconnect-session-character-lifecycle.md and current persistent_agent.cpp.
CLASSIFICATION = ADAPT
CANONICAL_SOURCE_POINTERS = docs/rathena-reference/reference-index.yml, docs/reference-mining/rathena-autocombat-capability-matrix.yml and the sources listed below.
PROJECT_USAGE = Use the same-map floor as a reference. Keep cross-map Supply, return-to-farm, resume, reconnect and Event Ledger semantics in the Project PA contract.
KNOWN_RISKS = Forum claims can exceed public source evidence; same-map restrictions, stale revisions, CPU cost, storage-hook ambiguity and offline persistence gaps require explicit classification.
STALE / VERSION CONFLICT = Historical 2012 and 2019 patches are stale unless separately ported. Community claims do not supersede current Project authority.
ATLAS_UPDATED = YES
REFERENCE_IS_FLOOR_NOT_CEILING = YES
RATHENA_AUTOCOMBAT_IS_SAME_MAP_BIASED = YES
CROSS_MAP_SUPPLY_REQUIRES_PROJECT_CONTRACT = YES
NO_PUBLIC_EVIDENCE != NOT_SUPPORTED
NO_PUBLIC_EVIDENCE != PASS
```

## Scope and evidence standard

This dossier surveys public rAthena community implementations and source-release descriptions. A showcase description proves that an author advertised a capability. It does not prove current compilation, runtime correctness, restart safety, or production acceptance. A source release proves that a patch was published; an attachment was not independently compiled in this pass. The upstream rAthena repository remains the authority for normal server primitives, while community automation is custom code layered on the map server.

The surveyed set is:

- Auto Combat Feature, rAthena Automation, Miraakol, 2025.
- Enhanced Autoattack System V2, Shakto, 2025.
- Offline Battle Mode, namerpus18, 2024.
- Auto Combat inspired by ROM: Eternal Love, jasonch35, 2024.
- `@korebot` F1 autoattack release, vhan48, 2025.
- Historical `@AutoAttack`, goddameit, 2012.

OpenKore appears only as a comparison source for mature cross-map supply behavior. It is not evidence for rAthena server-side capability.

## Implementations surveyed

| Implementation | Evidence strength | Server owner | Strong advertised floor | Clear limit |
|---|---|---|---|---|
| Miraakol Auto Combat | Forum feature list, source-integrated claim | map-server C++ plus NPC interface | target locks, scan, path retry, skills, buffs, HP/SP, loot groups, Fly Wing, death handling, offline duration, per-character persistence | leaving start map aborts; storage hook is not proof of real Kafra/storage transaction; no public cross-map supply proof |
| Shakto V2 | Forum showcase and update posts | source-integrated autoattack | nearest target, LOS, path calculator, loot/fight locks, skills, buffs, potions, quiver, pending damage | warp to another map is explicitly restricted; no public supply route or return-to-farm proof |
| Offline Battle Mode | Showcase feature list | server-side offline mode claim | auto attack, potion, skill, buff, consumable, teleport/Fly Wing, mob ID, offline timer/IP limit | public post does not establish save schema, restart resume, service routing or return-to-farm |
| ROM:EL inspired | Forum post and feature list | rAthena port described as beta | current-map selection, movement AI, same-map portal use, potion/buff configuration, offline mode, end savepoint/logout/none | same-map portal rule; no public cross-map supply lifecycle |
| `@korebot` | Source-release post with compatibility warning | source patch | normal/F1 skill attack and Fly Wing/Teleport fallback | old revision warning; no public persistence, supply or reconnect contract |
| goddameit `@AutoAttack` | 2012 source-release post | source modification | 9x9 nearby target scan, attack, random walk | historical patch; requests were reported as incomplete; no lifecycle evidence |

## RATHENA_AUTOCOMBAT_FLOOR

Public evidence supports a mature same-map floor:

- server-side map-server loop or source-integrated status timer;
- explicit start, stop, status/effect feedback, and configurable duration in newer systems;
- nearby target scan, whitelist or mob ID selection, target lock/timeout and retarget;
- attack range movement, path calculation, bounded path retry, random roam or assist mode;
- normal attack, selected skill attacks, skill delays and selected buffs;
- HP/SP thresholds, potions, sit/regen and selected consumables;
- loot mode, item filters, reachability/capacity checks and autoloot integration;
- teleport/Fly Wing safety decisions, no-mob timeout, danger response and end savepoint/logout choices;
- death stop or conditional revive in the newer Auto Combat feature;
- offline mode and duration restrictions in selected implementations;
- per-character or account configuration persistence in the newer feature.

This is a capability floor derived from multiple advertised implementations. It is not a standard rAthena feature set.

## Targeting, movement and combat

Targeting is generally map-local. Public examples include current-map monster detection, per-map whitelist, mob ID selection, retaliation rules, nearest scan, target memory and optional wall/LOS checks. Party ownership, boss rules and kill-steal policy are not consistently documented. The community implementations keep target selection inside the custom server loop.

Movement is also same-map biased. Shakto’s update explicitly allows portals that lead to the same map and ignores or walks through portals leading elsewhere. ROM:EL inspired Auto Combat makes the same distinction. The newer Auto Combat feature advertises pathfinding, last-known chase and random roam, but its end handling includes map departure as an abort condition. These are strong signals against treating portal handling as a cross-map navigation engine.

Combat coverage is broad in feature lists: normal attack, attack skills, combo paths, cooldown pacing, buffs, HP/SP potion use, consumables, ammo depletion and quiver support. The evidence does not establish a common public semantic for `MONSTER_HIT`, no-damage handling, authoritative damage ledger, duplicate command prevention or replay-safe combat actions.

## Loot and storage

The public floor includes pickup, loot groups, item whitelist or card-only modes, reachability checks, capacity/weight guards and integration with rAthena autoloot checks. Miraakol’s post advertises an “autoloot-to-storage hook.” That wording identifies a hook integration point. It does not prove a full Kafra session, storage open/close transaction, sell/withdraw flow, inventory reconciliation, or return-to-farm sequence.

Therefore:

```text
AUTOLOOT_TO_STORAGE_FINDING = PUBLIC_HOOK_CLAIM_ONLY
REAL_STORAGE_TRANSACTION = NO_PUBLIC_EVIDENCE
SUPPLY_STORAGE_LIFECYCLE = NO_PUBLIC_EVIDENCE
```

The upstream `@autoloot`, `@alootid`, storage scripts and item APIs are independent rAthena primitives. Combining them in a custom project requires an explicit service contract.

## Teleport, death and offline

Teleport features are commonly Fly Wing or Teleport skill toggles, low HP escape, no-mob timeout, dangerous mob response and savepoint end action. These are local safety actions. They do not establish cross-map route planning or a persistent parent intent.

Newer implementations advertise death stop, conditional revive, Token of Siegfried handling and savepoint/logout end choices. The evidence does not establish a durable post-death farm intent, reconnect reconciliation, or restart-safe resume. Offline mode is advertised by multiple showcases, including @aco-style operation, but the public evidence does not show a durable runtime state machine, command idempotency, stale owner quarantine, or authoritative Event Ledger.

## Cross-map and supply findings

```text
SUPPLY_TRIGGER = PARTIAL, low HP/weight/ammo/expiry triggers appear
OUTBOUND_ROUTE = NO_PUBLIC_EVIDENCE as a complete NPC route
NPC_SERVICE = NO_PUBLIC_EVIDENCE as part of auto combat lifecycle
BUY = NO_PUBLIC_EVIDENCE in surveyed auto combat implementations
SELL = NO_PUBLIC_EVIDENCE
STORAGE = NO_PUBLIC_EVIDENCE for a real transaction
WITHDRAW = NO_PUBLIC_EVIDENCE
RETURN_ROUTE = NO_PUBLIC_EVIDENCE
FARM_REENTRY = NO_PUBLIC_EVIDENCE
AUTO_RESUME = NO_PUBLIC_EVIDENCE after a supply cycle
CROSS_MAP_SUPPLY_RETURN = NO_PUBLIC_EVIDENCE
RETURN_TO_FARM_MAP = NO_PUBLIC_EVIDENCE
AUTO_RESUME_AFTER_SUPPLY = NO_PUBLIC_EVIDENCE
```

A savepoint warp or an “end action: savepoint” is not evidence of a supply route. A loot hook or direct item insertion is not evidence of storage. A same-map portal guard is evidence of a restriction, not evidence of cross-map support.

## What the community solves well

Community implementations demonstrate practical same-map combat ergonomics: target selection, target memory, pathable approach, attack/skill selection, buffs, potions, loot policy, teleport safety, duration limits, offline toggles and operator controls. They also reveal operational costs: custom source integration, revision compatibility, map-server CPU pressure, client/status effects, and source maintenance.

## What remains outside the public floor

The survey found no public, source-verifiable, end-to-end implementation that proves all of the following together: low resource trigger, outbound cross-map route, NPC buy/sell/storage/withdraw transaction, original farm-map arrival, target reacquisition, combat resume, reconnect safety, duplicate prevention and durable lifecycle events.

This absence is an evidence boundary. It does not assert that no private implementation exists.

## Implications for Ghost Island PA

```text
RATHENA_AUTOCOMBAT_FLOOR = same-map server-side combat capability
PROJECT_CAPABILITY_ABOVE_REFERENCE_FLOOR = YES for cross-map Supply -> Return -> Resume
PROJECT_AUTHORITY = PA / SERVER_AGENT intent plus rAthena world authority
```

PA should adopt the floor’s player-visible invariants: target validity, bounded path progress, attack/hit distinction, loot authority, potion/ammo/weight thresholds, safe teleport, death confirmation and explicit stop states. PA should adapt these through command id, expected revision, runtime instance, Event Ledger and authoritative read models. PA must keep cross-map Supply as a project contract with typed checkpoints, not infer it from auto combat feature lists.

## ADOPT / ADAPT / DO_NOT_COPY

ADOPT:

- target lock with timeout and retarget;
- pathability and bounded movement retry;
- explicit normal attack versus skill/buff loops;
- threshold-driven potion and consumable policy;
- loot filters, reachability and capacity checks;
- death and map-departure stop states;
- explicit duration and offline safety limits.

ADAPT:

- same-map roam into PA navigation and rAthena arrival authority;
- autoloot hook into Event Ledger-confirmed loot;
- Fly Wing/teleport safety into project item semantics;
- offline mode into persistent ownership, reconnect reconciliation and quarantine;
- per-character config into revisioned PA intent.

DO_NOT_COPY:

- same-map-only assumptions as a substitute for navigation;
- direct teleport to hide missing route or service semantics;
- source patches that couple gameplay authority to client status effects;
- character-specific hacks or untyped SQL persistence;
- “offline” as proof of restart/reconnect resume;
- loot-to-storage hook as proof of real storage lifecycle.

## Open questions

- Which rAthena community source attachments remain buildable on current upstream?
- Does any private implementation expose a complete buy/storage/return loop?
- What exact Kafra transaction semantics should the PA service contract model?
- Which ammo and weight thresholds should be canonical for current PA?
- How should a map restart preserve or quarantine an active auto-combat intent?

## Classification

```text
CURRENT_VERSION_APPLICABLE = PARTIAL
CLASSIFICATION = ADAPT
STALE_REFERENCE = YES for 2012/2019 patches unless separately ported
REFERENCE_CONFLICT = YES where showcase claims exceed public source evidence
REFERENCE_CONFLICT_RESOLVED = YES by marking claims, unknowns and project authority explicitly
```
