# G8L-104 Deployment Accelerator V1 first checkpoint

日期：2026-10-02，Asia/Taipei。MODE = SOURCE_ONLY。
PC_START_AUTH = a8c7da0d-b9e9-4e6e-a8e0-bc3ad5174be2。
REBOOT_FAST_PATH_DECISION = e59ad5e6-3b8a-412a-8acc-5be8e649154f。
來源基線：8f458a49c832350d01ae29ac3aeab26acec87381。
候選分支：codex/g8l104-deployment-accelerator-v1。

本 checkpoint 交付 generic reboot evidence contract、11 項失敗 catalog、
唯讀 DEPLOY_PLAN prototype 及離線回歸。沿用 canonical KRM executor、
產品／交易狀態、journal、lease、fence、intent／receipt 與 terminal recovery。
G95 保持原 owner；本輪沒有 Production 操作、lease 或 canonical ref 移動。
SOURCE_PASS 與 versioned adoption、Production certification 分開。

## Reboot policy 與不變量

`HOST_REBOOT_IDENTITY_RECONCILIATION_V1` 採一次性 source authority adoption。
本 checkpoint 沒有修改任何 authority JSON。以下為尚未啟用的 contract：

```json
{
  "schema_version": "HOST_REBOOT_IDENTITY_RECONCILIATION_V1",
  "status": "ACTIVE",
  "version": 1,
  "accepted_historical_executors": [],
  "allowed_actions": ["post-reboot-preflight", "post-reboot-lifecycle", "post-reboot-reconcile", "health", "acceptance", "finalize"],
  "max_reconciliations_per_boot": 1,
  "recovery_window_seconds": 86400
}
```

現行 executor exact SHA／fingerprint、clean source 與遠端 exact SHA 必須相符。
原 release admission 的 owner、digest、product version、executor SHA／fingerprint
逐項驗證。歷史 executor 只接受已評審的 exact pair；現行同一 executor 可直接相符。
逐交易 `runtime_continuations` 存在時優先使用原契約，保留原有收據路徑與 bytes。

generic policy 從既有 sealed plan／admission／manifest、APPLIED rev2 journal
及 fresh runtime observation 衍生 transaction、owner、lease、fence、host boot
與完整 inventory。只適用既有 WEB_ONLY／web stage，不開新交易。
需要 same journal／pending／state／lease，逐檔驗證 Web、Native、config、assets
與刪除項目，SQL 實際 applied classification 保持一致。lifecycle 前先驗 payload
與 SQL，避免直到重啟後才發現 drift。Native 各一、MariaDB 一、Dashboard 一、
OpenKore0、canonical executable path／hash、port owner 及競爭鎖 gate 保留。

PID／started_at 單獨改變可分類為 `HOST_REBOOT_IDENTITY_ONLY`；bytes、scope、
owner、journal、lease 或 fence 改變仍拒絕。`86400` 只限制程序 started_at
相對 boot 的時間範圍；不代表操作授權到期。讀取 preflight 不寫任何 runtime 檔案。
既有 executor lock，包括 stale lock，一律 BLOCK；唯讀快路徑不擅自刪鎖。

MariaDB 維持 NO_JOB。Dashboard 維持真實 job bit，接受 G8L-69 exact
caller-job exclusion／caller-end survival 證據，保留 SELF_OWNED_JOB 的真實值。
ProcDump 已附加且符合目前 map identity 時 KEEP／VALIDATE；缺少時沿用原 sentinel
等待契約，KRM 自身不 attach ProcDump。失敗只留下 failed record，沒有成功 receipt。

新增 bridge 放在原 transaction 下：
`post-reboot-reconciliations/<hash(host_id,boot_utc)>/post-reboot-reconciliation.json`。
每個 boot 的 immutable intent／bridge 分離，重播核對 fresh identity 與原 durable
anchors；terminal intent 與原 KRM 完成／恢復流程共用此 reference。歷史 admission、
seal、executor identity 及舊 Web receipt 保留，沒有 payload reapply 或新 lease。

