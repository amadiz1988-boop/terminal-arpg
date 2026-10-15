# OAuth 登入與帳號註冊 V1

狀態：source candidate，未部署（2026-10-02）。

## 政策

- 玩家只能以 Google 或 Discord 登入建立帳號；首次登入即建立，綁定一種即可遊玩。
- 帳號密碼註冊關閉；既有帳號密碼仍可登入。
- 開發端保有註冊權：Cloudflare Access Admin 網域、本機 admin token（`RO_LOCAL_ADMIN_TOKEN`），或未經 Cloudflare 的本機直連。
- 刪除角色與未來的角色自主需同時綁定 Google 與 Discord。

## 必要設定（Dashboard 環境變數）

| 變數 | 說明 |
|---|---|
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google Cloud Console 的 OAuth 用戶端（網頁應用程式） |
| `GOOGLE_REDIRECT_URI` | `https://<玩家網域>/auth/google/callback` |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Discord Developer Portal 的 OAuth2 應用程式 |
| `DISCORD_REDIRECT_URI` | `https://<玩家網域>/auth/discord/callback` |

Google 用戶端需在「已授權的重新導向 URI」登記上述網址，同意畫面範圍只需 `openid` 與 `profile`。Discord 需在 OAuth2 Redirects 登記網址，範圍為 `identify`。回呼網址必須與玩家實際使用的網域一致，否則伺服器拒絕。

秘密只放在 Production 環境設定，不進 Git。未設定時登入鈕停用，Dashboard 其他功能不受影響。

## 路由

| 路由 | 用途 |
|---|---|
| `GET /auth/{google,discord}` | 以 HTTP 303 See Other 導向供應商授權頁；首次登入建立帳號 |
| `GET /auth/{google,discord}/callback` | 回呼，回到 `/?google=…` 或 `/?discord=…` |
| `POST /api/account/{provider}/link` | 已登入帳號綁定另一種方式 |
| `POST /api/account/{provider}/reauth` | 刪除角色前重新驗證身分 |
| `DELETE /api/account/{provider}` | 解除綁定；需保留另一種登入方式 |

OAuth 開始流程的成功狀態固定為 303，`Location` 指向 Google 或 Discord 授權頁，並設定短效 flow cookie。驗收以 303、供應商網址與 flow cookie 為準。

## 資料

- `account_external_identity`：每帳號每服務一筆，服務端使用者 ID 全域唯一。
- `web_oauth_state`：一次性 state，綁定瀏覽器 cookie 與目前 session；intent 為 LOGIN、LINK、REAUTH。
- `web_account_reauth`：刪除角色用的重新驗證，10 分鐘有效，刪除成功時清除。

## 2026-10-02 已申請的憑證

- Google Cloud 專案 `ghost-island-login`，Google Auth Platform 品牌名稱「鬼島傳說」，使用者類型「外部」，發布狀態「實際運作中」。授權網域 `g8land.com`，首頁 `https://play.g8land.com/`，隱私權政策 `https://play.g8land.com/privacy.html`（本分支 `ops/ro-stack/dashboard/privacy.html`，需隨部署上線）。未上傳標誌、只要求非敏感範圍，因此不需送審。
- Google OAuth 用戶端：網頁應用程式「Ghost Island Dashboard」，重新導向 `https://play.g8land.com/auth/google/callback`。2026-10-02 以無效授權碼測試，Google 回 `invalid_grant`，代表用戶端與密鑰有效。
- Discord 應用程式「鬼島傳說」，Client ID `1555438533362327615`，重新導向 `https://play.g8land.com/auth/discord/callback`。2026-10-02 以 client credentials 取得應用程式 token（HTTP 200），密鑰有效。
- 兩組密鑰保存在本機 `C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json`，權限只限 Administrator 與 SYSTEM，不進 Git、未寫入 Production。部署時需讓 `dashboard-service.ps1` 以環境變數傳給 Dashboard；目前的啟動腳本尚未傳入這些變數。
- Google 同意畫面的使用者支援信箱為專案擁有者的 Gmail，玩家可見；日後可在「品牌」頁改為 Google 群組信箱。

## 未驗證

實際 Google／Discord 授權、Production 建帳號、TEST_PLAYER Browser 驗收均未執行。
