# 單角色離線備份／還原

遊戲外管理 CLI（CONNECTION 第三類例外），沒有 dashboard route、SSE、輪詢或常駐程序；不參與 Native 即時真相。預設只還原指定角色狀態，不是整庫 dump、刪角復活或跨角色經濟回捲工具。

**離線測試通過不代表正式可操作驗收通過。** 本 PR 不碰正式機、不啟動 rAthena／MariaDB、不改 Native／Web gate。真人 release 鏈、schema readiness 由中控另案裁定。

## 前提與 CLI

1. 目標 char 存在、account_id 相符、online=0。真人操作仍須中控授權及 audit；本 PR 不授權真人操作。
2. PA 必須 agent_enabled=0、runtime_state=INACTIVE、runtime_instance_id **IS NULL**；control_owner 與 ownership_state 皆為 OPENKORE／SERVER_AGENT。已 disable 的 SERVER_AGENT 是合法 fixture_unload 終態；CLIENT、QUARANTINED、空字串 instance、CLEAN_SHUTDOWN、enabled=1 一律拒絕。live_status.resident 必須 0、不能有 resident 列或 QUEUED／ACCEPTED／RUNNING 指令。
3. 讀取的狀態／證據／價值位置表必須 InnoDB。範圍鎖查詢的每個條件鍵都須是完整索引首欄；缺索引即 SCOPE_INDEX_REQUIRED，不自動 ALTER。未知 catalog 表或已知表未宣告的含 char 欄一律 UNKNOWN_SCOPE。缺少已宣告間接父表即 SCHEMA_REQUIRED。
4. 使用專案既有 Node／mysql2，測試需 node:sqlite（非 DB 服務）。明給 target，不讀 conf／client defaults；密碼只取 RO_DB_PASSWORD，不接受 password 旗標。
5. 操作者先建私人證據目錄與 ACL；Windows mode 0600 不代替 ACL。任一層 symlink／junction 拒絕。檔案使用 wx 建立、fsync，不覆寫；preimage 不可等於輸入檔。目錄操作中不得被別的程序替換。
6. DB 使用者需完整 catalog 可見性、範圍表 SELECT／INSERT／DELETE 與 locking read 權限；不需要 LOCK TABLES。不能用未驗證的正式權限猜測作授權。

僅語法示例，`.invalid` 不是正式地址：

```sh
node --max-old-space-size=2048 ops/ro-stack/character-backup.mjs backup \
  --host=offline-character.invalid --port=3307 --database=fixture --user=operator \
  --char-id=101 --account-id=10 --file=E:/evidence/character-before.json

node --max-old-space-size=2048 ops/ro-stack/character-backup.mjs restore \
  --host=offline-character.invalid --port=3307 --database=fixture --user=operator \
  --char-id=101 --account-id=10 --file=E:/evidence/character-before.json \
  --expected-sha256=<檔案外保存的64位小寫SHA256> \
  --preimage=E:/evidence/character-pre-restore.json
```

SHA256 必須存於檔外；是完整性核對，不是簽章。對同次讀入 bytes 驗 hash 再解析，不執行備份內 SQL／WHERE。`--confirm-writers-stopped` 已退休，會拒絕。

## 唯讀 catalog 預檢

```sh
node --max-old-space-size=512 ops/ro-stack/character-backup.mjs --check-catalog \
  --host=offline-character.invalid --port=3307 --database=fixture --user=operator
# 若預計備份帳號 opt-in 狀態，同時加 -IncludeAccount
```

同樣必須明給 target、以 `RO_DB_PASSWORD` 提供密碼；不接受 char/account ID、file、preimage 或 password 旗標。**只發出既有 inspect 的 5 句 information_schema SELECT**（TABLES、COLUMNS、STATISTICS、TRIGGERS、KEY_COLUMN_USAGE），不開交易、不鎖角色、不讀遊戲資料列、不產生備份檔、不 ALTER。採 metadata SELECT 權限即可；仍須有完整 catalog 可見性，工具不能證明 DB 帳號看得到所有物件。

