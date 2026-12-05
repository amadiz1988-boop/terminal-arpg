# G211 手動測試登記（孤兒測試 C 類 77 支）

來源分類：`E:/codex-task-data/g211-orphan-tests/orphan-results.json`（ENVIRONMENT 28、SAFETY_BLOCKED 38、INVOCATION 11）。
參數皆由腳本原始碼親查（環境變數／CLI flag／預設位址）；分類是上一階段判讀，不是產品結論。
本頁只登記「為何不能自動跑、怎麼安全手動跑」；能自動跑的已進 `scripts/notify-suite.json`（見第 3 段）。

共用代號（指令在 repo 根目錄、Git Bash 執行）：
- `PW=C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright`（本機現有 Playwright；ESM `import()` 型腳本用 `$PW/index.mjs`）
- `export NATIVE="<操作者提供的 Native source checkout>"`（只讀；不得指向正式機／runtime。先記錄 `git -C "$NATIVE" branch --show-current`、`git -C "$NATIVE" rev-parse HEAD origin/main` 與 `git -C "$NATIVE" status --short`；detached HEAD 必須明記，不因目錄名稱假定為 main。）
- 兩個 source-only notify stage 沿用既有腳本環境參數：`export G108_NATIVE_ROOT="$NATIVE" GHOST_ISLAND_NATIVE_ROOT="$NATIVE"`。runner 原樣繼承環境；不做 shell 字串展開、不內建 checkout 路徑。缺值／非法 root 明確 FAIL，不能當成 PASS；未備妥輸入時整體驗收為 HOLD。
- `OUT=<任務資料夾>/<名稱>`（證據輸出一律放任務資料夾，不放 repo、不放正式機路徑）
- 每支都加 `node --max-old-space-size=2048`，外層 `timeout 300`；開跑前可用記憶體 ≥ 4 GiB、低於 3 GiB 立刻停。

## B2 r2 補充：costume-equipment 私有素材驗收（manual／HOLD）

`scripts/test-costume-equipment.mjs:284-299` 的私有 icon route 必須驗證授權後的實際 PNG bytes 與既有 pinned SHA256，不能以 mock、skip、空素材或修改 hash 代替。必要環境為 `GACHA_PRIVATE_ASSET_ROOT=<授權私有素材根>`，內含既有 private asset record 的 `gods/item-icons/20516.png`、`20521.png` 及其路由所需 manifest。素材不得提交公開 Git。

安全手動指令（repo 根目錄，套用上述 heap／RAM／外層 timeout）：`GACHA_PRIVATE_ASSET_ROOT=<授權私有素材根> node --max-old-space-size=2048 scripts/test-costume-equipment.mjs`。缺環境變數、檔案或 pinned hash 不符時，該入口維持非零退出並登記 **HOLD／ENVIRONMENT**，不是 PASS；其他可執行驗收仍須完成。本登記不變更既有 C 類歷史 77 支統計。

## 1. ENVIRONMENT（28）：缺本機依賴、私有素材或記憶體門檻

不能自動跑：CI 機器沒有 `playwright` 裸套件名、私有解包素材（`.gitignore` 排除）或 `.local` reference checkout；腳本自身的資源 guard。補齊環境後可手動跑；不得用假素材或改 hash 頂替。

