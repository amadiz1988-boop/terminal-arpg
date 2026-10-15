# 聊天上線整合驗收清單（G8L-245）

> 僅文件。所有旗標名稱與行號皆讀自程式碼（Web：`origin/main` c7a2f497，含 PR #144 表情 21fb3b66；Native：`origin/main` 480c377，含 PR #35 語音；未合併分支另註明：公會 `feat/G8L-251-guild-chat` 06572cef）。
> 行號會隨後續提交位移，上線前請以 `git grep -n <旗標名>` 重新確認。
> 本文不含帳號、密碼與正式 DB 指令；測試一律使用 `web_account_flags.is_test=1` 的 GM 測試帳號（`ops/ro-stack/dashboard.mjs:4958`，`web_account_flags` 欄位）。

## 1. 旗標總表

| 功能 | 旗標／常數 | 定義位置 | 現行預設 | 所在分支 |
|---|---|---|---|---|
| 公會 | `GUILD_CHAT_NATIVE_RECEIPT`（讀環境變數 `PA_NATIVE_GUILD_CHAT_ENABLED === '1'`） | `ops/ro-stack/dashboard/public-chat-contract.mjs:40`（分支內） | 關（環境變數未設） | **僅** `feat/G8L-251-guild-chat` 06572cef（未合併，main 無此旗標） |
| 隊伍 | `PARTY_CHAT_NATIVE_RECEIPT` | `public-chat-contract.mjs:24` | `false` | main |
| 密語 | `WHISPER_CHAT_NATIVE_RECEIPT` | `public-chat-contract.mjs:16` | `false` | main |
| 全服 | `GLOBAL_CHAT_NATIVE_RECEIPT`（讀環境變數 `PA_NATIVE_GLOBAL_CHAT_ENABLED === '1'`） | `public-chat-contract.mjs:31` | 關（環境變數未設） | main |
| 語音 | `VOICE_NATIVE_LIVE_VERIFIED` | `ops/ro-stack/dashboard/voice-message-contract.mjs:40`（取用於 `:103`，由 `voiceFeatureReason` `:106` 擋下） | `false` | main |
| 語音保存 | `VOICE_RETENTION_MS`（= `VOICE_RETENTION_DEFAULT_MS` 86400000）；環境變數 `RO_VOICE_RETENTION_MS` 覆寫 | `voice-message-contract.mjs:28-30`、`:37` | 24 小時 | main |
| 語音長度 | `maxDurationMs` 15000、`minDurationMs` 250；環境變數 `RO_VOICE_MAX_DURATION_MS` 覆寫 | `ops/ro-stack/config/voice-limits.json`、`config/voice-limits.mjs:8,22`；匯出為 `VOICE_MAX_DURATION_MS` `voice-message-contract.mjs:18` | 15 秒 | main |
| 表情 | `EMOTION_NATIVE_RECEIPT` | `ops/ro-stack/dashboard/emotion-contract.mjs:15` | `false` | main（PR #144，21fb3b66 已合併） |
| 未讀數 | 無旗標 | 行為在 `ops/ro-stack/dashboard/chat-unread.js`（載入於 `index.html:1497`） | 隨前端部署即生效 | main |
| 系統訊息 | 無旗標（Native 資料表缺少時 read model 自動退為不可用，`ops/ro-stack/persistent-agent/system-message-read-model.mjs:23`） | `dashboard/system-message-contract.mjs`（`SYSTEM_MESSAGE_SCHEMA` `:8`） | 隨部署即生效 | main |

說明：
- 前四項是「Native 回執旗標」：`false` 時該頻道在 `enabledChatActions`（`public-chat-contract.mjs:46`）被排除，送出回 `501 CAPABILITY_NOT_NATIVE`，收取也不讀回執。
- 全服與公會是部署環境變數（`PA_NATIVE_GLOBAL_CHAT_ENABLED`、`PA_NATIVE_GUILD_CHAT_ENABLED`），翻轉＝設環境變數並重啟 Web；其餘皆為原始碼常數，翻轉＝改常數並重新部署。
- 公會的 Web 程式碼（`GUILD_CHAT_ACTION` `:38`、`GUILD_CHAT_RECEIPT_SCHEMA` `:39`，皆在分支 `feat/G8L-251-guild-chat`）合併前，main 上不存在，無法開啟。
- 速率限制 key：公會 `chat_guild`（分支 `dashboard.mjs:8090`）；main 上全服 `chat_global`、隊伍 `chat_party`、其餘 `chat_public`（`dashboard.mjs:8091`）。

