# 時裝紙娃娃素材格式（G8L-211 W-ASSET）

依據：紙娃娃時裝設計 v5 §3.2.3、§3.3.2～§3.3.4。產生器 `scripts/build-ro-costume-paperdoll.mjs`，測試 `scripts/test-build-ro-costume-paperdoll.mjs`（CI）。
素材本身（PNG、view json、`index.json`）**不進 Git**（`.gitignore` `/public/ro/client/costume/`）；Git 只放產生器、本格式、測試，以及之後的雜湊紀錄。

## 1. 來源

- 本機台服用戶端三個 GRF，**只讀**。`scripts/extract-ro-costume-sprites.ps1`（GrfCL）只抽清單內的檔到 `--source` 資料夾（路徑照 GRF 內原樣），並寫一行一檔的 TSV：`路徑 GRF|MISSING bytes sha256 也在哪些GRF`。同一路徑在多個 GRF 時取 data.grf > data0.grf > event.grf（INFERENCE：data.grf 是有更新的那包；TSV 會記下其他 GRF）。
- `--verify-client`：三個 GRF 的 SHA-256 必須等於 `public/ro/client/manifest.json` 的 `archives`。
- 對照表（Lua 5.1 byte碼，用 `scripts/lib/ro-lua51.mjs` 的表格直譯器讀，只支援 11 個指令，碰到其他指令整檔失敗、0 寫入）：
  - 頭飾：`datainfo/accessoryid.lub` → `datainfo/accname.lub`，`AccNameTable[view]`＝`_名稱`；圖 `data\sprite\악세사리\<남|여>\<남|여>_名稱.act/.spr`。
  - 披肩：`datainfo/spriterobeid.lub` → `datainfo/spriterobename.lub`，`RobeNameTable[view]`＝名稱；ACT `data\sprite\로브\<名稱>\<남|여>\<職業>_<남|여>.act`；SPR 先找同資料夾同名 `.spr`，沒有就用共用的 `data\sprite\로브\<名稱>\<名稱>.spr`。
  - 同檔的 `RobeTopLayer`（披肩 id 清單）照抄成 robe json 的 `topLayer`；用戶端 `IsTopLayer()` 只是查這張表（INFERENCE：函式常數只有 `ipairs`、`RobeTopLayer`）。這個用戶端沒有 `_New_DrawOnTop`。
- View 清單：`--head`／`--robe` 指定；`--all`＝轉蛋池（`docs/ro-asset-index/gacha-costume-pool.tsv` ＋ `equipment.json` 的 `viewId`，`equipMask & 8192` 為披肩）。**S0 目視通過前不得跑 `--all`**。

## 2. 輸出（`--out`，正式是 `public/ro/client/costume/`，網址 `/ro/client/costume/…`）

所有檔名＝`<名>.<該檔 SHA-256 前 16 碼，小寫>.<png|json>`（只有 `index.json` 例外）。同名＝同內容，所以只增加、不覆蓋。

### 2.1 `index.json`（`ro-costume-index-v1`）
```json
{ "schema": "ro-costume-index-v1",
  "assetSetSha256": "<見下>",
  "head": { "<view>": "head/<view>.<h16>.json" },
  "robe": { "<view>": { "<job>-<sex>": "robe/<view>-<job>-<sex>.<h16>.json" } } }
```
- 路徑相對於 `/ro/client/costume/`。鍵依數字／字母排序，內容決定性（同輸入同 bytes）。
- `assetSetSha256`＝SHA-256(本代引用的每個檔 `"<相對路徑> <sha256>"`，依路徑排序、`\n` 相接)。
- 先寫 `index.json.tmp` 再 rename。內容沒變就不寫。

### 2.2 頭飾 view json（`ro-costume-head-view-v1`）
形狀＝`showcase/manifest.json` 的頭飾層：
```json
{ "schema": "ro-costume-head-view-v1", "view": 940,
  "male":   { "stand": { "src": "...", "frameCounts": [8 個], "columns": 3, "delay": 100,
                         "anchors": [8 列 × 每格 {offsetX,offsetY,other}|null],
                         "frontSrc": "...", "backSrc": "...(只有有後層時)",
                         "width": 288, "height": 1280, "bytes": 12345 },
              "walk": {…}, "sit": {…}, "attack": {…} },
  "female": { … } }
```
- 動作群組同身體／髮型：stand 0、walk 8、sit 16、attack 32；每張圖 8 列（方向 0～7）× `columns` 欄，每格 96×160，原點 (48,108)。
- 前／後層：ACT 第一個 `spriteIndex<0` 標記層之前＝後層，之後＝前層；沒有標記＝全部前層。後層全透明就不產檔、不寫 `backSrc`。
- `bytes`＝該動作所有 PNG 的檔案大小合計；解碼後記憶體＝`width×height×4`（每張）。

