# A0 G2–G5 RAP1 離線工具

> 下列既有章節描述 v1／v2 RAP1；新增的 v3 raw runtime 與 PAL fallback 見文末「R3 raw 原檔與 S10 API」。不以 v3 改寫舊 pack。

依據 ASSET-CONTRACT v1.1 與 2026-10-29 r6（§r8）：內容身份是**未壓縮 bytes 的 SHA-256 前 16 hex**。store 只有 `.br`；不建立 identity／gzip 副本，不改 Dashboard 或遊戲渲染。

## 模組

- `scripts/lib/ro-appearance-pack.mjs`：`makePack(spr, act, groups?, palette?, direction?)`、`makeWriter({out})`、`buildAppearance({out, assets, client, jobMap?, hairMap?})`。
- `scripts/lib/ro-appearance-consumer.mjs`：獨立 schema／limits 驗證、`parsePack(bytes)`、`decodeStoredContent(encoded, maxOutputLength?)`、`readAppearance(store, rootRel, options?)`。
- `scripts/build-ro-appearance.mjs`：G1b inventory 選材、來源 SHA 驗證、真建置／原 ACT oracle／重跑／雙 store 比對。原始及衍生素材和建置報告一律留在 repo 外。

`assets` 可列舉；共用欄位為 `kind, id, sex, job?, color?, key?, act`。body 不需 id；head／hair／robe 需正整數 id。body／robe 需 job。非 robe 傳 `spr`；robe 傳 `jobSpr`／`sharedSpr`，專屬優先。非零色需 1,024-byte `palette`，不得退回原盤。`client` 是 64 hex 的來源清單指紋。

輸入列舉會依素材鍵排序；同一素材鍵重複直接拒絕。job 可含底線（騎乘職業）；inventory 入口將冒號／連字號轉底線，先驗證全清單無碰撞。`topLayer` 只攜帶、不影響 pack 身份；G4 入口用 #281 的 table-only Lua 5.1 reader 讀原 Client `RobeTopLayer`，不執行任意 Lua。`scripts/data/costume-robe-layer-overrides.json` 沿用 #281 的已核准例外表（目前為空）；producer 與 consumer 同讀此表，無例外時八方向固定 `BBBFFFBB`。非表列 pass 拒絕，不自行發明視覺例外。

回傳 `rootRel, state, missing, sources`。`state` 以本代 referenced 檔案計算，包含 root／shard／obj 的實際 Brotli bytes，和重跑實際寫入數 `written`。缺來源／缺色為 `MISSING_RO_ASSET`；缺完整八方向動作組為 `ACTION_MISSING`，不產該組、不猜替代。CLI 驗收選材有任何 missing 就 FAIL。

## 讀回與預算

```js
const generation = await readAppearance(store, rootRel); // 全代驗證；讀取全部物件
const firstPaint = await readAppearance(store, rootRel, {
  expectedRoot: appRootRel,
  shardRels: characterShardRels,
}); // 明確選取首畫 shard，root + selected shards <=64 KiB br
```

參考 reader 為驗證 assetSet 仍會檢查所有 shard；`shardRels` 只控制物件解碼與首畫預算，不是 production fetch loader。全目錄索引總量不受單一角色的 64 KiB 預算限制；每份 root ≤16 KiB、shard ≤8 KiB 仍一律檢查。

單物件 encoded 目標 ≤256 KiB、decoded pixels ≤8 MiB；僅經驗證的單 group×dir metadata v2 可例外至512 KiB（§r6），整包／group 不得例外。ACT／SPR 畫格 ≤2,048、layer ≤64、尺寸 ≤1,024。writer 在落檔前檢查物件 encoded 上限，超限不留部分物件。每次只解開選中 SPR 畫格、只壓縮一個 pack；來源未使用畫格只掃描驗證，不配置像素。writer／assemble 均採 ≤40,000 檔／1 GiB 硬限；舊20,185檔／856,069,509 B只對照，不作STOP門檻。每次選取 head＋robe ≤2,200 view。RSS 安全檢查1.5 GiB；離線CLI應分shard選材，不把全量原檔一次載入。

