# 交接索引（HANDOFF_INDEX）

更新：2026-10-17 00:40 UTC+8（專案管家）。給任何平台接手 terminal-arpg（Linear 團隊 G8L）專案管理用。
標「未驗證」= 依管家筆記，撰寫時未在 repo/Linear 直接確認。

## 一分鐘現況
- 最優先：**G8L-211 伺服器主動推送**。原則見 [G211_PUSH_PRINCIPLES.md](./G211_PUSH_PRINCIPLES.md)，新功能一律對照。
- Web main 已合併 #219（71fe7e64）、#217（1725e9d8，00:31）、#223（4b5bdf84），**dashboard 71fe7e64 尚未部署**。
- Native（ghost-island-rathena）main：#60 7b35c385（RESUME）、#61 d6ec39bc（G8L-285 戰鬥 frame）已合併，**皆未部署**；#61 未過 gate 2。
- 00:22 map 部署失敗：restart-map.ps1 誤判 OLD_MAP_PID_REUSED 自動回滾，停機約 9.8 秒；正式 map 仍為舊 exe（SHA 2DF5B83A…7E97），health 200（未驗證，以 00:27 巡邏報告為準）。
- 修正為 Web PR #217（G8L-193），**已於 00:31 合併**。下一步由 Codex：部署 helper → 重部署 map 7b35c385（SHA 16C933F5…FB00）→ dashboard 71fe7e64 → 工具驗收（進度未驗證）。

## 角色分工
| 角色 | 負責 |
|---|---|
| 專案管家（PM） | 派工、合併與部署決策；只有遊戲內容變更才問使用者 |
| Codex Cli 管家 | Web、測試、review、部署 |
| Claude Cli 管家 | Native（ghost-island-rathena） |
| 玩家體驗管家 | 211 六條原則第三方檢查，211 以它意見為準；同步訊息開頭「離上線還差」 |
| 使用者（張晉傑） | 遊戲內容決策 |

## 進行中工作與下一步
1. **部署（Codex）**：helper restart-map.ps1（單項、先備份）→ map 7b35c385 → dashboard 71fe7e64。不可先上 dashboard（未與舊 Native 測過）。
2. **工具驗收**：g211-measure 雙向（重連必須 0）、check-connection.mjs、工具 A 重跑 38 項、150069 唯讀 log 檢查，最後瀏覽器一次。結果送玩家體驗管家。
3. **Claude（Native）**：分支 fix/G8L-211-cmd-wake-latency 修第 5 項延遲（Native 等待 631 ms；Web 送出到畫面 p50 1029 ms）與 HP 6 秒內漏推（round4-attempt1）。211 關卡前必修。（分支在本機，遠端未見，未驗證）
4. **#221 / #222**：rebase、補完、合併（不部署）。#61 上線前要 gate 2。
5. I-18（dashboard 重啟後首包 15.7 秒）無法重現，保持開啟。

## 開著的 PR（00:40 查）
terminal-arpg：
- #222 G8L-285 戰鬥 frame 消費模組（fix/G8L-285-combat-log）— 筆記 review CLEAN，待 211 後接 relay
- #221 G8L-211 RCA Web 後端修正（fix/G8L-211-rca-web）— I-09/I-14 PASS，I-08/I-10/I-07 頁面端待修＋rebase
- #216 G8L-211 server-side command guard（fix/G8L-211-server-guard）
- #176 G8L-211 LOG 僅顯示新確認（fix/G8L-211-log-confirm-order）
（GitHub reviewDecision 皆空；review 結果記在本機報告。）

ghost-island-rathena：
- #59 G8L-257 @resetstat 8h 冷卻（fix/G8L-257-resetstat-cmd）
- #58 G8L-257 試煉腳本（fix/G8L-257-trial-scripts）
- #48 G8L-171 倉庫來源轉蛋兌換（fix/G8L-171-B-storage-exchange）
- #45 G8L-274 AFK 補給事件（fix/G8L-274-afk-life-logging）
- #44 G8L-261 成長箱 Native（feat/G8L-261-combo-main）

open PR 分支上限 10 條。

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

## 文件索引
- [AGENTS.md](../../AGENTS.md) — 代理規則與驗收規則
- [GROK_MEMORY_INDEX.md](./GROK_MEMORY_INDEX.md) — 專案共同記憶
- [G211_PUSH_PRINCIPLES.md](./G211_PUSH_PRINCIPLES.md) — 211 推送原則與沿革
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

## 待使用者決定
- 目前無必須使用者決定的事項（合併、部署由專案管家決定）。
- 掛機回世界樹滿血（HP）玩法仍待使用者決策（見 Linear「掛機補給玩法決策」卡）。
- Linear 是否升級付費方案（使用者曾詢問，未定）。
