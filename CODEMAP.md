# CODEMAP（Web：terminal-arpg）

Last verified: 6678ce857216781f798ae715fada05ddfdcb2f9e（origin/main，G8L-165 建立時）

用途：取代程式碼語意索引工具，讓人與 AI 先查本檔再開檔。只收 `rg`／`git grep` 在本倉庫核對過的路徑、函式與路由；行號會漂移，以函式名為準，查不到的標「未確認」。結構變更（新增、搬移、改名檔案、函式或 API 路由）的 PR 必須同 PR 更新本檔（見 AGENTS.md）。配套 Native 倉庫（ghost-island-rathena）有自己的 CODEMAP.md。

## 0. 全域骨架

- 玩家入口與全部 API：`ops/ro-stack/dashboard.mjs`（單檔，約 13.3k 行，預設埠 `RO_DASHBOARD_PORT` 8788）。HTTP 主處理流程在檔案後段：先 OAuth 路由（`discordRouteHandler`、`googleRouteHandler`），再 `/api/admin/` 驗證，再靜態檔（`serveFile`），再 `mutationOriginAllowed`，再依 `url.pathname` 逐條比對。
- 前端：`ops/ro-stack/dashboard/`（`index.html`、`app.js` 約 11.8k 行、`styles.css`、各功能 `*.mjs`／`*.css`）。
- Web→Native 唯一通道：寫入 MariaDB 表 `persistent_agent_command`，由 Native `process_commands()` 輪詢執行。Web 端函式 `queueOwnershipCommand`（dashboard.mjs）驗證 `ownershipActions`（Set，同檔）內的 action 後入列；Native 回覆寫回狀態表，Web 以 `readServerAgentReadModel`、`readAgentStateRow`、`readPersistentAgentLiveStatusView` 讀取。
- 唯讀 Web 表（Web 自有）：`web_accounts`、`web_sessions`、`web_preferences`、`web_automation`、`web_admin_sessions` 等（見 `ops/ro-stack/sql/` 與 dashboard.mjs 內 `INSERT INTO`）。
- Schema migration：`ops/ro-stack/sql/001`～`014-*.sql`、`project-schema-sources.json`。
- 測試總覽：
  - `tests/**/*.test.ts`（vitest，`npm test`，設定 `vitest.config.ts`；`pretest` 先跑 `scripts/check-structure-budget.mjs`）。
  - `scripts/test-*.mjs`（功能層 node 測試，數量多，依功能列於下）。
  - `ops/ro-stack/tests/test-*.mjs|ps1`（部署工具與治理測試）。
  - `ops/ro-stack/persistent-agent/test-*.mjs`（路由與重定位模型測試）。
  - CI：`.github/workflows/ci.yml`（含 `ops/ro-stack/tests/test-krm*.mjs`）。

## 1. 掛機循環（AFK／自動打怪）

