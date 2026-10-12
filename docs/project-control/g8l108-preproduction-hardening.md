# G8L-108 Pre-Production Source Hardening（POST-GLASS MERGE）

日期：2026-10-03　基準：Web `b33924ef` → 本輪提交；Native `04ae1c14`（未修改）
G104 未觸碰；Production、DB、OAuth secret、回填、restart／reload／lease 均未執行。

## A 舊一轉志願路徑

| 位置 | 動作 | 狀態 |
| --- | --- | --- |
| `dashboard.mjs` session 查詢（`terminal_target_job$` LEFT JOIN）、`queryCharacter`、`/api/session`／`/api/state` 投影 `targetJob` | 讀 | HISTORICAL_READ_ONLY |
| `app.js` 舊任務頁一轉提示、`#firstJobChoices`（Quest 頁已由世界樹取代並隱藏） | 讀；點擊會呼叫已回 409 的 `/api/job-target` | HISTORICAL_READ_ONLY／RETIRED_FAIL_CLOSED |
| `/api/job-target` | 直接回 409 `first_job_intent_retired`；其後寫入程式已刪除 | RETIRED_FAIL_CLOSED |
| `saveFirstJobTarget`（唯一 `terminal_target_job$` 寫入者） | 已刪除 | REMOVED |
| `queueJobChangeAction` route／talk | 第一行回 409 `first_job_route_retired`；其後依 targetJob 判斷的區塊已刪除 | RETIRED_FAIL_CLOSED |
| `reconcileNoviceOnboarding`（含 targetJob 查詢） | `noviceOnboardingRetired` 恆為 true，函式開頭即返回 | RETIRED_FAIL_CLOSED |
| `queueOnboardingAdvance／Graduate`、`/api/onboarding/resume` | 送出命令前回 409 `onboarding_retired` | RETIRED_FAIL_CLOSED |
| `templates/terminal_academy_job_change.txt`（舊 `ro-stack.ps1` 安裝的學院 NPC，讀 `terminal_target_job$`） | 只能由 talk 開啟，talk 已退休；Native `G8L_HubJobChange` 不讀此變數 | RETIRED_FAIL_CLOSED（不可達） |

ACTIVE_WRITE = NONE。新角色建立不寫 targetJob；世界樹轉職選項只來自 Native 規則表。歷史資料列未刪除。

## B Native 完整建置

建置來源：`git archive 04ae1c14` 匯出到 `C:/Users/Administrator/.codex/builds/g8l108-native-04ae1c14`（容量計畫 PASS），
MSBuild 2022 BuildTools，`rAthena.sln Release|x64 /m`。

| 項目 | 結果 |
| --- | --- |
| 正式設定建置 | FAIL：`map-server`、`map-server-generator` 編譯失敗；login／char／web／工具執行檔成功 |
| 第一個斷點 | `src/map/world_tree_job_change.hpp(72,106)` C2001「常數中有新行字元」、`src/map/script.cpp(6143)` C3688（字串「轉職服務尚未開放」） |
| 根因 | G108 Native 新增的中文字串常值為 UTF-8（無 BOM）；專案 vcxproj 未設 `/utf-8`，MSVC 以系統字碼頁 936 讀入而損壞。G108 Native 測試腳本自帶 `/utf-8`，因此先前語法檢查與單元測試未暴露 |
| 受影響檔 | `world_tree_job_change.hpp`、`world_tree_job_change_runtime.hpp`、`persistent_agent_service_hub.hpp`、`script.cpp`（各 1～2 行中文常值） |
| 診斷建置（環境變數 `_CL_=/utf-8`，未改任何檔） | PASS：`map-server.exe`、`map-server-generator.exe` 連結完成。僅作診斷，不是候選成品 |
| Native 測試 | 轉職 102、服務入口 PASS、卡片合成 49、命令契約 708 全 PASS |

依停止條件，Native 原始碼未修改，等待 PC 決定修法。最小修法候選：
1. 把四個檔中的中文常值改為 `\\u` 跳脫或改用 ASCII 原因碼，由 Web 顯示中文（不改建置設定）。
2. 在 map 專案加 `/utf-8`（改變全專案編譯設定，影響面較大）。

建置目錄約 2.09 GB 暫留作診斷證據：owner G8L-108，原因 NATIVE_BUILD_ENCODING_FAIL，保留至 PC 決定後依精確清單清理。

## C 私有髮色素材

清單：`docs/project-control/g8l108-hair-color-private-assets.json`（只含雜湊、大小、執行時相對路徑，無圖檔、無客戶端或萃取路徑）。

