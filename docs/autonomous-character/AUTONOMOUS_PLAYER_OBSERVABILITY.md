# Autonomous Player Observability

Canonical product / UX specification for player-facing observability of
Autonomous Character / Life Director behavior.

```text
WORKLINE_ID:                     GOV6-AUTONOMOUS-PLAYER-OBSERVABILITY
CANONICAL_FILE:                  docs/autonomous-character/AUTONOMOUS_PLAYER_OBSERVABILITY.md
CANONICAL_ROOT:                  docs/autonomous-character/
STATUS:                          BINDING PRODUCT / UX SPECIFICATION
TASK_TYPE:                       GOVERNANCE / PRODUCT UX ONLY
IMPLEMENTATION_AUTHORIZED:       NO
RUNTIME_CODE_CHANGED:            NO
PRODUCTION_TOUCHED:              NO
LLM_REQUIRED_FOR_PLAYER_LOG:     NO
PLAYER_LOG_CAN_INVENT_REASON:    NO
OBSERVABILITY_CAN_BLOCK_RUNTIME: NO
REASON_TAXONOMY_VERSION:         1
```

This document is the single canonical authority for:

- Player Life Log
- Current Thought / Current Intention
- autonomous activity status
- decision explanation exposed to players
- Admin Decision Trace separation
- Event Ledger separation

It specializes GOV4
[`AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md`](AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md)
Rule 22 (observability) toward the player-facing product UX. It does not weaken,
redefine or replace any GOV4 HARD RULE. If this document conflicts with a GOV4
HARD RULE, the guardrail wins.

This document is a specification only. It does not authorize implementation and
must not be read as a runtime or UI design. Other documents may link here but
MUST NOT duplicate the full policy.

## 0. Core product rule (hard requirement)

```text
A player must never be left wondering why their autonomous character
disappeared, changed activities, sought another player, changed map,
returned to town, or stopped an activity.
```

Autonomous behavior must be observable.

The player must always be able to understand at least:

1. what their character is currently doing
2. what high-level intention caused it
3. why the character changed direction
4. what actually happened afterward

## 1. Scope and non-goals

In scope for this spec:

- semantic rules for player-facing autonomous status
- separation of factual history, admin explainability and player explanation
- grounding, taxonomy, localization, rate-limit and privacy policy
- acceptance requirements that a future implementation must prove

Out of scope and explicitly NOT delivered by GOV6:

- runtime code
- Player UI, web UI or client UI of any kind
- Life Director, Social Director, Persistent Agent or rAthena changes
- database schema or migrations
- LLM prompts, models or narration pipelines
- any production change

```text
GOV6_DELIVERS = SPECIFICATION_ONLY
UI_IMPLEMENTED_IN_GOV6 = NO
RUNTIME_IMPLEMENTED_IN_GOV6 = NO
```

## 2. Three-layer observability model

Three layers are defined and MUST stay separate. They must not be collapsed into
one representation, and data must not leak from an admin/debug layer into a
player layer.

| Layer | Audience | Question it owns | Data character |
| --- | --- | --- | --- |
| `EVENT_LEDGER` | world history / player history / admin | What objectively happened? | append-only factual history |
| `DECISION_TRACE` | `ADMIN` / `DEBUG` only | Why did Life Director select this action? | engineering audit of the decision |
| `PLAYER_LIFE_LOG` / `CURRENT_THOUGHT` | normal player | What is my character doing, intending, and why? | deterministic semantic projection |

### 2.1 EVENT LEDGER — factual history

Purpose: record what objectively happened.

Representative events:

- entered map
- joined party
- left party
- attacked monster
- died
- received help
- completed quest
- bought supplies
- met character
- invitation accepted / rejected

Rules:

- factual only
- authoritative
- no generated emotion
- no invented motives
- no LLM interpretation treated as fact
- consistent with GOV4 Rule 18 (facts, not generated memory)

The Event Ledger is the factual base for factual player logs and the offline
life return summary. It is not a player-facing explanation of intent by itself.

### 2.2 DECISION TRACE — admin / debug

Purpose: explain exactly why Life Director selected an action.

It MAY contain the full engineering representation, including:

