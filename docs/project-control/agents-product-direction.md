# 產品方向與玩家 Web 體驗

本檔以 R00 `80457695` 的 STRUCT_W3 分拆為來源，屬 AGENTS.md policy 的一部分。G8L-156 保留 main 現行權威及必要條款，具體移出、改寫與退休項目見 [B01 異動清單](decision-log/2026-10-12-g8l-156-b01-rule-changes.md)；歷史拆分見 [STRUCT_W3 對照表](decision-log/2026-10-10-struct-w3-governance-slimming-map.md)。

## Project Control Dispatch Standard（AGENTS.md 編號章節）

### 13. Current Product Decision Examples

以下作為「產品決策應寫入 Migration Bundle」的例子：

- 玩家掛機只選地圖，不選怪物
- 只有存在合法 monster spawn 的地圖可掛機
- 城鎮可顯示，但不可作掛機地圖
- `AUTO_FARM` 自己 SCAN / TARGET / RETARGET
- Admin control 不建立 Player Web session
- OpenKore 不恢復

這些是目前決策的例子。未來產品決策若改變，必須更新 `CURRENT SOURCE OF TRUTH`，不能靠舊聊天猜測。

## Short-Term Product North Star

SHORT-TERM PRODUCT NORTH STAR:
Persistent Life V1 — offline SERVER_AGENT-controlled characters continue
participating in the world and accumulate factual Event Ledger memories;
LLM is narrator-only. Canonical definition:
docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md

Roadmap / future work index（規劃狀態與 `IMPLEMENTATION_AUTHORIZED` 的唯一依據）：
docs/PROJECT_ROADMAP.md；詳細未來系統：docs/roadmap/。
`PLANNED` 不代表已授權實作。

## Character Life & Social Simulation Direction 鐵律

`CHARACTER_LIFE_SOCIAL_SIMULATION_DIRECTION`：`docs/character-life-social-simulation-roadmap.md`
is the canonical long-term product direction for persistent character autonomy
and living-world / social simulation。此方向不是廢棄概念，而是專案的
LONG-TERM PRODUCT NORTH STAR。

Core architecture：

```text
Life Director
→ Social Director
→ Persistent Agent
→ rAthena
```

- Persistent Agent remains the execution authority；Life Director／Social Director 只提出 high-level intent。
- `AUTO_FARM`／Supply／Navigation／Recovery／Quest 是可重用的底層 capability，位於 autonomy layer 之下；它們不是完整的 autonomy product。
- Autonomous mode、`FREE_AGENT`／`WORLD_OWNED`、psyche／mood、memory、diary、Daily Reflection、relationship graph 與 player interaction runtime 均尚未 production；不得因 `AUTO_FARM` 存在就宣稱角色自主完成。
- 所有影響 PA capabilities、control authority、Event Ledger、character state、memory、social interaction 或 autonomous execution 的架構，MUST 保持與此方向相容，除非 Project Control 明確 supersede。

`NORTH_STAR != IMMEDIATE_IMPLEMENTATION_MANDATE`：

- North Star 約束架構，不授權施工；current restoration work 仍為優先。
- Workers MUST NOT opportunistically 開始 Life Director、Social Director、LLM runtime 或 Daily Reflection 實作，也不得藉此擴張當前 workline scope。
- AC1／AC2／AC3 prototypes 維持 `HISTORICAL_REFERENCE`，不得直接 copy 進 production；autonomy implementation 的啟動時機由 Project Control 決定。

Project Control handoff：每次 `CURRENT SOURCE OF TRUTH`／cutover handoff MUST 包含：

```text
LONG_TERM_PRODUCT_DIRECTION = Character Life & Social Simulation
CANONICAL_DIRECTION_DOC      = docs/character-life-social-simulation-roadmap.md
FOUNDATION_STATUS            =
AUTONOMOUS_RUNTIME_STATUS    =
```

禁止每次貼整份 roadmap。

Architecture compatibility gate：下列範圍的派工與驗收 MUST 增加：

```text
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS / FAIL / N/A
```

Question：Does this implementation remain reusable by Life Director／Social Director／Autonomous Character without requiring a second runtime engine？

Scope：Persistent Agent、Combat、Navigation、Supply、Recovery、Quest、Event Ledger、Live State、Control Authority、Memory、Social、Character autonomy。

若 `FAIL`：`STOP` → `PROJECT_CONTROL_DECISION_REQUIRED = YES`。

Current implementation map（不建立新文件）：

```text
FOUNDATION（IMPLEMENTED / PARTIAL）
  Persistent Agent · Event Ledger（persistent_life_session / persistent_life_event）
  AUTO_FARM · Navigation · Supply · Recovery · Quest Runtime · Live projections

NOT YET PRODUCTION
  Life Director · Social Director · AUTONOMOUS mode · FREE_AGENT / WORLD_OWNED
  Psyche / Mood · Memory · Daily Reflection · Relationship Graph · Player interaction runtime
```

Canonical direction doc 內容為歷史原文（`e29b4c5`），不得改寫或現代化；產品設計變更另由 Project Control 決策。

## PLAYER WEB RESPONSE EXPERIENCE POLICY 鐵律

Policy name：`PLAYER_WEB_RESPONSE_EXPERIENCE_POLICY`

Version：`PLAYER_WEB_RESPONSE_EXPERIENCE_POLICY_V1.2`

All Player Web development and performance work MUST follow:

```text
PLAYER_WEB_RESPONSE_EXPERIENCE_POLICY
defined at:
docs/project-control/player-web-response-experience-policy.md
```

尤其涉及下列項目時必須遵守：

```text
polling
SSE
WebSocket
API refresh
route loading
lazy loading
minimap
combat log
inventory
farm stats
quest
RUM
dashboard projection
```

This policy is operational / design reference.
`AGENTS.md` remains policy authority.
The full policy is NOT copied into `AGENTS.md`.

Short form:

```text
PLAYER_VALUE_FIRST_DATA_PRINCIPLE:

Before fetching or delivering Web data, ask:

Need?
How fast?
Changed?
Visible?

If the player does not currently need or see it,
or the authoritative revision has not changed,
do not maintain unnecessary high-frequency delivery.

PA Runtime remains independent of Web presence.
```

```text
PLAYER_WEB_RESPONSE_EXPERIENCE_POLICY:
Load only what the current route needs.
Subscribe only to currently relevant domains.
Prioritize visible data.
Throttle or stop hidden/inactive delivery.
Stop high-frequency Web delivery when no Browser session exists.
Keep PA runtime independent.
Initial authoritative snapshot first.
Then use revision/delta/event cursor.
No unchanged full-payload refresh.
No Everything Snapshot.
Measure real player latency before optimizing.
```

V1.2 authoritative delivery direction, concise reference only:

```text
PA_AUTHORITATIVE_WEB_DELIVERY_DIRECTION:

For Player Web data flows:

PA/rAthena authority
→ domain projection
→ interest-driven delivery
→ revision/delta
→ Browser.

Produce once.
Read once where practical.
Deliver only on current interest.
Send only changed data.
Keep hot paths small.
Do not let Web presence control PA runtime.
```

此 policy 必須相容 `PC-DISPATCH-STANDARD`、`WORKLINE_DISPATCH_TEMPLATE_V1.2`、
`WORKLINE_CONTINUATION_TEMPLATE_V1.2`、`OPENKORE_REFERENCE_POLICY`、
`OPENKORE_REFERENCE_GATE_V1.1`、`Single Runtime Policy` 與 Browser Acceptance
Policy，且不得重定義 PA Runtime Authority。
