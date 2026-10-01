# 封存副本可移除性檢測工具規格報告

日期：2026-10-01，Asia/Taipei。用途：交付 Project Control 與 release／KRM 工具開發者，作為開發與驗收依據。

本報告提出唯讀檢測工具 V1：逐份說明封存副本是否重複、誰仍引用它、移除後哪些驗證會失效，以及還缺哪些移除條件。工具輸出可審查的證據清單；V1 的執行能力限於讀取與寫出自身報告。

本輪交付為規格文件。工具尚未實作，封存退役、刪除、搬移、壓縮、去重與 Production 變更均未授權。本報告中的流程、介面與狀態碼均為提案，實測事實另列來源。

## 已確認的問題與證據界線

前輪稽核 checkpoint：`15e764a12e8dd9e55047f3d51343ec8b8225c07f`。

| 已查證項目 | 結果 |
| --- | --- |
| 檢查對象 | ci824-g8l86 的 sealed-13、sealed-14；ci824-g8l92 的 sealed-g92、sealed-s16 |
| 四份共同歷史 | 36,676 個相同 original_path 與宣告 SHA256 的項目 |
| 每份共同歷史邏輯容量 | 24,562,693,924 bytes，22.875791 GiB |
| 相對一份多出的三份副本 | 73,688,081,772 bytes，68.627374 GiB 邏輯容量 |
| 新讀取內容驗證 | 3 個路徑乘以 4 份封存，共 12 個檔案雜湊相符；涉及 2 個不同內容雜湊 |
| 檔案配置 | 每個抽樣路徑的四份副本各有獨立 NTFS File ID，link count 均為 1 |
| 全量實體可回收量 | 【資料不足，無法確認】；尚未完成全部檔案配置、引用與退役判定 |

封存工具版本 `45e8906194d5c197dc4886032c995a5ca927ea23` 的來源顯示：

- `ops/ro-stack/krm-rollover-admission.mjs` 第 67 至 80 行，同時收集前版封存裡的歷史副本與其原始路徑；第 148 行依路徑去重。
- `ops/ro-stack/krm-release-bundle.mjs` 第 168 至 174 行將 history 逐項複製至新封存；第 28 至 38 行建立並驗證獨立副本。
- 同檔第 253 至 256 行驗證 history 長度、原始路徑與雜湊。因此刪除封存內被引用的檔案會破壞既有契約。

這些證據確認歷史複製放大。68.627374 GiB 只作為深入檢測的排序依據，不能預填為可釋放空間。來源：[膨脹診斷](g8l31-project-bloat-diagnosis.md)、[完整稽核與 evidence hashes](g8l31-reclaimability-return.md)。本報告沿用上述時間點證據，未重新盤點即時 Production 狀態。

## 核心判定原則

工具分開回答三件事：

1. **是否重複**：宣告雜湊相同只是線索，必須重新讀取內容驗證；相同內容也有各自的路徑與契約角色。
2. **是否仍被需要**：從權威保留記錄追蹤直接及間接引用，確認回復、失敗調查與驗收證據是否完整。
3. **是否具備退役條件**：原 owner 與 Project Control 的有效保留／退役決定必須可查證，活動狀態、檔案配置與移除後驗證也要完成。

相同雜湊、舊日期、terminal transaction、Linear Done、程序名稱未命中、目前 receipt 沒有直接提到該路徑，均不能單獨導出可移除。任何必要證據不足時，輸出「【資料不足，無法確認】」及具體缺項。

## 第一版範圍

候選根只包含以下四個已知目錄，以完整絕對路徑逐項准入：

```text
C:\Users\Administrator\.codex\artifacts\ci824-g8l86\sealed-13
C:\Users\Administrator\.codex\artifacts\ci824-g8l86\sealed-14
C:\Users\Administrator\.codex\artifacts\ci824-g8l92\sealed-g92
C:\Users\Administrator\.codex\artifacts\ci824-g8l92\sealed-s16
```

判定單位為整份封存及其不可拆分的證據檔案。V1 可以列出其中重複檔，但不建議從仍受保護的 bundle 中抽刪個別檔案。候選目錄的父目錄、兄弟目錄及重疊子目錄不會自動納入。

