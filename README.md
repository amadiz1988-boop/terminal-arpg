# 鬼島傳說

遊戲邏輯在 Native（rAthena fork，`ghost-island-rathena`）的常駐角色（PA，程式內稱 persistent agent／SERVER_AGENT）。Web 只觀察並下指令，等同原廠客戶端；結果由 Native 主動推送（211 轉接站，不輪詢）。（FEATURES.md、DECISIONS.md）

## 架構現況

角色由 Native 24 小時掛著；網頁只是看與遙控，斷線或關掉不影響角色。OpenKore 已退場且不恢復。（FEATURES.md）

使用者原則：角色照原廠存；PA 是不登出的常駐角色，意圖照 autotrade 形狀（一份意圖小表，進入寫、停止刪）；其餘只在記憶體由意圖推導；Web 是觀察加上指令的客戶端。（DECISIONS.md）

211 之後，狀態變化走推送。推送斷線會鎖畫面並自動重連，不回到輪詢。（FEATURES.md）

## 玩家看到的狀態

玩家只看到三種狀態：掛機中、補給中、待機中。內部狀態不外露；連線問題是連線提示，不是角色狀態。（FEATURES.md）

收攏設計（設計交付，不是已實作）要讓 Web 標題只翻譯 Native 的這三態和原因：沿用既有 `phase`／`standbyReason`，外部 phase 限既有 `AUTO_FARM`／`SUPPLY`／`IDLE`。（PLAN.md）

## 目前進行中

PA 拆分重構（`pa.cpp` 的 M 系列／C 系列）：Stage 0（PR-A／PR-B／PR-C／PR-D，只搬、逐位元組）與 M0（搬移工具）已完成；M1（具名 namespace 與 runtime 型別）進行中；M2～M11 與整併段 C1～C13 未開始。（REFACTOR-TRACKER.csv、QUEUE.md）

Stage 0 完成後，下一步依 ARCH 進 M0～M11，PA 功能凍結持續到 M11。同日決定已調整：各模組純搬移合併後，緊接該模組的收攏 PR，該收攏不受 M11 凍結限制；不觸及該凍結的 Web 項可先做。（QUEUE.md、DECISIONS.md）

角色狀態收攏：設計已審過，尚未實作。方向是角色資料只留原廠存檔（線上從 Native 推送讀，離線／選角讀 char 最後存檔），恢復意圖照 autotrade（進入寫、替換覆寫、停止刪、開機依意圖叫回）。建議最小新增 `persistent_agent_intent`，這是 schema 建議，DDL 待部署前核准，不是已執行的 migration。排程是 M 純搬移合併後做該模組收攏；先開工的是 Web gone 與 Web rainbow。管理救援的舊 rainbow 延到 M02 單一意圖表上線後再做。（PLAN.md、DECISIONS.md）

狀態收攏增量估 13–25 人日（INFERENCE，不是日曆天承諾）。（PLAN.md、DECISIONS.md）

## 正式機

遊戲尚未公開。正式機上的玩家都當測試人員，不顯示「維護中」。（FEATURES.md）

功能細目與「名稱容易誤會」的對照，以功能地圖為準；該圖快照日期是 2026-10-18，其後進度以上面三節與 [docs/CURRENT_STATUS.md](docs/CURRENT_STATUS.md) 為準。（FEATURES.md）

## 新工作先讀這裡

下表每個路徑都用 `git ls-files` 對本分支所跟的 `origin/main` 核對過，檔案都在，本輪沒有刪列。（git ls-files）

| 文件 | 用途 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 專案規則、source of truth、修改邊界、測試與提交流程 |
| [docs/CURRENT_STATUS.md](docs/CURRENT_STATUS.md) | 已完成、進行中、下一步與最新檢查快照 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 實際檔案分層、API、模擬、資料庫與執行環境 |
| [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md) | 玩家循環、系統責任、RO 來源與產品邊界 |
| [docs/TODO.md](docs/TODO.md) | 可單次接手的優先任務與完成條件 |

之後的 Work／Codex 只需要依上述順序讀取，再依 `TODO.md` 選一個明確範圍。版本歷史與來源稽核放在 `docs/DEVELOPMENT_REVIEW_LOG.md`、`docs/RO_SOURCE_BASELINE.md`、`docs/*_SOURCE_AUDIT.md`（這些稽核檔也在版本庫：`docs/OPENKORE_PICKUP_WEIGHT_SOURCE_AUDIT.md`、`docs/RO_DEATH_RESPAWN_SOURCE_AUDIT.md`、`docs/RO_FLY_WING_SOURCE_AUDIT.md`、`docs/RO_MONSTER_RESPAWN_SOURCE_AUDIT.md`、`docs/RO_STATUS_POINT_SOURCE_AUDIT.md`、`docs/RO_WEIGHT_SOURCE_AUDIT.md`）。（git ls-files）

產品鐵律見 [RO_AUTOMATION_PRODUCT_CONSTITUTION.md](docs/RO_AUTOMATION_PRODUCT_CONSTITUTION.md)，OpenKore 行為盤點見 [OPENKORE_FEATURE_AUDIT.md](docs/OPENKORE_FEATURE_AUDIT.md)（盤點檔還在；產品上 OpenKore 已退場且不恢復，見上方架構現況）。發布驗收見 [RELEASE_STRESS_GATE.md](docs/RELEASE_STRESS_GATE.md)，工作追蹤索引見 [ISSUE_BOARD.md](docs/ISSUE_BOARD.md)。（git ls-files、FEATURES.md）