## 2. 各功能的 Native 相依與 Web 狀態

| 功能 | PA action／回執 schema | Native 相依（`origin/main`） | Web | 目前狀態 |
|---|---|---|---|---|
| 全服 | `social_global`／`pa-global-chat-v1`（scope `server`，authority `rathena.intif_broadcast2`） | Native PR #31（`a7fd031`，G8L-239-social-global），`conf/persistent_agent_commands.json:1152` | main（`public-chat-contract.mjs:29-31`） | Native 已合併；Web 預設關 |
| 隊伍 | `social_party`／`pa-party-chat-v1`（authority `rathena.party_send_message`，recipients 欄位） | Native PR #28（`8f31a37`，G8L-250-party-chat-receipt）；契約 `tools/pa-command-contract/PublicChatNativeContract.md` 的「Party chat observation」 | main（`public-chat-contract.mjs:22-24`） | Native 已合併；Web 預設關，須 #28 實際上線並驗證回執後才開 |
| 公會 | `social_guild`／`pa-guild-chat-v1`（channel/scope `guild`；Native 回執 `persistent_agent.cpp:9878`） | Native PR #33（`688332f`，G8L-251-social-guild），`persistent_agent_commands.json:1112` | **僅**分支 `feat/G8L-251-guild-chat`（06572cef，已同步 main 21fb3b66）；`social_guild` 不經 `intif_broadcast`，無系統分頁鏡射，不需去重 | Native 已合併；Web 未合併，合併後預設關 |
| 密語 | `social_whisper`／`pa-whisper-chat-v1`（authority `rathena.clif_wis_message`；目標 ≤23 bytes，`WHISPER_TARGET_MAX_BYTES` `:17`） | Native PR #32（`a832eea`，G8L-241-social-whisper），`persistent_agent_commands.json:1092` | main（`:14-17`） | Native 已合併；Web 預設關 |
| 語音 | `social_voice`／`pa-voice-v1`（`voice-message-contract.mjs:12-14`；Native 回執 `persistent_agent.cpp:9851`，scope `area`） | Native PR #35（`480c377`，G8L-244-voice-contract），`persistent_agent_commands.json:1202`；Native 長度上限預設 15000 ms（`persistent_agent.cpp:9474`） | main（`ops/ro-stack/voice-message-service.mjs`） | Native 已合併；Web 預設關，須 Native 實際上線並實機驗證後才開 |
| 表情 | `social_emotion`／`pa-emotion-v1`（`emotion-contract.mjs:9-11`） | Native 有指令 `social_emotion`（`persistent_agent_commands.json:1192`、`persistent_agent.cpp:9621`、允許清單 `social_emotion_allowed` `:9507`），**但 Native main 找不到 `pa-emotion-v1` 回執** | main（PR #144 已合併） | 阻擋於 Native 回執 |
| 未讀數 | 無 | 無（純前端，觀察 `#chatFeed`） | main | 隨部署生效 |
| 系統訊息 | `pa-system-message-v1`（kind `broadcast`，scope `all_client`） | Native PR #30（`cfe43cf`，G8L-245-system-messages）；資料表 `persistent_agent_system_message`，Native 端保留 30 分鐘（`persistent_agent_state.cpp:2992`） | main（`system-message-contract.mjs`、`system-message-read-model.mjs`） | 兩邊已合併 |

數值（皆出自程式碼）：訊息 ≤ 80 bytes／80 字（`PUBLIC_CHAT_MAX_BYTES`、`PUBLIC_CHAT_MAX_CHARS` `public-chat-contract.mjs:7-8`，Native `social_message_valid` `persistent_agent.cpp:9451`）；系統訊息 `SYSTEM_MESSAGE_MAX_BYTES` 255；語音 0.25–15 秒、上傳上限 `VOICE_MAX_BYTES` 由 `voice-limits.json` 公式導出（15 秒 × 32000 bps ÷ 8 × 2 = 120000 bytes）；語音清除掃描間隔 `VOICE_SWEEP_INTERVAL_MS` 60000（`voice-message-service.mjs:12`）；語音發送節流 3000 ms／帳號（`dashboard.mjs:8068`，key 見 `voice-message-contract.mjs:23`）；封鎖清單上限 `VOICE_BLOCK_LIST_MAX` 20（`:25`）；未讀徽章超過 99 顯示 `99+`（`chat-unread.js:29`）。

## 3. 開啟順序與回滾

