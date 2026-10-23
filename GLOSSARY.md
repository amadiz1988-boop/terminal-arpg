# 鬼島傳說 Web 詞彙表

範圍：terminal-arpg 的玩家用語、觀看端與指令／推送邊界。設計／目標不等於已實作或已部署；內碼只供維護者，不上玩家畫面。中控流程另見 `E:/codex-task-data/g211-tools/GLOSSARY.md`，Native 內部語意見 ghost-island-rathena 的根目錄詞表。
Web 相對來源根目錄：`C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg`，來源 HEAD `a37df33d22582338a4bdb35c8a125abc3d28df40`；外部來源列絕對路徑。_Avoid_ 是用語建議，不改程式識別字。

## Language

**Web**：觀察 Native 狀態並下指令的客戶端，不是遊戲規則或即時世界的第二個權威。
_Avoid_：Web 遊戲引擎、Web 推測角色行為。
出處：`README.md:3`，原文：「Web 只觀察並下指令」。

**Native**：本專案 rAthena fork 的遊戲端，負責遊戲邏輯；Web 即時狀態以 Native 推送為準。
_Avoid_：DB 快照＝即時世界、瀏覽器原生通知。
出處：`README.md:3`，原文：「遊戲邏輯在 Native」；`E:/codex-task-data/g211-roadmap/DECISIONS.md:215`：「即時狀態只以 Native 推送（seq／epoch）為準」。

**PA（persistent agent／SERVER_AGENT）**：Native 中不登出的常駐角色，目前執行玩家意圖，並非已實作自主生活的 AI。
_Avoid_：Life Director 已上線、OpenKore worker。
出處：`README.md:3`、`docs/CURRENT_STATUS.md:9`，原文摘錄：「persistent agent／SERVER_AGENT」「PA 是不登出的常駐角色」；`E:/codex-task-data/g211-feature-map/FEATURES.md:183`：「常駐執行玩家意圖」。

**常駐欄位（resident）**：表示 Native 常駐可用性的 PHASE 群組布林值，不等於 PA 類型、正在掛機或 Web 正連線。
_Avoid_：resident＝掛機中／玩家在線／SERVER_AGENT。
出處：`docs/g211/native-contract/notify-fields.json:263`–`266`，原文摘錄：「resident」「PHASE」「bool」。

**測試旗標（is_test）**：帳號測試旗標，與 rAthena 群組分開；TEST_PLAYER 可為群組 0 的一般 Player。
_Avoid_：測試帳號＝GM、旗標自動保證全經濟隔離。
出處：`docs/project-control/canonical-test-identities.md:16`、`:24`、`:27`，原文摘錄：「0，Player | 1」「web_account_flags.is_test」「尚未證明交易或市場存在硬隔離」。

**刪除角色／放棄主控權**：產品「刪除角色」指永久放棄主控權、保留資料並轉為 FREE_AGENT，帳號終身一次且不可取回。
_Avoid_：SQL DELETE、暫時託管、可撤回。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:182`，原文：「帳號終身一次、不可取回、不刪資料」。

**FREE_AGENT**：放棄主控權後保留資料的角色歸屬結果；世界接管與自主行動尚未開發。
_Avoid_：角色已刪除、世界自主 AI 已完成。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:182`，原文：「角色變 FREE_AGENT 留在世界」「世界接管尚未開發」。

**掛機中**：三個玩家標籤之一，現行 renderer 在 running 為真且通過較優先待機／補給條件後，將 AUTO_FARM 顯示為掛機中。
_Avoid_：所有 FARM_*／running=true 一律掛機中。
出處：`ops/ro-stack/dashboard/app.js:6435`–`6445`，原文：「if (phase === 'AUTO_FARM') return '掛機中'」。

**補給中**：三個玩家標籤之一，產品補給指回世界樹買藥與存倉；Web 將既有補給細相位／stage 投影為此標籤。
_Avoid_：背包維護、回普隆德拉、自動販售。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:192`，原文：「回世界樹買藥＋存倉」「只存倉、不販售」；`ops/ro-stack/dashboard/app.js:6424`–`6446`。

**待機中**：三個玩家標籤之一，涵蓋多種不顯示掛機／補給的情況，不等於離線或單一 IDLE 內碼。
_Avoid_：離線、收到 gone 即待機、待機只有 IDLE。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:191`，原文：「『待機中』不等於離線」；`ops/ro-stack/dashboard/app.js:6436`–`6446`。

