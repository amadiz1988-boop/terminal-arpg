# Live service scenario run on Production（2026-09-29）

TEST_PLAYER（account 2000163、char 150105，`docs/project-control/canonical-test-fixtures.json`）在 Production 8788
（Web `0e80fafc`）執行服務場景。runner 來自分支 `codex/debug-tooling-mandatory-v1`，本機執行，未部署。

## 結果

| 場景 | 結果 | 指令 / trace | 說明 |
| --- | --- | --- | --- |
| merchant-buy（501 × 1） | PASS | `29c482e4-7798-4f6b-9b7e-3dc7d24f1c4a` | 六層皆 PASS；receipt 與 /api/merchant 回讀一致，revision 860 → 863 |
| storage-deposit（501 × 1） | FAIL | `4697621d-f76e-4878-87ab-226b9d7d77a8` | Native REJECTED `STORAGE_SCRIPT_NOT_READY`；物品仍在背包（index 19） |
| storage-deposit 重試 | BLOCKED | 未送出 | 預檢 `KAFRA_SERVICE_UNAVAILABLE`：service 存在、角色 IDLE，但 storage snapshot 標為不可用 |
| storage-withdraw、merchant-sell | NOT RUN | 未送出 | 依序停止；之後登入被限流（HTTP 429） |
| refine-item | BLOCKED（dry-run） | 未送出 | `REFINE_SAFE_OPTION_UNAVAILABLE`：Native 風險投影沒有不會損壞的選項 |

## 判定

```text
FIRST_BROKEN_TRANSITION = Native Receive -> Native Result（storage-deposit）
ROOT_CAUSE = UNKNOWN。open_kafra_storage 選擇 Use Storage 後，#G8L_HubStorage 腳本未停在 STOP 狀態（persistent_agent.cpp open_kafra_storage）
OWNER = D（Native Kafra dialog driving at g8l_hub）
EFFECT = 失敗後 storage snapshot 保持 available = false，後續存取在預檢即被擋下
PRODUCTION_TOUCHED = YES（TEST_PLAYER 買入 1 個 501，其餘指令 REJECTED 或未送出）
LIVE_ACCEPTANCE = merchant-buy PASS；storage FAIL；其餘 NOT RUN
READY / DONE = NO
```

## DEBUG_TOOLING 欄位

```text
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = player-scenario-runner, command-contract-parity
DEBUG_TOOL_COMMAND = node scripts/player-scenario-runner.mjs --scenario storage-deposit --char 150105 --item-id 501 --execute --json
DEBUG_TOOL_RESULT = FAIL
DEBUG_TOOL_EVIDENCE = command 4697621d-f76e-4878-87ab-226b9d7d77a8；trace scenario-storage-deposit-a5d8d1d0-d82b-46cc-8f3c-0d066b6911d5；Native reasonCode STORAGE_SCRIPT_NOT_READY
DEBUG_TOOL_CHECK = PASS sha256:ca7de5b191992ccd
```
