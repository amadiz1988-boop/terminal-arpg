# G124 Cursor 交接

更新日期：2026-10-12。角色：部署工具 source writer／Git publisher。狀態：停止工作，等待 Cursor 接手。
本文件依人類最新遷移指令保存現況；後續以人類新授任務接續。

## 工作目錄與 Git

- 工作目錄 S：`C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline`
- 原分支：`codex/struct-w1-bounded-release-baseline`
- origin：`https://github.com/amadiz1988-boop/terminal-arpg.git`
- 寫入本文件前 HEAD：`56ba8214de58dd246f2a3d32bb91408fd9ae148e`；dirty 與 index 均為空。
- 本輪只提交本文件；外部 machine evidence 保留於原路徑，現有工具修改已在 T56。
- 移交 commit、push 結果與 origin readback：查 `git log -1` 及下列本機 `cursor-migration-result-20261012.json`。
- 本輪保留主目錄的 index／HANDOFF、原分支歷史、既有 refs、工作目錄與成品。

## 已核收版本

| 項目 | 精確版本 |
| --- | --- |
| Canonical tooling ref | `refs/heads/codex/canonical-deployment-tooling-v2` |
| Tool T56 | `56ba8214de58dd246f2a3d32bb91408fd9ae148e` |
| Canonical authority ref | `refs/heads/codex/canonical-deployment-authority-v2` |
| Authority | `ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc`，HUNT 發布；parent `0ddd60723311c37c7bf714edbd6c153825db29ef` |
| Executor fingerprint | `0480CFF327DE3409488E7BD1DC86F505F935EFFB292C562336C469C51246BC23`，graph count 71 |
| Native | `e783ec59ec552f70e7fe1f99b7734810302aec56` |
| Web | `74290a56ce7015c9b951f713f326bd6625ef9e22` |
| Config source | `fe8a0504ed65ef41474e1a030fdab405b63d389e`，`PersistentAgentSkillAllowlist = @(5,516)` |

已完成工具段：有限封存 262、e783 scoped build／import、PDB 驗證與原建置 resume 595、source-bound skill516 config T56、current-workline 隔離回復 proof。
有限封存與建置、direct19、fullreader、seal、admit 的有效證據沿用；本輪採文件與 hash 核對，功能測試保持原結果。

## 有限封存與本批證據

Workline：`PC10_HUNT_RECOVERY_CR_SUPPLY_CYCLE_20261012`。
Transaction：`PC10_NATIVE_E783_WEB742_RECOVERY_20261012`；Production 唯一 owner：`HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1`。

HUNT 證據根目錄 Q：
`C:/Users/Administrator/.codex/visualizations/2026/10/07/01a1166b-d3f9-7210-af5d-893ef57d6ba1/next-release-readonly-20261010/hunt-cycle-e783-web427-release-20261012/web742-skill516`

- `Q/sealed/bundle.json`：6202011 bytes，SHA256 `936f5544b767fb886b1dbefebffcc180559a50b90cd4162dfde9d2027cf796a6`。
- `Q/cutover-release.json`：2225233 bytes，SHA256 `24a9fa3025d8caaa4148c5d9dbf3f5562442c2c5741ef6130b9684e03c2aae0a`。
- Release digest：`283A38A4C9AE3A6FEF9152A2DEEFFF04BC6E787751145169EE9F290DD024B1E7`。
- Seal 實際 7615 objects／7655 refs／521308356 physical bytes；physical cap 521335454 bytes。
- 原 map build receipt `2cb` 與 import receipt `b230` 保留，精確來源見 `Q/seal-reader-receipt.json`。
- HUNT 紀錄已有 admit、apply 與 health；`Q/deployed-health-concentrated.json` SHA256 `38608779659493812b9f527d5cc6a5d279f2ed64f3cdc616bf82e1c86ccc3a22`。
- `Q/cr-acceptance-review.json` SHA256 `42637e8742e52bd144c568251fe46b71e95862675671c47caa2df7d8670c0cc4`。

G124 證據根目錄 V：
`C:/Users/Administrator/.codex/visualizations/2026/10/11/01a12b50-2405-72a3-898d-9d41ab2aeb5b`

