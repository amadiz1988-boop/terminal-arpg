# World Tree Auction V1 isolated preview

拍賣場 UI 隔離預覽：市場、寄售、收購、郵件四個分頁，Game UI Glass 風格，手機優先。
資料為示範內容，只寫入瀏覽器 localStorage（`ghost-island.auction-v1.preview`），沒有 API、command、DB、PA 或 rAthena 呼叫。
畫面上的成交結果為本機示範收據；正式版只顯示 Native 收據與讀回結果。

## 啟動

```powershell
node ops/ro-stack/dashboard/poc/auction-v1/preview-server.mjs
# http://127.0.0.1:8796/
```

- 伺服器只綁 127.0.0.1、唯讀；道具圖示讀本機 `public/ro/client/items`。
- 七大罪影片與 BGM 為私人素材，不進 Git，從 `AUCTION_ASSET_ROOT`（預設 `C:/Users/Administrator/Pictures/ROIMG/auction-sins`）讀取。
- 檢查頁：`http://127.0.0.1:8796/check.html`，可切換七大罪、網頁 1280×720／手機 390×844，「看震撼段」直接跳到影片第 4.6 秒（`?seek=`）。
- 參數：`?reset=1` 重設示範資料、`?day=1..7` 指定星期（預設台北時間）、`?tab=market|sell|orders|mail`、`?mail=full` 信箱 100 封情境。

## 已呈現

- 每日原罪影片背景，以人物（manifest `idleFocus`）為主：手機直向時人物置中。震撼段（`shockAt` 至 `returnAt`）UI 位置與透明度完全不變：
  手機將畫面縮小並貼齊頂端，剛好填滿面板上方區域，不露出模糊區塊；桌機不縮放，畫面右移讓人物位於面板旁空白區中央，最多移一個面板寬。
- 右上角「原罪名・拍賣場管理員」。
- 市場兩層篩選：大分類（武器、防具、卡片、箱子、精煉材料、消耗品）＋小分類（武器種類、防具與卡片部位、箱子、原石／成品、消耗品用途），
  小分類顯示件數；武器與防具另有「插卡」（列出市場上該類裝備實際插著的卡片與件數，可搜尋、複選）、「未插卡」「+7 以上」。正式版小分類取自 rAthena `SubType` 與 `Locations`。
- BGM：當日曲目先播，之後依 manifest 循環；`playbackGain` 乘上全域音量。
- 視窗按鈕：喇叭（全域音量桿＋靜音）、最小化（底部膠囊還原）、關閉（回主頁面，重新開啟顯示傳送動畫）。
- 市場搜尋、分類、排序、購買；寄售上架（費用與實收試算）、下架；收購市場交貨、刊登收購（押金試算）、取消退款；郵件紅點、滿箱驚嘆號、90 封提醒、星號、領取附件、文字信 bytes 計數、公會群發。
- 市場與收購預設最新上架在前；重新整理圖示與更新時間。
- 追蹤：商品星號、市場內追蹤頁（最多 10 筆）、已下架顯示與清除。
- 收購追蹤：收購單星號、收購分頁「收購市場／追蹤 n/10／我的收購」，收滿、取消或到期顯示已結束並可清除；與市場追蹤各 10 筆。
- 郵件一鍵領取：依背包格數、負重、堆疊與 Zeny 上限判斷，不足時停用並顯示差額；單封領取同規則（示範鏡像 Native claim_admission）。
- 精煉材料新增鈣礦石、鈽鐳礦石（無原廠圖示，留空框）。
- 收購市場篩選：搜尋、四類（卡片、裝備、精煉礦石、隨機箱）、「我能交貨」（只列背包有符合道具的收購單，乾淨裝備需 +0 未插卡）、排序（單價高／低、剩餘數量、即將結束）。
- 郵件兩個入口：拍賣場郵件分頁，以及主頁面（示意主選單）的郵件；同一份資料與紅點。
- 自己的商品標示「你的商品」且停用購買；單封刪除郵件（附件未領不可刪）；role=button 列支援 Enter／空白鍵。
- 裝備洞數標籤與洞數篩選；名稱下方顯示插卡效果（twRO 客戶端說明原文），購買面板逐張列出。
- 卡片本身顯示「插部位：效果」：市場、收購單、我的寄售、上架／購買／交貨面板、刊登收購選卡提示。
- 篩選標籤自動換行；小分類預設只顯示有商品的種類，可「顯示全部」。桌機面板右緣可拖曳調整寬度（360px 至螢幕 70%，記住設定，雙擊恢復），手機滿版不提供。
- 裝備插多種卡片時，列表每種卡一行（過長截斷），購買面板逐張完整列出；同種卡合併為「×n」。右上角只顯示「原罪名・拍賣場管理員」。
- 送出期間按鈕鎖定，避免重複送出。