- 前端：`ops/ro-stack/dashboard/hunt-settings.js`、`hunt-settings-model.mjs`（`defaultHuntView`、`viewFromConfig`、`applyViewToConfig`、`changedSettingCount`）、`hunt-settings.css`；`app.js` 內 `playerAutomationStatus`、`playerAutomationBlockedReason`、`loadFarmMapAvailability`、`syncAuthoritativeFarmTarget`。
- 設定模型：`dashboard/config-schema.mjs`（`validateHuntSafety`、`resolveHuntSafety`、`CONFIG_ROW_SCHEMAS`）、`config-capabilities.mjs`（`configWriteAdmission`、`m1ConfigExecutionCapabilities`）、`config-storage.mjs`、`config-setting-tabs.mjs`、`config-editor.js`。
- 執行檔位：`dashboard/farm-execution-profile.mjs`（`resolveFarmExecutionProfile`）、`farm-operation-lifecycle.mjs`（`createFarmOperationLifecycle`）、`attack-skill-profile.mjs`、`self-recovery-skill-profile.mjs`、`hp-potion-profile.mjs`。
- dashboard.mjs 函式：`queueCanaryAutomation`（啟停）、`saveGrindTarget`／`readGrindTarget`（練功地圖）、`readCharacterControllerStatus`、`readPlayerConfig`／`savePlayerConfig`、`queueSkillAutomation`、`farmMapEligibility`、`farmSelectionActivation`、`queueArrivedFarmActivation`。
- API：`POST /api/automation`（action 只接受 start／stop）、`POST /api/grind-target`、`GET|PUT /api/config`、`GET /api/farm-map-availability`、`POST /api/skill-automation`、`GET /api/state`、`GET /api/events`（SSE）、`GET /api/combat-snapshot`、`GET /api/combat-stream`、`POST /api/world-map-teleport`、`POST /api/saved-town`。
- 農圖與路徑（`ops/ro-stack/persistent-agent/`）：`standard-farm-map-availability.mjs`、`standard-farm-map-release-registry.json`、`canonical-standard-farm-route.mjs`、`canonical-route-*.mjs`、`map-route.mjs`、`relocation-*.mjs`、`world-map-teleport-*.mjs`；`ops/ro-stack/grind-hub-routing.mjs`（`nearestSupplyHubForMap`）；`admin-agent-control.mjs`（`decideActivation`、`decideFarmStart`）。
- Native 對應：`start_farm`／`stop_farm` 由 Native `process_start_farm`、`process_stop_farm` 處理（見 Native CODEMAP §1）。
- 測試：`scripts/test-auto-farm-*.mjs`、`test-farm-*.mjs`、`test-hunt-*.mjs`、`test-g108-direct-autofarm.mjs`、`test-player-farm-*.mjs`、`test-standard-farm-map-ui-projection.mjs`、`test-start-farm-hybrid-skill-default.mjs`；`ops/ro-stack/persistent-agent/test-standard-farm-map-availability.mjs`、`test-relocation-*.mjs`、`test-canonical-route-*.mjs`。

## 2. 補給（藥水／補給循環）

- 前端：`app.js` `setSupplyCycle`；`hunt-settings.js`；`dashboard/config-setting-tabs.mjs`。原型頁 `dashboard/poc/supply-settings-v2/`（僅 POC）。
- dashboard.mjs 函式：`normalizeSupplyCycle`、`readSupplyCycle`、`saveSupplyCycle`、`supplyHubForMap`、`readFarmMapSupplyPreflight`、`grindTargetRedPotionShortage`。
- API：`POST /api/supply-cycle`（寫入與 `/api/config` 同一份角色政策；Native 指令閘 `nativeSupplyPolicyCommandEnabled`）、`GET|PUT /api/config`、`POST /api/grind-target`。
- 模組：`ops/ro-stack/persistent-agent/native-supply-policy.mjs`、`farm-map-supply-preflight.mjs`、`supply-town-services.mjs`；`ops/ro-stack/cr-supply-config-test.mjs`。
- Native 對應：`process_configure_supply_policy`、`handle_supply`、`handle_m1_farm_supply`（Native CODEMAP §2）。
- 測試：`scripts/test-supply-cycle-ui.mjs`、`test-native-supply-policy.mjs`、`test-native-supply-config-execution.mjs`、`test-farm-map-supply-preflight.mjs`、`test-farm-map-supply-synthetic.mjs`、`test-g112-supply-hub.mjs`、`test-prt-fild08-supply-route.mjs`、`test-cr-supply-config-test.mjs`；`ops/ro-stack/tests/test-native-supply-command-contract.mjs`、`test-native-start-farm-supply-contract.mjs`、`test-m1-supply-launcher-projection.ps1`；`scripts/check-m1-release-start-farm-contract.mjs`。

## 3. 倉庫（Kafra 倉庫存取）

