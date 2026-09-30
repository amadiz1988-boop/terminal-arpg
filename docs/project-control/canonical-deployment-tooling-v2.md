# Canonical Deployment Tooling V2

WORKLINE = G8L-96 / SAFE_DEPLOYMENT_TOOLING_V2

日期：2026-10-01，Asia/Taipei。此契約承接使用者的 CANONICAL_CUTOVER 決定。
8cffdde31537c7c20817527e4edc7be1f582340e 是保留的 SOURCE ONLY checkpoint；
整合基線為 4827769a1244580439ee8cba22adf0c3efe3766c。原文件與原收據保留為歷史證據。
本契約的發布不等於 Production certification 完成。

## 唯一入口與權威

正式 Web、Native、Assets、SQL、Config release 統一從
`ops/ro-stack/krm-release-executor.mjs` 的 `v2-*` 入口讀取 hash-bound release data。
未准入、未知能力或不相容 schema 一律 NOT_DEPLOYABLE。
Web 路徑呼叫既有 KRM Web executor；其他 component 呼叫既有 KRM bundle、rollover、
stage 與 finalization。沒有第二套 apply loop、lease、fence、journal 或 product authority。

```text
EXECUTOR_SCHEMA = krm-fixed-executor-v2
RELEASE_MANIFEST_SCHEMA = krm-release-data-v2
CANONICAL_TOOLING_REF = refs/heads/codex/canonical-deployment-tooling-v2
CANONICAL_AUTHORITY_REF = refs/heads/codex/canonical-deployment-authority-v2
CANONICAL_REPOSITORY = https://github.com/amadiz1988-boop/terminal-arpg.git
EVOLUTION_MODEL = VERSIONED / CONTROLLED
SELF_MODIFYING_EXECUTOR = FORBIDDEN
```

Ref 只負責定位。正式執行同時核對遠端 exact SHA、clean checkout HEAD、固定工具
raw-byte fingerprint、已公布 authority commit、release digest 與 owner。
單獨一個 branch 名、caller 提供的 PASS 或離線快照皆不構成正式准入。

`canonical-deployment-authority-v2` ref 的
`docs/project-control/canonical-deployment-tooling-v2-authority.json`
保存 canonical tooling **exact SHA**、schema 及逐 release 的核准 digest、owner、product version。
該 metadata commit 與工具 commit 分開，避免 commit 自身 SHA 循環參照；它只記錄既有
部署權威的准入資料，不接管 runtime、Project Control Baton 或 deployment lease。
工具不自動 fetch、不自行核准 release，也不更新自己的程式或 ref。
權威 commit 未在本機、ref 不明或 release admission 缺失時拒絕。

## 固定工具與每次發布資料

| 固定工具／policy | 每次 release 資料 |
| --- | --- |
| Validator、component adapter allowlist、fail-closed state machine | release_id、owner_task_id、product_version |
| Versioned executor schema、exact tool SHA、raw-byte fingerprint | executor_exact_sha 與 fingerprint 引用 |
| Manifest schema、canonical serialization、SHA256 檢查 | 完整 inventory、ADD／REPLACE／DELETE、preimage／postimage |
| GitHub source authority 與 protected predecessor 規則 | Web／Native／Asset repository、ref、exact SHA |
| Canonical KRM bundle／SQL retention／config contract | SQL identity、config identity、sealed bundle raw hash |
| Immutable private asset admission policy | package／manifest identity、required paths |
| Health 與 acceptance validator | profile、required gates、hash-bound evidence |
| Lease／journal／fence／rollback protocol | predecessor、overlay chain、mutation_scope、rollback metadata |

Release data 不包含任意 shell、JavaScript callback、adapter path 或 secret。
hash-bound 外層 Web manifest 與 Native bundle 繼續保存完整 payload 與 rollback evidence。
Native／Assets／SQL／Config 同時受既有 KRM admitted capability 限制；V2 schema
不授權任意新 migration 或任意二進位替換。不支援的需求依版本演進流程處理。

## 不變的安全條件

