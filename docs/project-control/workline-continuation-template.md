# WORKLINE_CONTINUATION_TEMPLATE_V1

STATUS: CANONICAL
REVISION: V1.3 (Linear tracking plane; V1 template identifier retained; Baton contract unchanged)

POLICY AUTHORITY:
AGENTS.md / PC-DISPATCH-STANDARD-v1.4

PURPOSE:
Canonical structure for continuing an existing workline
without restarting discovery or losing current state.

---

## 0. CORE PRINCIPLE

```text
CONTINUE FROM CURRENT STATE.
DO NOT RESTART AUDIT.
```

Restart discovery only when:

```text
CURRENT evidence is invalid
```

or:

```text
Project Control explicitly orders a Last-Good reconstruction.
```

Short form:

```text
For existing workline:
Use WORKLINE_CONTINUATION_TEMPLATE_V1.
Continue from CURRENT_PHASE.
Do not restart audit.
```

---

## 0A. CONTINUE-IN-PLACE EXECUTION CONTRACT

Every substantial continuation inherits these defaults without repeating them
in each prompt:

```text
EXECUTE_TO_COMPLETION = YES
CONTINUE_IN_PLACE_FIRST = YES
ORIGINAL_WINDOW_OWNS_BOUNDED_BLOCKERS = YES
BOUNDED_BLOCKER_AUTONOMY = REQUIRED
RETURN_TO_PC_ONLY_ON_STOP_CONDITION = YES
USER_INTERRUPTION_MINIMIZATION = REQUIRED
```

Keep the original workline and current window. Own a new blocker in place only
when all of these are established:

```text
SAME_OWNER = YES
SAME_CAPABILITY_SCOPE = YES
EXISTING_ARCHITECTURE_SUFFICIENT = YES
NO_NEW_SUBSYSTEM = YES
NO_NEW_AUTHORITY_BOUNDARY = YES
NO_NEW_DESTRUCTIVE_PRODUCTION_SCOPE = YES
CANONICAL_DIRECTION_CLEAR = YES
```

Then execute the unfinished chain without a Project Control round-trip:

```text
LAST_CONFIRMED_GOOD
→ FIRST_BROKEN_TRANSITION
→ OWNER
→ ROOT_CAUSE
→ MINIMAL_FIX
→ BOUNDED_TEST / REGRESSION
→ CLEAN_CHECKPOINT
→ NEXT_UNFINISHED_STEP
→ RESUME ORIGINAL TASK
```

Record intermediate blockers in work context. Use FINAL_RETURN when the original
task is done; use DECISION_REQUEST for `PC_STOP_*`, an immediate Production safety
halt or unresolved canonical evidence. Explicitly record permitted continuation
steps and persist WAITING/QUARANTINED for affected steps. A decision request
retains ownership and does not authorize replacement. A blocker
directly exposed by the previous step stays in this execution chain while its
owner and authority remain unchanged. Do not reopen completed discovery or
repeat accepted PASS evidence. Existing no-progress circuit breakers remain
active; a safety halt never authorizes a workaround or broader search.

Canonical `PROJECT_CONTROL_STOP_CONDITIONS`:

2026-10-10 standing human delegation: the following conditions route workers to Project Control, not automatically to the human. PC resolves engineering authorization, shared-root/owner conflicts and exact release adoption within the accepted product outcome, then supplies the full conditional continuation. Escalate to the human only when the solution changes or departs from the human-confirmed functional conclusion or requires a new product decision. Follow AGENTS.md and deployment-scope-stop-rules.md「中控成果導向持續授權」. Preserve evidence gates, data and tool/security boundaries; verify the durable human authority instead of asking the human to repeat authorization in each window.

```text
PC_STOP_1  = another explicit owner / workline is required
PC_STOP_2  = established product specification must change
PC_STOP_3  = world / authority ownership boundary must change
PC_STOP_4  = new subsystem, engine or major architecture is required
PC_STOP_5  = new destructive Production mutation exceeds original authorization
PC_STOP_6  = security, auth or Single Runtime hard rule would be bypassed or changed
PC_STOP_7  = unrelated historical defect is not causal to this task's first break
PC_STOP_8  = canonical evidence conflicts and source of truth cannot be resolved
PC_STOP_9  = a product decision cannot be derived from canonical policy
PC_STOP_10 = correction materially exceeds original task scope
```

