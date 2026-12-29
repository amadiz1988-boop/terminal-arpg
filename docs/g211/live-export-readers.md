# 舊即時表（`persistent_agent_live_*`）還有誰在讀（PK-N5 2b 網站部分）

G8L-211，2026-12-29。這張只處理「怎麼讀」：沒刪表、沒寫資料庫遷移。

## 結論

- 內容有效時，八種服務視窗（拍賣、轉蛋、精煉、卡片合成、商店、寄物、轉職、世界樹兌換）對舊表的查詢都是 **0 句**。這在本張之前就成立，現在由測試鎖住。
- 內容不能用時仍讀舊表開窗，不會空白。現在每次都記下「種類＋原因」，上線後可看出哪些備援還有人用。
- **舊表還不能刪**。缺的是遊戲伺服器的「重新要一份內容」指令，以及「交易後一定補推」的線上證據（見下）。

## 計數怎麼看

`GET /api/internal/health`（只限本機）的 `serviceSnapshots`：

`{ stored, lost, served, missed, held, fallbacks: { 種類: { 原因: 次數 } } }`，重啟歸零，不含角色資料。

| 原因 | 意思 |
| --- | --- |
| `NO_CHANNEL` | 遊戲伺服器版本不送內容 |
| `NOT_PUSHED` | 這個視窗沒收到內容 |
| `LOST`／`TOO_LARGE` | 分片遺失或逾時／超過 32 片 |
| `PORTABLE_PAGE` | 手上的是隨身倉庫的其中一頁 |
| `INCOMPLETE` | 內容沒有狀態部分 |
| `NO_MIRROR` | 斷線、換裝置接手、離線，還沒收到新的完整狀態 |
| `CLOCK` | 本機時鐘倒退 |
| `AHEAD` | 內容先到，版本推送還沒到 |
| `MOVED` | 角色版本往前了，沒有新內容（**交易後沒補推就會出現在這裡**） |
| `DIFFERS` | 同版本但錢、重量、地圖、背包代或職業不同 |
| `NO_STORAGE_ROW` | 寄物當下寫不了，內容沒有可用的主倉 |
| `NO_GACHA_ROW` | 沒有轉蛋部分，或跨週了 |

種類 `GACHA_PLACE` 是「判斷角色在不在世界樹」時沒有推送可用，和轉蛋內容本身分開計。

## 對照表

測試檔都是 `scripts/test-pk-n5-window-stays-open.mjs`（跑真的 `dashboard.mjs` 讀取函式、真的 relay）。

| 讀取點 | 誰觸發 | 推送有沒有同樣欄位 | 改後來源 | 現在能刪嗎 |
| --- | --- | --- | --- | --- |
| `readPersistentAgentLiveStatusRow` | 服務視窗備援 | 有（`status`） | 推送；備援才讀，計數 | 否：備援 |
| `readServerAgentReadModel`（character、inventory、skill、entity、quest） | 同上 | 有；`entity` 沒有，但沒有視窗用它 | 同上 | 否：備援 |
| `readMerchantSnapshot`（shop） | 開商店、買賣送出前核對 | 有（`shop`） | 同上 | 否：備援 |
| `readKafraSnapshot`（storage） | 開寄物、存取送出前核對、轉蛋兌換頁、管理查詢 | 有（`storages`），寫不了時缺 | 同上，另計 `NO_STORAGE_ROW` | 否：備援；轉蛋兌換頁沒有寄物推送；管理查詢看的是沒人開窗的角色 |
| `refine-read-model.mjs`（refine） | 開精煉 | 有（`refine`） | 同上 | 否：備援 |
| `gacha-read-model.mjs`（gacha） | 開轉蛋 | 有（`gacha`） | 同上，另計 `NO_GACHA_ROW` | 否：備援 |
| `jobChangeReaders` | **只有轉蛋的備援**在用；轉職本身（`POST /api/job-change`）不讀舊表 | 有 | 名稱容易誤會，本張不改名 | 隨轉蛋備援一起 |
| `auction-service.mjs` `readAuctionCharacter`（status、character、inventory） | 開拍賣、重新整理 | 有，含 `itemIdentity.uniqueId` | 推送的唯一編號；備援才讀，計數 | 否：備援，且上架後見下 |
| `readStateSseFingerprints`（status LEFT JOIN farm_start） | 抓漏安全網，約 5 秒 1 句、≤25 角色、0 人看不跑 | 它就是拿來和推送比對的 | 不改（使用者定案永久保留） | 否：要先決定安全網改和哪張表比 |
| `dev-console/providers.mjs`（`liveInventory`、`economyEligibility`、`economyState`、候選名單）、`registry.mjs` | 開發者手動下指令 | 有，但這是獨立程式，沒有推送連線 | 不改 | 否：刪表前改走本機 Dashboard 的管理讀取（`admin-live.mjs`） |
| `runtime-impact-snapshot.mjs`（工作單沒列到） | 事故紀錄腳本 | 沒有全服清單 | 不改 | 否：刪表前改讀 `persistent_agent_state` 或由 Dashboard 提供總數 |
| `character-backup.mjs` | 離線單角色還原 | — | 不改（防資料遺失） | 否：刪表前從清單移除 live 表，「沒有駐留」改只看 `persistent_agent_state`＋`persistent_agent_resident` |
| `krm-authority-adapter.mjs`、`krm-release-precheck.mjs` | 發版前檢查 | — | 不改 | 否：它檢查 live 表存在；刪表遷移要同時改檢查清單 |
| `apply-live-status-inventory-migration.mjs`、`apply-runtime-phase-width-migration.mjs` | 已跑過的一次性遷移 | — | 不改 | 可隨刪表一起退場 |

