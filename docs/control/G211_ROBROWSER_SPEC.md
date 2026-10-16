# G8L-211 Web 推送重構：規格＋測試計畫（草案，roBrowser 連線方式）
撰寫：2026-10-17 01:10（台北）｜狀態：草案，只寫文件，未改程式、未派工、未開 PR
依據版本：terminal-arpg main @ 569d58a（https://github.com/amadiz1988-boop/terminal-arpg/blob/569d58a）；ghost-island-rathena main @ d6ec39b（https://github.com/amadiz1988-boop/ghost-island-rathena/blob/d6ec39b）；roBrowser 研究見 REPORT.md
前提（使用者定案）：一帳號一角色、一角色一條網頁連線（新分頁接手）、角色無人看也常駐掛機（與網頁無關）、不輪詢、斷線鎖畫面 30 秒回登入、抓漏安全網永久只記錄、標題三態、1 秒內上畫面、只學設計自己重寫（GPL v3）。

## 1. 現況（附行號）
| 位置 | 現在做什麼 |
|---|---|
| Native `src/map/persistent_agent_notify_tcp.hpp` L7-21, L385-404 | 協定：SUB / RESUME / UNSUB / SNAP（網頁→hub）；full/delta/gone JSON、TAKEN、REJECT（hub→網頁）。RESUME 已接受（#60 已在 main）。 |
| Native `persistent_agent_notify.hpp` L41, L387, L775-808 | 欄位用 bitmask 標記；POSITION 不跟立即欄位一起送，另走合併延遲通道。 |
| Native `persistent_agent_notify_glue.inc` L204, L217, L297-325 | 沒人看不算 phase；新 owner 拿 full；`notify_full_cid` 送全量。 |
| Web `ops/ro-stack/pa-notify-relay.mjs` L13-29 | `mergeFields`：把 delta 合進 mirror（背包按格子合併，其他一層合併）。 |
| 同上 L95-103, L160-167 | 重連一律送 SUB（#219）；`requestSnapshot` 送 SNAP；TCP 重連後重送全部 SUB。 |
| 同上 L345-457 | relay 保留每角色 mirror（epoch/seq/f/ring），gap 時 mirror=null。 |
| Web `ops/ro-stack/state-sse.mjs` L78, L235-258 | attach：同 epoch 用 ring replay；否則 hotFull 用 mirror；沒 mirror 送一次 SNAP；fullWaitMs=1.5 秒。 |
| 同上 L302-318 | hotFull：把 mirror 跟另存的 position 拼成 full 送出（pt/f）。 |
| 同上 L494-600 | 指令結果 wake：重讀一次整份 state body（loadState），跟上次 diff，送 patch frame。 |
| 同上 L656-668 | full 等不到 → 送 `degraded`（#219 後網頁視為「等待中」）。 |
| Web `ops/ro-stack/dashboard-push-read-model.mjs` L1-60+ | 把 mirror + 另收的 service/position/social 拼成 /api/state 形狀的 snapshot，欄位改名（lv→baseLevel、hp 陣列拆 hp/maxHp、inv 改名…），同一欄有兩個來源（service echo 與 Native）時用規則決定誰贏。 |
| Web `ops/ro-stack/dashboard.mjs` L471, L2531-2540, L2589-2600 | 建 pushReadModel；`applyLiveStatusToCharacter` 把 live 觀測「覆蓋」到存檔角色資料；`pushedControllerStatus` 再組一次 liveStatus。 |
| 同上 L754-760 | `localizedItemName`：物品中文名在轉接層補。 |
| 同上 L5507-5560 | OpenKore 文字 log 解析出 kills/exp/deaths 的舊 projection（待確認：211 之後是否仍有畫面在用）。 |
| Web `ops/ro-stack/dashboard/app.js` L5277, L5443-5450 | 連線網址帶 token，resume 參數（目前 connect 一律 resume:false，待確認其他路徑是否仍送 resume=1）。 |
| 同上 L5334, L5367 | 鎖畫面 30 秒 → `/?disconnected=1`。 |
| 同上 L5494-5551 | 收 patch/position/degraded/taken 事件。 |
| 同上 L9126-9189 | `applyStateBody`：`mergeDashboardState` 合併後整頁重畫，缺的計數器保留舊值。 |
| 同上 L9191-9206 | `applyPushed`：單筆套用失敗只記錄，不斷線（#211 hotfix）。 |
| 同上 L9096-9097, L9303 | 進場讀 `/api/state?view=full|lean|entry`。 |

