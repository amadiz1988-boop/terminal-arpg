# 雷暴互動：接到正式流程要做的事

這一份只有畫面模組、規則、測試頁，**還沒接進遊戲**。沒接之前對現有畫面零影響。

| 檔案 | 做什麼 |
|---|---|
| `ops/ro-stack/dashboard/odin-weather-storm.mjs` | 純函式：打雷時刻表、火花多強、震退規則、雷聲延遲、居民縮身、風轉向 |
| `ops/ro-stack/dashboard/odin-gfx-storm.mjs` | 畫面：火花、閃電、落點亮光、影子、焦痕、煙、天亮 |
| `tools/weather-interact/` | 測試頁：`node tools/weather-interact/serve.mjs`，開印出來的網址 |

## 畫面端
1. 事件開始時算一次：`strikes = strikesOf(event, { open })`。`event` 是氣象排程那一筆（`id`、`view`、`phases`）；`open(x, y)`＝那格能不能站。
2. 換到有雷暴的地圖時先呼叫 `tool.prepare()`，第一次打雷才不會頓。
3. 每格在角色之後呼叫一次 `tool.frame({ ms, strikes, people, view, proj, width, height, level, calm })`。`people` 用 `odin-gfx-touch.mjs` 那份最多 24 人的名單（換成 `{ x, z, y, half, top, seed }`，主角第一個），`ms` 用伺服器校過的時間。
4. **事件期間關掉 `odin-gfx-thunder.mjs` 的隨機打雷**，不然兩套一起閃，間隔就不只 3 秒了。平常下雨照舊。
5. 雷聲：`thunderOf(strike, x, y)` 給延遲與距離，用現成的 `odin-rain-audio.mjs`。火花的吱吱聲還沒有音檔。
6. `outflowOf(event, ms)`：高峰前 40 秒風轉向，加到雨的方向與風力上。`flinchOf(...)`：居民身高乘 `1 − 0.14 × 值`。
7. 換 WebGL 環境時呼叫 `contextRestored()`，離開地圖時 `dispose()`。

## 伺服器端
- `tableOf(event, strikes)` 是要跟「事件開始」一起送給遊戲伺服器的表：`{ v, id, from, hits: [[高峰後幾毫秒, x, y], …] }`，一場約 550 位元組，一場送一次。
- 到時間由伺服器看誰在附近：2 格內震退 3 格、跌倒 1.5 秒；3～4 格推 1 格；同一個人 30 秒最多一次。`hitOf()` 是同一條規則，給畫面預覽和對答案用。
- 被推的人由現有的移動／狀態推送送到畫面，**不需要新的事件、不輪詢**。不扣血、不掉東西；掛機打怪圖不送這張表。
- 伺服器和畫面的 `open` 必須是同一份可走格，不然落點會不一樣。

## 1000 人同時在線
資料庫 0 句；每場事件每個遊戲伺服器多收約 550 位元組一次；每次落雷只看落點 4 格內的人。
