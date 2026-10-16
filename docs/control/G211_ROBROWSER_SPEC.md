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
| S7 | 分頁接手：新分頁 SUB 帶新 token → Native 換 owner、舊連線收 TAKEN → 舊分頁顯示「已在其他分頁開啟」並停止，不重連、不回登入倒數（待確認：使用者要不要舊分頁有「拿回來」按鈕）。 | Web（Native 已有 TAKEN） | 低 |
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

## 6. 待確認清單
1. OpenKore log projection 是否仍有畫面使用。
2. 哪些指令結果 Native 目前沒推、只靠 wake 重讀。
3. 物品／地圖中文名表的來源與大小。
4. Native 端 RESUME 何時移除。
5. 舊分頁被接手後是否需要「拿回來」按鈕。
6. app.js 是否還有路徑送 resume=1。
