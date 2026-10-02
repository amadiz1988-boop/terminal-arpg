# CI-824-TW 世界樹功能 NPC 共用模板 V1

日期：2026-10-03。來源檢查點：Web 分支 `codex/ci824-world-tree-npc-template`（基線 `b54bdedf` 卡片合成 Web），
Native 分支 `codex/ci824-world-tree-npc-template-native` commit `10572b3`（基線 `604d56f` card economy）。
本文件只是交付摘要，Git 與測試輸出才是證據，本文件不代表 Baton ACK 或部署。

## 交付內容

- 設定：`ops/ro-stack/world-tree-services/services/`，既有四項服務以 LEGACY_MANUAL 登記。`examples/` 收兩位 TEST_ONLY 同類 NPC 與一個費用待定的拆卡設定。
- 產生器：`scripts/world-tree-service-gen.mjs`。預設 dry-run，另有 `--execute` 與 `--check`；遇到衝突或手改時拒寫，骨架只建立一次，並拒收 Production root。
- Web 共用：`ops/ro-stack/dashboard/world-tree/`，包含 core（快照、意圖、收據、回讀、不重送控制器）、ui（費用預覽、確認、處理中、可跳過揭曉、錯誤）、loader、server（Dashboard 掛鉤）與 `item_exchange` 參考 handler。
- 一次性接線：`dashboard.mjs` 的五處註冊點，`service-entry-contract.mjs` 與 `service-entry.mjs` 的種類及標題，以及 `index.html` 的三個受管理區塊。
- Native：Hub 端點表回退到產生的 `persistent_agent_service_hub_registry.generated.hpp`，並產生 NPC 腳本與 build.py 打包。
- Skill：`.agents/skills/world-tree-service-npc/`；AGENTS.md 加入短規則。

正式設定沒有模板服務，所有產生表都是空的，原有行為因此不變。

## 驗證

| 層 | 結果 |
| --- | --- |
| 產生器 | `test-world-tree-service-gen.mjs` 13/13（含 Native 檢查） |
| Web 核心 | `test-world-tree-service-core.mjs` 16/16 |
| 既有 Web 回歸 | service-entry-web 45、context 4、admission 19、merchant identity 14、merchant/refine/kafra/refine-risk PASS；card synthesis 15/15（LF 正規化探針） |
| Native | service entry 67/67、Hub C++ contract PASS、Hub package PASS、generated registry 22/22、Kafra 46+19、card synthesis policy 38/38；Merchant 22+142+71（暫存副本補 include） |
| Browser | 隔離 fixture，1440×900 與 390×844 共 20 步 PASS |
| 未執行 | map-server 完整建置、MariaDB、真實玩家、Production、正式 index 與 app.js 的 Browser 驗收 |

## 既有缺口（未修，屬他方工作線）

- `tools/pa-command-contract/test-merchant-native.cpp` 未 include `persistent_agent_card_synthesis.hpp`，基線 `604d56f` 同樣編譯失敗。Owner：card economy。
- `card-synthesis-pools.json` 在 autocrlf checkout 下變成 CRLF，雜湊測試失敗；正規化後雜湊相符。Owner：card synthesis Web。

## 整合前人工步驟

新 handler 依 Native 骨架的 5 步實作與指令契約；npcId 加入 `PersistentAgentServiceNpcAllowlist`；載入 NPC 腳本；建置、部署與 live 驗收依既有治理流程。

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = N/A（沒有 PA 能力或 authority 變更；服務交易仍經同一 PA command 路徑）
PRODUCTION_TOUCHED = NO
LINEAR_SYNC = DEFERRED
