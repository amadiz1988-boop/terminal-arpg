# 轉蛋改成只靠推送（W-C-19～22）

先讀 `cloud-common.md`。目標：轉蛋頁開著時，抽卡、兌換、重連之後都不再自己去讀，由伺服器把內容推過來。

## 已知事實（2026-12-29，`main` bfd3387c6）
- 遊戲伺服器**已經會推**轉蛋視窗的完整內容（`svcsnap`，種類 `GACHA`）和提示（`service`，種類 `GACHA`、沒有內容）。舊文件寫「卡在遊戲伺服器」已過時。
- 網站伺服器已存著這份內容：`ops/ro-stack/persistent-agent/service-snapshots.mjs`；`dashboard.mjs` 的 `gachaNativeReaders` 用它組出 `/api/gacha` 的回答，組法是 `gacha-media.mjs` 的 `readGachaEntry`。
- 頁面 `ops/ro-stack/dashboard/poc/gacha-v1/app.js` 的 `onService` **已經能吃**帶 `data.snapshot` 和 `data.readback` 的推送。
- 缺口：`service` 提示轉給頁面時沒帶內容，所以頁面呼叫 `gachaHub.hinted()` 再讀一次 `/api/gacha`；兌換後還會多讀 `/api/kafra`；重連（`onReenter`）也會讀。

## 要做
1. 網站伺服器收到轉蛋的 `svcsnap` 後，用**同一個** `readGachaEntry` 組出內容，隨 `service` 事件送給正在看的頁面。不要另寫一份組法。
2. 兌換後需要的背包與寄物資料，若推來的內容已足夠就一起帶（`readback`）。不夠就停下來，寫清楚缺哪些欄位，不要用猜的補。
3. 頁面：收到帶內容的推送就用；重連時由伺服器把手上最新的一份補送一次。`hinted()` 只留給「內容遺失或對不上版本」時讀一次，並記一筆原因。
4. 提示先到、內容後到，或順序相反，都只畫一次；舊版本不可蓋掉新版本（沿用 `olderEntry`）。
5. 第一次開頁讀一次 `/api/gacha` 可以保留。

## 完成條件
- 測試計數：開頁後抽 1 次、抽 10 次、兌換、斷線重連，正常情況 `/api/gacha` 只有開頁那 1 次，`/api/kafra` 0 次。
- 異常情況：內容遺失、角色不符、版本較舊、別的裝置接手，結果都正確，最多多讀一次，不重試循環。
- 抽卡結果、餘額、「結果確認中」的規則不變；不可因推送晚到就顯示成功。
- 每個新判斷附一個故意改壞會紅的測試。`check:no-state-polling`、`check:flow-registry` 沒有新紅。
- 流程登記把這幾條改成推送。

## 牽動與撞檔
- 會改：`dashboard.mjs`（只動 `gachaNativeReaders` 附近與推送接線）、`gacha-media.mjs`、`service-snapshots.mjs`、`poc/gacha-v1/`。
- 不碰：轉蛋機率、價格、獎池、付款與存檔流程；`app.js`；Native 原始碼。
- 真資料庫與真機由本機驗。
