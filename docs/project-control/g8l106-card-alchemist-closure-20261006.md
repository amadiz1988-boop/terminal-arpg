# CI-824-TW｜G8L-106 卡片合成定稿（粒子 v7＋五疼遊戲卡片合成師）結案與部署安排

核對時間：2026-10-06，Asia/Taipei。
本報告供 Project Control 收件、整合與安排部署。使用者已表示「就先用這個版本吧」，定稿本機 Demo 所示版本。前一份交付 `g8l106-selected-release-handoff-20261006.md`（選定 `fb4b515d`）的素材、Native 依據、驗收矩陣與回復規則仍有效，本報告只列出 superseding 的選定版本與新增差異。

~~~text
WORKLINE_ID = G8L-106 / CARD_ECONOMY_V1 / CARD_SYNTHESIS_PRESENTATION
CURRENT_PHASE = USER_FINALIZED_LOCAL_PREVIEW / RELEASE_PREPARATION_PENDING
USER_SELECTED_VERSION = YES（2026-10-06「就先用這個版本吧」）
SUPERSEDES_SELECTION = fb4b515d88cd4e8f476d6c21ebacd69ba3ecab25
IMPLEMENTATION_SHA = 2f82a877028d53595e3b721cfe9f579c911a30c3
BRANCH = codex/ci824-bbonline-card-effects（本機）
REMOTE_BRANCH_HEAD = 6ce8c4d74fbb21aa7b6a643cf20d80042646fdd8（本版領先 12 commits，未 push）
SOURCE_TREE = CLEAN（tracked）
NEW_PRIVATE_ASSETS = 2（五疼遊戲影片與 poster，未進 Git）
G104_CURRENT_ADMISSION = NOT_REVERIFIED
PRIVATE_RELEASE_ASSET_ADMISSION = PENDING
PRODUCTION_STATE = NOT_INSPECTED
DEPLOYMENT = NOT_RUN
LEASE_ACQUIRED = NO
CANONICAL_REFS_MOVED = NO
PRODUCTION_TOUCHED = NO
PROJECT_CONTROL_ACK = NOT_RECEIVED
READY / DONE = NO / NO（待 PC 整合、准入與部署後 TEST_PLAYER 驗收）
NEXT_ACTION = PC 收件，指定 source integrator、asset owner 與單一 release owner，依第 6 節執行
~~~

## 1. 定稿內容（相對 fb4b515d 的新增）

| 項目 | 定稿行為 |
| --- | --- |
| 拉霸可視寬度 | 單列只顯示前中後三張卡；卡片大小、十五秒節奏、五種停格動作、7:3 過場、650 Hz 音效、結束光芒與 EFF33 不變 |
| 去除模糊 | 移除高速段 `blur` 濾鏡，全程清楚卡圖 |
| 拉霸邊緣粒子 v7 | 右側：框外鬆散漂移、可往外飄，近框旋轉掙扎，越過內側區塊約 0.22 秒吸回卡上；左側：沿卡片左緣直邊快速密集噴出、減速變稀、緩慢飄散淡出。兩側漏斗形，卡邊 1 倍、最外約 4 倍卡高（實測可見帶寬 3.83–4.81 倍）。粒子取卡圖原色，只使用已解碼卡圖，不額外下載。單列約 1,150–1,250 粒，最多 8 條、每側預算遞減，定格／展示大圖後移除 |
| 卡片合成師「五疼遊戲」 | 服務背景 8 秒影片：0–5 秒待機與開罵招呼循環，5–8 秒甩 MVP 卡震撼（白閃、紫色光束、真 RO MVP 卡圖與眼睛卡背噴散、畫面震動） |
| Banner | 右上液態玻璃 banner：「卡片合成師／五疼遊戲」 |
| 台詞 | 六句（卡片打到就是要合成／不要跟我說難合／我不可能合不到／非洲人才用買的／機率是三小／林北歐洲人合一次就中）。震撼時自角色嘴部依序噴出，放大飛向玩家後模糊淡出，間隔 0.34 秒，末句金字較大較慢；待機開罵時輪播一句。文字層不可點擊，不遮擋操作 |
| 觸發時機 | 開啟服務、關閉合成結果後各一次震撼 |
| 液態玻璃視窗 | 只作用於卡片合成師場景：22px 圓角、26px 背景模糊、亮邊、膠囊標題列、玻璃卡池切換／卡片列／按鈕／工作列，選中頁籤藍字；其他服務維持 Game UI Glass V1 |
| 版面 | 寬於 520px：視窗靠左、角色在右；手機：角色在上、視窗在下 |

