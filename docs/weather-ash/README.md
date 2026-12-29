# 氣象五：火山灰

工作單：`docs/G8L-211-weather-briefs` 分支的 `docs/cloud/weather-5-volcanic-ash.md`。這裡只有畫面和獨立測試頁，**還沒接進遊戲**：沒有任何既有檔案引用它，現在上線是零下載、零請求、零畫面變化。

| 檔案 | 內容 |
|---|---|
| `ops/ro-stack/dashboard/odin-gfx-ash.mjs` | 灰柱、灰柱裡的閃電、落灰、天色與蒙灰的數值、火山在哪 |
| `ops/ro-stack/dashboard/odin-gfx-weather-kit.mjs` | 與海霧共用的小工具（海霧的 PR 帶進來的） |
| `tools/weather-lab/ash.*` | 測試頁（方塊示意，沒有用任何遊戲素材） |
| `tests/ops/odin-gfx-ash.test.ts` | 20 個測試（含真的 WebGL2 編譯與畫圖） |

## 樣貌（390×844 直式）

每張由左到右：沒有火山灰、噴發、最濃、褪去（灰還積著）。

| | 遠（朱諾看諾可羅德，約 400 格） | 近（火山那張野外） | 俯視 |
|---|---|---|---|
| 白天 | ![](day-far.jpg) | ![](day-near.jpg) | ![](day-top.jpg) |
| 夜晚 | ![](night-far.jpg) | ![](night-near.jpg) | ![](night-top.jpg) |

清晨，以及太陽轉暗紅：

![](dawn-far.jpg)
![](sun.jpg)

一場的連續變化、翻滾（每張隔 2.5 秒）：

![](life.jpg)
![](motion.jpg)

閃電一次的過程（前一刻、亮起、變暗、快沒了，共 0.4 秒）：

![](flash.jpg)

菲音斯遠眺托爾火山；艾音布羅克附近沒有火山，只降灰、不畫灰柱：

![](veins.jpg)
![](only.jpg)

俯視拉近（沒有、開始落、最濃、褪去）、第 1～4 級：

![](close.jpg)
![](level.jpg)

## 哪些地圖有灰柱

方位和距離用 `public/ro/client/world-map/positions.json` 的世界地圖座標算，不是手填：

- **諾可羅德**：入口在 `yuno_fild03` 西側（38, 146）。看得到的是朱諾和附近野外。
- **托爾火山**：在 `ve_fild03`。看得到的是菲音斯和附近野外。
- 離火山約 950 格以外就只降灰。艾音布羅克、普隆德拉、艾爾貝塔、吉芬都沒有灰柱。

呼叫 `plumeOf(這張地圖在 positions.json 的那一筆)`；回 `null` 就是只降灰。模組不畫山，灰柱底部沒進地平線的霾裡。

## 測試頁

```bash
node tools/weather-lab/serve.mjs
```

印出來的網址把 `seafog.html` 換成 `ash.html`。重拍全部截圖：

```bash
node tools/weather-lab/shoot.mjs ash docs/weather-ash
```

瀏覽器版本和 playwright 對不上時，用環境變數 `CHROMIUM_PATH` 指定執行檔。

## 成本

**沒有真機數字。** 下面是工作量，不是手機毫秒。估計第 1 級在 iPhone 14 Pro 約 1 毫秒以內（面積小、每點讀 3 次圖），要在真機量過才算數。

| | 第 1 級 | 第 2 級 | 第 3 級（效能模式從這裡起） | 第 4 級 |
|---|---|---|---|---|
| 繪製次數（有灰柱／只降灰） | 2／1 | 2／1 | 2／1 | 2／1 |
| 灰柱頂點 | 12240 | 7728 | 4080 | 2304 |
| 灰片（最濃時） | 1500 | 900 | 440 | 160 |

- 蓋到的面積（畫面被重畫幾次，第 1 級、最濃）：遠 0.26、近 0.43、菲音斯 0.11、只降灰與俯視 0.01。測試把上限鎖在 0.8。
- 每點讀圖：灰柱 3 次（12/29 加一層大團，邊緣改成碎煙）、灰片 0 次。灰柱每個頂點要讀 12 次雜訊圖（算翻滾後的法線），這是主要的頂點成本，真機要看。
- 俯視看不到天空，灰柱不畫。
- 貼圖：一張 128×128 雜訊圖，含縮圖約 85 KB，執行時算、**不下載**，雲端主機算一次約 16 毫秒。
- 不需要深度縮圖，所以比海霧省。
- 程式壓縮後約 9 KB，加上共用工具 4.4 KB。

## 接點（給中控）

### 1. 什麼時候載

