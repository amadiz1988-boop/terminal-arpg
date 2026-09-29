# WORKLINE_DISPATCH_TEMPLATE_V1

STATUS: CANONICAL
REVISION: V1.3 (Linear tracking plane; V1 template identifier retained; Baton contract unchanged)

POLICY AUTHORITY:
AGENTS.md / PC-DISPATCH-STANDARD-v1.4

PURPOSE:
Canonical structure for starting a new Project Control workline.

---

## 0. HOW TO USE

Fill every section. Do not omit a section because it looks obvious.

```text
For new workline:
Use WORKLINE_DISPATCH_TEMPLATE_V1.
```

If the value of a field is not known:

```text
UNKNOWN
```

Do not replace an unknown with a guess.

This template defines dispatch structure only. Policy authority remains
`AGENTS.md`; do not restate or fork policy text inside a dispatch.

Existing / blocked worklines do not use this template:

```text
Use WORKLINE_CONTINUATION_TEMPLATE_V1.
Continue from CURRENT_PHASE.
Do not restart audit.
```

Every substantial dispatch inherits the execution contract in
`workline-continuation-template.md` section 0A:

```text
EXECUTE_TO_COMPLETION = YES
CONTINUE_IN_PLACE_FIRST = YES
BOUNDED_BLOCKER_AUTONOMY = REQUIRED
RETURN_TO_PC_ONLY_ON_STOP_CONDITION = YES
USER_INTERRUPTION_MINIMIZATION = REQUIRED
```

The original window owns a same-owner, same-scope bounded blocker. Resolve it,
checkpoint the bounded fix and resume the original objective. Missing local
operational detail is reconstructed and validated through existing authority.
Do not use manual Player login or passwords as default test prerequisites;
follow `docs/testing-fixture-policy.md` and retain real Browser acceptance
where required. Stop for the canonical `PC_STOP_*` conditions or an immediate
Production safety halt, not for routine same-scope blockers.

---

## 0B. USER_RELAY_MINIMIZATION_V1

This dispatch inherits AGENTS.md USER_RELAY_MINIMIZATION_V1.

```text
USER_FACING = CONCISE
WORKER_FACING = SUFFICIENTLY_DETAILED
USER_IS_WORKER_MESSAGE_BUS = NO
PARENT_OWNS_BOUNDED_CHILD = YES
```

The copyable Worker prompt remains the full technical contract. Project Control's
message to the user uses the compact 【CI-824-TW】 form and does not paste this
contract by default. Header and Footer stay outside the Worker prompt.

Routine delivery between Workers uses Baton Governance Protocol V1:
OFFER, then RECEIVER_ACK, then Project Control durable CAS COMMIT.
RECEIVER_ACK keeps the original owner. Only COMMIT changes owner and increments
epoch. A missing ACK keeps the original owner and is reported to the user.
The user does not copy routine results between Workers.

When product decision, authority and scope are already fixed, the Parent Worker
dispatches a bounded child for a small Native gap, Web adapter, test contract,
release provenance, manifest or asset admission, bounded deployment tooling, or
isolated Browser verification. Child PASS resumes the Parent task. The child uses
a formal task or Baton handoff. Child PASS does not close the Parent and does not
skip Parent evidence or PROJECT_CONTROL_ACK.

Return to Project Control or the user only for a new product decision, a required
change to frozen UI, an architecture or security boundary change, scope expansion,
an irreversible or destructive Production or database decision, a source-authority
conflict, a choice among valid product options, explicit human visual or gameplay
acceptance, or a Worker handoff that cannot obtain ACK.

---

## 0C. LINEAR_TRACKING_PLANE_V1

This dispatch inherits AGENTS.md LINEAR_TRACKING_PLANE_V1.

具體專案 `P-G8L-1`、control header、event 欄位與視圖規則見
[Linear Project Control Integration V1](linear-project-control-integration.md)。
派工先以 WORKLINE_ID 核對既有 issue，記錄 LINEAR_ISSUE；重要狀態轉移更新同卡，保留其他內容。

```text
LINEAR_ROLE = TRACKING_PLANE_ONLY
LINEAR_IS_SOURCE_AUTHORITY = NO
LINEAR_IS_RELEASE_AUTHORITY = NO
LINEAR_IS_PRODUCTION_AUTHORITY = NO
LINEAR_IS_BATON_AUTHORITY = NO
LINEAR_IS_SECOND_SCHEDULER = NO
```

A substantial workline creates or matches one Linear issue. Record:

```text
WORKLINE_ID =
OWNER =
PARENT_WORKLINE =
CURRENT_PHASE =
CURRENT_BATON_OWNER =
SOURCE_SHA_OR_CHECKPOINT =
LAST_CONFIRMED_GOOD =
FIRST_BROKEN_TRANSITION =
BLOCKER =
PRODUCTION_TOUCHED =
HANDOFF_ID =
HANDOFF_FROM =
HANDOFF_TO =
HANDOFF_STATUS =
ACK_ID =
LINEAR_ISSUE =
LINEAR_SYNC = CURRENT / DEFERRED
```

