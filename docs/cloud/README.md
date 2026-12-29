# 雲端工作排隊表（2026-12-29）

一個雲端窗接一條隊伍，做完一張接下一張。四條同時跑不會改到同一批產品檔。
每張完成就開 PR、回報 PR 編號，由本機審查、合併、上線。寫著「等…合併」的，前一張沒合併就先停下來回報。

| 隊伍 | 順序 | 主要改哪裡 |
|---|---|---|
| 1 劇情 | `story-1` → `story-2` →（等中控放行）`story-3` → `story-4` | 新的劇情檔與測試假故事 |
| 2 首頁程式 | `appjs-m10-m14` →（等合併）`appjs-cleanup` | `app.js`、`state-delta.js` |
| 3 推送與主程式 | `push-gacha` →（等合併）`push-n5-2b-web` →（等合併）`dashboard-slim` | `dashboard.mjs`、轉蛋頁、拍賣 |
| 4 氣象與檢查 | `weather-4-sea-fog` → `weather-5-volcanic-ash` → `fix-main-reds` → `perf-guard` | 氣象新檔、測試與檢查腳本 |

## 直接貼給雲端窗的話

**1 劇情**
> 執行 `git fetch origin docs/G8L-211-weather-briefs`，讀 `FETCH_HEAD` 裡的 `docs/cloud/story-common.md` 和 `docs/cloud/story-1.md` 照做；完成開 PR 後接 `story-2.md`，再來停下回報，等我說放行才做 `story-3.md`、`story-4.md`。

**2 首頁程式**
> 執行 `git fetch origin docs/G8L-211-weather-briefs`，讀 `FETCH_HEAD` 裡的 `docs/cloud/cloud-common.md` 和 `docs/cloud/appjs-m10-m14.md` 照做；開 PR 後停下回報，等我說已合併再接 `appjs-cleanup.md`。

**3 推送與主程式**
> 執行 `git fetch origin docs/G8L-211-weather-briefs`，讀 `FETCH_HEAD` 裡的 `docs/cloud/cloud-common.md` 和 `docs/cloud/push-gacha.md` 照做；開 PR 後停下回報，等我說已合併再依序接 `push-n5-2b-web.md`、`dashboard-slim.md`。

**4 氣象與檢查**
> 執行 `git fetch origin docs/G8L-211-weather-briefs`，讀 `FETCH_HEAD` 裡的 `docs/cloud/weather-common.md` 和 `docs/cloud/weather-4-sea-fog.md` 照做；完成開 PR 後依序接 `weather-5-volcanic-ash.md`、`fix-main-reds.md`、`perf-guard.md`（最後兩張另讀 `cloud-common.md`），每張各自開 PR。

## 幾條隊伍都會碰到的檔
靜態檔清單、檔案盤點、打包檔、流程登記、`index.html` 的載入順序：都用產生腳本重產。後合併的那個先抓最新 `main` 再重產。
隊伍 1 若需要在 `app.js` 或 `dashboard.mjs` 接線，只加一行掛入點，其餘放新檔。

## 不在四條隊伍裡的單張
`stick-camera-follow`（搖桿帶動鏡頭）自己開一個窗。它改 `odin-explore.mjs`，和 `story-3` 會碰到同一個檔，要在 `story-3` 放行前合併。

## 已完成，不用再做
`weather-1-news`、`weather-2-sky`、`weather-3-funnel` 已開 PR；`ci-restore` 已開 PR。
