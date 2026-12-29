# app.js 拆檔最後五包（M10～M14）

先讀 `cloud-common.md`。只搬不改：玩家看到的畫面與操作完全不變。

## 已知事實
- M1～M9 已合併。`ops/ro-stack/dashboard/app.js` 現在 6,882 行；五包搬完約 4,065 行。
- 2026-12-29 已對 `main` 的 `bfd3387c6` 試搬：五包都通過逐字檢查（宣告逐字相同、載入順序沒問題）。**沒有跑過**登記、完整測試與瀏覽器。
- 檢查時發現三個名稱在載入當下就會執行，已列入「留在 app.js」：`afkLabelHold`、`farmTargetRouteBlockerMessages`、`worldMapTravelLifetime`。

| 包 | 新檔 | 內容 | 約幾行 |
|---|---|---|---|
| M10 | `player-character.js` | 角色標頭、轉職、裝備、服務、戰利品 | 593 |
| M11 | `player-skills.js` | 技能樹、素質與技能點 | 627 |
| M12 | `player-map-info.js` | 掛機狀態文字、狩獵地圖資訊 | 452 |
| M13 | `player-world-map.js` | 世界地圖選圖、傳送過場、等待（要先做 M12） | 599 |
| M14 | `player-account.js` | Discord／Google 連結、角色建立與選擇、重置 | 546 |

## 準備
工具在同一分支的 `docs/cloud/appjs-tools/`。放到工作樹**外面**，不要提交進產品分支：
```sh
git fetch origin main docs/G8L-211-weather-briefs:refs/remotes/origin/docs/G8L-211-weather-briefs
mkdir -p ../appjs && git archive origin/docs/G8L-211-weather-briefs docs/cloud/appjs-tools | tar -x -C ../appjs --strip-components=2
npm ci
BASE=$(git rev-parse origin/main)   # 固定這個 SHA，整批都用它
```
所有工具都在專案根目錄執行（會用專案的 `acorn`）。

## 每包步驟（一包一個提交，要能單獨退回）
```sh
T=../appjs/appjs-tools; mkdir -p ../ev
node $T/move.mjs . $T/packages-head.tsv M10
node $T/check.mjs . $BASE ../ev/verbatim-M10.md      # 要 CHECK PASS
node $T/register.mjs .                               # 不能有 LINT LEFT
bash $T/quick-gates.sh .                             # 每行都要 rc=0（main 本來就紅的除外）
node $T/affected.mjs . $BASE ../ev/M10               # 受影響的測試清單
node $T/pps-tests.mjs .                              # 讀整頁原文的測試，也要跑
node scripts/g211-affected-check.mjs --base $BASE --static-only --jobs 1
git add -A && git commit                             # 標題以「G8L-211: 」開頭
```
- 受影響清單用 `run-each.mjs` 逐支跑，`compare.mjs` 比對改前改後；`browser-filter.mjs` 會列出需要真瀏覽器的，那些寫「未驗證」。
- 搬失敗時工作樹可能改到一半：先確認 `git status --short` 是空的再重來。
- 工具參數以各檔開頭註解為準。

## 紅了怎麼辦（不改斷言）
- 出現 `LOAD-TIME` 或 `TDZ`：把該名稱加到 `packages-head.tsv` 的「留在 app.js」欄，重搬。
- 測試用檔名讀 `app.js` 而找不到搬走的函式：改成讀 `playerPageSource()`，或把鍵改成新檔名（`rekey.mjs`、`rekey-const.mjs`）。只改讀檔，斷言一行不動。
- 測試用「A 開頭到 B 開頭」切一段原文，中間夾到留在 app.js 的敘述：把 A～B 整段留在 app.js，不要硬搬。開工前先找：`git grep -n "indexOf('\(const\|function\|let\) " -- scripts tests`。
- 牽到 `odin-*` 的檔或測試：那段留在 app.js，不改 odin。
- `check-no-state-polling` 說新檔有讀取或計時器：把既有登記拆給新檔，合計不變，不可增加。

## 完成條件
- 五個提交；每包 `CHECK PASS`；改前改後測試沒有新紅。
- `app.js` 4,100 行上下；新檔都是一般 `<script defer>`，排在 `app.js` 前面。
- 附：五包逐字表、每包留在 app.js 的名稱與理由、下載大小（壓縮後）差多少。

## 牽動與撞檔
- 別的 PR 也會改 `app.js`（NPC 語音）。它改的地方不在這五包內，但合併前要重抓 `main` 再從頭重放一次，不要手動解衝突。
- 不碰：`odin-*`、`npc-chat*`、`dashboard.mjs`。
