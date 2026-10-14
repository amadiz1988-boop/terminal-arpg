# G8L-171 Web payload 失敗恢復程序

依 DECISIONS_1505。適用於完整 manifest Web-only owned dispatch 的 FILE_REPLACEMENT 失敗。原 operation 持續回報失敗；回復成功不等於產品 APPLIED 或 FINALIZED。

## 同次派送內自動回復

1. 派送前完整 manifest、staged、backup、preimage hash 與 Native PID snapshot 已建立，取得 Node owned gate 的 transaction／owner／lease／fence／control refs。
2. FILE_REPLACEMENT 拋錯後，使用同一 gate 驗證 control refs、所有 backup hash，且每個 current file 必須為 candidate 或 preimage；新增檔只容許 candidate 或 absent。外部 drift、未知缺檔及非檔案立即拒絕。
3. `Restore-WebOnlyPreimages` 呼叫既有 `Restore-All`，恢復 REPLACE preimages、刪除 ADD candidate，並要求 `Test-Preimages` 完整通過。沒有重送部署。
4. 確認 Native PID/count 不變及 Dashboard 已停止，使用 canonical caller-job helper 啟動原 preimage 的 Dashboard。health、caller survival、Native snapshot 及 ownership 通過後才恢复 watchdog。
5. 原始錯誤維持；新增排他的 failure receipt 保存 original error、exact tuple、manifest hash、Native snapshot、`rollback.result`、preimage查核、實際 topology及caller proof。`rollback.result=PREIMAGE_RESTORED`代表回復驗證成功，`FAILED`保留回復錯誤及當前停機狀態。交易／lease保持原權威資料，由 executor／中控後續治理。

## 人工受控續接

1. 保存 executor stdout/stderr、manifest、admission、journal、原 attempt/dispatch、backup/staged清單、failure receipt，以及当時 process/port/health證據。逐檔核對 hash，禁止移除 dispatch、改寫 receipt、調整 journal／lease 或直接複製 Production 檔案。
2. 中控唯讀確認 exact canonical SHA／published authority、transaction、owner、真實 active lease及fence；pid35788或任何其他live executor／allocation gate為BUSY即停止並保存BLOCKED.txt。空gate只能經canonical allocator在PID ESRCH且至少30秒逾時後清理；未知舊gate、非空／symlink一律停止。
3. 自動回復成功時，核對 `rollback.preimages.pass=true`、failure receipt Native PID與實際一致、Dashboard健康、watchdog已恢復。保持原operation失敗，不能重跑v2-apply或宣稱finalize。
4. 自動回復被中斷時，保存已回復／仍candidate／已刪除ADD的完整清單。中控須先以現行canonical recovery authority及immutable admission授權原tuple的回復；既有受控rollback continuation只接受其已登記的recovery契約。不存在可匹配契約時回報BLOCKED，由中控在原工具內補齊准入，不能直接執行抽取函式、建立臨時runtime或手改狀態。
5. 已准入的回復入口重讀original manifest/backup及control refs後，使用同一`Restore-WebOnlyPreimages` primitive；已恢復preimage與已刪除ADD可重入，未知drift停止。回復中斷後可沿同一immutable admission再次驗證再執行，避免重新部署candidate。重新啟動仍限唯一canonical Dashboard與既有caller-job helper，Native保持一套。
6. 回復完整通過後，由原executor允許的closure／terminal路徑處理交易與lease；missing contract、authority drift或health失敗均保持STOP，附owner與必要下一步，禁止用人工JSON改檔解除。

隔離fixture證明中途部署失敗自動回復、Native/control不變、部分restore被切斷後可重入及重複執行。它沒有授權新recovery契約，沒有Production或玩家PASS。

## 持久性記錄

收據以同目錄temp、file Flush(true)、排他Move發布。`directory_fsync`記錄發布前實際Node probe的phase/result/platform/code；發布後再次同步，實際結果保存stdout對應的stderr `KRM_DIRECTORY_FSYNC_AFTER_PUBLICATION`。Win32不支援目錄handle時記錄實際EPERM等code及SKIPPED，不宣稱目錄flush成功。原始錯誤與cleanup／evidence寫入錯誤分開保留。
