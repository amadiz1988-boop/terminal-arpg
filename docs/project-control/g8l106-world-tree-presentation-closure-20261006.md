# CI-824-TW｜G8L-106 世界樹服務呈現定稿（卡片合成＋女武神轉職＋全域音量）結案與部署安排

核對時間：2026-10-06，Asia/Taipei。
本報告取代 `g8l106-card-alchemist-closure-20261006.md` 作為本工作線的最新交付，供 Project Control 收件、整合與排程部署。前兩份報告（`g8l106-selected-release-handoff-20261006.md`、`g8l106-card-alchemist-closure-20261006.md`）的 BBOnline 素材、卡圖 manifest、Native 依據、驗收矩陣與回復規則仍有效；本報告列出完整範圍、新增差異與部署工作表。

~~~text
WORKLINE_ID = G8L-106 / CARD_ECONOMY_V1 / WORLD_TREE_SERVICE_PRESENTATION
CURRENT_PHASE = USER_ACCEPTED_LOCAL_PREVIEW / RELEASE_PREPARATION_PENDING
USER_SELECTED_VERSION = YES（使用者逐項確認後交付中控部署）
IMPLEMENTATION_SHA = 93dbeeb4b89bbe5c4445ecd8f6f6a6fc62a86161
SUPERSEDES = 2f82a877028d53595e3b721cfe9f579c911a30c3（前份結案）
BRANCH = codex/ci824-bbonline-card-effects（本機）
REMOTE_BRANCH_HEAD = 6ce8c4d74fbb21aa7b6a643cf20d80042646fdd8（本機領先 22 個產品 commits＋本報告，未 push）
SOURCE_TREE = CLEAN（tracked）
PRIVATE_ASSETS_NEW_SINCE_LAST_REPORT = 12（女武神 5 影片＋5 poster＋1 BGM，卡片合成 1 BGM）
PRIVATE_ASSETS_TOTAL_FOR_THIS_SCOPE = 前份 BBOnline 6 檔＋卡圖 manifest＋五疼遊戲 2 檔＋本次 12 檔
NATIVE_CHANGED = NO
TRANSACTION_LOGIC_CHANGED = NO
G104_CURRENT_ADMISSION = NOT_REVERIFIED
PRIVATE_RELEASE_ASSET_ADMISSION = PENDING
PRODUCTION_STATE = NOT_INSPECTED
DEPLOYMENT = NOT_RUN / LEASE_ACQUIRED = NO / CANONICAL_REFS_MOVED = NO / PRODUCTION_TOUCHED = NO
PROJECT_CONTROL_ACK = NOT_RECEIVED
READY / DONE = NO / NO（待 PC 整合、准入、部署與 TEST_PLAYER 驗收）
NEXT_ACTION = PC 收件；指派 source integrator、asset owner、單一 release owner；依第 7 節排程
~~~

## 1. 交付範圍總覽

全部為 Player Web 呈現層。交易、卡池、費用、升階機率、回執、冪等、轉職規則、背包核對均未改；動畫或音樂完成不代表交易成功，結果仍以 Native receipt 與 readback 為準。

