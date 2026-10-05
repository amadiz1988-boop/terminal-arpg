# CI-824-TW｜G8L-106 選定版交付與部署安排

最新來源發布、中控窗口順序與 current Native 依據見第 9 節。第 1 至 8 節保留首次交付時的狀態與原始 FAIL。

核對時間：2026-10-06 00:53，Asia/Taipei。
本報告供 Project Control 安排整合及部署。使用者已表示「先用這個版本」，選定目前的十五秒拉霸與 650 Hz 音效版本。

```text
WORKLINE_ID = G8L-106 / CARD_ECONOMY_V1 / CARD_SYNTHESIS_PRESENTATION
CURRENT_PHASE = USER_SELECTED_LOCAL_PREVIEW / RELEASE_PREPARATION_PENDING
USER_SELECTED_VERSION = YES
IMPLEMENTATION_SHA = fb4b515d88cd4e8f476d6c21ebacd69ba3ecab25
BRANCH = codex/ci824-bbonline-card-effects
SOURCE_TREE_AT_INSPECTION = CLEAN
SOURCE_REMOTE_BRANCH_ADVERTISED = NO
G104_CURRENT_ADMISSION = NOT_REVERIFIED
PRIVATE_RELEASE_ASSET_ADMISSION = PENDING
PRODUCTION_STATE = NOT_INSPECTED_THIS_HANDOFF
DEPLOYMENT = NOT_RUN
LEASE_ACQUIRED = NO
CANONICAL_REFS_MOVED = NO
PROJECT_CONTROL_ACK = NOT_RECEIVED
REPORT_DELIVERED = YES
READY / DONE = NO / NO
NEXT_ACTION = PC reconcile current source/admission, assign release owner, then execute the staged plan below
```

本次範圍卡：交付詳細選定版與部署安排；問題等級為正確。驗收為版本與素材可追溯、測試分層、前置工作與停止點明確。最小解為本報告與 CURRENT_STATUS 索引更新，共兩個文字檔。沒有執行發布、部署、Native 修改、Production 操作或其他 owner 工具修改。

## 1. 選定版本與產品規則

這次使用者選定的是已在本機 Demo 試聽的 `EFF32-high-kept-650Hz.wav`。1200、1500、1800 Hz 試聽版均不列入部署。120 ms 尾音裁切已撤回。

| 項目 | 選定行為 |
| --- | --- |
| 輪轉時間 | 開始輪轉到最後定格約 15 秒；素材準備、結束光芒、EFF33 與額外一秒停留另計 |
| 前段速度 | 最快只在前 2 秒，第 3 秒降至開場約 56% 速度，接著逐段減速 |
| 最後動作 | 隨機採慢慢過頭、倒退、半格停頓後過頭、半格停頓後倒退、直接緩慢停止，共五種 |
| 普通合成過場 | 每組十張裝飾過場卡，普通／非 MVP Boss 為 7／3；另插入回執結果卡 |
| Boss 合成過場 | 非 MVP Boss／MVP 為 7／3；與這次是否升階無關 |
| MVP 合成過場 | 全部為 MVP，保留五種停格動作 |
| 大量合成 | 最多顯示八條拉霸，緊湊排列；八條於約 14.3 至 15 秒依序停止，全部交易結果仍保留 |
| 跳過 | 點擊畫面可結束輪轉；仍等待結束光芒、EFF33 及一秒停留，再展示結果 |
| 過卡音效 | 卡片邊緣移出中央框時播放選定 WAV，倒退亦適用；同一播放器先 pause 再從頭播放 |
| 音效長度 | 保留完整音檔。快速過卡重觸發會重播；沒有固定時間裁切尾音 |
| 多條音效 | 同一影格多條跨框共用一次聲音，沒有逐條建立播放器 |
| 框邊光點 | `100035_Sta_UI_Gamble` 持續循環，該條定格後移除 |
| 定格 | 卡片保留，播放一次 `100036_Sta_UI_Gamble_End`；最後一條定格後播放一次 EFF33 |
| 大圖時機 | 所有可見結束光芒及 EFF33 完成後，再等 1000 ms 才展示美術大圖 |
| 特效尺寸 | 框線對齊卡片原大小；只將光束從卡邊向外延伸 1.45 倍，結束亮度 1.8 倍 |
| 視覺 | 沿用 RO 卡圖與 iOS 液態玻璃風格；普通藍光、Boss 紅光、MVP 紫光；單張大圖與後方煙霧保留 |
| 排除 | 閃電、`100045_Sta_UI_Mix_Glow` 紅框、可能產出卡片清單均不加入 |

過場比例及停格動作只影響呈現，無權決定獎勵。UI 在已確認並核對的回執後展示結果。抽取與交易是否成功仍須由 Native 裁定。