G95 的 21 個 MP4 僅接受原 canonical path、SHA256、size、PRIVATE_ASSET_RELEASE class、
exact preimage、immutable release/package/manifest 身分。它們是 inherited baseline，
assets_changed=false；generic MP4、新增、刪除、改內容、改名均拒絕。
G95 UI SHA 的 mutation scope 仍限原核准的 2 個 REPLACE 與 6 個 ADD。
V2 Web-only release 同樣繼承此素材規則；正式變更素材須走既有 Assets admission。

過程固定為 admission → seal → apply → health → acceptance → finalize。
seal 保存 immutable inputs；Web seal 建立 owned transaction，未寫 payload。
Native seal 指已驗證的既有 sealed bundle，lease 在既有 apply／rollover 取得。
每個 component 的執行仍受已准入資料與 owned KRM gate 限制。

Web-only 不呼叫 Native lifecycle。每一階段核對原 login／char／map 身分；
Dashboard 仍由唯一 dashboard-service 管理。成功需要 health 與 desktop/mobile
Browser evidence，HTTP 200 或 synthetic PASS 不替代真正 Browser acceptance。

## 產品版本、交易與 composite predecessor

`last_successful_product_version` 保存最後成功 product 與成功收據 hash。
`latest_deployment_transaction_state` 保存交易身分、fence、journal pointer；進行中
phase/revision 以同一 immutable-linked journal 為準，terminal 時記錄 FINALIZED。
這兩個欄位位於既有 deployment state，不新增 ledger。

FAILED、ABORTED、ROLLBACK_RESTORED 不更新成功產品版本。apply 完成仍只是 candidate
active；acceptance 通過後才可 finalize。Terminal intent 綁定完整 next state，依既有
ordered CAS prefix 恢復；finalize retry 不重新執行 payload。

Composite predecessor 是 FINALIZED KRM base 加有序且逐份驗證的 accepted Web overlays。
V2 final receipt 加入既有 overlay verifier；刪除保留 tombstone，完整 inventory 排除
已刪路徑，後續 Native successor 必須保護最新 Web。失敗 consumed fence 由 canonical
failure evidence 驗證，保留其 journal、lease history 與 receipts，不加入成功 overlay。
無可驗證的歷史則拒絕，禁止補造歷史 KRM transaction。

下一 fence 由 verified durable generation 加一；release 只能宣告 expected predecessor，
無 next-fence override。舊 transaction、stale rollback、競爭 lease、相同 product 的重複
promotion 均不能越過 ownership／preimage gate。

## Recovery 與相容 DB 策略

| 觀察到的狀態 | 合法處理 |
| --- | --- |
| Admission 後 baseline 改變 | 拒絕舊 admission，重新唯讀檢查與核准資料 |
| Executor live 或狀態 UNKNOWN | 保留 lock／lease，拒絕競爭者 |
| 同交易 executor 已證實 dead | 沿既有 lock archive/reclaim；保留歷史 |
| Abandoned handoff、尚無 stage mutation | 經原 canonical cancel-handoff 檢查，保留取消收據 |
| Intent 有、child receipt 無、readback 不能確定 | STOP_RECOVER，禁止 blind resend |
| Valid child receipt 已完成、parent journal 未記錄 | 核對 bytes／ownership 後補 journal，payload 不重跑 |
| Apply／health／Browser 失敗 | 保留失敗證據；符合 owned preimages 時回復，產品版本不前進 |
| Finalize 中斷 | 原 transaction 的 exact terminal prefix reconciliation |
| 證據損毁、backup 缺失、foreign drift、磁碟錯誤 | fail closed，保留可用 evidence 與 owner |

Web rollback 恢復 REPLACE／DELETE 的 bytes、ACL、時間及 attributes；ADD 僅移除仍符合
candidate hash 的 owned 路徑。回復完成可停在 ROLLBACK_RESTORED／ACTIVE lease，等待
既有 canonical terminal reconciliation；禁止把該狀態標成 PROMOTED 或手工 release lease。
SQL 保留已接受 additive changes；自動 destructive rollback 禁止。
不相容或不可逆 DB 操作需獨立決策、migration/rollback 計畫及驗收，資料欄位不能繞過。
真實斷電、NTFS ADS/EFS 全磁碟復原與任意外部寫入不在本次測試證明範圍。

