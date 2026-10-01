# PROJECT_SLIMMING_RESEARCH

WORKLINE = PROJECT_SLIMMING_TOOL_V1 / G8L-99
REVIEWED_AT = 2026-10-01 Asia/Taipei
RESEARCH_MODE = INCREMENTAL_RESEARCH_ONLY

## 結論與證據範圍

本輪比較下列候選，未找到直接覆蓋 Web、Node、C++、私有資產、Git、動態 RO lookup 與 KRM 保留契約的單一工具。這是列明候選的能力比較結果，不宣稱已證明全球不存在此工具。採用薄 orchestration：成熟工具負責語言分析，Git 負責版本盤點，標準 SHA256 負責內容身分；本線負責 scope、交叉引用、保護規則、證據與報告。

COMPLETE_EXISTING_TOOL_FOUND = NO_WITHIN_REVIEWED_CANDIDATES
CUSTOM_ORCHESTRATOR_REQUIRED = YES_FOR_PROJECT_POLICY
EXECUTOR_ENABLED = NO
INSTALLATION = REQUIRES_EXPLICIT_APPROVAL

## 本專案先查結果

| 來源 | 已查證結果 | 決策 |
| --- | --- | --- |
| `WORKSPACE_INDEX.md`、`AGENTS.md` | Web、Native、private asset 三份 canonical root；Production 獨立 | KEEP_CURRENT |
| `docs/ARCHITECTURE.md` | 仍含 2026-09-12 OpenKore 歷史敘述；依 AGENTS 現行 SERVER_AGENT authority 解讀 | MUST_KEEP historical reference，保留衝突線索 |
| `ops/research/external-reuse-registry.json` | G31 observability 與 G97 testing 可借用證據契約；沒有完整 slimming engine | KEEP_CURRENT |
| `scripts/lib/unified-test/contracts.mjs` | 有 SHA256 與明列 subset schema validator | KEEP_CURRENT；重用 hash，不另寫 hash 演算法 |
| `scripts/unified-test-executor.mjs`、`schemas/unified-test/` | G97 versioned specs、分層證據與歷史 replay | MUST_KEEP；不以檔案年齡移除 tests |
| G96 `1dd1df6fe7c5a2c2adccd141d886e288defa367f:docs/project-control/canonical-deployment-tooling-v2.md` | 固定 KRM executor + release data；保留 predecessor、history verifier、rollback | MUST_KEEP；不從共享 checkout 缺檔判定已退休 |
| `docs/debugging/debug-tool-registry.json` | 未有 project-slimming scanner | 新增 bounded read-only 工具登記 |
| G31 `bc265d94c10567b3bef480b9558da0f8c0364c75` 的 `g8l31-archive-removal-audit-tool-spec.md` | 規格已存在，工具未實作 | BORROW_PATTERN；路徑身分、間接引用、集合衝突、UNKNOWN；不掃描四份封存 |

G31 文件由使用者提供的 exact worktree path 讀取並核對 commit。其 68.627374 GiB 是歷史邏輯重複量，未在本線重測，完全不計入本線可回收量。父目錄 AGENTS 指定 terminal-arpg 為正式 root；父目錄 WORKSPACE_INDEX 不存在，已按 canonical bootstrap 讀取 terminal-arpg/WORKSPACE_INDEX，未搜尋其他 root。

## 候選比較

下表授權與活動資料查自各上游 repository/API。精確擷取資料保存在本機 `.local/project-slimming/research-upstream.json`，查核日同上。release 間隔只描述兩次發布，不保證未來維護。

