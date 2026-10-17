# 交接索引（HANDOFF_INDEX）

更新：2026-10-17 01:15 UTC+8（專案管家），內容為 01:09 狀態。給任何平台接手 terminal-arpg（Linear 團隊 G8L）專案管理用。
標「未驗證」= 依 CLI 管家回報，撰寫時未在 repo/Linear/正式機直接確認。PR 與 main SHA 為 01:14 用 gh 實查。
**注意：服務在線 ≠ 驗收通過。** 00:40 版「尚未部署」已過時，不再沿用。

## 一分鐘現況（01:09）
- 最優先：**G8L-211 伺服器主動推送**。原則見 [G211_PUSH_PRINCIPLES.md](./G211_PUSH_PRINCIPLES.md)，新功能一律對照。
- **已上線（00:34–00:36，來源 Codex 00:59 回報）**：
  - map-server 7b35c385（pid 41312，exe SHA256 16C933F5…FB00）
  - dashboard 71fe7e64（pid 33324），health 200
  - restart-map.ps1＋restart-map.lib.ps1（#217，1725e9d8）00:35 成對部署
  - 巡邏報告寫的舊 SHA 2DF5B83A 是舊資料，沒有重部署。
- **驗收未過**（00:58 正式機工具驗收，is_test 150153，FAIL，未回滾）：
  - 重連後第一個完整狀態：390 寬 1237 ms、1280 寬 1525 ms（門檻 1000 ms）；額外重連 0。
  - 工具 A：390 寬 11 過／24 失敗／2 延後；1280 寬 24 過／11 失敗／2 延後。
  - 證據：E:\codex-task-data\g211-deploy\accept；原因清單見下方 C-1～C-8（ISSUES.md）。
- **雙向測試**（01:09 g211-measure 主動模式，is_test 150124，掛機開／關各 22/22，來源 Codex）：
  - 伺服器→畫面 p50/p95/max：390 寬 497/638/646 ms；1280 寬 530/674/700 ms；重連 0。
  - 下指令→伺服器 p50 約 1.5 秒、max 2.2 秒（伺服器時間＝DB live_status 寫入時間），是目前最大延遲，交 Claude。
  - 輸出：E:\codex-task-data\g211-measure\active-run1

## 驗收失敗原因（E:\codex-task-data\g211-issues\ISSUES.md，Codex 01:04）
- C-1：傳送到世界樹，存檔確認要約 7 分鐘，角色沒動；390 寬被「傳送到世界樹中」遮罩卡住，後面逾時都是這個。→ Claude（Web 端遮罩加上限 → Codex）
- C-2：同一個傳送確認約每 45 秒重記一次（收據 128）。→ Claude
- C-3：世界樹服務 mode 伺服器 PERSISTENT_IDLE、遊戲端 SERVICE_INTERACTION，變化沒推到網頁。→ Claude
- C-4：掛機地點搬遷中 409，因傳送 pending；連帶掛機／補給／動態欄位失敗。C-1 修好後重測。
- C-5：戰鬥 LOG 需 #222＋#61。
- C-6：寵物單一實例舊問題，原因未明（排在重連修好之後）。
- C-7：重連路徑慢。→ Codex
- C-8：心跳 15.0 秒剛好超過 15 秒窗。→ Codex（PR #227）

## 角色分工
| 角色 | 負責 |
|---|---|
| 專案管家（PM） | 派工、合併與部署決策；只有遊戲內容變更才問使用者 |
| Codex Cli 管家 | Web、測試、review、部署 |
| Claude Cli 管家 | Native（ghost-island-rathena） |
| 玩家體驗管家 | 211 六條原則第三方檢查，211 以它意見為準；同步訊息開頭「離上線還差」 |
| 使用者（張晉傑） | 遊戲內容決策 |

