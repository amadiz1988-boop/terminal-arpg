# G8L-193／G8L-194 掛機循環修正

來源為 afk-loop-fix-run/PROMPT.md 全文，10:40、10:45 補充優先。沿用 G8L-191 的兩個本機工作樹與分支；產品提交留在本機，CONTROL_LOG 先推送，再同文同步 Linear。真實兩輪、重啟與 Browser 玩家驗收留待部署後；任務保持未完成。

## 施工前來源與範圍

OPENKORE_REFERENCE_REQUIRED = YES
OPENKORE_REFERENCE_TRIGGERED = YES
OPENKORE_ATLAS_SEARCHED = YES
RATHENA_ATLAS_SEARCHED = YES
PROJECT_LAST_GOOD_CHECKED = YES
CURRENT_PA_CHECKED = YES
OPENKORE_REFERENCE_INHERITED = YES
REFERENCE_DOSSIER = docs/debugging/g8l-191-stuck-farm-recovery.md；docs/openkore-reference/supply.md；docs/reference-mining/topics/reconnect-session-character-lifecycle.md
OPENKORE_REFERENCE_COMMIT = 51de1ddfc4449ae5217f6886de702f87ca934030
OPENKORE_ATLAS_TOPIC = SHOP_BUY／STORAGE／SUPPLY_AUTOMATION／WEIGHT_THRESHOLDS／RECONNECT
OPENKORE_REFERENCE_SYMBOLS = buyAuto／storageAuto／shouldUseWarpToSaveMapForBuyOrSell／Network::connect
OPENKORE_CONFIG_KEYS = buyAuto／storageAuto／lockMap／saveMap_warpToBuyOrSell／reconnectDelay
OPENKORE_LAST_GOOD_BEHAVIOR = 保留原掛機目標；服務交易由伺服器裁定；失敗有界重試與 backoff；重連後核對世界狀態再恢復意圖
OPENKORE_BEHAVIOR_COMPARED = YES
RATHENA_AUTHORITY_CHECKED = YES
SERVER_AUTHORITY_INVARIANTS_PRESERVED = YES
REFERENCE_CONFLICT_RESOLVED = YES，部分購藥依本次使用者決策；免費旅費候選依10:45退休
GHOST_ISLAND_OPTIMIZATION_REVIEWED = YES
OPTIMIZATION_APPLIED = NO_NOT_NEEDED
REUSE_CLASSIFICATION = ADAPT／REGRESSION_RESTORE
OPENKORE_REFERENCE_GATE = PASS，施工前來源比較；真實玩家結果另行驗收

Renewal 使用 src/config/renewal.hpp 的 RENEWAL；現行入口為 Web → SERVER_AGENT／PA → rAthena。重用 npc_buylist、原商店價格與折扣、storage_storageadd、pc_setpos、既有 revision CAS、Farm Restore 及 canonical relocation coordinator。保留原掛機圖、角色身份、旅費、冷卻、等級限制與交易回執。OpenKore 僅作歷史參考。

範圍卡：F4～F6、F8～F12、唯讀26角色調查、部分購藥與零購入返場、免費候選完整移除。正確性等級，預估12～18檔約900行。HP回復、坐下回血、單純回城按鈕依PROMPT屬本輪不做；Production寫入、部署、重啟、轉蛋變更均為0。

11:20唯讀Linear確認G8L-194已有10:48新決策，HP/SP與按鈕由G8L-196其他owner處理。本轮保留該紀錄，不覆寫卡片、不施工該工作線；部分購藥的Native差異在CONTROL_LOG與兩卡明示，供整合時消除重疊。

## 本輪最小修正與finding處置

