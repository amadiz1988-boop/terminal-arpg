# 氣象三：龍捲風、水龍捲、塵捲風、沙塵暴牆

工作單：`docs/G8L-211-weather-briefs` 分支的 `docs/cloud/weather-3-funnel.md`。這裡只有畫面和獨立測試頁，**還沒接進遊戲**：沒有任何既有檔案引用它，所以現在上線也是零下載、零請求、零畫面變化。

| 檔案 | 內容 |
|---|---|
| `ops/ro-stack/dashboard/odin-gfx-funnel.mjs` | 龍捲風、水龍捲、塵捲風；也放兩支共用的小工具（雜訊表、深度縮圖、狀態還原） |
| `ops/ro-stack/dashboard/odin-gfx-dustwall.mjs` | 沙塵暴牆，以及霧色／能見度／曝光／太陽的建議值 |
| `tools/weather-funnel/` | 測試頁、截圖、面積量測 |
| `tests/ops/odin-gfx-funnel.test.ts` | 31 個測試（含真的 WebGL2 編譯與畫圖） |

## 樣貌（390×844 直式，2 倍像素）

| | 遠 | 中 | 近 |
|---|---|---|---|
| 龍捲風 平視 | ![](tornado-far.jpg) | ![](tornado-mid.jpg) | ![](tornado-near.jpg) |
| 龍捲風 俯視 | ![](tornado-top-far.jpg) | ![](tornado-top-mid.jpg) | ![](tornado-top-near.jpg) |
| 水龍捲 平視 | ![](spout-far.jpg) | ![](spout-mid.jpg) | ![](spout-near.jpg) |
| 水龍捲 俯視 | ![](spout-top-far.jpg) | ![](spout-top-mid.jpg) | ![](spout-top-near.jpg) |
| 塵捲風 平視 | ![](devil-far.jpg) | ![](devil-mid.jpg) | ![](devil-near.jpg) |
| 塵捲風 俯視 | ![](devil-top-far.jpg) | ![](devil-top-mid.jpg) | ![](devil-top-near.jpg) |
| 沙塵暴牆 平視 | ![](wall-far.jpg) | ![](wall-mid.jpg) | ![](wall-near.jpg) |
| 沙塵暴牆 俯視 | ![](wall-top-far.jpg) | ![](wall-top-mid.jpg) | ![](wall-top-near.jpg) |

連續圖（形成→成熟→減弱→消散；最後一張是成熟期短時間內的轉動）：

![](tornado-life.jpg)
![](spout-life.jpg)
![](devil-life.jpg)
![](wall-life.jpg)
![](tornado-motion.jpg)

## 測試頁

```bash
node tools/weather-funnel/serve.mjs
```

開印出來的網址。可切種類、距離、平視／俯視、等級 1～4、讀不讀深度、強度、進度、播放。重拍全部截圖：

```bash
node tools/weather-funnel/shoot.mjs docs/weather-funnel
```

量重疊面積：

```bash
node tools/weather-funnel/cost.mjs
```

瀏覽器版本和 playwright 對不上時，用環境變數 `CHROMIUM_PATH` 指定執行檔。

## 成本

**沒有真機數字。** 下面是工作量，不是手機毫秒；「每格 1.5 毫秒以內」是照面積和取樣次數推的估計，要在 iPhone 14 Pro 上量過才算數。

| | 第 1 級 | 第 2 級 | 第 3 級（效能模式從這裡起） | 第 4 級 |
|---|---|---|---|---|
| 繪製次數 | 2 | 2 | 2 | **1** |
| 頂點：龍捲風 | 8580 | 5844 | 3630 | 1848 |
| 頂點：沙塵暴牆（上限） | 13320 | 8382 | 4464 | 1680 |
| 粒子：龍捲／水龍／塵捲／沙塵 | 150／96／48／636 | 90／58／29／389 | 45／29／14／184 | **0** |
| 紋理細節 | 兩層雜訊 | 兩層 | 一層 | 一層 |

- 貼圖：一張 128×128 雜訊表，含縮圖約 85 KB，執行時算出來，**不下載**。兩支模組各建一張。
- 深度縮圖（1/4 大小、每格搬一次）：390×844、2 倍像素時約 82,000 點，每點 2～4 位元組，約 165～330 KB。
- 每個像素最多讀 2 次雜訊＋2 次深度；只有在建築邊緣才多讀 2 次深度。
- 程式：兩支合計 48 KB，壓縮後約 20 KB，只在有事件時才需要載。

重疊面積（畫面被重畫幾次，第 1 級，`cost.mjs` 量的）：

| | 平視 遠／中／近 | 俯視 遠／中／近 |
|---|---|---|
| 龍捲風 | 0.45／1.07／2.05 | 1.32／1.91／**2.74** |
| 水龍捲 | 0.27／0.55／1.28 | 0.70／1.39／2.07 |
| 塵捲風 | 0.05／0.32／1.63 | 0.16／0.35／0.67 |
| 沙塵暴牆 | 0.45／0.97／2.00 | 1.07／1.36／1.44 |

最重的是龍捲風俯視貼近（2.74 次）：第 2～4 級是 2.53／2.18／1.82。真機先量這一格。測試把上限鎖在 2.8。

## 接點（給中控）

