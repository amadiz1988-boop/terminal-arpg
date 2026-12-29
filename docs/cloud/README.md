# 雲端工作排隊表（2026-12-29）

一個雲端窗接一條隊伍，做完一張接下一張。四條同時跑不會改到同一批產品檔。
每張完成就開 PR、回報 PR 編號，由本機審查、合併、上線。寫著「等…合併」的，前一張沒合併時照下面「一句話開工」的疊法接著做。

| 隊伍 | 順序 | 主要改哪裡 |
|---|---|---|
| 1 劇情 | `story-1` → `story-2` →（等中控放行）`story-3` → `story-4` | 新的劇情檔與測試假故事 |
| 2 首頁程式 | `appjs-m10-m14` →（等合併）`appjs-cleanup` | `app.js`、`state-delta.js` |
| 3 推送與主程式 | `push-gacha` →（等合併）`push-n5-2b-web` →（等合併）`dashboard-slim` | `dashboard.mjs`、轉蛋頁、拍賣 |
| 4 氣象與檢查 | `weather-4-sea-fog` → `weather-5-volcanic-ash` → `fix-main-reds` → `perf-guard` | 氣象新檔、測試與檢查腳本 |

## 一句話開工
雲端窗只會收到：「做第 N 隊」。照下面的順序讀檔、做完一張接下一張。

| 隊 | 先讀 | 依序做 |
|---|---|---|
| 1 劇情 | `story-common` | `story-1`、`story-2`；之後停下回報，`story-3`、`story-4` 等中控在本檔改成「可做」 |
| 2 首頁程式 | `cloud-common` | `appjs-m10-m14`、`appjs-cleanup` |
| 3 推送與主程式 | `cloud-common` | `push-gacha`、`push-n5-2b-web`、`dashboard-slim` |
| 4 氣象與檢查 | `weather-common`、後兩張另讀 `cloud-common` | `weather-4-sea-fog`、`weather-5-volcanic-ash`、`fix-main-reds`、`perf-guard` |
| 5 搖桿 | `cloud-common` | `stick-camera-follow` |

- 全部檔案都在分支 `docs/G8L-211-weather-briefs` 的 `docs/cloud/`，檔名加 `.md`。工作單只讀，產品程式從最新 `origin/main` 開分支。
- 每張各自開 PR，完成就接下一張，**不用等人回覆**。前一張還沒合併、而下一張會改到同一個檔時：從前一張的分支往上開，PR 說明第一行寫「疊在 #編號 之後」。只有工作單明寫「要先上線觀察」的才停。
- 開工前先看 `git ls-remote origin 'refs/heads/claude/*'` 與開著的 PR；那張已經有人做，就跳到下一張。
- 真的卡住才停：寫清楚卡在哪、試過什麼。

## 幾條隊伍都會碰到的檔
靜態檔清單、檔案盤點、打包檔、流程登記、`index.html` 的載入順序：都用產生腳本重產。後合併的那個先抓最新 `main` 再重產。
隊伍 1 若需要在 `app.js` 或 `dashboard.mjs` 接線，只加一行掛入點，其餘放新檔。

## 不在四條隊伍裡的單張
`stick-camera-follow`（搖桿帶動鏡頭）自己開一個窗。它改 `odin-explore.mjs`，和 `story-3` 會碰到同一個檔，要在 `story-3` 放行前合併。

## 已完成，不用再做
`weather-1-news`、`weather-2-sky`、`weather-3-funnel` 已開 PR；`ci-restore` 已開 PR。
