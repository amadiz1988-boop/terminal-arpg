# 手機效能自動檢查（不用顯示卡的部分）

先讀 `cloud-common.md`。等 `fix-main-reds` 完成後才開始。目標：以後有人加了會讓手機變慢的寫法，提交時就會紅。

## 已知事實
- `scripts/check-webkit-slow-paths.mjs` 已在擋一種慢寫法（每格刪改共用物件上的名字），附登記表 `ONCE`。照它的形式擴充，**不要另做一套**。
- 地圖、角色素材是私有的，雲端沒有。所以這張只做「讀程式碼就能判斷」的檢查；真的跑四個場景數繪圖次數的部分留本機。

## 要做
1. 擴充檢查，抓每格會執行的程式裡這幾種寫法：
   - 會讓主程式停下來等顯示晶片：`readPixels`、`getError`、`checkFramebufferStatus`、`isTexture`、`isFramebuffer`、`isRenderbuffer`、`getTexParameter`、`fenceSync`、`getQueryParameter`、`isEnabled`，以及用 `getParameter` 問混色、深度、遮罩、清除色、裁切框、`VIEWPORT`、`ACTIVE_TEXTURE`。`getParameter` 問「現在綁著誰」不會等，不要報。
   - 遊玩中拿畫布當來源上傳貼圖（`texImage2D`／`texSubImage2D` 的來源是 canvas）。
   - 遊玩中解圖：`toDataURL`、`getImageData`。
   - 著色器裡上下界寫反的 `smoothstep`（若 `fix-main-reds` 已做掃描，接同一支）。
2. 現有的每一處都登記：檔名、什麼時候跑、為什麼可以。查不出何時跑的標「未確認」，不要硬說安全。
3. 新增沒登記的就紅；登記了卻已不存在的也紅。
4. 寫 `docs/PERF_RULES.md`（一頁內）：開工前五個問題——能不能先算好？和上一格一樣嗎？玩家看得到嗎？成本會不會跟著數量長？佔預算多少？標準機 iPhone 14 Pro、標準畫質：每格畫圖 8 毫秒內、主程式 4 毫秒內。

## 完成條件
- 對 `main` 跑是綠的；每一類各有一個故意加進去會紅的測試、一個不該報的例子。
- 執行 20 秒內，不開瀏覽器，接進現有的快速檢查。
- 附「未確認」清單，給本機用真機查。

不改任何產品程式；發現真的慢的地方只列出來。
