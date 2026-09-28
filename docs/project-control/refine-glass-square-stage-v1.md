# 精煉畫面：玻璃按鈕、方形舞台與倒影延伸（部署交接）

日期：2026-09-28。分支：`codex/refine-glass-square-stage-v1`。
使用者已選定第 3 版（方形舞台），並要求以舞台倒影補滿剩餘空白。

## 給中控的結論

- 只改一個檔案：`ops/ro-stack/dashboard/krm-frozen.css`，純新增樣式（約 75 行），沒有 JS、API、Native 或資料變更。
- 基底是現行精煉 release ref `origin/release/ci824-m1-krm-services-v1` @ `edd0972f98dd4588b4e5cbd68171331624f94eff`。
  Production 的 `krm-frozen.css` 與該 ref 逐位元組相同（git blob `eec01fc22b0616457219a7d0a8b92ec635c8d901`）。
- 引用的 6 個素材都已在 Production，這次沒有新增授權二進位檔，也不需私有素材上架。
- 桌機版除了按鈕玻璃化外版面不變；手機版（寬度 ≤ 520px）改為方形舞台與倒影。
- READY_FOR_DEPLOY_SCHEDULING = YES（需中控依 GitHub First 流程排入 manifest 部署）。

## 變更內容

1. 精煉按鈕玻璃化（桌機與手機）：保留原廠 `bt_refining_*` 圖素與三種狀態，
   改為琥珀色調、半透明玻璃底、金色細邊、上緣反光與微弱火光；停用狀態為灰暗玻璃。
2. 失敗畫面的「返回」按鈕改為煙灰色玻璃，配合失敗場景；成功畫面的兩顆按鈕維持原樣。
3. 手機方形舞台：舞台由 16:9 改為 1:1，影片 cover 裁切左右；三個格位依裁切換算
   （x' = 1.778x − 38.9%）重新定位；按鈕上移壓在鐵砧底座。
4. 手機倒影延伸：精煉視窗填滿服務區高度，舞台下緣以下鋪上翻轉、模糊的舞台底圖，
   靠近舞台較亮、往下漸暗；按鈕列與清單改為半透明，浮在倒影上。

## 驗證

| 項目 | 結果 |
| --- | --- |
| scripts/test-refine-web.mjs | PASS 31/31 |
| scripts/test-refine-risk-web.mjs | PASS 24/24 |
| scripts/test-krm-release-preservation.mjs | 3 PASS、3 FAIL；三項失敗在 release HEAD `edd0972f` 未改動時即存在（app.js、styles.css、config-editor.js 與其舊基線 `3b9a02c9` 不同，index.html 無 refine-ui.css），與本次變更無關 |
| git diff --check | PASS |
| 隔離 Browser：手機 360×780、390×844 | PASS：選裝備、確認對話框、送出後鎖定、成功、損毀、拒絕、服務未唯一時停用；視窗與頁面無水平溢位 |
| 隔離 Browser：桌機 1440×900 | PASS：成功流程，版面與原版一致，按鈕為玻璃樣式 |

Browser 驗收使用正式的 `refine-frozen-ui.mjs` 與本分支的 `krm-frozen.css`，控制器為本機 mock（無網路交易、無玩家資料、無 Production 連線）；
素材以唯讀方式讀取 Production 既有檔案。截圖存於工作樹同層 `evidence/`，未提交。
390 寬度下舞台較大時，視窗內容可能比服務區高出數像素，會出現視窗內捲動，不影響操作。

## 部署建議（交中控排程）

```text
DEPLOY_TOOL = ops/ro-stack/deploy-dashboard-manifest.ps1
DEPLOY_SCOPE = ops/ro-stack/dashboard/krm-frozen.css（單檔）
PRODUCTION_PREIMAGE_BLOB = eec01fc22b0616457219a7d0a8b92ec635c8d901
CANDIDATE_BLOB = 以本分支提交後的 krm-frozen.css 為準（見 Git checkpoint）
NEW_ASSETS = 0
NATIVE_CHANGE = NO
RUNTIME_RESTART = 依 dashboard-service.ps1 既有 manifest 流程；不需重啟 rAthena
ROLLBACK = 還原 preimage krm-frozen.css
```

排程前請中控確認：

1. release ref：本分支需併入 `release/ci824-m1-krm-services-v1`（或中控指定的後繼 ref），
   以取得可追溯的 canonical SHA。本分支只領先該 ref 一個提交，無衝突。
2. 與其他進行中的 KRM／Web 候選沒有同檔衝突（本分支只動 krm-frozen.css）。
3. index.html 的 `krm-frozen.css?v=krm-frozen-v1` 快取參數未變；若需要避免玩家端快取舊樣式，
   由部署 owner 決定是否在同次 manifest 更新版本參數（本分支未改 index.html）。

## 部署後驗收（最少步驟）

TEST_PLAYER 以真實 Browser：

1. 手機（約 390×844）開啟精煉：確認方形舞台、三格位對齊鐵砧、玻璃按鈕、下方倒影無空白。
2. 選擇裝備 → 精煉方式對話框 → 確認；按鈕在等待期間鎖定，結果依伺服器回執播放成功或失敗畫面。
3. 失敗畫面「返回」為煙灰玻璃；成功畫面按鈕正常。
4. 桌機 1440×900 確認版面與部署前一致，只有按鈕外觀改變。

## 相關工作線說明

先前的隔離分支 `codex/forge-brothers-refine-server-wiring-v1`（`1f18315e`）以舊基線
`e4db1238` 重建精煉原型；Production 已上線以 `/api/refine` 為權威的正式版本，
該隔離分支因此 SUPERSEDED，不作為部署來源。其中 Native 交易安全的查核紀錄仍可供 D 參考。

```text
PRODUCTION_TOUCHED = NO（僅唯讀比對檔案與 receipt）
PLAYER_STATE_MUTATED = NO
RUNTIME_RESTARTED = NO
```
