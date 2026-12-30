# 劇情系統：前後端接口（第 1 版，2026-12-30）

例子全部是假文本（`scripts/fixtures/npc-story`：測試村、阿湯、阿匙、告示牌）。真正的台詞不能進公開倉庫、PR、測試、截圖。

## 1. 有沒有開：`story`

跟現在的 `npcChat` 同一層（開頁時的狀態回應，兩個地方都有）。**沒開的帳號完全沒有這一欄**，畫面就照今天的樣子。

```json
"story": { "towns": ["testmap"] }
```

`towns`＝這個帳號現在看得到劇情的地圖。站在這些地圖上才做下面的事。

## 2. 請求：`POST /api/story`

內容最多 1 KB。一律先回 `202 { "commandId": "…", "status": "ACCEPTED" }`，結果用推送帶回同一個 `commandId`。同一個 `commandId` 重送，只會再推一次同樣的結果。

| `op` | 欄位 | 什麼時候送 |
|---|---|---|
| `look` | 無 | 進到 `towns` 裡的地圖、換地圖、**連線斷掉重連後**各送一次。不要定時送 |
| `open` | `spot`（站著的）或 `cast`（會走動的，角色編號）或 `npc`，三選一 | 走到旁邊、要開始說話 |
| `ask` | `npc`、`ask` | 點一個問題 |
| `bye` | `npc` | 關掉小窗 |
| `book` | `chapter`（可省略，支線是 0）、`page`（可省略，從 1 開始） | 打開手札 |
| `guide` | `step`（1 或 2）、`kind`（`main`／`side`，可省略） | 玩家按「給我一點方向」 |

```json
{ "commandId": "11111111-1111-4111-8111-111111111111", "op": "look" }
{ "commandId": "…", "op": "open", "spot": "testmap:53:10,10" }
{ "commandId": "…", "op": "open", "cast": 9001 }
{ "commandId": "…", "op": "ask", "npc": "TST-001", "ask": "q2" }
{ "commandId": "…", "op": "bye", "npc": "TST-001" }
{ "commandId": "…", "op": "book" }
{ "commandId": "…", "op": "guide", "step": 1 }
```

沒受理時直接回錯誤碼：`401 login_required`、`503 story_off`、`422 story_op`／`invalid_command_id`、`413 story_too_large`、`429 story_busy`。

## 3. 推送：現有的 `social` 事件，欄位 `story`

跟 `npcChat` 一樣從 `event.detail.story` 拿。只推給這個帳號自己的畫面。`status`：`CONFIRMED`、`REJECTED`（帶 `error`）、`UNKNOWN`（結果未定，不要自動重問）。

### `look` 的結果：這張地圖誰有劇情、誰頭上有記號

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "look",
  "people": ["9001", "testmap:53:10,10", "testmap:111:12,10", "testmap:111:20,10"],
  "marks": { "map": "testmap", "all": true, "on": { "9001": "main", "testmap:111:12,10": "main", "testmap:111:20,10": "main" } } }
```

- `people` 是「點了走劇情」的人。有冒號的是站著的（`地圖:外觀代號:x,y`，直接拿來當 `spot`；外觀代號是 `?` 時只比地圖和座標），沒冒號的是會走動的（角色編號，拿來當 `cast`）。
- **在 `people` 裡的人不出現自由聊天的入口**，也不會自己跑來開聊；其他人照今天。伺服器也會擋。
- `marks.on`：`main` 主線、`side` 支線；沒列到的就是沒有記號。同時有兩種時只給 `main`。
- `all: true`＝整份換掉；沒有 `all` 的是變化。`null`＝熄掉。`map` 跟玩家現在的地圖不同就丟掉。

**開場錄音先載（第二包起）：** `marks` 多一個 `first`，是「現在點他，開場會說的那句」的錄音網址，編號跟 `people` 同一種。沒錄音的不列；整份都沒有就沒有這一欄。

```json
"marks": { "map": "testmap", "all": true, "on": {}, "first": { "9001": "/ro/audio/npc-fixed/<64碼>.ogg" } }
```

有 `all` 是整份；沒有 `all` 的是有換的那幾位，`null`＝新的那句沒有錄音。台詞文字不放在這裡，點下去的 `open` 才給。

### 記號變了（跟著 `ask` 的結果一起來，另一台裝置也會收到）

```json
"marks": { "map": "testmap", "on": { "9001": null, "testmap:53:10,10": "side" } }
```

記號一律看 `marks`，不管 `commandId` 是不是自己送的。

### `open`、`ask` 的結果

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "ask", "npc": "TST-001", "name": "阿湯",
  "line": { "id": "q2", "text": "你看，彎成一個圈，當戒指剛好。", "mood": "calm",
            "audioUrl": "/ro/audio/npc-fixed/<64碼>.ogg", "captionStarts": [0, 420] },
  "asks": [ { "id": "q1", "ask": "為什麼用手喝？", "asked": true }, { "id": "q5", "ask": "…", "asked": false } ],
  "gained": [ { "id": "C001", "name": "彎掉的湯匙", "hint": "湯匙自己不會彎。村口的告示牌今天多了一行字。" } ],
  "marks": { "map": "testmap", "on": { "9001": null } } }
```