Project the durable Baton state onto Linear with this mapping only:

```text
WORKING → Working
WAITING_ACK → Waiting ACK
WAITING_DECISION → Waiting Decision
STANDBY → Standby
FINAL_RETURN_PENDING → Review / Return Pending
FINAL_RETURN_ACKED → Done
```

WORKING means formal dispatch and ACTIVE/HELD with execution permitted.
WAITING_ACK means OFFERED before durable RECEIVER_ACK. After RECEIVER_ACK and
before COMMIT, the sender remains CURRENT_BATON_OWNER. Update Linear owner and
active workline state only after a durable COMMIT receipt.
WAITING_DECISION keeps the owner while DECISION_REQUEST is unresolved.
STANDBY covers no formal dispatch, HOLD, or waiting without a return or decision.
FINAL_RETURN_PENDING is RETURN_PENDING. Done requires a submitted FINAL_RETURN
plus PROJECT_CONTROL_ACK_RECEIVED = YES and disposition ACCEPT. REJECT and
SUPERSEDE do not mark Done. Moving a Linear issue to Done by hand does not
complete the workline.

Linear stores the summary, issue link, and checkpoint. Full evidence stays in
Git, canonical docs, Baton ledger evidence, and deployment receipts. A Git-tracked
note under docs/project-control/inbox/ may point at those copies and does not
become a second ledger. If the Linear connector or API is unavailable, continue
Git, Baton, and durable evidence, and set LINEAR_SYNC = DEFERRED.

---

## 1. WINDOW

```text
【WINDOW】
<short worker window name>
```

---

## 2. WORKLINE_ID

```text
【WORKLINE_ID】
<stable identifier>
```

The identifier is stable for the whole workline. A continuation of the same
workline reuses the same ID; it does not create a second workline.

---

## 2A. Baton 入場欄位

遵循 [Baton Governance Protocol V1](baton-governance-protocol-v1.md)，
Phase 2 啟用後從唯一 ledger 讀取以下欄位；prompt 與 Chat ACK 不提供執行權。
啟用前填 `NOT_ACTIVATED`，保留使用者的明確派工範圍，不自建 ledger 或捏造 epoch。

```text
TASK_ID =
BATON_PROTOCOL_STATUS = ACTIVE / NOT_ACTIVATED
BATON_STATE_REF =
EXPECTED_OWNER =
EXPECTED_BATON_EPOCH =
EXPECTED_TASK_REVISION =
HANDOFF_ID =
COMMIT_RECEIPT_REF =
COMPLETED_GATES_MANIFEST_REF =
```

接收者必須讀回 durable owner／新 epoch，並通過 action admission 才可開始。
OFFER 與 RECEIVER_ACK 保留原 owner；已完成 PASS gate 從 manifest 繼承。

## 3. ROLE

Describe only this workline's responsibility.

```text
【ROLE】

Responsible for:
- <what this workline owns>

Not responsible for:
- <what this workline must not do>

Scope expansion by the worker is forbidden. If the task appears to require
scope outside this ROLE: STOP and return to Project Control.
```

---

## 4. OBJECTIVE

One paragraph stating the completion standard.

```text
【OBJECTIVE】
<completion standard>
```

No chat-style background, no history, no motivation narrative.

---

## 5. CURRENT SOURCE OF TRUTH

Minimum fields:

```text
canonical_web_source:
canonical_native_source:
production_root:
branch_or_checkpoint:
current_runtime_authority:
completed_evidence:
known_blocker:
long_term_product_direction:
canonical_direction_doc:
foundation_status:
autonomous_runtime_status:
```

`long_term_product_direction` is fixed to `Character Life & Social Simulation`
and `canonical_direction_doc` to
`docs/character-life-social-simulation-roadmap.md`. Do not paste the roadmap.

Rules:

- `.tmp-*` paths MUST NOT be used as source authority.
- Fields that do not apply to this workline are `N/A`.
- Evidence means exact files, commits, or acceptance records, not summaries.

---

## 6. WORKSPACE_ROOT

```text
WORKSPACE_ROOT:
<exact absolute root>
```

Exact path only. No placeholders, no relative paths, no path discovery.

---

## 7. ALLOWED_PATHS

Bounded read / modify paths:

```text
ALLOWED_PATHS:
- <exact path>
- <exact path>
```

Anything outside this list is out of scope.

---

## 8. EXACT_FILES_FIRST

```text
EXACT_FILES_FIRST:
- <exact file / symbol>
```

Work starts from exact files and symbols. Recursive discovery is not the entry
point.

---

## 9. FORBIDDEN_SEARCH

```text
FORBIDDEN_SEARCH:
- Get-ChildItem -Recurse
- dir /s
- Project root filesystem recursion
- C:\ recursive search
- .tmp-* archaeology
- node_modules scan
- unrelated worktree search
```

If the required symbol or path cannot be reached inside `ALLOWED_PATHS`:

```text
STOP
SEARCH_SCOPE_INSUFFICIENT = <needed symbol/path>
```

Do not widen the search scope by yourself.

---

## 10. POLICY / GATES