Missing operational detail is not an automatic stop. Reconstruct a lost command,
test invocation, local tool argument, PID or temporary path from canonical docs,
installed tool help, accepted logs, official tool documentation, bounded isolated
tests or existing source contract. Validate the reconstruction, record it, and
continue. A missing authority or an unresolved contradiction still follows the
applicable stop condition.

An original task's controlled-deploy authorization remains valid after a bounded
same-scope fix when deployment surface, destructive behavior, security boundary
and Single Runtime policy stay unchanged. Complete fix, build and precheck, then
continue that authorized deployment. A material deployment-scope change follows
`PC_STOP_5`, `PC_STOP_6` or `PC_STOP_10`.

Use `docs/testing-fixture-policy.md` for legal headless test authority. Unless
login UX itself is under test, manual Player login, a Player password, an RO
Client or OpenKore runtime is not a default prerequisite. Reuse authorized
Support Session, fixed fixture identity, headless transport, SERVER_AGENT,
synthetic harness or test bootstrap within their existing permissions. Browser
UI acceptance still requires real Browser evidence when the feature demands it.
Ask the user to act only for a product decision, credential consent, an external
human-only step or UI acceptance that cannot be automated lawfully. The user is
not a command relay or worker-to-worker message bus.
Section 0B states the compact user reply, the Parent bounded-child rule, and the
complete return list. Baton ownership stays in Baton Governance Protocol V1.

```text
PASSWORD_REQUIRED_FOR_TEST_FIXTURE = NO
MANUAL_PLAYER_LOGIN_AS_TEST_PREREQUISITE = FORBIDDEN_BY_DEFAULT
PASSWORDLESS_AUTHORIZED_TEST_CONTROL_REUSE_FIRST = YES
```

Final reports add:

```text
BOUNDED_BLOCKERS_FOUND =
BOUNDED_BLOCKERS_RESOLVED_IN_PLACE =
PROJECT_CONTROL_STOP_TRIGGERED = YES / NO
PROJECT_CONTROL_STOP_REASON =
USER_MANUAL_ACTION_REQUIRED = YES / NO
```

If manual action is required, state why existing authorized automation and
fixtures cannot complete that step.

---

## 0B. USER_RELAY_MINIMIZATION_V1

Inherit AGENTS.md USER_RELAY_MINIMIZATION_V1.

```text
USER_FACING = CONCISE
WORKER_FACING = SUFFICIENTLY_DETAILED
USER_IS_WORKER_MESSAGE_BUS = NO
PARENT_OWNS_BOUNDED_CHILD = YES
```

Continuation prompts keep the full technical contract for the Worker. The user
receives the compact 【CI-824-TW】 reply. Keep the Worker contract out of the user
reply unless the user asked, a product or risk decision is required, a major
failure or Production incident must be explained, or several valid options
require a user choice.

Worker-to-worker continuation uses OFFER, RECEIVER_ACK, then Project Control
durable CAS COMMIT. RECEIVER_ACK keeps the original owner and grants the receiver
no execution authority. Only COMMIT changes owner and increments epoch. Retry uses
the same HANDOFF_ID and returns the stored result. A missing ACK retains the
original owner and is reported to the user. Chat delivery is not ACK.

A Parent with fixed product decision, authority and scope dispatches its own
bounded child for a small Native gap, Web adapter, test contract, release
provenance, manifest or asset admission, bounded deployment tooling, or isolated
Browser verification. After Child PASS, the Parent resumes the original task.
The child requires a formal task or Baton handoff. Child PASS does not close the
Parent and does not skip Parent evidence or PROJECT_CONTROL_ACK.

Return to Project Control or the user only for: a new product decision; a required
change to frozen UI; an architecture boundary change; a security boundary change;
scope expansion; an irreversible or destructive Production or database decision;
a source-authority conflict; a choice among valid product options; explicit human
visual or gameplay acceptance; a Worker handoff that cannot obtain ACK.

---

