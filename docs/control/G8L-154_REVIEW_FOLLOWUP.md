# G8L-154 PR #3 核對修正

## 1. 容量數字來源：RETURN_TO_USER

現行 bind-finite-limits-v2.mjs 僅讀取 --limits JSON，沒有產生三個數字。原先來源是 archive-plan-only-result.json，即 FiniteArchiveSeal.finish 的 planOnly 結果。移除自動呼叫並未消除此依賴；尚無實測可支持節省時間。

krm-finite-archive.mjs assertArchiveCaps 第 18–21 行：三項均須 plan <= limits；objects 與 references 還須完全相等；physical_bytes 須不超出實際 bytes + metadata_reserve_bytes。physical_bytes 並非完全相等，但也不是任意寬鬆上限。

方案 A：保留精確契約，將同次 construct 得到的記憶體計畫傳入後續 seal，避免第二次 precheck/history/construct。需要解決 archive_limits 寫入 producer contract 後的 hash／metadata 自我關聯，且輸出前仍需容量核准與來源重驗；跨模組流程改動較大，這輪不實作。

方案 B（建議）：明確將 archive_limits 定義為人類核定的最大 objects／references／physical_bytes，三項維持 plan <= limits，取消 CAP_PLAN_UNRELATED 的精確貼合要求。數字來源改為本批核定預算，與 carry budget 交叉檢查。仍保留有限封存直接引用集合、UNRELATED_HISTORY、來源 hash、實際 totals、自洽計畫與写出前上限檢查。此方案改核心契約及拒絕語義，需版本與測試明確標示，等使用者確認後才施工。

方案 C：先保留現狀，明確承認仍需診斷產生精確數字，不宣稱已節省 plan-only 成本。

本輪未修改容量契約、未產生或猜測正式上限檔。請使用者選 A、B 或 C。
