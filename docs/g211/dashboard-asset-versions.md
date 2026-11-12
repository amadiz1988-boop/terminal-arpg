# Dashboard 資產版本：來源與建置產物分離

Git 只保存作者 HTML（本機 JS/CSS URL 不帶 `v`，不放生成 import map）。**不要再執行預設 `--write` 或提交生成 HTML**；source guard 會拒絕生成內容。採方案 **(b) 建置／發布前產生**，不在請求或正式機 swap 時重算。

## 開發／CI

```sh
# 唯讀：來源不得帶產生物，所有本機相依必須可以完整產生。
node scripts/gen-dashboard-asset-versions.mjs --check
node scripts/check-dashboard-syntax.mjs
node --max-old-space-size=512 --test --test-timeout=60000 scripts/test-dashboard-asset-build.mjs scripts/test-dashboard-asset-versions.mjs scripts/test-dashboard-module-versions.mjs scripts/test-dashboard-module-csp.mjs scripts/test-rainbow-served-asset-version.mjs
```

只修改 JS/CSS 不再需要動 HTML；merge 完才產生本次候選。原始碼內既有 import 的舊 token 保留為歷史 specifier 別名，由生成 map 解析，不改 module bytes、不重 pin app.js。

## 建置／單項部署

既有 single-item-deploy-v2 的來源仍是「正式現況＋本項增量」，不是拿 main 覆蓋正式機。產生器不複製遊戲資產、不建立另一套 runtime；輸出只有需要更新的 HTML，資產本身由既有候選組裝流程準備。

```sh
# BASE：完整、已確認 provenance 的發布基底／staging（repo 相對結構，含 archive）。
# ITEM：獨立於 BASE 的 sparse candidate，已放入本項修改的 JS/CSS/作者 HTML。
# 第一次切換須放入本 PR 的無版本 HTML；不可只升級 generator 而沿用舊提交契約。
node scripts/gen-dashboard-asset-versions.mjs --repo-root <BASE> --overlay-root <ITEM> --output-dir <ITEM>
# 封版：按 BASE + ITEM 解析部署後實際 bytes，絕不偷偷修檔。
node scripts/gen-dashboard-asset-versions.mjs --repo-root <BASE> --check-candidate <ITEM>
# 有刪除時，建置和檢查都傳同一份刪除清單；每個 path 一個旗標。
node scripts/gen-dashboard-asset-versions.mjs --repo-root <BASE> --check-candidate <ITEM> --removed-path ops/ro-stack/dashboard/retired.mjs
```

若由純 source tree 建完整發行版，省略 overlay、將 `--repo-root` 指向該完整來源，輸出到另一個候選根；再由原有候選流程帶齊對應資產。原始 source checkout 不是可以直接發布的 HTML 產物。建置輸出不可與來源根互相包含；不把產生目錄寫進 repo，也不額外建立第二條 runtime 啟動路徑。

`deploy-211.ps1` 的 `Get-Plan`（dry-run、execute、worker 共用）已接唯讀封版檢查，按 `ProductionRoot + CandidateDir + RemovePaths` 重算；漏帶／過期 HTML、缺相依、刪除仍被引用的資產，一律 `ASSET_VERSIONS_NOT_SEALED`。部署工具須從**含本版 generator 與既有 TypeScript 相依的完整工具 checkout**執行；缺工具 fail closed。它不產生正式機檔案，也不讀 conf。candidate 仍受既有 scope、drift、hash、備份和 served-bytes 守門。

外觀 root 預載（`<link rel="preload" as="fetch" … data-appearance-root>`，`app.js:3` 靠它決定走不走原廠紙娃娃）：

- 建置（`--output-dir`）時，工具 checkout 內的 `docs/project-control/odin-a0v3-private-assets.json` 若 `deployable:true`，而且 `--repo-root` 那棵樹裝了它的 root 檔（`public/<rootUrl>.br`，`appearance-static.mjs` 實際送的那個檔），自動帶入它的 `rootUrl`；`deployable:false` 或樹上沒有 root 檔都不帶。明寫 `--appearance-root-url` 優先。輸出會多一行 `appearance root preload: <url>` 或 `not added by this build (<原因>)`。兩個檢查模式不自動帶，只看拿到的 bytes。
- 封版檢查（`--check-candidate`，`deploy-211.ps1` 也走這裡）：正式機 `index.html` 有這條預載、候選自帶的 `index.html` 沒有，回 `APPEARANCE_ROOT_PRELOAD_DROPPED`（在 `deploy-211` 顯示為 `ASSET_VERSIONS_NOT_SEALED(APPEARANCE_ROOT_PRELOAD_DROPPED: …)`），照訊息用 `--appearance-root-url <url>` 重建候選。`deploy-211` 沒有「故意拿掉預載」的放行路徑：啟用那一班要退就用 `rollback-211.ps1` 放回備份的 `index.html`，之後才想關要另案。