**IDLE（角色 phase）**：內部角色行為 phase 值，也是三態收攏設計保留值；玩家標籤仍依完整投影判斷，不直接顯示內碼。
_Avoid_：待機中的唯一來源、與傳送 UI 的 IDLE 混用。
出處：`docs/CURRENT_STATUS.md:17`，原文：「AUTO_FARM／SUPPLY／IDLE」；`ops/ro-stack/dashboard/app.js:6443`–`6446`。

**AUTO_FARM**：角色行為 phase 的掛機識別值；renderer 仍先判 running、補給及死亡等條件，再決定標籤。
_Avoid_：與所有 FARM_* 互換、直接公開英文內碼。
出處：`ops/ro-stack/dashboard/app.js:6436`–`6445`，原文摘錄：「if (supplyActive) return '補給中'」「if (phase === 'AUTO_FARM') return '掛機中'」。

**gone**：Native 目前不可觀察該角色的可用性事件，不代表停止掛機，也不是 SSE 斷線；最新處理不覆寫既有行為。
_Avoid_：gone＝待機／OFFLINE／停止。
出處：`docs/CURRENT_STATUS.md:17`，原文：「不表示角色停止」；`ops/ro-stack/dashboard/state-delta.js:359`–`369`：「Availability is not behavior」。

**世界樹**：`g8l_hub` 的服務入口與補給的家；頁籤歷史 id `quests` 不表示產品仍做任務。
_Avoid_：任務頁、Saved Town、普隆德拉補給主城。
出處：`docs/project-control/agents-world-tree-services.md:3`，原文摘錄：「g8l_hub」；`E:/codex-task-data/g211-feature-map/FEATURES.md:185`、`:187`：「內部 id 是 quests」「補給的家是世界樹」。

**彩虹橋**：世界地圖傳送畫面，不是傳送道具。
_Avoid_：彩虹橋道具、受理即抵達。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:186`，原文：「『彩虹橋』＝世界地圖傳送畫面」。

**海姆達爾過場**：傳送影片呈現，不是 NPC 功能；依 Native 結果的 travel 階段啟動，不能以 HTTP 202 當播放信號。
_Avoid_：海姆達爾 NPC、202 即播、跳過影片等於取消 Native 行為。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:186`，原文：「傳送過場影片（不是 NPC 功能）」；`ops/ro-stack/command-table.mjs:21`–`26`：「command.stage === 'travel'」「never the 202」。

**統推**：「統一指令與結果推送協定」（Unified Command & Push Protocol）的簡稱，指 M1～M6 共用機制，不表示全面遷移已完成。
_Avoid_：任意 SSE、每功能自做一套、拆檔重構的統稱。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:579`，原文：「M1～M6 共用機制正式名稱『統一指令與結果推送協定』」。

**統推 M1（結果直推）**：由 Native 直接推送指令結果的共用機制，不是拆檔 M1。
_Avoid_：裸寫 M1、受理即成功、重連重播舊結果。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`，原文：「M1 結果直推」；`E:/codex-task-data/g211-roadmap/MASTER-PLAN.md:290`：「t=command frame」。

**統推 M2（通用指令閘門）**：以共用指令表及 session 能力快取承接准入／分派，目標移除 handler 讀世界，規則仍由 Native 判斷。
_Avoid_：每功能新路由、Web 代判遊戲規則、與拆檔 M2 混用。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`，原文：「M2 通用指令閘門」；`E:/codex-task-data/g211-roadmap/MASTER-PLAN.md:295`：「拿掉 handler 讀世界」。

**統推 M3（通用欄位推送）**：由共同欄位表與路徑送出 Native 變動欄位，更新 Web 對應格子。
_Avoid_：收到提示再 GET、與拆檔 M3 混用。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`，原文：「M3 通用欄位推送」；`E:/codex-task-data/g211-roadmap/MASTER-PLAN.md:298`：「收據帶值；notify-fields.json 重產」。

