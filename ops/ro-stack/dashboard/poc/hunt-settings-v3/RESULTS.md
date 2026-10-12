# Hunt Settings V3 isolated preview

隔離 UI 原型：戰鬥／補給各分一般設定與預設摺疊的進階設定，全部附預設值，手機只用開關、滑桿、加減鈕、選項與底部抽屜選單。
樣式 token 取自正式 `game-glass.css`（Game UI Glass V1）。

- 資料：只寫入瀏覽器 localStorage（`ghost-island.hunt-settings-v3.preview`），沒有 API、command、DB、PA 或 rAthena 呼叫。
- 控制項標籤：已接通＝Native `parse_m1_supply_policy`／combat profile 已有欄位；待接通＝需補 Web/Native 對應；規劃中＝停用。
- 熱門補給清單為原型資料，正式版需由世界樹 Hub catalog 投影。橙水、黃水、狂暴藥水沒有原廠圖示，保留空框。
- P1 決策（2026-10-07）：蝴蝶翅膀與死亡都回世界樹補給後返回；頻繁死亡預設 10 分鐘 3 次即待機；Zeny 不足待機；回復藥水合計；負重 80%；自動補給只存倉不販售。
- 預覽參數：`?tab=supply`、`?adv=1`、`?job=swordman|archer|acolyte|mage|gunslinger`、`?sheet=skill|buy|keep`。

SOURCE_SYNTAX = PASS
MOBILE_390X844_NO_HORIZONTAL_OVERFLOW = PASS（5 個畫面 scrollWidth = clientWidth = 390）
BROWSER_UI = LOCAL_HEADLESS_CHROME_ONLY
PRODUCTION_TOUCHED = NO
PLAYER_WEB_INTEGRATION = NOT_STARTED