目前候選 Web 卡池設定如下，數量為不同 Item ID，非掉落條目數。本輪唯讀核對合計 709 個 ID，跨池聯集也為 709，沒有重複 ID。這些數量只證明候選設定，不能當作正式服已開放證據。

| 池別 | 不同卡種 | 材料 | Zeny | 實際升階設定 |
| --- | ---: | ---: | ---: | --- |
| 普通 | 592 | 5 張 | 10,000 | 10% 升至非 MVP Boss |
| 非 MVP Boss | 60 | 3 張 | 100,000 | 5% 升至 MVP |
| MVP | 57 | 3 張 | 500,000 | 無升階 |

已確認的先前產品決策保持：同池可混合卡名及重複同名；輸出池內等機率；可抽回投入同名卡；投入與產出限定已確認分類、可交易、未綁定卡。掉率只固定資料表為普通 0.5%、其餘兩池 3%，角色加成照既有規則。這次沒有修改掉率、費用或抽取程式；本報告沒有重驗整套 Native 經濟交易。

## 2. Source 身分與整合邊界

| 項目 | 核對結果 |
| --- | --- |
| 本工作線 checkout | `C:/Users/Administrator/.codex/worktrees/ci824-card-synthesis-web` |
| 選定 implementation SHA | `fb4b515d88cd4e8f476d6c21ebacd69ba3ecab25` |
| 本批聲光差異基線 | `c66b763cc3bfcf9c7f200d0902ceb66eb114f812` |
| 來源狀態 | 核對時 clean；本報告提交後新增的 commit 僅記錄文件，不更換 implementation SHA |
| GitHub 核對 | `git ls-remote --heads origin codex/ci824-bbonline-card-effects` 成功但無 ref；尚未證明選定 SHA 具有 authorized release ref 可達性 |
| Canonical Web 工作目錄 HEAD | 本輪唯讀觀察 `efb3d9e859793422d795e3e54cb40a8f34b84433`，不等同部署基線 |
| Native 工作目錄 HEAD | 本輪唯讀觀察 `18e7572ba0b2bfe7263193a043fb30bde0af2206`，不等同已核准 Native release SHA |
| 先前 PC 指定 Native SHA | `ce5fc8e9c30e97cfd6fa6cdf926827d5fed7d503`，本機 commit 存在；本輪未重驗 remote 或 live |

從聲光基線到 implementation SHA，實際產品檔案差異為：

```text
ops/ro-stack/dashboard/card-synthesis-effects.mjs
ops/ro-stack/dashboard/card-synthesis-reveal.mjs
ops/ro-stack/dashboard/card-synthesis-ui.mjs
ops/ro-stack/dashboard/card-synthesis-ui.css
```

其餘五個差異檔為本機 fixture、effects/reveal 測試、CURRENT_STATUS 與聲光報告。`scripts/card-synthesis-browser-fixture.mjs` 只供 loopback 模擬交易，不能部署成正式玩家服務。這四個產品檔案也不構成完整部署 manifest，仍依既有服務入口、controller、contract、卡池設定、resolver 與樣式的依賴閉包整合。

候選卡池檔 `ops/ro-stack/dashboard/card-synthesis-pools.json` SHA256：
`90ef61e3f991e3dcb5865c54bcc5893801bc4b1dbd45b050683e677a347accf8`。

中控應把接受的語意差異整合進當前已核准的 release source，保存現有 Merchant／Refine／Storage 及其他玩家能力。整合完成後產生新的 exact release SHA，重跑受影響測試。不要直接把整個舊候選 checkout 覆蓋 canonical。

## 3. 私有素材交付清單

私有素材根：`D:/BBOnline-extracted/card-synthesis`。
Web 目標前綴：`/ro/client/effects/bbonline-card-synthesis/`。
以下六個檔案為目前聲光播放所需 payload，本輪重新核對大小與 SHA256。這是素材盤點，尚未成為已准入的正式部署 manifest。

| 相對路徑 | Bytes | SHA256 |
| --- | ---: | --- |
| assets.json | 8585565 | `2c40359157707fbfbba8599e534c77326f2e2fcc3915086406ed0448f16c8170` |
| audio/EFF32-high-kept-650Hz.wav | 170540 | `6c0ffe1dc4612f98e2678162269eaaf8a6aadb7d273955aa4518cd6e24a4713d` |
| audio/EFF33.MP3 | 23534 | `94f77e6cb15fa1c6f2615b699409bca4a877230abcc013fe7c405651596db1b5` |
| textures/BLACK_BLACK.png | 78 | `96b465f19047c585a798dfc5b3b136f5f4fb32ed2d4147b4c5812792018ffc36` |
| textures/CHEETAH_CAST_COLOR.png | 21692 | `fddd20508d0aa9f6aed2542e655ff4dc466eb8f5fd93a74c2cd3d9b5f45ce88a` |
| textures/BEAR_BALL_A_COLOR.png | 16270 | `4bad2582ba696d29dd7b1d92f503041a40ccb2db449962c61d04b5805c1ad2dd` |

