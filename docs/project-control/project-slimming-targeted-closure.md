# G8L-99 定向 UNKNOWN 收斂

本輪完成指定範圍審查。15 個依賴有 10 個取得保留理由；294 個原未知資產有 147 個確認為工具輸入路徑、1 個找到直接來源引用，其餘 146 個維持保護。沒有 HIGH 候選，沒有進行移除模擬。

## 本輪回報

WORKLINE = G8L-99 / PROJECT_SLIMMING_TOOL_V1
SOURCE = e92feedf77c6cdfb28b35f4805cfa4907ea03ebb
PC_SOURCE_ACK = ACCEPTED_FOR_BASE_AND_SEMANTIC_SOURCE; user dispatch
CURRENT_PHASE = TARGETED_UNKNOWN_REVIEW_RETURN
REMOVAL_AUTHORIZED = NO
DEPENDENCIES_REVIEWED = 15
DEPENDENCIES_USED_RUNTIME = 2; retained React subsystem, live Dashboard demand not claimed
DEPENDENCIES_USED_BUILD = 3; retained archived framework contract
DEPENDENCIES_USED_TEST = 0
DEPENDENCIES_USED_TYPES = 3; source/config evidence, compiler execution NOT_RUN
DEPENDENCIES_PROTECTED = 2
DEPENDENCIES_HIGH_UNUSED = 0
DEPENDENCIES_UNKNOWN = 5
UNKNOWN_ASSETS_REVIEWED = 294
ASSET_USED = 1; source metadata reference
ASSET_PATH_REQUIRED = 147; conversion/index tooling input, not live runtime proof
ASSET_HIGH_NO_REF = 0
ASSET_UNKNOWN = 146; reference closure unknown, all retained by protection
ASSET_PROTECTED_OVERRIDE = 294; overlaps the preceding source-reference categories
KNIP_UNUSED_FILES_TOTAL = 112; accepted baseline
BOUNDED_SHORTLIST = 20; largest files passing the specified intersection
SHORTLIST_HIGH = 0
SHORTLIST_UNKNOWN = 17
SHORTLIST_PROTECTED_TOOLING = 3
JSCPD_TOP_REFACTOR_CANDIDATES = 8; strict pairs, same RO asset subsystem, proposal only
SIMULATION_BATCHES = 0
SIMULATION_PASS = 0
SIMULATION_FAIL = 0
PC_SAFE_REMOVAL_REVIEW_CANDIDATES = 0
SAFE_REVIEW_BYTES = 0
DEPENDENCY_CANDIDATE_ESTIMATED_BYTES = 0; no admitted HIGH candidate
ASSET_CANDIDATE_BYTES = 0; all protected
FILE_CANDIDATE_BYTES = 169627; shortlist logical bytes, not reclaimable estimate
LOGICAL_PACKAGE_SIZE = NOT_MEASURED
INSTALLED_NODE_MODULE_SIZE = NOT_MEASURED
SOURCE_TRACKED_SIZE = 137572 shortlisted bytes tracked at accepted tooling checkpoint; 32055 additional shortlist bytes only in admitted snapshot
PHYSICAL_RECLAIM_UNKNOWN = YES
FILES_DELETED = 0
FILES_MOVED = 0
DEPENDENCIES_REMOVED = 0
PRODUCTION_TOUCHED = NO
GIT_HISTORY_REWRITTEN = NO
TESTS = targeted classifier/scope tests 8/8 PASS; scanner 23/23 and semantic 17/17 inherited, not rerun
G8L97_REGRESSION = 56/56 PASS; rerun this round
ACTIVE_WEB_ENTRYPOINT = PASS; scripts/test-active-web-entrypoint.mjs
BROWSER_IF_REQUIRED = NOT_REQUIRED; no player feature change or removal simulation
READY_FOR_TARGETED_REPORT_REVIEW = YES
READY / DONE = NO / NO; removal eligibility not established; no current terminal PC ACK
GIT_CHECKPOINT = containing commit, exact SHA returned separately

## 依賴收斂與限制