## 0C. LINEAR_TRACKING_PLANE_V1

實際專案與事件契約見 [Linear Project Control Integration V1](linear-project-control-integration.md)。
讀既有 LINEAR_ISSUE，從 CURRENT_PHASE 續作，保留 WORKLINE_ID；補核對 N/A 與 NEEDS_CHECK。
同卡記錄重要狀態轉移；同步失敗保存原 EVENT_ID，恢復時先讀回，不重跑施工。

Inherit AGENTS.md LINEAR_TRACKING_PLANE_V1. Linear projects the existing Baton
and Project Control state. It does not grant source, release, Production, or
Baton authority, and it does not schedule work.

```text
LINEAR_ROLE = TRACKING_PLANE_ONLY
LINEAR_SYNC = CURRENT / DEFERRED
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
```

Status projection:

```text
WORKING → Working
WAITING_ACK → Waiting ACK
WAITING_DECISION → Waiting Decision
STANDBY → Standby
FINAL_RETURN_PENDING → Review / Return Pending
FINAL_RETURN_ACKED → Done
```

Update Linear owner and active workline state only after durable COMMIT.
RECEIVER_ACK leaves the sender as owner. Done requires submitted FINAL_RETURN,
PROJECT_CONTROL_ACK_RECEIVED = YES, and disposition ACCEPT. A manual Linear Done
move does not complete the workline. REJECT and SUPERSEDE do not mark Done.

Keep full evidence in Git, canonical docs, Baton ledger evidence, and deployment
receipts. Linear keeps the summary, link, and checkpoint. A note under
docs/project-control/inbox/ may link to those copies and is not a second ledger.
When the Linear connector or API is unavailable, continue Git, Baton, and durable
evidence with LINEAR_SYNC = DEFERRED.

---

## 1. CONTINUE EXISTING WINDOW

```text
【CONTINUE EXISTING WINDOW】
<window name>
```

---

## 2. WORKLINE_ID

Reuse the original ID.

```text
WORKLINE_ID = <original stable identifier>
```

A continuation MUST NOT create a second duplicate workline.

遵循 [Baton Governance Protocol V1](baton-governance-protocol-v1.md)。
同 owner 續作保留 TASK_ID／epoch；換執行者先完成 durable PC transfer commit。
continuation 必須讀取 durable CURRENT_PHASE 與 completed_gates，prompt 遺漏不重跑 PASS。
Phase 2 啟用前將 runtime 欄位填 NOT_ACTIVATED，沿用明確派工範圍。

```text
TASK_ID =
BATON_PROTOCOL_STATUS = ACTIVE / NOT_ACTIVATED
BATON_STATE_REF =
EXPECTED_OWNER / EXPECTED_BATON_EPOCH / EXPECTED_TASK_REVISION =
HANDOFF_ID / COMMIT_RECEIPT_REF =
COMPLETED_GATES_MANIFEST_REF =
PENDING_DECISION_REF =
PENDING_RETURN_REF =
```

---

## 3. CURRENT_PHASE

```text
CURRENT_PHASE =
```

Allowed values:

```text
SOURCE_ANALYSIS
BUILD
DEPLOY
LIVE_ACCEPTANCE
BROWSER_ACCEPTANCE
BLOCKED
```

---

## 4. LAST_CONFIRMED_GOOD

```text
LAST_CONFIRMED_GOOD =
```

Record only the last transition that was actually proven successful.

---

## 5. CURRENT_BLOCKER

```text
EXPECTED =
ACTUAL =

FIRST_BROKEN_TRANSITION =

BLOCKER_LAYER =
```

`BLOCKER_LAYER` is limited to:

```text
CONFIG
COMMAND_CONTRACT
CONTROLLER
READ_MODEL
TRANSPORT
ROUTE_RESOLUTION
COMMAND_DELIVERY
NATIVE_INTAKE
RUNTIME_EXECUTION
SERVICE_INTERACTION
RETURN
RESUME
BROWSER_RENDER
RUNTIME_LIFECYCLE
TEST_ENVIRONMENT
GIT_DEPLOY_CONFLICT
```

---

## 6. SOURCE_CHANGE_REQUIRED

