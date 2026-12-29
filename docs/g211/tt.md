# TT：表驅動測試框架（Web 端）

G8L-211 PK-TT 的 Web 部分（TT-W）。設計出處：`g211-tt-plan/PLAN.md`；中控裁定 Q1–Q8（DECISIONS「TT-PLAN Q1–Q8」）。**這套東西只有測試與一份資料表進正式程式**：`ops/ro-stack/command-table.mjs` 是模組載入時凍結一次的常數，`isPlayerCommandRoute` 照舊是 Set 查詢，行為與 `a91d7cba6` 逐字相同（測試證明）。

## 一句話
三張表各只有一個真相來源，每一列自動跑同一套檢查；舊寫法的列標 `legacy`（有理由、有期限、只減不增），改成 `wired` 後全套檢查必須綠。

| 表 | 真相來源（唯一一份） | 在 Web 怎麼用 |
|---|---|---|
| 指令表 | `ops/ro-stack/command-table.mjs`（人寫，51 列） | `commandRoutes`／`commandRoutePatterns`／`ownershipActionsFrom` 從它算（Q1），`item-action-admission.mjs`、`dashboard.mjs` 只 import |
| 欄位表 | Native `notify-fields.json`（TT-N 產生，**尚未釘選＝pending**） | 釘選副本；Web 對照是 `StateApply.NATIVE_FIELDS／KNOWN_NOT_DRAWN` |
| 原因碼表 | Native `reason-codes.json`（已釘選） | 釘選副本 `docs/g211/native-contract/`；白話目前是現有各表聯集（下限），W-RESULT 收成一個函式 |

## 檔案
- `ops/ro-stack/command-table.mjs`、`scripts/g211-tt/registers.mjs`（欄位／原因碼／pending 的 legacy 登記）：純資料、無 import。
- `scripts/g211-tt/command-examples.mjs`：每列至少 1 合法、2 不合法範例（只給測試用，不進正式程式）。
- `scripts/g211-tt/entries.mjs`：A 檢查怎麼走到每列的「真入口」。`wired` 列找不到入口＝`ENTRY_MISSING`（紅，不是跳過）。W-GATE 合併後在這裡補 adapter。
- `docs/g211/native-contract/*.json`＋`manifest.json`：Native 產生檔的釘選副本（`sync-native-contract.mjs` 複製並寫 manifest，**不准手改**；目錄標 `-text`，位元組不被換行轉換）。
- `standby-reasons.json` 同樣是 Native `tools/pa-command-contract/` 的逐位元組副本，含 codes／sites／coverage；由同一同步器及 manifest.files 管理，不另重推導或正規化。舊 extractor CLI 已退休，既有 parser fixture helpers 僅供歷史測試相容，不再產生或驗證 Native pin（DECISIONS.md:1860）。
- `scripts/lib/g211-tt/deadlines.mjs`（期限規則：每個理由的負責包、列的 `until` 取最晚、早於負責包＝紅）、`command-page.mjs`＋`scripts/g211-tt/run-command-page.mjs`（A4 的 page fixture 子程序）。
- `scripts/lib/g211-tt/`：`route-scan`（從程式的請求處理函式讀出 POST／PUT 路由與「走到 Native 指令佇列」，與表雙向比對；不經過 `isPlayerCommandRoute`）、`runner`（A／B／C 檢查）、`table-model`（列完整性、legacy 證據、#260 路由登記對照、Native 動作名與動作值）、`ratchet`、`pins`、`base-ref`（取 origin/main）、`page`（真 state-delta／state-apply 在 node:vm）、`memory-db`、`dashboard-slice`、`reason-text`、`c1-measure`、`mutant`。
- 測試：`scripts/test-g211-tt-{self,table,routes,commands,fields,reasons,ratchet,deadlines}.mjs`；`npm run test:g211-tt`（已掛在 `test:g211-notify` 後面，所以 CI 與 localci 都會跑）。

