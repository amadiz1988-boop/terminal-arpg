# 世界樹服務設定參考

Schema：`ghost-island-world-tree-service/1`。檔名須以 serviceId 開頭。正式設定放 `ops/ro-stack/world-tree-services/services/`；測試與範例放 `examples/` 或其他目錄，經 `--services` 與 `--profile test` 使用。

## 欄位（wiring = TEMPLATE）

| 欄位 | 規則 |
| --- | --- |
| serviceId | `^[a-z][a-z0-9_]{2,30}$`；kind = 大寫 serviceId；分頁 ID 與 `/api/<serviceId>` 由此衍生 |
| wiring | `TEMPLATE`（產生）或 `LEGACY_MANUAL`（只登記） |
| template | `priced-command-service@1` |
| handler | `^[a-z][a-z0-9_]{2,30}$`；action = `service_<handler>`，operation = 大寫 handler |
| environment | `PRODUCTION` 或 `TEST_ONLY`；production profile 拒收 TEST_ONLY |
| npcId | rAthena 唯一名，`^#?[A-Za-z][A-Za-z0-9_]{2,21}$` |
| displayName | 英數與 ` .'&-`，≤23 字元 |
| title | 玩家分頁標題，≤12 字，不含角括號、&、雙引號、反斜線 |
| order | 0–9999，產生分頁排序 |
| sprite | 數字或 NPC 常數名稱，例如 `4_M_ALCHE_A`；Native 檢查 `script_constants.hpp` 中對應的 `JT_` 常數匯出 |
| position | x、y、approachX、approachY；接近格需與 NPC 相鄰，均在 Hub 內且不撞格 |
| dialogue | 1–6 行，每行 ≤60 字，不含雙引號、反斜線、控制字元 |
| open | `ENABLED` 或 `DISABLED` |
| fee | `{"status":"SET","zeny":N}`（1–2147483647）或 `{"status":"PENDING"}`；0 一律拒收；ENABLED 必須 SET |
| params | handler 專屬物件（≤1024 bytes），由 handler `validateParams` 驗證；Native 以 `params_json` 讀取 |

LEGACY_MANUAL 欄位：上表的共用欄位，fee 用 `{"status":"EXTERNAL","ref":"..."}`，displayName 可為 null。

## 開放判定

`OPEN` = open ENABLED 且 fee SET 且 handler READY（Native production 另需 `conf/persistent_agent_commands.json` 已有 action）。其他狀態在 Web 不出分頁、伺服器不收 action、Native 端點表 `enabled=false`、NPC 對話顯示未開放。

## 輸出

| 模式 | 檔案 |
| --- | --- |
| FULL | `ops/ro-stack/dashboard/world-tree/registry.generated.mjs`；Native `src/map/persistent_agent_service_hub_registry.generated.hpp`、`npc/custom/g8l_hub_services.generated.txt` |
| BLOCK | `ops/ro-stack/dashboard/index.html` 的 `world-tree:tabs`、`world-tree:panels`、`world-tree:scripts` |
| CREATE_ONCE | `dashboard/world-tree/handlers/<h>.mjs`、`<h>-ui.mjs`、`scripts/test-world-tree-handler-<h>.mjs`、Native `src/map/persistent_agent_service_<h>.hpp` |

模板在 `ops/ro-stack/world-tree-services/templates/`，首行 `@template <id>@<version>`；產生檔記錄 generator 版本、template、inputs hash 與 body hash。

## 錯誤碼

設定：CONFIG_JSON_INVALID、CONFIG_FIELD_UNKNOWN／MISSING、SCHEMA_INVALID、SERVICE_ID_INVALID、FILE_NAME_MISMATCH、NPC_ID_INVALID、DISPLAY_NAME_INVALID、TITLE_INVALID、SPRITE_INVALID、POSITION_INVALID、APPROACH_NOT_ADJACENT、DIALOGUE_INVALID、PARAMS_INVALID、FEE_INVALID、FEE_ZERO_FORBIDDEN、FEE_REQUIRED_TO_OPEN、TEMPLATE_UNKNOWN。

衝突：SERVICE_ID_DUPLICATE、NPC_ID_DUPLICATE、NPC_ID_COLLISION、TILE_COLLISION、POSITION_OUT_OF_BOUNDS、TAB_ID_COLLISION、API_ROUTE_COLLISION、LEGACY_DRIFT、LEGACY_UNREGISTERED、LEGACY_NOT_IN_HUB、SPRITE_UNKNOWN。

狀態：HANDLER_CONTRACT_INVALID、HANDLER_NOT_READY、NATIVE_HANDLER_MISSING（test profile 為警告）、TEST_ONLY_IN_PRODUCTION_PROFILE、INDEX_BLOCK_MARKERS_INVALID、CONFLICT_MANUAL_EDIT、CONFLICT_UNMANAGED_FILE、PRODUCTION_ROOT_FORBIDDEN。
`TEST_ONLY_IN_FORMAL_CONFIG`：任何 profile 均拒絕把 TEST_ONLY 放入正式 `services/`；測試使用額外設定目錄。

## 新增一位同類 NPC（5 步）

1. 複製一份同 handler 的設定，改 serviceId、npcId、displayName、title、position、dialogue、fee、params。
2. `node scripts/world-tree-service-gen.mjs --native-root <native>`，確認只有 FULL／BLOCK 更新、沒有 CREATE_ONCE，且無 ERROR。
3. `--execute`，再跑 `--check` 應為 CURRENT。
4. 跑產生器、核心與 Browser fixture 測試；Native 跑 `run_generated_registry_test.py` 與既有 Hub／service-entry 測試。
5. 交付 MANUAL 中的 DEPLOYMENT_ONLY 項目給整合 owner；本流程不部署。
