# G8L-271 後續單項部署驗收

本 PR 交付原始碼，狀態為 SOURCE + LOCAL STATIC BROWSER FIXTURE。正式環境存取、部署、服務重啟、DB 寫入與正式截圖均未執行。部署由專案管家依 DECISIONS 排程，G8L-271 位於拍賣 G8L-112 驗收之後。

## 旗標與啟動入口

唯一旗標為 `G8L_PETS_ENABLED`，定義在 `ops/ro-stack/pet-feature.mjs`。只有字串 `1` 啟用；未設定、`0` 及其他值一律 OFF。玩家偏好、localStorage、網址參數與 UI 均無權開啟此旗標。

Git 內的正式啟動契約入口為 `ops/ro-stack/dashboard-service.ps1 start`；該檔的 `Start-Process` 啟動 `ops/ro-stack/dashboard.mjs`，子程序繼承環境。管家在既有持久啟動 wrapper、呼叫 `dashboard-service.ps1 start` 之前設定 `$env:G8L_PETS_ENABLED='0'`；未設定同樣 OFF。日後核准恢復時設定為 `1`，經核准的單項部署流程重啟後重新載入頁面。此 PR 不修改啟動檔、不執行上述指令。

正式機目前實際入口內容與環境值：UNKNOWN，依本輪禁止 Production 存取的決策未讀取。管家於部署時核對既有入口，保留所有既有環境設定，勿輸出秘密值。

## 部署檔案與理由

以下為本卡的程式差異，管家以正式環境自身副本套用單項 patch，保留其他卡已部署的變更；依當時單項部署規則完成可回復與驗證的交付。

| 檔案 | 理由 |
| --- | --- |
| `ops/ro-stack/pet-feature.mjs` | 旗標預設、明確 disabled 回覆、寵物路徑辨識、共用偏好過濾、HTML 旗標輸出。 |
| `ops/ro-stack/dashboard.mjs` | 寵物命名空間於進入認證／DB 之前回覆 403；寵物專用偏好寫入回覆 403；混合偏好移除寵物欄位後沿用既有儲存。 |
| `ops/ro-stack/dashboard/static-content.mjs` | HTML 回覆填入伺服器旗標，沿用 `no-store`。 |
| `ops/ro-stack/dashboard/index.html` | 原始 HTML 預設 OFF，標記設定頁籤、設定面板、漫遊層；載入旗標 CSS 並更新 app 版本。 |
| `ops/ro-stack/dashboard/pet-feature.css` | OFF 時桌機與手機都隱藏標記元素及排行榜展示，程式切換頁籤也維持隱藏。 |
| `ops/ro-stack/dashboard/app.js` | OFF 停載四個寵物模組、停止寵物偏好事件儲存、略過排行榜寵物建立；ON 恢復既有流程。 |
| `ops/ro-stack/dashboard/pet-companion.js` | OFF 提前返回，停止漫遊初始化。 |
| `ops/ro-stack/dashboard/pet-companion-settings.js` | OFF 提前返回，既有偏好無法恢復寵物顯示。 |
| `ops/ro-stack/dashboard/pet-showcase.js` | OFF 提前返回，停止展示初始化。 |
| `ops/ro-stack/dashboard/pet-sprite-source.js` | OFF 提前返回，停止 renderer 初始化。 |

`scripts/test-pet-feature.mjs`、`scripts/test-g203-paperdoll-pet-browser.mjs` 與本文件為測試／驗收來源，不需部署至玩家服務。無 Native 修改、無 DB migration、無資料與資產刪除。

## 入口盤點

