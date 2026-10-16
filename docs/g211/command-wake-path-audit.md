# G8L-211 Web 指令入列 wake 盤點

基準：`237fc7327`。IMPL2 範圍為指定分支的 Web source。

全 repository 以 rg 搜尋 persistent_agent_command、INSERT／REPLACE，再追查 notifier、所有 transport／store 建構與 queueOwnershipCommand／queueCommand／enqueueCommand 呼叫。搜尋涵蓋 JS、MJS、CJS、TS、TSX、PowerShell、SQL；未搜尋 node_modules 或 Git ignored 產物。找到 5 個直接 INSERT 點、48 個共用入列委派點、2 個 fixture submit 點及 6 個建構接線點，逐列如下。測試內 SQL double、schema／migration、讀取／狀態 UPDATE 及 Native 歷史 patch 不屬 Web enqueue。

D1 成功入列即沿用既有 notifier；所有 C 列使用此入口，故保留單一通知位置。D2／D3 保留 IMPL1 的 INSERT IGNORE 語意。D4 只在 ROW_COUNT=1 後通知；D5 只在新 cleanup 指令的交易 commit 後通知一次，guild 批次亦為一次，重播或 rollback 為零次。玩家文字郵件現行關閉設定保留。

T1 驗證共用實作，並未逐一執行每個 endpoint 或遊戲 action。W／F 列用來揭露相同 INSERT 的不同建構與路由接線。