## 2. 轉接層「重組資料」盤點
| 分類 | 地方 | 處理 |
|---|---|---|
| 格式翻譯（保留，改成一欄對一欄、固定表） | push-read-model 的欄位改名（lv→baseLevel、hp→hp/maxHp、inv 欄位改名） | 保留，但抽成一張「Native 欄位 → 網頁欄位」對照表，每個 Native 欄位只對一個網頁欄位，不看其他欄位。 |
| 轉發（保留） | relay TCP 收 JSON → SSE 寫出；TAKEN/REJECT/gone 轉發 | 保留。 |
| 自己拼湊／補資料（拿掉或移走） | ① relay `mergeFields` mirror（L13-29）＋ state-sse 用 mirror 當 full（L235-258、L302-318） | 拿掉。full 一律向 Native 要，不由轉接層用快取拼出。mirror 最多留給抓漏安全網比對。 |
| | ② ring replay 接續（state-sse L245-252）、RESUME/lastEventId（app.js L5448-5450） | 拿掉，重連＝重新進場。 |
| | ③ POSITION 另存再拼回 full（push-read-model position、hotFull pt/f） | 移到 Native：full 必須自帶 map/x/y（Native full 已帶，見 #211 查證），轉接層不另存。 |
| | ④ 指令結果 wake 重讀整份 body 再 diff（state-sse L494-600） | 拿掉。指令結果的變化由 Native 推 delta（這也是 cmd-wake-latency 要處理的）。待確認：哪些指令結果目前 Native 沒推、只能靠重讀。 |
| | ⑤ service echo 與 Native 兩來源誰贏（push-read-model L40-60） | 拿掉第二來源，同一欄只來自 Native。 |
| | ⑥ `applyLiveStatusToCharacter`／`pushedControllerStatus` 把 live 覆蓋存檔（dashboard.mjs L2531, L2589） | 改成：登入時一次讀存檔（靜態），之後只有 Native 推送改值。 |
| | ⑦ OpenKore log projection（L5507-5560） | 待確認是否仍有用途；若只剩舊路徑，移除。 |

## 3. 規格
| # | 規則 | 改哪邊 | 難度 |
|---|---|---|---|
| S1 | 轉接層只做「一欄對一欄翻譯＋轉發」，不快取狀態、不合併、不補值、不另存位置。 | Web | 高（push-read-model、state-sse、relay 都要拆） |
| S2 | 重連＝重新進場，跟第一次同一條路：網頁開新 SSE → 轉接層送 SUB → Native 回 full。拿掉 RESUME、lastEventId、ring replay、mirror 拼 full。Native 端 RESUME 可保留相容或移除（待確認：移除時機）。 | Web＋Native | 中 |
| S3 | 「網頁準備好才要全量」：頁面畫面元件就緒後送一個 READY（對應 roBrowser 的 CZ_NOTIFY_ACTORINIT），轉接層收到才送 SUB，Native 回 full。不再用 1.5 秒倒數判斷 degraded；等待中顯示「等待中」，30 秒內沒 full 走鎖畫面回登入。換圖、傳送、回存點復活由 Native 主動送 full（現行規則不變）。 | Web＋Native（Native 只需保證 SUB 一定回 full） | 中 |
| S4 | 缺欄位保留舊值：寫成協定規則——delta 只帶有變的欄位，網頁只更新帶到的欄位；full 才可清除欄位。網頁套用改成「每個欄位一個處理函式」，不再整份 merge 後整頁重畫。 | Web | 中高（app.js applyStateBody 拆分） |
| S5 | 看不懂的資料（未知欄位、未知事件、單欄處理出錯）只記錄到安全網，不當斷線、不重連。斷線只認：SSE 真的關閉／onerror、TAKEN、gone。 | Web | 低（#211 hotfix 已有一半） |
| S6 | 靜態顯示資料（物品名、地圖名、技能名）放網頁端的靜態表（隨網頁版本發佈，或登入時讀一次），推送只帶 id。拿掉 dashboard.mjs `localizedItemName` 在推送路徑上的補名。待確認：目前中文名來源表在哪、檔案多大。 | Web | 中 |
| S7 | 分頁接手：新分頁 SUB 帶新 token → Native 換 owner、舊連線收 TAKEN → 舊分頁顯示「已在其他分頁開啟」並停止，不重連、不回登入倒數；舊分頁有「在這裡繼續」按鈕（已定案，見 §6 第 5 項）。 | Web（Native 已有 TAKEN） | 低 |
| S8 | 背景分頁：連線照常保持，不因切到背景而斷；瀏覽器若真的關掉連線，回前景時走 S2 重新進場。不另做計時重抓。 | Web | 低中 |
| S9 | 登入時允許讀一次資料庫（存檔、設定、靜態資料），之後不讀；抓漏安全網照舊只記錄。 | Web | 低 |
| S10 | 心跳只判斷連線是否還活著（現有 relay ping 5 秒／靜默 15 秒，`pa-notify-relay.mjs` L36），漏一次不算斷線。 | Web | 低 |

