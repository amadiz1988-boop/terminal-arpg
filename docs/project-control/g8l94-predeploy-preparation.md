# G8L-94 部署前準備，2026-09-30

WORKLINE_ID = G8L90_G8L94_PREDEPLOY_PREPARATION
CURRENT_PHASE = OFFLINE_PATCH_AND_PRIVATE_DELTA_READY / WAITING_NEW_UI_BASELINE
OWNER_WINDOW = 01a0f1c5-68bd-7773-ac73-f5ac8eb6e936
INPUT_SOURCE = 7077d9b7b25ed9b01005efc6a4f587f4a94fe6c2
BRANCH = codex/g8l94-predeploy-prep
PRODUCTION_TOUCHED = NO
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS
READY / DONE = NO / NO

Linear 最新正式回報 comment `5bce4321-8fad-4dc5-af22-c20ed26abbe6`（2026-09-30T07:58:10.942Z）仍以 7077d9b7 為候選。fresh `git ls-remote` 證實原 `codex/odin-eye-rift` exact SHA 相同；未取得後繼 accepted source。原 worker 未在執行，沒有啟新工作窗、變更原 branch、搶租約或修改 G8L-95 工作樹。

## 第一斷點與窄修

`FIRST_BROKEN_TRANSITION = deferred LOG callbacks -> close/reset/page lifecycle`。

原候選 12 個既有測試本輪重跑通過；新增 10 個實際 frozen-renderer 生命周期測試初次為 2 PASS／8 FAIL。故舊 PASS 無法覆蓋本輪邊界。

- 同一 native batch 的相同 eventId 原本被重送至 Rift。
- 闔眼後新事件先推進 frozen renderer 的 cursor，舊 900ms callback 後到導致舊 LOG 遺失。
- reset 未清理 callback，舊 LOG 在 reset 後重新出現；visual fed-ID 也未 reset。
- 切頁、頁面隱藏／pagehide 未結清 callback；push source 重複 start 會遺留 interval。

`MINIMAL_FIX`：既有 app wrapper 持有延遲隊列；闔眼依到達順序 flush 一次，reset discard 並清理 visual timeline／dedup；切離 hunt、隱藏、pagehide 與 destroy 使用既有 close。Native picture admission 對齊原 renderer 的 cursor／eventId／id／at 契約，同批與跨批去重。Push source 重啟先清前次 timer。

`renderEventDelta`、`renderNativeCombatDelta` 函式本文與 86430f46 baseline 逐字相同；新增 regression 直接比較 Git 原文。Rift 維持無音效；LOG 仍唯一觸發聲音。900ms、三主題、眼睛與裂縫外觀、尺寸、CSS、index.html 均未修改。沒有第二 observer、API、連線或 gameplay runtime。

## 本輪測試

- `node --test scripts/test-odin-eye-dashboard.mjs scripts/test-rift-viewer.mjs scripts/test-odin-eye-lifecycle.mjs scripts/test-odin-predeploy-assets.mjs scripts/test-web-runtime-asset-materialization.mjs scripts/test-player-combat-authority.mjs`：45/45 PASS。
- `node scripts/test-odin-eye-lifecycle-browser.mjs`：真實 Chrome 1280×900／390×844，各 8 lifecycle 檢查，共 16 PASS；page errors 0、gameplay API requests 0。使用實際元件及 frozen renderers，素材 metadata 為空 fixture，這輪不計美術、正式 UI 或 Native gameplay 驗收。
- 語法檢查及 `git diff --check` PASS。原始輸出在 `C:/Users/Administrator/.codex/artifacts/g8l90-94-predeploy-20260930/`：`odin-baseline.txt`、`odin-reproduction.txt`、`odin-final-source-tests.txt`、`odin-browser/report.json`。

## 私有素材、工具與完整清單

既有 source-bound record：`docs/project-control/odin-eye-rift-v1-private-assets.json`。既有私有來源：`C:/Users/Administrator/.codex/private-assets/odin-eye-rift-v1`。本輪逐檔 hash／size／exact listing／record／tree 全通過。

| 群組 | 檔案數 | 來源 |
| --- | ---: | --- |
| public/ro/client/monster-actions/ | 128 | 已鎖定 data0.grf 的 ACT/SPR 衍生素材 |
| public/ro/client/rift-actions/ | 153 | 同一 Client 的人物動作衍生素材 |
| ops/ro-stack/dashboard/assets/odin-eye/ | 3 | 原使用者參考圖衍生素材，SOURCE.md 保留 |