## 怎麼加一列
1. 在 `command-table.mjs` 的 `COMMAND_TABLE` 加一列（欄位見檔頭；新列**必須** `status: 'wired'`，棘輪不收新的 legacy）。
2. 在 `command-examples.mjs` 加同 `id` 的範例。
3. 路由掃描器只作**盡力而為的提醒**，不是完整路由清單，也不保證未登記路由一定變紅。它直接讀 `dashboard.mjs`／`gacha-transaction.mjs`，不依賴由表產生的 `isPlayerCommandRoute`；只對辨識到的路由、方法、群組成員與委派名稱比對表和 `NOT_COMMAND_ROUTES`，沿用現有失敗前綴與斷言，不再追補新的靜態寫法。
   **已知六種漏網**（review3-sol）：`method !== 'GET'`、literal 混合 `endsWith` 的 prefix、`(?:a|b)` 非捕獲 regex、`const result = await handler(url, request, response)` 委派、已 reviewed 物件新增 `dispatch()`、兄弟 GET 條件 lookahead。`test-g211-tt-routes.mjs` 各保留一個有樣本與斷言的 TODO；目前仍會漏，不因 TODO 讓 CI 紅。**W-GATE 上線後必須改接真分派入口、移除 TODO 並轉綠**：未登記玩家指令回 404、0 派送／0 寫入，不能只修掃描器讓樣本綠。
   **真正保證歸 W-GATE（M2）**：照原廠封包表，由 `command-table` 分派玩家指令；沒登記＝沒有處理函式（404）。TT-W 只抽取清單（Q1），尚未改造 `dashboard.mjs` 的 if 分派，不能宣稱已實現此保證。
   現有掃描可提醒 `ROW_MISSING`／`ROW_ORPHAN`／群組成員／`DELEGATION_*`／`reviewedSinks` 的部分問題；委派模組內部、方法推論及名稱式 mention graph 都不完整。`reviewedSinks` 只審物件名字，不區分同物件的只讀／寫入方法；GET／HEAD 視為 View，不掃其佇列路徑。`ROW_NATIVE_UNKNOWN`／`ROW_ACTION_UNKNOWN` 等表格合約檢查維持不變。
4. `wired` 列要有真入口（`entry.gate`＝W-GATE）、`native` 動作在釘選的 `command-actions.json`、`cells` 是 `StateApply.CELLS` 的名字、`reasons` 是 `'auto'` 或明列子集。

## 怎麼把一列從 legacy 改成 wired
刪掉該列的 `legacy`、`until`，改 `status: 'wired'`，`entry: { gate: true }`，補範例的 `push`（Native 回的 `receipt`、`f`、`target`）。跑 `npm run test:g211-tt`：第一次的 FAIL 輸出就是「改前 FAIL」證據（例：`A2_NATIVE_WAIT:`、`A3_TEXT:`、`RATCHET_WIRED_IN_ALLOWLIST:`），實作到全綠。**同一個 PR 要刪 #276 允許清單對應的列**，兩邊一起過才綠。

## 檢查與失敗前綴
`legacy` 列只跑「列完整性」與「理由證據」；`wired` 列跑全套。失敗行一律以固定前綴開頭，其他錯誤（`ANCHOR:`、TypeError）是框架／夾具的 bug，不是判決。

