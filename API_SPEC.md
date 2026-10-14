# G8L-222 補給負重設定 API

本任務基線：Web main `6678ce85`。本文件固定 Claude UI 的欄位契約；Native 接入與驗證狀態見 `RESULT.md`。

## 端點與身份

- `GET /api/config`：讀取目前登入玩家所選角色的完整設定。
- `PUT /api/config`：沿用既有玩家認證與角色權限，送出 `{ expectedRevision, config }` 完整設定。先 GET，再複製完整 config 修改補給欄位；保留戰鬥及其他設定。
- 成功回應 HTTP 200，含 `config`、`migration`、`source`、`schemaVersion`、`adapter`、`execution`。持久化成功與 Native 套用分開判讀。只有 `execution.applied === true` 才表示已獲 Native 套用確認。

## 欄位

負重上限沿用 `config.supply.weightTriggerPercent`，預設 80，沿用現有整數範圍 40 至 88。

新增可選欄位 `config.supply.potionWeights`：

```json
{
  "version": 1,
  "rules": [
    { "itemId": 501, "weightPercent": 20 },
    { "itemId": 502, "weightPercent": 10 },
    { "itemId": 503, "weightPercent": 0 },
    { "itemId": 504, "weightPercent": 5 }
  ]
}
```

- `itemId` 為正整數，上限沿用現有 Native ID 邊界 1,000,000。紅水 501、橙水 502、黃水 503、白水 504 為例；每個 ID 最多一筆，固定依 ID 升冪執行。實際藥水資格及商店支援由 Native item DB／採購白名單驗證，UI 不自建權威清單。
- `weightPercent` 為有限數字、非負、最多兩位小數，表示該藥水總持有重量佔角色最大負重的百分比。缺少的 ID 視為 0；0 表示該藥水不採購。
- `version` 固定 1，rules 最多 32 筆，沿用 Native buyRules 數量上限；物件及列接受上列鍵名。
- 所有列百分比總和含停用藥水均不得超過 `weightTriggerPercent`。上限調低時須一併送出符合新上限的配置。
- 瓶數 `minAmount` 保留為既有觸發門檻；百分比模式的目標由 weightPercent 決定，`maxAmount` 保留供舊設定追溯，不能拿它覆蓋百分比目標。
- 未選百分比模式的舊設定保留原狀。新百分比物件的缺省規則為空陣列，總和 0；首次啟用先完成下述遷移或由玩家明確設定。

## 總和與 UI 縮減

伺服器採「超額拒絕」，不暗中修改玩家送出的百分比。UI 拉高一項時先保留編輯值，再按其他項原占比分配剩餘上限；以 0.01% 為單位向下取整，再按餘數由大至小補足，同餘數依 itemId 升冪。UI 送出縮減後完整配置。伺服器驗證以整數基點執行，80% = 8000 基點。

## 持久化與錯誤

沿用角色專屬 `player_<accountId>/config/character_<characterId>.json`、revision 比對及原子檔案替換；不同角色設定隔離。

| HTTP | 錯誤／details.code | 處理 |
| --- | --- | --- |
| 409 | CONFIG_REVISION_CONFLICT | 回傳目前 config，重新 GET 並合併玩家意圖 |
| 409 | 角色尚未建立 | 使用既有角色建立流程 |
| 422 | 設定驗證失敗 / SUPPLY_WEIGHT_INVALID | 型別、範圍、精度、版本、鍵名、重複或未支援 ID 有誤 |
| 422 | 設定驗證失敗 / SUPPLY_WEIGHT_SUM_EXCEEDED | 百分比總和超過負重上限，修正後再儲存 |
| 422 | CONFIG_EXECUTOR_UNAVAILABLE | Native 未提供匹配能力，設定 API 拒絕啟用百分比模式 |
| 422 | SUPPLY_WEIGHT_NATIVE_UNAVAILABLE | 對舊 Native 的防護，百分比策略禁止降級成瓶數採購 |

本次派工尚未指定 Native 修改 checkout／分支。百分比模式在匹配 Native 完成前維持不可執行；本文件不宣告正式環境已可用。

## 舊瓶數遷移

沿用既有 OpenKore／supply-cycle 到 canonical config 遷移，再做百分比遷移。伺服器以角色權威 `maxWeight` 與 rAthena item DB 的單瓶重量，在同一重量單位下換算：

`weightPercent = ceil(maxAmount × itemWeight × 10000 / maxWeight) / 100`

僅遷移 Native 驗證為藥水的已啟用採購規則；停用列為 0，非藥水原設定保留。保留原 minAmount/maxAmount。總和超上限時按比例縮減，使用前述基點取整與餘數規則。遷移結果與是否縮減須供 UI 顯示並由玩家儲存。角色 maxWeight、itemWeight 缺失或無效時回報 `SUPPLY_WEIGHT_MIGRATION_UNAVAILABLE`，保留舊設定；UI 不推算重量、不給任意百分比預設。

## 補給執行契約

1. 沿用既有補給觸發、回城、存倉道具保護與失敗處理。先完成 Native 存倉及權威重量回讀，再計算購買；存倉失敗停止本輪採購。
2. 上限重量 `limitWeight = floor(maxWeight × limitBasisPoints / 10000)`；剩餘空間 `max(0, limitWeight - currentWeight)`。
3. 每種藥水目標瓶數 `floor(maxWeight × potionBasisPoints / (10000 × itemWeight))`。先扣除目前持有瓶數，再以 `floor(remainingWeight / itemWeight)` 限制本次新增瓶數。
4. 每次交易使用最新 Native 背包重量與 item DB 重量，按 itemId 升冪購買，前一筆成功後回讀並重新計算下一筆空間。0 瓶跳過交易。既有 Zeny、商店資格、物品堆疊／背包格數、回程預留資金與交易確認繼續由 Native 裁定。
5. 已接近或超過上限且存倉後仍無空間時購買 0 瓶，沿用補給阻擋狀態；不得把未達供給門檻當成完成。禁止只憑 HTTP 200 或本機計算結果宣告補給成功。

## 實作來源

- `ops/ro-stack/dashboard.mjs`：readPlayerConfig、savePlayerConfig、configureSavedNativeSupplyPolicy。
- `ops/ro-stack/dashboard/config-schema.mjs`、`config-storage.mjs`：設定驗證、角色持久化。
- `ops/ro-stack/persistent-agent/native-supply-policy.mjs`：送往 Native 的採購契約。
- Native `src/map/persistent_agent.cpp`：M1SupplyBuyRule、parse_m1_supply_policy、m1_switch_store_items、m1_switch_sell_and_buy、m1_switch_arrival。現有 maxAmount 瓶數契約須由所屬 Native 任務接入百分比。符號核對來源為本機快取 `origin/main` 的 `def4c7dfeeff6e6447d232df9150274dd55de54e`，尚未指定為本任務施工基線。
