# 彩虹互動

程式 `ops/ro-stack/dashboard/odin-rainbow-touch.mjs`，共用工具 `odin-sky-touch.mjs`。由 `odin-sky-events.mjs` 接進氣象主幹（`odin-weather-stage.mjs`）；只在這種事件進行中、站在那張圖時才裝，其他時候一個指令都不送。

**玩家能做什麼**：看自己的影子指向哪裡，朝那邊抬頭就找得到。往前追，它跟著退。水窪裡也映著一段，踩下去碎開、起水圈，兩秒左右聚回來。

| 階段 | 看到什麼 |
| --- | --- |
| 遠 | 雨剛停，俯視就看得到水窪裡一小段顏色 |
| 近 | 鏡頭轉到背對太陽，整道虹跨過屋頂 |
| 最強 | 90 秒的雙虹，時刻全服相同；居民陸續抬頭 |
| 之後 | 從一端一段一段擦掉，不是整條一起淡 |

## 真實 ↔ 我們

看法：雲端抓 YouTube 每支影片公開的三張縮圖格（約在 25%、50%、75% 處）看，**沒有看動態影片、沒有聽聲音**。標「本機看過」的時間點來自 `docs/weather-interact/evidence/evidence-3.md`，不是雲端自己看的。

| 來源 | 真實看到什麼 | 我們怎麼做 |
| --- | --- | --- |
| [水窪裡的虹](https://www.youtube.com/watch?v=8-nqkdA5GP8) | 縮圖：柏油路積水裡一條淡淡的虹，邊緣柔和，雨滴的水圈把它弄皺 | 水窪裡淡淡一條，水圈經過時弄皺，踩到的地方碎開 |
| [內華達](https://www.youtube.com/watch?v=kMQm_zr-a0E) | 縮圖：背後是灰雨雲、地面卻有陽光；一格只剩左邊半截 | 結束時從一端擦到另一端（左右由事件編號決定） |
| [卑詩省](https://www.youtube.com/watch?v=Y8xkmblv-pQ) | 縮圖：路面積水反光，有人站在車旁看 | 配合現有水窪；雙虹出現時居民抬頭 |

刻意和真實不同：照實算，俯視的角度水窪裡永遠看不到虹（要看得很斜才行），所以把反射的仰角壓成一半。

## 接點（本 PR 沒有改別的檔）

`kit`＝`{ gl, glState, WebGL, height(x, z) }`（前三個同 `odin-weather-stage.mjs` 的 `kitOf`；`height` 往上為正，同 `installTouch`）。每格 `o = touch.step({ ms: gfx.clock(), event, hero: { x, z }, people, view, proj, level, reduced, … })`，再把 `o` 交給畫的那幾支。`event` 就是 `eventsAt()` 給的那一筆，`people` 沿用雨雪碰人那份名單（最多 24 人，多的不看）。回 `null`＝沒有事件，什麼都不用做。

- `o.reacts`：這一格輪到誰有反應（`{ id, kind }`，`look` 抬頭、`cheer` 歡呼），接既有的表情。照編號算，每支手機同一刻。
- 事件結束或換圖叫 `clear()`，整個收掉叫 `free()`，顯示卡環境重建叫 `lost()`。
- 新檔要加進 `scripts/dashboard-static-files.json` 並重產清單。建議和天空奇觀一樣用動態 `import()`。

- 多給：`sun`（低的那個太陽方向，和天上的虹同一個）、`pools`＝`[x, z, 半徑]`，最近的 8 個會用到。遊戲的水窪是雜訊算的、沒有清單，要由接的人挑幾個水深夠的點；**或把 `POOL_FS` 裡的 `shore` 換成 `g211Pud`**，形狀才會完全貼合。
- `ground(o, view, proj)`：地面與水窪畫完、人物之前。
- `o.strength` 給 `odin-sky-wonders.mjs`。它目前沒有「從一端擦掉」和「第二道的強度」，要加兩個輸入：`o.wipe`＋`o.side`、`o.double`。天空背景壓灰由本機改。
- `o.found`：這一場第一次轉到對的方向時為真一次，可以讓主角自己冒表情。
- 太陽高過 41 度整組不出現。

## 測試頁

`node scripts/sky-interact-lab/serve.mjs`，開它印出的網址加 `?kind=rainbow`（手機看加 `--lan`）。可切各個階段、1～24 個假人、減少動態、時間 30 倍。小鎮、天空、太陽、月亮、天上的虹是測試頁自己畫的替身；正式的天空在 PR #1101（已含在 #1128）。截圖：`node scripts/sky-interact-lab/shoot.mjs rainbow <資料夾>`。

測試：`node --test scripts/test-g211-odin-rainbow-touch.mjs`（瀏覽器位置用 `CHROMIUM_PATH` 指定）。

## 成本（沒在手機上量過）

零貼圖，1 次繪製，只鋪在最多 8 個水窪上；每點看 12 個水圈。第 3 級水窪減半、第 4 級全關（舞台最多只給到第 3 級：天氣進行中不准消失，12/30）；減少動態時水波減半。虹還沒出來、已經擦完、太陽太高時，一個指令都不送。

![遠](rainbow-far.webp) ![近](rainbow-near.webp) ![最強](rainbow-peak.webp) ![踩水窪](rainbow-splash.webp) ![從一端消失](rainbow-wipe.webp)