96 MiB runtime 帳／pin／LRU、實際不收 br 的 HTTP serving、preload／CDN headers、候選部署不屬本片。G3 的 `--shard head:lo-hi` 逐筆唯讀載入來源，將物件寫入共用 `out/store`，私有 checkpoint 放 `out/checkpoints`；`--assemble true` 合併 checkpoint，依實際 Brotli 大小切成 ≤8 KiB 的範圍 shard，最後寫 root。相同 inventory 的呼叫邊界／順序不影響結果；重疊 entry 拒絕，不默默覆蓋。每次 ≤2,200 view、≤4,000 不同來源。產物不得放進 repo。

G4 的 `--shard js:<normalized-job>-<male|female>` 產該職業性別的全部 robe；另傳 `--metadata <原 G1 inventory.json>`，用其已記錄路徑／SHA 讀 Client robe tables。`--inventory` 仍用 G1b 修正清單。分片與 assemble 必須使用同一組 inventory／metadata（兩者雜湊共同進 client 身份），缺來源只記 missing，不跨職業／view 補件。輸出路徑依實際父目錄解析並正規化 Windows 大小寫，禁止把 store／checkpoint 放進 repo。

G5：`--shard js:<job>-<sex>` 同時產 body 全色／四組與 robe；`--shard hair:lo-hi` 產 style 範圍的兩性全色／四組。color0用SPR內盤，其他色只用G1列出的真PAL，缺色不退回。G1b精簡清單沒有hairMap時，`--metadata <原G1 inventory.json>` 提供對照；選材與assemble須傳相同metadata。root依性別表升為`ro-appearance-root-v2`，`hairMap={M:{lookId:style},F:{lookId:style}}`；`lookupHairStyle(root,sex,lookId)`先取性別、再查原lookId，0-based與高ID依G1，不平移。v1 reader仍只收平面數字key；只改schema、不改hairMap會拒絕。全量是否完成以任務報告／實測為準，不由小樣本PASS推定。

Native 可推外觀值全集（完整性依據）：`scripts/data/look-universe.json` 由 `node scripts/build-look-universe.mjs --native <rAthena 根>` 產生（CI `--check`；客戶端 iteminfo／accname 抽取表 `look-universe-client.json` 用 `--client <ro-client-full>` 更新），含 e_job 全部 id×性別、武器／盾（照 Legacy getWeaponViewID／getShieldViewID 換成客戶端 view）、頭飾、披風、髮型髮色衣色範圍、怪物、特效時裝，每個值附來源 檔:行。

世界樹開放子集：`scripts/data/ro-player-job-universe.json` 由 `node scripts/build-ro-job-universe.mjs --native <rAthena 根> --commit <sha>` 產生（`--check` 驗是否過期），不手寫。來源＝Native `conf/world_tree_job_change.json` 的開放職業（Bard／Dancer 依 `pc_mapid2jobid` 分性別）、已退休學院路由的舊一轉（`terminal_academy_job_change.txt`）、`status_set_viewdata` 的騎乘身體；鍵沿用 Web `ro-asset-resolver.js` 的 body 鍵，與 rAthena id 不符的 Web 鍵列入 `ignoredWebIds`。G1 inventory 產生器以 `--jobs` 讀同一檔決定職業與性別（坐騎照 roBrowser MountTable／AllMountTable 附加）；inventory CLI 傳 `--job-universe <該檔>` 時，任何身份性別缺 body 紀錄即 `JOB_UNIVERSE_UNCOVERED`，不產半套 jobMap。

## r3 超限組的方向拆包（ASSET-CONTRACT §r5）

只有原 head／robe 合包 encoded >262,144 B 才改按原 group 拆；只有仍超限的 group 再按 dir 0–7 拆。未超組仍用 `group` key，同 entry 可有 `walk` 與 `stand|0`…`stand|7`，同 group 不可混用兩種 key，也不可漏方向。robe 的 `spr/pass/topLayer` 仍在 entry 外層。所有最終 group／direction pack 先一起預檢，再開始該原 pack 的任何落檔；單方向超限時錯誤列出該素材全部失敗的 `group|dir bytes`，不抬限、不記 missing。

