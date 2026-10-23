# 離線 is_test 角色列備份／還原（C 包）

這是離線 GM CLI，不是完整帳號備份、跨帳移轉、刪角復活或在線角色救援。fixture 測試不代表正式 DB 驗收。

## 操作前提

1. 由操作者停止**全部 DB writers**（login/char/map/dashboard、排程、其他管理工具），且在操作結束或人工復原前維持停止；本工具不停止或啟動程序。
2. 全部 `char.online` 必須是 0，目標帳號 `web_account_flags.is_test=1`。這是專案既有帳號級 is_test 邊界，不冒稱另有角色級 is_test 欄位。
3. 使用已安裝專案依賴的 Node 環境與既有 `mysql2`。明給 host/port/database/user/char-id/account-id；密碼只透過 `RO_DB_PASSWORD`，不接受密碼旗標，不讀 conf、預設秘密檔或環境 target fallback。
4. 備份目錄先由操作者建立並設為私人 ACL（Windows 的 POSIX mode 不代替 ACL）；路徑任一層若是 symlink/junction 即拒絕。輸出以 wx 建立並 fsync，不覆寫既有檔。
5. 正式 DB 使用前先查各表列數：由中控在授權窗口以 `information_schema.TABLES` 列出目標 schema 的 BASE TABLE 與 `TABLE_ROWS` 作初篩（InnoDB 為估值），再逐表 `SELECT COUNT(*)` 確認精確列數及加總。先確認不超過 256 表、每表 20,000 列、總 100,000 列；超限就不排本工具的備份／還原，改由中控使用成熟 MariaDB 備份工具另排。這是人工單次前置查詢，不新增在線計時器或輪詢；列數合格也不代表通過 bytes／schema／scope 等其餘檢查。
6. DB 身分需要完整 catalog 可見性、目標 schema 全表 SELECT/LOCK TABLES，以及 scope 表 DELETE/INSERT 權限。無法證明此權限與停機狀態就不要操作。停機旗標是明示的操作確認，不是自動程序探測。

以下只是語法示例，地址為 `.invalid`；不會也不應直接執行。

```sh
node --max-old-space-size=2048 ops/ro-stack/character-backup.mjs backup \
  --host=offline-host.invalid --port=3307 --database=fixture --user=operator \
  --char-id=101 --account-id=10 --file=E:/evidence/character-before.json \
  --confirm-writers-stopped=true

node --max-old-space-size=2048 ops/ro-stack/character-backup.mjs restore \
  --host=offline-host.invalid --port=3307 --database=fixture --user=operator \
  --char-id=101 --account-id=10 --file=E:/evidence/character-before.json \
  --expected-sha256=<備份回傳且在檔案外保存的64位小寫SHA256> \
  --preimage=E:/evidence/character-pre-restore.json --confirm-writers-stopped=true
```

備份的 SHA256 必須在檔案外保存；hash 是完整性與操作者核對，不是數位簽章。restore 對一次讀入的同一份 bytes 驗 hash 再解析，重新推導 scope，不執行備份檔 SQL。

## 角色 scope 與拒絕範圍

- 可還原的直接表：`char inventory cart_inventory memo skill hotkey char_reg_num char_reg_str sc_data bonus_script quest achievement skillcooldown mercenary_owner mercenary homunculus elemental friends persistent_agent_state character_meta`，僅目標 char_id。
- 間接表：`pet`（目標角色與 inventory/cart 蛋編碼 card1|card2<<16）、`skill_homunculus skillcooldown_homunculus`（owned homun_id）、`skillcooldown_mercenary`（owned mer_id）、`mail`（dest_id）、`mail_attachments`（收件 mail.id）。出現共享寵物蛋或指向鄰角的生命體即拒絕。
- 非 scope 表及列全部只保存 hash guard，**不保存共享列明文、不還原它們**：含 account storage、login、account registry、guild、party、其他角色、反向朋友、寄給別人的 mail、歷史／audit／outbox／queued command／live read-model。共享帳號資料變了也拒絕，不提供強制覆寫旗標。
- 婚姻／家庭／party／guild／clan 欄位若較備份有變即拒絕，避免單邊回捲社會關係。目標角色不存在或換帳號也拒絕。
- 未知 char_id/character_id 表、trigger、非 InnoDB/MyISAM、view、generated scope 欄位、prefix unique index、原廠 mail FK 以外的 FK（含跨 schema 反向 FK）全部 fail closed。新增專案表需先審查映射，不能靠萬用略過。
- 檔案含實際 catalog、scope rows、每表非 scope hash。schema/target/身分不符、表集合或欄位不符、非 HEX/NULL、越 scope rows、unique 衝突，全部在第一個 DELETE 前拒絕。UNIQUE 的預檢採精確 bytes；collation 等價衝突仍由啟用的 DB 約束拒絕，可能需要人工復原。

