# G8L-99 最終有界收尾

WORKLINE = G8L-99 / PROJECT_SLIMMING_TOOL_V1
SOURCE = 1e37d6d7c06907f27cfa5ca381c2e5a4b43576dc
CURRENT_PHASE = FINAL_BOUNDED_CLOSURE_COMPLETE
G8L99_V1_STATUS = ANALYSIS_TOOL_READY
REMOVAL_RESULT = NO_SAFE_REMOVAL_FOUND
READY = YES
DONE = YES_FOR_V1_ANALYSIS_TOOL
READY / DONE = YES / YES_FOR_V1_ANALYSIS_TOOL
REMOVAL_EXECUTION = NONE
PROJECT_CONTROL_TERMINAL_ACK = NOT_CLAIMED

本輪完成使用者限定的 5 個依賴及 17 個檔案分類，全部保留。V1 分析工具完成；實際刪除、搬移、依賴卸載均為 0。完整動態引用閉合仍未證明，這項限制不再阻擋使用者明定的 V1 保守收尾。

[機器摘要](project-slimming-final-summary.json) 保存 22 筆決策、每筆證據、來源 hash、上游 exact 版本及測試結果。294 資產沿用 CLOSED_CONSERVATIVE / KEEP_FOR_V1；8 組重構候選沿用報告，本輪均未重新分析。

## 五個依賴

| 依賴 | exact 版本 | 分類 | 已驗證依據與限制 |
| --- | --- | --- | --- |
| react-server-dom-webpack | 19.2.8 | USED_FRAMEWORK | Vinext App Router 的 RSC optimizeDeps 明列 `react-server-dom-webpack/static.edge`；套件 exports 有該入口。RSC plugin 有 external/vendor 分支，未執行實際 framework runtime。 |
| @vitejs/plugin-rsc | 0.5.34 | USED_BUILD | 現有 `vite.config.ts` 使用 `vinext()`，`app/` 存在；Vinext 預設 autoRsc，解析並動態 import plugin，缺少時拋錯。用途屬封存入口啟用後的條件契約。 |
| @types/react-dom | 19.2.3 | USED_TYPES | Vinext hydration 宣告 import `react-dom/client`；隔離 TypeScript 確實解析到 `@types/react-dom/client.d.ts`，exit 0。 |
| tw-animate-css | 1.4.0 | KEEP_GENERATOR_CONTRACT | 已設定 base-nova 的官方 style registry 明列 devDependency 與 CSS import；目前 `app/globals.css` 僅 import tailwindcss，未宣稱 active CSS 已載入或產生動畫 output。 |
| typescript | 5.9.3 | KEEP_TOOLCHAIN | 保留 tsconfig 型別檢查能力；本輪執行 pinned compiler 檢查框架宣告。npm scripts 未呼叫 tsc，IDE 使用與 Vinext 內部 compiler 載入保持未證明。 |

框架依據為 lock integrity 驗證過的 `vinext@1.0.0-beta.9` 與 `@vitejs/plugin-rsc@0.5.34` 原始發布內容。關鍵位置：Vinext `dist/index.js:883` 的 autoRsc 與 appDir 條件、`:890` 的解析、`:895` 的 import、`:1492` 的 static.edge；plugin `dist/plugin-Cbs9j6lP.js` 的 `hasReactServerDomWebpack` 分支；Vinext `dist/server/app-browser-hydration.d.ts:1` 的 React DOM 型別引用。摘要保存各檔 SHA256、片段與來源 URL。

`ALLOW_ARCHIVED_VINEXT_WEB=1` 是現有封存入口的開關，本輪沒有設定或啟動它。上列 USED_FRAMEWORK / USED_BUILD 表示封存 subsystem 的來源需求，未宣稱目前 8788 Dashboard 執行這些套件。Optional peer 本身未用作保留或移除的唯一證據。

## 十七個檔案

