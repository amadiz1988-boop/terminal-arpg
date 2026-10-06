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

本節只記錄 G104 source branch 的既有結果。後續暫時不用這支工具部署，也不把本分支自動 promotion 或 adopt。G108 由原 owner 續作，不等這份文件。

既有程式、checkpoints、failed logs、測試成果保留為 reference。本輪不刪、不重跑、不改 runtime。

POLICY_POINTER = docs/project-control/deployment-scope-stop-rules.md @ 0dad92a4b6222bea75f22cce5cb0ead2eac8a008
該 commit 不是本分支祖先，政策檔不在 HEAD。
既有 cheap readiness 紀錄仍是 d4a4291c 的 5 項通過、0 失敗。本輪未重跑。
LIVE_VERIFIED = NO
CANONICAL_REFS_MOVED = NO

0dad92a4 已有的條款只留 pointer。給 PC 整合 canonical 的只有表內標明的兩列。

| 原因 | 早期預防 | owner | evidence | 實作狀態 |
| --- | --- | --- | --- | --- |
| 稀疏副本缺追蹤檔 | 沿用 0dad92a4「稀疏工具副本缺少已追蹤依賴」。admission 前查 exact path。 | G104 precheck | d4a4291c。ops/ro-stack/krm-release-precheck.mjs。ops/ro-stack/tests/test-krm-cheap-readiness.mjs 缺檔案例，含 docs/project-control/production-capabilities.json 與 ops/ro-stack/dashboard-caller-job.ps1。錯誤含 path、expected=present、actual=absent。web 呼叫數 0。該案例有 finally。 | SOURCE_COMPONENT。正式 tooling root 的 live admission 未做。可重用既有 precheck。禁止為同一缺檔再掃全樹。 |
| private SHA 大小寫與 inventory 數量 | 沿用 0dad92a4「相同 SHA 的大小寫造成跨檔 binding 失敗」。bindKrmSealInputs 在 scan 或 copy 前逐字比對。 | G104 binding | d4a4291c。ops/ro-stack/krm-release-identity.mjs。ops/ro-stack/tests/test-krm-seal-binding.mjs 三則 cheap readiness。adapter 呼叫為空，output 不存在。 | SOURCE_COMPONENT。舊 receipt 保留。可重用這三則。禁止把下欄 manifest 變體當成第二份 bound release。 |
| 兩個 manifest 路徑被記成兩份 bound release | 給 PC 整合。共享 historical KRM、只改 manifest path 或 row、沒有獨立 contract binding 的紀錄，名稱用 TWO_MANIFEST_VARIANTS。 | G104 測試紀錄 | test-krm-cheap-readiness.mjs 的 once('alpha') 與 once('beta')。標題為 TWO_MANIFEST_VARIANTS。 | 這筆仍只是 manifest variants。兩份不同 release 另見 seal binding 測試「G104 two distinct bound releases each continue once」。 |
| product、test、metadata producer 混用 | 沿用 0dad92a4「產品版本、測試版本與 metadata producer 衝突」。 | 既有發布契約 | 中央 8C2B、1295、35DE、V6、V6B。本提前攔截未改這組 source。 | 本窗未重讀 receipt bytes。U 沒有第二套 release 入口。禁止本批重做。 |
| 退休素材語意 | 沿用 0dad92a4「舊增量數字與退休素材語意不一致」。 | 既有 retirement owner | 04a94d77、9d253c71。中央代號同上。 | 本提前攔截未再改，測試未重跑。可作 reference。禁止另寫同義退休規則。 |
| 歷史 alias 多路徑展開 | 沿用 0dad92a4「前代封存多路徑展開」與停止線 2。 | 既有 rollover 與 abort | 329b724b ops/ro-stack/krm-rollover.mjs。ed6585bd ops/ro-stack/krm-abort.mjs。 | 本提前攔截未再改。worktree 的 rollover 與 HEAD blob 57a55c726144843b4360fd144019195fbe7243c2 相同，不納入本次 checkpoint。禁止再展開祖先來補這條。 |
| EOL 與實體 hash 混用 | 沿用 0dad92a4「EOL 與實體 hash 混用」。 | 既有 materialization 紀錄 | 本文件「Materialization 與增量證據」。中央代號同上。 | 本提前攔截未再改。禁止為 EOL 另做同義報告。 |
| D9 保留 | 0dad92a4 沒有名為 D9 的條款。沒有核對過的操作正文，本文件不新寫。 | 中央紀錄 | 既有中央代號 8C2B、1295、35DE、V6、V6B。 | 本分支沒有 D9 專規。不交給 PC 當新條款。禁止為補 D9 正文重開查核。 |
| 末端只剩籠統錯誤 | 沿用 0dad92a4「長流程末端才顯示籠統錯誤」。 | 各 gate owner | 缺檔 gate 的 path、expected、actual，見 cheap readiness 缺檔案例。 | 只證明缺檔這一 gate。其餘長流程的第一錯誤保存未證明。禁止把這一筆寫成全流程已實作。 |
| once() 成功後才刪暫存 | 沿用本文件「量測、驗收及交件」既有句：新增 fixture 以 finally 清 own temp。 | 測試作者 | test-krm-cheap-readiness.mjs。once() 以 finally 呼叫 rmSync。失敗案例刪掉 production-capabilities.json 後 throw。 | 失敗後暫存目錄不存在。cheap readiness 3 項受影響測試已跑。 |
| 真 entry 漏傳本批 contract，落到 historical empty overlay | 給 PC 整合。真 entry 明傳本批 contract。legacy default 只用於 legacy flow。 | G108 本批 owner | G108 worker 回報：bundle effectivePredecessor 漏傳 bound KRM，誤用 historical empty overlay。 | 本窗未查 G108 source，未重做修正。G108 不等這份文件。禁止把這條改成 G104 部署前置。 |

