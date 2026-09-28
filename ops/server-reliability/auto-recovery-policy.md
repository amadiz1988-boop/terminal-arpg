# 自動恢復政策

PHASE1_APPLY = NO。SCHEDULED_RESTART = DISABLED。

## 擁有者

遊戲程序的自動恢復只有 WinSW onfailure。不另設 SCM recovery，不另寫 watchdog。

## 動作

| 次序 | 條件 | 動作 | 延遲 |
| --- | --- | --- | --- |
| 1 | 非零 exit | restart | 10 秒 |
| 2 | 再次非零 exit | restart | 20 秒 |
| 3 | 第三次非零 exit | none，服務保持停止 | 0 |
| 任何 | exit code 0 | 不重啟，告警 | 0 |
| 任何 | 有人從 SCM 正常停止 | 不重啟 | 0 |

resetfailure 是 1 天。服務連續正常跑滿 1 天後，失敗計數歸零，下一次非零 exit 重新從第 1 次 restart 計算。

官方範例的 reboot 不採用。主機重開機會影響 MariaDB、Dashboard 與同一台機器上的其他工作。

## 重啟後檢查

每次程序啟動時間改變後：

1. record-runtime-identity.ps1 追加一列身分。
2. blackbox 與 service 指標在 60 秒內必須達到 monitoring-plan.md 的健康定義。
3. 未達到就視為這次恢復失敗，告警維持 page。
4. 腳本不因為健康檢查失敗而再啟動一次。再啟動只由 WinSW 的剩餘次數決定。

## 不做的事

- 不排程每日重啟、每週重啟或定時重啟。
- 不在 exit code 0 時把程序拉起來。
- 不讓觀測棧的失敗去重啟遊戲服務。
- 不讓備份腳本啟動或停止遊戲服務。
- 不修改 KRM transaction。本輪沒有讀取 CI824_KRM_SERVICE_SUCCESSOR_20260928_03。

## 人為接回

自動次數用盡後，由 runbook 的人工程序處理。人工啟動前仍要跑 single-runtime-precheck.ps1 -Mode PreStart。
