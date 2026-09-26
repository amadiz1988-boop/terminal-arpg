# M1 attack mode contract closure

WORKLINE_ID = M1_SETTINGS_COMBAT_ATTACK_MODE_CONTRACT_CLOSURE_V1
Date: 2026-09-27. Source-only candidate based on the supplied Web checkpoint
`1346bd0561194da63de5132f9ea11ec820f703e7`. Shared dirty checkout was not edited.
Native evidence is read-only at `2eae230904970c7368e1d1f8752bf4b1033cb2cd`.

## Decision and first broken transition

`combat.attack.mode` is **B / SINGLE_VALUE_READ_ONLY**.
The shipping editor restricts options to [2], while its capability label
incorrectly counted that control as editable. The schema retains [-1,0,1,2]
for historical configuration decoding, migration and preview. These historical
enum values do not grant shipping runtime capability.

The minimal fix adds readOnly metadata, renders an output with the actual
stored value, protects locked inputs against change events, and excludes
read-only descriptors from the editable count. Historical non-2 values are
shown as historical values without rewriting saved data. Existing profile
template behavior is preserved.

## Exact GI chain

1. `dashboard/config-schema.mjs::GHOST_ISLAND_COMBAT_CONFIG_SCHEMA` declares
   attack.mode, default 2 and matureKey attackAuto.
2. `config-editor.js::fieldInput` previously exposed one enabled option,
   2 / 主動攻擊. It now renders a read-only output.
3. `config-capabilities.mjs::configWriteAdmission` only admits a changed
   attack.mode of 2. Generic schema validation still accepts historical values.
4. `dashboard.mjs::buildCanonicalFarmRules` calls
   `dashboard/farm-execution-profile.mjs::resolveFarmExecutionProfile`.
   The latter rejects every non-2 mode with PROFILE_ATTACK_MODE_UNSUPPORTED
   and emits attackMode=2 in the normal start_farm payload.
5. Native `persistent_agent.cpp` farm-rule parser passes attack_mode to
   `persistent_agent_farm_profile.hpp::persistent_agent_resolve_farm_profile`.
   That function rejects attack_mode != 2. Value 2 admits the existing
   AUTO_FARM SCAN -> TARGET -> attack loop; weapon/skill choice remains a
   separate combatProfile contract. No alternate attack modes are admitted.

OTHER_RUNTIME_SUPPORTED_VALUES = NONE
UNREFERENCED_ENUM_VALUES = NONE globally; -1,0,1 are historical/non-shipping.
COMBAT_PROFILE_CATALOG_IS_ATTACK_MODE = NO

## OpenKore reference mapping

Pinned reference: `51de1ddfc4449ae5217f6886de702f87ca934030`.
Config key: attackAuto. Default: 2 in control/config.txt line 65.
Source: src/AI/CoreLogic.pm::processAutoAttack (3029 onward), effective route
context and other eligibility gates apply. No OpenKore runtime was started.

| Value | Mature behavior / transition | Current GI mapping |
| --- | --- | --- |
| -1 | Returns before automatic target selection. | Historical schema/template only; runtime rejects. |
| 0 | Aggressive-response candidates, no normal proactive candidate scan. | Historical schema only; runtime rejects. |
| 1 | Adds party/follow assistance candidates subject to their config gates. | Historical schema only; runtime rejects. |
| 2 | Adds eligible clean/proactive targets, chooses best candidate and attacks. | Existing server-authoritative active farm mode. |

Reference links:
[config default](https://github.com/OpenKore/openkore/blob/51de1ddfc4449ae5217f6886de702f87ca934030/control/config.txt#L65)
and [candidate selection](https://github.com/OpenKore/openkore/blob/51de1ddfc4449ae5217f6886de702f87ca934030/src/AI/CoreLogic.pm#L3029).
This is an ADAPT comparison: mature modes exist, but the shipping GI subset
is explicitly narrower. No additional value is invented or enabled.
NO_MATURE_REFERENCE = NO
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_BEHAVIOR_COMPARED = YES
REFERENCE_CONFLICT_RESOLVED = YES (historical enum versus shipping admission)
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES (presentation correction only)
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS
Full OpenKore gameplay parity is not claimed.

## Exact field accounting

| Classification | Count |
| --- | ---: |
| All fields/arrays | 46 |
| Visible editable | 16 |
| Visible read-only | 4 |
| Visible disabled, unsupported | 25 |
| Hidden | 1 |
| Editable unsupported | 0 |
| Editable single-option | 0 |
| Unmapped | 0 |
| Visible no-op interactive control | 0 |

Read-only includes attack.mode and the three existing fixed policies.
Hidden remains combat.attack.routeToLock. The existing 17 attested executor
paths remain unchanged; executor support and player editability are distinct.
SETTINGS_PERSISTENCE_REQUIRED_FIELD_COUNT = 16
F's production persistence denominator is 16. Historical supply-threshold
evidence was supplied as 1/17; no new Production persistence is claimed here.

## Validation and F handoff

- test-m1-config-capability-gate: 46-field accounting and write admission.
- test-openkore-config-schema: schema/migration and storage contract.
- test-farm-execution-profile: command projection and rejection behavior.
- test-combat-attack-mode-readonly: isolated Chrome at 1440x900 and 390x844;
  output/read-only rendering, no editable singleton selects, unchanged other
  scalar controls, rejected HTTP writes for -1/0/1, ignored output events,
  unrelated weight save/reload without other configuration changes.
- Syntax checks and git diff --check.

The browser test serves only isolated static modules and an in-memory config
stub applying the canonical write-admission function. It does not prove
Production authentication, persistence or gameplay.

Existing UI observation for F: changing a numeric field and immediately
clicking Save caused its blur/change re-render to replace the clicked button
before submission. The bounded test commits the edit with Tab before Save.
This pre-existing editor behavior is outside the attack-mode classification
patch; it is not counted as a successful direct-click persistence interaction.

PRODUCTION_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
Next: integrate this exact checkpoint, controlled deployment by the authorized
owner, then F verifies the 16 genuinely editable fields. No additional gameplay
mode, World Map change or Native change is included.
