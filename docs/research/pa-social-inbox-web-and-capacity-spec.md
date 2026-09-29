# PA Social Inbox: Web Integration and Capacity Benchmark Spec


## 6. 控制權切換（S6 Web 部分）

Native ed51cb1 已在分派前檢查控制權。Web 需要：

1. 單一 CAS helper `setControlAuthority(charId, next, expectedEpoch, changedBy)`：`UPDATE persistent_agent_control_authority SET control_authority=?, authority_epoch=authority_epoch+1, changed_by=?, updated_at=NOW(3) WHERE char_id=? AND authority_epoch=?`（第一次切換以 INSERT 建立 epoch 1）；影響 0 列即回 409 AUTHORITY_EPOCH_CONFLICT。這是唯一寫入點。
2. 玩家只能在 PLAYER_DIRECTED 與 AUTONOMOUS 之間切換自己的角色；切換到 AUTONOMOUS 前，帳號必須在 `account_external_identity` 有 discord 綁定，否則回 403 DISCORD_IDENTITY_REQUIRED，UI 顯示「請先綁定 Discord」。
3. WORLD_OWNED 與 ADMIN_OVERRIDE 只能由 Admin 路由設定；居民帳號系列（例如 `gi_resident_001`）不可 Web 登入。
4. `queueOwnershipCommand` 寫入指令時帶 `issuer='WEB'` 與目前 `authority_epoch`；角色為 AUTONOMOUS 或 WORLD_OWNED 時在 Web 端先回 409 AUTHORITY_MISMATCH。
5. Admin 隔離恢復的直接 INSERT 帶 `issuer='ADMIN'`。
6. 自主期間唯讀（使用者決策 2026-09-29，修正版）：角色為 AUTONOMOUS 時，Player Web 所有頁面照常可以查看（掛機頁、背包、裝備、技能、任務、地圖、商店、倉庫、精煉、聊天紀錄等），但任何會影響角色的操作一律不能執行，包括送出聊天、使用或移動物品、穿脫裝備、商店買賣、倉庫存領、精煉、插卡、技能加點、任務操作、傳送、掛機設定與開始停止掛機。這些控制項維持原有樣式，點擊時不送出請求，改顯示提示「角色自主中，請先停止自主」。畫面固定顯示一個「自主中」狀態與唯一可用的操作「停止自主」（收回控制）。收回時 epoch 加一，Life Director 尚未執行的指令全部失效，操作恢復。
7. 伺服器端同步把關：前端提示只是呈現。AUTONOMOUS 時所有會改變角色的 Player API（含聊天送出）一律回 409 AUTHORITY_MISMATCH，前端把此錯誤顯示為同一句提示「角色自主中，請先停止自主」；只有停止自主例外。Native control authority fence 再拒絕任何 issuer=WEB 的指令。前端被繞過也不會搶到控制權。讀取類 API 不受影響。
8. 傳送動畫：自主角色（AUTONOMOUS 與 WORLD_OWNED）的傳送一律不播放彩虹橋動畫，擁有者正在看也不播；掛機頁只更新地圖與時間軸一筆「前往某地」。

驗收：Source 測試覆蓋 CAS 衝突、無 Discord 被拒、AUTONOMOUS 時每一個會改變角色的 Web API（含聊天）被拒、讀取 API 正常；Synthetic 驗證 STALE_AUTHORITY_EPOCH；Browser 以 TEST_PLAYER 逐頁驗證：開啟自主後各頁仍可查看、每個操作點擊後只出現「角色自主中，請先停止自主」且沒有送出請求、直接呼叫 API 也被拒、停止自主後操作恢復、自主傳送不播放動畫。
```text
STATUS                    = SPEC / NOT IMPLEMENTED IN WEB
NATIVE_DEPENDENCY         = ghost-island-rathena codex/m1-combat-engagement-v1 @ 5f994ce
OWNER_SUGGESTED           = A (Dashboard / API)，Browser 驗收 B
CONFLICT_NOTE             = F 線 G8L-70 正在發布 6fed3788 聊天就緒修正；本規格在其關閉後施工
```

## 1. 現況（Web 基準 b5cf63c5）

- 讀取：GET `/api/social` → `readSocialEvents(id)` 讀 `instancesRoot/<id>/social.jsonl`。OpenKore Exit 後只剩語音由 Dashboard 自己寫入，其他人的訊息沒有 producer。
- 送出：POST `/api/social` 在 `runtimeMode !== 'isolated-test'` 時，對 SERVER_AGENT 角色回 501 CAPABILITY_NOT_NATIVE。隔離測試路徑 `queueSocialAction` 走舊的 OpenKore 指令格式（`social_<channel>` 加 tab 分隔字串）。
- Native 已有 `social_public`、`social_private`（payload `{target,message}`）、`social_party`、`social_emotion` 等動作，經 rAthena 權威送出並寫 SOCIAL_ACTION_SENT；每次成功會使 persistent_agent_state revision 前進。

## 2. 讀取改造

