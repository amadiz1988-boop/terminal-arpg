# 氣象三：龍捲風、水龍捲、塵捲風、沙塵暴牆

工作單：`docs/G8L-211-weather-briefs` 分支的 `docs/cloud/weather-3-funnel.md`。這裡只有畫面和獨立測試頁，**還沒接進遊戲**：沒有任何既有檔案引用它，所以現在上線也是零下載、零請求、零畫面變化。

| 檔案 | 內容 |
|---|---|
| `ops/ro-stack/dashboard/odin-gfx-funnel.mjs` | 龍捲風、水龍捲、塵捲風；也放兩支共用的小工具（雜訊表、深度縮圖、狀態還原） |
| `ops/ro-stack/dashboard/odin-gfx-dustwall.mjs` | 沙塵暴牆，以及霧色／能見度／曝光／太陽的建議值 |
| `ops/ro-stack/dashboard/odin-gfx-vortex.mjs` | 被捲進去之後的漩渦裡面（獨立小場景，演的時候外面的地圖不用畫） |
| `ops/ro-stack/dashboard/odin-gfx-funnel-path.mjs` | 會走的路線、吸力、給伺服器的那一筆、藍青電弧的時刻（純算式） |
| `ops/ro-stack/dashboard/odin-wild-mobs.mjs`、`odin-wild-spawns.mjs` | 當地的野外怪；出怪表由 `scripts/build-wild-spawns.mjs` 產生 |
| `ops/ro-stack/dashboard/odin-gfx-funnel-debris.mjs` | 被捲進去的怪物與東西（配合龍捲風、水龍捲、塵捲風），以及真怪物的 `lift` |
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

## 捲進去的東西

怪物：被吸著在地上滑 → 離地繞圈，越升越高、圈越大、一直翻 → 從上面甩出去淡掉，或落地彈一下。沒有怪物的地圖捲程式畫的小物，依 `theme` 換：

| theme | 近處的大件 | 其他 |
|---|---|---|
| `meadow` | 木桶、柵欄、木板、樹枝 | 葉子、碎木 |
| `desert`（塵捲風預設） | 風滾草、仙人掌、石頭 | 碎石、布片 |
| `town` | 招牌、木箱、布棚 | 瓦片、帽子 |
| `sea`（水龍捲預設） | 魚、浮木、木桶 | 水花 |
| `snow` | 雪塊、樹枝 | 碎雪 |

件數（怪物／大件／中件／碎屑／貼地塵線）：第 1 級 5／5／14／90／64，第 2 級 4／4／10／56／40，第 3 級 3／3／6／26／20，第 4 級 2／3／0／0／0。場上有怪物時大件最多 2 件。

沒有下載任何圖：小物是程式做的低面數模型。怪物圖由外面傳進來，本模組不碰怪物真正的位置、血量、掛機。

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

捲進去的東西另加：繪製 2 次（第 4 級 1 次），第 1 級約 5,400～10,700 個頂點，主程式每格約 0.08 毫秒（桌機，僅供參考）。先畫實心的、再畫漏斗、最後畫一次半透明的塵線與碎屑，所以轉到後面的真的會被塵壁蓋住。

重疊面積（畫面被重畫幾次，第 1 級，含捲進去的東西，`cost.mjs` 量的）：

| | 平視 遠／中／近 | 俯視 遠／中／近 |
|---|---|---|
| 龍捲風 | 0.46／1.08／2.10 | 1.22／1.82／**2.78** |
| 水龍捲 | 0.27／0.56／1.34 | 0.73／1.41／2.10 |
| 塵捲風 | 0.05／0.33／1.59 | 0.17／0.37／0.71 |
| 沙塵暴牆 | 0.45／0.97／2.00 | 1.07／1.36／1.44 |

場地外觀定案後的成本（12/30，本機 Arc A750、390×844 兩倍像素、當時還有別的工作在跑，每種取最快一次，單位毫秒；安靜時段和手機都還沒重量）：

| 站在幾格外 | 沙漠 舊外觀／省法前／現在 | 草原 舊外觀／省法前／現在 |
|---|---|---|
| 20.4 | 0.26／0.63／0.54 | 0.12／0.27／0.35 |
| 5.3 | 0.24／0.53／0.57 | 0.18／0.66／0.53 |
| 4.4 | 0.34／0.80／0.79 | 0.31／0.73／0.61 |