- `ACTION`
- `TARGET`
- `FINAL_SCORE`
- score components: `PersonalityFit`, `NeedPressure`, `RelationshipPull`,
  `GoalValue`, `WorldOpportunity`, `Habit`, `Inertia` / `CurrentActionInertia`,
  `RiskCost`, `CooldownPenalty`, `RecentFailurePenalty`, `Randomness`
- `Alternatives` and score gaps
- permission checks
- safety overrides
- continuity / inertia and switch-threshold state
- controller ownership, autonomy level and internal identifiers

Audience:

```text
DECISION_TRACE_AUDIENCE = ADMIN / DEBUG
```

The raw Decision Trace representation MUST NOT be exposed to normal players by
default. It is not localized player copy; it is an operator artifact.

### 2.3 PLAYER LIFE LOG / CURRENT THOUGHT

Purpose: translate the real Life Director decision into player-understandable
language.

Representative entries:

```text
[生活] 想提升等級，準備前往斐揚練功。
[社交] 最近很久沒有和熟悉的朋友一起行動，正在尋找小美。
[移動] 正在前往斐揚。
[組隊] 已和小美組成隊伍。
[補給] 補給不足，正在返回城鎮。
[安全] 這裡有點危險，決定先離開。
[任務] 想完成目前的轉職任務。
```

Current thought:

```text
CURRENT_THOUGHT = 目前想法：最近一直待在同一個地方，有點想去別處看看。
```

Player-facing entries MUST:

- be derived from real decision / factual evidence (section 3)
- use the semantic activity model (section 6)
- use reason codes and localization keys (sections 5 and 8)
- avoid raw scores, internal identifiers and debug state (section 9)

## 3. Grounding rule (player log must be grounded)

Player-facing explanation MUST be derived from:

```text
Decision Trace
+
Event Ledger
+
current authoritative state
```

It MUST NOT invent a reason after the fact. The projection may only restate
evidence that actually supports the decision.

Allowed example — `EXPLORE` was selected because `NoveltyNeed` was high,
`Curiosity` was high and the current map had high repetition:

```text
最近一直待在同一個地方，想去看看別的地方。
```

Forbidden example — no relationship or decision evidence supports it:

```text
因為想念某個朋友
```

Grounding rules:

- every player log entry must be traceable to a reason code that maps to real
  Decision Trace components and/or Event Ledger facts
- a reason must not be added because it "sounds plausible"
- if the projection cannot determine a supported reason, it emits a neutral,
  truthful fallback (for example, a plain activity statement) rather than a
  fabricated motive
- LLM narration, if ever enabled, is downstream of and bound by the same
  grounding; it may not create new reasons

```text
PLAYER_LOG_GROUNDED_IN_DECISION_TRACE = YES
PLAYER_LOG_GROUNDED_IN_EVENT_LEDGER  = YES
PLAYER_LOG_CAN_INVENT_REASON         = NO
```

## 4. No LLM requirement

Player Life Log MUST work with:

```text
LLM_ENABLED = false
```

V1 must be implementable using structured reason codes plus deterministic,
localized templates.

```text
LLM_REQUIRED_FOR_PLAYER_LOG = NO
```

- LLM must never be required to explain why an action was selected.
- Routine behavior, including its player-facing explanation, must be fully
  functional with LLM disabled (consistent with GOV4 Rule 6 and Rule 23).
- LLM may later improve style or diary narration as an optional layer.
- Any LLM narration must remain grounded in the same Decision Trace and Event
  Ledger facts and must not replace the deterministic explanation.

## 5. Player-facing reason codes

Define a bounded semantic reason taxonomy. Emit reason codes, not raw numbers.

```text
REASON_TAXONOMY_VERSION = 1
```

