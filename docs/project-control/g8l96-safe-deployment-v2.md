# G8L-96 Safe Deployment Tooling V2

日期：2026-10-01，Asia/Taipei。範圍：SOURCE / TOOLING ONLY。
基線：309638416e5ea4ac8b23435fab211efcd3145081。
分支：codex/g8l96-safe-deployment-v2。

本 checkpoint 抽象既有 KRM Web executor，新增 declarative release contract 與隔離回歸。
保留 F 的 release 工作樹與既有 Production 入口。沒有新部署平台、executor authority、
ledger、scheduler、Production lease、Native restart 或 Production mutation。
驗證結果見 [validation](g8l96-safe-deployment-v2-validation.md)。

## A. 固定 executor 與版本資料

固定程式仍為 krm-release-executor.mjs、krm-web-only-executor.mjs 與
deploy-dashboard-manifest.ps1。V2 沿用原有 claim、lock、owned、journal、apply、
rollback、terminal prefix reconciliation；G95 使用原 profile 與 schema。
新增 release-data 模組只處理 schema、hash、資料投影與唯讀判定，沒有另一個 apply loop。

| 類別 | 固定內容 | 每次 release 資料 |
| --- | --- | --- |
| Executor | krm-fixed-executor-v2、adapter allowlist、狀態與 fail-closed 邏輯 | 已准入工具 SHA256 |
| Manifest | krm-release-data-v2 的 validator | release_id、owner_task_id、sources、predecessor、inventory、changes |
| Acceptance | player-web-controls-v1，health／desktop／mobile 必填 | exact source、manifest hash、owner、transaction 與 evidence hashes |
| Authority | canonical KRM state、lease、journal、receipts | 已驗證 authority snapshot；與 release 資料分開輸入 |
| Native | 既有 canonical KRM Native executor | NATIVE_SUCCESSOR contract 綁定目前 composite product；本輪不新增 Native promotion 入口 |

fixedExecutorIdentity 以相對路徑與 raw SHA256 計算靜態 module graph、PowerShell
payload/helpers、manifest policy 與既有 package-lock 的 fingerprint，不放 timestamp、
本機工作樹路徑或 release 內容。descriptor、准入及恢復均核對此 fingerprint。
它是實際工具位元組身分；Git checkout 的 EOL materialization 也屬位元組差異。

G95 published ref 檢查保持原門檻。V2 runtime 只接受 OS temp root 的 programmatic
TestMode；正式 root 由 V2_SOURCE_ONLY_NO_PRODUCTION_ADOPTION 拒絕。
隔離實驗未啟用正式 adoption。Native successor 的新 descriptor 本輪做到 contract
與 protected Web predecessor 驗證；執行仍沿用既有 KRM admitted bundle／Native adapter，
未提供任意 Native descriptor 直接 promotion。

## B. Immutable manifest

機器契約及 validator：ops/ro-stack/krm-release-data.mjs。
sealReleaseData 產生 canonical JSON digest；任何欄位異動都須重新准入。
執行時外層 web-complete-v1 另綁 raw manifest SHA256；archiveExact 保存原始位元組，
writeNew 以 exclusive publish 防止覆寫。原始文件、封存文件、lease、plan 與 receipts
持續交叉核對。digest 自身不提供簽署人身分；來源授權由獨立 authority gate 提供。

必填資料：

- Web／Native／assets 各自 repository、ref、exact SHA。
- 完整 inventory：path、sha256、size、source_class。
- changes：ADD／REPLACE／DELETE、before_sha256、after_sha256。
- DELETE 留 tombstone；完整 postimage inventory 排除刪除路徑。
- 私材 package／manifest hashes 與 required_paths；沒有私材 bytes 或 secret 欄位。
- DB policy：RETAIN 或 EXPAND、schema 前後身分、old_code_compatible=true、
  automatic_destructive_rollback=false。
- acceptance profile ID 與固定 required gates。

未知欄位、path traversal、Windows case collision、device path、缺少 preimage、
錯 private identity、額外 Web-only 變更與完整 inventory 缺口均拒絕。
release 資料無 shell command、JavaScript hook、任意 adapter path 或 secret interpolation。

