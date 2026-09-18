# Player Life Influence and Affect

Canonical policy / model specification for how a character's real lived
experience — including gameplay performed manually by a HUMAN_PLAYER — persists
into the character's future autonomous psychological state and behavior.

```text
WORKLINE_ID:                    GOV7-PLAYER-LIFE-INFLUENCE-AFFECT
CANONICAL_FILE:                 docs/autonomous-character/PLAYER_LIFE_INFLUENCE_AND_AFFECT.md
CANONICAL_ROOT:                 docs/autonomous-character/
STATUS:                         BINDING POLICY / MODEL SPECIFICATION
TASK_TYPE:                      GOVERNANCE / MODEL SPECIFICATION ONLY
IMPLEMENTATION_AUTHORIZED:      NO
RUNTIME_CODE_CHANGED:           NO
PRODUCTION_TOUCHED:             NO
LLM_REQUIRED_FOR_AFFECT:        NO
EVENT_LEDGER_FACTUAL_ONLY:      YES
AFFECT_MODEL_VERSION:           1
```

This document is the single canonical authority for:

- treating player-controlled gameplay as part of the character's real life history
- separating control source from character psychological state
- the V1 Affect model, its dimensions and semantics
- the appraisal rule that converts facts + context into affect change
- control handoff (player ↔ autonomous) life-state continuity
- the player-authority override rule
- persistence and observability requirements for future implementation

It specializes and extends the existing governance lineage (GOV4 guardrails,
GOV5 consolidation, GOV6 player observability, AC1/AC2 models). It does not
weaken, redefine or replace any GOV4 HARD RULE. If this document conflicts with
a GOV4 HARD RULE, the guardrail wins.

This document is a specification only. It does not authorize implementation and
must not be read as runtime or UI design. Other documents may link here but MUST
NOT duplicate the full policy.

## 0. Core product rule (hard requirement)

```text
Player-controlled gameplay is part of the character's real life history.
```

When a HUMAN_PLAYER manually controls a character, the real events that happen
during that period MUST influence the same persistent character life state that
the Life Director uses after autonomy resumes.

The character MUST NOT psychologically reset when control changes:

```text
PLAYER_CLIENT → SERVER_AGENT
SERVER_AGENT → PLAYER_CLIENT
```

There is exactly one persistent life state per character. Manual play and
autonomous play both feed it. Neither mode owns a private personality, mood or
memory.

```text
PLAYER_EVENTS_COUNT_AS_LIFE_HISTORY = YES
CONTROL_SOURCE_SEPARATE_FROM_CHARACTER_STATE = YES
CONTROL_HANDOFF_PRESERVES_LIFE_STATE = YES
```

## 1. Scope and non-goals

In scope for this spec:

- the semantic rule that world events affect character life state regardless of
  who controlled the character
- the V1 affect dimensions and their separation from personality, needs,
  relationships and the Event Ledger
- the conceptual appraisal model that maps facts + context to affect change
- control handoff continuity between manual play and autonomous life
- the hard rule that affect never blocks direct player control
- time scale, decay/recovery and persistence expectations
- future acceptance requirements that an implementation must prove

Out of scope and explicitly NOT delivered by GOV7:

- runtime code or any change to `game/autonomous-character/*`
- production behavior, rAthena, SERVER_AGENT, Persistent Agent or Life Director
- database schema or migrations
- UI of any kind
- LLM prompts, models or narration pipelines
- exact numeric coefficients, weights or decay rates (these remain future
  config-driven policy values)

```text
GOV7_DELIVERS = SPECIFICATION_ONLY
RUNTIME_IMPLEMENTED_IN_GOV7 = NO
PRODUCTION_TOUCHED_IN_GOV7 = NO
```

## 2. Control source must not define life history

The same factual world event MUST be eligible to affect character life state
regardless of whether it occurred while the character was controlled by:

```text
PLAYER_CLIENT
SERVER_AGENT
AUTONOMOUS_CHARACTER Life Director execution
```

Representative events (non-exhaustive):

- death
- successful combat
- quest completion
- party activity
- receiving healing / help
- helping another player
- invite accepted / rejected
- map exploration
- long repetitive farming
- resource shortage
- social interaction

Control source MAY be recorded for provenance (section 12), but it MUST NOT
erase or downgrade the event's psychological / life consequences.

```text
SAME_EVENT_ELIGIBLE_FOR_LIFE_STATE_REGARDLESS_OF_CONTROL_SOURCE = YES
CONTROL_SOURCE_MAY_DELETE_LIFE_CONSEQUENCE = NO
```