### 列與棘輪
| 前綴 | 意思 |
|---|---|
| `ROW_INCOMPLETE:` | 必填欄缺、owner／cell 不認識、範例不足（<1 合法、<2 不合法）、wired 卻帶 legacy 欄 |
| `ROW_MISSING:` | 兩個來源，各自獨立：(1) 程式的請求處理函式裡有一條 POST／PUT 路由會走到 Native 指令佇列（`buildAgentCommandInsertSql`、`queueOwnershipCommand`，沿呼叫鏈與服務物件追），表上沒有列、也沒列進 `NOT_COMMAND_ROUTES`（M1，`route-scan.mjs`）；(2) #260 flow-registry 的路由是玩家指令路由（`isPlayerCommandRoute` 為真）但表上沒有列 |
| `ROUTE_UNCLASSIFIED:` | 請求處理函式裡有 POST／PUT 路由，但既不是表上的列，也沒列進 `NOT_COMMAND_ROUTES`（沒走到指令佇列的路由也要有人明確說「這不是指令」並寫理由） |
| `ROUTE_UNPARSED:` | 路由掃描讀不懂那條 `if` 條件：`request.method` 的不明用法、讀不出的路徑（變數、`${}`）出現在會變更或走到指令佇列的語句、有變更方法卻沒點名路由、prefix 群組找不到任何成員但內文還在看路徑（`endsWith`／`slice`／查表）：辨識到的不明形狀提醒；依中控裁定不再擴充掃描器，未登記必拒絕的保證交 W-GATE |
| `ROUTE_MEMBER_UNLISTED:` | 群組（prefix／regex 選項）的某個成員既沒有表上的列、也沒列進該群組項目的 `members` |
| `ROUTE_MEMBER_STALE:` | 群組項目的 `members` 列了程式裡已經沒有的成員 |
| `DELEGATION_UNREGISTERED:` | 處理函式把 `(url, request)` 交給一個沒登記在 `DELEGATED_HANDLERS` 的模組（它的路由掃描看不到） |
| `DELEGATION_STALE:` | `DELEGATED_HANDLERS` 登記的委派，處理函式已不呼叫 |
| `DELEGATION_WHY:` | `DELEGATED_HANDLERS` 的項目沒寫理由 |
| `NOT_COMMAND_REVIEWED_STALE:` | 項目的 `reviewedSinks` 列了路由已不再走到的名字 |
| `NOT_COMMAND_WHY:` | `NOT_COMMAND_ROUTES` 的項目沒寫理由 |
| `NOT_COMMAND_QUEUES:` | 項目說「不是指令」，但它的程式會走到 Native 指令佇列，而項目沒寫 `queues:true`（`queues:true` 是欠債：有負責包與期限、走棘輪） |
| `NOT_COMMAND_CONFLICT:` | 同一條路由既有列、又在 `NOT_COMMAND_ROUTES` |
| `NOT_COMMAND_DUP:` | `NOT_COMMAND_ROUTES` 同一個 key 列了兩次 |
| `NOT_COMMAND_DEBT:` | 欠債（`queues:true`）缺 `until`，或沒有 `queues:true` 的項目卻帶了 `owner`／`until` |
| `NOT_COMMAND_STALE:` | `NOT_COMMAND_ROUTES` 的項目對應的路由程式裡已經沒有 |
| `NOT_COMMAND_SERVER_SOURCE:` | `serverSource`（W-GATE Q6：伺服器來源路由）寫錯：空字串、兩條路由共用同一個來源、同時寫 `queues:true` 或 `reviewedSinks` |
| `NOT_COMMAND_SERVER_SOURCE_UNKNOWN:` | `serverSource` 寫的 id 不在 `SERVER_SOURCES`（`command-gate.mjs`）：不算已覆蓋（該路由照樣是 `NOT_COMMAND_QUEUES:`）；登記來源或拿掉 `serverSource`。閘門端同一檢查：`createCommandGate` 遇未登記 id 拋 `SERVER_SOURCE_UNKNOWN`，啟動即停 |
| `NOT_COMMAND_SERVER_SOURCE_STALE:` | 項目寫了 `serverSource`，但路由已不再走到 Native 指令佇列：刪掉 `serverSource` |
| `STALE_LEGACY:Q` | 項目寫了 `queues:true`，但程式已不再走到指令佇列：把 `queues:true` 刪掉 |
| `ROW_NATIVE_UNKNOWN:` | 列的 `native` 動作名不在釘選的 Native 登記檔 `persistent_agent_commands.json`（或不是 `enqueueAdmitted`）；native 列沒寫動作名（只有 RETIRE 的死路由可以沒有）。家族列（`social.chat`＝聊天頻道）逐一檢查 |
| `ROW_NATIVE_MISMATCH:` | 通用 ownership 路由的列：`match.action` 與 `native` 不是同一個字（這條路由原樣把 `action` 轉給 Native） |
| `ROW_ACTION_UNKNOWN:` | 列的 `match.action` 不是它的路由真的接受的值（通用路由＝`ownershipActions`；`item-action`／`automation`／`social` 從各自程式讀出） |
| `ROW_ACTION_UNCOVERED:` | 路由接受某個動作值，但沒有任何一列帶它 |
| `ROW_MATCH_UNCHECKED:` | 同一路由有多列用 `match` 區分，但 `DISCRIMINATOR_SOURCES` 沒有說該路由接受的值在哪（新的多動作路由必須先補來源） |
| `ROW_ORPHAN:` | 表上的列在程式的請求處理函式（或 flow-registry）找不到路由 |
| `ROW_FLOW:` | 列的 F 編號（`registryFlow ?? flow`）與 flow-registry 對該路由（字面或正規式列）的 `flow` 不一致，或 registry 填 UNTRIAGED |
| `ROW_FLOW_UNKNOWN:` | 列的 `flow` 不是 flow-registry `flows` 清單裡的 F 編號 |
| `ROW_REGISTRYFLOW_STRAY:` | `registryFlow` 與列自己的 `flow` 相同，或同一路由沒有其他列共用它（多餘的欄位） |
| `ROW_FILM:` | `film` 不是 `travel` 或 `null`，或 web 列帶了 `film` |
| `ROW_FILMFOLLOW:` | `filmFollow` 不是 `phase`，或這列不是有 `film:'travel'` 的 native 列（沒有過場就沒有「後續旅程」） |
| `ROW_UNTIL_BEFORE_OWNER:` | legacy 列（或欄位／原因碼群組、pending 檔）的 `until` 早於它的負責包或某個理由的負責包的完成日（到期那天必紅、沒人能修） |
| `ROW_UNTIL_AFTER_OWNERS:` | legacy 列的 `until` 晚於所有負責包的最晚完成日（多出來的寬限，棘輪日後也收不回） |
| `ROW_OWNER_UNKNOWN:` | 列的負責包或 `reasonOwner` 指到的包在 `PACKAGE_DUE` 沒有日期 |
| `ROW_REASONOWNER_STRAY:` | `reasonOwner` 寫了這列沒有的理由 |
| `ROW_WHY_MISSING:` | 覆寫了理由的負責包卻沒寫 `why` |
| `ROW_DELETED_LIVE:` | 刪列但路由還在 |
| `STALE_LEGACY:` | legacy 理由的證據已消失（`STALE_LEGACY:W` 等待 Native、`:R` 讀世界、`:G` 未過閘門、`:N` 無 Native 結果、`:S` 先停掛機在 Web、`:C` 不在 commandRoutes、`:T` 缺白話；`STALE_LEGACY:C4`、`:T` 用於原因碼）：把理由刪掉；理由刪光就必須改 wired |
| `LEGACY_EXPIRED:` | 期限已過仍是 legacy（含 pending 的 Native 檔）。期限用 `TZ=Asia/Taipei` 的日期；測試可用 `G211_TT_TODAY` 注入 |
| `RATCHET_NEW_LEGACY:` | origin/main 沒有的列／群組一開始就是 legacy |
| `RATCHET_LEGACY_UP:` | legacy 列數、欄位群組數、原因碼群組數變多 |
| `RATCHET_UNTIL_LATER:` | 期限比 origin/main 的晚（只能提前；唯一例外是它等的包合法延期，見 `RATCHET_DUE_LATER`） |
| `RATCHET_DUE_LATER:` | `PACKAGE_DUE` 某包的日期比 origin/main 晚，且沒有 `extendedBy`（DECISIONS 決定卡編號） |
| `RATCHET_DUE_EXTENDED_TWICE:` | 同一個包第二次延期（每包最多一次） |
| `RATCHET_REASON_ADDED:` | legacy 理由變多 |
| `RATCHET_DOWNGRADE:` | wired 又改回 legacy |
| `RATCHET_SERVER_ONLY_UP:` | `serverOnly` 動作變多（`command-actions.json` 從 pending 變釘選的那一刻可以一次填入） |
| `RATCHET_WIRED_IN_ALLOWLIST:` | wired 的列在 #276 `handler-native-wait-allowlist.json` 還有 `route[...]` 列 |
| `RATCHET_BASE_MISSING:` | 解析不到 origin/main（CI 要先 `git fetch --no-tags --depth=1 origin main`；不是跳過，是失敗） |
| `PIN_HASH:` | 釘選副本與 manifest 的 sha256 不同（被手改），或 manifest 的 nativeSha 無效 |
| `PIN_MISSING:` | manifest 有、目錄沒有 |
| `PIN_EXTRA:` | 目錄有、manifest 沒有 |
| `PIN_DIFF:` | 設了 `NATIVE_REPO`（`NATIVE_REF` 預設 origin/main）時，副本與 Native 檔不同 |

