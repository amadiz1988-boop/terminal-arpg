# D23 既有測試斷言守門

可信入口提案：`fix1/proposed/localci.sh <worktree> [main SHA] [logdir]` 的獨立 `assert` 組，從固定 `origin/main` Git 物件匯出守門，明確傳入 root/base/head；不執行候選 PR 自帶的守門，也不依賴 package.json 接線。`proposed/merge.ps1` 呼叫同目錄 localci，核對固定 main/head 的完整成功收據，缺收據、未執行或失敗皆紅。共用 `g211-tools` 由中控在守門 PR 合併後換上，工作者不得直接修改。

首次導入（中控 2026-10-22 13:30 追加）：只有成功查詢 main 樹、確認無守門且完整歷史從未安裝守門時，才輸出 `TRUSTED_ASSERTION_GATE SKIP bootstrap (main has no guard)` 並成功。main 已有守門即必跑；讀取失敗、安裝後被刪除、歷史不完整不能退回 bootstrap。merge receipt 檢查獨立查 main 樹與歷史，僅相同條件接受該完整 SKIP 行，不能以候選 PR 守門代替。

`npm run test:assertion-changes` 僅跑自測及變異；localci 的 notify 組先跑自測，再以 `run-ci-suite.mjs` 無 shell 執行原 notify 清單，避免 Windows cmd.exe 長度上限。相容尚未合入 runner 的工作樹：缺 `scripts/run-ci-suite.mjs` 時退回 `npm run test:g211-notify`，保留實際 exit code；不能因缺 runner 就紅，也不能吞掉 fallback 的失敗。自測不是可信掃描的替代品。手動診斷（使用工作樹版本，不能當合併閘門）：

```sh
node --max-old-space-size=512 scripts/check-assertion-changes.mjs --base origin/main --head HEAD
```

## 比對範圍

- 使用 `git merge-base <base> <head>`，比較該共同祖先到 HEAD 的 Git 物件；不採用未提交工作目錄的核准列。
- 既有測試：`test-*`／`test_*`、`*.test.*`／`*.spec.*`／`*-harness.*`，或 test／tests／__tests__／harness 目錄下的 JS/TS、Python、C/C++、shell、PowerShell 程式。test 目錄內 fixture/helper 亦保守保護。
- 保守策略：刪改任一可執行單元都列項，不只搜尋 assert 字樣。因此期望常數、測試案例標頭、harness check、setup 的刪改也需中控確認。這不是完整語意或等價性證明。
- 忽略程式字串外的空白、換行和註解；JS/TS 單雙引號的等值字串與尾逗號正規化，保留字串內容、運算子、數量與 token 邊界。括號內多行斷言合併為單元。
- 全新案例可新增；既有案例或搬移案例新增 if／return、覆寫 assert／既有 helper，以及 skip／todo／only、Python skip decorator 等會列項。
- 用 Git diff hunk 對位未變行，再按案例識別重排單元；不拿最後一個重複斷言冒充實際修改位置。真正新增的單元才可抵銷搬移，次數一對一；只接受移入測試檔，而且目的檔須仍在原 suite 可執行。整檔改名／拆成多檔後同步改清單，內容全部搬移即可放行。
- package.json 測試／check／CI scripts 保留所屬 script 比對；移走舊清單的檔必須已完整搬到同 suite。新增 `||`／`;`／exit／test-name-pattern／test-skip-pattern／test-only 會列項。CI workflow、ci/ 清單及 localci 腳本的刪改亦保守列項。
- 整檔刪除的可執行單元若未完整搬移即攔下；空測試檔刪除也需核准。

## 核准格式

核准清單為 `docs/g211/assertion-changes.json`。目前空白，沒有代替中控自行核准任何修改。

```json
{
  "version": 1,
  "entries": [
    {
      "file": "scripts/test-example.mjs",
      "hash": "填入守門輸出的完整 64 位小寫 SHA-256",
      "reason": "逐項說明為何合約必須改變",
      "decision": "DECISIONS.md#D23-裁定段落",
      "approver": "中控"
    }
  ]
}
```

`hash` 可替換為 `test`（完整測試名稱），不支援萬用字元。hash 包含規則、檔案、案例名、正規化改前與改後，不使用行號，單純換行不影響。每一列只核准一個偵測項目；同一案例若有三項變更，需三列。理由不得空白，裁定出處必須指向 DECISIONS 的段落，核准者只接受「中控」。工具只驗格式，不驗人員身分或裁定內容；中控必須審核清單 diff，不能把這份 JSON 當成簽章。

輸出逐項列 `file:line`、改前、改後、測試名與 hash。核准清單有變動另印 `APPROVAL-LIST-CHANGED` 與逐行 diff；新增但未使用的核准列報錯（歷史列不影響後續無關 PR）。localci 完整保留 assert 明細及每組 log，merge gate 收在該次 log 目錄。任何格式錯誤、無法取得 merge-base、缺核准清單或未核准項目都 exit 1。CI 全歷史 checkout，使用 PR base/head，GitHub 自動產生的 merge commit 不作為 PR head。此步驟在 docs 分類之前執行，不能靠 docs-only 分類略過格式驗證。GitHub Actions 啟用政策維持原樣；本機合併前仍由 localci 把關。

## 限制與審查責任

本工具是 fail-closed 的文字／詞法守門，不是任意測試框架的語意分析器。修改 setup、imports、或 CI 非測試敘述也可能保守列項；需中控逐項核對，不可加廣泛例外。常見純新增繞過與搬到不執行的 suite 已有紅綠測試，但任意間接呼叫／跨產品模組改寫的語意仍須程式審查；候選 PR 改守門不能改掉這次執行的 main 守門，守門自身變更仍應獨立審查。CI 自測／變異測試用於避免無意間刪掉偵測規則。Native repo 的 tools/ci 接線由 Native 工作另行交付。