可重用：d4a4291c 的缺檔與 SHA 文字檢查；04a94d77、9d253c71、329b724b、ed6585bd 作 reference。
禁重複：不把 TWO_MANIFEST_VARIANTS 當成兩份 bound release；不重做已有歷史修正；不部署、不 adopt 本分支。
Session runner 689fd53ef0377309fe5f82776c362dcfe6fc801f 只拿掉四個 PowerShell 子程序繼承的 PSModulePath，不屬於這份提前攔截。

## 2026-10-06 目前工作窗接手：兩份發布封存與讀回

使用者直接指示「在這個工作窗接手實作」。SOURCE_OWNER_WINDOW =
01a10f2b-a120-7dc1-93a6-24b535fe3ec6。原104工作窗
01a0f2d0-b064-7d80-84af-652b5745893f 最後回合因 HTTP 402 停止。
這次接手限於104來源工作；沒有接手 G108 Production owner、lease 或執行權。
正式 Baton runtime 未啟用，本紀錄不宣稱產生 CAS、epoch 或 PC ACK。

CURRENT_PHASE = BOUND_MATERIALIZATION_READBACK_SOURCE_RETURN。
LAST_CONFIRMED_GOOD = f067e2600392e44cfbd12ece7e5703f9d808224f 的兩份獨立發布預檢。
沿用原分支 codex/g104-flat-predecessor-history-v1-20261005 與未完成測試，
保留原 WIP patch/hash。未複製 runtime、未把 G108 後續修正整支移入。

範圍卡：以同一既有 sealKrmBundle / verifyBundle 封存並讀回兩份不同發布，
核對各自契約、拒絕錯綁、清理失敗 fixture。問題等級為正確；最小解為既有測試
及本文件，沒有新增框架或部署權限。原預估2至4檔、150至250行內。

首次執行繼承的 WIP 得到1 PASS / 1 FAIL：KRM_SQL_SUPERSET_INVALID。
前代 fixture 的 SQL row 缺少 constructor 會保存的 source 欄位。
處置 FIX_MINIMAL：僅在 terminalReadback fixture 補足 sql/<index>.sql，
保留正式 verifier 與歷史 fixture。未證明 runtime 缺陷，runtime 沒有修改。

已完成的直接驗證：

- A/B 各自封存一次；owner、Web/Native/assets identity 與 producer hashes 對應自己的 binding。
- 使用原 binding 讀回，另不提供 binding 直接由 sealed producer files 還原契約並讀回。
- A/B 交叉 binding 在封存前拒絕，reader calls 為空且 output 不存在；封存後錯綁同樣拒絕。
- isolated baseline bytes 不變、lease 不存在；這些只證明隔離 fixture 行為。
- 在 constructor 已建立部分輸出後注入缺檔，bundle.json 未產生；finally 清除自己的整個 temp base。
  fixture 建立時即註冊 after cleanup，涵蓋 setup 失敗。沒有新增失敗交易自動刪除行為。

測試層為 SOURCE / OFFLINE COMPONENT；protected readers 是既有 testAdapters，
沒有啟動 Native、SQL、服務或 Browser，也沒有執行正式 admission/apply/rollback。
兩份發布的封存讀回通過不等於兩次實際部署通過。無 Test Acceleration。
容量 guard PASS，64 MiB 為保守預估峰值，實際峰值與部署加速幅度未量測。

EVIDENCE_ROOT = C:/Users/Administrator/Documents/Codex-Research/g104-current-window-20261006/
保留 storage-plan.json / storage-result.json、inherited-wip.patch / inherited-hashes.json、
baseline-tests.log、affected-tests.log、regression-tests.log、final-report.md 及 checkpoint.json。
本批只補直接受影響測試，先前 readiness、完整KRM suite與歷史發布證據沿用。
DEPLOYMENT_USE = NOT_RESTORED；CANONICAL_ADOPTION = NOT_RUN；PRODUCTION_TOUCHED = NO。
SOURCE_MILESTONE = COMPLETE；PROJECT_CONTROL_ACK = PENDING；OVERALL_TOOL_DONE = NO。

後續來源工作依本次人類方向收斂：引用 G108 已接受修正，區分已可沿用與仍綁單批的
實際缺口；以 UI/assets、Web、Native、DB 相依決定發布路徑；沿用有效證據，最後
再處理獨立準備工作分窗與整合。每批只解決具名缺口，不自動擴成全套review。