| Finding | 處置 | 根因與變更 |
| --- | --- | --- |
| F4 | FIX_MINIMAL，沿用G8L-191 | Web重送SUPPLY_REQUIRED、deferred排隊後重試歸零；沿用5分鐘backoff、3次供應重試與6次deferred latch。 |
| F5 | FIX_MINIMAL | Native三次耗盡把internal關閉。保留owner，三次一批、冷卻5分鐘；永久容量/設定錯誤等Native facts改變，retryAfterEpoch與facts落盤。 |
| F6 | FIX_MINIMAL | off-map只停記憶體。先CAS保存OFF_TARGET_MAP/DEFERRED、原目標與規則，再停止volatile farm，由既有coordinator返回。 |
| F8 | FIX_MINIMAL，沿用G8L-191 | over-max-weight在Web入口卡住；沿用authoritative maintenance preflight，在普通warp、扣款前轉補給。 |
| F9 | FIX_MINIMAL | 服務失敗保留SERVICE_FAILED。失敗收據與IDLE同交易提交；legacy只在同角色的terminal receipt成立時CAS清除，不重送NPC交易。 |
| F10 | FIX_MINIMAL，auth原因UNKNOWN | quarantine後claim沒有終態，nonresident留下舊inventory數值。Native quarantine CAS成功後結算同帳號/角色/runtime/revision的ACCEPTED claim_agent，nonresident清為0。保留AUTH_SESSION_LOST安全隔離，沒有繞過認證或自動接管。 |
| F11 | FIX_MINIMAL | 單一reason掩蓋payload、target、policy、shop route與farmRules。拆Native拒絕原因，維持admission前失敗。 |
| F12 | FIX_MINIMAL | 重啟把所有pending旅程改BLOCKED、同圖語義錯誤變ownership quarantine。復原合法Hub/倉庫/返場階段及計時器；錯誤intent保存原bytes並CAS到IDLE；身份、CAS與交易結果未知仍隔離。 |
| 部分/零購藥 | FIX_MINIMAL，G8L-194已授權 | 以Native商店折扣單價計算可買量、保留現行旅費；保留容量與交易readback。資金不足的補藥缺口允許返原圖，5分鐘Native私有backoff避免立即回城。 |
| 免費候選 | FIX_MINIMAL，完整移除 | 四個Native成本路徑、helper、Web投影、相關測試已移除；保留現行level<=66免費旅費規則。 |
| HP/按鈕 | NO_FIX，其他owner | PROMPT10:40/10:45取消本輪施工，G8L-196承接後續10:48決策。 |
| 舊lint/tsc與兩個Native工具 | NO_FIX | 未修改檔案；supply-recovery在7c5baef與候選同為36PASS/2FAIL，death-source同為Substring負長度。保留既有阻擋，沒有擴大修工具。 |

受既有旅費約束：base>66、Zeny不足實際返程費時仍SUPPLY_RETURN_FUNDS_BLOCKED。無費用的新路徑已被10:45明確移除；不能同時保證該條件下「零Zeny必返場」。供G8L-194/196 owner整合決策，沒有補造免費路徑。

## 測試界線

本輪先使用 registered source／Native actual-function 工具，再執行完整本機測試，最後嘗試隱藏 Browser fixture。離線 doubles 證明指定程式分支，真實 NPC、MariaDB、Combat、整個 runtime bootstrap 仍需部署後驗收。測試加速為 NO；沒有修改正式玩家或把 fixture HP／Zeny 當成權威結果。

詳細逐角色證據、修前修後數量、提交與發布步驟保存於指定 run 的 RESULT.md。

本機Web完整9檔148PASS；Native actual-functions 26PASS、指令23PASS、restore CAS/load32PASS、command contract143矩陣案例/772PASS行、M1 alignment20source checks及policy assertions PASS；兩個修改單元MSVC /Zs PASS。前輪來源比較Web8FAIL/7PASS，Native23項在7c5baef為5FAIL/18PASS；AFK前輪24項為16FAIL/8PASS，F10其中inventory wiring是source assertion，SQL/商店transport皆為double。

SOURCE_CHECKPOINT = LOCAL_ONLY。BROWSER_UI = BLOCKED（IAB不可用、Chrome不支援visible=false）。首頁載入、API p50/p95、操作反應、long task/掉幀均NOT_MEASURED。真實循環0/2、runtime restart NOT_RUN；依10:45必須部署後用test角色验收，維持PRODUCT_DONE=NO。Opus review REQUIRED/NOT_RUN，產品push/PR NOT_RUN，部署排在轉蛋LIVE後並由PC處理exact lease/manifest/rehearsal。