## C. 成功產品與交易狀態分開

krm-product-transaction-state-v2 是同一 canonical state／receipt／journal 的資料投影，
不另存第二份權威 ledger。

last_successful_product_version 包含 deploy_id、product fence、成功收據 hash、
完整 inventory hash、Native 與 asset SHA。
latest_deployment_transaction_state 包含 transaction_id、control fence、revision、
status 與 transaction terminal receipt hash。

失敗結案可增加 control fence，保留 current_deploy_id 與成功產品收據。
apply 停在 candidate active；health 或 Browser 失敗均不能寫成功產品版本。
只有 acceptance 經核對且 finalize 完成 terminal prefix，才更新成功產品身分。

## D. Composite predecessor

canonical KRM base receipt → 已驗證且有序的 Web overlays → 最後成功產品。
失敗 terminal receipt 放在 control transaction history，不加入成功 overlay。
下一 fence = latest verified transaction fence + 1，拒絕非 safe integer 或過期 fence。

新增 contract 對外分開傳 product 與 transaction，Native successor 必須綁定完整
protected Web product 的 deploy_id／receipt 與現行 control fence。
延遲的舊 release／rollback 不能覆蓋新版本。主動降版必須有新交易與新的准入。

既有 verifyWebOverlayChain、S16 failed-closure verifier、rollover admission 仍負責
canonical receipts 的實際查驗；新的 compositePredecessor 只處理已查驗資料。
V2 receipt 未自動加入 Production overlay allowlist，後續 adoption 須另行整合驗收。

## E. Lease、fence、journal 與 stale recovery

| 觀察結果 | 合法結果 |
| --- | --- |
| live 或 UNKNOWN executor | 拒絕 reclaim，不以 TTL 判定死亡 |
| owner／fence 不符 | 拒絕，不清除 foreign lock／lease |
| 已確認 dead，同一 transaction lock | 既有 lockExecutor 封存舊 lock，再取得唯一 executor lock |
| 有 lease，沒有 intent | 僅評估 canonical cancel-handoff；沒有新增無條件 unlock |
| 已有 intent，結果不明 | 保留 lease、journal、backup，RECOVERY_REQUIRED，禁止重送 |
| valid child receipt，parent journal 缺口 | 驗證收據與 actual state，補 journal，禁止重跑 payload |
| final receipt 已寫或 state 已更新 | 依既有 exact terminal prefix 完成剩餘 CAS／lease release |
| rollback 中斷、backup 缺失、journal 損毀、disk full | fail closed，保留可用證據與 owner，無成功產品收據 |

staleRecovery 是唯讀決策 contract。它不刪除任何 lease、journal、history 或 partial。
真正 cleanup 仍由既有 canonical lock／cancel-handoff／恢復流程執行。
Web adapter dispatch 前重驗 ownership；V2 的隔離 PowerShell adapter 於每檔寫入前
重驗相同 lease bytes。外部取消或網路 timeout 只觸發原 transaction 查詢與恢復判定。

ADD 回復只刪除仍符合 candidate hash 的路徑；REPLACE／DELETE 回復驗 backup、
owned before／after bytes 與 hash-bound metadata manifest。保存並恢復 SDDL ACL、
CreationTimeUtc、LastWriteTimeUtc、attributes。未管理路徑不進 mutation plan。
這不宣稱完整磁碟映像回復，未納入 NTFS ADS、EFS、任意外部寫入與真實斷電持久化證明。

## F. Deterministic read-only preflight

唯一 CLI 入口仍是 krm-release-executor.mjs：

    node ops/ro-stack/krm-release-executor.mjs --action v2-preflight
      --release <release.json> --release-sha256 <raw hash>
      --authority <authority.json> --authority-sha256 <raw hash>
      --snapshot <snapshot.json> --snapshot-sha256 <raw hash>
      --candidate-root <local candidate>

以上多行為參數說明，執行時合併成一行。每個輸入都需 caller 提供 raw SHA256。
命令只讀取指定 local candidate、hash-bound snapshots 與固定工具檔案，不查網路、
不取得 lease、不建立 journal、不接觸 Production runtime。相同輸入產生相同 JSON。
A02 比對前後 fixture tree 並連續執行 CLI，確認無寫入且 stdout 相同。