交易、卡池、費用、升階機率、回執、冪等、背包核對全部未改；以上皆為呈現層，不讀寫合成狀態。動畫完成不代表交易成功，結果仍以 Native receipt 為準。

## 2. Source 身分與差異

本機分支 `codex/ci824-bbonline-card-effects`，HEAD `2f82a877028d53595e3b721cfe9f579c911a30c3`，tracked clean。相對 remote `6ce8c4d7` 新增 12 commits：

~~~text
2f82a877 Mount the selected reel particles and give the alchemist window liquid glass
92ab1698 Fly the 五疼遊戲 rant lines from his mouth toward the player
d052263d Add the 五疼遊戲 card alchemist film stage to card synthesis
505c8322 Double the reel particle funnel mouth
a7fab74d Shape reel particle bands as funnels toward the card edges
1c069254 Pull and eject reel particles along the whole card edge
080896b4 Model reel particles as a black-hole pull and an ejection burst
3f95bf0a Let reel particles drift beside the frame and snap into the card
73812c68 Remove reel motion blur and widen the card particle preview
11398fe4 Add an optional card-colored particle reel preview
bf4a6bbb Preview a three-card-wide synthesis reel
9cf2f6fd Record G106 source publication and post-G108 integration preparation
~~~

相對選定版 `fb4b515d` 的產品檔差異（`git diff --stat fb4b515d..2f82a877 -- ops scripts`）：

| 檔案 | 性質 |
| --- | --- |
| `ops/ro-stack/dashboard/card-alchemist-film.mjs`（新） | 影片、banner、台詞飛行與震撼觸發；純呈現 |
| `ops/ro-stack/dashboard/card-alchemist-film.css`（新） | 場景版面、banner、飛字、液態玻璃視窗 |
| `ops/ro-stack/dashboard/card-synthesis-particle-preview.mjs`（新） | 拉霸邊緣粒子 v7，由 UI 每個場景掛載並釋放 |
| `ops/ro-stack/dashboard/card-synthesis-ui.mjs` | 掛載影片與粒子，結果關閉後觸發震撼，dispose 釋放 |
| `ops/ro-stack/dashboard/card-synthesis-reveal.mjs` | 移除 blur 濾鏡（1 行） |
| `ops/ro-stack/dashboard/card-synthesis-ui.css` | 三卡寬拉霸 |
| `ops/ro-stack/dashboard/index.html` | 新增 `/card-alchemist-film.css?v=card-alchemist-wuteng-v1` |
| `scripts/card-synthesis-browser-fixture.mjs` | 僅本機 fixture：提供兩個影片檔（含 Range）；不得部署成玩家服務 |

`index.html` 與 `card-synthesis-ui.mjs` 的 cache 版本字串由 integrator 依整合基線統一調整。四個 Dashboard 模組之外仍須保留前份報告所列服務入口、controller、contract、卡池設定與 resolver 的依賴閉包。

## 3. 私有素材

前份報告第 3 節的 BBOnline 六檔與卡圖 manifest 不變。本版新增兩個 Web 素材：

