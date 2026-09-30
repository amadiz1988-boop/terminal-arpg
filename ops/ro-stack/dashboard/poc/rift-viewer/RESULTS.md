# RIFT_VIEWER_POC_V1 奧丁之眼（空間裂縫戰鬥窺視原型）

LOG 視窗內可拖曳的小型戰鬥畫面。世界觀取自北歐神話：奧丁以一隻眼換取密米爾之泉的智慧，裂縫是這隻眼望向米德加爾特的開口。畫面依伺服器已輸出的唯讀狀態重畫，不建立第二套遊戲連線，也不送出任何指令。

## 檔案

- 元件：`ops/ro-stack/dashboard/rift-viewer/`（rift-core.js、rift-sources.js、rift-viewer.js、rift-viewer.css）
- 原型頁：`ops/ro-stack/dashboard/poc/rift-viewer/`
- 怪物原比例動作素材：`scripts/extract-ro-monster-actions.ps1` → `scripts/build-ro-monster-actions.mjs` → `public/ro/client/monster-actions/`（授權 Client 衍生檔，本機私有，不進 Git）
- 測試：`node --test scripts/test-rift-viewer.mjs`
- 預覽：`node ops/ro-stack/dashboard/poc/rift-viewer/serve-preview.mjs` → http://127.0.0.1:8799/poc/rift-viewer/?open=1（加上 `&source=live` 讀取本機已登入角色）

## 比例

- 依據：roBrowserLegacy `6470972` `src/Renderer/SpriteRenderer.js`，sprite 尺寸 ÷ 175 × xSize(5)，即 35 個原版像素等於地圖一格。
- 裂縫一格 24px，角色與怪物同乘 24/35，保留原始像素。
- 舊的 `public/ro/client/monsters/*.webp` 是 `build-pilot-monsters.mjs` 以 trim＋fit contain 縮放到 96×96 的縮圖，失去原始尺寸，裂縫不再使用。
- 新素材從 data0.grf（sha256 913402ac…）讀取 127 對 ACT/SPR，逐檔比對 monsters manifest 雜湊，依 ACT 圖層原尺寸合成 stand/move/attack/hurt/die 八方向；每幀獨立裁切並記錄腳底原點。例：波利 37×36、瘋兔 29×26、綠棉蟲 34×27、大嘴鳥 64×90、初心者 36×72。

## 資料來源

| 畫面內容 | 來源 |
|---|---|
| 角色位置 | `/api/live-position`（每 0.5 秒） |
| 周圍怪物、職業、HP | `/api/events` 的 live 投影（COMBAT_PAGE，含 monsters） |
| 攻擊、命中、傷害、擊殺、拾取 | `/api/events` combat lines，怪物編號與 monsters.id 同為 rAthena `md->id` |
| 地面 | `/ro/maps/<map>.fld2.bin` 可走格＋原版小地圖顏色 |

## 奧丁之眼開合

- LOG 內只放一個可拖曳的閉眼圖示，點一下（或 Enter）睜眼：圖示閃光溶解，裂縫撕開；按裂縫右上的 × 闔眼，回到圖示。
- 睜眼後裂縫四周不斷浮出同色系的淡淡盧恩符文向上飄散，像符文撐住裂縫；戰鬥越多，符文越密越亮，剛睜眼時會先湧出一陣。
- 三個主題：C 星空符文（預設）、A 金鴉枝眼、B 符文石盤，玩家選擇存在 localStorage；正式版放在「系統」分頁，原型頁上方選單模擬。素材見 `ops/ro-stack/dashboard/assets/odin-eye/SOURCE.md`。

## 戰鬥動作與紙娃娃

- 原 showcase 的 `attack` 取自 ACT 第 32 組，即 roBrowser 動作 4 READYFIGHT（備戰姿勢），不是揮擊。
- `scripts/extract-ro-character-actions.ps1` → `scripts/build-ro-rift-character-actions.mjs`（純 JS 合成，`scripts/lib/ro-act-compose.mjs`）從 data0.grf 產出 7 個一轉職業男女身體、84 髮型、54 組武器的 READYFIGHT(4)、ATTACK1(5)、HURT(6)、DIE(8)、ATTACK2(10)、ATTACK3(11)、SKILL(12)，格式同 showcase（96×160、原點 48,108、錨點），輸出到私有 `public/ro/client/rift-actions/`。
- 攻擊種類依 roBrowserLegacy `src/DB/Jobs/WeaponAction.js`；武器、盾、頭飾由 Dashboard 的 `roAssetResolver.resolvePaperDoll` 解析，與角色展示頁一致。
- 顯示規則：命中事件播放一次揮擊；交戰中空檔維持 READYFIGHT；HP 0 為 DIE。
- 9 組示範角色驗收（初心者劍／空手、劍士長矛／劍、魔法師杖、弓箭手弓、服事鈍器、商人斧、盜賊短劍）：攻擊種類全部符合動作表，實際播放揮擊，無錯誤。
- 資產索引只收錄部分裝備：1101、1401、1601、1701 不在索引內時武器圖層與攻擊種類會退回空手；示範改用 1102、1405、1602、1702。

