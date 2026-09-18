# Autonomous Architecture Guardrails

Canonical architecture guardrail for the Autonomous Character / Life Director
system. This document is authoritative for:

- AC1 / AC1R
- Life Director
- Social Director
- Persistent Life
- Autonomous Character
- future Diary / LLM integration
- future 100 / 500 / 1000-character scaling work

```text
WORKLINE_ID:                GOV4-AUTONOMOUS-ARCHITECTURE-GUARDRAILS
CANONICAL_ROOT:             docs/autonomous-character/
STATUS:                     BINDING ARCHITECTURE POLICY
TASK_TYPE:                  GOVERNANCE / ARCHITECTURE ONLY
RUNTIME_CODE_CHANGED:       NO
PRODUCTION_TOUCHED:         NO
```

This document is the single canonical authority for the rules below. Other
documents may link to it, but MUST NOT duplicate the full policy.

## 0. Top-level principle

```text
The autonomous-character system must remain replaceable, asynchronous,
low-frequency, bounded, observable, and unable to block the RO world.

Do not optimize only for whether a feature works today. Reject designs that
create unacceptable future maintenance cost, scaling cost, or irreversible
coupling.
```

If any implementation choice conflicts with this principle, the principle wins.

## 1. Authority model

```text
rAthena                            = WORLD AUTHORITY
SERVER_AGENT / Persistent Agent    = CONTROLLER / EXECUTION
Event Ledger                       = FACTUAL HISTORY
Life Director                      = HIGH-LEVEL INTENT
Social Director                    = SOCIAL INTENT
LLM                                = INTERPRETATION / NARRATION / DIALOGUE ONLY
```

Long-term preferred boundary:

```text
Life Director Service
→ high-level intent
→ Persistent Agent
→ rAthena
```

The rule count below is fixed by this document:

```text
RULE_COUNT = 24
```

---

## HARD RULES

### Rule 1 — rAthena must remain world authority

rAthena owns:

- world state
- maps
- combat
- inventory
- NPC state
- quest legality
- skill legality
- movement legality
- party/world mechanics

Life Director / Social Director must never become a second world authority.
They propose intent; they do not decide or mutate world legality.

### Rule 2 — High-level intent and execution must be separate

Life Director decides:

```text
"What do I want to do?"
```

Examples:

```text
SOLO_FARM
QUEST
EXPLORE
SEEK_PARTY
SOCIALIZE
HELP_NEARBY
```

Persistent Agent decides:

```text
"How do I execute that safely in RO?"
```

Examples:

```text
walk
portal
NPC interaction
combat
supply
death recovery
item use
```

Do NOT let Life Director absorb low-level execution logic.

### Rule 3 — Life Director must not be hard-coupled to rAthena

Life Director must be architecturally replaceable. The long-term preferred
boundary is the intent/execution split in Rule 2.

Do NOT put the full personality/relationship/social model directly into
high-frequency map-server tick logic.

### Rule 4 — Low-frequency / event-driven decision model

Normal life decisions must be low-frequency.

```text
normal reevaluation:   tens of seconds / minutes
important event:       bounded immediate reevaluation
```

Do NOT reevaluate personality/life choices every map-server tick.

### Rule 5 — Asynchronous only

rAthena must never synchronously wait for:

- Life Director
- Social Director
- LLM
- Diary service
- external AI service

If autonomous decision services are slow or unavailable, the RO world must
continue operating. Existing behavior may continue until new intent arrives.

### Rule 6 — LLM must never be in the real-time decision path

LLM may later handle:

- dialogue
- diary
- reflection
- subjective interpretation
- narrative expression

LLM must NOT be required for:

- combat
- survival
- navigation
- supply
- routine behavior selection
- safety decisions
- map-server progress

No synchronous LLM dependency is allowed anywhere in the RO runtime path.

### Rule 7 — Human character autonomy is player-granted

Character identity and control/autonomy are separate.

```text
CharacterKind:
  HUMAN_PLAYER
  AUTONOMOUS_CHARACTER
  TEST_CHARACTER
```

Human-player autonomy model:

```text
LEVEL 0 = MANUAL
LEVEL 1 = SAFETY_ASSIST
LEVEL 2 = FARM_AUTONOMY
LEVEL 3 = OFFLINE_LIFE_AUTONOMY
```

