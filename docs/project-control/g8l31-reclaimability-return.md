# G8L-31 可回收性與專案清理候選

WORKLINE = G8L-31
OWNER = 原G8L-31視窗
PC_CHECKPOINT_ACK = 78c89a09b7314f1b7b7daf35344aacc64aa32808
CURRENT_PHASE = CAPACITY_REMEDIATION_DECISION_PREP
INSTALL_AUTHORIZED = NO
RECLAIMABILITY_AUDIT_READY = YES_FOR_REVIEW
USER_CAPACITY_DECISION_READY = YES
BACKUP_STORAGE_REQUIREMENTS_READY = YES_FOR_SIZING_DECISION
G95_LEASE_STATUS_REFRESHED = YES

## 專案膨脹判斷

[膨脹診斷](g8l31-project-bloat-diagnosis.md)已證實封存將巢狀前版副本與原始歷史一起收集，再逐檔複製；去重依path，沒有依內容hash合併。四份封存共有36,676個相同original_path與宣告hash的歷史項目，每份22.875791GiB，三份額外副本68.627374GiB logical。3組跨4封存共12次現檔hash驗證PASS，且各組4個獨立NTFS File ID、link count=1。全量physical可回收數未量，刪除未授權。

## 先回答專案是否有可清理項目

有可再生候選：兩處Native編譯中介檔共 **2.994 GiB**，共用npm cache另 **3.143 GiB**。前者位於專案，後者為此Windows使用者的共用套件快取。兩者不能合稱已核准可刪空間。前段進度訊息的3.07GiB為不精確約數，此處以3,214,565,792 bytes / 2.993798GiB為準。

| 專案／相關候選 | NTFS allocation | 分類與清理代價 |
| --- | ---: | --- |
| .local/pc-native-build-b8d2a-20260930-01 的.obj/.iobj/.ipdb/.tlog/.idb/.ilk | 1.547987 GiB，383 files | 可再生中介檔；需Native/release owner確認不在編譯、沒有receipt引用，再核准；會增加下次重編時間 |
| .local/persistent-agent-artifacts 內相同中介檔類型 | 1.445810 GiB，369 files | 可再生中介檔；保留原owner及provenance，未核准 |
| AppData/Local/npm-cache/_cacache | 3.142728 GiB，5057 files | SAFE_DELETE_CANDIDATE，官方定義為cache；清理後需重新下載套件，離線／私有registry可用性待owner確認 |
| .local/unified-test-tests | 5.627 MiB，1132 files | 原始碼可確認mkdtemp生成測試fixture；含結果JSON，需G8L-97先保留acceptance與failure evidence，尚未列無條件可刪 |
| 專案tmp | 51.081 MiB logical | 661 files，含RO素材、patch、baseline JSON及Browser圖片；UNKNOWN_OWNER/MUST_KEEP，整個tmp不可當cache |
| 專案.local全部 | 7.725 GiB logical | 68,061files，包含上述中介檔與runtime/rollback/proof/source，不可整包清理 |
| Codex artifacts | 前輪171.440 GiB logical | 交易、部署與驗收證據，保留；本輪未量完整physical allocation |

專案根：C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg。
未發現根層.next/.vinext/dist/coverage及指定node_modules cache候選。node_modules此次metadata盤點為0 regular files，不推論所有workspace依賴均不存在。
三個.tmp-farm-deploy-check*含.git；.tmp-persistent-agent-provenance含source/private-resource內容。Git與active worktree保護規則適用。

掃描時出現MSBuild/cl/mspdbsrv程序；最後快照仍有mspdbsrv。可見command line未命中這兩個候選root，無法據此證明沒有open handle或之後不會續編。故BUILD_CLEANUP_READY=NO。不把.pdb/.exe/.dll/.lib、source、.git、receipts列入中介檔候選。完整候選資料見[JSON清單](g8l31-reclaimability-candidates.json)。

