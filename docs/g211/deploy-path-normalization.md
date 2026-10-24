# deploy-211 路徑身分與守門矩陣

G8L-211；2026-10-24 r2 裁定：結尾點／空白接受，先正規化，再讓守門與動作用同一值。範圍只有 deploy-211／rollback-211 及其 dependency adapter，不改 deploy-55 或遊戲連線。

## 單一處理管線

```text
使用者路徑
  → paths.ps1 / Normalize-DeployPath
      GetFullPath → 本機 DOS namespace 檢查
      → 既存祖先鏈 reparse 拒絕 → GetFinalPathNameByHandleW
      → 同一 namespace 檢查 → 接回尚未存在的尾端
  → Test-DeployPathWithin（OrdinalIgnoreCase、目錄分隔符邊界）
  → entries { rel（由 target 回推）, target, src }
  → 封版／scope／副檔名／禁止目錄／hash → plan.files
  → backup／swap／delete／restore 使用 plan.files 的同一 target
```

- 沿用 PR343 已抽出的 `Normalize-DeployPath`，不另造 parser、不為改名破壞既有接線。`Assert-DeployLocalPath` 是同一 namespace 政策的共用斷言，不是另一套正規化。
- `Get-DeployRelativePath` 與 `Test-DeployPathWithin` 的輸入必須已正規化；前者用 `Root.TrimEnd('\')+'\'` 的同一 prefix 做邊界判斷與切片，不在根內（含根本身）回 `$null`，後者直接消費其結果。磁碟根 `E:\` 不會多吃一個字元，只有明示 `AllowSame` 才接受 equality。
- deploy 的 4 個動態相對路徑回推點（候選、put target、delete target、backend import）一律呼叫共用函式；rollback 沒有此類切片。`scripts/check-deploy-relative-paths.ps1` 以 PowerShell AST 禁止 deploy-211*／rollback-211* 的 `Substring(<x>.Length+1)`，接到 `tests/ops/deploy-211-relative-ast.test.ts` → 既有 Vitest 入口；靜態政策檢查與行為矩陣分開。
- 同名前綴兄弟目錄不是子目錄。`target-candidate` 不得因為以 `target` 開頭就被誤拒絕。
- UNC、`\\?\`、`\\?\UNC\`、`\\.\` 輸入維持 PR343 的拒絕政策（PATH_NOT_LOCAL）。只有 Win32 API 回傳的已知 DOS extended 前綴會被轉回普通 DOS 路徑；這不是允許使用者任意剝前綴。
- `.NET Framework` 的 `GetFullPath` 負責本機 Windows 點／空白／dotdot 規則；不自寫逐段 TrimEnd。既存 8.3／SUBST 身分由 Win32 final path 收斂；reparse 一律拒絕，不跟隨。
- 固定輸出檔名由已正規化的 run root 組成；使用者控制的 root／檔案來源／目標，以及 backup／swap 暫存路徑均走同一正規化器。rollback 的 backup 先正規化再 hash／還原。
- 不聲稱單次正規化可消除其他程序在檢查後替換路徑的 TOCTOU；部署目錄仍須由受控操作者獨占。

## 輸入形式 × 守門

自動入口：`npm test` → Vitest `tests/**/*.test.ts` → `tests/ops/deploy-211-path-matrix.test.ts`。既有 `deploy-211-path-guards.test.ts` 的接受／拒絕斷言原封不動保留。

記號：A＝合法對照接受且 plan target＝標準長路徑；R＝該欄違規情境由對應原因拒絕；N＝namespace 在進入該語意守門前拒絕。每欄測的是該守門專用的違規輸入，不是把同一筆合法輸入全部拒絕。

| 輸入形式 | 合法動作 | 候選在 PROD | item 範圍／target 越界 | 禁止元件 | 副檔名 | 備份已存在 | rollback 越界 | fixture 根外 | fixture 正式重疊 | fixture pair 重疊 | dependency pair 重疊 | backend import 邊界 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 完整長路徑／標準相對 item | A | R | R | R | R | R | R | R | R | R | R | R |
| 相對 root | A | R | R | R | R | R | R | R | R | R | R | R |
| `/` | A | R | R | R | R | R | R | R | R | R | R | R |
| `\` | A | R | R | R | R | R | R | R | R | R | R | R |
| `./` | A | R | R | R | R | R | R | R | R | R | R | R |
| 內含 `..` | A | R | R | R | R | R | R | R | R | R | R | R |
| 重複 `//` | A | R | R | R | R | R | R | R | R | R | R | R |
| 結尾 `.` | A | R | R | R | R | R | R | R | R | R | R | R |
| 結尾空白 | A | R | R | R | R | R | R | R | R | R | R | R |
| 大小寫變形 | A | R | R | R | R | R | R | R | R | R | R | R |
| 真實 8.3（斷言含 `~`） | A | R | R | R | R | R | R | R | R | R | R | R |
| UNC localhost administrative share | N | N | N | N | N | N | N | N | N | N | N | N |
| `\\?\` | N | N | N | N | N | N | N | N | N | N | N | N |
| `\\?\UNC\` | N | N | N | N | N | N | N | N | N | N | N | N |
| `\\.\` | N | N | N | N | N | N | N | N | N | N | N | N |

補充獨立列：
- 同名前綴：candidate `target-candidate` 接受；fixture 根 `fx` 的兄弟 `fx2` 拒絕；rollback `target2` 拒絕。
- `../outside.txt` 與 `public/../../outside.txt` 都拒絕且不產生 delete。後者保留合法 scope 字面前綴，單獨驗證 target containment，不能只測 scope 分類。
- `a.txt`、`a.txt.`、`a.txt ` 的 delete rel／target 完全相同。
- candidate＝PROD 由候選自身守門拒絕，不依賴後面的 UNCHANGED。
- junction／symlink root：共用正規化器拒絕 LINK_REFUSED；fixture 內部 junction 亦由遞迴掃描拒絕。link 只指向同一 scratch 內的空白測試目錄，finally 先 unlink 再移除 scratch。
- 不存在的磁碟：PATH_VOLUME_UNAVAILABLE；檔名本身就是 `node_modules`：FORBIDDEN_PATH。
- 舊 suite 保留短名 forbidden directory、Unicode、SUBST、真部署／回退檔案交易測試。

審查第 2 輪補充矩陣（所有新測試明示 30000ms 資源上限，不改舊 suite）：

| 輸入／狀態 | 守門 | 預期與動作值 |
|---|---|---|
| ProductionRoot=測試 scratch 所在磁碟根，`Xpublic\<唯一名稱>\f` | item scope | OUT_OF_ITEM_SCOPE，不能產生根外 scope 的動作 |
| 同上，`public\<唯一名稱>\f` | item scope | 接受 scope，rel 保留完整 public 元件、target=磁碟根＋rel；fixture 沒建此檔，另有 DELETE_TARGET_ABSENT，不冒充可執行 |
| 同上，候選 `public\ro\path.txt` | put scope／相對路徑 | 接受 add，target=磁碟根＋`public\ro\path.txt`；只讀 planner，不往磁碟根寫入 |
| 同磁碟根／同一般根本身 | 共用相對路徑 | `$null`；containment 預設 false，AllowSame 才 true |
| 一般根大小寫／同名前綴兄弟 | 共用相對路徑 | 大小寫接受、兄弟回 `$null` |
| `public\..\secret.txt` | item scope | OUT_OF_ITEM_SCOPE，無 delete，保留檔案 |
| 中段 `deploy-backups.`／`deploy-backups `／`deploy-backups. .` | forbidden | 正規化為 deploy-backups 後 FORBIDDEN_PATH |
| 中段 `node_modules.`／`node_modules `／`ops\ro-stack\node_modules.` | forbidden | 正規化為 node_modules 後 FORBIDDEN_PATH |
| rollback backup 祖先是 junction | reparse | LINK_REFUSED，hash／restore 前拒絕，兩端 bytes 不變 |

磁碟根 planner 案例的候選、ops 掃描與 backup-root 留在 disposable scratch，只有 ProductionRoot 指向 `path.parse(f.root).root` 做唯讀身分回推；不以它冒充完整 CLI fixture admission／部署。候選因位於同卷根之下，必須額外回 CANDIDATE_MUST_NOT_LIVE_UNDER_PROD，與原有 item-scope／target 斷言一起精確檢查。真正 CLI 交易由原有 suite 覆蓋。

## 唯讀報告 OutFile（PR350）

`verify.ps1` 與 `record-version.ps1` 在任何主機探測前載入 `paths.ps1`，正規化 ProductionRoot 與非空 OutFile，使用 `Test-DeployPathWithin -AllowSame` 拒絕 PROD 本身及其子路徑（OUTFILE_UNDER_PROD_REFUSED）。共用 Normalize 拒絕既存祖先／檔案的 junction、symlink（LINK_REFUSED）；普通 PROD2 兄弟目錄允許，指入 PROD 的 PROD2 link 拒絕。建目錄與 WriteAllText 僅使用同一正規化 OutFile，沒有守門後重算使用者字串。

新增 `tests/ops/deploy-211-outfile-guard.test.ts`（完整 CLI，僅主機 inventory／HTTP／DB discovery 離線）、`deploy-211-review-minors.test.ts`（真 planner）及 `deploy-211-relative-ast-forms.test.ts`（checker CLI）由既有 Vitest include 收集。OutFile 覆蓋形式表、PROD/PROD2、祖先／檔案 reparse、8.3、namespace、缺少的尾端；MINOR 案例釘住 `.local` 點／空白正規化，以及以 `path.parse(f.root).root` 作磁碟根的唯讀 planner。中控本輪精準核准修改舊 path-matrix 的單一 disk-root 案例：固定磁碟改 scratch 磁碟根、使用唯一 rel 防碰撞、增加同卷候選 containment blocker；所有原有斷言保留，其他舊案例不動。

AST 政策邊界（PR347 複審 MINOR-3）：checker 遞迴解析指定 Root 下全部 `.ps1`（預設仍是 deploy-211 目錄），辨識大小寫／括號變體的 `Substring(x.Length+1)`、`Substring(1+x.Length)`、兩參數 Substring，以及 `Remove(0,x.Length+1)`／對調加法。採用 PowerShell Parser 的 BinaryExpressionAst Left／Right／Operator，不執行 fixture。offset 暫存變數、一般 `-replace`、動態 member／反射與指定 Root 外的檔案仍不涵蓋：需要資料流、regex 或動態呼叫語意分析，不能把所有 replace（例如 slash 轉換）一律當成路徑切片。此 gate 是有限靜態政策，不宣稱完備安全證明；行為測試另驗 disk-root put/delete，OutFile 走共用正規化管線。

## 拿掉守門變異

`node --max-old-space-size=1024 scripts/mutate-deploy-211-path-matrix.mjs`

PS 在每個測試自己的 disposable 工具副本變異；Node 用 registerHooks 記憶體變異。不得寫 checkout 產品檔。每項必須確認已載入、AssertionError、exit 1，語法／載入／timeout 不算殺死。

涵蓋：namespace、無磁碟、reparse、候選子目錄、候選 equality、item scope、target containment 單獨拿掉、target 改回原字串重算、禁止元件、副檔名、既存備份、rollback target、backend 首層與遞迴 import 邊界、fixture 內部掃描／根外／正式重疊／pair、dependency pair。原 19 項加上相對路徑改回 Root.Length+1、prefix 少分隔符、拿掉相對路徑邊界、rollback backup 改回 raw，共 23 個變異。backend 遞迴 import 已移除與共用 helper 重複的外層 containment；該項變異改為繞過共用 helper、直接 raw 切片，驗證單一守門的實際消費路徑；deploy 的複合 scope 條件另有獨立 target-containment 變異。dependency adapter 的 overlap 變異是整個拒絕動作移除，不宣稱其 equality／雙向 containment 子條件皆被單獨變異；既有 tree 完整性等非本輪路徑守門不在這 23 項涵蓋聲明內。

## 原廠／業界對照

沿用 rAthena [install.sh:9-44](https://github.com/rathena/rathena/blob/d4b8e7b8f16061cc2496d377ac8f777ce72a4f39/install.sh#L9-L44) 的集中目的地／發布成品，以及 roBrowserLegacy [release.yml:24-61](https://github.com/MrAntares/roBrowserLegacy/blob/d0449c2a36eff0210555fa5d086f625c5fd1e006/.github/workflows/release.yml#L24-L61) 的 build 後發布分工，不另造部署框架。

四來源同類入口調查：RO 官方 [WarpPortal 安裝／修補指引](https://support.warpportal.com/kb/a113/failed-to-write-failed-to-get.aspx) 只有權限／空間說明，未取得 alias 守門原始碼（內部演算法 UNKNOWN）；PE [install.sh:9-44](https://github.com/YlenXWalker/Population-Engine/blob/2cfb45d532d8549cf3bd483235397ca86b9263d9/install.sh#L9-L44) 沿用 rAthena POSIX 安裝，未提供同類 Windows 守門。上述四來源沒有可直接移植的 Windows 路徑身分解法。

本專案特性是 Windows PS5.1／Win32 與 Node 混用、稀疏候選與備份回退，因此不能把 POSIX 字串當 Windows 實體身分。必要的專案接線是共享同一正規化結果；不是宣稱自創 parser 是唯一演算法。

- [.NET Path.GetFullPath](https://learn.microsoft.com/en-us/dotnet/api/system.io.path.getfullpath?view=netframework-4.8)：可處理不存在尾端；相對路徑依 cwd／drive；短名展開依版本與檔案系統。不單靠字面絕對化驗身分。
- [Windows path formats／normalization](https://learn.microsoft.com/en-us/dotnet/standard/io/file-path-formats)：DOS、UNC、device 不同；extended namespace 可跳過一般 normalization。
- [GetFinalPathNameByHandleW](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfinalpathnamebyhandlew)：以既存物件 handle 求 final DOS 身分，處理 buffer／失敗；不存在尾端須由已確認祖先接回。
- [PowerShell Resolve-Path 5.1](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/resolve-path?view=powershell-5.1)：只解析存在位置、多 provider、預設 wildcard；LiteralPath 只禁 wildcard，不能獨力處理新增目標或證明無 reparse。

N=1000：只有離線部署工具成本，0 新 SQL、0 新封包、0 新前端 fetch／SSE／timer；不宣稱做過玩家負載／正式部署驗收。
