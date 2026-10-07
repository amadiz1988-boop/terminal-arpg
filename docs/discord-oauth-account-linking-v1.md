# Discord OAuth 帳號綁定 V1

## 現況

Ghost Island 的帳號權威仍是 rAthena login.account_id，角色權威仍是 char.account_id。Discord 只提供外部 identity assertion；永久查找鍵是 discord_user_id，顯示名稱與頭像只作呈現。

現行候選支援既有 Ghost Island 帳號綁定 Discord／Google，以及已綁定帳號的 provider 登入。Dashboard 注入既有 `provisionOAuthAccount` 後，首次 provider 登入沿 `login.account_id` 建帳，再進入既有選角／創角流程。未注入 provisioning 的獨立 adapter 仍拒絕未知 identity；這是 adapter 邊界測試，不代表 Dashboard 禁止新玩家登入。

老玩家先用原帳號登入，在「系統 → 帳號」綁定 provider，保留原 account_id、角色與資產。新玩家從登入頁選 Google 或 Discord。相同 provider identity 再次登入回到同一帳號；雙 provider 必須在已登入帳號內逐一綁定，不依同 email 自動合併。已綁其他帳號的 identity 會拒絕。

## 設定

以環境變數提供：

DISCORD_CLIENT_ID
DISCORD_CLIENT_SECRET
DISCORD_REDIRECT_URI=https://<public-host>/auth/discord/callback
DISCORD_LINK_REQUIRED=false
DISCORD_GUILD_ID=
DISCORD_GUILD_MEMBERSHIP_REQUIRED=false

DISCORD_CLIENT_SECRET 僅供 Dashboard server 使用，不寫入 repository、HTML、JavaScript、cookie 或資料庫。OAuth 只要求 Discord identify scope，callback 採 authorization-code server-side exchange。

## 安全邊界

web_oauth_state 綁定 state hash、瀏覽器 flow cookie、原始 session hash、provider、意圖、redirect URI 與十分鐘期限。callback 會以交易消耗 state，重播與跨瀏覽器 callback fail closed。成功綁定或登入會刪除舊 ro_session 並建立新 session。

account_external_identity 以 (provider, provider_user_id) 與 (account_id, provider) 唯一索引保證一個 Discord identity 只能指向一個帳號，一個帳號每個 provider 只能有一筆綁定。

解除綁定只在既有 Web 密碼憑證或另一個 provider 綁定仍存在時允許。沒有其他合法登入方式時拒絕解除，避免把玩家鎖在帳號外。

## 路徑與測試

GET  /auth/discord
GET  /auth/discord/callback
GET  /api/account/discord
POST /api/account/discord/link
DELETE /api/account/discord

node scripts/test-discord-oauth-account-linking.mjs 驗證 linked login、unknown identity、同一 Discord ID 第二帳號拒絕、state invalid、callback replay、缺 secret、session rotation、安全解除綁定與 DISCORD_LINK_REQUIRED gate。

node --test scripts/test-discord-identity-store.mjs 驗證 state expiry／provider／session／redirect 綁定、transaction rollback、unique-key race、support session 邊界、secret redaction、secure cookie、origin／host gate 與 guild extension seam。