## 驗證（2026-10-08，Codex 內建瀏覽器）

SOURCE_SYNTAX = PASS
DESKTOP_1280X720 = PASS（面板靠左，NPC 不被遮擋）
MOBILE_390X844_NO_HORIZONTAL_OVERFLOW = PASS（scrollWidth = clientWidth = 390）
SHOCK_CAMERA = PASS（390×844：畫面 0～296px 填滿面板上方，左右無空隙；1280×720：右移 86～112px，人物完整位於面板右側；面板 opacity 1、transform none，震撼段可點擊）
MARKET_SUB_FILTER = PASS（武器 7 件；短劍＋7 以上 2 件；短劍＋未插卡 2 件；武器卡 3 張）
CARD_FILTER = PASS（武器插卡清單：海葵 2、木乃伊 1、瘋兔 1；選海葵列出 2 件）
MAIL_TWO_ENTRIES = PASS（主頁面領取附件後未讀 3→2，拍賣場郵件同步顯示已領取、未讀 2）
ORDER_FILTER = PASS（全部 7；隨機箱 2；我能交貨 3，+4 鐵盾正確排除；搜尋「鋁」1；單價低排序正確）
WATCH_REFRESH_CLAIM = PASS（追蹤第 11 筆提示上限；買下追蹤品後顯示已下架 1，清除後 9/10；重新整理更新時間；?bag=full 一鍵領取停用「需要 2 格，剩 1 格」；一般情況領取 4 件，背包 89→91、負重 1,500→2,270）
ORDER_WATCH = PASS（追蹤 2/10；交滿 7 張波利卡片後顯示已結束 1，清除後 1/10）
REVIEW_FIXES = PASS（你的商品標示、Enter 開啟、購買停用；刪除後 90→89；附件未領無刪除鈕）
SLOTS_CARD_EFFECT = PASS（武器 7 件皆有洞數標籤與效果行；還有空洞 5 件、2 洞 3 件；購買面板 3/3 已插滿與海葵效果；390 寬 panel scrollWidth=clientWidth=357）
CARD_SELF_EFFECT = PASS（市場卡片 4 筆、卡片收購 2 筆、我的寄售、上架面板皆顯示插部位與效果）
CHECK_PAGE = PASS（手機 100%、網頁 75% 置中，七罪與震撼段切換）
WRAP_RESIZE = PASS（拖曳 460→660px 並於重整後保留；武器小分類顯示短劍 6、杖 1，顯示全部 17；390 寬分類兩排、無溢出、把手隱藏）
MIXED_CARDS = PASS（+6 笨拙短劍插海葵、木乃伊、瘋兔：列表三行、面板三列完整效果，卡名不換行）
FLOW_CLICK_THROUGH = PASS（購買、上架、無法交易提示、收購交貨、領取附件、標題超長停用、音量、最小化、關閉與重新開啟）
CONSOLE_ERRORS = 0
BROWSER_UI = LOCAL_PREVIEW_ONLY
PRODUCTION_TOUCHED = NO
PLAYER_WEB_INTEGRATION = NOT_STARTED