Production 根 `C:\Users\Administrator\ghost-island-production\ro-stack` 僅作唯讀引用來源。起始檔為 `.local/ro-stack/production-deployment-state.json`；後續只讀已准入 schema 明列的 reference，且受 reference roots 白名單限制。需要其他檔案時輸出 `REFERENCE_SCOPE_INSUFFICIENT` 與精確路徑，不自行擴大搜尋。

Production、KRM transactions、receipts、Native binaries、MariaDB datadir、private asset authority、Git refs／objects、active worktrees、crash、secrets、Baton 與 G95 evidence 延續既有 MUST KEEP 規則。四份候選中的受保護內容也適用此規則。產生掃描清單不解除保護；解除保留需要另行有效決定。

V1 不納入 npm／瀏覽器快取、遊戲、全 C 槽、所有 worktree 或資料庫內容。輸出放在現有工作線的 `.local/observability/<run-id>/`，使用新目錄，避免寫入受測封存。禁止輸出密碼、token、cookie、secrets 內容。

## 必要輸入與權威

| 輸入 | 要求與用途 |
| --- | --- |
| Scope manifest | 精確 candidate roots、reference roots、輸出位置、schema 版本、掃描與雜湊上限 |
| Protection policy | 保護集合、保留原因、核定 owner、政策版本與證據來源；預設沿用 MUST KEEP |
| Canonical state | Current／last-good／rollback／pending／lease／drift 的完整記錄與來源 hash |
| Transaction evidence | Journal、bundle、preflight、manifest、rollback、terminal／failed-closure、ADOPT、web overlay 與驗收引用 |
| Ownership evidence | 既有 durable Baton／Project Control 記錄；缺少契約 adapter 時保持 HOLD |
| Retirement evidence | 精確封存 identity、範圍、被取代關係、保留理由解除及既有正式核定證據；工具不能自行簽發 |
| Activity evidence | Owner 作業狀態、建置／部署／驗收是否使用該封存、支援的檔案 handle 查核結果 |

Linear 與聊天只提供追查線索。工具記錄「找不到來源」「來源不可讀」「schema 不支援」「未指定範圍」的差別，不將缺失轉為沒有引用。保留政策與退役契約格式尚未核定，V1 adapter 實作前須由既有治理 owner 指定；缺少時仍可完成盤點及 HOLD 報告。

## 檢測流程

### 第一階段 範圍與一致性

解析絕對路徑並驗證候選及輸出位置。候選根或祖先含 reparse point、junction、symlink 時停止該候選；子項遇到此類路徑則記錄並使完整性判定失敗。拒絕父子候選重疊、路徑穿越、指向白名單外的 reference，以及Windows大小寫或別名造成的重複計量。

捕捉 canonical state、lease、pending、drift、policy、retirement、candidate manifest 的起始 hash／revision。讀取結束再次比對。前後變化、讀取失敗或活動部署均使本次正向可移除判定失效。前後 hash 相同不構成原子快照證明，報告須保留此限制。

### 第二階段 檔案盤點與內容比對

重用現有 `ops/server-reliability/capacity-audit.py` 與 `ntfs-allocation.py` 的唯讀 metadata 能力，取得完整路徑、邏輯長度、allocation、volume／File ID、link count、compressed／sparse／reparse 與 delete-pending 狀態。

用 manifest 的路徑、大小及宣告 hash 縮小比對範圍。凡要支持正向移除判定的內容，均需在該次有效檢測中完成全部必要檔案的 SHA256 驗證；抽樣只能輸出重複線索。檔案讀取前後 identity、長度、mtime、配置與 link 狀態必須一致。前次 hash cache 可加速探索，不足以代替本次的最終驗證。

偵測同內容不同路徑、跨 bundle 副本、封存內巢狀副本、同 File ID 的 hardlinks，分別統計。未知／過大的 schema、逾時、無權限、消失檔案、截斷輸出均保留明確錯誤，完整性保持未通過。

### 第三階段 建立引用關係

引用節點使用「所屬根、正規化路徑、預期 hash、schema／交易 identity」組合；同 hash 不合併路徑節點。另設內容群組供統計，避免以內容重複取代路徑契約。

