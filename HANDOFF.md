# Project Control 10：Cursor 交接

> 2026-10-12 最新指示：Cursor 搬家已取消。本文件保留為歷史收尾紀錄；目前管理原則、補推結果與待確認事項見 PROJECT_CLEANUP_REPORT.md。已完成的提交與證據不回滾。

更新日期：2026-10-12。收尾依據：人類要求停止擴展任務，保存現有工作並交接 Cursor。

## 工作窗、目錄與 Git

| 項目 | 值 |
| --- | --- |
| 工作窗 | Project Control 10 |
| Cursor 主資料夾 | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg` |
| 分支 | `fix/post-exit-web-auto-v1` |
| origin | `https://github.com/amadiz1988-boop/terminal-arpg.git` |
| upstream | `origin/fix/post-exit-web-auto-v1` |
| 本文件前最後 commit | `d83d210573a0015aaa14a8f5f7376b85ab1175af` |
| commit 訊息 | `wip: handoff before cursor migration` |
| 已核讀遠端 SHA | `dd1d433b002902da2432d16c43d923537531e342` |
| 來源快照推送結果 | FAIL：non-fast-forward；來源快照與遠端分別有 84／1 個獨有 commit |
| HANDOFF 推送結果 | FAIL：包含本文件的交接提交亦遭 non-fast-forward 拒絕，文件已保存於本機 Git |

本文件自身的 commit SHA 由 `git log -1 --format=%H -- HANDOFF.md` 查得，避免在文件內產生自我引用。最終完整 SHA 另見對話收尾回報；本窗來源快照及交接文件尚未進入 origin。

## 任務目標與已完成部分

本窗負責協調 HUNT、G124、G106、CR1、CR2，推進補給返回掛機地圖的部署驗收。最新指示改為遷移收尾，本輪未新增功能、分支或 worktree，未刪除、rebase、force push 或 reset。

1. 將共用主資料夾 77 個既有來源、測試及文件變更保存為上述 WIP commit。包含 Dashboard、補給與 relocation、部署與容量工具、既有 UI／研究草稿；不代表各功能完成或可直接部署。
2. 已嘗試推送同名 origin 分支，遭 non-fast-forward 拒絕。遠端獨有 commit 為 `dd1d433b`（Project Control ACK Linear integration final return）；未自行處理分岔。
3. 已要求現行五個工作窗收尾。CR1、CR2 共用主資料夾，只交證據，不同時操作共用 index。
4. 舊部署 heartbeat `automation` 已設為 PAUSED，避免交接後繼續啟動工作。重新啟用需人類新指示。
5. 本輪保留既有 Production 與部署證據，未重新部署、重編 Native 或執行 finalize。

## 已部署版本及驗收狀態

| 項目 | 已核讀證據 |
| --- | --- |
| Transaction | `PC10_NATIVE_E783_WEB742_RECOVERY_20261012` |
| Native SHA | `e783ec59ec552f70e7fe1f99b7734810302aec56` |
| Web SHA | `74290a56ce7015c9b951f713f326bd6625ef9e22` |
| Config source SHA | `fe8a0504ed65ef41474e1a030fdab405b63d389e`，skills 5、516 |
| Tool SHA | `56ba8214de58dd246f2a3d32bb91408fd9ae148e` |
| Authority SHA | `ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc` |
| 部署／健康 | 既有 apply、health 證據 PASS |
| Journal／lease | APPLIED rev12；lease `90a7785d-c967-40e0-963e-249b3ec2a6b9`、fence40、ACTIVE |
| Browser／finalize | Browser AUTH_REQUIRED；acceptance／finalize 未完成 |

以上為本輪核讀的既有收據，接手操作前必須重新核對 journal、lease、source 與 runtime。交接 commit 前移不等於 Production 版本改變。

CR1（賴清德，AID 2000102／CID 150069）已有補給 100→110、返回 prt_fild10、22 次擊殺與裝彈 CONFIRMED rev715 的證據。原補給設定 RESTORED、Native rev727。combat-cycle runner 曾有 TypeError，未標為 runner PASS。

CR2（蕭美琴，AID 2000111／CID 150075）已有紅水 244→333、返回 mjolnir_06 的證據；最終回件核得返程後 21 次實際 HP 扣除攻擊。原補給設定 RESTORED、Native rev684。runner 為 BOUNDED_OBSERVATION_TIMEOUT，supplyStarted／supplyComplete flags 未通過，不能視為完整驗收。

