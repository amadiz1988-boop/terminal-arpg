# G104 玩家服務延遲候選，2026-10-07

基線為 G111b 產品來源 `3316c7e3a8008951dde24f7b269cc5d3c62c3f23`，前批候選 `dc5cf9d526e993d043f16a461bef4b3608c02d5b`。本頁取代前批以 busy 提示為主的驗收敘述。正式部署及 G111b 最終驗收仍由 G111 管理。

範圍卡：依人類最新更正，加速「確認合成至拉霸視窗真正可見」，保留動畫內容、時長與節奏；拆查倉庫存取、商人買賣的權威與畫面等待。驗收為分段證據、最小修正、收據與精確身分不退化。問題等級：正確。沿用現有窗口、controller、fixture 與測試，無新依賴、輪詢框架或 Native 修改。新增城鎮文字需求另為獨立 checkpoint `8acbf9d4`。

證據目錄：`C:/Users/Administrator/Documents/Codex-Research/g104-latency-20261007/`。

## 最小修正與相同條件量測

| 功能 | 已證斷點及修正 | 前後證據 | 限制 |
| --- | --- | --- | --- |
| 卡片窗口 | `.csr-stage` 原本只在 CONFIRMED/readback 後建立。VALIDATING 即掛載既有外殼，先顯示核對中，確認後才建立原轉輪 | 桌面1280x720，同800ms GET注入，各n1：窗口可呈現3169.6→23.8ms；轉輪3163.2→3168.8ms。手機390x844載入外殼24.6ms | ISOLATED_BROWSER；兩次rAF加可見尺寸代表呈現機會，非像素時戳。手機使用下一筆fixture holdings，非同資料前後比較。正式服未改 |
| 倉庫多餘讀取 | 前批保留：QUEUED/ACCEPTED且無receipt時省去無助終態的投影GET | 6個虛擬存/取x1/5/10案例，requests7→5、projection3→1；同200ms/request完成3400→3000ms | 非正式服速度；本批不重跑已過的歷史成本量測 |
| 倉庫拒絕訊息 | 真實拒絕被snapshot.reason覆成「正在等待最新背包與倉庫資料」。REJECTED/UNCERTAIN保留終態detail | 直接render先RED再GREEN，含stale/unavailable與有/無detail，共12次render | Native拒絕仍FAIL；資格原因尚未完全確認，來源修正未部署 |
| 商人進場 | service-entry最後已驗證snapshot，mount後resume又GET相同catalog。傳入既有verified snapshot | 無pending的額外GET1→0；reload仍讀，pending仍核對原command與receipt/readback | 初次畫面已render，不能宣稱首次可見加快。輪詢策略未變 |

卡片分段before：fresh GET2.3→819.2ms，POST820.1→823.6，command第一次823.8→825.5 ACCEPTED，1591.6→1594.1 ACCEPTED，2346.1→2349.5 CONFIRMED，結果readback2350.2→3155.8，窗口3169.6。after權威路徑相同，外殼23.8ms，原轉輪3168.8ms。`card-window-before-after.json` 保存完整數據。

動畫來源 `card-synthesis-reveal.mjs` 與 CSS 相對 dc5 零diff；無需還原，未改動畫。前批feedback2ms只是文字提示，不能計為窗口驗收。資料驗證失敗移除載入外殼；unknown留核對原命令，不預先生成卡片或成功。

## 正式服合法小測試

角色僅 TEST_PLAYER150105/account2000163，G111明確釋放獨占slot，正常public Browser登入。headless ScenarioApi僅以獨立正常登入做唯讀快照並登出；未修改Production程式或服務。原farmTarget與rules保存於 `live-before-entry.json`。

| 行為 | accepted→terminal | 結果及資產 |
| --- | --- | --- |
| 倉庫service_enter | 1525ms | b59f44c9-3998-44b4-8ad9-386385c996f7 CONFIRMED，prt_fild06→g8l_hub |
| 存909一件 | 1590ms | ac296028-305f-4999-94b8-3e15d91ab169 REJECTED/STORAGE_SCRIPT_NOT_READY。909仍43，倉庫0，Zeny9693，券0，inventory239/storage56未變。停止，零retry、零withdraw |
| 買512蘋果一件 | 4401ms | 72fc01ab-0451-489c-a45b-b115731a6f96 CONFIRMED，15→16件，9693→9678Zeny，generation239→240 |
| 賣512蘋果一件 | 369ms | f3a93b30-ab5a-4c1d-8eb2-c5504dce2cec CONFIRMED，新index14/gen240/rev1456，16→15件，9678→9685Zeny，gen241/rev1459 |

商人先經既有正常service-entry/recovery，再重新核對15/7Zeny價格；BUY收據與新snapshot相符才SELL，各一命令。Browser可見數量、金額及「伺服器已確認，資料已更新」。最終PERSISTENT_IDLE/Hub，farmTarget仍prt_fild06；登出回登入頁、關閉自建tab，slot已通知111/PC釋放。淨耗8Zeny符合授權。

