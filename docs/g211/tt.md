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
- `scripts/lib/g211-tt/deadlines.mjs`（期限規則：每個理由的負責包、列的 `until` 取最晚、早於負責包＝紅）、`command-page.mjs`＋`scripts/g211-tt/run-command-page.mjs`（A4 的 page fixture 子程序）。
- `scripts/lib/g211-tt/`：`runner`（A／B／C 檢查）、`table-model`（列完整性、legacy 證據、#260 路由登記對照）、`ratchet`、`pins`、`base-ref`（取 origin/main）、`page`（真 state-delta／state-apply 在 node:vm）、`memory-db`、`dashboard-slice`、`reason-text`、`c1-measure`、`mutant`。
- 測試：`scripts/test-g211-tt-{self,table,commands,fields,reasons,ratchet,deadlines}.mjs`；`npm run test:g211-tt`（已掛在 `test:g211-notify` 後面，所以 CI 與 localci 都會跑）。

## 怎麼加一列
1. 在 `command-table.mjs` 的 `COMMAND_TABLE` 加一列（欄位見檔頭；新列**必須** `status: 'wired'`，棘輪不收新的 legacy）。
2. 在 `command-examples.mjs` 加同 `id` 的範例。
3. 沒加列就改了路由：`ROW_MISSING`（程式→表）、`ROW_ORPHAN`（表→程式）、`ROW_FLOW`（F 編號對不上登記表）會紅（#260 已在 main，三項都啟用）。同一條路由有多個動作時看下面「多動作路由的 F 編號」。
4. `wired` 列要有真入口（`entry.gate`＝W-GATE）、`native` 動作在釘選的 `command-actions.json`、`cells` 是 `StateApply.CELLS` 的名字、`reasons` 是 `'auto'` 或明列子集。

## 怎麼把一列從 legacy 改成 wired
刪掉該列的 `legacy`、`until`，改 `status: 'wired'`，`entry: { gate: true }`，補範例的 `push`（Native 回的 `receipt`、`f`、`target`）。跑 `npm run test:g211-tt`：第一次的 FAIL 輸出就是「改前 FAIL」證據（例：`A2_NATIVE_WAIT:`、`A3_TEXT:`、`RATCHET_WIRED_IN_ALLOWLIST:`），實作到全綠。**同一個 PR 要刪 #276 允許清單對應的列**，兩邊一起過才綠。

## 檢查與失敗前綴
`legacy` 列只跑「列完整性」與「理由證據」；`wired` 列跑全套。失敗行一律以固定前綴開頭，其他錯誤（`ANCHOR:`、TypeError）是框架／夾具的 bug，不是判決。

### 列與棘輪
| 前綴 | 意思 |
|---|---|
| `ROW_INCOMPLETE:` | 必填欄缺、owner／cell 不認識、範例不足（<1 合法、<2 不合法）、wired 卻帶 legacy 欄 |
| `ROW_MISSING:` | 路由是玩家指令路由（`isPlayerCommandRoute` 為真）但表上沒有列（#260 flow-registry 對照） |
| `ROW_ORPHAN:` | 表上的列在 flow-registry 找不到路由 |
| `ROW_FLOW:` | 列的 F 編號（`registryFlow ?? flow`）與 flow-registry 對該路由（字面或正規式列）的 `flow` 不一致，或 registry 填 UNTRIAGED |
| `ROW_FLOW_UNKNOWN:` | 列的 `flow` 不是 flow-registry `flows` 清單裡的 F 編號 |
| `ROW_REGISTRYFLOW_STRAY:` | `registryFlow` 與列自己的 `flow` 相同，或同一路由沒有其他列共用它（多餘的欄位） |
| `ROW_FILM:` | `film` 不是 `travel` 或 `null`，或 web 列帶了 `film` |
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
| `A4_REFRESH:` | 結果之後 5 個虛擬秒內有 API 讀取（`/api/state`、服務讀取、`/ownership/commands/:id`…），或同一端點被讀兩次（page fixture 的 `IDLE_REPEAT_READ`） |
| `A4_RESULT:` | 頁面沒有收下推來的結果（之後的 0 次讀取不能當證據） |
| `A3E_202:` | 過場在 202 時就開始了 |
| `A3E_NO_STAGE:` | 沒有 `command.stage=='travel'` 的結果框卻開了過場（被拒、CONFIRMED、`route` 是 TRAVEL／START／SUPPLY、別的 stage 值） |
| `A3E_STAGE_MISSED:` | `stage:'travel'` 的結果框（ACCEPTED 或 CONFIRMED）到了，過場沒開始 |
| `A3E_REPLAY:` | 同一個指令的過場開了兩次（同框重送、或 stage 框之後的終態框） |
| `A3E_NO_ADAPTER:` | `film:'travel'` 的 wired 列沒有頁面的「過場開始判斷」adapter（`entries.mjs`；不是跳過） |
| `FIXTURE_ERROR:` | page fixture 沒跑起來（腳本載入失敗、模組被略過、結果框沒送到任何串流）：是夾具問題，不是頁面通過 |
| `ENTRY_MISSING:` | wired 列找不到真入口（W-GATE adapter 還沒補） |

A4 走 #260 的 `scripts/g211-page-fixture.mjs`，情境 `command`（TT-W fix1 加）：真的 dashboard 頁面進遊戲 → 一次按鍵（POST）→ 伺服器在狀態串流推結果框（CONFIRMED、該列第一個拒絕碼、第一個結果未定碼）→ 5 個虛擬秒；之後任何 API 讀取＝`A4_REFRESH:`。頁面在子程序跑（`scripts/g211-tt/run-command-page.mjs`，因為 fixture 的 module 腳本要 `--experimental-vm-modules`）。壞樣本是真的 `app.js` 在記憶體裡改一行，不動 repo 檔。

