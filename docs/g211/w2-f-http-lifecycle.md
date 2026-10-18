# W2-F：非遊戲指令 HTTP 生命週期收尾清單

STATUS = PLANNED / NOT IMPLEMENTED。G8L-211，2026-10-18（台灣）。中控期限：2026-11-15。

## 權威與範圍

- 依 `E:/codex-task-data/g211-roadmap/DECISIONS.md:70-72`，W2-F 是後續 PR，不因本清單而啟用任何功能。
- 輸入為 `E:/codex-task-data/g211-w2-fix8/http-audit.md` 的改前靜態盤點；其行號可能因 fix9 位移。以下不是修後驗收，也不是宣稱每條缺口皆已 runtime 重現。
- Classic 是頁面／基礎設施分類，不排除其中的遊戲指令。道具、裝備、配點、技能、掛機 start/stop、重置、轉蛋、四服務、拍賣／郵件交易、傳送仍屬 W2。
- 技能自動施放設定、設定讀寫、社交、Admin、素材、帳號及非指令 classic HTTP 屬 W2-F。fix9 共用元件的必要改動不代表這些 consumer 已收尾。
- W2 fix9 本身因 SQL 預算與 B 全套未綠而 STOPPED；本清單不能豁免 W2 的阻擋。

## 待辦分組

路徑基底：`ops/ro-stack/dashboard/`。各項都要先寫有效反例，再修、變異、同條件量測；不得用調整 timeout、skip 或放寬斷言取代證據。

| 分組 | 入口／檔案 | 後續驗收重點 |
|---|---|---|
| 共用非指令寫入 | `state-write.mjs`、`app.js` 的非 command `api()` | 完整 headers/body 期限；外部 signal 合成；發送時捕捉 writer identity/token/auth epoch；晚 409 不得鎖住新 owner。 |
| 偏好／音量／寵物 | `app.js` preferences；`poc/auction-v1/live-bootstrap.mjs` preferences | 讀寫有界、帳號世代、debounce 只一次；未知儲存結果不自動重送；偏好失敗不得卡住 mount。 |
| 狩獵設定／技能自動施放設定 | `hunt-settings.js`、`supply-weight-api.mjs`、`app.js` skill-automation | 設定 GET/PUT/POST 完整期限、mount/角色 owner gate；409 不重送；timeout 不說成「未儲存」；不得沿用遊戲指令重送策略。 |
| 登入／選角／OAuth | `login-register.mjs`、`app.js` account/session/OAuth | 保留已有 8 秒契約；補 auth/account/view ticket 與過期導航防護；登入 options 不得無限卡 mount。Cookie/server side effects 另有後端邊界，不能以 DOM guard 冒充。 |
| 綁定／創角／放棄主控權 | `app.js` equipment hydrate、Google/Discord unlink、account lifecycle | 完整期限、原 intent 恢復契約、舊回應不得清新草稿或改新選角；VOLUNTARY_RELEASE 是 FREE_AGENT／已放棄，不刪資料、不實作世界自主。產品語意以現行中控決策為準。 |
| 登出／支援終止／presence | `app.js` presence/account DELETE/support revoke | presence 不得無限阻登出；只消費 headers 的路徑不虛構 body 缺口；晚回應不能導航新 session。 |
| 一次性讀取／排行 | `app.js` state refresh、rankings、showcase、availability；`gacha-shell.mjs` | 保留既有 push/version/read serial；消費者採用前核 view/owner；共享 promise 有收尾；不在 focus/切頁／Observer 上新增整包讀取或 SSE 重開。 |
| 社交／表情 | `app.js` social、`chat-emotes.mjs` | HTTP 有界、row/角色/owner scope、成功/catch/finally 都核對；保留既有終態語意；不得因套用 command wrapper 自動重送社交寫入。 |
| 語音上傳／管理 | `app.js` voice upload、`voice-message-ui.mjs` | blob upload/body 有界、錄音 intent 與 channel 世代、report/block/unblock 名單讀寫排序；錄音上限不等於 upload deadline。 |
| 拍賣非交易資料／郵件徽章 | `auction-client.mjs` watch/mail-meta、`auction-shell.mjs` summary | 非 command 寫入／單次 GET 分開驗證；owner/read/push serial；不因可見性 Observer 自動補整包；不宣稱交易 POST 修好就涵蓋所有非交易 caller。 |
| Admin Server Ops | `admin/server-ops.js` | status、health、角色／support modal、autonomy、start/restart/stop 的期限與讀寫 ticket；busy 必須有自己的 finally；寫入未定不得自動重送。 |
| Admin Rescue | `admin/server-ops-rescue-api.mjs` | GET/POST/result GET 都有界；保留 requestId、角色 resultUrl、revision/item 驗證；PENDING 不等於失敗；恢復契約交後端核定，不恢復輪詢。 |
| Admin Observatory | `admin/observatory.js` | 捕捉 window/mode/read ticket；有界 fallback；舊 1h 結果不得覆蓋新 24h；禁止新增週期讀取。 |
| 靜態索引／素材 | `ro-asset-resolver.js`、`original-minimap.js`、`rainbow-item-search.js`、`app.js` manifests/skill trees/map-info/fld2 | JSON/blob/arrayBuffer/解壓／image decode 全鏈有界；共享 ETag/cache 保留；map/view/reveal/disposed gate；不把資產失敗當交易失敗。 |
| 特效／影片音訊 | `card-synthesis-effects.mjs`、`card-synthesis-reveal.mjs`、`kafra-film.mjs`、`kafra-surface.mjs`、`poc/auction-v1/app.js` assets | 佇列有界、one-shot finish、釋放 slot/URL/listener、過期結果不雙減計數；保留 `service-entry-heimdall.mjs` 已有有限播放 gate。 |
| 觀測資料 | `player-web-observability.js`、`app.js` telemetry | 有限 transport、無 UI 採用時不硬加角色鎖；只在事件送、批次 ≤8KB、不重送、不阻離頁，不成為指令權威。 |

## 退役／休眠殘留：最晚 2026-11-15 拆除或由中控列明接續批次

- 舊 job-target/job-change、quest-runtime/onboarding/eden/task、persistent-life、舊 supply form、`config-editor.js`：先核對當前可達性及自動 caller，再拆除；不得為了測試恢復任務、角色日誌或 retired UI。
- `world-tree/core.mjs` 的空 generated registry／休眠入口：不拿休眠測試冒充現役玩家驗收；如未來復用，先補生命週期與登記，不在 W2-F 新增服務。
- 文字信維持停用；殘留 compose UI／client 必須對齊 gate 或拆除，不啟用 sendText。
- 不因此重開 Admin identity。維持 Cloudflare Access 邊界，Player／Support-only 不得取得 Admin data。

## 合併前門檻

1. 每個有效 consumer 的成功、錯誤、finally、過期導航與 pending 清理都有 owner/view/intent 測試。
2. 非遊戲指令 HTTP 不套用 W2 的同 ID 自動重送；期限不等於寫入失敗。
3. 既有 409、auth、ETag、單次使用者讀取契約不得改成 retry loop／輪詢。
4. 依當時存在的 flow-registry 登記路由、fetch、計時器；不得放寬守門。
5. 補 N=1000 的 SQL／頻率／bytes 與真實玩家延遲證據；沒有證據寫 UNKNOWN。