WAV 試聽來源：`C:/Users/Administrator/Downloads/EFF32-analysis-20261006/EFF32-high-kept-650Hz.wav`，與私有素材根的副本 hash 相同。處理採 650 Hz 六階 Butterworth 雙向高通，44.1 kHz stereo、42624 samples，無裁切、無倍速、未額外放大。處理紀錄及可重製腳本在同目錄 `analysis.json`、`analyze.py`。

原始 `EFF32.MP3` SHA256 為 `be0b763c4967f8071b91cb566159bea9a82f6f96d50a1dfa31771d4da646e6f4`，保留為來源，不是本次實際播放檔。不要把 WAV bytes 換上 MP3 副檔名。

素材不納入公開 Git；由中控指定的私有素材 owner 沿既有准入契約提供 exact-path/hash 綁定及回復資料。若現有 manifest/gate 不支援該私有 payload，應由該 owner 完成有界修正及驗收，不能直接複製到 Production 繞過 gate。

卡片插圖沿用既有 resolver 與四槽按需載入，結果卡優先，沒有改成整池預載。既有私有卡圖 manifest 位於 `C:/Users/Administrator/Documents/Codex-Research/g8l106-card-economy-v1/index632-private-admission.json`，已知 fixture 綁定 SHA256 為 `e615ce95756522265259f5a1613690a37705ecbefc16849942f0ff1b0f15cff1`。該 manifest 的正式採用狀態仍需素材 owner 核對；本報告沒有重算整份卡圖 inventory。

## 4. 驗證結果與限制

| 層級／項目 | 狀態 | 證據與限制 |
| --- | --- | --- |
| 使用者選定 | CONFIRMED | 2026-10-06「先用這個版本」；選定 650 Hz Demo，未授予本窗直接部署權 |
| Effects 元件 | PASS 6 | 選定 WAV 後已重跑，含單一音源、原速、EFF33 gate、原始幾何及排除紅框 |
| Reveal 元件 | PRIOR PASS 14 | 兩秒高速版本已通過；選定 WAV 未更改 reveal，沒有再次重跑 |
| 卡圖四槽載入 | PRIOR PASS 5 | 既有 bounded loader 驗證，本輪未重跑 |
| Fixture 語法 | PASS | 選定 WAV 路由及 audio/wav 後已檢查 |
| 最新普通池 Browser | PASS | 實際 currentSrc 是 650 Hz WAV，播放時間前進且無音訊錯誤，14998 ms 定格並接續 EFF33、大圖 |
| 速度 Browser | PRIOR PASS | 兩秒高速版測得各區間 4.52、2.55、1.69、1.49 cards/s；音檔替換未改曲線 |
| 多條音效 Browser | PRIOR PASS | 三條拉霸最多一個播放中的音源；跳過後 2512 ms 顯示大圖，此次未以新 WAV 重跑批量 |
| 50 張／八條上限 | COMPONENT PASS，較早 Browser PASS | 保留 50 個結果與八條顯示上限；最新 WAV 的 50 張 Browser 未執行 |
| 最新 Boss／MVP 完整 Browser | NOT_RUN | 需要 release candidate 補測，不以普通池結果代替 |
| 完整 Web suite | KNOWN BASELINE FAIL | 先前 26 checks 後在舊 G108 斷言失敗；該斷言仍位於 test-card-synthesis-web.mjs:264，排斥 CardSynthesisReveal 等既有功能。不能只刪除測試宣稱綠燈 |
| Native 扣卡、扣錢、發卡、重試冪等 | NOT_RUN_THIS_HANDOFF | 本輪 UI fixture 模擬交易不能作此證據 |
| 真實升階機率／均勻分布 | NOT_RUN_THIS_HANDOFF | 7／3 過場及少量 Demo 不證明抽取分布 |
| 手機／真實 iOS 音訊解鎖 | NOT_RUN | 正式 Player Browser 需補測 |
| 弱網首開、素材解碼效能 | NOT_MEASURED | assets.json 約 8.59 MB，開啟服務時載入；沒有用單機體感宣稱弱網無延遲 |
| Production／受控 canary／回復 | NOT_RUN | 無租約、無正式重啟、無部署回執 |

本機證據根：`C:/Users/Administrator/Documents/Codex-Research/g8l106-card-economy-v1/`。
最新證據：`bbonline-650Hz-audio-20261006.json`。
速度證據：`bbonline-two-second-fast-20261006.json` 及同名 PNG。
批量證據：`bbonline-15seconds-batch-audio-20261006.json`。
先前聲光明細：本目錄 `g8l106-bbonline-card-effects-20261006.md`。

