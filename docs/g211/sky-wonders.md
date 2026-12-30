# 天空奇觀：彩虹、極光、流星雨、日蝕、血月

程式 `ops/ro-stack/dashboard/odin-sky-wonders.mjs`（算式、開關、繪製）與 `odin-sky-wonders-glsl.mjs`（著色器）。目前沒有任何地方引用它，遊戲的畫面、下載、請求零變化。

- 測試頁：`node scripts/sky-wonders-demo/serve.mjs`（手機看加 `--lan`，用電腦的區網位址開）。不需要遊戲素材，天空走真的 `odin-sky.mjs`，照片換成現算的合成雲圖。
- 截圖：`node scripts/sky-wonders-demo/shoot.mjs <資料夾>`。圖在 `docs/g211/sky-wonders/`。
- 測試：`node --test scripts/test-g211-odin-sky-wonders.mjs`。瀏覽器不在預設位置時，用環境變數 `CHROMIUM_PATH` 指定。

## 輸入

`draw(gl, modelView, projection, o)`，`o` 的欄位：

| 欄位 | 意思 | 接舞台時給什麼 |
| --- | --- | --- |
| `kind` | `rainbow`、`aurora`、`meteors`、`eclipse`、`bloodmoon` | 事件種類 |
| `strength` | 0～1。日蝕、血月＝遮了多少，1 是正中央 | 事件的起落 |
| `leaving` | 日蝕、血月過了最高點給 `true`，影子從另一邊離開 | 事件後半 |
| `time` | 秒，多大都可以，裡面每 20 分鐘繞一圈且接得起來 | `clockMs() / 1000`（伺服器時刻，全服同一顆流星） |
| `sun` | 太陽方向（上方＝-y） | 彩虹：`sunL`。日蝕：照片裡看得到的太陽，見下 |
| `moon` | 月亮方向 | 夜裡的 `sunL`（`odin-gfx.mjs:492` 夜裡它就是月亮） |
| `night`、`cover` | 夜多深、雲多少 | `skyLook().night`（事件改光**之前**的值）、`skyLook().cover` |
| `airTop` | 地平線空氣高度的正弦，省略＝0.156 | 天空那一格真正用的 `near.top`（`odin-sky.mjs` 的 `draw`）；霧天會變高，奇觀跟著讓開 |
| `toward` | 極光與流星朝哪個方位（度，北＝0） | 觀賞點鏡頭的方位，省略＝北 |

`wonderGate(kind, o)` 回 0～1，0 代表這一刻不可能出現：極光與流星要夜裡且雲少，彩虹要白天且太陽低於約 41 度，血月要夜裡，日蝕要白天。排程先問它。

## 接點（本 PR 沒有改這些檔）

1. **畫**：`odin-cinema-stage.mjs:114` 的 `skyDome.draw(…)` 之後接 `wonders.draw(gl, modelView, projection, input)`。只在 `director().on()` 時叫；洞穴（`skyLook().cave`）、室內、水裡不叫。它畫在最遠平面、有深度測試，地形和角色自己擋住它；離開時還原 Legacy 的混色與深度狀態。
2. **預編**：事件的預報期叫一次 `wonders.prepare(gl, kind)`，只送出去編、不等。沒叫也能用，但第一次出現會晚幾格。
3. **收尾**：事件結束叫 `wonders.free(gl)`；`contextRestored`（同檔 171 行）加 `wonders.contextRestored()`。
4. **光照**：`wonderLight(input)` 回和 `timeOfDay` 同名的倍率。`sun`、`sky`、`tint`、`sprite` 乘在 `env.tod` 上；`air` 乘在 `airFog` 的 `rgb` 上（遠處的地面才和天空接得上）；`night` 和 `env.tod.night` 取大的，燈會亮。`sunVisible` 給玻璃光暈（`odin-glass.mjs` 那邊接）。**改過的 `night` 不要再餵回 `input.night`**，不然日蝕會把自己關掉。
5. **日蝕的太陽**：天空照片裡的太陽高度是拍照時的，要用 `photoSun()`：`skyDirection(up ?? 太陽仰角, 太陽方位 + turn)`，否則會出現兩顆太陽。照片換場途中 `k` 接近 0 時先不要開始。陰天照片沒有太陽，日蝕只剩天色變暗。
6. **血月的月亮**：夜景照片自己有一顆月亮，`SUN_UP` 沒有量它的仰角。血月要疊在它上面，**接之前要先量**，或事件期間改用沒有月亮的星空。
7. **建置**：兩個檔要加進 `scripts/dashboard-static-files.json` 並重產清單與舞台打包檔。建議用動態 `import()`，沒有事件的人就不下載。

沒有新增計時器、請求、SSE 或推送，流程登記不用動。

## 成本

都是零貼圖、零頂點緩衝。面積＝片段著色器總共跑了幾個畫面（含重疊），在測試頁 390×844 的預設鏡頭量的。「算式」是人工估的每點乘加數量級，不是量測值。

| 現象 | 每格繪製 | 頂點 | 面積 | 每點算式 | 貼圖取樣 |
| --- | --- | --- | --- | --- | --- |
| 彩虹 | 1 | 146 | 0.46 | 約 70 | 0 |
| 極光 | 1（4 道光簾一次） | 1,768 | 1.65，其中沒亮的部分很早就跳過 | 約 100 | 0 |
| 流星雨 | 0～1（最多 24 顆一次） | 每顆 4 | 0.05 以內 | 約 60 | 0 |
| 日蝕 | 2（天色、太陽） | 8 | 1.19 | 約 60、約 150 | 0 |
| 血月 | 1 | 4 | 0.37，月面只占約 1% | 月面約 260、月暈約 60 | 0 |

估計 iPhone 14 Pro 標準畫質每格都在 1 毫秒以內，最貴的是極光。這是照上表推的，**沒有在手機上量過**，要由 phone-lab 確認。超過時先把 `CURTAIN.layers` 由 4 減到 3。

CPU 每格只算幾個矩陣與最多 24 顆流星。強度 0、條件不合、或畫面裡沒有天空時，一個 WebGL 呼叫都沒有。

## 刻意和真實不同的地方

- 太陽、月亮的半徑是 1.5 與 1.8 度，真的約 0.26 度。照實畫在手機上只有幾個像素；1.8 度和 `odin-sky.mjs` 現有的月亮一樣大。
- 流星比真的流星雨密得多（使用者 12/30「大方一點給」）：預報每分鐘 6 顆以上、形成 10 加到 40、高峰 60 以上並且每 20～30 秒一陣 5～8 顆、減弱往下到最後一分鐘。時刻、大小全服相同；**位置照每個玩家當下的畫面挑**，出生後固定（`odin-meteor-shower.mjs`）。流星由呼叫端用 `stars` 給，沒給就不畫。
- 平常俯視看不到天空：流星改在人和地面的上空斜斜劃過（`stars.over`），地上有一抹淡光跟著走。真的俯視當然看不到流星，這是為了讓玩家不用抬頭也知道正在下。

## 參考

樣貌照 `docs/WEATHER_REFERENCE_RESEARCH.md` 第 7、8 節列的 NASA、NOAA 資料。兩圓重疊面積、彩虹角度是通用公式。沒有使用或複製任何外部程式碼、圖片。
