# Restart storm guard

PHASE1_APPLY = NO。

## 定義

同一個遊戲服務在 resetfailure 的 1 天窗口內，非零結束超過兩次，就是 restart storm。第三次不再啟動。

WinSW 本身用 onfailure 清單執行這個上限。Prometheus 用獨立訊號核對 WinSW 有沒有超出上限。

## 訊號

```text
changes(windows_process_start_time_seconds_timestamp{process=~"login-server.*|char-server.*|map-server.*"}[1d]) > 2
```

changes 大於 2 代表 1 天內啟動時間改變超過兩次。告警名是 RestartStorm，嚴重度 page。

這個表達式依賴 process collector。PROCESS_COUNTERS = UNAVAILABLE 時，storm 告警標成未生效，服務仍以 WinSW 的 none 與 GameServiceStopped 保護。

## 上限

| 項目 | 值 |
| --- | --- |
| 自動 restart 次數 | 2 |
| 第三次 | none |
| 計數重置 | 連續成功 1 天 |
| 主機 reboot | 禁止作為失敗動作 |
| 定時重啟 | DISABLED |

## 告警後

RestartStorm 或 GameServiceStopped 出現後：

1. 不再手動連續啟動超過一次。
2. 先收齊 wrapper log、stdout、stderr、Event、dump、exit code、binary identity。
3. 確認埠與 exe 數量仍是單例。
4. 原因未明時維持停止。HISTORICAL_ROOT_CAUSE 可以是 UNKNOWN。下一次證據必須完整。

觀測服務使用同一組兩次 restart 後停止。觀測服務停止不得觸發遊戲服務重啟。
