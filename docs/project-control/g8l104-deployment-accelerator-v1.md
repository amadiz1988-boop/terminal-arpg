# G8L-104 Post-G95 deployment accelerator

查閱日期：2026-10-02，Asia/Taipei。
PC_RESUME_AUTH：ef4710a1-53e9-472f-adac-9c6539fb64a4。
G95_FINAL_ACK：167e07da-7064-4110-8b68-adc045a13a9e。
tooling 基線：6f3253c0d8071b3468f9fbe21d9c1ca7ad38f933。
authority 基線：c9d6a415538f00520aa18477202f310ce3f3a821。
候選分支：codex/g8l104-post-g95-integration-v1。

沿用 canonical KRM executor、admission、seal、lease、fence、journal、apply、
acceptance 與 terminal recovery。44e244b 是已接受的來源輸入，整合前以
8f458a49、44e244b、6f3253c0 做逐 capability 三方比較，沒有整支覆蓋或盲目 cherry-pick。
矩陣、測試、materialization、exact SHA、量測及認證結果保存在外部
C:/Users/Administrator/Documents/Codex-Research/g8l104-post-g95-integration-v1/。

G95 已結案。來源、Browser fixture、唯讀 live certification、paired candidate 與
canonical adoption 分別報告。source PASS 不構成新產品發布或 PC 接受。
監督介面的 source patch 尚未部署到正式 Dashboard。

## 固定工具與資料界線

krm-release-executor.mjs 是唯一部署入口。release data 保留 immutable manifest、
owner、transaction、source pins、composite predecessor 與驗收契約。
krm-accelerator-evidence.mjs 提供純驗證及共用 evidence helpers，不取得部署權威。
原 executor 的 stale-lock commit 與 immutable terminal resume 呼叫共用驗證。
歷史 G95 raw admission、sealed plan、receipt 與 producer identity 保留。
新增 phase evidence 只是 evidence chain，正式狀態仍由原 KRM journal 決定。

krm-failure-signatures-v2 有 16 個 immutable 規則，各保存 error code、斷點、cause、
paths、remediation、evidence、tests、safe continuation 與 hard stop。
未知規則 BLOCK 並要求 bounded diagnosis。safe_auto_continue 只指原 owner 在原授權內
窄修、affected test 及續作，沒有自動 mutation、改權威或降 gate。
runtime 不得寫 catalog；新規則走 source commit、tests、review、versioned adoption。

## Deterministic read-only plan

v2-deploy-plan 的 release、authority、snapshot、planning 四份輸入均要求 raw SHA256。
plan 不 fetch、不 claim lease、不開交易、不寫 Production。
產品模式驗 source／manifest、current finalized product、canonical authority、
materialization、protected live paths、semantic delta、predecessor／overlay、next fence、
逐檔 rollback preimage／absence、secret key presence、OAuth／schema、runtime／ownership、
Browser controls／desktop mobile、dependency-bound evidence 與 resume capability。
DB 不可逆變更保留 blocking contract，不假設 SQL 能回復。

舊 base 與 current finalized Web SHA 不同，即使沒有路徑重疊也拒絕整支覆蓋。
輸出 PASS／BLOCK、FIRST_BROKEN_TRANSITION、REMEDIATION_ID、REUSE_TESTS、
RERUN_TESTS、INVALIDATED_RECEIPTS、ROLLBACK_COVERAGE、base／delta／protected paths、
overlay 與 next fence。resolved:true 不足以消除已觀察 failure。

TOOLING_CERTIFICATION 使用 krm-tooling-certification-scope-v1，驗原 G95 finalized
receipt、fresh collector raw evidence、完整 payload／刪除項目及 state anchors。
候選工具與歷史產品 executor 分開記錄，不製造 release／admission。
next_fence 是唯讀衍生值，沒有寫入或取得 fence。

## Materialization 與增量證據

SOURCE_IDENTITY = Git commit、tree、blobs。
EXECUTION_IDENTITY = canonical checkout-filtered bytes 與 materialized fingerprint。
逐 executor 檔記錄 attributes、core.autocrlf／eol config origin、blob／filtered／worktree
hashes 與 EOL。filtered 必須等於 worktree 及 fingerprint inputs。
缺檔、非 EOL transform、未接受 filter／encoding／ident 或 dirty source FAIL CLOSED。
raw blob 與 CRLF worktree 不同可通過 exact EOL-only 證明。

