# 奧丁之眼伺服器時間軸（第 1 項）

2026-10-06。基底 `9f6f0fc0`（G8L-94 預備分支），分支 `codex/odin-eye-server-timeline`。

## 問題

奧丁之眼依 LOG 文字的到達時間播放。Native 戰鬥事件以約 0.3 至 1.2 秒一批送達，同一批多下攻擊在同一幀出現，再停頓到下一批，攻擊節奏不連續。

## 修改

- `rift-core.js`：`parseNativeCombatEvent` 直接讀 Native 戰鬥事件（`occurredAt` 毫秒時間、`entityId`、`damage`、`skillId`）；`createServerClock` 以近 30 秒最小（到達時間 − 伺服器時間）作為時鐘差，把伺服器時間換成本頁時間，只做一次固定平移，保留伺服器上的先後與間隔；`timeline.pushEvent`。
- `rift-viewer.js`：位置、怪物快照與戰鬥事件都以伺服器時間戳放上播放軸；整批先量測再換算；新增 `delayFor(serverMs)`。
- `rift-sources.js`：push source 增加 `pushEvents`，`pushLive`／`pushPosition` 帶伺服器時間。
- `app.js`（奧丁之眼區塊）：Native 事件逐筆送入畫面，LOG 文字與音效逐筆在同一播放時刻釋放，釋放時間不倒退以維持 ledger cursor 順序；live 快照與位置帶 `freshness.authoritativeAt`／`updatedAt`。凍結的 `renderEventDelta`／`renderNativeCombatDelta` 本文不變，眼睛關閉時 LOG 路徑不變；未新增連線或請求。

## 驗證

- `test-rift-viewer.mjs` 8、`test-odin-eye-dashboard.mjs` 5、`test-odin-eye-lifecycle.mjs` 12 全 PASS（含新增：伺服器間隔保留、釋放不倒退；凍結 renderer 與 accepted base 一致）。
- `test-odin-eye-lifecycle-browser.mjs` 1280／390 各 8 checks PASS，無 gameplay API 請求。
- 新增 `test-odin-eye-rhythm-browser.mjs`：伺服器每 0.5 秒一擊、分兩批晚到。舊版畫面間隔 [0, 0, 1499, 0, 0] ms；新版畫面 [400, 501, 601, 401, 500] ms、LOG [400, 500, 600, 400, 501] ms，畫面與 LOG 同步。
- 實際 Native 戰鬥、Production、TEST_PLAYER：NOT_RUN。

## 限制

- 文字 LOG（非 Native 事件，例如索敵行）仍依到達時間播放。
- 位置與怪物移動仍取決於 Native 匯出頻率（Web 設定 500ms），以插值補間。
- 其他玩家、NPC 不在本項（第 2、3 項）。
- 未 push、未部署；部署仍依 G8L-94 預備報告的整合順序。