| 檔 | 為何不能自動跑 | 安全手動指令 | 必要 inputs／警告 |
|---|---|---|---|
| test-auto-farm-monitor-settings-browser.mjs | 裸 `playwright` 不可解析（:13） | `PLAYWRIGHT_MODULE=$PW node scripts/test-auto-farm-monitor-settings-browser.mjs` | 選填 `KRM_BROWSER_CHANNEL`；需本機 Chrome |
| test-combat-attack-mode-readonly.mjs | 同上（:9） | `PLAYWRIGHT_MODULE=$PW node scripts/test-combat-attack-mode-readonly.mjs` | 選填 `--reproduce-blur`、`KRM_BROWSER_CHANNEL` |
| test-g106-presentation-browser.mjs | Playwright（:13）＋私有證據根（:15-18） | `PLAYWRIGHT_MODULE=$PW G106_EVIDENCE_ROOT=$OUT node scripts/test-g106-presentation-browser.mjs` | `$OUT/asset-source-map.json` 必須是授權素材對照；選填 `G106_BROWSER_SCOPE`、`RO_CLIENT_PUBLIC`、`G106_EXISTING_DASHBOARD_ASSETS_ROOT`；拒絕 production 路徑 |
| test-g108-job-audio-browser.mjs | Playwright（:9）；`--output` 必填（:11-12） | `PLAYWRIGHT_MODULE=$PW node scripts/test-g108-job-audio-browser.mjs --output $OUT` | 合成 HTTP authority，不碰 Native/DB |
| test-g108-new-character-browser.mjs | Playwright（:11）；`--output` 必填 | `PLAYWRIGHT_MODULE=$PW node scripts/test-g108-new-character-browser.mjs --output $OUT` | 合成 authority；選填 `WORLD_TREE_BROWSER_CHANNEL` |
| test-g211-fix6-app-mutations.mjs | 腳本 guard 要求可用記憶體 ≥ 6.4 GiB（:47） | `G211_APP_MUTATION_LOG_DIR=$OUT node scripts/test-g211-fix6-app-mutations.mjs` | 變異類：只串行單跑、不可與其他重測試並行；in-memory 不寫 source |
| test-g211-fix6-gacha-mutations.mjs | 同上 6.4 GiB guard（:36） | `G211_GACHA_MUTATION_LOG_DIR=$OUT node scripts/test-g211-fix6-gacha-mutations.mjs` | 同上 |
| test-g211-fix6-tracking-mutations.mjs | 同上 6.4 GiB guard（:23） | `G211_TRACKING_LOG_DIR=$OUT node scripts/test-g211-fix6-tracking-mutations.mjs` | 同上 |
| test-gacha-web.mjs | 私有 `exchange/manifest.json` 不在 Git（:58） | `GACHA_PRIVATE_ASSET_ROOT=<授權私有素材根> node scripts/test-gacha-web.mjs` | 預設 `ops/ro-stack/gacha-private-assets`；素材 hash 必須相符 |
| test-item-localization.mjs | 固定讀 `.local/ro-stack/openkore/tables/twRO/items.txt`（:14），無參數 | 先在該 worktree 備妥 `.local/ro-stack/openkore` reference，再 `node scripts/test-item-localization.mjs` | `.local` 被 `.gitignore:41` 排除 |
| test-job-quest-skill-autogrant.mjs | 固定讀 `.local/ro-stack/rathena/db/re/skill_db.yml`（:7），無參數 | 備妥 `.local/ro-stack/rathena`（Native source 副本）後 `node scripts/test-job-quest-skill-autogrant.mjs` | 腳本無 root 參數；不得改測試加參數（D31） |
| test-kafra-browser.mjs | Playwright（:5） | `PLAYWRIGHT_MODULE=$PW node scripts/test-kafra-browser.mjs` | `KAFRA_BROWSER_ORIGIN` 只接受 `127.0.0.1:8926` 隔離 fixture |
| test-kafra-film-browser.mjs | Playwright（:10） | `PLAYWRIGHT_MODULE=$PW node scripts/test-kafra-film-browser.mjs` | 合成 storage transport |
| test-lobby-npc-registry-browser.mjs | Playwright（:13）、`sharp`、Playwright 內建 ffmpeg；七大罪私有素材不在 Git，改用合成片 | `PLAYWRIGHT_MODULE=$PW LOBBY_OUT=$OUT node scripts/test-lobby-npc-registry-browser.mjs` | 約 20 秒；輸出手機直式 idle／shock 截圖（標出焦點） |
| test-lobby-stage-browser.mjs | Playwright（:6 lib）、`sharp`、Playwright 內建 ffmpeg；七大罪私有素材不在 Git，改用合成片（scripts/lib/lobby-film-fixture.mjs） | `PLAYWRIGHT_MODULE=$PW LOBBY_OUT=$OUT node scripts/test-lobby-stage-browser.mjs` | 約 1 分鐘；真登入＋fixture；輸出三種尺寸 idle／震撼段／眼睛關閉截圖到 `$OUT/shots`（LOBBY_SHOTS 可改）。固定／輪替／壞值／分頁離開／眼睛／震撼段退後／manifest 壞掉 |
| test-lobby-stage-mutations.mjs | 同上 | `PLAYWRIGHT_MODULE=$PW LOBBY_OUT=$OUT node --test scripts/test-lobby-stage-mutations.mjs` | 13 個記憶體變異（請求攔截，不寫產品目錄）各跑一次手機尺寸，約 6 分鐘 |
| test-krm-frozen-browser.mjs | Playwright（:8）＋凍結 reference（:10-15） | `PLAYWRIGHT_MODULE=$PW KRM_FROZEN_REFERENCE_ROOT=<凍結參考根> node scripts/test-krm-frozen-browser.mjs` | reference 內 `town-service-ui.js` 有固定 SHA256 |
| test-krm-release-browser.mjs | Playwright（:11） | `PLAYWRIGHT_MODULE=$PW node scripts/test-krm-release-browser.mjs` | 隔離埠 18930-18933 |
| test-map-bgm.mjs | `public/ro/client/bgm/*.mp3` 私有、`.gitignore:53`（:72-78） | 映射（讀 `map-bgm.generated.js`，Q4 起沒有 `--playlist-only`）與素材：`RO_CLIENT_DIR=<授權客戶端> RO_MP3NAMETABLE=<mp3nametable> node scripts/test-map-bgm.mjs` | 完整模式需私有客戶端 |
| test-merchant-category-browser.mjs | ESM `import()` 找不到 playwright（:9） | `PLAYWRIGHT_MODULE=$PW/index.mjs MERCHANT_BROWSER_EVIDENCE=$OUT node scripts/test-merchant-category-browser.mjs` | 未給 evidence 會寫 repo `.local/`；選填 `CHROME_PATH` |
| test-openkore-mature-capability-census.mjs | `.local/ro-stack/openkore` checkout 不存在（:7-8） | 備妥 pinned `51de1ddf…` OpenKore checkout 後 `node scripts/test-openkore-mature-capability-census.mjs` | 選填 `--closure` |
| test-original-minimap.mjs | minimap PNG 私有、`.gitignore:45`（:22） | 素材落地 `public/ro/client/minimaps` 後 `node scripts/test-original-minimap.mjs` | 期望 343 張與 manifest AVAILABLE 一致（12/06 asset-speed 補城鎮／探索圖 185 張） |
| test-rainbow-item-search-browser.mjs | Playwright（:39） | `PLAYWRIGHT_MODULE=$PW node scripts/test-rainbow-item-search-browser.mjs --output $OUT` | 選填 `PLAYWRIGHT_CHANNEL` |
| test-rathena-debug-reference.mjs | 固定以 repo 上四層 `source/ghost-island-rathena` 找 `gi_trace.hpp`（:11），worktree 位置解析錯 | 只能從使 `../../../../source/ghost-island-rathena` 指向 `$NATIVE` 的 checkout 執行 `node scripts/test-rathena-debug-reference.mjs` | 無參數；不得改測試 |
| test-ro-pad-pets.mjs | 需 `tmp/ro-pad-pets/*.act/.spr` 解包 fixture（:13-14） | 授權解包至 `tmp/ro-pad-pets` 後 `node scripts/test-ro-pad-pets.mjs` | 私有媒體 |
| test-ro-skill-icons.mjs | `public/ro/client/skills/*.png` 私有（:23） | 素材落地後 `node scripts/test-ro-skill-icons.mjs` | hash 斷言 |
| test-ro-skill-tree-layouts.mjs | `ops/ro-stack/dashboard/skill-ui-assets.json` 被忽略的產生物（:13） | 先產生該 metadata（私有素材流程）後 `node scripts/test-ro-skill-tree-layouts.mjs` | 依私有 UI 素材 |
| test-web-full-production-superset.mjs | 同上 metadata（:6,17） | 同上，`node scripts/test-web-full-production-superset.mjs` | 名稱含 production 但只讀 repo 檔 |
| test-world-tree-browser.mjs | Playwright（:9） | `PLAYWRIGHT_MODULE=$PW node scripts/test-world-tree-browser.mjs --output $OUT` | 隔離 fixture |
| test-world-tree-g108-browser.mjs | Playwright（:12）；`--output` 必填（:14） | `PLAYWRIGHT_MODULE=$PW node scripts/test-world-tree-g108-browser.mjs --output $OUT` | 合成 authority |
| test-world-tree-real-app-browser.mjs | Playwright（:14）；`--output` 必填（:16） | `PLAYWRIGHT_MODULE=$PW node scripts/test-world-tree-real-app-browser.mjs --output $OUT` | 選填 `--identity-timeout-only`、`--restore-only` |

