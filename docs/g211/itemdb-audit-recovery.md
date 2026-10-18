# I-41 稽核輪替中斷恢復

G8L-211 PR A 元件修復；**不是 V3 安裝／部署許可**。其餘入口與 T1～T38 未完成。依 v7 §0，稽核觀察失敗只告警，不新增阻擋健康 map 的啟動碼；這份 state lib 不接任何正式入口。

## 持久化順序

1. writer mutex 內驗證現有鏈，先產生新 active（ROTATE、必要的 AUDIT_DROPPED、觸發行）與保留 1～4 的完整新布局。
2. 原子寫入 `itemdb-audit.rotation.pending`，作為提交點。固定一份、UTF8 JSON 上限 8 MiB；五個固定位置的 base64 資料解碼合計最多 5 MiB，各檔最多 1 MiB。沒有 journal 提供的任意目的路徑。
3. 先原子寫 active，才寫保留 1～4；不先刪最舊檔。每檔使用既有 Flush(true)＋Replace／Move。
4. 全部寫完才刪 journal。穩態仍是 active＋最多四份保留檔，新 active 首行 ROTATE、seq／prev_sha256 接續。

reader 在同一個有界 writer mutex 內取得一致快照，讀取本身不寫檔；journal 存在時唯讀驗證完整布局（原有逐行 schema、UTC、seq、prev、ROTATE、每行／每檔上限及 journal head），不修檔、不刪檔、不 fallback。找 pending／override／登記的範圍仍為這五份 logical files。

下一次**明確 append** 先在相同 writer mutex 完成 journal 的布局，再追加；無 timer、自動重試、sleep 或 seq 重設。中斷的觸發行可能已提交，例外不代表未執行；外部呼叫者不可自行重送同一動作。只讀查詢不會完成恢復。

原子寫入遭程序中斷而留下的未發布 GUID temp，只在下一次 writer mutex 內按精確 audit 檔名清除，才建立下一份。讀取不清理；不匹配的檔案不刪。

## 壞 journal 的處置

- `AUDIT_UNREADABLE:journal:*`：停止人工登記／覆寫等需要稽核驗證的動作，保留 journal 與五份 canonical audit；**不可刪 journal、重設 seq、刪壞鏈或忽略錯誤重建**。
- 交中控：帶錯碼、檔案大小／hash、最後一份 receipt 的 seq/head 與 CONTROL_LOG 外部錨點，核對可恢復副本，再決定人工修復。這不是新增啟動拒絕碼。
- 有寫入權者仍可重算整鏈或重放舊 journal；與設計 §4.6 相同，須靠外部錨點發現，journal 本身不是防竄改安全邊界。

## 驗證與限制

`ops/ro-stack/tests/test-itemdb-guard-audit-recovery.ps1` 使用 fixture 故障注入，涵蓋原四案、journal／active／四個 retained／完成清除的前後中斷、reader 不寫入及後續 append。每次測試必須 hidden、限時，整機可用記憶體低於 6.4 GiB 停止本次自建 child。

這是函式邊界中斷／I/O 例外的元件故障注入證據，沒有真的 kill 程序；不是 abandoned mutex、實體斷電、磁碟韌體 flush、真排程、Native 或正式機驗收。未做跨程序平行讀寫壓測；完整逐點矩陣以已有四份保留檔的布局為主。不得將本文件當安裝指令。

INFERENCE：純離線／人工稽核流程，N=1000 額外每玩家熱路徑 SQL=0、通訊 bytes=0；沒有新增 route、SSE、fetch、Native frame 或 timer。