## 音效

- 裂縫不播放任何聲音，戰鬥音效只由 LOG 播放（正式版為 app.js `presentCombatEvent`）。
- 整合規則：裂縫開啟時，Dashboard 把 LOG 整批延後與裂縫相同的觀測延遲（預設 900ms）再顯示與發聲；裂縫關閉時維持即時。這樣只有一套聲音，並與畫面同一刻。
- 原型頁 LOG 以相同對照表發聲，並記錄每個事件的觸發次數；9 組測試的重複次數皆為 0。

## 頭部

- 髮型沿用 Dashboard 展示頁規則：依身體同一幀的頭部錨點疊上 hair back／front 兩層。
- 即時模式從 `/api/session?view=entry` 讀取性別與髮型；髮色目前使用預設色。

## 互動

- 畫面與 LOG 行一起延後約 0.9 秒播放；LOG 行在事件播放時由裂縫飛出。
- 滑鼠指向含怪物編號的 LOG 行，裂縫以金色 ᚨ 標出該怪物。
- 選定目標、命中時，邊緣朝該怪物方向鼓起；擊殺時邊緣起波紋、多一道裂紋並浮現符文；拾取時浮現符文；長時間沒有戰鬥時裂縫慢慢收窄；拖曳時邊緣向後拖尾。

## 已知限制

- 伺服器沒有「怪物攻擊角色」與技能事件：施法（SKILL）與受擊（HURT）動作已備好素材，但沒有事件可觸發，因此不顯示；弓箭飛行、魔法特效素材也尚未轉檔。
- 角色只有既有初心者與一轉身體圖，已含髮型，未含髮色與裝備；二轉以上以一轉外觀代替。
- combat lines 沒有伺服器時間戳，播放順序依抵達時間。





## Dashboard 整合（codex/odin-eye-rift，基準 86430f46 = Production 現行內容）

- `index.html` 在 app.js 前載入 `rift-viewer/rift-core.js`、`rift-sources.js`、`rift-viewer.js` 與樣式；「系統 → 介面／主題」新增「奧丁之眼 → 眼睛樣式」（預設星空符文）。
- `app.js` 只新增程式碼：掛載到 `#hunt .combat-window`，以 `createPushSource` 接收頁面既有的戰鬥行、live 投影與外觀，不新增任何請求。
- 凍結的 `renderEventDelta`、`renderNativeCombatDelta` 逐字未改；睜眼時由掛載的包裝層先把訊息交給裂縫，延後同樣的觀測延遲再呼叫原函式，因此 LOG 文字與戰鬥音效只出現一次並與畫面同步；闔眼或 reset 時直接呼叫原函式。
- 驗收：`scripts/test-odin-eye-dashboard.mjs` 5/5、`scripts/test-rift-viewer.mjs` 7/7；22 組既有 Dashboard 測試與基準版本結果完全相同（基準原本失敗者維持相同失敗）；整合版 Dashboard 以唯讀預覽（非 GET 拒絕）載入真實登入角色，睜眼、闔眼、系統選項切換皆正常。

## 私有素材交付

- 清單：`docs/project-control/odin-eye-rift-v1-private-assets.json`（284 檔、41,040,662 bytes、asset_tree_sha256 558f45bb…）。
- 產生：`node scripts/build-odin-eye-private-asset-record.mjs --assets <含素材的 checkout> --stage <空目錄>`；已暫存於 `C:\Users\Administrator\.codex\private-assets\odin-eye-rift-v1`。
- 三個路徑已加入 `.gitignore`，不進公開 Git。缺少素材時裂縫仍可開啟（怪物以霧狀顯示、角色用已追蹤的 showcase 身體、閉眼圖示空白）。