### A：指令（wired 列）
| 前綴 | 意思 |
|---|---|
| `A1_RESULT:` | 不合法範例沒有 400／422＋`admission:'invalid'`＋範例寫的 code |
| `A1_SQL:` | 不合法範例碰了資料庫（應 0 句） |
| `A2_STATUS:` | 合法範例不是立即 202＋commandId |
| `A2_WRITES:` | 寫入不是正好 1 句（`INSERT IGNORE…; SELECT ROW_COUNT()` 算 1 句） |
| `A2_WORLD_READ:` | 受理途中讀了命令表以外的表（讀世界） |
| `A2_NATIVE_WAIT:` | handler 等了 Native，或 microtask 排空後入口還沒回（假 Native 永遠不回） |
| `A2_ACTION:` | 寫入的 `action` 不是列的 `native`；或 web 列寫了 Native 指令 |
| `A2B_REPLY:` | 同 commandId 重送沒有回同一張收據 |
| `A2B_REWRITE:` | 同 commandId 重送又寫入 |
| `A3_RELAY_BYTES:` | 轉接站轉出的 frame 與收到的不同（或把合法 frame 丟了） |
| `A3_RESULT:` | 頁面沒有把指令結案 |
| `A3_EXTRA_CELL:` | 結果標髒了列的 `cells` 以外的格子（或整頁重畫） |
| `A3_MISSING_CELL:` | 列的 `cells` 有格子結果沒有標髒 |
| `A3_TEXT:` | 拒絕碼畫面沒有中文，或出現 `[A-Z_]{4,}` 英文碼 |
| `A3_UNCERTAIN:` | 結果未定被標成成功／拒絕、顯示不是中文、或頁面自己重送 |
| `A3_DUP:` | 同一結果通知兩次，或舊狀態蓋掉新狀態 |
| `A3_KIND:` | 列的 reasons 有碼不在釘選的 reason-codes.json |
| `A3_NOREASONS:` | `reasons:'auto'` 需要釘選的 `command-actions.json`（TT-N）才能展開 |
| `A3_FETCH:` | 推送處理中發了 fetch |
| `A3_WORLD_READ:` | Web 未送達終態推送途中讀取世界資料；只能沿既有 command producer 推送同 ID 的持久終態 |
| `A4_REFRESH:` | 結果之後 5 個虛擬秒內有 API 讀取（`/api/state`、服務讀取、`/ownership/commands/:id`…），或同一端點被讀兩次（page fixture 的 `IDLE_REPEAT_READ`） |
| `A4_RESULT:` | 頁面沒有收下推來的結果（之後的 0 次讀取不能當證據）。`hunt`（開始掛機）回兩次：CONFIRMED 收據只是已受理（頁面記 ACCEPTED），`arv`＋`closedThrough` 才結案；收據就結案、或到達後沒結案都算這條 |
| `A4_ALLOW:` | 還沒接上的列（legacy）的 A4 舊債名單 `A4_LEGACY_ALLOWLIST` 本身有問題：列已經好了要刪（allow-stale）、過期（allow-expired）、期限寫錯（allow-invalid）；名單只減不增 |
| `A3E_202:` | 過場在 202 時就開始了 |
| `A3E_NO_STAGE:` | 沒有 `command.stage=='travel'` 的結果框卻開了過場（被拒、CONFIRMED、`route` 是 TRAVEL／START／SUPPLY、別的 stage 值） |
| `A3E_STAGE_MISSED:` | `stage:'travel'` 的結果框（ACCEPTED 或 CONFIRMED）到了，過場沒開始 |
| `A3E_REPLAY:` | 同一個指令的過場開了兩次（同框重送、或 stage 框之後的終態框） |
| `A3E_NO_ADAPTER:` | `film:'travel'` 的 wired 列沒有頁面的「過場開始判斷」adapter（`entries.mjs`；不是跳過）；`filmFollow:'phase'` 的列，adapter 沒有 `phase(delta)`（收不了 PHASE／arv） |
| `A3E_PHASE_MISSED:` | 後續旅程：指令已終態（補給那段）之後，Native 推來帶 `stage:'travel'`、`dest.by:'player'` 的 PHASE／arv delta，過場沒開始 |
| `A3E_PHASE_NOSIGNAL:` | 後續旅程：沒有 travel 標記（只有 phase 名 `RETURN_TO_FARM`、或別的 stage 值）卻開了過場——頁面不准看 phase 名開片 |
| `A3E_PHASE_NAMEGATE:` | 後續旅程：標記＋`dest.by:'player'` 在，但 phase 名不是 `RETURN_TO_FARM`（或沒有 phase 名）就不開過場——phase 名仍是開片的必要條件（只禁「單獨靠 phase 名」不夠） |
| `A3E_PHASE_AUTO:` | 後續旅程：標記在、但 `dest.by` 不是 `player`（系統自動補給回程）或沒有 `dest`，卻開了過場 |
| `FIXTURE_ERROR:` | page fixture 沒跑起來（腳本載入失敗、模組被略過、結果框沒送到任何串流）：是夾具問題，不是頁面通過 |
| `ENTRY_MISSING:` | wired 列找不到真入口（W-GATE adapter 還沒補） |