Hard rules:

- HUMAN_PLAYER autonomy is opt-in.
- Offline life autonomy is never enabled merely because the player disconnects.
- Player manual control always overrides Life Director.
- HUMAN_PLAYER using SERVER_AGENT does NOT become AUTONOMOUS_CHARACTER.
- AUTONOMOUS_CHARACTER may have persistent Life Director authority.

### Rule 8 — Personality may not override permissions

Personality influences preference only. AutonomyPermissions define what the
character is allowed to decide.

Example: High Ambition does NOT authorize changing a HUMAN_PLAYER's primary
equipment. Player equipment/build authority remains player-controlled unless
separately authorized.

### Rule 9 — Safety overrides personality

Priority order:

```text
PLAYER / ADMIN HARD COMMAND
→ SAFETY / SURVIVAL AUTHORITY
→ RATHENA WORLD LEGALITY
→ AUTONOMY PERMISSIONS
→ LIFE DIRECTOR
→ SOCIAL DIRECTOR
→ PERSISTENT AGENT EXECUTION
→ LLM EXPRESSION
```

High RiskTolerance may select harder content. It may NOT bypass:

- low-HP safety
- supply failure
- death recovery
- illegal movement
- map restrictions
- server legality

### Rule 10 — Config-driven policy

All tunable values must live in explicit policy/config:

- personality/action weight matrix
- need dynamics
- cooldowns
- inertia
- switch thresholds
- randomness/top-N
- relationship deltas
- drift rates
- social candidate limits
- scheduler cadence

Do NOT scatter hidden magic numbers across implementation files.

### Rule 11 — Version all long-lived data models

Personality, Needs, Relationships, Permissions, Goals, Habits and Memory
references must be versionable/migratable. This includes Affect
(`PLAYER_LIFE_INFLUENCE_AND_AFFECT.md`).

Do NOT create a schema that assumes V1 will never change. Future model
replacement must not require recreating characters.

### Rule 12 — No real-time O(N^2) social scans

For N autonomous characters, do NOT scan all N characters for every decision.

Social target candidates must come from bounded sets such as:

- nearby actors
- friends
- recent contacts
- high-value relationships
- small discovery sample

Set explicit configurable candidate caps. Full relationship-graph scans are
prohibited in the real-time path.

### Rule 13 — Stagger decision scheduling

Do NOT let all autonomous characters reevaluate simultaneously. Use staggered
scheduling.

```text
1000 characters / 30s average cadence
≈ 33 decisions/sec distributed over time
```

No synchronized decision spikes.

### Rule 14 — Backpressure / degradation mode

Life Director must support graceful degradation. Under load, allow:

```text
normal cadence
→ slower cadence
→ delayed low-priority decisions
```

Example concept:

```text
30s
→ 60s
→ 120s
```

Never sacrifice combat, survival or rAthena world progression for low-priority
life decisions.

### Rule 15 — Failure isolation

If Life Director fails:

- rAthena stays alive
- SERVER_AGENT stays alive
- current task may continue
- no world stall

If Social Director fails:

- social decisions pause
- combat/navigation continue

If LLM fails:

- dialogue/diary may degrade
- gameplay remains functional

### Rule 16 — Performance budget must exist

Every autonomous subsystem must report measurable budgets. At minimum:

```text
DECISION_EVAL_MEDIAN_MS
DECISION_EVAL_P95_MS
DECISION_EVAL_MAX_MS

QUEUE_BACKLOG
DECISIONS_PER_SECOND
RELATIONSHIP_CANDIDATES_PER_DECISION
EVENTS_WRITTEN_PER_CHARACTER
LLM_CALLS_PER_CHARACTER
DB_GROWTH_PER_CHARACTER
```

Benchmark:

```text
100 characters
500 characters
1000 characters
```

Do not accept architecture by intuition alone.

### Rule 17 — 1000-character feasibility gate

Before live large-scale rollout, every major AC subsystem must answer:

```text
A. Can 1000 characters run this?
B. If this service fails, does RO continue?
C. If this design is wrong in 3 months, can it be replaced without rebuilding
   all character data?
```

If any answer is NO or UNKNOWN, the architecture is NOT ready for production
scaling.

### Rule 18 — Event Ledger must store facts, not generated memory

