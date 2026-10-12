# G8L-154 依賴版本待選清單

來源候選：origin/codex/canonical-deployment-tooling-v2 的 56ba8214de58dd246f2a3d32bb91408fd9ae148e。
掃描既有 worktree 的相同路徑，僅 CRLF/LF 不同另記 raw SHA，不當作程式版本差異。既有目標分支不同版本也列為待選。
16 個無版本歧義的缺檔已原樣取得，尚未提交；35 個待選檔案未替換。

| 檔案 | 相異程式版本數（本機） | 與候選不同版本的增／刪行 |
| --- | ---: | --- |
| ops/ro-stack/deploy-native-candidate.mjs | 10 | 0c706fc8: +63/-3；52c4875f: +38/-3；c2d4cbae: +123/-4；a7655db6: +15/-14；dc038413: +7/-1；ef51907e: +26/-2；25f88bf2: +35/-4；01a8b3b8: +30/-4；cd5afd46: +41/-5 |
| ops/ro-stack/krm-abort.mjs | 7 | 07efbaf5: +168/-29；908cf09c: +52/-17；d871760e: +17/-6；0b63e64b: +54/-30；2a51281b: +43/-17；18e35e31: +168/-31 |
| ops/ro-stack/krm-accelerator-evidence.mjs | 3 | 273c7125: +20/-47；3960425b: +55/-5 |
| ops/ro-stack/krm-authority-adapter.mjs | 12 | c7273f38: +334/-55；a8f442a7: +201/-27；e9cfb5e5: +190/-24；aaed2de2: +321/-44；d92c1604: +74/-24；3ff60204: +340/-55；77efecab: +440/-63；2786b56f: +341/-54；dd32ec32: +362/-58；b73dfdc7: +435/-66；bb329a37: +340/-54 |
| ops/ro-stack/krm-deploy-plan.mjs | 3 | 7c7c9eb0: +13/-0；225744bb: +104/-17 |
| ops/ro-stack/krm-g95-failed-closure.mjs | 4 | 2dd8a8d9: +74/-4；86e9fe9a: +2/-2；41266788: +103/-1 |
| ops/ro-stack/krm-g95-postapply-closure.mjs | 3 | 582ef74d: +123/-22；18fef8bc: +9/-9 |
| ops/ro-stack/krm-g95-stale-lock-recovery.mjs | 2 | 43716780: +19/-7 |
| ops/ro-stack/krm-launch-ownership.mjs | 4 | caa868b0: +20/-5；69e72d61: +20/-5；c4d33879: +30/-10 |
| ops/ro-stack/krm-live-state-collector.mjs | 2 | 540020c8: +4/-43 |
| ops/ro-stack/krm-post-reboot-reconciliation.mjs | 2 | 2ad06aab: +70/-11 |
| ops/ro-stack/krm-private-asset-gate.mjs | 9 | 5593622a: +285/-10；0829e1e5: +197/-21；b8b01c35: +81/-5；04757fbc: +198/-17；4d5e32e6: +252/-5；ab86850e: +178/-19；105b7aec: +281/-13；cbded335: +286/-11 |
| ops/ro-stack/krm-release-data.mjs | 5 | 0c8c520f: +56/-12；b46928f8: +49/-11；5a7c07f6: +59/-13；1800818b: +57/-13 |
| ops/ro-stack/krm-release-identity.mjs | 10 | c7431b92: +254/-8；8dd117a7: +120/-9；8279ed3f: +35/-3；12651b15: +110/-10；459a1a7e: +155/-11；52d636d1: +161/-33；88689b9a: +108/-11；d69879d8: +241/-8；2e6e2ca3: +266/-5 |
| ops/ro-stack/krm-release-precheck.mjs | 11 | 4e7085e2: +167/-35；428bd584: +72/-40；a03a35aa: +7/-6；cfefe90a: +64/-25；c936ac40: +148/-27；20cab169: +148/-52；726182bb: +38/-14；15748f36: +226/-29；33ac1817: +194/-34；53a7a43b: +212/-36 |
| ops/ro-stack/krm-rollover-admission.mjs | 15 | cc017d94: +665/-78；0fb321a9: +708/-67；6851d160: +386/-35；e7d210d8: +19/-11；ff45de40: +382/-26；0073876c: +555/-63；89287fd6: +381/-25；3617ebfd: +751/-71；25a2ff83: +690/-70；87241e43: +660/-77；38151f93: +570/-69；4e19b5f1: +787/-69；edd0b51c: +963/-64；3df0f2fb: +1039/-50 |
| ops/ro-stack/krm-rollover.mjs | 14 | 491d76af: +67/-30；16ecc09e: +75/-29；2495f138: +23/-16；83059133: +1/-1；9a8cdba6: +23/-14；54bab5ab: +41/-18；133a22a0: +43/-36；fe89fb82: +107/-36；c78e5146: +67/-30；76013cbf: +44/-18；17200f6d: +60/-28；4c5925cb: +121/-36；5ae9e1a8: +126/-51 |
| ops/ro-stack/krm-runtime-recovery.mjs | 3 | 7a82f0a2: +45/-0；4e8d6f03: +50/-90 |
| ops/ro-stack/krm-scoped-native-build.mjs | 2 | 146cf699: +18/-6 |
| ops/ro-stack/krm-session-runner.mjs | 4 | 865bccc9: +20/-74；01bd0dd6: +105/-10；b3978475: +109/-15 |
| ops/ro-stack/krm-successor-contract.mjs | 10 | d6aa8ee1: +567/-19；ca85e8ab: +100/-4；cb3b5204: +86/-2；cd925194: +167/-16；917ec006: +2/-0；d77e686b: +550/-5；2d6a8191: +797/-14；b7f01874: +629/-28；846b826e: +638/-25 |
| ops/ro-stack/krm-successor16-failed-closure.mjs | 2 | 9a08c691: +1/-0 |
| ops/ro-stack/krm-successor16-recovery.mjs | 2 | 24885ac1: +614/-1 |
| ops/ro-stack/krm-v2-authority.mjs | 9 | 1397e62c: +811/-150；3d9f36ae: +141/-7；434a1b44: +758/-20；1b27c84a: +824/-22；c925b981: +688/-29；48c89894: +667/-27；3019301f: +878/-27；06b684fe: +852/-25 |
| ops/ro-stack/krm-web-only-admission.mjs | 4 | c558e8ff: +168/-1；17f477e7: +197/-0；320fe95e: +180/-0 |
| ops/ro-stack/krm-web-only-executor.mjs | 8 | 9739efe9: +457/-50；f52ef994: +17/-17；bcf2de1f: +877/-115；73e84adc: +781/-84；29d518b1: +771/-82；1d1848ee: +528/-80；e62e3874: +466/-57 |
| ops/ro-stack/krm-web-recovery.mjs | 2 | b0af86d1: +14/-10 |
| ops/ro-stack/manifest-runtime-closure.mjs | 3 | 33c96c46: +30/-15；e4edd39e: +2/-1 |
| ops/ro-stack/native-amendment-chain.mjs | 5 | 1edcf396: +2/-0；f28066e2: +196/-4；ae55c4b3: +272/-7；694353d7: +157/-3 |
| ops/ro-stack/native-command-contract-amendment.mjs | 2 | 05924825: +2/-0 |
| ops/ro-stack/native-runtime-contract-artifact.mjs | 2 | 7451a929: +5/-1 |
| ops/ro-stack/private-asset-release-gate.mjs | 3 | 2bed95dc: +15/-2；fafc8223: +3/-3 |
| ops/ro-stack/web-complete-manifest.mjs | 11 | 2bb2b72e: +119/-19；2db62b2a: +116/-48；3a4e90b9: +116/-25；724f9e85: +135/-18；01694df0: +57/-10；2ac0a8df: +58/-11；ca6ceba6: +103/-25；f129198d: +100/-26；3edc1003: +86/-27；b609ab71: +142/-19 |
| ops/ro-stack/web-runtime-source-policy.mjs | 3 | ff19e500: +6/-1；72f37446: +14/-1 |
| scripts/materialize-web-runtime-assets.mjs | 9 | ae11f1ec: +18/-3；45ce78f4: +15/-4；7932eeae: +11/-2；4aa3088e: +17/-5；42335753: +17/-5；0a2fcdc9: +28/-5；32c90897: +102/-15；f9e0d272: +19/-19 |