A4 走 #260 的 `scripts/g211-page-fixture.mjs`，情境 `command`（TT-W fix1 加）：真的 dashboard 頁面進遊戲 → 一次按鍵（POST）→ 伺服器在狀態串流推結果框（CONFIRMED、該列第一個拒絕碼、第一個結果未定碼）→ 5 個虛擬秒；之後任何 API 讀取＝`A4_REFRESH:`。頁面在子程序跑（`scripts/g211-tt/run-command-page.mjs`，因為 fixture 的 module 腳本要 `--experimental-vm-modules`）。壞樣本是真的 `app.js` 在記憶體裡改一行，不動 repo 檔。

A3e（過場，中控裁定 2，以及 DECISIONS「g211-plan-fix 待裁 11 件」第 1、2 件）：過場只有**一個**標記 `stage:'travel'`，Native 用兩種載體推它：
1. **結果框**（指令還沒終態）：`command.stage==='travel'` 的結果框，ACCEPTED 或 CONFIRMED 都算。`film:'travel'` 的列：world_map_teleport、hunt／v2 farm 三個入口，以及 `service_enter`（需要移動時；`entryMode` 只是開窗資料，不是信號）。
2. **PHASE／arv delta**（指令已終態的後續旅程）：玩家發起的「先補給再去掛機圖」，補給那段指令已經終態，補完回程由 Native 在 PHASE／arv delta `{ cmd, phase, stage:'travel', dest:{ by, map } }` 帶同一個標記，**只有 `dest.by==='player'` 才播**（系統自動補給回程不播，使用者 10/17 規則）。表上用 `filmFollow:'phase'` 描述這種列（hunt.target、farm.start、travel.town），A3e 對它多跑四種情境（標記＋player 要開、只有 phase 名不開、標記＋system 不開、同一指令不開兩次）。delta 的欄位名是 TT 對 Native 推送的模型（INFERENCE：Native 的 `result-sites.json`／N-RESULT 釘選後以它為準，pending 檔有期限）。
頁面不再看 phase 名 `RETURN_TO_FARM` 開片（`A3E_PHASE_NOSIGNAL:`）。頁面真正的「開始過場」判斷由 `entries.mjs` 的 adapter 提供 `{ accepted(reply), result(command), phase(delta), started() }`；202、`route`、狀態、phase 名、別的 stage 值都不是信號。W-RESULT-b 把頁面開片條件改成這個標記時，在 `entries.mjs` 補 adapter；之前沒有 `film:'travel'` 的 wired 列，所以只有框架自己的壞樣本在跑。

