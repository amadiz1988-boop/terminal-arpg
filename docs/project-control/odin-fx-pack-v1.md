# 奧丁 S9 私有特效素材包 v1

本項只產生素材與原廠資料表，不實作 S14 特效引擎、不部署。授權貼圖、聲音、SPR/ACT 與 STR 衍生 JSON 都不進 Git。

## 重產入口

在 repo 根目錄執行（Node 支援 `registerHooks`；使用既有依賴，不另裝 GRF 工具）：

```sh
RO_CLIENT_FULL=<完整拆包目錄> node scripts/generate-odin-fx-pack.mjs --write --stage <私有新目錄>
RO_CLIENT_FULL=<完整拆包目錄> node scripts/import-ro-damage-assets.mjs --write --stage <同一私有目錄>
RO_CLIENT_FULL=<完整拆包目錄> node scripts/generate-odin-fx-pack.mjs --check --stage <同一私有目錄>
```

完整拆包目錄須有 `MANIFEST.csv` 與 `extract/raw/<grf basename>/<safe path>`，沿用既有 GRF 索引格式。選 `assumed_winner=1`（無 winner 時用首列），讀取時逐檔核對原始 bytes/SHA-256。既有 `RO_DAMAGE_EXTRACTED_ROOT` 與 GrfCL 傷害字型入口保留。

FX 必須明確指定 `--stage`；damage 舊入口未指定 stage 時仍輸出到 repo 的 ignored 私有素材目錄。兩者在寫入前整批檢查碰撞；同內容可重用，不同內容拒絕覆寫；建立新私有檔使用 exclusive create。`--check` 不寫入，核對 FX 全部產物及兩份 tracked metadata。damage 由再次重產與完整 hash 比對驗證。

產生新副本前依容量規則執行 `storage-budget-guard.mjs`。本次私有位置為 `C:/Users/Administrator/Pictures/ROIMG/odin-fx-s9-v1`，只新增，未覆蓋既有 ROIMG、未部署。

## 表格與範圍

- 固定 roBrowserLegacy `00018f7458da` 原始檔位於 `scripts/fixtures/rbl-fx-00018f7/`（G6 裁定 2026-11-12：對照版一律 00018f7，原 `b6ee6af55cf9` 釘版移除）；`SOURCE.json` 記 Git blob hash，載入先驗每份原始位元組；`.gitattributes` 對此資料目錄保留原始 CP949／CRLF，不做換行正規化。
- 只移除 import、轉換 export，再評估原廠 SkillConst/JobConst/SkillEffect/EffectTable 初始化。00018f7 的 EffectTable.js:40-51 從 `DB/Effects/EndureEffect.js`、`SoulStrikeEffect.js`、`ArrowShowerEffects.js` 取列，這三檔再讀 `Renderer/Effects/EffectPrimSim.js`、`EndureSim.js`、`SoulStrikeSim.js` 的數值，所以這六檔也在釘版內並照原樣評估；釘版內只當文字用的 FUNC 來源（Songs／LPEffect／SpiderWeb／PropertyGround／MagicRing）與釘版外的 import 一律是 symbolic Proxy，禁止呼叫，不執行 renderer/FUNC。載入器不認得的 import／export 寫法直接失敗。
- 核准 seed 清單為 `scripts/fixtures/odin-fx-scope.json`；來源專案 348 技能＋286 怪物技能。額外收 EF_HIT1、EF_HIT2、EF_GUARD、弓箭。
- 設計量測的 334 個 seed 不等同 334 份已實作效果。實際評估 SkillEffect 為 331；舊文字量測另收註解 22、131 及變數 `srcAID`。保留核准清單，不擅改範圍。
- union 額外效果後 335 個 requested ID；291 個有 EffectTable 定義，44 個列 `undefinedEffects`，不補造 row。這與素材 `missing` 分開。（S9 當時的數字；現況見下一條。）
- G3（G8L-211 盤點）：`effectIds` 再收 15 個事件特效——屬性詠唱光環 54～59／454、升級 371／158、傳送 6／34／61、自己死亡 372、自然回復 331、MVP 68；核准清單 358 個，閉包 315 個有定義、44 個 `undefinedEffects`（釘版仍是 `b6ee6af55cf9` 時的數字）。
- 釘版換到 00018f7 後：SkillEffect.js 的技能閉包多出 0（:100 等）、26（:119）、31（:132）、`stonecurse_sound`（:125）、`ef_arrow_shower_target`（:173），`ef_arrow_shower_projectile` 不再是 EffectTable 的列而移出清單；核准清單 362 個，閉包 318 個有定義、44 個 `undefinedEffects`。`scripts/test-g211-odin-fx-g3.mjs` 把 00018f7 的 EffectTable.js 當真模組載入，對兩份產生物逐 id 全表比對。
- G3 另加 `sounds`：EffectTable 沒有列、由 `Renderer/Entity/EntityState.js` `Sound.playPosition` 直接播的 8 個狀態音（`data/wav/_stun.wav` 等）。產生器以 `sound:<檔名>` 為 ref 收進同一份 record；瀏覽器端仍由 `odin-fx-data.generated.js` 的 `assets` 查到網址。
- `ops/ro-stack/dashboard/effect-table.generated.mjs` 輸出 `ODIN_EFFECT_TABLE`，只含核准閉包。FUNC 為 `{rblFunction: source}`／`{rblSymbol: name}` 描述，不是可執行引擎。
- FUNC 素材依 TypeScript AST 靜態收集 literal、PropertyGround/MagicRing textureName、Songs 有界隨機名稱等固定來源依賴。不是一般 JavaScript interpreter；升級上游時須重新核對閉包、補案例，不能把此資料包當完整 renderer。

