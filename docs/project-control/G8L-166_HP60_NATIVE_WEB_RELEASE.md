# G8L-166 HP60 Native 與指定 Web 正式發布

## 本輪結果與範圍卡

2026-10-13：DEPLOYMENT_BLOCKED_BEFORE_MATERIALIZE。main #23 的 live collector 已 PASS；正式 authority 尚未採用 main exact pin 與 HP60 admission，依前置阻擋停止規則保留原交易。
本報告更新前輪部署結果，前輪紀錄保留於 [1f589211 的歷史報告](https://github.com/amadiz1988-boop/terminal-arpg/blob/1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b/docs/project-control/G8L-166_HP60_NATIVE_WEB_RELEASE.md)。

- 原始需求：用 main 1f589211 KRM，沿原 lease 部署 HP60 Native，再部署指定 Web；model=gpt-6.1-sol effort=xhigh。
- 驗收條件：兩次正式終態與收據、TEST_PLAYER HP60／補給循環、桌機／手機 Browser、體驗量測、截圖與 timing。
- 問題等級：證明保證；只處理已授權部署及驗收。
- 最小解：沿用既有 KRM successor、原始 Release build、CR1／CR2 與 Browser。
- 明確不做：擴充玩法／UI、另造發布捷徑、手改正式紀錄、接管、手動重啟、回滾、force push。
- 規模預估：更新本報告及 CONTROL_LOG 共兩份文件，報告 120 行內；本機原始證據不進 Git。

## 固定來源與流程

- 本輪實際工具 SHA：1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b，main 與任務分支在執行唯讀檢查時皆為此 SHA。
- [任務分支](https://github.com/amadiz1988-boop/terminal-arpg/tree/chore/G8L-166-hp60-native-web-release) 先 fetch、merge 最新 main 並 push；重用原工作樹，沒有新分支、worktree、rebase 或 force push。
- Native 目標：208b9d6a707b12015e4f155e7a628b782a25b94b，Release x64；本輪未重建／重驗 import，不把前輪 build PASS 計入本輪。
- 原交易：PC10_NATIVE_E783_WEB742_RECOVERY_20261012，APPLIED rev12／fence40；lease 90a7785d-c967-40e0-963e-249b3ec2a6b9，owner HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1。
- successor 計畫：PC10_G8L162_HP60_NATIVE_FORWARD_20261012，NATIVE_SUCCESSOR fence41，Native-only。
- Web 固定目標：6b18929200250339f9e32c60787006377b5fc0cb；Native finalize 後才準備 package，排除 G8L-158 新素材並納入轉蛋與三張藥水 PNG。
- 僅 G8L-166 留言，不改卡片狀態；Server Control Center 僅 Health。KRM_TIMING_SUMMARY=1 已設定。

## A 至 F 結果

| 段落 | 本輪證據及結果 |
| --- | --- |
| START | control-log d85c4efdb12ee897bd664c1e1b4ee89442390e4a，只在最上方插入；全文貼 G8L-166，comment 63e5297b-7776-4b09-9f9a-509961e55f75。 |
| A collector | PASS，exit0、errors=[]、READ_ONLY_LIVE、payload_unchanged=true、production_mutated=false。 |
| A dependencies | KRM_PRECHECK_COMPONENT PASS；使用 main 的 assertKrmToolingDependencies。production-capabilities.json 已存在，沒有此項缺檔阻擋。 |
| A authority prerequisite | BLOCK；已發布 authority 的 ref／SHA／fingerprint／exact release admission 與 main HP60 scope 不符。 |
| A 正式發布 | materialize、正式 v2-precheck、admit、seal、apply 均 NOT_RUN；沒有生成 successor 或轉移 fence。 |
| B HP60 | NOT_RUN：60% 設定、補給回程後 HP63～79% 不喝／低於60%才喝沒有本輪正式玩家證據。 |
| B 補給／Browser | CR1／CR2 買入→回程→續掛及桌機／手機 Browser 均 NOT_RUN；沒有觀測到 SSO 登入失敗。 |
| C finalize | NOT_RUN；原交易仍 APPLIED rev12／fence40，沒有新 final-receipt；lease ACTIVE、pending 存在、drift OPEN。 |
| D Web | WAIT_C／NOT_RUN；package 與 G8L-158 排除未驗，a～g 全部 NOT_RUN，未部署或 finalize。 |
| E timing | 兩次正式部署 NOT_STARTED，總時間／最慢五步 NOT_MEASURED，不能比較舊 39 分鐘。 |
| F 報告 | 更新此報告並 push；DONE 只插 CONTROL_LOG 最上方且全文貼 G8L-166。DONE 指本輪停止回報完成，正式部署未完成。 |

## 准入前置阻擋的確切證據

2026-10-13 01:16:48 +08:00，讀取實際 GitHub advertised refs、authority bytes、main scope selector 及完整 executor fingerprint：

| 契約欄位 | 已發布 authority | 本輪要求 |
| --- | --- | --- |
| authority ref／commit | codex/canonical-deployment-authority-v2 @ ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc | 必須登記本輪 exact release |
| tooling_ref | refs/heads/codex/canonical-deployment-tooling-v2 | refs/heads/main |
| tooling_sha | 56ba8214de58dd246f2a3d32bb91408fd9ae148e | 1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b |
| executor_fingerprint | 0480CFF327DE3409488E7BD1DC86F505F935EFFB292C562336C469C51246BC23 | E1AAAB78EB8624AC7153E93F5B636CA9BA0A77EF381B5B739B9998FE29BDB9CF，77 個 inputs |
| HP60 admission | 不存在 | 固定 successor 的實際 manifest digest／product version／owner |

來源為 [已發布 authority](https://github.com/amadiz1988-boop/terminal-arpg/blob/ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc/docs/project-control/canonical-deployment-tooling-v2-authority.json)、[HP60 scope selector](https://github.com/amadiz1988-boop/terminal-arpg/blob/1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b/ops/ro-stack/krm-hp60-successor.mjs#L27) 及 [validateToolingAuthority](https://github.com/amadiz1988-boop/terminal-arpg/blob/1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b/ops/ro-stack/krm-v2-authority.mjs#L741)。authority bytes SHA256=0C5E36980AA08C0A854B755DBE3A1B7B84014A8C41529B2EDE7B570A6905E669。
CANONICAL_AUTHORITY_REQUIRED 是此 ref 差異對應的 source gate；本輪沒有 sealed candidate，未執行正式 v2-precheck，不把 source predicate 當成正式命令錯誤。

main 的 [prepare-named-admission](https://github.com/amadiz1988-boop/terminal-arpg/blob/1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b/ops/ro-stack/deployment-wrappers/web742-skill516/prepare-named-admission.mjs#L12) 固定舊 worktree／package，要求原 tooling_sha／fingerprint 及25筆 admission，只加舊 release entry，不更新 main pin；publication argv 使用 force-with-lease。
[publish-named-authority-once](https://github.com/amadiz1988-boop/terminal-arpg/blob/1f589211f8aa7c7d5ca7d9c0abaf198f22eea24b/ops/ro-stack/deployment-wrappers/web742-skill516/publish-named-authority-once.mjs#L20) 又固定 ac6c9d0 authority child 與71個 fingerprint inputs。本輪沒有執行這些 wrapper、替換 pins、修改 authority ref 或取消檢查。

## 正式現況、量測與證據位置

collector 於 2026-10-13 01:06:38 +08:00 實際 PASS：login／char／map／Dashboard／DB 各1，OpenKore=0，map PID3604。
正式 effective tuple 仍 Native=e783ec59ec552f70e7fe1f99b7734810302aec56、Web=74290a56ce7015c9b951f713f326bd6625ef9e22、assets=9db78ab0fe3dc974835494c14167578526c538a1；HP60 修正與指定 Web 尚未上線。未操作玩家或驗證可見畫面。
map binary SHA256=4F6F03E8D7AF83AC30ACEB3918D00586BD6F9CF53A039989184ABA95E5209A40。01:16:48 的 KRM deploymentMonitor（runDirectories=[]）核 state／lease／pending／journal SHA256 與 collector anchors 一致，沒有新 lock／terminal intent。
原 [回滾計畫](https://github.com/amadiz1988-boop/terminal-arpg/blob/control-log/docs/control/G8L-162_NATIVE_FORWARD_PLAN.md) 仍保留；未生成新 seal，不宣稱新 candidate 的 rollback coverage 已通過。沒有 apply、重啟、回滾、手改正式紀錄或修改主資料夾／config.toml。

| 玩家體驗項目 | 本輪數值 |
| --- | --- |
| 首頁載入、主要 API p50／p95、操作反應 | NOT_MEASURED |
| long task >50ms、掉幀 | NOT_MEASURED |
| 桌機／手機截圖 | NONE，Browser NOT_RUN |
| 人工 SSO 登入阻擋 | 未觀測；沒有進入 Browser 階段 |

collector 的8個已記錄呼叫耗時合計17.3668428秒，僅 MEASURED_CALLS_ONLY，不能當作完整 CLI 或部署總時間。主要呼叫為 file hashing 7.784493秒、6.840230秒、runtime observation 2.6682584秒。
dependencies component 耗時0.2358ms；其 KRM timing summary process lifetime107.4362ms，只有該 component span；不計入正式部署耗時。

本機工作樹：C:/Users/Administrator/.codex/worktrees/fix-G8L-162-krm-native-successor-binding。
證據保留 .local/g8l166-main1f-release/：collector.json（UTF-16LE）、authority-prerequisite.json、cheap-precheck.json、timings/KRM_TIMING_SUMMARY-*.json 及 stderr／stdout logs。沒有截圖路徑。
前輪兩個測試目錄原 bytes 已移至 .local/g8l166-pr23-test-artifacts/ 保留，沒有刪除或加入 Git。

## Finding 處置與中控接續

| Finding | 處置 | 理由及最小接續 |
| --- | --- | --- |
| #23 修復 Native adapter／CI824 lease gate | NO_FIX | 本輪 actual collector PASS；沒有重開此已修來源問題，也沒有放寬安全 gate。 |
| main HP60 authority 與 admission 未發布 | RETURN_TO_USER | 按前置阻擋停止，回報中控技術處理；先完成 reviewed KRM publisher 的 main exact pin 支援，再產生實際 bounded seal／cutover digest 並發布固定 release admission。 |
| 舊 publisher 固定舊交易且採 force-with-lease | RETURN_TO_USER | 在 reviewed 既有 KRM 機制補主線 pin／77-input fingerprint／固定 successor，保留 parent CAS、所有舊 admissions 與 fast-forward 普通 push；本輪不自造捷徑。 |

接續須保留 hash、exact-digest、owner、lease、fence 與 rollback 檢查，不能先放行 main 或用 placeholder digest。authority 實際採用後，才從 clean exact main 經 KRM precheck→admit→seal→apply 續原 lease40→41；B 全 PASS 才 C，C 完成才 D。這是中控技術工作，無新增玩法決策或使用者確認需求。
本輪只改此報告與 control-log；前輪 npm133／KRM176／structure-budget PASS 為歷史來源測試，沒有重跑或冒充本輪。文件以 git diff --check、structure-budget 檢查。
本任務工作分支1條，另沿用control-log；全案 active ownership 清單沒有本輪權威盤點，進行中分支總數 UNKNOWN。133個worktrees及406個local refs僅為Git數量，不能視為進行中任務數。
未推送：本機 collector／timing／測試 fixture 證據；原始 runtime evidence 不提交公開Git。所有 tracked 報告與log均需push。

LAST_GOOD = 原正式 APPLIED e783／Web742；#23 來源測試完成。
CURRENT = main1f actual collector PASS；published authority prerequisite BLOCK。
FIRST_BROKEN_TRANSITION = PUBLISHED_CANONICAL_AUTHORITY_FOR_MAIN_HP60_SUCCESSOR。
ROOT_CAUSE = authority 仍採56ba pin，沒有本輪HP60 admission；現有一次性publisher固定舊契約。
MINIMAL_FIX = 本輪停止並回報 reviewed KRM publication／admission 缺口；沒有工具修改。
LIVE_ACCEPTANCE = NOT_RUN；PRODUCTION_TOUCHED = READ_ONLY，NO_MUTATION。
READY / DONE = DEPLOYMENT_BLOCKED；本輪阻擋報告完成，A～E正式目標未完成。
DEBUG_TOOL_GATE = USED；DEBUG_TOOL_IDS = g8l104-deployment-accelerator。
DEBUG_TOOL_COMMAND = node ops/ro-stack/krm-release-executor.mjs --action accelerator-collect --production-root C:/Users/Administrator/ghost-island-production/ro-stack。
DEBUG_TOOL_RESULT = COLLECTOR_PASS，AUTHORITY_PREREQUISITE_BLOCK；DEBUG_TOOL_EVIDENCE = 上列原始JSON及GitHub exact來源。
DEBUG_TOOL_CHECK = JSON／anchor readback完成；完整debug report checker本輪NOT_RUN，沒有source fix。