| REASON_CODE | Meaning (semantic) | Typical grounding |
| --- | --- | --- |
| `PROGRESS_DESIRE` | wants to grow / level up / advance | progression need + goal value |
| `SOCIAL_NEED` | wants social contact | social need pressure |
| `SEEK_FAMILIAR_PERSON` | wants a specific familiar person | relationship pull + recent contact |
| `HELP_NEARBY` | wants to help someone nearby | world opportunity + social value |
| `LOW_SAFETY` | current situation feels unsafe | risk / HP / danger signal |
| `SUPPLY_REQUIRED` | supplies are insufficient | supply state + risk cost |
| `QUEST_GOAL` | wants to complete a quest goal | active quest goal value |
| `NOVELTY_DESIRE` | wants a change of place / new experience | novelty need + map repetition |
| `WEALTH_GOAL` | wants to earn resources / Zeny | wealth need + economy action value |
| `BELONGING_DESIRE` | wants to be part of a group | belonging need + party opportunity |
| `RECENT_FAILURE` | recent attempt failed or no suitable target | recent-failure penalty |
| `FRIEND_AVAILABLE` | a friend is available to act with | relationship pull + availability fact |
| `ACTIVITY_COMPLETE` | current activity/goal is done | completion fact or goal satisfied |
| `PLAYER_COMMAND` | player issued a direct command or resumed control | player authority, not Life Director |
| `SAFETY_OVERRIDE` | safety / survival authority overrode the intent | safety authority note |

Rules:

- Reason codes are language-neutral and bounded. Adding a code is a governance
  change and requires updating this taxonomy.
- Do not expose raw numeric score internals. Reason codes are semantic labels,
  not score values.
- Reason codes map to localized text (section 8). The decision engine emits
  structured semantics; the presentation layer localizes them.
- A transition may reference a from-reason and a to-reason; both must be real.

## 6. Current activity model

Player-facing activity MUST use high-level semantic state.

Representative activity states:

```text
正在單獨練功
正在找隊伍
正在找朋友
正在幫助附近的人
正在解任務
正在探索
正在賺取資源
正在回城
正在社交
正在休息／個人時間
```

These correspond to the canonical high-level actions
(`SOLO_FARM`, `SEEK_PARTY`, `JOIN_FRIEND`, `HELP_NEARBY`, `QUEST`, `EXPLORE`,
`EARN_MONEY`, `RETURN_TOWN`, `SOCIALIZE`, `IDLE_PERSONAL_TIME`).

Player-facing activity MUST NOT expose low-level internal states such as:

```text
NAV_STEP_14
SERVER_AGENT
revision=42
ownership_state
persistent_agent_command
utilityScore=82.4
```

Those remain admin/debug information. The player sees semantic activity, not the
execution step.

## 7. Activity transition log

When Life Director changes high-level intent, emit a player-facing transition.

Example `SOLO_FARM -> RETURN_TOWN`:

```text
[安全] 補給不足，決定先回城。
```

Example `SOCIALIZE -> QUEST`:

```text
[生活] 已經和大家聊了一陣子，現在想繼續完成任務。
```

Example `SEEK_PARTY -> SOLO_FARM` after rejection:

```text
[社交] 暫時沒有找到合適的隊伍，先自己練功。
```

Rules:

- The log MUST describe the real transition reason (grounded, section 3).
- The transition carries `fromActivity`, `toActivity` and one or more real
  reason codes.
- A transition that did not materially change the high-level intent is not a
  transition and must not be logged as one (section 10).

## 8. Localization

Player Life Log MUST use localization keys / reason codes. Decision logic MUST
NOT hardcode all Traditional Chinese strings.

```text
DECISION_ENGINE_OUTPUT   = structured semantics (activity codes, reason codes)
PRESENTATION_LAYER_OUTPUT = localized text
```

Suggested language-neutral key namespaces (illustrative, not frozen schema):

```text
life_log.activity.<HIGH_LEVEL_ACTION>
life_log.reason.<REASON_CODE>
life_log.transition.<FROM_ACTIVITY>_TO_<TO_ACTIVITY>
life_log.thought.<REASON_CODE>
life_log.system.<EVENT_CODE>
life_log.offline_summary.<METRIC_CODE>
```

Templates are deterministic and may carry placeholders such as target display
name, map display name, duration and counts. The decision engine emits
semantics; the presentation layer selects and fills the localized template.

## 9. Privacy and internal data

Normal players MUST NOT see:

```text
raw personality score
raw relationship score
utility score
admin reason weights
AID
CID
ownership revision
internal controller state
debug identifiers
```

Player-facing explanation is semantic. The admin view may expose the full trace.
If an item is not needed to answer "what is my character doing and why," it must
not be in the player projection.

## 10. Rate limit / log spam and dedupe