安全收尾：CR1 已停在 Hub、還原補給設定並撤銷 support；CR2 STOP CONFIRMED rev685、PERSISTENT_IDLE、support revoke HTTP200。CR2 STOP 依契約清除 target_map／target_rules，故停止後 native.verified／policyMatches=false；STOP 前 RESTORE 已 verified rev684，saved supply 保持原值，不為追求旗標 PASS 而重啟角色。

## 未完成、bug 與風險

1. **Native HP60 真實缺陷**：設定與 readback 均為 60%，但補給 outbound relocation 期間仍出現 5 次 HP 高於 60% 用藥。例：1575／2497 = 63.08% 仍消耗 501。HUNT 依 source 推論：`activate_internal_relocation` 呼叫 `stop_farm_runtime` 清除 hp rows，`finish_services` 後才還原，途中落入 legacy 門檻。實際用藥違規已確認；修正尚未完成。
2. **玩家 Browser 驗收未完成**：兩位角色仍缺合法 Browser 身分。不能以 TEST_SUPERUSER、API 或 Native PASS 取代 TEST_PLAYER 的畫面驗收。
3. **補給提示與黑畫面**：人類要求確認動畫後顯示觸發條件及「前往世界樹補給」。既有檢查指出 supplyReason 顯示與動畫等待條件有缺口；本輪未修正，實際 Browser 結果未量測。
4. **本窗推送失敗**：快照目前只在本機。接手須先確認如何保留並整合遠端獨有 commit；本輪不自行合併。
5. **來源不可直接當成發布版本**：主資料夾含不同工作線的 WIP、Admin session 與啟動期 DDL 等舊變更，尚未逐項重新核准或完整測試；部署應依 exact release 收據。舊直接複製部署腳本只保存原始碼，不代表獲准執行。
6. **工具版本固定**：G124 交接提交會使工具 worktree HEAD 前移，canonical tooling／authority 仍固定上述 SHA；接手不得將文件提交誤認成已准入的新 executor。
7. 本輪未更新 Linear Done 或完成率，也未宣稱所有 127 個歷史 worktree 均已推送。其他歷史分支與 Native 主資料夾的未完成修改不在本輪五窗收尾提交範圍。
8. CR1 Web 擊殺顯示 0、Native 為 22，計數落差待修。CR2 的 60%～79% 回程恢復未量測，Zeny log 無本次負值行，未宣稱 durable Zeny ledger PASS。

## 本輪測試

| 檢查 | 結果 |
| --- | --- |
| `node scripts/check-structure-budget.mjs` | PASS：agentsLines299、codeFiles521、registered17、violations0 |
| commit hook 的 staged structure budget | PASS |
| `npm run test:active-web-entrypoint` | PASS，現行入口 127.0.0.1:8788 |
| 36 個變更 JavaScript 的 `node --check` | PASS |
| `node ops/ro-stack/persistent-agent/test-relocation-policy.mjs` | FAIL：15/16；case_12 預期 1076，實際 undefined |
| `npm test` | pretest PASS；vitest 不存在，測試套件未執行，命令 exit1 |
| `npm run lint` | oxlint 不存在，lint 未執行 |
| `git diff --cached --check`（來源快照） | FAIL：telemetry-aggregator.mjs 的既有 CRLF／尾端空白 |
| 新的 live cycle／Browser／Native build | NOT_RUN，依收尾指示保留原結果 |

未安裝依賴、未為通過測試而改寫既有功能。來源 WIP 的語法 PASS 不代表功能 PASS。

## 僅留本機的內容

| 內容 | 狀態與理由 |
| --- | --- |
| `public/ro/client/ui/login-background-01.png`、`login-background-02.png` | 既有 tracked 刪除狀態保留，未將刪除納入 commit |
| `ops/ro-stack/dashboard/assets/pets/` 的 139 個新增檔案 | 發布授權待確認，未 stage／push；包含 terasoid 與其他寵物素材 |
| `ops/ro-stack/dashboard/app-icon/` 的 6 個新增檔案 | 素材發布來源待確認，留原位 |
| 25 個 tracked 檔案的 status 修改標記 | `git diff` 無內容差異，未強制改寫原檔 |
| `.local/`、ignored runtime／資料庫／封存／素材、外部 evidence | 保留原位，不提交祕密、資料庫、runtime log 或第三方二進位素材；未另做備份 |