原則：**每個旗標獨立一次部署（single-item deploy）**，每次部署後先完成第 4 節對應測試與證據，通過才進下一項。任何一項失敗即回滾該項，不影響已開的項目。

| 步驟 | 項目 | 前置條件 | 開啟動作 | 回滾 |
|---|---|---|---|---|
| 0 | 未讀數、系統訊息 | Native #30 已部署，`persistent_agent_system_message` 表存在 | 無旗標；隨 Web 部署驗收 | 回退該次 Web 部署（前端 `chat-unread.js` 與 read model 無資料遷移） |
| 1 | 全服 `PA_NATIVE_GLOBAL_CHAT_ENABLED=1` | Native #31 已上線並實際產生 `pa-global-chat-v1` 回執 | 部署環境設 `PA_NATIVE_GLOBAL_CHAT_ENABLED=1` 並重啟 Web | 移除該環境變數並重啟 Web（頻道回到 `CAPABILITY_NOT_NATIVE`） |
| 2 | 密語 `WHISPER_CHAT_NATIVE_RECEIPT` | Native #32 已上線，回執 `pa-whisper-chat-v1` 已驗證 | 常數改 `true`，單獨部署 | 常數改回 `false` 後部署 |
| 3 | 隊伍 `PARTY_CHAT_NATIVE_RECEIPT` | **Native #28 已上線且其 `pa-party-chat-v1` 回執（含 recipients）已驗證** | 常數改 `true`，單獨部署 | 常數改回 `false` 後部署 |
| 4 | 公會 `PA_NATIVE_GUILD_CHAT_ENABLED=1` | 先把 `feat/G8L-251-guild-chat` 合併進 main；Native #33 已上線，`pa-guild-chat-v1` 已驗證 | 部署環境設 `PA_NATIVE_GUILD_CHAT_ENABLED=1` 並重啟 Web，單獨部署 | 移除該環境變數並重啟 Web（頻道回到 `CAPABILITY_NOT_NATIVE`） |
| 5 | 表情 `EMOTION_NATIVE_RECEIPT` | PR #144 已在 main；Native 先實作並上線 `pa-emotion-v1` 回執（目前不存在） | 常數改 `true`，單獨部署 | 常數改回 `false` 後部署 |
| 6 | 語音 `VOICE_NATIVE_LIVE_VERIFIED` | Native #35（`social_voice`／`pa-voice-v1`）已上線且實機測試通過 | 常數改 `true`，單獨部署 | 常數改回 `false` 後部署；`sweep()` 於功能關閉時會清空所有已存語音檔與資料列（`ops/ro-stack/voice-message-service.mjs:219-223`），屬預期行為，須事先告知 |

排序理由：0 無相依；1–3 依 Native 已合併狀態且風險由低到高（全服、密語為單向可驗；隊伍須成員可見性證明）；4 受未合併的 Web 分支阻擋、5 受 Native 缺少 `pa-emotion-v1` 回執阻擋、6 須 Native #35 上線與實機驗證，放最後。1–3 內順序可對調，但「隊伍必須在 Native #28 上線且回執驗證後」為硬性規定。

## 4. GM 測試角色逐步驗收

通用前置：
- 使用 `is_test=1` 的 GM 測試帳號，建立兩個角色：**角色 A**（發送者）、**角色 B**（觀察者）；需要「非成員」時另用角色 C（未入隊／未入公會）。
- 角色須為駐留代理（SERVER_AGENT）且在線，否則回 `CHAT_CHARACTER_OFFLINE`（`public-chat-contract.mjs:99-110`）。
- 環境與安全（全服／廣播類測試）：§4.1（全服頻道）與 §4.8（GM 觸發 `intif_broadcast`）的訊息所有在線玩家都看得到。一律先在 staging 或隔離測試（isolated-test）realm 執行；若正式環境無法避免，須先公告測試時段與內容，且只送無害文字（例如「聊天驗收測試，請忽略」）。
- 通用證據：`persistent_agent_command` 該筆 `command_status='CONFIRMED'`，`result_json` 內 `schema` 與 `channel` 符合下列各項。證據僅以唯讀查詢取得，不貼連線資訊。