stdout JSON：`tables` 逐表含 `name`、`classification`、`engine`、`engineRequired`；`unknownScope` 含未知表或已知表出現未宣告 char 欄的表名；`engineMismatches` 列必須 InnoDB 卻不符的表；`issues` 列全部拒絕原因碼。view／unique prefix 也會列出，不會遮住後續分類。exit 0＝`CATALOG_OK`，非 0＝`CATALOG_REJECTED` 或輸入／連線錯誤。輸入／連線錯誤仍以 stderr 安全原因碼回報。

預檢呼叫與 backup/restore **同一個 checkCatalog**，只將 fail-fast 改為收集原因；引擎規則不是「所有表都要 InnoDB」：可讀狀態／稽核／間接／價值邊界必須 InnoDB，ACCOUNT 依 IncludeAccount，EXCLUDED／GLOBAL 純分類不因 MyISAM 單獨拒絕。

exit 0 只表示 **catalog 守門通過**，不是已驗證指定角色可備份：沒有角色 ID，不能驗離線／常駐、pending、資料範圍、寵物蛋或真人授權；scope index 等條件仍由真正範圍讀取確認。檢查後 schema 也可能改變，backup/restore 不跳過自己的守門。不連正式機的 fixture 測試不代替真 MariaDB／權限驗收。

原始碼建表守門已另案排隊，不在本工具提供的保證內：自寫掃描器有已證實漏掃，候選 parser 也不支援現有 MariaDB migration 語法。未知表／未宣告 char 欄仍由預檢與 backup/restore 的共用 catalog 守門拒絕（UNKNOWN_SCOPE），不因拆出來源檢查而放行。五表／預檢的行為測試與變異沿用 Vitest `tests/**/*.test.ts`（`npm test`）自動入口，沒有第二條 npm pretest 或 notify baseline 變更。

## 停常駐 → 備份 → 恢復

- **is_test**：有管理員授權且既有 fixture gate 已啟用時，送 `fixture_unload`，等 Native 推送 CONFIRMED（不輪詢），以 SELECT 核對上述全部離線條件才 backup。要恢復時送既有 `fixture_reload`，等推送確認。工具只接受已完成終態，不替操作者 disable／清 online。
- **真人**：release_agent 的正式 Web gate 仍回 OPENKORE_HANDOFF_RETIRED。Native release 鏈雖已存在，本 PR 不加 admin.backup、不解除 gate。中控未提供合法停常駐鏈就停止；farm.stop、abandon、CLI quit 都不是停常駐，GM kick 也不能代替。
- **真人（G8L-211 起）**：`POST /api/admin/characters/:id/unload` 可把常駐真人放回 DB，用法見 `docs/admin-rescue-api.md`「真人角色生命週期」。它自動留的是列快照（admin-rescue-backup-v1），不是本文件的 v3 備份；要 v3 備份，等離線後照本文件做。release_agent 的 gate 不變。
- 修改與還原期間暫停對目標送指令，維持離線。保存 BACKED_UP 的 hash／schemaVersion／每表 count/hash。restore 使用全新 preimage；回退時將 preimage 當下一次 file、使用其外部 SHA，再指定第三個新 preimage。
- 沒收到 RESTORED 就保持目標離線。preimage 存在不代表 COMMIT 成功；連線中斷／COMMIT 回覆遺失交中控查 outcome，不能盲目 retry 或手寫 UPDATE。

## 原廠對照與明確 schema 登記

親查 rAthena `b2448676ca51128d76627d74c71cdfaeeeb6ab03`：`src/char/char.cpp:601–865` save、`:1372` 起 load、`:1991–2087` 刪角關聯，及 `sql-files/main.sql`。沿用原廠角色存讀鍵，不照搬刪角對家族／guild／反向 friends／寄件者的跨角色副作用。