`direction` 只接受一個 group 與整數 0–7；依 roBrowser `Action.readActions` 原陣列順序及 `EntityRender` 的 action×8＋dir 讀取。未指定時沿用原 RAP1 metadata `{v:1,groups:{group:{d:[八方向]}}}`，single／group pack 內容格式不變。指定方向時仍為 RAP1 容器，metadata 改為 `{v:2,group:"stand",dir:3,groups:{stand:{d:[單方向]}}}`；`v:2` 是 pack metadata 版本，**不是 root v2**。consumer 嚴格驗 group、dir 與方向數，再把 shard ref key 綁到 metadata，不靠 key 列舉／排序猜方向。

`makePack` 方向回傳與 `buildAppearance.sources` 額外帶 `dir`；`readAppearance.objects` 仍以實際 h16 為 key，每個值保留自己的 metadata。assetSet、enc／dec 與去重帳均依實際引用物件；assemble 既有多 ref 展開可直接沿用。CLI golden 依 sources.dir 對原 ACT 的對應方向比對。原創 `tests/ops/ro-appearance-r3-dir.test.ts` 走既有 Vitest 入口，包含 strict reader、writer→consumer／CLI、預檢及記憶體變異。

r3歷史：2301男女可產方向包；2803 sit當時仍超256 KiB而STOP。現行§r6允許最小方向單位至512 KiB，不再按格拆；`buildAppearance`及分片／assemble報告列`exceptions:[{key,obj,enc}]`、`splits:{packs,groups,directions}`。packs計原合包拆組數，groups計再拆方向的組數，directions計方向part數（非唯一h16數）。全部最終方向先預檢，任何>512 KiB仍整個原pack拒絕。body／hair原本單組一包，超256 KiB時同樣只對該組拆方向；consumer嚴格綁定其metadata，不把非方向pack偽裝成例外。

## r6 超大 view 延後（ASSET-CONTRACT §r8）

inventory 分片 CLI 一律以 `buildAppearance({deferOversize:true})` 建置：若最終單方向仍 >524,288 B，整個素材鍵（含性別）的所有組在任何落檔前延後，`oversizeDeferred:[{key,directions:[{group,dir,enc}]}]` 記錄所有可用組的八方向實際 encoded bytes。該鍵不進 shard／sources／exceptions／splits，不冒充來源 missing；同 view 的另一性別及其後素材照常處理。每個 checkpoint、CLI 結果與 assembled generation.json 均保留清單。量測用 splits 只計實際接受的拆分，不含延後嘗試。

`makeWriter` 的 >512 KiB 拒絕不變；低階 `buildAppearance` 預設維持嚴格拒絕（`deferOversize:false`），供明確要求全選材皆成功的 oracle 驗收使用。這是公開建置政策，不是 view 白名單或測試旁路；全量 CLI 無須旗標即採延後政策。不將 deferred 填回別的 view／色號、不改像素、不再按格細拆。消費端因無 entry 而省略該層，無新 fallback。

完整八方向動作組須每方向至少一格；ACT 動作數 N 不足時照原廠取模（`EntityRender.js:796-800`，`act.actions[(組基底+方向) % N]`）在建置時產生別名組（RAP1 不存 N；N≥基底+8 的資產結果與取模前逐位元相同，N=0 仍 `ACTION_MISSING`）；N 夠但取到的 frames 為空仍列 `ACTION_MISSING`，不產該組；全組皆缺則不產 entry。ACT 圖層指向不存在的 SPR 格時，照原廠 `EntityRender.js:1066-1092` 跳過該層並計入 `skippedLayers`，不再當建置失敗。這是既有缺動作語意，不以空動畫繞過 consumer。容量延後前會驗證全部方向 metadata／像素格式，格式錯誤仍拒絕；只有實際方向 encoded >524,288 B 才能延後。若聚合 pack 先撞 decoded cap，僅在每個方向都合法且確有 encoded 超硬限時建立整鍵延後診斷，否則保留原錯誤；不儲存超限聚合物件、不放寬最小單位上限。