krm-validation-evidence-v2 綁 actual PASS receipt bytes、test id、宣告且完整的 dependency
closure、fixture version、適用 executor／authority semantic／environment／materialization
identity。source SHA 保存 provenance；跨 SHA 重用依 dependencies 決定。
未知 graph、缺 identity、receipt 漂移或 dependency 改變均 RERUN。
CSS-only 保留無關 Native proof，Native-only 使宣告 Native dependency 的 proof 失效；
authority metadata 只使宣告該 dependency 的 proof 失效。
checkout policy 改變且改動 materialized bytes 使證據失效；只有 policy metadata 改變、
bytes 相同時保留 execution identity。

## Resume、reboot 與恢復

phase projection 驗原 admission／manifest／journal／child receipt／final receipt，
只重用 hash-bound prefix；依賴失效從第一個斷點續作。
phase evidence 使用 wx／fsync、previous SHA，不能改寫既有 journal。

HOST_REBOOT_IDENTITY_RECONCILIATION_V1 驗 unchanged transaction／owner／lease／fence／
pending／journal／Web／Native／config／SQL／assets／manifest 與 single runtime。
PID／start drift 與 product drift 分開。原固定流程只做所需 identity／ownership／sentinel
reconciliation，不 reapply payload、不開 release／lease。
本候選沒有執行 Production lifecycle。
86400 秒只限制 process started_at 距 boot，沒有操作授權到期的含义。
Dashboard／MariaDB 重開後 hash 只作 supplemental observation，缺少重開前 identity
時明列 NO_PRE_REBOOT_EQUALITY_PROOF。ProcDump 驗目前 map identity，旧 PID 不作永久權威。

stale executor 分 LIVE、UNKNOWN、DEAD_PRE_MUTATION、DEAD_PRE_TERMINAL、
DEAD_WITH_TERMINAL_PREFIX。UNKNOWN 不接受為 DEAD。
原 canonical caller 驗 exact lock bytes／hash、positive tuple、PID dead、no competitor、
anchors、prefix、single use；先保存 archive 與 durable recovery receipt，
逐 boundary 再驗後才移除 lock。generic eligibility 不授權移除 lock。
terminal intent immutable；historical producer／authority／fingerprint 與 current
resumer／authority分開驗，精確 plan hash／tuple／prefix／CAS／stale lock 必須相符。
不重算替代 plan、不改寫 frozen intent。G95 identity／caller-job／history contract 保留。

## Windows runner

採 Windows 內建 Task Scheduler COM one-shot，current interactive user token。
不使用 SYSTEM、保存密碼、S4U、安裝服務或第三方 stack。
SCM 需要 service program 與安裝；S4U 對 network／encrypted files 有限制。
既有 detached primitive 與 G8L-69 caller-end survival 保留。

啟動與 worker 驗 exact SHA／clean tree／materialization、published source、canonical
authority、node／script hashes、SID、bounded task、run-id 與 single-use execution claim。
Product operation 還需原 canonical admission。adoption 前候選只接受 harmless
SOURCE_CERTIFICATION_ONLY。Task Hidden／IgnoreNew，PowerShell hidden，輸出寫 artifacts。
沿用既有 Acorn，descriptor 綁 entry／package.json hashes 與套件位置；wrapper
先驗 bytes 再提供 NODE_PATH，worker 再驗 resolution，無須安裝。預設證據目錄為
`C:/Users/Administrator/.local/ghost-island-deployment-runs`。Admin 監督只讀該目錄
最多 256 份 execution claim，逐一驗 run-id／path／descriptor hash；異常拒絕。
claim 保存 PID／start／path／hash、heartbeat 保存 stage；reconnect 讀 durable evidence。
final result 綁 stdout／stderr hashes／exit code，EXITED 不代表 product success。
timeout 只終止 own child並記 INTERRUPTED；wrapper finally 清除 own task registration。
OS 強制終止 wrapper 或 cleanup failure 時保留 evidence，已完成 run 可 exact
remove-completed。不清其他 task、不刪 journal／lease／fence，舊 claim 不自動重派送。

Task Scheduler 分離 caller／terminal 與 worker lifetime；本契約沒有承諾 Windows
logout、OS crash 或 power loss 後仍完成。Scheduler 權限／token 缺失則阻擋。
實際 harmless certification／session-loss proof 以外部交件結果為準，fixture 不代替實證。

一手來源，查閱 2026-10-02：

- https://learn.microsoft.com/en-us/windows/win32/taskschd/security-contexts-for-running-tasks
- https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-hidden
- https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-multipleinstances
- https://learn.microsoft.com/en-us/windows/win32/taskschd/taskfolder-registertaskdefinition
- https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags
- https://learn.microsoft.com/en-us/windows/win32/services/service-programs