| 區塊 | 定稿行為 | 主要檔案 |
| --- | --- | --- |
| 卡片合成拉霸 | 三卡寬、去模糊、15 秒節奏、五種停格、7:3 過場、650 Hz 過卡音、EFF33 結束、粒子 v7（右吸左噴漏斗） | card-synthesis-reveal/effects/particle-preview/ui |
| 卡片合成師「五疼遊戲」 | 8 秒影片（待機＋震撼）、右上 banner、六句台詞自嘴部飛向玩家、開啟與關閉結果時震撼 | card-alchemist-film.mjs/.css |
| 卡片合成背景音樂 | 使用者提供「五疼遊戲.mp3」，4 秒淡入（寫入檔案），循環，拉霸期間降至 36% | card-alchemist-film.mjs、service-audio.mjs |
| 卡片合成版面 | 桌機：視窗靠左依內容高度、影片鋪滿；手機：上方 240px 影片＋視窗緊接、背景 poster，無空白；副標「五疼遊戲」 | card-alchemist-film.css |
| 女武神轉職 | 五款原創（青龍、白虎、朱雀、玄武、麒麟），每次開啟隨機且不與上次相同，8 秒影片含守護獸與主題色特效，banner「轉職導師／女武神／款式」，開啟與轉職成功時震撼 | valkyrie-film.mjs/.css、job-change-ui.mjs |
| 女武神主題色 UI | 標題列、選中職業、轉職鈕、確認對話框、款式名依款式變色；液態玻璃 | valkyrie-film.css |
| 轉職背景音樂 | 使用者提供「轉職BGM.mp3」，首次播放程式淡入 2 秒，循環 | valkyrie-film.mjs |
| 轉職手機版 | 女武神直式影片 min(62vh, 460px)，視窗上疊 96px | valkyrie-film.css |
| 全域總音量 | 喇叭按鈕：第一次點展開總音量條（0–100%），開啟時再點＝全域靜音／取消；新偏好 `masterVolume`（預設 100）乘到地圖 BGM、戰鬥／技能音效、服務影片、人聲、服務音樂、合成音效；隨帳號偏好保存 | audio-prefs.mjs、service-audio.mjs/.css、app.js |
| 服務音樂接管 | 卡片合成、轉職開啟時暫停地圖 BGM，離開恢復 | app.js（`setServiceMusicActive`） |
| 縮小鈕 | 所有世界樹服務視窗關閉鈕左側；縮成標題列以觀看背景；精煉保留鍛造畫面 | service-audio.mjs（minimizeButton）、krm-frozen-shared.mjs |
| 統一喇叭 | 商人、倉庫、精煉原 `forgeSoundToggle` 改為同一喇叭（影片／人聲跟隨總音量與全域靜音）；一般世界樹服務亦加喇叭 | krm-frozen-shared.mjs、world-tree/ui.mjs |

## 2. Source 身分

本機分支 `codex/ci824-bbonline-card-effects`，HEAD `93dbeeb4b89bbe5c4445ecd8f6f6a6fc62a86161`，tracked clean。remote 仍為 `6ce8c4d7`。

前份結案（`2f82a877`／報告 `5442fd76`）之後新增：

~~~text
93dbeeb4 Give the Valkyrie film most of the phone job change screen
6b1b0a82 Fit the card synthesis window to its content like the Kafra film layout
17ca508f Make the World Tree speaker a master volume bar with tap-to-mute
287f1c54 Share a global volume panel and minimize button across World Tree services
aab5c677 Add the job change background music to the Valkyrie scene
754cf0f2 Add the 五疼遊戲 background music to card synthesis
1561b46c Theme the Valkyries as the Four Symbols and Qilin with per-theme glass accents
348ed165 Add rotating Valkyrie job change films with liquid glass UI
~~~

相對 `2f82a877` 的產品檔差異（`git diff --stat 2f82a877..93dbeeb4 -- ops scripts`，15 檔 +437／−41）：

| 檔案 | 性質 |
| --- | --- |
| `audio-prefs.mjs`（新） | 全域音量偏好讀寫、`masterGain`、`applySoundVolume` |
| `service-audio.mjs`／`.css`（新） | 服務音樂、喇叭總音量條、縮小鈕 |
| `valkyrie-film.mjs`／`.css`（新） | 女武神影片、輪換、banner、主題色、轉職 BGM、手機版 |
| `app.js` | `masterVolume` 預設與倍率、`window.roAudio`、`ro-audio-change` 事件、`setServiceMusicActive` |
| `krm-frozen-shared.mjs` | `roWindow` 加縮小鈕；`forgeSoundToggle` 改用共用喇叭；`forgeVolume` 乘總音量 |
| `card-alchemist-film.mjs`／`.css` | BGM、版面、台詞起點換算 |
| `card-synthesis-effects.mjs` | 過卡／結束音效依全域音量 |
| `card-synthesis-ui.mjs` | 副標「五疼遊戲」 |
| `job-change-ui.mjs` | 掛載女武神、成功時震撼 |
| `world-tree/ui.mjs` | 一般世界樹服務加喇叭 |
| `index.html` | 新增 `valkyrie-film.css?v=valkyrie-v1`、`service-audio.css?v=service-audio-v1` |
| `scripts/card-synthesis-browser-fixture.mjs` | 僅本機 fixture（提供 BGM 檔、Range）；不得部署 |

前份報告第 2 節所列（粒子、五疼遊戲影片、液態玻璃）同時仍在本範圍。integrator 需依整合基線統一 `index.html` 與各 CSS／JS 的 cache 版本字串，並保留服務入口、controller、contract、卡池設定與 resolver 依賴閉包。

## 3. 私有素材（不進 Git）

### 3.1 本次新增