### B：欄位
| 前綴 | 意思 |
|---|---|
| `B1_UNMAPPED:` | Native 欄位鍵不在 `NATIVE_FIELDS` 也不在 `KNOWN_NOT_DRAWN`（或模型路徑沒有 `MODEL_CELLS` 規則） |
| `B1_BOTH:` | 兩邊都有 |
| `B2_RELAY:` | 轉接站沒轉出該欄位的 delta |
| `B2_EXTRA_CELL:` | 推一個欄位標髒了它以外的格子；`KNOWN_NOT_DRAWN` 的鍵標髒了任何格子 |
| `B2_FETCH:` | 套用欄位時發了 fetch |
| `B2_REQUIRED_CELL:` | 技能欄位（sk）推送後沒有標髒必須重畫的格子（skills／jobChange） |
| `B2_SKILL_STATE:` | 技能欄位套用後 derived 狀態不對：缺 reducer 路徑或 skillsReady、基線就露出技能、移除後還留舊別名 |
| `B3_BYTES:` | 最壞值超過單 frame 上限，或整份超過每觀看者上限，或沒量測（pending 的 notify-fields 由 legacy 群組容許未量測） |

### C：原因碼
| 前綴 | 意思 |
|---|---|
| `C1_TEXT:` | 玩家碼沒有中文白話或含英文碼字樣（現況清單釘在 `pins/c1-missing.json`，只減不增） |
| `C3_U4:` | 列的 `replaces[].nativeCode` 不是釘選檔裡的玩家碼 |
| `C4_KIND:` | Native 的 UNCERTAIN／PROGRESS 分類與 Web 兩份（`command-outcome.mjs`、`state-delta.js`）不同；網頁自己產生的碼要列在 `WEB_ONLY_UNCERTAIN` |

C2（Native 每個終態都推 frame）、C5（測試碼不外洩）是 Native 端，TT-N 負責。

## 框架自己的測試與變異
`test-g211-tt-self.mjs`：每個檢查都要「好樣本通過、壞樣本以自己的前綴失敗」。`G211_TT_MUTANT=M<n>` 在記憶體裡削弱一個檢查（`scripts/lib/g211-tt/mutant.mjs` 列表）；`node scripts/g211-tt/mutants.mjs` 逐一執行，要求每個變異都讓 self（或 ratchet／table）測試變紅，0 存活。開跑前先跑一次沒有變異的控制組，控制組不綠就停止、不算任何擊殺；`--only` 選到 0 個變異（例如打錯編號）以非 0 結束且不寫 `completed:true`。回報器自己的測試（`test-g211-tt-mutations.mjs`）只在這之前跑一次，不放進每個變異的套件。

## 不在範圍
W-GATE 通用閘門、`ReasonText` 單一白話函式（W-RESULT）、任何畫面或 handler 行為、#276 允許清單格式。

## legacy 期限規則（稽核 Top10 #1、中控裁定 1）
- 每個 legacy **理由**各有期限＝負責拿掉它的包的預定完成日（`command-table.mjs` 的 `REASON_OWNER`；`waits-native` 跟著列自己的包）。包的日期放 `PACKAGE_DUE`（MASTER-PLAN §5.2 (B) 欄）。
- 列的 `until` ＝ 列負責包與每個理由負責包裡**最晚**的那個，一天不多不少：早於＝`ROW_UNTIL_BEFORE_OWNER:`，晚於＝`ROW_UNTIL_AFTER_OWNERS:`。
- 列可以用 `reasonOwner` 覆寫某個理由的包，必須寫 `why`：RETIRE 列（路由整條刪，所有理由一起消失）與狩獵三列（Native `farm_go` 同交易先停、W-HUNT-a 受理 0 SQL 讀世界：S、R 歸 W-HUNT；G 仍是 W-GATE、N 仍是 N-RESULT）。
- 欄位／原因碼群組與 pending 檔也有負責包，日期不得早於該包。
- `PACKAGE_DUE` 只能提前。包延誤要延後：該包寫 `extendedBy: '<DECISIONS 決定卡>'`，每包一次（`RATCHET_DUE_LATER:`／`RATCHET_DUE_EXTENDED_TWICE:`）；等這個包的列可以跟著延到同一天，不可更晚。
- 日期模擬：`G211_TT_TODAY=2026-10-31 node --test scripts/test-g211-tt-table.mjs scripts/test-g211-tt-ratchet.mjs`；`test-g211-tt-deadlines.mjs` 把 10/31、11/04、11/15 各跑一次，並逐日（10/20–11/30）檢查「列轉紅時，它的所有負責包都已過期」。到期轉紅＝包延誤的訊號，不是規則本身造成的死結。