## 5. 部署前阻擋與 owner

| 項目 | 本輪確認狀態 | 下一位負責者與完成條件 |
| --- | --- | --- |
| G104 Hub admission | 先前 PC gap，當前修正未重驗 | G8L-104／PC 提供最新 canonical identity、修正 SHA、受影響測試及 durable admission receipt |
| Gap 登記一致性 | 本輪 canonical checker FAIL：原 PC gap 不在 registry | G104／PC 核對對應 registry、補登記或提供已接受的替代 identity，再重跑 checker；本窗不跨 owner 改表 |
| release source | 候選分支 remote 未見；未產生本版正式 release SHA | PC 指定 source integrator，整合既有能力並取得 authorized GitHub ref 可達性 |
| Native SHA 配對 | 舊指定 ce5fc8e…與當前 checkout HEAD 不同 | Native owner／PC 核對 accepted source、契約與 live binary receipt，記錄真正採用 SHA；不依 checkout HEAD 自動替換 pin |
| 私有素材准入 | BBOnline 六檔及卡圖正式准入待核對 | Asset/release owner 提供 manifest、hash、來源、精確部署與回復契約 |
| release authority 文件 | 本機 tracked JSON 的 Web/Native release_ref 皆 null | PC 判定當前使用的 canonical authority；不得把歷史 JSON 當作 live 已准入或自行填值 |
| 全套 Web 測試缺口 | 舊 G108 UI 斷言失敗 | 原測試／整合 owner 依接受的 UI contract 修正，保留原錯誤證據並執行實質回歸 |
| 部署 owner／窗口 | 本次未指派、未取得 lease | PC 依 durable Baton/lease 指派單一 release owner，填入部署窗口 |

先前 G104 明確要求保留，供 owner 對照目前契約：

```text
GAP_ID = GAP-G8L106-KRM-HUB-CARD-SYNTH
GAP_OWNER = G8L-104
admit G8L_HubCardSynth in Hub identity
extend PersistentAgentServiceNpcAllowlist with G8L_HubCardSynth
previously requested Native pin = ce5fc8e9c30e97cfd6fa6cdf926827d5fed7d503
preserve Merchant / Refine / Storage admission
no wildcard or general authority expansion
affected tests required
do not use ed87efc0 as correction base
```

先前 PC 曾列 G104 canonical `5fba16f1082d4b5a7cc4168a67c1a6ecf77047ec`，這是歷史指定，本次沒有把它當成當前 owner HEAD。所有 supersede 必須由 PC／owner 以 current-schema identity 與 durable evidence 記錄。若既有 Native pin 不含目前升階／批量／receipt 契約，交原 owner 核對，不擅自改 Native 或放寬 allowlist。

本輪報告 checker 已執行，確認上述 gap 未登記於当前 canonical `docs/debugging/debug-tool-registry.json`，故 `DEBUG_TOOL_CHECK = FAIL`，READY／DONE 保持 NO。建議由原 owner 核對後登記：id=上述 GAP_ID；capability=card-synthesis Hub service admission；layers=KRM/Hub identity/Native admission；owner=G8L-104；requiredTool=既有 current-schema identity、服務 allowlist 與 exact Native SHA 的有界准入檢查及受影響回歸。這是補登記建議，沒有宣稱本輪完成新 handoff、ACK 或修正。

本輪讀到的 `docs/project-control/production-release-authority.json` SHA256：`e558834c9a54e64e98dafe4fbbbff85da991773876bebf8404173d9eaeb0363a`。其中 Native repository 仍寫本機 bundle，github_repository 與兩個 release_ref 為 null。這只證明該文件現況；本輪未讀 Production receipt、lease 或 G104 的最新 authority，不宣稱全系統仍使用該舊設定。

## 6. 中控部署工作表

以下為建議順序，尚未發出派工、移轉 Baton 或執行部署。