### 2.3 披肩 view json（`ro-costume-robe-view-v1`，每個 view×職業×性別一份）
```json
{ "schema": "ro-costume-robe-view-v1", "view": 24, "job": "novice", "sex": "male", "topLayer": false,
  "stand": { "src": "...", "frameCounts": [...], "columns": 1, "delay": 100, "anchors": [...],
             "layer": ["back","back","back","front","front","front","back","back"],
             "width": 96, "height": 1280, "bytes": 1234 }, "walk": {…}, "sit": {…}, "attack": {…} }
```
- `layer[方向]`：固定規則＝方向 3、4、5 畫在身體前（`front`），其他畫在身體後（`back`）；例外表 `scripts/data/costume-robe-layer-overrides.json`，鍵 `<view>|<job>-<sex>|<action>|<方向>` → `{layer, evidence:<截圖檔名>}`，只有目視證明固定規則錯了才加。
- 職業鍵＝showcase 身體鍵（novice、swordsman…knight，共 12 職業×2 性別）。

## 3. 產生器保證

- 單一執行鎖 `<out>/.build.lock`（`wx` 獨佔建立；擁有者 pid 還活著 → exit 3、不寫檔；pid 已不存在才視為過期）。低優先序。
- 上限：`--max-files`（預設 40,000）、`--max-bytes`（1 GiB）、`--max-rss-mb`（1,536）、`--max-views`（2,200）、`--max-extract`（每次 GrfCL 呼叫最多抽 4,000 檔；需要更多時依排序分成多次呼叫，每次都在上限內）。超過 → exit 4，不寫 `index.json`。
- 清理：只刪 `head/`、`robe/` 底下「新索引和上一份索引都沒引用」的檔（保留一代）。
- 回報 `--report <json>`：每 view 檔數／bytes、缺圖、超出 96×160 被裁掉的像素（`clipped`）、抽檔統計、GRF 核對、耗時、最大 RSS。`--preview <png>`：每列一件（stand 第 0 格、8 方向），頭飾套初心者男，披肩套各職業×性別，供目視。
- exit：0 成功、1 錯誤、2 用法（含沒有選 view 也沒有 `--all`）、3 鎖被佔、4 超過上限、5 Lua 不支援的指令。

## 4. `base.json` 規格（給之後的 `--stage`／C-ASSET，設計 v5 §3.3.3）

`--stage <Out> --deployed <正式機那一代紀錄|NONE> [--older <紀錄>…]` 只準備候選，不碰正式機、不呼叫 deploy-211。每個項目＝`<Out>\<項>\cand\`（只放要上線的檔）＋**同層**（不在 `cand\` 裡）的 `base.json`：

| 項目 | `cand\` 內容 | `base.json`（一個 JSON 物件，鍵＝`public/ro/client/costume/…` 相對路徑，**每一個候選／刪除路徑都要列**） |
|---|---|---|
| `c1` | 本代有、`--deployed` 沒有的雜湊檔（json＋PNG），不含 `index.json` | 每檔值＝字串 `"ABSENT"`（正式機沒有＝deploy-211 `add`） |
| `c2` | 只有新的 `index.json`（內容沒變就不產 `c2`） | `--deployed NONE` → `"ABSENT"`；否則＝`--deployed` 紀錄的 `index.sha256`（`modify`） |
| `gc-<n>` | 空的 `cand\`（必須存在）；另有同層 `remove.txt`，每份 ≤200 路徑 | 每個刪除路徑＝持有該檔的那份紀錄（`--deployed` 或 `--older`）裡的 SHA-256 |

- 值的大小寫：SHA-256 寫小寫 hex（deploy-211 比對時轉大寫）；`ABSENT` 為字面字串。
- 用 deploy-211.ps1:185-190 的組法算每份 gc 的 worker 命令列，>24,000 字元就再拆；刪除總數 >2,000 → exit 非 0 交中控。
- 量級閘門（設計 §3.3.3）：C-ASSET-1 首次 >10,000 檔或 dry run >10 分鐘就停下交中控。S0 實量推估見該次 REPORT。
