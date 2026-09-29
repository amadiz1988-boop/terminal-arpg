# Service command contract parity finding（2026-09-29）

本文件記錄 `DEBUG_TOOLING_MANDATORY_V1` 新工具第一次執行的結果。範圍為本機 source，未部署、未執行 live mutation。

## 命令

```text
node scripts/diagnose-command-contract-parity.mjs
node scripts/player-scenario-runner.mjs --scenario storage-deposit --json
node scripts/player-scenario-runner.mjs --scenario refine-item --json
```

比對來源：`ops/ro-stack/dashboard.mjs` 的 `queueOwnershipCommand` 與 Native
`C:\Users\Administrator\source\ghost-island-rathena\conf\persistent_agent_commands.json`
（Native HEAD `414fbed`）。

## 結果

| Native action | 結果 | 說明 |
| --- | --- | --- |
| service_shop_buy | PASS | 欄位一致 |
| service_shop_sell | PASS | 欄位一致 |
| service_save_point | PASS | 欄位一致 |
| service_transport | PASS | 欄位一致 |
| service_storage_deposit | FAIL | Dashboard 只送 npcName、targetMap、itemId、quantity；缺 accountId、charId、storId、storageMenuIndex、inventoryIndex、inventoryGeneration、storageGeneration、itemIdentity |
| service_storage_withdraw | FAIL | 同上，缺 storageIndex 取代 inventoryIndex |
| service_refine_item | NOT_EXPOSED | Dashboard ownershipActions 未包含；明確檢查時為 FAIL |
| service_enter、service_status_reset | NOT_EXPOSED | Web 未開放，屬資訊 |

## 判定

```text
FIRST_BROKEN_TRANSITION = Controller -> Command（storage-deposit / storage-withdraw）
FAIL_ERROR_CODE = COMMAND_CONTRACT_MISMATCH
EFFECT = Native strictUnknownFields=true 且 required 欄位缺漏；Web 送出的倉庫指令會以 invalid_payload 被 Native 拒收
OWNER = A（Dashboard command builder 與 storage readback）
PRODUCTION_TOUCHED = NO
LIVE_VERIFIED = NO
```

修正需要 Web 先取得 storageGeneration、itemIdentity 等權威回讀，登記為
`GAP-SERVICE-WEB-READBACK`。精煉的 Web 開放屬產品決策，未在本次處理。

## 範圍更正（2026-09-29 觸發測試後）

上表的比對對象是分支 `fix/post-exit-web-auto-v1` 的 source。這個分支不包含 Kafra Web 整合（`7cc06ff0`、`8579d369`），
所以倉庫 FAIL 只適用於此分支。Production Dashboard 與 release 分支（例如 `codex/ci824-successor10-release-web`）
以 `normalizeKafraPayload`、`validateRefineIntent` 組裝完整 payload，Production 已有 4 筆 CONFIRMED 存入紀錄（測試角色 150105）。

比對工具原本把輔助函式組成的 payload 誤判為缺欄位。修正後會解析 `isKafraAction` 這類判斷函式與 else-if 互斥，
輔助函式組成的 payload 回報 `INCONCLUSIVE`。對 Production 的結果：

```text
service_shop_buy / sell = PASS
service_save_point / transport = PASS
service_storage_deposit / withdraw = INCONCLUSIVE
service_refine_item = INCONCLUSIVE
service_enter = INCONCLUSIVE
```

此分支若要部署，需先併入 release 分支的 Kafra 與 Refine 整合，否則會退回 Production 已有的倉庫功能。


## DEBUG_TOOLING 欄位

```text
FIRST_BROKEN_TRANSITION = Controller -> Command
ROOT_CAUSE = Dashboard storage payload 未依 Native command contract 組裝
DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = command-contract-parity, player-scenario-runner
DEBUG_TOOL_COMMAND = node scripts/diagnose-command-contract-parity.mjs
DEBUG_TOOL_RESULT = FAIL
DEBUG_TOOL_EVIDENCE = trace scenario-storage-deposit-0716e882-790b-44e0-a300-10592dbfc88e；本文件結果表
DEBUG_TOOL_GAP_ID = GAP-KAFRA-STORAGE-SCENARIO
DEBUG_TOOL_CHECK = PASS sha256:69870c039759b190
```
