# G8L-169 f12a：HP60 metadata 容量 PR

model=gpt-6.1-sol effort=xhigh。卡片維持 In Progress；本輪交件停在 PR，不合併、不跑正式 producer 或部署。分支：https://github.com/amadiz1988-boop/terminal-arpg/tree/chore/G8L-166-hp60-native-web-release 。起點為已 fetch、merge、普通 push 的 main `736fe5dbfe84d4366155f0604afd77df76e7bd95`，沿原工作樹，主專案 dirty 工作未動。

## 量測與計畫

`inspectHp60Metadata` 重用正式 producer 的完整 assembly 與來源重驗，僅返回 Buffer 長度及 SHA256，沒有進入寫入迴圈。原 seed 為 92437 bytes，SHA256 `4C5CA7F552D50B71F40E9B50686C4E742C4930E9C2C89A1F58325AB491C59B0A`。先在 clean main 擷取真實 Git facts／executor fingerprint，再抽出唯讀函式；此 facts 僅用於尺寸重播，沒有拿 dirty source 作正式准入。

| 組成 | f11 原路徑 bytes | 新計畫路徑 bytes |
| --- | ---: | ---: |
| native-build-input.json | 417612 | 417612 |
| manifest.json | 3877254 | 3877254 |
| native-build.json | 11600 | 11600 |
| producer-contract.json | 396544 | 396544 |
| producer-release.json | 2224732 | 2224732 |
| seal-inputs.json | 1036 | 1036 |
| producer-evidence.json | 2726 | 2742 |
| **合計** | **6931504** | **6931520** |

兩次唯讀 assembly 分別 6964.6864ms、6914.5139ms。原 f11 六份 attempt 檔 hash 未變；原輸出及新計畫輸出皆空。表中的 metadata hash 是記憶體量測證據，尚無正式 seal inputs。importer 的 receipt 時戳及路徑會影響內容 hash；量測 hash 不作部署 digest。

計畫：`ops/ro-stack/plans/G8L-169-hp60-producer-capacity-plan.json`，本機 SHA256 `1737961B526E8AFAF11777D596D61E3E3890DECAEED00389872E3D208365F7FB`。`extraBytes=8716288`，公式為 `ceil(6931504 × 1.25 / 65536) × 65536`；25% 供審查後 tooling identity／路徑 metadata 變動，64KiB 取整供小幅 JSON 增長。新路徑驗證後仍餘 1784768 bytes。只計 metadata，沒有 binary、compiler、runtime 或歷史封包副本。

計畫保留 `cleanupAfterVerifiedSuccess:true`、`finallyCleanup:true`、`maxAttempts:1`、完整 preserve 清單。沒有中間產物；隔離 fixture 保留既有 t.after/finally 清理，正式 metadata 及原件引用保留。固定本機 outputRoot，移機或換行轉換須重核實際 plan SHA 與 guard，不能照抄舊 result。

真實 shared-workspace `scripts/storage-budget-guard.mjs` 唯讀執行 PASS，exit0，errors/warnings=[]，projected8716288、remaining323599589376 bytes，41.0004ms。guard SHA256 `1C60105E96E9EDB7EA0F23B2EA891DB70F487B1A52AEA22CF6A37D25115AFC2B`；未修改。原 raw result 保留，綁定結果中的 plan_sha256 由實際 plan bytes 計算。

完整量測摘要及逐檔 hash：`ops/ro-stack/plans/G8L-169-hp60-metadata-measurement.json`。原始輸出、baseline facts、兩次 readonly argv／capacity result 與測試 log 留 `.local/g8l169-f12a`。f11 `.local/g8l168-f11` 不覆寫。

## 修改與驗證

assembly 與來源重驗只抽出共用函式，正式 producer 的 hash、owner、lease、fence、rollback、exact-digest 及寫入前後控制檔重驗保留。budget 仍要求 `metadata_bytes <= extraBytes`；失敗訊息增加 `required_bytes=<實算值> budget_bytes=<計畫值>`，CLI 原 STOP_RECOVER/exit1 行為保留。沒有新增正式 CLI action。