A3e（過場，中控裁定 2）：`film:'travel'` 的列（world_map_teleport 與 hunt／v2 farm 三個入口）只認「Native 推來、`command.stage==='travel'` 的那一個結果框」。頁面真正的「開始過場」判斷由 `entries.mjs` 的 adapter 提供 `{ accepted(reply), result(command), started() }`；202、`route`、狀態、phase、別的 stage 值都不是信號。W-RESULT-b 把頁面開片條件改成 stage 時，在 `entries.mjs` 補 adapter；之前沒有 `film:'travel'` 的 wired 列，所以只有框架自己的壞樣本在跑。

### B：欄位
| 前綴 | 意思 |
|---|---|
| `B1_UNMAPPED:` | Native 欄位鍵不在 `NATIVE_FIELDS` 也不在 `KNOWN_NOT_DRAWN`（或模型路徑沒有 `MODEL_CELLS` 規則） |
| `B1_BOTH:` | 兩邊都有 |
| `B2_RELAY:` | 轉接站沒轉出該欄位的 delta |
| `B2_EXTRA_CELL:` | 推一個欄位標髒了它以外的格子；`KNOWN_NOT_DRAWN` 的鍵標髒了任何格子 |
| `B2_FETCH:` | 套用欄位時發了 fetch |
| `B3_BYTES:` | 最壞值超過單 frame 上限，或整份超過每觀看者上限，或沒量測（pending 的 notify-fields 由 legacy 群組容許未量測） |

### C：原因碼
| 前綴 | 意思 |
|---|---|
| `C1_TEXT:` | 玩家碼沒有中文白話或含英文碼字樣（現況清單釘在 `pins/c1-missing.json`，只減不增） |
| `C3_U4:` | 列的 `replaces[].nativeCode` 不是釘選檔裡的玩家碼 |
| `C4_KIND:` | Native 的 UNCERTAIN／PROGRESS 分類與 Web 兩份（`command-outcome.mjs`、`state-delta.js`）不同；網頁自己產生的碼要列在 `WEB_ONLY_UNCERTAIN` |

C2（Native 每個終態都推 frame）、C5（測試碼不外洩）是 Native 端，TT-N 負責。

## 框架自己的測試與變異
`test-g211-tt-self.mjs`：每個檢查都要「好樣本通過、壞樣本以自己的前綴失敗」。`G211_TT_MUTANT=M<n>` 在記憶體裡削弱一個檢查（`scripts/lib/g211-tt/mutant.mjs` 列表）；`node scripts/g211-tt/mutants.mjs` 逐一執行，要求每個變異都讓 self（或 ratchet／table）測試變紅，0 存活。

## 不在範圍
W-GATE 通用閘門、`ReasonText` 單一白話函式（W-RESULT）、任何畫面或 handler 行為、#276 允許清單格式。

## legacy 期限規則（稽核 Top10 #1、中控裁定 1）
- 每個 legacy **理由**各有期限＝負責拿掉它的包的預定完成日（`command-table.mjs` 的 `REASON_OWNER`；`waits-native` 跟著列自己的包）。包的日期放 `PACKAGE_DUE`（MASTER-PLAN §5.2 (B) 欄）。
- 列的 `until` ＝ 列負責包與每個理由負責包裡**最晚**的那個，一天不多不少：早於＝`ROW_UNTIL_BEFORE_OWNER:`，晚於＝`ROW_UNTIL_AFTER_OWNERS:`。
- 列可以用 `reasonOwner` 覆寫某個理由的包，必須寫 `why`：RETIRE 列（路由整條刪，所有理由一起消失）與狩獵三列（Native `farm_go` 同交易先停、W-HUNT-a 受理 0 SQL 讀世界：S、R 歸 W-HUNT；G 仍是 W-GATE、N 仍是 N-RESULT）。
- 欄位／原因碼群組與 pending 檔也有負責包，日期不得早於該包。
- `PACKAGE_DUE` 只能提前。包延誤要延後：該包寫 `extendedBy: '<DECISIONS 決定卡>'`，每包一次（`RATCHET_DUE_LATER:`／`RATCHET_DUE_EXTENDED_TWICE:`）；等這個包的列可以跟著延到同一天，不可更晚。
- 日期模擬：`G211_TT_TODAY=2026-10-31 node --test scripts/test-g211-tt-table.mjs scripts/test-g211-tt-ratchet.mjs`；`test-g211-tt-deadlines.mjs` 把 10/31、11/04、11/15 各跑一次，並逐日（10/20–11/30）檢查「列轉紅時，它的所有負責包都已過期」。到期轉紅＝包延誤的訊號，不是規則本身造成的死結。

## 多動作路由的 F 編號
flow-registry 對一條路由只放一個 F（「主要那個」，flow-registry.md）。指令表是逐動作 F 的真相：列的 `flow` 是這個動作自己的 F；它與登記表那條路由的 F 不同時，列用 `registryFlow` 寫出登記表放的是哪一個（例：`item.equip` F031 → `registryFlow:'F030'`；服務類 14 列 → `'F105'`）。`ROW_FLOW:` 兩邊對（字面與正規式列都比），`ROW_FLOW_UNKNOWN:` 擋不存在的 F，`ROW_REGISTRYFLOW_STRAY:` 擋多餘的 `registryFlow`。