原 lifecycle 的三次 transaction 累計上限保留，未重設失敗次數。
此 checkpoint 驗證 successive healthy boots 的 bridge 與 bounded recovery；
未增加無限／每 boot 重設 lifecycle budget。若累計三次已用完且仍需要新 lifecycle，
保持 FAIL_CLOSED。本限制列入 adoption 審查，禁止用本候選直接處理 G95。
採用一次後，具備全部證據且在既有安全界限內的 reboot-only case 使用固定流程，
無需每次重新發明工具或變更逐 boot authority。

## 歷史 baseline 與 G95 replay

歷史參照：外部 `g8l96-post-reboot-reconciliation-20261001/FINAL_EXECUTION_RETURN_v8.md`
及 `post-reboot-preflight-v8.log`，觀察時間 2026-10-02T02:54:57.108Z。
原交易 G95_V2_GLASS_20261001T080312Z_e1f91d02、APPLIED rev2／fence17、
lease 9993d00e-1805-4b84-809a-00bc77655ddc，boot 2026-10-01T15:00:00.5000000Z。
當時 Native KEEP、SYSTEM ProcDump ATTACHED／KEEP、Dashboard SELF_OWNED_JOB
及 exact caller proof、MariaDB NO_JOB。這些是歷史證據，本輪未觀察現行 Production。

離線 fixture 投影這組分類與 ownership 條件，使用少量合成 bytes、動態 PID／時間
及 fixture fingerprint。其 06bb executor SHA 是歷史識別參照；fixture fingerprint
與檔案數不等同歷史實際值，不宣稱完整 6059 檔 Production snapshot 重播。
replay 驗證 Native／sentinel KEEP、所需 Dashboard recovery、same-transaction bridge、
original anchors 與 authority bytes 不變，並只執行隔離 fixture 的 acceptance／finalize。

歷史 executor exact pair 為 06bb48e0f355f6aad6aff82442900c17749d95c3／
8B71DC3698FEC98EA43CBAB00EE239D887C04485725E30FAE5B9E504349AC6C3。
既有 admission 有 pre-reboot service baseline 時沿用該證據；缺漏時只能使用一次性
accepted `runtime_service_baselines[transaction]` pin，輸出明列
`SUPPLEMENTAL_POST_REBOOT_ONLY_NO_PRE_REBOOT_EQUALITY_PROOF`。
用途是約束後續 runtime 的 path／hash／account；尚缺 pre-reboot Dashboard node.exe
與 MariaDB mysqld.exe 的 path／hash／account，不宣稱前後相等。

## Failure catalog 與 anti-loop

`ops/ro-stack/krm-deployment-failures.mjs` 保存 `krm-failure-signatures-v1`。
11 項 seed 各有 error_code、cause_class、first_broken_transition、affected_paths、
required_evidence、remediation_id、required_tests、safe_auto_continue、hard_stop_class。
catalog 及各規則／陣列 immutable，executor 沒有 runtime 寫入／學習 catalog 路徑。
新規則走 source commit → tests → review → versioned adoption。

safe_auto_continue 指分類後在原授權 scope 的窄修／affected test／續作，沒有自動執行
remedy 或更改權威。一般 receipt-lineage 問題先驗 pinned compatibility；確認來源
權威衝突才 HARD STOP。未知 signature BLOCK plan、保留 bounded diagnosis，
不自動等同 PC 決策。只有來源權威未解衝突、新產品決策、security／permission／identity
擴張、超出已接受契約的 destructive DB、無法保留／恢復唯一健康 runtime，或
journal／lease／fence integrity failure 需要 PC。普通 defect 留在原 owner scope。

## DEPLOY_PLAN 原型

唯一入口仍是 `ops/ro-stack/krm-release-executor.mjs --action v2-deploy-plan`。
CLI 讀 release、authority、snapshot、planning 四份 JSON，四份均要求 exact raw-byte
SHA256；使用固定 executor fingerprint。`--candidate-root` 只讀 candidate 檔案。
CLI 不接入 live observation、不 fetch、不 claim lease、不發 network request，不寫
Production 或 output 檔；呼叫端可將 stdout 另存外部 `DEPLOY_PLAN.json`。

planning schema 為 `krm-deploy-planning-input-v1`：