Do NOT build separate personalities for "manual mode" and "autonomous mode."
Do NOT fork history so that only autonomous events count.

## 3. Data flow

Canonical semantic flow:

```text
PLAYER MANUAL ACTION
or
AUTONOMOUS ACTION
        ↓
rAthena authoritative world event
        ↓
Event Ledger factual event
        ↓
Life-state reducer / appraisal
        ↓
Needs
Affect
Relationships
Recent History
Habits
        ↓
Future Life Director decisions
```

Rules:

- rAthena remains the single world authority (GOV4 Rule 1). It produces the
  authoritative event.
- The Event Ledger remains factual (GOV4 Rule 18; section 13).
- The life-state reducer / appraisal is the ONLY layer that turns facts into
  this character's psychological consequences.
- Life Director decisions consume the accumulated state, not raw world ticks.
- When the player returns to manual control, Life Director authority stops, but
  life-state and event recording continue.

```text
LIFE_STATE_RECORDING_CONTINUES_DURING_PLAYER_MANUAL = YES
LIFE_DIRECTOR_AUTHORITY_DURING_PLAYER_MANUAL = NONE
```

## 4. Life-state layers (must not be collapsed)

Affect is a separate layer. It is NOT personality, NOT needs, NOT relationship
and NOT the Event Ledger.

| Layer | Meaning | Update character |
| --- | --- | --- |
| Personality | long-term character tendency | weeks / months / longer |
| Needs | current unmet motivational pressure | minutes / hours |
| Affect | short/medium-term emotional response to recent life events | minutes / hours / days |
| Relationship | state toward a specific person | days / weeks |
| Event Ledger | objective facts | append-only |

Rules:

- These are distinct concepts and MUST NOT be collapsed into one score.
- Personality is durable and slow; affect is transient and fast. One event must
  not permanently rewrite personality (section 7).
- Needs describe pressure; affect describes reaction. They interact but are not
  the same value.
- Relationship is per-person; affect is character-wide (with possible
  event-specific coloring, but not stored as a global personal bond).
- The Event Ledger stores facts, never generated emotion (section 13).

```text
AFFECT_SEPARATE_FROM_PERSONALITY = YES
AFFECT_SEPARATE_FROM_NEEDS       = YES
AFFECT_SEPARATE_FROM_RELATIONSHIP = YES
AFFECT_SEPARATE_FROM_EVENT_LEDGER = YES
```

## 5. Affect model — V1 dimensions

```text
AFFECT_MODEL_VERSION = 1
```

Define the following V1 affect dimensions:

| Dimension | Semantic meaning |
| --- | --- |
| `Mood` / `Valence` | overall recent positive/negative emotional tone |
| `Stress` | accumulated pressure / strain from recent life events |
| `Confidence` | felt capability after recent success/failure |
| `Frustration` | accumulated blocked-goal / repeated-failure tension |
| `SocialSatisfaction` | how well recent social life is meeting social needs |

Semantics:

- `Mood` / `Valence` is a general tone, not a personality trait.
- `Stress` rises with threat, failure, shortage and danger, and decays over
  sustained safety.
- `Confidence` rises with success and falls with repeated failure; it is not
  self-esteem as a permanent trait.
- `Frustration` is goal-blocking tension, related to but distinct from stress.
- `SocialSatisfaction` reflects recent social outcomes (help, party, rejection,
  isolation).

Bounding:

- Every dimension MUST be bounded (for example a 0..100 scale, consistent with
  the AC1 trait/need style).
- Bounds are policy, not psychological truth, and are config-driven
  (GOV4 Rule 10).
- No dimension may become an unbounded accumulator.

```text
AFFECT_DIMENSIONS = Mood/Valence, Stress, Confidence, Frustration, SocialSatisfaction
AFFECT_DIMENSIONS_BOUNDED = YES
```

## 6. Appraisal rule

Do NOT model emotion as:

```text
EVENT → fixed emotion delta
```

Prohibited example:

```text
DEATH always means Mood -10 for everyone.
```

Required conceptual model:

```text
EVENT
+
Personality
+
Current Needs
+
Relationship Context
+
Recent History
        ↓
Appraisal
        ↓
Affect Delta
```

Consequences:

- The same event may affect different characters differently.
- The same event may affect the same character differently at different times,
  depending on current needs, recent history and relationship context.
