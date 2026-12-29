# 氣象藝術：三件雲端工作的共同規則

放置型 RO 網頁遊戲，畫面用 roBrowserLegacy 改的 WebGL2。目的：全服同一場異常氣候，在某張地圖某個座標附近發生；跑馬燈播報時同時播主播語音，玩家可以過去欣賞。只是觀賞，不扣血、不影響怪物與掛機。
中控在使用者的 Windows 電腦上負責審查、補座標、接音檔、接舞台、真畫面與真手機驗收、合併、上線。颱風天大浪（含瘋狗浪，算同一個事件）與海面由本機做。

- 一律用繁體中文回覆與寫 PR。先讀 `AGENTS.md`、`docs/WEATHER_DISASTER_DESIGN.md`、`docs/WEATHER_REFERENCE_RESEARCH.md`、`docs/WEATHER_BROADCAST_SCRIPTS.md`。衝突時以工作單為準。
- 從最新 `main` 開新分支。只新增檔案；接舞台只寫接點說明。不碰 `odin-sea*.mjs`、`odin-glass.mjs`、`odin-npc-chat.mjs` 和既有特效檔，不改 Native，不加輪詢。
- 預設關閉；關著時畫面、下載、請求零變化。
- 效能對象是 iPhone 14 Pro 標準畫質。用運算量、面積、取樣次數、繪製次數說明成本，不要把雲端軟體繪圖的時間當手機數字。時間變數取餘數，避免跑久了抖動。
- 公開倉庫：不得放音檔、金鑰、私人素材；不得複製有授權問題的程式碼或圖片，參考來源寫明。
- 不 force push、不推 main、不用 `--no-verify`、不合併、不部署。先紅後綠的測試。完成開一個 PR。提交訊息結尾加 `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`。