精確取自已接受 `project-slimming-targeted-summary.json` 的 `shortlist WHERE protected=false`，筆數與唯一性均由工具驗證。17 檔在目前工作樹與 accepted snapshot 的 bytes 因 CRLF/LF 不同；逐檔轉為 LF 後內容一致，摘要同時保留原始與正規化 hash。沒有把舊 dirty inventory 宣稱為完整 Git SHA 快照。

| components/ui/ 檔案 | COMPILE_INCLUDED | RUNTIME_REFERENCED | GENERATOR_REFERENCED | HISTORICAL_REQUIRED | 分類 |
| --- | --- | --- | --- | --- | --- |
| sidebar.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| drawer.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| chart.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| combobox.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| calendar.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| menubar.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| context-menu.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| navigation-menu.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| toast.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| select.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| field.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| attachment.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| carousel.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| alert-dialog.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| command.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| item.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |
| bubble.tsx | YES_CONFIG_ONLY | UNKNOWN | YES_PATH_CONTRACT | UNKNOWN | KEEP_GENERATOR_CONTRACT |

`components.json` 設定 `base-nova`、`aliases.ui=@/components/ui`；tsconfig 將 `@/*` 對應 `./*`。Pinned shadcn 4.18.0 的 `dist/chunk-2CD4IZV7.js:34` 透過 `Hc` 將 registry:ui 指向 resolvedPaths.ui，再依 registry path 解析檔案位置。17 個官方 registry item 均提供同名 `registry/base-nova/ui/<name>.tsx` 且無 target override，因此形成 exact path/name 的 generator 保留契約。

官方 registry 使用 `https://ui.shadcn.com/r/styles/base-nova/<name>.json`，本輪另取 style.json；均保存 URL、SHA256 與擷取時間。這是目前可變 registry 的觀察，沒有宣稱它與過去生成時完全相同，也沒有宣稱本地 TSX 內容等於目前 registry template。未執行 generator、元件安裝或 registry 最新依賴安裝。

沿用 accepted Knip unused 與 static/dynamic 0 觀察；另對限定 app、configs、6 份既有 tests、canonical docs、封存 README 與這 17 檔查 literal references，沒有命中。精確 index/barrel 路徑的缺席只對指定路徑成立。Vinext app 路由發現、shadcn alias/target resolver 及 directory discovery 已讀取，沒有以 bounded 無命中推論全域不存在 glob/dynamic consumer。

歷史文件確認封存保留邊界，未證明每個元件的獨立歷史必要性。README 的舊 OpenKore 描述保持歷史資料身分，現行 runtime authority 依 AGENTS。每檔歷史必要性仍標 UNKNOWN，已有 generator KEEP 依據，因此無須擴大歷史考古。

## Compiler 與驗證

隔離 sandbox 位於 `.local/project-slimming/final-v1/compiler`，安裝 `typescript@5.9.3`、`@types/react@19.2.14`、`@types/react-dom@19.2.3`，使用 `--ignore-scripts --no-audit --no-fund --save-exact`。正式 package.json / package-lock.json 未更改。上游 tarball 僅作來源讀取，未執行套件 scripts。

Compiler 輸入為逐 byte 相同的 Vinext hydration declaration，以及匯入該宣告的 `check.ts`。使用 strict、noEmit、moduleResolution=bundler、skipLibCheck=false、types=[]；未強制注入 react-dom types。`--listFiles` 確認 React DOM client、React 與 csstype 型別解析。完整輸入、設定、命令與輸出 hash 保存在機器摘要。

此 PASS 僅證明上述 declaration contract；完整封存 app build、17 檔 TSX compile、移除後 build 皆 NOT_RUN。`npm run build` 的 legacy-web-disabled 未作安全 gate。