| Web 路徑 | 私有來源 | bytes | SHA256 |
| --- | --- | --- | --- |
| `/assets/ui-themes/card-alchemist/wuteng-bgm.mp3` | `Pictures/ROIMG/card-alchemist/WUTENG_FILM/films/wuteng-bgm.mp3` | 11217649 | `de88b1122115df445bed91a5f7fbef8c3e9ff8ad4ccf34cc5c8c31e1aa41d172` |
| `/assets/ui-themes/valkyrie/valkyrie-bgm.mp3` | `Pictures/ROIMG/valkyrie/VALKYRIE_FILM/films/valkyrie-bgm.mp3` | 1180359 | `b35ca8c0a385d5f57daefd33b7bd7cd3159cf8d81e35a40fb286bcf69b41ed05` |
| `/assets/ui-themes/valkyrie/valkyrie-v1.mp4`（青龍） | `.../VALKYRIE_FILM/films/` | 1841404 | `956202c524dc8e934145c988eef23949afa7a82df23459c9097d39b3c00885a0` |
| `/assets/ui-themes/valkyrie/valkyrie-v1-poster.jpg` | 同上 | 219050 | `7524939d6762e331b1c528ec4aedbc316926d9c32e861ec7719818b4eb8bb868` |
| `/assets/ui-themes/valkyrie/valkyrie-v2.mp4`（白虎） | 同上 | 1910237 | `5f992c7df7b25923cd48115ef1c864f776bcb19d93e43de98da60fbcafb543d3` |
| `/assets/ui-themes/valkyrie/valkyrie-v2-poster.jpg` | 同上 | 223181 | `c30691b8cd34d12620954d7f5a888c376cacb6298b6090859f391ce1204fbc30` |
| `/assets/ui-themes/valkyrie/valkyrie-v3.mp4`（朱雀） | 同上 | 1927553 | `35c66aab8895db1101edf49bfd46aabb75cc492577c47cf6fb9e55a43c8290a4` |
| `/assets/ui-themes/valkyrie/valkyrie-v3-poster.jpg` | 同上 | 215695 | `718ce485b6998f6a56d4bedb4b73a88f0134eb99aa6386f67dcaa853f38453e5` |
| `/assets/ui-themes/valkyrie/valkyrie-v4.mp4`（玄武） | 同上 | 1929567 | `79c51e7954c2ff847fab7ee033077bc5a0f1035d07025d7f11349b68683293b2` |
| `/assets/ui-themes/valkyrie/valkyrie-v4-poster.jpg` | 同上 | 203858 | `fa1470c5cffda27ee7182b40ced7922066a546836d2e18783a316433c646a31f` |
| `/assets/ui-themes/valkyrie/valkyrie-v5.mp4`（麒麟） | 同上 | 1994558 | `7a7932bedf0ccf2dc3477d5214f0b2844bdded51216a7718031543ba0ace0c51` |
| `/assets/ui-themes/valkyrie/valkyrie-v5-poster.jpg` | 同上 | 216258 | `733bfedd10108054847ad0847176acc2aec78163af04af5519a73bf76a4ceb62` |

`films/sheet-v3.jpg` 為檢視用接觸表，不部署。

### 3.2 沿用（前份報告）

- `/assets/ui-themes/card-alchemist/wuteng-loop.mp4`（1984328，`8b855411…3c00e`）、`wuteng-poster.jpg`（188454，`23e0ff8b…32703`）。
- BBOnline 六檔與卡圖 manifest `index632-private-admission.json`（SHA256 `e615ce95…cff1`）。

### 3.3 規格與來源

- 影片：H.264 1280×720、30 fps、8 秒、無音軌；poster 為第一格 JPEG。需支援 Range（206）的 Dashboard 媒體路由，否則開場不能直接跳到震撼段。
- 背景音樂：MP3 128 kbps／44.1 kHz。原檔未改：`Pictures/ROIMG/五疼遊戲.mp3`（11:41，SHA256 `296f46c6d24a15d90f4e6513702238a88ca1e9f65b5a7c6dbeb60810e3c5f438`），`Pictures/ROIMG/轉職BGM.mp3`（1:13.75，SHA256 `56371968e6bfcee932514117a489141d7ac99884bb2780882e37b078083c3435`）；均為使用者提供，授權由使用者確認。
- 女武神 provenance：使用者提供五張授權圖作為起點；依使用者要求為避免近似原圖，定稿五款改以文字設定重新圖像生成（原創四神＋麒麟），待機畫格未引用原圖；greet／shock 由各自待機畫格衍生。本機 `VALKYRIE_FILM/film.py` 以 `VALK_THEME` 主題色參數合成。舊版五款畫格保留於 `frames-v1-original`，不部署。
- 素材 owner 須依既有私有素材契約登錄 manifest（exact path、SHA256、bytes、尺寸、provenance），以 materializer `--check` 驗證；不得直接複製到 Production。