## 三種情況，測試結果

| 情況 | 結果 |
| --- | --- |
| ① 遺失或超過 32 片 | 讀舊表一次開窗，計 `LOST`／`TOO_LARGE`。**沒有重新要一份的路徑**，見下 |
| ② 寄物當下寫不了 | 讀舊表開窗，計 `NO_STORAGE_ROW` |
| ③ 買賣、存取、上架後重讀 | 網站這半確認：有補推＝0 句；**沒補推＝讀舊表，計 `MOVED`**。遊戲伺服器是否每種操作都補推，雲端沒有它的原始碼，**未驗證**；現有真實線路樣本只錄到開窗，沒有錄交易後 |

其他：版本不符（內容較新、較舊、同版不同值）不採用；換角色拿不到別人的內容；別的裝置接手要等自己的第一個完整狀態才用；最後一頁離開就清掉。

## 停在這裡，需要遊戲伺服器補的

1. **重新要一份內容**。`pa-notify-relay.mjs` 只有 `SNAP <cid>`，它回的是角色即時狀態（`full`），不含視窗內容。需要：
   - Web → Native：`SVCSNAP <cid> <serviceKind>`，只在該角色的視窗仍開著時有效；每角色每種類約 1 秒 1 次上限。
   - Native → Web：同現有 `svcsnap`（新的 `sid`、目前的 `rev`／`gen`）；不能送就回 `lost`，不可沉默。
   - `CAPS` 加一個旗標（例 `SVCREQ`），舊版沒有旗標時網站照現在的備援走。
   - 太大（`TOO_LARGE`）重要一次還是太大：需要分頁或提高片數，光重送沒有用。
2. **交易後補推的保證**。商店、寄物、拍賣在指令完成（含失敗）後，要在同一版本再送一次該視窗內容，並錄進 `scripts/fixtures/native-service-window-wire.json`。
3. **拍賣：背包即時推送沒有唯一編號**。`full`／`delta` 的 `inv.d[]` 每格沒有 `uniqueId`，所以新進背包的物品在拍賣頁要按下上架時再讀一次（`auction-client.mjs` 的 `command()`）。補上 `uniqueId`（字串）與綁定、期限、卡片、附加屬性，或做到第 2 點，這次讀取就能拿掉。本張不改。上架最後仍由遊戲伺服器驗證，沒有放寬。

## 刪表前的檢查順序

第 1、2 點上線 → `fallbacks` 連續觀察為 0（`NO_MIRROR`、`AHEAD` 要另外看是不是重連當下的少量） → 換掉上表「刪表前」各項 → 再寫遷移。

## N=1000 負擔

新增 SQL 0 句、推送 0 位元組、計時器 0 個。計數只在備援時加一，最多「種類數×13」個整數。備援本身沒變：每次開窗約 3～10 句（拍賣最少、寄物最多，照程式數的，沒有量真資料庫）；正常路徑 0 句（1000 人同時開窗也是 0）。
