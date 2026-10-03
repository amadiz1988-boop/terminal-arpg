# CI-824-TW 世界樹功能 NPC 共用模板 V1

日期：2026-10-03。工作線：G8L-107。
本文件記錄來源交付與隔離驗證，不代表 Baton ACK、正式玩家驗收或部署。
本輪結果取代前版以 LF 正規化或暫存補 include 探針列出的整合 PASS。

## 來源與範圍

- Web base：`b54bdedfd7d79e4d69e7dea26a42f3ebc25c5bc3`。
- Native base：`604d56f4176bdfc8abfd3637d35562996f5e809b`。
- Web 初始 checkpoint：`a6390f4097a327b47de1df65938a8b3c3e110f91`，分支 `codex/ci824-world-tree-npc-template`。
- Native checkpoint：`10572b3f01db90cbffe35b14f024608a684bab9f`，分支 `codex/ci824-world-tree-npc-template-native`。
- 兩個初始 checkpoint 均已 non-force push，fresh fetch、ls-remote 與本機 HEAD 完整 SHA 一致。本輪 Web 修正另建立 checkpoint；最終 SHA 與遠端核對輸出保存在 continuation evidence。
- 正式設定只有四個 LEGACY_MANUAL 服務；模板管理服務為 0，六個正式產生項目 dry-run 均為 NOOP，`--check` 為 CURRENT。
- 本輪不修改 app.js、dashboard.mjs、既有四項服務設定、Native source、G106 header 或卡池檔案。Production HOLD 保持。

## 實際交付

- `ops/ro-stack/world-tree-services/`：正式登記、兩位 TEST_ONLY 同類 NPC、待定價拆卡範例、版本化 handler 模板。
- `scripts/world-tree-service-gen.mjs`：預設 dry-run、顯式 execute、唯讀 check；ID、名稱、外觀、位置、費用、分頁、API、手改與重跑保護。
- `ops/ro-stack/dashboard/world-tree/`：共用快照、意圖、收據與權威回讀核對、原請求恢復、不重送、視窗、可跳過揭曉、服務 loader 與 Dashboard 掛鉤。
- Native：產生 Hub endpoint table 與 NPC 腳本，沿用 PA/service entry 與收據機制。
- `.agents/skills/world-tree-service-npc/`：設定、產生與測試操作流程；AGENTS 保留短規則，本輪未增加治理正文。
- `scripts/test-world-tree-real-app-browser.mjs`：實際 index.html、實際 app.js、產生的 registry、同一隔離 mock authority。會保存 FAIL，不能以 API 或元件 PASS 替代首頁驗收。

本輪最小修正：`RESULT_UNKNOWN` 在普通 REJECTED 之前處理，保存 `PENDING_VERIFICATION` 與原 commandId，結果含糊後不接受普通拒絕解鎖。產生器拒收正式設定目錄中的 TEST_ONLY，即使使用 test profile；API 衝突涵蓋單雙引號。

## 同類第二位 NPC 證據

新增設定：`exchange_test_b.json`。handler 維持 `item_exchange`。
產生器驗證的確切變更集合：

```text
web:ops/ro-stack/dashboard/world-tree/registry.generated.mjs
web:ops/ro-stack/dashboard/index.html
native:src/map/persistent_agent_service_hub_registry.generated.hpp
native:npc/custom/g8l_hub_services.generated.txt
newCoreFiles = []
```

Web 核心測試另證明 A、B 經相同掛鉤 dispatch，分別核對各自設定的測試費用。A+B 實際首頁 Browser 尚未執行成功，不將來源證據投影為 Browser PASS。

## 驗證結果

| 層 | 結果 |
| --- | --- |
| 產生器 | PASS 16/16，含 Native 常數檢查、唯讀 check、第二位 NPC 與正式 TEST_ONLY 拒收 |
| 正式產生狀態 | PASS，模板服務 0、六項 NOOP、CHECK CURRENT |
| Web 共用核心 | PASS 19/19，包含先保存再 POST、同 ID polling、不重送、含糊結果跨重新整理鎖定、收據與回讀 |
| Web 回歸 | PASS：service entry 45、context 4、admission 19、merchant identity 14、Merchant 9、Refine 32、Refine risk 24、Kafra 15 |
| Native endpoint | PASS：generated registry 22、service entry 67、Hub C++ contract 與 production-equivalent header compile |
| Native 其他來源驗證 | PASS：Hub package 9、card synthesis policy 38、Kafra source 46 與 identity 19；Refine source 9 與 option 5 通過後，invariance 檢查遇既有失敗 |
| 共用元件 Browser | ISOLATED PASS：1440×900、390×844，各 10 步，共 20；mock-only 權威 |
| 實際首頁 Browser | FAIL：桌機 A 的入口、單次送出、揭曉跳過、關閉重開通過；重新整理還原失敗，另有 skill-ui-assets.json 404 |
| Native full build / link | PASS：正常 rAthena.sln Release x64 Build，exit 0，map-server.exe 與 PDB 雜湊已保存；未啟動 |
| Skill | PASS：skill-creator quick_validate，以 Python UTF-8 執行 |
| 靜態檢查 | PASS：git diff --check；新增首頁 harness 與 fixture 語法檢查 |
| 未執行 | 實際首頁手機與 A+B 後續流程、Native runtime 交易、MariaDB、TEST_PLAYER、Production Browser |
| 未接通 | 新 item_exchange/card_removal Native handler 為人工實作契約；範例交易為隔離 mock，正式 generated allowlist 為空 |