## 可重現驗收

```sh
npx vitest run tests/ops/ro-appearance-contract.test.ts tests/ops/ro-appearance-mutants.test.ts
node --max-old-space-size=512 scripts/build-ro-appearance.mjs \
  --inventory <G1b inventory.json> --raw <read-only extracted raw root> \
  --selection <selection.json> --out <outside-repo output> \
  --oracle <pinned-281-ro-client-image.mjs>
```

selection 的 body 用 `jobs, sexes, colors`，hair 用 `ids, sexes, colors`，head 用 `ids, sexes`，robe 用 `ids, jobs, sexes`，另可傳 `jobMap, hairMap`。腳本產生 `store-a/`、`store-b/`、`build-report.json`；輸出目錄應專屬該次輸入，避免把上一代未引用檔誤算為本代。

CI 小 fixture 是原創二進位產生碼，不含 Client 素材。golden 直接讀原 ACT，實物驗收再指定獨立固定版本的 #281 decoder；變異透過 Node `registerHooks` 在子程序記憶體改碼，沒有 mutant 來源檔落入產品目錄。兩個 `.test.ts` 由既有 Vitest `tests/**/*.test.ts` 自動入口發現，不另建 test runner。

## 第二來源根（kRO 補件）

inventory 的 `files[path].variants[]` 可帶 `origin:'kr'`（沒有 `origin`＝主來源，即台服拆包）。選用規則在 `scripts/lib/ro-appearance-source.mjs`：主來源永遠優先，不論 inventory 內的排列順序；只有主來源沒有該路徑時才取第二來源；同一 origin 內仍照 G1 宣告的 archive 順序（variants[0]）。未知 origin 直接拒絕。這是原廠讀序（DATA.INI 序號小者先，先找到的檔案不被後面的來源取代），韓版同路徑檔只列在 inventory 的 `inputs.secondSource.shadowed`，不進 variants。

`--raw-kr <韓版拆包根>`：第二來源檔位於 `<root>/<safePath>`（韓文 UTF-8 路徑，與 `ro-client-kr-feb2026/MANIFEST.csv` 的 `utf8_path` 相同）。選到 `origin:'kr'` 的檔卻沒給 `--raw-kr` 直接失敗；SHA-256 一樣以 inventory 為準。

provenance：驗收 CLI 的 `build-report.json` 的 `sources[]` 每列有 `origin`；分片 checkpoint 有 `sourceOrigins:[[path, origin]]`，assemble 的 `generation.json` 有 `sourceOrigins:{primary:n, kr:m}`（不同路徑計數）。`client` 指紋含 inventory 雜湊，所以加入第二來源會換代。

韓版補件的覆蓋範圍要跟著職業身份全集走：職業專屬披風 ACT（`로브/<披風名>/<性別>/<職業>_<性別>.act`）只有該職業鍵被列入需求時才會被拆出。身份全集擴充後，用同一支產生器（`--jobs <身份全集> --second-source <韓版根>`）重產 inventory，列出 `robe` 記錄 `complete:false` 且缺件路徑存在於韓版 GRF 目錄表者，以 GRF 讀序（`new.grf` 先於 `data.grf`）逐檔 zlib 解到 `<韓版根>/<utf8_path>` 並追加 `MANIFEST.csv`（sha256 重算）；GRF 沒有的不補、不畫替代圖，維持 `MISSING_SOURCE`。

## R7 raw 原檔與換裝準備 API（尚未接 S10）

此為新增實作介面，**不代表私有全量生成／真素材效能／實機驗收已完成**。root v3 保留 v2 的 legacy refs、profile、sex-specific hairMap，另加 `raw` shard descriptors。舊 root／shard／obj 不改 bytes；原廠 SPR／ACT／PAL 各存 `raw/<原始SHA256前16hex>.<spr|act|pal>.br`，不預烘新動作、不提供 identity 副本。一般 encoded ≤256 KiB；只容許 schema 內四個已核 SPR SHA 至512 KiB，超限四個 head SPR 延後、不寫 entry。完整新樹 ≤80,000檔／1 GiB，單 shard ≤8 KiB、root ≤16 KiB、首畫索引 ≤64 KiB、producer RSS ≤1.5 GiB；與舊 RAP1 預算分支分開驗證，不更改舊限制。