## 2. SAFETY_BLOCKED（38）：碰正式 runtime／DB／正式網域，只能中控執行

不能自動跑：預設打 `RO_DEMO_ORIGIN`＝`http://127.0.0.1:8788`（唯一正式 Dashboard runtime）、對 3308 正式 DB 直接 `mariadb.exe --execute` 或建／刪測試庫，或預設正式網域。依 D29／COMMON-RULES，工作者不准執行；只有中控在 prompt 明寫「已授權使用正式機 runtime」並完成 Step 0（is_test 角色條件、寫前 SELECT 備份）才可跑。下表「手動指令」即中控授權後的指令，不是派工可跑的指令。

| 檔 | 為何不能自動跑 | 中控手動指令 | 必要 inputs／警告 |
|---|---|---|---|
| test-chat-channels-ui.mjs | 正式 runtime 瀏覽器（:7） | `RO_DEMO_ORIGIN=http://127.0.0.1:8788 node scripts/test-chat-channels-ui.mjs` | is_test 帳號；假媒體裝置 |
| test-class-attack-skills-ui.mjs | 同上（:7） | `RO_DEMO_ORIGIN=… RO_ATTACK_SKILL_SCENARIO=<情境> node scripts/test-class-attack-skills-ui.mjs` | is_test 各職業角色 |
| test-class-rankings.mjs | 同上（:8） | `RO_DEMO_ORIGIN=… node scripts/test-class-rankings.mjs` | 只讀排行，仍需登入 |
| test-combat-equipment-ui.mjs | 同上（:7） | `RO_DEMO_ORIGIN=… node scripts/test-combat-equipment-ui.mjs` | is_test 角色裝備 |
| test-command-queued-index.mjs | 在 3308 建／刪測試 schema 與使用者、載 ~232k 列（:51-87,226） | `node scripts/test-command-queued-index.mjs --stage all`（另有 `load/check/lock/teardown`） | D29 禁開測試 DB；選填 `--port`、`--native-root` |
| test-command-seq-migration.mjs | 同上建／刪隔離 DB（:63-66,134） | `node --max-old-space-size=1024 scripts/test-command-seq-migration.mjs [--rows 232000] [--mariadb-bin <dir>] [--dry-run true]` | D29 禁開測試 DB |
| test-damage-floats-ui.mjs | 正式 runtime 瀏覽器（:7） | `RO_DEMO_ORIGIN=… node scripts/test-damage-floats-ui.mjs` | 戰鬥中 is_test 角色 |
| test-dashboard-app-icon.mjs | 啟動真 dashboard.mjs（isolated-test＋惰性 DB hook，:68）；未證明不讀正式設定 | `node scripts/test-dashboard-app-icon.mjs` | 待中控確認 dashboard 啟動不讀正式 conf 後可重分類 |
| test-dashboard-db-live.mjs | 對 :8788 認證 session（:4,13-27） | `RO_DEMO_ORIGIN=… [RO_DB_MEASURE_FIXTURE=<fixture>] node scripts/test-dashboard-db-live.mjs` | 準備好的 is_test 角色 |
| test-dashboard-realtime.mjs | 正式 runtime（:8） | `RO_DEMO_ORIGIN=… node scripts/test-dashboard-realtime.mjs` | 量測正式推送 |
| test-dashboard-state-latency.mjs | 正式 runtime（:4） | `RO_DEMO_ORIGIN=… node scripts/test-dashboard-state-latency.mjs` | 同上 |
| test-eden-equipment.mjs | 讀 repo 外 `../.tmp-rathena-full`、`../.tmp-openkore-full`（:9-10） | 備妥兩個完整 reference 後 `node scripts/test-eden-equipment.mjs` | 無參數；位置為 repo 同層 |
| test-farm-map-availability-route.mjs | 啟動 dashboard（isolated-test、假 DB），`RO_RATHENA_ROOT` 預設 Native；未證明不讀正式 conf（:97-108） | `RO_RATHENA_ROOT=$NATIVE node scripts/test-farm-map-availability-route.mjs` | 待中控確認後可重分類 |
| test-first-job-change.mjs | 正式 runtime＋直接 `mariadb.exe --execute`（:137-165） | `RO_DEMO_ORIGIN=… node scripts/test-first-job-change.mjs [--ui] [--fast] [--skill-check]` | 寫 DB；只限 is_test，寫前備份 |
| test-foldable-windows-ui.mjs | 正式 runtime 瀏覽器（:7） | `RO_DEMO_ORIGIN=… node scripts/test-foldable-windows-ui.mjs` | is_test 帳號 |
| test-item-command.mjs | 正式 runtime 指令（:4） | `RO_DEMO_ORIGIN=… node scripts/test-item-command.mjs` | 會動 is_test 物品 |
| test-job-route.mjs | 正式 runtime；預設帳號 `gate2_03`（:3-5） | `RO_DEMO_ORIGIN=… RO_JOB_TEST_ACCOUNT=<is_test> RO_JOB_TEST_TARGET=swordman node scripts/test-job-route.mjs` | 選填 `RO_JOB_ROUTE_TIMEOUT_MS`、`RO_JOB_RETURN_TIMEOUT_MS` |
| test-login-ui.mjs | 正式 runtime 瀏覽器（:6） | `RO_DEMO_ORIGIN=… node scripts/test-login-ui.mjs` | is_test 帳號 |
| test-m1-map-info-canonical.mjs | 跑 build-ro-map-info，需 `.local/ro-stack/rathena`／`openkore`，並在 repo `.local` 寫輸出（:7-15） | 備妥 reference 後 `node scripts/test-m1-map-info-canonical.mjs` | 選填 `RO_RATHENA_ROOT`／`RO_OPENKORE_ROOT`（由子程序繼承） |
| test-map-info-sync.mjs | 正式 runtime 瀏覽器（:8,25） | `RO_DEMO_ORIGIN=… node scripts/test-map-info-sync.mjs` | 準備好的角色 |
| test-minimap-terrain.mjs | 正式 runtime（:6） | `RO_DEMO_ORIGIN=… node scripts/test-minimap-terrain.mjs` | 同上 |
| test-monster-display-names.mjs | 正式 runtime 瀏覽器（:15,218-225） | `RO_DEMO_ORIGIN=… node scripts/test-monster-display-names.mjs` | 同上 |
| test-multiplayer-demo.mjs | 正式 runtime 多帳號（:5-8） | `RO_DEMO_ORIGIN=… RO_PLAYER_COUNT=3 node scripts/test-multiplayer-demo.mjs` | 上限 10；`RO_STOP_EXTRA=1` 停多餘 session |
| test-pet-companion-ui.mjs | 正式 runtime 瀏覽器（:7,16） | `RO_DEMO_ORIGIN=… node scripts/test-pet-companion-ui.mjs` | 需有寵物的 is_test 角色 |
| test-player-security.mjs | 正式 runtime 安全探測（:6,25） | `RO_DEMO_ORIGIN=… node scripts/test-player-security.mjs` | 會送攻擊型請求 |
| test-registration-abuse.mjs | 正式 runtime 註冊＋`mariadb.exe --execute`（:7-43） | `RO_DEMO_ORIGIN=… [RO_SECONDARY_DEMO_ORIGIN=…] node scripts/test-registration-abuse.mjs` | 建帳號、寫 DB |
| test-ro-item-detail-mobile.mjs | 正式 runtime 瀏覽器（:21,32） | `RO_DEMO_ORIGIN=… node scripts/test-ro-item-detail-mobile.mjs` | 準備好的角色 |
| test-showcase-versioning-ui.mjs | 預設正式網域 `https://play.g8land.com`（:8-9） | 中控指定 origin：`RO_DEMO_ORIGIN=<授權 origin> RO_SHOWCASE_TEST_USER=<is_test> node scripts/test-showcase-versioning-ui.mjs` | 未設 origin 會打正式網域，禁止派工執行 |
| test-skill-automation-modes-ui.mjs | 正式 runtime（:7） | `RO_DEMO_ORIGIN=… RO_SKILL_MODE_SCENARIO=<情境> node scripts/test-skill-automation-modes-ui.mjs` | is_test 角色 |
| test-skill-automation-ui.mjs | 正式 runtime（:7） | `RO_DEMO_ORIGIN=… node scripts/test-skill-automation-ui.mjs` | 同上 |
| test-social-chat.mjs | 正式 runtime（:3） | `RO_DEMO_ORIGIN=… node scripts/test-social-chat.mjs` | 同上 |
| test-social-ui.mjs | 正式 runtime（:7） | `RO_DEMO_ORIGIN=… RO_UI_ACCOUNT=<is_test> node scripts/test-social-ui.mjs` | 同上 |
| test-status-command.mjs | 正式 runtime（:3） | `RO_DEMO_ORIGIN=… node scripts/test-status-command.mjs` | 同上 |
| test-world-map-supply-cutover.mjs | 上階段列 :10 外部 Native root；`RO_RATHENA_ROOT` 預設即 canonical source | `RO_RATHENA_ROOT=$NATIVE node scripts/test-world-map-supply-cutover.mjs` | 本輪未執行（未授權）；建議中控重審是否屬唯讀 source |

