# G8L-232 測試角色 API

Admin 傳輸使用既有 `x-ro-local-admin-token` 與 loopback 8788，開關 `RO_TEST_FIXTURE_COMMANDS_ENABLED=1`。所有入口重新查核角色所屬帳號的 `web_account_flags.is_test=1`；真實玩家回 403，不排入指令。

Canonical launcher 的 `WebTestFixtureCommandsEnabled` 預設為 false，部署時須明確設為 true 才開啟此通道。部署須同時提供 `docs/project-control/canonical-test-fixtures.json`，供既有 fixtureRole 解析；指定 accountId／characterId 仍以資料庫 is_test 為權威。

GM 目標另依 `canonical-test-fixtures.json` 的 `forbiddenUse`：TEST_PLAYER（150105／2000163，列了 `GM fixture setup`）不論用 fixtureRole 或帳號／角色編號指定，一律 403 `protected_identity`（測試工具設計 v3 §2.1-3）；TEST_SUPERUSER 150106 照舊。M1 固定流程（TEST_SUPERUSER 準備 TEST_PLAYER）不受影響。
登記檔為空、格式錯誤或讀取失敗時一律拒絕（fail closed）；150105／帳號 2000163 另有內建底線，不依登記檔內容，GM、unload／reload／結果查詢、CR 補給入口全部回 403 `protected_identity`（lifecycle 在任何 SQL 之前就擋）。

GM：`POST /api/admin/test-fixture/command`，JSON 例：`{"accountId":2000171,"characterId":150112,"command":"zeny","arguments":"1000000","requestId":"<UUID>"}`。`command` 省略 @；Native 解析別名後套用 `test_fixture_atcommand.hpp` 禁用清單，阻擋他人角色、廣播、全服與地圖修改、關服及重載；script binding 缺少自身範圍契約，亦拒絕。自身角色指令使用 group 99 執行後還原權限，login.group_id 保持原值。既有 canonical fixtureRole 入口保留。

結果：`GET /api/admin/test-fixture/command/<requestId>?fixtureRole=TEST_ACCOUNT_2000171_150112`。HTTP 202 表示排隊；以 CONFIRMED／EXECUTED、revision、Native audit 及權威讀回確認完成。

卸載：`POST /api/admin/test-fixture/characters/150112/unload`，body `{"requestId":"<UUID>"}`。重新載入：同一路徑尾端改為 `reload`。結果：`GET /api/admin/test-fixture/characters/150112/commands/<requestId>`。每個操作使用自己的 UUID，逾時先讀原指令結果。同 UUID 與角色、指令、參數重送會沿用首次 payload、session、revision 並回傳原結果；內容不同回 409。稽核以 `TEST_FIXTURE_COMMAND_NAME` 記錄指令名稱，以既有事件記錄結果。

Native 先以 revision CAS 停用 agent，再中止工作及儲存登出，等 char-server 的 online=0 才確認卸載。停用旗標持久化，map 重啟不會重新載入。卸載會清除目前掛機／補給任務；重新載入進入 PERSISTENT_IDLE，重新讀取登入群組與角色資料。完成後由原玩家入口重新開始掛機。

只有確認卸載完成及 online=0 後，才能進行已授權的離線 DB 設定。`@kick 150112` 自踢走同一安全卸載流程。

本文件是 source 契約，live 是否可用以 RESULT.md 的部署與 QA 證據為準。