| Web 路徑 | 私有來源 | bytes | SHA256 |
| --- | --- | --- | --- |
| `/assets/ui-themes/card-alchemist/wuteng-loop.mp4` | `C:/Users/Administrator/Pictures/ROIMG/card-alchemist/WUTENG_FILM/films/wuteng-loop.mp4` | 1984328 | `8b855411de3b20dd0a83a3bd7674f4c0db0b80b4a1ab6a88945fa9ed5da3c00e` |
| `/assets/ui-themes/card-alchemist/wuteng-poster.jpg` | `.../WUTENG_FILM/films/wuteng-poster.jpg` | 188454 | `23e0ff8b215e87a15ea178650c6fce1a3579f7722023755059bea50328432703` |

影片規格：H.264 1280×720、30 fps、8 秒、無音軌，需以支援 Range 的 Dashboard 媒體路由提供（既有 `service-entry-media-http.mjs` 能力，部署時核對 206 回應，否則開場會從 0 秒播放而非直接進震撼段）。

可重製來源（不部署）：

| 檔案 | bytes | SHA256 |
| --- | --- | --- |
| `WUTENG_FILM/frames/idle.png` | 2224894 | `44a0fdd57096e32a0b211166d5a1701f312637c03cf0d7b0e177c54221c478cf` |
| `WUTENG_FILM/frames/greet.png` | 2282186 | `84ffbf533b92b51cb3d446d4999c2f8b5b8d8509884eb365268550ab0862fb82` |
| `WUTENG_FILM/frames/shock.png` | 2555607 | `97ce72475ba6423140073e2ab9f59622be702a6f8e0e463fa1c695c5599fb743` |
| `WUTENG_FILM/film.py` | 5724 | `af009476eb9fb829b9a44def170342d48e3e51089031551139144e14ce5b123f` |

`WUTENG_FILM/frames/mvp/` 為 12 張既有私有 MVP 卡圖副本（取自 index632 卡圖候選），供合成時貼在噴出卡片上。重製指令：`python film.py frames/idle.png frames/greet.png frames/shock.png films/wuteng-loop.mp4 films/wuteng-poster.jpg`（需 numpy、opencv、imageio_ffmpeg）。

Provenance：AI 圖像生成的諷刺（parody）角色畫格，依使用者提供的四張參考圖（圖1 臉部與白色內衣、圖2/3 髮型與服飾配件、圖4 眼睛卡背）及 12 張 RO MVP 卡圖；本機確定性合成影片。參考圖為使用者上傳附件，未進 Git。素材 owner 須依既有私有素材契約登錄 manifest（exact path、SHA256、bytes、尺寸、provenance）並以 materializer `--check` 驗證；不得直接複製到 Production。

## 4. 驗證結果

| 項目 | 結果 | 說明 |
| --- | --- | --- |
| `test-card-synthesis-reveal.mjs` | PASS 14/14 | 定稿 HEAD 重跑 |
| `test-card-synthesis-effects.mjs` | PASS 6/6 | 定稿 HEAD 重跑（BB_CARD_SYNTHESIS_ROOT） |
| `test-card-synthesis-web.mjs` | FAIL（既有） | 斷言期待 `bulk.hidden`，`a9bdbafc` 起已改為 `rowA.hidden`；本批未觸及此段。需由 integrator 更新斷言 |
| 隔離 Browser（本機 fixture，模擬交易） | PASS（ISOLATED_ONLY） | `/` 不帶參數：粒子單層約 1,190 粒；影片 Range 跳至震撼段、台詞與甩卡同步；banner、液態玻璃、頁籤可讀；Boss 必定升階至 MVP 全流程；console error 0 |
| Demo 錄影 | 完成 | `C:/Users/Administrator/Documents/Codex-Research/g8l106-card-economy-v1/wuteng-demo/wuteng-card-alchemist-demo-v2.mp4`（44 秒）；液態玻璃截圖 `.../wuteng-demo/liquid-glass-window.png` |
| Native／經濟測試 | NOT_RERUN | 本批未改交易與 Native |
| 實機手機、iOS、弱網首開 | NOT_MEASURED | 影片約 1.98 MB 於開啟服務時載入；手機版面僅以 CSS 斷點設計，未實機驗收 |
| Production／live／TEST_PLAYER | NOT_RUN | 無部署、無租約 |