## 目前玩家入口

`archive/legacy-vinext-demo/README.md` 仍在版本庫，記錄已封存的 Vinext／D1 瀏覽器原型。現況的玩家入口語意是 Web 觀察與下指令，不是該原型，也不是 OpenKore。（git ls-files、FEATURES.md）

## 目前可玩範圍

可玩範圍的細目不在本檔重寫，以免和功能地圖打架。總覽：角色常駐在伺服器；頁籤為掛機、世界樹、能力、技能、裝備、道具、地圖情報、排行榜、郵件、系統；專案不做任何任務。世界接管（FREE_AGENT 自主行動）還沒有。（FEATURES.md）

完整進度與未完成項目以 [docs/CURRENT_STATUS.md](docs/CURRENT_STATUS.md) 為準。

## 固定來源

- rAthena Renewal：`e985006171d2eb320ee512a653f4c83aea3d81b6`
- OpenKore：`51de1ddfc4449ae5217f6886de702f87ca934030`

來源識別與 URL 位於 `game/ro/source.ts`（檔案在版本庫）。未能由固定來源或可重現驗收證明的公式、物品、技能、地圖與功能，維持 `【資料不足，無法確認】`，不進入正式資料。（git ls-files）

上面兩筆是版本庫裡既有的來源鎖定，不是「OpenKore 仍在跑」。產品自動化已改由 Native PA 執行，OpenKore 不恢復。（FEATURES.md）

## 開發與驗證

```bash
npm install
npm run dev
npm test
npm run lint
npm run test:active-web-entrypoint
```

`package.json` 仍有 `dev`、`start`、`test`、`lint`、`test:active-web-entrypoint`。（git ls-files）

文件整理只變更 Markdown 時，至少執行 `git diff --check`；改動程式、API 或玩家流程時，依 [AGENTS.md](AGENTS.md) 執行對應 Dashboard 測試。

## 本機 RO stack

Windows 本機 stack 腳本仍在版本庫。下列入口是既有檔案，不是正式機位址，也不代表 OpenKore 仍是現行自動化（OpenKore 已退場，見架構現況）：（git ls-files、FEATURES.md）

```text
setup-local-ro.cmd          首次抓取固定來源、編譯與建立資料庫
start-local-ro.cmd          啟動 rAthena 與 MariaDB
health-local-ro.cmd         檢查服務、連接埠與資料表
start-local-playable.cmd    啟動本機可玩控制頁
test-local-playable.cmd     驗證本機可玩流程
stop-local-playable.cmd     停止本機朋友測試與本機服務
```

操作方式見 [docs/RO_LOCAL_SERVER_ARCHITECTURE.md](docs/RO_LOCAL_SERVER_ARCHITECTURE.md)（檔案在版本庫）。本機密碼、來源 checkout、log 與程序狀態位於 `.local/ro-stack`，不加入 Git。Vinext／D1 網站原型的封存狀態，以 `archive/legacy-vinext-demo/README.md` 與 `docs/CURRENT_STATUS.md` 為準。（git ls-files）

## 標準新工作啟動指令

```text
請先讀取 AGENTS.md、docs/CURRENT_STATUS.md、docs/ARCHITECTURE.md、docs/GAME_DESIGN.md、docs/TODO.md，再檢查 git status。只處理 TODO 中指定的一個範圍，先列出相關 source of truth、完成條件與預計修改檔案；完成後執行必要測試、更新現況文件，並回報實際修改與未完成項目。不要依賴舊對話，也不要改動任務範圍外的遊戲功能。
```

## 專案 Skills

需要固定流程時，按需使用 `.agents/skills/`：`$project-handoff` 用於快速接手、`$implement-feature` 用於最小範圍功能實作、`$debug-bug` 用於證據導向除錯。三者的 `SKILL.md` 都在版本庫。三者只載入必要文件與相關路徑，不包含 RO／OpenKore 背景資料，也不取代 `AGENTS.md` 的規則。（git ls-files）

## Canonical reconstruction from GitHub (V6)

Clone `amadiz1988-boop/terminal-arpg` branch `main`. With authenticated access
to the private asset repository, run:

```powershell
python -B scripts/fetch-web-runtime-private-release.py --checkout . --destination <私人目錄> --materialize
node scripts/test-canonical-web-offline.mjs
```

`scripts/fetch-web-runtime-private-release.py` 與 `scripts/test-canonical-web-offline.mjs` 都在版本庫。目的地用 clone 外面的新私人目錄。憑證從 Git credential manager 或環境變數讀取，fetcher 不保存。資產先驗證再解壓與鋪檔。被忽略的 runtime 檔留在 Git 外面。Native 請 clone 私人庫 `amadiz1988-boop/ghost-island-rathena` 的 main，並照該庫的 `CANONICAL_RECONSTRUCTION_V6.md`。這些是離線的來源／建置步驟，不是正式機路徑。（git ls-files）

## G8L-158 素材隔離

211 筆本機素材保存於 [private-assets/local-ingest/](private-assets/local-ingest/README.md)，永不部署；18 筆已引用素材原路徑暫留，交由 G8L-161 替換。詳見 [runtime 清單](docs/assets/G8L-158_RUNTIME_DEPENDENCIES.md) 與 [發布排除及測試](docs/assets/G8L-158_DEPLOY_EXCLUSION.md)。上述三個路徑都在版本庫。（git ls-files）