- `kind`：`thing`（物品）或 `animal`（動物）時才有；是人就沒有這欄。
- `audioUrl`、`captionStarts` 有錄音、而且這個帳號開了固定語音才有，用法跟 `npcChat` 一樣。
- `asks` 是接下來整份清單，直接換掉畫面上的。認編號不要認問句。`gained` 通常是空的。
- `open` 的 `line.id` 是 `open`（或 `o1` 這種換過的開場）。

### `look` 補充（12/30）

- 回應另有 `names`，和 `people` 一一對應（第 n 個名字屬於第 n 個 `people`）。
- 換地圖的瞬間可能回 `story_busy`：不要自動重試，等下一次換地圖或重連再送。

### `bye`

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "bye" }
```

### `book`

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "book", "book": {
  "chapter": 1, "name": "湯匙彎掉的早上", "page": 1, "more": false, "daysLeft": 18,
  "chapters": [ { "chapter": 1, "name": "湯匙彎掉的早上", "done": true }, { "chapter": 0 } ],
  "puzzles": [ { "question": "湯匙為什麼會彎？", "solved": false } ],
  "clues": [ { "id": "C001", "name": "彎掉的湯匙", "page": "阿湯的湯匙彎成一個圈。", "hint": "…", "from": "阿湯" } ] } }
```

- 分頁照 `chapters` 的順序畫；`chapter: 0` 是「支線」。沒拿到的章、線索一個字都不會有，也不要寫總數。
- `from`：名字；`null` 是自己想出來的；沒有這欄就不寫出處。`daysLeft` 沒有就不顯示。
- **`soon: true`（12/30 新增）**：主線接下來要做的事還沒開放（線索夠了但還不能放在一起想，或下一步在還沒開的城）。看到就在手札顯示一句「後續準備中」；沒有這個欄位就不顯示。第二包上線後它自己會消失，已收集的線索直接接著用。
- 一條線索都沒有時 `chapters`、`clues` 是空的。

### `guide`

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "guide", "guide": { "say": "town", "town": "測試村" } }
{ "guide": { "say": "person", "town": "測試村", "name": "阿匙" } }
```

`say`：`town` 去哪座城、`person` 找哪一位、`think` 手札裡有幾頁可以放在一起想想、`soon` 線索夠了但後續還在準備（寫「後續準備中」）、`closed` 下一步在還沒開放的地方、`none` 目前沒有新的方向、`end` 在世界樹。句子由畫面寫（規格 09）。這一版還沒做解謎，所以不會出現 `think`。

### 沒做到

```json
{ "commandId": "…", "status": "REJECTED", "op": "ask", "error": "story_locked" }
```

| `error` | 畫面上寫 |
|---|---|
| `story_off`、`story_npc_unknown` | 這位現在不方便說話 |
| `story_far` | 走近一點再說（站著的 6 格內；會走動的同一張地圖） |
| `story_locked` | 現在還問不了這個 |
| `story_busy` | 等他說完 |

### 劇情被關掉（後台重讀設定時）

```json
{ "status": "PUSHED", "off": true }
```

沒有 `commandId`。收到就收掉小窗、手札入口、記號，回到今天的樣子；重新整理前不再送 `/api/story`。

## 4. 畫面要自己做的

- 等 10 秒沒有推送就當「結果未定」，不自動重問。
- 重連後送 `look`；小窗開著的話不用重開，下一個 `ask` 照樣能送。
- `choice`、`ending` 看第 7 節；`capabilities.story` 沒有 `"choose": true` 時不會出現。

## 5. 記號的意思（給寫說明文字的人）

有記號＝「現在去跟他說話，一定拿得到新線索」。主線線索是 `main`，支線線索是 `side`。沒說過話但沒有新線索的人不標；拿到就熄。

---

## 6. 第二包：把線索放在一起想（規格第 8 塊；第一包上線時還沒有，先預留位置）

**怎麼知道有沒有開：** `capabilities.story` 多一個 `"solve": true`。沒有就不要顯示「放在一起想想」。

### 請求

```json
{ "commandId": "…", "op": "solve", "clues": ["C001", "C002"] }
```

- `clues`：2 到 5 個，不重複，只能是手札上這一輪的線索（手札裡 `old: true` 的是上一輪，不能選）。
- 照「點的順序」放進陣列：有些題目要排對先後，順序不對會回合不起來、不附數字。
- 玩家不用先選要解哪一題。

### 合得起來

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "solve",
  "line": { "text": "原來如此，兩件事是同一塊磁鐵做的。", "mood": "calm" },
  "gained": [ { "id": "C003", "name": "磁鐵路過廚房", "hint": "阿匙昨晚在廚房，去問他。" } ],
  "solved": { "chapter": 1, "done": true, "daysLeft": 18 },
  "marks": { "map": "testmap", "on": { "testmap:53:10,10": "main" } } }
```

