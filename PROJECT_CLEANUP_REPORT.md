# 專案整理與主線評估報告

日期：2026-10-12。本次人類指示已取消 Cursor 搬家後續階段；既有 HANDOFF 與提交保留，未回滾。Cursor 設定草稿未開始。舊部署巡檢保持暫停，本輪沒有部署授權續作。

## 現行管理原則

1. 沒有人類明確同意，不增加 worktree；後續新任務優先使用現有 worktree。本輪數量保持 127。
2. 完成一段就 commit、正常推送 origin 並核對遠端 SHA；失敗必須明列，不能宣稱已保存至 GitHub。
3. 本輪限原 A37、D47 加 Native 主資料夾，共 85 筆。沒有刪除、合併、rebase、force push、reset，沒有新增本機分支。
4. 主線與 AGENTS／skills 只評估，不修改。WIP 快照僅保存目前內容，不代表測試通過、發布准入或功能完成。

## 執行結果

- 76 筆 HEAD 已推送並以 git ls-remote 獨立核對一致，含 Native。此數字不代表忽略檔、待確認素材也已上傳。
- 14 個 `wip: snapshot` 來源快照，涵蓋 66 個檔案變更。57 個先前沒有同名 origin ref 的分支已正常發布；detached 保持 detached，僅建立遠端 archive ref。
- 剩 9 筆：主目錄 non-fast-forward；2 個 archive/.tmp-* 名稱不合法；6 個 archive/terminal-arpg 撞名，命名待確認。
- 307 個素材／二進位等檔案留在本機待確認，2 個既有 tracked 刪除狀態未提交。Git ignored 資料、資料庫、祕密與封存未納入。
- 3 個 SQL 檔經核對是 migration schema，非資料庫匯出，已補 commit 並推送。
- Native：`codex/g8l108-direct-job-native`，SHA `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a` 已在 origin。
- 驗證限檔案 hash 穩定、精確 stage 範圍、staged diff／stat、既有 commit hook、正常 push 與遠端回讀；未執行遊戲功能測試或重編 Native。haunted、p2f、login-lofi 快照的 diff-check 有既有空白問題，未改寫來源掩蓋。
- 本報告與 HANDOFF 取消搬家註記另在主目錄提交；該分支仍分岔，正常推送受阻，最終 SHA 與命令結果見本輪對話。

## 第 4 點：主線評估，等待人類決定

比較基準為本輪開始 HEAD `bbc8cb44dba740bc8d1edd55a9a9440ff3dc8653`。

| ref | 狀態 |
| --- | --- |
| 本機 main | `265c1f7b8f08601cd68517d64c36aacf57aa6e9d`，2026-09-12，落後於 origin/main |
| origin/main | `94604916a769909d0bd36ee9962748f3a8e3e206`，2026-09-27；GitHub 預設分支 |
| fix/post-exit-web-auto-v1 | 本輪開始 bbc8cb44，含未完整驗收 WIP、交接文件及歷史工作 |
| 兩側獨有 commit | origin/main 218，fix 371；共同祖先為 265c1f7b |
| 兩個 tip 檔案差異 | 2613 檔，72150 insertions、318551 deletions；這是比較數據，本輪未執行刪除 |
| 共同祖先後雙方都改過 | 861 個路徑；此數字是重疊範圍，不能當成實際 merge conflict 數 |

**建議保留 main 作最終受控主線名稱，以 origin/main 為整合基底；現階段不要直接把 fix 覆蓋 main，也不要把舊本機 main 當最新來源。** fix 保存較新的工作，但混有未驗收修改；origin/main 也不能等同目前 Production。Production 仍以 HUNT 的 Native e783、Web742 及 exact release 收據判定。

建議步驟，全部尚未執行：