Do NOT log every movement tick, attack tick or utility reevaluation. The Player
Life Log emits only meaningful semantic transitions and events.

Log-worthy events (non-exhaustive):

- new Life Director intent
- target person selected
- party formed / ended
- major map destination changed
- quest intent changed
- supply / safety interruption
- autonomous action succeeded / failed
- relationship-significant interaction
- autonomy level changed

Not log-worthy:

```text
正在走路   (repeating every tick)
```

Required semantic dedupe / coalescing rules:

1. Transition-driven only: emit on a change of semantic state, not on scheduler
   cadence.
2. Stable event key: dedupe on
   `(characterId, semanticEventCode, fromActivity, toActivity, targetId?)`.
3. Coalescing window: repeated identical events inside a configurable window
   update the existing entry (for example its count or last-seen time) instead
   of appending a new entry.
4. No-op suppression: if activity, target and reason are unchanged, emit
   nothing. Scheduler reevaluation alone never produces a log line.
5. Rate cap: a configurable maximum number of log entries per character per time
   window; excess events are coalesced or summarized, never dropped silently
   without accounting.
6. Backpressure / clamped intent: when Life Director is clamped, delayed or
   degraded (GOV4 Rule 14), do not emit duplicate transitions for the repeated
   same intent.
7. Dedupe/coalescing parameters are config, not hidden magic numbers
   (GOV4 Rule 10).

```text
LOG_SPAM_BOUNDED = YES
```

## 11. Current Thought stability

`CURRENT_THOUGHT` represents the current high-level intention. It should not
change on every scheduler evaluation if the action did not materially change.

- Use Life Director inertia / decision continuity.
- Update only when the material tuple (high-level action, target, primary
  reason) changes, or when an authoritative event makes the prior thought
  stale.
- Continuity must survive duplicate or clamped reevaluation.
- A stable current thought is not a hidden score; it is the latest grounded
  semantic intention.

## 12. Autonomy level visibility

For `HUMAN_PLAYER` characters, player-facing status MUST clearly distinguish:

```text
LEVEL_0_MANUAL               = MANUAL
LEVEL_1_SAFETY_ASSIST        = SAFETY_ASSIST
LEVEL_2_FARM_AUTONOMY        = FARM_AUTONOMY
LEVEL_3_OFFLINE_LIFE_AUTONOMY = OFFLINE_LIFE_AUTONOMY
```

The player must be able to tell:

- whether Life Director currently has authority
- whether Persistent Agent is only executing a player command
- whether the character is acting under Offline Life autonomy

Required player-facing status semantics:

```text
LIFE_DIRECTOR_AUTHORITY = NONE | PARTIAL | FULL
CONTROL_SOURCE          = PLAYER
                        | PERSISTENT_AGENT_PLAYER_COMMAND
                        | LIFE_DIRECTOR
AUTONOMY_LEVEL          = LEVEL_0_MANUAL .. LEVEL_3_OFFLINE_LIFE_AUTONOMY
OFFLINE_LIFE_OPT_IN     = YES | NO
```

Rules:

- At `LEVEL_0_MANUAL`, Life Director has no authority. The UI must not present
  autonomous thought.
- `LEVEL_1_SAFETY_ASSIST` shows bounded safety assistance only; it must not be
  framed as a personality or lifestyle decision.
- `LEVEL_2_FARM_AUTONOMY` shows bounded farm / economy automation only; it must
  not claim social or life-direction autonomy.
- `LEVEL_3_OFFLINE_LIFE_AUTONOMY` requires explicit opt-in and is the only level
  where full Life Director authority may be presented.
- Do NOT confuse `SERVER_AGENT` control with `AUTONOMOUS_CHARACTER` identity.
  Character kind is durable; using `SERVER_AGENT` does not make a
  `HUMAN_PLAYER` an autonomous character (GOV4 Rule 7).

```text
PLAYER_CAN_DISTINGUISH_MANUAL_VS_AUTONOMOUS = YES
```

## 13. Safety override visibility

If Safety / Survival authority overrides Life Director, the player should see
the reason and it must not look like a personality decision.

Example — Life Director selected `EXPLORE`, Safety Authority interrupts:

```text
[安全] 目前狀態不適合繼續探索，先回去補給。
```

Rules:

- The override is attributed to `SAFETY_OVERRIDE`, not to personality.
- The underlying intent, if useful, may be shown separately and truthfully.
- Safety override log entries are grounded in the real authority note, not
  invented.

## 14. Player command override visibility

If the player manually resumes control or gives a direct command, log it:

```text
[控制] 已停止自主生活，改由玩家控制。
```

Rules:

- Player command must not be framed as autonomous thought.
- `PLAYER_COMMAND` is a distinct reason code with a distinct presentation.
- While player control is active, autonomous current thought is not presented as
  the character's own intention.

## 15. Offline life return summary

For `HUMAN_PLAYER` at `LEVEL_3_OFFLINE_LIFE_AUTONOMY`, when the player returns
after offline life autonomy, provide a concise activity summary derived from
factual history.

Example:

```text
你離線期間：
- 在斐揚洞穴練功 42 分鐘
- 和小美組隊 1 次
- 回城補給 2 次
- 完成 1 個任務
- 死亡 1 次
```

Rules:

- No LLM is required.
- This is a factual summary first, derived from the Event Ledger and
  authoritative state.
- Metrics must be countable and traceable to real events; do not invent
  durations, counts or causes.
- A diary / LLM may later provide an optional subjective narrative separately;
  it must remain additional to, and consistent with, the factual summary.
- If there is no meaningful offline activity, say so truthfully rather than
  fabricating a story.

```text
OFFLINE_LIFE_SUMMARY_REQUIRES_LLM = NO
OFFLINE_LIFE_SUMMARY_SOURCE       = EVENT_LEDGER + AUTHORITATIVE_STATE
```

## 16. Autonomous character vs human player

```text
AUTONOMOUS_CHARACTER:
  player/admin observers may see the natural Life Log and activity state.

HUMAN_PLAYER:
  only expose autonomous thought/activity when autonomy is actually enabled.

MANUAL CONTROL:
  do not pretend the character has an autonomous internal intention.
```

Rules:

- An `AUTONOMOUS_CHARACTER` has persistent Life Director authority and may show
  natural autonomous logs.
- A `HUMAN_PLAYER` shows autonomous activity only while a granted autonomy level
  is active.
- When manually controlled, player-facing status shows player control, not an
  autonomous thought stream.
- `TEST_CHARACTER` follows the same separation and must not be presented as a
  live autonomous resident.

## 17. Social relationship language

Do not reveal hidden numeric relationship state directly. Do not display:

```text
Trust = 81
Affection = 67
```

Player logs MAY say:

```text
想找熟悉的朋友一起練功
```

only when the relationship model actually supports that decision.

Rules:

- Qualitative relationship language is allowed only when grounded in the real
  relationship contribution and decision.
- Future UI may provide qualitative relationship descriptions separately; that
  is a different surface and must still avoid exposing raw numbers.
- Hidden numeric state is admin/debug information.

## 18. Data flow

Intended architecture:

```text
Life Director
   │  structured Decision Trace
   ▼
Player Observability Projection            Event Ledger
(deterministic, local, no LLM)             (factual history)
   │                                            │
   ├── Current Activity (semantic)              │
   ├── Current Thought                          │
   └── Life Log transition entries              │
                                                ▼
                              factual activity log / offline summary

Admin  → Decision Trace + Event Ledger      (full trace)
Player → semantic projection only           (no raw internals)
```

Properties:

- The projection is read-only and derived; it never mutates world state.
- The projection is deterministic given Decision Trace + Event Ledger + current
  authoritative state.
- The projection is the only source of player-facing copy for autonomous status.
- Admin and player views are separate projections over the same underlying
  evidence.

## 19. Failure behavior

If Player Observability rendering fails:

```text
Life Director / SERVER_AGENT / rAthena gameplay must continue.
```

Rules:

- Observability must never block world execution.
- It is a read / projection concern, consistent with GOV4 Rule 15 (failure
  isolation) and Rule 5 (asynchronous only).
- No synchronous dependency from rAthena, Life Director or Persistent Agent to
  any observability renderer.
- Fail closed for display, fail open for gameplay: on failure, show the last
  known or an explicit "unknown" state, and keep playing.
- Observability failure must not corrupt, delay or roll back authoritative
  state.