- 原廠角色保存只回寫**狀態**；char_delete 反而 INSERT charlog（`:2074–2076`），行為 log 在 logs.sql。本專案沒有特性要求背離此形狀：PA 紀錄只讀存證、管理設定不回捲。
- 原廠用 mail.dest_id 定義收件人（`:2049`）。專案 `015-g8l-auction-mail.sql:88–118` 的 dest_char_id／mail_id 採相同父子對照，不再以欄名字面猜範圍。
- 原廠蛋以 `pet_id = card1|card2<<16 AND card0 = 256` 連 pet，只 JOIN inventory 與 cart（`char.cpp:1935–1939`）。`itemdb.hpp` 的 `CARD0_PET = 0x0100`（256）。孵化中的 pet 列是 `account_id=0, char_id=0, incubate=1`；孵出的 pet 仍只跟 `char_id`。本工具照同一把鑰匙還原背包與手推車的蛋及其 pet 列。倉庫蛋沒有角色鍵（原廠刪角也不 JOIN storage），仍 `PET_EGG_ACCOUNT_SCOPE_UNSUPPORTED`。對不到未孵化 pet 列、或該 pet 已屬別的角色／帳號，拒絕 `PET_EGG_OWNER_MISMATCH`，不刪該列。
- 未孵化 pet 的 char_id／account_id 都是 0，所有權只在蛋上，而且是全服性質。備份與還原在同一交易、任何 DELETE／INSERT 前，對 `inventory`、`cart_inventory`、`storage`、`guild_storage`、`mail_attachments`、`auction` 六張表以 `card0=256 AND card1=? AND card2=?` 加 `FOR UPDATE` 查全服。WHERE 不加 account_id、guild_id、char_id。只排除本次備份自己的 inventory／cart_inventory 蛋列，用該表主鍵比對，不得用帳號排除。storage、guild_storage、mail_attachments、auction 一律不排除，所以本帳號倉庫、本公會倉庫、本收件匣附件仍是 `PET_EGG_HELD_ELSEWHERE`。不靠 `unique_id`。`guild_storage_log` 有同樣欄位但是 append-only，維持 EXCLUDED，不回捲。`main.sql` 這六張表都沒有 card0 索引，所以這句是鎖定的蛋條件讀取，不是既有那個不鎖的 unique_id 證據掃描。已孵化的 pet（蛋已不在、char_id 是別的角色、incubate=0）不在未孵化 DELETE 條件裡，INSERT 會撞 pet_id 主鍵並整筆回滾，不蓋掉那一列。
- 原廠 `src/map/storage.cpp:913–945,955–981` 以目前角色 guild_id 找公會容器，加入成功才扣背包；`src/char/int_storage.cpp:39–41,84–109` 依 account_id／guild_id 存讀一般／公會倉庫。`src/char/int_mail.cpp:89–109` 保存 send_id、dest_id、zeny，寄出的價值仍屬另一角色收件匣。沿用這些所有權鍵；本工具限單角色回復，不能連共享倉庫／他角一起回捲，故在既有只讀 count/hash 機制中有變就拒絕，不自創另一套經濟補償。
- roBrowser [Storage.js](https://github.com/MrAntares/roBrowserLegacy/blob/master/src/Engine/MapEngine/Storage.js) 以 reqAddItem／reqRemoveItem 送封包、依 ADD_ITEM_TO_STORE／DELETE_ITEM_FROM_STORE 更新；[Mail.js](https://github.com/MrAntares/roBrowserLegacy/blob/master/src/Engine/MapEngine/Mail.js) 依 MAIL_REQ_SEND 回覆呈現結果，沒有客戶端 DB 回捲。遊戲中的跨容器移轉仍照伺服器權威，本工具不新增 runtime 結果通道。
- 經濟鏈不是角色存檔的一部分；只讀證據並 fail-closed，絕不為單角回捲 DELETE 他角物品或全庫資料。限本次不建全域經濟歷史、只加守門的範圍，差異即拒絕是唯一不會回捲共享價值的處理；使用既有 mysql2／MariaDB 交易，不另造 dump parser。

### 可還原的狀態（DIRECT／INDIRECT／ACCOUNT）

| 類別 | 表 | 範圍鍵 |
|---|---|---|
| 原廠直接 | char, inventory, cart_inventory, memo, skill, hotkey, char_reg_num/str, global_reg_value（舊名稱相容）, sc_data, bonus_script, quest, achievement, skillcooldown, mercenary_owner, mercenary, homunculus, elemental, friends | char_id；有 account_id 同時驗證。friends 只取本方向 |
| 專案角色狀態 | web_character_grants, web_quest_runtime, web_quest_commit, web_story_progress, web_story_asked | char_id；commit 隨 quest 狀態一併還原；劇情進度（019-npc-story.sql）整列照備份 |
| PA 狀態 | persistent_agent_state, persistent_agent_save_ledger, persistent_agent_live_character/dialog/entity/gacha/inventory/quest/quest_sequence/refine/shop/skill/status, persistent_agent_quest_checkpoint | char_id |
| 相容守門 | persistent_agent_resident | 有目標列就拒絕；指定上游沒有其 DDL，不冒稱已驗過正式表 |
| 寵物 | pet | 孵出的 pet 用 char_id，account_id 只能 0 或指定帳號。背包／車的 card0=256 蛋另以 pet_id=card1\|card2<<16 還原仍未孵化（char_id=0、account_id=0、incubate=1）的 pet 列。同一 pet_id 在全服 inventory／cart／storage／guild_storage／mail_attachments／auction 另有一列（主鍵不在本次備份範圍）則 PET_EGG_HELD_ELSEWHERE。倉庫蛋仍拒絕 |
| companion 子列 | skill_homunculus, skillcooldown_homunculus, skillcooldown_mercenary | 目前 owned homun_id／mer_id |
| 原廠收件匣 | mail, mail_attachments | dest_id=角色；附件 id 屬於收到的 mail.id |
| 專案收件匣 | g8l_mail, g8l_mail_attachment | dest_char_id=角色；附件 mail_id 屬於收到的 mail_id |
| 帳號 opt-in | storage, acc_reg_num/str, global_acc_reg_num/str | account_id；備份與還原雙方皆須 -IncludeAccount |
| 帳號 opt-in（擴充倉） | storage_ext1～storage_ext8（rAthena 擴充倉 1～8，`LIKE storage`） | 與 storage 同性質：account_id、雙方 -IncludeAccount、寵物蛋同 storage 拒絕；表不存在就不查 |

來源：原廠 `main.sql:5–24,31–47,121–129,169–321,399–453,659–751,805–858,889–1083,1090–1123`；專案 reference SQL `:59–280,301–342,374–439,533–537,588–615`；Native `2026-10-14-pa-atomic-save.sql:3–12`、`upgrade_20261015_gacha_draw.sql:16–25`。其餘已登記表存在才納入；char／inventory／cart_inventory 必需。bonus_script 無 PK，保留重複列數。

### PA 三分類及其他不回捲項目

| 類別 | 表／理由 | 行為 |
|---|---|---|
| 紀錄／稽核 | persistent_agent_command, persistent_agent_combat_event, persistent_agent_rollout_event, persistent_life_event, persistent_life_session | 只讀指定角色並存證；**永不 DELETE／INSERT 還原**；備份後新增列保留，pending command 仍拒絕 |
| 管理設定 | persistent_agent_rollout_allowlist, character_meta | 不備份成可還原狀態、不還原；管理員停用／角色別不能回捲 |
| 經濟邊界 | mail.send_id；auction.seller_id/buyer_id；g8l_auction_listing.seller_char_id/buyer_char_id；g8l_auction_order.buyer_char_id；g8l_auction_order_fill.seller_char_id；g8l_boundary_intent.char_id | 只讀相關列 count/hash，變動拒絕，不回捲。任一鍵缺首欄索引明確拒絕（現行部分來源 DDL 確有此限制） |
| 共享社交／商店 | guild/guild_member/guild_expulsion、party/party_bookings、guild_storage_log、buyingstores/items、vendings/items、merchant_configs、char_configs | 跨角色／帳號／world 設定，不還原 |
| 稽核／安全 hold | charlog/interlog、rAthena logs.sql（atcommandlog、branchlog、cashlog、chatlog、feedinglog、loginlog、mvplog、npclog、picklog、zenylog）、character_meta_audit、web_admin_quarantine_recovery_events、web_support_session_events/action_events、g8l_ledger、g8l_auction_item_hold | 只分類、不讀列、不回捲。含 char 欄已寫進 CHAR_COLUMNS，所以和角色庫同 catalog 時不再 UNKNOWN_SCOPE。loginlog 只有帳號 `user`，沒有 char 欄。hold 可作物品外移的只讀拒絕證據 |
| 帳號／Web 管理 | login、user_configs、Web 登入／帳號／偏好／權限／限流／OAuth、web_voice_messages、web_auction_player/watch/text_request、persistent_agent_live_storage、persistent_agent_gacha_week | 不屬角色存檔；精確表名登記，不採 prefix 豁免；effective_char_id 也有明確欄對照 |
| GLOBAL | 世界／guild/clan 定義、market/mapreg、item/mob DB、PA service config／rollout policy／system message | 僅 catalog 分類，不讀資料／還原 |

以下 Web runtime 建立的五表同樣屬 **EXCLUDED**，不是 ACCOUNT opt-in 或可回捲角色狀態：

| 表 | 不回捲理由與建表／消費端來源 | 明確 char 欄 |
|---|---|---|
| web_account_reauth | 帳號短效 OAuth 身分重驗證，消耗後不能復活；dashboard.mjs:4456–4460、5378–5383、5457 | 無 |
| web_character_releases | 永久釋放 ledger／帳號終身一次限制；dashboard.mjs:4534–4551、5339–5342、5451–5455 | char_id、char_name、previous_char_num、released_char_num |
| web_social_blocks | 帳號封鎖他角的共享社交設定；voice-message-service.mjs:39–44、184–207 | blocked_char_id |
| web_social_voice | 共享 feed 的檔案 metadata／command 收據與保留期限，DB 回捲不會回復檔案；voice-message-service.mjs:18–29、88–94、121–138、210–219 | char_id |
| web_voice_reports | 多方檢舉安全證據，不應被被檢舉者回捲；voice-message-service.mjs:30–38、179 | reporter_char_id、sender_char_id |

這裡「稽核」是資料語意；只有 PA AUDIT 表會按 char_id 只讀存證。Web 安全／永久限制沿用既有 EXCLUDED，純 catalog 分類、不讀 rows、不還原。

完整精確名稱集中於工具的 DIRECT／PA／AUDIT／ADMIN／ACCOUNT／INDIRECT／EXCLUDED／GLOBAL、CHAR_COLUMNS、BOUNDARY 宣告。**每張 catalog 表都須登記**，已知表新增任何未宣告含 char 欄也拒絕；不是只攔 char_id／character_id。EXCLUDED 不代表價值可忽略：下面的外移查詢仍會檢查指定價值位置。

## 三道價值守門與 v3 格式

在同一 restore 交易、任何 DELETE 及 preimage 寫入前：

1. 備份中的非 0 unique_id 現在出現在目前可還原範圍外，拒絕 VALUE_MOVED_OUTSIDE_SCOPE。只讀查 inventory／cart_inventory／storage／vip_storage／guild_storage／mail_attachments／auction／g8l_auction_listing／g8l_mail_attachment／g8l_auction_item_hold；不刪外部資料。IncludeAccount 時只有該帳號 storage 才算範圍內。
2. 預設備份也只讀保存該帳號 storage count/hash（不輸出 storage rows、不還原）。沒有雙方 opt-in，任何 count 或 hash 變更都拒絕 STORAGE_CHANGED。另以目前 char.guild_id 讀 guild_storage、account_id 讀 vip_storage，保存 guards.sharedStorage；任一 count/hash 變更都拒絕 SHARED_STORAGE_CHANGED，包含沒有 unique_id 的可疊物。guild_storage 存在卻缺 char.guild_id 即 SCHEMA_REQUIRED；RELATIONS 仍禁止還原前後換公會。其他公會／帳號的容器不納入。VIP／公會倉庫不在 opt-in 還原範圍，IncludeAccount 也不能略過這道拒絕；缺所有權鍵首欄索引仍 SCOPE_INDEX_REQUIRED。
3. mail／g8l_mail 的**帶附件信件集合**有新增／消失，拒絕 MAIL_ATTACHMENTS_CHANGED；原廠 mail 的非零 zeny 也算附件。不能把別人新寄來的物品默默 DELETE。拍賣／boundary 證據變動另拒絕 VALUE_BOUNDARY_CHANGED；mail.send_id=目標角色的寄出信件 count/hash 也在 boundary，寄給 B 的 500z 不再被略過。mail.send_id 缺首欄索引就拒絕，不自動補索引。

`offline-character-rows-v3` 包含 target、char/account、includeAccount、完整 catalog/schemaVersion、HEX／NULL rows、每表 count/SHA256，以及 guards.storage／guards.sharedStorage／guards.boundary。**舊 v1/v2 及缺 sharedStorage 證據的早期 v3 都不接受還原**，不補造舊證據。列 hash 依 canonical 欄名與排序列字串計算，保留重複列。

IncludeAccount 不是完整帳號還原；僅上述五表，且要求該帳號**所有角色**都離線、PA 不常駐、無 pending，鎖各自範圍。預設不要求其他角色離線，但同帳號 storage 有變會拒絕，而不是忽略。

## 交易、成本與失敗處理

- UTC、strict mode、REPEATABLE READ；**第一筆資料鎖定讀先鎖目標 char 列**，再鎖 PA、狀態與相關範圍。使用 indexed WHERE／LIMIT 20001 FOR UPDATE，不鎖全庫。不把 SQLite 去掉 FOR UPDATE 的 fixture 當 MariaDB 鎖定證據。
- 外部 unique_id 查詢為 WHERE／LIMIT 的**非鎖定唯讀查詢**；原廠多數價值表沒有 unique_id 索引，所以可能掃描整張來源表。不能宣稱全部查詢都走索引或承諾固定成本；不藉此加全表鎖／改 schema。大型表成本與同時寫入語意仍須真 MariaDB 驗收。
- 驗 hash、身分、schema、表／欄集合、HEX、範圍、統計、離線與社會關係及上述價值邊界；durable preimage 完成才 DELETE。DELETE 只用**目前 owned** indirect IDs，避免留下新 companion 孤兒；不刪已屬別角的舊 ID。unique 衝突 rollback。
- 只回寫狀態。PA state.revision 使用十進位 BigInt：**max(目前,備份)+1**，超過 uint64 拒絕；preimage 保存原值。readback 對比預期狀態（含新 revision），不要求只增不刪紀錄回到舊 hash。再重查 catalog 才 COMMIT。
- 保留 FK，原廠 mail 附件先刪、mail 先插，不用 REPLACE／IGNORE。失敗 ROLLBACK；rollback 連線失敗報 TRANSACTION_OUTCOME_UNKNOWN。DB COMMIT 回覆遺失不能盲目假定成功或回滾。
- 每批範圍讀取上限為每表 20,000 列、該批合計 100,000 列／64MiB；外部 unique_id 證據為每表 20,000 列／64MiB，並非所有外部表合計上限。檔案 64MiB、catalog 256 表；超限拒絕，不靜默截斷。長期角色的 audit 超限仍可能拒絕，不宣稱無界歷史可用。lock wait 5 秒，CLI 120 秒銷毀自己的 connection，不 retry。
- N=1000 在線而未執行 CLI 時，新增 runtime SQL／bytes=0；操作時有 catalog、狀態／storage／boundary 範圍讀與 restore 外部物品查詢。沒有千人真機延遲量測，不承諾零鎖競爭；next-key/gap locks 可能短暫影響鄰居。
- 帳號／VIP／目前公會倉庫、寄出信件、拍賣的可觀測變動會拒絕，即使沒有 unique_id，不能再概括為「跨角色經濟副作用不處理」。仍不保證交易、擺攤等沒有留在上述邊界的 DB 痕跡、或完成後痕跡已消失的全域經濟歷史可偵測／回復；這三道拒絕不是完整歷史證明。不能以備份檔存在推論所有真人操作都可安全回捲。

## 驗收與已知限制

六支本工具測試沿用既有 notify 自動入口，沒有新增孤兒或 npm pretest：

```sh
node --max-old-space-size=512 --test --test-concurrency=1 --test-timeout=180000 \
  scripts/test-character-backup.mjs scripts/test-character-backup-adapter.mjs \
  scripts/test-character-backup-cli.mjs scripts/test-character-backup-mutations.mjs \
  scripts/test-character-backup-audit7172.mjs scripts/test-character-backup-audit7172-mutations.mjs
```

公開 runCharacterBackup 經真 mysqlAdapter SQL 路徑、Node SQLite :memory: 驗 A/B 隔離、價值邊界、紀錄保留、rollback、revision。fixture 只翻譯 MariaDB 語法；HEX(NULL) 明確保留 MariaDB NULL 語意。另對**真實 inspect** 餵 mysql2 字串 NON_UNIQUE 列，驗 unique／prefix 防線，未用 inspect 替身掩蓋型別差異。

變異用 registerHooks 在記憶體改壞、不寫產品目錄；原作者 20＋審查 specs.json **18**（含兩個 CRLF 錨點）＋8 個新增守門，共 46；本輪再加 11 筆寄件／共享倉庫／獨立拍賣鍵變異，合計 57，必須全部匹配 assertion、0 存活／0 未執行。先鎖 char 的 SQL 呼叫契約有測試，但真實鎖定驗收仍獨立列以下項。

由中控另排，未執行的真 MariaDB／Native 驗收：

- S0 schema readiness：MyISAM、缺索引、未分類表；本 PR 不遷移。auction buyer／fill seller 及部分 companion、mail、combat_event 的來源索引不足時正確拒絕。
- S7 **先鎖 char 列**：競爭連線測 login/save、列鎖順序／next-key／gap locks／鄰居不被改；不得以 SQL 字串測試代替。
- S8/S9 fixture_reload 的 Native 快取清除、save_ledger 圍欄、revision CAS、推送完整數值；還原後 revision 不應倒退，但真恢復鏈未驗。
- 真 driver binary/date/decimal roundtrip、catalog 型別／權限、external unique_id 大表掃描與併發、COMMIT outcome、Windows junction／可信目錄競爭。
- 真人 admin.backup release 來源另案；背包／車寵物蛋已照原廠 card 對 pet 還原，倉庫蛋仍拒絕。不解除現有 gate、不碰正式機。

成熟工具：沿用 Node test／registerHooks／SQLite 與 mysql2 bound SQL，不新造 SQL parser。編碼使用 HEX(CAST(column AS BINARY))／UNHEX(?)，不是數值 HEX(column)。參考 [HEX](https://mariadb.com/docs/server/reference/sql-functions/string-functions/hex)、[CAST](https://mariadb.com/docs/server/reference/sql-functions/string-functions/cast)、[FOR UPDATE](https://mariadb.com/docs/server/reference/sql-statements/data-manipulation/selecting-data/for-update)。