從權威保留集合往外追蹤，包括 current、last-good、rollback、pending、未完成驗收、失敗調查保留、ADOPT、Baton 與尚未退役的封存。保留理由沿直接及間接引用傳遞，每個 HOLD 都輸出一條可讀引用鏈。

邊類型至少區分 exact path、path plus hash、transaction／bundle identity、content hash、文字線索。只有 schema 已證實存在合法解析器時，content hash 才能透過該解析器對應實際保留檔案。解析不出唯一有效依據時維持 HOLD，不能任選同 hash 的另一份檔案替代。文字搜尋與 Linear 引用只增加保留線索，不能證明引用完整。

記錄解析過的 schema、權威根集合及未解析 reference。候選外的不透明使用者無法由檔案搜尋排除，必須有原 owner 對使用範圍的有效確認。循環引用使用 visited 集合終止遍歷；不可達的循環仍需退役與完整性證據。

### 第四階段 模擬移除後的驗證

為每個候選及整體候選集合建立記憶體中的「排除這些路徑」視圖，在視圖上檢查保留集合的引用與恢復依賴。任何保留檔案仍要求被排除的 exact path，即判定必須保留，並指出首個失敗引用。

先完成未排除時的 baseline 驗證，再比較排除後結果。Baseline 已損壞時報錯，不以既存失敗推定移除無影響。可重用已確認為純唯讀的現有驗證函式；需部署、寫 journal、取得 lease 或實際改 Production 的驗證器不直接呼叫。必要時在合成 fixture 中測試 reference resolver，保持真實封存原樣。

同時審查一組候選，避免「A 因 B 存在可移除、B 因 A 存在可移除」導致兩份都被選中。保留一份副本仍需證明其用途、完整性、可用性、保存位置與回復契約符合要求。單純可重新建置不能替代歷史 failure 或 acceptance 證據。

### 第五階段 容量與最終判定

依 volume／File ID 去除 hardlink 重複計量。只有候選集合涵蓋同一檔案的全部 links，才將其 allocation 列入條件回收上限；外部 link、link 數不明、delete-pending、配置變化均排除。不同候選的相同 File ID 要在集合層統計一次。

分別輸出 `logical_bytes`、`allocated_unique_bytes`、`duplicate_logical_bytes`、`conditional_reclaim_upper_bound_bytes` 與 `measured_free_gain_bytes`。未執行清理時，最後一欄為 null。未完成全量配置或磁碟去重／快照共享關係查核時，上限亦為 null，另列已量部分，避免將其當完整收益。

檔案系統 metadata、ADS、快照保留及背景寫入會使 free delta 與檔案長度不同，報告保留未測項目。V1 不將條件上限宣稱為保證可釋放量。

## 判定狀態與必要條件

每份封存同時輸出技術結果、政策結果及原因清單；最終狀態採保守判定。

| 最終狀態 | 使用者看到的結論 | 觸發情況 |
| --- | --- | --- |
| KEEP | 必須保留 | 受保護、仍有必要引用、唯一必要證據或模擬移除破壞契約 |
| REVIEW_REQUIRED | 等待退役審查 | 技術檢查完整且未找到必要引用，但缺有效政策解除、owner／PC 核定 |
| REMOVABLE_CANDIDATE | 已滿足檢測條件，待獨立執行授權 | 下列全部條件通過，附限定範圍與快照指紋 |
| UNKNOWN | 【資料不足，無法確認】 | Schema、範圍、引用、handle、活動或必要容量證據不完整 |
| STALE | 狀態已變更，需重新檢測 | 起訖指紋不一致、後續狀態變更或證據有效期已過 |
| ERROR | 檢測失敗 | Hash 不符、檔案損壞、解析失敗、路徑越界或 baseline 驗證失敗 |

`REMOVABLE_CANDIDATE` 必須全部成立：候選範圍有效；保護已由有效政策解除；owner 與使用範圍確認完成；完整盤點及必要 hash 完成；引用解析完整；沒有保留集合依賴；整組排除模擬通過；必要留存副本驗證通過；活動與 handle 查核完成；退役證據有效；起訖狀態一致。任何一項未知即無法取得此狀態。

