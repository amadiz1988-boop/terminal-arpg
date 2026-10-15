# G8L-269 fix round 1

本輪基準為 `origin/main` 的 `05ecaef9de81d7b64a579ab34f9ec49bdd9c6953`，修正起點為 `e3fc1eb613465a8dbe427d30a38a6c1a5b402391`。分支維持 `fix/G8L-269-minimap-v3b`。

## 範圍卡

原始需求：修正 `review1.json` 的全部 findings，保留核准外觀，執行 CI、重拍兩種尺寸並建立本地提交。

驗收條件：背景與標記在縮放及平移時對齊；失敗載入維持原版 fallback；CI 與相關測試有可追溯結果及桌面、手機截圖。

問題等級：正確。最小解採共用 viewport rect、失敗旗標、等比例 cover 裁切、精確資產准入與既有快取機制。

明確不做：push、PR、部署、服務重啟、DB、Production 目錄讀寫，以及修正已在 main 重現的無關失敗。截圖使用既存工作目錄 FLD2 副本。

規模預估：12 至 16 個檔案，約 400 行；另更新 run 目錄的 capture.py 與交付證據。

## Review 處置

| # | Finding | 處置 | 修正及證據 |
| --- | --- | --- | --- |
| 1 | 縮放不同步 | FIX_MINIMAL | 樹圖與 frame 接收標記所用的 viewport rect；Browser 每裝置 15 組縮放與邊界位置檢查 |
| 2 | 每 tick 重試失敗圖片 | FIX_MINIMAL | 保留失敗旗標與已完成 promise；損壞 PNG 在 100 ticks 僅請求 1 次 |
| 3 | 圖片未就緒即套版面 | FIX_MINIMAL | class 與繪圖共用 ready 條件；缺圖或缺 frame 時保留正常碰撞版面 |
| 4 | 路線點被描邊遮住 | FIX_MINIMAL | 2px 路線點保留填色，較大標記沿用描邊；Browser 驗證 7 點與零路線描邊 |
| 5 | 裁切拉伸及 breakpoint 不一致 | FIX_MINIMAL | 核准圖的內容範圍作等比例置中 cover；手機比例從 CSS media query 讀取；frame 維持圓形並隨 rect 移動 |
| 6 | 資產分類、發布與快取 | FIX_MINIMAL | 三個程式及樣式列入 active_code_files，PNG 列入 active_presentation_assets 與發布 policy 精確路徑；沿用 300 秒及 ETag/304，未擴大其他 PNG 准入 |
| 7 | 全域 :has() 與 100vw 溢出 | FIX_MINIMAL | 限定可見 game、active hunt、未隱藏 map 的直接子節點；採容器寬度；5 種寬度、inactive panel、其他地圖檢查 |
| 8 | frame 全域函式與依賴缺防護 | FIX_MINIMAL | IIFE 與具名 API；ready 及 paint 檢查 frame；統一縮排及結尾 |
| 9 | smoothing 與底色重複 | FIX_MINIMAL | 最近鄰設定集中於樹圖 painter；底色集中在 JS 常數 |

原始 PNG 位元組保留，SHA256 為 `8d501832ed80ee432374296f66da92b6430a3ec5a36b02c60fc7a79a57742c99`。桌面採 cover 裁切以維持比例，畫布維持 1240×992；手機容器寬度 382，畫布 382×382。

## main 基準比對及延後項目

使用 `git archive origin/main` 建立 run 目錄內的原始碼副本，共用相同 node_modules。未建立新 worktree、切換分支或讀取 Production。需要 Git 的歷史測試使用獨立 GIT_INDEX_FILE 與該副本的 GIT_WORK_TREE。

| 測試 | main 結果 | 本分支結果及處置 |
| --- | --- | --- |
| player-tooling vitest | 61 通過、2 失敗 | 相同 2 項失敗，NO_FIX；依使用者指示保留 |
| KRM workflow | 單獨重播 checkout closure 測試失敗 | 最後 Node 22 完整 suite 為 831 通過、1 個相同失敗、6 跳過，NO_FIX |
| 歷史 release-preservation | 2 通過、4 失敗 | 相同 4 項歷史失敗；新增樹圖資產檢查通過，NO_FIX 舊斷言 |
| original-minimap | PNG 數量 0，要求 158 | 相同私有素材缺失，NO_FIX |
| full-production-superset | 缺 skill-ui-assets.json | 相同私有素材缺失，NO_FIX |
| minimap-terrain | 未重跑 main，測試需 runtime fields 與完整 map cache | 本機缺 `.local/ro-stack/openkore/fields`，BLOCKED；指定 loopback port 1，未接觸服務 |

兩個協定失敗的確切原因：

1. `runs representative chat, log, minimap, item, equipment, stat and skill definitions against the actual Web`：`聊天 command identity: CLIENT_DECLARATION_MISSING:agentOwnsCharacter`。
2. `keeps whole-Web gaps while rejecting a missing, stale or assertion-free common workflow`：預期 `PRIORITY_COVERED`，實際 `BLOCKED`。