| 階段 | 建議負責者 | 工作 | 放行證據 |
| --- | --- | --- | --- |
| A，收件與基線核對 | PC | 記錄使用者選定版；核對 active owner、accepted Web/Native SHA、當前 Production receipt、G104 reconciliation 與 authority 文件 | durable 收件／續作指示；本次 accepted source 與 release owner 明確 |
| B，來源整合 | PC 指定 integrator，106 提供差異 | 在當前已准入 source 保留能力集合並移入本批 UI 差異；修正 owner 範圍內整合／測試缺口；建立 clean commit 與 GitHub provenance | 新 exact release SHA、clean/tracked、bounded tests、完整相依閉包 |
| C，Native/Hub 准入 | G104／Native owner | 完成上述 bounded admission 核對，保存 Merchant/Refine/Storage；確認 Native 支援實際升階、批量及冪等回執 | current-schema identity、准入與受影響測試 PASS、exact Native source/build identity |
| D，私有素材與 manifest | Asset/release owner | 依六檔清單准入 WAV／MP3／JSON／PNG，連同既有卡圖；產生 exact-path candidate/preimage hash manifest，保存回復資料 | 私有素材 gate、MIME／路徑／hash、preimage 與完整 delivery closure PASS |
| E，部署前只讀檢查 | 單一 release owner | 核對 release ref、GitHub SHA、capability superset、Production drift、健康與執行中服務；執行 canonical manifest Precheck | 全部 gate PASS；失敗維持 HOLD |
| F，受控部署 | 單一 release owner | 在 PC 排定窗口依既有 lease 及 manifest 路徑部署 Web，保留 receipt；依已核准服務管理流程管理 Dashboard | deploy receipt、deployed hashes、健康與單一 Dashboard；Web-only 部署中 Native PIDs 保持 |
| G，玩家驗收與收尾 | TEST_PLAYER 驗收者＋release owner＋PC | 執行下列驗收矩陣；必要時走既有整組 rollback；依 final receipt 完成 PC ACK | Browser/live PASS 或完整回復證據；PC durable disposition 才決定 Parent 關閉 |

B、C、D 的唯讀準備可由中控在沒有檔案／runtime 碰撞時並行。E 必須等 source、admission、assets 都成立；F 必須等 E 與本次部署授權成立。部署時間及執行人員尚未安排，不填入未確認日期。

新 candidate build、worktree、archive、backup 或大量 fixture 副本前，依 `storage-growth-containment-v1.md` 建立 exact plan 並執行 `node scripts/storage-budget-guard.mjs --plan <exact-plan.json>`。缺少計畫或 FAIL 就停止產生副本，保留既有服務。不得重包整份 predecessor evidence。

Web 多檔部署沿用 `ops/ro-stack/deploy-dashboard-manifest.ps1` 的 Precheck／Deploy／Rollback；Dashboard lifecycle 使用 `ops/ro-stack/dashboard-service.ps1`。manifest、OwnerTaskId、lease、authorized ref 等值須由 release owner 核對填入。本報告不提供含虛構 ID 的可直接執行部署命令。

若 Native prerequisite 尚未部署，由 Native owner 另走其已核准 release 路徑。此次 UI 部署不得順便重啟 rAthena、換 Native binary 或取得別線 lease；未滿足 prerequisite 時停在 HOLD。

## 7. 部署後驗收與回復條件

使用 TEST_SUPERUSER 僅建立合法測試條件；實際玩家流程由 TEST_PLAYER 執行並留存 receipt/readback 與 Browser 證據。

1. 入口與 UI：三池可操作、材料篩選與費用正確、升階機率公告可點；沒有不必要的可能產出清單，桌面與手機沒有遮擋按鈕。
2. 聲光：前兩秒最快，第三秒明顯減速，約十五秒定格；過卡 WAV 為選定 hash，正反向觸發；移動光點停止，結束光芒與 EFF33 各一次，完成後再一秒才展示大圖。
3. 三池及升階：普通成功／升階、Boss 成功／升階、MVP 成功均核對真正回執；MVP 過場保持本池，動畫不改回執。比例分布由 Native 測試證據判定，不能只看少量演示。
4. 批量與跳過：超過十次合成最多八條；連點、提前跳過、定格後跳過、關閉、重開及斷線恢復沒有額外提交，也不重抽；每一結果均可查核。
5. 真實交易：5／3／3 張材料、10,000／100,000／500,000 Zeny、所有者、庫存世代、綁定／插卡／限制狀態、容量不足、跨池拒絕、併發與同交易重試必須通過既有 Native contract。動畫播放完成不可充當交易成功證據。
6. 資源：六個聲光檔案 hash／MIME 正確，私有卡圖按需載入；音效被瀏覽器阻擋、素材缺失及慢網可恢復，結果仍能按已確認回執查看。實機 iOS 需由可操作該裝置的驗收者留下證據。

需要回復的觸發條件包括：健康或依賴閉包失敗、關鍵素材無法提供、正式玩家入口／交易回執契約失敗，以及未保留既有功能。發布 owner 應依該 release 的 saved manifest 與 receipt 整組回復 preimages，再核對檔案 hash、Dashboard 健康及 Native PIDs。不得手動只換回一支 JS 或一個音檔而留下混版。

UI 回復只回復 source/assets；已由 Native 確認的扣卡、扣錢與發卡不以 UI rollback 逆轉，也不得重送交易來「補」動畫。交易異常交 Native owner 依 durable receipt 處理。

## 8. 回報與停止點

G104/Native/asset/source owner 完成各自階段時，回報 exact SHA、hash、測試、未完成項與 durable evidence。所有跨 owner 交接沿既有 OFFER／RECEIVER_ACK／PC CAS COMMIT；本報告不自行轉移 ownership。Linear 只投影既有狀態；本輪未改 Linear，也未直接訊息通知其他視窗。

