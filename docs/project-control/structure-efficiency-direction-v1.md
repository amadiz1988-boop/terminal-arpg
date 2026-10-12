# 結構效率方向與防劣化規則 V1

生效：2026-10-10。來源：使用者要求檢討部署緩慢成因，先執行三項收斂，並固化以後方向避免重蹈覆轍。
狀態：`POLICY_ACTIVE`。R3、R5 為 `ENFORCED_ON_COMMIT`：`.githooks/pre-commit` 在每次 commit 以 `--staged` 模式執行 `scripts/check-structure-budget.mjs`，只檢查本次暫存內容，違規即擋下 commit；`npm test` 的 pretest 另跑全樹檢查。行數基線為 `docs/project-control/structure-budget-baseline.json`。啟用方式是共用設定 `git config core.hooksPath .githooks`（2026-10-10 已在主 repo 設定，所有 worktree 共用；新 clone 須自行設定）。禁止以 `--no-verify` 繞過；確實需要放寬時，修改基線或上限並在 diff 中寫明理由。R4 的未提交筆數超過 100 時只印 `R4_WARN`，不擋 commit。R1、R2、R6 仍由 PC 與 worker 依本文件執行。

## 成因（2026-10-10 量測）

| 層面 | 量測 | 判定 |
|---|---|---|
| 發布工具 | 117,959 筆引用、pre-lease 約 57 至 74 分鐘；歷代基底 2 至 1024 倍增（deployment-scope-stop-rules.md「G108 第一性原理檢討與最小必要驗證」「依據」，decision-log/2026-10-05-deployment-incident-and-immediate-actions.md「這次為何卡住」） | 主因 |
| 治理文件 | AGENTS.md 2,261 行，9 月以來改動 62 次居全庫之冠；部署規則 23 節日期覆示，含同日新增又取消的條文 | 次因 |
| Git 衛生 | 主 checkout 1,396 筆未提交（999 筆 public/ro 素材）；139 個 worktree | 次因 |
| 程式集中 | dashboard.mjs 12,508 行與 dashboard/app.js 10,880 行合佔程式碼兩成；Native persistent_agent.cpp 15,105 行 | 加劇因素 |

## 長期方向

部署成本與本批差異成正比。規則、檔案、工作樹與 worktree 的數量都有上限，超過上限時先刪減，再新增。

## 規則

**R1 驗證成本跟差異走。** 發布、封存與准入工具放在可追溯的 Git commit 並附 fixture 測試。新封存只含已接受基線的 hash、本批差異、直接相依與回復內容；前代以 hash 平面引用，禁止遞迴展開或內嵌。工具工作量隨歷史增長時先修工具；延長 timeout、拆批或增派 worker 都不算處置。

R1 封存大小約束（2026-10-12，來源：使用者「確實固化封存規則不無限膨脹封存大小」；本段為 R1 的具體驗收，沿用原容量規則）：

- 新封存的實體 bytes 與引用筆數由本批差異、直接依賴、必要回復 preimage 及有限基線 metadata 決定；祖先代數、歷代完整 payload 或歷代 rollback 不得成為增長項。前代使用可驗證 hash 引用，必要取用須有本批 consumer 的具體用途。
- 禁止整批搬入前代 files、rollback 或 predecessor-objects，即使路徑已攤平或內容已按 hash 去重亦同。只有本批實際回復所需的精確 preimage 可加入；每個物件及引用均須可追溯到上述必要集合。
- producer 在寫入前依精確清單核算 bytes、物件及引用上限，consumer 核對實際閉包與清單。混入無關歷史或超出本批核定上限時拒絕該項新輸出；增加容量、放寬倍率、延長 timeout 或刪除計數欄位不能解除結構性拒絕。合法差異增大時依新差異重算計畫，不沿歷史大小自動放大。
- 驗收固定相同本批差異與必要回復集合，增加無關祖先代數及歷代 payload／rollback；真 producer／consumer 測試須證明新封存 bytes、物件及引用數不隨其增長，並驗證必要引用缺失或 hash 錯誤仍拒絕、回復與舊格式讀取有效。
- 分列單份封存實體 bytes、同槽累計保留量、暫存峰值與讀取量；單包有界不代表總保留量有界。重試副本全數計費並沿用既有 retention／容量規則，保留責任與清理條件須明確，不得改寫或擅刪舊 sealed 證據。
- 本段狀態為 POLICY_ACTIVE；須由 G8L-148 原工具 owner 完成預設路徑強制、直接回歸與真實流程量測，才可標為已落實。已完成封存與在途原子部署沿有效契約接續，下一次新封存採修正版；原工具有實際拒絕時先修具名原因，保留 source／lease／drift／資料／回復與 Browser gates。

**R2 變慢時修工具或刪流程。** 某個部署階段變慢，產出必須是一項工具修正或一條流程刪除。新增規則、欄位、報告或分析階段不算處置。工具、治理與分析等支援工作必須綁定一個具名部署批次或玩家功能，並寫明停止條件；沒有綁定就不開工。

優化的完成定義：新做法成為預設路徑或由工具強制，並在真實流程量到效果。新舊模式並存時，新產出預設使用新模式，舊模式只保留讀取舊資料的相容路徑。只新增可選模式、只寫文件或只有 fixture 量測時，狀態標 `OPT_IN_NOT_ADOPTED`，對應 Linear 卡不得標 Done，並寫明由誰在哪一批切換預設。（來源：2026-10-06 已加入 `ACCEPTED_BASELINE_V1`，但新封存仍可選舊模式，直到 STRUCT_W1 於 2026-10-11 強制。）

**R3 一題一節，加一刪一。** 每個主題只有一個現行章節。新規則寫明它取代的章節，被取代的原文移到 `docs/project-control/decision-log/`。AGENTS.md 與 `deployment-scope-stop-rules.md` 各上限 400 行；AGENTS.md 只放不變原則與索引，細則放主題文件。同日互相覆蓋的條文只保留最終版本。

**R4 Git 與 worktree 可判讀。** 完成的工作在 3 天內建立 checkpoint，或在 Linear 卡標明 WIP 與 owner。未追蹤素材列入 `.gitignore` 或私有 manifest。每個 worktree 都要能對應 owner、分支用途與狀態；合併或放棄後依 storage 規則歸檔。主 checkout 未提交項目維持在 100 筆以下。

**R5 大檔只減不增。** 新程式檔上限 800 行。現有超過 1,500 行的程式檔登記在行數基線，修改後淨行數不得增加，新功能放進新模組。拆分以一個領域一個 PR、只搬移不改行為的方式執行。生成資料、vendor 與 fixture JSON 不計。

**R6 Schema 走 migration。** 資料表建立與變更使用版本化 migration，服務啟動流程不執行 DDL。現有啟動 DDL 在拆分 dashboard.mjs 時遷出。

R1 至 R6 不改變 source、drift、lease、資料保存、回復、玩家 Browser 驗收與 Production owner 門檻。

## 收斂工作線

| 工作線 | Linear | 範圍 |
|---|---|---|
| STRUCT_W1_BOUNDED_RELEASE_BASELINE | G8L-148 | krm 封存與准入工具改為跟本批差異走，交 G8L-108 owner 採用 |
| STRUCT_W2_GIT_WORKTREE_HYGIENE | G8L-149 | 主 checkout 未提交項目與 worktree 分類、歸屬、收斂 |
| STRUCT_W3_GOVERNANCE_SLIMMING | G8L-150 | AGENTS.md 與部署規則瘦身、decision-log、結構檢查工具 |

大檔拆分（dashboard.mjs、dashboard/app.js）在三條工作線完成後另開，並依 R5、R6 執行。
