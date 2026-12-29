# 網站不再讀舊的即時表（PK-N5 2b 的網站部分）

先讀 `cloud-common.md`。等 `push-gacha` 合併後才開始。這張只改「怎麼讀」，**不刪表、不寫資料庫遷移**。

## 已知事實（2026-12-29）
- 角色即時資料現在走推送；服務視窗走 `service-snapshots.mjs`。`persistent_agent_live_*` 這批舊表只剩備援和少數頁面在讀。
- 還在讀的地方（以函式名為準）：
  - `dashboard.mjs`：`readPersistentAgentLiveStatusRow`、`readServerAgentReadModel`、`readMerchantSnapshot`、`readKafraSnapshot`、`jobChangeReaders`，以及一處管理查詢（`FROM persistent_agent_live_status l LEFT JOIN farm_start`）。
  - `auction-service.mjs`：上架用的 `live_status`、`live_character`、`live_inventory`。
  - `dev-console/providers.mjs`、`dev-console/registry.mjs`、`character-backup.mjs`、`krm-authority-adapter.mjs`、`krm-release-precheck.mjs`。
- 三種情況以前要靠舊表：①推送內容遺失或太大（超過 32 片）②寄物當下寫不了 ③玩家買賣、存取、上架後要重讀。③ 可能已由遊戲伺服器補推解決，**要用測試確認，不可直接相信**。

## 要做（分三個 PR）
1. **盤點與計數**：列出每個讀取點、誰會觸發、推送內容裡有沒有同樣欄位。加一個計數（原因＋種類，不含角色資料），讓本機上線後能看出備援還有沒有被用到。
2. **服務視窗與轉職**：內容有效就完全不碰舊表。內容遺失時走既有的「重新要一份」路徑一次；`pa-notify-relay.mjs` 沒有這條路就停下來寫清楚需要遊戲伺服器補什麼，**保留備援，不可改成顯示空白**。
3. **拍賣上架**：改用推送裡的物品唯一編號。欄位不夠就不改，寫明缺什麼。上架最後仍由遊戲伺服器驗證，不可放寬。

`character-backup.mjs`、`krm-*` 是防資料遺失的檢查：這張不改，只列出刪表前要換成讀什麼。

## 完成條件
- 一張對照表：讀取點 → 改後來源 → 測試 → 還剩哪些不能刪、為什麼。
- 測試涵蓋上面三種情況、版本不符、換角色、別的裝置接手。
- 正常路徑對舊表的查詢是 0 句（測試計數）。
- `check:no-state-polling`、`check:no-handler-native-wait` 沒有新紅。

不碰：付費傳送（`queuePlayerWorldMapTeleport`、`queueManualRainbowIntent*`）、`app.js`、存檔格式。