現在比舊外觀多 0.24～0.45。省法：土地顏色每 0.25 秒才重讀、柱身背面不送、被柱身擋住與已經淡掉的塵裙先丟，畫面不變。
試過把柱身和塵裙先畫到半解析度小畫布再貼回來：六個角度平均只再省 0.03，草原 4.5 秒那格反而多 0.05，柱身邊緣還會出現一條條硬邊，所以沒採用。

最重的是龍捲風俯視貼近（2.78 次）：第 2～4 級是 2.61／2.21／1.81。為了把捲進去的東西也算在 2.8 以內，第 1 級的塵團上限從 0.6 降到 0.5。真機先量這一格。測試把上限鎖在 2.8。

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

### 2.5 捲進去的東西

```js
const debris = installDebris({ gl, glState, WebGL }), lift = createLift();
// 畫：把漏斗包在裡面（順序是 實心 → 漏斗 → 半透明）
debris.frame({ ...o, theme: 'meadow', groundAt: (x, z) => 地面高度, mobs: { tex, list: [{ w, h, frames: [[u0, v0, u1, v1]], fps }] } }, () => funnel.frame(o));
// 真怪物：畫牠之前問一次，只改這一次畫的位置，畫完馬上還原
const d = lift.lift({ id, x, z, ground, boss, owner, hitAt }, serverNowMs, event); // null＝不用動；否則 { x, y, z, roll, squash }
```

- `event.id` 要給：同一個 id、同一刻，每個人看到同樣的東西在同樣的地方。
- `mobs` 沒給或是空的＝這張圖沒有怪物，改捲大件小物。`list` 的順序要固定（例如照怪物編號排），不然每個人看到的種類會不同。
- `lift` 給場上真的怪物：靠近的被捲走一圈再平順放回原位；頭目（`boss`）、有主人（`owner`）、剛被打（`hitAt`，伺服器毫秒）不捲，捲到一半被打半秒內放回。換地圖或事件結束呼叫 `lift.clear()`。
- 海面上 `ground` 與 `groundAt` 都給**水面**高度，不是海底。
- `groundAt` 加上這一刻的浪高，水龍捲底部的噴霧與白沫就會跟著浪起伏（取中心與四邊 6 格共五點）；只給平的水面也能用，只是不會起伏。新海面直接用 `sea.height(x, z, 迎浪幾成)`（`odin-sea.mjs`；外海 1、碼頭邊約 0.58；沒有新海面＝null，當成平的）。
- 著色器裡「是不是水面」（`uC.w`）不要寫進地面盤比深度的那個 `if`：Arc A750 的驅動會讓整個顯示環境中斷，用乘的就沒事（12/29 逐項二分過）。
- 預報期先呼叫 `debris.prepare(theme, kind)`。

### 2.6 天色壓暗與雲底高度（一定要接）

漏斗頂端畫了一片旋轉的低雲底，晴天時會像一塊雲孤零零掛在藍天裡，所以事件期間天空要一起變陰：

```js
const storm = funnelSky(event, serverNowMs); // { dark, base }；沒有事件、塵捲風＝null（天空不變）
env.weather = stormWeather(env.weather, storm); // 雲量加到陰天、太陽剩四成；雨雪霧風不動
```

| 參數 | 意思 | 要改的話 |
|---|---|---|
| `dark` | 天色壓暗幾成（0～1），前一成時間慢慢暗、最後一成多慢慢亮回來。龍捲風最暗 1、水龍捲 0.75 | `event.dark` |
| `base` | 雲底的絕對高度，就是漏斗頂端。預設離地 46 格（水龍捲 44）×大小 | `event.base`（離地幾格） |

- `stormWeather` 之後照原本的路走：`skyLookOf` 會自己換成陰天照片，地面光、影子一起變暗。`light` 也要用變暗後的，漏斗才不會比天空亮。
- 天空照片換張要 6 秒，預報期就先開始套。
- 改 `event.base` 會連東西飛多高一起改，所以要放在事件裡推給所有人，不要各自算。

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

