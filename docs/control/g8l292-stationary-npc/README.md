# G8L-292 城鎮固定 NPC 盤點與聲線候選

後續讓玩家點擊固定站立的 NPC，開啟與可走動 NPC 相同的聊天介面。角色大圖仍待補。這份資料提供實作前要用的位置、身分和聲線候選。

## 盤點範圍與結果

只收彩虹橋「城鎮」分頁可選的目的地，以及從這些城鎮經 Native 城內門口可進入的室內。世界樹與岩脊港依該分頁實際顯示納入。野外、洞穴、未開放目的地與無法沿城內入口確認的區域留待後續。室內地圖不必本身出現在彩虹橋上。

| 項目 | 數量 |
| --- | ---: |
| 彩虹橋城鎮目的地 | 23 |
| 有城內入口的室內地圖 | 38 |
| 靜態放置位置，城鎮 | 1,470 |
| 靜態放置位置，室內 | 891 |
| 排除，現有走動名單 | 155 |
| 排除，現有隱藏或移除名單 | 20 |
| 排除，隱藏、傳送外觀與透明控制器 | 244 |
| 排除，可辨識的路標或公告牌 | 71 |
| 待確認，同一位置鍵重複 | 60 |
| 待確認，外觀代號尚未解析 | 4 |
| 待確認，僅在 Web 站立清單中 | 3 |
| 待補可顯示名稱，已包含在清單 | 222 |

由上一版移出本批 1,413 筆，保留原有的 2,274 筆對應，並補入五個有城內入口的室內地圖共 87 筆。五張地圖是 pub_cat、arena_room、har_in01、yuno_in02 和 grademk。可用上一版 Git commit 取回本輪範圍外的歷史候選。

這是靜態來源盤點。遊戲運行中才啟用、替換或移動的 NPC，以及沿用一般外觀的特殊道具，需在實作前用玩家可見快照核對。保留同名 NPC 的完整 Native 內部名稱、檔案與行號。位置鍵格式為 map:sprite:x,y。重複鍵完整列在盤點表，暫不發給語音流程。

## 按角色計算的配音數量

目前有 **2,238 個配音角色單位**，對應 2,325 個有效位置。49 組同城分身或已核對的角色身分合併，減少 87 筆。不同城鎮各自計算。室內依盤點紀錄的入口歸屬；有多個城鎮共用入口的同一張室內地圖，實體位置只列一次，使用盤點選定的入口歸屬。

遊戲查找一律使用 map:sprite:x,y 位置鍵。配音清單透過 npc_ids 將同城可合併的位置連到同一 character_id。通用腳本、同名或共用外觀沒有單獨當成合併依據。角色身分缺證據的位置各自保留，因此 2,238 是目前有證據的保守工作量。

| 角色聲線狀態 | 數量 |
| --- | ---: |
| 單一暫選 | 887 |
| 使用者指定模型的首選試聽 | 7 |
| 同角色有多個暫選，待選定 | 8 |
| 尚無候選 | 1,336 |

## 聲線核對

此輪透過 Fish Audio 公開聲音庫完成 151 個去重後的搜尋詞，共 77 個名人、明星、網紅、動畫與遊戲等搜尋對象。63 個有標題及語言符合的候選。每詞先用相關度抓一頁，最多 50 筆，防止直接用人氣搜尋時混入無關熱門模型。程式再用 Unicode 正規化後的姓名及別名精確比對，要求語言一致，最後按聲音庫使用次數排序。並列、語言未確認或查詢失敗不選定。只有 zh 標記的模型不能因此證明會說粵語。這是命中範圍內的排名。

範圍內 2,361 筆位置中，960 筆已有暫選（含七個指定聲線），1,365 筆待補角色依據，36 筆非聊天物件保留盤點但無聲線。角色用途相符時，先安排具名且轉換超過 1,000 次的聲線。其次使用語言相符、標籤適合且超過 1,000 次的熱門聲線，最後保留使用次數較少的具名候選。使用次數取 Fish Audio task_count。

角色、位置及語言需在試聽後確認。既有手選模型只認原 NPC 位置鍵，七個新指定模型的首選存在 suggested_npc_id，正式 npc_id 保持待確認。全部維持 ready_for_generation=no。這一輪使用已保存的 Fish Audio 資料進行本機比對。

