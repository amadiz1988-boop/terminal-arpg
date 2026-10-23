# 單角色離線備份／還原

這是遊戲外管理 CLI，沒有 dashboard route、推送、輪詢或常駐程序。預設只處理指定 `char_id`；其他角色可以在線，不要求停全部 DB writers，不使用 `LOCK TABLES`。不是整庫 dump、完整帳號備份、刪角復活或交易／經濟系統的跨角色回捲工具。

**目前不是正式可操作驗收通過。** 本輪沒有接觸正式機，也沒有啟動 rAthena 或 MariaDB。正式 PA 停常駐路徑與實際 schema 相容性仍有下列卡點；程序內 SQLite fixture 不代表 MariaDB 的鎖定／型別／崩潰恢復已驗收。

## 前提與 CLI

1. 目標 `char` 存在、`account_id` 相符、`online=0`。不再限定 `is_test`；真人操作仍須符合中控授權與既有 audit 規則。
2. PA 必須 disabled，runtime 為 `INACTIVE`／`CLEAN_SHUTDOWN`、無 instance，owner 非 `SERVER_AGENT`／`CLIENT`，ownership 為 `OPENKORE`／`NONE`。live status 不能 resident，不能有 `ACCEPTED`／`QUEUED`／`RUNNING` 指令。任一不符即拒絕，不會代替操作者登出。
3. 所有納入範圍的表都必須 **InnoDB**，且查詢範圍鍵為索引首欄。原廠 MyISAM 或缺索引的 schema 會安全拒絕；本工具不自動 ALTER、不停服務、不改正式 schema。間接表即使目標零列也會檢查 engine。`bonus_script` 原廠沒有 PK，仍可按有索引的 `char_id` 備份／恢復重複列。
4. 使用可執行本專案的 Node 環境及既有 `mysql2`；本工具測試另需提供 `node:sqlite` 的 Node 版本（本輪 24.12.0）。明給 host/port/database/user/char-id/account-id，不讀 conf 或 client 預設 target。密碼只從 `RO_DB_PASSWORD` 讀取，不接受 password 旗標。
5. 操作者先建私人證據目錄並設定 ACL；Windows 的 mode 0600 不代替 ACL。檔案任一層 symlink／junction 拒絕，備份與 preimage 均以 `wx` 建立、fsync，不覆寫。目錄須可信且在操作中不得被其他程序替換。
6. DB 身分需完整 catalog 可見性，以及範圍表 SELECT／INSERT／DELETE 與該 MariaDB 版本 locking read 所需權限；**不需要 LOCK TABLES 權限**。不要用本輪未驗的正式權限猜測作授權依據。

以下僅語法示例，地址是 `.invalid`，不能直接當正式操作指令：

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

`--confirm-writers-stopped` 已退休，會被拒絕。SHA256 必須保存在備份檔之外；它提供完整性核對，不是簽章。還原只對同一次讀入的 bytes 驗 hash 再解析，不執行檔案內 SQL／WHERE。

## PA：停常駐 → 備份 → 恢復的守門流程

1. 暫停對**目標角色**送新指令，要求其既有受支援登出／停常駐操作真正完成；一般玩家也須完成 client 登出。不能只看 Web 已斷線。
2. **現有正式 PA 路徑卡住時就在這裡停止。** `ops/ro-stack/dashboard.mjs:3892–3896` 對非 `isolated-test` 的 `release_agent` 回 `OPENKORE_HANDOFF_RETIRED`。`farm.stop` 只停掛機動作，CLI `quit` 只結束 CLI；都不是停常駐／登出。不能用手寫 UPDATE、清 online、解除 production gate 或啟動另一套 runtime 假裝完成。
3. 只有中控提供且驗證合法的停常駐／登出路徑後，才能執行備份。CLI 在同一交易內鎖定目標身分與範圍，重新檢查 online、PA 狀態及待處理指令，拒絕不等於已替角色停常駐。
4. 保存 `BACKED_UP` 回傳的外部 hash／schemaVersion／各表 count/hash，再做已授權的 CLI 修改；修改及可能的還原期間維持目標離線。
5. 若需還原，使用原 hash 及**新的** preimage 路徑。取得 `RESTORED` 後保存 preimageSha256；要回退此次還原，將 preimage 當作下一次 restore 的 file，使用其 hash，另指定第三個全新 preimage 路徑。
6. 只有中控核對結果且授權後，才用既有正常登入／接管程序恢復目標。沒有合法停常駐路徑時，整個 PA 操作鏈標為 **BLOCKED**，不宣稱本文件已提供可用的正式停止命令。