| 套件 | 新分類 | 具體證據 |
| --- | --- | --- |
| date-fns | USED_RUNTIME | calendar.tsx 引用 react-day-picker，lock 的該套件 dependencies 明列 date-fns |
| react-dom | USED_RUNTIME | button.tsx 使用 @base-ui/react，lock 明列非 optional react-dom peer |
| @vitejs/plugin-react | USED_BUILD | vite.config.ts 使用 vinext；vinext 的非 optional peer 明列此 plugin |
| tailwindcss | USED_BUILD | app/globals.css 的 import，以及 @tailwindcss/postcss 的鎖定 dependencies |
| wrangler | USED_BUILD | Vite Cloudflare plugin 的非 optional dependencies/peer requirement |
| @cloudflare/workers-types | USED_TYPES | tsconfig compilerOptions.types 明列 |
| @types/node | USED_TYPES | tsconfig compilerOptions.types 明列 node |
| @types/react | USED_TYPES | app/layout.tsx 使用 React.ReactNode 與 TSX，保留 React 型別契約 |
| shadcn | PROTECTED_TOOLING | components.json 保留 generator schema、aliases 與樣式設定；實際 CLI 呼叫頻率未證實 |
| oxlint-tsgolint | PROTECTED_TOOLING | lint script、typeAware/typeCheck 設定及 optional engine peer；保留工具能力，未宣稱引擎已載入 |
| react-server-dom-webpack | UNKNOWN | vinext/RSC optional peer 無法單獨證明實際載入或可移除 |
| @vitejs/plugin-rsc | UNKNOWN | optional framework peer；缺少候選專屬 loading 證據 |
| @types/react-dom | UNKNOWN | optional declaration peers；尚無 TypeScript resolution/compile 證據 |
| tw-animate-css | UNKNOWN | bounded configuration 未找到正向引用；未建立跨框架負向閉合 |
| typescript | UNKNOWN | tsconfig 存在，但目前 scripts 未直接呼叫 tsc，尚無編譯需求或移除安全證據 |

每筆的版本、Knip、static/dynamic imports、scripts、build/test/CLI、Vite/Vinext/Cloudflare/PostCSS/TypeScript、required/optional transitive requirement 均保留於 JSON。版本沿用 accepted snapshot，沒有重新解依賴或安裝套件。

入口、Vite、Drizzle、test、formatter/linter 設定均按精確路徑讀取。snapshot 未收錄獨立 vinext/wrangler/postcss config；Vite 內有 Cloudflare binding 與 PostCSS 設定，已檢查。這項缺席僅限 accepted snapshot，不推論全系統不存在設定。

原獨立 worktree 與已知 shared source 的精確 TypeScript package 路徑均未安裝 compiler，因此 compiler execution=NOT_RUN。沒有以配置存在宣稱編譯 PASS，也沒有執行 legacy-web-disabled 的 build 當作安全門檻。封存 React/Vinext 的需求仍需保留，不能推論 Dashboard live runtime 依賴。

## 資產按用途收斂

| 群組 | 數量 | 處理 |
| --- | ---: | --- |
| THEME | 263 | 包含 98 個 default skin BMP、49 個 original UI BMP，以及其他背景/素材 |
| IMAGE | 17 | 含文件截圖、參考圖等，保留證據與來源身分 |
| AUDIO | 3 | 未取得候選負向閉合，繼續保護 |
| PET | 1 | 預覽素材保護，未宣稱 runtime 使用 |
| JSON_DATA | 2 | 私有 manifest/evidence 保護 |
| OTHER | 8 | 原 asset scope 含 README、builder、handoff 等非二進位檔，維持 authority 保護 |
| SPRITE / MP4 / FONT / MAP | 0 | 本批 294 筆內無此分類 |

98 個 default skin BMP 是 `import-ro-default-skin.mjs` 複製到指定 output folder 後，交給 `convert-bmp-transparent.ps1 -AssetFolder` 逐一讀取的輸入。49 個 original UI BMP 的名稱可對應 request JSON，`build-indexes.mjs` 依各分類 output directory 加上 `request.outputName` 讀取原始 bytes。這些是工具流程的 PATH_REQUIRED，沒有執行 conversion，也沒有改檔。

`public/og.png` 在 app/layout.tsx 的 OpenGraph/Twitter metadata 被引用，計入 1 筆 USED，屬保留中的封存前端來源需求。

兩個 showcase PNG 只出現在 private manifest 的 `excluded_assets`，明確記為排除紀錄，不能計成 runtime 使用。ASSET:README.md 與 WEB:README.md 屬不同 repository，已排除同名誤配並加入 regression test。最終結果以本文件與 verified summary 為準，初步輸出保留於本機供追溯。