Reference existing governance. Do not copy policy bodies into the dispatch.

```text
Follow PC-DISPATCH-STANDARD.
```

For a Quest-related workline, complete the Atlas lookup in section 10A and then
`QUEST_FLOW_FIRST_HARD_GATE` in section 10B before filling or evaluating the
OpenKore gate below. The required order is:

```text
RATHENA_REFERENCE_ATLAS_LOOKUP -> QUEST_FLOW_FIRST_HARD_GATE ->
OPENKORE_REFERENCE_ATLAS_LOOKUP -> OPENKORE_REFERENCE_GATE ->
PROJECT_LAST_GOOD_MAPPING -> CURRENT_RUNTIME_MAPPING ->
FIRST_BROKEN_TRANSITION -> implementation
```

If the workline touches an OpenKore-era capability:

```text
OPENKORE_REFERENCE_REQUIRED = YES
DO_NOT_IMPLEMENT_BEFORE:
OPENKORE_REFERENCE_GATE = PASS
REFERENCE_DOSSIER = <path or NONE>
OPENKORE_REFERENCE_INHERITED = YES / NO
OPENKORE_REFERENCE_ATLAS_REQUIRED = YES / NO
OPENKORE_ATLAS_TOPIC =
OPENKORE_ATLAS_FILES =
OPENKORE_ATLAS_SEARCHED = YES / NO
RATHENA_ATLAS_SEARCHED = YES / NO
AUTHORITATIVE_SOURCE_CHECKED = YES / NO
PROJECT_LAST_GOOD_CHECKED = YES / NO
OPENKORE_MATURE_BEHAVIOR_CHECKED = YES / NO
RATHENA_AUTHORITY_CHECKED = YES / NO
CURRENT_PA_CHECKED = YES / NO
REFERENCE_IS_FLOOR_NOT_CEILING = YES
FINAL_DESIGN_CENTER = PA / SERVER_AGENT
Follow OPENKORE_REFERENCE_POLICY and OPENKORE_REFERENCE_GATE_V1.1.
```

Before source change, the worker must report exact reference files/symbols,
config keys, Last-Good behavior, trigger, state machine, success/failure/
recovery paths, retry policy, edge cases, authority boundary, current behavior,
and behavior differences. The report must classify each major behavior:

```text
BEHAVIOR_MAPPING = REPRODUCE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE
GHOST_ISLAND_OPTIMIZATION =
OPENKORE_DEVIATION = YES / NO
OPENKORE_REFERENCE_VERSION =
OPENKORE_REFERENCE_COMMIT =
OPENKORE_REFERENCE_SOURCE =
OPENKORE_REFERENCE_DATE =
PROJECT_LAST_GOOD_OPENKORE_CONFIG =
PROJECT_LAST_GOOD_OPENKORE_CONFIG_SOURCE =
PROJECT_LAST_GOOD_OPENKORE_CONFIG_VERSION =
PROJECT_LAST_GOOD_OPENKORE_CONFIG_PROVENANCE =
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES / NO
REFERENCE_CONFLICT_RESOLVED = YES / NO
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES / NO
OPTIMIZATION_APPLIED = YES / NO_NOT_NEEDED
OPTIMIZATION_REASON =
```

Missing evidence blocks source edit. Reference conflict or deliberate deviation
returns to Project Control for approval.

### 10A.1. RO_ECOSYSTEM_REFERENCE_SWEEP_HARD_GATE

Any substantial RO-domain implementation must complete the ecosystem sweep before
custom source changes. Read existing project research and accepted history first;
then check only applicable rAthena and OpenKore ecosystem sources. The dispatch
must carry:

```text
RO_ECOSYSTEM_REUSE_FIRST = YES
REFERENCE_SWEEP_REQUIRED = YES
ECOSYSTEM_REFERENCE_SWEEP_COMPLETED = YES / NO
PROJECT_EXISTING_CAPABILITY =
RATHENA_SOURCE_CAPABILITY =
RATHENA_DOCS_CAPABILITY =
RATHENA_FORUM_CAPABILITY =
RATHENA_ISSUE_PR_CAPABILITY =
OPENKORE_SOURCE_CAPABILITY =
OPENKORE_DATA_CAPABILITY =
OPENKORE_COMMUNITY_CAPABILITY =
MATURE_SOLUTION_FOUND = YES / NO / PARTIAL
REFERENCE_SOURCE =
REUSE_SEAM =
REUSE_CLASSIFICATION = DIRECT_REUSE / PORT / ADAPTER /
                        INTEGRATION_ONLY / PROJECT_POLICY / CUSTOM_REQUIRED
CUSTOM_IMPLEMENTATION_APPROVED = YES / NO
```

Applicable sources are current project, historical accepted implementation,
rAthena source/docs/wiki/forum/issues/PR/discussions/mature scripts or data, and
OpenKore source/tables/docs/wiki/issues/discussions/community patterns. A forum or
issue discovery must be verified against current source and authority before reuse.
Existing research is inherited when fresh; only stale, version-mismatched or
evidence-missing topics permit incremental research. If the sweep is incomplete,
implementation authorization is `NO`.

