# NPC 劇情對話與鬼島手札：四張工作單的共同規則

玩法一句話：玩家在城裡點一位 NPC，NPC 說一句，玩家從清單挑問題；問到關鍵得到一條線索，寫進「鬼島手札」；帶著線索去找別人會多出新問題；幾條線索放在一起能推出新線索；幾個關鍵選擇決定走到哪個結局。

順序：story-1 → story-2 → story-3 → story-4，同一個窗依序做，每張各開一個 PR。story-3、story-4 要等中控放行。

## 最重要：這個 repo 是公開的
- 正式劇情在別的地方，**你拿不到、也不要去要**。不要掛任何私人 repo。
- 只准用 `scripts/fixtures/npc-story/` 的假故事（五個檔，和正式劇情無關）。這五個檔現在只在 `docs/G8L-211-weather-briefs` 分支，**原樣**帶進你的第一個 PR：`git checkout origin/docs/G8L-211-weather-briefs -- scripts/fixtures/npc-story`。
- 要測假故事沒有的情況，在測試裡複製一份改記憶體內容，不要改這五個檔，也不要自己編一套新劇情。
- PR 說明、留言、截圖、測試名稱、CI 紀錄都不要猜測或描述正式劇情。例子一律用 `TST-001`、`C001`、`P01`、`K1`、`E1`。

## 工作方式
- 全程繁體中文，回報簡短。先讀 `AGENTS.md`、`docs/project-control/agents-connection.md`、`docs/project-control/agents-repo-workflow.md`；衝突時以那幾份為準。
- 從最新 `main` 開新分支。最小改動：先用專案現成寫法，再用 Node 內建，不加新套件。
- 先寫會失敗的測試，再寫程式。新測試要登記進 `scripts/notify-registry/added/`（照既有 `.entry` 檔）；每個重要判斷附一個「故意改壞會紅」的證明。測試寫法沿用 `scripts/test-g211-npc-chat.mjs`、`scripts/test-g211-npc-tap.mjs`。
- 交件前跑：新測試、`npm test`、`npm run lint`、`npm run check:flow-registry`、`npm run check:no-state-polling`、`npm run check:no-handler-native-wait`、`git diff --check`。主線本來就紅的列出來，兩邊同樣紅就不用修；沒有 Native repo 或私人素材而跳過的寫「未驗證」，不要寫「通過」。
- 不輪詢、不加計時重讀。不改 Native。預設關閉；關著時畫面、請求、下載都和現在一樣。
- 不 force push、不推 main、不用 `--no-verify`、不合併、不部署。提交訊息結尾加 `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`。
- 回報：PR 編號、完整 head、紅綠清單、沒做的事。

## 誰說了算
能不能問、得到什麼、走到哪個結局，全部由伺服器判斷，網頁只畫伺服器給的東西。**沒解鎖的選項、沒拿到的線索、還沒走到的結局，連一個字都不能送到網頁**，也不送「還有幾個沒解鎖」、選項算哪一邊、哪個選擇影響哪個結局。

## 文本格式（第 1 版）
```
<文本資料夾>/
  chapters.json     章名，和每章的大謎題
  clues.json        線索 clues、謎題 puzzles
  choices.json      關鍵選擇 choices、結局 endings
  npc-bind.csv      編號對照（有 BOM 的 UTF-8）
  towns/<地圖>.json 一座城一個檔，街上和室內放一起
```
編號給了就不能改、不能給別人用；名字、句子、位置都可以改。不要的加 `"retired": true` 留著。

| 東西 | 樣子 |
|---|---|
| NPC、物品 | `TST-001`（三個大寫字母＋三位數） |
| 選項 | `q1` 到 `q32`，同一位 NPC 裡不重複，追問用同一串數字 |
| 台詞 | `TST-001.q1`；開場 `.open`、會換的開場 `.o1`、變化 `.q1.v1`、不能說時 `.locked`、不知道時 `.unknown`、關鍵選擇 `.K1`、`.K1.a` |
| 線索、謎題、選擇、結局 | `C001`、`P01`、`K1`、`E1` |

一位 NPC：`id`、`name`、`kind`（省略是人；`thing` 物品；`animal` 動物）、`open`、`opens`、`asks`、`chat`。

| 欄位 | 意思 |
|---|---|
| `open` | 開場，每次點都說 |
| `opens` | `[{"id":"o1","when":…,"text":…}]`。每次點都由上往下比，第一個符合的**換掉** `open`；都不符合才說 `open`。假故事沒有例子，測試自己在記憶體加一位 |
| `asks[].ask`／`text` | 玩家的問句（最多 30 字）／NPC 的回答（最多 90 字） |
| `asks[].after` | 接在哪個選項後面的追問，最多兩層 |
| `asks[].when` | 什麼時候出現，沒寫就是一開始就有 |
| `asks[].gives` | 問了得到哪些線索 |
| `asks[].ends` | 只能是 `true`：問了這一題就判斷結局 |
| `asks[].variants` | 同一題在不同情況下的回答，第一個符合的換掉 `text` |
| `mood` | 可省略：`calm happy surprise shy angry sad sleepy effort yield` |
| `chat` | 自由聊天用的 `persona style start unlock locked unknown`。這四張都不做自由聊天，只讀進來檢查 |

`when`：`{ "has": ["C001"], "asked": ["q2", "TST-001.q2"], "choice": { "K1": ["a", "b"] } }`
- 同時寫的每一種**全部**要符合。`asked` 沒寫 NPC 編號就是指自己。
- `choice` 同一個選擇列兩個＝選了其中一個就算；**寫兩個以上的選擇＝每一個都要符合**。還沒做的選擇算不符合。
- 結局另外多一種 `chosen`：`{"a": 2}`＝這一輪的關鍵選擇裡選 `a` 的有 2 個以上。結局的 `when` 可以同時寫 `chosen`、`choice`、`has`，全部要符合。

結局由上往下比，第一個符合的就是；最後一個不寫 `when`，前面都不符合就是它，其他的一定要寫。旁白最多 160 字。

謎題：`id chapter question needs ordered gives text retired`，`needs` 2 到 5 條。`ordered` 省略或 false＝順序不拘。**一章可以不只一題**；`chapters.json` 的 `puzzle` 只寫那一章的大謎題。

選項要認編號，不能認問句：兩個不同的選項可能問句一模一樣、只有回答不同。

## 有兩輪
走到結局後可以從頭再走。線索要記是第幾輪拿到的：**開選項、解謎、判斷結局只算這一輪拿到的**，上一輪的手札只能看。

## 語音下載（使用者規定）
- 用到才下載：手機只拿「現在這一句」的網址；不准把語音清單、索引或整包送到手機。
- 只可提前載「下一句」或畫面上看得到的選項回答：最多 3 句、合計 100 KB、一次 1 個；靜音、背景、省流量、換圖中不載；關對話立刻取消；失敗最多重試 1 次。
- 字先出來，不等聲音。測試要數下載次數：同一網址不重複、沒搭話時 0 句。
