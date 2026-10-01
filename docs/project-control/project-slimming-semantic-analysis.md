# G8L-99 語意分析與動態引用續作

判定：唯讀分析完成，移除准入維持 BLOCKED。七類 adapter 均提供正向引用證據，完整動態閉合為 UNKNOWN。沒有 HIGH 候選，未啟動移除模擬。

## 來源與工具

原 checkpoint `f4d4120d8a7c95e839257267ebc14d087a299cea` 已原樣發布至 `refs/heads/codex/g8l99-project-slimming-v1`；fresh fetch、remote SHA 及乾淨起始 worktree 均核對相符。續作在 `codex/g8l99-semantic-analysis`，原 branch 保留 exact SHA。共享 G31 檔案未改動。

工具裝在本 worktree 的 `.local/project-slimming/tool-sandbox/`。Knip **6.39.0 / ISC**，jscpd **5.4.0 / MIT**。官方 npm 精確版本 metadata、安裝記錄與 lock 留在 sandbox；固定版本及 integrity 見 `scripts/lib/project-slimming/toolchain-pins.json`。Windows x64、Node 24.12.0 實際執行通過。維護狀態依本次官方版本查核；未將既有報告的歷史版本直接當作本次安裝版本。

安裝使用 `npm install --ignore-scripts --no-audit --no-fund --save-exact`，sandbox package.json 預先固定兩個 exact versions。正式 package.json、package-lock.json 與 dependency authority 未變更。

沿用 12,665 筆 inventory，只按既有清單建立 6,521 份文字副本，共 124,643,300 bytes。7 筆敏感或不可讀資料排除；二進位資產保留原 inventory metadata。三份 G8L-99 文件與原盤點 SHA 不同，已逐項記錄。這份資料集含原始 dirty/untracked inventory，並非宣稱整個資料集可從一個 Git SHA 重建。

## 實際分析結果

Knip JSON 共 **475 findings**：unused files 112、dependencies 20、devDependencies 15、exports 282、types 6、duplicate exports 1、unlisted 32、binaries 7。每筆包含 path、symbol/dependency、finding、工具與專案分類；工具未提供數值信心，保留 NOT_PROVIDED。

初次 Knip config 使用套件公開 JSON schema，兩個 plugin key 被同版本 runtime 拒絕。修正後使用 pinned runtime validator 的 keys 並停用所有 plugin，`knip-corrected` exit 1 為 findings 狀態，stderr 空白。失敗原始檔保留。選定的成功執行及輸入輸出雜湊見最終 evidence；原始 toolchain.json 中的失敗執行不作成功證據。

Knip entry 包含 Dashboard、scripts 與 tests。沒有啟動封存框架 plugin，也沒有安裝被掃描專案的依賴。缺少 plugin/runtime closure 會產生 apparent unused；35 個依賴 finding 不能直接升級為 unused。

jscpd strict 找到 **1,146 clone pairs**，掃描 2,887 份 qualifying sources，涵蓋 C、C header、C++、C++ header、JavaScript、PowerShell、Python、TSX、TypeScript。weak 模式另放寬 identifiers/literals，產出 **13,248 pairs**，只作 near-duplicate 線索。兩份結果各自計數，不相加為唯一 clone groups，也不計為兩份獨立移除證據。

Normalized clone 保留雙方路徑、行號、token count、fragment byte count 和 SHA256；移除原始 fragment。Token equality 不等於 whole-file equality；保護身分亦不證明 duplication 是設計意圖，無證據時分類 UNKNOWN。

## 動態引用 adapter

| Adapter | 正向 edges | 未閉合觀察 | 執行內容與邊界 |
| --- | ---: | ---: | --- |
| Node filesystem | 4,798 | 7,112 | Oxc AST imports、require、fs aliases、字串與路徑 constructor hints；變數、scope/shadowing、執行期分支未閉合 |
| Package / CLI | 149 | 282 | package scripts token hints、PowerShell 與 Python 語法解析；不執行來源 script |
| Dashboard | 10,401 | 12,365 | routes、HTML attributes、CSS URL hints、靜態字串及 `/ro/`、`/assets/` 映射；generated DOM、動態 URL 未閉合 |
| Deployment/history | 118 | 141 | manifest、debug registry、deployment 與歷史路徑；未執行 release 或歷史 verifier |
| G97 | 474 | 351 | spec、adapter、fixture 與測試路徑；外部動態輸入未閉合 |
| Native data | 6,769 | 8,461 | JSON/YAML/config 正向路徑與 quoted includes；map/NPC/item/skill lookup、compiler/link 與 runtime authority 未閉合 |
| Private assets | 5,311 | 15,768 | manifest assets、WEB relative/destination/reference 路徑、private paths 及 lookup hints；provenance 與 retirement 未閉合 |

共 **28,020 edges / 44,480 unresolved observations**。觀察可重複，不代表同等數目的缺陷或檔案。正向 edges 含語法字串 hints，沒有宣稱 rooted runtime execution。PowerShell parser 104 檔、Python AST/HTMLParser 36 檔，解析錯誤皆 0。資料解析沿用已安裝的 Oxc 與 YAML parser，沒有另造語言 parser。

