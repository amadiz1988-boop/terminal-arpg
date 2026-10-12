# 待辦與接手任務

這是可交給新 Work／Codex 的工作清單。一次只挑一個任務，先讀 [CURRENT_STATUS.md](CURRENT_STATUS.md)，再在任務開始時補上範圍、source of truth、完成條件與驗證命令。完成後更新本文件與現況快照。

狀態使用 `todo`、`in_progress`、`blocked`、`done`。`blocked` 必須附上可重現的阻塞證據與需要的外部決策。

## P0：接手與發布基礎

| 狀態 | 任務 | 完成條件 |
| --- | --- | --- |
| done | 建立接手文件組 | `AGENTS.md`、`docs/ARCHITECTURE.md`、`docs/CURRENT_STATUS.md`、`docs/GAME_DESIGN.md`、`docs/TODO.md`、README 導覽互相連結，且描述符合實際檔案 |
| in_progress | 固定公開入口 | `https://play.g8land.com`、Named Tunnel、公開健康檢查及程序中斷恢復已完成；待 Windows 開機自動啟動與公開手機長時間流程後標記完成 |
| done | D1 舊原型退出現行架構 | MariaDB、rAthena 與 OpenKore 為現行權威狀態；Vinext／D1 原型、Sites 設定與 3000 埠已封存並有自動阻擋 |
| in_progress | Web Experience Observatory Phase 4A Production Telemetry Canary | 五個玩家可見 action 的匿名化、採樣、滾動檔案與 loopback 管理摘要已完成且預設關閉；待維護窗口以小型 allowlist 收集真實樣本並完成 rollout gate |
| in_progress | Git 功能切片入版 | 將目前已修改與未追蹤檔案按功能切片整理，逐項測試、提交及推送；遠端可重建最新可玩版本後完成 |
| todo | Dashboard 發布閘門 | 建立取代舊 Vinext `test:release` 的綜合指令，保存來源 SHA、測試輸出、部署版本、公開網址與同流程冒煙測試 |

## P1：核心內容與驗收

| 狀態 | 任務 | 完成條件 |
| --- | --- | --- |
| in_progress | 完整十種一轉逐職驗收 | 每個職業完成來源、技能、武器、任務、轉職、掛機與手機玩家頁紀錄；資料轉換完成不等於流程完成 |
| in_progress | Renewal 技能與資源規則 | 逐項補齊技能材料、詠唱、延遲、SP、狀態與組合條件，附 rAthena／OpenKore 來源及領域回歸測試 |
| in_progress | 地圖與路線擴充 | 原廠世界圖、怪物區間、持久化、OpenKore `lockMap`、洞穴樓層選擇及永久零重量旅行翅膀已接入；斐揚洞穴 `pay_dun01` 至 `pay_dun04` 正反向實測通過，洞穴與野外 `route_teleport 1` 採每圖 8 次上限、75 格步行切換及禁用地圖排除，待完成其餘洞穴與野外跨圖矩陣及玩家選項 |
| in_progress | 官方 UI 對齊 | 完成髮色、紙娃娃分層、字型、視窗比例、官方按鈕與素材缺件清單；390×844 與桌面流程瀏覽器錯誤及 404 皆為零 |
| done | 任務頁已完成清單摺疊 | 新手、伊甸園與二轉完成項目集中至預設收合區段，完成數量正確，展開後才建立列表；桌面、refresh 與 390×844 驗收 21 至 25 通過 |
| done | Mission Interaction Stage | 單一 Stage 已完成 server-side dialog projection、三職 source mapping、NPC visual resolver、純顯示 Auto、決策停止點、stale／refresh／reconnect 保護；30 項矩陣與 Foundation／Adapter／Event Log／Completed Collapse 回歸通過，執行中 Dashboard 待安全時段重新載入 |
| done | Pet Companion 尺寸感知行為 | 桌機與手機依尺寸切換 normal／large／showcase，同一狀態機完成降頻跟隨、左右邊緣停靠、局部出界、分級避讓、重疊透明度與有限 hitbox，並通過指定尺寸瀏覽器驗收 |
| in_progress | RO 原廠三寵物接入 | 巴風特、天使波利、月夜貓已完成官方 ACT／SPR 唯讀擷取、六狀態 variable atlas、來源 manifest、選單與前後端白名單；公開靜態資產為 HTTP 200。待安全時段重新載入 Dashboard，完成三隻帳號持久化與實機動畫切換後標記 done |
| in_progress | 帖拉所伊朵 Pet Companion 測試 | 已完成合法授權客戶端唯讀抽取、BGR 色彩修正、8 方向 idle／walk／happy atlas、種類切換程式、MariaDB 欄位、來源 manifest、Dashboard 與手機回歸；依使用者要求維持「寵物選擇（測試）」標示。待安全時段重新載入 Dashboard 後驗收跨瀏覽器帳號同步 |
| done | 妙蛙種子正式動畫素材 | 使用者已選定 grok-v1；六種 768×768 Sprite 已升級為 Dashboard 正式預設，公開網域不可切換來源，local-v1 保留為本機回退。來源與局部變形限制完整記錄於 manifest，六種狀態均為 sprite 且 fallback=false |
| todo | 整理世界模組邊界 | 先為 `game/ro/world/simulation.ts` 建立行為契約與回歸測試，再以小提交拆分自動化、戰鬥、物品與成長；每步保持事件與存檔相容 |