## 原廠範圍與表鍵

親查 rAthena `b2448676ca51128d76627d74c71cdfaeeeb6ab03`：`src/char/char.cpp:601–865` 的 save、`:1372` 起的 load、`:1991–2087` 的刪角關聯；這個 revision 的行號與舊部署報告不同。原廠 `memo/skill/friends` 先按 char_id 刪再存，不能照搬刪角對家族、guild、反向朋友的跨角色副作用。

以下是來源 DDL 的 PK，不假稱正式 DB 已一致。實際欄位／型別／索引會寫入 catalog 並驗 schema fingerprint。缺表不會自動建立；`char/inventory/cart_inventory` 為必需表，其餘已映射表存在才納入。預設 scope 一律 `char_id=目標`，但下方間接表除外。

### 原廠直接表及專案角色表

| 表 | PK（來源 DDL） | 範圍鍵 |
|---|---|---|
| char | char_id | char_id |
| inventory / cart_inventory | id | char_id |
| memo | memo_id | char_id |
| skill / achievement | (char_id,id) | char_id |
| hotkey | (char_id,hotkey) | char_id |
| quest | (char_id,quest_id) | char_id |
| char_reg_num / char_reg_str | (char_id,key,index) | char_id |
| sc_data | (char_id,type) | char_id，另驗 account_id |
| bonus_script | 無 PK／unique | char_id |
| skillcooldown | (char_id,skill) | char_id，另驗 account_id |
| mercenary_owner | char_id | char_id |
| mercenary / homunculus / elemental | mer_id / homun_id / ele_id | char_id |
| friends | (char_id,friend_id) | char_id，只此方向 |
| character_meta | char_id | char_id |
| web_character_grants | (char_id,grant_key) | char_id |
| web_quest_runtime | char_id（account_id 另 UNIQUE） | char_id |
| web_quest_commit | (idempotency_key,char_id) | char_id |

原廠 DDL：`sql-files/main.sql:31–47,121–129,169–202,209–321,399–427,659–751,889–967,1030–1083`；專案 DDL：`ops/ro-stack/sql/reference/production-project-schema-20260929.sql:32–40,533–537,588–615`。舊版 `global_reg_value` 名稱保留角色映射，但指定 revision 沒有其 DDL，不能宣稱已驗過其 PK；現行角色 registry 是 `char_reg_num/str`。不接受任意未知 char_id 表而默默略過。

### 專案 PA／life 角色表

只有實際含 `char_id` 的已列表才套用角色範圍；有 `account_id` 欄位時也驗其身分。

| 表（共用字首 persistent_agent_，life 另列） | PK | 範圍鍵 |
|---|---|---|
| state / save_ledger | char_id | char_id |
| command | command_id | char_id |
| combat_event | cursor（event_id 另 UNIQUE） | char_id |
| live_character / live_dialog / live_gacha | char_id | char_id |
| live_entity | (char_id,entity_kind,entity_id) | char_id |
| live_inventory | (char_id,inventory_index) | char_id |
| live_quest | (char_id,quest_id) | char_id |
| live_quest_sequence / live_refine / live_shop / live_status | char_id | char_id |
| live_skill | (char_id,skill_id) | char_id |
| quest_checkpoint | char_id | char_id |
| rollout_allowlist | allowlist_id | char_id；不帶 account-only 列 |
| rollout_event | event_id | char_id；不帶 char_id=0 列 |
| persistent_life_event | event_id（session_id,sequence 另 UNIQUE） | char_id |
| persistent_life_session | session_id | char_id |

