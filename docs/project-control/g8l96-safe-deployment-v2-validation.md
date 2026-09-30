# G8L-96 SOURCE / TOOLING 驗證報告

日期：2026-10-01，Asia/Taipei。工作樹：codex/g8l96-safe-deployment-v2。
基線：309638416e5ea4ac8b23435fab211efcd3145081。
本報告與 [正式契約](g8l96-safe-deployment-v2.md) 隨同一筆本機 checkpoint 保存。

## 交付結果

EXECUTOR_SCHEMA = krm-fixed-executor-v2；共用 canonical KRM executor 與 PowerShell payload
RELEASE_MANIFEST_SCHEMA = krm-release-data-v2；strict schema、canonical digest、raw file SHA256、exclusive archive
STATE_MODEL = krm-product-transaction-state-v2；同一 ledger 的成功產品與最新交易分離投影
COMPOSITE_PREDECESSOR = PASS；既有已驗證 receipt chain 共用，新 contract 保留 protected Web predecessor
STALE_RECOVERY = PASS；owner/fence/process identity 分類，ambiguous intent 保留 lease/journal，禁止 blind replay
READ_ONLY_PREFLIGHT = PASS；相同輸入 stdout 相同，fixture tree 無寫入，production_admission=false
ACCEPTANCE_17 = PASS 17/17；source contracts 與隔離自動化，實體恢復證據界線見下文
KRM_REGRESSION = PASS 763/763；既有 Node 685、PowerShell 45、Python 33
EXTERNAL_DEPENDENCY_REQUIRED = NO；無新增 package 或 deployment stack
GIT_CHECKPOINT = 本文件所在 commit，分支 codex/g8l96-safe-deployment-v2，本機保存，未 push
READY / DONE = YES / NO；SOURCE_REVIEW_READY，待 Project Control acceptance 與 ACK，未宣告 Production 完成
PRODUCTION_TOUCHED = NO
PRODUCTION_LEASE_ACQUIRED = NO
NATIVE_RESTART = NO
F_RELEASE_TAKEN_OVER = NO
PRODUCTION_ADOPTION = BLOCKED_BY_EXPLICIT_SOURCE_ONLY_GATE
LINEAR_TERMINAL_DONE = NO；不以本報告代替 durable Project Control ACK

## 測試範圍與計數

| 範圍 | 結果 | 證據 |
| --- | --- | --- |
| ops/ro-stack/tests/test-krm-*.mjs 及歷史 recovery-continuation | 702/702 PASS，0 skip，0 fail | g8l96-stable-node.log |
| 上列既有 Node 回歸 | 685/685 PASS | 655 既有 ops cases 加 30 歷史 recovery cases |
| 上列新增 V2 | 17/17 PASS | A01 至 A17，包含兩次不同 Web release 與真實 PowerShell TestMode 回復 |
| test-krm-dashboard-phase.ps1 | 42/42 PASS | g8l96-stable-ps.log |
| test-krm-dashboard-executor.ps1 | 3/3 PASS | g8l96-stable-ps.log |
| scripts/test-krm-native-builder.py | 33/33 PASS | g8l96-final-python.log |
| canonical registry 的 composite/retired-login 診斷 | 31/31 PASS，另計 | g8l96-registered-review.log |

763 = 685 + 42 + 3 + 33。新增 17 與額外診斷 31 不重複計入既有回歸。
測試入口沿用既有 KRM suite，不建立第二套 executor。測試僅使用 OS temp fixtures。
PowerShell 42 案的 gate/topology 是 synthetic；3 案與 V2 A05 使用 canonical engine gate。
檔案操作發生於真實隔離暫存檔案；Native、SQL transport 與 Browser evidence 為明列的 synthetic adapter。

主要重跑方式，於本 worktree，先使既有 lockfile 依賴可解析：

```powershell
$cases = @(Get-ChildItem -LiteralPath 'ops/ro-stack/tests' -Filter 'test-krm-*.mjs' -File | ForEach-Object FullName)
node --test --test-concurrency=2 $cases scripts/test-krm-recovery-continuation.mjs
python scripts/test-krm-native-builder.py
```

PowerShell integration 使用既有 windowsPowerShellEnv() 啟動 powershell.exe -NoProfile -File，
依序執行 test-krm-dashboard-phase.ps1 與 test-krm-dashboard-executor.ps1；
避免 PS7 繼承環境使 Windows PowerShell 的 Get-Acl module 無法載入。
此命令說明不授權正式部署。V2 runtime 只接受隔離 TestMode。

## 原始證據與固定工具身分

證據目錄：
C:/Users/Administrator/Documents/Codex-Research/g8l96-validation-20261001/

evidence-index.json 的 SHA256：
90064C96F2D718ADF069D1159E27A8095ED0940BEAB859C9FEE4326615F60203

固定 executor fingerprint：
1592014CC9EDFBD44A8A9EFEA84A05709CAAAD6CAA1909A1F915456F4AD6CEE5