- 以世界樹服務 `kafra` 實作（設定 `ops/ro-stack/world-tree-services/services/kafra.json`，wiring `LEGACY_MANUAL`，NPC `#G8L_HubStorage`）。
- 契約與 UI：`ops/ro-stack/dashboard/kafra-contract.mjs`（`isKafraAction`、`kafraSnapshot`、`normalizeKafraPayload`、`kafraCommandPayload`、`validateKafraSelection`、`parseKafraReceipt`、`receiptMatchesIntent`、`kafraReadbackReady`）、`kafra-surface.mjs`、`kafra-ui.mjs`／`kafra-ui.css`、`kafra-film.mjs`、`kafra-themes.mjs`。讀模型：`persistent-agent/kafra-content.mjs`。
- dashboard.mjs：`readKafraSnapshot`；`queueOwnershipCommand` 內 `isKafraAction(action)` 分支與 `validateKafraSelection`。action 為 `service_storage_deposit`、`service_storage_withdraw`。
- API：`GET /api/kafra`（快照）；存取動作走一般指令入口（action 欄位），確切 POST 路由「未確認」。
- Native 對應：`execute_service` 的 `service_storage_*` 分支（Native CODEMAP §3）。
- 測試：`scripts/test-kafra-web.mjs`、`test-kafra-browser.mjs`、`test-kafra-film-browser.mjs`、`test-kafra-resize.mjs`、`kafra-test-data.mjs`；`ops/ro-stack/persistent-agent/test-kafra-content.mjs`。

## 4. 轉蛋（World Tree 轉蛋）

- Web 只有入口投影與私有媒體，沒有轉蛋交易路由（dashboard.mjs 內註解明載；Native 契約未納入）。
- 檔案：`ops/ro-stack/gacha-media.mjs`（`readGachaEntry`、`serveGachaMedia`）、`dashboard/gacha-shell.mjs`、`krm-gacha-private-assets.mjs`、`krm-gacha-predispatch-closure.mjs`、`scripts/build-gacha-private-asset-record.mjs`；原型 `dashboard/poc/gacha-v1/`（僅 POC）。
- API：`GET /api/gacha`、`GET|HEAD /api/gacha/assets/<path>`（需登入）。
- Native 對應：無（Native 倉庫沒有轉蛋功能）。
- 測試：`scripts/test-gacha-web.mjs`；`ops/ro-stack/tests/test-krm-gacha-predispatch.mjs`、`test-krm-gacha-private-assets.mjs`。

## 5. 拍賣場

- Web 沒有拍賣場玩家功能：dashboard.mjs 無拍賣路由。僅有部署工具對 Native 拍賣建置的處理：`ops/ro-stack/krm-auction-build.mjs`（`AUCTION_PROFILE`、`importAuctionBuild`）、`krm-auction-web-schema.mjs`（`auctionWebSchema`），並被 `krm-release-bundle.mjs`、`krm-release-identity.mjs`、`krm-rollover-admission.mjs`、`krm-scoped-native-build.mjs`、`krm-web-column.mjs`、`web-complete-manifest.mjs` 引用。
- 測試：未確認專屬測試（`ops/ro-stack/tests/test-krm-*.mjs` 的涵蓋範圍未逐檔核對）。

## 6. 登入與帳號

- 前端：`app.js`（`setAuthLoading`、`readLoginHealth`、`beginOAuthAccountAction`、`setRandomLoginBackground`）、`dashboard/login-ambient.js`、`character-create-glass.css`、`index.html`。
- 後端：`dashboard.mjs`（`serializedLoginOrRegister`、`resolveRequestAccount`（請求處理內）、`requestBody`）；`ops/ro-stack/web-auth-session.mjs`（`createWebAuthSession`）、`web-auth-throttle.mjs`（`createLoginFailureGate`、`createAdminTokenGate`）、`account-admission.mjs`、`account-external-identity.mjs`；OAuth：`oauth-account-auth.mjs`（`createOAuthAccountAuth`、`createOAuthRouteHandler`、`characterAutonomyEligibility`）、`discord-oauth.mjs`、`discord-account-auth.mjs`、`google-oauth.mjs`、`google-account-auth.mjs`。
- API：`POST /api/account`（登入或註冊）、`DELETE /api/account`、`GET /api/session`（`?view=entry|full`）、`/auth/discord`、`/auth/discord/callback`、`/auth/google`、`/auth/google/callback`、`/api/account/discord`、`/api/account/google`（含 `/link`、`/reauth`）、`GET|POST /api/characters`、`POST /api/characters/release`、`GET|POST /api/preferences`。
- Native 對應：Web 帳號寫入 rAthena `login` 表（dashboard.mjs 內 `INSERT INTO login`）；遊戲端登入由 Native `src/login/` 處理（Native CODEMAP §6）。
- 測試：`scripts/test-login-ui.mjs`、`test-discord-oauth-account-linking.mjs`、`test-google-oauth-account.mjs`、`check-g108-oauth-release-readiness.mjs`；`ops/ro-stack/tests/test-dashboard-service-oauth-env.ps1`。