上述各n1，無p50/p95/p99推論。108唯讀trace已確認：BUY requested→accepted488ms、accepted→confirmed4401ms；SELL為679ms、369ms。canonical map log14755–14764顯示BUY先APPROACH（32,7→18,20，接著20,19→18,20），才EXECUTING/BUY/CONFIRMED；SELL無approach。因此4401ms包含走近NPC，不能全歸為交易execution，也不能以不同起始距離的買賣耗時比率證明優化收益。dispatch、scheduling、DB、script及各移動階段的wall-clock仍UNKNOWN；未證實共用wait，不新增poll或DB效能patch。Production未暴露Server-Timing，Browser read-only scope沒有Performance API。CUA action→DOM觀察上限含工具往返與人工觀察間隔，買9763ms、賣5813ms，**不能當精確click-to-visible或poll成本**。倉庫等待字串遮蔽拒絕，因此terminal-visible時間未成立。

卡片正式合成未執行：明定TEST_PLAYER只有150105，先前合成快照缺5張卡與307Zeny；本次商人測試後Zeny9685，距10000費用差315；排除TEST_SUPERUSER，無掃真人roster或注入資源。

108補充證據：`C:/Users/Administrator/.codex/visualizations/2026/10/03/01a0fffe-6fc4-7982-8764-b8cef9aaa061/g112-source-20261007/storage-merchant-readonly-report.txt`，及同目錄 `storage-merchant-readonly-diagnostic.json`。本輪核對報告與JSON，checker --final確認 `59b6490434909696`，未重播交易。其倉庫source確認 `F_CanOpenStorage` 基本技能資格不符會在收費/openstorage前返回；目前持久化及Native live的NV_BASIC1/SU_BASIC5018資料皆空，與現象一致。**該次attempt的技能及battleflag仍UNKNOWN，不能宣稱唯一根因已證實，也不能泛稱缺少腳本。** 保留資格，不注入技能或繞過腳本，倉庫仍FAIL。後續以合法合格角色及相同服務距離，隨部署安排live驗收。

## 驗證與剩餘邊界

直接測試：card31PASS，Kafra23PASS，merchant+identity25PASS，城鎮文字directDOM1PASS。卡片desktop/mobile實際隔離Browser通過外殼可見、鎖定、確認後原轉輪；私有卡圖未載入。Kafra修正、merchant減少GET與town文字目前SOURCE_PASS，尚未部署驗收。

service-entry直接相依測試48PASS/1FAIL：`UNAUTHORIZED_APP_IDENTITY`。本次施工前3316及dc5的app LF hash皆為 `2a3c28365519543b74c16ee8a68603bb052aea842337f63bf6b09d71a0bb5a24`，既有pin為 `d06c6d36622363d7f4ef756d4ff7076883ea4559263b0f36760a2a21c6f35ee4`。PC已分類 PRE_EXISTING_BASELINE_PIN_MISMATCH / NO_FIX，本次來源進度不以此為前置；baseline/candidate同斷言失敗證據在 app-pin-baseline-comparison.json。沒有為綠燈擅改pin。新town小hunk單獨保存，便於准入。

| finding | 處置 | 理由 |
| --- | --- | --- |
| 卡片窗口等權威完成才出現 | FIX_MINIMAL | source及相同Browser條件證實，提前載入外殼 |
| 倉庫終態被一般等待遮蔽 | FIX_MINIMAL | 真實Browser故障與direct render重現 |
| 商人mount重複catalog GET | FIX_MINIMAL | 既有verified snapshot可重用，pending核對保留 |
| 倉庫資格拒絕路徑 | NO_FIX本輪 | source gate與目前技能資料相符，但attempt狀態UNKNOWN；保留資格，等待合法驗收條件 |
| 商人BUY接受至確認4401ms | NO_FIX本輪 | 已證包含NPC接近；不同距離且各n1，無共用wait證據 |
| G95基線pin不符 | NO_FIX | PC已接受3316來源證據重用，既存差異不擅改pin |
| 一律縮短poll、動畫、重建框架 | NO_FIX | 缺直接收益證據，動畫明確保留 |

DEBUG registry仍為candidate fragment，只能semantic append，不可替換共享registry。最新live-service-report.txt、live-merchant-report.txt與source-followup-report.txt附重新計算的checker digest；checker只證報告合規，倉庫交易仍FAIL。

PRODUCTION_TOUCHED = Authorized TEST_PLAYER gameplay tests only; SOURCE_DEPLOYED = NO
READY = SOURCE_CANDIDATE_ONLY; pre-existing pin mismatch classified by PC
DONE = NO; live candidate deployment and applicable Browser acceptance remain