- 修改前登記工具：79/79 PASS；原 HP60 build evidence 唯讀重驗。
- 最終 npm test：133/133、8/8 files、exit0，caller10033.0807ms。
- 最終全部11份 `test-krm*.mjs`：238/238，0 fail/skip/cancelled/todo，exit0，caller5075.934ms。
- structure-budget：PASS，agents399、codeFiles792、registered24、violations0。新增 UTF-8 尺寸、低一 byte 拒絕、exact-fit 通過與輸入不變回歸。
- 測試層為 unit/component、隔離 fixture 及原 importer；沿最近的合法 fixture，不啟額外 runtime、不使用 gameplay acceleration。桌機／手機／正式效能 NOT_RUN。

| Finding | 處置 | 理由 |
| --- | --- | --- |
| 2MiB caller 預算不足 | FIX_MINIMAL | 同 seed 實測、加有界餘量及真實 guard，保留失敗 attempt。 |
| budget 錯誤缺 actual bytes | FIX_MINIMAL | 原檢查保留，補可讀 required/budget bytes 及邊界回歸。 |
| 抽函式時漏傳 output | FIX_MINIMAL | diff review 發現，已補回；最終版本重跑 npm/KRM。沒有正式執行此中間版本。 |
| 正式部署、遊戲與 Browser 驗收 | NO_FIX | 本輪明定停在 PR，沿下一次中控部署派工執行。 |

## 合併後指令，全部 NOT_RUN

先由中控確認本 PR 已合併、記錄新部署 START，再於同工作樹執行下列命令。工具採實際 origin/main SHA；PR head 不直接當 main。每步 nonzero/STOP_RECOVER 即停止，沒有 retry、restart、rollback。Native 成功 finalize 後才進 Web。所有未來 digest 由真實檔案計算。Hash helper 使用 `GetFileSha256`，避免 PowerShell 內建 `h → Get-History` 別名優先解析。