- `line` 是旁白：沒有說話的人、沒有錄音，只有字。
- `solved.chapter`：哪一章（支線是 0）；`done: true` 表示這一章的大謎題解開了，可以放「換章」的效果；`daysLeft` 沒有就不更新。不說下一章是哪一章。
- 新問題不會列出來，只會讓 `marks` 亮起來。手札開著的話，收到後送一次 `book` 拿新的那一頁。

### 合不起來（不扣任何東西）

```json
{ "commandId": "…", "status": "REJECTED", "op": "solve", "error": "story_no_link", "less": 1 }
{ "commandId": "…", "status": "REJECTED", "op": "solve", "error": "story_no_link", "more": 1 }
{ "commandId": "…", "status": "REJECTED", "op": "solve", "error": "story_no_link" }
```

`less`：還少幾頁；`more`：有幾頁用不到；都沒有：這幾頁好像湊不起來。不會說是哪一頁、哪一題。一分鐘最多試 20 次，超過回 `story_busy`。

### 手札的變化

- `puzzles[].solved` 會變成 `true`，`chapters[].done` 會出現。
- 線索多 `from: null`＝自己想出來的。
- 主線只剩結局、而結局還沒開時，`guide` 回 `soon`、`book` 帶 `soon: true`，和第一包一樣寫「後續準備中」。
- `guide` 開始會出現 `"say": "think"`：手札裡有幾頁可以放在一起想想（不說哪幾頁）。

---

## 7. 第三包：關鍵抉擇與結局（伺服器端做好了，畫面還沒）

**怎麼知道有沒有開：** `capabilities.story` 多一個 `"choose": true`。沒有的話伺服器完全不提抉擇和結局，也不收下面的指令。

### 出現抉擇

跟著 `ask` 或 `open` 的結果一起來。條件沒到時不會說「還有一個抉擇」。

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "ask", "npc": "TST-002", "name": "阿匙", "line": { "id": "q2", "text": "在。我在找東西，找了一整晚。" }, "asks": [], "gained": [],
  "choice": { "id": "K1", "text": "你都知道了。那塊磁鐵是我養的。你看怎麼辦才好？",
              "options": [ { "id": "a", "label": "換成木湯匙" }, { "id": "b", "label": "把磁鐵搬遠" } ] } }
```

- `side: true`＝支線的抉擇（編號 `B…`），畫面同一套，可以不寫「這個決定會留下來」。沒有這欄就是主線。
- 關掉不算決定，再問一次同一題會再出現。畫面自己問一次「確定嗎」，伺服器不參與。

### 送出抉擇

```json
{ "commandId": "…", "op": "choose", "choice": "K1", "option": "a" }
```

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "choose", "npc": "TST-002", "name": "阿匙", "line": { "id": "K1.a", "text": "也對，木頭的吸不走。" }, "asks": [], "gained": [], "marks": { "map": "testmap", "on": { "9001": null } } }
{ "commandId": "…", "status": "REJECTED", "op": "choose", "error": "story_chosen", "chosen": { "id": "K1", "option": "a" } }
```

