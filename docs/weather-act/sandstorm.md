# 沙塵暴互動

畫面模組＋測試頁＋測試，**沒接進正式流程**。沒有任何既有檔案引用它，合併後遊戲不變。設計見 `docs/weather-interact/all.md` 沙塵暴一節與中控決定（簡報分支）。

| 檔案 | 內容 |
|---|---|
| `odin-weather-sandstorm.mjs` | 牆的節奏、強風時刻表、預兆、提示、靜電、燈與泥雨 |
| `odin-weather-act.mjs` | 三種推人天氣共用：站得住的判斷、被推的動作、身上積沙 |
| `odin-gfx-weather-act.mjs` | 共用的畫法，一次畫完 |
| `tools/weather-act/` | 測試頁、截圖、重疊面積 |

## 玩家會看到

| 遠（牆到前 52 秒） | 近（到前 9 秒） | 最強（一股強風打到） |
|---|---|---|
| ![](sand-far.jpg) | ![](sand-near.jpg) | ![](sand-peak.jpg) |

- 牆最後 75 秒從 150 格外走來，最後 40 格 20 秒。到的那一刻撞退 2 格：![](sand-hit.jpg)
- 之後每 10～15 秒一股強風，一道沙的前緣掃過來，打到前 1.5 秒看得到。站著的人被推一格：![](sand-gust.jpg)
- 坐下、躲在牆後、三個人擠一起就站得住，沙從兩旁分開。身上會積沙，走十格或搖頭抖掉。兩人靠近會跳一下靜電：

| 坐下 | 抖沙 | 靜電 |
|---|---|---|
| ![](sand-sit.jpg) | ![](sand-shed.jpg) | ![](sand-spark.jpg) |

被推的動作是「滑過去、身體斜一次、站回來」，沒有受擊抖動。**它不鎖操作**：玩家一推搖桿或點地就呼叫 `reactions.moved(id)`，動作立刻讓給走路。

## 真實 ↔ 我們

影片由本機抽格看過，數字取自簡報分支 `evidence/evidence-2.md`。**我在雲端沒有看到任何一支影片的畫面**，請本機對照後再定稿。

| 來源 | 看到什麼（本機記錄） | 我們怎麼做 |
|---|---|---|
| [鳳凰城](https://www.youtube.com/watch?v=KYxe1ZAJAIc) 0:04→0:11、1:38→1:53 | 牆越推越近越高 | 每秒 2 格走來（真實約 21～30 格，放慢才看得到過程） |
| [Nest](https://www.youtube.com/watch?v=0Ilg6Oy9_AM) 0:01.5～0:22、0:43～0:52 | 整片橘黃；之後鏡頭上是泥點 | 牆裡看不到藍天；減弱期給一分鐘泥雨的雨量與水色，**測試頁沒畫雨** |
| [夜間街頭](https://www.youtube.com/watch?v=UZEM2bUxXzE) 0:13～0:37 | 路燈光暈是燈的好幾倍大 | 路燈大光暈，隨沙的濃度變大 |

前兆 → 當下 → 之後：遠處一道牆 → 天色轉橘、燈亮、陣風 → 沙退、泥雨、身上還有沙。電光跳到人身上是誇飾（強沙塵有靜電只有文字依據）；強風的間隔與推幾格是設計，不是量來的。

## 手機成本（沒在手機上量）

- 多 **1 次繪製**，最多 64 件×12 片＝4608 個頂點。等級 2、3 最多 40、20 件，**等級 4 不畫**。沒東西時一個指令都不送。
- 貼圖 0 張新的：可共用沙牆那張雜訊表（`installAct({ noise })`）；不傳就自己算一張約 85 KB。不下載。
- 24 個人時畫面多被重畫幾次（`node tools/weather-act/cost.mjs`，不含沙牆）：

| 時刻・鏡頭（24 人） | 級 | 件數 | 繪製 | 重疊面積 |
|---|---|---|---|---|
| 近・俯視 | 1 | 25 | 1 | 0.45 |
| 近・俯視 | 2 | 25 | 1 | 0.45 |
| 近・俯視 | 3 | 20 | 1 | 0.13 |
| 近・俯視 | 4 | 0 | 0 | 0.00 |
| 近・平視 | 1 | 17 | 1 | 0.43 |
| 近・平視 | 2 | 17 | 1 | 0.43 |
| 近・平視 | 3 | 17 | 1 | 0.43 |
| 近・平視 | 4 | 0 | 0 | 0.00 |
| 最強・俯視 | 1 | 46 | 1 | 1.12 |
| 最強・俯視 | 2 | 40 | 1 | 0.61 |
| 最強・俯視 | 3 | 20 | 1 | 0.26 |
| 最強・俯視 | 4 | 0 | 0 | 0.00 |
| 最強・平視 | 1 | 37 | 1 | 0.86 |
| 最強・平視 | 2 | 37 | 1 | 0.86 |
| 最強・平視 | 3 | 20 | 1 | 0.19 |
| 最強・平視 | 4 | 0 | 0 | 0.00 |

遠的時候 0 次繪製。

- 每格 CPU 只算 24 個人和一排沙的位置，沒有上傳貼圖。
- 連線：0 個新路由、輪詢、SQL。推人走現有的位置推送，流量要由伺服器端實作時量。

## 接點（給本機）

```js
const T = sandTable(e);                       // e：{ id, pos: [x, z], wind: [x, z] 往哪裡吹, ground, strength, phases }；約 1 KB，跟開始那則訊息一起給遊戲伺服器
const event = sandEvent(e, now);              // 交給 installDustWall.frame 與 dustAir，取代 odin-weather-stage.mjs 的 shaped()
reactions.push({ id, key, kind: 'knock' | 'push', at, from: [x, z], to: [x, z] }, now); // 收到「有人被推」才叫
const pose = reactions.pose(id, now);         // 畫角色時加上 slide（格）、lean（弧度）；null＝不用動
act.frame({ jobs: sandJobs({ table: T, event, now, hero, people, reactions, shed, spark, lamps, solid, calm }), now, level, performanceMode, view, proj, light, fog, depth });
```

- **伺服器推人的時刻**：牆 `hitAt(T, [x, z])` 一場一次退 2 格；第 k 股風 `gustAt(T, k, [x, z])` 推 1 格。算式：`peak + gusts[k] + 沿風向幾格 ÷ 14 秒`，上風的人先被推。照角色編號再錯開的話，畫面和推人會差那幾秒。
- `slide` 假設角色已經放到新位置。Legacy 若自己會走過去，就只用 `lean`。
- `solid(x, z)`＝不能走又不是水。`people` 用雨雪碰人那份名單（最多 24 人）。`sitting` 看角色動作。
- 積沙 `createCoat().step(people, now, rate)`，濃淡接現有的沾沙；回傳的人放進 `shed` 留 1 秒。`amount(id)` 是 0～1。
- `sandHint()` 回一句白話提示或 null。`sandAfter()` 回燈亮度、泥雨雨量、水色。
- 事件結束：`act.dispose()`、`reactions.clear()`、`sparks.clear()`、`coat.clear()`。

**還沒登記**：三支模組要加進 `tests/ops/dashboard-file-inventory.json`、`scripts/dashboard-static-files.json` 並重產清單。沒加之前 `dashboard-static-boundary.test.ts` 會紅。這次照「只新增互動模組、測試頁與測試」沒動那幾份。

## 沒做、沒驗

- 沒在真遊戲、真手機看過；沒量每格時間。
- 表情泡泡在沙裡看得到、走動時逆風的樣子，要接進遊戲才看得到。
