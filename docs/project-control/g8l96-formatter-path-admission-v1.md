# G8L-96 Formatter exact path admission evolution

日期：2026-10-01，Asia/Taipei。SOURCE / TOOLING ONLY。

BASE_TOOLING_SHA = 313c6fecfb1a3b748727f0715db95e92118cc5bd
BASE_AUTHORITY_SHA = ed1e5ba2adb02a9793868f4992557d019fbd8553
SOURCE_REPORT = 33d0371025bff652b0715b595fe40a523ca3e79c
FORMATTER_SOURCE_SHA = 3b51746a1201ceb56673d7e452c56527fc7815a1

## Research delta and reuse

直接核對上述 Git objects 與現有 validator、Web executor、PowerShell manifest
gate、complete manifest、runtime closure、V2 authority、historical readers、
web-manifest-safety-policy.json。本輪無外部 dependency 或架構重建。

| 現有能力 | 本次處理 |
| --- | --- |
| WEB_ONLY validator | 將原 dashboard 子目錄分類移至固定 policy helper，增加單一 exact support path |
| Complete inventory、preimage、postimage、size、source class、tombstone | 沿用 validateHeader / mutationRows / assertReleaseScope / validateFiles |
| PowerShell Deploy / Rollback | 同一 schema gate 間接呼叫共用 policy；completePaths 仍是完整 inventory，不是任意 write allowlist |
| Runtime closure | 原 AST import graph 已追蹤 dashboard.mjs → dashboard-db.mjs，無 bypass、無新 closure engine |
| Materialization | 沿用 Git exact blob filters 與 candidate SHA/size 檢查 |
| Acceptance | 原 health / desktop / mobile 加上既有 evidence array 中的 hash-bound formatter contract |
| Lease、fence、journal、failure closure、historical receipts | 沿用 313c 原有實作，不新增 authority |
| Resource safety policy | 原 JSON 不修改，仍屬 fixed executor identity |

Authority metadata branch 與 tooling branch 的 source tree 不等價。
本次 source 必須以 313c 為 parent；ed1 僅為 authority metadata 的事實來源。
原 G95 failed-closure、health transport、21 pinned MP4 與 Glass UI 契約保留。

歷史相容性增量直接共用已發布
`e359f6cc0ad32abdd6658ca5d67b154f96e87e15` 的 postapply reader/module、
failed-closure dispatch、fixture 與原有完整 tests。
該 schema 為 krm-g95-postapply-closure-v1，313c 尚未包含 fence15 reader。
Web executor 只合入三處 testMode historyOptions 傳遞，保留正式 pins；
沒有新增 closure CLI command。原 published bounded recovery module
原樣保留，其 mutation export 本輪僅由隔離 tests 呼叫。
正式13/14/15收據經遞迴 hash-bound reader 唯讀驗證，
consumed_fence_count=3；composite 推導 next_fence=16，state hash 未變。
此為歷史查核，沒有 release admission 或 fence 寫入。

## Single fixed policy

唯一分類來源為
[web-runtime-source-policy.mjs](../../ops/ro-stack/web-runtime-source-policy.mjs)。

WEB_RUNTIME_POLICY_VERSION = web-runtime-source-policy-v1
EXECUTOR_SCHEMA = krm-fixed-executor-v2
RELEASE_SCHEMA = krm-release-data-v2

新增 DASHBOARD_WEB_RUNTIME_SUPPORT，首版 exact path 只有
`ops/ro-stack/dashboard-db.mjs`，source_class 固定 GIT_SOURCE。
既有 DASHBOARD_WEB_SOURCE 保留 dashboard 子目錄 js/mjs/json/css/html。
validator 先驗 safePath、大小寫碰撞與重複 inventory，再分類。
任意 sibling、private asset substitution、Native binary、deployment helper、
secrets、traversal、absolute path 均拒絕。既有完整 inventory 中未變更的其他
合法 source 不因此被刪除；write scope 仍須精確符合 predecessor 與 changes。
刪除前的 baseline source class 也必須是 GIT_SOURCE。

Policy 是靜態 source module，透過 release-data 的 import graph 進入
fixedExecutorIdentity。Production 無可寫 policy 入口。任何 policy、validator、
manifest helper 或 closure 修改均需新 exact tooling SHA / fingerprint。
本次沒有 release manifest shape 變更，沿用 v2，不建立 v3。

WEB_ONLY 保持 native_changed、native_restart、sql_changed、config_changed、
assets_changed 全為 false；Native / Asset SHA 沿 predecessor；
database.policy=RETAIN 且 schema_before=schema_after。

## Formatter acceptance contract

Profile 仍為 player-web-controls-v1，required_gates 精確為
health / desktop / mobile。原 source/browser test gate 與 live gate 全部保留。