- 寫進資料庫之後才回 `CONFIRMED`；`UNKNOWN` 時畫面不自動重送，重新打開對話看結果。
- 選過就不能改。兩台裝置同時送，只有一個成立，另一個回 `story_chosen` 和真正選到的那個。
- 條件沒到、編號不存在，一律 `story_locked`，不能分辨是哪一種。離太遠是 `story_far`。

### 走到結局

跟著 `ask` 的結果來。先顯示 `line`，按「繼續」再放結局。

```json
{ "commandId": "…", "status": "CONFIRMED", "op": "ask", "npc": "TST-003", "name": "告示牌", "kind": "thing", "line": { "id": "q3", "text": "（你寫下：找到了。字有一點歪。）" }, "asks": [], "gained": [],
  "ending": { "id": "E3", "name": "告示牌還在", "text": "有些話說了，有些話沒說。" } }
```

- 由上往下比，第一個符合的就是；支線抉擇不數。寫進資料庫之後才推。
- 同一輪可以繼續查、再走一次，重新判斷；走過的都記著。
- `book` 多 `"endings": [ { "id": "E3", "name": "告示牌還在" } ]`，只列走過的；沒走過就沒有這一欄，也不說還有幾個。

### 從頭再走一次

```json
{ "commandId": "…", "op": "restart", "run": 1 }
{ "commandId": "…", "status": "CONFIRMED", "op": "restart", "run": 2, "marks": { "map": "testmap", "all": true, "on": { "testmap:111:20,10": "main" } } }
```

- `book` 會帶 `"run": 1`，照樣送回來：重送或另一台裝置已經重來過時，回 `REJECTED`、`story_run`，不會多跳一輪。
- 至少走過一個結局才收，不然 `story_locked`。
- 抉擇和「問過」清掉；線索留在手札、標 `old: true`，不能拿來開選項、解謎、判斷結局；走過的結局和看過的過場留著。
- `guide`：主線走完、這一輪還沒寫下結局時回 `end`，不再回 `soon`；寫過之後回 `none`。
- 清「問過」和加一輪要一起成功或一起失敗；清掉之前還在路上的「問過」寫入，不能晚到又把它寫回去。

---

## 8. 重看過場、手札的圖與人物（還沒上線，先定格式）

**怎麼知道有沒有開：** `capabilities.story` 多一個 `"films": true`。

**規則：** 沒看過的過場、沒見過的人，一律不回，也不回數量、不回「還沒解開」。過場編號不存在和還不能看，回得一模一樣。

### 有過場可以放

跟著觸發它的那個結果來（問到第一條主線線索、把線索想通、走到結局、翻開手札某一章），欄位叫 `film`。一次最多一支。斷線沒看到的，下次開手札會再帶一次。

```json
"film": { "id": "F01", "video": "/api/story/media/<64碼>.mp4", "poster": "/api/story/media/<64碼>.webp", "seconds": 35,
  "lines": [ { "at": 0.4, "text": "湯匙自己不會彎。", "audioUrl": "/api/story/media/<64碼>.ogg", "captionStarts": [0, 0.2] } ] }
```

- `video` 可能沒有（還沒做好或載不到）：放 `poster` 和字幕；都沒有的過場不會送來。
- `lines[].at`：這一句從第幾秒開始；`captionStarts` 是每個字的秒數，跟固定語音一樣。聲音關掉也要看得懂。

看完或按「跳過」都送一次：

```json
{ "commandId": "…", "op": "seen", "film": "F01" }
{ "commandId": "…", "status": "CONFIRMED", "op": "seen" }
```

### 重看

```json
{ "commandId": "…", "op": "film", "film": "F01" }
{ "commandId": "…", "status": "CONFIRMED", "op": "film", "film": { "id": "F01", "video": "…", "poster": "…", "seconds": 35, "lines": [] } }
{ "commandId": "…", "status": "REJECTED", "op": "film", "error": "story_film" }
```

只能重看看過的。不改進度、不給線索、不會再跳抉擇，看完也不用送 `seen`。

### 手札多出來的東西

```json
"book": { "chapter": 1, "run": 1,
  "films": [ { "id": "F01", "poster": "/api/story/media/<64碼>.webp" } ],
  "clues": [
    { "id": "C001", "name": "彎掉的湯匙", "page": "阿湯的湯匙彎成一個圈。", "from": "阿湯",
      "who": { "npc": "TST-001", "key": "9001", "name": "阿湯", "said": { "text": "你看，彎成一個圈，當戒指剛好。", "audioUrl": "…", "captionStarts": [] } } },
    { "id": "C003", "name": "磁鐵路過廚房", "page": "…", "from": null, "film": "F01" } ] }
```