```text
SOURCE_CHANGE_REQUIRED = YES / NO / UNKNOWN
```

If `UNKNOWN`:

```text
bounded trace first.
```

Do not modify source before the first broken transition is located.

---

## 7. DO NOT REPEAT

List work already completed that must not be rerun, for example:

```text
Last-Good reconstruction complete
canonical resolver identified
Native build already passed
browser root cause already located
reference Gate already completed
```

Purpose: prevent a re-continued worker from re-burning tokens on finished work.

---

## 8. NEXT_MINIMAL_ACTION

```text
NEXT_ACTION =
```

Exactly one minimal action. Opening several new directions at once is forbidden.

---

## 9. REFERENCE / POLICY

Every continuation handoff MUST also carry the long-term product direction:

```text
LONG_TERM_PRODUCT_DIRECTION = Character Life & Social Simulation
CANONICAL_DIRECTION_DOC      = docs/character-life-social-simulation-roadmap.md
```

Do not paste the roadmap. For scopes listed in `AGENTS.md`
(`CHARACTER_LIFE_SOCIAL_SIMULATION_DIRECTION`), report
`CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS / FAIL / N/A`.

For a Quest-related continuation, complete the Atlas lookup in section 9A and
then `QUEST_FLOW_FIRST_HARD_GATE` in section 9B before continuing or evaluating
the OpenKore policy below:

```text
RATHENA_REFERENCE_ATLAS_LOOKUP -> QUEST_FLOW_FIRST_HARD_GATE ->
OPENKORE_REFERENCE_ATLAS_LOOKUP -> OPENKORE_REFERENCE_GATE ->
PROJECT_LAST_GOOD_MAPPING -> CURRENT_RUNTIME_MAPPING ->
FIRST_BROKEN_TRANSITION -> implementation
```

Continue the policy already required by the original workline, for example:

```text
OPENKORE_REFERENCE_REQUIRED = YES
Follow OPENKORE_REFERENCE_POLICY and OPENKORE_REFERENCE_GATE_V1.1.
Reference Gate already completed at <evidence>.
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
```

If reference suitability has not yet been evaluated:

```text
Execute only the missing Gate subsection.
```

Do not continue source work while the hard gate is `FAIL`, `BLOCKED`, or
missing required reconstruction evidence. A continuation must preserve the
existing behavior mapping and record any new reference conflict or deviation
for Project Control approval.

Continuation must preserve the pinned reference version, commit, source, date and
project last-good config provenance. `PRE_IMPLEMENTATION_REUSE_GATE` exemptions
do not exempt behavior-affecting bug fix, maintenance, refactor or optimization
from this hard gate. Before the hard gate is complete, use only bounded read-only
diagnostics or isolated instrumentation that preserves gameplay semantics.

Do not rerun the entire Gate.

## 9A.1. RO_ECOSYSTEM_REFERENCE_SWEEP_CONTINUATION

For a substantial RO-domain continuation, preserve the existing research
checkpoint and reuse decision. Do not repeat a full ecosystem search. Read the
project and historical evidence already recorded, then fill only a stale,
version-mismatched or missing source seam:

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

Navigation continuations must include rAthena world/map/warp/NPC authority and
known routing patterns together with OpenKore MapRoute/CalcMapRoute/Route and
mature map/portal/NPC/weight/recovery data. An incomplete sweep keeps source
implementation blocked. This continuation gate supplements Quest Flow First,
OpenKore Atlas, Synthetic First and the existing Last-Good mapping.

---

## 9A. RATHENA_REFERENCE_ATLAS_CONTINUATION

If the existing workline touches server-authoritative RO gameplay or asks how
rAthena already behaves, preserve its Atlas lookup state:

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

Continue from `docs/rathena-reference/reference-index.yml` and the relevant
topic only. Do not reread the full Atlas. Current rAthena source, project
rules and authoritative config win stale or conflicting Atlas text. Only after
the three checks are `YES` may the workline declare a confirmed reference gap.

## 9B. QUEST_FLOW_FIRST_CONTINUATION