完整來源路徑、raw SHA256 與 Git blob 見 G8L-154_DEPENDENCY_INVENTORY.json；與 target/G106 的逐行差異見 G8L-154_DEPENDENCY_VARIANTS.diff。

請決定：35 個待選依賴是否一律採用 56ba8214 的原始 Git blob。此選擇會在任務分支替換其中 8 個已存在的舊模組；原 worktree 與舊分支不改。

## 核對結果與乾跑限制

16 個新增模組 node --check 通過，逐檔 bytes 等於 56ba8214 的原始 Git blob。此為語法與來源驗證，尚未執行完整 import 或 seal 測試。

59 個遞迴模組中，3 個核心已獲選定、5 個在目標分支完全一致、16 個缺檔無程式版本歧義、35 個待選。完整執行依賴尚未補齊，不能宣稱 dry-run 已可執行。外部 JSON 已列出 19 個直接／路徑引用候選，尚未收錄；它們還指向 contract、release、manifest 與舊證據，不代表完整資料閉包。seal-reader-receipt 的 authorization 欄位是決策標記 PC10_CR1_HUMAN_516_SOURCE_RECONCILIATION_20261012，並非登入憑證。

## 歷史版本前置條件，白話說明

舊腳本記住當次工具版本、指紋、交易編號、權威紀錄及檔案 hash，用來確認拿到同一批已核准材料。少了材料會發生找不到檔案；材料版本、數量或 hash 不同會被 assert／驗證器拒絕。把程式抄齊不會自動滿足這些條件。硬編碼原文與行號已列於 inventory 的 hardcoded_paths，尚未改寫。