`node scripts/build-ro-appearance.mjs --raw-v3 --store <舊store> --base-root <v2 root相對路徑> --out <repo外新store> --inventory <G1 inventory> --raw <主來源根> --raw-kr <補件根> --plan <核准plan.json> --capacity <raw容量JSON> --upstream <固定roBrowser快照>`。正式大量輸出前須另過 storage-budget-guard；該 CLI 本身不授權部署。來源按 G1 precedence／WeaponJobTable 完整目錄及 stem 選取，非 item ID／掃描覆寫。Node `readAppearance` 預設驗 v3 raw；`raw:false` 明確只讀 legacy，`rawShardRels` 與 legacy `shardRels` 各自選取。`readRawAppearance`／`resolveRawAsset` 提供原始 bytes 驗證介面。

```js
import { createRawAppearanceLoader, createRawAppearanceActor } from './appearance-raw-loader.mjs';
// 所有角色共用一個 worker／96 MiB 帳；不要每角色建立 loader。
const loader = createRawAppearanceLoader({ rootUrl });
const actor = createRawAppearanceActor({ loader, ctx });
// 只在換裝／進場、rAF 之外呼叫；此處不接戰鬥狀態或 S10。
await actor.prepare({
  appearanceHash: '0123456789abcdef',
  parts: [{ role: 'body', need: { kind: 'body', job: 'novice', sex: 'male', color: 0 } }],
});
// 第一段部件圖集已可畫；選擇性等待頭部最佳化及相關 PAL 更新。
await actor.settled();
requestAnimationFrame(() => {
  ctx.clearRect(0, 0, canvas.width, canvas.height); // 多角色也只清一次
  actor.update({ action: 'ATTACK1', dir: 0, frame }); // 同步 boolean
  actor.draw({ x, y }); // 同步 boolean；沒有可用外觀或隱藏時 false
});
// 換裝完成前保留舊外觀；不用時同步釋放 actor ownership。
actor.destroy();
loader.dispose();
```

快取單位是整個 SPR／PAL／tint variant 的分頁圖集，不是角色×動作×方向×格的合成圖。worker 在換裝時一次展開所有動作、方向、格與各部件 clamp，產生 typed-array 繪製程式；先交未合併部件頁，再對可無損合併的相鄰頭部層產生依方向分組的頁並原子切換。武器等非頭部層會中斷合併；半透明、任意角或非整數格點的頭部保留原層，避免 Canvas 量化差異。`update`／`draw` 不發 RPC、不排程、不使用 Map 或建立回傳物件，僅整數索引與 `drawImage`。已移除 scene／scenes、prefetch、lease 與 `createRawAppearanceScene`；換裝錯誤從 prepare／settled 的 Promise 回報，不在每幀重試。

ACT 邊界照原廠 `Loaders/Action.js`：動作數不設上限，宣告數量 × 每筆最小 4 bytes 不得超過剩餘 bytes。圖層照 `Renderer/Entity/EntityRender.js:1066–1092`：index<0 或 SPR 沒有該格時跳過該層、其他層照畫；`-1` 以外的跳過數記在 `inspectRawAct().skippedLayers` 與 worker buildLook 的 skippedLayers。

