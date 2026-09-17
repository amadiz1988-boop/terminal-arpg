---
name: ro-original-ui
description: 在 terminal-arpg 處理 Ragnarok Online 原廠、官方、RO 原版、1:1、同步原廠或「跟 RO 一樣」的 UI／UX、音效、Sprite、按鈕、視窗、Tab、Icon、Cursor、Tooltip、聊天、狀態、技能、裝備與道具介面時，強制採 Original Asset First，完成來源、尺寸、狀態、原廠行為、Web 視覺比較與 provenance 驗證。找不到原廠素材時停止仿製並明確留白。
---

# RO Original UI

每次啟用後，先讀：

- `docs/ro-ui-original-baseline.md`
- `docs/ro-ui-restoration-progress.md`
- `docs/ro-ui-asset-index.json`
- `docs/ro-ui-sound-index.json`
- `docs/RO_OFFICIAL_UI_ASSET_POLICY.md`

Repository 與合法持有的本機 RO Client 是本工作線的事實來源。原始 Client 與 GRF 永遠唯讀。

## 絕對規則

**「原廠還原任務中，未經來源驗證的視覺資產，視同不存在。」**

當需求包含「原廠」、「官方」、「RO 原版」、「1:1」、「同步原廠」或「跟 RO 一樣」時，必須依序完成：

1. 搜尋原廠 asset。
2. 確認 source path。
3. 確認尺寸、格式與所有已知 states。
4. 用原廠 Client 實際畫面、可追溯官方 screenshot 或可重現行為確認用途、位置與互動。
5. 完成 Web 接入、視覺比較、測試與 provenance 後，才可宣稱完成。

素材存在只代表 `SOURCE VERIFIED`。未確認原廠畫面與行為時，不得標記 fidelity A 或 `VERIFIED`。

## 證據優先順序

1. Tier 1：合法持有的原廠 Client、`data.grf`、`data0.grf`、`event.grf`、Skin、BMP、TGA、PNG、SPR、ACT、PAL、WAV、MP3、OGG。
2. Tier 2：原廠 Client 實機畫面、官方 screenshot、原廠 animation 與 interaction。
3. Tier 3：鎖定版 rAthena、Client data mapping、item／skill／status／cursor／sound 對照。
4. Tier 4：官方文件及可追溯社群研究。前三層不足時才使用；不得取代本機原廠 Client 證據。

若需 Tier 4 外部研究，先查 `ops/research/external-reuse-registry.json`；仍缺資料時只做定向增量研究。

## 固定工作流程

```text
REQUEST
→ REPOSITORY CHECK
→ ORIGINAL CLIENT ASSET SEARCH
→ SOURCE VERIFICATION
→ ORIGINAL SCREEN BEHAVIOR CHECK
→ READ-ONLY EXTRACTION
→ LOSSLESS WEB CONVERSION
→ IMPLEMENT
→ ORIGINAL VS WEB VISUAL COMPARE
→ TEST
→ PROVENANCE RECORD
```

禁止從需求直接跳到 CSS、Canvas 或生成圖。

### Repository Check

1. 讀 `AGENTS.md` 與上述基準、索引、進度文件。
2. 檢查 `git status`，保存其他工作中的變更。
3. 定位真正玩家入口 `ops/ro-stack/dashboard/`、目前元件、CSS、事件與資產引用。
4. 先查兩份 JSON 索引；已驗證且仍對應同一 Client hash 的素材直接沿用。

### Asset Search

- Client 預設位置由 `RO_CLIENT_DIR` 指定，未指定時才使用索引記錄的本機路徑。
- Default Skin 使用 `scripts/import-ro-default-skin.mjs`。
- GRF 清單先用 `scripts/index-ro-grf.mjs` 定向搜尋。
- 已知 UI asset 可用本 Skill 的 `scripts/extract-ro-ui-assets.ps1` 唯讀抽取；request 放在 `references/`，輸出放 `public/ro/client/ui/original/` 或臨時目錄。
- BMP Web 轉換使用 `scripts/convert-bmp-transparent.ps1`，保留原 BMP，PNG 只進行洋紅色鍵色透明處理。

不得全量解包 GRF 只為尋找單一元件。

## 找不到素材

固定回報：