已知瑕疵（使用者已定稿接受）：震撼畫格中握卡手指略似穿過卡片；如需修正可只重生 `shock.png` 後重跑 `film.py`，UI 不需改動。

## 5. 部署前阻擋與 owner

前份報告第 5 節的阻擋全部仍適用：G104 Hub admission（G8L_HubCardSynth、PersistentAgentServiceNpcAllowlist、exact Native SHA）、gap registry 一致性、release source 與 GitHub provenance、Native 升階／批量／冪等支援、私有素材准入、部署 owner／窗口。本版新增：

| 阻擋 | 現況 | 需要 |
| --- | --- | --- |
| Source 發布 | 本版 12 commits 只在本機 | PC 指派 source publication 或 integrator 直接整合 `2f82a877` |
| 新私有素材准入 | 影片與 poster 未進任何 manifest | Asset owner 登錄兩檔並驗證 Range 媒體路由 |
| 既有 web 測試斷言 | `test-card-synthesis-web.mjs` FAIL | Integrator 更新斷言並重跑 |
| Authority 文件 | 本次讀到 `production-release-authority.json` SHA256 `88a16fb8f2ed547e1fcdb2ef8e0f872ec27990694558e61cac00c272c2effeb0`，與前份報告記錄值不同 | PC／release owner 依最新內容核對 |

## 6. 中控部署工作表（沿用前份第 6 節，差異如下）

| 階段 | 負責 | 本版差異 |
| --- | --- | --- |
| A 收件與基線 | PC | 記錄新選定 `2f82a877`，supersede `fb4b515d` |
| B 來源整合 | PC 指定 integrator | 移入第 2 節 7 個產品檔；更新 web 測試斷言；統一 cache 版本；排除 fixture |
| C Native/Hub 准入 | G104／Native owner | 不變 |
| D 私有素材 | Asset owner | 前份六檔＋卡圖 manifest，再加第 3 節兩檔 |
| E 只讀 Precheck | 單一 release owner | manifest 含兩個影片檔；確認媒體路由 206 |
| F 受控部署 | 單一 release owner | 經 `deploy-dashboard-manifest.ps1`；Dashboard 只由 `dashboard-service.ps1` 管理；不重啟 rAthena |
| G 玩家驗收 | TEST_PLAYER＋PC | 前份第 7 節矩陣，加第 7 節新增項 |

新 build、worktree、備份或大量 fixture 副本前，依 `storage-growth-containment-v1.md` 執行 `storage-budget-guard.mjs --plan`。

## 7. 新增驗收項（桌機與手機各一次）

1. 開啟服務：右上 banner 顯示「卡片合成師／五疼遊戲」；影片直接進震撼段，白閃後甩卡，畫面震動一次；六句台詞依序自嘴部飛向玩家並淡出，不遮擋按鈕且按鈕全程可點。
2. 待機：0–5 秒循環，開罵時輪播一句；切到背景分頁暫停、回來續播。
3. 合成：拉霸三卡寬、無模糊；兩側粒子為漏斗形，右吸左噴，粒子色與卡圖相符；定格與大圖展示時粒子移除。
4. 關閉結果：再震撼一次；動畫不影響回執、背包與 Zeny 讀回。
5. 液態玻璃：視窗清透、文字可讀，選中卡池頁籤藍字清楚；其他服務外觀不變。
6. 素材：兩個影片檔 hash／MIME 正確、Range 206；影片缺失時 poster 或深色底可用，合成流程不受影響。

回復：依該 release saved manifest 與 receipt 整組回復，不單獨換回個別 JS／CSS／影片；已確認的 Native 交易不因 UI 回復逆轉。

## 8. 停止點

本窗已完成使用者定稿版本的 source、私有素材與本報告。未 push、未部署、未重啟服務、未取得租約、未移動 canonical refs、未修改其他 owner 工具或 Native。等待 PC 收件與指派；Parent READY／DONE = NO。
