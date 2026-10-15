# RO 對話頻道與語音設計

更新日期：2026-09-11

## 原生系統盤點

鎖定版 OpenKore 與 rAthena 的文字聊天鏈路如下。網頁只提交型別化頻道與文字，OpenKore 發送封包，rAthena 決定可見範圍、資格與回送結果。

| 玩家頁分頁 | 原生送出 | 原生接收 | 條件 |
| --- | --- | --- | --- |
| 一般 | `sendChat()` | `packet_selfChat`、`packet_pubMsg` | 同畫面附近角色 |
| 密語 | `Misc::sendMessage(..., 'pm', ...)` | `packet_sentPM`、`packet_privMsg` | 指定角色在線且未封鎖 |
| 隊伍 | `sendPartyChat()` | `packet_partyMsg` | 已加入隊伍 |
| 公會 | `sendGuildChat()` | `packet_guildMsg` | 已加入公會 |
| 家族 | `sendClanChat()` | `packet_clanMsg` | 已加入家族 |
| 戰場 | `sendBattlegroundChat()` | `packet_pre/battleground_message` | 已加入戰場隊伍 |
| 地圖 | 密語目標 `#map` | rAthena `0x02C1`、OpenKore `npc_chat` | rAthena 地圖頻道 |
| 全服 | 密語目標 `#global` | 同上 | rAthena 全服頻道 |
| 交易 | 密語目標 `#trade` | 同上 | rAthena 交易頻道 |
| 支援 | 密語目標 `#support` | 同上 | rAthena 支援頻道 |
| 同盟 | 密語目標 `#ally` | 同上 | 已加入公會同盟 |
| 系統 | 唯讀 | `packet_sysMsg` | 伺服器訊息 |
| 全部 | 用戶端篩選 | 顯示全部事件 | 送出時使用一般頻道 |

來源：

- [OpenKore Commands.pm](https://github.com/OpenKore/openkore/blob/master/src/Commands.pm)
- [OpenKore Network Send](https://github.com/OpenKore/openkore/blob/master/src/Network/Send.pm)
- [OpenKore Network Receive](https://github.com/OpenKore/openkore/blob/master/src/Network/Receive.pm)
- [rAthena channels.conf](https://github.com/rathena/rathena/blob/master/conf/channels.conf)
- [rAthena clif.cpp](https://github.com/rathena/rathena/blob/master/src/map/clif.cpp)

## 公會聊天 Native 回條契約（G8L-251）

`social_guild` 的 `pa-guild-chat-v1` 回條以 `rathena.guild_send_message` 為 authority，`channel` 與 `scope` 均為 `guild`。`recipients` 記錄發送端列出的角色 ID，並非逐一送達確認。

- 同一 map-server 的公會成員：回條排除 `bg_id != 0` 的戰場（BG）成員，對齊 `GUILD_NOBG`。
- 其他 map-server 的公會成員：inter relay 送出時，發送端將公會資料中 `online` 且本地無 session 的成員列入 `recipients`；發送端無法取得其遠端 `bg_id`。
- **遠端 BG 成員會列入 `recipients`，但接收端 map-server 依 `GUILD_NOBG` 排除送達。** 因此，列入回條無法證明該成員實際收到 Native 公會訊息。
- inter relay 未送出時，回條不列遠端成員；發送端未載入公會資料時，`recipients` 為空，亦不能據此判定 relay 未送出。

來源：[Native 回條合約](https://github.com/amadiz1988-boop/ghost-island-rathena/blob/e0469db126bfed91d8029513d68ff754c60b62da/tools/pa-command-contract/PublicChatNativeContract.md#guild-chat-observation-g8l-251)、同版本 `src/map/persistent_agent.cpp` 的 `guild_chat_receipt` 與 `src/map/clif.cpp` 的 `clif_send`／`GUILD_NOBG`。本節記錄 Native PR #37 的來源行為；實機送達驗收尚未執行。

## 玩家介面

- 對話欄固定在基本訊息視窗下方，切換其他功能頁仍常駐。
- 頻道列可水平捲動，手機 390×844 不產生頁面橫向溢出。
- 密語分頁顯示角色名稱欄；系統分頁停用輸入；一般頻道提供 RO 表情與語音。
- 顏色區分一般、密語、隊伍、公會、同盟與系統訊息。
- 所有文字以 `textContent` 顯示，玩家內容不進入 OpenKore 命令解析器。

## 語音訊息

語音屬網頁擴充功能，RO 與 OpenKore 鎖定版沒有原生語音訊息封包。

- 瀏覽器以 `MediaRecorder` 取得麥克風，支援 MP4、WebM、Ogg、AAC。
- 每則 0.25 至 30 秒，最大 1 MB，每帳號至少間隔 3 秒。
- 只開放一般頻道。G8L-244 起收件人由 Native 決定：Web 先存檔（`web_social_voice`），再排入 PA 指令 `social_voice`（`voiceId`、`durationMs`）；rAthena 確認後寫入回條 `pa-voice-v1`，收件人是與一般聊天相同的 AREA_CHAT_WOC 範圍，扣除以 `/ex`、`/exall` 封鎖發話者的角色。
- 讀取 `/api/social/voice-feed`、播放 `/api/social/voice/<uuid>`（支援 Range）只限發話者與回條收件人，並扣除收件人自己的 Web 封鎖名單；播放網址不含檔案路徑、內網 IP 或後台位址。
- 檢舉：`POST /api/social/voice/<uuid>/report`（騷擾、洗頻廣告、不當內容、其他），寫入 `web_voice_reports`。
- 封鎖：`POST /api/social/blocks`（以看得到的語音指定對象）、`GET /api/social/blocks`、`POST /api/social/blocks/remove`，上限沿用 rAthena `MAX_IGNORE_LIST` 20。
- 保存期限：`VOICE_RETENTION_MS` 固定 24 小時（`VOICE_RETENTION_DEFAULT_MS`，僅可由 `RO_VOICE_RETENTION_MS` 覆寫，不會為空值），每分鐘清除過期與被 Native 拒絕的檔案；功能未開放期間清除所有已存檔。
- 發布旗標 `VOICE_NATIVE_LIVE_VERIFIED=false`：Native 實機測試通過前，正式環境錄音鍵維持停用。前端在 `voice-message-ui.mjs`。

## 2026-09-11 驗收

- 雙玩家實服：一般頻道、密語寄件與收件、地圖、全服、交易、支援、RO 表情均取得 rAthena 回送，繁中內容正確。
- 無資格測試：隊伍、公會、家族、同盟各自回送明確錯誤，未越權送出。
- 手機實機：本機與 Cloudflare HTTPS 均通過 13 分頁、密語欄、錄音、上傳與播放；兩次新錄音分別為 22,101 bytes 與 16,093 bytes，瀏覽器錯誤 0。
- 待驗收：建立真實隊伍、公會、家族、同盟與戰場後的多人雙向收發；聊天房、好友、封鎖、檢舉與語音管理。
