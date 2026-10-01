# Project Slimming Tool V1 狀態

WORKLINE = PROJECT_SLIMMING_TOOL_V1 / G8L-99
CURRENT_PHASE = READ_ONLY_PROTOTYPE_RETURN / SEMANTIC_COVERAGE_BOUNDARY
RESEARCH_COMPLETE = YES_FOR_REVIEWED_CANDIDATES
RESEARCH_REPORT = docs/project-control/project-slimming-research.md
COMPLETE_EXISTING_TOOL_FOUND = NO_WITHIN_REVIEWED_CANDIDATES
SELECTED_TOOLS = Git / ripgrep / Node SHA256 / G97 hash; Knip and jscpd selected but NOT_RUN
ADOPT = Knip and jscpd analysis direction; installation awaiting explicit authorization
BORROW_PATTERN = G31 path identity and retention; Clang/IWYU; Addressables; CMake declared outputs
KEEP_CURRENT = G96 authority, G97 tests/evidence, Git, existing lint
REJECT = unimported new adoption, ts-prune as full engine, history rewrite, automatic asset removal
CUSTOM_ORCHESTRATOR_REQUIRED = YES_FOR_PROJECT_POLICY_AND_REPORTS
INVENTORY_FILES = 12665
INVENTORY_COMPLETE = NO; 7 sensitive metadata-only, 2 missing tracked files
REACHABILITY = 55412 positive lexical edges; semantic/dynamic coverage UNKNOWN
DUPLICATE_GROUPS = 276
DUPLICATE_EXACT_LOGICAL_BYTES = 14614665
DEPENDENCY_MODEL = 40 direct dependencies UNKNOWN_DYNAMIC, 742 transitive lock rows, 80 repeated lock package names
PROTECTED = 12201
UNKNOWN = 464
SAFE_REMOVAL_CANDIDATES = 0
SAFE_REMOVAL_BYTES = 0
QUARANTINE_CANDIDATES = 0
SCANNER = IMPLEMENTED_READ_ONLY_PROTOTYPE
PLANNER = KEEP_OR_NEEDS_REVIEW_MANIFEST; no Class E admission
EXECUTOR_ENABLED = NO
TESTS = 23/23 source/isolated safety checks PASS
REGRESSION = G97 source/receipt tests 56/56 PASS; shared debug checker BLOCKED_BY_EXISTING_UNTRACKED_G31_TOOL
PRODUCTION_TOUCHED = NO
FILES_DELETED = 0
FILES_MOVED = 0
DEPENDENCIES_REMOVED = 0
GIT_HISTORY_REWRITTEN = NO
GIT_CHECKPOINT = containing commit; exact SHA returned separately
LINEAR_ISSUE = https://linear.app/g8land/issue/G8L-99
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A; offline source inspection only
READY / DONE = NO / NO; prototype review available, semantic coverage and removal baseline not established

## 使用方式

```powershell
node scripts/project-slimming-scanner.mjs
node scripts/project-slimming-scanner.mjs --scan --out .local/project-slimming/new-unique-run
node --test scripts/test-project-slimming.mjs
```

無參數只顯示 scope/limits。掃描只讀固定 canonical roots，在自身 `.local/project-slimming/<new-run>` 建新報告。拒絕已存在目錄、未知旗標及 mutation 旗標。exit 0=計畫，3=已產生部分／UNKNOWN 報告，2=執行錯誤。CLI 沒有 delete/move/quarantine/fix/execute 功能。

版本為 1.0.0；輸出 inventory、reachability、dependencies、candidates、slimming-manifest、evidence JSON。報告不會覆寫。證據包括三份 HEAD、起訖 status digest、core SHA256、每檔 raw-byte SHA256、每份輸出 SHA256。

測試以 `.local/project-slimming/fixture-*` 新建小型 Git fixture，保留產物供核對；未刪除 fixture。未啟動遊戲 runtime、Browser、Native build 或部署，也未執行 package scripts。這是工具行為驗證，完整產品 build／tests 與 Browser acceptance 尚未執行。

## 已知界線

- 外部 analyzers 未安裝；沒有自寫 JS/C++ parser 或近似 clone engine。Git 與 ripgrep 是實際執行的成熟工具；Knip/jscpd/Clang 未執行。
- dynamic risk 預設 YES；18 個 domain 均明列未閉合。正向 lexical hint 支援保留理由，無命中不支援 removal。未完成 unused exports、精確 dependency 使用分類、NPC/DB/config semantic resolver 或 isolated removal simulation。
- generated/cache 的 ignored 路徑沒有盤點，沒有推導 stale output。NTFS 實體配置、hardlinks、free-space gain 未量測。
- scanner phase budget、每檔／總 hash budget、edge/output budget 觸發都保留 UNKNOWN；快照為非原子，不能作永久移除憑證。
- G31 四個 archive 不在本線掃描範圍；只借用使用者指定規格，未改封存、retirement 或部署 authority。
- 下一步是核准鎖版 analyzer 執行與補齊 dynamic adapters；在此之前停在唯讀證據界線。每批最多十檔的 isolated removal、full affected build/tests、restore proof 與 PC approval 都屬後續 gate。

## 偵錯證據

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_IDS = project-slimming-scanner-v1
DEBUG_TOOL_GAP_ID = GAP-G8L99-STRUCTURAL-SCAN
DEBUG_TOOL_COMMAND = node scripts/project-slimming-scanner.mjs --scan --out .local/project-slimming/baseline-final
DEBUG_TOOL_RESULT = BLOCKED
DEBUG_TOOL_EVIDENCE = .local/project-slimming/baseline-final/evidence.json; graph lexical scan completed with no graph errors; semantic coverage remains blocked

缺口 GAP-G8L99-SEMANTIC-COVERAGE 保持 OPEN，不以 scanner 原型完成代替 dynamic closure。

## 檢查範圍與併行工作保留

共享登記表檢查因既有 `unified-incident-bundle-v1` 指向未追蹤的 `ops/server-reliability/incident-bundle.mjs` 而 FAIL。本線不納入或修改該工作線來源。以 HEAD 加本線 exact entries 形成的 staged registry 執行相同 checker 通過；此結果只覆蓋本次 checkpoint，不宣稱共享工作区整體通過。

DEBUG_TOOL_REGISTRY_SCOPE = EXACT_STAGED_CHECKPOINT_REGISTRY
SHARED_REGISTRY_CHECK = FAIL_EXISTING_UNTRACKED_G31_TOOL
CHECKPOINT_REGISTRY_COMMAND = node scripts/check-debug-tool-evidence.mjs --registry .local/project-slimming/staged-debug-registry.json --report docs/project-control/project-slimming-status.md --final

原型首跑曾遇 ripgrep JSON 重複整行造成 output buffer 上限，改用只輸出匹配 token 的文字格式後，baseline-final graph errors=0。新增末尾逐檔 metadata 重驗，來源變動會使 SHA 失效；23 項工具測試包含此負例。原始 baseline-v1/v2 與最後 evidence 均保留。
DEBUG_TOOL_CHECK = PASS sha256:825c0b542309d327