Google 使用對應 `/auth/google`、`/auth/google/callback`、`/api/account/google` 與 POST `/api/account/google/link`，設定為 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GOOGLE_REDIRECT_URI`。兩 provider 共用 `oauth-account-auth.mjs` 與 provider-scoped identity store。

## 2026-10-07 驗證邊界

本輪獨立候選以已發布產品基線 `3316c7e3a8008951dde24f7b269cc5d3c62c3f23` 開始，沿用現有 auth、identity store、provisioning、UI 與 launcher；未引入其他延遲候選或新的認證框架。

既有直接測試：`node --test scripts/test-google-oauth-account.mjs scripts/test-discord-oauth-account-linking.mjs scripts/test-discord-identity-store.mjs`，36 個 TAP 測試通過，其中 Discord script 另含 11 checks。測試使用假的 provider／資料庫契約，不代表真人 provider 或 MariaDB 交易驗收。

新增 `node --test scripts/test-player-oauth-flows.mjs`，17 項通過。直接串接真實 provider factory、共用 auth 與 identity store，驗證兩 provider 老玩家綁定／雙綁／重登入、新玩家首次建帳／重登入、他帳號衝突、session 變更及撤銷、取消與重播、重複 identity 插入的交易回滾。fixture 的 provision callback 及記憶體 SQL 不等同 Dashboard 實際 provisioning SQL 或 MariaDB storage engine；角色／資產 sentinel 只能證明這組契約沒有寫入資產，實際玩家資產仍須 live readback。

新增 `node --test scripts/test-player-oauth-ui.mjs`，32 項通過：抽取實際 app 函式／handler，驗證按鈕 availability、LINK POST → authorization redirect、錯誤提示、callback 訊息、新玩家空白角色槽 → 創角頁。此為記憶體 DOM／API component 測試，不計入 Browser PASS。以上五支 suite 合計 85 個 TAP 測試通過。

唯讀觀察：受保護設定的六個鍵 presence 與 accepted callback 檢查通過；公開匿名 `/api/session` 回報 Google／Discord `configured=true`；公開 Browser 兩個登入按鈕可見且 enabled。這些僅證明設定及入口，老玩家綁定、新玩家 provider 授權／建帳／創角的真人完成結果均為 NOT MEASURED。

四條正式驗收路徑：老玩家 Google LINK、老玩家 Discord LINK、新玩家 Google LOGIN → 創角、新玩家 Discord LOGIN → 創角。部署 owner 應在同批准入完成後，用指定測試身分逐條驗證 callback、同 account_id 重登入、角色及資產保留、雙綁定與他帳號衝突。使用者回報的「老玩家無法綁」目前缺少可重現錯誤碼／失敗步驟，FIRST_BROKEN_TRANSITION = UNKNOWN；不可把 source PASS 寫成已修復。

| 路徑 | source 接線 | 隔離 auth/store fixture | 真人 provider／玩家完成 |
| --- | --- | --- | --- |
| 老玩家 Google 綁定 | 已存在 | PASS，原 account_id 保留 | NOT MEASURED |
| 老玩家 Discord 綁定 | 已存在 | PASS，原 account_id 保留 | NOT MEASURED |
| 新玩家 Google 登入及創角 | 已存在 | 建帳／重登入 PASS；Native 創角未測 | NOT MEASURED |
| 新玩家 Discord 登入及創角 | 已存在 | 建帳／重登入 PASS；Native 創角未測 | NOT MEASURED |

本輪 finding 處置：過期文件 `FIX_MINIMAL`；四條流程缺少串接回歸測試 `FIX_MINIMAL`；既有登入／綁定核心 `NO_FIX`，目前無可重現斷點；解除綁定後其他帳號投影的同步問題留作後續 `NO_FIX`，未納入本次登入／綁定範圍，未改解除邏輯。

Provider console 仍須以真人流程驗證：accepted redirect 必須分別為 `https://play.g8land.com/auth/google/callback`、`https://play.g8land.com/auth/discord/callback`；設定存在不證明 provider console、測試使用者或同意畫面可用。秘密保留在受保護設定，回報只含 presence 與錯誤碼。

參考契約於本輪查核：[Google Web Server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)、[Discord OAuth2](https://docs.discord.com/developers/topics/oauth2)。現行 flow 使用 server-side code exchange 與 UserInfo identity；沒有消費 ID token，未宣稱具備 ID-token nonce 或 PKCE 驗證。

### 同日 TEST_PLAYER 限診斷 Browser 結果

PC 授權後，111 已待命，112 明確回覆未占用 150105，才執行既有 TEST_PLAYER 正常登入。系統 → 帳號實際顯示 Google、Discord 均未綁定且 LINK 按鈕可用。各點擊一次後，Google 到 `accounts.google.com/v3/signin/accountchooser`；Discord 到 `discord.com/login` 的帳戶選擇頁。未選外部帳戶、輸入外部憑證或完成授權。

兩個 LINK 入口的 Browser 導頁通過，未重現入口錯誤。現有 source handler 使用 POST `/api/account/google/link`、`/api/account/discord/link`；本次 Browser 工具沒有擷取 HTTP status/body，不能把導航成功寫成 HTTP 200 或 callback PASS。

返回遊戲後重新讀取帳號頁，兩個 provider 均仍顯示「未綁定」。角色名稱與畫面 Zeny 9,685 保持相同；沒有提交 gameplay command。已正常登出並觀察到登入表單，關閉本窗建立的分頁並向 PC 釋放時段。正常登入及兩次 LINK 會建立 session／短期 OAuth state，故本輪屬限定認證診斷，不能寫成完全唯讀；未修改 identity mapping、角色、SQL、credentials 或服務。

完整 provider consent → callback → mapping，以及四條真人端到端流程仍未驗收。若原玩家仍失敗，最小補充為：使用原帳號進系統 → 帳號，點問題 provider，記錄失敗位於遊戲帳號頁、外部登入頁或授權返回後，以及可見錯誤文字。請勿提供密碼、token、cookie 或完整 callback URL。

本機證據：`C:/Users/Administrator/Documents/Codex-Research/g104-latency-20261007/oauth-browser-link-diagnostic.json`、同目錄 `oauth-account-before.png`、`oauth-account-after.png`、`oauth-diagnostic-logout.png`。JSON 僅保留 provider origin/path 及操作結果，未保存外部帳戶、query 或憑證。

Guild membership 只保留 extension seam，沒有 Bot、踢人、Role 或 feedback bot。