來源：專案 reference SQL `:59–280,301–342,374–439`；Native `sql-files/upgrades/2026-10-14-pa-atomic-save.sql:3–12`、`upgrade_20261015_gacha_draw.sql:16–25`。相容性映射另保留 `persistent_agent_resident`，若存在則按 char_id 讀且有任何目標列就拒絕，但指定來源沒有其 DDL／PK，不把它冒稱已查證的正式表。

### 間接表

| 表 | PK | 範圍鍵 |
|---|---|---|
| pet | pet_id | char_id；account_id 只能為 0 或目標帳號 |
| skill_homunculus | (homun_id,id) | 目標 homunculus.homun_id |
| skillcooldown_homunculus | (homun_id,skill) | 同上 |
| skillcooldown_mercenary | (mer_id,skill) | 目標 mercenary.mer_id |
| mail | id | dest_id=目標；不含寄給別人的信 |
| mail_attachments | (id,index) | id 屬於目標收件 mail.id |

來源：原廠 `main.sql:805–858,1009–1023,1057–1083`。角色指向其他角色的 companion 會拒絕。**inventory/cart 中 card0=256 的寵物蛋目前拒絕**，因孵化 pet 可能只有 account ownership，無法安全做單角色回捲；opt-in storage 同樣拒絕，不假裝已支援寵物蛋轉移回復。

## Account 級：預設不備份、不還原

只在 backup 與 restore **兩邊都**帶 `-IncludeAccount`（等同 `--include-account=true`）時，加入以下 `account_id=指定帳號` 列；備份內 opt-in 與 CLI 不同就拒絕。

| 表 | PK | 範圍鍵 |
|---|---|---|
| storage | id | account_id |
| acc_reg_num / acc_reg_str | (account_id,key,index) | account_id |
| global_acc_reg_num / global_acc_reg_str | (account_id,key,index) | account_id |

來源：原廠 `main.sql:5–24,434–453,1090–1123`。因為是共用資料，opt-in 要求**同帳號全部角色**離線、PA 不常駐且無待處理指令，並鎖其範圍。這是明確 opt-in 的額外限制，不是預設要求所有玩家離線。

此旗標不是「完整帳號還原」：`login`、Web 帳號權限／偏好、`persistent_agent_live_storage`（PK account_id,stor_id 的 account read-model）、`persistent_agent_gacha_week`（PK account_id 的每週計數）不納入。全域 service config／rollout policy／system message 也不納入。guild／party、反向 friends、auction／audit／outbox 等共享或未分類資料不回捲。未知 char_id／character_id 表會 `UNKNOWN_SCOPE` 拒絕，不能用改名或萬用豁免跳過。

## 交易、格式、成本與失敗處理

- 固定 UTC、strict mode、`REPEATABLE READ`，在一筆 transaction 中以 indexed `WHERE ... LIMIT 20001 FOR UPDATE` 讀取目標身分、直接表、owned 父子表。這是**範圍鎖定讀**，不是宣稱混用不同時間的非鎖快照也一致。InnoDB next-key/gap locks 可能短暫阻擋相鄰範圍插入；沒有全庫資料掃描或全表 WRITE LOCK。無關表只讀 catalog，不讀資料/hash guard。
- v2 檔案含 target、char/account、includeAccount、catalog、schemaVersion（canonical catalog SHA256）、HEX／NULL rows、每表 count／SHA256。列 hash 將各列按欄名 canonical、再排序列字串，保留重複列數量，不依 SELECT 順序。舊 v1 全庫檔不接受。
- restore 在第一個 DELETE 前驗 hash、target／身分、schema、表／欄集合、HEX、範圍、每表統計、online／PA 與社會關係欄不變；先 durable 備份目前狀態，再按**目前 owned** scope DELETE／INSERT。舊 companion/mail ID 若已屬別角，不能納入 DELETE；INSERT unique 衝突由 DB 拒絕並 rollback。
- 同一交易內 readback 比對 count/hash 並再比 catalog，成功才 COMMIT。保留 FK、mail 附件先刪、mail 先插，不用 REPLACE／IGNORE。任何 SQL、readback、schema 驗證失敗都 ROLLBACK；回滾連線本身失敗則 `TRANSACTION_OUTCOME_UNKNOWN`，不可盲目重試。
- 婚姻／家庭／party／guild／clan 欄位已變會拒絕，避免單邊還原。這不保證回捲跨角色交易或物品經濟的外部副作用；本工具不是移轉物品後的全域修復。
- 上限只計**選中範圍**：每表 20,000 列、合計 100,000 列、rows／檔案 64MiB，catalog 最多 256 表；無關表有百萬列不會觸發 rows 上限。lock wait 5 秒、CLI 全操作 120 秒斷開自己的 connection、不重試。超限拒絕而不是靜默截斷。
- N=1000 在線玩家時，未執行 CLI 的新增 runtime SQL／bytes 為 0。一次預設備份成本由目標列／相關索引決定，另有全 schema metadata 檢視；opt-in 會讀同帳其他角色範圍。不是 1000 人真機延遲實測，不能承諾零鎖競爭。
- 有 preimage、但沒有 `RESTORED` 成功結果時，保持**目標**離線，交中控查交易 outcome。preimage 存在不代表 COMMIT 成功；連線中斷或 COMMIT 回覆遺失不能據此判定一定回滾。不要為這個工具停全服，也不要手寫清除其他玩家資料。

