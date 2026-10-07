# G106 單欄 Web SQL consumer 候選

授權：PC_G106_WEB_COLUMN_CONSUMER_PREP_20261007。同 owner、epoch 1，只來源與隔離驗證。

沿用 NATIVE_SUCCESSOR 的 Native/config ADOPT。前五項 Native SQL 的來源、順序、checksum 與既有 schema 判斷不變；第六項只接受 Web exact SHA 下的 `sql-files/upgrades/2026-10-07-web-master-volume.sql`，固定 WAIT 5、INSTANT、LOCK NONE、型別與 default。新 helper 集中這一項契約，沒有任意 SQL registry。Web 主程式啟動使用相同有界 DDL，migration 失敗不進 Web 階段。

具名額外 consumer 因果：precheck 與 bundle 的 git show 原本全用 nativeRoot，須對第六項使用 manifest.candidate_root；rollover 原本只容許新 schema BEFORE，須接受此欄位 exact AFTER；executor 同樣接受 exact AFTER 並保存 before/readback，adapter 在該狀態不送 SQL。Native ADOPT 的原禁止 mutation 與階段重用維持。

版本化實際表基線來自 2026-10-07 唯讀 metadata，原 music_volume/sound_volume default 為 40/70，保留原值。master_volume 追加第 24 欄；已有正確欄位重用，錯誤型別/default/位置或其他表結構差異均拒絕。回復保留欄位與資料，只還原 Web 精確前像。

本輪差異約 7 個工具檔與 1 個既有測試檔。直接 adapter/G112 consumer 112 案中 110 案首輪通過，兩案為舊錯誤代碼相容性；保留舊代碼後，受影響 11 案重跑全通過。另測正式 MariaDB 12.3.3 COM_STMT_PREPARE，語法通過，未執行 DDL。官方依據：[ALTER TABLE](https://mariadb.com/docs/server/reference/sql-statements/data-definition/alter/alter-table)、[INSTANT DDL](https://mariadb.com/docs/server/server-usage/storage-engines/innodb/innodb-online-ddl/innodb-online-ddl-operations-with-the-instant-alter-algorithm)。實際 lock 與全域長交易仍 UNKNOWN，未擴權。

Review：exact source/schema、保留五項 SQL、重用／失敗順序屬 FIX_MINIMAL；新框架、新 release kind、任意 SQL 支援為 NO_FIX。正式工具與 authority 採用、發布與 SQL/service/lease/apply 留 PC 核准。本文件不宣稱 Production、玩家驗收或 DDL 執行成功。

正式 precheck 續作差異：6791 項素材零缺少、零 hash mismatch；共用 Web candidate 作 stageRoot 時，16 個已追蹤來源 metadata 被誤報為額外素材。只在 stageRoot 等於 candidate_root 時，將同時 Git tracked 且 release manifest 標示 GIT_SOURCE 的路徑交既有 inspectAssets tracked 參數；獨立素材樹仍嚴格檢查。直接測試驗證正常、未列管、tracked但未准入、僅宣告但未tracked、素材drift及獨立stage均維持預期。Native receipt owner 綁定用既有 importer 產生新 metadata，原 build/input evidence 保留，無 Native 重建或來源語意變更。此新增 consumer 尚待 PC 採用後正式重驗及單次 seal。
