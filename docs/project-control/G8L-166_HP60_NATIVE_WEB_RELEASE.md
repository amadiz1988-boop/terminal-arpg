# G8L-166 HP60 Native 與指定 Web 正式發布

## 範圍卡

- 原始需求：接續既有 HUNT APPLIED 交易，以已合併 KRM 工具部署 HP60 修正，再部署固定 Web 版本。
- 驗收條件：兩次 KRM 正式收據及終態完整；TEST_PLAYER 補給循環、HP60 與桌機／手機 Browser 成立；留下體驗量測、截圖與兩次 timing。
- 問題等級：證明保證，限本次已指定發布及驗收。
- 最小解：重用既有 KRM successor、原始 Release build、CR1／CR2 與 Browser 工具。
- 明確不做：玩法、UI 或工具架構改造；手改正式 state／lease／journal；手動重啟、回滾及接管。
- 規模預估：本報告及 CONTROL_LOG 共兩份文件；正式證據保留本機，預估報告 120 行以內。

## 固定來源與執行邊界

- 工具基準：terminal-arpg main 33647b66280087652c093470e0e90d1f134273dd，PR #21 已合併。
- 任務分支：chore/G8L-166-hp60-native-web-release，重用上一輪已完成且乾淨的工作樹。
- Native：208b9d6a707b12015e4f155e7a628b782a25b94b，Release x64 原始成品與證據經既有 importer 重驗。
- 前代：PC10_NATIVE_E783_WEB742_RECOVERY_20261012；lease 90a7785d-c967-40e0-963e-249b3ec2a6b9，指定 fence 40→41。即時狀態由 KRM 檢查。
- Web：6b18929200250339f9e32c60787006377b5fc0cb，private package 排除 G8L-158 新素材，包含轉蛋及三張藥水 PNG。
- precheck 失敗或驗收發現缺陷即停止，保留現況並回報；重啟限 KRM 流程。全 PASS 才 acceptance／finalize。
- Native 結案後的實際正式版本才作第二次發布的回滾基準。
- Server Control Center 僅 Health；Linear G8L-166／162／117 僅留言。

## 執行狀態

START 前來源與 PR 已核實；尚未執行正式部署。後續逐段填入工具證據與實測結果。