新資料來源 `persistent_agent_inbox`（Native 5f994ce，schema `upgrade_20260929_pa_social_inbox.sql`）。

| 欄位 | 用途 |
|---|---|
| inbox_id | 游標；客戶端以 `after=<inbox_id>` 增量讀取 |
| kind | WHISPER、AREA、PARTY → 前端頻道 private、public、party |
| sender_name, message | VARBINARY；以 `HEX()` 讀出，`decodeHexText`（UTF-8）解碼，與 live_dialog 相同 |
| sender_char_id | 0 表示伺服器訊息或跨 map-server |
| created_at | 轉成 `at`（毫秒） |

建議：

1. 新函式 `readServerAgentInbox(account, afterId, limit=50)`：`SELECT inbox_id,kind,HEX(sender_name),HEX(message),UNIX_TIMESTAMP(created_at)*1000 FROM persistent_agent_inbox WHERE char_id=? AND account_id=? AND inbox_id>? ORDER BY inbox_id LIMIT 50`。char_id 與 account_id 一律取自已驗證 session，不接受 query 參數。
2. 自己送出的訊息：讀 persistent_life_event 的 SOCIAL_ACTION_SENT（facts.channel、target、message），與 inbox 依時間合併，type = chat，sender = 自己的角色名。
3. GET `/api/social`：SERVER_AGENT 角色回傳 inbox 加自己送出的訊息；非 SERVER_AGENT 角色維持 social.jsonl。語音維持現有 appendSocialEvent。
4. revision 改為 `inbox:<max inbox_id>:<max SOCIAL_ACTION_SENT event_id>`。
5. Schema 不存在時回傳空陣列並標記 `inboxAvailable=false`，UI 顯示「收訊尚未啟用」；不得回 500。

## 3. 送出改造

1. `ownershipActions` 加入 social_public、social_private、social_party、social_emotion。
2. POST `/api/social` 在 SERVER_AGENT 角色時改走 `queueOwnershipCommand(account, charId, {action:'social_public', message})`；密語用 `{action:'social_private', target, message}`。沿用現有的 80 字、控制字元、指令字首與 enforceSocialRateLimit 檢查。
3. 回應為 HTTP 202 加 commandId；成功以 command_status = CONFIRMED 加 SOCIAL_ACTION_SENT 事實判定，REJECTED 顯示 reason（MESSAGE_REJECTED_BY_NATIVE_POLICY、TARGET_REJECTED_BY_NATIVE_POLICY、EMOTION_RATE_LIMITED 等）。
4. Revision 風險：social 指令使用 expected_revision CAS，成功後 revision 前進。送出前重新讀取目前 revision；同頁面的其他控制（掛機、配點）在收到 CONFIRMED 後必須刷新 revision，否則會得到 stale_revision。建議先以單元測試覆蓋「送聊天後立即停止掛機」。

## 4. 驗收

| 層 | 內容 |
|---|---|
| Source | inbox 讀取 SQL 綁定 session 的 char_id 與 account_id；未知 schema 不報錯；送出路由只接受白名單 action |
| Synthetic | 以 player-scenario-runner 模擬兩個 SERVER_AGENT 角色：A social_private → B inbox 出現 WHISPER；A social_public → 同地圖 B 出現 AREA |
| Browser（真實） | 兩個 TEST_PLAYER：A 密語 B、A 一般聊天、同隊 A 隊伍聊天；B 的網頁 5 秒內顯示；A 的網頁顯示自己已送出；Desktop 與 Mobile |

Browser 驗收前不得宣告 PLAYER_WEB_CHAT = PASS。

## 5. 容量量測（S4）設計

環境：隔離 harness（`.tmp-pa-iso-runtime` 內新建獨立目錄），獨立 MariaDB schema 與非 Production 連接埠；與 Production 同一台主機時，只在離峰執行並監看 Production map-server CPU，超過 70% 立即中止。

| 項目 | 設定 |
|---|---|
| Native | 5f994ce（含 S1 到 S3 與收訊） |
| 規模 | 10、50、100 位 SERVER_AGENT resident；半數 AUTO_FARM、半數 PERSISTENT_IDLE；各 30 分鐘 |
| 對照 | 同規模下 0414a4c 之前（b537717 以前）與之後的 read model 寫入 |
| 指標 | map-server timer 延遲 p50／p95／max；MariaDB `SHOW GLOBAL STATUS` 的 Com_insert、Com_delete、Com_update、Com_commit 每秒差值；map-server CPU 與記憶體；指令 requested→accepted 延遲；live status 年齡 |
| 門檻（暫定） | 指令接受 p95 < 2 s；live status 年齡 p95 < 3 s；map-server CPU < 單核 50%；timer 延遲 p95 < 50 ms |
| 產出 | 每規模一列數據、結論「建議居民上限」，寫回 character-autonomy 研究文件第 15 節 |

執行需要建立大量測試帳號與角色（fixture，TEST_SUPERUSER），屬於隔離環境的 fixture 建置，不得觸碰 Production 資料。
