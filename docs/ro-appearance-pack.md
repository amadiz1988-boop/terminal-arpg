# A0 G2–G4 RAP1 離線工具

依據 ASSET-CONTRACT v1.1 與 2026-10-29 r3：內容身份是**未壓縮 bytes 的 SHA-256 前 16 hex**。store 只有 `.br`；不建立 identity／gzip 副本，不改 Dashboard 或遊戲渲染。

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

單物件 encoded ≤256 KiB、decoded pixels ≤8 MiB；ACT／SPR 畫格 ≤2,048、layer ≤64、尺寸 ≤1,024。writer 在落檔前檢查物件 encoded 上限，超限不留孤兒物件。每次只解開選中 SPR 畫格、只壓縮一個 pack；來源未使用畫格只掃描驗證，不配置像素。一般 writer 預設 ≤40,000 檔／1 GiB；G3 assemble 採 r3 ≤20,185 檔／856,069,509 B。每次選取 head＋robe ≤2,200 view。RSS 安全檢查 1.5 GiB；離線 CLI 應分 shard 選材，不把全量原檔一次載入。

96 MiB runtime 帳／pin／LRU、實際不收 br 的 HTTP serving、preload／CDN headers、候選部署不屬本片。G3 的 `--shard head:lo-hi` 逐筆唯讀載入來源，將物件寫入共用 `out/store`，私有 checkpoint 放 `out/checkpoints`；`--assemble true` 合併 checkpoint，依實際 Brotli 大小切成 ≤8 KiB 的範圍 shard，最後寫 root。相同 inventory 的呼叫邊界／順序不影響結果；重疊 entry 拒絕，不默默覆蓋。每次 ≤2,200 view、≤4,000 不同來源。產物不得放進 repo。

G4 的 `--shard js:<normalized-job>-<male|female>` 產該職業性別的全部 robe；另傳 `--metadata <原 G1 inventory.json>`，用其已記錄路徑／SHA 讀 Client robe tables。`--inventory` 仍用 G1b 修正清單。分片與 assemble 必須使用同一組 inventory／metadata（兩者雜湊共同進 client 身份），缺來源只記 missing，不跨職業／view 補件。輸出路徑依實際父目錄解析並正規化 Windows 大小寫，禁止把 store／checkpoint 放進 repo。

G5 尚未提供 inventory CLI：現有 v1 `hairMap` 是數字 ID→style 的平面表，但原 G1 男女性別對照不同；不得只取單一性別或默默換 schema。全量也尚未通過：真實 head 2803 的 RAP1 Brotli 超過 256 KiB，依合約停止，不抬上限或跳過素材。

## r3 超限組的方向拆包（ASSET-CONTRACT §r5）

只有原 head／robe 合包 encoded >262,144 B 才改按原 group 拆；只有仍超限的 group 再按 dir 0–7 拆。未超組仍用 `group` key，同 entry 可有 `walk` 與 `stand|0`…`stand|7`，同 group 不可混用兩種 key，也不可漏方向。robe 的 `spr/pass/topLayer` 仍在 entry 外層。所有最終 group／direction pack 先一起預檢，再開始該原 pack 的任何落檔；單方向超限時錯誤列出該素材全部失敗的 `group|dir bytes`，不抬限、不記 missing。

`direction` 只接受一個 group 與整數 0–7；依 roBrowser `Action.readActions` 原陣列順序及 `EntityRender` 的 action×8＋dir 讀取。未指定時沿用原 RAP1 metadata `{v:1,groups:{group:{d:[八方向]}}}`，single／group pack 內容格式不變。指定方向時仍為 RAP1 容器，metadata 改為 `{v:2,group:"stand",dir:3,groups:{stand:{d:[單方向]}}}`；`v:2` 是 pack metadata 版本，**不是 root v2**。consumer 嚴格驗 group、dir 與方向數，再把 shard ref key 綁到 metadata，不靠 key 列舉／排序猜方向。

`makePack` 方向回傳與 `buildAppearance.sources` 額外帶 `dir`；`readAppearance.objects` 仍以實際 h16 為 key，每個值保留自己的 metadata。assetSet、enc／dec 與去重帳均依實際引用物件；assemble 既有多 ref 展開可直接沿用。CLI golden 依 sources.dir 對原 ACT 的對應方向比對。原創 `tests/ops/ro-appearance-r3-dir.test.ts` 走既有 Vitest 入口，包含 strict reader、writer→consumer／CLI、預檢及記憶體變異。

真素材 2301 男女可產方向包；2803 sit 仍有單方向超限，必須 STOP，不能把該 view 當成完成或以其他組的成功代替。root v2／G5／全量仍另行處理。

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