### 4.1 全服（`PA_NATIVE_GLOBAL_CHAT_ENABLED=1` 後）
1. A、B 皆在線、處於不同地圖。
2. 先確認已依「環境與安全」於隔離／staging realm 執行（正式環境須先公告）。A 選「全服頻道」送出一則 ≤80 bytes 無害文字。
3. 預期 UI：A 端出現自己的行；B 端「全服」分頁出現該行（徽章標「全服」），B 的「系統」分頁不應重複出現同一行（鏡射去重，`readGlobalChatMirrors` `system-message-read-model.mjs:31-41`、`readSocialFeed` `:48`）。
4. 預期證據：`action='social_global'`、`command_status='CONFIRMED'`，`result_json.schema='pa-global-chat-v1'`、`channel='global'`、`scope='server'`。
5. 反向：旗標關閉時送出得到「此頻道尚未開放」（`CAPABILITY_NOT_NATIVE`）。
6. 超長（>80 bytes）→ `CHAT_MESSAGE_TOO_LONG`；以 `@` 或 `/` 開頭 → `CHAT_COMMAND_PREFIX_FORBIDDEN`。

### 4.2 密語
1. 案例一（目標在線）：A 以密語頻道填入 B 的角色名（≤23 bytes）送出。預期：B 的「密語」分頁收到；A 端顯示已送出；證據 `social_whisper` CONFIRMED、`schema='pa-whisper-chat-v1'`、`scope='whisper'`，回執只列 B 一個收件者。
2. 案例二（目標離線／不存在）：改填離線角色名。預期 UI「對方不在線上或角色不存在」（`WHISPER_TARGET_OFFLINE`）；證據該筆 `REJECTED`，無回執。
3. 案例三（第三人隱私）：角色 C 在線但非收件者，C 的任何分頁都不得出現該密語。
4. 不填對象 → `CHAT_TARGET_REQUIRED`；對象 >23 bytes → `CHAT_TARGET_INVALID`。

### 4.3 隊伍
1. 前置：A、B 組同一隊，C 不在該隊。
2. A 在「隊伍」頻道送出。預期：B 收到；C 完全看不到；證據 `social_party` CONFIRMED、`schema='pa-party-chat-v1'`、`scope='party'`、`recipients` 含 A、B 不含 C。
3. 反向：A 離隊後再送 → `PARTY_MEMBERSHIP_OR_NATIVE_REJECT`（UI「尚未加入隊伍，或遊戲伺服器拒絕此訊息」）。
4. Native #28 回執未驗證前不得執行本節（旗標仍 `false`）。

### 4.4 公會（`PA_NATIVE_GUILD_CHAT_ENABLED=1` 後；須先合併 `feat/G8L-251-guild-chat`）
1. 前置：A、B 同公會，C 不在該公會。
2. A 在「公會」頻道送出。預期：B 收到，C 看不到；證據 `social_guild` CONFIRMED、`schema='pa-guild-chat-v1'`、`channel='guild'`、`scope='guild'`。
3. 反向：C（無公會）送出 → 明確拒絕（Native `GUILD_MEMBERSHIP_REQUIRED`，`persistent_agent.cpp:9721`）、不外洩給任何人。
4. 公會行不應同時出現在 B 的「系統」分頁（無鏡射，不需去重）。
5. 旗標關閉（環境變數未設）時送出得到「此頻道尚未開放」（`CAPABILITY_NOT_NATIVE`）。

### 4.5 語音（Native #35 已合併，須先上線並實機驗證）
1. 旗標關閉時錄音鍵停用，上傳回 `VOICE_NATIVE_UNVERIFIED`（「語音訊息尚未開放」）。
2. 開啟後 A 錄 3 秒音訊送出。預期：B 可播放；語音回執範圍為 `area`（`persistent_agent.cpp:9851`），可見者為發送者與所有回執收件人（排除封鎖者）：同一區域內的其他角色 C 應可見；C 在區域外、或 C 已封鎖 A，則不可見（回執 recipients 為依據）；若 B 已封鎖 A，B 看不到。證據：`web_social_voice` 有該列，`persistent_agent_command.action='social_voice'` CONFIRMED，`schema='pa-voice-v1'`。
3. 時長限制：錄音達 15 秒自動停止；刻意上傳 >15 秒 → `VOICE_DURATION_INVALID`（「語音長度需在 0.25 至 15 秒之間」）；<0.25 秒同樣拒絕；超過大小 → 413 `VOICE_TOO_LARGE`。
4. 保存 1 天且過期真刪：過期後（`created_at` 距今 ≥ `VOICE_RETENTION_MS`＝24 小時，掃描間隔 60 秒）播放回 `VOICE_NOT_FOUND`（「語音訊息不存在或已過期」）；證據：`web_social_voice` 列已不存在，磁碟上的對應檔案也已刪除（`purge`，`voice-message-service.mjs:204-228`）。無法等 24 小時時，於**隔離測試環境**（`isolated-test` 且 `RO_VOICE_TEST_ENABLED=1`）以 `RO_VOICE_TEST_RETENTION_MINUTES` 縮短驗證（該模式下 `RO_VOICE_RETENTION_MS` 會被忽略，`voice-message-contract.mjs:96-101`），結束後還原，不於正式環境改動；正式環境的覆寫變數才是 `RO_VOICE_RETENTION_MS`。
5. 被 Native 拒絕的語音在一個掃描間隔後同樣被刪。