## 一致性、成本與失敗

- 一個 mysql2 session 全表 WRITE LOCK，固定 UTC 與 strict SQL mode，備份與還原檢查／寫入／readback 期間持鎖。這是人工全停工具，不能放進在線流程。N=1000 在線增量為 0 SQL、0 bytes；離線操作會掃描全 schema，成本取決於 DB 資料量，不宣稱千人 DB 的實測效能。
- 上限：256 表、每表 20,000 列、總 100,000 列、資料與單一備份各 64 MiB；全操作 120 秒斷開自己的 connection、lock wait 5 秒。不自動重試。大 DB／大量歷史資料會拒絕，不能將其當完整 DB dump 替代品。
- 原廠有 MyISAM，不能承諾 rollback 原子性。寫前一定另存當前前像；郵件附件先刪、mail 先插，FOREIGN_KEY_CHECKS 保持啟用，不使用 REPLACE/IGNORE。寫入／readback 失敗回報 `MANUAL_RECOVERY_REQUIRED` 並盡力寫前像旁 `.FAILED.json`。
- 崩潰、斷電、磁碟寫滿可能使 marker 不存在；**有 preimage 但沒有成功 RESTORED 結果，一律視為需要人工核對**。維持 writers 停止，不盲目重試；scope drift 可能讓 CLI 拒絕自動還原前像，由中控用成熟 MariaDB 工具依前像逐表復原。
- 真 MariaDB client 連線、權限、LOCK/FK、HEX 型別 roundtrip、MyISAM 中斷恢復、junction 拒絕尚需中控在授權停機時驗收；目前只有離線 fixture 與 adapter query 契約證據。

## 原廠與成熟工具出處

- rAthena `src/char/char.cpp:257-520,1545-1746`：char save/delete 的直接、間接、跨角色範圍。
- rAthena `sql-files/main.sql:805-859,1057-1124`：mail FK、生命體冷卻、account storage。
- 專案 `ops/ro-stack/dashboard/admin-rescue.mjs:55-97` 五表是局部 rescue 前像，本工具不冒稱它是全角色範圍。
- `ops/ro-stack/restore-tables.ps1:37-75,86-90`：writer 確認、外部 hash、安全 scope、失敗 marker。
- `ops/ro-stack/migrations/supply-switch-removal.mjs:198-233,269-278` 與 `dashboard-db.mjs:70-90`：既有 mysql2 MariaDB 做法。C 用同一成熟 driver 的 bound query，不自造 dump SQL tokenizer。原廠刪角的跨角色副作用不適用單角色離線 rollback，因此共享資料採拒絕 drift 而不是模仿刪角。

## 新增測試入口（已登記 notify）

- `test-character-backup.mjs`
- `test-character-backup-adapter.mjs`
- `test-character-backup-cli.mjs`
- `test-character-backup-mutations.mjs`：Node `registerHooks` 在記憶體載入變異，先驗 control，再確認 15 個關鍵變異被對應測試抓到；不寫變異檔到產品目錄，不需證據目錄參數。

四支測試已同順序登記 notify manifest／runner 精確清單，不建立第二套 npm pretest 入口。單獨執行變異：`node --max-old-space-size=512 --test scripts/test-character-backup-mutations.mjs`。

型別編碼：scan 使用 `HEX(CAST(column AS BINARY))`，先固定成原欄位的文字／二進位 bytes 再編碼；不可改回 `HEX(column)`，MariaDB 對數值會輸出數值的 base16（例如 10→A），與 `UNHEX(?)` 的文字 bytes 還原不對稱。NULL 維持 NULL、binary 不經文字解碼。依據：[MariaDB HEX](https://mariadb.com/docs/server/reference/sql-functions/string-functions/hex)、[CAST](https://mariadb.com/docs/server/reference/sql-functions/string-functions/cast)。
