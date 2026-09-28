# 備份政策

PHASE1_APPLY = NO。

```text
OFFSITE_BACKUP_TARGET = MISSING
LOGICAL_DUMP_TOOL = mariadb-dump 12.3.3.0
PHYSICAL_BACKUP_TOOL = ABSENT
SNAPSHOT_TOOL = restic 0.19.1
LOCAL_DISK = C: only
LOCAL_REPOSITORY_PROTECTS_DISK_LOSS = NO
```

設計日 Win32_LogicalDisk 只有 C:，953.09 GB，可用空間讀數 285.67 GB。放在 C: 的 restic repository 擋得住誤刪，擋不住這顆磁碟故障。

## 範圍

每日邏輯 dump 的資料庫名稱來自 conf：login_server_db、char_server_db、map_server_db、log_db_db 都是 ragnarok。模板因此 dump ragnarok。

Phase 2 第一次執行前，用有權限的管理員連線列出 schema，把結果寫進當次 receipt。清單出現 ragnarok 以外的應用資料庫時，先補進允許清單再 dump。本輪沒有連線查詢 schema。

dump 連線是 127.0.0.1:3307。import/inter_conf.txt、my.ini 與 mysqld listen 都是 3307。基底 inter_athena.conf 的 3306 已被 import 覆蓋。

restic 另外納入：

- rathena conf 目錄
- ProgramData 裡的 WinSW XML 複本
- identity 目錄

排除：

- secrets.json
- logs
- crash dump
- node_modules
- restic repository 自己

conf 含有連線秘密。restic repository 必須加密。Git 與 Loki 不收 conf。Phase 2 若決定連加密 repository 也不收 conf，要同步接受還原時必須另有秘密來源。

## 排程

| 工作 | 頻率 | 狀態 |
| --- | --- | --- |
| mariadb-dump 加 restic backup | 每日一次 | Phase 2 排程 |
| 每小時完整 dump | 不排 | DUMP_DURATION = NOT_MEASURED |
| restic forget | 每次成功備份之後 | 見保留天數 |
| restic check | forget 之後 | 每日 metadata check |
| 讀取資料子集 check | 每週 | PHASE2_TUNABLE |

每日時段由 Phase 2 選定。備份腳本不停止遊戲服務，使用 mariadb-dump 的 --single-transaction。

## 保留

restic forget 使用：

```text
--keep-daily 7 --keep-weekly 5 --keep-monthly 12
```

官方文件的例子還包含 --keep-yearly 75。異地目標不存在之前，本政策不追加 yearly。forget 之後才執行 restic check。密碼來自 RESTIC_PASSWORD 或 RESTIC_PASSWORD_FILE，不寫進腳本。

## 成功訊號

成功後寫入 textfile：

- ghostisland_backup_last_success_timestamp_seconds
- ghostisland_backup_offsite_configured，異地未設定時為 0

BackupStale 在超過 26 小時沒有成功時間戳時觸發。offsite 缺口顯示在 Grafana 與 Admin Web，不做成永久 page，避免已知缺口把其他告警淹沒。

## 還原演練

Phase 2 授權後，每季把最新 snapshot 還原到獨立目錄做讀取驗證。不得把演練還原覆蓋 production data directory。演練前 OFFSITE_BACKUP_TARGET 仍是 MISSING 時，演練結果要標成 LOCAL_ONLY。

## 腳本

config/backup/backup-daily.ps1 在 GI_RELIABILITY_APPLY=YES 之前退出。repository 位在 C: 時，還需要 GI_LOCAL_REPOSITORY_ACK=YES 才會繼續，並把 offsite 指標寫成 0。
