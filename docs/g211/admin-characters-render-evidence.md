# G8L-211 admin 角色頁拆檔回歸證據

## 改前

基準 origin/main `e60eda2285cad941ca62084d2f65186d73f5747d`，Node v24.12.0 / Vitest 5.0.0 / Oxlint 1.76.0。

指令：`node --max-old-space-size=512 node_modules/vitest/vitest.mjs run tests/ops/admin-characters-render.test.ts`

真實 ESM 頁面載入，六類狀態，活動紀錄齊全；未注入 TONE_CLASS，也未替換 render：

```text
ReferenceError: TONE_CLASS is not defined
    at chipTone (server-ops.js:256:84)
    at renderCharacters (server-ops.js:257:79)
    at render (server-ops.js:429:62)
    at refresh (server-ops.js:771:18)
Test Files  1 failed (1)
Tests       1 failed (1)
Duration    254ms
```

完整輸出：`E:/codex-task-data/g211-admin-chars-fix/red-tone.log`。

全 admin 靜態掃描：`node node_modules/oxlint/bin/oxlint -A all -D no-undef --no-ignore --disable-nested-config ops/ro-stack/dashboard/admin`

```text
server-ops.js:312:112: error eslint(no-undef): 'activityEmpty' is not defined.
server-ops.js:312:246: error eslint(no-undef): 'activityEmpty' is not defined.
server-ops.js:256:84: error eslint(no-undef): 'TONE_CLASS' is not defined.
exit 1
```

範圍：observatory.js、server-ops-display.mjs、server-ops-rescue-api.mjs、server-ops-sort.mjs、server-ops.js，五檔全掃，未忽略任一檔。完整輸出：`E:/codex-task-data/g211-admin-chars-fix/admin-no-undef-before.log`。

### 第二個同類錯誤（先修 tone，再加空態測試）

產品中間版本 `ef3967abc` 已匯出／匯入 TONE_CLASS；同一指令載入兩種活動來源、皆沒有移動／戰鬥紀錄：

```text
ReferenceError: activityEmpty is not defined
    at server-ops.js:312:83
    at renderCharacters (server-ops.js:300:21)
    at render (server-ops.js:429:62)
    at refresh (server-ops.js:771:18)
Tests     1 failed | 1 passed (2)
Duration  2.95s
```

完整輸出：`E:/codex-task-data/g211-admin-chars-fix/red-activity.log`。tone 測試帶有效活動資料，因此沒有被第二個錯誤遮住。

## 改後

- `server-ops-display.mjs` 仍是唯一的 `TONE_CLASS`／`activityEmpty` 定義；原有 export 清單加入這兩項，`server-ops.js` 首行依既有方式顯式 import。
- 無任何狀態、CSS、HTTP、SSE、DB、計時器或 Native 邏輯改動。
- 同一行為指令：`Tests 2 passed (2)`；包含六種 chip tone、各角色狀態 badge、全部／需處理計數，以及無移動／戰鬥紀錄、活動來源異常文字。完整綠燈：`green-both-final-fixture.log`。
- 同一全 admin 掃描：exit 0、零診斷；五檔列名在 `admin-scanned-files.log`，輸出在 `admin-no-undef-after.log`。

## 驗證

- 新測試直接由既有 `vitest.config.ts` 的 `tests/**/*.test.ts` 收集。Node 子程序直接 import 真頁面，不抽取原始碼、不移除 import、不注入 display 全域，也不替換 render。DOM 只承接畫面輸出，HTTP fixture 只提供既有三個 GET 的 JSON；任何額外請求均拒絕。
- 關鍵行記憶體變異使用 Node `registerHooks`：移除兩個 import、移除兩個 export、逐一改壞六個 tone class、改壞活動來源異常／移動空態／戰鬥空態文字，共 **13 killed / 0 survived**。每項須出現 `MUTATION_APPLIED` 且為 ReferenceError／SyntaxError／AssertionError，不接受逾時或工具失敗假冒抓到。
- 既有受影響 Node 測試：`test-character-admin-data-source.mjs`、`test-server-ops-admin-control.mjs`、`test-w2-f-admin-lifecycle.mjs`、`test-w2-f-admin-result-identity.mjs`，exit 0。既有原始碼文字檢查原封不動，屬舊式檢查；新增測試不沿用其 strip-import／注入 symbols 的做法。
- lint、完整 npm test、掃描、受影響測試與變異的**最終受測 SHA／完整輸出**由 PR body 與任務 REPORT 列明，不以這份文件的中途綠燈替代最終證據。任務目錄：`E:/codex-task-data/g211-admin-chars-fix/`。

## 原廠對照

- 親讀 rAthena `41a000578ea3edab3ce5cd02c1ef1eae45d9ea7a`：`src/map/status.hpp:1452` 集中定義客戶端狀態圖示 ID；`src/map/clif.cpp:58` 引入共用標頭，`:6479` 起依共享 EFST 常數傳送狀態，不複製常數或建立另一份狀態權威。
- roBrowser [CharSelect.js](https://github.com/vthibault/roBrowser/blob/master/src/UI/Components/CharSelect/CharSelect.js) 使用 `require('DB/DBManager')`、`require('UI/UIComponent')`、`require('UI/UIManager')` 顯式載入共用依賴。
- 本次直接採「單一共享定義＋顯式引入」，沒有不可行的專案特性、不自創替代協定；只有語言機制不同（C++ include／AMD require → 既有 ES module export/import）。

## 合併風險與範圍

雙向門，可用一般 revert 還原；影響僅 admin 畫面模組相依。N=1000 新增 SQL 0／秒、API 0／秒、推送 0 bytes／秒。新流程登記不適用：沒有新增路由、fetch、事件或計時器；既有 flow-registry 維持不變。資產版本由既有候選產生器處理，不手寫 hash。

CSP inline style 警告與 Cloudflare beacon 不在本次範圍；未改、未宣稱修復。未碰正式環境、未讀正式 conf、未啟動 rAthena。