```text
OBSERVABILITY_CAN_BLOCK_RUNTIME = NO
```

## 20. Future UI requirement (recorded, NOT implemented in GOV6)

Future player UI surfaces:

1. Current Activity
2. Current Thought
3. Life Log timeline
4. Offline Life Summary

Future admin UI surfaces:

5. Full Decision Trace
6. Score breakdown
7. Safety / Permission override
8. Event Ledger correlation

These surfaces are recorded requirements only. GOV6 does NOT implement them.

```text
UI_SURFACES_IMPLEMENTED_IN_GOV6 = NONE
```

## 21. Acceptance requirements for future implementation

A future implementation must prove:

```text
PLAYER_CURRENT_ACTIVITY_VISIBLE            = YES
PLAYER_CURRENT_THOUGHT_VISIBLE             = YES
PLAYER_LIFE_LOG_VISIBLE                    = YES

PLAYER_LOG_GROUNDED_IN_DECISION_TRACE      = YES
PLAYER_LOG_GROUNDED_IN_EVENT_LEDGER        = YES

RAW_UTILITY_SCORE_VISIBLE_TO_PLAYER        = NO
RAW_PERSONALITY_VALUES_VISIBLE_TO_PLAYER   = NO

LLM_REQUIRED_FOR_PLAYER_LOG                = NO

LOG_SPAM_BOUNDED                           = YES

PLAYER_CAN_DISTINGUISH_MANUAL_VS_AUTONOMOUS = YES
```

Additional required proofs:

```text
PLAYER_LOG_CAN_INVENT_REASON               = NO
OBSERVABILITY_CAN_BLOCK_RUNTIME            = NO
SAFETY_OVERRIDE_SHOWN_AS_SAFETY_NOT_TRAIT  = YES
PLAYER_COMMAND_NOT_FRAMED_AS_AUTONOMY      = YES
OFFLINE_SUMMARY_DERIVED_FROM_FACTS         = YES
```

## 22. Grounding in existing artifacts (read-only)

This specification is derived from existing internal governance and prototypes.
It changes none of them.

| Concept | Existing artifact |
| --- | --- |
| Observability requirement | `AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` Rule 22 |
| Event Ledger facts only | `AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` Rule 18 |
| LLM not in decision path | `AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` Rule 6 / Rule 23 |
| Autonomy levels | `AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` Rule 7; `game/autonomous-character/autonomy.ts` |
| Failure isolation | `AUTONOMOUS_ARCHITECTURE_GUARDRAILS.md` Rule 15 |
| Decision Trace fields | `game/autonomous-character/types.ts` (`DecisionTrace`) |
| Decision Trace formatting | `game/autonomous-character/trace.ts` |
| High-level action set | `game/autonomous-character/types.ts` (`HIGH_LEVEL_ACTIONS`) |
| Persistent Life / Diary | `docs/roadmap/persistent-life-diary-v1.md` |
| Product authority model | `docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md` |

## 23. Provenance

No external observability / explainable-agent source was materially used to
produce this specification. It is a specialization of the project's own GOV4
observability rule and AC1 Decision Trace prototype.

Because no external source materially influenced this design,
`docs/autonomous-character/REFERENCES.md` is not modified by GOV6. If a future
workline materially uses an external explainable-agent or observability source,
that source must be recorded in `REFERENCES.md` per GOV4 Rule 20.

## 24. Governance integration

- Any Player Life Log, Current Thought, autonomous activity status, player
  decision explanation, Offline Life summary, or Admin Decision Trace workline
  MUST read this document before design or implementation.
- `AGENTS.md` points here; the AC1 index points here; the GOV4 guardrail points
  here.
- How player manual gameplay and affect feed persistent life state is canonical
  in `docs/autonomous-character/PLAYER_LIFE_INFLUENCE_AND_AFFECT.md` (GOV7).
  Player-facing Current Thought / Life Log MAY reflect affect, but only when it
  is grounded in real Decision Trace / Event Ledger evidence, and raw affect
  values MUST NOT be exposed to normal players by default (GOV7 section 16).
- This document specializes GOV4 Rule 22. It does not modify the guardrail's
  authority model, autonomy rules, LLM rules or failure-isolation rules.
- Documentation explains the program; it does not replace code, tests or
  locked sources.
