# G8L-236 正式掉率版本重建

本次保存 2026-10-15 正式機兩次部署涉及的六個靜態檔原始位元組。檔案位於
`archive/G8L-236-production-payload/`，其子路徑對應正式部署相對路徑。
完整 SHA256、大小、來源 commit、正式根目錄及原生資料輸入雜湊見
`G8L-236-production-payload.json`。本文件記錄 Git 來源及讀取路徑，沒有部署操作。

PR #141 範圍卡：需求是讓已上線掉率版本由 Git 重建；驗收為六檔 SHA256 與正式機一致、
main 共同歷史、fresh checkout 可取回原始位元組；問題等級為內容一致性證明。
最小解為六檔封存、精確換行屬性、路徑清單及產生器，共十個檔案。
不合併、不部署、不調整遊戲數值或 main 現行功能。

直接用正式機舊版整檔覆蓋 main 會移除已合併的人偶、聊天、郵件、地圖縮放等變更。
此外，正式版 app.js 為 11,814 行，現行結構上限是 11,811 行。
因此六個原檔保存在專用封存目錄。PR #141 完成正式版本的 Git 保存及精確取回。
後續 `fix/G8L-236-runtime-drop-rates` 依管家 2026-10-15 14:24 接續指示，
由 `production-item-drop-files.mjs` 將六個既有靜態 URL 對應到封存原檔；
`/` 與 `/index.html` 讀同一檔，Dashboard 的 app.js 來源雜湊也使用該原檔。
其他 URL 沿用原路徑。六檔、掉率與道具內容均保持原始位元組。
此切換會讓實際回應採用正式機版本；原工作目錄的後續功能檔仍保留於 Git。
本次只交付來源 PR，沒有部署。未來部署須包含此模組及六個封存路徑，
以 `node --test scripts/test-production-item-drop-files.mjs` 離線驗證實際回應。

## 從 Git 取回正式檔

正常 clone 並 checkout 本 PR commit，即可取得六個封存檔。
`.gitattributes` 僅對這六個精確路徑設定 `-text`，包含 Windows CRLF 原始位元組。
無須存取正式機、舊工作資料夾或無共同歷史分支。
也可執行以下命令，把封存檔匯出至目前目錄的 tar，供離線取回：

```powershell
git archive --format=tar --output=G8L-236-production-payload.tar HEAD archive/G8L-236-production-payload
```

封存內每檔 `storedPath` 對應清單中的 `path`，逐檔 SHA256 應與清單一致。
還原指的是在隔離輸出目錄重建這六檔；正式部署另走獨立授權流程。
這六檔保存不代表整套正式 runtime、機密設定或授權素材已納入本 PR。

## 從原生資料重產索引

`tools/g236/build-prod-drop-index.mjs` 以 main 歷史中
`246d72c401a461be29f15d0b971ce2a4ac695f11` 的索引作為出生點及名稱種子。
種子 SHA256 為 `038a350f1a9114d2d61d75a411017644df99abd2251e95b6f8673c06b99c532b`，
與舊 `3f37b67` 部署輸入相同。完整 clone 已包含這個 ancestor，無須取得舊分支。
shallow clone 執行產生器前須取回此 ancestor。

在已建立 `public/ro/data` 的隔離輸出目錄執行產生器絕對路徑，傳入 rAthena 根目錄
及 js-yaml 模組絕對路徑。程式只讀取原生來源，輸出到目前工作目錄的
`public/ro/data/rainbow-item-drops.json` 及 `.json.gz`。
請使用唯讀來源副本；不得在正式根目錄執行。
原生資料、設定與 js-yaml 沒有複製進本 PR；清單只記錄輸入檔路徑及雜湊。
一般 Git checkout 的六檔取回流程不依賴這些外部輸入。

本輪 Windows Node.js v24.12.0 與清單指定的原生資料輸入，重產結果為：

| 項目 | 結果 |
| --- | ---: |
| JSON SHA256 | `e4431799680b570213cb2992efc15cdbffab5f9db70ba6f1874a3bcc3e2ab5bd` |
| gzip SHA256 | `af6f954dc21b6073872923061f48c7bde2318c0e0c0c768d45553c40c936258a` |
| 道具 | 1,192 |
| 一般掉落列 | 5,754 |
| MVP 獎勵列 | 138 |
| 略過 Zeny 列 | 9,066 |
| 未知道具 | 0 |

gzip 的平台位元組由 Node/zlib 決定；跨環境精確還原使用 Git 中封存的 gzip。
本輪證據為離線重建與正式檔唯讀 SHA 核對，Browser、Player、API 延遲與新部署驗收均未執行。
