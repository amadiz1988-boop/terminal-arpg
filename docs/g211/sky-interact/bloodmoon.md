# 血月互動

程式 `ops/ro-stack/dashboard/odin-bloodmoon-touch.mjs`，共用工具 `odin-sky-touch.mjs`。由 `odin-sky-events.mjs` 接進氣象主幹（`odin-weather-stage.mjs`）；只在這種事件進行中、站在那張圖時才裝，其他時候一個指令都不送。

**玩家能做什麼**：走離燈光、停下 10 秒，滿天星星和銀河慢慢出來；一走動就慢慢退掉，走回燈下兩秒內就看不見。

| 階段 | 看到什麼 |
| --- | --- |
| 遠 | 月光慢慢變暗，影子變淡 |
| 近（全食） | 地面轉暗紅，影子消失，路燈變得很顯眼 |
| 最強 | 停下 10 秒，紅月旁邊升起銀河 |

接進遊戲時不做「人只剩輪廓」：角色要看得清楚（角色光照不低於平常的七成五）。夜景照片裡原本那顆月亮在血月時會換成沒有月亮的星空，天上只有一顆。

## 真實 ↔ 我們

看法：雲端抓 YouTube 每支影片公開的三張縮圖格（約在 25%、50%、75% 處）看，**沒有看動態影片、沒有聽聲音**。標「本機看過」的時間點來自 `docs/weather-interact/evidence/evidence-3.md`，不是雲端自己看的。

| 來源 | 真實看到什麼 | 我們怎麼做 |
| --- | --- | --- |
| [縮時](https://www.youtube.com/watch?v=7C0LsWvcp0Y) | 縮圖：全亮 → 整顆暗紅、上緣帶藍紫 → 又變亮。全紅時旁邊看得到星 | 變暗的程度跟著影子；星星在全食時才出來 |
| [死亡谷](https://www.youtube.com/watch?v=A9LKvr8YxCc) | 縮圖：地面很暗，天上滿是星，月亮只是一個小紅點 | 地面壓暗，適應後星星變多；月亮放大是 #1101 的決定 |
| [月食與銀河照片](https://commons.wikimedia.org/wiki/File:Lunar_Eclipse_with_Milky_Way_-_Landscape_Format_(43814630462).jpg)（CC BY 2.0，只看、沒有用） | 銀河從地平線斜斜升到月亮上方，中間亮、有暗紋，地面全黑剪影 | 銀河從月亮旁邊斜著升起；相機曝光久，比肉眼亮，我們做得更淡 |

沒有做的：暗處的蟲聲全停只是推測，只給 `o.insects`（1→0）讓本機決定。月亮的藍邊屬於外觀，由本機改。

## 接點（本 PR 沒有改別的檔）

`kit`＝`{ gl, glState, WebGL, height(x, z) }`（前三個同 `odin-weather-stage.mjs` 的 `kitOf`；`height` 往上為正，同 `installTouch`）。每格 `o = touch.step({ ms: gfx.clock(), event, hero: { x, z }, people, view, proj, level, reduced, … })`，再把 `o` 交給畫的那幾支。`event` 就是 `eventsAt()` 給的那一筆，`people` 沿用雨雪碰人那份名單（最多 24 人，多的不看）。回 `null`＝沒有事件，什麼都不用做。

- `o.reacts`：這一格輪到誰有反應（`{ id, kind }`，`look` 抬頭、`cheer` 歡呼），接既有的表情。照編號算，每支手機同一刻。
- 事件結束或換圖叫 `clear()`，整個收掉叫 `free()`，顯示卡環境重建叫 `lost()`。
- 新檔要加進 `scripts/dashboard-static-files.json` 並重產清單。建議和天空奇觀一樣用動態 `import()`。

- 多給：`lamps`＝`[x, z, 照多遠]`（用地圖的燈清單）、`moon`＝月亮方向（銀河跟著它）。
- `sky(o, view, proj)`：角色畫完之後，有深度測試；月亮那一塊不放星星。
- `o.strength`、`o.leaving` 直接給 `odin-sky-wonders.mjs`。`o.shadow` 乘在影子深淺上。`o.bodies`（編號 → 0.24～1）乘在那個角色的亮度上，名單外的照常。`o.lift` 乘在地面亮度上。
- 夜景照片自己有一顆月亮，要先解決，不然天上兩顆（#1101 已寫）。

## 測試頁

`node scripts/sky-interact-lab/serve.mjs`，開它印出的網址加 `?kind=bloodmoon`（手機看加 `--lan`）。可切各個階段、1～24 個假人、減少動態、時間 30 倍。小鎮、天空、太陽、月亮、天上的虹是測試頁自己畫的替身；正式的天空在 PR #1101（已含在 #1128）。截圖：`node scripts/sky-interact-lab/shoot.mjs bloodmoon <資料夾>`。

測試：`node --test scripts/test-g211-odin-bloodmoon-touch.mjs`（瀏覽器位置用 `CHROMIUM_PATH` 指定）。

## 成本（沒在手機上量過）

零貼圖、零頂點資料，1 次繪製：星星 3,000 點，加上銀河 200 顆大而淡的光點。大光點會重疊，估正對銀河時約一個畫面的填色量，是這支最貴的地方。鏡頭看不到天空就不送，第 3 級點數減半，第 4 級全關（舞台最多只給到第 3 級：天氣進行中不准消失，12/30）。沒有會閃、會轉的東西，所以「減少動態」不用另外處理。

![遠](bloodmoon-far.webp) ![近](bloodmoon-near.webp) ![最強](bloodmoon-peak.webp) ![燈下看不到](bloodmoon-lamp.webp)