目前四份實例有既有保護及保留引用線索，不能在 V1 首跑預設顯示可移除。預期工具會逐項提供 KEEP 或其他未通過原因，實際狀態由 fresh evidence 決定。

常用原因碼：`PROTECTED_SCOPE`、`REQUIRED_BY_CANONICAL_REFERENCE`、`REQUIRED_BY_ROLLBACK`、`REQUIRED_BY_FAILURE_RETENTION`、`MISSING_RETIREMENT_EVIDENCE`、`UNKNOWN_SCHEMA`、`REFERENCE_SCOPE_INSUFFICIENT`、`HASH_MISMATCH`、`SCAN_PARTIAL`、`EXTERNAL_HARDLINK`、`ACTIVITY_UNKNOWN`、`OPEN_HANDLE_UNKNOWN`、`STATE_CHANGED`、`PLAN_SET_CONFLICT`。每碼附來源路徑、欄位及下一個需要補齊的證據。

## 輸出與介面提案

沿用現有工具目錄，建議入口為 `ops/server-reliability/archive-removal-audit.py`，正式名稱由實作者確認。無參數執行只顯示計畫；明確指定 scope 與唯讀 scan 選項後才讀取檔案。V1 不提供 delete、execute、move、compress、prune 或 dedupe 選項。

每次執行產生精簡 Markdown 摘要、JSON 明細、CSV 候選表，以及包含輸入與輸出雜湊的 evidence manifest。總結先列 KEEP／REVIEW_REQUIRED／UNKNOWN 數量、條件容量、錯誤及下一步；引用鏈按需展開，原始資料保留於明細。報告與圖表都標示觀測時間及是否完整。

JSON 契約至少包含：

```text
schema_version / run_id / observed_start / observed_end
tool_source_sha / supported_schema_versions / policy_hash
scope_manifest_hash / canonical_state_before / canonical_state_after
inventory_complete / hash_complete / references_complete / activity_complete
candidates[].absolute_root / candidates[].bundle_sha256 / candidates[].file_identity_digest
candidates[].technical_result / candidates[].policy_result / candidates[].decision
candidates[].reason_codes / candidates[].retention_evidence / candidates[].retirement_evidence
candidates[].incoming_reference_chains / candidates[].surviving_evidence
candidates[].logical_bytes / allocated_unique_bytes / duplicate_logical_bytes
candidates[].conditional_reclaim_upper_bound_bytes / measured_free_gain_bytes
plan_set_id / plan_set_validation / observed_guards / invalidation_conditions
errors / excluded_paths / unparsed_references / mutation_performed
```

狀態欄使用 enum，未量數值使用 null，保留布林完整性欄位。成功產生 KEEP 清單也屬檢測成功；程序成功碼不能表示所有候選可刪。建議區分完整報告、部分／未知報告、執行錯誤三種 exit code，並將語意寫入工具說明。

任何未來執行器都必須重新核對 plan set、policy、state、manifest、File ID／hash、owner 與活動條件，並有獨立的執行授權及並行排除措施。TTL 只限制證據時效，無法消除檢查與執行之間的競爭。V1 報告不充當永久刪除憑證，也不自行取得 deployment lease。

## 效能與安全限制

候選數、檔案數、manifest 大小、reference 深度、總 bytes、單次時間與輸出大小均有明確上限；任何上限觸發即輸出 PARTIAL／UNKNOWN。預設逐份處理，雜湊讀取限制並行與吞吐，維持現有服務負載可控。處理大型 JSON 時保留 schema／記憶體限制，不能截斷後仍判完整。

輸入 manifest、檔名、註解與 Linear 文字全作資料，不當命令執行。Windows 路徑全部正規化並驗證邊界；讀取前後再核對 File ID 與 reparse 狀態。所有來源目錄唯讀，工具只在經驗證的自身輸出根建立新檔。報告採必要欄位及去敏，不複製 secrets 或完整服務設定。

## 必要驗收案例

先建立小型合成 fixture 驗證判定，再對四個真實候選唯讀驗收。下表為待實作測試需求，尚未執行。

