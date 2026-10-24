# scripts 測試的完整性與歸屬

`node scripts/test-g211-test-dispositions.mjs` 已登記於 notify。它探索每個
`scripts/test-*.mjs`，要求每檔恰好屬於下列一類，並拒絕失效清單、漏登記與重複歸屬。

- **自動入口**：notify 的直接檔案參數、其呼叫的 npm scripts，以及 npm test/pretest
  直接引用的 scripts 測試。遞迴展開現有 npm 入口，不把所有 opt-in `test:*` 誤算成 npm test。
- **manual**：`scripts/fixtures/g211-test-dispositions.json` 明列的檔案與原因。
  既有 npm/CI 入口不是新孤兒；其中未接 notify/npm test 的 CI 指令保留為顯式 manual，
  `source` 連回原入口並驗證該來源仍引用檔案。原本的環境／安全／參數分類保留，
  不因另有 opt-in npm 指令就把它們升格成自動 PASS。
- **STALE / HOLD**：同一 JSON 明列的待修／待裁定檔；並非 PASS 或可跳過的自動測試。

JSON 是版本控制下的明確處置，不在執行時現掃現接受，也沒有萬用排除。
初始清單取自 G8L-211 第一階段分類及既有 CI 入口；62 支 STALE 由 B1/B2/B3 修復，
77 支環境／安全／參數項中有兩支 `.cjs` 不屬於本守門的 `.mjs` 探索範圍。
這份 JSON 自足：B1 的 `docs/g211/manual-tests.md` 尚未合併也會有效守門，
合併後該文件提供更細的手動前置與指令，不再成為第二份歸屬真相。

## 後續維護

1. 新增測試要同時加 notify 自動入口，並只在 w2-f 精確清單新增對應檔名。
2. 真正需要外部素材／Native／runtime 的測試，才在 JSON 明列 manual 與具體原因；
   仍須遵守角色準備、正式機與 DB 授權，不能以歸屬清單授權執行。
3. STALE/HOLD 修復後若升格自動入口，要在同一 PR 移除原處置，否則重複歸屬必紅。
4. 移除測試時同步移除原處置。新檔漏登記、刪掉登記、notify 與 manual 重複、
   manual 重複、同一檔重複自動登記及殘留不存在檔名，均有負向案例。
5. 現有 npm test 使用 Vitest 的 `tests/**/*.test.ts`，不會探索 `scripts/`；
   scripts 目前只透過 pretest 直接執行一支 asset-version 測試。未新增 pretest 旁路。

## 原廠與業界對照

- rAthena `tools/ci/npc.sh:8-12` 用 `find ... | sort` 自動探索 custom/test NPC，
  不是人工逐檔登記。已親讀本機原始碼
  `C:/Users/Administrator/source/ghost-island-rathena/tools/ci/npc.sh`。
- roBrowserLegacy `vite.config.js:68-72` 使用 Vitest，`include: ['tests/**/*.test.js']`
  自動探索。來源
  <https://raw.githubusercontent.com/MrAntares/roBrowserLegacy/master/vite.config.js>。
- 本專案照做「探索」；不能照做「把探索結果全部執行」，因 scripts 混有正式機／DB、
  私有素材、需參數和原地 mutation。必要差距僅是顯式處置；不另造執行器，
  仍用 Node 原生 test/assert、既有 notify/npm 入口及 JSON，沒有新依賴。

純離線測試登記，不變更產品通訊、Native、DB、正式設定或 runtime；N=1000 玩家時
新增線上 SQL、路由、推送、計時器負擔均為 0（靜態差異推估，非 runtime 量測）。