## 各 CLI 狀態（01:14）
| CLI | 角色 | 工作目錄 | 分支 | 最新 SHA | 是否執行中 |
|---|---|---|---|---|---|
| Claude Cli 管家 | Native | C:\Users\Administrator\.codex\worktrees\g211-cmd-wake\（ports NOTIFY 49163、WAKE 49190、RESULT_WAKE 49191） | fix/G8L-211-cmd-wake-latency（PR #62） | 078d3a39（gh 實查） | 未驗證（最後回報 01:0x） |
| Codex Cli 管家 | Web／測試／部署 | 未驗證 | fix/G8L-211-c8-heartbeat（PR #227）；另 #221、#222 | 57fbe3c0（#227，gh 實查） | 未驗證（最後回報 01:09） |
| 玩家體驗管家 | 211 檢查 | box /workspace/g211-notify-direction、/workspace/robrowser-study | — | — | 未驗證 |

## 進行中工作與下一步
1. **Claude（Native）**，順序：C-1 → C-3 → C-2 → 指令 1.5 秒延遲 → #62 審查問題。
   - #62（head 078d3a39，未合併未部署）：F1 同一輪同角色第二個指令不會提前推（多等 398 ms），修在 #62；F2 在已合併 #61，沒人看的角色戰鬥環狀緩衝無上限，另開小 PR。
   - #62 合併條件：重審 PASS，且第 5 項非正式環境 20 次 p50 < 1 秒。
2. **Codex（Web）**：C-8（#227）→ C-7；C-1 Web 遮罩加上限；#221 第一輪已推 8c3d4785 等重審；#222 修正；#225（指令寫入接 wake）01:05 已合併，部署另排。
3. **roBrowser 方式重寫**：規格 [G211_ROBROWSER_SPEC.md](./G211_ROBROWSER_SPEC.md)（PR #226，10619bbc）。仍在釐清 6 項待確認，**尚未開工實作**。前置：指令延遲與 HP 漏推先修好。
4. **戰鬥紀錄推送（G8L-285）**：#61 已合併 d6ec39bc **未部署**；需 F2 修正＋gate 2＋與 #222 一起做真實 Native 重連測試；Native 先上、Web 後上，一次一項。
5. I-18（dashboard 重啟後首包 15.7 秒）無法重現，保持開啟；本次 preload 369 ms。

## 開著的 PR 與 main（01:14 gh 實查）
main：terminal-arpg 10619bbc（#226）；ghost-island-rathena d6ec39bc（#61）。

terminal-arpg：
| PR | 分支 | head | 說明 |
|---|---|---|---|
| #227 | fix/G8L-211-c8-heartbeat | 57fbe3c0 | C-8 心跳 |
| #222 | fix/G8L-285-combat-log | 136c468d | 戰鬥 frame 消費（Web） |
| #221 | fix/G8L-211-rca-web | 8c3d4785 | RCA Web 修正，等重審 |
| #216 | fix/G8L-211-server-guard | 70929eae | server-side command guard |
| #176 | fix/G8L-211-log-confirm-order | 83e3e1e4 | LOG 僅顯示新確認 |

ghost-island-rathena：
| PR | 分支 | head | 說明 |
|---|---|---|---|
| #62 | fix/G8L-211-cmd-wake-latency | 078d3a39 | 指令完成後立即推送 |
| #59 | fix/G8L-257-resetstat-cmd | 3e622296 | @resetstat 8h 冷卻 |
| #58 | fix/G8L-257-trial-scripts | 6c2ad66b | 試煉腳本 |
| #48 | fix/G8L-171-B-storage-exchange | f3c8ad92 | 倉庫來源轉蛋兌換 |
| #45 | fix/G8L-274-afk-life-logging | 4792b5ee | AFK 補給事件 |
| #44 | feat/G8L-261-combo-main | f8ff4a66 | 成長箱 Native |

open PR 共 11 條（上限 10，已超 1）。

## Linear 狀態（唯讀查詢）
- In Progress 73 張；已封存 113 張 Done/Canceled（誤封 19 張子卡已還原）。不要開自動封存；封存時檢查子卡。
- G8L-211：In Progress（Medium，卡名已改為「Native 指令延遲」）。
- G8L-285：In Progress（High），只做 Native 推送，不做 DB 過渡。
- G8L-193：Done（已封存），#217 已附掛。
- 免費方案卡數已滿：新事項記在使用者電腦 E:\codex-task-data\g211-issues\ISSUES.md（I-01～I-18，歸 G8L-211）。

