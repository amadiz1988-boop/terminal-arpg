# G8L-165 決策權與玩家體驗完成定義條款異動

來源：2026-10-12 使用者指定 G8L-165 的三條規則。現行規則為 [AGENTS.md「決策權與完成定義」](../../../AGENTS.md#決策權與完成定義)，本檔依 R3 保存被取代原文，供歷史查核。

## 異動對照

| 既有段落 | 本次調整 |
| --- | --- |
| AI 分工與派工規則 | 遊戲內容與功能方向先詢問使用者；技術決策及純修 bug 的正式部署由 Grok Bot（中控）決定。 |
| 中控成果導向持續授權 | 區分遊戲內容與 UI 功能方向變更，以及既定功能內的技術安排與玩家體驗品質修正。 |
| 9. UI Policy | 保留樣式與 cosmetic redesign 限制，補明 AI 團隊自測自修玩家體驗品質。 |
| 12. Completion Definition | 每個功能／修正納入玩家體驗量測與退化修正；玩家 Web 的 PR 及正式驗收須有 Browser 與量測證據。 |

AGENTS.md 的 Web promotion payload 與 Native candidate 來源段落僅合併換行，完整保留文字，以維持 400 行上限。Source、lease、drift、回復、health、單一 runtime 與素材來源要求繼續適用。

## 被取代原文

### AI 分工與派工規則中的決策句

> 只有正式部署，以及與既有遊戲功能衝突的決策需要使用者決定；合併 PR 由 Grok Bot（中控）判斷執行；禁止 force push。

### 中控成果導向持續授權中的決策句

> 新增或偏離既定玩法、數值、費用、獎池、UI及資料保存結果，集中請人類決策。

### 9. UI Policy

> UI styling 預設 frozen。除非使用者明確要求，不得進行 cosmetic redesign。功能恢復優先。

### 12. Completion Definition 中的完成條件

> 功能真正 `DONE` 必須符合適用項目：

> For user-facing Web features:
> DONE requires BROWSER_UI_PASS when the acceptance criteria depend on visible UI behavior.