| path | file:line | wake before | wake after | test |
| --- | --- | --- | --- | --- |
| D1 共用玩家／Admin／Quest INSERT | `ops/ro-stack/dashboard.mjs:3844`；執行 `ops/ro-stack/dashboard.mjs:4213` | YES，共用 notifier | YES，await INSERT 後 `ops/ro-stack/dashboard.mjs:4215` | T1 |
| D2 一般 fixture INSERT | `ops/ro-stack/test-fixture-command.mjs:199` | YES，IMPL1 已修 | YES，wake()；見 W1／W3 | T2 |
| D3 M1 fixture INSERT | `ops/ro-stack/test-fixture-command.mjs:328` | YES，IMPL1 已修 | YES，wake()；見 W1 | T3 |
| D4 Admin 隔離恢復 INSERT | `ops/ro-stack/dashboard/admin-quarantine-recovery.mjs:135` | NO | YES，ROW_COUNT=1 後 `ops/ro-stack/dashboard/admin-quarantine-recovery.mjs:152` | T4 |
| D5 auction_mail_prune INSERT | `ops/ro-stack/auction-web-store.mjs:108` | NO | YES，交易 commit 後批次一次 `ops/ro-stack/auction-web-store.mjs:114` | T5 |
| W1 Dashboard fixture／M1 建構 | `ops/ro-stack/dashboard.mjs:9778` | YES | YES，notifyPersistentAgentCommand | T2、T3 |
| W2 Admin rescue 路由建構 | `ops/ro-stack/dashboard.mjs:9932` | NO，未傳入 notifier | YES，傳入 notifyPersistentAgentCommand | T4、T6 |
| W3 lifecycle 建構及 fixture 注入 | `ops/ro-stack/dashboard/admin-rescue.mjs:292`；`ops/ro-stack/dashboard/test-character-lifecycle.mjs:8` | NO，fixture 使用預設空函式 | YES，wake 傳至 D2 | T6 |
| W4 recovery transport 建構 | `ops/ro-stack/dashboard/admin-rescue.mjs:297` | NO | YES，wake 傳至 D4 | T4 |
| W5 auction service 建構 | `ops/ro-stack/dashboard.mjs:3736` | NO | YES，傳入 notifyPersistentAgentCommand | T5 |
| W6 auction store 建構 | `ops/ro-stack/auction-service.mjs:22` | NO | YES，wake 傳至 D5；playerTextMail=false 保留 | T5 |
| C1 Quest bridge enqueueCommand | `ops/ro-stack/dashboard.mjs:1356` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C2 queueCanaryAutomation | `ops/ro-stack/dashboard.mjs:2752` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C3 tryResumePaidFarmSwitch | `ops/ro-stack/dashboard.mjs:2992` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C4 queueArrivedFarmActivation | `ops/ro-stack/dashboard.mjs:3054` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C5 queueManualRainbowIntentPrepared | `ops/ro-stack/dashboard.mjs:3290` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C6 queuePlayerWorldMapTeleport | `ops/ro-stack/dashboard.mjs:3415` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C7 queuePlayerWorldMapTeleport | `ops/ro-stack/dashboard.mjs:3452` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C8 queuePlayerWorldMapTeleport | `ops/ro-stack/dashboard.mjs:3457` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C9 queueServerAgentRelocationPrepared | `ops/ro-stack/dashboard.mjs:3616` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C10 queueServerAgentRelocationPrepared | `ops/ro-stack/dashboard.mjs:3636` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C11 queueServerAgentRelocationPrepared | `ops/ro-stack/dashboard.mjs:3673` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C12 queueServerAgentRelocationPrepared | `ops/ro-stack/dashboard.mjs:3694` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C13 queueServiceEntryCommand | `ops/ro-stack/dashboard.mjs:3789` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C14 sendQuestCommitCommand | `ops/ro-stack/dashboard.mjs:4253` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C15 stopCharacterActivityForRelease | `ops/ro-stack/dashboard.mjs:5241` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C16 bootstrapServerAgentOwnership | `ops/ro-stack/dashboard.mjs:5411` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C17 queueItemAction | `ops/ro-stack/dashboard.mjs:7196` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C18 queueItemAction | `ops/ro-stack/dashboard.mjs:7283` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C19 queueItemAction | `ops/ro-stack/dashboard.mjs:7301` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C20 submitPublicChat | `ops/ro-stack/dashboard.mjs:7434` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C21 queueServerAgentJobChange | `ops/ro-stack/dashboard.mjs:7573` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C22 queueServerAgentJobChange | `ops/ro-stack/dashboard.mjs:7594` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C23 queueServerAgentJobChange | `ops/ro-stack/dashboard.mjs:7608` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C24 queueServerAgentJobChange | `ops/ro-stack/dashboard.mjs:7624` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C25 queueServerAgentJobChange | `ops/ro-stack/dashboard.mjs:7637` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C26 queueOnboardingResume | `ops/ro-stack/dashboard.mjs:7701` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C27 queueEdenEnrollment | `ops/ro-stack/dashboard.mjs:7745` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C28 queueEdenTask | `ops/ro-stack/dashboard.mjs:7877` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C29 queueEdenTask | `ops/ro-stack/dashboard.mjs:7908` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C30 configureSavedNativeSupplyPolicy | `ops/ro-stack/dashboard.mjs:8632` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C31 queueServerAgentSkillPoint | `ops/ro-stack/dashboard.mjs:8761` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C32 queueServerAgentNpcDialog | `ops/ro-stack/dashboard.mjs:8797` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C33 queueServerAgentNpcDialog | `ops/ro-stack/dashboard.mjs:8807` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C34 queueServerAgentNpcDialog | `ops/ro-stack/dashboard.mjs:8817` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C35 queueServerAgentNpcDialog | `ops/ro-stack/dashboard.mjs:8836` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C36 queueCharacterReset | `ops/ro-stack/dashboard.mjs:8926` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C37 queueCharacterReset | `ops/ro-stack/dashboard.mjs:8936` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C38 runAdminFixtureNavigation | `ops/ro-stack/dashboard.mjs:9573` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C39 handleDashboardRequest | `ops/ro-stack/dashboard.mjs:10796` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C40 handleDashboardRequest | `ops/ro-stack/dashboard.mjs:11831` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C41 submit | `ops/ro-stack/dashboard/admin-rescue.mjs:204` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C42 submit | `ops/ro-stack/dashboard/admin-rescue.mjs:214` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C43 submit | `ops/ro-stack/dashboard/admin-rescue.mjs:217` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C44 submitEmotion | `ops/ro-stack/dashboard/emotion-contract.mjs:150` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C45 submitGachaRoute | `ops/ro-stack/gacha-transaction.mjs:130` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C46 queueServerAgentStatPoint | `ops/ro-stack/persistent-agent/stat-command-queue.mjs:40` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C47 ServerAgentQuestBridge.dispatch | `ops/ro-stack/quest-runtime/server-agent-bridge.mjs:59` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| C48 upload | `ops/ro-stack/voice-message-service.mjs:83` | YES，委派 D1 | YES，D1 寫入成功後共用 notifier | T1（共用入列層） |
| F1 Dashboard fixture／M1 submit | `ops/ro-stack/dashboard.mjs:9785` | YES，D2／D3 | YES，D2／D3 | T2、T3 |
| F2 lifecycle unload／reload submit | `ops/ro-stack/dashboard/test-character-lifecycle.mjs:44` | NO，W3 缺少注入 | YES，W2 → W3 → D2 | T6 |

| test | 命令／驗證邊界 |
| --- | --- |
| T1 | `node --test scripts/test-pa-command-wakeup.mjs`：實際共用來源函式 INSERT 成功一次、失敗零次及 loopback UDP；Native sender 外部測試 SKIP |
| T2 | `node scripts/test-test-fixture-command.mjs`：insert → wake → read、拒絕／SQL 失敗零次與 Dashboard 注入 |
| T3 | `node scripts/test-m1-acceptance-fixture-transport.mjs`：同等 M1 路徑 |
| T4 | `node --test ops/ro-stack/tests/test-admin-quarantine-recovery.mjs`：insert → wake → QUEUED audit、拒絕／零列／重播／SQL 失敗零次、實際 recovery 路由接線 |
| T5 | `node --test scripts/test-auction-command-wake.mjs`：commit → wake → read、guild 批次一次、拒絕／INSERT 失敗／rollback／重播零次、Dashboard／service 接線 |
| T6 | `node scripts/test-g232-test-characters.mjs`：由實際 Admin rescue route 進入 unload／reload，成功一次、非測試角色拒絕與重播零次 |

本表為 Source／Unit／Component 證據。Native 指令 pickup、端到端延遲、Live Player、Browser、Production 驗收均未執行；首頁載入、API p50／p95、操作反應、long task／掉幀為 NOT_MEASURED。