有 support path change 時，兩階段的 evidence array 必須各有且只有一筆
`kind=dashboard-formatter-contract-v1`，含 path / sha256 指向不可變 JSON。
該 JSON 綁定 schema_version、phase（source 或 live）、release_id、
owner_task_id、web_sha、manifest_digest、path、formatter_sha256。
cases 必含 accepted_1、rejected、normal_result、header_first_result、
empty_result、malformed_result、unexpected_shape，各項 pass=true 且
actual=expected 且等於 policy 固定期望值；source_log 另以 path / sha256 綁定。

live 再要求實際 deployed formatter hash 一致，以及 hash-bound api_readback：
schema_version=dashboard-formatter-readback-v1、release / owner / manifest /
formatter 身分相同；execution=READ_ONLY、registration_retried=false、
autofarm_identity_created=false、合法 observed_at，accepted/rejected 兩筆
觀察包含 request_id、readback、observed=true 與正確 accepted boolean。
所有證據檔 hash 都重新檢查，缺失、竄改或不符即拒絕 finalize。
工具不替 owner 執行 API、不提供註冊重送、不建立 AutoFarm identity。

隔離測試中的 API/Browser record 是明示 synthetic adapter evidence，
只驗證 gate 行為；不計入正式 Browser 或 API 驗收。
發布 owner 需用已認證且唯讀的合法 endpoint/readback 取得真實證據。
endpoint 與帳號由該 release owner 按現有權限決定，缺少合法 transport 時停止。

## Dashboard lifecycle and rollback

dashboard-db.mjs 由 Node static import 載入，替換磁碟檔案後使用既有
dashboard-service stop/start 契約重新載入。隔離 PowerShell receipt
驗證 Dashboard before/after PID，並核對 login/char/map PID 不變。
不操作 MariaDB lifecycle。

ADD / REPLACE / DELETE 共用 canonical manifest engine。刪除仍須通過
runtime closure；被 retained Dashboard import 的檔案不可刪除。
rollback 依 sealed manifest、backup bytes 與 hash-bound metadata
還原 bytes、ACL、attributes、creation/modified times。metadata 或 hash
drift、reparse、root escape 仍 fail closed，保留 recovery evidence。

## Migration / cutover plan

1. 發布 source tooling commit 與後續 authority metadata candidate commit，
   保留不同 SHA，避免 commit 自引用。候選包含新 tooling SHA/fingerprint，
   保留 VERSIONED / CONTROLLED、SELF_MODIFYING_EXECUTOR=FORBIDDEN、
   historical verifier 與完整 evolution requirements。
2. PC 核對新 SHA、完整 regression、此 migration plan，並確認無 active
   transaction 依賴舊工具。完成 exact SHA ACK 前，canonical refs 不移動。
3. Authority candidate 的 release_admissions 清空。ed1 的 G95 admission
   僅作 immutable historical reference，不授權 formatter。
4. 核准 cutover 後，由既有唯一 owner 使用新 release_id、manifest digest、
   owner binding 與新的 published authority admission。重新讀取完整
   canonical terminal history；fence15 consumed 的隔離驗證應推導16，
   真正值仍由當時 history 自動推導，禁止人工寫 fence16。
5. Owner 依 admission → seal → apply → health → acceptance → finalize
   執行合法 release，取得 deployed identity、Browser 與 bounded API
   readback，再保存 terminal / lease released / pending null 證據。
6. Pre-cutover 可直接棄置候選。Cutover 後只在沒有依賴新工具的 active
   transaction，且 PC 核准下回復舊 exact authority/tool refs；active
   transaction 使用原 pinned executor 完成既有 recovery，禁止偷換版本。

舊 V2、fence13/14/15、FAILED_CLOSED 收據不重寫。history reader 沿用，
新 formatter evidence gate 只作用於新 release 具有 support change 時。
本輪不對正式歷史做重放、不新增 release、不取得 Production lease。

## Test boundary

測試起點：既有 KRM temp fixtures、immutable G93 formatter Git blob、
既有 private candidate 21 pinned MP4。無 Test Acceleration，
無角色建立、無 DB fixture mutation、無 Production Browser。
完整 Node / PowerShell / Python 回歸依本次明確要求執行。
原始 logs 與 hash index：
`C:/Users/Administrator/Documents/Codex-Research/g8l96-formatter-path-20261001/`。

Debug registry 在此 tooling lineage 原先不存在，新增同一 canonical
`docs/debugging/debug-tool-registry.json` 的 bounded entry。
若未來整合其他 source branch 的 registry，按 id 合併，保留其他 owner
entries；不得以本分支檔案覆蓋既有登記表。
沿用 G93 checkpoint 33d03710 的 canonical
`scripts/check-debug-tool-evidence.mjs` 原檔，供候選 checkout 直接驗證，
沒有另寫 checker。驗證前先將本輪精確檔案納入 Git index。

驗證結果與 final debug checksum 見同目錄
`g8l96-formatter-path-admission-validation.md`。