本次 review 處置：使用者選定音色記錄為 FIX_MINIMAL；remote ref 缺失、G104 當前准入與 Native pin 配對、私有素材正式准入列 RETURN_TO_USER（此處接收者為 Project Control 的 release 安排）；沒有跨 owner 擴修。歷史數值只作具名證據，未用來宣稱 live PASS。

```text
LAST_GOOD = user-selected local fifteen-second reel and 650Hz WAV
CURRENT = selected implementation frozen; detailed release plan delivered
FIRST_BROKEN_TRANSITION = local candidate to admitted canonical release remains unverified
ROOT_CAUSE = remote release provenance, G104/current identity and private release assets require owner reconciliation
MINIMAL_FIX = report and current-status index only in this handoff
FILES_CHANGED = this report and docs/CURRENT_STATUS.md
TESTS = existing bounded and Browser evidence indexed above; no new gameplay tests claimed
LIVE_ACCEPTANCE = local fixture evidence only; Production NOT_RUN
GIT_CHECKPOINT = documentation commit containing this report; implementation remains fb4b515d88cd4e8f476d6c21ebacd69ba3ecab25
PRODUCTION_TOUCHED = NO
READY / DONE = NO / NO
DEBUG_TOOL_GATE = GAP_ROUTED
DEBUG_TOOL_GAP_ID = GAP-G8L106-KRM-HUB-CARD-SYNTH
DEBUG_TOOL_GAP_OWNER = G8L-104
DEBUG_TOOL_NOT_USED_DETAIL = Original PC instruction already assigned this admission gap to G104 and prohibited cross-owner changes. This documentation-only handoff retains that routing; canonical registry lacks the ID, so owner reconciliation and registration are still required. No new ownership transfer is claimed.
DEBUG_TOOL_EVIDENCE = exact implementation SHA, source/asset identities, prior layered test evidence and release-policy references in this report.
DEBUG_TOOL_CHECK = FAIL; original PC admission GAP ID absent from current canonical registry; owner must reconcile and rerun before READY.
```

本報告引用的 canonical 規則：專案 AGENTS.md；`docs/project-control/web-production-deployment.md`；`github-first-production-promotion-protocol-v1.md`；`storage-growth-containment-v1.md`；`workline-continuation-template.md`；`baton-governance-protocol-v1.md`。其中歷史 Production 段落不得替代本次 receipt 核對。

## 9. 中控來源整合準備回報，2026-10-06

本節為最新增補，優先於第 1 至 8 節的當時狀態。前八節與原始 checker FAIL 保留於已發布的 `6ce8c4d74fbb21aa7b6a643cf20d80042646fdd8`，不能以本節文件檢查通過宣稱 Hub、Native 或部署已放行。

### 範圍與中控依據

本輪只完成原 G106 來源分支發布、具名檔案差異核對及文件整理，問題等級為正確。驗收：GitHub exact readback、累積差異與直接依賴清楚、六素材及後續部署安排可追溯。修改兩份文件約一百行；不修改四個產品檔案、不重跑既有測試、不建立副本、不操作 Production、Native 或 lease。

依據：`C:/Users/Administrator/Documents/Codex-Research/pc9-backup-migration-20261003/pc9-g31-next-admin-operation-package-20261004.md` 第 2224 行起「PC G106 selected fb4b source preparation dispatch and separate release queue 20261006」。該指派與 RECEIVER_ACK 保留原 G106 source ownership，沒有移轉 G108 Production ownership。

### 已完成的來源發布

- Remote：`https://github.com/amadiz1988-boop/terminal-arpg.git`。
- Ref：`refs/heads/codex/ci824-bbonline-card-effects`。
- 發布前：同名遠端 ref 不存在；本地 clean HEAD 為 `6ce8c4d74fbb21aa7b6a643cf20d80042646fdd8`。
- 已依指派執行一次 nonforce push，成功建立同名分支。
- 隨後 `git ls-remote --heads origin codex/ci824-bbonline-card-effects` 回讀 exact `6ce8c4d74fbb21aa7b6a643cf20d80042646fdd8`。
- 使用者選定 implementation 仍為 `fb4b515d88cd4e8f476d6c21ebacd69ba3ecab25`。6ce8 只增加原交付文件；本節後續文件 checkpoint 另列，沒有再次推送。
- 本批發布差異十檔皆為文字，沒有新增私有 JSON payload、音訊、貼圖或 binary。GitHub 來源可追溯性已成立；正式 release ref 與 final integrated SHA 仍待新部署窗口核定。

### 累積語意差異，禁止只取最後一筆音檔提交

比較參考為 PC 指定 held Web `981ad8061d1fbc8e315c743652ebfc16a24ef4fb`，僅核對四個產品檔案與其直接依賴。它是本輪 metadata reference，不是 G108 結案後已凍結的整合基線。