ACCEPTED_BASELINE_CLOSURE 控制舊證據驗證的終止邊界。它允許停在已驗收完成的基線，仍需該基線的 bundle、journal、lease、final receipt 與一致 hash；不等於免除舊批次工具／權威綁定，也不等於完全不讀 history。

2026-10-12 17:34:42 +08:00 只讀 Production：current_deploy_id 為 PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012，journal FINALIZED；pending 為 PC10_NATIVE_E783_WEB742_RECOVERY_20261012，journal APPLIED。兩者 bundle.predecessor.evidence_closure 及 producer-contract.rollover.evidence_closure 都是 ACCEPTED_BASELINE_V1。

56ba8214:ops/ro-stack/krm-executor-contract.mjs 第 759 行明定 ACCEPTED_BASELINE_CLOSURE='ACCEPTED_BASELINE_V1'，因此最新第 1 項閘門通過。這不代表 APPLIED 交易已完成驗收。

## 第三段後續施工邊界

第 2 項 v1 封存已獨立推送 874b13fd3068c21105fd2c7d9e673db43ec5d22c。
第 3 項尚未施工：bind-finite-limits-v2.mjs 仍直接讀 archive-plan-only-result.json；正式 seal 的 FiniteArchiveSeal.finish 保有 assertArchiveCaps。移除前置計畫時必須保留可供正式 seal 比對的容量上限，不能只刪命令。
第 4 至 6 項尚未施工：驗證重用、跨模組計時及前後等價測試需先選定依賴版本，避免把測試跑在其他 worktree 版本上。

待選 finding：RETURN_TO_USER，依使用者多版本先詢問要求。硬編碼路徑：NO_FIX，依先列清單規則保留。history 讀取：NO_FIX，依本輪明示延後。

## 使用者選定後的續作

使用者已確認 35 個依賴統一採用 56ba8214 原始 Git blob，上文待選狀態保留為盤點時點紀錄。8 個舊版僅替換任務分支 Git tree，實體主工作目錄與其並行修改不覆寫。程式碼離線組裝位於 C:\Users\Administrator\.codex\visualizations\2026\10\11\01a12b4d-544b-7b93-bfc8-b377e045cb89\g8l154-offline，沒有新建 worktree。

三份 import-time JSON 來源如下：

- `docs/project-control/ci824-krm-release-contract.json`：56ba8214；blob `3bf573502d15a898e879859d6c2459cb01bf3de1`；SHA256 `cbd05e7516db1ba091caef034d332401bc9409544bc299f78688f6dce2a76fbd`。
- `docs/project-control/production-capabilities.json`：56ba8214；blob `d8defe0d0e0298c97b16781de76f2ca63c0e0b2c`；SHA256 `b460aeeb409f80a988688299a2c65b6ca3fe99b3a0c176cf775b9a1ca9a65840`。
- `docs/project-control/world-tree-auction-v1-private-assets.json`：56ba8214；blob `2ff36f299b53dc33dc0dbc389277aff41463c526`；SHA256 `5d00cd236d378056c6598f082020eaa906d54532c7f3c37f5dd2575264e8cd93`。

Production closure 路徑證據：contract:759 定義 ACCEPTED_BASELINE_V1；bundle:286-293 建立 finite archive；bundle:343 仍呼叫 sealPredecessorObjects 並傳 archive；bundle:111 改走 archive.source，137 跳過非 archive 驗證；372-374 以 finish 檢查容量及 write 寫入。119 行 history.map 保留，不能宣稱未呼叫 sealPredecessorObjects 或不讀 history。