- `index.html`：系統設定的寵物 subtab、桌面寵物設定面板與 `#petCompanion` 漫遊按鈕。獨立頂層寵物頁籤、選單與手機導覽入口數為 0；手機沿用同一組系統設定，`mobile-nav.js` 由既有主頁籤建立「更多」。
- `app.js`：遊戲模組延後載入、前三名 `ranking-pet-showcase`、帳號偏好 hydration 與變更事件。`pet-showcase.js` 為展示 renderer。全部由同一旗標限制。
- Web 現有寵物專用 API route 數為 0；實際設定走 `/api/preferences`。OFF 時 `/api/pet`、`/api/pets`、`/api/pet-companion`、`/api/pet-showcase` 及其子路徑均回覆 HTTP 403，JSON `error=PETS_DISABLED`、`message=寵物功能暫停開放`。ON 沿用原路由解析，這些未實作路徑保持原本的認證／404 行為，沒有新增寵物 API。
- `/api/preferences` 的寵物專用 POST 回覆相同 403；混合音效／寵物 POST 只保存非寵物欄位，既有寵物偏好保持原值。GET 與非寵物偏好繼續服務。
- Native source 固定於 `ghost-island-rathena` main `e57b8b821020d3878d73a7e99256c5f32b7dc96b`：`src/map/atcommand.cpp` 有 `makeegg`、`petfriendly`、`pethungry`、`petrename`、`pettalk`；`src/map/clif.cpp` 有 `clif_parse_PetMenu`。`persistent_agent*` command bridge 查無寵物操作，Web PA transport 亦查無呼叫。原生客戶端與 GM 指令維持原狀，本旗標限定 Web 寵物功能。

## 管家部署後的桌機與手機截圖清單

桌機至少 1280×900，手機至少 390×844，各保留完整視窗截圖與 viewport、時間、部署 SHA。正式截圖狀態為 NOT_RUN，本輪 `stage/browser/g271-*.png` 僅為本機靜態 fixture。

| 狀態／畫面 | 桌機截圖 | 手機截圖 | 驗收內容 |
| --- | --- | --- | --- |
| OFF 登入後主畫面 | `off-desktop-home.png` | `off-phone-home.png` | 無漫遊寵物；既有角色、掛機與道具入口正常。 |
| OFF 系統設定 | `off-desktop-system.png` | `off-phone-system.png` | 寵物頁籤、設定與顯示勾選框均不出現；音量可儲存並重載。 |
| OFF 導覽／更多 | `off-desktop-nav.png` | `off-phone-more.png` | 主導覽、更多及選單沒有寵物入口。 |
| OFF 排行榜 | `off-desktop-rankings.png` | `off-phone-rankings.png` | 前三名及個人展示無寵物圖層。 |
| OFF 舊偏好重載 | `off-desktop-reload.png` | `off-phone-reload.png` | 原先偏好啟用的帳號重載後仍無寵物；無玩家功能開關。 |
| ON 恢復，另待核准 | `on-desktop-system.png` | `on-phone-system.png` | 寵物頁籤、設定、漫遊與既有偏好行為恢復；有既有合法展示資料才驗收排行榜寵物。 |

OFF API 另附 Network 回條：寵物 namespace 403/PETS_DISABLED；寵物專用偏好 POST 同樣拒絕；音效偏好儲存成功且寵物值維持；旗標 ON 時原本未實作路徑保持原有行為。不得為驗收新增 DB 寵物資料或變更 GM。

正式 UX 量測：首頁載入、主要 API p50/p95、操作反應、long task／掉幀均為 NOT_MEASURED。本輪僅保留靜態 fixture 導覽／互動時間、long task 與既有 loopback static handler 量測，正式部署後由管家補齊。

## 本輪驗證

- `node --test scripts/test-pet-feature.mjs`：預設 OFF 與 `G8L_PETS_ENABLED=1` 各 5/5，涵蓋真實 handler／loader 來源與隔離偏好 adapter，無 DB 連線。
- `node scripts/test-g203-paperdoll-pet-browser.mjs --evidence ../stage/browser`：桌機／手機 OFF／ON 各入口檢查及 G8L-203 既有紙娃娃／偏好瀏覽器回歸。
- `node scripts/test-master-volume-preferences.mjs`：7 項偏好回歸通過。
- `node --test scripts/test-first-load.mjs`：6 項靜態快取／HTTP component 回歸通過。
- `node scripts/check-structure-budget.mjs`、JavaScript 語法檢查、`git diff --check`：通過。
- `node scripts/test-web-full-production-superset.mjs`：BLOCKED，fresh checkout 缺少 `ops/ro-stack/dashboard/skill-ui-assets.json`；該路徑不在基準 `3548b590` Git tree，未借用正式機或其他版本補檔。
