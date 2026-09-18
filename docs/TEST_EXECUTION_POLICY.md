# Test Execution Policy (GOV3)

> Canonical authority for testing efficiency, precondition acceleration,
> harness lifecycle and rerun discipline.
> Scope: test-execution governance only. This document does not modify runtime
> source, production services, the database or any feature behavior.

```text
Test from the nearest legal reproducible state.

Accelerate preconditions; never fake the behavior under test.
```

## Authority and relationship to existing policy

This document is the single canonical location for the test-execution rules
below. It does not redefine existing acceptance semantics; it references them.

| Topic | Authority | Relationship |
| --- | --- | --- |
| Player-flow First acceptance, `TEST_TYPE` / `RESULT` labels, `FEATURE_PASS` vs `DIAGNOSTIC_PASS` | `docs/testing-fixture-policy.md` | Referenced, not redefined |
| Test Acceleration / Representative Evidence Gate | `.agents/skills/nearest-valid-test-state/SKILL.md` | Referenced; remains in force and takes precedence for result-generation acceleration |
| OpenKore Exit staging (`SOURCE_ONLY` → `DIAGNOSTIC_PASS` → `PLAYER_FLOW_PASS` → `OPENKORE_REMOVED`) | `docs/openkore-exit-source-of-truth.md` | Unchanged |
| Pre-Implementation Reuse Gate | `docs/pre-implementation-reuse-gate.md` | Unchanged; `TEST_ONLY` and `DOC_ONLY` remain exempt |

Non-conflict rule: where the Representative Evidence Gate applies (quest
progress, kill attribution, EXP / Job EXP, loot, reward confirmation), it
remains in force. This policy accelerates preconditions and harness execution.
It never authorizes bypassing a subsystem that is under test.

## Scope

This policy applies to:

- regression tests
- subsystem tests
- runtime behavior tests
- isolated acceptance
- live / player-flow acceptance harnesses
- browser / CDP acceptance where relevant

## Rule 1 — Precondition acceleration

When a test needs a precondition that can be established legally and
deterministically, establish it directly. Do not wait for it to occur
naturally.

Acceptable fixture setup:

- set HP directly to a legal low-health value
- provision exact inventory quantities
- place a character at a valid map / coordinate
- provision quest / NPC / item preconditions
- establish valid ownership / runtime state
- establish a legitimate authoritative dead state through existing
  fixture / server mechanisms
- reset test DB / state through canonical fixture tooling

Do **not** wait for:

- monsters to slowly damage a character
- random pathing to eventually reach a condition
- random portal / environment behavior
- long natural timers
- repeated polling for a condition that can be directly established

unless the natural timing / event itself is the behavior being tested.

Precondition vs evidence: a fixture-established state is a starting point, not
a result. Setting HP to a legal low value is a precondition; the recovery that
restores HP must still be produced by the authoritative runtime. A fixture
write is never itself recovery, loot, shop / service or reward evidence.

## Rule 2 — Never fake the behavior under test

Fixture setup may establish the state immediately **before** the behavior under
test. It must **not** directly create the expected result.

Prohibited:

- inject a fake `DEAD_ENTER`
- inject a fake `RECOVERY_COMPLETE`
- set `SUPPLY_ENTERED=true`
- directly force the expected scheduler transition
- fake `MAP_CHANGED`
- directly mark a command as `CONFIRMED`
- bypass the subsystem whose behavior is under test

The real authoritative runtime must produce the behavior being tested.

`DIAGNOSTIC_PASS` still does not equal `FEATURE_PASS`. See
`docs/testing-fixture-policy.md` for the acceptance taxonomy.

## Rule 3 — Test layering

Default testing order:

1. focused deterministic regression
2. bounded subsystem integration
3. ONE final realistic player-flow / end-to-end acceptance

Do **not** repeatedly run expensive full player flows to discover a local logic
bug. Isolate local logic bugs first with the smallest valid deterministic
fixture.

## Rule 4 — Event / state-driven waiting

Prefer authoritative event / state-driven waits. Do **not** use long fixed
sleeps when the required completion can be observed directly.

Every wait must define all of the following:

- expected state / event
- explicit timeout
- heartbeat / progress output
- fail-fast condition
- bounded retry count

No silent multi-minute wait.

## Rule 5 — Prerequisite failure

If a prerequisite stage fails, dependent stages must **not** continue as though
the prerequisite were valid. Use exactly these stage results:

```text
PASS
FAIL
TIMEOUT
SKIPPED_PREREQUISITE
```

Example:

```text
DEAD_ENTER = FAIL
→ RESPAWN  = SKIPPED_PREREQUISITE
```

Do not wait several more minutes for `RESPAWN` when death never occurred.

## Rule 6 — Rerun policy

Do **not** rerun failed acceptance repeatedly hoping for a lucky pass. A rerun
is allowed only when:

1. a concrete environmental / harness cause is identified
2. that cause is corrected
3. the rerun is specifically intended to verify that correction

Maximum equivalent reruns without new evidence: **1 corrective rerun**.

If the corrective rerun fails: **STOP and diagnose.**

Repeated unchanged runs are prohibited.

## Rule 7 — Harness lifecycle

Acceptance harnesses must:

- stream progress output
- emit stage heartbeat
- write incremental evidence
- use per-request / per-operation timeouts
- use an overall deadline
- close sockets / CDP / WebSocket cleanly
- terminate harness-created browser / processes
- leave zero child-process leaks

Do **not** pipe long-running acceptance through output buffering that hides all
progress until process exit, such as `Select-Object -Last`.

## Rule 8 — Time / token efficiency targets

Default targets where practical:

```text
focused deterministic scenario:          <= 10 seconds
focused regression suite:                <= 60 seconds
final realistic player-flow acceptance:  run once and bounded
```

Longer execution requires a concrete reason tied to behavior that cannot
legitimately be accelerated.

Repeated large logs, repeated unchanged discovery, and repeated long acceptance
runs with no new evidence are considered test-design defects.

## Rule 9 — Environmental isolation

For logic regression, prefer isolated deterministic locations / states that
avoid unrelated:

- portals
- random mobs
- map exits
- unrelated route changes
- random spawn variance
- external player interference

Do **not** modify production world behavior merely to make tests stable.

## Rule 10 — Full flow acceptance

A realistic full flow is still required when integration must be proven. But it
should be the **FINAL** acceptance after focused tests pass.

Do not use the full flow as the primary debugging mechanism.

## Compliance checklist

Before reporting a test result, confirm:

- preconditions were established from the nearest legal reproducible state
- the behavior under test was produced by the real authoritative runtime
- prerequisite failures propagated as `SKIPPED_PREREQUISITE`
- waits were event / state-driven with timeout, heartbeat and bounded retries
- at most one corrective rerun was used, otherwise work stopped for diagnosis
- the harness streamed progress and cleaned up processes / sockets
- the run stayed within the time / token targets, or the exception is stated

## Enforcement

- `AGENTS.md` links to this file as the canonical policy.
- `WORKSPACE_INDEX.md` lists this file as a shared-governance exact path.
- `tests/governance/test-execution-policy.test.ts` asserts these rules remain
  present and that `AGENTS.md` points here.
