# G8L-171 WEB_ONLY 6b189292 前置工具

gb-f18，model=gpt-6.1-sol effort=ultra。來源起點 origin/main `92b0fe50cb8777ebe24e3bdad5d30d86e03d49ed`。停在 PR，正式機寫入、authority publication、部署及正式 TEST_PLAYER 驗收皆為 NOT_RUN。

原始需求為 main exact tooling pin、真實 digest admission，以及能輸出 desktop 1440×1000／mobile 390×844 原始證據的 TEST_PLAYER runner。驗收採原 exact consumer、負向測試、指定回歸與 Git PR。範圍限工具及其測試；保留 hash、owner、lease、fence、rollback、exact digest。

2026-10-14 gb-gacha28 正式 apply 在 PowerShell 參數綁定失敗：executor 傳入
`-V2Transaction`，現行 `deploy-dashboard-manifest.ps1` 沒有該參數。
`krm-dashboard-entry.mjs` 現在於非 fixture precheck/admit/seal 前解析真實腳本 AST，
使用與部署呼叫相同的參數建構函式檢查 named parameters；檢查不執行部署腳本。
缺參數會在取得租約前回報 `G95_DASHBOARD_ENTRY_PARAMETERS_MISSING`。
本修正只攔截入口不相容，正式 V2 PowerShell gate、receipt 與 lifecycle 整合仍未補齊。
參數相容檢查通過不代表整體部署可執行。依任務檔，工具 PR 提交後 READY 停止待審。

## 重用與合併順序