**統推 M4（轉接站純轉送）**：將轉接站收薄為驗證與轉送、不擁有功能邏輯的共用機制目標。
_Avoid_：自行補送或判遊戲規則、與拆檔 M4 混用。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`、`:216`，原文摘錄：「M4 轉接站純轉送」「不在 handler 內讀世界或等 Native」。

**統推 M5（冷啟動只讀一次）**：連線冷啟動讀一次，後續依有界 session 能力快取與 Native 推送，不在指令熱路徑再讀 DB。
_Avoid_：每次指令／full 都讀 DB、未知狀態靠猜。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`，原文：「M5 冷啟動只讀一次」；`ops/ro-stack/session-capability-cache.mjs:3`–`9`：「Read once when the session connects」。

**統推 M6（通用准入／上限）**：將共用准入與有界容量限制套用至路由的機制，與 M2 分派協作。
_Avoid_：無界排隊、與拆檔 M6 混用。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`，原文：「M6 通用准入／上限」；`E:/codex-task-data/g211-roadmap/MASTER-PLAN.md:301`：「有界表工具」。

**轉接站**：Native 與觀看端間的轉送層，目標只驗證、扇出並維持每觀看者有界佇列，不自行讀世界、等 Native 或重試補送。
_Avoid_：第二個遊戲伺服器、無限保留待送結果。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:215`–`217`，原文摘錄：「每觀看者有界佇列」「受理立即回應，結果由推送帶回」。

**Native 推送**：Native 變更主動經 TCP hub 到 Web，再由 SSE 更新 browser；不是瀏覽器系統推播。
_Avoid_：輪詢、通知後 GET、手機系統通知。
出處：`docs/g211/notify-wire-protocol.md:3`–`6`、`:93`，原文摘錄：「TCP hub」「Web → browser」；`docs/control/G211_PUSH_PRINCIPLES.md:5`：「不是瀏覽器推播通知」。

**full**：即時熱欄位權威基線，重建鏡像；背包另有例外，map-change full 未帶 inv.d 表示格集合不變，不是清空背包或重讀 DB。
_Avoid_：整個 DB 快照、每次必帶所有背包格。
出處：`docs/g211/notify-wire-protocol.md:47`、`:105`–`111`，原文摘錄：「complete hot-field set」「slot set unchanged」「never start another API read」。

**delta**：只承載變更欄位、依欄位合約合併的推送；漏欄不等於清值。
_Avoid_：漏欄全部清空、每次覆蓋整份狀態。
出處：`docs/g211/notify-wire-protocol.md:47`、`:55`、`:59`，原文摘錄：「only changed fields」「n=0 removes the slot」「an unrelated delta without it preserves the value」。

**epoch**：每次 map-server 執行的 runtime_instance_id，重啟後改變，用以區隔推送執行期。
_Avoid_：角色版本號、HTTP session。
出處：`docs/g211/notify-wire-protocol.md:50`，原文：「Per map-server run (runtime_instance_id). Changes on restart.」。

**seq**：同角色、同 epoch 的推送序號；full／delta／gone 都各占一個，新 epoch 重算。
_Avoid_：全服序號、commandId、closedThrough。
出處：`docs/g211/notify-wire-protocol.md:51`，原文：「Every full, delta and gone consumes a seq」。

**commandId**：關聯一次玩家指令與結果的 UUID，也是綁定帳號、角色及 payload hash 的冪等識別之一。
_Avoid_：與 seq 互換、換 payload 沿用同 id、逾時自動換 id 重送。
出處：`ops/ro-stack/command-admission.mjs:1`–`10`、`ops/ro-stack/command-request-intent.mjs:14`–`19`，原文摘錄：「commandId」「accountId」「charId」「stable(body)」。

**HTTP 202（受理）**：僅表示 Web 受理／排隊，不是 Native 已完成或已抵達，後續依推送結果判斷。
_Avoid_：202＝CONFIRMED／成功、202 即播過場。
出處：`docs/testing/TEST_TOOL_MANUAL.md:16`，原文：「HTTP 202 僅表示排隊」；`ops/ro-stack/command-table.mjs:23`：「never the 202」。