輸出 evidence_scope=OFFLINE_HASH_BOUND_SNAPSHOT、production_admission=false。
eligible=true 僅代表所提供快照滿足 contract，不能當成最新 Production admission。
正式 GitHub 可追溯性、clean/tracked source 與 receipt provenance 仍需 canonical
live admission 獨立查驗；本輪沒有製造來源驗證或 Browser 成功證據。

## G. 17 組研究案例

test-krm-release-data-v2.mjs 把 A01～A17 分成 17 個自動化案例。
原研究：C:/Users/Administrator/Documents/Codex-Research/2026-09-30-safe-deployment-research.md。

| ID | 自動化證據 |
| --- | --- |
| A01 | 同工具 fingerprint 的兩次不同 Web 發布、兩份成功 receipts、Native identity 與 bytes 不變 |
| A02 | wrong repo/ref/SHA、dirty/untracked/unpublished、digest、path 拒絕，CLI deterministic／零寫入 |
| A03 | stale fence/revision、closed task，包含 intent 後失去 authority |
| A04 | 同時競爭 canonical lock，只有一個 payload owner；foreign lease 拒絕 |
| A05 | 真實 canonical engine 接 PowerShell TestMode，ADD/REPLACE/DELETE 與 ACL/metadata 全回復 |
| A06 | rollback 前外來 drift 拒絕，不覆寫未知 bytes |
| A07 | 六 phase 的 recovery contract；claim/apply 多個 durable cut 的實際恢復 |
| A08 | intent 前後 readback 分類，ambiguous response 禁止第二次 dispatch |
| A09 | 每個 finalize durable prefix 中斷後 resume 與重複 finalize |
| A10 | missing backup、corrupt journal、injected ENOSPC，無 fake success、保留 lease |
| A11 | 私材缺檔、private SHA／hash 檢查，輸出不含素材內容 |
| A12 | synthetic health PASS＋Browser FAIL 不 promote，走 governed rollback |
| A13 | 已消耗失敗 fence 與成功產品版本分離；新交易從下一 fence 開始 |
| A14 | protected Web overlay／Native successor contract，舊發布及舊 rollback 拒絕 |
| A15 | dead/live/unknown stale contract、supervisor competitor、timeout no replay |
| A16 | DB compatibility／partial DDL contract 及 canonical SQL readback 拒絕 |
| A17 | evidence 分級自動檢查；source-only 擋正式 root |

A17 的自動化結果只證明 evidence 分級與禁止越權，沒有執行 host reboot／power loss。
A12 Browser、A16 MariaDB transport、Native process topology 使用明列的 synthetic adapter。
程序例外注入也不能當成 OS process kill 或 fsync 斷電持久化驗證。
真實 Browser、MariaDB restore、host reboot、power loss 全部 NOT_VERIFIED。

## H. 回歸與後續採用界線

Node KRM regression、canonical PowerShell phase／engine integration、
Native builder inspector unit tests 使用本機隔離 fixture。
既有 PowerShell executor test 的 SQL 次數固定為三個，與基線四個 SQL stages 不符；
本輪改為對 manifest 每個 SQL stage 驗證恰好一次，未移除 SQL coverage。
歷史 recovery-continuation suite 明確建立三個 SQL 的 predecessor fixture，再測第四個
SQL 的中斷與恢復，避免把現行四個 SQL 錯當歷史三個 SQL checkpoint。現行四個
SQL 的完整覆蓋保留於 canonical executor／authority 及 PowerShell integration tests。

沒有新增 dependency。測試從本機 npm cache 提取既有 lockfile 的 acorn 8.18.0，
使用離線模式、ignore-scripts，未安裝部署平台、未連網下載。套件及暫存測試證據不進 Git。

採用順序依使用者決定維持：F 限定修補 → 新 UI 驗收 → 商人分類與奧丁之眼驗收
→ 通用工具驗收 → 其他功能。本 checkpoint 供 source review，沒有接管 F。
正式採用前仍須核准 V2 adapter／receipt allowlist、現行 canonical source 與
兩次真實 Web 發布、Browser control-by-control、DB 相容及恢復演練。
