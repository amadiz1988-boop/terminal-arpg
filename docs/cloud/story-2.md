# story-2：對話引擎（純函式）＋進度存取介面
先讀 `story-common.md`，接在 story-1 後面（同一窗；story-1 還沒合併就從它的分支開）。資料庫用假的。

## 範圍
新增 `ops/ro-stack/story-engine.mjs`（純函式）、`ops/ro-stack/story-service.mjs`（受理、排隊、存取介面）和測試。不接路由、不連資料庫；接線由中控做。

## 一、引擎：不碰網路、時間、資料庫
輸入「文本、進度、指令、現在時間」，輸出「新進度、要推的內容、要寫的東西」，不改輸入。

進度：`{ run, clues: [[編號, 取得時間, 第幾輪], …], choices: {"K1":"a"}, endings: […], asked: 每位 NPC 一個 32 位元整數 }`。`asked` 第 n 個位元是 `q(n+1)`；第 32 個位元要注意 JavaScript 的正負號（用 `>>> 0`）。

| `op` | 欄位 | 結果 |
|---|---|---|
| `open` | `npc`，或 `spot`（`testmap:53:10,10`），或 `cast`（會走動的角色編號） | 開場（先比 `opens`）、現在能問的清單 |
| `ask` | `npc`、`ask` | 回答（先比 `variants`）、新線索、接下來的清單；問過的標 `asked: true` 仍可再問 |
| `choose` | `choice`、`option` | 做關鍵選擇，不能改 |
| `solve` | `clues`（2 到 5 個不重複的線索編號） | 把線索放在一起想 |
| `book` | `chapter`（支線是 0，可省略）、`page`（從 1 開始） | 手札的一頁 |
| `bye` | `npc` | 結束 |

規則：
- **清單**：能問追問時換成追問，問完回到上一層。送出全部能問的，不截掉。「我想自己問」「先這樣」是畫面自己的，不由伺服器送。
- **ask 檢查**：存在、沒停用、條件符合、是從上一層接下來的。不存在和還不能問，**回得一模一樣**（`story_locked`），不讓人試出來。
- **線索只給一次**：同一輪已經有就不再算新的；上一輪有、這一輪再拿到要算這一輪的。
- **關鍵選擇什麼時候出現**：`when` 都符合時，問了 `when.asked` 那一題就接在回答後面出現；沒寫 `asked` 的，`open` 時就出現。關掉不算決定，再問同一題會再出現。已選過再送回 `story_chosen`，不改掉。
- **結局**：問了 `ends` 的選項，先給那一題的回答，再用 story-1 的 `endingOf` 判斷，結果加進 `endings`。同一輪之後再問一次就重新判斷一次，走過的都記著。
- **從頭再走**先不做成指令，但引擎要照「只算這一輪」判斷。
- **猜謎** `solve`：和每個還沒解開的謎題的 `needs` 比，剛好一樣才算解開（`ordered: true` 時順序也要對），給線索和旁白。合不起來時回 `story_no_link`，不改進度，並附一種提示：
  - 選的全都對、只是不夠 → `{"less": 1}`（還少 1 頁）
  - 要的都在、只是多了 → `{"more": 1}`（有 1 頁用不到）
  - 其他 → 不附數字（這幾頁好像湊不起來）
  - 只跟「手札上已經看得到問題、還沒解開」的謎題比；好幾題符合時用差最少的那一題。**不說是哪一頁、哪一題**。送來自己沒有的線索編號，回得和合不起來一樣，不附數字。`ordered` 的題頁數對、順序不對，也不附數字。
  - 同一角色每分鐘最多試 20 次，超過回 `story_busy`。
- **手札** `book`：只送自己拿到的，不送總數、空格、還沒拿到任何一頁的章名。每頁有名字、內文、從誰那裡得到、提示、是不是上一輪的。
  - 依 `chapter` 分頁。**支線自己一頁**：第 1 章裡、不是 `chapters.json` 那一章大謎題的謎題，是支線謎題；線索如果只有支線謎題用到，或是支線謎題給的，就放支線（0），其他照 `chapter`。不要用「不在 `chapters.json` 裡」判斷：同一章本來就可以有不只一題。
  - 那一章的問題放最上面，一章可能有兩題，都要列、各自打勾。**有至少一條它要的線索時才送問題**；解開後送「已解開」。章算不算完成只看 `chapters.json` 寫的那一題。
  - 不要記「現在第幾章」：後面的章可以先解。
  - 一次 40 條，單次最多 16 KB。其他回覆最多 8 KB。