最後 Node 22 的 KRM 唯一失敗為 `test-krm-web-only-inputs.mjs` 的 `this checkout: the fixed import list equals the recomputed closure and nothing else is admitted`。四條既有 `OUTSIDE_BOUNDARY` 指向 `persistent-agent/system-message-read-model.mjs`、`production-item-drop-files.mjs`、`voice-message-service.mjs`、`config/voice-limits.mjs`。本輪僅精確准入世界樹 PNG，未擴修 closure。

Node 24 重跑曾為 829 通過、3 失敗、6 跳過；另兩項為 dashboard-entry PowerShell 子程序 30 秒逾時，以及 gacha-predispatch Windows collector 的 JSON 解碼失敗。這兩項在 main 的 Node 22 單獨重播及最後分支的 Node 22 完整 suite 均通過；相關 6 個來源檔逐一比對均與 main 相同。保留本次未穩定重現的紀錄，未擴修部署或 collector 工具。證據：`platform-baseline-checks.json`、`platform-source-comparison.json`、`krm-final.log` 與 `node22/krm.log`。

歷史保留測試固定於 `3b9a02c9`，main 已包含後續正式變更。保留既有舊版斷言，不以本輪重新定義整份歷史基準。新增測試獨立檢查世界樹資產的分類、追蹤與入口引用。

`test-service-entry-web.mjs` 發現本分支的 app.js 雜湊與 main 的 G95 pin 不同；屬本次正當呈現變更，採 FIX_MINIMAL 更新精確 pin，保留原有完整 identity 驗證。

## 驗證與交付

完整命令、exit code、秒數及 stdout 保存在 `../v3b-final/node22/checks.json` 與對應 `.log`；main 比對為 `vitest-main-node22.log`、`baseline-checks.json`。最後使用符合 CI major 的 Node 22.23.3 重新執行 npm ci，590 packages，exit 0；初次 Node 24.12.0 結果另保留於上一層。平台為 Windows，未宣稱 Ubuntu 平台等價。

| 最後 Node 22 檢查 | 結果 |
| --- | --- |
| CI 分類、npm ci、Gacha、debug registry、structure budget、EXP、scenario matrix | 全部 exit 0 |
| CI player-tooling | 61 通過、2 個已在 main 重現的失敗 |
| CI KRM | 831 通過、1 個已在 main 重現的失敗、6 跳過；沿用 workflow 的四個 skip pattern |
| 世界樹專用測試 | 4/4，包含 45 組幾何案例與精確發布准入 |
| 靜態 handler 與 pet feature | 11/11，包含 PNG ETag、304、HEAD 與變更位元組 |
| map zoom model | 7/7 |
| service entry | 56/56，G95 精確 pin 驗證通過 |
| 監控版面與 Kafra resize | 7 通過；同組 superset 因 main 同樣缺少 skill-ui-assets.json 而失敗 |
| active entrypoint、lint、diff 格式 | 通過 |

CI 未全綠；剩餘失敗及素材限制均保留原始日誌與 main 對照，未以跳過或放寬既有斷言轉綠。

真實 Web 入口直接提供 HTML、JS、CSS，本專案 build 命令已封存。capture.py 使用此工作樹入口與 headless Chrome，僅提供 loopback 靜態頁及明列的重播資料，未啟動 Dashboard 後端。

截圖：`../v3b-final/V3B-final-desktop-1280.png`，1280×1100，DPR1；`../v3b-final/V3B-final-phone-390.png`，viewport 390×844，DPR3，輸出 1170×2532。結果與 source hashes 見 `verification.json`。此為本機 Browser 呈現證據；`LIVE_ACCEPTANCE = NOT RUN`。

`test-social-ui.mjs` 與 `test-pet-companion-ui.mjs` 需要真實帳密及執行中後端；本輪以既有 capture.py 完成指定呈現驗收，未使用這些 live 入口。其他服務整合及 frozen-reference Browser 流程超出本輪小地圖驗收，未另外建立服務 fixture。

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = BROWSER_ONLY_PRESENTATION
DEBUG_TOOL_NOT_USED_DETAIL = 本輪以真實 Web 原始碼的 headless Browser 定位及驗證呈現缺陷，資產發布與快取以離線測試驗證，未接入遊戲 runtime 或資料庫。
DEBUG_TOOL_EVIDENCE = ../v3b-final/verification.json; ../v3b-final/V3B-final-desktop-1280.png; ../v3b-final/V3B-final-phone-390.png
DEBUG_TOOL_CHECK = PASS sha256:e2c8322a25a1bb99

使用者本輪明定僅本地提交，禁止 push、PR、部署與服務重啟。依該限制保留本地紀錄，未進行遠端 CONTROL_LOG 或 Linear 寫入。全專案進行中分支數未盤點。

自動核准審查拒絕刪除本輪測試產生的 `scripts/__pycache__/local_ingest_policy.cpython-311.pyc`，回傳 `blocked by policy`。未改用其他方式刪除，該未追蹤暫存檔排除於提交。使用者自行清理的 PowerShell 指令為 `Remove-Item -LiteralPath 'C:\Users\Administrator\.codex\worktrees\g269-minimap-v3-run\repo\scripts\__pycache__\local_ingest_policy.cpython-311.pyc'`。
