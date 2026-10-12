# G8L-168 f11a：HP60 producer fixture 與 PR #25 審查交件

本輪依中控授權只修測試容量 fixture 與歷史紀錄，停在 [PR #25](https://github.com/amadiz1988-boop/terminal-arpg/pull/25) 的 Ready for review；不合併、不部署。model=gpt-6.1-sol effort=xhigh。G8L-166 維持 Done，本輪新工作只記 G8L-168。

分支：https://github.com/amadiz1988-boop/terminal-arpg/tree/chore/G8L-166-hp60-native-web-release 。施工前已 fetch、merge origin/main 01d95e56a787c3df6ecc4c1222427c5d8b28a8f9 再普通 push，起始 HEAD=a44eae803ab117c48e3ec3fd7f6b58efe3e3327e；沿既有工作樹。PR 狀態與最終 HEAD 以交件 TEMP／DONE 的遠端讀回為準。

## 修正與驗證

f10 被擋的容量計畫是本機 `.local/g8l166-f10/test-capacity-plan.json`，缺 `finallyCleanup:true`；KRM producer fixture 已有 `t.after` 清理。本輪保留 f10 原始 BLOCK 證據，新增可審查的本機容量 fixture `ops/ro-stack/tests/fixtures/hp60-source-test-capacity-plan.json`，補必要欄位，owner=G8L-168、NON_PRODUCTION、extraBytes=67108864、maxAttempts=1。固定 outputRoot 指向本輪 `.local/g8l168-f11a`，屬本機計畫，移機須按實際 outputRoot 重核。沒有修改 guard、producer 或 admission 程式碼。

既有 canonical `scripts/storage-budget-guard.mjs` 在 shared workspace 唯讀使用。guard SHA256 前後一致：1C60105E96E9EDB7EA0F23B2EA891DB70F487B1A52AEA22CF6A37D25115AFC2B。原 hash／owner／lease／fence／rollback／exact-digest 檢查保留。

| 驗證 | 結果 |
| --- | --- |
| storage-budget guard | PASS，exit0，errors/warnings=[]；projected67108864 bytes，剩餘323573321728 bytes，caller43.1433ms。 |
| npm test（含 pretest structure-budget） | PASS 133/133，8/8 files，exit0；Vitest7.93s，caller8715.291ms。 |
| 全部 KRM `test-krm*.mjs` | PASS 237/237，11份，0 fail／0 skip／0 cancelled／0 todo，exit0；Node3706.5421ms，caller3757.7945ms。 |
| 獨立 structure-budget | PASS，agents399、codeFiles792、registered24、violations0；caller194.1135ms。 |
| staged structure／diff-check | PASS，staged codeFiles0、registered24、violations0；debug digest列在本報告末。 |

全部 KRM 清單保存在 `.local/g8l168-f11a/krm-test-files.json`，包含新增 producer 的26項與原208 build evidence實際重驗。首個 KRM 呼叫因 PowerShell 管線把JSON陣列包成單項，在啟動Node之前停止；改用實際檔案清單並與原JSON清單比對後，才執行上述一次完整237項。沒有將未啟動的呼叫記成測試失敗或PASS。

`KRM_HP60_INPUT` 沿用原 hash-bound build seed，`KRM_TIMING_SUMMARY=1`；`PYTHONDONTWRITEBYTECODE=1` 避免新增Python快取。測試層級為來源 unit/component、隔離fixture與本機隔離Git發布；沒有正式 runtime、玩家資料或 gameplay acceleration。原本的Python快取保留；不清理前輪被政策拒絕的檔案。

本機原始輸出保存在 `.local/g8l168-f11a/test-capacity-result.json`、`npm-test.log`、`krm-test.log` 及各測試result.json；未加入Git。測試通過屬來源／隔離證據，正式producer／Native／Web／Browser驗收仍NOT_RUN。

## CORRECTION

更正已普通推送到control-log commit [a9f071d1bb73ddb16489c6d7bcc069258e538e50](https://github.com/amadiz1988-boop/terminal-arpg/commit/a9f071d1bb73ddb16489c6d7bcc069258e538e50)，僅改CONTROL_LOG.md；全文貼G8L-168，Linear留言id=d1b15f8f-74b3-447f-8b14-12791864e698，儲存回傳全文一致。

1. f10 04:36:43 START與04:56:05 DONE 原記model=gpt-6 effort=UNKNOWN；session01a131d3-ab12-7663-baaf-1f04f10a323a的原始turn_context為model=gpt-6.1-sol effort=xhigh，已讀run log核對。
2. PR #24 MERGE START的Linear留言87e1734c-24fe-4f95-858c-5c629ba1e4c1建立於2026-10-13 03:03:53.577 +08:00；GitHub合併01d95e56於03:03:55；CONTROL_LOG c6bab44d的CommitDate為03:04:03，晚於合併，違反先記錄再合併。路徑錯誤原因由本輪中控指令確認；時間順序由Linear／GitHub／Git實證核對，原條目保留。

START commit=e844369b9b2fa1bc6136919d281c082d974c9d91；G8L-168留言id=323c69a3-d170-4790-88f7-70a71c8997af。沒有對G8L-166新增留言或狀態操作。

## Finding 與交件邊界

| Finding | 處置 | 理由 |
| --- | --- | --- |
| f10 model/effort記錯、PR24事前記錄順序違反 | FIX_MINIMAL | 新增CORRECTION，核對原始來源，保留歷史bytes。 |
| 容量fixture漏finallyCleanup | FIX_MINIMAL | 僅補合法計畫，原guard與清理契約不變，指定三組驗證全過後交件。 |
| 正式producer／部署／Browser驗收 | NO_FIX | 本輪明確停在PR，沒有正式操作授權。 |
| 前輪Python快取 | NO_FIX | 原政策拒絕的檔案保留，不繞過清理拒絕。 |

本輪tracked差異僅本容量fixture與本報告，control-log另只加START／CORRECTION／DONE。沒有production、config.toml或主專案dirty工作變更，沒有rebase／force push／新分支／worktree。工作分支1條，另用control-log，全案活躍數UNKNOWN。最終PR head／diff／測試與紀錄commit/留言id寫入UTF-8 `%TEMP%/gb-f11a-r.txt`。

LAST_GOOD = f10直接117/117 PASS；擴大回歸前置FIXTURE_FINALLY_REQUIRED。
CURRENT = 容量fixture已補欄位，npm133／全部KRM237 PASS；交件後PR ready。
FIRST_BROKEN_TRANSITION = test capacity plan缺finallyCleanup。
ROOT_CAUSE = caller計畫未宣告既有清理契約。
MINIMAL_FIX = 本機容量fixture補finallyCleanup:true；guard未改。
FILES_CHANGED = 容量fixture／本報告；control-log僅CONTROL_LOG.md。
TESTS = npm133/133、全部KRM237/237、獨立structure、staged structure、diff-check PASS。
LIVE_ACCEPTANCE = NOT_RUN，明確不在本輪。
GIT_CHECKPOINT = 原分支普通push，停在PR #25。
PRODUCTION_TOUCHED = NO。
READY / DONE = YES_FOR_PR_REVIEW_ONLY，NO_FOR_DEPLOYMENT。
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l166-hp60-producer
DEBUG_TOOL_COMMAND = KRM_HP60_INPUT=<原hash-bound seed> node --test <全部11份ops/ro-stack/tests/test-krm*.mjs>
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = npm133/133、KRM237/237、storage guard真實PASS；原208 build evidence重驗，隔離consumer正反例。
DEBUG_TOOL_CHECK = PASS sha256:b918fe9b8c64af53