預設關。收到伺服器**推送**的事件（#1104 的 `ashfall`）才 `import()`，不要為它加輪詢。預報期先呼叫一次 `prepare()`。

### 2. 畫

`odin-gfx.mjs` 包 `EffectManager.render` 的地方（`if (!args[5]) drawWeather()`）旁邊：

```js
const ash = installAsh({ gl, glState, WebGL }), plume = plumeOf(worldMapRow); // 換地圖時算一次
ash.frame({
  event: { pos: [x, z], radius, ground, strength, start, end, wind: [x, z] }, // wind 是灰往哪飄；諾可羅德的台詞說往西＝[-1, 0]
  now: serverNowMs, level, performanceMode: GraphicsSettings.performanceMode,
  view: viewNow, proj: projW, height: canvas.height, light, night, center: [主角 x, 主角 z],
  plume, middle: [地圖寬 / 2, 地圖高 / 2],
}); // 回這一格畫了幾次
```

- `now` 用**伺服器時間（毫秒）**：任何時候進場、重連，大家看到的都一樣，閃電也同一刻亮。
- `radius` 有給時，離事件地點 0.8～1.6 倍半徑之間慢慢變淡；想讓整張地圖都降灰就不給。
- WebGL 環境換新時呼叫 `lost()`，事件結束呼叫 `dispose()`。

### 3. 天色、太陽、蒙灰

```js
const air = ashAir(event, serverNowMs, [主角 x, 主角 z], night); // 沒有火山灰＝null
```

| 欄位 | 用在哪 |
|---|---|
| `fog.rgb / near / far`、`amount` | 同 #1105 的 `dustAir`：依 `amount` 混進 `applyFog` 與天空 |
| `exposure` | 乘在曝光上（白天最暗 0.76，夜裡少壓） |
| `sun.color / dim` | **天上那顆太陽**：暗紅 |
| `light.sun / sky` | 照在東西上的陽光、天光各乘多少；不能用太陽那個紅，否則灰會變成褐色 |
| `coat.rgb / amount` | 地面、屋頂蒙灰，配下面那段著色器 |

蒙灰要在地面與模型的著色器裡加一行（打光前）。這樣不用多畫一次全畫面，也不會蓋到角色：

```glsl
uniform vec4 uCoat; // (coat.rgb, coat.amount)；沒有火山灰時 amount = 0，顏色完全不變
c = ashCoat(c, 法線往上的成分, 這一點的雜訊 0～1, uCoat); // 本體是 ASH_COAT_GLSL
```

測試頁用的就是這一段。

### 4. 建議

- 一場 5 分鐘以上；測試頁是 5 分鐘。灰最後 2 成時間慢慢褪掉。
- 閃電只在灰柱裡，兩次至少隔 1.4 秒，一次 0.4 秒、只亮一下；沒有聲音。

### 5. 登記

已登記在 `scripts/dashboard-static-files.json`（用產生腳本重產）與 `tests/ops/dashboard-file-inventory.json`。

### 6. 連線鐵律

沒有新增路由、SSE、fetch、計時器或 Native frame。1000 人同時看：SQL 0 句、請求 0 次、0 位元組。事件怎麼推由中控決定並登記。

## 真機要看的

1. 灰柱最近、最濃時每格多幾毫秒（頂點讀圖是重點）；太重就把第 1 級改用第 2 級的網格。
2. 灰柱底部和遊戲真的地平線接得自不自然；測試頁的地平線是平的。
3. 夜晚閃電的亮度會不會太亮。

## 已知限制

- 灰柱是單層半透明網格，開始散掉時，前後兩段重疊的地方可能看到隱約的接縫。
- 灰片不軟化邊緣，穿過牆面時是硬切；片很小，看不太出來。

## 參考來源

- 樣貌：`docs/WEATHER_REFERENCE_RESEARCH.md` 第 6 節。
  - USGS Kīlauea 灰柱：<https://www.USGS.gov/media/images/lava-fountains-and-ash-plume-kilaueas-southwest-rift-zone-fissure-eruption-june-3>
  - USGS Parícutin 灰柱：<https://www.usgs.gov/media/images/ash-plume-paracutin-volcano-mexico-sometime-during-1946-1948>
  - NASA Cleveland 灰柱衛星圖：<https://science.nasa.gov/earth/earth-observatory/ash-plume-from-the-cleveland-volcano-1205>
- 諾可羅德在朱諾東南、入口在 yuno_fild03（38, 146）：<https://breezewiki.discard.no/ragnarok/wiki/Nogg_Road>
- 托爾火山在菲音斯第 3 張野外：<https://irowiki.org/wiki/Vein>
- 程式全部自己寫，沒有複製別人的程式碼、圖片或聲音。