## 4. 驗證結果

| 項目 | 結果 | 說明 |
| --- | --- | --- |
| `test-card-synthesis-reveal.mjs` | PASS 14/14 | HEAD 前最後一次產品變更後重跑 |
| `test-card-synthesis-effects.mjs` | PASS 6/6 | 同上 |
| `test-job-change-service.mjs` | PASS 23/23 | `93dbeeb4` 重跑 |
| `test-world-tree-service-core.mjs` | PASS 19/19 | `17ca508f` 重跑 |
| `test-card-synthesis-web.mjs` | FAIL（既有） | 斷言期待 `bulk.hidden`，`a9bdbafc` 起為 `rowA.hidden`；本批未觸及，integrator 更新斷言 |
| 卡片合成隔離 Browser（1440／390） | PASS（ISOLATED_ONLY） | 影片、飛字、BGM 播放與拉霸降音、總音量 40% 時音樂 0.14→0.056、靜音／取消、縮小／還原、版面無空白、無水平溢出、console error 0 |
| 普通池極限 | PASS（ISOLATED_ONLY） | 「最多」＝50 次、250 張、500,000 Zeny；拉霸 8 條雙欄；結果逐張大圖、可略過剩下 49 張 |
| 女武神轉職隔離 Browser（1440／390） | PASS（ISOLATED_ONLY） | 五款逐一、連開不相鄰重複、主題色 UI、確認與成功震撼、BGM 淡入（0.6 秒 0.039→3.2 秒 0.134）、手機直式影片 460px、縮小、無錯誤 |
| 商人／倉庫／精煉新喇叭與縮小鈕 | NOT_RUN | 本機 fixture 無其 read model；需完整環境 Browser |
| Native／經濟測試 | NOT_RERUN | 未改 |
| 實機 iOS、弱網首開 | NOT_MEASURED | 卡片合成首開約 2 MB 影片＋11 MB BGM（串流）；轉職約 2 MB 影片＋1.2 MB BGM |
| Production／live／TEST_PLAYER | NOT_RUN | 無部署、無租約 |

## 5. 已知問題與待決產品項

| 項目 | 現況 | 建議 |
| --- | --- | --- |
| 手機拉霸提示 | 50 次時手機只顯示「結果已核對，點擊畫面可跳過」，未顯示「共 50 張，顯示其中 8 條」 | 待使用者同意後補上（小修，不阻擋部署） |
| 50 張結果總覽 | 只能逐張或全部略過 | 待使用者決定是否加縮圖總覽頁 |
| 五疼遊戲震撼畫格 | 握卡手指略似穿過卡片；使用者已接受 | 需要時只重生 `shock.png` 並重跑 `film.py` |
| 卡片合成 BGM 大小 | 11 MB（11:41 長曲） | 若首開頻寬受限，可另議裁短或降碼率 |
| 總音量對既有服務的影響 | `masterVolume` 預設 100，不改變現有使用者聽感；舊帳號偏好無此欄位時視為 100 | 部署後 TEST_PLAYER 驗證地圖 BGM、戰鬥音效、商人／倉庫／精煉聲音 |

## 6. 部署前阻擋與 owner

前兩份報告第 5 節全部仍適用：G104 Hub admission（`G8L_HubCardSynth`、`PersistentAgentServiceNpcAllowlist`、exact Native SHA）、gap registry 一致性、release source 與 GitHub provenance、Native 升階／批量／冪等支援、私有素材准入、部署 owner／窗口。本版新增或更新：

| 阻擋 | 現況 | 需要 |
| --- | --- | --- |
| Source 發布 | 本版 commits 只在本機 | PC 指派 source publication，或 integrator 直接整合 `93dbeeb4` |
| 新私有素材 | 12 檔未進 manifest | Asset owner 登錄第 3.1 節全部，驗證 Range 媒體路由 |
| 共用模組影響面 | `krm-frozen-shared.mjs`、`app.js` 被商人／倉庫／精煉／地圖使用 | integrator 跑既有 KRM、商人、倉庫、精煉測試與 Browser；本窗未在完整環境驗證 |
| 既有 web 測試斷言 | `test-card-synthesis-web.mjs` FAIL | integrator 更新 |
| Authority 文件 | `production-release-authority.json` SHA256 `88a16fb8f2ed547e1fcdb2ef8e0f872ec27990694558e61cac00c272c2effeb0`，與首份報告記錄不同 | PC／release owner 核對 |

