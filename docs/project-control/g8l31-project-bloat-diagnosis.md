# G8L-31 專案膨脹診斷

日期：2026-10-01，唯讀盤點。刪除、搬移、壓縮、prune、dedupe均未執行。

## 判斷

**已確認部署證據有重複複製與巢狀歷史累積。這項儲存放大需要治理，不能把全部占用當成遊戲執行的必要容量。**

FACT：被查驗的封存工具會收集前版封存中的歷史副本，另加入其原始路徑，再複製進下一份封存。去重以path為key，同內容不同路徑仍保留。

ASSESSMENT：保留回復與稽核證據有用途，但目前四份封存重複攜帶同一大組歷史，形成可量化的容量負擔。優先處理歷史證據保存方式與退役規則，比只清小型cache更能對應膨脹來源。這是本輪依下列證據作出的工程判斷。

UNKNOWN：未驗證全專案的保留上限與退役契約，無法確認所有目錄是否符合既定容量預算；沒有逐次增長時間序列，不能宣稱已證明每次部署翻倍、無限增長或memory leak。

## 量測證據

四份bundle的predecessor都指向`CI824_KRM_SERVICE_SUCCESSOR_20260929_12`。

| 封存根，相對C:/Users/Administrator/.codex/artifacts | history項目數 |
| --- | ---: |
| ci824-g8l86/sealed-13 | 36677 |
| ci824-g8l86/sealed-14 | 36678 |
| ci824-g8l92/sealed-g92 | 36677 |
| ci824-g8l92/sealed-s16 | 36684 |

交集包含**36,676個相同original_path與宣告SHA256**的項目，每份交集檔案邏輯長度24,562,693,924 bytes，即**22.875791 GiB**。四份共91.503165GiB；相較一份多出三份，即73,688,081,772 bytes／**68.627374 GiB**。

這是manifest交集與檔案長度計算，完整36,676項的內容未逐檔重新hash。對其中3個原始路徑，在四份封存共12個現檔重新SHA256，全部與宣告值相同；每一路徑的4份檔案都有不同NTFS File ID且link count=1。已證實抽樣內容是分開配置的複本，沒有以hardlink共享同一檔案。

| 抽查原始路徑 | 每檔bytes | 四封存不同File ID數 | 新讀取SHA256 |
| --- | ---: | ---: | --- |
| `.local/ro-stack/krm-transactions/CI824_KRM_SERVICE_SUCCESSOR_20260929_11/bundle/bundle.json` | 12835192 | 4 | `2c149ede711409c1c619b6c3f4b44c327f7fbbad58b24640b4958e76f06991cb` |
| `.local/ro-stack/krm-transactions/CI824_KRM_SERVICE_SUCCESSOR_20260929_12/bundle/predecessor-evidence/.local/ro-stack/krm-transactions/CI824_KRM_SERVICE_SUCCESSOR_20260929_11/bundle/bundle.json` | 12835192 | 4 | `2c149ede711409c1c619b6c3f4b44c327f7fbbad58b24640b4958e76f06991cb` |
| `.local/ro-stack/krm-transactions/CI824_KRM_SERVICE_SUCCESSOR_20260929_12/bundle/preflight.json` | 12200936 | 4 | `b97165612f61fe694a2fe3b45a97a1cc1c0127bcf7b43a85fbecabe0da11da99` |

前兩列雖然路徑不同，內容hash相同，也直接證明單一封存內存在原始history與巢狀history的重複。3個抽樣路徑共2個不同內容hash；不把它們誤報為3種不同內容。

**68.627GiB為重複宣告內容的額外邏輯副本量，未列為已核准可回收physical容量。** 全量allocation、外部hardlinks、current/rollback引用與retirement都尚未閉合。

## 原因所在

以下為封存tooling指定的Git版本`45e8906194d5c197dc4886032c995a5ca927ea23`，從Git物件直接讀取；描述該封存工具版本，不推定所有後續版本均相同。

