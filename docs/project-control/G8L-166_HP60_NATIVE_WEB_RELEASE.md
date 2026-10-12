# G8L-166 HP60 main exact pin 與真實 digest admission

## 2026-10-13 正式續作結果：bind 前置 BLOCK

本輪採 main 01d95e56a787c3df6ecc4c1222427c5d8b28a8f9，model=gpt-6.1-sol effort=xhigh。任務分支先 merge 指定 main 並普通 push；START 已置頂 CONTROL_LOG 並全文貼 G8L-166。實際 hp60-authority-pin PASS；停在原 HP60 producer input 檢查，沒有執行 bind、publication 或正式部署。依本輪使用者停止條件，沒有修改工具或重試。

### 第一個阻擋與證據

PR #24 的 bind 要求原合法四份 hash-bound inputs：contractFile／contractSha256、releaseFile／releaseSha256、manifestPath／manifestSha256、buildReceipt／buildSha256、owner。該 release 必須是 PC10_G8L162_HP60_NATIVE_FORWARD_20261012、Native208b9d6a、APPLIED前代PC10_NATIVE_E783_WEB742_RECOVERY_20261012 rev12／fence40，並有原lease及完整rollback／inventory綁定。

本輪只核查本任務 .local、control-log 的 g8l162-krm-binding／g8l162-live-20261012，以及原 hunt-cycle-e783-web427-release-20261012 目錄，JSON搜尋限定深度3／單檔2MiB。這些既有接續證據中未找到本次合法 HP60 producer inputs；未做全機搜尋。

| 找到的原件 | 核對結果 |
| --- | --- |
| .local/hp60-input.json | schema=krm-scoped-native-build-input-v1，僅contract／roots／evidence的build import輸入，缺四份seal inputs欄位。SHA256=4C5CA7F552D50B71F40E9B50686C4E742C4930E9C2C89A1F58325AB491C59B0A。 |
| .local/hp60-cli-receipt.json | 原Native208的import receipt，SHA256=FB67589C7F847EAE8E427877C3C11261130C01B80C8584441BD390C6982A94CD；不是四份producer input。本輪未重跑import／build。 |
| 原release目錄 bound-inputs.json | 外層包含inputs；內層四份binding對應PC10_NATIVE_E783_WEB427_RECOVERY_20261012、Native=e783ec59、前代PC10_WEBB634_PRIVATE9DB_NATIVEB5FB_20261012 FINALIZED、legacy tooling ref。SHA256=91651355B865A5F5DB37BD89ECC98CEB30CA331884D3FA3522D5C2504C9B3DFA。 |

不能把build import JSON當作seal inputs，也不能把e783舊producer當作HP60 successor。此次BLOCK為實際輸入前提不成立，沒有聲稱某個未執行的KRM命令返回錯誤碼。

### 各步結果