## `NOT_COMMAND_ROUTES`（不是指令的路由）與欠債
程式的 POST／PUT 路由，每一條都要有人說清楚是什麼：是指令就要有表上的列；不是指令就列進 `scripts/g211-tt/registers.mjs` 的 `NOT_COMMAND_ROUTES`（`key`＝`route-scan.mjs` 的 `routeKey`，`why`＝理由）。`queues` 是**量出來**的：路由的程式走到 Native 指令佇列，項目就必須寫 `queues:true`（`NOT_COMMAND_QUEUES:`）；寫了卻沒走到＝`STALE_LEGACY:Q`。`queues:true` 是欠債（指令路由沒有列）：要有 `owner` 與 `until`（不得早於負責包），走棘輪（新增＝`RATCHET_NEW_LEGACY:queues:<路徑>`、期限只能提前、到期＝`LEGACY_EXPIRED:queues:<路徑>`）。欠債原本四筆（fix2 量出 `POST /api/characters`、`POST /api/social/voice`；fix3 量出 `POST regex:…/agent/(autonomy|farm)` 與 `ANY /api/state`）。`ANY /api/state` 已不是欠債（現行項目沒有 `queues:true`，掃描量不到佇列）；W-GATE Q6（DECISIONS 2026-10-21）裁定建角與管理是**伺服器來源**、不是玩家指令，所以這兩條改寫 `serverSource:<SERVER_SOURCES id>`：路由在閘門裡綁定那一個來源（`route-table.mjs` 的 `NON_COMMAND_ROUTES` 帶同一個 `serverSource`），請求內只能寫該來源的動作、其他一律 `COMMAND_WRITE_UNGRANTED`（這句只在 enforce 模式成立；預設 log 模式＝Q5 觀察窗既有行為，非本來源動作記 `wouldRefuse` 後照樣發授權）；它不是欠債，剩下的「伺服器自己組指令」債留在 `SERVER_SOURCES` 自己的負責包與期限（`test-g211-server-sources.mjs`）。`serverSource` 一個來源只准一條路由，不能和 `queues:true`／`reviewedSinks` 並用；行為證據 `scripts/test-g211-wgate-server-source-routes.mjs`。剩下的欠債只有 `POST /api/social/voice`（Q6：語音上傳＝J3 指令列）。欠債也跟著負責包的一次性展延（棘輪的 `followsExtension`）：包依決定卡延後時，欠債的 `until` 可以跟到同一天，不可更晚（快照記 `packs`）。

## Q1 與 origin/main
Q1（`commandRoutes`／`ownershipActions` 與 `a91d7cba6` 逐字相同）證明「把清單搬進表」沒改行為，只在 origin/main 還沒有指令表時比；表進 main 之後，列數與集合由棘輪管（legacy 只減、新列必須 wired、活路由不准刪列），新增一列不需要改測試（審查 m1）。

## 部署範圍
`command-table.mjs` 被 `item-action-admission.mjs` 與 `dashboard.mjs` import（也列入 `web-runtime-source-policy.mjs` 的匯入清單）：正式機逐檔部署時這三個檔要同一批，只換其中一個會 import 失敗。其他檔案只是測試與文件。

## 多動作路由的 F 編號
flow-registry 對一條路由只放一個 F（「主要那個」，flow-registry.md）。指令表是逐動作 F 的真相：列的 `flow` 是這個動作自己的 F；它與登記表那條路由的 F 不同時，列用 `registryFlow` 寫出登記表放的是哪一個（例：`item.equip` F031 → `registryFlow:'F030'`；服務類 14 列 → `'F105'`）。`ROW_FLOW:` 兩邊對（字面與正規式列都比），`ROW_FLOW_UNKNOWN:` 擋不存在的 F，`ROW_REGISTRYFLOW_STRAY:` 擋多餘的 `registryFlow`。