- Personality shapes the reaction but does not authorize behavior outside
  `AutonomyPermissions` (GOV4 Rule 8).

Example — a single death:

```text
High RiskTolerance + high Adaptability
→ may react mildly.
```

Example — repeated recent deaths:

```text
Low RiskTolerance + repeated recent deaths
→ higher Stress
→ higher Frustration
→ lower Confidence
→ higher SafetyNeed
```

Appraisal inputs:

- the event's factual meaning (not merely its type string)
- control source only where it is semantically relevant (section 12)

Exact coefficients and interaction terms remain tunable / config-driven and are
NOT fixed by GOV7.

```text
APPRAISAL_MODEL = EVENT + CONTEXT → APPRAISAL → AFFECT_DELTA
FIXED_EVENT_TO_EMOTION_DELTA = NO
SAME_EVENT_DIFFERENT_PERSONALITY_CAN_PRODUCE_DIFFERENT_AFFECT = YES
```

## 7. Time scale

Conceptual time scales that future implementation must respect:

```text
Needs:                  minutes / hours
Affect:                 minutes / hours / days (dimension-dependent)
Relationships / Habits: days / weeks
Personality:            weeks / months / longer
```

Rules:

- Mood and Stress MUST NOT permanently rewrite Personality from one event.
- Affect may decay and recover; personality drifts only slowly, if at all.
- A single catastrophic event may be strongly felt without permanently
  redefining the character.
- Time scale is policy and must be config-driven.

```text
ONE_EVENT_REWRITES_PERSONALITY = NO
```

## 8. Decay / recovery

Affect MUST support bounded recovery / decay. Examples:

```text
Stress             → decays after sustained safe periods
Frustration        → declines after successful progress
Confidence         → rebuilds after successful combat / quest outcomes
SocialSatisfaction → declines gradually over time without social contact
Mood/Valence       → returns toward baseline as recent events age
```

Rules:

- Decay is bounded: affect returns toward a baseline, it does not drift without
  limit.
- Recovery is event-aware: sustained safety / success must be able to improve
  state, not only events.
- Decay and recovery rates MUST eventually be config-driven, never hidden magic
  numbers (GOV4 Rule 10).
- Decay must be restart-safe and deterministic given the same event history and
  elapsed time (section 14).

```text
AFFECT_DECAY_BOUNDED = YES
AFFECT_DECAY_CONFIG_DRIVEN = YES
```

## 9. Player action examples (semantic consequences)

These are semantic examples, not fixed numeric specifications. Coefficients are
future tunable policy.

### Example 1 — long repetitive manual farming

Factual inputs:

```text
REPETITIVE_FARM
MAP_ACTIVITY_DURATION
```

Possible derived consequences:

```text
NoveltyNeed ↑
recent repetition ↑
```

After autonomy resumes:

```text
Life Director may prefer EXPLORE / a different area.
```

### Example 2 — manual partying with Character B for two hours

Facts may include:

```text
PARTY_SHARED
COMBAT_SHARED
HELP_RECEIVED
HEAL_RECEIVED
QUEST_COMPLETED_TOGETHER
```

Possible relationship consequences:

```text
Familiarity ↑
Trust ↑
Reliance ↑
SharedHistory references added
```

Later autonomous behavior may make B more likely as:

```text
JOIN_FRIEND target
SEEK_PARTY target
```

### Example 3 — manual repeated deaths

Facts:

```text
DEATH xN (real, attributed to this character)
```

Derived state may include:

```text
RecentFailure ↑
SafetyNeed ↑
Stress ↑
Frustration ↑
Confidence ↓
```

Future autonomous behavior may become more conservative.

```text
PLAYER_MANUAL_EVENT_UPDATES_LIFE_STATE = YES
```

## 10. Player authority override (hard rule)

```text
Affect / Personality / Needs MUST NEVER prevent direct player control.
```

The character may become stressed, frustrated, confident, socially satisfied,
etc., but MUST NOT respond:

```text
"I refuse your command because I am upset."
```

Rules:

- Player manual authority remains higher than Life Director (GOV4 Rule 7) and
  higher than any affect-driven preference.
- Psychological state influences FUTURE autonomous choices only, and only within
  allowed `AutonomyPermissions`.
- No affect value may veto, delay or reinterpret a direct player command.
- This is consistent with the GOV4 priority order (Rule 9), where player hard
  command outranks all autonomous layers.