總數 **284**；**41,040,662 bytes**；tree SHA256 **558f45bb9ee0f182d8782393870eba94e3baee48297155c5d8b093e9ad7e9ba6**。

- 新工具 `scripts/prepare-odin-predeploy-assets.mjs` 預設唯讀。只有明列新 `--output-root` 才複製已驗證 bytes、逐檔表與 full-manifest 提案；不發布、不產生正式 approval／lock。
- 已執行輸出：`C:/Users/Administrator/.codex/artifacts/g8l90-94-predeploy-20260930/odin-private-preparation/`。其中 `private-delta/` 為 284 檔獨立預備包，`odin-private-record.json` 為完整逐檔表，`preparation-report.json` 綁定來源，`combined-manifest-proposal.json` 為提案。狀態 `DRAFT_NOT_ADMITTED`。
- 素材 tooling 只增加三個 Odin PNG 的精確白名單、兩種指定路徑限定 provenance，以及 checkout 未列名檔案偵測。monster/rift 路徑沿用既有 public/ro/client allowance；來源必須綁 source SHA、record SHA256、Client archive SHA256。
- 基於候選原有 v1.1.0 的 **5107** 筆 manifest，加 284 成 **5391** 筆提案。此計數僅屬該輸入，未宣稱等於新 UI 正式素材基準。完整 manifest 的 `expectedPayload` 離線 census 共 6105 路徑，284/284 全納入；既有私有基礎素材未 materialize，因此完整 closure／deploy admission 仍 BLOCKED。完整細項見 `odin-complete-manifest-path-audit.json`，不能將路徑納入 PASS 當作完整 closure PASS。
- 商人 284 item identities／278 icons 是另一批，未混入本包。正式 private release／authority lock 未變更，授權衍生圖片未加入 Git。

## 新 UI 衝突與整合方式

| 檔案 | 最小整合要求 |
| --- | --- |
| app.js | 保留新 UI 全文；僅加入 live/position feed、mount wrapper、native dedup／delay queue 與 lifecycle close。商人的三個 scope-reset hook 另保留 |
| index.html | 沿新 UI 系統分頁加入既有三主題 selector；在現行 app 前載入 core/sources/viewer 及專用 CSS；沿用新 UI versioning，禁止套舊 r113 頁面 |
| rift-viewer/rift-viewer.css | 原專用 CSS 未修改；`.combat-window` host 的定位與 glass overflow/z-index 須在新 UI 真 Browser 驗證 |
| styles.css、ro-ui-kit.css、Login/Select | 本輪無差異；新 UI 外觀、登入、選角與 r017 shadow 必須保持 |
| materialize-web-runtime-assets.mjs | 對新 UI 當前 tooling 做 additive 白名單/provenance hunk，保留它的素材版本與鎖定契約 |

本輪未取得 PC 交付的新 UI 部署 accepted SHA／素材版本，故 `NEW_UI_COMPATIBILITY = UNKNOWN`。後續順序：取得 exact baseline → 最小語義整合 → 原 ASSET 正式 private admission／immutable release → 完整 manifest／precheck／rollback → 原 release owner 部署 → TEST_PLAYER 真戰鬥與 Desktop/Mobile 驗收。上述正式發佈與 Production 步驟均未執行。

保留 Native 已知缺口：monster→player attack、skill projection、server timestamp；不為缺資料事件補畫。武器 1101／1401／1601／1701 index、髮色、二轉以上 lineage 外觀的既有未完成項目沒有擴修。

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = odin-eye-lifecycle-v1 odin-eye-lifecycle-browser-v1 odin-predeploy-private-assets-v1
DEBUG_TOOL_COMMAND = node --test scripts/test-odin-eye-lifecycle.mjs scripts/test-odin-predeploy-assets.mjs; node scripts/test-odin-eye-lifecycle-browser.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = C:/Users/Administrator/.codex/artifacts/g8l90-94-predeploy-20260930/odin-final-source-tests.txt
DEBUG_TOOL_CHECK = FAIL (candidate additive fragment 完成；canonical shared registry 尚未准入，不覆寫其他 owner dirty 檔案)

CONTEXT_REPORT = isolated candidate only; source/UI authority unchanged; exact cross-worktree provenance reads only; project-root recursive search NO; new chats 0; Production/runtime/DB/lease operations 0.
