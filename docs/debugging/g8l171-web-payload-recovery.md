# G8L-171 Web payload 失敗恢復程序

依 DECISIONS_1505／1603。適用於完整 manifest Web-only owned dispatch 的 FILE_REPLACEMENT、DASHBOARD_START、candidate health／caller proof及收據發布失敗。原 operation 持續回報失敗；回復成功不等於產品 APPLIED 或 FINALIZED。

## 同次派送內自動回復

1. 派送前完整 manifest、staged、backup、preimage hash 已建立，`prechange.json` 保存 Native／Dashboard、watchdog原設定與本次新目錄，取得 Node owned gate 的 transaction／owner／lease／fence／control refs。
2. 檔案替換或啟動／health失敗後，先停止現行owned candidate Dashboard，再驗證control refs、所有backup hash。current必須為candidate或preimage，新增檔可為candidate或absent；外部drift、未知缺檔及非檔案拒絕。
3. `Restore-WebOnlyPreimages` 呼叫既有 `Restore-All`，恢復 REPLACE preimages、刪除 ADD candidate，並要求 `Test-Preimages` 完整通過。沒有重送部署。
4. 只清理snapshot列出、仍空且無reparse的本次新目錄。Native PID/count不變及Dashboard停止後，以canonical caller-job helper啟動舊版；health、caller survival與ownership通過才恢復watchdog原設定。回復與finally不套用forward PayloadBudget。
5. 原始錯誤維持；failure receipt記錄original error、exact tuple、manifest hash、`rollback.result`、preimage、實際runtime／watchdog與caller proof。`PREIMAGE_RESTORED`表示回復已驗證；`FAILED`保存回復錯誤，Dashboard狀態由當下觀測取得。交易／lease保持原權威資料。

## 人工受控續接

1. 保存 executor stdout/stderr、manifest、admission、journal、原 attempt/dispatch、backup/staged清單、failure receipt，以及当時 process/port/health證據。逐檔核對 hash，禁止移除 dispatch、改寫 receipt、調整 journal／lease 或直接複製 Production 檔案。
2. 中控唯讀確認exact canonical SHA／published authority、transaction、owner、真實active lease及fence；live executor／gate為BUSY即停止。gate只能在PID ESRCH且至少30秒逾時後由canonical allocator清理。legacy無後綴gate使用同交易、mkdir後寫入的executor claim識別owner；缺claim或claim早於mkdir無法證明owner，保持BUSY。非空／symlink拒絕。
3. 自動回復成功時，核對 `rollback.preimages.pass=true`、failure receipt Native PID與實際一致、Dashboard健康、watchdog已恢復。保持原operation失敗，不能重跑v2-apply或宣稱finalize。
4. 自動回復被中斷時，原journal維持READY，原executor PID須已死亡，原web.attempt／dispatch完整且沒有deploy-receipt。以相同release的canonical authority、active lease／fence執行下面正式命令；新executor會取得相同交易的排他claim。入口重驗完整staging／backup／current／snapshot與Native／SQL，建立immutable recovery attempt；PowerShell以`-Rollback -V2PayloadRecovery`及同一Node owned gate執行，不要求deploy-receipt。
5. 成功回復後重跑命令會重驗現存receipt、原始檔案及live caller proof，回傳同一PREIMAGE_RESTORED結果。中斷且無完成receipt時，新attempt接續mixed preimage／candidate／absent ADD，最多三次明確人工派送，無自動retry。未知drift停止；Native保持一套，candidate不重放。
6. 回復完整通過後，由原executor允許的closure／terminal路徑處理交易與lease；missing contract、authority drift或health失敗均保持STOP，附owner與必要下一步，禁止用人工JSON改檔解除。

```powershell
# 以下值來自原release／已審canonical source及實際lease證據，使用絕對路徑。
node "$ToolRoot/ops/ro-stack/krm-release-executor.mjs" --action v2-recover-web-payload `
  --production-root $ProductionRoot --owner $Owner --transaction $Transaction `
  --release $ReleaseFile --release-sha256 $ReleaseSha256 --execute true
```

適用於此版本產生的完整prechange／staging。舊交易缺snapshot、authority或匹配claim時BLOCKED，不補造證據。恢復收據為`payload-recovery-N.receipt.json`，result=PREIMAGE_RESTORED；journal、lease及產品版本未推進。實際Production或玩家PASS仍須另行驗收。

## 持久性記錄

收據以同目錄temp、file Flush(true)、排他Move發布。`directory_fsync`保存發布前實測phase/result/platform/code；發布後結果寫stderr。發布後同步失敗時只刪除bytes仍精確等於本writer的新收據，再保留原錯誤；成功收據仍存在時不另寫failure，避免雙份矛盾結果。Win32實際不支援時記錄EPERM等code及SKIPPED。cleanup／evidence錯誤另存。