```text
【尚未找到原廠素材】
已查位置：<Client／GRF／索引／畫面>
缺少內容：<asset／state／behavior／font>
下一步：<定向研究方向>
```

接著停止該元件的原廠實作。使用者明確同意 placeholder 後才可建立替代品，並標記：

```text
fidelity: D
provenanceStatus: PLACEHOLDER_AUTHORIZED
```

不得把 placeholder、近似 CSS 或生成資產標為原廠。

## 禁止行為

- 自畫類 RO 按鈕、Icon、Sprite 或 Cursor。
- 猜測 gradient、尺寸、間距、state、音效或字體。
- 使用現代 Web／Tailwind 預設元件宣稱原廠還原。
- 以 CSS 仿圖取代已存在的原廠 bitmap 或 9-slice。
- 對找不到的資產偷偷生成替代品。
- 修改原始 Client、GRF、SPR、ACT、BMP、WAV。
- 將論壇程式碼或來源不明 binary 放進 production。

## Provenance Gate

正式採用每個資產時，必須在對應 JSON index 記錄：

```text
id
category
sourceType
sourceArchive 或 sourceClientPath
sourcePath
sourceSha256
archiveSha256（GRF 來源）
format
width / height 或音訊 bytes
states
intendedUse
clientExecutableVersion
clientExecutableSha256
modified
conversion
webOutput
webOutputSha256
sourceVerified
clientBehaviorVerified
implementationStatus
evidence
```

下列任一缺失時，最高只能 `RESEARCHING` 或 `SOURCE VERIFIED`：來源、hash、尺寸／長度、用途、轉檔記錄、Client hash。

## 元件研究清單

每輪只研究需求涉及的類別，並更新進度：

- Window Chrome：外框、title bar、角落、關閉、最小化、resize、背景、分隔線、9-slice、tile／stretch。
- Buttons：normal、hover、pressed、disabled、focused、一般、加減、OK、Cancel、Equip、Use、Learn、Reset。
- Tabs：active、inactive、hover、border、spacing、height、字位。
- Scrollbars：track、thumb、方向箭頭、hover、pressed。
- Checkbox／Radio／Select：checked、unchecked、disabled、selected、dropdown。
- Text／Chat Input：border、background、padding、caret、selection、send、channel。
- Inventory／Equipment：slot、hover、selected、equipped、disabled、padding、amount、refine、card、tooltip。
- Skill／Status：frame、level、points、prerequisite、說明、六圍、衍生數值與按鈕。
- Item／Skill Icons、Cursor、Tooltip、Chat colors、UI sounds、Typography。

原字型無法合法供 Web 使用時，文件固定標示 `ORIGINAL FONT UNAVAILABLE`，fallback 只能列為 Web 適配。

## UI Sound 規則

- WAV 的來源驗證與「原廠 Client 在何事件播放」分開記錄。
- Web 只呼叫 semantic event，例如 `playUiSound('ui.button.confirm')`；實際檔案由集中 mapping 決定。
- 已驗證 WAV 但尚未驗證原廠觸發時機時，標記 `assetVerified: true`、`clientBehaviorVerified: false`。
- 禁止在每個按鈕各自 hardcode WAV 路徑。

## 視覺驗收

每個完成元件保存：

1. Original RO screenshot 或可追溯原廠畫面證據。
2. 相同狀態、相近 viewport 的 Web Dashboard screenshot。
3. geometry、spacing、border、icon、font、colors、states 差異。
4. Desktop 與 Mobile 實機結果。
5. asset URL、computed size、state 切換與載入錯誤測試。

環境無法取得原廠畫面或 Web 實機 screenshot 時，明確標記未驗證。DOM、CSS 字串或 HTTP 200 不能取代視覺驗收。

### Mobile Fill Gate

- 原廠固定尺寸素材進入手機版時，保留原始長寬比例並等比例適配可用欄寬。
- 390×844 必須量測元件實際 painted bounding box、可用欄寬、左右留白與水平 overflow。
- 因固定桌面尺寸造成大面積無用途留白時，`MOBILE_CHECK = FAIL`。
- 手機主要內容元件寬度低於可用欄寬 90% 時，必須提供原廠比例縮放或有來源證據的排版理由。
- 比例縮放只改 Presentation Layer，不改資料、互動、點擊區語意與遊戲邏輯。
- 不得用現代 Card、重排欄位或自製背景填補留白。