- `V/current-recovery-proof-20261012/concentrated-delivery.json`：22073 bytes，SHA256 `bad18027ff1eb271b8bbe479792ac9269f73758f36386149bf00a36f1d0d79ad`。
- 同目錄 `current-v2-abort-isolated-proof.json`：44721 bytes，SHA256 `c8a9e7a9b128d583c2c1c857b428ea870254bd0dc598e883e74111ef3c80528c`。
- 同目錄 `runner.mjs` SHA256 `63303c560b143438f56b30a3317afb921e83d8f88c6ed9f3fbd3680fd28c7252`；`runner-adaptation.json` 記錄測試輸入與輸出調整。
- `applicability.json`：T56 HEAD 下以正式 authority 回傳值與真 Git 驗證 `verifyPublishedProof` PASS；SHA256 `d3846f4daaee29c6b811d34f4a2d3e4b641bccf847a59f9b61aa7c0a69e4c288`。
- `attempt-1.*` 保存 Windows loader URL 失敗；該次未建 fixture。`attempt-2.*` 保存成功執行；`cleanup.json` 記錄兩個暫存根目錄清除、0 residual。
- 舊 PC9 proof SHA256 `eb4662c3ec522e6af2e91aedc5fda64b829263e2d6b924d29431ec31e0e9b021` 保留；其 workline 與 12 個 source hashes 不適用本批。
- `V/e783-skill516-config-20261012/published-handoff.json`、`publication.json`、`concentrated-package.json` 保存 T56 發布、原建置重用與 config 來源證據。
- `V/cursor-migration-result-20261012.json` 保存本次交接提交、push、origin readback 與主目錄保留結果。

## 測試與尚未驗收界限

| 範圍 | 結果與界限 |
| --- | --- |
| T56 config direct tests | PASS，4 個 direct cases 加 9 個 in-memory negative cases，沿用既有證據 |
| Current V2 reverse proof | PASS，Node 20/20，含 18 guard component cases 與 2 parent tests；真 V2 abort／PowerShell Restore-All，12 restore rows，71 source hashes |
| Proof applicability／cleanup／debug check | PASS，於 T56 HEAD 測得；debug digest `ad2db7199ff8adcd` |
| HUNT apply／health | 既有執行證據 PASS；本輪未重新量測 Production |
| CR2 configured HP60 | FAIL，HUNT 2026-10-12T06:09:13.160Z 紀錄指向 internal supply relocation 與 5 個 Native uses |
| 兩位角色 Browser acceptance | NOT_RUN_AUTH_REQUIRED |
| Finalize／完整玩家流程 DONE | NOT_EXECUTED／尚未成立 |
| 本輪功能測試 | NOT_RUN，沿用有效成品與測試；本輪僅檢查文件 diff、證據 hash、Git 與發布 readback |

已完成 G124 具名工具工作與隔離證據；HUNT 本批仍待玩家驗收與 finalize。G124 保持 source quiescent，這份文件不產生 Production 或角色操作授權。

## Known risks 與第一接續步驟

1. 交接 commit 使 S HEAD 前移；canonical tool／authority 保持 T56／ac6。正式 guard 要求 HEAD 等於 executor SHA，此交接 HEAD 不符合 T56 的正式准入條件，既有 applicability PASS 僅對應 T56。接手先核對版本，保持既有 hash-bound 成品。
2. HUNT 記錄的 APPLIED revision 12／fence 40／ACTIVE lease 是歷史只讀觀測；執行接續前由正式 owner 取得 fresh journal／lease，歷史 tuple 保持為證據。
3. machine evidence 與有限 sealed objects 在上述本機路徑，Git 交接文件保存索引；接手環境需保留這些原檔與精確 hashes。
4. 第一步：在 Cursor 開啟 S，閱讀本文件，核對原分支、交接 commit、origin readback 與 canonical pair，再讀 HUNT 的 `hunt-cycle-continuation-current.json` 和 `Q/cr-acceptance-review.json`。依人類新的具名任務接續。
5. 本輪停止線：提交與同名 origin 分支發布完成，或 push 失敗原樣回報後停止。所有未完成項目保持交接狀態。
