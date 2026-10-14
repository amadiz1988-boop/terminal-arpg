# G8L-222 補給負重後端結果

Web 分支 `feat/G8L-222-supply-weight-slider`，Native 分支 `feat/G8L-222-supply-weight-native`（基線 `35c55b9d`，已併入 G8L-225 的 `34185e4`）。

## 規則（依 DECISIONS_2205／2209／2213／2229）
- GET /api/config 新增 `carriedWeight`、`maxWeight`、`zeny`、`supplyShop[id]{name,weight,price}`，數值只來自 Native item DB 與世界樹商店。
- 滑桿總和加不存倉負重（601、602、箭矢彈藥、裝備）必須嚴格低於回城門檻（80% 時最多 79%）。Web PUT 與 Native configure 各自驗證。
- Native 存倉後每種藥水購買到 `floor(滑桿% × maxWeight ÷ 單瓶重量)`，不補滿到上限；Zeny 不足時少買並記錄 `SUPPLY_ZENY_SHORT_TIP`。

## 驗證
- Web：`npx vitest run` 11 檔 174 項通過；`node scripts/check-structure-budget.mjs` PASS；oxlint 本批測試檔無錯誤。
- Native：`test-g222-supply-weight.py` 30 項、`test-g112-supply-hub.py` 113 項通過（抽出函式加世界替身）；`persistent_agent.cpp` 以 MSBuild `/t:ClCompile /m:1` 單檔編譯無 error。
- 未做：完整 map-server 連結、live 交易、正式環境驗證（`trade_proven=false`）。