**CONFIRMED**：對應 commandId 的指令確認結果，並非角色狀態或完整玩家流程驗收 PASS。
_Avoid_：掛機狀態、HTTP 202 同義詞、單一結果證成整流程。
出處：`ops/ro-stack/dashboard/command-outcome.mjs:11`–`13`，原文：「if (status === 'CONFIRMED') return 'CONFIRMED'」；`docs/testing/TEST_TOOL_MANUAL.md:16`。

**REJECTED**：指令拒絕結果分類；Web outcome 也會將 ABANDONED 及部分 FAILED／CANCELLED 投影為 REJECTED，不與 raw status 完全一對一。
_Avoid_：TCP 容量 REJECT、QUARANTINED、逾時即拒絕。
出處：`ops/ro-stack/dashboard/command-outcome.mjs:14`–`15`，原文：「status === 'REJECTED' || status === 'ABANDONED'」「UNCERTAIN_REASONS.has(reason)」。

**QUARANTINED**：內部 ownership／runtime 隔離狀態，有受限管理恢復路徑；不是玩家第四狀態或指令 outcome。
_Avoid_：玩家「隔離中」、CONFIRMED／REJECTED 的第三種結果。
出處：`ops/ro-stack/dashboard/admin-quarantine-recovery.mjs:107`–`109`，原文摘錄：「QUARANTINED」；`docs/CURRENT_STATUS.md:15`：「內部狀態（隔離、服務中、不常駐等）不外露」。

**standbyReason**：Native 當前記憶體待機原因，Web 轉為白話，未知碼不顯示；不是最後 arv 歷史結果。
_Avoid_：從最後失敗猜現在原因、直接顯示英文碼。
出處：`docs/g211/notify-wire-protocol.md:59`，原文：「Unknown codes are not shown」「arv remains the last outcome, not current state」。

**fixture**：需帶情境的測試身分、前置資料或模擬伺服器／memory／page 替身；成功只證明其範圍，不等於玩家流程 PASS。
_Avoid_：fixture PASS＝正式玩家驗收、泛稱而不說類型。
出處：`docs/project-control/canonical-test-identities.md:7`，原文：「Fixture 與診斷成功不得計入 Player-flow PASS」；`docs/testing/TEST_TOOL_MANUAL.md:9`–`13`。

**Event Ledger（掛機統計事件帳）**：限定指掛機統計的權威事件聚合與 session 起訖來源，不用來覆蓋即時行為；其他 ledger 需另加上下文。
_Avoid_：唯一全域 ledger、統計帳＝現在掛機狀態。
出處：`ops/ro-stack/dashboard.mjs:2305`–`2311`，原文摘錄：「FARM_SESSION_STARTED / FARM_SESSION_STOPPED」「authoritative Event Ledger aggregates」；`docs/CURRENT_STATUS.md:152`。

**指令表**：command-table.mjs 的共用指令登記常數；legacy／wired 列分開看，表存在不等於通用分派已全面完成。
_Avoid_：TT-W 完成＝全部統推、command.abandon＝放棄角色。
出處：`ops/ro-stack/command-table.mjs:6`–`14`、`:32`–`34`，原文摘錄：「Pure data」「wired」「legacy」「closes delivery, not gameplay」；`docs/g211/tt.md:3`。

**拆檔 M12**：PA 拆檔 M11 之後，以 clangd 索引重建架構檢查的後續階段；此名稱不屬統推，也不表示檢查已完成。
_Avoid_：統推 M12、現行工具已支援 stage M12。
出處：`E:/codex-task-data/g211-roadmap/REFACTOR-TRACKER.csv:38`；`E:/codex-task-data/g211-roadmap/DECISIONS.md:1128`、`:1135`。

**欄位推送表**：Native 產生、Web 釘選的 notify-fields.json，定義欄位、群組與形狀；Web 並非所有已知欄位都繪製。
_Avoid_：手改產生檔、Web 自創 Native 合約、表中皆須上畫面。
出處：`docs/g211/native-contract/notify-fields.json:255`–`268`，原文摘錄：「PHASE」「shape」；`docs/g211/tt.md:18`：「不准手改」；`ops/ro-stack/dashboard/state-apply.js:160`。