- **進度裡有這一版不認得的編號**：留著不刪、不顯示，記一筆警告。已經問過的，之後條件提高也不收回；停用的線索，已有的人手札還在。

推的內容（放在現有 `social` 事件的 `story` 欄位；這張只產生物件）：
```json
{ "commandId": "UUID", "status": "CONFIRMED", "npc": "TST-001", "name": "阿湯",
  "line": { "id": "q2", "text": "…", "mood": "calm" },
  "asks": [ { "id": "q1", "ask": "…", "asked": true } ],
  "gained": [ { "id": "C001", "name": "…", "hint": "…" } ],
  "choice": { "id": "K1", "text": "…", "options": [ { "id": "a", "label": "…" } ] },
  "ending": { "id": "E3", "name": "…", "text": "…" } }
```
`choice`、`ending` 只在走到時才有。

拒絕代碼：`story_off`、`story_npc_unknown`、`story_far`、`story_locked`、`story_busy`、`story_no_link`、`story_chosen`。

## 二、受理與存取介面
- `createStory({ text, store, where, send, now, allowed })`，`handle(account, body)` 照 `ops/ro-stack/npc-chat.mjs` 的 `accept()`：先回 202 和同一個 `commandId`，結果用 `send` 推。內容最多 1 KB，`commandId` 要是 UUID，多餘欄位拒絕。
- 進度跟著**角色**，不跟帳號。同一個角色一次只做一個指令，排隊；兩台裝置同時送不同選擇，只有一個成立，兩邊看到一樣的。
- 每個角色在記憶體留最近 32 個 `commandId`，重送同一個就推同一個結果。
- `where(account)` 回地圖和座標。會走動的人只查同一張地圖；站著的要在 6 格內，否則 `story_far`。座標拿不到時只查同一張地圖。
- `store` 介面：`loadProgress(charId)`、`loadAsked(charId, 城)`、`saveProgress(charId, 進度)`、`saveAsked(charId, 列)`。附一個記憶體假的，能指定「這次寫入失敗／很慢」。
  - 第一次點 NPC 或開手札才讀，之後留在記憶體，登出或閒置 30 分鐘丟掉；登入、重連不讀。用「下一次有人用時順便清」，不加計時器。
  - 線索、選擇、結局**寫好才推** `CONFIRMED`；寫入失敗就推結果未定（`UNKNOWN`），記憶體退回。
  - 只有「問過」的可以晚寫、合併，用現有 `dashboard-write-scheduler.mjs` 的 `createCoalescedKeyWriter`；沒寫到只是變回沒問過。
- 資料表寫成一個匯出的字串常數（只給中控之後接，不執行）：`web_story_progress`（`char_id` 主鍵、`run`、`clues` JSON、`choices` JSON、`endings` JSON、`updated_at`）；`web_story_asked`（`char_id`、`town CHAR(3)`、`npc SMALLINT UNSIGNED`、`asked INT UNSIGNED`，三欄合起來當主鍵）。InnoDB、utf8mb4、`CREATE TABLE IF NOT EXISTS`。

## 完成條件
- 用假故事把每個選項走過一遍：問過的標記、追問來回、線索、P01 不管順序、P02 要照順序、四個結局。
- 在記憶體加一位有 `opens` 的 NPC：選擇之前說 `open`，選 a、選 b 之後各說各的，不用重新整理。一個 `when.choice` 寫兩個選擇，缺一個都不出現。兩個問句相同、編號不同的選項不會搞混。
- 猜謎：少一頁回少 1、多一頁回多 1、其他沒有數字；把整包回覆轉成字串，搜尋不到任何沒拿到的線索編號、名字或謎題編號。
- **洩漏測試**：從全新角色開始隨機走 500 步（種子固定），每一步的回覆都搜尋所有「還沒解鎖」的選項編號加問句、線索名、內文、章名、結局名，必須 0 個。
- 拿過 E4 的角色進到第二輪，兩個都選 a、沒再解 P02，要走到 E1。
- 同一個指令送兩次線索只有一條；寫入失敗沒有推 `CONFIRMED` 而且記憶體退回；登入、重連 0 次讀。
- 記一個數字：1,000 個角色各問 20 題，每題平均與最慢幾毫秒、總共寫幾次。

## 牽動與不要碰
只新增檔案。不要碰 `odin-*`、`npc-chat*.mjs`、`npc-fixed-voice.mjs`、`dashboard.mjs`、`state-sse.mjs`、`character-backup.mjs`、`dashboard/app.js`。
留在本機：`POST /api/story` 路由與推送接線、流程登記、真資料庫建表、角色備份與刪除名單、語音。