- source_sha；base／current Web SHA 與完整分類 inventory；current finalized receipt 的 path／sha256。
- overlay receipt references；rollback 每個變更的實際 preimage path／hash，ADD 明列 before_absent。
- secret_presence 只有 required_keys／observed_keys，不接受 secret values。
- OAuth config path／hash／accepted callback；config bytes readback；database 等同 release migration contract。
- runtime snapshot、Dashboard exact caller proof；snapshot.service_baselines.database 約束 MariaDB path／hash／account。
- Browser required gates、逐 control 清單與 desktop／mobile 正整數 viewport。
- failure_signatures；validation current key、test dependencies、實際 PASS receipt references 與 graph 完整性。

依序驗證 RELEASE_DATA、SEMANTIC_DELTA、CURRENT_FINALIZED_PRODUCT、
CANONICAL_PREFLIGHT、PREDECESSOR_OVERLAY_FENCE、ROLLBACK_COVERAGE、
SECRET_PRESENCE、OAUTH_BINDING、SCHEMA_MIGRATION、SERVICE_OWNERSHIP、
BROWSER_REQUIREMENTS、KNOWN_FAILURE_SIGNATURES、VALIDATION_DEPENDENCIES。
所有檢查唯讀且順序固定；收集 errors，輸出 PASS／BLOCK、FIRST_BROKEN_TRANSITION、
REMEDIATION_ID、TESTS_REQUIRED／REUSABLE、next_fence 與 input_digest。

base Web SHA 與 current finalized SHA 不同時，一律 BLOCK whole branch overwrite，
列出 STALE_BASE、CURRENT_PROTECTED_PATHS、CANDIDATE_SEMANTIC_DELTA、CONFLICT_PATHS
與 REBASE_OR_CHERRYPICK_REQUIRED。此 guard 沒有自行 rebase／cherry-pick。
任何已觀察 failure 都 BLOCK；caller 的 resolved:true 不能偽造解決證據。

plan 的 PASS 只證明 `OFFLINE_HASH_BOUND_SNAPSHOT` 的可行性。
current finalized Production 是由 caller 提供、hash-bound 的歷史快照，並非本輪 live
觀察。snapshot authority SHA、service pins、secret key presence、accepted OAuth callback
及 dependency graph 的來源仍需正式 adoption／live adapter 證明。Browser 一律 NOT_RUN，
plan 不構成 admission、SQL rollback 執行或 Production certification。

## 增量驗證、resume 與後續界線

REUSE 要求同一 test_id、actual PASS receipt bytes／hash，並完整相符 source SHA、
executor fingerprint、authority SHA、相關 candidate file hashes、fixture version。
key 不符、缺 receipt、bytes 漂移或未證明 graph 完整，列 RERUN。
相關檔案必須對應 complete candidate inventory 與實際 bytes。
本原型採 exact source SHA，跨 source SHA 重用尚未實作，不宣稱所有小修均可跨 commit 重用。
executor contract change、authority semantic change、explicit certification 或 unknown
dependency graph 觸發 FULL_REGRESSION_REQUIRED。本 checkpoint 屬第一種。

resume 仍引用原 KRM 階段 intent／receipt／terminal recovery，沒有第二套 resume ledger。
更廣的 PREPARE／Browser Doctor 自動化列後續，BROWSER_DOCTOR = NOT_IMPLEMENTED。
本輪只規劃 required Browser gates／control／viewport，不取得 Browser E2E PASS。

舊情境需要逐 reboot continuation 修補 → paired source review／cutover → metadata
對齊 → bounded lifecycle → preflight → bridge → 原交易驗收。新預期固定流程為 fresh
observation → required detached recovery → required sentinel reattach／validate → exact
Dashboard caller proof → identity evidence → immutable bridge → continue existing transaction。
adoption 審查一次；未量測部署速度或停機時間，不承諾倍速或零停機。

## 驗證與 checkpoint

測試：`ops/ro-stack/tests/test-krm-post-reboot-reconciliation.mjs` 的 G104 cases，
以及 bounded `ops/ro-stack/tests/test-krm-*.mjs` 既有 34 檔 KRM Node regression。
新增 cases 使用 t.after 清理 own fixture；外部報告保存 logs、hash、容量 guard 與
debug final 結果。fixture 根目錄清理遭 automatic approval policy 拒絕時保留精確路徑
與容量，不刪他方檔案、不以其他方式繞過拒絕。
Git checkpoint 只 stage 本工作線 exact files，未 push、未移動 canonical refs。