## 7. 管理頁（Admin）

- 頁面：`ops/ro-stack/dashboard/admin/server-ops.html|js|css`、`server-ops-sort.mjs`、`observatory.html|js|css`；`serveFile` 對 `/admin/*` 做主機檢查，管理主機根路徑 302 到 `/admin/server-ops.html`（主機清單環境變數 `RO_ADMIN_HOSTS`）。
- 身分邊界：Cloudflare Access 在邊緣驗證（AGENTS.md「Admin Access Boundary」）；程式內檢查 `isAdminSurfaceHost`、`adminActorFromRequest`、`adminRecoveryTransportContext`。
- API（皆在 `/api/admin/` 前綴下，無管理身分回 403 `admin_auth_required`）：`GET /api/admin/characters`、`/api/admin/characters/<id>/agent/fixture-navigation`（`persistent-agent/admin-fixture-navigation.mjs`）、`POST|GET /api/admin/support-sessions`、`/api/admin/support-sessions/<uuid>/revoke`、`/api/admin/web-experience/summary|observatory|health|action/<id>`、`/api/admin/test-fixture/command`、`/api/admin/test-fixture/m1-acceptance`；另有 `POST /api/support-session/revoke`。
- 模組：`support-session.mjs`、`developer-admin-action.mjs`、`dashboard/admin-quarantine-recovery.mjs`（`createAdminQuarantineRecoveryTransport`，寫 `persistent_agent_command`）、`test-fixture-command.mjs`、`web-experience/`（`player-web-observatory.mjs`、`experience-health.mjs`、`telemetry-aggregator.mjs`）、`admin-agent-control.mjs`；`server-manager/`（PowerShell 伺服器管理員）。
- Native 對應：`process_test_fixture_atcommand`、`process_run_server_command`、`process_quarantine_idle_recovery`（Native CODEMAP §7）。
- 測試：`scripts/test-server-ops-admin-control.mjs`、`test-character-admin-data-source.mjs`、`test-admin-fixture-navigation-producer.mjs`；`ops/ro-stack/tests/test-admin-quarantine-recovery.mjs`、`test-developer-admin-action.mjs`、`ops/ro-stack/web-experience/test-player-web-observatory.mjs`、`ops/ro-stack/tests/test-ro-server-manager.ps1`。

## 8. 部署工具

規則全文見 `docs/project-control/deployment-scope-stop-rules.md` 與 AGENTS.md；禁止的舊路徑（`deploy-dashboard-checkpoint.ps1`、`deploy-web-journey-atomic.ps1`）僅保留為歷史。
- KRM 發布主線（`ops/ro-stack/`）：`krm-release-executor.mjs`（`executeKrm`，約 1.7k 行 CLI）、`krm-deploy-plan.mjs`（`deployPlan`）、`krm-release-bundle.mjs`、`krm-release-pin.mjs`、`krm-release-precheck.mjs`、`krm-release-identity.mjs`、`krm-release-data.mjs`、`krm-dashboard-entry.mjs`、`krm-final-receipt.mjs`、`krm-abort.mjs`、`krm-timing.mjs`；`krm-*.mjs` 共 80 檔（其餘多為單一任務的收尾或修復腳本，需用時再查）。
- Web 完整清單：`web-complete-manifest.mjs`（契約 `web-complete-v1`，文件 `docs/project-control/web-atomic-full-manifest-delivery-v1.md`）、`deploy-dashboard-manifest.ps1`、`web-runtime-source-policy.mjs`、`production-deployment-state.mjs`。
- Native 候選：`scripts/build-native-candidate.py`、`scripts/prepare-native-candidate.mjs`、`ops/ro-stack/deploy-native-candidate.mjs`（`executeNative`）、`exact-native-replacement.mjs`、`native-promotion-contract.mjs`。
- 執行時守衛：`runtime-guard.ps1`、`runtime-sentinel.ps1`、`ro-stack.ps1`（start／restart）、`dashboard-service.ps1`、`stack.config.psd1`。
- 結構預算：`scripts/check-structure-budget.mjs`、`scripts/test-check-structure-budget.mjs`（`npm run test:structure-budget`）。
- 測試：`ops/ro-stack/tests/test-krm-*.mjs`、`test-web-full-manifest.mjs`、`test-native-*.mjs`、`test-exact-native-replacement.mjs`、`test-single-runtime-guard.ps1`、`test-runtime-sentinel.ps1`、`test-production-promotion-governance.mjs`。
- 環境注意：規則禁止直接複製 Production 檔案或手動重啟，實際部署需授權（AGENTS.md）；本檔不記載 Production 路徑。