### Desktop / Web Fill Gate

- 專用 Web 區段只呈現一個原廠固定尺寸視窗時，必須依可用欄寬等比例適配，不能直接停留在原始像素尺寸並留下大面積無用途留白。
- 1024×768 與 1440×900 必須量測原廠內容 painted width、可用欄寬、比例、置中狀態與水平 overflow。
- 單一主要視窗低於可用欄寬 50% 時，`DESKTOP_CHECK = FAIL`；原廠實機證據確認該視窗需要與其他浮動視窗並列時才可保留原尺寸。
- 放大必須維持原始長寬比例、像素邊界與欄位順序，並設定有紀錄的 scale 上限，避免隨超寬螢幕無限制增大。
- Desktop 與 Mobile 必須各自決定比例，不能把其中一種 viewport 的固定尺寸直接套用到另一種 viewport。

### Mobile Touch Gate

- 原廠圖示小於 24 px 時，不得直接把 bitmap 尺寸當成手機唯一命中區。
- 保留原廠圖示與位置，另外擴充透明語意命中區；同一列可使用完整列寬，按下後仍只能送出該列原本的 action。
- 相鄰命中區不得重疊；disabled、loading、pointer capture 與長按停止狀態必須維持原行為。
- 390×844 必須量測每個主要 action 的 painted hit box。密集原廠列至少要有一個軸達 44 px，另一軸不得低於該列完整高度。
- 實機測試必須從圖示中心與擴充區邊緣各觸發一次，確認命中同一 action；DOM click 或 CSS 尺寸字串不能取代觸控事件驗證。

### Composite Layout Gate

原廠固定尺寸視窗含紙娃娃、影子、箭頭、插槽等多層內容時，必須驗證完整合成結果，不能只驗證個別 bitmap：

- 所有層先在原廠素材座標系內定位，再對整個視窗等比例縮放。不得分別拉伸背景、紙娃娃或控制元件。
- Desktop 與 390×844 都要量測控制元件尺寸、中心座標、紙娃娃腳底至影子中心距離，以及控制元件與紙娃娃／插槽的交疊面積。
- 紙娃娃必須站在原廠影子的合理中心位置。腳底與影子因縮放形成明顯斷層時，`COMPOSITE_LAYOUT = FAIL`。
- 視覺箭頭可依使用者核准的 Web 適配縮小或移到中央框線外側，但必須保留原廠各狀態資產、鏡像對稱與可操作命中區，並在進度文件記錄偏離原廠的原因。
- 縮小 bitmap 時，透明命中區與 bitmap 分離處理。命中區不得遮住裝備插槽、紙娃娃拖曳區或相鄰 action。
- 手機填滿寬度後仍須重新檢查箭頭視覺尺寸。整窗放大造成次要控制元件過大、遮住內容或改變資訊層級時，`MOBILE_CHECK = FAIL`。
- 驗收 screenshot 必須同時看得到視窗框線、左右控制元件、紙娃娃腳底與完整影子；局部截圖不能取代完整合成驗收。

## Fidelity 分級

- A：原廠素材、原廠尺寸、原廠畫面與行為全部驗證。
- B：原廠素材已驗證，Web 因觸控、響應式或可用性有記錄清楚的適配。
- C：已有部分原廠素材，仍缺 state、畫面、字型或行為證據。
- D：已授權 placeholder 或既有仿製介面。

## 完成 Gate

只有下列條件全部成立，才能回報該元件完成：

```text
SOURCE_VERIFIED = PASS
CLIENT_BEHAVIOR_VERIFIED = PASS
WEB_INTEGRATION = PASS
ORIGINAL_VS_WEB_COMPARE = PASS
DESKTOP_CHECK = PASS
DESKTOP_FILL = PASS
MOBILE_CHECK = PASS
MOBILE_FILL = PASS
MOBILE_TOUCH = PASS
COMPOSITE_LAYOUT = PASS
PROVENANCE_RECORDED = PASS
NO_UNVERIFIED_VISUAL_ASSET = PASS
```

未全部通過時，回報精確狀態與缺口，不以「已完成」概括。