## 已知卡點與驗收邊界

- 正式 release_agent gate 尚未解決：本任務不改 Native、不解除 gate。
- 原廠 MyISAM 不能符合原子回滾，需中控另案核對／授權 schema readiness。部分原廠 `homunculus/elemental/mercenary` 沒 char_id 索引，mail 沒 dest_id 索引；專案 combat_event 的 (account_id,char_id,cursor) 也不是 char_id 前綴。本版會拒絕，不偷偷全表掃描持鎖。
- 已存在但未分類的 `g8l_boundary_intent`、`web_auction_player/watch/text_request` 會 UNKNOWN_SCOPE。`g8l_mail` 使用 dest_char_id、不屬原廠 mail 映射，並未承諾涵蓋該替代郵件系統。需中控先裁定這些跨角色系統的回捲界線，不能宣稱任意現行 schema 都可用。
- 真 MariaDB 的 row/gap locking、與 Native 登入／save 的競爭、binary／數值／日期 roundtrip、權限、斷線 outcome 與 Windows junction 仍待中控在明示授權環境驗收。沒有 runtime 授權時，到此停止。

## 測試與成熟工具對照

四支本工具測試已在 notify manifest／runner 登記，本輪未另造第二個 npm pretest 入口：

```sh
node --max-old-space-size=512 --test --test-concurrency=1 --test-timeout=15000 scripts/test-character-backup.mjs scripts/test-character-backup-adapter.mjs scripts/test-character-backup-cli.mjs
node --max-old-space-size=512 --test --test-timeout=180000 scripts/test-character-backup-mutations.mjs
```

公開行為經真正 `runCharacterBackup`／`mysqlAdapter` SQL 路徑送入 Node SQLite `:memory:` fixture：備份 A、改 A/B、還原 A，驗 A 復原而在線 B／預設 storage 不變；驗在線／PA／pending／schema 拒絕、preimage 可回退、INSERT 衝突交易回滾。fixture 會翻譯 MariaDB SQL 語法並移除 FOR UPDATE，**不模擬 MariaDB 鎖定語意**；索引／locking SQL 另驗契約。

變異使用 Node registerHooks 在記憶體載入 20 個刻意改壞版本；全表 DELETE 變異連 WHERE 與 bind args 一起移除，必須由 A/B 的資料不變 assertion 抓到，不能拿 SQL 綁參數錯誤當測試成功。

沿用專案 mysql2 driver 與 bound queries，不自造 SQL dump tokenizer。編碼使用 `HEX(CAST(column AS BINARY))`／`UNHEX(?)`；不能改成 `HEX(column)`，因 MariaDB 數值 10 的 HEX 是 A，與文字 bytes 還原不對稱。參考：[MariaDB HEX](https://mariadb.com/docs/server/reference/sql-functions/string-functions/hex)、[CAST](https://mariadb.com/docs/server/reference/sql-functions/string-functions/cast)、[FOR UPDATE](https://mariadb.com/docs/server/reference/sql-statements/data-manipulation/selecting-data/for-update)。