**原因碼表／白話表**：Native reason-codes.json 決定分類，Web reason-text.json 管理玩家白話；standby-reasons 是 Web 推導索引，不是 Native 原生表本身。
_Avoid_：英文碼直接當文案、混同原始表與推導索引。
出處：`docs/g211/reason-text.md:3`、`:7`–`8`、`:14`–`16`，原文摘錄：「畫面不外露英文代碼」；`docs/g211/tt.md:19`：「由 Web 腳本從 Native 原始碼推出」。

## Relationships

**角色與觀看端**：關網頁不等於停 PA；resident、ownership、runtime phase 與 Web 連線是不同維度，連線問題不新增角色狀態。
出處：`README.md:7`、`ops/ro-stack/dashboard.mjs:2704`–`2708`；`docs/CURRENT_STATUS.md:15`，原文：「連線問題是連線提示，不是角色狀態」。

**三標籤與內碼**：renderer 先判 activeTask／!running→待機，再判未列入 phase 或死亡類 supplyPhase→待機；其餘補給條件先於 AUTO_FARM→掛機，最後依 supplyCycle.stage→補給或待機，不能只看字首。
出處：`ops/ro-stack/dashboard/app.js:6424`–`6446`，原文摘錄：「SUPPLY」「INVENTORY_MAINTENANCE」「RETURN_TO_FARM」「storageAuto」「sellAuto」「buyAuto」「mapRoute」。

**基線與呈現**：無 Native 行為基線時現行 renderer 隱藏標題，不捏造待機；補給標籤至少保留 1.5 秒，不等於延遲真實數值。
出處：`ops/ro-stack/dashboard/app.js:6448`、`:6456`–`6463`，原文摘錄：「writeAfkStatus(null)」「element.hidden = label === null」「at least 1.5 s」；`docs/g211/notify-wire-protocol.md:142`–`143`。

**受理、結果與狀態**：一次 POST 受理後依 commandId 等結果與帶值推送；期限到仍可能未定，不自動重送或 GET，指令 outcome 不是角色三標籤。
出處：`docs/control/G211_PUSH_PRINCIPLES.md:37`、`docs/project-control/agents-connection.md:16`、`:22`，原文摘錄：「commandId」「CONFIRMED」。

**統推與三張表**：新功能依既有裁定登記指令表、Native 處理、原因碼及欄位推送，不另造功能專用推送；四類例外沿用原裁定，不在此新設。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:594`–`595`，原文：「玩家在遊戲中按了要等結果＝一律統推」。

**地點、畫面與影片**：世界樹是服務／補給地，彩虹橋是傳送畫面，海姆達爾是影片；重啟後 Native 延續意圖不重播舊玩家過場。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:186`–`187`；`E:/codex-task-data/g211-roadmap/DECISIONS.md:575`–`576`，原文：「重啟後的回程不帶 arv／stage:'travel'」。

## Flagged ambiguities

**M1 撞名**：固定寫「統推 M1（結果直推）」或「拆檔 M1（具名 namespace／runtime 型別）」；更舊 Local Hunting M1 另屬歷史語境。
出處：`E:/codex-task-data/g211-roadmap/DECISIONS.md:393`：「M1 結果直推」；`docs/CURRENT_STATUS.md:27`：「具名 namespace 與 runtime 型別」；同檔 `:646`–`649`。

**拆檔序列與 M12**：Web 現況索引仍列 M0a／M1～M11，但較新 tracker 已列拆檔 M12（M11 後以 clangd 重建架構檢查）；不能因舊索引未列就判定無此階段。
出處：`docs/CURRENT_STATUS.md:25`–`29`；`E:/codex-task-data/g211-roadmap/REFACTOR-TRACKER.csv:38`；`E:/codex-task-data/g211-roadmap/DECISIONS.md:1128`、`:1135`。

**待機中不是 IDLE 一對一**：多種條件可映射為玩家待機；技術文件標明「角色 phase=IDLE」，傳送 UI 的 IDLE 不混用。
出處：`ops/ro-stack/dashboard/app.js:6436`–`6446`；`ops/ro-stack/dashboard/world-map-teleport-presentation.mjs:4`，原文：「let state = 'IDLE'」。

