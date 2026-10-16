# G8L-257：獨立郵件面板回歸

任務分支：fix/G8L-257-app-mail-fix。基底與目前 HEAD：90adac37f9180e5756793f659964b8cc70407421。

main 已由 #179 提供獨立郵件面板，涵蓋原修正要維持的郵件開啟行為；app.js 無需修改。郵件點擊沿用通用分頁處理器啟用按鈕與 #mail，再由 mail-panel.mjs 的事件處理器載入及呈現信件。維持 Dashboard 內操作，沒有拍賣郵件頁跳轉，也沒有郵件專用提前返回。

本次只修改 scripts/test-mail-panel.mjs 及本摘要。新增 5 項離線行為測試，重播實際 app.js 點擊處理器、mail-panel.mjs 與 auctionProjection；DOM、郵件讀取、presence 及輪詢邊界使用記憶體 fixture。測試確認：

- ServiceEntryContext 存在或缺席時，郵件按鈕與面板啟用、舊面板關閉、信件標題呈現。
- 點擊巢狀郵件徽章及重複開啟仍能載入，保持單一面板內容。
- 摘要事件只重新讀取已開啟且作用中的郵件面板。
- 初始已作用中的面板會載入，郵件不觸發完整 Dashboard refresh。

| Finding | 處置 | 解決方式 |
| --- | --- | --- |
| F1：提前返回跳過獨立面板啟用 | FIX_MINIMAL | 保留 main 的 app.js。實際事件處理器回歸驗證啟用與載入，並以記憶體變異確認重新加入提前返回會造成 4 項測試失敗。 |
| F2：測試鎖定已退休的拍賣郵件頁 | FIX_MINIMAL | main 基底未包含 #192 的過時新增斷言，因此不帶入舊測試；在現行 test-mail-panel.mjs 補上獨立面板行為測試。既有拍賣交易測試保持原樣。 |

驗證在 repository 根目錄執行，結果如下。

| 命令 | 結果 |
| --- | --- |
| node --test scripts/test-mail-panel.mjs scripts/test-auction-entry-phase.mjs scripts/test-service-entry-context.mjs | PASS，60/60；郵件 9、拍賣入口 13、共用服務切頁 38。 |
| node scripts/test-active-web-entrypoint.mjs | PASS；純來源檢查，輸出的 8788 URL 為字串，沒有連線。 |
| node --check ops/ro-stack/dashboard/app.js | PASS。 |
| node scripts/check-debug-tool-evidence.mjs --repository-paths-only --report docs/testing/G8L-257-mail-rework.md --final | PASS，registry 與報告查核通過；外部絕對路徑工具不在本次查核範圍。 |
| git diff --quiet -- ops/ro-stack/dashboard/app.js | PASS，確認產品檔案未修改。 |
| git diff --check -- scripts/test-mail-panel.mjs ops/ro-stack/dashboard/app.js docs/testing/G8L-257-mail-rework.md | PASS。 |

本機沒有 node_modules。使用既有快取的 oxlint 1.76.0，版本符合 package.json。下列命令等價執行 package.json 的 lint：

~~~powershell
$lint = 'C:/Users/Administrator/AppData/Local/npm-cache/_npx/b27e7faac38d99b1/node_modules/oxlint/bin/oxlint'
node $lint app game tests
node $lint scripts/test-mail-panel.mjs
~~~

兩者皆在檢查開始前以「Failed to find tsgolint executable」退出，FULL_TYPED_LINT = BLOCKED。本機快取未找到 oxlint-tsgolint，沒有安裝或下載依賴。

另以同一份 .oxlintrc.json 暫時關閉 options.typeAware 與 options.typeCheck，執行語法 lint；其餘規則完整保留。設定檔 .tmp-g257-mail-oxlint.json 已於 finally 刪除。可重播方式：

~~~powershell
$config = Get-Content -Raw .oxlintrc.json | ConvertFrom-Json
$config.options.typeAware = $false
$config.options.typeCheck = $false
$config | ConvertTo-Json -Depth 20 | Set-Content -Encoding utf8 .tmp-g257-mail-oxlint.json
try {
  node $lint -c .tmp-g257-mail-oxlint.json app game tests
  node $lint -c .tmp-g257-mail-oxlint.json scripts/test-mail-panel.mjs
} finally {
  Remove-Item -LiteralPath .tmp-g257-mail-oxlint.json
}
~~~

結果：43 檔及修改的 1 檔皆為 0 errors、0 warnings。語法 lint 通過與完整型別 lint 阻擋分開記錄。

變異驗證以 node --input-type=module --eval 執行同一測試檔的記憶體版本：將根目錄 URL 解析為目前 checkout 的 file URL，並在實際分頁 click handler 開頭插入 if (button.dataset.tab === 'mail') return;。退出碼 1，4 項預期失敗，證明回歸測試會攔下 F1；未寫入 app.js。

來源限制：本 checkout 為 partial clone。git show da52870e 所需舊 blob ffd4a5394ea58c8de7eaef1829d0301bf2130655 缺失；首次讀取曾觸發 Git 自動抓取並失敗，未取得網路資料。後續 Git 操作固定加上 -c protocol.allow=never，阻止所有遠端傳輸。舊修正的兩行內容與取代關係由既有本機證據 E:/codex-task-data/g257-drift/app.diff、push-remerge.md、fix-start.md 核對；本次未讀取正式服務檔案。

SOURCE_TESTS = PASS
FULL_TYPED_LINT = BLOCKED，缺少本機 oxlint-tsgolint
LIVE_ACCEPTANCE = NOT RUN，依任務限制
WEB_LATENCY = NOT MEASURED，依任務限制
PRODUCTION_TOUCHED = NO
DB_TOUCHED = NO
GIT_CHECKPOINT = 未建立，依指示交由 wrapper 提交
DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 僅新增離線來源回歸測試與摘要，產品 app.js 及 runtime/control-flow 保持原樣。
DEBUG_TOOL_IDS = NONE
DEBUG_TOOL_COMMAND = node --test scripts/test-mail-panel.mjs scripts/test-auction-entry-phase.mjs scripts/test-service-entry-context.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = scripts/test-mail-panel.mjs；60/60 離線回歸通過

未提交、推送、合併、部署或同步 Linear／CONTROL_LOG。所有變更保留給 wrapper；全專案進行中分支數未確認。測試沒有連線網路、DB 或任何 live service，也沒有輸出 secret。完整型別 lint 待具備既有依賴的環境重跑。

DEBUG_TOOL_CHECK = PASS sha256:f7e59811444b7f27