### 4.6 表情（PR #144 已合併；須先具備 Native `pa-emotion-v1` 回執）
1. 表情鈕在連線後即可開啟選單；旗標關閉時顯示「尚未開放」。
2. 開啟後 A 選一個選單內表情。預期：同區域的 B 看到；遠處角色看不到（回執 scope `area`）。
3. 證據：`social_emotion` CONFIRMED、`schema='pa-emotion-v1'`、authority `rathena.clif_emotion`。
4. 不在 Native 允許清單的 emotionId → `EMOTION_NOT_ALLOWED`。

### 4.7 未讀數（無旗標）
1. B 停在非「全部」的某分頁（例如「一般」）。A 在「全服」或「隊伍」送出一則。
2. 預期：B 的該頻道分頁出現徽章數字 1，「全部」徽章為各分頁總和；超過 99 顯示 `99+`。
3. B 點開該分頁後徽章清除；點「全部」清除所有。
4. 自己送出的行（pending／own／error）不計未讀；重新登入、切換角色、首次載入的歷史不計未讀。
5. 證據：純前端行為，以畫面截圖與瀏覽器 console 無錯誤為證；無 DB 證據。

### 4.8 系統訊息（無旗標）
1. 前置：Native #30 已部署，表 `persistent_agent_system_message` 存在。
2. 先確認已依「環境與安全」於隔離／staging realm 執行（正式環境須先公告並用無害文字）。以 GM 在遊戲內觸發一則伺服器廣播（rAthena `intif_broadcast`／`intif_broadcast2`）。
3. 預期 UI：任何在線角色（含 A、B、C）的「系統」分頁出現該訊息，分頁唯讀、無法送出。
4. 預期證據：表內新增一列，`kind='BROADCAST'`，`facts` 內 `schema='pa-system-message-v1'`、`scope='all_client'`；Web 解析另要求 `facts.kind='broadcast'`（小寫）；超過 30 分鐘的列被 Native 刪除。
5. 反向：Native 表不存在時，Web 回報系統訊息不可用而非整體失敗。

## 5. 最終簽核表

| # | 項目 | 旗標／環境變數 | 前置 | 測試節 | 驗收人 | 日期 | 結果 | 回滾已演練 |
|---|---|---|---|---|---|---|---|---|
| 1 | 未讀數 | 無 | — | 4.7 | | | ☐ 通過 ☐ 失敗 | n/a |
| 2 | 系統訊息 | 無 | Native #30 | 4.8 | | | ☐ 通過 ☐ 失敗 | n/a |
| 3 | 全服 | `PA_NATIVE_GLOBAL_CHAT_ENABLED` | Native #31 | 4.1 | | | ☐ 通過 ☐ 失敗 | ☐ |
| 4 | 密語 | `WHISPER_CHAT_NATIVE_RECEIPT` | Native #32 | 4.2 | | | ☐ 通過 ☐ 失敗 | ☐ |
| 5 | 隊伍 | `PARTY_CHAT_NATIVE_RECEIPT` | Native #28 已上線且回執驗證 | 4.3 | | | ☐ 通過 ☐ 失敗 | ☐ |
| 6 | 公會 | `PA_NATIVE_GUILD_CHAT_ENABLED`（未合併分支） | 合併 `feat/G8L-251-guild-chat`＋Native #33 | 4.4 | | | ☐ 通過 ☐ 失敗 | ☐ |
| 7 | 表情 | `EMOTION_NATIVE_RECEIPT`（PR #144 已合併） | Native `pa-emotion-v1`（#144 已合併） | 4.6 | | | ☐ 通過 ☐ 失敗 | ☐ |
| 8 | 語音 | `VOICE_NATIVE_LIVE_VERIFIED`（15 秒、保存 24 小時） | Native #35 上線＋實機驗證 | 4.5 | | | ☐ 通過 ☐ 失敗 | ☐ |

整體簽核：全部列通過、每個已開旗標皆為獨立部署、回滾步驟已演練，方可宣告聊天上線。
