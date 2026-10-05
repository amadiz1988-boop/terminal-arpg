# G8L-106 卡片拉霸過場與停格動作

WORKLINE_ID = G8L-106 / CARD_REVEAL_MISDIRECTION
SOURCE_BASE = 103cb80280f13c13d50acf196ac6af6bb92d5b21
CANDIDATE_BRANCH = codex/ci824-card-reveal-misdirection
CURRENT_PHASE = LOCAL_SOURCE_AND_USER_DEMO_ACCEPTED
NEXT_ACTION = Project Control receives this bounded patch, integrates into its current admitted release source and schedules governed deployment; no deployment authority transferred to this window
LAST_GOOD = retained confirmed-receipt reveal and four-slot image loader
FIRST_BROKEN_TRANSITION = BROWSER_ONLY_PRESENTATION; upper-tier decoys previously depended on receipt.upgraded
ROOT_CAUSE = existing visual sequence exposed upgrade status before the final stop
MINIMAL_FIX = outcome-independent 7:3 decoy blocks and five random endings; retained receipt target
FILES_CHANGED = reveal module, dedicated component tests, CURRENT_STATUS, this report
GIT_CHECKPOINT = commit containing this report; accepted predecessor branch retained
PRODUCTION_TOUCHED = NO
READY / DONE = LOCAL_DEMO_READY / PARENT_DONE_NO

範圍卡：原始需求為混合過場卡及隨機停格動作；驗收為過場不依升階結果組成、五種動作、最後及跳過均顯示原回執結果。
問題等級為正確；最小解是修改既有 reveal 的過場與曲線。明確不做 Native、費用、升階機率、卡圖抽取、其他 owner tooling、部署及重啟。
規模為四個精確檔案，約 280 行新增與修改。

## 已確認產品呈現

| 合成池 | 過場卡片 | 實際結果 |
| --- | --- | --- |
| 普通 | 每十張過場七張普通、三張非 MVP Boss，打亂順序 | 原 confirmed receipt |
| 非 MVP Boss | 每十張過場七張非 MVP Boss、三張 MVP，打亂順序 | 原 confirmed receipt |
| MVP | 全部為 MVP 卡 | 原 confirmed receipt |

7：3 僅計算過場卡，另插入一張實際結果卡。快轉及停格前後皆使用相同混合規則，升階與未升階都顯示多張高階過場卡。
以去重後的隨機卡袋挑圖，池內樣本尚未用完前先呈現不同卡片。既有 verified resolver 與按需圖片載入沿用，未新增素材或整池預載。
五種動作等機率選用：慢慢過頭、倒退、半格停頓後過頭、半格停頓後倒退、直接緩慢停下。
選用動作不依結果池別或 upgraded 狀態；最後位移皆為回執卡片所在位置。
普通 10%、Boss 5% 的真實升階設定與 MVP 無升階規則保持既有資料；原藍／紅／紫光暈、煙霧與跳過操作沿用。

## 驗證

COMPONENT_TEST = PASS 10; node scripts/test-card-synthesis-reveal.mjs
ART_LOADER_TEST = PASS 5; CARD_ART_LOADING_ONLY=1 node scripts/test-card-art-index-candidate.mjs
BASELINE_WEB_SUITE = FAIL before changes; 26 assertions passed, stale G108 UI assertion failed, remaining assertions not executed
USER_DEMO_ACCEPTANCE = PASS; direct user statement on 2026-10-05: 看過了 同意
DEMO_URL = http://127.0.0.1:64401/?qa
BROWSER_OBSERVATION = actual original-card single-result showcase observed in the right-side tab; user controls the active demo
LIVE_NATIVE_TRANSACTION = NOT_RUN
PLAYER_PRODUCTION_ACCEPTANCE = NOT_RUN
DEPLOYMENT = NOT_RUN
TEST_ACCELERATION = NONE; component animation stubs are presentation evidence only
FIXTURE_CLEANUP = unused owned background fixture session38810 stopped; requested demo session14679 retained
REMOTE_PUBLICATION = NOT_RUN; this is a new local candidate branch, predecessor and canonical refs retained

元件檢查涵蓋兩組 7：3、不同高階卡、MVP 純池、五種曲線、升階及未升階相同隨機種子的相同過場、
正確停格、停格及早期跳過、50 張結果保留與八條拉霸上限。載入檢查涵蓋四槽、結果優先、失敗不重試及重用已下載資料。
以上沒有以過場頻率證明 gameplay 隨機分布，也沒有以模擬交易代替 Native 驗證。

## Review 處置

| Finding | 證據 | 處置 | 理由 |
| --- | --- | --- | --- |
| 未升階沒有高階過場 | 原 reveal 的 res.upgraded 條件 | FIX_MINIMAL | 依此次要求改為與結果無關的混合 |
| 升階過場重複單一卡圖 | 隨機有放回選取會重複 | FIX_MINIMAL | 去重卡袋在樣本用完前輪用不同卡 |
| 舊 G108 UI 測試排斥 CardSynthesisReveal | 修改前完整測試在此斷言失敗 | NO_FIX | 本輪只改既有 reveal 呈現，保留其他 owner 的測試斷言及失敗紀錄 |

DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = BROWSER_ONLY_PRESENTATION
DEBUG_TOOL_NOT_USED_DETAIL = This change is limited to browser cosmetic decoys and animation curves; API, controller, Native, RNG rewards and transaction authority are unchanged.
DEBUG_TOOL_EVIDENCE = Actual CUA Browser screenshot of the result card at the demo URL, recorded user acceptance, component tests and retained loader regression.
DEBUG_TOOL_CHECK = PASS sha256:83f6adfb97513044