生成完成後再做 dry-run、封存 source revision／候選 hash；HTML 與其修改資產是同一發布／還原單位。失敗回滾恢復備份的**原始 HTML 和資產 bytes**，不拿舊 HTML 對新資產重產。無需 git merge driver。

## 內容契約／快取

- 本機 classic JS、CSS、module entry、ESM 相依，使用實際送出 bytes 的 SHA256 前 16 hex。保留載入順序、屬性、非 v query 與 fragment；nested HTML 以所在 URL 為 base。
- 透過 `production-item-drop-files.mjs` 的同一映射解析 archive 檔，overlay 也作用在映射後路徑；不能 hash 同名 dashboard 副本。換行也屬 bytes。
- 各 HTML 前置生成原生 import map；script src 不吃 import map，所以 module entry 也生成內容 URL。TypeScript AST 走可達 static import/export、literal dynamic import；循環終止，缺檔／非 literal import／未受管理 map fail closed。
- 每次建置每資產 read/hash/parse 一次，所有頁面的 dependency plan 成功後才開始輸出。每個測試 process 的共用 HTML helper 也只 render 一次；fixture 的 sealed `STALE` 檢查繼續保留。
- CSP 沿用 `static-content.mjs` 對生成 map 精確 bytes 的 hash-source，不加 unsafe-inline。HTML no-store、code 300 秒策略不變；query hash 不是永久 immutable 檔案儲存。已開啟舊頁不熱換 map、不強制刷新；本題不新增跨發布舊資產保留服務。

## 原廠對照／業界工具

- rAthena `src/web/web.cpp:479–504` 親查只註冊設定／徽章等 API，沒有 dashboard HTML build：[官方固定來源](https://github.com/rathena/rathena/blob/d4b8e7b8f16061cc2496d377ac8f777ce72a4f39/src/web/web.cpp#L479-L504)。官方 RO 客戶端是安裝／patch 成品：[官方說明](https://renewal.playragnarok.com/news/updatedetail.aspx?id=173)。PE 是 Native AI：[population_engine.cpp:1–58](https://github.com/YlenXWalker/Population-Engine/blob/a191b70c828ca05fe555dd512d77892f65d3f678/src/map/population_engine.cpp#L1-L58)。這三者沒有可直接套用的 HTML/import map 產生器。
- **直接照 roBrowserLegacy 的來源→建置成品→發布方向**：[.gitignore:6–18](https://github.com/MrAntares/roBrowserLegacy/blob/cf2b573f9afd83c70db26f5418f990b7c300f2e6/.gitignore#L6-L18) 排除 dist／生成 index；[builder-web.mjs:105–156,431–443](https://github.com/MrAntares/roBrowserLegacy/blob/cf2b573f9afd83c70db26f5418f990b7c300f2e6/applications/tools/builder-web.mjs#L105-L156) 呼叫 Vite API、生成 HTML；[發布文件:253–265](https://github.com/MrAntares/roBrowserLegacy/blob/cf2b573f9afd83c70db26f5418f990b7c300f2e6/docs/README.md#L253-L265) 複製 dist 成品。該 production builder 使用 configFile:false、固定 Online.js，不能誤稱所有 entry 都 contenthash。
- 本專案 classic/global scripts、原生 ESM 及 archive bytes 映射須保留，不能把整套 bundling 直接替換進來；**原廠建置方向可行而且已採用**。沿用已經存在的 Node crypto／TypeScript AST/import map 僅是最薄專案銜接，沒有自創另一套通訊或自稱工具唯一解。
- [Vite build](https://vite.dev/guide/build)、[backend integration](https://vite.dev/guide/backend-integration)、[webpack contenthash](https://webpack.js.org/guides/caching/)、[MDN importmap](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap)：產生引用後發布，不提交衍生版本。Vite manifest、webpack runtime、browser importmap 不同，不混稱。本次不引進新依賴。

## N=1000

方案 (b) 資產 hash／AST 僅在 build/check 執行，玩家請求不跑此產生器。新增 SQL／輪詢／計時器／推送／遊戲熱路徑 bytes 均 0。既有 runtime CSP 每次 HTML 回應仍 hash map bytes（非本次新增），不改遊戲通訊。靜態唯讀資源屬 COMMON-RULES 例外 2。