## 4. 測試計畫
原則：一律對真 Native；假 hub 只能用來做單元測試，且必須用同一份協定測試（同一組輸入，真 Native 與假 hub 回應逐字比對一致）才可用。
三關：① 審查（對照本規格 S1-S10 與六條）② 真 Native 重連 ③ g211-measure 雙向（Native→畫面、網頁指令→畫面）。

| 情境 | PASS 條件 |
|---|---|
| 首次進場 | READY 後 1 秒內收到 full；畫面所有欄位有值（未提供的顯示「—」不顯示 null）；之後 0 次資料庫讀取（安全網除外）、0 次 /api/state。 |
| 換圖 | Native 送 full；地圖名、座標 1 秒內更新；不重連。 |
| 傳送 | 同換圖。 |
| 復活 | 回存點復活＝full；原地復活只收 delta；HP 1 秒內更新。 |
| 補給 | 標題「補給中」至少 1.5 秒、結束回「掛機中」；背包數量正確；只收 delta。 |
| 指令（網頁送出） | 送出到畫面變化 p95 < 1 秒；全程 0 次重讀整份資料。 |
| 斷線 30 秒 | 斷開轉接層或 Native：立即鎖畫面；30 秒內恢復則重新進場拿 full、解鎖；超過 30 秒回登入。重連次數 = 1。 |
| 分頁接手 | 開第二分頁：新分頁 1 秒內拿 full；舊分頁顯示接手訊息、0 次自動重連。 |
| 背景分頁 | 背景 10 分鐘再回前景：不被踢回登入；若連線被瀏覽器關掉，回前景重新進場 1 次。 |
| 伺服器重啟（Native／dashboard） | 鎖畫面；重啟完成在 30 秒內則自動重新進場一次；否則回登入。不出現重連迴圈。 |
| 部分推送缺欄位 | 刻意送只有 1 欄的 delta：其他欄位不變、0 錯誤。 |
| 未知欄位／事件 | 記錄 1 筆安全網，畫面不斷線。 |
| 10 分鐘耐久（使用者角色） | 0 次斷線、0 次套用錯誤、漏推 0（以安全網比對）。 |

## 5. 與進行中工作的關係
| 項目 | 狀態（GitHub 查到） | 與本規格 |
|---|---|---|
| #219（stream waiting、一律 SUB、409 不重試、413 分批） | 已合併 main（merge 71fe7e64，2026-10-17 00:15 台北） | 「一律 SUB」「409 不重試」「413 分批」「單筆錯誤不當斷線」保留；「degraded 等待＋1.5 秒倒數」「mirror 做 hotFull」「ring replay」會被 S2/S3 取代。 |
| #60（Native 接受 RESUME） | Native main 已含 RESUME 處理（tcp.hpp L387） | S2 之後網頁不再送 RESUME，#60 變成相容用；是否移除待確認。 |
| fix/G8L-211-cmd-wake-latency（指令 631ms、HP 漏推） | 待確認（本次未讀分支內容） | 保留且重要：S1 拿掉 wake 重讀後，指令結果完全靠 Native 推，Native 等指令的延遲和 HP 漏推必須先修好，否則 S1 會讓指令變慢或漏。建議排在 S1 之前。 |