PRE_IMPLEMENTATION_REUSE_GATE = REUSE_EXISTING。pin、isolated-index commit-tree、parent/scope/bytes readback、普通 atomic fast-forward publication，沿用 [PR #24](https://github.com/amadiz1988-boop/terminal-arpg/pull/24)。APPLIED binding 沿既有 KRM journal／lease；角色查核沿 `dev-console/providers.mjs` 的唯讀 `economyEligibility`；Browser 沿現有 Chrome CDP，使用已安裝 Chrome 與 Node WebSocket。沒有新增依賴。

合併順序為 [PR #29](https://github.com/amadiz1988-boop/terminal-arpg/pull/29)，再合併本 PR。PR #29 已於 2026-10-13 10:39:21 Asia/Taipei 合併，main merge SHA `1b0cc25c79ec4fbcb6fbca1ea623a276ccf255f9`，head 為 `3f304f4ec42f62e49966bc4629e9883fc92571f0`。本分支已 merge origin/main 並普通 push，共同路由檔自動合併成功。本 PR 保留 generator／inputs／candidate 工具與 CURRENT_STATUS 紀錄，僅將它的 synthetic test fixture 改用 fixture 交易代號，防止冒用受保護正式交易名稱。

本 PR 改變 executor fingerprint。兩個 PR 都合併後，使用最新已審 main SHA 重新產生／綁定 HP60 inputs 與 admission，再完成 HP60 FINALIZED。WEB_ONLY 只能以前代 HP60 已 FINALIZED、fence41、原 lease 已釋放的真實 receipts 接續；不可用 PR head、未 finalize 的 HP60 或舊 bundle 直接發布。

## 工具與證據邊界

`krm-web-main-pin.mjs` 的歷史 main 路徑綁定固定 Web SHA `6b189292` 與 `PC10_G8L169_WEB6B18_FORWARD_YYYYMMDD`；新 main 路徑限定 gacha `WEB_PRIVATE_ADD`，Web/tooling 為同一小寫 40 碼 SHA，Web ref 精確為 `refs/heads/pin/gacha-web-<sha8>`，交易前綴為同 SHA 的 `WEB<sha4>`。兩者保留原 HUNT owner、canonical-dashboard、HP60 FINALIZED/fence41 及 Native SHA；歷史 WEB_ONLY 保留 assets 與 WEB mutation scope，新 gacha 使用新增 assets 與 WEB/ASSETS mutation scope。named tooling pin 的 ref 必須 main，SHA／fingerprint 與 release 相同；其餘非 gacha WEB_ONLY 維持原 tooling ref 及 admission。

`krm-web-authority-publication.mjs pin|prepare|publish` 沒有 digest 參數。prepare 重讀 hash-bound release，重算完整 inventory／source changes／rollback preimages，驗證私有 manifest／package 及完整前代；再跑原 `validateToolingAuthority`。publish 重驗上述 bytes、live baseline、main 與 authority parent，只發布那一份 exact proposal。競爭更新拒絕，無自動 retry、force 或 rebase。

`krm-player-live-binding.mjs` 從 APPLIED journal、實際 lease／pending／state、bundle 或 Web sealed plan 產生 identity。Web 逐檔重算 Production payload hash，核對刪除檔案。它只讀 Production。

`krm-test-player-browser.mjs` 必須明確 `--execute true`。它先查真實 `isTest=true`、`groupId=0`、accountState=0，再以正常登入／選角核對 session account、character、普通 Player host 及非 support session。identity／scenario bytes 皆需 SHA256；每個 viewport 前後重讀即時身分與 journal／lease。

runner 產生 `functional.json`、`browser.json`、`browser-results.json`、兩種尺寸最終截圖、登入／選角／a–g checkpoint PNG，以及各 viewport performance JSON。API p50／p95 使用同 origin `/api/` 完整 request durations，FPS 是 a–g 完成後採樣窗的每秒 rAF，long task 是該最後文件的 PerformanceObserver 計數，記憶體是 CDP `JSHeapUsedSize`，單位 MiB。原始 API timings、FPS samples、long-task durations 一併保存。缺量測填 null，缺項或錯誤保留失敗；consumer 不接受缺證據。

內附 scenario 查核轉蛋 LIVE 的既有 fail-closed、正常音量控制後重整保存、Center／Awakening／Berserk 三張 PNG、視窗邊界、APPLIED manifest、HUNT 設定和 World Health。TEST_PLAYER 必須先合法位於世界樹。scenario 不操作抽獎、角色養成、補給 fixture 或 config.toml；不能宣稱已證明不存在的 Native gacha 交易。更完整的功能 scenario 由中控以同一 schema 審核後 hash pin。

PR #29 的 Native `krm-acceptance-generator` 可讀本 runner 的 functional/browser schemas。Web 使用 `krm-web-live-acceptance.mjs`，轉成原 `v2-live-acceptance-v1`。PR #29 的通用 browser parser 會拒絕 `productionTouched=true`，本 live 入口保留實際登入／session 寫入紀錄，逐項重算已審 scenario assertions，要求截圖尺寸、零 console errors、無 overflow、完整 cleanup、即時 manifest 與必要 formatter 證據。沒有修改原 consumer 檢查。

## 合併後指令

以下由中控在兩個 PR 合併且 HP60 FINALIZED 後執行。本 PR 未執行這些正式命令。輸入路徑必須為絕對路徑，OutputRoot 必須是新建的非 Production 目錄；容量計畫需包含 candidate 與所有在途輸出，先過既有 storage-budget-guard。WebRoot 是 clean exact 6b189292 checkout，WebRef 是原授權且 tip 仍精確等於該 SHA 的 GitHub ref。SourceTap、SourceBrowserResults 及 formatter 證據由中控提供實際結果，TAP 本身沒有 source SHA，檔案 hash 綁定不能取代來源執行證據。

```powershell
$ErrorActionPreference = 'Stop'
# 中控提供：$ToolRoot、$ReviewedMainSha、$WebRoot、$WebRef、$OutputRoot
# $CapacityPlan、$SourceTap、$SourceBrowserResults、$FormatterSourceEvidence
# $TestCharId、$FormatterLiveEvidence（僅 release 含 runtime-support changes 時必填）
$prod = 'C:/Users/Administrator/ghost-island-production/ro-stack'
$owner = 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1'
$webSha = '6b18929200250339f9e32c60787006377b5fc0cb'
$predecessor = 'PC10_G8L162_HP60_NATIVE_FORWARD_20261012'
function GetWebPrereqHash([string]$File) { (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash }
function InvokeWebPrereqStep([string]$Script, [string[]]$Arguments) {
  $lines = & node $Script @Arguments
  if ($LASTEXITCODE) { throw 'WEB_PREREQ_STEP_FAILED_STOP' }
  ($lines -join [Environment]::NewLine) | ConvertFrom-Json
}
Set-Location $ToolRoot
if (@(git status --porcelain=v1 --untracked-files=all).Count) { throw 'DIRTY_TOOLING' }
git fetch origin main codex/canonical-deployment-authority-v2
if ($LASTEXITCODE) { throw 'FETCH_FAILED' }
if ((git rev-parse HEAD) -ne $ReviewedMainSha) { throw 'EXACT_CHECKOUT_REQUIRED' }
$main = (git ls-remote --exit-code origin refs/heads/main).Split()[0]
if ($LASTEXITCODE -or $main -ne $ReviewedMainSha) { throw 'REVIEWED_MAIN_CHANGED' }
$parent = (git ls-remote --exit-code origin refs/heads/codex/canonical-deployment-authority-v2).Split()[0]
if ($LASTEXITCODE) { throw 'AUTHORITY_REF_FAILED' }
$capacityHash = GetWebPrereqHash $CapacityPlan
$capacity = InvokeWebPrereqStep 'scripts/storage-budget-guard.mjs' @('--plan',$CapacityPlan)
if ($capacity.result -ne 'PASS' -or (GetWebPrereqHash $CapacityPlan) -ne $capacityHash) { throw 'CAPACITY_FAILED' }
$date = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTimeOffset]::UtcNow,'Taipei Standard Time').ToString('yyyyMMdd')
$tx = (InvokeWebPrereqStep 'ops/ro-stack/krm-web-only-inputs.mjs' @('tx','--web-sha',$webSha,'--date',$date)).transaction_id
$base = @('--owner',$owner,'--transaction',$tx,'--tooling-sha',$ReviewedMainSha,'--authority-parent',$parent)
$pinDir = Join-Path $OutputRoot 'pin'
$releaseDir = Join-Path $OutputRoot 'release'
$authorityDir = Join-Path $OutputRoot 'authority'
$testsDir = Join-Path $OutputRoot 'tests'
New-Item -ItemType Directory -Path $pinDir,$releaseDir,$authorityDir,$testsDir | Out-Null
$pin = InvokeWebPrereqStep 'ops/ro-stack/krm-web-authority-publication.mjs' (@('pin','--output',$pinDir) + $base)
$release = InvokeWebPrereqStep 'ops/ro-stack/krm-web-only-inputs.mjs' @('release','--production-root',$prod,
  '--predecessor-transaction',$predecessor,'--source-root',$WebRoot,'--web-ref',$WebRef,'--web-sha',$webSha,
  '--owner',$owner,'--transaction',$tx,'--product-version',$tx,'--executor-sha',$ReviewedMainSha,'--output',$releaseDir)
$draft = InvokeWebPrereqStep 'ops/ro-stack/krm-web-authority-publication.mjs' (@('prepare','--production-root',$prod,
  '--source-root',$WebRoot,'--release',$release.release.path,'--release-sha256',$release.release.sha256,'--output',$authorityDir) + $base)
# 審閱實際 proposal、computed digest、main pin 與 authority child；以下才發布 Git authority。
$published = InvokeWebPrereqStep 'ops/ro-stack/krm-web-authority-publication.mjs' (@('publish',
  '--publication-plan',$draft.plan.path,'--publication-plan-sha256',$draft.plan.sha256,'--execute','true') + $base)
git fetch origin codex/canonical-deployment-authority-v2
if ($LASTEXITCODE) { throw 'AUTHORITY_FETCH_FAILED' }
$testArgs = @('tests','--web-sha',$webSha,'--owner',$owner,'--release',$release.release.path,
  '--source-results',$SourceTap,'--browser-results',$SourceBrowserResults,'--output',$testsDir)
if ($FormatterSourceEvidence) { $testArgs += @('--formatter-evidence',$FormatterSourceEvidence) }
$tests = InvokeWebPrereqStep 'ops/ro-stack/krm-web-only-inputs.mjs' $testArgs
$deploy = @('--production-root',$prod,'--owner',$owner,'--transaction',$tx,
  '--release',$release.release.path,'--release-sha256',$release.release.sha256)
$manifestFile = Join-Path $OutputRoot 'prepared-manifest.json'
$candidateRoot = Join-Path $OutputRoot 'candidate'
$prepared = InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-prepare',
  '--source-root',$WebRoot,'--candidate-root',$candidateRoot,'--output',$manifestFile) + $deploy)
$manifestArgs = @('--manifest',$prepared.manifest.path,'--manifest-sha256',$prepared.manifest.sha256,
  '--tests',$tests.tests.path,'--tests-sha256',$tests.tests.sha256)
$precheck = InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-precheck') + $deploy + $manifestArgs)
if ($precheck.eligible -ne $true) { throw 'NOT_ELIGIBLE' }
$admit = InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-admit',
  '--output',(Join-Path $OutputRoot 'admission.json')) + $deploy + $manifestArgs)
# 正式 seal/apply/health 沿既有 KRM，只有中控正式部署窗接續。
$admissionArgs = @('--admission',$admit.admission.path,'--admission-sha256',$admit.admission.sha256)
$sealed = InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-seal','--execute','true') + $deploy + $admissionArgs)
if ($sealed.fence -ne 42) { throw 'EXACT_FENCE_REQUIRED' }
$leased = @('--lease-id',$sealed.lease_id,'--fence','42')
$applied = InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-apply','--execute','true') + $deploy + $leased)
$health = InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-health') + $deploy + $leased)
if ($health.result -ne 'HEALTH_PASS') { throw 'HEALTH_FAILED' }
$identityFile = Join-Path $OutputRoot 'player-identity.json'
$identity = InvokeWebPrereqStep 'ops/ro-stack/krm-player-live-binding.mjs' @('--production-root',$prod,
  '--transaction',$tx,'--lease-id',$sealed.lease_id,'--fence','42','--output',$identityFile)
$browserDir = Join-Path $OutputRoot 'browser'
New-Item -ItemType Directory -Path $browserDir | Out-Null
$scenario = Join-Path $ToolRoot 'ops/ro-stack/plans/G8L-171-web-browser-scenario.json'
# 事先由既有秘密來源設定 RO_TEST_PLAYER_USERNAME／RO_TEST_PLAYER_PASSWORD；不寫入腳本或 log。
$raw = InvokeWebPrereqStep 'ops/ro-stack/krm-test-player-browser.mjs' @('--origin','https://play.g8land.com',
  '--production-root',$prod,'--identity',$identity.identity.path,'--identity-sha256',$identity.identity.sha256,
  '--scenario',$scenario,'--scenario-sha256',(GetWebPrereqHash $scenario),'--char-id',[string]$TestCharId,
  '--output',$browserDir,'--sample-ms','10000','--execute','true')
$acceptanceFile = Join-Path $OutputRoot 'live-acceptance.json'
$liveArgs = @('--production-root',$prod,'--identity',$identity.identity.path,'--identity-sha256',$identity.identity.sha256,
  '--manifest',$prepared.manifest.path,'--manifest-sha256',$prepared.manifest.sha256,
  '--functional',$raw.functional.path,'--functional-sha256',$raw.functional.sha256,
  '--browser',$raw.browser.path,'--browser-sha256',$raw.browser.sha256,'--report',$raw.report.path,'--report-sha256',$raw.report.sha256,
  '--scenario',$scenario,'--scenario-sha256',(GetWebPrereqHash $scenario),
  '--tests',$tests.tests.path,'--tests-sha256',$tests.tests.sha256,'--output',$acceptanceFile)
if ($FormatterLiveEvidence) { $liveArgs += @('--formatter-evidence',$FormatterLiveEvidence,'--formatter-evidence-sha256',(GetWebPrereqHash $FormatterLiveEvidence)) }
$acceptance = InvokeWebPrereqStep 'ops/ro-stack/krm-web-live-acceptance.mjs' $liveArgs
$acceptArgs = @('--acceptance',$acceptance.acceptance.path,'--acceptance-sha256',$acceptance.acceptance.sha256)
InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-acceptance') + $deploy + $leased + $acceptArgs)
InvokeWebPrereqStep 'ops/ro-stack/krm-release-executor.mjs' (@('--action','v2-finalize','--execute','true') + $deploy + $leased + $acceptArgs)
```

任何前置失敗停止。發布狀態不明時先讀回 authority ref，保留原 lease、journal、receipt；main 或 parent 改變時重新審查／產生 bytes 與 digest，不能替換計畫 SHA 重送。正式 Browser 缺陷保留 FAIL，不預填、接管或自動回滾。

## FAILED_CLOSED fence42 後的正向准入

產品與控制前任分別核验：`readFinalizedPredecessor` 保留 FINALIZED fence41
的產品收據、完整檔案雜湊、Native／asset 身分，透過既有
`assertCompositeState` 與 direct-control 驗證取得 FAILED_CLOSED fence42。
closure intent、terminal、lease-released、原 admission 與最新 state 必須一致。
gacha 原 admission 從固定交易路徑及 receipt 的 `admission_sha256` 核驗。

新 release 的 `predecessor.product` 為 fence41；`predecessor.transaction`
為 `PC10_G8L169_WEBCD9E_FORWARD_20261014`、FAILED_CLOSED、fence42、revision2
及真實 terminal SHA256。新 main gacha 仍須符合 Web／tooling exact SHA、
pin ref、transaction prefix、owner、private asset 與完整 inventory 契約。
publisher 使用 composite proof 的 current fence42 推導 next fence43，
並重新核對 product、control terminal 與已驗證 base lease；歷史 fence41
直接 FINALIZED 路徑仍推導 fence42。

未完成 closure、ACTIVE lease／journal、pending、terminal／state 不一致、
fence gap 或重用皆拒絕。舊 closure transaction 保持歷史，正向 release
使用新 transaction。上方 fence42 指令為歷史範例；下一次正式操作使用
新 admission／seal 返回的 lease 與 fence，保留全部既有 authority admission。

此修正驗收為 SOURCE 與隔離 fixture。正式 authority publication、fence43、
部署、TEST_PLAYER／Browser 與 finalize 須於 PR 審查合併後另行接續。

## 驗證及 review

新增 70 項包括普通 Git 競爭拒絕、TEST_PLAYER 身分、live binding、scenario assertions、量測缺值及真實隔離 Chrome。合併 PR #29 前 npm 133/133 通過；KRM 313 項：312 pass／0 fail／1 既有 skip，8743.7174ms。

合併後全部 KRM 343/343 通過，0 fail／0 skip，32851.2481ms。使用既有 hash-bound build input 的本機副本，僅將 metadata root 指向本 worktree，實際 Native receipt／source／build evidence 原樣唯讀重驗；沒有放寬 METADATA_ROOT。npm 合併後兩次皆為 132 pass／1 純時間逾時：ro-world 30 分鐘加速診斷實際 5522ms、6403ms，原 timeout 為 5000ms，沿使用者指定例外記錄；測試與 timeout 未改。lint 仍有 9 個主線既有錯誤，詳見下表。

PR #29 generator 原始 blob SHA256 `E2A664724DE5861B9754C56D7DCEBE921E814606976F492095C520856B672B8B`，與本 runner raw schemas 完成隔離 CDP fixture round trip，3816ms，`KRM_ACCEPTANCE_GENERATED`。這項結果只證明格式相容，不計入 Production 或正式 TEST_PLAYER PASS。正式 Browser、authority publication 與部署仍為 NOT_RUN。

| Finding | 處置 | 依據 |
| --- | --- | --- |
| PR #29 parser 拒絕 live session writes | FIX_MINIMAL | 另加 live converter，保留真實寫入旗標、原 consumer 及 formatter checks |
| 缺項／null metrics 或 raw pass 旗標造成假綠 | FIX_MINIMAL | scenario assertions、完整 paired viewport、即時 DB／journal binding 及 screenshot hashes 強制驗證 |
| 兩 viewport cleanup 後者覆蓋前者 | FIX_MINIMAL | 聚合兩份 cleanup，任何 browser／listener／profile 未清除皆 FAIL |
| Windows Chrome 退出後 profile 尚未清除 | FIX_MINIMAL | 清理限定同一臨時 profile，最多 40 次、間隔 100ms；保留實際 FAIL 與未清除路徑 |
| PR #29 fixture 使用正式 Web transaction 但 synthetic SHA | FIX_MINIMAL | fixture 換成 fixture transaction，正式 tx 產生器與錯誤 source 的拒絕檢查保留 |
| ro-world 診斷純時間逾時 | NO_FIX | 使用者允許此例外；保留實際 5522ms／6403ms 與 exit1，未改遊戲、測試或 timeout |
| 既有 lint 的 9 個錯誤 | NO_FIX | tests/local-ingest-exclusion.test.ts 5 個 any，tests/ops/native-combat-log.test.ts 4 個 null；本 PR 與 origin/main 的 app/game/tests bytes 相同 |

容量 preflight PASS：新 worktree、既有鎖定依賴與 bounded evidence 合計預估上限 2 GiB，未建立 runtime、封存或完整歷史副本。來源、單元／隔離 Browser、部署及正式玩家證據分層回報。