## 唯讀檢查與舊入口

`v2-preflight` 對 hash-bound input snapshots 與 candidate 執行 deterministic 零寫入檢查，
輸出明記 OFFLINE_HASH_BOUND_SNAPSHOT、production_adoption=false。
正式 `v2-precheck`／`v2-admit` 另核對即時 canonical Git、baseline、health、complete manifest；
admit 收據只能寫在 Production 外，precheck 不建立 lease、pending 或 journal。
不同即時 runtime/time inputs 不宣稱輸出完全相同。

Production 舊 KRM CLI、g95-* CLI、standalone deployment-state mutation、standalone Native
promotion、舊 post-debt close path、Native contract artifact／supply／teleport amendment、
runtime-config reconciliation 與直接 Dashboard deploy 一律拒絕。
必要底層 payload/native gate 僅接受 canonical owned journal、executor lock、lease、
manifest、exact tool identity。TestMode 只接受隔離 temp root。
本契約約束 canonical 工具入口；不宣稱能阻止 OS 管理員自行修改磁碟或執行歷史 checkout。
舊 checkout 不具新 canonical exact SHA 與 release admission，不可作正式 release authority。

## Versioned / Controlled 演進

1. 新需求先檢查既有 schema、validator 與 policy。
2. 能安全表達時只更新 release data／policy；不為每個版本新增 executor 分支。
3. 無法安全表達時才做 bounded schema／executor 升版。
4. 升版必須記錄版本、exact SHA、相容性／migration 計畫、隔離測試、完整 regression、
   Project Control 驗收及 canonical cutover receipt，才成為新的正式 authority。
5. 切換正式 tool ref 前須確認沒有仍依賴舊 V2 exact SHA 的 active transaction；有 active
   transaction 時維持原版本直至 canonical terminal reconciliation。工具不自動切 ref。
6. 舊 release、舊 journal、舊 receipts 仍須可驗證。新 reader 保留歷史 schema verifier，
   不把 legacy historical evidence 重新准入為可執行 payload。
7. 新能力仍經同一 admission → seal → apply → health → acceptance → finalize → recovery；
   禁止第二 deployment authority、runtime self-update、self-modifying executor。

正式收據的 receipt_identity 永久保存 EXECUTOR_SCHEMA、EXECUTOR_SHA、MANIFEST_SCHEMA、
MANIFEST_DIGEST、RELEASE_MANIFEST_SCHEMA、RELEASE_MANIFEST_DIGEST，並保留頂層
executor_schema／executor_sha／release_manifest_schema／release_manifest_digest 機器欄位。
分層儲存避免 Windows PowerShell JSON reader 拒絕只差大小寫的同層欄位。
舊外層 manifest_digest 的意義維持原契約，不能被 release-data digest 覆蓋。

```text
NEW REQUIREMENT
→ schema / validator / policy adequate?
→ YES: data / policy update
→ NO: bounded versioned extension + compatibility plan
→ isolated tests → full regression → PC acceptance
→ canonical exact-SHA cutover receipt
```

## Certification 與完成條件

完整 source regression 通過、tooling SHA 公布並寫入 authority 後，才可使用一筆已授權、
尚未 apply 的真實 release 取得 lease。G95 若已由合法 owner 完成，須選下一筆合格 release，
禁止重複部署 G95 或製造無產品變更的假 certification。
既有 owner／Baton 與競爭 lease 保護持續有效，不因 G8L96 tooling 任務轉移。

Certification 必須提供真實 apply、health、Browser acceptance、finalize、lease RELEASED、
pending null、drift CLOSED 與完整 immutable receipts。Web-only 額外驗證 Native 未重啟。
沒有這份證據時 CANONICAL_ADOPTION_DONE=NO，Production certification=NOT_RUN。
Source PASS、SOURCE_READY 與整體 DONE 分開報告。

Source 驗證與限制見 [cutover validation](g8l96-canonical-cutover-validation.md)。
