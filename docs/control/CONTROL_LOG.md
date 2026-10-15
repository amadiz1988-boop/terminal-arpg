## 2026-10-15 09:38:10 +08:00 | G8L-198 | g198-fix-run START EXP 上限投影修正

model=gpt-6.1-sol effort=ultra；cli-0.162.1；執行者：Codex Cli 管家 → g198-fix-run。模型欄位依派工設定，服務端未另量測。
已讀 Linear G8L-198 全文與全部留言。工作範圍：由各 repo 最新 main 開 fix/G8L-198-*，定位 Native PA、migration、Dashboard 與滿級呈現的首個斷點；最小修正與回歸測試，完整本機 CI 對 main 比較，Native 編譯先取 E:/codex-task-data/native-build.lock，MSBuild /m:2 /p:CL_MPCount=2。Native 是否需 7fa090c9 發佈分支另記錄，維持不建立。
範圍卡：正確性；預估 2 至 5 個產品或測試檔約 150 行，另存必要交件證據。重用 rAthena pc_nextbaseexp/pc_nextjobexp，不更動經驗表、遊戲內容或數值。需要內容決策即停交專案管家；Atk/Def/Hit/Flee/Aspd 留在原卡背景，不納入 EXP 修正。
PR 完成後執行 fresh-context exact-head 獨立複審；CLEAN 後先推置頂 MERGE START 並同步 Linear，再停 READY_TO_MERGE。RESULT.md 記 PR、完整 head、CI 差異及複審證據。不合併、不部署、不操作 PR #104，不 force push、不直推 main、不繞過 auto-review。
本筆只新增在 control-log 分支 CONTROL_LOG.md 最上方，舊 bytes 保留。START push 及 Linear 同文同步均成功後才產品 push；同步收據於後續交件記錄。