支援 roles `body,hair,headTop,headMid,headBottom,robe,weapon,shield,weapon_trail`，各最多一個、body 必填。head* 的 need.kind=`head`；hair 的 id 是先經 root.hairMap[sex] 轉出的 physical style；robe 使用 job/sex/id；weapon／shield／weapon_trail 使用 job/sex/**exact upstream suffix name**，不是裝備 item ID。API 不自動建立 RAF、不接戰鬥狀態、不改 S10。四角色同屏由呼叫端共用一張畫布、每幀先 clear 一次，再依序呼叫四個 actor.draw；actor 不自行清畫布。

動作基底：`stand:0,walk:8,sit:16,PICKUP:24,attack:32,ATTACK1:40,HURT:48,FREEZE:56,DIE:64,FREEZE2:72,ATTACK2:80,ATTACK3:88,SKILL:96`。**attack:32 是 READYFIGHT**；pack 的 `attack`＝ATTACK1(40)、另存 `attack2`＝ATTACK2(80)、`attack3`＝ATTACK3(88)，執行時依武器查 `appearance-attack-group.mjs`（原廠 `EntityAction.js:93-100`）。方向0–7，ACT action 依原廠 modulo，frame 依各層 authored count clamp。只有髮／頭飾做 main-anchor 校正；shield／robe 前後與 weapon_trail 照 EntityRender。

worker 只在換裝準備時解 SPR／ACT、套盤與建立圖集。指定色的 PAL entry 缺少仍報 missing；PAL 未 ready／失敗時先用 SPR 內建盤（R3 規則，對照 ASSET-CONTRACT §3.3），完成後只重建受影響外觀，不擋其他外觀。每批像素綁定其實際 palette snapshot revision，不把 await 期間到達的新版冒標到舊像素。`await loader.readyPalettes(keys)` 可等指定依賴並回 revision/errors；一般呼叫端用 actor.settled() 等自身外觀。

圖集普通頁為 512×512 RGBA（1 MiB），超尺寸單一 cell 可用獨占 exact-size 頁。R7c 正確性例外：0<ACT alpha<255 的 cell 也用 exact-size、來源原點為零的獨占頁；2px 透明 gutter 的公開合成探針仍有逐 byte 差異，獨占頁才一致。alpha 照舊在 main draw 套用，不增加每幀工作，這些頁同樣計入 96 MiB ledger；部件頁按 SPR hash／PAL／tint variant 共用並記 refcount，選擇性頭部合併頁每外觀最多 6 MiB。主緒在發 build RPC 前 reserve worker 上限（最多 48 MiB），回覆時 settle 成實際頁／程式 bytes；worker 下載、解碼、metadata、暫存面與圖集也在該 reservation 內，另有有界 PAL allowance。主緒總 ledger ≤96 MiB，snapshot 回報 totalBytes／peakBytes／workerPeakBytes／looks／pages。每 10 秒在 rAF 外回收無 ownership 且閒置滿 30 秒的資源，每批最多 5 筆；不足先回收無人使用資源，再丟選擇性頭部合併，仍不足則拒絕新建，畫面使用中的部件頁不可回收。dispose／晚到 stage／重複頁均關閉不再擁有的 bitmap；不是多個 loader 或 legacy loader 的全域共享帳。

R7d：main 在接收 worker stage 的 rAF 外 message task 內，將每張新 ImageBitmap 縮畫至暫時的 1×1 OffscreenCanvas 一次，之後才原子公開該 stage；base、頭部最佳化及 PAL refresh 共用此接線，共用已採用頁不重畫。預熱計入 prepare／settled，臨時 4-byte 像素面先 reserve、完成即清零尺寸並移出 ledger；不在 actor.draw／update 增加工作。這是針對首次上傳成本推定的預熱，不宣稱已證明 Chromium 內部成因或效能已過關。

原廠偏離：roBrowser 快取整檔 frame texture／palette；本實作以 worker 分頁圖集與 typed array 適配 Canvas2D、96 MiB 帳與自訂每幀關卡，另做有限且無損的相鄰頭部合併。這些不是原廠已有的實作。

原廠固定快照 b6ee6af55cf9：`EntityAction.js:159–173`（13組）；`Sprite.js:49–168,357–415`（格式／像素／盤）；`Action.js:48–163`（格／層／錨點／間隔）；`Core/Client.js:357–372`（PAL）；`EntityRender.js:763–789,872–875`（fallback／方向／格／anchor）、`:327,379–515`（深度順序）。此處路徑分別位於 `src/Renderer/Entity/`、`src/Loaders/`、`src/Core/`。

## 轉生／三轉職業延伸（append-only，G8L-211 a0-trans-jobs）
- 選角頁、裝備頁的紙娃娃讀 root 的 `jobMap` 與 `shards.jobsex`（RAP1）。`jobMap` 沒有的職業 id 會「body 缺素材」，只剩浮空帽子。
- 補法不重建 store：每個新身體鍵跑一次 `build-ro-appearance.mjs --shard js:<鍵>-<性別>`（和原 store 同一份程式），再用
  `node scripts/build-ro-appearance-job-ext.mjs --store <部署中的 appearance 目錄> --base-root <部署中的 root> --legacy <上一步輸出> --out <新增檔目錄>`
  合併：只讀 store，只寫「新增的 obj／shard 檔」與新 root；同名同 bytes 的檔重用，同名不同 bytes 直接拒絕。v2／v3 root 都能當底（v3 的 raw 描述原樣保留）。
- 新 root 內含部署中的 base root，所以 root 檔不進私有素材紀錄，部署時對真 base root 重新產生。
- 騎乘 id（4014、4022、4080–4087）不另建身體；`appearance-paperdoll.mjs` 的 `resolveJobKey` 依 `scripts/data/ro-job-table.json` 的 `base` 欄（產生器 `build-ro-job-table.mjs` 寫進標記區）退回同系的二轉身體，職業表以外的 id 仍沒有身體。

## 換根部署順序（U4c：attack 動作組＋取模，root 由 v3 JSON 合成）
1. `node scripts/build-ro-appearance.mjs --shard …`＋`--assemble` 重建 RAP 層（obj／shard／v2 root），再用
   `node scripts/compose-ro-appearance-v3-root.mjs --v2 <新 v2 root.br> --v3 <現行 v3 root.br> --out <候選>`
   合成新 v3 root（＝新 v2 欄位＋現行 `raw` 陣列，raw 的 255 個 shard 與 30,660 檔原樣沿用）。
2. 先上傳新增檔：`obj/*.rap.br` → `shard/*.json.br` → 新 root；逐檔核 SHA 與 `SHA256SUMS-added.txt`，取回 `/ro/client/appearance/<新 root>.json` 要 200。舊檔全部不動。
3. 之後才合併／部署 Web。建置時 `gen-dashboard-asset-versions` 只在樹裡裝了 record 的 root 檔才產 preload，沒裝就回 `APPEARANCE_ROOT_PRELOAD_DROPPED`，所以 Web 不會比素材早上線。
4. 回滾＝重部署上一版 Web（root 網址釘在 Web 版本裡）；舊 root／舊 obj 在觀察期內不清。

## 武器／盾圖層（U4d：weapon／shield 家族，紙娃娃 sprite 層）
- 新家族 `root.shards.weapon`（鍵 `<h|d>-<職業 slug>-<性別>`）與 `root.shards.shield`（鍵 `<職業 slug>-<性別>`）；舊 root 這兩欄為 `null`，載入器與兩個驗證器照樣接受。sprite shard 的編碼上限 32 KiB（其他 shard 仍 8 KiB）。
- 檔名規則與雙手武器後綴以本機 client `weapontable.lub` 為準（`docs/ro-asset-index/weapon-sprite.json`，由 `scripts/generate-appearance-weapon-sprite.mjs --write --lub <檔>` 產生，`--check` 驗證瀏覽器端 `appearance-weapon-sprite.generated.mjs` 未漂移；測試內已自動執行），沒有的才退回 Legacy 的 getWeaponType 表。
- 取檔優先序 event > data0 > data（kRO 補洞）。4 個步槍殘影 SPR 帶多餘尾端位元組，記為 `SOURCE_INVALID` 略過，不修檔。
- 建置：`node scripts/build-ro-appearance.mjs`（sprite 分支略過 150 MB inventory 解析）→ `scripts/compose-ro-appearance-sprite-root.mjs` 以 U4c 現行 root 為底合成新 root（保留 raw 陣列，既有檔不動）。
- 部署順序（同 U4c）：`obj/*.rap.br` → `shard/*.json.br` → 新 root 最後；逐檔核 `SHA256SUMS-added.txt` 並取回新 root 要 200；全部到位後才合併／部署 Web。回滾＝重部署上一版 Web，舊 root／obj 不清。
