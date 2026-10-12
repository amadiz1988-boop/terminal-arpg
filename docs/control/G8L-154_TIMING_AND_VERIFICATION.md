# G8L-154 第三段驗證紀錄

## 第 3 項

正式封裝順序：提供已核定的 archive limits JSON（三個正整數 objects、references、physical_bytes）→ bind-finite-limits-v2.mjs --limits <檔案> → seal-once-v2.mjs。容量上限必須來自 release 輸入，缺少即拒絕，工具不替使用者猜上限。

binder 不再讀 archive-plan-only-result.json；concentrate-review 不再要求該結果。archive-plan-only.mjs 保留診斷用途，須明示 --diagnostic，預設拒絕。原 FiniteArchiveSeal.finish/assertArchiveCaps 與正式寫入前驗證保持不變，包括 CAP_PLAN_UNRELATED。完整 carry 預算以保守總額保留，未改成低估的容量預測。

語法檢查、缺少上限拒絕、預設 plan-only 拒絕通過。只測拒絕入口，未執行任何 Production seal。修改前既有 test-krm-release-tooling.mjs 為 66/66 通過；初次離線組裝缺少 v1.2.0 manifest，補入同一來源原始檔後通過。

## 第 4 項

verifyBundle 每次先計算 bundle 檔案 SHA256；同 process 以 SHA256 為 key，僅同一路徑、production root、testMode、binding 物件及 inputs 才重用成功結果。失敗不保存；其他情境完整重驗。不同 process 各有自己的記憶體 Map，不寫跨程序快取。依需求，重用時不重讀 payload/history；若其他程序修改 payload 而 bundle 本身未變，本程序不會重新檢出，apply 新程序仍完整驗證。

新增快取測試 3/3 通過，涵蓋成功重用、hash/context/binding 變更、失敗重試及新 cache 隔離。