| 步驟 | 結果 | 耗時／說明 |
| --- | --- | --- |
| 任務分支 fetch／merge／push、START | PASS | main exact一致；Git與紀錄耗時未單獨量測。 |
| hp60-authority-pin | PASS | 2510.4634ms，caller Stopwatch；輸出真實main pin。 |
| 原HP60四份input檢查 | BLOCK | 找到的檔案型別／交易／Native／前代不符；本次正確input未找到。 |
| hp60-authority-bind | BLOCK，NOT_RUN | 缺合法OriginalInputsFile；未用不符的檔案嘗試。 |
| 封存容量檢查 | BLOCK，NOT_RUN | 本批精確producer／file plan未成立。 |
| v2-materialize | BLOCK，NOT_RUN | 未產生candidate／bundle。 |
| hp60-authority-prepare | BLOCK，NOT_RUN | 未產生真實cutover digest。 |
| hp60-authority-publish | BLOCK，NOT_RUN | authority ref沒有發布。 |
| v2-precheck | BLOCK，NOT_RUN | 未執行正式gate。 |
| v2-admit | BLOCK，NOT_RUN | 未取得新admission。 |
| v2-seal | BLOCK，NOT_RUN | 未建立正式seal。 |
| Native apply／fence40→41 | BLOCK，NOT_RUN | 沒有上線208、沒有切換fence、沒有取得或接管lease。 |
| Native health | BLOCK，NOT_RUN | 本輪未接觸正式runtime。 |
| HP60／CR1／CR2／desktop／mobile | BLOCK，NOT_RUN | 沒有新版本，沒有角色或Browser操作，截圖NONE。 |
| acceptance | BLOCK，NOT_RUN | 沒有玩家PASS evidence。 |
| finalize | BLOCK，NOT_RUN | 沒有新final-receipt；PROMOTED／FINALIZED、lease RELEASED、pending=null、drift CLOSED未達成。 |
| Web6b189292、private package／G8L-158排除 | BLOCK，NOT_RUN | Native完成是前置；尚未產生Web deploy id或新回滾基準。 |
| Web a～g與Server Control Center Health | BLOCK，NOT_RUN | 轉蛋／重整還原／藥水／視窗邊界／manifest／HUNT／Health全部未驗；沒有Stop／Start。 |

### Pin、部署識別與效能

實際pin：refs/heads/main @ 01d95e56a787c3df6ecc4c1222427c5d8b28a8f9；fingerprint=4D4D3847A6A400437791A52BFD32D08AB0AABD315279E5E23965208EFCF934E2；pin檔SHA256=FC19A63525E42F3B608EB26A4DDD3EE28F08455BC23DC6153D7095050953160B。Git讀回authority parent=ac6c9d0ceadcb36f0f8a71e2094d3c200e7549fc，未改寫。

Native目標deploy id=PC10_G8L162_HP60_NATIVE_FORWARD_20261012，target SHA=208b9d6a707b12015e4f155e7a628b782a25b94b；Web target SHA=6b18929200250339f9e32c60787006377b5fc0cb。二者均未部署。原lease id=90a7785d-c967-40e0-963e-249b3ec2a6b9是本輪指定輸入，沒有讀寫正式lease，當前ACTIVE／RELEASED與drift實況UNKNOWN。前輪APPLIED資訊是歷史證據，不能當作本輪live readback。

KRM_TIMING_SUMMARY=1已設定，pin stderr未產生timing summary。唯一實際KRM呼叫為pin，caller量測2.5104634秒；最慢已量步驟即pin，沒有另外四個已量步驟。START 03:05:21至結果紀錄03:11:00為339秒，包含Git／log／輸入查找，屬工作紀錄區間。Native／Web部署皆NOT_STARTED，部署總時間／完整步驟timing NOT_MEASURED，不能拿提前停止與舊39分鐘比較。

首頁載入、API p50／p95、操作反應、long task>50ms／掉幀全部NOT_MEASURED；Browser／SSO未進入，沒有觀測到人工登入需求，截圖NONE。玩家本輪未收到新部署；目前可見畫面未驗，不能宣告HP60或Web功能PASS。

### 中控所需處置與停止線

中控需指定既有合法HP60 seal-input檔的實際位置，或安排原successor producer依真實前代、Native208 receipt及現行Web／private inventory生成四份完整binding。補齊後另派一次正式續作，先重驗當次reviewed main／authority／lease／前代／rollback／容量；不能重用e783 contract、測試fixture、假digest或手改正式紀錄。本輪沒有需要使用者決定的新玩法／UI／數值事項。

本輪只更新本報告與CONTROL_LOG，原工具、config.toml、主資料夾、正式機未改。原pin／input對照及計時證據保留本任務.local/g8l166-main01-release；指定交付檔為%TEMP% gb-f9-r.txt。本任務工作分支1條，另沿用control-log；全案活躍分支數UNKNOWN。

