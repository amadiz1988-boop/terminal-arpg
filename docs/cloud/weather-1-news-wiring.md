# 氣象一：接點說明（排程、跑馬燈與語音、小地圖標示）

工作單：分支 `docs/G8L-211-weather-briefs` 的 `docs/cloud/weather-1-news.md`。這份寫中控接上去要改哪裡；**目前沒有任何既有程式載入這些檔，線上畫面、下載、請求零變化**。

| 檔案 | 用途 |
| --- | --- |
| `odin-weather-events.mjs` | 排程與播報內容（純函式，輸入伺服器時間） |
| `odin-weather-spots.mjs` | 地名對地圖的表、21 種現象、49 句台詞（與台詞庫逐字相同） |
| `odin-weather-news.mjs`、`.css` | 跑馬燈與語音 |
| `odin-weather-marks.mjs` | 小地圖標示與圖示（純函式） |
| `scripts/weather-events-report.mjs` | 印出統計、停用台詞、待補座標：`node scripts/weather-events-report.mjs 2026-12-29 30` |

## 1. 開關（伺服器設定推下來）

`ops/ro-stack/dashboard.mjs` 有兩處寫 `npcChat: npcChat.capability()`（`pushedChatCapabilities` 與 `GET /api/social`），兩處都在旁邊加：

```js
weather: { on: true, voice: true, index: '/weather-voice/index.json' },
```

- 值從伺服器設定檔讀一次放記憶體，不查 DB。它跟著既有的 `social` 推送走，不新增路由、事件或計時器。
- 沒有這個欄位、或 `on` 不是 `true`＝關。`voice: false`＝全服只跑字。`index` 只收自己網站的路徑，其他一律當沒有語音。
- 要做到「改設定不用玩家重新整理」：改完之後對在線的人重推一次 capabilities（既有的 social 推送）。

前端 `app.js` 收到 `chatCapabilities = data.capabilities` 之後：

```js
let weatherNews = null;
function applyWeather(raw) {
  if (!raw?.on) { weatherNews?.set(null); return; }                 // 關：連檔案都不載；開過就收乾淨
  import('./odin-weather-news.mjs').then(m => { weatherNews ??= m.createWeatherNews(); weatherNews.set(chatCapabilities?.weather); })
    .catch(error => console.warn('Weather news unavailable', error));
}
```

- 要在收到第一包狀態（`globalThis.roServerTime` 有值）之後才呼叫，不然會先用裝置時鐘算。
- 登出、回登入頁時呼叫 `weatherNews?.stop()`。

## 2. 語音檔

同站靜態路徑，例如 `/weather-voice/index.json`，格式照工作單；`audio`、`timing` 是相對索引的路徑。音檔由私人倉庫提供，公開倉庫不放。

- 主播順序＝索引裡 `voice_id` 第一次出現的先後；第 `host` 位就是那一位。要 7 位、每句順序一致，換順序全服一起換。
- `timing.text` 必須和台詞一字不差、`starts` 的個數等於字數（用 `[...text].length` 數），對不上就只跑字。
- 建議給 `Cache-Control: public, max-age=…`；全服同一秒會要同一個檔（見第 6 節）。
- 台詞庫的句子改了，`odin-weather-spots.mjs` 的 `LINES` 要一起改，測試會比對。

## 3. 小地圖標示

```js
import { markPoint, marksAt, pressMark } from './odin-weather-marks.mjs';
const marks = marksAt(serverNow(), map);   // 發布後到解除前；不給 map＝全世界
```

- `odin-minimap.mjs` 的圖是 128×128、把長邊塞滿、短邊置中。它的 `draw(at)` 已經有 `startX`、`startY`、`f`，標示位置是 `startX + (x + 0.5) * f`、`startY + SIZE - (y + 0.5) * f`；放大時和怪物點同一個算法。
- `markPoint({x, y}, cells)` 給「剛好填滿整張圖」的畫面用（地圖情報、世界地圖）。
- 標示只在事件換階段時才會變，跟著小地圖原本每秒一次的重畫走就好，不要另開計時器。
- 點擊：`pressMark(mark, serverNow(), ({ map, x, y }) => …)`。第三個參數接現有的移動指令（要走伺服器受理那條）；沒給就什麼都不做、回 `false`。傳出去的是觀看點，不是事件中心。

## 4. 舞台（特效）

```js
const { current } = eventsAt(serverNow());
for (const e of current) if (e.map === 現在的地圖) 畫(e.kind, e.focus ?? { x: e.x, y: e.y }, e.radius, intensityAt(e, serverNow()));
```

- `intensityAt` 是 0～1（已乘強度）。警戒一開始就有 0.3 以上，所以高峰前 10 分鐘那則（黃、橘、紅）說「出現」時真的看得到；天象奇觀和藍色的「正在發生」在高峰開始那一刻播。
- `focus` 是海上的位置（浪、水龍捲本身），`x, y` 是岸上站得到的點。**艾爾貝塔的 `focus` 要中控用真畫面確認。**
- 颱風的瘋狗浪在 `rogueAt` 打上來，播報用同一個時刻。
- 薑餅城外（`xmas_fild01`）平常永遠下雪、斐揚等地可能正在下雨：極光、流星雨、日蝕、血月的時候，舞台要自己把那裡的雲雨壓下去。排程已優先挑晴天，但不保證。
- 查詢很便宜：同一輪（4 小時）只算一次，之後是查表。每格呼叫 `intensityAt` 可以，`eventsAt` 一秒一次就夠。