`git stash list` 本輪為空。上述素材未提交，相關 WIP UI 在 fresh checkout 的完整可用性尚未成立。

## 重要文件與第一接續步驟

- 主資料夾內：`AGENTS.md`、`WORKSPACE_INDEX.md`、`docs/CURRENT_STATUS.md`、`docs/project-control/deployment-scope-stop-rules.md`、`docs/project-control/storage-growth-containment-v1.md`、`THIRD_PARTY_NOTICES.md`。
- 中央操作單：`C:/Users/Administrator/Documents/Codex-Research/pc9-backup-migration-20261003/pc9-g31-next-admin-operation-package-20261004.md`。
- Native 主資料夾：`C:/Users/Administrator/source/ghost-island-rathena`。
- Production：`C:/Users/Administrator/ghost-island-production/ro-stack`。
- 本批證據目錄 Q：`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/hunt-cycle-e783-web427-release-20261012/web742-skill516`。
- Q 下 `deployed-health-concentrated.json`：SHA256 `38608779659493812b9f527d5cc6a5d279f2ed64f3cdc616bf82e1c86ccc3a22`。
- Q 下 `cr-acceptance-review.json`：7884 bytes，SHA256 `42637e8742e52bd144c568251fe46b71e95862675671c47caa2df7d8670c0cc4`。

接手第一件事：在上述 Cursor 主資料夾閱讀本文件，核對本機與 origin 分岔，確認 WIP 快照已保存。接著讀各 owner 的 HANDOFF，取得 fresh 部署 journal／lease；在原工作線處理 HP60 與合法 Browser 驗收，保留人類設定。完成修復與完整驗收前保持 PRODUCT_DONE = NO。Cursor 設定草稿與歷史 worktree 整合仍待後續指示。

## 各工作窗收尾結果

| 工作窗 | 分支／交接 SHA | 收尾結果 |
| --- | --- | --- |
| HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1 | `codex/hunt-recovery-return-20261012`／`0bc395ed3a1befb06cb612439a3ce3e90f15de48` | HANDOFF 已提交，origin 同名 ref 核符；未 finalize |
| G124 | `codex/struct-w1-bounded-release-baseline`／`d0e0ecc7568bc52a891749c14e692d6ae89dad0e` | HANDOFF push PASS、upstream 已設、clean；T56／ac6 pair 未改 |
| G106 世界樹服務呈現整合與部署準備 | `codex/g106-cr-supply-test-entry-20261012`／`2060ac96c7342e10152fa3a5cd092cc8b4ba77ba` | HANDOFF push PASS、upstream 已設；2 個 BBOnline 素材留本機 |
| CODE Review 1 | 共用本窗分支 | 安全停止；證據在 Git 外，未操作共用 index／commit／push |
| CODE Review 2 | 共用本窗分支 | 安全停止；證據在 Git 外，未操作共用 index／commit／push |

各窗完整交接文件：

- HUNT：`C:/Users/Administrator/.codex/worktrees/hunt-settings-v3-native/HANDOFF.md`。
- G124：`C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline/HANDOFF.md`。
- G106：`C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007/HANDOFF.md`。
- CR1：`C:/Users/Administrator/.codex/visualizations/2026/10/10/01a126f6-3ee2-7ce3-a975-bbf255905b88/cr1-web742-acceptance-20261012/RESULTS.json`，同目錄 `CURRENT.json`。
- CR2：`C:/Users/Administrator/.codex/visualizations/2026/10/08/01a11ab3-9512-7c50-b29b-07610986d40a/cr2-hsiao-cycle-20261012/pc-concentrated-report.md`，同目錄 `tool-cycle-assessment.json`。

G124 曾觀測主目錄 index hash 變動；本窗於同時段統一提交上述 77 個檔案，各 worker 使用自己的 index。G106 文件中標記的部署 UNKNOWN 屬其工作窗未核驗範圍，本窗已有 Q 的實際 apply／health 證據，仍不代表完整玩家驗收。