## 9. 世界樹（World Tree）

- 設定：`ops/ro-stack/world-tree-services/services/*.json`（`card_synthesis`、`job_change`、`kafra`、`merchant`、`refine`）、`examples/`、`templates/`（`web-handler.mjs.tpl`、`web-handler-ui.mjs.tpl`、`native-handler.hpp.tpl`、`handler-test.mjs.tpl`）。
- 產生器：`scripts/world-tree-service-gen.mjs`（預設 dry-run，`--execute` 寫入，`--check` 檢查過期）；輸出 `dashboard/world-tree/registry.generated.mjs`、Native 端 `persistent_agent_service_hub_registry.generated.hpp` 與 `npc/custom/g8l_hub_services.generated.txt`（`*.generated.*` 不得手改）。技能說明：`.agents/skills/world-tree-service-npc/SKILL.md`。
- Web 執行：`dashboard/world-tree/server.mjs`（`createWorldTreeServer`：`serviceForRoute`、`snapshotFor`、`payloadFor`、`parseReceipt`、`ownsAction`）、`core.mjs`（`serviceSnapshot`、`validateServiceIntent`、`parseServiceReceipt`、`readbackReady`）、`loader.mjs`、`ui.mjs`、`handlers/item_exchange.mjs`、`world-tree-portal.css`。dashboard.mjs 於 `createWorldTreeServer({...})` 建立 `worldTree` 並在 `queueOwnershipCommand`／`/api/*` 查詢處使用。
- 世界樹相關 API：`GET /api/<kind 小寫>`（由登錄服務決定，現有 `/api/kafra`、`/api/refine`、`/api/card_synthesis`、`/api/job_change`、`/api/job_change/readback`、`/api/merchant`）、`GET /api/gacha`（見 §4）。
- 服務入口：`dashboard/service-entry*.mjs`（action `service_enter`）、`service-entry-admission.mjs`。
- Native 對應：`persistent_agent_service_hub.hpp`、`process_service_enter`、`execute_service`（Native CODEMAP §9）。
- 測試：`scripts/test-world-tree-service-gen.mjs`、`test-world-tree-service-core.mjs`、`test-world-tree-entry.mjs`、`test-world-tree-browser.mjs`、`test-world-tree-g108-browser.mjs`、`test-world-tree-real-app-browser.mjs`。

## 10. 其他常查入口（非上述九項）

- 精煉：`dashboard/refine-*.mjs`、`GET /api/refine`、`readRefineSnapshot`。
- 卡片合成：`dashboard/card-synthesis-*.mjs`、`GET /api/card_synthesis`、`readCardSynthesisSnapshot`。
- 轉職：`dashboard/job-change-*.mjs`、`POST /api/job-change`、`queueJobChangeAction`。
- 商人：`dashboard/merchant-*.mjs`、`GET /api/merchant`、`readMerchantSnapshot`。
- 任務與新手：`ops/ro-stack/quest-runtime/`、`persistent-agent/quest-content/`、`/api/quest-runtime/*`、`/api/onboarding/*`。