所有解析只讀已准入的 snapshot path；不沿引用讀取 Production、歷史 worktree 或新增 roots。缺少的 manifest path 留 unresolved。Native 一律保留，沒有將 JS analyzer 當作 C++ dead-code authority。Ignored generated/cache/Release/Debug roots 未新增盤點，不能提出該範圍清除結論。

## 分類與容量

40 個直接依賴：**23 USED、2 PROTECTED_TOOLING、15 UNKNOWN_DYNAMIC、0 HIGH unused**。USED 表示 AST 查到來源需求，包含封存來源；runtime requirement 與 transitive requirement 仍 UNKNOWN。每個依賴的 package/build/test/CLI/dynamic 欄位見 bounded summary；完整來源引用保留本機 ledger。

276 組 exact SHA duplicate 全數受到保護或正向路徑引用阻擋，分類 BYTE_DUPLICATE_BUT_PATH_REQUIRED。此為保守保留政策，不宣稱已逐一完成 runtime path necessity 的負向證明。TRUE_DUPLICATE_CANDIDATE=0，禁止改成 symlink/hardlink。

資產 5,601 筆有正向來源引用、294 UNKNOWN；DYNAMIC_REACHABLE=0、NO_REFERENCE=0。REACHABLE 僅表示 source reference，未觀察實際 runtime 載入。保護軸獨立計算，5,892 筆 assets protected。

保護記錄由原 12,201 增至 **12,221**；新增歷史/權威保護，不修改原盤點。Analyzer 或 SHA duplicate 命中的 protected records 為 **3,444**。Code/source/tool 5,952 筆 removal confidence 全為 UNKNOWN。Docs、tests、generated 分類計數見 summary；未解析項目維持 UNKNOWN，不以年齡或 generated 名稱推論 orphan。

| 容量項目 | Logical bytes |
| --- | ---: |
| 原 inventory tracked | 217,147,996 |
| 原 inventory scanned | 339,587,361 |
| exact duplicate logical | 14,614,665 |
| protected duplicate logical | 14,614,665 |
| protected files | 333,880,210 |
| unknown unprotected files | 5,707,151 |
| HIGH / MEDIUM removal / estimated reclaimable | 0 / 0 / 0 |

容量沿用原 inventory，有 2 筆 size UNKNOWN。Protected 與 unknown-unprotected 為互斥分組；duplicate bytes 是交叉切面，不另加總。NTFS allocated storage 未量測，physical reclaim=null。

## 安全、測試與下一個斷點

HIGH 需要獨立移除證據及完整 dynamic closure。正向引用、重複工具報告與 clone similarity 都不算移除證據。Protected 強制 KEEP；其餘 UNKNOWN。沒有 HIGH，因此 simulation batches/pass/fail 均 0，狀態 NOT_RUN_NO_HIGH_CANDIDATES；affected removal build/tests、rollback 與 Player gameplay acceptance 皆 NOT_RUN。

Scanner 23/23、新增 semantic tests 17/17、G97 source/receipt 56/56 通過。本機 G97 Browser fixture：正向 3 case、navigation 1 case 通過，注入 stale projection 的預期 FAIL 正確定位到 projection。此為工具 fixture 證據，Production / Player acceptance 未執行。

FIRST_BROKEN_TRANSITION = positive source references → complete dynamic/Native/build closure。依本輪 HARD STOP，停在 proposal report；沒有提出第一批正式 removal。`GAP-G8L99-SEMANTIC-COVERAGE` 保持 OPEN。原 owner 保留，沒有宣稱 durable PC ACK 或正式 DONE。

## 重播與證據

CLI 無參數為 plan-only。新分析使用既有 baseline 路徑，輸出目錄須不存在：

```powershell
node scripts/project-slimming-semantic.mjs --baseline <existing-baseline> --sandbox .local/project-slimming/tool-sandbox --out .local/project-slimming/new-run
node scripts/project-slimming-semantic.mjs --resume .local/project-slimming/semantic-v1 --sandbox .local/project-slimming/tool-sandbox --knip-run knip-corrected --report-name new-unique-report
node --test scripts/test-project-slimming-semantic.mjs
```

新 run 預設 strict jscpd；本輪額外 weak pass 的完整 argv 已保存在 `jscpd-near.execution.json`。Snapshot 不可覆寫，resume 重新驗 hash，再生成獨立報告。外部安裝與解析驅動不提供刪除、搬移、卸載或執行目標 package scripts 的入口。

本機完整 evidence：`.local/project-slimming/semantic-v1/verified-final/`，含 `project-slimming-candidate-ledger.json`、dynamic graph、summary、parser observations、雜湊綁定 evidence。Raw analyzer outputs 留在上一層，未提交大量輸出。可攜摘要：`project-slimming-semantic-summary.json`。正式專案 FILES_DELETED=0、FILES_MOVED=0、DEPENDENCIES_REMOVED=0、PRODUCTION_TOUCHED=NO、GIT_HISTORY_REWRITTEN=NO。

官方工具契約：[Knip CLI](https://knip.dev/reference/cli)、[Knip configuration](https://knip.dev/reference/configuration)、[jscpd v5.4.0](https://github.com/kucherenko/jscpd/blob/v5.4.0/README.md)。本次數據來源為上述本機 hash-bound reports。
