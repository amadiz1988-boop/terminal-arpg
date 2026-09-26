# Numeric Settings direct-save interaction

WORKLINE_ID = M1_SETTINGS_NUMERIC_BLUR_SAVE_INTERACTION_FIX_V1
BASE_CHECKPOINT = 31ce49105bfb9cb7fff84df4508afd11e337977f
Date: 2026-09-27. Source-only continuation; Production was not accessed.

## Reproduction and cause

The existing rowField change listener updated the draft and synchronously
called render. makeArrayEditor did the same for numeric array cells.
render starts with root.replaceChildren(), replacing the Save button between
pointerdown and click. There is no separate numeric blur normalizer: Number()
parsing happens in update(), which is already called on every input event.

Observed before, at both desktop 1440x900 and mobile 390x844 with touch enabled:

    input(7) -> input(74) -> pointerdown(Save) -> change(number)
    -> root.replaceChildren -> no Save click -> 0 requests

The root listener no longer observed blur after that removal. This evidence
does not invent an independent blur callback.

Observed after:

    input(7) -> input(74) -> pointerdown(Save) -> change(number) -> blur(number)
    -> click(Save) -> render(saving) -> PUT /api/config(value=74)
    -> render(success)

## Minimal correction

Numeric change handlers still parse and commit the draft, but do not re-render
the panel. Structural/profile/non-numeric changes retain their existing render
behavior. Both scalar and array numeric handlers use this correction.
No delay, synthetic click, forced Tab, global handler or duplicate-save path
is added to product code.

## Bounded verification

The existing isolated browser test now covers:

- Direct edit 75 -> 74 -> click/tap Save, one request with latest value,
  visible success, reload and value retained.
- Direct restore 74 -> 75, reload, full configuration equal to preimage.
- Array buy maximum edit -> direct Save -> reload -> direct preimage restore.
- Below-range 39, above-range 89 and empty numeric input: visible validation
  error, zero writes, preimage unchanged.
- Tab still commits draft; Enter and Escape do not implicitly save or revert,
  preserving this standalone editor's existing behavior.
- Attack mode remains read-only; no enabled singleton select; other scalar
  enabled/disabled states remain unchanged.

Desktop and touch mobile each perform six successful saves, one per action.
All test state and persistence are in an isolated in-memory HTTP fixture using
canonical admission. This proves source Browser interaction, not Production
authentication or disk persistence. The config-schema test separately verifies
the existing storage contract.

Before-fix reproduction used the extended test with --reproduce-blur before
editing product source. On the fixed source, run the test without that flag.
The reproduction flag intentionally asserts the old failure and will fail on
the corrected source.

SETTINGS_FIELD_COUNT = 46
VISIBLE_EDITABLE_FIELD_COUNT = 16
VISIBLE_READONLY_FIELD_COUNT = 4
VISIBLE_DISABLED_FIELD_COUNT = 25
HIDDEN_FIELD_COUNT = 1
SETTINGS_PERSISTENCE_REQUIRED_FIELD_COUNT = 16
COMBAT_ATTACK_MODE_CLASSIFICATION = SINGLE_VALUE_READ_ONLY

Source checks: test-m1-config-capability-gate, test-openkore-config-schema,
test-farm-execution-profile, test-combat-attack-mode-readonly, config-editor
syntax, browser-test syntax, and git diff --check.

F handoff: integrate the checkpoint through the authorized deployment path,
then use direct click/tap for the 16-field Production persistence gate.
The prior report's numeric blur observation is closed at source/isolated
Browser level by this change. Production verification remains F-owned.

PRODUCTION_TOUCHED = NO
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