## 原廠對照（★原廠優先；對照 clif_parse／packet_db）
原廠基準：rAthena 伺服器本體（Native）的封包分派表。出處取自本機 Native 快照 `E:\codex-task-data\astra-poll500-run\native-main\src\map\`（行號可能與 2ffb71b 差幾十行，審查稿 AUDIT 引的是 2ffb71b 的行號；函式名一致）。

| 項目 | 原廠怎麼做（出處） | 本專案指令表怎麼對應／為什麼不能完全照做 | 為什麼這樣是唯一解 |
|---|---|---|---|
| 單一登記表 | 每個封包一列：`parseable_packet(cmd, length, func, 欄位偏移…)`（`clif_packetdb.hpp:7-8`，例 `:24` 的 `0x0072 → clif_parse_WantToConnection`）；收進 `packet_db[cmd]`（`packetdb_addpacket`）。新增功能＝表上加一列 | **照做**：`COMMAND_TABLE` 一列＝一個玩家動作（路徑＋`match` 判別＝封包號；`native`＝處理函式；`cells`＝回包要改的格子）。`commandRoutes`／`ownershipActions` 都從它算（Q1），不另存第二份 | — |
| 沒登記就拒絕 | `clif_parse` 查 `packet_db[cmd].len==0` → 斷線（`clif.cpp:25787-25814`），封包表本身就是分派；`clif_packetdb.hpp:7-8,24` 登記處理函式 | **W-GATE 照做**：`command-table` 分派玩家指令，沒登記＝不存在（HTTP 404）。TT-W 現在只有清單抽取與盡力而為的靜態提醒，六種漏網已記 TODO，不宣稱等同執行期保證 | 不另設計靜態防線；HTTP 用 404 而非封包斷線，表格分派原則不變。W-GATE 尚未實作，保證尚未成立 |
| 先檢查再執行 | 長度不夠或格式不對在進處理函式前就丟（`clif.cpp:25833-25840`）；沒登入／不在地圖上的封包不進函式（`:25848-25859`）；忙碌時處理函式內 `clif_msg(MSI_BUSY)` 直接拒絕（`clif.cpp:12098`，`clif_parse_UseItem`） | 對應 A1（受理前拒絕 0 SQL）、A2（1 句寫入、不讀世界、不等 Native）與 `entry.gate`（W-GATE 通用閘門，目前全是 `legacy`＝`not-gated`） | 一樣的順序，只是檢查器在 CI、閘門在 W-GATE |
| 一個請求一個結果封包 | 成功失敗同一包：`clif_useitemack(sd, index, amount, ok)`（`clif.cpp:4475`），失敗也補一個空 ack 免得客戶端卡住（`:12114`） | 本專案 HTTP 回 202（受理）＋之後由 Native 推 `t=command` 結果框（帶 commandId、原因碼、新值）；A3 檢查結果框的位元組、格子、白話、重複 | 瀏覽器⇄轉接站⇄Native 是三段非同步、多分頁、可重啟，所以請求端只能受理；結果框＝原廠的 ack 封包，不是第二套 |
| 過場（讀取畫面）何時開始 | 伺服器送出換圖封包 `clif_changemap`（`clif.cpp:2157`）時客戶端才進讀取畫面，不是按鍵或封包 ACK 時；信號只有這一種封包，不管是哪個動作觸發的（走路、傳送、使用道具換圖） | **照做**（中控裁定 2、「待裁 11 件」第 1、2 件）：只有一個標記 `stage:'travel'`，由 Native 說「現在要走」。載體兩種：指令未終態＝結果框的 `command.stage`；指令已終態的後續旅程（玩家發起的先補給再去掛機圖，補完回程）＝PHASE／arv delta 帶同一個標記且 `dest.by:'player'`。`film:'travel'` 的列（含 service_enter 需移動時）、`filmFollow:'phase'` 的列；202、`route`、狀態、phase 名、別的 stage 值、系統自動補給都不是信號（A3e） | 伺服器代管掛機：按「去掛機」不一定立刻換圖（可能先等冷卻、先補給、同圖直接開始），補給完成的回程也不是玩家按鍵的當下，所以信號只能是 Native 說「現在要走」的那個標記；原廠的 `clif_changemap` 也只有一個封包，我們多一個載體只是因為指令與旅程在伺服器代管下會分開結案 |
| 一個動作一個封包號 | 每個動作各有封包號與處理函式 | 通用 ownership 路由是一個 URL、`action` 在 body：多列共用一條路由，登記表（#260）對一條路由只放一個 F（「主要那個」）。逐動作的 F 由指令表負責：列的 `flow`＝動作自己的 F，`registryFlow`＝登記表放的那個，兩邊都檢查 | 網頁客戶端用同一條 URL 送多種動作（W-GATE 之前沒辦法拆路由）；拆路由是 W-GATE 的事，不是 TT 的事 |
| 過渡狀態與期限 | 原廠沒有（沒有「舊做法」並存） | `legacy` 列＋每個理由各有期限（負責拿掉它的包）＋棘輪（只減不增、期限只能提前、延期一次且要決定卡） | 分段上線（web→both→native，D12/D13）讓新舊並存；期限不跟負責包綁就會有必定到期的死結（稽核 Top10 #1） |
| 表的測試 | 原廠沒有自動化的「每封包一列」契約測試，靠客戶端與人工 | 指令表每列自動跑 A/B/C 檢查；框架自己有壞樣本與變異測試 | 瀏覽器、轉接站、Native 各自出版會漂移（14 份白話表、3 份未定清單）；原廠是單一客戶端＋單一伺服器同版 |

2026-10-21 中控裁定取代先前「只能用 CI 掃描」「讀不懂必紅」的說法：掃描不是唯一解，也不是原廠保證；表格分派交 W-GATE，TT-W 不擴大範圍。