| 範圍 | 實際差異與整合要求 |
| --- | --- |
| held 981 → c66b763cc3bfcf9c7f200d0902ceb66eb114f812 | 四檔中只有 reveal 有差異，40 行新增／18 行刪除：結果獨立的 7：3 過場、洗牌袋避免只重複得獎卡、MVP 全本池、五種隨機停格、confirmed 結果插入中央目標。其餘三檔該段無差異。 |
| c66 → selected fb4 | effects 新增 220 行；reveal 新增 54／刪除 20；ui 新增 3／刪除 1；CSS 新增 1。接入 BBOnline 音效／WebGL、離框觸發、十五秒與前兩秒最快節奏、定格完成 gate。 |
| held 981 → selected fb4 累計 | 四個產品路徑合計 317 行新增／38 行刪除，含前一列與前置過場規則；只 cherry-pick fb4 會遺失前置實作。 |

四個路徑均位於 `ops/ro-stack/dashboard/`：

| 檔案 | 最終語意 |
| --- | --- |
| card-synthesis-effects.mjs | 新增 BBOnline 原始影格／UV／材質播放；只選 100035／100036；框線原大小、光束 1.45 倍與結束亮度 1.8 倍；選定 650 Hz WAV 單音源、EFF33 一次、30 FPS 為拆包預覽設定。 |
| card-synthesis-reveal.mjs | 保留回執結果權威與 7：3／五種動作；輪轉約十五秒、跨框觸發聲音、每條框光與結束光芒生命週期、全部結束光芒及 EFF33 完成後再等一秒展示；最多八條。 |
| card-synthesis-ui.mjs | 引入 effects；打開服務時準備素材，既有確認點擊時解鎖音效；交易仍走現有 controller。 |
| card-synthesis-ui.css | 只新增 .csr-bb-effects 覆蓋層定位與 pointer-events:none，保留原介面。 |

直接依賴 `service-entry.mjs`、`card-synthesis-session.mjs`、`card-synthesis-contract.mjs`、`krm-frozen-shared.mjs`、`card-synthesis-pools.json`，以及 session 使用的 `refine-contract.mjs`，在 held 981 與 selected fb4 間皆無內容差異。本輪沒有將它們列為新的修改需求。held 981 的 `ops/ro-stack/dashboard.mjs:11522` 已有 GET `/api/card_synthesis`；入口使用 CARD_SYNTHESIS、controller 使用既有 receipt/readback。這些存在性與 diff 證據不證明目前 live admission 已通過。

卡圖仍經 `window.roAssetResolver.resolveItemAsset`，只採 verified card-art webPath，沿用四槽按需載入及結果優先。新 BB 素材 URL 為 `/ro/client/effects/bbonline-card-synthesis/`。整合 owner 需在 G108 最終 accepted baseline 上保留這些直接依賴及既有服務能力，不能把舊分支整體覆蓋 canonical。

### 私有素材與來源引用

六個 payload 的 exact relative path／bytes／SHA256 完整表見本報告第 3 節，凍結來源為已發布 6ce8。此次逐項引用該表，沒有重新 hash 整份庫或複製素材。總範圍為 assets.json、選定 EFF32 WAV、EFF33.MP3 與三張指定 PNG；不新增試聽版本。

來源證據：`D:/BBOnline-extracted/card-synthesis/README.txt`、同根 `index.html` 與 `animation-data/`；選定 WAV 的原始輸入、處理方式、analysis.json／analyze.py 與 hash 見第 3 節。這證明拆包與處理來源，未證明公開散布授權或正式私有素材准入。素材 owner 仍需填准入 receipt／manifest／MIME／candidate 與 preimage hashes／回復契約。原 card-art manifest 也沿第 3 節引用，沒有重新盤點卡圖。

### 現行 Native／Hub 待核對欄位

PC 最新接受的 Native source 為 `0695955e2f1f532ab45dbf4f153fdebea13e436f`，Native COMPLETE receipt 為 `031854`；現行工具組依 PC 指定 `45fd/d397`。本輪引用 PC durable record，未重新操作 Native 或驗證 live binary。第 2、5 節的 ce5、ed87、工作目錄 HEAD 與舊 null authority JSON 僅保留為歷史觀察，不再作本輪當前准入基線。

需由 PC 指定的准入 owner 以已接受 exact receipt 或 provider 恢復後的 bounded check 回覆以下欄位，尚未核定者保持 UNVERIFIED，不預設需要再改 Native：