每個資產保留 HTML/CSS/JS/JSON/theme/pet/private manifest/index/dynamic URL 檢查欄位；沒有證據的欄位填 UNKNOWN，未填成零。294 筆既有 protected override 全數保留；其中 146 筆並未宣稱完成引用閉合。不得把 policy KEEP 當成新 runtime 證據。

## 有界檔案與重構短名單

依指定交集得到 eligible set 後，只深入檢查 logical size 最大的 20 筆：17 個 React UI components、3 個 RO asset builders。UI components 仍被 tsconfig 的 TSX include 涵蓋；framework entry、歷史保留、affected compile 與 runtime negative proof 均未完成。三個 builder 產生原始資產索引／NPC／skill 資料，轉為 PROTECTED_TOOLING。

短名單共 169,627 logical bytes，僅代表待審查來源容量；沒有通過移除安全驗證。294 個資產的已知 logical bytes 為 8,809,606，另 2 筆 size UNKNOWN。原 inventory tracked/untracked 身分未更動，沒有把所有 shortlist bytes 稱為 tracked bytes。

沿用 strict jscpd 結果，排除 Native、active Dashboard、既有保護與新確認的 skill authority 後，僅剩 8 個同 RO asset subsystem 的 refactor pairs 可列。依 clone fragment bytes 排序；未將 bytes 直接當成節省空間，未改 code、未把 clone 當移除證據。

## 證據與停止點

只讀取 68 份已准入文字 snapshot，逐份 SHA256 核對。未重跑 inventory、Knip、jscpd，也未掃描所有 unresolved observations。沒有觸及 Native、私有 canonical asset source 或 Production。

原已接受 ledger 的 SHA256 `00cf0dafcedc816d16c17db442f47096b63623a6e74c39fd8e3abb2f226ad5c2` 保持不變。更新以 `.local/project-slimming/targeted-v1/verified/candidate-ledger.delta.json` 疊加，僅包含 15 dependencies、294 assets、20 files 的 BEFORE_CLASS、NEW_EVIDENCE、AFTER_CLASS、CONFIDENCE、SIMULATION_STATUS；未另複製整份 inventory。

可攜 [bounded summary](project-slimming-targeted-summary.json) 包含全部 294 筆分類索引、15 個依賴欄位、20 個檔案短名單、8 個 refactor pairs，以及 source/test/delta hashes。新工具預設 plan-only，輸出目錄必須不存在：

```powershell
python -B scripts/project-slimming-targeted.py --run .local/project-slimming/semantic-v1 --out .local/project-slimming/new-targeted-report
python -B scripts/test-project-slimming-targeted.py
node scripts/test-active-web-entrypoint.mjs
node --test scripts/test-unified-test-platform.mjs scripts/test-unified-test-continuation.mjs
```

FIRST_BROKEN_TRANSITION = remaining candidate framework/type loading and dynamic negative proof
ROOT_CAUSE = optional peers and bounded source absence do not establish candidate-specific closure; compiler/removal baseline absent
MINIMAL_FIX = targeted source/config/lock review, positive tooling paths, protected decisions and immutable ledger delta
STOP_REASON = CANDIDATE_DYNAMIC_CLOSURE_AND_FRAMEWORK_IMPLICIT_LOADING_UNPROVEN
NEXT_LEGAL_ACTION = PC 指定剩餘候選的 framework/type/historical authority 或明確保留決策；目前不申請正式 removal
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = project-slimming-semantic-v1, project-slimming-targeted-v1
DEBUG_TOOL_COMMAND = python -B scripts/project-slimming-targeted.py --run .local/project-slimming/semantic-v1 --out .local/project-slimming/targeted-v1/verified
DEBUG_TOOL_RESULT = BLOCKED
DEBUG_TOOL_EVIDENCE = docs/project-control/project-slimming-targeted-summary.json; .local/project-slimming/targeted-v1/verified/candidate-ledger.delta.json; active entrypoint and G97 PASS, no HIGH removal candidate

GAP-G8L99-SEMANTIC-COVERAGE 保持 OPEN。當前 task 保留原 owner；本輪 source/report checkpoint 不構成 terminal PC ACK。

DEBUG_TOOL_CHECK = PASS sha256:a63b632f3cd05864