fingerprint 包含 41 個固定工具／policy／lockfile 檔案；完整逐檔 hashes 見 executor-identity.json。
raw 位元組與 checkout EOL 均納入 identity。其值不包含 release 資料或本機 root。
原始 log、暫存 package 與 runtime receipt 均不進 Git；Git 保存程式、測試與報告。
部分 fixture 的自動清理會移除暫存目錄，因此 log 內 temp path 不保證長期存在；
持久化證據是上述已另存且具 SHA256 的輸出與可重跑 source。

| 檔案 | SHA256 |
| --- | --- |
| g8l96-stable-node.log | B4AEF2A23451FB51083F521310A588BE2F2AC937E4C934A31541B522E8328E51 |
| g8l96-stable-ps.log | ADD66E498B577FAE5B52FC223D80F713CB77FE197B705FD1F86288A3C44794CB |
| g8l96-final-python.log | 1D1AB5BA7F9EE788563D636527238348ABBCF086A3753BD811A75E4882697F53 |
| g8l96-registered-review.log | 6851B2A91A6FD21CFCE12BB3CF6BC72BF16CF99D1B483DBAB4494880ECACB8BD |

## 修復與證據界線

LAST_GOOD = published KRM/G95 tooling 30963841；既有 ops Node baseline 655/655 PASS
CURRENT = release-data contract 抽象與 deterministic preflight 已完成；最終固定工具回歸全數 PASS
FIRST_BROKEN_TRANSITION = 既有 PowerShell/historical fixture 把現行四個 SQL stages 當成舊三個 stages
ROOT_CAUSE = SQL identity 演進後，歷史 fixture 的固定計數與 predecessor 設定未同步
MINIMAL_FIX = 每個 manifest SQL stage 驗證一次；歷史 suite 明確建三個 SQL predecessor，再驗第四個 SQL 與現行 Combat coverage
FILES_CHANGED = 15 個精確檔案，見同 commit diff；未合併主工作樹與 F 的同時變更
TESTS = 702 Node 加 45 PowerShell 加 33 Python；登記診斷另 31，全部 PASS
LIVE_ACCEPTANCE = NOT_RUN；SOURCE / TOOLING ONLY

保留 g8l96-final-ps.log 的舊計數失敗，不以之宣告 PASS。
g8l96-verified-node.log 的 701/702 結果中，A07 因執行期間工具 bytes 改變觸發
V2_EXECUTOR_CHANGED，屬預期拒絕。修正結束後以同一固定工具版本完整重跑，
最終 g8l96-stable-node.log 為 702/702，兩份 log 都保留。

A07/A09 使用可重現的 durable cut 與程序內例外注入。A17 驗證 evidence 分級及
禁止正式 root，沒有執行 OS process kill、host reboot 或 power loss。
PROCESS_KILL = NOT_VERIFIED
HOST_RESTART = NOT_VERIFIED
POWER_LOSS = NOT_VERIFIED
BROWSER_UI_LIVE = NOT_VERIFIED
MARIADB_LIVE_RESTORE = NOT_VERIFIED

唯讀 preflight 只證明 caller 提供且 hash 綁定的快照符合 contract；
clean/tracked/published 仍由 canonical admission 查證。它不把 snapshot 的布林值
提升為 GitHub 或 Production 的最新 authority。
Native successor 本輪完成資料契約與 protected predecessor planning；
實際 Native promotion 仍是既有 KRM admitted bundle。尚未啟用 V2 Native descriptor
直接執行，V2 receipts 亦未加入正式 overlay allowlist。

完整版本回復已驗證納管檔案 bytes、SDDL ACL、attributes、CreationTimeUtc、
LastWriteTimeUtc 與新增／刪除檔案。NTFS ADS、EFS、磁碟映像、非納管寫入不在本次證明範圍。
DB contract 拒絕不相容舊程式及自動 destructive rollback；真實 DDL 與備份回復未執行。

EXTERNAL_PACKAGE_ACTIVITY = 僅由既有本機 npm cache 離線取出 lockfile 已列的 acorn 8.18.0，ignore-scripts；未下載或安裝第三方 deployment stack
新增依賴 = 0

後續採用順序維持 F 限定工具修補、新 UI 部署驗收、商人分類與奧丁之眼部署驗收、
通用工具驗收，再繼續其他功能。本輪沒有占用正式 lease 或接管當前 release。
Project Control 可先 review 本 checkpoint；正式 adoption、真實 Browser/DB/中斷演練
另需依既有流程排程與授權，不以本報告的 source PASS 代替。

## 登記診斷證據

DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = krm-composite-predecessor-review
DEBUG_TOOL_COMMAND = node --test .local/pc-release-tooling-89-92/ops/ro-stack/tests/test-krm-composite-predecessor.mjs .local/pc-release-tooling-89-92/ops/ro-stack/tests/test-krm-retired-login-assets.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = C:/Users/Administrator/Documents/Codex-Research/g8l96-validation-20261001/g8l96-registered-review.log；31/31，SHA256 6851B2A91A6FD21CFCE12BB3CF6BC72BF16CF99D1B483DBAB4494880ECACB8BD
DEBUG_TOOL_CHECK = PASS sha256:b45fb38a75f3939a