If the existing workline touches Quest, NPC, dialogue, quest state, Quest
Runtime, novice/onboarding, Eden, job change, event quest, quest navigation,
quest recovery or automatic questing, continue with the original Quest Flow
First state. Do not restart the full archaeology unless current evidence is
invalid or Project Control explicitly orders reconstruction.

```text
QUEST_FLOW_FIRST_TRIGGERED = YES
QUEST_REFERENCE_DOSSIER =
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

If `PLAYER_FLOW_UNDERSTOOD` is `UNKNOWN`, `NOT_PROVEN` or `PARTIAL`, continue
only read-only archaeology, source tracing, historical reconstruction,
current-runtime comparison or test-only diagnostics. Web control is not an
execution prerequisite: when `WEB_CONTROL_REQUIRED = NO` and the semantic,
authority and automation gates pass, SERVER_AGENT may continue approved
internal quest steps autonomously.

The gate order remains:

```text
RATHENA_REFERENCE_ATLAS_LOOKUP -> QUEST_FLOW_FIRST_HARD_GATE ->
OPENKORE_REFERENCE_ATLAS_LOOKUP -> OPENKORE_REFERENCE_GATE ->
PROJECT_LAST_GOOD_MAPPING -> CURRENT_RUNTIME_MAPPING ->
FIRST_BROKEN_TRANSITION -> implementation
```

After two downstream blockers, record an upstream assumption recheck before
any third gameplay-semantic fix:

```text
UPSTREAM_ASSUMPTION_RECHECKED = YES
DOWNSTREAM_BLOCKER_COUNT =
THIRD_SEMANTIC_FIX_ALLOWED = NO
```

---

## 9C. OPENKORE_REFERENCE_ATLAS_CONTINUATION

For an OpenKore-relevant continuation, preserve the focused Atlas lookup and
classification before resuming the OpenKore hard gate:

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

Do not reread the full Atlas. Continue from the index, relevant topic,
Project Last-Good and current phase. A confirmed reference gap requires Atlas,
authoritative rAthena, OpenKore mature behavior and Project Last-Good checks.

---

## 9C.1. MATURE_CAPABILITY_REUSE_FIRST_CONTINUATION

Resume the existing reuse gate before any source change. Do not restart broad
research when the prior workline already recorded valid source pointers.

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
REFERENCE_SEARCH_COMPLETED = YES / NO
MATURE_CAPABILITY_EXISTS = YES / NO / PARTIAL
REFERENCE_SOURCE =
CURRENT_PROJECT_CAPABILITY =
OPENKORE_EXISTING_CAPABILITY =
OPENKORE_REFERENCE =
OPENKORE_REUSE_SEAM =
CUSTOM_CODE_REQUIRED = YES / NO / UNKNOWN
WHY =
REUSE_CLASSIFICATION = DIRECT_REUSE / PORT / ADAPTER / PROJECT_POLICY_LAYER / INTEGRATION_ONLY / CUSTOM_IMPLEMENTATION_REQUIRED
CUSTOM_IMPLEMENTATION_ALLOWED = YES / NO
PROJECT_CONTROL_APPROVAL_REQUIRED = YES / NO
```

If the continuation changes capability scope, behavior, config semantics,
exposed mature-capability UI, exception/recovery or a mature-capability data
model, the parent gate cannot be inherited alone. Complete only the delta and
preserve unchanged parent evidence:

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

For Navigation, preserve:

```text
OPENKORE_NAVIGATION_REUSE_FIRST = YES
OPENKORE_ROUTE_PARITY_REQUIRED = YES
NAVIGATION_ROUTE_ENGINE_COUNT = 1
PER_MAP_NAVIGATION_HARDCODE = FORBIDDEN
```

If the prior gate classified `CUSTOM_IMPLEMENTATION_REQUIRED`, continue only
with the recorded reuse rationale and Project Control decision. This gate does
not supersede Quest Flow First, either Reference Atlas, Synthetic First, Single
Runtime Policy, nearest legal reproducible state, Browser final acceptance or
Git hygiene.

---

## 9D. SYNTHETIC_FIRST_DEBUGGING_CONTINUATION

For a runtime or control-flow continuation, resume from the existing evidence
and do not restart diagnosis from scratch:

```text
LAST_GOOD =
CURRENT =
SYNTHETIC_FIRST_TRIGGERED = YES
DIAGNOSTIC_SOURCE =
ACTION_TRACE =
TRACE_EVIDENCE =
SCENARIO =
SCENARIO_RESULT = PASS / FAIL / BLOCKED / N/A
FIRST_BROKEN_TRANSITION =
CURRENT_OWNER =
OWNER =
MINIMAL_FIX =
NEXT_MINIMAL_FIX =
SYNTHETIC_REGRESSION =
SYNTHETIC_LIVE_ACCEPTANCE =
BROWSER_FINAL_ACCEPTANCE =
```

Continue with `.agents/skills/synthetic-first-debugging/SKILL.md` and
`scripts/player-scenario-runner.mjs` when the scenario is supported. Preserve
Quest Flow First, both Reference Atlas gates, Single Runtime Policy, nearest
legal reproducible state and Browser final acceptance. Pure documentation,
design, CSS-only, asset-review, static-content and reference-research
continuations may use `SYNTHETIC_FIRST_TRIGGERED = N/A`.

---

## 9D.1. DEBUG_TOOLING_MANDATORY_CONTINUATION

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

## 9E. CONTINUOUS_REFERENCE_MINING_CONTINUATION

Continuation must consume existing Atlas knowledge before requesting new research:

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

If the topic is already indexed and its version, accepted contract and edge
cases remain valid, inherit the exact source pointers and do not repeat research.
If a semantic or high-risk gap remains, route `REFERENCE_MINING_GAP = YES` to F.
Pure local UI, CSS, static content and documentation may use `N/A`.

---

## 10. LIVE TEST INVALIDATION RULE

If acceptance is disturbed by any of the following:

```text
map restart
Dashboard restart
external deploy
resident char lost
unrelated worker modified runtime
```

then:

```text
TEST = INVALIDATED
```

Do not judge the source FAIL. Re-obtain a stable window and retest.

---

## 11. STOP REPORT RULE

Report an unresolved continuation blocker only when `PC_STOP_*`, an immediate
Production safety halt or an unresolved canonical contradiction applies. Keep
routine same-scope blockers in the original execution chain. Use DECISION_REQUEST,
retain the owner, and explicitly identify stopped and independently permitted steps.
The stop report contains:

```text
CURRENT_PHASE =
LAST_CONFIRMED_GOOD =
EXPECTED =
ACTUAL =
FIRST_BROKEN_TRANSITION =
BLOCKER_LAYER =
SOURCE_CHANGE_REQUIRED =
REPORT_TYPE = DECISION_REQUEST
CONTINUE_WORK_AFTER_REPORT = true / false
blocking_steps / continue_allowed_steps =
```

Do not rewrite the whole project history.

---

## 12. FINAL REPORT

依 [Baton contract](baton-governance-protocol-v1.md) 先保存 evidence，並增加：

```text
REPORT_TYPE = FINAL_RETURN / DECISION_REQUEST
CONTINUE_WORK_AFTER_REPORT = true / false
TASK_ID / baton_epoch =
RETURN_ID / return_body_hash =
EVIDENCE_MANIFEST_REF =
PROJECT_CONTROL_ACK_RECEIVED = YES / NO / NOT_ACTIVATED
```

FINAL_RETURN 在 durable PC ACK 前維持 RETURN_PENDING；契約啟用前的 runtime 欄位填
NOT_ACTIVATED。下方 CLOSED 僅用於已確認 durable terminal disposition。
必要 Baton 欄位可超過下方舊版篇幅上限，保留精簡 factual report。

```text
12-16 lines maximum
```

Report only:

```text
CURRENT_PHASE
LAST_CONFIRMED_GOOD
FIRST_BROKEN_TRANSITION
SOURCE_CHANGE_REQUIRED
FILES_CHANGED
TESTS
LIVE_PASS
BROWSER_UI_PASS
NEXT_ACTION / CLOSED
BOUNDED_BLOCKERS_FOUND
BOUNDED_BLOCKERS_RESOLVED_IN_PLACE
PROJECT_CONTROL_STOP_TRIGGERED
PROJECT_CONTROL_STOP_REASON
USER_MANUAL_ACTION_REQUIRED
```