| 項目 | 值 |
| --- | --- |
| 數量 | 756／756（male／female × 42 × 9），重複 0、缺漏 0、多餘 0 |
| 內容綁定 `assetSetSha256` | `db71537aa924fdde8433953fb51208064631e5e1221817357a3e545a10f2e1c0`（正式綁定值，不受換行轉換影響） |
| 清單檔 SHA-256（LF） | `b4002fe1bf39cec8b9850f2eb5d8897cbd9c14542a9a0a93b5a642ea605f4a04` |
| `index.json` | `d661cea2feaf911295c8dc5809192cc0621af16acbfb6b9cb249c428748f06dc` |
| 產生／驗證工具 | `scripts/build-ro-hair-color-paperdolls.mjs`、`scripts/build-hair-private-asset-manifest.mjs` |

生成紀錄（含萃取檔名）已移出玩家可存取目錄，產生器改為 `--generation-manifest` 另存。

備援規則：只有髮色 0 可退回同髮型的舊預設色紙娃娃；`index.json` 讀不到時只開放「預設」色；1～8 號缺圖時不顯示頭髮圖，不會換成其他髮型或顏色。Browser 已驗證素材整包缺少的情境。

## D OAuth 上線準備（G108 OAUTH_APPLICABILITY = REQUIRED）

| 提供者 | 環境變數 | 接受的回呼 | 憑證檢查 |
| --- | --- | --- | --- |
| Google | `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GOOGLE_REDIRECT_URI` | `https://play.g8land.com/auth/google/callback` | READY，binding `1c95cc709f10ccbf10b971c188556f30650845ebdb8d99f2677db153287a80dc` |
| Discord | `DISCORD_CLIENT_ID`、`DISCORD_CLIENT_SECRET`、`DISCORD_REDIRECT_URI` | `https://play.g8land.com/auth/discord/callback` | READY，binding `5852b7de0b5366527f4e352c58ee755cdbfad99823634067120165ad6819df13` |

驗證工具：`scripts/check-g108-oauth-release-readiness.mjs --secrets <json>`，使用 Dashboard 實際的 OAuth 設定驗證器，
只輸出存在與否、回呼與 SHA-256 綁定（`sha256({provider, clientIdSha256, redirectUri, secretSha256})`），不輸出密鑰或 Client ID；已用程式比對確認證據檔無洩漏。
密鑰來源：本機 `C:/Users/Administrator/.codex/secrets/ghost-island-oauth.json`（限 Administrator／SYSTEM，未進 Git）。

注入缺口（OAUTH_SOURCE_GAP）：`ops/ro-stack/dashboard-service.ps1` 以 `Start-Process` 啟動 Node，只設定 canary、supply policy、M1 fixture 與 host 變數，並在 finally 還原；
沒有任何 OAuth 變數的注入。現行唯一可行的接縫是同一模式：在 Start-Process 前從受 ACL 保護的密鑰檔設定六個程序層級變數、啟動後還原，不寫入 Machine／User 環境、不記錄值。
此修改屬部署工具（G104 範圍），本工作線未修改。G104 注入後以同一工具重算 binding 比對即可。

## E 48 點回填

| 項目 | 內容 |
| --- | --- |
| 資格 | 非轉生職業、尚未有 `renewal_start_status_points_48` grant、離線、且「已花能力成本＋status_point ≤ statpoint[base_level] − 48」 |
| 預演 | 只讀 transaction；輸出每位候選的 charId、目前 status_point、目標值，以及候選集合 SHA-256；在線角色另列不寫 |
| 執行 | 需 `--execute --confirm-set <預演 SHA> --authorization <受治理發布 ID>`；集合變動即拒絕 |
| 寫入 | 同一 transaction 寫 grant＋比對後寫入 `status_point=target WHERE online=0 AND status_point=預演值`；失敗回滾 grant |
| 冪等 | grant 唯一鍵＋compare-and-set；重跑不會再加 |
| 讀回 | 每筆提交後讀回 status_point 與 grant，`readbackOk` |
| 測試 | 28 項（模擬資料庫） |
| Production | NOT_RUN |

## F 回歸

| 範圍 | 結果 |
| --- | --- |
| 新角色 Browser（桌面 1440×900＋390×844） | 19 steps PASS：無一轉志願、標題只有「建立角色」、42 髮型、hair=7／hairColor=4 送出一致、遊戲內紙娃娃為 `hair-7-c4` 新圖、南門、無新手任務、世界樹一轉 10／10、舊 thief 志願不影響、素材缺少備援 |
| 世界樹 G108／G107 完整／G24 還原 Browser | 16／18／16 PASS |
| G95 Glass Browser（超越後的 9 頁籤契約，default 主題） | 27 cases PASS，3 寬度，overflow 0，errors 0 |
| G95 Glass heroine 主題列 | ENV_BLOCKED：私有 UI 主題包未實體化，頁面依設計退回 default |
| Web 元件 | 直接掛機 11、建角 61、回填 28、外觀 9、服務入口 19／12／49、世界樹 15／19／16、倉庫 15、商人 14／9、精煉 24／32、卡片 21、轉職、南門 8、同圖掛機、世界地圖、Google 10、Discord 25 全 PASS |
| 主控台錯誤／水平溢出 | 0／0 |