1. `ops/ro-stack/krm-rollover-admission.mjs:67`到80：`inspectAppliedRolloverHistory`先加入前版bundle內的predecessor history副本，再加入各項original_path。
2. 同檔148行：`new Map(history.map(r=>[r.path,r]))`僅依路徑去重；同hash不同路徑繼續保留。
3. `ops/ro-stack/krm-release-bundle.mjs:168`到174：`p.history.map(sealRef)`逐項複製至新bundle的`predecessor-evidence/`。
4. 同檔28到38行：`copyVerified`先`copyFileSync`產生新檔，再校驗、同步、完成命名。temporary到target的link只用於完成該份新副本，沒有在不同封存之間共享原檔。
5. 同檔253到256行：驗證要求history長度、原始路徑、hash一致並逐項驗證。因此直接刪掉已封存檔案會破壞此驗證契約。

本次檢查的兩段收集／複製流程沒有依大小或世代截斷history；全專案是否另有保留政策未完成查證，標示UNKNOWN。

## 其他占用與候選

| 範圍 | 大小 | 判讀 |
| --- | ---: | --- |
| Codex artifacts全部 | 171.440GiB logical | 前輪08:12盤點；含本輪四份封存，數字不能相加 |
| ci824-g8l86 / ci824-g8l92 | 80.259 /50.365GiB logical | 上列artifacts子目錄，含歷史與驗收證據 |
| Production | 69.064GiB logical | 前輪盤點，其中KRM transactions55.952GiB；全部保護 |
| Codex worktrees | 40.445GiB logical | 前輪盤點，活躍性與未提交內容未逐一核定 |
| canonical Web專案.local | 7.725GiB logical | 本輪盤點，包括編譯樹、runtime與測試證據 |
| 兩處編譯中介檔 | 2.993798GiB allocated | 752檔，可重建候選；build/release owner確認與退役尚未完成 |
| 使用者npm _cacache | 3.142728GiB allocated | 共用cache候選，須確認作業idle與套件可重新下載 |

這些是父子／重疊視角與不同時間點的數字，不能加總成單一專案總量。來源：[前輪容量歸因](g8l31-capacity-backup-admission-return.md)、[本輪清理候選與量測限制](g8l31-reclaimability-return.md)。

## 本輪決策建議

1. 將「歷史證據重複封存」交由既有release／KRM owner與Project Control核定保留集合、退役條件及後續封存方式，先保存current、rollback、failure與ADOPT驗證能力，再談回收。
2. 優先審核兩處編譯中介檔2.994GiB及共用npm cache3.143GiB的小範圍清理。兩者均為條件上限，實際磁碟free增益需執行後量測。
3. 維持Production、Native binaries、DB、private asset authority、Git／active worktrees、crash、Baton與G95 evidence保護。此報告沒有授權修改封存契約或清除檔案。

目前10% free底線已通過：08:49:36 Taipei為233.166GiB／24.4643%。PoE2移除由使用者確認；PoE1後續也觀察到目錄清空及登記消失，來源未另確認。Agent清除0檔。完整備份與observability准入仍待決，INSTALL_AUTHORIZED=NO。

## 可追溯證據

本機evidence根：`C:/Users/Administrator/.codex/worktrees/g8l31-adoption-readiness/terminal-arpg/.local/observability/`。

- `g8l31-evidence-amplification.json` SHA256 `e20e82eb644051ca29c2607501d9fa74bde218a14f232b9fa1098c7ccc2c25e1`。
- `g8l31-source-krm-release-bundle.mjs.txt`與`g8l31-source-krm-rollover-admission.mjs.txt`保留Git SHA與來源行號摘錄；hash列於[完整報告](g8l31-reclaimability-return.md)。
- 工具與回歸：原capacity 7/7、NTFS allocation 6/6 PASS；debug checker詳完整報告。此驗證不宣稱Production或清理PASS。