| 候選、來源 | 授權／維護觀察 | 能力與限制 | 判定 |
| --- | --- | --- | --- |
| [Knip](https://github.com/webpro-nl/knip) | ISC；非 archived；6.39.0 2026-09-30、6.38.0 09-23 | JS/TS files/exports/deps、entry/plugin、JSON；動態載入及 entry 不完整會誤報 | ADOPT，隔離鎖版後以建議結果使用 |
| [unimported](https://github.com/smeijer/unimported) | MIT；archived；最近列出 release 1.31.1 2023-11-18 | JS dangling files/deps；維護與專案 dynamic coverage 不足 | REJECT 新導入 |
| [ts-prune](https://github.com/nadeesha/ts-prune) | MIT；非 archived；最近列出 release 0.10.3 2021-12-12 | TS exports；不涵蓋此專案全體 mjs、assets、C++ | REJECT 作主引擎 |
| [deptry](https://github.com/osprey-oss/deptry) | MIT；0.25.1 2026-03-18；2026-09-30 有 push | Python dependencies，非 Node dependency engine | BORROW_PATTERN，未建立 Python package scope |
| [jscpd](https://github.com/kucherenko/jscpd) | MIT；5.4.0 2026-09-30、5.3.3 09-28 | 多語言 clone detection、報告；clone 不證明可刪；格式依鎖版驗證 | ADOPT，分析器未安装時保持 NOT_RUN |
| [ESLint no-unused-vars](https://eslint.org/docs/latest/rules/no-unused-vars)、現有 oxlint | 上游規則文件；本輪未安裝 | 區域未使用 symbol，無法證明 module 或 runtime 路徑退休 | KEEP_CURRENT lint；不加另一 lint 系統 |
| [clang-tidy](https://clang.llvm.org/extra/clang-tidy/)、[Static Analyzer](https://clang.llvm.org/analyzer/) | LLVM；授權准入另核對鎖定 distribution；本機 PATH 未發現 clang-tidy | compile database、target/config-specific diagnostics；不證明跨設定 C++ dead file | NEEDS_DECISION，Native compile baseline owner gate |
| [IWYU](https://include-what-you-use.org/) | 0.26 對應 Clang 22；API license NOASSERTION，准入 UNKNOWN | include hygiene；需正確 toolchain/mappings，不能自行套 fixes | BORROW_PATTERN，未安裝 |
| [MSVC /OPT](https://learn.microsoft.com/en-us/cpp/build/reference/opt-optimizations?view=msvc-170) | 官方 compiler/linker 文件，依現有工具鏈授權 | REF/ICF 僅觀測特定 build 中 linker 篩除；debug/release 與 macro 不同 | KEEP_CURRENT，未重建 Native |
| [git-sizer](https://github.com/github/git-sizer) | MIT；非 archived；1.5.0 2021-11-16；2026-09-10 push | Git graph size/JSON，Windows executable；不判 runtime usage | NEEDS_DECISION，現階段 Git plumbing 足夠 |
| [git-filter-repo](https://github.com/newren/git-filter-repo) | API NOASSERTION；2.47.0 2024-12-04 | history rewrite；破壞 SHA/receipt identity | REJECT 執行；FUTURE_HISTORY_MIGRATION 僅研究 |
| [rdfind](https://github.com/pauldreik/rdfind) | API NOASSERTION；1.8.0 2026-02-22 | duplicate files，具 mutation 選項；Windows 部署未實測 | BORROW_PATTERN；授權／Windows UNKNOWN，不執行 |
| [fdupes](https://github.com/adrianlopezroche/fdupes) | API NOASSERTION；2.4.0 2025-03-30 | duplicate files，刪除模式需封鎖；Windows 未實測 | BORROW_PATTERN；本輪用標準 SHA256 分組 |
| [webpack-bundle-analyzer](https://github.com/webpack/webpack-bundle-analyzer) | MIT；5.4.0 2026-09-17 | build stats 視覺化；現行 Dashboard bare Node 無 webpack graph | REJECT 現行玩家入口；保留封存 prototype |
| [rollup-plugin-visualizer](https://github.com/btd/rollup-plugin-visualizer) | MIT；2026-08-14 push；API release 無可用項 | bundle graph；不涵蓋 fs/NPC/manifest lookup | BORROW_PATTERN，未啟封存 Vite build |
| [PurgeCSS](https://purgecss.com/) | MIT；8.0.0 2026-01-24 | selector/content extraction；動態 class/safelist 缺失有 false positives | BORROW_PATTERN；凍結 UI，不套移除 |
| [Unity Addressables Analyze](https://docs.unity3d.com/Packages/com.unity.addressables@1.21/manual/AnalyzeTool.html) | 官方 Unity 文件；未准入套件 | duplicated bundle dependencies、explicit groups；本案非 Unity runtime | BORROW_PATTERN 資產 group/path identity |
| [CMake BYPRODUCTS](https://cmake.org/cmake/help/latest/command/add_custom_command.html)／MSBuild/npm outputs | 現有 build metadata | 用 declared producer 與 config 證明可重建；report/evidence 仍保護 | BORROW_PATTERN；不執行 clean/prune/build scripts |

## 操作面比較與決定

| 面向 | Knip | jscpd | Clang/IWYU | Git/SHA256 |
| --- | --- | --- | --- | --- |
| Windows | Node 發行方式，需隔離 smoke | 鎖版的 Windows package 需驗證 | 需 compiler/SDK/compile DB | 本機 Git/Node 已存在 |
| 唯讀 | 禁止 fix/remove、只使用 JSON config | 報告到自身 output，禁 clone 修補 | 禁 fixes/export 套用 | 僅 ls-files/log/status，無 Git maintenance |
| Machine output | JSON | JSON／SARIF，鎖版格式驗證 | diagnostics/export fixes 只觀測 | JSON normalization |
| False positives | 完整 entry/plugin、dynamic ignored coverage | intentional clone/path identity | macros/platform/build matrix | 同 bytes 保留多個路徑 |
| Rollback | 第一輪無 source mutation | 同左 | 同左 | immutable report，新目錄，不覆寫 |
| CI | 固定版本、exit/result 分開 | threshold 不等於 removal authority | compile DB 與 accepted baseline 綁定 | deterministic fixtures、scope digest |
| 大型 repo | scope/output/time limits | scope/min-token/budget | bounded TU/build matrix | bounded Git list、streaming SHA、budget |

ADOPT 指技術選型，安裝與正式准入另外記錄。全部工具的成功退出碼都不授予刪除權。npm 套件陳列數、檔案重複 bytes 與未見 lexical reference 各自輸出，均不推導實體容量回收。

## 原型契約

SCANNER 唯讀處理明列三個 Git roots，列舉 tracked 與 nonignored untracked；忽略 cache、nested runtime、.tmp、node_modules 與 secrets，列出排除數。只讀 inventory 准入檔案。Git HEAD/index 工作樹前後不一致、hash 讀取失敗、reparse、上限、missing tracked 檔皆標示不完整。Last commit 未取得時保留 null 及原因。

PROJECT_REACHABILITY_GRAPH_V1 保存 path nodes 與 edge evidence，不以 hash 合併路徑。ripgrep fixed-string references 僅為正向保留線索，無 match 不能推導沒有 import。IMPORT/DYNAMIC_IMPORT/REQUIRE/HTML/CSS/FS/SCHEMA/TEST/CLI/CI/POWERSHELL/NATIVE_CONFIG/CPP_INCLUDE/JSON/RO_ROUTE/PRIVATE_MANIFEST 每個 domain 均列 coverage；尚無成熟 analyzer 或 contract adapter 者明列 UNKNOWN，不能偽裝完整 parser。

未取得 runtime/dynamic proof 的檔案全部 DYNAMIC_REFERENCE_RISK=YES。保護政策優先於 unused 工具建議。相同 SHA 分組只輸出 exact-content duplicates，近似 clone 留給 jscpd。Dependency 模型保留 runtime/build/test/tooling lexical evidence、lock transitive 節點；只見 package metadata 或無命中時 UNKNOWN_DYNAMIC，分析器 unused 結果可標 APPARENT_UNUSED，仍不可卸載。

PLANNER 只產生 slimming-manifest.json proposals；本輪不產生 SAFE_TO_REMOVE/QUARANTINE/DEDUP。Class E 必須有獨立證據、isolated removal/build/tests、rollback 與 PC approval，本輪未執行 removal，所以 Class E=0。Executor 不存在可執行 mutation 入口；未知旗標拒絕。

Native clean Release、affected full Web tests、Browser acceptance 與 G96 historical verifier 是未來 removal 的 gate。本輪驗收限定 scanner 的安全性與唯讀報告，不能當 removal baseline。


## 2026-10-01 已授權續作

沿用前述工具比較，現已實際安裝並執行 Knip 6.39.0（ISC）與 jscpd 5.4.0（MIT），固定版本、npm integrity 與 sandbox lock SHA 見 `scripts/lib/project-slimming/toolchain-pins.json`。Windows x64 / Node 24.12.0 驗證通過。前文 NOT_RUN、待安裝授權屬首次交付紀錄，本段更新目前狀態。Oxc、YAML 沿用工具已安裝的相依 parser；PowerShell/Python/HTML 使用系統 parser。沒有改正式 dependency metadata。

Knip corrected config 有效 JSON 475 findings；jscpd strict 1146 pairs、weak 13248 pairs。版本查核資料在 sandbox `upstream-package-metadata.json`，執行 argv、hash、限制與首次 config 失敗記錄見 `project-slimming-semantic-analysis.md`。全域 dynamic closure、Native compile/link、移除 baseline 仍未建立。
