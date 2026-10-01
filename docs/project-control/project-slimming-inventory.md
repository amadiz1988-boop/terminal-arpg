# Project Slimming Inventory V1

WORKLINE = PROJECT_SLIMMING_TOOL_V1 / G8L-99
OBSERVED_AT = 2026-10-01T01:34:10.636Z

## 來源盤點

| Repo | HEAD | 檔案紀錄 | 已量邏輯 bytes |
| --- | --- | ---: | ---: |
| WEB | 38152224e51ac99a2e5c0c62eacbd8d739337c25 | 7413 | 220711693 |
| NATIVE | 2c111748fcfcc5739ecf1962f1417aa2ccb0ebc1 | 5156 | 101885131 |
| ASSET | 389dc9f9c37d62f76eacfdbba83a8d3a9bff1fad | 96 | 16990537 |

範圍採 Git tracked 與 nonignored untracked。此表是觀测快照；掃描後本線新增報告／登記與 checkpoint 不納入本次數字。ignored build、dist、node_modules、cache、.local、Production 與 G31 封存未遍歷。被排除的 nonignored Web .tmp 項目共 6 筆。秘密內容不讀取；7 筆只有 metadata，2 筆 tracked 檔在工作區缺失，因此 INVENTORY_COMPLETE=NO。未做全磁碟容量盤點。

| 分類 | 檔案數 | 已量 bytes | size 未知 |
| --- | ---: | ---: | ---: |
| tracked | 8506 | 217147996 | 2 |
| web | 7413 | 220711693 | 2 |
| native | 5156 | 101885131 | 0 |
| assets | 5895 | 186324859 | 2 |
| tests | 292 | 2315532 | 0 |
| tools | 453 | 6478215 | 0 |

ASSET 是跨三個來源的資產分類，與 WEB/NATIVE 表交疊，不能相加計算总容量。私有資產 repo 檔案數在第一張表單獨列出。

## 機器證據

本機目錄 `.local/project-slimming/baseline-final/` 包含 inventory.json、reachability.json、dependencies.json、candidates.json、slimming-manifest.json 與 evidence.json；巨大報告不提交 Git。

- SHA256 已讀 bytes：339517116。
- Graph 正向 lexical edges：55412。Semantic reachability 與全部 18 個 domain 的完整性保持 UNKNOWN。
- 直接 dependency：40；lockfile transitive rows：742；多次出現的 lock package 名稱：80。
- 現場三個 repo 的起訖 HEAD/status digest 均相同；不宣稱原子快照。
- 工具會記錄每檔最後 Git commit；在 1500 commits 邊界外查不到時保持 null。
- 逐檔 SHA 是工作區實際 bytes，Git blob 是 index 身分；Windows CRLF 使兩者不能互換。

Evidence output hashes：

```json
{
  "inventory.json": "2828681a378893b1916294dffab6bcd42f532d889d1b0ecd4fcc1449f5bc0a45",
  "reachability.json": "14e54b364994bddffa736837cea508bad35f77b29a3c1d539b69c133c3ebc70f",
  "dependencies.json": "85dfbf0099a847e69f5576ace4e57f1cca65dc7bc923fa311d019842009bd8b1",
  "candidates.json": "f26a66fb587acc6725a57866a4c5ece956f6612ad3cf598647437935d3f49b37",
  "slimming-manifest.json": "e316fe33ddd302f33184a7abfd3fa7c7c9753a0f04542685cf8429488d3b9913"
}
```

SOURCE_ONLY=YES；LIVE_ACCEPTANCE=NOT_RUN；PRODUCTION_TOUCHED=NO。


## 2026-10-01 語意續作

沿用 12665 records，未重做 inventory；本次僅按准入路徑複製 6521 份文字輸入，bytes 124643300。完整資料集保留原有不完整與敏感排除狀態，三份自身文件 SHA 變更另記。新增 positive dynamic graph 28020 edges、44480 unresolved observations，完整閉合仍 UNKNOWN。

容量沿用原 inventory：tracked 217147996、scanned 339587361 logical bytes；兩筆 size UNKNOWN。Protected 333880210 與 unknown-unprotected 5707151 為互斥分組。Exact/protected duplicate logical bytes 均14614665，屬交叉統計；estimated reclaimable=0、physical reclaim=null。新分類與原 baseline 分開保存，詳見語意報告及 bounded summary。
