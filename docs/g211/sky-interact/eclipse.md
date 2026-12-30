# 日蝕互動

程式 `ops/ro-stack/dashboard/odin-eclipse-touch.mjs`，共用工具 `odin-sky-touch.mjs`。由 `odin-sky-events.mjs` 接進氣象主幹（`odin-weather-stage.mjs`）；只在這種事件進行中、站在那張圖時才裝，其他時候一個指令都不送。

**玩家能做什麼**：挑時機抬頭。全食前（或剛結束）直視太陽，畫面在約兩秒半內慢慢刺白（兩次強光至少隔 3 秒），移開後留五秒殘影；全食那三分鐘才能放心抬頭看。

| 階段 | 俯視看到什麼 |
| --- | --- |
| 遠（遮七成） | 樹蔭裡的光斑全變成月牙，方向一致 |
| 近（全食前 45 秒） | 忽然變黑、燈亮；前 20 秒地上很淡的條紋掃過；居民開始抬頭 |
| 最強（全黑約 3 分 13 秒，時程與播報同一條 `eclipseAt`） | 影子全部消失，大家同一秒歡呼；抬頭看到黑太陽 |
| 之後 | 15 秒內刺眼，影子回來，再歡呼一次 |

## 真實 ↔ 我們

看法：雲端抓 YouTube 每支影片公開的三張縮圖格（約在 25%、50%、75% 處）看，**沒有看動態影片、沒有聽聲音**。標「本機看過」的時間點來自 `docs/weather-interact/evidence/evidence-3.md`，不是雲端自己看的。

| 來源 | 真實看到什麼 | 我們怎麼做 |
| --- | --- | --- |
| [西班牙實時](https://www.youtube.com/watch?v=xJauLxY9SdA) | 縮圖：同一個鏡頭，全食前後都是刺眼黃光，中間整個黑掉。本機看過：0:52→1:21 變黑、1:21～3:05 全食、3:20 刺眼 | 停在遮九成，最後 45 秒到全黑，全黑約 3 分 13 秒，時程與播報同一條 `eclipseAt`，15 秒內回到刺眼 |
| [NASA 月牙光斑照片](https://commons.wikimedia.org/wiki/File:Crescent-shaped_Shadows_(36593191072).jpg) | 樹蔭裡放一塊白板，上面是很多顆模糊、互相重疊、方向一致的月牙 | 樹蔭裡鋪大小、清晰度不一的小月牙，上下左右顛倒（針孔成像），隨遮的程度變瘦 |
| [影帶](https://www.youtube.com/watch?v=oIdrdf3hCD0) | 縮圖：地磚上幾乎看不出條紋 | 明暗差最多 3%，只在全食前後 20 秒；**沒看到它移動**，速度是猜的 |
| [Vicuña](https://www.youtube.com/watch?v=-fSAJ3OQj3U) | 縮圖：很多人站著一起朝同一邊看；全食是黑圓加白色日冕 | 前 30 秒起陸續抬頭，全食開始和結束同一秒歡呼 |

沒有畫面依據的：直視後的殘影（顏色、五秒）是照「強光後看到補色」的常識和設計稿做的。蟋蟀叫、變涼只有文字依據，聲音沒有做，只給 `o.quiet`（0～1）讓本機接。

## 接點（本 PR 沒有改別的檔）

`kit`＝`{ gl, glState, WebGL, height(x, z) }`（前三個同 `odin-weather-stage.mjs` 的 `kitOf`；`height` 往上為正，同 `installTouch`）。每格 `o = touch.step({ ms: gfx.clock(), event, hero: { x, z }, people, view, proj, level, reduced, … })`，再把 `o` 交給畫的那幾支。`event` 就是 `eventsAt()` 給的那一筆，`people` 沿用雨雪碰人那份名單（最多 24 人，多的不看）。回 `null`＝沒有事件，什麼都不用做。

- `o.reacts`：這一格輪到誰有反應（`{ id, kind }`，`look` 抬頭、`cheer` 歡呼），接既有的表情。照編號算，每支手機同一刻。
- 事件結束或換圖叫 `clear()`，整個收掉叫 `free()`，顯示卡環境重建叫 `lost()`。
- 新檔要加進 `scripts/dashboard-static-files.json` 並重產清單。建議和天空奇觀一樣用動態 `import()`。

- 多給：`sun`（天空畫太陽的那個方向，要用 `photoSun()` 校過的）、`trees`＝`[x, z, 樹冠半徑, 樹冠離地]`，最近的 6 棵會用到。
- `ground(o, view, proj)`：地面畫完、人物之前。`screen(o, 寬高比)`：整個畫面之後、介面之前。
- `o.strength`、`o.leaving` 直接給 `odin-sky-wonders.mjs`，取代照階段算的強度，全黑才會剛好 3 分鐘。`o.shadow` 乘在影子深淺上（全食＝0）。

## 測試頁

`node scripts/sky-interact-lab/serve.mjs`，開它印出的網址加 `?kind=eclipse`（手機看加 `--lan`）。可切各個階段、1～24 個假人、減少動態、時間 30 倍。小鎮、天空、太陽、月亮、天上的虹是測試頁自己畫的替身；正式的天空在 PR #1101（已含在 #1128）。截圖：`node scripts/sky-interact-lab/shoot.mjs eclipse <資料夾>`。

測試：`node --test scripts/test-g211-odin-eclipse-touch.mjs`（瀏覽器位置用 `CHROMIUM_PATH` 指定）。

## 成本（沒在手機上量過）

零貼圖。地上的光斑與條紋合成 1 次繪製，只鋪在樹蔭和主角附近；每點看 9 個格子，是這支最貴的地方。刺白／殘影 1 次全螢幕，只有直視過太陽才畫。全食中、沒有事件、第 4 級：一個指令都不送（舞台最多只給到第 3 級：天氣進行中不准消失，12/30）。減少動態：刺白減半、條紋不畫。

![遠](eclipse-far.webp) ![近](eclipse-near.webp) ![最強](eclipse-peak.webp) ![直視](eclipse-stare.webp) ![殘影](eclipse-image.webp)