| 精確欄位／符號 | 本次待補證據 |
| --- | --- |
| Hub identity 中的 G8L_HubCardSynth | current-schema identity 是否已准入該 NPC，附 schema／source SHA／receipt。 |
| PersistentAgentServiceNpcAllowlist | 是否包含 G8L_HubCardSynth；保留 Merchant／Refine／Storage，無 wildcard 擴權。 |
| Native pin 與 identity 配對 | 是否綁定 accepted 0695955e2f1f532ab45dbf4f153fdebea13e436f 與 COMPLETE 031854；核對原升階／批量／冪等回執契約所需相依。 |
| 受影響驗證與工具身分 | exact affected-test receipt 及現行 45fd/d397 對應；不把舊 gap 自動等同尚待實作功能。 |

原歷史 gap identifier、owner、checker FAIL 及建議欄位保留於第 5、8 節與已發布 6ce8。本輪沒有登記新 gap、修改共用 registry 或改判其 runtime 准入。PC 記錄 G104 provider HTTP402，依指派沒有再次訊息、重試或更換模型。

### 已安排的後續窗口與驗收

PC 暫定順序：**G108 terminal closure → 新窗口 G111 → G106 → G105**。新部署窗口 owner、時間及最終 Web baseline 尚未指派／凍結。G106 不插入執行中的 G108 packet，不取得該 lease。source preparation 完成不等於 Parent DONE 或 release READY。

後續負責者依第 6、7 節執行：從 G108 結案後 final accepted baseline 移入上述累積語意差異，補四項 split decision 及必要相依核對，准入六個私有 payload，建立 exact manifest／preimage／rollback，完成唯讀 precheck，取得新窗口部署授權後才由單一 owner 執行。新副本前須完成 capacity guard。這次 provisionally 為 Web＋assets；Native、SQL、設定是否另有必要變更，交新 owner 依 final baseline 明列決定，本報告不自動授權。

沿用第 4 節 effects 6、reveal 14、loader 5 與普通池 Browser 14998 ms 證據，沒有重跑或升格為正式服 PASS。舊完整 Web suite 斷言 FAIL 保留。新整合候選需完成受影響測試與 TEST_PLAYER 三池、升階、批量、跳過、重試冪等及桌面／手機聲光驗收；實機 iOS、弱網表現仍未驗證。Native 已接受且未變動證據可依原契約重用。

Review 處置：remote ref 缺失已 FIX_MINIMAL，一次發布及 exact readback 完成；Hub identity／素材准入／新 release baseline 列 RETURN_TO_USER，接收者為 PC owner disposition；既有 runtime source 與無變動測試列 NO_FIX，保留使用者選定版及原證據。本輪到文件交付與 PC 收件為止。

### 本次文件準備檢查範圍

以下獨立區塊僅檢查本輪 source-preparation 文件工作。以原樣區塊經 stdin 執行 canonical checker；其結果不取代前八節原始報告 FAIL，不代表 Hub admission 或產品驗收通過。

<!-- SOURCE_PREPARATION_CHECK_BEGIN -->
WORKLINE_ID = G8L-106 / SELECTED_SOURCE_PREPARATION
CURRENT_PHASE = SOURCE_PREPARATION_RETURN_PENDING_PC_ACK
SELECTED_IMPLEMENTATION_SHA = fb4b515d88cd4e8f476d6c21ebacd69ba3ecab25
GITHUB_REMOTE_EXACT = PASS 6ce8c4d74fbb21aa7b6a643cf20d80042646fdd8 refs/heads/codex/ci824-bbonline-card-effects
SOURCE_PREPARATION = COMPLETE; original owner retained
ORIGINAL_HANDOFF_CHECK = FAIL preserved at published 6ce8 report sections 5 and 8
RUNTIME_ADMISSION = UNVERIFIED; requires owner receipt, not waived by document classification
TESTS = prior 6 effects / 14 reveal / 5 loader reused; no rerun
PRODUCTION_TOUCHED = NO
LEASE_ACQUIRED = NO
READY / DONE = NO / NO
DEBUG_TOOL_GATE = NOT_USED
DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE
DEBUG_TOOL_NOT_USED_DETAIL = This bounded continuation publishes the already accepted source checkpoint and records exact path diffs, asset references and later release ordering; no runtime or control-flow code changed.
DEBUG_TOOL_EVIDENCE = Section 9 records one nonforce push with exact remote readback, held981/c66/fb4 named-path comparisons, six unchanged private payload references and PC durable dispatch at line2224. Prior runtime acceptance remains separate.
DEBUG_TOOL_CHECK = PASS sha256:59b9803ca6eaa181
<!-- SOURCE_PREPARATION_CHECK_END -->

重現方法：讀取本檔 SOURCE_PREPARATION_CHECK_BEGIN／END 兩個註解之間的原樣文字，以 stdin 傳給 canonical `scripts/check-debug-tool-evidence.mjs --report - --final`。本節以外內容不在此區塊摘要範圍，完整舊報告的 FAIL 維持原判，不宣稱整份文件已改判 PASS。