## 5. 時間怎麼排

- 現實每 4 小時一輪，每輪 1 大 2 小，從預報到解除都落在自己那一輪裡，所以同時最多就是 1 大 2 小。大型 7 種每 28 小時各輪到一次；小型 14 種也是，那一輪條件不合（例如沒下過雨就沒有彩虹）就換別種。
- 「今晚」「今晚八點」照**遊戲時刻**判斷（一天＝現實 2 小時，畫面上的日夜就是照它走）。如果要改成現實晚上八點，改 `lineFits` 一處。
- 沒有合適錄音的那一則只跑字，不拿別的地方的錄音頂替。
- 高峰中另外多播：颱風的瘋狗浪一則、吉芬日蝕「全食」一則（台詞說的是正在全食，放在別的時候就不對）。

## 6. 成本（N=1000 人）

| 項目 | 數字 |
| --- | --- |
| SQL | 0 句 |
| API、SSE、Native | 不新增；開關是既有 `social` 推送多約 60 位元組 |
| 計時器 | 每人一顆，睡到下一則（最長 10 分鐘，醒來只算時間）；背景分頁不排 |
| 語音靜態檔 | 只在輪到那一句時讀。30 天 1665 則、1219 則有語音，平均約 35 分鐘一則；每則 1 個時間表＋1 個音檔，索引每次開頁讀一次 |
| 同一秒的下載 | 1000 人同時要同一個檔。以一句 60～100 KB 估（實際大小要等私人倉庫的檔）約 60～100 MB，**建議放 CDN 或給長快取** |
| 跑馬燈繪製 | 播放時每秒最多改 10 次字與一個 `transform`，沒有每格迴圈。戰鬥畫面上的細條不用模糊；一般頁面的玻璃沿用登入頁的霧面材質，面積約 378×36（直式）、374×30（橫式），一則約 20～40 秒 |

真手機的發熱與幀數沒有量，要在 iPhone 14 Pro 上驗。

## 7. 待補與停用

**待補座標（不會排到）**

| 地名 | 地圖 | 座標 | 缺什麼 |
| --- | --- | --- | --- |
| 龜島 | `tur_dun01` | (213, 75)、(114, 133) | 站得到，但 `odin-sea.mjs` 沒有這張圖的海，天氣也把它當室內。補好海之後把 `todo` 拿掉，5 句龜島台詞就會用到 |
| 薑餅城 | `xmas` | 無 | 倉庫沒有這張圖的可走格，雲端驗不了。目前「薑餅城」都排在城外 `xmas_fild01` |

**停用台詞**：第 21 句（諾可羅德是熔岩洞窟，沒有天空）、第 28 句（汶巴拉是叢林，不下雪）、第 30 句（汶巴拉不會有極光）。

台詞寫「姜餅城」、遊戲地圖名是「薑餅城」。錄音照台詞念，跑馬燈念到的那句顯示台詞原文，其他地方顯示「薑餅城」。

## 8. 畫面

一般狩獵（直式）／點開全文／全螢幕狩獵細條：

![直式](weather-1-news/portrait-hunt.png)
![直式點開](weather-1-news/portrait-open.png)
![直式全螢幕](weather-1-news/portrait-immersive.png)

橫式一般／全螢幕（綠色底是測試用的假畫面）：

![橫式](weather-1-news/landscape-hunt.png)
![橫式全螢幕](weather-1-news/landscape-immersive.png)

## 2026-12-29 改的規則（以這一節為準）

- 一件事只播「預告」（發布時）與「正在發生」（畫面看得到時）兩種，每種每支手機最多一次（`localStorage` 的 `g8l-weather-heard`）；結束、解除不播。收尾語（47、48 句）接在這兩種後面。
- 頁面剛打開、回到前景、鬧鐘到了，都只問 `noticesNow(現在)`：進行中就播正在發生、預告期就播預告、結束的沒有。背景不播也不排鬧鐘；不推播、不輪詢。
- 不是天氣的觀賞事件（大船、飛空艇）：`odin-weather-spots.mjs` 的 `SHOWS` 加一筆（種類、地點與觀賞點、時刻、各階段台詞、圖示），排程、播報、地圖標示、飛過去都會跟著有；`on: true` 才排。同地有黃色以上警報時天氣優先，只播延誤／停飛那一句。畫面另外接。

## 2026-12-29 晚：野外的「飛到現場看」

- 飛去哪由 `odin-weather-spots.mjs` 的 `visitOf(event)` 決定：`{ map, at: [x, y], action }`。城鎮＝自己的觀賞點、`action: 'town'`（彩虹橋回城那條路）。
- 野外查 `WILD_VIEWS[野外地圖]`，現在是空的：只播報、不出按鈕。觀賞區（`g211-view-spot`）做好後填一筆，並在 `app.js` 的 `weatherPage` 加同名的動作 `(to, scene) => …` 就會出現按鈕；「回去繼續狩獵」照 `to.map` 判斷，不用另外改。
- 龍捲風、水龍捲已接 #1116：捲著東西與怪物飛（`odin-gfx-funnel-debris.mjs`）、天色跟著壓暗（`stormWeather`）。場上真的怪物只改「畫的時候」的位置，頭目、有主人、三秒內被打的不捲。