## 路徑與資料契約

- 原始檔名以 CP949 解碼，slash 正規化、小寫；每段 `encodeURIComponent` 後小寫。拒絕 `.`、`..`、空 segment 與磁碟路徑。
- `data/texture/effect/a.tga` → `public/ro/client/fx/texture/effect/a.tga.png`。
- BMP 同樣保留 `.bmp.png`，避免相同 basename 的 BMP/TGA 碰撞。BMP 洋紅依 RBL `r > 230 && g < 20 && b > 230` 清成 RGBA 四個零；TGA／明確帶 alpha 的 32-bit BMP 保留 alpha。本閉包 BMP 實測 295 個 24-bit、79 個 8-bit（均 BI_RGB/DIB40），無 32-bit；未推論通用 BGRX reserved byte 語意，升級素材來源須重新驗證。
- STR → `.str.json`，格式 `{schema:'odin-str/1', bindings:[{texturePath,str}]}`。同一 STR 多個貼圖目錄分別保存 binding；一般 texturePath 預設空字串，fallback 用其目錄，遵照 EffectManager。
- `str` 保留 header/version/fps/maxKey/reserved，以及 layers 的 texcnt/texname/anikeynum/animations。每格保留 frame/type/pos/uv/xy/aniframe/anitype/delay/angle/color/srcalpha/destalpha/mtpreset。
- angle 依 RBL 除以 `1024/360`，RGBA 用 `Math.fround(component/255)`，與 Float32Array 相同。NaN/Infinity/-Infinity 用 `{rblFloat:'NaN'}` 等標籤保留；消費端須顯式還原，不可當成 null 或一般數值。
- PRIM 列的 `texture` → `data/texture/effect/<texture>.tga`（RBL 00018f7 `Renderer/Effects/EffectPrim.js:51`，由 `Renderer/EffectManager.js:804` 進入；照原樣，不展開 `%d`）。引擎還不畫 PRIM，素材先照原廠收。
- WAV/SPR/ACT 保留原始位元組。ThreeDEffect 的精靈相依依原廠優先序收集：shadowTexture → `data/sprite/shadow`、absoluteSpriteName → 絕對基名、spriteName → `data/sprite/이팩트/<name>`，每項均收 SPR＋ACT。原始路徑到輸出路徑以 private record 的 `sourceGrfPath` / `path` 為準，不可自行猜副檔名。

## 私有素材紀錄與 DEP-2

| 素材 | tracked record | runtimeDir |
|---|---|---|
| FX | `odin-fx-v1-private-assets.json` | `public/ro/client/fx` |
| damage | `odin-damage-v1-private-assets.json` | `public/ro/client/damage` |

record 位於本目錄，列各檔 path/bytes/sha256/grf/sourceGrfPath；FX 另含 sourceBytes/sourceSha256/refs。damage 的 source hash 見 `public/ro/client/damage/provenance.json`，record 綁其 hash。damage manifest 保留原數字／critical-bg／lens／hit sound 的 key、RGBA、hash，追加 msg/bluemsg 所有格，不移除舊語意。

本版 FX 843 檔／66,866,987 bytes（S9 769 → S16-B 789 → G3 843，每次只新增；釘版換到 00018f7 後仍是 843：17 號改成三列 PRIM，原廠照 `Renderer/Effects/EffectPrim.js:51` 仍載入 `data/texture/effect/대폭발.tga`，收集器認 PRIM 的 `texture` 欄位，所以該檔留在 record），damage 36 檔／40,353 bytes（既有 24＋新增 12）。這是 record 中的私有產物總量，不含 tracked metadata，不是完整部署候選。DEP-2 需另走正式私有素材發布及部署授權；本 PR 不發布 release、不複製正式目錄。

確實缺四檔（record 列完整 refs，排序穩定）：

- `data/sprite/이팩트/shockwave.act`
- `data/sprite/이팩트/shockwave.spr`
- `data/wav/effect/_enemy_hit_wind1.wav`
- `data/wav/effect/bash3d5.wav`

缺檔不自造、不以其他素材替代。後續 S14 須處理缺檔／undefinedEffects，不得將本包宣稱為所有效果可播放。

## 選檔驗證

```sh
node --test --test-timeout=240000 scripts/test-odin-fx-pack.mjs
node --test --test-timeout=240000 scripts/test-ro-damage-import.mjs
```

兩份新測試已登記 notify suite 與 registry marker。包含實際原廠五效果抽樣、獨立二進位 fixture、真 CLI、碰撞拒絕、重產／缺檔穩定與 registerHooks 記憶體變異（含刪除呼叫行）；不修改產品檔來製造變異。本機只跑受影響選檔，完整 notify/localci 交合併閘。

## 素材共用（11/29）

同一份位元組只放一份：擁有者優先序 sfxpack（`/ro/client/sfx/official`）> damage（`/ro/client/damage`）> fx。fx 紀錄裡與前兩者同位元組的 11 列只記 `sharedFrom:{record,path}`（不帶 `sha256`、不放檔），`generate-odin-fx-data.mjs` 把它們的網址指到擁有者那份；rbl 紀錄同理（26 列），`index.json` 的 `shared` 告訴 `rbl-client-static.mjs` 去擁有者網址讀。解析規則在 `scripts/lib/private-asset-owners.mjs`，守門在 `scripts/check-private-assets-shared.mjs`（基準 0）。
