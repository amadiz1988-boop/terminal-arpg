# Routing、搜尋與 Context 預算

本檔以 R00 `80457695` 的 STRUCT_W3 分拆為來源，屬 AGENTS.md policy 的一部分。G8L-156 保留 main 現行權威及必要條款，具體移出、改寫與退休項目見 [B01 異動清單](decision-log/2026-10-12-g8l-156-b01-rule-changes.md)；歷史拆分見 [STRUCT_W3 對照表](decision-log/2026-10-10-struct-w3-governance-slimming-map.md)。

## Project Control Dispatch Standard（AGENTS.md 編號章節）

### 4. Search Policy

優先：

```text
exact files
git grep
git ls-files
指定目錄 bounded search
```

禁止預設使用：

```text
Get-ChildItem -Recurse
dir /s
C:\ recursive search
Project root recursive scan
.tmp-* archaeology
node_modules scan
backup scan
```

如果 `ALLOWED_PATHS` 找不到需要的 symbol：

```text
STOP
→ 回報 SEARCH_SCOPE_INSUFFICIENT
```

不得自行擴大搜尋範圍。

## Routing First 鐵律

### Routing Bootstrap — Canonical Path Derivation

每個新對話開始前，必須依序 **derive** 下列三個路徑，不得猜測或相對定位：

```
Step 1 — Resolve PROJECT_CONTAINER_ROOT
  The directory that contains the terminal-arpg folder.
  Example: C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf

Step 2 — Derive SHARED_GOVERNANCE_ROOT
  SHARED_GOVERNANCE_ROOT = <PROJECT_CONTAINER_ROOT>\terminal-arpg

Step 3 — Derive WORKSPACE_INDEX_PATH
  WORKSPACE_INDEX_PATH = <SHARED_GOVERNANCE_ROOT>\WORKSPACE_INDEX.md
```

**Missing-path STOP rule**: If `WORKSPACE_INDEX_PATH` does not exist at the derived exact path:

```
STOP → report SHARED_GOVERNANCE_ROOT_INVALID
```

Do **not** search `C:\`, do **not** search sibling worktrees, do **not** guess an alternate location.

任何 Agent 工作開始前：

1. 執行上述 Bootstrap 取得 `WORKSPACE_INDEX_PATH`，以 exact path 讀取
2. 找到自己的 WORKLINE
3. `cd` 到 `ACTIVE_WORKTREE`
4. 驗證：branch（`git branch --show-current`）與 HEAD（`git rev-parse HEAD`）
5. 確認符合索引後才可開始 grep／glob／read／edit

若 branch 或 HEAD 與索引不一致：

回報 `ROUTING_STALE` 並 **STOP**。

**禁止**：因 routing 不一致就自行從 `C:\` 或 Project Root 全域搜尋所有 worktree。

**搜尋範圍規則**：進入 ACTIVE_WORKTREE 後，所有 grep／glob／git／read／edit／build／test 預設只能在該 worktree。跨 worktree 操作只在 Source of Truth 明確引用或 Project Control 明確要求時，且必須使用 exact path。

**Kilo 日常 workspace**：不應以 `C:\` 或整個 project root 開啟。應直接開 ACTIVE_WORKTREE（例如 Workline B → `.tmp-p2d-pa-equipment-action-v1`（Persistent Agent canonical），Workline C → `terminal-arpg-phase4a-canonical`）。

### Routing Extension — Shared Governance Exact-Path Access

**SHARED_GOVERNANCE_ROOT**: `terminal-arpg`
**SHARED_GOVERNANCE_ACCESS**: `READ_ONLY_EXACT_PATH`

A runtime or source worktree does **not** need local copies of governance documents. Agents are explicitly allowed to read the following canonical paths directly:

- `terminal-arpg/AGENTS.md`
- `terminal-arpg/WORKSPACE_INDEX.md`
- `terminal-arpg/docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md`
- `terminal-arpg/docs/testing-fixture-policy.md`
- `terminal-arpg/docs/openkore-exit-source-of-truth.md`

Rules:
- This exact-path read is **allowed** and is **not** cross-worktree source discovery.
- Must **not** trigger project-root or global search.
- Must **not** cause governance files to be copied into runtime worktrees.
- If a governance file is missing locally: read the canonical shared path. Do **not** search for alternate copies.

### Routing Extension — Shared Support / Harness Roots

**SHARED_SUPPORT_ROOTS** are explicit support resources, not source-of-truth worktrees.

**SHARED_GATE1A_HARNESS_ROOT**: `.tmp-pa-iso-runtime`

Purpose: isolated server startup, isolated DB/schema, fixture setup, formal command transport, runtime observation, cleanup.

Rules:
- Access only when the task explicitly requires the harness.
- Do **not** treat as an alternate source worktree.
- Do **not** search sibling source worktrees from it.
- Do **not** copy the harness into each active worktree.
- Runtime/source modifications still belong only to `ACTIVE_WORKTREE`.

### Routing Extension — Logical Workline Semantics

A / B / C / D / E are **logical worklines**. They are **not** persistent Kilo windows or sessions.

Expected workflow per atomic task:

```
new atomic task
→ declare WORKLINE
→ read WORKSPACE_INDEX
→ route to ACTIVE_WORKTREE
→ work
→ handoff / close conversation
```

### Kilo New-Conversation Absolute Path Rule

For every task intended to start in a **new Kilo conversation**, the handoff prompt MUST include exact absolute paths for:

1. `CANONICAL_PROJECT_ROOT`
2. `SHARED_GOVERNANCE_ROOT`
3. `AGENTS.md` (absolute path)
4. `WORKSPACE_INDEX.md` (absolute path)
5. the task's `ACTIVE_WORKTREE`
6. any authorized shared harness/support root required by the task

**Placeholders MUST NOT be used** in a new-conversation execution prompt when the actual path is already known:

```
<PROJECT_CONTAINER_ROOT>      ← FORBIDDEN in execution prompt
<SHARED_GOVERNANCE_ROOT>      ← FORBIDDEN in execution prompt
<ACTIVE_WORKTREE>             ← FORBIDDEN in execution prompt
```

A new Kilo conversation **MUST NOT** rediscover these locations by:

- searching `C:\`
- recursively searching `C:\Users`
- globbing for `terminal-arpg`
- guessing the repository root

**If an exact path supplied by Project Control does not exist:**

```
STOP → report EXACT_ROUTING_PATH_INVALID
```

Do **not** fall back to global path discovery.

**Required header format for new-conversation prompts:**

```text
CANONICAL_PROJECT_ROOT:
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf

SHARED_GOVERNANCE_ROOT:
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\terminal-arpg

READ EXACTLY:
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\terminal-arpg\AGENTS.md
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\terminal-arpg\WORKSPACE_INDEX.md

ACTIVE_WORKTREE:
<absolute task worktree path>

AUTHORIZED_SUPPORT_ROOTS:
<absolute paths if any>
```

The concrete paths may vary by task, but the header itself is mandatory for all new Kilo conversations.

### Persistent Agent 單一來源權威

Persistent Agent 只有一條 authoritative source lineage。此宣告取代其他 PA worktree、branch、patch artifact 與 runtime copy。

```
PERSISTENT_AGENT_CANONICAL_SOURCE:
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\.tmp-p2d-pa-equipment-action-v1
PERSISTENT_AGENT_CANONICAL_BRANCH: canonical/persistent-agent-p2f-v1
PERSISTENT_AGENT_CANONICAL_HEAD:   fd12d2a10ac0109a5f802be2c24107afd11f7419
PERSISTENT_AGENT_LINEAGE:          3ffdad1 -> 5ed8f0d -> 866f423 -> ea5b995 -> c41cc4c -> a3cea54 -> 1fd30bd -> ba0e443 -> 704a4ac (P2B) -> b13a8e2 (P2C NAV4) -> ab44223 (P2D) -> fd12d2a (P2F)
PERSISTENT_AGENT_SUPERSEDED_HEAD: ba0e4433b310e6932464700d93bd37175d71077b (superseded; MUST NOT be used as runtime truth)
PERSISTENT_AGENT_MILESTONE_REF:    milestone/gate3-multimap-relocation-pass-20260917 -> ba0e4433b310e6932464700d93bd37175d71077b
P2F_READ_MODEL_COMMIT:             fd12d2a10ac0109a5f802be2c24107afd11f7419
P2F_READ_MODEL_BRANCH:             feature/p2d-pa-equipment-action-v1
WEB_P2F_READ_MODEL_BRANCH:         feature/p2f-headless-web-read-model
WEB_P2F_READ_MODEL_HEAD:           b6e5a6aafed39ac01eb411f1411e48c2d56a2400
```

- P2F canonical advance 由 P2D worktree 升格：`.tmp-p2d-pa-equipment-action-v1` 同時承載 P2B（supply）、P2C NAV4 integration 與 P2D equip/unequip，並在其上加入 P2F authoritative read model。
- `ba0e443` 為 P2B 之前的中間里程碑，已被 `ab44223` 取代；不得再作為 canonical runtime truth。
- Persistent Agent source 變更一律從上列 canonical worktree 開始。
- 舊 canonical worktree `.tmp-gate1a-player-flow-v1`（branch `canonical/persistent-agent-no-client-v1` @ `a3cea54`，工作樹 dirty）自 canonical advance 完成起降級為 `LEGACY_DIRTY_REFERENCE` / `SOURCE_AUTHORITY=NO`，唯讀保留；不得對它執行 reset／stash／clean／checkout／branch-switch／commit／delete。
- `.tmp-server-agent-no-client-controller-v1`、`.tmp-pa-lifecycle-consolidation-v1` 為唯讀歷史 reference，不得刪除。
- `.tmp-pa-iso-runtime` 為 shared test/runtime support，不是 source authority、不是 command-contract authority。
- 舊 `persistent-agent.patch` 為 stale derived artifact，不得視為來源權威。
- 在其他 PA worktree 嘗試 PA source edit：STOP → 回報 `NON_CANONICAL_PA_WORKTREE`。

詳細分類見 `terminal-arpg/WORKSPACE_INDEX.md` 與 `docs/openkore-exit-source-of-truth.md`。

### Web／SERVER_AGENT W1–W4 Closure Source

W1–W4 Web 整合已凍結為一條乾淨 source lineage。Web source 修改自此 lineage 開始，不得再把 `terminal-arpg` dirty web tree 當作實作來源。

```
WEB_SERVER_AGENT_W1_W4_CLOSURE_WORKTREE:
C:\Users\Administrator\.codex\.chatgpt-projects\g-p-6a9bcb57afdc8191966436643af8acdf\.tmp-web-server-agent-w4-closure
CLOSURE_BRANCH: closure/web-server-agent-w4-v1
CLOSURE_HEAD:   728b0eac9792b50ea5861dd95247ee23fe65bf90
CLEAN_BASE:     e179a996e0dcddd217e87d1e4b94c62576fc8ab3
MILESTONE_REF:  milestone/web-w1-w4-server-agent-integration-pass-20260917
WEB_W1_W4_PROVENANCE: CLOSED
NEXT:           AUTOMATED_PRODUCTION_CANARY
```

- W1／W2／W3／W4 已 PASS（W1_CONTROL_CANARY、W2_AUTONOMOUS_STATE、W3_SUPPLY_STATE、W4_MULTI_MAP_WEB_FUNCTIONAL、W4_DIRECT_DUNGEON_FLOOR）。
- `OPENKORE_REMOVED = NO`、`PRODUCTION_READY = NO`；不得因本 closure 宣稱 OpenKore Exit 完成。
- `terminal-arpg` dirty web tree 維持 `READ_ONLY` 參照；其 web source 未被 closure 修改。
- 詳細 provenance、限制與 accepted runtime hash 見 `docs/openkore-exit-source-of-truth.md` 的 W1–W4 SERVER_AGENT Web Integration Closure 節。

## Execution Budget / No-Progress Circuit Breaker

- equivalent discovery attempts <= 3 -> 3rd attempt with no new evidence: `DISCOVERY_STALLED`, STOP
- no new evidence for 5 min on same blocker -> STOP
- single blocker investigation <= 15 min -> then checkpoint/stop, report one of: `ROOT_CAUSE_CONFIRMED` / `NEEDS_MODEL_ESCALATION` / `NEEDS_PROJECT_CONTROL_DECISION` / `INSUFFICIENT_EVIDENCE`
- discovery tool calls (grep/glob/find/read-for-location/git-archaeology) <= 10 per blocker -> checkpoint: `NEW_EVIDENCE_FOUND YES/NO`
- repeated-search loop self-detection: 3 consecutive equivalent intent -> `SEARCH_LOOP_DETECTED`, STOP
- silent/opaque work >= 5 min without observable progress -> STOP; all shell commands must have bounded timeout
- stuck -> halt unsafe or repeated attempts, preserve evidence and seek new bounded evidence in place; return to Project Control only on `PC_STOP_*`, without scope expansion or invalid acceptance shortcuts

Complete definitions: [RO Automation Product Constitution](../RO_AUTOMATION_PRODUCT_CONSTITUTION.md#execution-budget--no-progress-circuit-breaker)

## Context Budget / Routing Report 鐵律

### 任務開始前強制 Routing 驗證

所有 repo 任務開始前，Agent 必須完成：

1. 讀 `terminal-arpg/WORKSPACE_INDEX.md`
2. 解析 WORKLINE → 確認 `ACTIVE_WORKTREE`
3. `cd` 到 `ACTIVE_WORKTREE`
4. 驗證 `git branch --show-current` 與 `git rev-parse HEAD`

回報以下格式後才可開始工作：

```text
WORKSPACE_ROOT:   <absolute path>
BRANCH:           <branch name>
HEAD:             <commit SHA>
ROUTING_MATCH:    YES / NO
```

若 `ROUTING_MATCH=NO`：立即 `STOP → ROUTING_STALE`。禁止自行全域搜尋替代 worktree。

---

### 固定任務開頭格式

每份核心工作指令建議包含：

```text
WORKLINE:
WORKSPACE:
EXPECTED_BRANCH:
EXPECTED_HEAD_OR_PARENT:
SOURCE_OF_TRUTH:
TASK_TYPE:
```

---

### 搜尋範圍鐵律

進入 `ACTIVE_WORKTREE` 後，所有 grep／glob／read／git／edit／build／test 預設只能在該 worktree 內執行。

**嚴格禁止（除非任務明確授權 cross-worktree provenance lookup）：**

- 從 `C:\` 全域搜尋
- 從 project root 無界 `grep`
- 掃描 sibling `.tmp-*` worktrees
- `Get-ChildItem -Recurse` 全專案
- `glob **/*` 全專案
- 大量無限制 `Get-Content`

一個任務預設最多：

```text
1 個 ACTIVE_WORKTREE
+ 少量明確 Source of Truth 文件
```

---

### 跨 Worktree 搜尋例外規則

如需跨 worktree 搜尋，必須先聲明：

```text
WHY_CROSS_WORKTREE_SEARCH_REQUIRED: <原因>
```

未聲明不得執行。

---

### Bounded Tool 推薦模式

```text
read exact file/range
grep exact pattern
Select-Object -First N
git diff --stat
git diff --name-only
git status --porcelain --untracked-files=no
```

所有可能卡住的 shell 命令必須設定 bounded timeout。禁止無限等待。

---

### 異常門檻

以下任一條件成立，Agent 必須解釋原因、不得默默擴張；若非任務必要，立即 `STOP / 收斂搜尋範圍`：

- `TOP_LEVEL_SEARCH_PATH_COUNT > 3`
- `CROSS_WORKTREE_SEARCH_PERFORMED = YES`
- `PROJECT_ROOT_SEARCH_PERFORMED = YES`
- `UNBOUNDED_RECURSIVE_SEARCH_PERFORMED = YES`

---

### Conversation Budget（對話預算）

一個 Kilo 對話只處理一個 atomic goal。

下列情況先保存 checkpoint 與 durable evidence；同 owner、同 scope 的工作依
CONTINUE_IN_PLACE_FIRST 接續。需要更換執行者時，使用 Baton Governance Protocol V1
的 OFFER → RECEIVER_ACK → durable PC COMMIT，接收者讀回新 epoch 才能執行：

- milestone 完成
- blocker 已定位
- commit 完成
- context 明顯膨脹
- provider 出現 context／channel／400 類問題

同一對話禁止長期混入：Git archaeology、UI、PA、NPC、Dashboard、deployment、不同 workline。

---

### 固定任務結尾 CONTEXT_REPORT 模板

所有 repo 任務最後必須回報：

```text
【CONTEXT_REPORT】

WORKLINE:
WORKSPACE_ROOT:
BRANCH:
HEAD:
WORKSPACE_ROUTING_MATCH:          YES / NO

INDEXED_SEARCHED_PATHS:
- <exact path 1>
- <exact path 2>
TOP_LEVEL_SEARCH_PATH_COUNT:      <number>

CROSS_WORKTREE_SEARCH_PERFORMED:  YES / NO
PROJECT_ROOT_SEARCH_PERFORMED:    YES / NO
C_DRIVE_SEARCH_PERFORMED:         YES / NO
UNBOUNDED_RECURSIVE_SEARCH_PERFORMED: YES / NO

LARGE_OUTPUT_COMMAND_USED:        YES / NO
If YES:
  COMMAND:
  WHY_REQUIRED:

SOURCE_OF_TRUTH_FILES_READ:
- <file 1>

CONTEXT_BUDGET_VIOLATION:         YES / NO
If YES:
  WHY:
  MITIGATION:
```