The required final report fields are:

```text
OPENKORE_REFERENCE_REQUIRED =
OPENKORE_REFERENCE_TRIGGERED =
OPENKORE_REFERENCE_GATE = PASS / FAIL / NOT_APPLICABLE
OPENKORE_REFERENCE_INHERITED = YES / NO
OPENKORE_REFERENCE_ATLAS_TRIGGERED = YES / NO
OPENKORE_ATLAS_TOPIC =
OPENKORE_ATLAS_FILES =
OPENKORE_ATLAS_SEARCHED = YES / NO
PROJECT_LAST_GOOD_CHECKED = YES / NO
OPENKORE_MATURE_BEHAVIOR_CHECKED = YES / NO
RATHENA_AUTHORITY_CHECKED = YES / NO
CURRENT_PA_CHECKED = YES / NO
REFERENCE_IS_FLOOR_NOT_CEILING = YES / NO
OPENKORE_REFERENCE_ATLAS != PRODUCT_SPEC
OPENKORE_REFERENCE_ATLAS != RUNTIME_AUTHORITY
FINAL_DESIGN_CENTER = PA / SERVER_AGENT
REFERENCE_DOSSIER =
OPENKORE_REFERENCE_VERSION =
OPENKORE_REFERENCE_COMMIT =
OPENKORE_REFERENCE_SOURCE =
OPENKORE_REFERENCE_DATE =
OPENKORE_CAPABILITY_EXISTS =
OPENKORE_REFERENCE_FILES =
OPENKORE_REFERENCE_SYMBOLS =
OPENKORE_CONFIG_KEYS =
OPENKORE_LAST_GOOD_BEHAVIOR =
CURRENT_GHOST_ISLAND_BEHAVIOR =
OPENKORE_BEHAVIOR_COMPARED =
BEHAVIOR_MAPPING =
REFERENCE_CONFLICT =
REFERENCE_CONFLICT_RESOLVED = YES / NO
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES / NO
OPENKORE_DEVIATION = YES / NO
PROJECT_CONTROL_APPROVAL =
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES / NO
OPTIMIZATION_APPLIED = YES / NO_NOT_NEEDED
OPTIMIZATION_REASON =
OPTIMIZATION_DIMENSIONS =
OPENKORE_LAST_GOOD_PLAYER_RESULT =
GHOST_ISLAND_CURRENT_PLAYER_RESULT =
EQUIVALENCE_EVIDENCE =
BETTER_DIMENSIONS =
REGRESSED_DIMENSIONS = NONE
UNPROVEN_DIMENSIONS =
RESULT_EQUIVALENT_OR_BETTER =
PLAYER_FLOW_EQUIVALENCE = PASS / FAIL / NOT_TESTED
OPENKORE_CORE_ALIGNMENT_VETO = PASS / FAIL
CHANGE_APPROVED = YES / NO
CHANGE_REJECTED = YES / NO
WORKLINE_DONE = YES / NO
```

The six-question core alignment veto is mandatory:

```text
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_BEHAVIOR_COMPARED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
RESULT_EQUIVALENT_OR_BETTER = YES
```

`OPTIMIZATION_APPLIED = NO_NOT_NEEDED` is valid after a documented review. Any
other veto value, any regression, or any critical unproven equivalence dimension
rejects the change, blocks Production deploy and keeps the workline incomplete.

If the workline touches Browser UI:

```text
Browser evidence required by AGENTS policy.
```

If the workline touches Persistent Agent, Combat, Navigation, Supply, Recovery,
Quest, Event Ledger, Live State, Control Authority, Memory, Social or Character
autonomy, dispatch and acceptance MUST add:

```text
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS / FAIL / N/A
```

Question: does this implementation remain reusable by Life Director / Social
Director / Autonomous Character without requiring a second runtime engine?

On `FAIL`:

```text
STOP
PROJECT_CONTROL_DECISION_REQUIRED = YES
```

---

## 10A. RATHENA_REFERENCE_ATLAS_LOOKUP

If the workline touches server-authoritative RO gameplay or asks how rAthena
already behaves, perform this lookup before Quest Flow First or implementation:

```text
RATHENA_REFERENCE_ATLAS_TRIGGERED = YES
RATHENA_REFERENCE_ATLAS_TOPIC =
RATHENA_REFERENCE_ATLAS_FILES =
ATLAS_SEARCHED = YES / NO
AUTHORITATIVE_SOURCE_CHECKED = YES / NO
PROJECT_LAST_GOOD_CHECKED = YES / NO
REFERENCE_ATLAS_STALE_OR_CONFLICTING = YES / NO
REFERENCE_GAP = CONFIRMED / NOT_CONFIRMED
```

Start at `docs/rathena-reference/reference-index.yml`, read only the relevant
topic or lookup-playbook section, follow its exact authoritative source paths,
then compare Project Last-Good when applicable. The Atlas is an index aid and
does not override current rAthena source, project rules or authoritative config.
Only after the three checks are `YES` may the Worker report
`REFERENCE_GAP = CONFIRMED` or request new implementation. Preserve these
fields across handoffs; do not require the full Atlas.