- `films`：這一章看過的過場，用來排縮圖；按下去送 `film`。沒有就沒有這一欄。
- `clues[].film`：這條線索是在哪一支過場之前想通的（看過才有）。
- `clues[].who.face`：人像，和 npc-chat 的 `op: "stand"` 的 `people[].face` 同一份（例如 `{ "from": "92" }`）；那個人沒有人像就沒有這一欄。
- `clues[].who`：真的是他說的才有，分不出是誰說的就沒有。`key` 跟 `look` 的 `people` 同一種，人像照現有的對照去拿。物品沒有人像。

### 媒體檔

`/api/story/media/<64碼>.<mp4|webp|ogg>`：要登入，而且這個角色看過、或正輪到他看的過場裡有這個檔才給；其他一律 `404`，不分「沒有這個檔」和「不能看」。支援 `Range`（iPhone 放影片需要）。檔名看不出是哪一支過場。

### 私有資料（只在 runtime，不進公開倉庫）

`<版本>/films.json`，沒有這個檔＝沒有過場，其他照常：

```json
{ "v": 1, "films": [
  { "id": "F00", "kind": "opening", "cuts": [ { "poster": "<64碼>.webp" } ] },
  { "id": "C02", "kind": "cover", "chapter": 2, "after": ["P01"], "cuts": [ { "poster": "<64碼>.webp" } ] },
  { "id": "F01", "kind": "chapter", "chapter": 1, "after": ["P01"], "cuts": [
    { "when": { "choice": { "K1": ["a"] } }, "video": "<64碼>.mp4", "poster": "<64碼>.webp", "seconds": 35, "lines": [ { "at": 0.4, "text": "湯匙自己不會彎。", "audio": "<64碼>.ogg", "starts": [0, 0.2] } ] },
    { "video": "<64碼>.mp4", "poster": "<64碼>.webp", "seconds": 30, "lines": [] } ] },
  { "id": "E1", "kind": "ending", "ending": "E1", "cuts": [ { "poster": "<64碼>.webp" } ] } ] }
```

- 支線過場寫 `{ "id": "S01", "kind": "side", "choice": "B1", "cuts": [ … ] }`：選了 `B1` 的某一邊之後，所有條件寫著「`B1` 選那一邊」的問題都問過，答完最後一題播一次。**條件同時寫兩個 `B…` 的問題不算**，沒問也照播；停用的、只看別的 `B…` 的也不算。收在手札 `chapter: 0`。
- 能不能看，每次從解開了哪些題去算（`after` 全部解開；`opening`＝有第一條主線線索，或第一次開手札；`ending`＝走過那個結局），不記「現在第幾章」。
- `cover` 只在翻到那一章時帶；那一章已經解完就不自動放，直接算看過。
- `cuts` 由上往下挑第一個符合的，跟台詞的 `when` 同一套；挑中哪一支、有幾支都不說。重看照重看當下的條件挑。
- 檔案放 `<runtime>/npc-story/media/`，檔名是內容的 sha256。換上新版時檢查檔案在不在，少了的那一支不送，只在伺服器記一行。
- 看過哪些記在 `web_story_progress.seen`（019 已經留好），例如 `["F00", "F01"]`；看過的不分第幾輪。

伺服器端做好後補充（`story-films.mjs`；欄位沒有改名）：

- 沒有 `films.json`，或每一支都放不出來：沒有 `films: true`，`seen`、`film` 回 `422 story_op`，手札也沒有 `who`，和沒有這一包完全一樣。
- `cuts` 挑中的那一支少了任何一個檔，就不送，也不改放下面別的條件的那一支。`films.json` 格式錯和台詞格式錯一樣：整版不換，繼續用上一版。
- 送過來但還沒說 `seen` 的過場，`film` 還不能重看，手札的 `films` 也還沒有。`seen` 說了沒輪到的編號，和不存在的編號一樣回 `story_film`。
- `clues[].who`：兩位都問過、也可能是自己想通的、那一句現在有別的說法，都算分不出來，沒有這一欄。
- 沒寫 `chapter` 的 `opening` 收在第 1 章，`ending` 收在手札翻得到的最後一章。看過支線過場的，手札一定有 `chapter: 0` 那一頁。
- `asked` 在 `cuts` 的 `when` 裡要寫全名（`TST-001.q2`）。一支過場推送最大 16 KB。