只檢查已知目錄metadata與必要source producer，不以mtime或名字推定可刪。未執行npm cache clean/verify、build Clean、git gc/prune或任何刪移。[npm官方cache契約](https://docs.npmjs.com/cli/cache/)。

## 外部解除安裝與目前狀態

CURRENT_C_FREE = 250,360,446,976 bytes / 233.166336 GiB
CURRENT_C_PERCENT = 24.464331%
CURRENT_C_TOTAL = 1,023,369,277,440 bytes
FRESH_READING_TIME = 2026-10-01T00:49:36.2689760+00:00 (Taipei 2026-10-01 08:49:36)

本輪初始C free約32.47GiB。08:44讀到PoE2 installer消失及原目錄縮小，使用者明確確認「是，我已解除安裝PoE2」。08:49後又讀到PoE1目錄已清空、兩套解除安裝登記都不存在；PoE1的執行者尚未另確認。Agent未執行任何解除安裝或清理。C free變化同時包含其他工作寫入，不能把整個delta當作單一uninstall精確receipt。

PoE2前後資料stream allocation差 148.720379 GiB；PoE1前後差 52.826944 GiB。這些是目錄內容差值，不是逐步net-free OS receipt。

| 項目 | PoE1 | PoE2 |
| --- | --- | --- |
| exact path | C:\Program Files (x86)\Grinding Gear Games\Path of Exile | C:\Program Files (x86)\Grinding Gear Games\Path of Exile 2 |
| 初始logical bytes | 56,722,399,815 | 160,132,665,899 |
| 初始allocated bytes | 56,722,498,944 (52.826944 GiB) | 160,132,751,424 (149.135246 GiB) |
| 初始files | 53 | 42 |
| 初始mtime range UTC | ['2023-05-05T18:03:34+00:00', '2025-11-16T05:25:17.008083+00:00'] | ['2024-11-30T13:58:36+00:00', '2026-06-06T05:39:56.348399+00:00'] |
| COMPRESSED_SIZE API | 56,722,399,815 bytes | 160,132,665,899 bytes |
| compressed/sparse/reparse | 0 / 0 / 0 | 0 / 0 / 0 |
| KNOWN_HARDLINK_EFFECT | 0 duplicated/external links | 0 duplicated/external links |
| 安裝方式 | GGG standalone bundle + MSI | GGG standalone bundle + MSI |
| 最後logical/allocated bytes | 0 / 0 | 445,398,796 / 445,460,544 |
| 最後files | 0 | 34 |
| 最後uninstall登記 | 無 | 無 |
| PROCESS_ACTIVE | 未見PoE/launcher | 未見PoE/launcher |
| OPEN_HANDLE_RISK | 尚無全域handle證明 | 尚無全域handle證明，residual保留 |
| UPDATE_IN_PROGRESS | 未見PoE更新；generic msiexec仍在 | 未見PoE更新；generic msiexec仍在 |

POE1_PATH = C:\Program Files (x86)\Grinding Gear Games\Path of Exile
POE1_LOGICAL = 0 current; initial 56722399815 bytes
POE1_ALLOCATED = 0 current; initial 56722498944 bytes
POE1_INSTALL_METHOD = historical standalone/MSI verified; registration now absent
POE1_ACTIVE = NO_MATCHING_PROCESS_AT_SNAPSHOT
POE1_EXPECTED_RECLAIM = 0 additional, already absent
POE2_PATH = C:\Program Files (x86)\Grinding Gear Games\Path of Exile 2
POE2_LOGICAL = 445398796 current bytes
POE2_ALLOCATED = 445460544 current bytes
POE2_INSTALL_METHOD = standalone/MSI verified; user-confirmed uninstall completed
POE2_ACTIVE = NO_MATCHING_PROCESS_AT_SNAPSHOT
POE2_EXPECTED_RECLAIM = 0 via another official uninstall; residual 0.414867 GiB NOT_APPROVED_FOR_REMOVAL

## 測量方法與官方處置路徑

既有capacity-audit新增--allocated，使用FILE_READ_ATTRIBUTES + share read/write/delete，GetFileInformationByHandleEx(FILE_STANDARD_INFO)與File ID/link count。GetCompressedFileSize另列，未壓縮檔會回logical length，不能當allocation替代。[Microsoft allocation定義](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_standard_info)、[compressed-size API](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getcompressedfilesizew)。

兩套目錄初始沒有compressed/sparse/reparse或外部hardlink，allocation為data stream量；目錄/MFT/ADS與resident record空間未計，uninstall殘留、sharing與背景寫入也會影響net free。沒有現存VSS snapshots回報。沒有安裝handle工具；OPEN_HANDLE_RISK保留UNKNOWN，未用缺少匹配PID代替handle無風險。

SUPPORTED_UNINSTALL = Windows Installed apps內的GGG registered uninstall，原登記兩套Bundle與MSI均有；現在兩套登記都已移除，不可再拿舊GUID執行。
SUPPORTED_MOVE = standalone in-place relocation未取得官方支持證據，REINSTALL_REQUIRED
SUPPORTED_REINSTALL = 使用官方account/download流程於核准的新磁碟重裝；account entitlement及最新installer實際下載未驗，保持REVIEW_REQUIRED

PoE1原uninstall bundle=Package Cache/{591d5764-2a80-4e3e-b73e-6ae083ebf1db}/PathOfExileInstaller.exe，MSI ProductCode={90A4562F-D4A1-4B65-906D-41F236CF6902}。
PoE2原bundle={316dcc44-b6eb-49a8-a0f5-82c3452d5f34}，MSI ProductCode={BF139A81-508E-4F58-80CA-AB3DC608AA70}。Steam雖有安裝，沒有把這兩套誤判為Steam library；Steam service當時Stopped。

後續PoE1只讀MSI File/Component表證實Content.ggpk在MainData，MsiGetComponentPathW回INSTALLSTATE_LOCAL=3與exact path，八個受管檔案當時allocated 56,478,814,208 bytes (52.599995 GiB)；整個資料夾另有0.226949GiB未由此MSI File表涵蓋。修正初期只看RemoveFile表的資訊不足。PoE2執行中MSI消失，失敗後曾產生混入舊COM object的暫存輸出，已標INVALID，不作判斷依據。原始失敗輸出保留，未刪。

GGG員工文件只證實standalone安裝時可從Options選目的地，沒有證明原地relocation。[GGG安裝位置說明](https://www.pathofexile.com/forum/view-thread/3044448)。官方download頁此次未登入／需JS，無account entitlement PASS；不以forum一般玩家貼文作正式搬移契約。

## Cache與其他候選決策表

CACHE_SAFE_CANDIDATES = npm _cacache cache-only namespace; approval/activity recheck required
CACHE_EXPECTED_RECLAIM = conditional ceiling 3.142728 GiB; measured free gain NOT_RUN

| CANDIDATE | PHYSICAL_RECLAIM_GIB | RISK | REVERSIBLE | REINSTALLABLE | MOVE_REQUIRES_DESTINATION | ACTIVE_PROCESS | RECOMMENDED_ACTION |
| --- | ---: | --- | --- | --- | --- | --- | --- |
| PoE1 | 0 current | 原內容已移除 | 需重新下載，無instant undo | 官方account條件待驗 | YES for future reinstall | No matching process | 無新增容量可計 |
| PoE2 residual | 0.414867 ceiling | residual內容保留需求未核准 | 非無損undo | 官方account條件待驗 | YES | No PoE match; generic msiexec active | 保留，不作safe cache |
| Windows.iso | 5.299011 ceiling | 使用者媒體來源／重下載能力未確認；not mounted | 有驗證副本才可逆 | UNKNOWN | YES | No mount; handles UNKNOWN | 另核准異地保存後才處理 |
| npm _cacache | 3.142728 ceiling | 重新下載／離線package風險 | cache可重建，沒有原bytes保證 | 原registry存取待驗 | NO for cleanup | npm/npx matching未見 | 第一順位cache-only候選，仍未准許清理 |
| Chrome/Edge/Brave精確cache子目錄 | 2.185892 ceiling | Chrome/Brave active；Httpcache payload不作token-free承諾 | 需refetch | N/A | NO | Chrome/Brave active | 本輪不列safe-delete；日後只用官方cached images/files選項 |
| 專案編譯中介檔 | 2.993798 ceiling | owner/build/receipt dependency未閉合 | 重新編譯 | toolchain/source需保留 | NO | build活動已觀察 | OWNER_HOLD |
| AppData/Local/Temp | NOT_APPROVED | 混合Baton、installer、Codex evidence | UNKNOWN | UNKNOWN | N/A | 部分installer active | 整體MUST_KEEP，安全量0 |
| ProgramData/Package Cache | NOT_APPROVED | 已驗證包含GGG解除安裝來源 | UNKNOWN | 無快取會妨礙repair/uninstall | N/A | MSI process observed | 保留，不作package cache垃圾 |

此輪只量下列三瀏覽器Default profile的Cache_Data、Code Cache js/wasm、GPUCache；未碰Cookies、Login Data、Sessions、Local Storage、IndexedDB、Service Worker或Codex profile。無法證明所有opaque cache內容不含敏感response，因此SAFE_DELETE_CANDIDATE只列npm cache namespace；npm .npmrc/token設定不在選取root，亦未讀取。

| exact cache path | allocated GiB | files |
| --- | ---: | ---: |
| `C:\Users\Administrator\AppData\Local\Google\Chrome\User Data\Default\Cache\Cache_Data` | 0.442577 | 1958 |
| `C:\Users\Administrator\AppData\Local\Google\Chrome\User Data\Default\Code Cache\js` | 0.285387 | 7298 |
| `C:\Users\Administrator\AppData\Local\Google\Chrome\User Data\Default\Code Cache\wasm` | 0.353440 | 459 |
| `C:\Users\Administrator\AppData\Local\Google\Chrome\User Data\Default\GPUCache` | 0.012550 | 63 |
| `C:\Users\Administrator\AppData\Local\Microsoft\Edge\User Data\Default\Cache\Cache_Data` | 0.185143 | 1079 |
| `C:\Users\Administrator\AppData\Local\Microsoft\Edge\User Data\Default\Code Cache\js` | 0.196820 | 4562 |
| `C:\Users\Administrator\AppData\Local\Microsoft\Edge\User Data\Default\Code Cache\wasm` | 0.000000 | 2 |
| `C:\Users\Administrator\AppData\Local\Microsoft\Edge\User Data\Default\GPUCache` | 0.011578 | 5 |
| `C:\Users\Administrator\AppData\Local\BraveSoftware\Brave-Browser\User Data\Default\Cache\Cache_Data` | 0.411743 | 758 |
| `C:\Users\Administrator\AppData\Local\BraveSoftware\Brave-Browser\User Data\Default\Code Cache\js` | 0.279099 | 8816 |
| `C:\Users\Administrator\AppData\Local\BraveSoftware\Brave-Browser\User Data\Default\Code Cache\wasm` | 0.002031 | 14 |
| `C:\Users\Administrator\AppData\Local\BraveSoftware\Brave-Browser\User Data\Default\GPUCache` | 0.005524 | 7 |
| `C:\Users\Administrator\AppData\Local\npm-cache\_cacache` | 3.142728 | 5057 |

## Fresh方案計算

兩套遊戲已在稽核中被外部移除；從目前free重新計算，不能再加原201.962GiB。
PoE2 residual有0.414867GiB實體配置上限，但未列safe-delete，不納入以下正式收益。

| 方案 | 目前可新增的條件收益 GiB | 預計free GiB | 預計free % | 10_PERCENT_GATE | 126.909_GIB_PLUS_2D_GATE |
| --- | ---: | ---: | ---: | --- | --- |
| A 只移除PoE1 | 0，目錄已空 | 233.166336 | 24.464331 | PASS | D_NOT_MEASURED |
| B 只移除PoE2 | 0，官方uninstall已完成 | 233.166336 | 24.464331 | PASS | D_NOT_MEASURED |
| C PoE1+PoE2 | 0，已移除部分不重算 | 233.166336 | 24.464331 | PASS | D_NOT_MEASURED |
| D PoE2+已辨識safe cache | npm 3.142728 ceiling | 236.309064 | 24.794073 | PASS conditional | D_NOT_MEASURED |

full target提案仍含尚未驗證的crash/head/WAL/growth allowance。光數學比較，目前D<=53.128668GiB可滿足126.909+2D下限，但D未量，不能把這句當STORAGE_BUDGET PASS。Fresh free百分比PASS亦不授權install。

## Codex artifacts分類

CODEX_ARTIFACT_CLASSIFICATION = reference-backed evidence / bounded hash sample / unknown owner; no age-based garbage claim
CODEX_DELETE_AUTHORIZED = NO

| Scope | 分類 | 依據／限制 |
| --- | --- | --- |
| ci824-g8l86/api-session.mjs、probe-ctl.mjs | ACTIVE_CURRENT_WORK_REFERENCE | G8L-92 description仍引用為共用測試工具；不宣稱process正在使用 |
| ci824-g8l86/sealed-14及其他sealed predecessor資料 | HISTORICAL_EVIDENCE / retirement unresolved | release/predecessor檔案，保留；未全面核每個子樹owner |
| ci824-g8l92/sealed-s16 | HISTORICAL_EVIDENCE，有canonical hash引用 | bundle SHA BBCCED4F...與S16 journal.bundle_sha256一致，journal FAILED_CLOSED rev7；已接受failed closure仍要保留failure與ADOPT receipts |
| ci824-g8l92/sealed-g92 | HISTORICAL_CANDIDATE_EVIDENCE | seal-result指向bundle hash及predecessor12；沒有retirement receipt |
| 三個sealed/native共九檔 | DUPLICATED_BYTES_CANDIDATE audit | 9次full SHA256都互異，已證實相同bytes群數=0；相同size不能當duplicate |
| 其他build/visual/stage/scratch子樹 | UNKNOWN_OWNER | 未作全171GiB hash/reachability證明，不列可刪 |

本輪核對兩個Linear issue及各8個latest comments，僅保存bounded references。G8L-92 PC ACK comment247bc09c-2c2d-4d21-840e-2c28becdcca1要求保留S16 evidence。最新product final receipt為CI824_WEB_LOGIN_SELECT_20260930_15，SHA256=ce76e93e23f88e867746e5d12fad766e25c4aa43b59f17fa262f5ad258ab8781，與state pointer一致。這份receipt沒有直接列兩個artifact根目錄，不能由此推論沒有間接引用。另已確認S16 predecessor.web_overlays包含_15這份final receipt及相同SHA，存在間接引用。未改任何receipt、journal、受保護Git refs或owner；本工作線另保存source/report checkpoint。

## 備份最低規格

BACKUP_DESTINATION_STATUS = NEEDS_USER_DECISION
MIN_CAPACITY = actual accepted capacity NOT_MEASURED; initial scenario below
ENCRYPTION = restic repository encryption plus approved transport
FAILURE_DOMAIN = outside C, preferably independent host/physical device
NETWORK = separately approved destination and minimum-privilege read/write/readback; no new endpoint configured
KEY_CUSTODY = protected copy outside this host; no key created
RETENTION_SUPPORT = 7 daily /5 weekly /12 monthly and verified restore; prune not authorized
LOWER_BOUND = selected files 61.564762 GiB uncompressed logical; DB metadata446878841bytes does not measure SQL dump
UNKNOWN_COMPONENTS = D logical dump, full private assets/Web scope, daily change, chunk dedupe/compression, retention horizon growth, restore scratch
SAFETY_MARGIN = proposed30%, not measured

MINIMUM_REPOSITORY_SIZE_SCENARIO：
初次snapshot無dedupe/壓縮收益的提案為1.3×(61.564762+D+U)GiB = 80.034191+1.3(D+U)GiB，U為未盤完整file範圍。再另加retention增量與營運餘裕；這不是80GiB磁碟足夠的承諾。
24份零dedupe情境僅已知file floor就達1920.821GiB，尚未加DB、unknown scope、growth；7/5/12 bucket有重疊與chunk共享，實際值NOT_MEASURED。不據此直接選購容量。擴充local磁碟也不自動達成off-host/key custody要求。

## G95新狀態

CURRENT_DEPLOYMENT_LEASE = RELEASED
PENDING = null
DRIFT = CLOSED
LATEST_TRANSACTION = G95_V2_GLASS_20260930T184009_a461f447
LATEST_STATUS = FAILED_CLOSED rev4 fence15
PRODUCT_RESULT = FAILED_ROLLED_BACK

state SHA=0BCD0A1E0C227BD1C9E532D79ABCA149259DE031A3923A107D1083D8CCBD788C，讀取前後stable；lease file不存在，state明載RELEASED。closure receipt與terminal receipt SHA都與state相符。前輪ACTIVE/OPEN是歷史讀值；本輪已刷新成上述新狀態。此結果不代表G95新UI部署成功、不代表observability准入，PRODUCTION_HEALTH_ACCEPTANCE=NOT_RUN。

## USER_DECISION_OPTIONS

OPTION_A = 暫停清理專案，保留現有233.166GiB free
EXPECTED_GAIN_A = 0 additional
PROS_A = 已超過10%底線，保留工程證據
CONS_A = 備份目的端、D與完整storage admission仍未完成
OPTION_B = 後續核准npm cache-only清理
EXPECTED_GAIN_B = <= 3.143GiB conditional; final free <= 236.309GiB
REQUIRES_B = 套件作業idle、owner確認可重新下載、精確cache-only scope與另行刪除授權
OPTION_C = 請原Native/release owner核定兩處編譯中介檔retirement
EXPECTED_GAIN_C = <= 2.994GiB conditional; keep final binaries/PDB/Git/receipts
REQUIRES_C = owner、build-idle、recipe/source可重建、沒有evidence引用；不是整包刪artifact
OPTION_D = 另備異機備份儲存；日後遊戲搬移採重裝
REQUIRED_CAPACITY_D = backup sizing formula above; actual retention capacity NOT_MEASURED
REQUIRES_D = 核准目的端、encryption/key custody與restore plan；本輪未建立或購買

原「移除PoE2／PoE1+PoE2」已被稽核中的外部變更取代；若要在另一磁碟重新安裝，先核准新目的端並由官方installer處理。Windows.iso屬使用者媒體；需確認來源與保留需求後才有archive/move決策。

## 完成界線與驗證

FIRST_BROKEN_TRANSITION = previous capacity floor resolved externally; full storage/backup admission still unmeasured/unaccepted
ROOT_CAUSE = logical size alone could not prove allocation or ownership; addressed through NTFS identity/allocation, installer metadata and references
MINIMAL_FIX = extend existing read-only capacity tool and produce bounded decision package
TESTS = original capacity7/7 + NTFS allocation6/6 PASS; external/internal hardlink, pending/unstable, denied access and bounded-partial checks
LIVE_ACCEPTANCE = read-only metadata/hash/installer inspection; no uninstall/cleanup/backup/restore/observability runtime test
FILES_DELETED = 0 by this workline
FILES_MOVED = 0 by this workline
SERVICES_INSTALLED = 0
PROCESS_KILLED = 0
PRODUCTION_MUTATION = 0
COMPRESSION_PRUNE_DEDUPE = NOT_RUN
READY / DONE = DECISION_PACKAGE_REVIEW_READY / NO
PHASE1_INSTALL_READY = NO
PROJECT_CONTROL_FINAL_ACK_RECEIVED = NO
GIT_CHECKPOINT = exact source/report SHA delivered through Git and Linear;78c89a09 acknowledged baseline preserved

## Evidence

Evidence根=C:/Users/Administrator/.codex/worktrees/g8l31-adoption-readiness/terminal-arpg/.local/observability。本機raw inventory不進Git。Hash證明保存內容完整性，不取代ownership。g8l31-reclaim-msi-files.json已標INVALID、不在evidence清單；不能引用其PoE2 File表。

| Evidence | SHA256 |
| --- | --- |
| g8l31-reclaim-installation.json | 363203f7ea7ef42b3b3ab73d3f67d75ec7429d3d5ac7248b2d04b50b2dfcbb06 |
| g8l31-reclaim-msi.json | 2d34f5b4443f89944f065db28986ff1dade1dd0480cf8505fa904f3181e660e1 |
| g8l31-reclaim-msi-verified.json | 775901de59026278e3838a5b85086d09603035ac5f73a149b1f3f41f7fc49bde |
| g8l31-reclaim-poe1-managed-payload.json | 2ead7e18d0ead759da2e0804157622ad865ddd1adcfdf505e51695f9e1b905c4 |
| g8l31-reclaim-poe1.json | 8005ae7f61d3bdee06f84e82aab0a0a58e6273c626ae39be868bf96db509224a |
| g8l31-reclaim-poe2.json | a2340638b49fd4c730d667b27348ad783aa48b8b31dd52cdc78a1b6bdfb4ed39 |
| g8l31-reclaim-poe1-after-change.json | df15f97ca8de7b0660ef3a1ebe302d91abb1fb25d6b6a044b2e4d3f6495cd9e5 |
| g8l31-reclaim-poe2-after-change.json | 4f6f1e808f3dc7cde9cbda4e15a1586b37a65b3327af9a6ece3b38b2122048bf |
| g8l31-reclaim-poe1-final.json | fed081b84711b82946e353380544d2248c11b945e709ab53661ee93835f31238 |
| g8l31-reclaim-poe2-final.json | 01e4a48bde9e53c3ad515d529ea187b5c73da9a17fad59e3acd2657e5e1694a0 |
| g8l31-reclaim-final-installation.json | 81399a23a239687e9e154f3fd16a24b4804607863b9fefa3e7cb4a30b5a60ffd |
| g8l31-reclaim-caches.json | 190263940edc903d19f2dfaf98b90b7c1bb095ebe386e66d064a8ef6061ed0c2 |
| g8l31-reclaim-windows-iso.json | f9bba39b66b15b45813374e29707e2fd506526d254d1d1a422a03db840675f95 |
| g8l31-reclaim-ownership.json | 2bec400ed4ca57e12aa590a7ef0d34593aae274f26a6480e81ed4512d79a9f3d |
| g8l31-reclaim-duplicate-sample.json | 7b3a0faf0e14224317032f0cf64e0868cc1530a1c5d2ded488145c39150e96b8 |
| g8l31-reclaim-linear-references.json | dace9503c5e7a1e682ec2adcb0a02fea0896ae8266a90f54a5b71b6b66cdd481 |
| g8l31-reclaim-canonical-references.json | 58e1346079549cbd1262bc8960fd9a4715e9213761ee00a1e2afd6cb02c4855a |
| g8l31-reclaim-final-refresh.json | 46553931ef1112743a122b8090eeebc21aa6631acfe17c555f34b8cfac4b1c36 |
| g8l31-project-space-logical.json | 89f417edd4635da5ecb4eb0f60f715620fb4c0bcbd8b1c0d501625b14ec28581 |
| g8l31-project-allocation-detail.json | eb24e4795af914723d01a1a99c7cef0d4a5ccc2ecbf0260b851325b442d460c2 |
| g8l31-evidence-amplification.json | e20e82eb644051ca29c2607501d9fa74bde218a14f232b9fa1098c7ccc2c25e1 |
| g8l31-source-krm-release-bundle.mjs.txt | 5683269b608f5a38eaa9418acc32132a06e4c3acc468aeb18b38bd7280651284 |
| g8l31-source-krm-rollover-admission.mjs.txt | 65b2039b9560c621cb20b583513e074efbd9153d1e213aca80e2c3712ffd677f |

DEBUG_TOOL_GATE = GAP_BUILT
DEBUG_TOOL_GAP_ID = GAP-G8L31-PHYSICAL-RECLAIMABILITY
DEBUG_TOOL_IDS = observability-capacity-audit
DEBUG_TOOL_COMMAND = python -B ops/server-reliability/capacity-audit.py --scan --allocated --root "C:/Program Files (x86)/Grinding Gear Games/Path of Exile" --name g8l31-reclaim-poe1-final --seconds 120; python -B ops/server-reliability/test-capacity-audit.py; python -B ops/server-reliability/test-ntfs-allocation.py
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = .local/observability/g8l31-reclaim-poe1-final.json; g8l31-reclaim-poe2-final.json; g8l31-project-allocation-detail.json;13 tests PASS. No cleanup approval implied.

DEBUG_TOOL_CHECK = PASS sha256:6eb99d166e401633