---

## 10B. QUEST_FLOW_FIRST_HARD_GATE

If the workline touches Quest, NPC, dialogue, quest state, Quest Runtime,
novice/onboarding, Eden, job change, event quest, quest navigation, quest
recovery or automatic questing, complete this gate before gameplay-semantic
implementation. It also applies to Project Control discussion and planning.

```text
QUEST_FLOW_FIRST_TRIGGERED = YES
QUEST_REFERENCE_DOSSIER = <docs/quest-reference/<quest-key>.md or NONE>
TARGET_QUEST_IDENTIFIED = YES / NO
TARGET_VERSION_IDENTIFIED = YES / NO
PLAYER_FLOW_UNDERSTOOD = YES / NO / UNKNOWN / PARTIAL
PLAYER_FLOW_SOURCE =
RATHENA_SCRIPT_SOURCE =
HISTORICAL_LAST_GOOD =
CURRENT_QUEST_RUNTIME =
INTERACTION_CLASSIFICATION =
REUSABLE_COMPONENTS =
WRONG_ASSUMPTIONS =
FIRST_BROKEN_TRANSITION =
WEB_CONTROL_REQUIRED = YES / NO
SERVER_AGENT_AUTONOMY_ALLOWED = YES / NO
IMPLEMENTATION_ALLOWED = YES / NO
```

The worker must explain what a normal player does until the server recognizes
the step as complete, then trace the authoritative script/state result. If
`PLAYER_FLOW_UNDERSTOOD` is `UNKNOWN`, `NOT_PROVEN` or `PARTIAL`, set
`IMPLEMENTATION_ALLOWED = NO` and perform only read-only archaeology,
source tracing, historical reconstruction, current-runtime comparison or
test-only diagnostics.

Quest execution is not required to expose every low-level action through Web.
When `WEB_CONTROL_REQUIRED = NO`, SERVER_AGENT may autonomously perform
approved deterministic navigation, search, retargeting, combat, dialogue,
bounded recovery and other internal steps after the semantic and authority
gates pass. Record each step as `AUTONOMOUS`, `PLAYER_DECISION`,
`PLAYER_CONFIRMATION`, `WEB_OPTIONAL` or `SERVER_AGENT_INTERNAL`.

The Quest gate runs after Atlas lookup and before the existing OpenKore gate:

```text
RATHENA_REFERENCE_ATLAS_LOOKUP ->
QUEST_FLOW_FIRST_HARD_GATE ->
OPENKORE_REFERENCE_ATLAS_LOOKUP -> OPENKORE_REFERENCE_GATE ->
PROJECT_LAST_GOOD_MAPPING -> CURRENT_QUEST_RUNTIME_MAPPING ->
FIRST_BROKEN_TRANSITION -> implementation
```

Two downstream blockers require an upstream assumption recheck before a third
gameplay-semantic fix:

```text
UPSTREAM_ASSUMPTION_RECHECKED = YES
DOWNSTREAM_BLOCKER_COUNT =
THIRD_SEMANTIC_FIX_ALLOWED = NO
```

---

## 10C. OPENKORE_REFERENCE_ATLAS_LOOKUP

For an OpenKore-era capability, preserve this focused lookup before the
OpenKore hard gate:

```text
OPENKORE_REFERENCE_ATLAS_TRIGGER = MANDATORY / BLOCKING
OPENKORE_REFERENCE_ATLAS_TRIGGERED = YES
OPENKORE_ATLAS_TOPIC =
OPENKORE_ATLAS_FILES =
OPENKORE_ATLAS_SEARCHED = YES / NO
RATHENA_ATLAS_SEARCHED = YES / NO
AUTHORITATIVE_SOURCE_CHECKED = YES / NO
PROJECT_LAST_GOOD_CHECKED = YES / NO
OPENKORE_MATURE_BEHAVIOR_CHECKED = YES / NO
RATHENA_AUTHORITY_CHECKED = YES / NO
CURRENT_PA_CHECKED = YES / NO
REFERENCE_GAP = CONFIRMED / NOT_CONFIRMED
REFERENCE_IS_FLOOR_NOT_CEILING = YES
OPENKORE_REFERENCE_ATLAS != PRODUCT_SPEC
OPENKORE_REFERENCE_ATLAS != RUNTIME_AUTHORITY
FINAL_DESIGN_CENTER = PA / SERVER_AGENT
REUSE_CLASSIFICATION = REPRODUCE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE
WHY_DEVIATE =
WHAT_IS_BETTER =
SERVER_AUTHORITY_PRESERVED = YES / NO
REGRESSION_RISK =
RESULT_EQUIVALENT_OR_BETTER = YES / NO
REFERENCE_CONFLICT = YES / NO
OPENKORE_BEHAVIOR =
PROJECT_LAST_GOOD =
RATHENA_BEHAVIOR =
CURRENT_PA_BEHAVIOR =
PROJECT_RULE =
LIKELY_REASON =
PA_RECOMMENDED_DIRECTION =
NEEDS_PC_DECISION = YES / NO
```