1. 先決定主目錄對同名 origin 分支的分岔處置。遠端獨有 dd1d433b 必須保留，不能用強推替代整合。
2. 人類確認 main 為最終主線及整合範圍後，指定現有可用 worktree；任何新增 worktree 仍須另取得明確同意。
3. 按已驗收 Web／Native／工具／治理文件分批選定來源與證據，再規劃非改寫歷史的整合；不能整批將來源較新的 WIP 判為正確。
4. 優先覆核 Dashboard 身分邊界、SQL startup DDL、Native 配置、部署 producer／authority，以及 AGENTS 分拆文件；這些是已看到兩側差異的高影響範圍。
5. 每批執行相關測試與必要 Browser 驗收，建立 commit 並正常 push。正式部署沿 exact SHA、source／lease／drift／回復與健康契約。

本輪沒有執行 merge 或 merge 模擬，實際衝突數【資料不足，無法確認】。主線變更與整合步驟等人類確認。

## 第 5 點：AGENTS 與 skills 評估，等待人類決定

| 項目 | 現況與建議 |
| --- | --- |
| AGENTS.md 行數 | 本機 main 48 行、origin/main 2339 行、目前 fix 299 行。2339 行是 origin/main 的版本；目前 checkout 已分拆，並有 400 行預算。 |
| ro-original-ui | 在全域 .codex/skills、.agents/skills 與本專案目前位置未找到 SKILL.md；Git commit e179a996 可讀到歷史原檔。建議核對文件引用後恢復歷史 skill，保留原廠素材來源規則，暫不刪除規則。 |
| ro-asset-index | 本專案 .agents/skills/ro-asset-index 只剩 scripts 目錄；SKILL.md 缺少。commit 6e15f1cb 可讀到 104 行歷史 SKILL.md，建議核對腳本與索引後恢復，不重新發明一套規則。 |
| 現行斷裂引用 | docs/project-control/agents-repo-workflow.md:104、105、107；docs/project-control/agents-reference-gates.md:837、839。 |

精簡方案：沿用目前 299 行入口與既有主題檔。取得批准後，對 origin/main 的 2339 行逐節映射到目前索引，將重複條文只保留一個現行來源，歷史版本繼續由 Git 保存；根 AGENTS 保留不變原則、優先順序與有效連結。先核對過期 skill、OpenKore runtime、舊部署命令與逐步 ACK 條文，再做最小文件修正。現有結構預算沿用，不新增規則框架。

本輪未修改 AGENTS.md，未恢復或新建兩個 SKILL.md。上述建議均待確認。

## 全部目標與推送結果

`PUSH_VERIFIED` 表示該筆記錄的 HEAD 與 origin ref 一致。未提交素材欄非零時，工作樹仍有僅存本機內容。