| 案例 | 必須結果 |
| --- | --- |
| 同 hash 不同路徑，其中一路徑受 canonical 引用 | 被引用者 KEEP，不能用另一份替代 |
| 前版原始檔與巢狀副本同時存在 | 分別追蹤兩條引用，正確列出重複量 |
| 直接引用消失但保留集合存在間接引用 | KEEP 並輸出完整引用鏈 |
| Terminal failed transaction 仍有 failure／ADOPT 保留 | KEEP |
| 技術上無引用，但缺 retirement 或原 owner 確認 | REVIEW_REQUIRED 或 UNKNOWN，明列缺項 |
| 有效退役、完整證據、無引用且整組模擬通過 | REMOVABLE_CANDIDATE，mutation_performed=false |
| 兩候選互相依賴為唯一保留副本 | 整組計畫失敗，PLAN_SET_CONFLICT |
| 外部 hardlink 留存 | 該 File ID 的可回收貢獻為 0 |
| 候選內兩 hardlinks 指向同檔案 | Allocation 與集合收益只計一次 |
| 同 hash 的獨立 File ID | 分別計 allocation，保留用途仍逐份判斷 |
| Manifest 宣告相同但現檔 hash 不符 | ERROR，HASH_MISMATCH |
| Pending deploy、lease active 或使用中 handle | 無正向可移除判定 |
| 無匹配程序但 handle 證據未知 | UNKNOWN |
| Schema 未支援、reference 越界或無權限 | 未解析項可見，正向判定封鎖 |
| 掃描超時、達檔數／輸出上限或途中檔案消失 | PARTIAL／UNKNOWN，已量部分不作完整收益 |
| 起訖 state／policy／manifest／identity 變更 | STALE，舊判定失效 |
| 根或祖先含 junction，或候選父子重疊 | 拒絕該範圍，無重複掃描或越界 |
| Baseline 本身無法驗證 | ERROR，與移除模擬造成的失敗分開 |
| 不可達循環引用、未知 schema 的隱藏依賴 | 遍歷終止；無退役／完整性證據時保持 HOLD |
| 真實四份封存唯讀驗收 | 原封存、Production 狀態與受保護資料未被工具修改；報告不將68.627GiB預判可刪 |

每個測試核對結論與理由，不以 JSON 欄位存在當作判定正確。真實驗收另外查核 I/O 邊界及狀態前後差異；遇到其他工作線並行變更時標記 STALE，保留變更來源為未確認。

## 建議開發階段與交付

1. **契約整理**：核定 scope、保護根、引用 schema、owner／retirement adapter 及判定表；以既有工具為基底，確認每個重用函式的唯讀性。
2. **盤點與關係解析**：完成 metadata、hash、schema adapter、引用鏈與可讀 KEEP／UNKNOWN 報告，使用小型 fixture 驗證。
3. **移除模擬與容量**：完成 baseline／排除視圖、集合衝突檢查、hardlink 計量及保守上限。
4. **真實唯讀驗收**：在明定時間與 I/O 預算內查四份封存，保存 fresh evidence、測試結果及 Git checkpoint。

開發交付包括 source、bounded tests、scope／policy 範例、JSON schema、使用說明、實例報告與 debug registry 登記。治理契約未完備時，可交付有理由的 KEEP／UNKNOWN 報告；「成功找出可刪項目」不作為必須達成的驗收條件，避免為了產生收益而放寬保護。

封存策略修改、歷史資料遷移、共用內容儲存與實際清理屬後續獨立範圍。檢測工具先確保判定可信，並量化阻擋理由與重複來源。

## 文件交付與後續待決

本報告已完成需求與判定規格，工具實作尚未開始。後續需要核定：保留／退役契約、可接受的 reference roots、支援的 schema 集合、作業活動證據來源及真實掃描 I/O 預算。這些缺項不影響報告交付，也不構成刪除授權。

REPORT_READY = YES_FOR_REVIEW
TOOL_IMPLEMENTED = NO
ARCHIVE_REMOVAL_AUTHORIZED = NO
PRODUCTION_MUTATION = NO
DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = 本輪僅依已保存來源與稽核結果編寫工具規格，未新增runtime工具、執行封存移除或修改Production控制流程。
DEBUG_TOOL_CHECK = PASS sha256:965e639cc355553b
