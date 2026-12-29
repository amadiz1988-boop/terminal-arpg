# 氣象四：海霧／港口濃霧

工作單：`docs/G8L-211-weather-briefs` 分支的 `docs/cloud/weather-4-sea-fog.md`。這裡只有畫面和獨立測試頁，**還沒接進遊戲**：沒有任何既有檔案引用它，現在上線是零下載、零請求、零畫面變化。

| 檔案 | 內容 |
|---|---|
| `ops/ro-stack/dashboard/odin-gfx-seafog.mjs` | 海霧、燈塔光錐、燈的光暈、能見度 |
| `ops/ro-stack/dashboard/odin-gfx-weather-kit.mjs` | 海霧與火山灰共用的小工具（時間、降級、雜訊表、狀態還原） |
| `tools/weather-lab/` | 測試頁與截圖工具（港口是方塊示意，沒有用任何遊戲素材） |
| `tests/ops/odin-gfx-seafog.test.ts` | 14 個測試（含真的 WebGL2 編譯與畫圖） |

## 樣貌（390×844 直式）

每張由左到右：沒有霧、灌入、最濃、由上往下散。

| | 平視 | 俯視 |
|---|---|---|
| 白天 | ![](day-pier.jpg) | ![](day-top.jpg) |
| 清晨 | ![](dawn-pier.jpg) | ![](dawn-top.jpg) |
| 夜晚 | ![](night-pier.jpg) | ![](night-top.jpg) |

一場的連續變化（灌入前緣→最濃→散）：

![](life.jpg)

流動（同一場，每張隔 4 秒）：

![](motion.jpg)

燈塔（白天、清晨、夜晚兩個時刻）：

![](light.jpg)

近看、城裡：

![](near.jpg)
![](town.jpg)

第 1、3、4 級（前三張白天城裡，後三張夜晚碼頭）：

![](level.jpg)

## 測試頁

```bash
node tools/weather-lab/serve.mjs
```

重拍全部截圖：

```bash
node tools/weather-lab/shoot.mjs seafog docs/weather-seafog
```

瀏覽器版本和 playwright 對不上時，用環境變數 `CHROMIUM_PATH` 指定執行檔。

## 成本

**沒有真機數字。** 下面是工作量，不是手機毫秒。估計第 1 級在 iPhone 14 Pro 約 1～2 毫秒（照「全畫面一次、每點讀 2 次圖」推的），要在真機量過才算數。

| | 第 1 級 | 第 2 級 | 第 3 級（效能模式從這裡起） | 第 4 級／沒有深度 |
|---|---|---|---|---|
| 霧的畫法 | 全畫面一次 | 全畫面一次 | 全畫面一次 | 兩片水平霧＋一片直立霧簾 |
| 繪製次數（白天／晚上） | 1／2 | 1／2 | 1／2 | 1／2 |
| 每點讀圖 | 2（深度、霧圖） | 2 | 2 | 1 |
| 前緣捲動 | 有 | 有 | 無 | 無 |
| 燈的光暈（燈塔另算） | 7 | 4 | 0 | 0 |

- 霧的厚度與前緣都用現成的積分式算，**沒有一步一步走的迴圈**，所以成本不會跟著濃度或距離變大。
- 畫面被重畫的次數：白天最多 1.01 次，晚上含光錐不到 1.9 次。測試有鎖上限。
- 貼圖：一張 256×256 霧圖，含縮圖約 0.35 MB，執行時算，**不下載**。在雲端主機算一次約 48 毫秒（不是手機數字），所以要在預報期先 `prepare()`。
- 深度縮圖由接的人提供，1/2 大小時約 1.3 MB（第 4 級不需要）。
- 程式：兩支合計 28 KB，壓縮後約 12.6 KB，只在有事件時才需要載。

## 接點（給中控）

### 1. 什麼時候載

預設關。收到伺服器**推送**的事件才 `import()`，不要為它加輪詢。預報期先呼叫一次 `prepare()`，開場才不會卡一下。

### 2. 畫

`odin-gfx.mjs` 包 `EffectManager.render` 的地方（`if (!args[5]) drawWeather()`，角色之後那次）旁邊：

```js
const seafog = installSeafog({ gl, glState, WebGL });
seafog.frame({
  event: { pos: [x, z], ground, strength, start, end, wind: [x, z] }, // wind 是「海→陸地」的方向
  now: serverNowMs, level, performanceMode: GraphicsSettings.performanceMode,
  view: viewNow, proj: projW, depth, light, night, center: [主角 x, 主角 z],
  beacon: { pos: [222, 24.5, 121.5], colour }, lamps, // 艾爾貝塔燈塔；座標請用真畫面確認
}); // 回這一格畫了幾次
```

- `now` 用**伺服器時間（毫秒）**：樣子只由「事件＋現在幾點」決定，任何時候進場、重連，大家看到的都一樣。
- `pos` 放在碼頭邊；霧從外海 90 格灌進來，最遠進陸地 85 格。
- `ground`、`beacon.pos[1]` 都是往上為正（Legacy 世界 y 往下，模組裡會換）。
- `center` 給了，主角身邊會讓開約 6 格，看得到自己。
- `lamps` `[{ pos, size, colour }]` 可以接既有的燈清單；不給就只有燈塔。
- WebGL 環境換新時呼叫 `lost()`，事件結束呼叫 `dispose()`。
- `seafogVisibility(event, now, [x, z])` 回這裡看得到幾格，給跑馬燈用；沒有霧回 `null`。

### 3. 深度

用 PR #1105 的 `depthCopy(gl, 2)` 搬成 1/2 大小，每格一次。手機上場景畫完會把深度丟掉，事件期間要在 `PostProcess.depthReaders` 加一個回 `true` 的函式，結束後拿掉；這是多出來的頻寬，真機量測要含進去。場景開了多重取樣時，要從已解析的那張取。給 `null` 也能畫，自動走霧片。

### 4. 要先決定或確認的

- 事件期間請關掉原本的天氣霧（`applyFog`），不然會疊兩層。
- 海面若不寫深度，霧會照海底的距離算，海上會濃一點。
- 角色若不寫深度，會照他後方的地面算霧，看起來會比實際位置淡白。
- 建議一場 5 分鐘左右；測試頁就是用 5 分鐘。

### 5. 登記

兩支新模組已登記在 `scripts/dashboard-static-files.json`（並用產生腳本重產 `dashboard-static-files.mjs`）與 `tests/ops/dashboard-file-inventory.json`。只是可以被下載，沒有人會去下載它。

### 6. 連線鐵律

沒有新增路由、SSE、fetch、計時器或 Native frame。1000 人同時看：SQL 0 句、請求 0 次、0 位元組。事件怎麼推由中控決定並登記。

## 真機要看的

1. 第 1 級、最濃、平視碼頭：開關前後每格差幾毫秒（含深度縮圖）。
2. 夜晚燈塔光束掃過鏡頭正面那一刻。
3. 主角站在霧裡，腳邊與身體的霧接得自不自然。

## 參考來源

- 樣貌：`docs/WEATHER_REFERENCE_RESEARCH.md` 第 2 節，NASA／NOAA GOES 看霧灌進胡安德富卡海峽：<https://science.nasa.gov/earth/earth-observatory/fog-fills-the-strait-of-juan-de-fuca-90356>
- 高度衰減霧用積分式算是通用的公開作法；程式全部自己寫，沒有複製別人的程式碼、圖片或聲音。