```text
PLAYER_MANUAL_AUTHORITY_BLOCKED_BY_EMOTION = NO
AFFECT_AFFECTS_AUTONOMOUS_CHOICE_ONLY = YES
```

## 11. Autonomy handoff

Required behavior — player → autonomous:

```text
PLAYER_MANUAL
→ player experiences events
→ life state updates continuously
→ player enables / leaves LEVEL_3 Offline Life
→ Life Director begins from the accumulated current state
```

Prohibited behavior:

```text
PLAYER_MANUAL
→ disconnect
→ reset / default autonomous psychological state
```

Required behavior — autonomous → player:

```text
Life Director autonomous period
→ player reconnects
→ player gets authority immediately
→ existing Needs / Affect / Relationships remain as character history
```

Rules:

- Disconnect alone never enables offline life autonomy (GOV4 Rule 7).
- Enabling autonomy is opt-in and starts from the current accumulated state.
- Player reconnection transfers authority immediately and does not clear or
  reset life state.
- The handoff is state-preserving in both directions.

```text
CONTROL_HANDOFF_PRESERVES_LIFE_STATE = YES
PLAYER_RECONNECT_PRESERVES_AFFECT = YES
DISCONNECT_AUTO_ENABLES_AUTONOMY = NO
```

## 12. Source provenance

Event facts SHOULD include provenance sufficient to distinguish:

```text
CONTROL_SOURCE = PLAYER_CLIENT | SERVER_AGENT | AUTONOMOUS_LIFE
```

Rules:

- Reducer / appraisal rules MUST operate on event meaning unless the control
  source is semantically relevant.
- Control source is provenance, not identity and not a psychological category.
- Do NOT build separate personalities for manual mode and autonomous mode.
- Do NOT exclude player-sourced events from life-state reduction.

```text
CONTROL_SOURCE_RECORDED = YES
CONTROL_SOURCE_DEFINES_CHARACTER_IDENTITY = NO
```

## 13. Event Ledger remains factual

The Event Ledger records what happened. It MUST NOT store generated emotion as
fact.

Prohibited Event Ledger facts:

```text
"character felt sad"
"character was angry"
"character missed B"
```

unless such records are explicitly stored as derived psychological state
records, not world facts.

Required split:

```text
Event Ledger records:        what happened.
Affect / reducer derives:    how this character reacted.
```

Consistent with GOV4 Rule 18 and GOV6 section 2.1.

```text
EVENT_LEDGER_CONTAINS_GENERATED_EMOTION_AS_FACT = NO
```

## 14. Persistence requirement

Affect must eventually obey AC2 persistence / versioning principles. Future
implementation requirements:

- `model_version` for the affect model (and its reducer rules)
- checkpoint / recovery
- deterministic reducer
- bounded drift / decay
- restart-safe
- no per-tick DB writes
- replayable from factual events where required

Alignment with the AC2 Persistent Life State lineage (`AC2-PERSISTENT-LIFE-STATE`,
a separate workline) — reference only, no modification:

- AC2 owns durable versioning / migration for personality, needs, relationship
  and behavior policy; Affect must adopt the same model-version and migration
  discipline when implemented.
- AC2 defines the out-of-band scheduler that keeps evaluation off rAthena map
  ticks; Affect reduction must use the same out-of-band flow.
- AC2 defines the persistence / idempotency pattern built on the incumbent
  Event Ledger; Affect checkpoints must reuse it rather than invent a parallel
  store.

Do NOT require implementation in GOV7.

```text
AFFECT_PERSISTENCE_MODEL_VERSION_REQUIRED = YES
AFFECT_PER_TICK_DB_WRITES = NO
AFFECT_REPLAYABLE_FROM_FACTS = YES (future requirement)
```

## 15. Architectural safety

Affect evaluation must remain:

```text
replaceable
asynchronous where appropriate
bounded
versioned
observable
```

Rules:

- Do NOT add affect processing to high-frequency rAthena map ticks.
- Do NOT let affect evaluation block the world (GOV4 Rule 5 / Rule 15).
- Future preferred flow:

```text
Event Ledger
→ out-of-band Life State reducer
→ Affect checkpoint
→ Life Director
```

- The reducer is deterministic and bounded; it is not a second world authority.

```text
AFFECT_IN_RATHENA_MAP_TICKS = NO
AFFECT_CAN_BLOCK_WORLD = NO
```

## 16. Observability integration

