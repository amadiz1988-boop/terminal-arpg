# G8L-191 部署後測試程序

狀態：NOT_RUN。此文件列後續程序，沒有授權本輪正式寫入或重啟。

## 啟動前條件

1. PR #60 合併後重新核對分支名額，Web/Native 本機候選發布 PR，取得 Opus review。部署排在轉蛋 LIVE 後；免費玩法須先取得使用者批准。
2. 中控完成 exact Native SHA 候選、manifest、lease、非正式預演及 Native 先於 Web 的單一 runtime promotion，核對相連 receipt。保存健康、OpenKore=0 與 source/hash 證據。
3. 取得獨佔、is_test=true、group_id=0 的 TEST_PLAYER 及 TEST_SUPERUSER fixture lease，先保存 HP、SP、Zeny、map/save point、inventory identity/generation、PA mode/config 前像。只用該測試角色。
4. 現行 Native `src/map/m1_acceptance_fixture.hpp:28` 的 PA_AUTOFARM_IDENTITY_BOUND=false，Web `ops/ro-stack/test-fixture-command.mjs` 也沒有接收 PA_AUTOFARM_SETUP。現有 generic transport 只對 actor 本人執行 atcommand，TEST_SUPERUSER 無跨角色 setup 權限。本輪不能提供可執行的高負重／零 Zeny TEST_PLAYER setup 命令。最低接續是由專用測試工具 owner 完成 exact identity 綁定、固定 setup/cleanup 與 durable 前像，保留普通玩家權限；不得借用其他工作共用角色或手寫 DB。

## 測試工具順序

以下命令已核對現行 CLI。`$testChar`、`$testUser`、`$credentialsFile` 只填本次已租用的測試身份，`$acceptedNativeRoot` 只填已部署 receipt 對應來源，`$origin` 填 canonical Player origin。setup 未完成時維持 BLOCKED，先跑 `--dry-run`；示例中的 `--execute` 僅於上述條件全數完成後執行。

```powershell
node ops/ro-stack/ghost-island-dev.mjs runtime health --json
node ops/ro-stack/ghost-island-dev.mjs player inspect $testChar --json
node ops/ro-stack/ghost-island-dev.mjs player live-inventory $testChar --json
node scripts/player-scenario-runner.mjs --scenario stop-farm --char $testChar --username $testUser --credentials $credentialsFile --origin $origin --runtime-root $acceptedNativeRoot --execute --json
node scripts/player-scenario-runner.mjs --scenario change-farm-map --source g8l_hub --target gef_fild02 --char $testChar --username $testUser --credentials $credentialsFile --origin $origin --runtime-root $acceptedNativeRoot --execute --json
node scripts/player-scenario-runner.mjs --scenario combat-cycle --char $testChar --username $testUser --credentials $credentialsFile --origin $origin --runtime-root $acceptedNativeRoot --timeout 120000 --execute --json
node scripts/player-scenario-runner.mjs --scenario supply-return --char $testChar --username $testUser --credentials $credentialsFile --origin $origin --runtime-root $acceptedNativeRoot --timeout 600000 --execute --json
node ops/ro-stack/ghost-island-dev.mjs events recent $testChar --json
node ops/ro-stack/ghost-island-dev.mjs player commands $testChar --json
node ops/ro-stack/ghost-island-dev.mjs runtime logs map --char $testChar --json
```

部署前 baseline 與部署後各用 TEST_SUPERUSER 建立相同固定前置：正常玩家儲倉開啟、合法可存普通物品、低於補給下限的藥水、高負重 97.5%；另一次設 113% 超容量。第一次保留可支付藥水與回程費的資金，只測技術修正。零 Zeny 另測 flags OFF/ON，ON 僅使用者批准後；有錢買藥而不足返程的案例單獨量測。保存 setup 命令最終狀態、前像 receipt 及權威讀回，GM 建立條件不計玩家 PASS。

修正前預期檢查為切圖失敗留下 BLOCKED、Stop 不可用、改目標拒絕。實際 baseline 須先在可用非正式單一 runtime 留證，正式機不得為重現刻意退版；本輪只有 source/offline before 證據。

修正後先確認 Stop 最終 CONFIRMED 與 resultingRevision，刷新後 _pendingFarmSwitch 取消結算；不同目標及原目標的新意圖都重新裁定，舊 command 不重播。再確認實際變圖、AUTO_FARM 與 MONSTER_HIT/LOOT_ACQUIRED。HTTP 202 與 QUEUED 不算成功。

每輪保存同一 test identity、traceId、commandId、revision、inventoryGeneration 與 UTC+8 時間：重量觸發、M1_FARM_SUPPLY_ACCEPTED、STORING stage、storage/inventory 權威前後差、藥水購買讀回／Zeny 差、HP 權威前後差、RETURN_PENDING、SUPPLY_RETURN_TELEPORT_CONFIRMED、MONSTER_HIT／MONSTER_KILL／LOOT_ACQUIRED。存倉與 HP 不得只靠 phase 推定。至少重複兩輪，第二輪由繼續狩獵的再觸發證明；若 runner 只看見一次 SUPPLY_RETURN，繼續從 map log 與權威讀回採集第二輪，保存完整檔案。

工具驗收完成後再用 Browser 同一 TEST_PLAYER 點停止、彩虹橋、開始掛機，核對實際最終狀態。採集首頁載入、主要 API p50/p95、操作反應、long task／掉幀與樣本數。最後用已核准 fixture cleanup 恢復前像與釋放 lease；cleanup 失敗記為 residual，保留證據。
