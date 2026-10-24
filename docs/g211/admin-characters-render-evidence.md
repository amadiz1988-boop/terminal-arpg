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