Review finding：缺合法HP60 producer inputs → RETURN_TO_USER（回中控補工程輸入），依使用者明文停止，不在途改工具重試；擴大搜尋／自行構造fixture → NO_FIX，無正式source及binding證據。

LAST_GOOD = main01 exact pin PASS。
CURRENT = STOPPED_BEFORE_HP60_AUTHORITY_BIND。
FIRST_BROKEN_TRANSITION = OriginalInputsFile所指原HP60 producer seal binding未取得。
ROOT_CAUSE = PR24序列依賴預先存在的四份真實HP60 inputs；現場接續資料只有build import及e783舊producer。
MINIMAL_FIX = 本輪停止；由中控補合法inputs後另派續作。
TESTS = 未改程式，不重跑前輪source測試；本輪KRM pin PASS。
LIVE_ACCEPTANCE = NOT_RUN。
PRODUCTION_TOUCHED = NO。
READY / DONE = BLOCKED_DEPLOYMENT，DONE僅代表本輪停止回報完成。

## PR #24 合併前來源紀錄（歷史）

以下契約、指令、測試及 debug digest 為 PR #24 合併前紀錄，保留來源證據；本輪實際執行與停止位置以上方正式續作結果為準。

本輪修復既有 KRM 發布入口，停在 PR，沒有操作正式機或發布 authority。採本 PR 合併後的 reviewed main SHA；1f589211 是前輪來源基準，不能以本 PR head 冒充 main。
前輪 [d7c1d702 部署阻擋報告](https://github.com/amadiz1988-boop/terminal-arpg/blob/d7c1d70214ed9b3a2305ab8f01fafa90b99b39f3/docs/project-control/G8L-166_HP60_NATIVE_WEB_RELEASE.md) 保留實際 collector PASS／authority BLOCK 證據。

- 原始需求：既有 KRM 支援 main exact pin 與固定 HP60 successor 的真實 digest admission；model=gpt-6.1-sol effort=xhigh。
- 驗收條件：完整保留 hash／owner／lease／fence／rollback／exact-digest，npm／KRM／structure-budget PASS，PR 包含合併後指令。
- 問題等級：證明保證；最小解為固定 named admission、原 binding 重驗及原 KRM bundle reader。
- 明確不做：正式 publication／admit／deploy、玩法／UI、重啟／回滾、其他交易的 main 採用。
- 規模：7份程式／測試／registry／報告，另用既有 control-log；沒有新分支或 worktree。

## 契約與安全理由

| 接點 | 最終行為 |
| --- | --- |
| main exact pin | CLI 要求明確 tooling-sha，等於 clean HEAD 與 GitHub refs/heads/main；fingerprint 即時由 fixedExecutorIdentity 計算。 |
| named tooling_pin | 只寫 release_admissions.PC10_G8L162_HP60_NATIVE_FORWARD_20261012.tooling_pin；schema／main ref／exact SHA／fingerprint 全部強制。 |
| 原 authority | global tooling_ref／SHA／fingerprint、所有歷史 admissions／continuations 原值保留，避免影響 APPLIED 前代與歷史 recovery。 |
| HP60 consumer | 只在固定 HP60 scope 投影其 named pin，再跑原 validateToolingAuthority；舊 global-main exact contract 保持相容。 |
| bind | loadKrmSealBinding 先重驗原 inputs，只更新 release.executor.sha256、cutover.executor_exact_sha 及衍生 digest／binding digest，再用原 validator 重驗；原 build／manifest／predecessor bytes 不改。 |
| 真實 cutover digest | verifyBundle(forceFull) 驗 sealed bytes／producer binding，再從實際 bundle 算 SQL、config、rollback、mutation scope、bundle hash；sealReleaseData 計 digest，assertBundleRelease 再驗全部契約。沒有手填 digest 參數。 |
| 即時 owner／lease／fence | prepare／publish 都重讀正式 state／journal／old bundle hash，再跑原 verifyAppliedForwardPredecessor，含 ACTIVE owner、原 lease、APPLIED rev12／fence40、stage references。 |
| rollback | 實際 sealed rollback preimages hash、原 SQL retention 及非 destructive policy 保持強制；原 pc_useitem／遊戲程式不改。 |
| publication | 原 isolated-index／commit-tree 機制；一個 parent、只改 authority JSON、UTF-8 -F；明確 execute 才普通 atomic fast-forward push，沒有 force／force-with-lease。 |
| publish 前重驗 | plan／cutover／proposal hashes、完整 sealed bundle、即時 predecessor、main／authority parent、commit parent／scope／bytes 再驗；競爭 ref 更新拒絕，不覆寫。 |
| fingerprint | 新 publisher 在實際 executor module graph 內，內容改變即改 fingerprint；不移除任何必需 hash。 |

CLI pin／bind 只讀 Git 與非正式 inputs；prepare／publish 讀正式證據但只寫本任務非正式 outputs／Git objects／authority ref，沒有 lease／state／journal／receipt／lifecycle 寫入 API。
authority publication 只登記 exact release，不能代替後續 KRM precheck／admit／seal／apply；固定 Native=208b9d6a、前代 lease=90a7785d、fence40→41。

## 合併後 admission 與部署指令

以下由中控合併後的正式部署窗執行，本輪沒有執行。沿原 owner／lease，回滾計畫及 sealed preimages 在 apply 前成立；前置失敗停止，驗收缺陷停止且不回滾。
OriginalInputsFile 必須是原 HP60 producer 的合法四份 hash-bound input 記錄，含 contractFile／contractSha256、releaseFile／releaseSha256、manifestPath／manifestSha256、buildReceipt／buildSha256、owner。Native build 採原208 Release receipt的既有 HP60 importer；不得把 e783 前代 producer 或 Web6b package 當成 HP60 input。
NativeRoot 為該原208 build/source root；SealCapacityPlan 為原 producer 的實際 bounded seal 容量計畫，outputRoot 等於下面 bundleDir、owner 等於原 owner、scope NON_PRODUCTION，保留 archive limits。缺少 input／回滾／容量證據時停止，不能填假資料。

```powershell
# 由中控提供實際值。此區段以 ReviewedMainSha 指定合併後已審 main。
$toolRoot = 'C:/Users/Administrator/.codex/worktrees/fix-G8L-162-krm-native-successor-binding'
$prod = 'C:/Users/Administrator/ghost-island-production/ro-stack'
$owner = 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1'
$tx = 'PC10_G8L162_HP60_NATIVE_FORWARD_20261012'
$lease = '90a7785d-c967-40e0-963e-249b3ec2a6b9'
$ErrorActionPreference = 'Stop'
# 必填：$ReviewedMainSha、$OriginalInputsFile、$NativeRoot、$OutputRoot、$SealCapacityPlan
foreach ($value in @($ReviewedMainSha,$OriginalInputsFile,$NativeRoot,$OutputRoot,$SealCapacityPlan)) {
  if ([string]::IsNullOrWhiteSpace($value)) { throw 'EXACT_OPERATOR_INPUT_REQUIRED' }
}
Set-Location $toolRoot
if (@(git status --porcelain=v1 --untracked-files=all).Count) { throw 'DIRTY_TOOLING' }
git fetch origin main codex/canonical-deployment-authority-v2
if ($LASTEXITCODE) { throw 'FETCH_FAILED' }
$main = (git ls-remote --exit-code origin refs/heads/main).Split()[0]
if ($main -ne $ReviewedMainSha) { throw 'REVIEWED_MAIN_CHANGED' }
# 使用同一個乾淨工作樹的 exact main，不建立分支或 worktree。
git switch --detach $ReviewedMainSha
if ($LASTEXITCODE) { throw 'EXACT_CHECKOUT_FAILED' }
$parent = (git ls-remote --exit-code origin refs/heads/codex/canonical-deployment-authority-v2).Split()[0]
$env:KRM_TIMING_SUMMARY = '1'
$exe = Join-Path $toolRoot 'ops/ro-stack/krm-release-executor.mjs'
function FileHash([string]$p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }
function RunKrm([string[]]$argv) {
  $lines = & node $exe @argv
  if ($LASTEXITCODE) { throw 'KRM_STEP_FAILED_STOP' }
  ($lines -join [Environment]::NewLine) | ConvertFrom-Json
}
$base = @('--owner',$owner,'--transaction',$tx,'--tooling-sha',$ReviewedMainSha,'--authority-parent',$parent)
New-Item -ItemType Directory -Path $OutputRoot -ErrorAction Stop | Out-Null
$boundDir = Join-Path $OutputRoot 'bound'
$draftDir = Join-Path $OutputRoot 'authority'
$bundleDir = Join-Path $OutputRoot 'bundle'
New-Item -ItemType Directory -Path $boundDir,$draftDir -ErrorAction Stop | Out-Null
# 1. 取得 main exact pin；此步沒有 admission 或 lease authority。
$pin = RunKrm (@('--action','hp60-authority-pin','--output',$OutputRoot) + $base)
# 2. 原四份 input 重綁 reviewed main identity，重驗全部既有契約。
$bound = RunKrm (@('--action','hp60-authority-bind','--inputs',$OriginalInputsFile,
  '--inputs-sha256',(FileHash $OriginalInputsFile),'--output',$boundDir) + $base)
$i = Get-Content -LiteralPath $bound.inputs.path -Raw -Encoding UTF8 | ConvertFrom-Json
# 3. 沿既有唯讀容量 guard。此 pinned main 未收錄該 guard，保留 canonical source 入口。
$capacityGuard = 'C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/scripts/storage-budget-guard.mjs'
$capacityPlanHash = FileHash $SealCapacityPlan
$capacityLines = & node $capacityGuard --plan $SealCapacityPlan
if ($LASTEXITCODE) { throw 'CAPACITY_FAILED' }
$capacity = ($capacityLines -join [Environment]::NewLine) | ConvertFrom-Json
if ($capacity.result -ne 'PASS') { throw 'CAPACITY_NOT_PASS' }
if ((FileHash $SealCapacityPlan) -ne $capacityPlanHash) { throw 'CAPACITY_PLAN_CHANGED' }
# 原 guard 結果保持原值，外加本次實際 plan bytes 的 hash，供 KRM 原契約綁定。
$capacity | Add-Member -NotePropertyName plan_sha256 -NotePropertyValue $capacityPlanHash
$capacityFile = Join-Path $OutputRoot 'seal-capacity-result.json'
[IO.File]::WriteAllText($capacityFile,($capacity | ConvertTo-Json -Depth 32),[Text.UTF8Encoding]::new($false))
# 4. 由既有 KRM producer 封存真正 bundle，保留實際 rollback preimages。
$seal = RunKrm @('--action','v2-materialize','--production-root',$prod,'--owner',$owner,
  '--transaction',$tx,'--seal-contract',$i.contractFile,'--seal-contract-sha256',$i.contractSha256,
  '--release',$i.releaseFile,'--release-sha256',$i.releaseSha256,'--manifest',$i.manifestPath,
  '--manifest-sha256',$i.manifestSha256,'--build-receipt',$i.buildReceipt,
  '--build-receipt-sha256',$i.buildSha256,'--native-root',$NativeRoot,'--output',$bundleDir,
  '--capacity-plan',$SealCapacityPlan,'--capacity-plan-sha256',(FileHash $SealCapacityPlan),
  '--capacity-result',$capacityFile,'--capacity-result-sha256',(FileHash $capacityFile),'--execute','true')
# 5. 完整讀回 bundle，計算真實 cutover digest，建立固定 named admission proposal。
$draft = RunKrm (@('--action','hp60-authority-prepare','--production-root',$prod,
  '--bundle',$seal.bundle,'--bundle-sha256',$seal.sha256,'--output',$draftDir) + $base)
# 6. 明確發布：重驗 bundle、live predecessor、main、parent、proposal／commit bytes。
$published = RunKrm (@('--action','hp60-authority-publish','--publication-plan',$draft.plan.path,
  '--publication-plan-sha256',$draft.plan.sha256,'--execute','true') + $base)
git fetch origin codex/canonical-deployment-authority-v2
if ($LASTEXITCODE) { throw 'AUTHORITY_FETCH_FAILED' }
# 7. 原 KRM 正式 precheck／admit／seal。任何步驟失敗都停止。
$deploy = @('--production-root',$prod,'--owner',$owner,'--transaction',$tx,
  '--release',$draft.cutover.path,'--release-sha256',(FileHash $draft.cutover.path),
  '--bundle',$seal.bundle,'--bundle-sha256',(FileHash $seal.bundle))
foreach ($action in @('v2-precheck','v2-admit','v2-seal')) {
  $r = RunKrm (@('--action',$action) + $deploy)
  if ($r.eligible -ne $true) { throw 'KRM_NOT_ELIGIBLE' }
}
# 8. 沿既有 lease40→41 apply，重啟限 KRM；驗收壞掉停止且不回滾。
$apply = RunKrm (@('--action','v2-apply','--execute','true','--lease-id',$lease,'--fence','41') + $deploy)
$health = RunKrm (@('--action','v2-health','--execute','true','--lease-id',$lease,'--fence','41') + $deploy)
```

apply 後先由 TEST_PLAYER 完成 HP60／CR1／CR2／桌機與手機 Browser，以及實際體驗數值／截圖，產生原 acceptance profile 要求的 hash-bound evidence。不能把單元測試、HTTP202、Health 或此 PR 作為玩家 PASS。
只有全部 PASS 才接續下列命令；AcceptanceFile 為本次新版本的真實驗收文件。保留上段 deploy 變數，不能為補驗收重跑 apply：

```powershell
if (-not (Test-Path -LiteralPath $AcceptanceFile -PathType Leaf)) { throw 'REAL_ACCEPTANCE_REQUIRED' }
$accept = @('--acceptance',$AcceptanceFile,'--acceptance-sha256',(FileHash $AcceptanceFile))
RunKrm (@('--action','v2-acceptance','--execute','true','--lease-id',$lease,'--fence','41') + $deploy + $accept)
RunKrm (@('--action','v2-finalize','--execute','true','--lease-id',$lease,'--fence','41') + $deploy + $accept)
# 核對 PROMOTED／FINALIZED、final-receipt、lease RELEASED、pending=null、drift CLOSED。
```

main／authority parent 改變時不得替換 plan SHA 後重送。先判斷 ref 是否已成功發布；未發布才以新 reviewed main／fresh predecessor 重綁並重新產生 bundle／digest。本工具不自動重試、接管或回滾。
固定 Web6b 的正式部署仍在 Native finalize 後的原工作鏈；本 PR 不包含該次 Web package、a～g 或 Browser 證據。

## 本輪驗證與界限

| 驗證 | 結果 |
| --- | --- |
| npm test | 133/133 PASS。 |
| 全部現有 test-krm-*.mjs | 211/211 PASS、0 skip；KRM_HP60_INPUT 使用原208 build的合法輸入，原 artifact import 重驗 PASS。 |
| 新 publication／rebind 測試 | 38/38 PASS，含實際 consumer、原 binding 重驗及隔離 Git normal push／競爭拒絕。 |
| 原 HP60 binding／APPLIED verifier | 31項 PASS，含 owner／lease／fence／journal／stage hash 負面案例。 |
| structure-budget | PASS，AGENTS399行、0 violations；executor1703行未增加，沒有放寬預算。 |
| 合併後指令 | UTF-8文字的PowerShell AST解析PASS；只檢查語法，沒有執行正式命令。 |
| 容量 preflight | PASS，既有非正式測試計畫3GiB上限、maxAttempts1、finally cleanup；未建立完整 runtime 副本。 |
| 正式 publication／部署／Browser | NOT_RUN；source／isolated PASS 不作正式 admit 或玩家驗收證據。 |

測試起點為原 exact HP60 binding 與 isolated temporary Git repository。沒有 Test Acceleration、額外伺服器或超過一分鐘的等待。
本機證據：.local/g8l166-admission-npm-test.log、g8l166-admission-all-krm.log、g8l166-admission-unit.log、g8l166-admission-capacity-result.json；不提交 runtime／binary／private evidence。
Debug checker在此pinned main未收錄，本輪唯讀沿用canonical source的既有checker exports；僅驗本任務registry entry及本報告的final digest，不宣稱整份歷史registry全部有效。

## Review 處置與提交

| Finding | 處置 | 證據與理由 |
| --- | --- | --- |
| 全域替換 pin 會改變舊交易 authority | FIX_MINIMAL | 固定 named tooling_pin 投影保留原 global fields／history，consumer及舊欄位不變測試 PASS。 |
| 舊 builder identity 在 PR merge 後失效 | FIX_MINIMAL | bind 只重綁 executor identity，重驗所有原 input，不能挪用舊 build／lease／source。 |
| 舊 publisher 固定 package／parent並用 force-with-lease | FIX_MINIMAL | 用既有 isolated-index／commit-tree 路徑，實際 main／parent／sealed digest 重驗，普通 Git fast-forward發布。 |
| executor 大檔成長5行 | FIX_MINIMAL | 僅保留一行分派至小模組、移除相鄰空白；1703行預算不變。 |
| 正式發布及驗收 | NO_FIX | 本輪明訂停在 PR；中控審查合併後依上列原 lease 流程執行。 |

本任務只沿用 chore/G8L-166-hp60-native-web-release；另用 control-log 寫最上方 START／DONE。全案活躍任務數 UNKNOWN。
原始測試證據留本機，tracked程式／測試／文件完成後分段commit／push；不碰config.toml／主資料夾未提交內容／正式機。
LAST_GOOD = #23 main的HP60 binding／collector契約與前輪准入阻擋證據。
CURRENT = 固定main named pin、合法input重綁、真實sealed digest proposal及normal publication入口完成。
FIRST_BROKEN_TRANSITION = PUBLISHED_CANONICAL_AUTHORITY_FOR_MAIN_HP60_SUCCESSOR。
ROOT_CAUSE = 舊一次性publisher綁56ba／舊交易；HP60 main source consumer沒有對應發布入口。
MINIMAL_FIX = 重用原KRM binding／bundle／authority consumer／Git object publication，新增固定HP60入口。
FILES_CHANGED = publisher、HP60 pin投影、v2 consumer、executor分派、測試、registry、本報告。
TESTS = npm133／KRM211／publication38／structure-budget PASS。
LIVE_ACCEPTANCE = NOT_RUN。
GIT_CHECKPOINT = 原任務分支commit／push，PR到main；不自行合併。
PRODUCTION_TOUCHED = NO。
READY / DONE = SOURCE_READY_FOR_REVIEW，DEPLOYMENT_NOT_RUN。
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l166-krm-main-exact-admission
DEBUG_TOOL_COMMAND = node --test ops/ro-stack/tests/test-krm-hp60-authority-publication.mjs ops/ro-stack/tests/test-krm-hp60-binding.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = SOURCE_AND_ISOLATED_FIXTURE；211項KRM含38項publication／rebind及原build重驗。
DEBUG_TOOL_CHECK = PASS sha256:f1ef7a9b56c176c5