Start at `docs/openkore-reference/reference-index.yml`, read only the relevant
topic, follow Project Last-Good links, compare locked OpenKore behavior,
rAthena authority and Current PA, then identify `FIRST_BROKEN_TRANSITION`.
`UNKNOWN` does not prove absence. Do not read the full Atlas by default.

### 10C.1. MATURE_CAPABILITY_REUSE_FIRST_HARD_GATE

Every substantial implementation workline must complete this gate before any
source change. It applies to capability restoration, refactor, optimization and
new feature work. A UI, Web or presentation task also triggers when it exposes
or configures a mature capability. Navigation additionally requires OpenKore
route parity.

```text
MATURE_CAPABILITY_REUSE_FIRST = YES
CAPABILITY_SCOPE =
MATURE_REFERENCE_APPLICABLE = YES / NO
REFERENCE_GATE = PASS / INHERITED_PASS / FAIL / BLOCKED
DELTA_REFERENCE_AUDIT_REQUIRED = YES / NO
REUSE_GATE_INHERITED_FROM =
SAME_CAPABILITY_SCOPE = YES / NO
REFERENCE_COVERAGE_STILL_COMPLETE = YES / NO
NO_NEW_CAPABILITY_SURFACE = YES / NO
OPENKORE_EXISTING_CAPABILITY =
OPENKORE_REFERENCE =
OPENKORE_REUSE_SEAM =
CUSTOM_CODE_REQUIRED = YES / NO / UNKNOWN
WHY =
REFERENCE_SEARCH_COMPLETED = YES / NO
MATURE_CAPABILITY_EXISTS = YES / NO / PARTIAL
REFERENCE_SOURCE =
CURRENT_PROJECT_CAPABILITY =
REUSE_CLASSIFICATION = DIRECT_REUSE / PORT / ADAPTER / PROJECT_POLICY_LAYER / INTEGRATION_ONLY / CUSTOM_IMPLEMENTATION_REQUIRED
```

Parent inheritance is accepted only when all three inheritance predicates are
`YES`. Otherwise the Worker must complete the bounded delta audit and report:

```text
CURRENT_GI_CAPABILITY =
OPENKORE_CAPABILITY =
RATHENA_CAPABILITY =
OTHER_MATURE_REFERENCE =
MATURE_EXCEPTION_BEHAVIOR =
MATURE_RECOVERY_BEHAVIOR =
MATURE_CONFIG_SEMANTICS =
MATURE_UI_SEMANTICS =
DIRECT_REUSE =
ADAPT =
PROJECT_POLICY =
IMPROVEMENTS =
MATURE_CAPABILITY_LOSS = NONE
RESULT_EQUIVALENT_OR_BETTER = PASS
```

Applicable values cannot be `UNKNOWN`. Any capability loss or result below the
mature reference blocks source change and acceptance.

When `CUSTOM_IMPLEMENTATION_REQUIRED`, the Worker must also provide:

```text
WHY_REUSE_NOT_POSSIBLE =
ARCHITECTURAL_CONFLICT =
LICENSE_CONSTRAINT =
MISSING_REFERENCE_CAPABILITY =
PROJECT_CONTROL_APPROVAL_REQUIRED = YES
```

Without explicit Project Control approval, `CUSTOM_IMPLEMENTATION_ALLOWED = NO`.
For Navigation, require:

```text
OPENKORE_NAVIGATION_REUSE_FIRST = YES
OPENKORE_ROUTE_PARITY_REQUIRED = YES
NAVIGATION_ROUTE_ENGINE_COUNT = 1
PER_MAP_NAVIGATION_HARDCODE = FORBIDDEN
```

The gate precedes implementation and does not supersede Quest Flow First,
either Reference Atlas, Synthetic First, Single Runtime Policy, nearest legal
reproducible state, Browser final acceptance or Git hygiene.

---

## 10D. SYNTHETIC_FIRST_DEBUGGING_GATE_V1

For a runtime or control-flow workline involving Web, Dashboard API, Auth,
Ownership, Controller, Command Dispatch, Native, Persistent Agent, rAthena,
Event Ledger or state reconciliation, include this gate before repeated manual
Browser interaction:

```text
SYNTHETIC_FIRST_TRIGGERED = YES
DIAGNOSTIC_SOURCE =
ACTION_TRACE =
SCENARIO =
FIRST_BROKEN_TRANSITION =
OWNER =
MINIMAL_FIX =
SYNTHETIC_REGRESSION =
SYNTHETIC_LIVE_ACCEPTANCE =
BROWSER_FINAL_ACCEPTANCE =
```

When supported, explicitly instruct the Worker to use
`scripts/player-scenario-runner.mjs` and the
`.agents/skills/synthetic-first-debugging/SKILL.md` playbook. Do not require
this gate for pure documentation, design discussion, CSS-only, asset review,
static content or reference research; record `SYNTHETIC_FIRST_TRIGGERED = N/A`.

The Worker must preserve these distinctions:

```text
HTTP 200 != PASS
SOURCE_PASS != PRODUCTION_PASS
NO_EVIDENCE != PASS
STALE_EVIDENCE != CURRENT_PASS
SYNTHETIC_PASS != BROWSER_FINAL_ACCEPTANCE
```

Owner stop rule:

```text
A finds Native boundary reached → STOP, OWNER = D
D finds Native healthy and Web projection wrong → STOP, OWNER = A / B
B finds server state correct and DOM reconciliation wrong → B continues
```

Synthetic First does not supersede Quest Flow First, rAthena/OpenKore
Reference Atlas gates, Single Runtime Policy, nearest legal reproducible state,
Browser final acceptance or Git hygiene.

---

## 10D.1. DEBUG_TOOLING_MANDATORY_V1

Every debugging workline (bug, regression, test failure, runtime misbehaviour,
cross-layer break) must use a tool registered in
`docs/debugging/debug-tool-registry.json`. "No tool exists" is not a valid
reason: register a `GAP-*`, build and register the tool inside the authorized
scope (`GAP_BUILT`), or route it to the owning workline (`GAP_ROUTED`). The final
report must include:

```text
DEBUG_TOOL_GATE = USED / NOT_USED / GAP_BUILT / GAP_ROUTED
DEBUG_TOOL_IDS =
DEBUG_TOOL_COMMAND =
DEBUG_TOOL_RESULT = PASS / FAIL / BLOCKED
DEBUG_TOOL_EVIDENCE =
DEBUG_TOOL_NOT_USED_REASON =
DEBUG_TOOL_NOT_USED_DETAIL =
DEBUG_TOOL_GAP_ID =
DEBUG_TOOL_GAP_OWNER =
DEBUG_TOOL_CHECK = PASS / FAIL
```

Valid `DEBUG_TOOL_NOT_USED_REASON` codes: `NON_RUNTIME_CHANGE`,
`BROWSER_ONLY_PRESENTATION`, `TOOL_BLOCKED_BY_RUNTIME`. Run
`node scripts/check-debug-tool-evidence.mjs --report <file>` before returning;
FAIL keeps `READY / DONE = NO`. Contract: `docs/debugging/debug-tooling-policy.md`.
Read-only tasks must still run the checker by piping the report on stdin (`node scripts/check-debug-tool-evidence.mjs --report -`); no file is needed. Put each `DEBUG_TOOL_*` field on its own line. When a gap cannot be registered, list the proposed GAP entry and keep `READY / DONE = NO`.
Acceptance reruns the checker with `--final`: the report must carry the `DEBUG_TOOL_CHECK = PASS sha256:…` line printed by the checker; an edited report or a bare PASS claim fails.

---

## 10E. CONTINUOUS_REFERENCE_MINING_V1

For a semantic, runtime or gameplay workline, include the reference startup
record below. Existing Atlas coverage is consumed before any new research:

```text
REFERENCE_MINING_IS_CONTINUOUS = YES
RATHENA_REFERENCE_TRIGGERED = YES / NO / N/A
OPENKORE_REFERENCE_TRIGGERED = YES / NO / N/A
REFERENCE_MINING_GAP = YES / NO / N/A
REFERENCE_TOPIC =
REFERENCE_CLASSIFICATION = REUSE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE
PROACTIVE_BACKLOG = docs/reference-mining/research-backlog.yml
STALE_REFERENCE = YES / NO / UNKNOWN
MINING_DONE = YES / NO / N/A
```

If `REFERENCE_MINING_GAP = YES`, route the topic to F. If the relevant Atlas is
already sufficient, reuse its exact source pointers and do not repeat broad
forum research. Pure documentation, CSS/layout, static content and low-risk
local UI may use `REFERENCE_MINING_GAP = N/A`. This section supplements and
does not reorder Quest Flow First, either Reference Atlas, Synthetic First,
Project Last-Good or Single Runtime gates.

---

## 11. LAST_GOOD / CURRENT / FIRST_BROKEN_TRANSITION

Regression / restore workline:

```text
LAST_GOOD =
CURRENT =
FIRST_BROKEN_TRANSITION =

EXPECTED =
ACTUAL =
```

New capability:

```text
FIRST_BROKEN_TRANSITION = N/A
EXISTING_REUSABLE_CAPABILITIES =
```

A new-capability workline still must name the existing reusable capabilities it
builds on.

---

## 12. PHASES

Create only bounded phases directly tied to this objective. Each phase states:

```text
PHASE <n>: <name>
objective:
allowed changes:
output / evidence:
```

Unbounded exploration is not a phase.

---

## 13. TESTS

```text
SOURCE_TESTS =
BACKEND_TESTS =
LIVE_ACCEPTANCE =
BROWSER_UI_ACCEPTANCE =
```

Rules:

- Backend evidence never substitutes for Browser UI evidence.
- A category that does not apply is `N/A` with a one-line reason.

---

## 14. STOP_CONDITIONS