[Fish Audio CLI 聲音庫參數](https://docs.fish.audio/cli/reference)
[Fish Audio 聲音搜尋與排序說明](https://docs.fish.audio/api-reference/sdk/go/client)

## 指定聲線首選試聽

| Fish Audio 模型 | NPC | 位置鍵 |
| --- | --- | --- |
| [铃](https://fish.audio/app/m/1a5dd24226294e109e82c0c1e689e019/) | Guide | prontera:105:154,187 |
| [千登世郁子](https://fish.audio/app/m/2e028cf47b584f92b62d4109b77dbb37/) | Inn Employee | prt_in:53:61,141 |
| [宇智波斑](https://fish.audio/app/m/a15eaf9a9bb94e82b814834219e327ea/) | Royal Guard | prontera:105:150,331 |
| [仙侠古风女声](https://fish.audio/app/m/c4119192a4b640c5a002b4bc3627a960/) | Nun | prt_church:79:108,124 |
| [邵氏男声](https://fish.audio/app/m/f647a6f1aed04aa69db8f8f52cecfcfe/) | Sea Captain | amatsu:709:194,79 |
| [邵氏女声](https://fish.audio/app/m/ab99ff8b0bb34cceb769eeb719da214c/) | Drama Teacher | amatsu:760:243,202 |
| [安魂曲](https://fish.audio/app/m/3acb4760f4e348eaa26df643e2205c47/) | Bard | prt_church:741:89,108 |

## 檔案與來源

| 檔案 | 用途 |
| --- | --- |
| npc-inventory.csv | 地圖、座標、原始外觀、Native 名稱、來源行號與盤點狀態 |
| inventory-provenance.json | Web SHA、Native 外觀表 SHA、實際讀入的 Native 檔案 SHA256、室內入口、來源行號及待確認差異 |
| rainbow-towns.json | 依正式機磁碟資料重算的彩虹橋城鎮清單、落點及輸入雜湊 |
| read-rainbow-towns.mjs | 唯讀執行正式機地圖目錄計算及彩虹橋城鎮分頁篩選 |
| npc-character-voice-index.csv | 按城鎮去重的配音角色，每列附所有對應位置鍵 |
| dedupe-characters.py | 依目前索引和角色身分證據重算 |
| npc-voice-index.csv | 以相同位置鍵連回盤點，有聲線時含 Fish Audio reference_id 及模型頁 |
| fish-catalog.json | 查詢時間、命中的模型、語言、使用次數、排行及錯誤 |
| voice-search-seed.json | 多語姓名、作品及既有明星對照來源。前 41 位沿用本機「明星聲線母語核對.json」，另加 36 條搜尋種子 |
| fish-popularity-zh.json | 按 task_count 排序的 200 個中文模型，供通用聲線選角 |
| user-selected-voices.json | 使用者指定七個模型，紀錄代碼、模型原名、語言、轉換數和優先級 |
| existing-voice-choices.json | 本機「明星聲線人工指定.json」的既有指定，用於避免今後覆蓋同鍵 |
| build-inventory.py | 讀取來源檔及 Web Git 物件並再生成清單 |
| match-voices.py | 由姓名和角色規則重新查詢並匯出候選 |

實際盤點以 terminal-arpg 的 origin/main 124df3731e30d8d0978c3f04357109f3cc3adef8 的城鎮、場景和移動表，搭配正式機磁碟上的 Renewal 載入鏈與腳本清單。城鎮以正式機磁碟上 dashboard 模組及地圖資料重算城鎮清單，重用 player-rainbow-bridge.js 的實際分頁條件。未用玩家帳號發起傳送。室內從城鎮追蹤已載入的 Native 門口，只經有室內證據的地圖繼續往下找。部分室內限制直接傳送，仍可由城內入口進入。src/map/npc.hpp 的數字對照來自 Native 本機參考 23c47bfee3a4a1dae21754fb7a4e3ed32d3f657a，另載入 Native 本機執行環境的自訂常量。該參考 SHA 不代表正式機執行檔版本。每份輸入的雜湊可在來源檔核對。

## 後續驗收

1. 用玩家可見快照確認精確位置鍵、原生商店或任務點擊的既有行為，以及待確認項目。
2. 以相同鍵保存角色設定、固定台詞與音檔索引。先選定並驗證聲線，生成新台詞音訊時沿用同一 reference_id。
3. 共用現有聊天 UI。尚無大圖的角色需有安全的顯示方式，並驗收桌面及手機點擊。