## 7. 中控部署工作表

| 階段 | 負責 | 工作 | 放行證據 |
| --- | --- | --- | --- |
| A 收件與基線 | PC | 記錄選定 `93dbeeb4`（supersede `2f82a877`／`fb4b515d`）；核對 owner、accepted Web／Native SHA、Production receipt、G104、authority 文件 | durable 收件與 release owner 指派 |
| B 來源整合 | integrator | 移入第 2 節產品檔與前份範圍；排除 fixture；統一 cache 版本；更新 web 測試斷言；跑 KRM／商人／倉庫／精煉既有測試 | clean release SHA、GitHub provenance、bounded tests PASS |
| C Native／Hub 准入 | G104／Native owner | 依首份報告第 5 節；本版不改 Native | current-schema identity、准入與受影響測試 PASS |
| D 私有素材 | Asset owner | 前份 BBOnline 6＋卡圖 manifest＋五疼遊戲 2＋本次 12 檔；manifest 與回復資料 | 私有素材 gate、MIME／hash／Range PASS |
| E 只讀 Precheck | 單一 release owner | release ref、capability superset、Production drift、健康；`deploy-dashboard-manifest.ps1` Precheck | 全部 PASS，否則 HOLD |
| F 受控部署 | 單一 release owner | 依 lease 與 manifest 部署 Web；Dashboard 只由 `dashboard-service.ps1` 管理；不重啟 rAthena | deploy receipt、hashes、單一 Dashboard、Native PIDs 不變 |
| G 玩家驗收 | TEST_PLAYER＋PC | 首份第 7 節＋前份第 7 節＋下節；必要時整組 rollback | Browser／live PASS 或回復證據；PC durable disposition |

B、C、D 的唯讀準備可在無碰撞時並行；E 需 B、C、D 成立；F 需 E 與部署授權。新 build、worktree、備份或大量 fixture 副本前，依 `storage-growth-containment-v1.md` 執行 `storage-budget-guard.mjs --plan`。

## 8. 新增驗收項（桌機與手機各一次）

1. 卡片合成：右上 banner「卡片合成師／五疼遊戲」、視窗副標「五疼遊戲」；桌機視窗依內容高度、手機影片條＋視窗無空白；BGM 開場 4 秒淡入，拉霸期間變小。
2. 普通池「最多」：50 次（依持卡與 Zeny），確認視窗列出用量；拉霸 8 條；結果可逐張與略過。
3. 女武神：連開多次五款輪換且不相鄰重複；banner 款式名與 UI 主題色一致；開啟與轉職成功各震撼一次；BGM 首次淡入。手機女武神影片佔大半畫面、視窗疊於下緣。
4. 喇叭（所有世界樹服務，含商人、倉庫、精煉）：第一次點出現總音量條；調整後地圖 BGM、戰鬥音效、服務聲音同步變大小；開啟狀態再點喇叭為全域靜音並顯示紅色斜線；點外部收起；重整後設定保留（帳號偏好）。系統設定頁音樂／音效比例不受影響。
5. 縮小鈕（所有世界樹服務）：位於關閉鈕左側；縮成標題列、再點展開；精煉縮小時保留鍛造畫面。
6. 服務音樂接管：進卡片合成或轉職時地圖 BGM 停止，離開後恢復，無兩首同時播放。
7. 素材：第 3 節所有檔 hash／MIME 正確、影片 Range 206；素材缺失時 poster 或底色可用，交易不受影響。

回復：依該 release saved manifest 與 receipt 整組回復，不單獨換回個別 JS／CSS／影片／音檔；已確認的 Native 交易不因 UI 回復逆轉。帳號偏好中新增的 `masterVolume` 欄位在回復後會被舊版忽略，不需清除。

## 9. 停止點

本窗已完成使用者確認的 source、私有素材、隔離 Browser 驗證與本報告。未 push、未部署、未重啟服務、未取得租約、未移動 canonical refs、未修改 Native 或其他 owner 工具。第 5 節兩項小修待使用者決定。等待 PC 收件與指派；Parent READY／DONE = NO。