建置第一次選錯 solution target，失敗記錄保存於 target-invocation-full-build-receipt.json；改用正常 `/t:Build` 後完整建置及連結通過。
成功建置留下 255 個 ignored 中間檔，共 1,610,411,952 bytes。清理工具在啟動前遭政策拒絕，刪除數為 0；精確清單與 owner G8L-107、保留原因、期限 2026-10-10 已保存。成品、符號與 receipts 保留。

## 既有失敗與 review 處置

| Finding | 證據 | 處置與理由 |
| --- | --- | --- |
| 結果含糊後普通拒絕解鎖 | core regression，RESULT_UNKNOWN + refresh + ordinary REJECTED | FIX_MINIMAL，共用核心內修正，19 項通過 |
| TEST_ONLY 可放正式目錄 | test profile 對正式目錄的回歸 | FIX_MINIMAL，拒收，不增加服務 |
| API 路由單雙引號檢查不一致 | 兩種 route literal 衝突回歸 | FIX_MINIMAL，沿用既有檢查 |
| G106 Merchant sandbox 缺 card synthesis header | base 604d56f 與 candidate 的 sandbox source SHA256 一致；當前編譯失敗 | RETURN_TO_USER，G106 owner，未補 include |
| G106 卡池 CRLF 雜湊 | git cat-file --filters 精確 base checkout bytes 與 candidate 相同，均不符 pinned hash | RETURN_TO_USER，G106 owner，未正規化或修改 |
| Refine invariance 檢查 | exact base 與 candidate 的 execute_service 及 harness SHA256 一致 | RETURN_TO_USER，既有 G106 dispatch 與舊 invariance 基準衝突，未改測試 |
| 首頁服務還原時角色尚未 ready | 實際 Browser FAIL；exact base 與 candidate DOM/session synthetic 均為 SERVICE_CHARACTER_UNAVAILABLE、0 POST | RETURN_TO_USER，既有 service entry 初始化缺口，不修改 app.js 或 service-entry 核心 |
| 建置中間檔清理遭政策拒絕 | exec_command 啟動前 blocked by policy | RETURN_TO_USER，不繞過；保留精確清單與期限 |

首頁三次隔離 fixture 均已 finally 清理 temporary tree，嘗試上限已達。基線還原證據屬來源 DOM/session synthetic，沒有宣稱基線 Browser PASS。
原廠素材只由 canonical public 唯讀供應；缺失私有媒體在 fixture 記錄為 NOT_MEASURED，不生成替代圖，不做素材驗收宣稱。

## 後續新增同類 NPC

1. 按 Skill 在隔離來源新增設定；正式費用待定即 PENDING、DISABLED。TEST_ONLY 使用額外目錄。
2. 執行預設 dry-run 並檢查 plan content、註冊與 ID 差異。
3. 明確 `--execute`，檢查 diff，再 `--check`。
4. 跑產生器、共用核心、該 handler 與隔離 Browser；同類新增不修改核心。
5. 交付 exact SHA、設定/模板版本、輸出檔白名單與分層證據。部署、allowlist 准入、載入 NPC、重啟、正式費用上線由部署 owner 處理。

自動化完成設定驗證、骨架一次性產生、註冊差異、手改保護、重跑、來源與隔離測試。
新服務的 Native 身分/資格/物品/金額/容量、扣付與 durable receipt 原子性，以及特殊 UI 內容仍需人工設計與測試。一般 NPC script 不提供跨斷線原子交易保證；前端鎖定不替代 Native 保證。

## 證據

continuation evidence 根目錄：
`C:/Users/Administrator/.codex/visualizations/2026/10/02/01a0fe0f-7eae-7a23-876d-fadd695b6727/ci824-world-tree-npc-template/continuation-20261003`。
包含 generator-final.log、core-final.log、web-regression.json、full-build-receipt.json、Native 測試結果、同類第二位 NPC 清單、基線三份證據、Browser evidence 與清理清單。
debug-registry.json 為本輪隔離登記，正式登記表接入由整合 owner 處理；final report 使用 canonical debug checker 與此隔離登記執行雜湊驗證。

CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS（重用同一 PA/rAthena endpoints，沒有 Web 交易權威或自主角色第二套引擎）
PRODUCTION_TOUCHED = NO
PRODUCTION_DEPLOYED = NO
CANONICAL_REFS_MOVED = NO
READY / DONE = SOURCE_READY_FOR_PC_ACK / NO（限模板來源契約；實際首頁與完整整合驗收仍阻擋）
NEXT_ACTION = Project Control 審查本輪 checkpoint、安排基線 owner 修復及缺少的 Browser 驗收；Production HOLD 保持
