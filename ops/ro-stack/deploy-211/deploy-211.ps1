# deploy-211.ps1 - single-item deploy of Web PR #211 (dashboard) files.
#
# SAFE BY DEFAULT: without -Execute this is a DRY RUN. It writes only to <RunRoot>\<DeployId>\ (-RunRoot, outside the repo),
# never to PROD, and runs only read-only probes (record-version.ps1, verify.ps1).
#
#   Dry run :  .\deploy-211.ps1 -DeployId <id> -CandidateDir <dir> -SourceCommit <40-hex> [-BaseManifest <json>]
#   Execute :  .\deploy-211.ps1 -DeployId <id> -CandidateDir <same dir> -SourceCommit <same> -Execute
#              (refuses unless the dry run for <id> exists, had no blockers, and every PROD/candidate hash is unchanged)
#
# <CandidateDir> mirrors PROD-relative paths and holds ONLY this item's files, each one = PROD's own current copy
# + the #211 patch (never a whole-file copy from main; AGENTS.md step 5 / G8L-257 drift), e.g.
#   <dir>\ops\ro-stack\state-sse.mjs           -> PROD\ops\ro-stack\state-sse.mjs           (backend, needs restart)
#   <dir>\ops\ro-stack\dashboard\app.js        -> PROD\ops\ro-stack\dashboard\app.js        -> URL /app.js
#   <dir>\public\ro\...                        -> PROD\public\ro\...                        -> URL /ro/...
# -RemovePaths lists PROD-relative files this item deletes (backed up first, restored by rollback).
# -BaseManifest (optional, recommended): JSON {"<rel path>":"<PROD sha256 the patch was applied to>"}; any
#   mismatch = PROD drifted since the candidate was made = blocker.
#
# Restart decision: a dashboard restart is needed when any listed file is loaded by node at start (anything under
# ops\ro-stack\ outside dashboard\, or a dashboard\ module imported by the backend, found by scanning imports);
# Runtime docs and the pinned launcher use the shared runtime registrations; both require stop before swap.
# -RestartDashboard forces it. Static-only items are not restarted (they take effect on the next page load).
# Restart = dashboard-service.ps1 stop, wait for GhostIslandRO-CanonicalDashboard Ready, Start-ScheduledTask
# (the task runs dashboard-service.ps1 start in session 0 with its own settings; node is never started directly).
#
# -Execute relaunches itself DETACHED (hidden, Win32_Process.Create) with -Worker and returns at once. The worker:
#   record-version (before) -> verify (before, must PASS) -> back up ONLY the listed files to
#   PROD\deploy-backups\<id>\prev\<rel> (hash-checked; ABSENT ones listed) -> swap (temp copy + rename, hash-checked;
#   any failure restores and hash-verifies the entire group before recovery start) -> canonical start -> required environment
#   names (check-dashboard-environment.ps1; missing = FAILED = automatic restore of this item) -> served-bytes check
#   -> verify (after, polled, item totals vs before) -> record-version (after) -> result.json.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DeployId,
  [Parameter(Mandatory=$true)][string]$CandidateDir,
  [ValidatePattern('^[0-9a-fA-F]{40}$')][string]$SourceCommit,
  [string]$BaseManifest,
  [string]$StoragePlan,
  [string]$NpcVoiceInventory,
  [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$NpcVoiceInventorySha,
  [string[]]$RemovePaths=@(),
  [switch]$RestartDashboard,
  [switch]$DryRun,
  [switch]$Execute,
  [switch]$Worker,
  [string]$NoticeHash,
  [string]$FixtureRoot,
  [int]$ExpectedActive=41,
  [ValidateRange(10,600)][int]$VerifyTimeoutSeconds=120,
  [string]$Origin='http://127.0.0.1:8788',
  [string]$ProductionRoot,
  [string]$RunRoot='E:\codex-task-data\g211-tools\i3-runbooks\runs'
)
$ErrorActionPreference='Stop'
if($DryRun -and $Execute){throw 'Use either -DryRun or -Execute, not both.'}
if($Worker -and -not $Execute){throw 'WORKER_REQUIRES_EXECUTE'}
$mode=if($Execute){'EXECUTE'}else{'DRY_RUN'}
$RemovePaths=@($RemovePaths|ForEach-Object{$_ -split ','}|ForEach-Object{$_.Trim().Trim('"')}|Where-Object{$_})   # -File passes one string
$here=$PSScriptRoot
. (Join-Path $here 'dependencies.ps1')
. (Join-Path $here 'ops-lifecycle.ps1')
if(-not $ProductionRoot){$ProductionRoot=$DefaultProductionRoot}
$ProductionRoot=Normalize-DeployPath $ProductionRoot
$RunRoot=Normalize-DeployPath $RunRoot
$CandidateDir=Normalize-DeployPath $CandidateDir
$FixtureRoot=Normalize-DeployPath $FixtureRoot
$StoragePlan=Normalize-DeployPath $StoragePlan
$NpcVoiceInventory=Normalize-DeployPath $NpcVoiceInventory
if([bool]$NpcVoiceInventory -ne [bool]$NpcVoiceInventorySha){throw 'NPC_VOICE_INVENTORY_AND_SHA_REQUIRED'}
if($NpcVoiceInventory -and -not $BaseManifest){throw 'NPC_VOICE_BASE_MANIFEST_REQUIRED'}
$BaseManifest=Normalize-DeployPath $BaseManifest
$run=Join-Path $RunRoot $DeployId
$run=Normalize-DeployPath $run
$planPath=Normalize-DeployPath (Join-Path $run 'plan.json')
$backupRoot=Normalize-DeployPath (Join-Path $ProductionRoot "deploy-backups\$DeployId")
$opsRoot=Normalize-DeployPath (Join-Path $ProductionRoot 'ops\ro-stack')
$service=Normalize-DeployPath (Join-Path $opsRoot 'dashboard-service.ps1')
$envCheck=Normalize-DeployPath (Join-Path $opsRoot 'check-dashboard-environment.ps1')
$taskName='GhostIslandRO-CanonicalDashboard'
$allowedExt=$null # Load the policy on the first plan, after the tool directory is established.
$ps=(Get-Command powershell.exe).Source
Assert-FixtureRoot
New-Item -ItemType Directory -Force -Path $run|Out-Null
$logPath=Join-Path $run $(if($Worker){'deploy.log'}else{"$($mode.ToLower()).log"})
function L([string]$m){$line="$([DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-ddTHH:mm:ss.fffzzz')) [$mode] $m";Add-Content -LiteralPath $logPath -Encoding utf8 -Value $line;Write-Host $line}
function Sha([string]$p){if(Test-Path -LiteralPath $p -PathType Leaf){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash}else{'ABSENT'}}
function BytesSha([byte[]]$b){$s=[Security.Cryptography.SHA256]::Create();try{([BitConverter]::ToString($s.ComputeHash($b))).Replace('-','')}finally{$s.Dispose()}}
function Save([string]$name,$obj){[IO.File]::WriteAllText((Join-Path $run $name),($obj|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false))}
# 12/06: the tw.play relay's netsh portproxy (iphlpsvc) listens on 10.88.0.2:8788 beside the Dashboard's 127.0.0.1:8788. A listener bound
# to another specific address does not hold the Dashboard's bind; loopback and wildcard ones do (and so do rows that name no address).
function Get-DashboardListen{@(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue|Where-Object{-not $_.LocalAddress -or $_.LocalAddress -in '127.0.0.1','::1','0.0.0.0','::'})}
function Now8{[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')}
function Invoke-Child([string]$file,[string[]]$arguments,[string]$stdout,[string]$stderr){
  $p=Start-Process -FilePath $ps -ArgumentList (@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$file+'"'))+$arguments) -NoNewWindow -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  return $p.ExitCode
}
function Get-Url([string]$rel){
  $r=$rel -replace '\\','/'
  if($r -like 'ops/ro-stack/dashboard/*'){return '/'+$r.Substring('ops/ro-stack/dashboard/'.Length)}
  if($r -like 'public/ro/*'){return '/'+$r.Substring('public/'.Length)}   # server serves /ro/<x> from public/ro/<x>; other public/ files are not served
  return $null
}
function Get-BackendLoaded{
  # Names of dashboard\ modules node loads at start: imported from ops\ro-stack\**\*.mjs outside dashboard\, then
  # transitively from those modules. Heuristic (string scan); -RestartDashboard overrides.
  $dash=Normalize-DeployPath (Join-Path $opsRoot 'dashboard')
  $loaded=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  foreach($f in Get-ChildItem -LiteralPath $opsRoot -Recurse -Filter *.mjs -File|Where-Object{-not (Test-DeployPathWithin $dash (Normalize-DeployPath $_.FullName)) -and $_.FullName -notmatch '\\(tests|node_modules)\\'}){
    foreach($m in [regex]::Matches([IO.File]::ReadAllText($f.FullName),'\./dashboard/([\w./-]+\.(?:mjs|json|js))')){[void]$loaded.Add($m.Groups[1].Value.Replace('/','\'))}
  }
  $queue=[Collections.Generic.Queue[string]]::new([string[]]@($loaded))
  while($queue.Count){
    $p=Normalize-DeployPath (Join-Path $dash $queue.Dequeue())
    if(-not (Test-Path -LiteralPath $p -PathType Leaf) -or $p -notlike '*.mjs'){continue}
    $base=Split-Path -Parent $p
    foreach($m in [regex]::Matches([IO.File]::ReadAllText($p),'[''"](\.{1,2}/[\w./-]+\.(?:mjs|js|json))[''"]')){
      $full=(Normalize-DeployPath (Join-Path $base $m.Groups[1].Value))
      $r=Get-DeployRelativePath $dash $full;if($r -and $loaded.Add($r)){$queue.Enqueue($r)}
    }
  }
  return @($loaded)
}

# ------------------------------------------------------------------ plan (both modes)
function Get-Plan{
  . (Join-Path $here 'paths.ps1')
  if($null -eq $allowedExt){$script:allowedExt=@((Get-Content -LiteralPath (Join-Path $here 'allowed-ext.json') -Raw|ConvertFrom-Json))}
  function Get-ServiceMediaFiles([string]$candidate,[string[]]$removed){
    $resolver=Join-Path $here '..\dashboard\service-media-list.mjs'
    $mediaArgs=@('--repo-root',$ProductionRoot,'--overlay-root',$candidate)
    foreach($path in $removed){$mediaArgs+=@('--removed-path',$path)}
    $previousErrorAction=$ErrorActionPreference
    try{
      $ErrorActionPreference='Continue'
      $raw=& node $resolver @mediaArgs 2>&1
      $code=$LASTEXITCODE
    }finally{$ErrorActionPreference=$previousErrorAction}
    if($code -ne 0){throw "SERVICE_MEDIA_MANIFEST_INVALID($($raw -join '; '))"}
    foreach($file in (($raw -join "`n")|ConvertFrom-Json)){[string]$file}
  }
  $blockers=@();$uncertain=@();$files=[Collections.Generic.List[object]]::new()
  $prodFull=(Normalize-DeployPath $ProductionRoot)
  $cand=if(Test-Path -LiteralPath $CandidateDir -PathType Container){Normalize-DeployPath $CandidateDir}else{$null}
  if(-not $cand){$blockers+='CANDIDATE_DIR_MISSING'}
  elseif(Test-DeployPathWithin $prodFull $cand -AllowSame){$blockers+='CANDIDATE_MUST_NOT_LIVE_UNDER_PROD'}
  if(-not $SourceCommit){$blockers+='NO_SOURCE_COMMIT(-SourceCommit <full 40-hex commit> is required; record.json must name the source)'}
  $base=$null
  if($BaseManifest){try{$base=Get-Content -LiteralPath $BaseManifest -Raw|ConvertFrom-Json}catch{$blockers+='BASE_MANIFEST_UNREADABLE'}}
  else{$uncertain+='no -BaseManifest: cannot prove each candidate was made from PROD''s current copy (PROD + only this item); compare the dry-run prod_sha256 values with the hashes the patch was applied to before executing'}
  $dependencies=$null
  if($cand -and ((Test-Path -LiteralPath (Join-Path $cand 'package.json')) -or (Test-Path -LiteralPath (Join-Path $cand 'package-lock.json')))){
    try{$dependencies=Invoke-Dependencies 'plan'}catch{$blockers+="DEPENDENCY_PLAN_FAILED($($_.Exception.Message))"}
  }
  $backendLoaded=@(Get-BackendLoaded)
  $entries=[Collections.Generic.List[object]]::new()
  if($cand){foreach($f in Get-ChildItem -LiteralPath $cand -Recurse -File){
    $src=Normalize-DeployPath $f.FullName
    $rel=Get-DeployRelativePath $cand $src
    $full=Normalize-DeployPath (Join-Path $ProductionRoot $rel)
    if(Test-DeployPathWithin $prodFull $full){$rel=Get-DeployRelativePath $prodFull $full}
    $entries.Add([ordered]@{rel=$rel;target=$full;src=$src;action='put'})
  }}
  foreach($r in $RemovePaths){
    $rel=$r.Replace('/','\').TrimStart('\')
    $full=(Normalize-DeployPath (Join-Path $ProductionRoot $rel))
    if(Test-DeployPathWithin $prodFull $full){$rel=Get-DeployRelativePath $prodFull $full}
    $entries.Add([ordered]@{rel=$rel;target=$full;src=$null;action='delete'})
  }
  if(-not $entries.Count){$blockers+='EMPTY_ITEM(no files)'}
  $voiceFiles=@{}
  if($cand -and $NpcVoiceInventory){
    $raw=& node (Join-Path $here 'npc-voice-release.mjs') $cand $NpcVoiceInventory $NpcVoiceInventorySha
    if($LASTEXITCODE -ne 0){throw 'NPC_VOICE_RELEASE_INVALID'}
    $verified=$raw|ConvertFrom-Json
    foreach($file in $verified.PSObject.Properties){$voiceFiles[$file.Name]=$file.Value}
  }
  $voiceFound=0
  $serviceMediaFiles=@()
  if($cand){
    try{$serviceMediaFiles=@(Get-ServiceMediaFiles $cand @($entries|Where-Object{$_.action -eq 'delete'}|ForEach-Object{$_.rel}))}
    catch{$blockers+=$_.Exception.Message}
  }
  # Read-only sealing check: resolve PROD + this sparse candidate, never generate on PROD.
  # Both dry-run and execute call Get-Plan, so a missing/stale generated page blocks the swap.
  if($cand -and @($entries|Where-Object{$_.rel -like 'ops\ro-stack\dashboard\*'}).Count){
    $generator=Join-Path $here '..\..\..\scripts\gen-dashboard-asset-versions.mjs'
    if(-not (Test-Path -LiteralPath $generator -PathType Leaf)){$blockers+='ASSET_VERSION_GENERATOR_MISSING'}
    else{
      $assetArgs=@('--repo-root',$ProductionRoot,'--check-candidate',$cand)
      foreach($e in $entries){if($e.action -eq 'delete'){$assetArgs+=@('--removed-path',$e.rel.Replace('\','/'))}}
      $previousErrorAction=$ErrorActionPreference
      try{
        $ErrorActionPreference='Continue' # Windows PowerShell treats native stderr as an error record.
        $assetCheck=& node $generator @assetArgs 2>&1
        $assetExit=$LASTEXITCODE
      }finally{$ErrorActionPreference=$previousErrorAction}
      if($assetExit -ne 0){$blockers+="ASSET_VERSIONS_NOT_SEALED($($assetCheck -join '; '))"}
    }
  }
  # Validate the exact final publication policy against PROD + this item (private assets included), before any swap.
  $policyRel='ops\ro-stack\dashboard-static-files.mjs'
  $policy=Join-Path $ProductionRoot $policyRel
  if($cand -and (Test-Path -LiteralPath (Join-Path $cand $policyRel))){$policy=Join-Path $cand $policyRel}
  if($cand -and ((Test-Path -LiteralPath $policy) -or @($entries|Where-Object{$_.rel -eq $policyRel}).Count)){
    $presence=Join-Path $here '..\..\..\scripts\check-dashboard-static-presence.mjs'
    if(-not (Test-Path -LiteralPath $presence -PathType Leaf)){$blockers+='STATIC_PRESENCE_CHECKER_MISSING'}
    elseif(@($entries|Where-Object{$_.rel -eq $policyRel -and $_.action -eq 'delete'}).Count){$blockers+='STATIC_PUBLICATION_POLICY_REMOVED'}
    else{
      $presenceArgs=@('--web-root',(Join-Path $ProductionRoot 'ops\ro-stack\dashboard'),'--repo-root',$ProductionRoot,'--overlay-root',$cand,'--publication-module',$policy)
      foreach($e in $entries){if($e.action -eq 'delete'){$presenceArgs+=@('--removed-path',$e.rel.Replace('\','/'))}}
      $previousErrorAction=$ErrorActionPreference
      try{
        $ErrorActionPreference='Continue'
        $presenceCheck=& node $presence @presenceArgs 2>&1
        $presenceExit=$LASTEXITCODE
      }finally{$ErrorActionPreference=$previousErrorAction}
      if($presenceExit -ne 0){$blockers+="STATIC_PUBLICATION_MISSING($($presenceCheck -join '; '))"}
    }
  }
  # Legacy static/backend items need no new policy read; classify only the added docs/launcher boundary.
  $runtimeEntries=@($entries|Where-Object{$_.rel -like 'docs\*' -or [IO.Path]::GetExtension($_.rel) -eq '.ps1'})
  $runtimeClasses=[pscustomobject]@{}
  if($runtimeEntries.Count){
    $runtimeRaw=& node --max-old-space-size=512 (Join-Path $here 'runtime-scope.mjs') @($runtimeEntries|ForEach-Object{$_.rel})
    if($LASTEXITCODE -ne 0){throw 'RUNTIME_SCOPE_CLASSIFICATION_FAILED'}
    $runtimeClasses=($runtimeRaw -join "`n")|ConvertFrom-Json
  }
  $restart=[bool]($RestartDashboard -or $dependencies.changed)
  foreach($e in $entries){
    $rel=$e.rel
    $target=$e.target
    $ok=Test-DeployPathWithin $prodFull $target
    $voicePath=$rel.Replace('\','/')
    $voiceFile=$e.action -eq 'put' -and $voiceFiles.ContainsKey($voicePath)
    $privateVoice=$voiceFile -and $voicePath.StartsWith('.local/')
    $runtimeClass=$runtimeClasses.PSObject.Properties[$rel.Replace('\','/').ToLower()].Value
    $scope=if($privateVoice){'npc_voice_runtime'}elseif($runtimeClass -in 'runtime_doc','launcher','ops_lifecycle'){$runtimeClass}elseif($rel -in @('package.json','package-lock.json')){'dependency_manifest'}elseif($rel -like 'ops\ro-stack\dashboard\*'){'static_or_module'}elseif($rel -like 'public\*'){'static'}elseif($rel -like 'ops\ro-stack\*'){'backend'}else{'out_of_scope'}
    if(-not $ok -or $scope -eq 'out_of_scope'){$blockers+="OUT_OF_ITEM_SCOPE($rel) - only ops\ro-stack\** (dashboard backend/static) and public\** belong to #211";continue}
    if(-not $privateVoice -and $rel -match '(^|\\)(\.local|deploy-backups|node_modules)(\\|$)'){$blockers+="FORBIDDEN_PATH($rel)";continue}
    $ext=[IO.Path]::GetExtension($rel).ToLower()
    $mediaExt=$ext -in '.mp4','.mp3','.wav','.m4a'
    $listedMedia=$serviceMediaFiles -contains ($rel.Replace('\','/'))
    if(-not $voiceFile -and $scope -notin 'launcher','ops_lifecycle'){
      if($e.action -eq 'put' -and [IO.Path]::GetExtension($rel).ToLower() -notin $allowedExt){$blockers+="FILE_TYPE_NOT_IN_211_SCOPE($rel) - .ps1/.psd1/.exe/... are separate items"}
      elseif($e.action -eq 'put' -and $mediaExt -and -not $listedMedia){$blockers+="FILE_TYPE_NOT_IN_211_SCOPE($rel) - media must be on the service-media list"}
    }
    $loadedHere=$scope -in 'backend','runtime_doc','launcher','npc_voice_runtime' -or ($scope -eq 'static_or_module' -and $backendLoaded -contains $rel.Substring('ops\ro-stack\dashboard\'.Length))
    if($loadedHere){$restart=$true}
    $prodSha=Sha $target
    $newSha=if($e.action -eq 'put'){Sha $e.src}else{'ABSENT'}
    if($voiceFile){
      $voiceFound++
      if($voiceFiles[$voicePath] -ne $newSha){$blockers+="NPC_VOICE_CHANGED_AFTER_VALIDATION($rel)"}
    }
    $act=if($e.action -eq 'delete'){if($prodSha -eq 'ABSENT'){$blockers+="DELETE_TARGET_ABSENT($rel)"};'delete'}elseif($prodSha -eq 'ABSENT'){'add'}else{'modify'}
    if($scope -eq 'dependency_manifest' -and $e.action -eq 'delete'){$blockers+="DEPENDENCY_MANIFEST_CANNOT_BE_DELETED($rel)"}
    if($scope -eq 'ops_lifecycle' -and $e.action -eq 'put'){
      if((Test-BareLineFeed $e.src) -ne (Test-BareLineFeed $target)){$blockers+="OPS_LINE_ENDINGS_DIFFER($rel) - keep PROD's line endings (PROD and new ops scripts are CRLF)"}
      $syntax=Get-OpsScriptSyntaxError $e.src;if($syntax){$blockers+="OPS_SCRIPT_SYNTAX($rel $syntax)"}
    }
    if($act -eq 'modify' -and $prodSha -eq $newSha){
      if($scope -eq 'dependency_manifest' -and -not $dependencies.changed){continue}
      if($scope -ne 'dependency_manifest'){$blockers+="UNCHANGED($rel) - drop it from the item"}
    }
    if($base){
      $want=$base.PSObject.Properties[$rel.Replace('\','/')];if(-not $want){$want=$base.PSObject.Properties[$rel]}
      if(-not $want){$blockers+="NOT_IN_BASE_MANIFEST($rel)"}elseif(([string]$want.Value).ToUpper() -ne $prodSha){$blockers+="PROD_DRIFTED_SINCE_PATCH_BASE($rel prod=$prodSha base=$($want.Value))"}
    }
    $files.Add([ordered]@{rel=$rel;target=$target;scope=$scope;action=$act;prod_sha256=$prodSha;candidate=$e.src;candidate_sha256=$newSha;url=Get-Url $rel;loaded_by_node_at_start=$loadedHere;backup=if($prodSha -ne 'ABSENT'){Normalize-DeployPath (Join-Path $backupRoot "prev\$rel")}else{'ABSENT'}})
  }
  if($voiceFound -ne $voiceFiles.Count){$blockers+='NPC_VOICE_RELEASE_INCOMPLETE'}
  if(Test-Path -LiteralPath $backupRoot){$blockers+='BACKUP_DIR_ALREADY_EXISTS(pick a new DeployId)'}
  # ops_lifecycle (RUNBOOK "ops 項"): its own item, against hashes measured on PROD, never during a lifecycle job.
  $ops=@($files|Where-Object{$_.scope -eq 'ops_lifecycle'})
  if($ops.Count){
    $other=@($files|Where-Object{$_.scope -ne 'ops_lifecycle'}|ForEach-Object{$_.rel})
    if($other.Count){$blockers+="OPS_ITEM_MIXED($($other -join ', ')) - ops scripts are their own item (no Dashboard restart)"}
    if(-not $BaseManifest){$blockers+='OPS_BASE_MANIFEST_REQUIRED - give -BaseManifest with the hashes measured on PROD'}
    if($RestartDashboard){$blockers+='OPS_RESTART_DASHBOARD_REFUSED - an ops item never restarts the Dashboard; drop -RestartDashboard'}
    if($mode -eq 'DRY_RUN'){$probe=Get-OpsLifecycleDryRunFindings;$blockers+=$probe.blockers;$uncertain+=$probe.uncertain}
  }
  # Validate the resulting dashboard, including untouched live dependencies.
  if($cand -and -not $FixtureRoot -and !$blockers.Count -and
      ($files.rel -match '^ops[\\/]ro-stack[\\/]dashboard[\\/](index\.html|app\.js|hunt-settings[^\\/]*|odin-eye-post\.js|panel-subtabs\.js)$')){
    try{
      $suite=Join-Path $here 'check-hunt-release.mjs'
      $report=& node --no-warnings --experimental-vm-modules $suite (Join-Path $opsRoot 'dashboard') (Join-Path $cand 'ops/ro-stack/dashboard') 2>&1
      if($LASTEXITCODE -ne 0){$blockers+='HUNT_SETTINGS_REGRESSION';L ($report -join "`n")}
    }catch{$blockers+='HUNT_SETTINGS_CHECK_FAILED'}
  }
  if($restart -and -not $FixtureRoot){
    if(-not (Test-Path -LiteralPath $service)){$blockers+='DASHBOARD_SERVICE_PS1_MISSING'}
    try{$t=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop;$a=@($t.Actions)[0]
      if("$($a.Arguments)" -notmatch 'dashboard-service\.ps1"?\s+start'){$blockers+='DASHBOARD_TASK_NOT_DASHBOARD_SERVICE_START'}
    }catch{$blockers+='DASHBOARD_TASK_MISSING'}
    $uncertain+='dashboard restart: players lose the page/SSE for the restart window (~10-30 s); the restart uses dashboard-service.ps1 stop (its own Stop-Process of the owned node) and Start-ScheduledTask GhostIslandRO-CanonicalDashboard'
  }elseif($ops.Count){$uncertain+='ops_lifecycle: no Dashboard restart; each script takes effect at its next start'}
  else{$uncertain+='static-only: no restart; browsers pick up new bytes on next load (check ?v= cache-bust tokens in index.html if a file is long-cached)'}
  $listen=@(if(-not $FixtureRoot){Get-DashboardListen})
  return [ordered]@{
    item='Web PR #211 (ghost-island-production) dashboard';deploy_id=$DeployId;mode=$mode;time_taiwan=Now8
    uncertain=$uncertain;blockers=$blockers;source_commit=$SourceCommit;candidate_dir=$cand;base_manifest=$BaseManifest
    restart_dashboard=$restart;files=$files.ToArray();npc_voice_inventory_sha=$NpcVoiceInventorySha;dependencies=$dependencies;fixture_root=$FixtureRoot
    dashboard_process=if($listen.Count){$p=Get-CimInstance Win32_Process -Filter "ProcessId=$($listen[0].OwningProcess)";[ordered]@{pid=[int]$p.ProcessId;session=[int]$p.SessionId;start=([datetime]$p.CreationDate).ToString('o');command_line=$p.CommandLine}}else{$null}
    backup_root=$backupRoot
    restart_command=if($restart){"powershell -NoProfile -File `"$service`" stop ; (wait task Ready) ; Start-ScheduledTask -TaskName $taskName"}else{'none (static only)'}
  }
}

if(-not $Worker){
  $plan=Get-Plan
  if($mode -eq 'DRY_RUN'){
    if($FixtureRoot){$plan.dryrun_verify='FILESYSTEM_ONLY_RUNTIME_NOT_CHECKED'}else{
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-dryrun" -OutFile (Join-Path $run 'dryrun-version.json')|Out-Null
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-dryrun" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'dryrun-verify.json')|Out-Null
    $dv=Get-Content -LiteralPath (Join-Path $run 'dryrun-verify.json') -Raw|ConvertFrom-Json
    $plan.dryrun_verify=$dv.result
    # The worker requires verify PASS before touching anything; surface it now so -Execute refuses early.
    if($dv.result -ne 'PASS'){$plan.blockers=@($plan.blockers)+"VERIFY_NOT_PASS_NOW($(@($dv.not_pass) -join ','); see dryrun-verify.json)"}
    }
    Save 'plan.json' $plan
    foreach($action in $plan.dependencies.actions){L "dependencies -> $action"}
    L "DRY RUN ONLY - nothing written to PROD, nothing restarted. plan=$planPath"
    foreach($f in $plan.files){L "$($f.action) $($f.rel)  prod=$($f.prod_sha256) -> $($f.candidate_sha256)  url=$($f.url) node_load=$($f.loaded_by_node_at_start)"}
    L "would back up -> $backupRoot\prev\<rel>"
    L "restart      -> $($plan.restart_command)"
    L "verify now   -> $($plan.dryrun_verify)"
    foreach($u in $plan.uncertain){L "UNCERTAIN: $u"}
    foreach($b in $plan.blockers){L "BLOCKER: $b"}
    L "To execute: .\deploy-211.ps1 -DeployId $DeployId -CandidateDir `"$CandidateDir`" -SourceCommit $SourceCommit -Execute"
    if($plan.blockers.Count){exit 2}else{exit 0}
  }
  if(-not (Test-Path -LiteralPath $planPath)){L 'REFUSED: no dry-run plan for this DeployId. Run without -Execute first.';exit 3}
  $old=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($old.mode -ne 'DRY_RUN'){L 'REFUSED: plan.json is not a dry-run plan.';exit 3}
  if(@($old.blockers).Count){L "REFUSED: dry-run plan has blockers: $(@($old.blockers) -join '; ')";exit 3}
  if($plan.blockers.Count){L "REFUSED: blockers now: $($plan.blockers -join '; ')";exit 3}
  $a=(@($old.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)|$($_.candidate_sha256)"}|Sort-Object) -join ';'
  $b=(@($plan.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)|$($_.candidate_sha256)"}|Sort-Object) -join ';'
  if($a -ne $b){L 'REFUSED: file list or hashes changed since the dry run.';exit 3}
  if([string]$old.npc_voice_inventory_sha -ne [string]$NpcVoiceInventorySha){throw 'NPC_VOICE_INVENTORY_CHANGED_SINCE_DRY_RUN'}
  Assert-DependencyPlan $old $plan
  if($old.fixture_root -ne $FixtureRoot){throw 'TARGET_KIND_CHANGED_SINCE_DRY_RUN'}
  $args2=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-DeployId',$DeployId,'-CandidateDir',"`"$($plan.candidate_dir)`"",'-SourceCommit',$SourceCommit,'-Execute','-Worker','-ExpectedActive',$ExpectedActive,'-VerifyTimeoutSeconds',$VerifyTimeoutSeconds,'-Origin',$Origin,'-ProductionRoot',"`"$ProductionRoot`"",'-RunRoot',"`"$RunRoot`"")
  if($BaseManifest){$args2+=@('-BaseManifest',"`"$BaseManifest`"")}
  if($StoragePlan){$args2+=@('-StoragePlan',"`"$StoragePlan`"")}
  if($NpcVoiceInventory){$args2+=@('-NpcVoiceInventory',"`"$NpcVoiceInventory`"",'-NpcVoiceInventorySha',$NpcVoiceInventorySha)}
  if($RemovePaths.Count){$args2+=@('-RemovePaths',('"'+($RemovePaths -join ',')+'"'))}
  if($RestartDashboard){$args2+='-RestartDashboard'}
  try{
    $notice=Get-Item -LiteralPath (Join-Path $run 'player-notice.approved.json') -ErrorAction Stop
    if($notice.Length -le 2048 -and $notice.LastWriteTimeUtc -gt (Get-Item -LiteralPath $planPath).LastWriteTimeUtc){
      $args2+=@('-NoticeHash',(Get-FileHash -LiteralPath $notice.FullName -Algorithm SHA256 -ErrorAction Stop).Hash)
    }
  }catch{}
  if($FixtureRoot){
    $args2+=@('-FixtureRoot',('"'+$FixtureRoot+'"'))
    & $ps @($args2|ForEach-Object{([string]$_).Trim('"')})
    exit $LASTEXITCODE
  }
  $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=("`"$ps`" "+($args2 -join ' '));CurrentDirectory=$here;ProcessStartupInformation=$si}
  if($r.ReturnValue -ne 0){L "DETACH_FAILED rv=$($r.ReturnValue)";exit 4}
  Set-Content -LiteralPath (Join-Path $run 'worker.pid') -Value $r.ProcessId
  L "DETACHED worker pid=$($r.ProcessId). Progress: $(Join-Path $run 'deploy.log'); result: $(Join-Path $run 'result.json')"
  exit 0
}

# ------------------------------------------------------------------ worker helpers
function Stop-DashboardViaService([string]$tag){
  # Preserve stop-attempt ownership for every runtime transaction, including launcher changes.
  $old=@(Get-DashboardListen)|Select-Object -First 1 -ExpandProperty OwningProcess
  $info=[ordered]@{old_pid=$old;stop_at=Now8;confirmed=$false}
  $script:stopped=$info # Preserve ownership even if stop confirmation throws.
  # A failed launcher cannot stop itself. Once both OS probes prove quiescence,
  # restore its verified predecessor without executing the broken candidate.
  if(-not $old -and (Get-ScheduledTask -TaskName $taskName).State -eq 'Ready'){
    $info.confirmed=$true;$info.stop_exit=0;return $info
  }
  $code=Invoke-Child $service @('stop') (Join-Path $run "$tag-stop.out.txt") (Join-Path $run "$tag-stop.err.txt")
  $info.stop_exit=$code
  if($code -ne 0){throw "DASHBOARD_STOP_FAILED(exit $code)"}
  $deadline=(Get-Date).AddSeconds(30)
  while(@(Get-DashboardListen).Count -and (Get-Date) -lt $deadline){Start-Sleep -Milliseconds 500}
  if(@(Get-DashboardListen).Count){throw 'DASHBOARD_PORT_NOT_RELEASED'}
  while((Get-ScheduledTask -TaskName $taskName).State -ne 'Ready' -and (Get-Date) -lt $deadline){Start-Sleep -Milliseconds 500}
  if((Get-ScheduledTask -TaskName $taskName).State -ne 'Ready'){throw 'DASHBOARD_TASK_NOT_READY(IgnoreNew would drop the start)'}
  $info.confirmed=$true
  return $info
}
function Restart-DashboardViaService([string]$tag,$stopped=$null){
  $info=if($stopped){$stopped}else{Stop-DashboardViaService $tag}
  $old=$info.old_pid
  Start-ScheduledTask -TaskName $taskName
  $info.start_at=Now8
  $deadline=(Get-Date).AddSeconds(60);$new=$null
  do{
    Start-Sleep -Seconds 1
    $l=@(Get-DashboardListen)
    if($l.Count -and [int]$l[0].OwningProcess -ne [int]$old){
      try{$h=Invoke-WebRequest -UseBasicParsing -Uri "$Origin/api/health" -TimeoutSec 5;if([int]$h.StatusCode -eq 200){$new=[int]$l[0].OwningProcess}}catch{}
    }
  }while(-not $new -and (Get-Date) -lt $deadline)
  $info.new_pid=$new;$info.ready_at=Now8
  return $info
}
function Restore-Files($list,[string]$why){
  # Put back every listed file from the backup; delete ones that did not exist before. Returns per-file outcome.
  $out=@()
  foreach($f in $list){
    try{
      if($f.prod_sha256 -eq 'ABSENT'){if(Test-Path -LiteralPath $f.target){Remove-Item -LiteralPath $f.target -Force};$out+="$($f.rel)=removed"}
      else{
        $tmp=Normalize-DeployPath "$($f.target).g211restore.tmp";Copy-Item -LiteralPath $f.backup -Destination $tmp -Force
        if((Sha $tmp) -ne $f.prod_sha256){Remove-Item -LiteralPath $tmp -Force;throw 'BACKUP_HASH_MISMATCH'}
        Move-Item -LiteralPath $tmp -Destination $f.target -Force;$out+="$($f.rel)=restored"
      }
      if((Sha $f.target) -ne $f.prod_sha256){throw 'RESTORED_HASH_MISMATCH'}
    }catch{$out+="$($f.rel)=RESTORE_FAILED($($_.Exception.Message))"}
  }
  L "restore ($why): $($out -join ', ')"
  return $out
}

# ------------------------------------------------------------------ worker (detached, -Execute)
$lock=[IO.File]::Open((Join-Path $run 'worker.lock'),'CreateNew','Write','None')
$result=[ordered]@{deploy_id=$DeployId;item='Web PR #211 dashboard';source_commit=$SourceCommit;status='STARTED';uncertain=@();stages=[ordered]@{}}
$dependencyTouched=$false;$stopped=$null;$swapStarted=$false;$restartAttempted=$false;$opsLock=$null
try{
  $plan=Get-Plan
  $result.uncertain=$plan.uncertain
  if($plan.blockers.Count){throw "BLOCKED: $($plan.blockers -join '; ')"}
  $dry=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($dry.mode -ne 'DRY_RUN' -or @($dry.blockers).Count){throw 'DEPLOY_DRY_RUN_REQUIRED'}
  $a=(@($dry.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)|$($_.candidate_sha256)"}|Sort-Object) -join ';'
  $b=(@($plan.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)|$($_.candidate_sha256)"}|Sort-Object) -join ';'
  if($a -ne $b){throw 'HASH_CHANGED_SINCE_DRY_RUN'}
  if([string]$dry.npc_voice_inventory_sha -ne [string]$NpcVoiceInventorySha){throw 'NPC_VOICE_INVENTORY_CHANGED_SINCE_DRY_RUN'}
  Assert-DependencyPlan $dry $plan
  if($dry.fixture_root -ne $FixtureRoot){throw 'TARGET_KIND_CHANGED_SINCE_DRY_RUN'}

  if(-not $FixtureRoot){
  L 'record-version before'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-before" -OutFile (Join-Path $run 'version-before.json')|Out-Null
  L 'verify before'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-before" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'verify-before.json')|Out-Null
  $vb=Get-Content -LiteralPath (Join-Path $run 'verify-before.json') -Raw|ConvertFrom-Json
  $result.stages.verify_before=$vb.result
  if($vb.result -ne 'PASS'){throw "PRE_VERIFY_NOT_PASS($(@($vb.not_pass) -join ','))  - nothing touched"}

  }
  if($plan.restart_dashboard -and -not $FixtureRoot){$stopped=Stop-DashboardViaService 'runtime-stop';$result.stages.dependency_stop=$stopped}
  $opsFiles=@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle'})
  if($opsFiles.Count){Enter-OpsLifecycleSwap $result;L 'lifecycle.lock held'}
  L "backup listed files -> $backupRoot\prev"
  $absent=@()
  foreach($f in $plan.files){
    if($f.prod_sha256 -eq 'ABSENT'){$absent+=$f.rel;continue}
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $f.backup)|Out-Null
    Copy-Item -LiteralPath $f.target -Destination $f.backup
    if((Sha $f.backup) -ne $f.prod_sha256){throw "BACKUP_HASH_MISMATCH($($f.rel)) - nothing swapped"}
  }
  New-Item -ItemType Directory -Force -Path $backupRoot|Out-Null
  Set-Content -LiteralPath (Join-Path $backupRoot 'ABSENT.txt') -Encoding utf8 -Value $(if($absent.Count){$absent}else{'(none)'})
  $result.stages.dependency_backup=Invoke-Dependencies 'backup'
  $result.stages.backup=[ordered]@{root=$backupRoot;absent_before=$absent}
  Save 'record.json' ([ordered]@{deploy_id=$DeployId;item=$result.item;source_commit=$SourceCommit;restart_dashboard=$plan.restart_dashboard;dependencies=$plan.dependencies;fixture_root=$FixtureRoot;files=@($plan.files|ForEach-Object{[ordered]@{rel=$_.rel;target=$_.target;scope=$_.scope;action=$_.action;prev_sha256=$_.prod_sha256;new_sha256=$_.candidate_sha256;backup=$_.backup;url=$_.url}})})

  L 'swap'
  $result.stages.swap_started=Now8
  $swapStarted=$true
  try{
    foreach($f in $plan.files){
      if($f.action -eq 'delete'){Remove-Item -LiteralPath $f.target -Force;continue}
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $f.target)|Out-Null
      $tmp=Normalize-DeployPath "$($f.target).g211deploy.tmp";Copy-Item -LiteralPath $f.candidate -Destination $tmp -Force
      if((Sha $tmp) -ne $f.candidate_sha256){Remove-Item -LiteralPath $tmp -Force;throw "CANDIDATE_HASH_MISMATCH($($f.rel))"}
      Move-Item -LiteralPath $tmp -Destination $f.target -Force
      if((Sha $f.target) -ne $f.candidate_sha256){throw "SWAP_HASH_MISMATCH($($f.rel))"}
    }
    foreach($f in $opsFiles){if($f.action -ne 'delete'){$syntax=Get-OpsScriptSyntaxError $f.target;if($syntax){throw "OPS_SCRIPT_SYNTAX_AFTER_SWAP($($f.rel) $syntax)"}}}
    if($plan.dependencies.changed){$dependencyTouched=$true;$result.stages.dependency_swap=Invoke-Dependencies 'apply'}
  }catch{
    $result.status='FAILED_SWAP_RESTORED';throw
  }
  $result.stages.swap_done=Now8
  L "swapped $($plan.files.Count) file(s)"

  if($FixtureRoot){$result.status='DEPLOYED_FILESYSTEM_VERIFIED';return}
  if($plan.restart_dashboard){
    L 'dashboard restart (dashboard-service.ps1 stop -> Start-ScheduledTask)'
    $rs=$null
    $restartAttempted=$true
    try{$rs=Restart-DashboardViaService 'restart' $stopped}catch{$rs=[ordered]@{error=$_.Exception.Message}}
    $result.stages.restart=$rs
    L "restart: old=$($rs.old_pid) new=$($rs.new_pid) error=$($rs.error)"
    $envRes=$null
    if($rs.new_pid){
      $o=Join-Path $run 'env-check.out.json';$e=Join-Path $run 'env-check.err.txt'
      $code=Invoke-Child $envCheck @('-TargetPid',$rs.new_pid) $o $e
      try{$envRes=Get-Content -LiteralPath $o -Raw|ConvertFrom-Json}catch{}
      $result.stages.environment=[ordered]@{exit=$code;status=if($envRes){$envRes.status}else{$null};missing=if($envRes){$envRes.missing}else{$null};error=if($envRes){$envRes.error}else{'NO_OUTPUT'}}
      L "required environment names: $($result.stages.environment.status) missing=$(@($result.stages.environment.missing) -join ',')"
    }
    if(-not $rs.new_pid -or -not $envRes -or $envRes.status -ne 'PASS'){
      # single-item-deploy-v2: service will not start, or a required name is missing => FAILED, restore this item.
      $result.status=if(-not $rs.new_pid){'FAILED_DASHBOARD_NOT_UP'}else{'FAILED_REQUIRED_ENVIRONMENT'}
      throw $result.status
    }
  }

  # What the browser now receives for each changed static file (served bytes vs candidate bytes).
  $served=[ordered]@{}
  foreach($f in $plan.files){
    if(-not $f.url -or $f.action -eq 'delete'){continue}
    try{$x=Invoke-WebRequest -UseBasicParsing -Uri ($Origin+$f.url) -TimeoutSec 10;$s=BytesSha $x.RawContentStream.ToArray();$served[$f.url]=[ordered]@{status=[int]$x.StatusCode;sha256=$s;matches_candidate=($s -eq $f.candidate_sha256)}}
    catch{$served[$f.url]=[ordered]@{status='ERROR';error=$_.Exception.Message}}
  }
  $result.stages.served=$served

  L 'verify after (polled)'
  $deadline=(Get-Date).AddSeconds($VerifyTimeoutSeconds)
  do{
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-after" -ExpectedActive $ExpectedActive -BaselineFile (Join-Path $run 'verify-before.json') -OutFile (Join-Path $run 'verify-after.json')|Out-Null
    $va=Get-Content -LiteralPath (Join-Path $run 'verify-after.json') -Raw|ConvertFrom-Json
    if($va.result -eq 'PASS'){break}
    Start-Sleep -Seconds 10
  }while((Get-Date) -lt $deadline)
  $result.stages.verify_after=[ordered]@{result=$va.result;not_pass=$va.not_pass}
  L "verify after: $($va.result) $(@($va.not_pass) -join ',')"
  if($va.result -ne 'PASS'){$result.status='FAILED_POST_VERIFY';throw 'POST_VERIFY_NOT_PASS'}
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-after" -Origin $Origin -ProductionRoot $ProductionRoot -OutFile (Join-Path $run 'version-after.json')|Out-Null
  $recorded=$null;try{$recorded=Get-Content -LiteralPath (Join-Path $run 'version-after.json') -Raw|ConvertFrom-Json}catch{}
  $result.stages.served_channels=if($recorded){$recorded.served}else{$null}
  # Served-channel result is a WARN only (known false reds: admin channel, hand-written ?v= aliases); byte proof is prod-eq.
  if(-not $recorded -or $recorded.served_ok -ne $true){$w='WARN_SERVED_CHANNELS: see stages.served_channels (not a failure; verify bytes with prod-eq)';$result.uncertain=@($result.uncertain)+$w;L $w}
  # Boot segment of the running map log: a fail-soft startup warning (*_SCHEMA_UNAVAILABLE ...) is a WARN (tools assist, never block).
  $bootJson=$null;try{$bootJson=(& node --max-old-space-size=256 (Join-Path $here 'boot-log-check.mjs') $ProductionRoot|ConvertFrom-Json)}catch{}
  $result.stages.boot_log=$bootJson
  if(-not $bootJson -or $bootJson.ok -ne $true){$w="WARN_BOOT_LOG: $(@($bootJson.findings|ForEach-Object{$_.text}) -join ' | ') $($bootJson.reason) (check by hand per DEPLOY-CHECKLIST 2; not a failure)";$result.uncertain=@($result.uncertain)+$w;L $w}
  $result.status='DEPLOYED_VERIFIED'
  $stopped=$null
}catch{
  $result.status=if($result.status -eq 'STARTED'){'STOPPED'}else{$result.status};$result.error=$_.Exception.Message;L "ERROR $($_.Exception.Message)"
  try{
    if($swapStarted){
      if($plan.restart_dashboard -and -not $FixtureRoot -and ($restartAttempted -or -not $stopped.confirmed)){$stopped=Stop-DashboardViaService 'failure-restore-stop'}
      $restored=@(Restore-Files $plan.files 'failed runtime transaction')
      $result.stages.partial_restore=$restored
      if($dependencyTouched){$result.stages.dependency_restore=Invoke-Dependencies 'restore'}
      if(@($restored|Where-Object{$_ -like '*RESTORE_FAILED*'}).Count){throw 'FILE_RESTORE_INCOMPLETE'}
      foreach($f in $plan.files){if((Sha $f.target) -ne $f.prod_sha256){throw 'FILE_GROUP_RESTORE_INCOMPLETE'}}
    }
    if($stopped){
      if(@(Get-DashboardListen).Count -or (Get-ScheduledTask -TaskName $taskName).State -ne 'Ready'){throw 'STOP_FAILED_RESTART_NOT_SAFE'}
      $result.stages.failure_restart=Restart-DashboardViaService 'failure' $stopped
      if(-not $result.stages.failure_restart.new_pid){throw 'RESTORED_DASHBOARD_NOT_UP'}
      $stopped=$null
    }
  }catch{$result.status='FAILED_RESTORE_OR_RESTART';$result.recovery_error=$_.Exception.Message}
}finally{
  $result.finished=Now8
  Save 'result.json' $result
  L "RESULT $($result.status)"
  if($opsLock){$opsLock.Dispose()}
  $lock.Dispose()
}
if($Worker -and $NoticeHash -and -not $FixtureRoot -and $result.status -eq 'DEPLOYED_VERIFIED'){
  try{& (Join-Path $here 'notify-player-release.ps1') -DeployId $DeployId -RunRoot $RunRoot -ProductionRoot $ProductionRoot -Worker -Activated -NoticeHash $NoticeHash -WorkerFinished $result.finished|Out-Null}catch{}
}
if($FixtureRoot -and $result.status -ne 'DEPLOYED_FILESYSTEM_VERIFIED'){exit 2}
