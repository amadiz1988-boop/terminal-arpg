STATUS: BLOCKED SUPPLY_WEIGHT_NATIVE_ROUTING_REQUIRED

任務：G8L-222；時間：2026-10-14 21:09（台灣時間）。派工命令紀錄：`launch.ps1` 指定 model=gpt-6.1-sol effort=ultra。

## 交付與 checkpoint

- `API_SPEC.md` 第一版已立即本機 commit：`e54ac413acb794993c416f218e9d01a634d672f8`，訊息沿用當時派工 `G8L-TBD`。
- 目前分支：`feat/G8L-222-supply-weight-slider`，Web 基線 `6678ce85`。Git reflog 顯示外部已將 TBD 分支改名；本 session 未執行改名。
- 本次最終文件提交會含 API 卡號／符號校正、本文及 `BLOCKED.txt`；其 SHA 由完成後對話回報，避免在提交內寫入自身尚不存在的 SHA。
- 未 push、未開 PR、未合併。全專案進行中分支數未確認。

## 已完成

API 契約列出既有 GET／PUT `/api/config`、角色身份、`supply.potionWeights` 百分比欄位、總和拒絕、UI 按比例縮減、80% 上限預設、基點精度、瓶數遷移、先存倉後換算及各錯誤處理。新欄位及新錯誤碼是待實作契約，現行 API 尚未接入。

## 阻擋證據與最小續作

Web 的 `nativeSupplyPolicy` 目前輸出 `{itemId, minAmount, maxAmount}`。實際採購在獨立 Native repository，指定 Web worktree 沒有該 source。

只讀核對本機 Native 快取 `origin/main`：`def4c7dfeeff6e6447d232df9150274dd55de54e`。此 SHA 尚未獲本任務施工路由，未聲稱等於當下 GitHub 最新 main。

| Native 位置 | 已知行為 | 必要修改 |
| --- | --- | --- |
| src/map/persistent_agent.cpp:3754 M1SupplyBuyRule | 儲存 min_amount/max_amount | 百分比基點欄位與既有設定相容 |
| src/map/persistent_agent.cpp:3804 parse_m1_supply_policy | 要求 minAmount/maxAmount、驗證 item DB | 百分比精度、總和及藥水資格驗證 |
| src/map/persistent_agent.cpp:6144 m1_switch_store_items | 使用原生 storage 操作 | 保留 itemRules 道具保護及確認 |
| src/map/persistent_agent.cpp:6242 採購迴圈 | quantity = max_amount - current；容量依 max_weight | 按存倉後 sd->weight/max_weight/item_data->weight 算瓶數；每筆交易限定設定上限 |
| src/map/persistent_agent.cpp:6574 m1_switch_arrival | leg 4 存倉完成後銜接商店 | 百分比補給不得繞過應執行的存倉階段 |

需要管家提供本任務可修改的 Native checkout、exact 基線 SHA、分支及 owner，再接續 Native 與 Web 契約。未建立額外 worktree、未修改其他 owner checkout，也未建立 Web 模擬庫存／購買的第二套權威。

## 測試與驗收

- `git diff --check`：通過。
- API 第一版 commit 檔案範圍：僅 API_SPEC.md；已核對 staged diff。
- 本次只完成文件，功能測試 NOT_RUN：總和上限、縮減、持久化、接近上限、0 瓶、重量取整。
- Native build、source integration、HTTP endpoint replay、實際補給、Browser／效能量測：NOT_RUN。
- Production touched：NO；部署／重啟：NO；app.js／dashboard.mjs／CONTROL_LOG／Linear：未修改。
- G8L-220 dashboard.mjs 衝突面：本輪無 dashboard 修改；續作若加 Native 能力與 API 接線，須協調該檔案。

## 參考與範圍處置

讀取 scope-stop-guard、project-handoff、task-model-router、implement-feature、OpenKore reference、reuse 與 command bridge 指引；查核現行 config schema/storage/capabilities、OpenKore Atlas SHOP_BUY/STORAGE/SUPPLY_AUTOMATION/WEIGHT_THRESHOLDS 及 rAthena Atlas ITEM/SHOP/KAFRA。

既有 `docs/openkore-reference/supply.md` 提供供給狀態與 Native 交易權威參考；本次百分比與先存倉語意來源為使用者已核准規格。現行 Native 尚未實作該契約，PRE_IMPLEMENTATION_REUSE_GATE／OpenKore 最終等價性未宣稱 PASS。

| Finding | 處置 | 理由 |
| --- | --- | --- |
| 缺少 Native 施工路由，Web 單獨換算無法強制交易上限 | RETURN_TO_USER | 依本次停止規則交管家補 exact checkout／branch／owner |
| API 草稿把藥水列限制為四種及使用未核對符號 | FIX_MINIMAL | 依既有 Native 32 列上限及 item DB 權威修正文案，核對實際符號 |

未完成：設定新增欄位與持久化接線、總和驗證／遷移程式、Native 補給順序與換算、所有指定功能測試。READY=API 契約；DONE=NO。