**FARM_* 逐碼映射：UNKNOWN**：本次未取得可靠 Web 細相位枚舉，不定義「FARM_* 全部掛機中」；FARM_ARRIVAL_EXPIRED 等已讀名稱是待機原因索引，不能當 phase 枚舉。
出處：`ops/ro-stack/dashboard/app.js:6443`–`6446`；`docs/g211/native-contract/standby-reasons.json:288`–`296`，原文摘錄：「FARM_ARRIVAL_EXPIRED」；`docs/g211/tt.md:19`。

**resident 不是 PA**：PA／SERVER_AGENT 指角色／控制語境，resident 指布林狀態；ownershipState／runtimeState 不互相代換。
出處：`README.md:3`；`docs/g211/native-contract/notify-fields.json:263`–`266`，原文摘錄：「resident」「bool」；`ops/ro-stack/dashboard/admin-quarantine-recovery.mjs:42`–`53`。

**gone 舊文衝突**：舊協定仍寫 offline／待機，採最新現況與 state-delta 的「可用性不是行為」；真正 RELEASED／resident:false closing delta 另論。
出處：`docs/g211/notify-wire-protocol.md:90`，原文摘錄：「display offline」「shows 待機中」；`docs/CURRENT_STATUS.md:94`；`ops/ro-stack/dashboard/state-delta.js:359`–`390`：「Availability is not behavior」。

**設計不等於完成**：玩家三標籤是產品限制，phase／standbyReason 完整收攏仍是設計，內部旅程、死亡、NPC 細相位不砍成三值。
出處：`docs/CURRENT_STATUS.md:17`、`:35`，原文：「這是設計交付，不是已實作」「不是已驗收」。

**刪角舊流程衝突**：來源仍有 Web 先 stop_farm／等結果的舊流程；直接放棄、Native 同一指令處理是後續裁定，不能寫成已完成，世界接管亦未開發。
出處：`ops/ro-stack/dashboard.mjs:5352`–`5369`；`E:/codex-task-data/g211-feature-map/FEATURES.md:50`、`:182`，原文：「不論是否掛機都直接放棄，不需先停」「世界接管尚未開發」。

**舊名殘留**：quests 只是世界樹歷史 id，Saved Town 補給 UI 已退場；sellAuto 常數不代表恢復任務或自動販售產品語意。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:185`、`:187`、`:192`，原文：「專案不做任何任務」「只存倉、不販售」；`ops/ro-stack/dashboard/app.js:6429`–`6434`。

**結果與 tombstone**：raw status、commandOutcome、TCP 拒絕與 QUARANTINED 要分開；command.abandon／ABANDONED 是投遞結案，不是放棄角色。
出處：`ops/ro-stack/dashboard/command-outcome.mjs:14`–`25`；`ops/ro-stack/command-table.mjs:32`–`34`，原文：「closes delivery, not gameplay」；`docs/CURRENT_STATUS.md:15`。

**fixture／ledger 多義**：寫明身分／page／memory fixture，Event Ledger／放棄紀錄／Native 拍賣 ledger；不合成一張表或一種權威，fixture 不證成玩家 PASS。
出處：`docs/testing/TEST_TOOL_MANUAL.md:9`–`16`；`ops/ro-stack/dashboard.mjs:2309`、`:5332`–`5335`；`ops/ro-stack/auction-web-store.mjs:18`–`19`，原文摘錄：「Native ledger for writes」。

**缺乏完成證據的宣告不收錄**：不把 FREE_AGENT 自主 AI、意圖表 DDL、全面統推、is_test 全經濟硬隔離寫成已完成；只保留有來源的目標／限制。
出處：`E:/codex-task-data/g211-feature-map/FEATURES.md:183`，原文：「未來（Life Director）」；`README.md:25`；`docs/g211/tt.md:3`；`docs/project-control/canonical-test-identities.md:27`：「ECONOMY_ISOLATED 維持待驗證」。

**中控詞範圍邊界**：D21／D29／D31、dispatch、RETRO、merge lane／exit code、LSC、MoveOnly、advisory、done.txt／result.json 與信箱標籤由中控詞彙表處理，Web 不另定義或把裸 D 編號視為跨 repo 通用。
出處：`E:/codex-task-data/g211-glossary/prompt.txt:13`–`16`，原文：「各自只收自己範圍的詞」；`E:/codex-task-data/g211-tools/COMMON-RULES.md:5`、`:9`–`11`、`:91`；`docs/CURRENT_STATUS.md:25`。