```powershell
$ErrorActionPreference='Stop'
$env:KRM_TIMING_SUMMARY='1'; $env:PYTHONDONTWRITEBYTECODE='1'
git fetch origin main codex/canonical-deployment-authority-v2
if ($LASTEXITCODE) { throw 'FETCH_FAILED' }
git merge origin/main
if ($LASTEXITCODE) { throw 'MERGE_FAILED' }
git push origin HEAD:chore/G8L-166-hp60-native-web-release
if ($LASTEXITCODE) { throw 'PUSH_FAILED' }
if (@(git status --porcelain --untracked-files=all).Count) { throw 'SOURCE_DIRTY' }
$main=git rev-parse HEAD; $parent=git rev-parse origin/codex/canonical-deployment-authority-v2
if ($main -ne (git rev-parse origin/main)) { throw 'MAIN_PIN_FAILED' }
$owner='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1'
$tx='PC10_G8L162_HP60_NATIVE_FORWARD_20261012'
$prod='C:/Users/Administrator/ghost-island-production/ro-stack'
$lease='90a7785d-c967-40e0-963e-249b3ec2a6b9'
$dir=Join-Path $PWD '.local/g8l169-f12'
$utf8=[System.Text.UTF8Encoding]::new($false)
function GetFileSha256($p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }
function J($p) { Get-Content -LiteralPath $p -Raw -Encoding utf8 | ConvertFrom-Json }
function K($name,[string[]]$a) {
  $timer=[Diagnostics.Stopwatch]::StartNew()
  $out=& node ops/ro-stack/krm-release-executor.mjs @a 2> (Join-Path $dir "$name.stderr.log")
  $exit=$LASTEXITCODE; $timer.Stop()
  $text=$out -join "`n"
  [IO.File]::WriteAllText((Join-Path $dir "$name.json"),$text+"`n",$utf8)
  Write-Host "$name exit=$exit elapsedMs=$($timer.Elapsed.TotalMilliseconds)"
  if ($exit) { throw "STOP_$name" }; $text | ConvertFrom-Json
}
$guard='C:/Users/Administrator/.codex/.chatgpt-projects/g-p-6a9bcb57afdc8191966436643af8acdf/terminal-arpg/scripts/storage-budget-guard.mjs'
if ((GetFileSha256 $guard) -ne '1C60105E96E9EDB7EA0F23B2EA891DB70F487B1A52AEA22CF6A37D25115AFC2B') { throw 'GUARD_CHANGED' }
function G($plan,$output) {
  $raw=& node $guard --plan $plan
  if ($LASTEXITCODE) { throw 'CAPACITY_BLOCKED' }
  [IO.File]::WriteAllText("$output.raw",($raw -join "`n")+"`n",$utf8)
  $r=($raw -join "`n")|ConvertFrom-Json
  $r|Add-Member -NotePropertyName plan_sha256 -NotePropertyValue (GetFileSha256 $plan)
  [IO.File]::WriteAllText($output,($r|ConvertTo-Json -Depth 8)+"`n",$utf8)
}
$seed=Join-Path $PWD '.local/hp60-input.json'
if ((GetFileSha256 $seed) -ne '4C5CA7F552D50B71F40E9B50686C4E742C4930E9C2C89A1F58325AB491C59B0A') { throw 'SEED_CHANGED' }
$plan=Join-Path $PWD 'ops/ro-stack/plans/G8L-169-hp60-producer-capacity-plan.json'
$output=(J $plan).outputRoot
if (-not (Test-Path -LiteralPath $output)) { New-Item -ItemType Directory -Path $output|Out-Null }
if (@(Get-ChildItem -LiteralPath $output -Force).Count) { throw 'OUTPUT_NOT_FRESH' }
$capacity=Join-Path $dir 'producer-capacity-result.json'; G $plan $capacity
$limits=Join-Path $PWD '.local/g8l168-f11/archive-limits.json'
if ((GetFileSha256 $limits) -ne 'BE8B2140D845DE2E7E705225C13C89444378B5C3ED1E6CCAEC2BFB4E1248C950') { throw 'CAPS_CHANGED' }
$common=@('--owner',$owner,'--transaction',$tx,'--production-root',$prod)
$authority=$common+@('--tooling-sha',$main,'--authority-parent',$parent)
$p=K 'produce' ($authority+@('--action','hp60-authority-produce','--inputs',$seed,'--inputs-sha256',(GetFileSha256 $seed),'--output',$output,'--capacity-plan',$plan,'--capacity-plan-sha256',(GetFileSha256 $plan),'--capacity-result',$capacity,'--capacity-result-sha256',(GetFileSha256 $capacity),'--archive-limits',$limits,'--archive-limits-sha256',(GetFileSha256 $limits)))
foreach($name in @('pin','bind','authority')) { New-Item -ItemType Directory -Path (Join-Path $dir $name)|Out-Null }
$pin=K 'pin' ($authority+@('--action','hp60-authority-pin','--output',(Join-Path $dir 'pin')))
$b=K 'bind' ($authority+@('--action','hp60-authority-bind','--inputs',$p.inputs.path,'--inputs-sha256',(GetFileSha256 $p.inputs.path),'--output',(Join-Path $dir 'bind')))
$i=J $b.inputs.path
$sealArgs=$common+@('--action','v2-materialize','--seal-contract',$i.contractFile,'--seal-contract-sha256',(GetFileSha256 $i.contractFile),'--release',$i.releaseFile,'--release-sha256',(GetFileSha256 $i.releaseFile),'--manifest',$i.manifestPath,'--manifest-sha256',(GetFileSha256 $i.manifestPath),'--build-receipt',$i.buildReceipt,'--build-receipt-sha256',(GetFileSha256 $i.buildReceipt),'--native-root',(J $seed).roots.native)
K 'binding-check' $sealArgs
```

Seal 用另一份當批 capacity plan，不能拿本 PR 的 metadata budget 代替封包容量。以下既有 API 的 archivePlanOnly 路徑唯讀驗證 references、precheck 及封包計畫；有限 maxima 超出即停止。此輪沒有生成或宣告 seal capacity PASS。

```powershell
$sealed=Join-Path $dir 'sealed'
if (Test-Path -LiteralPath $sealed) { throw 'SEAL_OUTPUT_EXISTS' }
$archiveScript=@'
import fs from 'node:fs';
import {loadKrmSealBinding} from './ops/ro-stack/krm-release-identity.mjs';
import {sealKrmBundle} from './ops/ro-stack/krm-release-bundle.mjs';
const [file,nativeRoot,productionRoot,output]=process.argv.slice(1);
const inputs=JSON.parse(fs.readFileSync(file,'utf8'));
console.log(JSON.stringify(await sealKrmBundle({manifestPath:inputs.manifestPath,nativeRoot,
  buildReceipt:inputs.buildReceipt,productionRoot,owner:inputs.owner,output,
  rollover:true,binding:loadKrmSealBinding(inputs),archivePlanOnly:true})));
