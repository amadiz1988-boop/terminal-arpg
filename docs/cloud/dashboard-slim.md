# 網站主程式瘦身（dashboard.mjs 第三輪）

先讀 `cloud-common.md`。等 `push-n5-2b-web` 合併後才開始（同一個檔）。只搬不改行為。

## 已知事實（2026-12-29）
- `ops/ro-stack/dashboard.mjs` 7,795 行、404 KB。前一輪 M1～M11 已合併（最後一個是 PR #936，照它的寫法：新檔輸出工廠函式，需要的東西從參數傳入）。
- 最大的一塊是 `handleDashboardRequest`，約 1,370 行。

## 要做（每包一個提交，三到四包，開兩個 PR）
| 包 | 搬什麼 | 約幾行 |
|---|---|---|
| S1 | 管理端測試角色：`handleAdminTestFixtureCommand`、`runAdminFixtureNavigation`、`handleAdminFixtureNavigationRequest`、`createSupportSession` | 220 |
| S2 | 管理名冊與活動：`listAdminCharacters`、`buildAdminActivity`、`setCharacterMeta` | 170 |
| S3 | 偏好設定與排行：`queryPreferences`、`savePreferences`、`queryClassRanking`、`readNativeFarmStats` | 300 |
| S4 | `handleDashboardRequest` 裡只讀不寫的路由，搬成一個路由模組 | 看盤點 |

- 先列每包的相依（用到哪些模組層變數、誰會改它）。需要共用可變狀態的，用參數傳入，不可複製一份。
- 函式名、錯誤碼、回應內容、執行順序、權限檢查順序都不變。
- 有 `withLegacyHandlerNativeWaitPermit` 的函式不搬：它的登記以檔名為鍵。
- 不搬：指令送出、付費傳送、釋放角色、重置、存檔相關。

## 完成條件
- 搬走的函式本體逐字相同（只有相依的取法不同），附對照。
- 每條搬走的路由各測：正常、沒登入、沒權限、參數錯。
- `dashboard.mjs` 少 600 行以上；沒有循環引用；`check-structure-budget`、`check:flow-registry`、`check:no-state-polling`、`check:no-handler-native-wait` 沒有新紅。
- 新檔要進封裝清單（照 #936 改 `web-runtime-source-policy.mjs`），否則上線會缺檔。