## P2：服務與社交

| 狀態 | 任務 | 完成條件 |
| --- | --- | --- |
| in_progress | NPC、補給與倉庫閉環 | 最近城市據點已依 Renewal 實體 portal 拓撲選擇，普隆德拉卡普拉傳送斐揚、斐揚儲存及掛機設定已有隔離實測；待其餘城市完成販售、存倉、購買、補給、回城、返回掛圖與重連矩陣 |
| done | 二轉 Quest Runtime Foundation | 正式 Agent bridge、真實 Supply round trip、Combat Policy enforcement、Agent restart、stale callback 與隔離 map-server restart gate 全數通過；後續一律從固定合法 Thief fixture 開始，完整 onboarding 保留為獨立 regression |
| in_progress | 二轉與後續職業 | Thief 到 Assassin、Thief 到 Rogue、Swordman 到 Knight 單服 Production 垂直切片已 READY，包含真實 rAthena Job Change、固定 fixture 與通用 Adapter Contract；待其他二轉、Knight BALANCE fixture 與多人同時試煉隔離驗證 |
| todo | 多人與聊天 | 完成共享地圖、頻道、密語、隊伍、公會與語音的來源稽核、權限、限流與雙玩家驗收 |
| in_progress | 排行榜、公會與公開角色頁 | 職業等級排行榜第一版、11 個開放職業男女動畫身體與前三名 Pet Showcase 資料／固定展示模式已預留；尚需排行榜寵物資料來源、公開頁驗收、公會與獨立角色頁 |
| in_progress | 長時間運作 | Phase 2 已載入正式 Dashboard 與 20 個 OpenKore worker；100／300 等效連線通過，500 Scenario A 依 p95 751.8ms 與 event-loop max 757.1ms 停止，1000 未執行。下一步為限定 COMBAT delta 的 SSE、完成後重跑 500／1000，以及崩潰重啟、備份、資源上限、TLS 與安全測試 |

## 每個任務的標準交付

```text
任務範圍：一個可在單次工作完成的功能切片
Source of truth：列出程式、資料、來源文件與測試
完成條件：可觀察、可重播、可驗收
修改檔案：開始前列出預計檔案
驗證：npm test、npm run lint、npm run test:active-web-entrypoint 與任務直接相關的 npm run test:*
文件：更新 CURRENT_STATUS.md 與本任務相關稽核或設計文件
回報：修改檔案、測試結果、未完成與下一步
```

## 不接手的範圍

- 只為了讓文件看起來完整而建立尚未有實作契約的新模組。
- 未經來源稽核的職業、技能、掉落、配方、數值或經濟規則。
- 以單次建置、單元測試或截圖推斷公開版本已完成。
- 依賴舊對話記憶才能重現的未記錄操作。