## 3. INVOCATION（11）：缺入口參數

處置：只缺「安全唯讀 source root」者補參數實跑；PASS 才進 notify。缺私有素材、隔離 runtime 或歷史 pin 者保持手動，不造假輸入。測試檔本身未改（D31 只授權 62 支 STALE）。

| 檔 | 處置／結果 | 指令 | 必要 inputs／警告 |
|---|---|---|---|
| test-south-gate-spawn-source.mjs | source-only 已進 notify；r2 移除寫死 CLI root，結果以當次 head／輸入的實跑證據為準 | `G108_NATIVE_ROOT="${NATIVE:?Native source root required}" node scripts/test-south-gate-spawn-source.mjs` | 只讀 Native source／`db/re/map_cache.dat`；拒絕 production 路徑；缺值明確 FAIL |
| test-world-tree-merchant-chain.mjs | source-only 已進 notify；r2 移除寫死 CLI root，結果以當次 head／輸入的實跑證據為準 | `GHOST_ISLAND_NATIVE_ROOT="${NATIVE:?Native source root required}" node scripts/test-world-tree-merchant-chain.mjs` | 需 `python`＋PyYAML；Native `build.py` 只寫 OS tmp；讀 Native 受版控的 `conf/battle/feature.conf`（原廠預設檔，非正式機 conf）；`--base-url/--cookie` live 模式不得用正式 runtime；缺值明確 FAIL |
| test-world-tree-entry-points.mjs | 補參數仍 FAIL：canonical checkout（分支 `codex/g8l108-direct-job-native`）`NATIVE_KIND_EXTRACTION_INCOMPLETE`（:32）；對 Native `origin/main` 唯讀快照過 3 checks 後在 :121 Web `ServiceEntrySession` 斷言失敗 | `node scripts/test-world-tree-entry-points.mjs --native-root <含 persistent_agent_service_hub_registry.generated.hpp 的 Native>` | 不進 notify；疑似 STALE，交中控重分類 |
| test-supply-return-safe-endpoint.mjs | 保持手動：除 source 外還要 `RATHENA_RUNTIME_ROOT/db/map_cache.dat`（:5-11） | `RATHENA_SOURCE_ROOT=$NATIVE RATHENA_RUNTIME_ROOT=<runtime 根> node scripts/test-supply-return-safe-endpoint.mjs` | runtime root 不是 source root，不以 source 冒充 |
| test-card-art-index-candidate.mjs | 保持手動：私有候選 manifest＋hash（:100-115） | `CARD_ART_PRIVATE_MANIFEST=<…> CARD_ART_PRIVATE_MANIFEST_SHA256=<…> CARD_ART_ACCEPTED_IMAGE_MANIFEST=<…> node scripts/test-card-art-index-candidate.mjs` | 子模式 `CARD_ART_LOADING_ONLY=1`、`CARD_ART_PROVENANCE_ONLY=1`＋`CARD_ART_PREVIOUS_PROVENANCE` |
| test-card-synthesis-effects.mjs | 保持手動：私有解包目錄（:67-68） | `BB_CARD_SYNTHESIS_ROOT=<授權解包目錄> node scripts/test-card-synthesis-effects.mjs` | `assets.json` SHA256 固定 |
| test-g126-log-browser.mjs | 保持手動：Playwright、`--output`、私有 identity 檔、`git diff <歷史 SHA>` 須為空（:10-21） | `PLAYWRIGHT_MODULE=$PW node scripts/test-g126-log-browser.mjs --output $OUT [--source 594d134b…\|8d1bf388…]` | 對現行 head 必然 diff 非空，屬歷史驗收 |
| test-g95-corrective-browser.cjs | 保持手動：需已啟動的隔離 full-app fixture（:3-13） | `G95_ISOLATED_ORIGIN=http://127.0.0.1:<非8788> G95_BROWSER_EVIDENCE=$OUT node scripts/test-g95-corrective-browser.cjs` | fixture 須回 `/__fixture/status` isolated=true；Playwright／Chrome 路徑寫死 |
| test-g95-logout-browser.cjs | 同上（:2-3） | `G95_ISOLATED_ORIGIN=http://127.0.0.1:<非8788> G95_LOGOUT_EVIDENCE=$OUT/logout.json node scripts/test-g95-logout-browser.cjs` | 同上 |
| test-game-glass-browser.mjs | 保持手動：需已啟動的隔離 fixture origin（:8-9） | `PLAYWRIGHT_MODULE=$PW/index.mjs node scripts/test-game-glass-browser.mjs --fixture true --origin http://127.0.0.1:<port> --evidence $OUT` | 選填 `--themes default`、`CHROME_PATH` |
| test-rainbow-world-map-browser.mjs | 保持手動：私有素材根（:16-17,35），且要求 Native 工作樹乾淨（:26） | `RAINBOW_ASSET_ROOT=<…> RAINBOW_ART=<…> RAINBOW_MEDIA_ROOT=<…> PLAYWRIGHT_MODULE=$PW node scripts/test-rainbow-world-map-browser.mjs --output $OUT` | 子模式 `--media-only/--layout-only/--projection-only`；選填 `RO_RATHENA_ROOT` |

Native source branch 揭露：歷史 PASS 使用的 `C:/Users/Administrator/source/ghost-island-rathena` 實際在 `codex/g8l108-direct-job-native`（不是 main），不能據此宣稱 Native main 驗收通過。r2 改由操作者注入 root，必附 source branch／完整 HEAD／origin/main／dirty 狀態；不能把非 main 的綠燈冒稱 main。純 source contract 不證明 runtime、DB 或實際落點。

notify 登記注意：常設裁定 E 授權 `scripts/test-w2-f-notify-runner.mjs` 精確新增本 B1 的上述兩檔，baseline／hash 不變。整合 A #327 時，須同時從本表移除上述兩個已進 notify 的 INVOCATION 列，避免 A 的唯一歸屬守門判為 notify／manual 重複；B1 不合入 A，也不攜入 A 的完整性檔。