```text
TESTS = final classifier/file/dependency/simulation guards 13/13; prior targeted 8/8
TYPESCRIPT_CHECK = PASS version=5.9.3 exit=0 exact declaration contract only
G8L97_REGRESSION = PASS 56/56 source/receipt tests
ACTIVE_WEB_ENTRYPOINT = PASS source contract
BROWSER_IF_REQUIRED = NOT_REQUIRED no player path change or simulation
DEPENDENCIES_REVIEWED = 5
REACT_SERVER_DOM_WEBPACK = USED_FRAMEWORK conditional archived subsystem
VITE_PLUGIN_RSC = USED_BUILD conditional archived subsystem
TYPES_REACT_DOM = USED_TYPES
TW_ANIMATE_CSS = KEEP_GENERATOR_CONTRACT
TYPESCRIPT = KEEP_TOOLCHAIN
DEPENDENCIES_HIGH = 0
DEPENDENCIES_KEEP = 5
DEPENDENCIES_UNKNOWN = 0
FILES_REVIEWED = 17
FILES_HIGH = 0
FILES_KEEP = 17
FILES_UNKNOWN = 0
SIMULATION_BATCHES = 0
SIMULATION_PASS = 0
SIMULATION_FAIL = 0
PC_SAFE_REMOVAL_REVIEW_CANDIDATES = 0
SAFE_REVIEW_BYTES = 0
PHYSICAL_RECLAIM_BYTES = NOT_MEASURED
FILES_DELETED = 0
FILES_MOVED = 0
DEPENDENCIES_REMOVED = 0
PRODUCTION_TOUCHED = NO
```

驗證命令：

```powershell
python -B scripts/project-slimming-final.py
python -B scripts/test-project-slimming-final.py
python -B scripts/test-project-slimming-targeted.py
node --test scripts/test-unified-test-platform.mjs scripts/test-unified-test-continuation.mjs
node scripts/test-active-web-entrypoint.mjs
```

新工具只驗證已審閱的 bounded 決策、目前來源 hash、exact scope 與分類一致性。沒有新增 parser/analyzer、網路呼叫、安裝或移除 executor；external excerpts 是人工審閱的來源證據，工具 PASS 不代表重新執行框架。模擬 guard 拒絕 UNKNOWN、KEEP、protected、範圍外、重複、缺少負向證據以及超過 1 dependency / 5 files 的提案。

## V1 結束點

依使用者本輪終止規則，HIGH=0 後結束 V1，不再擴大搜尋。`GAP-G8L99-SEMANTIC-COVERAGE` 設定 disposition=BOUNDED_V1_COMPLETE；registry 使用既有 schema 的 CLOSED，note 明定僅為本輪 V1 收尾。完整語言/動態閉合及 removal baseline 仍未證明，舊工具的 PARTIAL 限制保留。

LAST_GOOD = accepted targeted checkpoint 1e37d6d7c06907f27cfa5ca381c2e5a4b43576dc
CURRENT = all 22 candidates retained with bounded role/path contracts
FIRST_BROKEN_TRANSITION = optional peer and compile include lacked candidate-specific retention evidence
ROOT_CAUSE = framework loading, type resolution and generator paths were not yet reviewed
MINIMAL_FIX = exact upstream source review, isolated declaration compile, bounded classification and guard validation
FILES_CHANGED = final closure validator/test; final report/summary; own debug registry entry
LIVE_ACCEPTANCE = NOT_REQUIRED analysis-only scope; framework runtime NOT_RUN
GIT_CHECKPOINT = containing commit of this report; publication SHA returned separately
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = project-slimming-final-v1, project-slimming-targeted-v1
DEBUG_TOOL_COMMAND = python -B scripts/project-slimming-final.py; python -B scripts/test-project-slimming-final.py; python -B scripts/test-project-slimming-targeted.py
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = docs/project-control/project-slimming-final-summary.json; final-v1 compiler and regression logs; HIGH=0 and removal execution NONE

原 owner 保留。V1 分析完成與 durable Project Control terminal ACK 分開記錄，本報告未宣稱 terminal ACK，未申請正式 removal batch。

DEBUG_TOOL_CHECK = PASS sha256:6de052777cd564b1
