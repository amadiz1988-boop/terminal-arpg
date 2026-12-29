# 流星雨互動

程式 `ops/ro-stack/dashboard/odin-meteor-touch.mjs`，共用工具 `odin-sky-touch.mjs`。由 `odin-sky-events.mjs` 接進氣象主幹（`odin-weather-stage.mjs`）；只在這種事件進行中、站在那張圖時才裝，其他時候一個指令都不送。

**玩家能做什麼**：離開路燈、抬頭停 8 秒，暗的星星才浮出來；低頭或走到燈旁就退掉。悶響、蟲鳴目前沒有合適的原廠音效，接進遊戲時不放（不合成）。

| 階段 | 看到什麼 |
| --- | --- |
| 遠 | 安靜的夜，偶爾一道（平常的流星由 #1101 畫） |
| 近 | 抬頭 8 秒，星星越來越多 |
| 最強 | 火流星飛過 1.1 秒、橫過 12～20 度（實錄約 1.0 秒、15～18 度），地面、角色和人影被照亮（推測，亮度調低）；房子烘焙好的影子不會跟著掃；旁邊的人冒驚嘆號提醒你 |

火流星至少隔 100 秒，每顆只亮一次、不連閃。三顆約有一顆留下 12 秒的餘跡。

## 真實 ↔ 我們

看法：雲端抓 YouTube 每支影片公開的三張縮圖格（約在 25%、50%、75% 處）看，**沒有看動態影片、沒有聽聲音**。標「本機看過」的時間點來自 `docs/weather-interact/evidence/evidence-3.md`，不是雲端自己看的。

| 來源 | 真實看到什麼 | 我們怎麼做 |
| --- | --- | --- |
| [2022 雙子座](https://www.youtube.com/watch?v=XwiAzlyGbFg) | 縮圖：很黑，只有細小的星，一格裡有一道很短的光。本機看過：火流星約 1 秒，越來越亮然後沒了 | 1.1 秒、筆直，越飛越亮，八成處最亮，然後馬上沒了 |
| [2025](https://www.youtube.com/watch?v=uvVFtKOzCro) | 縮圖：黑色人影靜靜站著，頭上小而清楚的星 | 大部分時間安靜；適應後才加星星，星點很小 |
| [死亡谷](https://www.youtube.com/watch?v=A9LKvr8YxCc) | 縮圖：沒有月光時滿天是星 | 適應完星星變多 |

**沒看到畫面、要本機補看的**：①火流星照亮地面、影子掃動（找過門鈴與行車紀錄器影片，縮圖都沒拍到那一刻）；②餘跡怎麼被風吹彎。悶響晚 1.5 分鐘只有文字依據（[AMS](https://www.amsmeteors.org/fireballs/faqf/) 寫 1.5～4 分鐘），取最短。

## 接點（本 PR 沒有改別的檔）

`kit`＝`{ gl, glState, WebGL, height(x, z) }`（前三個同 `odin-weather-stage.mjs` 的 `kitOf`；`height` 往上為正，同 `installTouch`）。每格 `o = touch.step({ ms: gfx.clock(), event, hero: { x, z }, people, view, proj, level, reduced, … })`，再把 `o` 交給畫的那幾支。`event` 就是 `eventsAt()` 給的那一筆，`people` 沿用雨雪碰人那份名單（最多 24 人，多的不看）。回 `null`＝沒有事件，什麼都不用做。

- `o.reacts`：這一格輪到誰有反應（`{ id, kind }`，`look` 抬頭、`cheer` 歡呼），接既有的表情。照編號算，每支手機同一刻。
- 事件結束或換圖叫 `clear()`，整個收掉叫 `free()`，顯示卡環境重建叫 `lost()`。
- 新檔要加進 `scripts/dashboard-static-files.json` 並重產清單。建議和天空奇觀一樣用動態 `import()`。

- 多給：`lamp`＝主角被燈照多亮（0～1）。`event.toward` 沒給就當朝北。
- `sky(o, view, proj)`：角色畫完之後，有深度測試，房子和地形擋得住。
- `o.light`＝`{ dir, color, k }` 或 `null`：火流星那 1.1 秒把太陽／月亮影子的方向換成 `dir`，光加上 `color × k`。**影子每格重算的花費要量**；太貴就只換光、不換影子。
- `o.booms`：這一格要不要放悶響（`gain` 音量）。這裡沒有附聲音。
- `o.dim`：平常暗流星乘上這個。#1101 自己也有一道火流星，接的時候關掉，不然會有兩套。

## 測試頁

`node scripts/sky-interact-lab/serve.mjs`，開它印出的網址加 `?kind=meteors`（手機看加 `--lan`）。可切各個階段、1～24 個假人、減少動態、時間 30 倍。小鎮、天空、太陽、月亮、天上的虹是測試頁自己畫的替身；正式的天空在 PR #1101（已含在 #1128）。截圖：`node scripts/sky-interact-lab/shoot.mjs meteors <資料夾>`。

測試：`node --test scripts/test-g211-odin-meteor-touch.mjs`（瀏覽器位置用 `CHROMIUM_PATH` 指定）。

## 成本（沒在手機上量過）

零貼圖、零頂點資料。星星 1 次（1,500 點，第 3 級減半），火流星 2 次、餘跡 1 次，都只在鏡頭看得到天空時畫；俯視時天上的一個指令都不送。減少動態：影子不掃、亮度減半。第 4 級全關。

![遠](meteors-far.webp) ![近](meteors-near.webp) ![最強](meteors-peak.webp) ![抬頭](meteors-sky.webp) ![餘跡](meteors-trail.webp)

影子掃過去（0.35、0.7、1.05、1.3 秒）：

![影子掃過](meteors-sweep.webp)
