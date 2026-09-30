# G8L-93 A–F Supply runner source 補缺

日期：2026-09-30。Parent：G8L-86。Owner 與部署 queue 維持原紀錄。

Source baseline：Web `2614fb150c15c94ed98003bb716a8f4bfc98497f`，Native `19776b3c76772df34028fbb97f4167e045124e51`。
本次在獨立 checkout 修改 runner、專用 fixture guard、離線測試與工具登記。
共同 `fixture.mjs`、商人 Web、產品規則與 Native source 均未修改。
本輪禁止 build、live mutation、deploy、restart；S16 ACTIVE fence13、F release owner、89+92 優先的既有證據保持原狀。

## 已接入的 source 路徑

`SUPPLY_LIVE_MATRIX` → `scenarios.mjs` 的 `supply-matrix` profile → `runSupplyMatrix()`。
CLI 預設 dry-run，輸出六案 plan，完全不登入、不建立 fixture、不開始掛機。
CLI `--execute` 在專用 Native admission 尚缺時回報 `BLOCKED`，exit 2。
程式介面的 runner 逐案執行 admission → durable capture → deterministic prepare → independent readback → canonical Player start → authoritative observation → Player stop → baseline restore → independent readback。
下一案只在上一案驗證與 cleanup 完成後執行。setup/start 回覆遺失仍走 cleanup；stop 未確認時保留 baseline 待處理，不恢復仍在運行的角色，不自動重送交易。

## A–F 測試條件

所有案的 policy 固定 item501、min20、max100、enabled=true、buyEnabled=true。
各案在專用角色的同一合法掛機地圖從 idle 起始，且 authoritative save/home 已確認有合法補給服務。

| 案 | Potion / HP | 必驗 |
| --- | --- | --- |
| A | 21 / full | 第一個 Native 決策不補給，觀察窗維持 >=20，real target 與同 target 的正傷害 hit |
| B | 20 / full | 同 A，等於 min 不補給 |
| C | 19 / full | 第一個決策立即補給，新 target/attack 禁止，完整補給與返回 |
| D | 0 / full | builtin Butterfly，回 save/home、買至100、receipt 與 inventory/Zeny 獨立讀回、返回與 real hit |
| E | 0 / HP=1 | 同 D，Native initialDelayMs=0，第一個 authoritative cycle 啟動 Butterfly |
| F | 0 / full | 完整 Supply → 原掛機地圖 → 新 real target → 同 target 正傷害 hit |

Butterfly consumption=0、weight/inventory requirement=N/A、availability=ALWAYS。
Supply 完成與返回前禁止新 target/attack；觀察窗死亡不能 PASS。
不以 oracle、輪詢時間、GM 準備結果或 HTTP success 判定玩家流程 PASS。
A/B 觀察窗若 potion 後續降到19，該案前提失效，回報 BLOCKED 並 cleanup。

## 尚缺的合法 Native 能力

`src/map/m1_acceptance_fixture.hpp` 的現有 profile admission 與
`src/map/persistent_agent.cpp` 的 `process_prepare_m1_acceptance_fixture()` / `process_item501_test_fixture()`
提供既有角色限制內的準備能力，未提供本矩陣專用角色的 admission、HP=1、durable baseline/restore 與相應 Admin transport。
本次 guard 只消費這些未落地的介面，未建立 endpoint，未繞過角色權限。

另需 caseId、charId、startCommandId 綁定的 firstCycle / decision cycle / initialDelayMs / supplyRequired 權威 trace、Butterfly 不扣物品證據、purchase receipt 與獨立讀回、return receipt、real target/hit。
`supply-matrix.mjs` 的 typed trace schema 是待實作契約；離線例子不能證明 Native 已提供這些欄位。

兩個 OPEN gap 登記在 `docs/debugging/debug-tool-registry.json`：
`GAP-G8L93-DEDICATED-SUPPLY-MATRIX-FIXTURE` 與 `GAP-G8L93-SUPPLY-FIRST-CYCLE-TRACE`。
此 checkout 未完成真實 A–F 可執行性，READY / DONE = NO。
補專用 Native fixture/admission 的 scope 問題已送出，尚未取得答覆。

## 證據界線

離線測試只驗 runner 分支、拒絕錯誤證據、閾值與 cleanup 生命周期。
Live A–F、交易、Browser acceptance、部署後健康均未執行。
原有紅水 mandatory、built-in Butterfly、SUPPLY_HOME_REQUIRED、零初始延遲與 Inventory Maintenance 分離的 canonical 決策沿用。
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS：重用 canonical PA/rAthena，不建立第二個 runtime。