'@
$archiveRaw=& node --input-type=module -e $archiveScript $b.inputs.path (J $seed).roots.native $prod $sealed
if ($LASTEXITCODE) { throw 'ARCHIVE_PLAN_FAILED' }
[IO.File]::WriteAllText((Join-Path $dir 'archive-plan.json'),($archiveRaw -join "`n")+"`n",$utf8)
$ap=(($archiveRaw -join "`n")|ConvertFrom-Json).archive_plan
$caps=J $limits
foreach($key in @('objects','references','physical_bytes')) { if ($ap.$key -gt $caps.$key) { throw "ARCHIVE_CAP_$key" } }
$previous=(J (Join-Path $prod '.local/ro-stack/krm-transactions/PC10_NATIVE_E783_WEB742_RECOVERY_20261012/bundle/bundle.json')).archive_plan.physical_bytes
if (-not ($previous -gt 0)) { throw 'PREVIOUS_BYTES_UNKNOWN' }
$sp=[ordered]@{schema='storage-plan-v1';operation='seal';owner=$owner;scope='NON_PRODUCTION';outputRoot=$sealed;files=$ap.files;extraBytes=$ap.metadata_reserve_bytes;previousBytes=$previous;evidenceContract='REFERENCE_ONLY_V1';referenceVerification='PASS'}
$sealPlan=Join-Path $dir 'seal-capacity-plan.json'
[IO.File]::WriteAllText($sealPlan,($sp|ConvertTo-Json -Depth 12)+"`n",$utf8)
$sealCapacity=Join-Path $dir 'seal-capacity-result.json'; G $sealPlan $sealCapacity
$s=K 'materialize' ($sealArgs+@('--execute','true','--output',$sealed,'--capacity-plan',$sealPlan,'--capacity-plan-sha256',(GetFileSha256 $sealPlan),'--capacity-result',$sealCapacity,'--capacity-result-sha256',(GetFileSha256 $sealCapacity)))
$a=K 'authority-prepare' ($authority+@('--action','hp60-authority-prepare','--bundle',$s.bundle,'--bundle-sha256',(GetFileSha256 $s.bundle),'--output',(Join-Path $dir 'authority')))
K 'authority-publish' ($authority+@('--action','hp60-authority-publish','--execute','true','--publication-plan',$a.plan.path,'--publication-plan-sha256',(GetFileSha256 $a.plan.path)))
$v2=$common+@('--release',$a.cutover.path,'--release-sha256',(GetFileSha256 $a.cutover.path),'--bundle',$s.bundle,'--bundle-sha256',(GetFileSha256 $s.bundle))
foreach($phase in @('precheck','admit','seal')) { K $phase ($v2+@('--action',"v2-$phase")) }
K 'apply' ($v2+@('--action','v2-apply','--execute','true','--lease-id',$lease,'--fence','41','--revision','0'))
K 'health' ($v2+@('--action','v2-health','--execute','true','--lease-id',$lease,'--fence','41'))
# 先完成真正 TEST_PLAYER desktop/mobile、HP60補給往返、API p50/p95、FPS、long task、記憶體。
# $acceptanceFile 必須由既有驗收流程產生，綁真實 bundle/release/lease/fence 及 Browser證據；禁止手填PASS。
if (-not (Test-Path -LiteralPath $acceptanceFile)) { throw 'LIVE_ACCEPTANCE_MISSING' }
foreach($phase in @('acceptance','finalize')) {
  $revision=(J (Join-Path $prod ".local/ro-stack/krm-transactions/$tx/journal.json")).revision
  K $phase ($v2+@('--action',"v2-$phase",'--execute','true','--lease-id',$lease,'--fence','41','--revision',"$revision",'--acceptance',$acceptanceFile,'--acceptance-sha256',(GetFileSha256 $acceptanceFile)))
}
```

核對 successor journal FINALIZED、final receipt PROMOTED、lease RELEASED、drift CLOSED，再接 Web。Web release/admission、完整 manifest、source checkout、test evidence 與 a～g Browser acceptance 尚未產生，本 PR 不預填它們的 deploy id/hash。以已發布的 `WEB_ONLY` release 綁 `sources.web.sha=6b18929200250339f9e32c60787006377b5fc0cb`、Native208及真實前代 final receipt，保留原 private assets，驗證排除 G8L-158。由中控提供當批真實 `$webReleaseFile/$webSourceRoot/$webTestsFile/$webAcceptanceFile/$webTx`；缺任一即停止。

```powershell
$web=$common[0..1]+@('--transaction',$webTx,'--production-root',$prod,'--release',$webReleaseFile,'--release-sha256',(GetFileSha256 $webReleaseFile))
if ((J $webReleaseFile).sources.web.sha -ne '6b18929200250339f9e32c60787006377b5fc0cb') { throw 'WEB_SHA_CHANGED' }
$webManifest=Join-Path $dir 'web-manifest.json'; $webCandidate=Join-Path $dir 'web-candidate'
K 'web-prepare' ($web+@('--action','v2-prepare','--source-root',$webSourceRoot,'--candidate-root',$webCandidate,'--output',$webManifest))
$w=$web+@('--manifest',$webManifest,'--manifest-sha256',(GetFileSha256 $webManifest),'--source-root',$webSourceRoot,'--candidate-root',$webCandidate,'--tests',$webTestsFile,'--tests-sha256',(GetFileSha256 $webTestsFile))
K 'web-precheck' ($w+@('--action','v2-precheck'))
$webAdmission=Join-Path $dir 'web-admission.json'
K 'web-admit' ($w+@('--action','v2-admit','--output',$webAdmission))
$w=$w+@('--admission',$webAdmission,'--admission-sha256',(GetFileSha256 $webAdmission))
foreach($phase in @('seal','apply','health')) { K "web-$phase" ($w+@('--action',"v2-$phase",'--execute','true')) }
# 真實 a～g desktop/mobile 與效能全過，產生當批 hash-bound acceptance 後才做以下兩步。
foreach($phase in @('acceptance','finalize')) { K "web-$phase" ($w+@('--action',"v2-$phase",'--execute','true','--acceptance',$webAcceptanceFile,'--acceptance-sha256',(GetFileSha256 $webAcceptanceFile))) }
```

每次執行的 caller 與 KRM_TIMING_SUMMARY 均保留；兩批正式驗收通過後才比較完整總時間與舊39分鐘。本輪正式執行、health、Browser、效能及39分鐘比較均 NOT_RUN/NOT_MEASURED。

LAST_GOOD = main736 producer驗證hash與原build，但2MiB budget不足。
CURRENT = 唯讀精確量測、足額hash-bound plan、budget bytes診斷及來源回歸已完成，停在PR。
FIRST_BROKEN_TRANSITION = caller容量計畫低於完整metadata Buffer總量。
ROOT_CAUSE = 原預估2MiB，實測6931504bytes。
MINIMAL_FIX = 實測加25%與64KiB取整，保留budget檢查，補required_bytes診斷。
FILES_CHANGED = producer、producer測試、既有debug登記、capacity plan、measurement summary、本報告。
TESTS = npm133/133、KRM238/238、structure-budget及capacity guard PASS。
LIVE_ACCEPTANCE = NOT_RUN，本輪僅來源／唯讀量測。
PRODUCTION_TOUCHED = NO_WRITES，唯讀既有前代control/payload/import evidence。
READY / DONE = YES_FOR_PR_REVIEW_ONLY，NO_FOR_DEPLOYMENT；Linear維持In Progress。
DEBUG_TOOL_GATE = USED
DEBUG_TOOL_IDS = g8l166-hp60-producer
DEBUG_TOOL_COMMAND = KRM_HP60_INPUT=原hash-bound seed node --test 全部11份ops/ro-stack/tests/test-krm*.mjs
DEBUG_TOOL_RESULT = PASS
DEBUG_TOOL_EVIDENCE = 改前79/79、最終238/238；兩次唯讀assembly精確bytes與hash，兩輸出皆空，f11原件hash不變；guard真實PASS。
DEBUG_TOOL_CHECK = PASS sha256:812b6779b6cf6bcb