1. `tests/ops/dashboard-file-inventory.json` 加 `odin-gfx-funnel.mjs`、`odin-gfx-funnel-debris.mjs`、`odin-gfx-dustwall.mjs`，`kind` 都是「前端需要」。**在加之前，`dashboard-static-boundary.test.ts` 的「classifies every dashboard file」會紅。**
2. `scripts/dashboard-static-files.json` 加同樣三支，再執行：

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

## 真實量測（2026-12-29，只看不下載；畫面裡用尺格量）

| 影片 | 時間點 | 量到的 |
|---|---|---|
| 坎坡 2010-05-31（ChaseTheSky）<https://www.youtube.com/watch?v=E_xAP9dL0_E> 全程 14 分鐘 | 62～143 秒 | 成形：底寬 1～3、腰 6、頂 13（畫面寬的 %）＝頂是底的 4 倍以上；整根往一邊斜 30～45 度，下段彎回來近乎垂直 |
| 同上 | 197／251／278 秒 | 變粗：底 5→2→8、腰 13→14→14、頂 22→20→19；塵土底盤寬 22＝漏斗底的 2.7 倍，高約看得見的五分之一 |
| 同上 | 305～332 秒 | 成熟、煙囪管：底 10～12、腰 13～17、頂 15～16；左側鼓一個包，8 秒往上爬約看得見高度的兩成 |
| 同上 | 311～322 秒（每秒一格、程式抓左右邊緣） | 同一高度的寬度 8.8→13.8→9.7，約 10 秒一個來回（±22%）；較低一點的高度晚 1～2 秒，底部只動 ±10% |
| 同上 | 548～695 秒 | 消散：下半截先不見，剩雲底一根錐越來越淡，約 150 秒 |
| 拉勒米 2018-06-06（James Hammett，車頂鏡頭）<https://www.youtube.com/watch?v=S_N-mnINp1Q> | 11～31 秒 | 從雲底垂到地面約 20 秒 |
| 同上 | 35～67 秒 | 底 3、腰 5、雲底處 11～14＝1：4～5；上面偏一側約 18 度 |
| 同上 | 121～125 秒 | 塵柱兩頭寬中間細（腰約是底的六成） |
| 錫姆拉 2015-06-04（captivemotionfilmtv）<https://www.youtube.com/watch?v=hiSqbIlm8vQ> | 36～54 秒 | 鼓包從三成高爬到看不見，約 12 秒；鼓處比上面的腰寬 1.3 倍，底部收成尖 |
| 同上 | 205～230 秒 | 塵土底盤寬是漏斗底的 4～4.5 倍，偏在走過來的那一側 |
| 凱蒂 2016-05-09（Weather Beat）<https://www.youtube.com/watch?v=c30fzfrEWdQ> | 33～159 秒 | 錐型：雲底處是底的 5～7 倍 |
| 同上 | 229～383 秒 | 變繩約 150 秒：中段先細、折彎、斷成兩截，底下還留一團塵 |
| 凱蒂多渦（Oklahoma Weather Couple）<https://www.youtube.com/watch?v=T5Et2iIzdgI> | 27～59 秒 → 63 秒 | 剛成形是 2～3 根細的互相繞，約 35 秒後合成一根粗楔 |

