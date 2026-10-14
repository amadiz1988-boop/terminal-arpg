## World Tree Service NPC

新增或修改世界樹（g8l_hub）功能 NPC 前，先讀 `.agents/skills/world-tree-service-npc/SKILL.md`。
服務以 `ops/ro-stack/world-tree-services/` 設定與 `scripts/world-tree-service-gen.mjs` 產生；同類 NPC 只加設定，
不複製核心。每項服務都收 Zeny，費用未定時維持 `PENDING`／`DISABLED`。費用、物品、容量與結果只由 Native 決定，
Web 不自動重送。`*.generated.*` 與 index.html 的 `world-tree:*` 區塊不得手改。產生流程不含 allowlist、reload、重啟或部署。


### 世界樹服務一律可進入（使用者定案，2026-10-15，G8L-227）

- 角色在補給中或掛機戰鬥中按世界樹任一功能（含卡片合成師），一律立即脫戰（清目標、停攻擊）、傳送到 g8l_hub 並開啟該功能畫面。
- 只有決鬥與 PK 狀態可以拒絕。不得新增「戰鬥中無法進入服務」或任何以掛機戰鬥為由的拒絕（Native `process_service_enter`／`tick_service_entry` 與 Web 訊息皆同）。
- 「回世界樹」按鈕同樣不受戰鬥狀態阻擋。錯誤畫面保留返回按鈕與 3 次重試上限。

<!-- source: AGENTS.md @ 5fee3ca8ed1c4dcc17cb56d6fd307db5c4b09468 -->