For a runtime or control-flow continuation, also report:

```text
SYNTHETIC_FIRST_TRIGGERED
DIAGNOSTIC_SOURCE
TRACE_EVIDENCE
SCENARIO_RESULT
FIRST_BROKEN_TRANSITION
CURRENT_OWNER
NEXT_MINIMAL_FIX
SYNTHETIC_REGRESSION
SYNTHETIC_LIVE_ACCEPTANCE
BROWSER_FINAL_ACCEPTANCE
RATHENA_REFERENCE_TRIGGERED
OPENKORE_REFERENCE_TRIGGERED
MATURE_CAPABILITY_REUSE_FIRST
REFERENCE_SEARCH_COMPLETED
MATURE_CAPABILITY_EXISTS
OPENKORE_EXISTING_CAPABILITY
OPENKORE_REFERENCE
OPENKORE_REUSE_SEAM
CUSTOM_CODE_REQUIRED
REUSE_CLASSIFICATION
CUSTOM_IMPLEMENTATION_ALLOWED
PROJECT_CONTROL_APPROVAL_REQUIRED
REFERENCE_MINING_GAP
REFERENCE_TOPIC
REFERENCE_CLASSIFICATION
MINING_DONE
```

For every capability-changing continuation, also report:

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

PASS requires no `UNKNOWN` applicable value, `MATURE_CAPABILITY_LOSS = NONE`
and `RESULT_EQUIVALENT_OR_BETTER = PASS`.

For an OpenKore-relevant workline, also report:

```text
OPENKORE_REFERENCE_GATE
OPENKORE_REFERENCE_INHERITED
OPENKORE_REFERENCE_ATLAS_TRIGGERED
OPENKORE_ATLAS_TOPIC
OPENKORE_ATLAS_FILES
OPENKORE_ATLAS_SEARCHED
PROJECT_LAST_GOOD_CHECKED
OPENKORE_MATURE_BEHAVIOR_CHECKED
RATHENA_AUTHORITY_CHECKED
CURRENT_PA_CHECKED
REFERENCE_IS_FLOOR_NOT_CEILING
OPENKORE_REFERENCE_ATLAS != PRODUCT_SPEC
OPENKORE_REFERENCE_ATLAS != RUNTIME_AUTHORITY
FINAL_DESIGN_CENTER
REFERENCE_DOSSIER
OPENKORE_REFERENCE_VERSION
OPENKORE_REFERENCE_COMMIT
OPENKORE_REFERENCE_SOURCE
OPENKORE_REFERENCE_DATE
OPENKORE_REFERENCE_FILES
OPENKORE_REFERENCE_SYMBOLS
PROJECT_LAST_GOOD_OPENKORE_CONFIG
PROJECT_LAST_GOOD_OPENKORE_CONFIG_SOURCE
PROJECT_LAST_GOOD_OPENKORE_CONFIG_VERSION
PROJECT_LAST_GOOD_OPENKORE_CONFIG_PROVENANCE
OPENKORE_LAST_GOOD_BEHAVIOR
CURRENT_BEHAVIOR
BEHAVIOR_MAPPING = REPRODUCE / ADAPT / IMPROVE / REJECT_LEGACY / NOT_APPLICABLE
SERVER_AUTHORITY_INVARIANTS_PRESERVED
REFERENCE_CONFLICT_RESOLVED
OPENKORE_DEVIATION
GHOST_ISLAND_OPTIMIZATION_REVIEWED
OPTIMIZATION_APPLIED
OPTIMIZATION_REASON
OPTIMIZATION_DIMENSIONS
EQUIVALENCE_EVIDENCE
BETTER_DIMENSIONS
REGRESSED_DIMENSIONS
UNPROVEN_DIMENSIONS
RESULT_EQUIVALENT_OR_BETTER
OPENKORE_CORE_ALIGNMENT_VETO
PLAYER_FLOW_EQUIVALENCE
```

---

## 13. VERSIONING

```text
TEMPLATE = WORKLINE_CONTINUATION_TEMPLATE_V1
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