### 1. 什麼時候載

預設關。收到伺服器**推送**的事件才 `import()`；沒有事件就不載、不呼叫。不要為它加輪詢。預報期先呼叫一次 `prepare()`，把著色器編好，開場才不會卡一下。

### 2. 畫

`odin-gfx.mjs` 包 `EffectManager.render` 的地方（`if (!args[5]) drawWeather()`，角色之後那次）旁邊：

```js
const funnel = installFunnel({ gl, glState, WebGL }), wall = installDustWall({ gl, glState, WebGL });
// event：{ kind: 'tornado' | 'spout' | 'devil' | 'wall', pos: [x, z], ground, strength, start, end, wind: [x, z], soil? }
const o = { event, now: serverNowMs, level, performanceMode: GraphicsSettings.performanceMode,
  view: viewNow, proj: projW, height: canvas.height, depth, light, fog, center: [me.position[0] + 0.5, me.position[1] + 0.5] };
(event.kind === 'wall' ? wall : funnel).frame(o); // 回這一格畫了幾次
```

- `now` 用**伺服器時間（毫秒）**：樣子只由「事件＋現在幾點」決定，任何時候進場、重連，大家看到的都一樣，不必補歷史。
- `ground` 是地面高度，往上為正（Legacy 世界 y 往下，模組裡會換）。沙塵暴另收 `width`、`ground`。
- `light` `{dir, sun, sky}`、`fog` `{rgb, near, far}` 不給就用預設；給了會跟當時的時段一致。
- WebGL 環境換新時呼叫 `lost()`，事件結束呼叫 `dispose()`。
- `diagnostics()` 有繪製次數、粒子數、錯誤。

### 3. 深度（邊緣柔化）

不能一邊畫進去一邊讀同一張深度，所以用 `depthCopy` 搬成 1/4：

```js
const copy = depthCopy(gl);
const depth = copy.update(sceneFb, width, height, PostProcess.depthFormat(sceneFb)); // 格式要和來源一樣；搬不成回 null
```

手機上場景畫完會把深度丟掉。事件期間要在 `PostProcess.depthReaders` 加一個回 `true` 的函式（`odin-rbl-post-lazy.mjs`），結束後拿掉。這是手機多出來的頻寬，真機量測時要含進去。場景若開了多重取樣，不能直接這樣搬，要從已解析的那張取。

`depth` 給 `null` 也能畫：改靠貼地淡出和一般深度遮擋，切邊會硬一點。

### 4. 沙塵暴的空氣

```js
const air = dustAir(event, serverNowMs, [x, z]); // 沒有沙塵暴＝null
```

| 欄位 | 用在哪 |
|---|---|
| `fog.rgb / near / far`、`amount` | `applyFog` 算完後，依 `amount` 混進去；天空同一個顏色走 `setSkyAir` |
| `visibility` | 看得到幾格（牆還遠約 400，牆裡約 24） |
| `exposure` | 乘在曝光上（最暗約 0.54） |
| `sun.color / dim` | 太陽色與亮度，牆後轉暗紅；`setSkyLook` 與地面光照同一組 |

### 5. 事件長度

沙塵暴牆整場推進 320 格，速度＝320÷事件秒數：3 分鐘約每秒 1.8 格，30 分鐘會慢到看不出在動。建議一場 3～5 分鐘。龍捲風一場只移動約 44 格，長一點沒關係。

### 6. 登記（接線時要做，這個 PR 刻意沒改）

工作單規定只新增檔案，所以這兩份既有清單沒動：

1. `tests/ops/dashboard-file-inventory.json` 加 `odin-gfx-funnel.mjs`、`odin-gfx-dustwall.mjs`，`kind` 都是「前端需要」。**在加之前，`dashboard-static-boundary.test.ts` 的「classifies every dashboard file」會紅。**
2. `scripts/dashboard-static-files.json` 加同樣兩支，再執行：

```bash
node scripts/generate-dashboard-static-files.mjs --write
```

已在 main 的複本上照做一次，`dashboard-static-catalog.test.ts` 3 個都過。

### 7. 連線鐵律

這裡沒有新增路由、SSE、fetch、計時器或 Native frame；SQL 0 句。1000 人同時看也是 0 句、0 請求。事件要怎麼推由中控決定並登記。

## 真機要看的

- iPhone 14 Pro 標準畫質：龍捲風俯視貼近、沙塵暴牆推到眼前這兩格的每格時間；留深度前後的差別。
- 真實地圖上的大小：漏斗高約 46 格、塵捲風約 11 格、沙塵暴牆高 38 格寬 300 格。
- 角色站在漏斗後面、水面上的水龍捲（海面有自己的畫法，誰先畫要看一眼）。

## 參考來源

只看樣貌與尺寸，沒有複製任何程式碼或圖片；整理見 `docs/WEATHER_REFERENCE_RESEARCH.md` 第 0、4、5 節。

- 國家地理 水龍捲五階段：https://education.nationalgeographic.org/resource/waterspout/
- NOAA 天氣現象分類：https://www.noaa.gov/jetstream/synoptic/types-of-weather-phenomena
- NASA 鳳凰城沙塵暴衛星圖：https://science.nasa.gov/earth/earth-observatory/dust-storm-in-phoenix-51285/
