# G110 世界樹小地圖試行

2026-10-06，owner：104 本窗 01a10f2b-a120-7dc1-93a6-24b535fe3ec6。
中控依使用者最新指定，把原 G111 候選改為 G110。G108 仍為目前正式回歸 owner。

範圍卡：把既有 G110 需求做到可測候選，沿用小地圖元件與部署入口。
驗收為選圖載入、獨立座標覆層、其他地圖保留，以及隔離部署預檢及回復。
問題等級為正確；3 frontend、1 素材 manifest、直接測試與本操作單。
不改 Native、DB、傳送、NPC 交易或其他 UI。正式整合及完整玩家驗收仍待 G108。

## 四項拆批

| 項目 | 實際差異與相依 | 本批處置 |
|---|---|---|
| UI／素材 | original-minimap.js、app.js、index.html、minimaps/manifest.json、g8l_hub.png | 五條部署路徑為同一功能單元 |
| Web 行為 | 已存在的座標投影；忽略切圖後才完成的舊 field 請求 | 直接元件測試及 Browser fixture |
| Native | 無差異；40×32、arrival 與服務座標沿用 | 不 build、不 restart |
| DB | 無差異 | 不 migration、不寫 DB |

source 基底 58c5da28；暫定產品參照 78dc7ccb278d23ebb27a51db92ff004067c2804f。
比較結果：minimap 區段、original-minimap.js、原 manifest 的 LF-normalized 文本相同；
整份 app.js 不同。只移植本次語意 delta，不能把工具分支整份 app/index 當成正式版本。
G108 final Web/Native/private/tooling/authority/receipt 到齊後才建立真正整合 candidate。

## 素材及校準

來源：C:/Users/Administrator/.codex/generated_images/01a0fe0f-7eae-7a23-876d-fadd695b6727/exec-e564c2d2-00f1-4454-832c-dff05764bf0f.png。
SHA256：0300fdd17dccbe3929fb05a152711dcf5448fa6f82a231e3ce3a8609b955f641。
1254×1254，2712347 bytes，保留原始 bytes，已由 Browser 解碼顯示。
本機私有 output：public/ro/client/minimaps/g8l_hub.png，Git ignored，不提交圖片。
manifest 保留原 161 entries，新增一筆 DECORATIVE；未聲稱 RO 原廠素材。

Native 0695955e 的 tools/shared-service-hub/hub.json 為 40×32 矩形。
原投影 x/40、(32-y)/32 保留。arrival(19,16)落圖(595.65,627)；
storage(19,24)落(595.65,313.5)；可走邊緣(1,1)落(31.35,1214.8125)。
概念图的平台、橋、太空與矩形地形不一對一；CALIBRATION=UNVERIFIED。
隔離預覽明示場景示意，正式採用需要中控完成必要產品決策。

## 可重跑的直接驗證

在本工作樹執行 `node --test scripts/test-world-tree-minimap.mjs`：4 PASS。
包含舊 entries 保留、hub/普通地圖/載入失敗、真 painter 的大小與人物描邊、
離開後舊地形回應不得覆蓋新地圖。baseline 為 3 PASS / 1 FAIL，最小修復後 4 PASS。

`node scripts/world-tree-minimap-preview.mjs`：只在 127.0.0.1:18791 提供六條靜態 route。
引用實際 painter 與 manager，樣本座標為 synthetic，沒有遊戲 API 或第二套 runtime。
IAB 桌機與 390×844 已點選抵達、移動、服務樣本、重載、離開；另保存邊緣圖。
這是 ISOLATED_COMPONENT_BROWSER，未驗真實身分、服務還原或正式 PA 更新。

部署 primitive：先把 process-local NODE_PATH 指到既有
C:/Users/Administrator/.codex/worktrees/g8l92-tooling-v2/.local/g95-test-dependencies/node_modules，
執行 `node scripts/test-world-tree-minimap-deploy.mjs`。程式先驗 admitted Acorn entry hash，
再建立 temp fixture，呼叫既有 deploy-dashboard-manifest.ps1 的 TestMode。
4 項 PASS：漏 manifest 拒絕、唯讀 precheck、寫入後 hash、rollback 恢復 preimages 並刪除新 PNG。
sentinel 不變，finally 清 own temp。lifecycle 為模擬，未取 Production lease。
只測 manager、完整素材 manifest 與選圖三條路徑；app/index 全功能 closure 尚未驗證。

首次三次 fixture 因 Windows 短路徑、缺 Acorn context、錯用 receipt 狀態作 stdout 期望而停止。
三次皆 finally 清理。中控具體授權累計第4次，補充 plan maxAttempts=1，容量 guard PASS。
原紀錄保留；没有改 guard、部署 runtime 或重設歷史。

## 正式唯讀演練與回復計畫

1. 接收 G108 final identities/receipt，確認唯一 owner、closure 與無衝突時段。
2. 在 actual accepted Web 基線移植上述四筆文字差異，完成 source admission；PNG 走 private admission。
3. 只讀五條目標 path 的是否存在、長度、hash；讀當前 state/lease/final receipt，核對同一基線。
4. 透過既有 V2 prepare/plan 產生完整 manifest 與相依 inventory，保留所有未變 rows。
   三路徑 TestMode 結果不能代替 web-complete-v1、authority、lease 或完整 closure。
5. 新容量計畫包含 exact stage、五 path preimages、receipt、temporary bytes；五路徑完整 precheck。
6. 正式操作只走 admitted executor 至 deploy-dashboard-manifest.ps1 / dashboard-service.ps1。
   rollback 恢復四筆文字 preimage；新 PNG 依 actual ABSENT/hash 刪回，不回退 Native/DB。
7. TEST_PLAYER 工具證明抵達／位置 readback，再做真首頁桌機手機服務切換、刷新、離開。

目前 FULL_RELEASE_ADMISSION / PRODUCTION_BROWSER = NOT_RUN，PRODUCTION_TOUCHED = NO。
Deployment primitive 已具體可測；整體 G104 與 G110 尚未 DONE。
108 完成後由中控直接交實證教訓，僅吸收有重現與 direct evidence 的工具缺陷。

Evidence：C:/Users/Administrator/Documents/Codex-Research/g104-current-window-20261006/g110-pilot/。
Review：舊 field 覆蓋為 FIX_MINIMAL；未校準裝飾圖為 RETURN_TO_USER，由中控協調；
通用 precheck fail-fast 為 NO_FIX，本批無此具體 blocker；完整部署等待 actual baseline。
CHARACTER_LIFE_DIRECTION_COMPATIBILITY = PASS，沿用既有座標／authority，未新增控制引擎。