GOV6 rules remain authoritative. This section specializes, and does not
override, `docs/autonomous-character/AUTONOMOUS_PLAYER_OBSERVABILITY.md`.

Player-facing Current Thought / Life Log MAY reflect affect when grounded.

Allowed example:

```text
"最近一直失敗，想先做點安全的事。"
```

Only if `RecentFailure` / `Stress` / `SafetyNeed` actually contributed to the
decision.

Rules:

- Player-facing affect language must be grounded in real Decision Trace /
  Event Ledger evidence (GOV6 section 3).
- Do NOT expose raw affect values such as `Stress=83` or `Confidence=21` to
  normal players by default.
- Admin / debug may expose raw affect values.
- Observability failure must never block affect reduction or the world
  (GOV6 section 19; GOV4 Rule 15).
- Affect is part of the authoritative state that player-facing projections may
  read; it is not itself a player UI.

```text
AFFECT_REFLECTED_IN_PLAYER_LOG_WHEN_GROUNDED = YES
RAW_AFFECT_VISIBLE_TO_PLAYER_BY_DEFAULT = NO
RAW_AFFECT_VISIBLE_TO_ADMIN = YES
```

## 17. No LLM requirement

Affect / appraisal MUST be deterministic and config-driven in V1.

```text
LLM_REQUIRED_FOR_AFFECT = NO
```

- LLM may later describe emotional state in dialogue, diary or reflection.
- LLM must NOT be required to compute authoritative affect values.
- LLM cannot rewrite factual Event Ledger history.
- Routine behavior and affect must work with `LLM_ENABLED = false`
  (GOV4 Rule 6 / Rule 23).

## 18. Future acceptance requirements

A future implementation must prove:

```text
PLAYER_MANUAL_EVENT_UPDATES_LIFE_STATE                       = YES
AUTONOMOUS_EVENT_UPDATES_LIFE_STATE                          = YES
CONTROL_HANDOFF_PRESERVES_LIFE_STATE                         = YES
PLAYER_RECONNECT_PRESERVES_AFFECT                            = YES
PLAYER_MANUAL_AUTHORITY_BLOCKED_BY_EMOTION                   = NO
SAME_EVENT_DIFFERENT_PERSONALITY_CAN_PRODUCE_DIFFERENT_AFFECT = YES
EVENT_LEDGER_CONTAINS_GENERATED_EMOTION_AS_FACT              = NO
LLM_REQUIRED_FOR_AFFECT                                      = NO
```

Additional required proofs implied by this spec:

```text
CONTROL_SOURCE_DEFINES_CHARACTER_IDENTITY                    = NO
CONTROL_SOURCE_MAY_DELETE_LIFE_CONSEQUENCE                   = NO
AFFECT_SEPARATE_FROM_PERSONALITY_NEEDS_RELATIONSHIP_LEDGER   = YES
ONE_EVENT_REWRITES_PERSONALITY                               = NO
AFFECT_DECAY_BOUNDED                                        = YES
AFFECT_IN_RATHENA_MAP_TICKS                                  = NO
```

## 19. Provenance

This specification is derived from the project's own governance lineage and
prototype artifacts (GOV4 guardrails, GOV6 player observability, AC1 / AC1R
personality / needs / relationship models, AC2 persistence and versioning
principles).

It uses the general concept of appraisal — that emotion follows from an
evaluation of an event in context, not from the event type alone — but it does
NOT materially adopt any specific external appraisal / emotion architecture,
dataset, coefficient table or code. Because no specific external source
materially influenced this design, `docs/autonomous-character/REFERENCES.md` is
NOT modified by GOV7.

If a future workline materially adopts an external appraisal or emotion
architecture, that source MUST be recorded in `REFERENCES.md` per GOV4 Rule 20
with `SOURCE_ID`, `USED_FOR`, `BORROWED_CONCEPT`, `NOT_COPIED` and
`LOCAL_ADAPTATION`.

## 20. Governance integration

- Any workline touching Needs / Affect / Relationship / Recent History / Habits,
  control handoff, player-life influence on autonomous state, or appraisal MUST
  read this document before design or implementation.
- `AGENTS.md` points here; the AC1 index points here; the GOV4 guardrail points
  here; the GOV6 observability spec points here.
- This document specializes the guardrail's authority, permission, LLM,
  persistence and observability rules. It does not modify any GOV4 HARD RULE.
  If it conflicts with a GOV4 HARD RULE, the guardrail wins.
- Documentation explains the program; it does not replace code, tests or locked
  sources.
