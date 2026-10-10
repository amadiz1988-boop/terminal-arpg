# STRUCT_W2 Git 與 worktree 衛生清冊（G8L-149）

日期：2026-10-10。主 checkout：`fix/post-exit-web-auto-v1`。逐筆明細見 `STRUCT_W2_inventory.json`；public/ro 未入 manifest 素材見 `STRUCT_W2_public-ro-unmanifested.json`。

## 主 checkout

| 指標 | 前 | 後 |
|---|---|---|
| `git status` 條目 | 1,396 | 403（含本窗 4 個 READY 檔與 STRUCT_W3 盤點期間新增 7 筆；提交後 399） |
| `git status -uall` 檔案 | 5,148 | 609 |
| `git ls-files` 已追蹤 | 3,324 | 3,324 |

`.gitignore` 新增 public/ro 素材目錄、`/.tmp-*/` 與 `__pycache__/`。public/ro 4,536 個未追蹤素材中 3,294 個在私有套件 `ghost-island-web-runtime-assets-v1.1.0` manifest 內且 SHA-256 全符；1,242 個不在 manifest，標 `UNKNOWN`，保持未追蹤，交 RO 素材 owner 補 manifest。素材檔未刪除、未移動。已追蹤檔不受 ignore 影響，其中 95 個落在新規則目錄內仍正常追蹤。

剩餘條目分類（比對 584 個 local／remote ref 的 tree）：

| 分類 | 筆數 | 意義 |
|---|---|---|
| UNRELATED | 132 | 內容與某分支 tip 完全相同，屬該分支的本地殘留 |
| WIP | 21 | 3 天內修改、STRUCT_W3／PC9 治理檔，含盤點期間 STRUCT_W3 新增 7 筆 |
| UNKNOWN | 246 | 只存在本機或與所有 ref 不同，最後寫入多在 09-13～10-04 |
| READY | 4 | 本窗產出 |

UNKNOWN 依路徑推定 owner：RO 素材／原廠 UI、A Dashboard、寵物、Web Observatory、E Quest、Ops 工具、D PA 等，明細 owner_basis = INFERRED_FROM_PATH。修改檔 82 筆全為實際內容差異，非行尾變動。

## Worktree

139 → 126。移除 13 個（乾淨、已合併入 origin/main 或主 checkout HEAD、無 ignored 內容、非最近 50 個 thread 的 cwd、無程序使用），分支與 HEAD commit 保留。保留：主 checkout、e8e7（thread G111 彩虹橋）、m1-v15-web-candidate（含 .local／私有素材）、17 個 dirty、其餘未合併者。處置統計：ACTIVE 20、UNKNOWN 106、MERGED_CLEAN 13（已移除）。

## 未達成與交接

主 checkout 仍有 399 筆未提交，未降到 100 以下；每筆已有分類、推定 owner 與原因。降到 100 以下需要各 owner 處理：UNRELATED 132 筆由對應分支 owner 確認後可在主 checkout 移除殘留；UNKNOWN 246 筆需 owner 提交、搬到其分支或放棄。這些屬刪除或跨 owner 內容，本窗未動。



## 接續（2026-10-10，沿用 9e60f562）

| 步驟 | 結果 |
|---|---|
| UNRELATED 逐檔重新比對 | 204 檔，blob 不一致 0；移除 193（25 修改檔還原 HEAD、168 未追蹤刪除），72 小時內修改保留 11 |
| UNKNOWN 保存 | 分支 `codex/struct-w2-preserve-unknown-20261010` commit `6e15f1cb`（parent 9e60f562，暫時 index＋commit-tree，--no-filters 原始 bytes）；193 檔讀回 sha256 全符 |
| UNKNOWN 移除 | 183 筆、193 檔（11 修改檔還原 HEAD、182 未追蹤刪除）；保留 63 筆：7 天內修改 44、可能屬活動視窗 19（G8L-108 6、G111 8、STRUCT_W1／G8L-108 發布工具 3、PC9／STRUCT_W3 2） |
| 素材卡 | G8L-151（1,242 個未登記 public/ro 素材，註明被 .gitignore 隱藏） |

主 checkout 未提交：399 → 105（提交本次清冊後）。仍高於 100；剩餘每筆都有 owner 與原因，明細見 inventory `continuation_20261010.remaining`。保存檔還原方式：`git show codex/struct-w2-preserve-unknown-20261010:<path> > <path>`；逐檔 sha256 見 `STRUCT_W2_preserve-unknown-manifest.json`。