| 類別 | worktree 完整路徑 | 分支／遠端目標 | 最終 SHA | 結果 | 留本機檔數（素材／刪除） |
| --- | --- | --- | --- | --- | --- |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg` | `fix/post-exit-web-auto-v1` | `bbc8cb44dba740bc8d1edd55a9a9440ff3dc8653` | PUSH_FAILED | 145／2 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ac1-autonomous-character-core-v1` | `feature/ac1-autonomous-character-core-v1` | `9fa4f61f7a58035ad876f4c38b1ea13c5ce02965` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ac2-persistent-life-state-v1` | `feature/ac2-persistent-life-state-v1` | `71fe834c0393467bc9dcd9122c431bd56cd032cb` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ac2a-affect-player-life-reducer-v1` | `feature/ac2a-affect-player-life-reducer-v1` | `097e71a82e4504e8b9c340c715e9361299b1d44e` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ac3-life-intent-adapter-v1` | `feature/ac3-life-intent-adapter-v1` | `2a5f8d5628a46025eb966f96a60041666223d3a7` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-admin-web-diagnostic-report-v1` | `feat/admin-web-diagnostic-report-v1` | `74a225906a3f37b13eb17fa22887910aa67729e3` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-auto-farm-start-clean-candidate-v1` | `archive/.tmp-auto-farm-start-clean-candidate-v1` | `5cfdca2c0e09005546b2e9a0cb7a14284f637e12` | PUSH_FAILED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-character-admin-superset-v1` | `fix/character-admin-observability-superset-v1` | `68e7ce3badafb35c779f5168cff9c77ab718d815` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-game-stack-lifecycle-closure` | `closure/game-stack-lifecycle-v1` | `18431acf5944d1af1b9bd092cbfb0f02a074a355` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-gov2-legacy-terminal-archive-v1` | `governance/gov2-legacy-terminal-archive` | `e1def191d59db0a28fee96ad37719894a0316902` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-gov3-test-efficiency-policy-v1` | `governance/gov3-test-efficiency-policy` | `4a362e10a29a68999a8ea64be77dbe15de8cd6e3` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-gov4-autonomous-architecture-guardrails-v1` | `governance/gov4-autonomous-architecture-guardrails` | `b2628ddeba77ec0a1845a61131820091be0ca32e` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-gov5-governance-consolidation-v1` | `governance/gov5-consolidation` | `cf8367abef773c8e02955a4cee05efb9658f97ce` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-gov6-autonomous-player-observability-v1` | `governance/gov6-autonomous-player-observability` | `86bfb3a217ecc8cb95146e640dc31ada6773f941` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-gov7-player-life-influence-affect-v1` | `governance/gov7-player-life-influence-affect` | `c5c8d513bba72c6a7b4ec156ecc8d2c6a1a23a7f` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-haunted-post-pr14-phase1` | `integration/haunted-cave-post-pr14-phase2` | `92ae65bcbd1a5da60f5608c279b159f68b62bcd4` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-hunt-settings-v3` | `codex/hunt-r2-forwardfix-20261009` | `9fa833992f097c969572cc735faa8e941956fe6f` | PUSH_VERIFIED | 1／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-map-only-lifecycle-v1` | `feat/canonical-map-only-lifecycle-v1` | `ae6a30ec328bc697feddb4c823e4477a93949242` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-observatory-telemetry-closure` | `closure/observatory-telemetry-v1` | `720027974f1a8539525e1e11dedce14747f9aa80` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ops-agent-provenance-closure` | `p2a/operator-ownership-recovery` | `535226235ef96fd0460b074f914c58e9136a27b2` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-oss-autonomy-reference-mining-v1` | `codex/oss-autonomy-reference-mining-v1` | `0e39e65ffe87e4d4c308ab1a1755e6c76e2b258f` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-p2-openkore-exit-mainline-v1` | `feature/p2-openkore-exit-mainline-v1` | `f0d037a05737d90bfe0f924c84fb7a0628e84b09` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-p2-openkore-exit-webops-deploy-v1` | `integration/p2-openkore-exit-webops-deploy-v1` | `044e38d7f26ddcc8ecc2750554bd7276c4c70d75` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-p2g-web-core-player-mutations-v1` | `feature/p2g-core-player-mutations` | `82b17c9f25aa5857777110c35060f8eb50c3cb3e` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-p2h-web-native-npc-web-bridge-v1` | `feature/p2h-native-npc-web-bridge` | `70bf5516bfc0e2251882bc9d1ec9d5d9fdbacf92` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-p2i-web-native-quest-runtime-v1` | `feature/p2i-native-quest-runtime` | `b3d66a6123be96c69dc57173ea2353b3dea65c14` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-pr14-1-finalize` | `fix/pr14-1-quarantine-safe-release` | `b39a38973b391904d4ed04e6874c9948fa284116` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-pr14-1-formal-compare` | `archive/.tmp-pr14-1-formal-compare` | `dd48a8a1af94926d2331bf0ea8d3ae35194ba32f` | PUSH_FAILED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-quest-dialogue-runtime-v1-canonical` | `feat/quest-dialogue-runtime-v1-canonical` | `16648143597a49482c787d308fd63943b4891716` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ro-item-tooltip-v1` | `feature/ro-item-tooltip-original-art-v1` | `e179a996e0dcddd217e87d1e4b94c62576fc8ab3` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ui3-header-controls-v1` | `feature/ui3-header-controls` | `bab7c85c5ea9502373b03287153ae4573e0ff444` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ui4-skill-map-zhtw-v1` | `feature/ui4-skill-map-zhtw` | `ac6f2d4926526dfb3acd9571a65a7ddab507c3cd` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-ui5-minimap-realtime-presence-v1` | `feature/ui5-minimap-realtime-presence` | `053a5d657dca4b20fe259197045b7cb10a5361d7` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-web-first-job-canonical-v1` | `integration/web-first-job-canonical-v1` | `c656db23a383cfde337339b2f402faf098114259` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-web-first-job-e2e-v1` | `e2e/web-first-job-matrix-v1` | `5c614dafc5080ebbe7c4796139309270073e38e4` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/.tmp-web-server-agent-w4-closure` | `feature/p2f-headless-web-read-model` | `f6e09c73a5f36225c0f920c193c795c5c3c4a918` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/rathena-autocombat-reference-candidate` | `codex/rathena-autocombat-reference-v1` | `961ac3c56d228f35577337e90b7d8f86d905f6f3` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg-phase4a-canonical` | `feature/admin-observatory-v1` | `096773c5e4f631604a49281c1e8b226b36af1a7f` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.local/pc-inbox-review-89-92` | `codex/ci824-g8l89-92-pc-review-v1` | `a76e1874622638069a31848b479d3a7ebc96633c` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/.tmp-persistent-agent-provenance` | `test/persistent-agent-runtime-preconditions` | `2351d30c8a4fcf7900e6e1fa8c9c17993a528969` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/stage4-immutable-candidate-20260922` | `archive/stage4-immutable-candidate-20260922` | `2713cdbaf64b59db5fa64fe07e7474614467dac5` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/stage4-navigation-adapter-v1-20260922` | `archive/stage4-navigation-adapter-v1-20260922` | `356fcf9dc3612e5132e73aef7ab9d515d6a05276` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/stage5-navigation-authority-binding-v1-20260922` | `archive/stage5-navigation-authority-binding-v1-20260922` | `35802c08e8d340617f06218f026257215776e589` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/visualizations/2026/10/07/01a11628-d21f-7b01-a63d-48aac279a41a/refine-web-source-0b5` | `archive/refine-web-source-0b5` | `0b5eedd68fc673effeadc2b19625efa951040c0c` | PUSH_VERIFIED | 1／0 |
| D | `C:/Users/Administrator/.codex/worktrees/admin-security-probe-contract-v1/terminal-arpg` | `codex/admin-security-probe-contract-v1` | `fbe974579f198e451dcc3bc041333ef2baa1aca5` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/ci824-card-synthesis-web` | `codex/ci824-bbonline-card-effects` | `a4ff50ee5be25a769686edc6008997b350586bcc` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/e8e7/terminal-arpg` | `archive/terminal-arpg` | `94604916a769909d0bd36ee9962748f3a8e3e206` | ARCHIVE_NAME_PENDING | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/fleet-quarantine-recovery-candidate/terminal-arpg` | `archive/terminal-arpg` | `be9ddb39c4786f8d0a6f93a65346d8d73fcf06e9` | ARCHIVE_NAME_PENDING | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/forge-brothers-refine-v1/terminal-arpg` | `codex/forge-brothers-refine-v1` | `462433c42baab3d9d800de2c46fe897b9b09c3db` | PUSH_VERIFIED | 78／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g104-player-latency-20261007` | `codex/g104-player-latency-20261007` | `b115b1153115a319e5fb33d20f179e796e3ad937` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g104-player-oauth-20261007` | `codex/g104-player-oauth-20261007` | `bd46d4a03b0094d22a229d0f037f4a77343cb5c4` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g104-preseal-identity-20261006` | `codex/g104-preseal-identity-20261006` | `51d6bdc468237404e7d3a4ca77275cedb64a8188` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g106-presentation-integration-20261007` | `codex/g106-cr-supply-test-entry-20261012` | `2060ac96c7342e10152fa3a5cd092cc8b4ba77ba` | PUSH_VERIFIED | 1／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g106-release-consumer-prep` | `codex/g106-recovery-consumers-v1` | `4eaddc277b540bb8b062a0735a763a80be7a5d70` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g108-current-baseline-seal-repair-20261005` | `codex/g108-terminal-native-adopt-20261006` | `7316e3232284ecdff8f02019bf773dc707ece7e3` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g108-native-evidence-reuse-20261005/terminal-arpg` | `codex/g104-flat-predecessor-history-v1-20261005` | `8efd5781744b90ac03b044f0bfba338a59528402` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g108-release-candidate-ccfaa8-20261005/terminal-arpg` | `archive/terminal-arpg` | `78dc7ccb278d23ebb27a51db92ff004067c2804f` | ARCHIVE_NAME_PENDING | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g111-krm-tooling-7316` | `codex/g111-krm-producer-bound-predecessor` | `34f1f374a5b49057e803952c21eaaa7ba7e99f8c` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g111-rainbow-deploy-78dc` | `codex/g111b-world-map-followup` | `3316c7e3a8008951dde24f7b269cc5d3c62c3f23` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g112-integrated-release` | `codex/g112-integrated-release` | `20bec6c1afdc56a565bd297ed89b77bb8c632005` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g112-savepoint-tool` | `codex/g112-savepoint-tool` | `90b1d4bcee4ea8c6696a1170b3b0a2c2fff6f191` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g8l105-design-b-tool` | `codex/refine-drop-preservation-20261008` | `522dad440006d7e7016d08f76a5b21226df9bd82` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g8l108-direct-job-web` | `codex/g121-world-tree-five-tracks-f33-20261010` | `52d73cd2fb0e0f5a09bd65090d34741cd1fe6a6c` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/g8l90-merchant-tooling` | `codex/g90-merchant-category-f35-20261010` | `0fccd8081d09a0334f266263b4f78a6e3b73a721` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/gacha-world-tree-entry-v1/terminal-arpg` | `codex/gacha-world-tree-entry-v1` | `77d438be5c9315b20a0188c44f06e66b90250848` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/login-lofi-glass/terminal-arpg` | `codex/login-lofi-integrated` | `8d2b0f28be225f19f723fac7077743a27f677cfe` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/m1-admin-entrypoint-manifest-v14/terminal-arpg` | `codex/m1-admin-entrypoint-manifest-v14` | `03eb9dbe4487f79d9b11a8080a8083b12493f9a1` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/m1-web-asset-clean-proof-final-v1/terminal-arpg` | `archive/terminal-arpg` | `6aab887d2938f1fc59005d2478dfed58e04e7b1e` | ARCHIVE_NAME_PENDING | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/m1-web-asset-clean-proof-v1/terminal-arpg` | `archive/terminal-arpg` | `3ccf988f51bbb747d91d57902fd58e43a952aacf` | ARCHIVE_NAME_PENDING | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/odin-eye-server-timeline` | `codex/odin-eye-server-timeline` | `e4902ed2183847be731eb8a9ede8fdfd28b40547` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/player-web-hot-path-observability-v1/terminal-arpg` | `codex/player-web-hot-path-observability-v1` | `8c742f1c79e3b71f0857b71334b112e5655306d3` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/production-web-final-superset-v1/terminal-arpg` | `codex/production-web-final-superset-v1` | `eaa30c1c08d045aa693ce7800648ccebc22a4712` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/prontera-floor-087dbc94/terminal-arpg` | `codex/prontera-floor-10-preview` | `3564673315b361e861f64f13995043bfffe4d4ab` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/public-admin-data-hotfix-v1/terminal-arpg` | `codex/public-admin-data-hotfix-v1` | `424d7a2da19f922d25b5cc5e75e97aa258516dea` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/public-admin-observability-successor-v1/terminal-arpg` | `codex/public-admin-observability-successor-v1` | `1ef66ac326b77ce8a0ae8de2e2ba49b53673c6f0` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/recovered-production-security-fresh-proof-v1/terminal-arpg` | `archive/terminal-arpg` | `06b3d4f2615cc45d11159d1e787cf5bf1f4231c8` | ARCHIVE_NAME_PENDING | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/recovered-production-security-hotfix-v1/terminal-arpg` | `codex/recovered-production-security-hotfix-v1` | `06b3d4f2615cc45d11159d1e787cf5bf1f4231c8` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/recovered-production-web-baseline-v1/terminal-arpg` | `codex/recovered-production-web-baseline-v1` | `9decb424784e52f28d1db4b75130b24b6c8c30ed` | PUSH_VERIFIED | 0／0 |
| D | `C:/Users/Administrator/.codex/worktrees/recovered-production-web-closure-v1/terminal-arpg` | `codex/recovered-production-web-closure-v1` | `c60c7f0a977d41c2b31f25570ebe3335a06de358` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/refine-ui-material-flow-v1` | `codex/g91-635-integration-20261008` | `f5b0428265253da84343910eef4f2e3866d561f0` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/ro-style-bgm-playlist-v1/terminal-arpg` | `codex/ro-style-bgm-playlist-v1` | `b8f6b80fd584e3ad65e4da4ad96c3c66e1524cc1` | PUSH_VERIFIED | 3／0 |
| A | `C:/Users/Administrator/.codex/worktrees/struct-w1-bounded-release-baseline` | `codex/struct-w1-bounded-release-baseline` | `d0e0ecc7568bc52a891749c14e692d6ae89dad0e` | PUSH_VERIFIED | 0／0 |
| A | `C:/Users/Administrator/.codex/worktrees/ui-background-theme-v1/terminal-arpg` | `codex/town-service-ui-v1` | `557f456f74a90b9d61cf4e618cba5626f2de722e` | PUSH_VERIFIED | 78／0 |
| A | `C:/Users/Administrator/.codex/worktrees/web-review-fixes-20261010` | `codex/G129` | `081159d89e7b33e03a62c83363a8571df77cc0e1` | PUSH_VERIFIED | 0／0 |
| NATIVE | `C:/Users/Administrator/source/ghost-island-rathena` | `codex/g8l108-direct-job-native` | `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a` | PUSH_VERIFIED | 0／0 |

## 尚需命名決定

- `.tmp-auto-farm-start-clean-candidate-v1`、`.tmp-pr14-1-formal-compare`：Git 不接受 archive 區段以點開頭；建議只移除前導點，待確認。
- 六個末層為 terminal-arpg 的 detached worktree：建議使用上一層唯一資料夾名稱，分別為 e8e7、fleet-quarantine-recovery-candidate、g108-release-candidate-ccfaa8-20261005、m1-web-asset-clean-proof-final-v1、m1-web-asset-clean-proof-v1、recovered-production-security-fresh-proof-v1；待確認前不推到撞名 ref。

## 精確機器紀錄

- `C:/Users/Administrator/Documents/Codex-Research/project-cleanup-20261012-targets.json`：原分類清單。
- `C:/Users/Administrator/Documents/Codex-Research/project-cleanup-20261012-plan.json`：變更檔案、hash、原 HEAD 與初步排除清單。
- `C:/Users/Administrator/Documents/Codex-Research/project-cleanup-20261012-results.json`：逐筆提交、push 原始輸出、遠端 SHA、最終排除清單；SQL 三檔以此最終清單為準。

處置：Git 分岔與 archive 命名為 RETURN_TO_USER；既有 WIP 功能缺陷本輪 NO_FIX，因本輪任務僅保存；SQL schema 誤歸資料檔已 FIX_MINIMAL，完成核對後補推。