Use `PROJECT_CONTROL_STOP_CONDITIONS` (`PC_STOP_1` through `PC_STOP_10`) in
`workline-continuation-template.md` section 0A. The dispatch must add any
task-specific safety or authorization stop. A same-owner bounded blocker with
an existing canonical path stays in the original window. Scope expansion,
authority changes, unrelated architecture, security bypass and a second
runtime remain prohibited. An invalidated live test requires a stable retest
window; it does not by itself make source fail.

---

## 15. DO_NOT_TOUCH

```text
DO_NOT_TOUCH:
- unrelated features
- Native / Web / Production layers outside this workline
- OpenKore runtime
- launcher
- Scheduled Task
- <additional explicit exclusions>
```

---

## 16. GIT_HYGIENE

Forbidden:

```text
git add .
git add -A
destructive git
```

Required:

```text
exact-file stage only
mixed file: git add -p <exact-file>
```

If the change cannot be isolated:

```text
GIT_CHECKPOINT = BLOCKED_BY_MIXED_FILE
```

Do not push unless Project Control explicitly requests it.

---

## 17. FINAL_REPORT

```text
10-20 lines maximum unless explicitly authorized.
```

PASS:

```text
counts / exact evidence only
```

FAIL:

```text
FIRST_BROKEN_TRANSITION =
EXPECTED =
ACTUAL =
evidence (as required) =
```

Every final report also includes:

報告先區分 PROGRESS、DECISION_REQUEST、HANDOFF_OFFER、FINAL_RETURN，
依 [Baton contract](baton-governance-protocol-v1.md) 保存 evidence，再通知。
增加下列必要欄位；契約尚未啟用時，durable runtime 欄位填 NOT_ACTIVATED。

```text
REPORT_TYPE =
CONTINUE_WORK_AFTER_REPORT =
TASK_ID / baton_epoch =
RETURN_ID / return_body_hash =
EVIDENCE_MANIFEST_REF =
PROJECT_CONTROL_ACK_RECEIVED = YES / NO / NOT_ACTIVATED
```

FINAL_RETURN 送出後等待 durable PC ACK；DECISION_REQUEST 保留 owner，
明列 blocking_steps／continue_allowed_steps。ACK 不隱含後續 phase 授權。

```text
BOUNDED_BLOCKERS_FOUND =
BOUNDED_BLOCKERS_RESOLVED_IN_PLACE =
PROJECT_CONTROL_STOP_TRIGGERED = YES / NO
PROJECT_CONTROL_STOP_REASON =
USER_MANUAL_ACTION_REQUIRED = YES / NO
```

Explain a required manual step by naming why existing authorized automation
or fixture control cannot lawfully complete it.

For a runtime or control-flow workline, also report:

```text
SYNTHETIC_FIRST_TRIGGERED
DIAGNOSTIC_SOURCE
ACTION_TRACE
SCENARIO
FIRST_BROKEN_TRANSITION
OWNER
MINIMAL_FIX
SYNTHETIC_REGRESSION
SYNTHETIC_LIVE_ACCEPTANCE
BROWSER_FINAL_ACCEPTANCE
RATHENA_REFERENCE_TRIGGERED
OPENKORE_REFERENCE_TRIGGERED
REFERENCE_MINING_GAP
REFERENCE_TOPIC
REFERENCE_CLASSIFICATION
MINING_DONE
```

For every capability-changing workline, also report:

```text
CAPABILITY_SCOPE
MATURE_REFERENCE_AUDIT
OPENKORE_REFERENCE
RATHENA_REFERENCE
MATURE_EXCEPTION_BEHAVIOR_REVIEWED
MATURE_UI_CONFIG_REVIEWED
DELTA_REFERENCE_AUDIT_REQUIRED
MATURE_CAPABILITY_LOSS
RESULT_EQUIVALENT_OR_BETTER
```

PASS requires `MATURE_CAPABILITY_LOSS = NONE`,
`RESULT_EQUIVALENT_OR_BETTER = PASS` and no `UNKNOWN` applicable value.

No chat-style retrospective.

---

## 18. CONTEXT_REPORT

```text
WORKLINE =
WORKSPACE_ROOT =
BRANCH =
HEAD =
WORKSPACE_ROUTING_MATCH =

INDEXED_SEARCHED_PATHS =
TOP_LEVEL_SEARCH_PATH_COUNT =

CROSS_WORKTREE_SEARCH_PERFORMED =
PROJECT_ROOT_SEARCH_PERFORMED =
C_DRIVE_SEARCH_PERFORMED =
UNBOUNDED_RECURSIVE_SEARCH_PERFORMED =

LARGE_OUTPUT_COMMAND_USED =
SOURCE_OF_TRUTH_FILES_READ =
CONTEXT_BUDGET_VIOLATION =
```

---

## 19. VERSIONING

```text
TEMPLATE = WORKLINE_DISPATCH_TEMPLATE_V1
REVISION = V1.3
LINEAR_TRACKING_PLANE = V1
USER_RELAY_MINIMIZATION = V1
BATON_CONTRACT = UNCHANGED
```

No silent semantic change. Future substantive change:

```text
V1.1
V2
```

and the `AGENTS.md` reference must be updated in the same change.