## 6. 待確認清單（2026-10-17 01:30 台北查證，依據 terminal-arpg main @ 10619bbc、正式機 ghost-island-production）
| # | 問題 | 答案 | 證據 |
|---|---|---|---|
| 1 | OpenKore log projection 是否仍有畫面使用 | 程式還在呼叫，但正式機的 SERVER_AGENT 角色拿到的永遠是空結果，實際上沒有畫面靠它。S1 直接移除（kills/掉落/死亡/經驗改由 Native 推或登入時讀資料庫）。 | `dashboard.mjs` 呼叫 `refreshLogProjection`：L10600（/api/combat-snapshot）、L11118、L11215、L11441（/api/state）；`logProjectionSummary` 結果放進 body：L11147、L11244；app.js L9158 用 `state.kills` 畫 `#kills`；dashboard.mjs L2197 註解寫明正式機角色的 `logProjectionSummary()` 一律是空的，改讀資料庫。每次進場讀 /api/state 都還在多讀一次 log 檔。 |
| 2 | 哪些指令結果 Native 沒推、只靠 wake 重讀 | Web 端：**所有**指令都走 wake 重讀。每個寫進 `persistent_agent_command` 的指令都會呼叫 `expectWake`，結果回來後重讀整份 state 再比差異。共約 50 種 action（start_farm、stop_farm、world_map_teleport、use_item、equip/unequip、service_*、allocate_*、dialog_*、talk_to_npc…）。哪一種的結果 Native 有推 delta、哪一種沒有，**要 Native 證據，請 Claude 提供**（見下方）。 | `dashboard.mjs` L4214 `stateSseBroker.expectWake(charId, commandId)`，在指令寫入之後、通知 Native 之前；`state-sse.mjs` L451-L600（expectWake／wake／wakeReadable，重讀 loadState 再 diff）。action 清單：dashboard.mjs 裡的 `action === '...'`。 |
| 3 | 物品／地圖中文名表的來源與大小 | 物品：`.local/ro-stack/openkore/tables/twRO/items.txt`，在 OpenKore runtime 底下，**不在 repo 裡**。正式機上 406,013 bytes、14,792 行，其中 14,600 行有中文名。dashboard 啟動時讀進 `twroItemNames`（Map）。地圖：`public/ro/data/map-names.json`，43,010 bytes，約 1,000 筆，本來就是網頁靜態檔。S6：地圖表可以直接用。物品表要先轉成網頁靜態檔（約 400 KB，壓縮後更小，可以按 id 分段），並且收進 repo 跟網頁版本一起發佈。 | `dashboard.mjs` L337-L342（twroItemTablePath）、L535（loadTwroItemNames）、L594-L595（map-names.json）、L754-L759（localizedItemName，推送路徑有 11 處呼叫）；正式機檔案大小是 2026-10-17 01:30 實測的。 |
| 4 | Native 端 RESUME 何時移除 | 建議時機：S2 上線、網頁不再送 RESUME 之後，Native log 連續 7 天 RESUME 次數是 0 才移除，在那之前保留相容。**要 Native 證據，請 Claude 提供**（見下方）。 | Native `persistent_agent_notify_tcp.hpp` L387 處理 RESUME（#60）。Web 現在還會送：見第 6 項。 |
| 5 | 舊分頁被接手後是否需要「拿回來」按鈕 | **已定案：要。**舊分頁顯示「已在其他分頁開啟」，加一個「在這裡繼續」按鈕。按下去走 `takeOver()`：換新 token、重新進場（S2），由 Native 換 owner，原本的新分頁會收到 TAKEN。不自動重連。 | 使用者定案（專案管家 2026-10-17 01:09 轉達）；`state-delta.js` L509 `takeOver()`。S7 照這個修改。 |
| 6 | app.js 是否還有路徑送 resume=1 | **有。**第一次連上之後，每次重連都會送 `resume=1` 加上 `lastEventId`／`lastCid`。§1 寫的「connect 一律 resume:false」只是 StateDelta 沒載入時的備用物件，實際走的不是它。S2 要把 `connect()` 改成永遠 resume:false，並拿掉 lastEventId／lastCid。 | `state-delta.js` L490-L505 `createStreamSession().connect()` 回傳 `resume = opened`，而 `accepted()` 會把 opened 設成 true；`app.js` L5275 先用 `StateDelta.createStreamSession`，L5277 才是備用；`app.js` L5443-L5450 組網址時帶 `&resume=1`、`&lastEventId`、`&lastCid`；`dashboard/service-push.mjs` L10 也用同一個 session。 |

### 6.1 要請 Claude 提供的 Native 證據
第 2 項（指令結果有沒有推）：
- 每一種指令執行完之後，Native 會送哪些欄位的 delta（`persistent_agent_notify.hpp` 的欄位 bitmask 在哪裡標記，附行號），以及哪些 action 完全不標記、只回 PA_RESULT。
- 每種 action 在真 Native 上跑一次的紀錄：從送出指令到收到 delta 的時間，以及 delta 帶了哪些欄位。至少要有 start_farm、stop_farm、world_map_teleport、use_item、equip、service_shop_buy、service_storage_deposit、allocate_stat_point。
- PA_RESULT 帶不帶 char id（V1／V2 現況）。

第 4 項（RESUME）：
- 除了 Web relay，還有沒有其他 client 送 RESUME（附程式位置）。
- Native log 裡 RESUME／SUB 的計數方式（哪一行 log），讓 S2 上線後可以數出 0 次。
- 移除 RESUME 的處理後，舊 relay 送 RESUME 時 Native 會怎麼回（REJECT 還是當作 SUB）。
