# Project Slimming Candidates V1

WORKLINE = PROJECT_SLIMMING_TOOL_V1 / G8L-99

## 首輪判定

| 類別 | 數量 |
| --- | ---: |
| MUST_KEEP | 12201 |
| UNKNOWN | 464 |
| SAFE_TO_REMOVE | 0 |
| SAFE_TO_QUARANTINE | 0 |
| SAFE_TO_DEDUP | 0 |
| Class E PROVEN_DEAD | 0 |

Exact duplicate groups=276；相對每組保留一份的邏輯重複 bytes=14614665。這是同內容量，尚未檢查 NTFS allocation、外部 links、runtime path 或退役，實體可回收 bytes=null。所有路徑身分保留。

基準報告 `baseline-final/slimming-manifest.json` 為唯一逐項清單，包含 SHA、size、reason、protection、refs、confidence、action、rollback 條件。已保護資料優先 KEEP；其餘 NEEDS_REVIEW。沒有 remove/quarantine/dedup 執行計畫。

## 誤判控制與後續證據

1. lexical reference count=0 只表示所掃文字中未命中，import/runtime reference count 仍為 null。
2. RO item/skill/map/NPC、fs、route、DB、private manifest 的動態閉合尚缺，全部 dynamic risk=YES。
3. 同 bytes、多版本 dependency、舊 test/doc 或 obsolete 名稱不授予退休。近似重複程式碼由 jscpd 負責，本機未安裝且本輪未執行。
4. inherited G96 verifier、KRM receipts、G97 tests、Native、migration、license、private paths、canonical docs 均有保護優先序。
5. 無 isolated removal、affected full build/tests、Browser、restore proof 或 PC approval，所有安全移除／隔離／dedup 數皆為 0。
6. 首輪原型停在 semantic/dynamic 證據界線。後續先補成熟 analyzer 的鎖版輸出，再補 owner 核定 dynamic contracts；任何刪除另行核准。

SCANNER=IMPLEMENTED_PROTOTYPE；PLANNER=CONSERVATIVE_KEEP_OR_REVIEW；EXECUTOR_ENABLED=NO。