文字資料：[NWS 觀測手冊](https://www.weather.gov/spotterguide/tor_life)（塵捲先出現、成熟期近乎垂直、消散期傾斜成繩）、[NWS 路易維爾問答](https://www.weather.gov/lmk/tornadoesfaq)（移動由幾乎不動到每小時 100 公里、路徑寬常見約 50 公尺、2 個以上小渦幾秒內生滅、持續 5～10 分鐘）、[2013 埃爾里諾](https://en.wikipedia.org/wiki/2013_El_Reno_tornado)（繞一整圈、幾分鐘內時速 32→89 公里、轉向東北）。消散前往左轉是照追風者通則，沒有找到有數字的出處。

| | 真實 | 我們 |
|---|---|---|
| 頂寬÷底寬 | 錐 4～7、煙囪管 1.3～2 | 錐 8.8（看得見的下半截約 4～5）、管 3、繩 9.7、楔 3.9 |
| 脹縮 | 約 10 秒 ±22%，上下不同步 | 9 秒 ±13%＋6.7 秒與 4.1 秒 ±12% |
| 鼓包 | 一側 1.3 倍，約 10 秒往上爬兩成 | 一側最多 1.4 倍，10 秒爬兩成 |
| 塵土底盤÷漏斗底 | 2.7～4.5 | 2～6 |
| 走多快 | 每秒 0～27 公尺 | 每秒 0.1～2.2 格（1 格約 13 公尺），平均 1～1.2 |
| 成形→消散 | 5～10 分鐘 | 170 秒（濃縮 3 倍） |

### 沙漠的柱子是什麼顏色（2026-12-29，只看不下載）

| 影片 | 量到的（畫面高度由上到下，RGB） |
|---|---|
| 德州海爾郡 2026-05-22（Live Storms Media）<https://www.youtube.com/watch?v=KE4e46HsHrc> 100 秒 | 柱心從畫面頂到地面都是同一種沙土色：168/142/117 → 157/126/97 → 162/128/96 → 162/127/95；旁邊的天空 201/192/186 |
| 同上 140 秒 | 199/165/132 → 197/152/114 → 180/137/98 → 175/132/92 |
| 墨西哥（CTV News）<https://www.youtube.com/shorts/71j9oLY8-_E> 2 秒 | 背光：中段 107/99/96、下段 78/70/67，偏褐不偏藍；接近雲底才變成雲的灰 148/152/158 |
| 新墨西哥卡爾斯巴德 2025-05-29 靜照（FOX Weather）<https://www.foxweather.com/extreme-weather/landspout-threatens-homes-carlsbad-new-mexico> | 看得到的整段都是沙土色（目視，沒有量） |

所以沙漠（`theme: 'desert'`）的沙色從地面帶到約三分之二高，再慢慢回到雲的灰；草原照舊只有下段帶土色。

## 場地外觀（`GROUNDS`、`groundLook()`，`odin-gfx-funnel.mjs`）

底是背光剪影，外觀照腳下的地面換；同一支著色器、一張參數表，只換四個數（裹沙多濃、沙多高、管狀幾成、多亮）。接線那邊傳 `groundOf(x, z) → { kind: 'land' | 'sand' | 'sea', soil: [r, g, b] }`（`soil`＝腳下那塊地面貼圖的平均色）；取走過的路最近 6 秒的 24 點平均，所以慢慢過渡，而且只跟時間有關、每個人看到的一樣。沒傳就看 `theme` 和種類。

以下全部只看不下載，數字是在畫面上量的（RGB 或亮度 0～255）。

**黑雲底＋地平線亮帶**（柱子在亮帶前才是剪影，不必等黃昏）

| 影片 | 量到的 |
|---|---|
| Wray 2016-05-07（MadWX Chasing）<https://www.youtube.com/watch?v=WfAJxf4GNZ8> 30、130、180、230、320、329、350 秒 | 白天就有：亮帶 205～255（白，不是橘），雲底 30～110，亮帶高占「雲底到地平線」畫面的 5～20% |
| 同上 320、329、350 秒 | 柱身在亮帶前暗 57～74%，在雲前暗 37～49% |
| Rozel 2013（日落）<https://www.youtube.com/watch?v=u8j7vi9IJ0s> 60、80、120、150 秒 | 雲底 89～112、亮帶 206～238、柱 98～119 |
| 反例：Wray 445 秒 | 背後那一側沒有亮帶。真實多半只有一側有，我們做成一整圈，是取捨 |

**塵柱是實的**：Wray 445、452、458 秒柱身 168/148/140、152/138/135、142/130/128，和背景差 29～42%，看不見後面、輪廓有小團塊；Dalton 2020 <https://www.youtube.com/watch?v=yryWGvh9bsY> 40～74 秒底部是往外張的碗狀塵裙，輪廓成團。

**沙漠：柱身裹沙，越高越灰**

| 影片 | 量到的（由下往上） |
|---|---|
| 亞利桑那大塵捲（Henry Sutulovich 拍）<https://www.youtube.com/watch?v=u9N4icOvDFs> 11.4 秒 | 182/145/88 → 198/162/115 → 197/177/142 → 185/177/167 → 167/167/168 → 139/146/163；地面 189/166/132。16、29.7 秒近拍柱身不透明 |
| 阿聯沙迦 2024-10-23 <https://www.youtube.com/watch?v=BYuw1xTQwRc> 7.9 秒 | 196/186/161 → 210/201/178 → 229/221/202 → 215/213/204 → 159/157/153；5 秒底部傘狀外捲 |

這兩支是塵捲，不是接雲的龍捲風；接雲、整根沙色的是上面「沙漠的柱子是什麼顏色」那三個例子。

**水龍捲：半透明的管，不是黑影**

| 影片 | 量到的（亮度） |
|---|---|
| 佛州群島兩康克號 <https://www.youtube.com/watch?v=YnXDsvlXSCo> 75 秒（暗雲前） | 兩側 148～153、中間 139～146、背景 91～104：比背景亮 45～50%，中間比兩側暗 5～8% |
| 同上 38.6 秒（亮天空前） | 只剩兩條深邊 221～222、中間 223～224、背景 227；底部一圈白水花（12.9、47、55、64、66、120 秒也有） |
| 龐恰特雷恩湖 <https://www.youtube.com/watch?v=T9Dm0SWhp4o> 4、6 秒 | 兩側 173～200、中間 171～180、背景 137～140 |
| 水晶河（FOX Weather）<https://www.youtube.com/watch?v=T50Mzo3Fya4> 8～25 秒 | 亮天空前管 162～170 對背景 220～230（暗 26～29%）；底部碗狀水花 |
| 羅德島 <https://www.youtube.com/watch?v=BucgIAwRDMw> 2～14 秒 | 灰白管往上漸寬接一大片雲底；底部碗狀水花 |
| 索契 <https://www.youtube.com/watch?v=z08TejqISzs> 4、17、30、34 秒 | 亮雲前 129～143 對 230（暗 40%） |

**沒有影片依據的**：水龍捲上岸時水花換成塵土（水晶河那支片名說上岸，畫面沒拍到那一瞬間），照使用者要求做。**雪地先不做**：只找到小型雪捲（世界氣象組織雲圖說非常罕見），沒有接雲的龍捲風捲雪粉的真片。

**水龍捲的形狀**（照上面兩康克號、龐恰特雷恩湖那兩支）：粗細會變（`live` 0.75）、彎得比陸地大（`bend`）、管壁上有斜著往上繞的水紋、管外一層碎的水霧；高度過一半起顏色往雲底灰靠、變實，直接接上雲底。**草原的塵**：貼地一層往外掃的薄塵＋前半圈往上捲的絲（`uLow`），不是碗狀的團。

**看得出在轉**：碎屑沿繞行方向拉長（長度＝速度），全部同向，裡圈角速度是外圈的 1.8 倍以上（有測試）。

**目標**：柱身和背景的亮度差至少 30%；草原在亮帶前暗 55～70%、在雲前暗 37～49%；水龍捲和背景差 25～50%，中間比兩側淡。

## 站在旁邊的人（`gustOn(event, now, x, z)`，`odin-gfx-funnel-debris.mjs`）

離中心 16 格內開始有風，回 `{ k 多強, dir 風往哪吹, lean 往風的方向歪幾度（2～4）, dust 身上蒙多少塵 }`；`installDebris().frame({ …, hero: [x, z] })` 會讓沙粒從身上掠過（併在原本那一次繪製裡）。接線那邊要做兩件事：傳 `hero`；畫主角時照 `lean` 繞腳底歪、照 `dust` 往沙色染一點。只影響畫面，不動真正的位置。

烏雲下的火把：`stormWeather()` 多回一個 `torch`（最暗時 0.08），`odin-gfx.mjs torchAmount` 會乘上去；夜裡照常點。

## 會走的路線（`odin-gfx-funnel-path.mjs`）

`funnelTrips(event)` 回這場會來的 1～3 趟，每一筆直接當 `installFunnel` 的 `event` 用（再加 `groundAt`）。`tornadoForce(event)` 是給伺服器的那一格；`funnelGap(event, 毫秒, x, y)` 問某格離中心多遠（落點要 ≥14）。頁面和伺服器吃同一份，不必傳路線。

**沙漠**：大龍捲風很少見（排程約草原的三分之一），只在夢羅克遺跡、沙暴剛捲進來的 15 分鐘內出現；規則在 `odin-weather-spots.mjs` 的 `KINDS.tornado.rare`。平常沙漠看到的是塵捲風。

## 吸力（`pullAt(離中心幾格, 這一刻的吸力半徑)`）

數字的總表在 `g211-nature-force/DESIGN.md`「龍捲風怎麼吸人」，畫面與伺服器同一組：範圍外完全正常；範圍內沒在操作就慢慢走過去（每格 1000→600 毫秒）；自己走一定走得開（時間變 1→1.8 倍）；3 格內才捲走，2.4 秒一次到底。角色在範圍內只用平常的走路動作，**不播受擊動作**；捲走時固定同一格圖，位置與角度由 `carryAt(t, 腳下, 漏斗腳)` 給，轉、近、高都只往一個方向變。

## 漩渦裡面的依據（`odin-gfx-vortex.mjs`）

| 畫面 | 依據 |
|---|---|
| 中間是空的，像一口往上通的井 | 有。凱勒 1928：圓形開口直徑約 50～100 呎、往上至少半哩。霍爾 1948：高 1000 呎以上，中間幾乎是空的 |
| 牆是轉動的雲，內面平滑、看不穿 | 有。兩人都這樣說；霍爾：壁厚不到 10 呎，內面像上釉的管子 |
| 整根慢慢擺、上段往一邊傾 | 有。霍爾：輕輕擺動、往東南傾 |
| 井口一團亮光 | 有。霍爾：上半部中間有像日光燈的亮雲、淡藍光 |
| 閃電在牆上左右曲折、照亮裡面 | 有。凱勒：不斷有曲折的閃電。我們兩次強閃隔 3 秒以上，是為了不刺眼 |
| 進到裡面突然變安靜 | 有。凱勒：正上方時幾乎沒有聲音 |
| 下緣一直生出小漩渦 | 有依據但沒做（凱勒、霍爾都看到） |
| 塵帶斜著往上捲、角度約 40 度 | 推測。霍爾說的是一圈圈疊起來的環；使用者不喜歡一圈一圈，所以改成斜帶 |
| 低頭看得到地面越來越遠、塵土整片掃過鏡頭 | 推測、遊戲化 |
| 人與怪物、木板在裡面一直轉 | 推測、遊戲化。凱勒、霍爾都站在下面看，沒有被捲起來 |
| 灰白、淡黑、在別的地方醒來 | 遊戲需要 |

出處：[凱勒](https://www.kansashistory.gov/kansapedia/tornado-eyewitness-accounts/15170)、霍爾（[整理一](https://science-frontiers.com/sf052/sf052g18.htm)、[整理二](https://www.kxan.com/weather/everything-was-as-still-as-death-what-survivors-saw-in-the-eye-of-a-tornado/amp/)）。儀器只找到文字：[2003 年南達科他那次氣壓降 100 毫巴](https://www.nbcnews.com/news/amp/wbna3131307)、2004 年愛荷華的探測器鏡頭；**影片本身打不開、沒看到**，上面沒有一項是照影片做的。

## 接線（會走、吸人、漩渦）

1. 路線：`funnelTrips(event)` 每一筆就是 `installFunnel`、`installDebris` 吃的事件，不用再包。第一趟在開始前 3 分鐘雲盤先轉（`lead`），所以要提早載模組。
2. 落點：到場前用 `funnelGap(event, now, x, y)` 挑離中心 14 格以上的站位。
3. 電弧：只在晚上而且附近有城鎮才把 `funnelSpark(event, now)` 傳進 `funnel.frame({ spark })`；`pos` 是地面光要打的位置。相鄰兩次至少隔 3 秒。
4. 伺服器：`tornadoForce(event)`。
5. 被吸的時候每格呼叫一次 `vortex.warm([漏斗腳 x, z], [畫地面, 畫模型])`，把漩渦要用的東西一步一步備好；回 `false` 就是好了，不用再叫。
6. 捲起來（收到 `carry`）：**已接**。`odin-nature-body.mjs` 的 `take()` 收下，照 `carryAt` 讓那個人繞著柱子越轉越高，現場每個人都看得到；柱子在哪由 `odin-weather-stage.mjs` 裝的 `gfx.bodies.swirl` 給。人被送走（換圖、離場）就自動收掉，3 秒後還在就放回原地。
7. 漩渦裡面：**已接**（`odin-gfx-vortex-show.mjs`，只有主角自己）。畫在自己的一張小畫布上，疊在奧丁之眼上面：伺服器 2.4 秒就換到世界樹，舊地圖收掉、新地圖載入都在底下，演出不斷。演完或點一下跳過就全黑加一句話，世界樹畫出第一格才淡掉（最多等 20 秒）；三秒後人還在原來的地圖＝沒被送走，自己收掉。裝置設定減少動態效果就直接到全黑那段。井底的地面目前是一片土色，沒有拍當地地圖。
8. 醒來的地圖與那句話讀 `CARRY_TO`，這裡沒有寫死任何地圖。

## 水龍捲（12/29 改）

**底下的水霧**：照真片裡「霧是柱身的幾倍」定，不是憑感覺。同一格畫面量柱寬、霧寬、霧高：水晶河 12 秒 3.6 倍寬／1.9 倍高、22 秒 3.7／2.4，羅德島 8 秒 3.3／2.4，兩康克號 47 秒 2.5 倍寬。取寬 3.3～3.7、高 2～2.4 倍；顏色接近灰白，不偏藍。

後面拖一條 13 格的彎曲白沫，每一點 5 秒散掉。下面四成平常是半透明的，成熟那段才整根接上。最後 25 秒由下往上縮回雲裡；之後 1～2 分鐘的雨由天氣那邊下。

**吸人**：規則和龍捲風同一套，但碼頭邊就是盡頭：人停在岸邊，不會被拉到海上，也不會被捲走（`FORCES.waterspout` 沒有 `carry`）。目前先關著（`odin-nature-force.mjs` 的 `OFF`），等伺服器 ghost-island-rathena #445 上線才拿掉那一筆；早開的話，站在碼頭上的人會被多拉幾格。

**路線**：整條留在岸線外。事件的 `pier`＝觀賞點離碼頭盡頭幾格，最近的時候離碼頭 5～8 格。兩邊停著船的地方給 `lane`（左右各能用幾格）：不橫著走，改成從外海靠過來、在碼頭前回轉、再退回外海。艾爾貝塔只用 (204,196)：走 (226,166)、(226,216) 兩艘船中間，水霧外緣（半徑約 4.7 格）離船至少 3 格，測試有鎖；(234,95) 正對面 y 35～114 整排是一艘大船，用 `not` 不排水龍捲。船的佔地由 `alberta.rsw` 的模型三角形投到地面量（`drone-bake/alberta.json` 的框比實際小很多，不能拿來避船）。

## 當地的野外怪（`odin-wild-mobs.mjs`，火山、沙塵暴、暴風雪也用）

`createHerd({ map, area: { x, z, r }, free })` → 每格 `step(now, 威脅)` → `installHerd().draw()` 一次畫完。種類照伺服器的出怪表（`node scripts/build-wild-spawns.mjs <伺服器原始碼>` 重產），取數量最多的四種；王、不會走的不要，大型怪與鳥只在湊不滿三種時補。最多 9 隻。

| 原圖 | 地點 | 當地的怪 |
|---|---|---|
| `prt_fild08` | 普隆德拉南門外 | 波利、綠棉蟲、瘋兔、寶貝波利 |
| `prt_fild05` | 普隆德拉西門外 | 盜蟲、蜂兵 |
| `pay_fild08` | 斐揚郊外 | 魔菇、森靈、青蛇 |
| `pay_fild01` | 斐揚森林 | 樹精、波利、綠棉蟲 |
| `moc_fild07` | 夢羅克郊外 | 土波利、蛋殼小雞、小雞 |
| `moc_fild11` | 夢羅克沙漠 | 沙漠幼狼、蠍子、禿鷹 |
| `moc_fild12` | 夢羅克沙漠 | 小雞、蛋殼小雞、土波利 |
| `gef_fild00` | 吉芬郊外 | 波利、綠棉蟲、蒼蠅 |
| `gef_fild07` | 吉芬郊外 | 波利、綠棉蟲、蒼蠅 |
| `ein_fild08` | 艾音布羅克郊外 | 金屬波利、三葉鐵甲蟲 |
| `xmas_fild01` | 薑餅城郊外 | 冰波利、卡崙寶寶、雪熊 |
| `um_fild01` | 汶巴拉溪邊 | 森林妖姬、石砲火樹、伍坦彈弓手、伍坦戰士 |