Event Ledger records what actually happened. Examples:

- party formed
- death
- heal
- quest completion
- map visit
- interaction
- rejection
- combat event

Diary / LLM may interpret those facts later. Do NOT let generated narrative
become factual world history. Events performed under player manual control are
facts too and MUST remain eligible to affect life state; affect is derived, never
stored as an Event Ledger fact (`PLAYER_LIFE_INFLUENCE_AND_AFFECT.md`).

### Rule 19 — Relationship history must be bounded

SharedHistory must reference factual events. Do NOT keep an unbounded full
transcript in hot memory.

Required conceptual layers:

```text
hot relationship state
recent-event window
durable Event Ledger references
later optional summaries
```

No LLM summary is required for runtime correctness.

### Rule 20 — Source / provenance traceability

Maintain `docs/autonomous-character/REFERENCES.md`.

Any external source materially influencing design must record:

```text
SOURCE_ID
TITLE
AUTHOR/ORG
URL/reference
USED_FOR
BORROWED_CONCEPT
NOT_COPIED
LOCAL_IMPLEMENTATION
ADAPTATION_NOTES
LICENSE_NOTE if applicable
```

Distinguish:

```text
CONCEPT_REFERENCE
BEHAVIOR_REFERENCE
PORTABLE_LOGIC
DIRECT_CODE_REUSE
```

No unattributed copied logic.

### Rule 21 — No irreversible integration

Before production integration require:

- feature flag
- kill switch
- canary scope
- rollback path
- schema migration version
- compatible old/new state handling where practical

Do NOT make autonomous behavior impossible to disable without a server rebuild.

### Rule 22 — Observability is required

Every high-level decision must remain explainable. Required trace:

- selected action
- selected target
- score breakdown
- top contributing factors
- alternatives
- reason for switch
- current autonomy level
- permission checks
- safety overrides

No opaque "AI decided this" result.

Player-facing observability (Player Life Log / Current Thought / autonomous
activity status / player-facing decision explanation / offline life summary) and
the separation between Event Ledger, admin Decision Trace and the player semantic
projection are specified in:

```text
CANONICAL_PLAYER_OBSERVABILITY:
docs/autonomous-character/AUTONOMOUS_PLAYER_OBSERVABILITY.md
```

This guardrail owns the architecture requirement; the observability spec owns the
Player/Admin separation and product UX rules. Do not duplicate.

### Rule 23 — Cost control is an architecture constraint

Token/API cost is not an afterthought. Track and bound:

- LLM calls
- model tier
- tokens
- retries
- reflection frequency
- diary frequency

Routine behavior must work with LLM disabled.

### Rule 24 — Architecture review before each major AC phase

Before AC2, Social Director, Diary/LLM, or live resident rollout, review:

```text
SCALABILITY
FAILURE_ISOLATION
REPLACEABILITY
COST
DATA_MIGRATION
OBSERVABILITY
ROLLBACK
```

Do not approve a feature solely because it is technically possible.

---

## Governance integration

- `AGENTS.md` requires any Autonomous Character / Life Director / Social
  Director / Diary workline to read this document.
- AC1R and later worklines must treat this document as authoritative.
- Player-facing observability is canonical in
  `docs/autonomous-character/AUTONOMOUS_PLAYER_OBSERVABILITY.md` (GOV6), which
  specializes Rule 22 and does not modify any HARD RULE here.
- Player life influence and affect are canonical in
  `docs/autonomous-character/PLAYER_LIFE_INFLUENCE_AND_AFFECT.md` (GOV7).
  Player-controlled gameplay is part of the character's real life history; it
  specializes Rules 7, 11, 18 and 22 and does not modify any HARD RULE here.
- `docs/autonomous-character/00-AUTONOMOUS_CHARACTER_V1_INDEX.md` points here.
- Existing authorities remain in force and are referenced, not redefined:
  - `docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md`
  - `docs/roadmap/persistent-social-pa-v1.md`
  - `docs/roadmap/persistent-life-diary-v1.md`
  - `docs/TEST_EXECUTION_POLICY.md`
  - `docs/pre-implementation-reuse-gate.md`

## Contradiction rule

If another AC document conflicts with a HARD RULE in this file, this file wins.
The conflicting document must be corrected rather than the rule relaxed.
