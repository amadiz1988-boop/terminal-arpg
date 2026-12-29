# 櫻吹雪、落葉互動：接到正式流程要做的事

這一份只有畫面模組、規則、測試頁，**還沒接進遊戲**。沒接之前對現有畫面零影響。

| 檔案 | 做什麼 |
|---|---|
| `ops/ro-stack/dashboard/odin-weather-drift.mjs` | 純函式與每人狀態：陣風、最強的幾次、葉堆、身上積幾片、踢葉、走過的痕跡 |
| `ops/ro-stack/dashboard/odin-gfx-drift.mjs` | 畫面：空中、地上、葉堆、身上的花瓣和葉子，一次繪製畫完 |
| `tools/weather-interact/` | 測試頁：`node tools/weather-interact/serve.mjs`，開 `drift.html`（落葉加 `?kind=leaves`） |

## 畫面端
1. 事件開始時算一次：`gusts = gustsOf(event)`；落葉再算 `piles = pilesOf(event, { open })`，`state = createDrift({ kind: event.kind, piles })`。`open(x, y)`＝那格能不能站。
2. 換到有事件的地圖時先呼叫 `tool.prepare()`，第一格才不會頓。
3. 每格先 `state.step(秒, people)`，再於角色之後呼叫一次 `tool.frame({ ms, event, gusts, state, people, view, proj, center, tint, strength, level, calm })`。`people` 用 `odin-gfx-touch.mjs` 那份最多 24 人的名單（換成 `{ id, x, z, y, half, top }`，主角第一個）；`strength` 用排程的強度 0～1。
4. **事件期間把 `odin-gfx-weather.mjs` 的 `petal`／`leaf` 目標量設 0**，由這一層取代，不然會多疊一層。平常的櫻花、落葉地圖照舊。
5. 搖頭抖落：`shakeOf(state.of(id))` 是頭要左右晃的弧度，由畫角色的那邊拿去用；沒接的話花瓣照樣掉，只是頭不動。
6. 換 WebGL 環境時呼叫 `contextRestored()`；離開地圖時 `state.clear()`、`tool.dispose()`。

## 伺服器端
不用做任何事。不推人、不影響走路、沒有要送的資料。陣風和葉堆由事件編號算，每個人看到同一份；踢散、積花是每台手機依「自己看得到的人怎麼走」演的，兩個人看到的細節可能差一點。

## 1000 人同時在線
資料庫 0 句、網路 0 位元組。