## 規則重點
- 驗收：先跑測試工具，全過後最後才開瀏覽器一次；不設固定等待。
- 上線前三關：review PASS、真實 Native 重連測試、g211-measure 雙向（重連 0）。
- 部署一次一項、最小備份；不 force push、不直推 main、不 --no-verify；忽略 GitHub CI。
- 建在 211 推送連線上：不輪詢、不重抓、不走 DB 備援。
- GM 只用 is_test=1 角色；150069 是真玩家，只讀 server log。
- 蕭美琴（150075）／賴清德：新測試角色之後、必要時才用；不改裝備/zeny/資料、不下 GM，用完還原。測試帳號壞了就新建。
- 隱藏 cmd 視窗、用完關；測試瀏覽器同時最多 1 個；不碰使用者瀏覽器；不重開使用者電腦；不殺非自己啟動的程序。
- 憑證只在 .ro-secrets，LINEAR_API_KEY 在 env，皆不可印出。CONTROL_LOG 新紀錄放最上面。
- worktree／磁碟：見 [AGENTS.md](../../AGENTS.md)「worktree 與磁碟空間規則」（最多 5 個、合併後立即移除、Native 建置不各留一份）。

## 文件索引
- [AGENTS.md](../../AGENTS.md) — 代理規則與驗收規則
- [GROK_MEMORY_INDEX.md](./GROK_MEMORY_INDEX.md) — 專案共同記憶
- [G211_PUSH_PRINCIPLES.md](./G211_PUSH_PRINCIPLES.md) — 211 推送原則與沿革
- [tools/g211-latency](../../tools/g211-latency/README.md) — g211-measure 的繼任：真機延遲量測工具（從 #176 拆出，尚未實跑）
- [G211_ROBROWSER_SPEC.md](./G211_ROBROWSER_SPEC.md) — Web 推送照 roBrowser 連線重寫規格（使用者 2026-10-17 01:07 定案，只學設計不複製程式碼／GPL v3）
- [G211_ROBROWSER_REPORT.md](./G211_ROBROWSER_REPORT.md) — roBrowser 連線機制研究報告
- [MAINLINE_INTEGRATION_PLAN.md](./MAINLINE_INTEGRATION_PLAN.md)
- [DEPLOY_TOOLING_REVIEW.md](../../DEPLOY_TOOLING_REVIEW.md)
- [GROK_TEST_TOOL_INDEX.md](./GROK_TEST_TOOL_INDEX.md) — 測試工具
- [CONTROL_LOG.md](./CONTROL_LOG.md)、[HANDOFF_PC10.md](./HANDOFF_PC10.md)
- 使用者電腦（本機）：
  - E:\codex-task-data\g211-issues\ISSUES.md
  - g211-rca\RCA.md、ANSWER-native-I04-I05.md、CONTRACT-combat-frame.md
  - g211-gate2\GATE2-run5.md（5/6 PASS，第 5 項為 Native 問題）
  - rv-native-61\REPORT.md
  - g211-deploy\mapresult.md；回執 .local\ro-stack\logs\g211-map-7b35c38-*.json；舊 map 備份 g211-deploy\map\…\prev
  - g211-deploy\accept（00:58 驗收證據）、g211-measure\active-run1（01:09 雙向）
  - g211-cmd-wake\RCA.md、g211-fixture-wake\REVIEW62-RESULT.md

## 待使用者決定
- 合併、部署由專案管家決定。
- 掛機回世界樹滿血（HP）玩法仍待使用者決策（見 Linear「掛機補給玩法決策」卡）。
- Linear 是否升級付費方案（使用者曾詢問，未定）。
- G8L-211 卡名被改成「Native 指令延遲」，要不要改回原標題。