## Browser、監督介面與 collector

Browser Doctor 保留 full Runtime.exceptionDetails、description／line／column／stack、
null-safe selector、rect、hit stack、computed styles、visual viewport、fixed／sticky
overlay 與 safe scroll。7 類 failure 由真實 Chromium fixture 重播。
Admin server-ops 的發布監督顯示 last successful product、current transaction、phase、
owner／fence、freshness、error、receipt、recovery 與 runner 狀態。
GET 沿用既有 Admin identity／origin，Player／Support 與 POST 拒絕。
UI 不裁定交易成功、不提供 mutation；關閉頁面不擁有 executor lifetime。
桌機／手機 Browser fixture 不等於 Production Browser acceptance。

collector 只允許 exact canonical Production 或隔離 fixture root，拒絕 reparse path／
live reader injection，驗 before／after anchors 與完整 payload。
收集 boot、journal／lease／fence／pending／state、counts、PID／start／path／hash、
ports、OpenKore、current ProcDump、Dashboard caller ownership、DB、manifest、locks、
terminal prefix及 runner。single-runtime／job／identity 未證明 BLOCK，source PASS 不降 gate。
runtime observation 唯讀。

## 量測、驗收及交件

profile 實際量測 file hashing、history、ownership、Git／materialization、acceptance
hashing、manifest、runtime、authority reload。immutable reuse 每個 boundary仍驗 bytes，
只重用解析結果且 clone 返回值；equivalence fixture 驗依賴改變仍拒絕。
fixture／live timings 分開，Production speedup與停機未量測，不保證倍速或零停機。

適用 KRM Node／PowerShell、Browser、runner command／crash、terminal、reboot、
failure replay、materialization及 cache invalidation 回歸保留。
實際私有 MP4 fixture source 缺失時獨立列 SKIP；pinned manifest／path／hash 拒絕測試
仍须 PASS，不宣稱完整素材 bytes PASS。新增 fixture finally 清 own temp，
不複製完整 runtime。

交件需 normal push、fresh fetch、local／remote／ls-remote exact、clean tree、fingerprint、
paired authority 與 debug final PASS。canonical refs 在 PC exact pair ACK 前保留原值。
本工作不發布產品、不修改 G95、不取 Product lease、不 apply／restart／recover／
reconcile／finalize／rollback。來源交件後等待 PC certification 與 adoption 接受。

## 已知失敗提前攔截 2026-10-05

這一段只記錄 G104 自己的 source branch。G108 v7 不需要等待，也尚未採用這裡的修改。

POLICY_ACTIVE：docs/project-control/deployment-scope-stop-rules.md，checkpoint 0dad92a4b6222bea75f22cce5cb0ead2eac8a008。該 commit 目前不是本分支祖先。
SOURCE_VERIFIED：本分支已改既有 precheck 與 binding validator。尚未移動 canonical refs。
AFFECTED_TEST_PASS：cheap readiness 5 項，0 失敗。
LIVE_VERIFIED：NO。

缺檔。稀疏副本在耗時 admission 之後才發現 docs/project-control/production-capabilities.json 不存在。控制放在 precheckKrmRelease 進入 admission 之前，檢查該檔與既有 21 個直接 helper 的 exact path。缺少時錯誤帶 path、expected=present、actual=absent，web adapter 呼叫數為 0，不建立 lease。證據是 ops/ro-stack/tests/test-krm-cheap-readiness.mjs。正式 tooling root 的 live admission 尚未執行。

SHA 文字與數量。contract 與 release 的 private manifest 與 package SHA 以前用大小寫折疊比較，後段 assertBundleRelease 與 inventory 使用逐字比較。控制改在既有 bindKrmSealInputs：兩組 private SHA 與 inventory SHA 必須逐字相同，inventory 數量不同時回報 field、expected、actual。不改舊 receipt，也不把新輸入的雜湊改成另一種大小寫。證據是 ops/ro-stack/tests/test-krm-seal-binding.mjs 的三則 cheap readiness。兩組不同且合法的 release 由同一個 precheckKrmRelease 各接續一次，production_touched=false。

沿用 G108 既有修正、本批不重做：歷史 alias、product、test、metadata root、退休素材、D9、EOL。對應中央紀錄的 8C2B、1295、35DE 與 V6、V6B receipt。這些項目在 U 沒有第二套 release 入口。

Session runner checkpoint 分開：689fd53ef0377309fe5f82776c362dcfe6fc801f。它只讓四個 PowerShell 子程序去掉繼承的 PSModulePath，不屬於這份提前攔截。
