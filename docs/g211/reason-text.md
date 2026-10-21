# 指令結果的白話表（ReasonText）

一份人寫的資料、一支產生器，所有畫面查同一張表。畫面不外露英文代碼（連線鐵律 8、PLAN M1 §3.6）。

| 檔 | 角色 |
|---|---|
| `docs/g211/native-contract/reason-codes.json` + `manifest.json` | Native 產生、Web 釘選的逐位元組副本；決定每個碼的**種類**（REJECT／UNCERTAIN／PROGRESS）。不准手改 |
| `ops/ro-stack/dashboard/reason-text.json` | 人寫：`text`（共用句）、`scopes`（某個畫面要不同說法時）、`chains`（呼叫端依序讀哪些 scope）、`web`（網頁自有碼的種類）、`notCodes`／`testOnly`（Native 表上不是玩家碼的鍵） |
| `scripts/gen-reason-text.mjs` | `--write` 產生、`--check`（預設）檢查；缺句、句子含代碼、過期輸出、釘選雜湊不符都會失敗 |
| `ops/ro-stack/dashboard/reason-text.generated.mjs` | 模組與伺服器用（`ReasonText`） |
| `ops/ro-stack/dashboard/state-delta.js` 的 `GENERATED reason-text` 區塊 | 一般腳本用（`globalThis.ReasonText`、`StateDelta.commandOutcome` 的結果未定／進行中清單） |

## API
`ReasonText.known(code, chain)` 有句子才回、否則 `undefined`；`ReasonText.text(code, chain)` 一定回句子（沒有就用種類通用句，再沒有就用 `generic`）；
`ReasonText.display(value, chain, fallback)` 給「來源不明的字串」：有句子用句子，已是中文就原樣，否則 `fallback`，空值回空字串；
`ReasonText.scope(name)` 唯讀複本；`ReasonText.UNCERTAIN`／`PROGRESS` 分類集合。`chain` 預設 `any`（全部 scope），各畫面用 `chains` 裡的名字以維持原本的說法。

## 加／改一句
1. 改 `reason-text.json`；2. `node scripts/gen-reason-text.mjs --write`；3. 提交 json、generated.mjs、state-delta.js。

## 更新 Native 副本
從 Native checkout 複製 `tools/pa-command-contract/reason-codes.json` 到 `docs/g211/native-contract/`，把 `manifest.json` 的 `nativeSha` 與雜湊一起改；`--check` 會告訴你哪個新碼還沒有白話（REJECT）或該列進 `web`／`testOnly`。UNCERTAIN／PROGRESS 的新碼不用手動登記。
