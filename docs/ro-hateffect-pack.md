# W0 特效時裝離線打包（hat effects）

網頁紙娃娃的「特效時裝」素材產生器。沿用 A0 的內容雜湊 store（`docs/ro-appearance-pack.md`），多三種物件、一種 shard。客戶端原檔與產物一律留在 repo 外；CI 只用測試自己產生的原創 fixture。

```sh
node --max-old-space-size=1536 scripts/build-ro-hateffect.mjs \
  --raw <ro-client-full/extract/raw> --manifest <ro-client-full/MANIFEST.csv> \
  --ids <ids.json|12,13,…> --out <repo 外的資料夾> \
  [--kr-ids <hateffectids.lub> --kr-info <hateffectinfo.lub>] [--kr-raw <韓版根> --kr-manifest <韓版 MANIFEST.csv>]
```

`--ids` 是伺服器送出的 hat effect 序位（`ud->hatEffects`，封包 0x0A3B 的數字）。流程：用 #281 的 table-only Lua 5.1 reader 讀 `hateffectids.lub`／`hateffectinfo.lub`（**一律用數字查表**，客戶端表有只差大小寫的同名）→ STR／紋理／SPR 打包 → 寫入 `<out>/store-a` → 用 `ro-hateffect-consumer.mjs` 讀回 → 同 store 重建 `written=0` → 另建 `store-b` 逐檔雜湊比對 → `build-report.json`。

## 檔案與格式

| 路徑 | 內容 |
|---|---|
| `obj/<h16>.rfx` | `'RFX1' | u32le jsonLen | JSON`：`{v,fps,maxKey,lastKey,textures:[名稱],layers:[{t:[紋理索引],k:[[31 個欄位]]}]}`。欄位是檔案原值（angle、color 在 loader 的 ÷(1024/360)、÷255 之前；−0 與 +Infinity 保留，Infinity 存成 null 只允許在 delay 欄）。**只有紋理名稱，沒有雜湊**。 |
| `obj/<h16>.rtx` | `'RTX1' | u32le jsonLen | {v,w,h} | RGBA8`：一張紋理、原尺寸、已去背。 |
| `obj/<h16>.rap` | 數值 SPR 特效（1240、1130）：RAP1 metadata v2 單動作包，`stand|0` 就是 ACT 的第 0 個 action（效果 ACT 只有 1 個 action）。 |
| `shard/hatfx.<h16>.json` | `ro-hatfx-shard-v1`：`entries[<序位>]`＝顯示欄位（`pos,posX,before,head,ignoreRiding,adjPos,adjSize,doramY`）＋完整物件清單。STR：`str:[h16,enc,dec]`、`tex:[[h16,enc,dec],…]`（與 RFX1 `textures` 同序）；SPR：`effect:{file,repeat,attached,head,before,yOffset}`、`pack:[h16,enc,dec]`。 |
| `root.<h16>.json` | `ro-hatfx-root-v1`：`assetSet`、`client`（實際讀過的來源檔指紋）、`limits`、`shards.hatfx`。與外觀 root 分開，W2 接線時才決定是否合併成同一代（需 root 版本升級）。 |

## 規則（一句話：物件不依賴物件，上限不抬）

- shard 列出該序位需要的**全部**物件；RFX1／RTX1 的 JSON 有未知欄位（例如依賴清單）一律拒絕。shard → 物件兩波即可抓齊。
- 紋理目錄＝STR 所在目錄（roBrowser `EntityAttachments.js:87-108`、`Str.js:72-80`），不退回扁平的 `data\texture\effect\`。缺紋理＝整個序位記 `TEXTURE_UNAVAILABLE`，不留半個動畫。
- 去背：BMP（瀏覽器解碼）r>230 且 g<20 且 b>230 → 0,0,0,0（`Texture.js removeMagenta`）；TGA 走 `Targa.js`，32 位元只把**恰好** #FF00FF 變 0，24 位元不去背。RTX1 存直通（非預乘）RGBA；記憶體帳用 2 的冪次尺寸（`WebGL.js toPowerOfTwo`）。
- 物件 encoded 上限：RFX1 ≤256 KiB（A0 目標值）；RTX1、RAP1 單動作包 ≤512 KiB（最小單位例外）；decoded ≤8 MiB；尺寸 ≤1024；root ≤16 KiB。超過 → 該序位整個進 `oversizeDeferred`（寫入前先預檢，store 內不留任何該序位的物件），`deferOversize:false` 則直接丟 `CAP_EXCEEDED`。shard ≤8 KiB br，超過就停（不抬、不拆）。
- 台服優先、韓版只補缺：來源依序 TW → KR，同路徑 TW 贏；同一根內依 MANIFEST `priority` 小者優先。表格同理（TW 有的序位不被 KR 取代）。
- 沒有 roBrowser 表的數值 effect（2310、2346、2394…）記 `unsupported`，不猜。`SPR_EFFECTS` 兩筆來自 roBrowserLegacy `EffectTable.js` 的資料列。

## 離線驗收（不進 CI）

`E:/codex-task-data/g211-hatfx-w0/tools/oracle-str.mjs`：用固定版 roBrowser `Loaders/Str.js` 對全部 STR 做 JSON／深度（`Object.is`）比對。`oracle-tex.mjs`：headless Chrome 內執行真的 `Texture.load()`／`Targa.js`，比對每張紋理的 RGBA。結果見該任務 REPORT。

## G8L-211 A4：改走 rbl 閉包（PLAN D15，不另立 hatfx root）

奧丁之眼用 Legacy，Legacy 讀原廠檔：`data/texture/effect/<resourceFileName>`（STR）與同資料夾貼圖，由 `scripts/lib/odin-rbl-hatfx.mjs` 在 `generate-odin-rbl-assets.mjs` 內收進 rbl 樹（紀錄 `hatEffects` 區：148 個逐一記有圖／客戶端沒有＋原因）。
HatEffectInfo 列（原廠 `DBManager.js:6802-6819` 形狀）放 `scope.json tables.hatEffects`，舞台 `installLookTables` 以 `DB.getHatResource` 回答（舞台不跑 DB.init／Lua）。
本頁上面的 RFX1／RTX1 打包（`build-ro-hateffect.mjs`）只供紙娃娃（尚未接線）；紙娃娃改讀 rbl 樹之前不得另行部署。
