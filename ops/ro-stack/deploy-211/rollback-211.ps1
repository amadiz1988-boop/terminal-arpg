# rollback-211.ps1 - put back the dashboard files that deploy-211.ps1 replaced (Web PR #211 rollback).
#
# SAFE BY DEFAULT: without -Execute this is a DRY RUN. It writes only to <RunRoot>\<DeployId>\ (-RunRoot, outside the repo),
# never to PROD, and runs only read-only probes (record-version.ps1, verify.ps1).
#
#   Dry run :  .\rollback-211.ps1 -DeployId <id of the deploy to undo>
#   Execute :  .\rollback-211.ps1 -DeployId <id> -Execute
#              (refuses unless the rollback dry run for <id> exists, had no blockers, and hashes are unchanged)
#
# Input: runs\<id>\record.json (written by deploy-211 before the swap) and PROD\deploy-backups\<id>\prev\<rel>.
# Every listed file goes back to its pre-deploy bytes; files that were ABSENT before are deleted. Only listed files
# are touched. If the deploy restarted the dashboard, the rollback restarts it the same way
# (dashboard-service.ps1 stop -> wait task Ready -> Start-ScheduledTask GhostIslandRO-CanonicalDashboard) and
# re-checks the required environment names. -Execute relaunches itself DETACHED (hidden) with -Worker.
# Rollback rule (single-item-deploy-v2): only when this item's service is down / cannot start / misses a required
# environment name; a failed monitor is verified first. The backup is kept.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DeployId,
  [switch]$DryRun,
  [switch]$Execute,
  [switch]$Worker,
  [string]$FixtureRoot,
  [Alias('CheckRollback')][switch]$Check,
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
$here=$PSScriptRoot
. (Join-Path $here 'dependencies.ps1')
. (Join-Path $here 'ops-lifecycle.ps1')
if(-not $ProductionRoot){$ProductionRoot=$DefaultProductionRoot}
$ProductionRoot=Normalize-DeployPath $ProductionRoot
$RunRoot=Normalize-DeployPath $RunRoot
$FixtureRoot=Normalize-DeployPath $FixtureRoot
$run=Join-Path $RunRoot $DeployId
$run=Normalize-DeployPath $run
$planPath=Normalize-DeployPath (Join-Path $run 'rollback-plan.json')
$recordPath=Normalize-DeployPath (Join-Path $run 'record.json')
$opsRoot=Normalize-DeployPath (Join-Path $ProductionRoot 'ops\ro-stack')
$service=Normalize-DeployPath (Join-Path $opsRoot 'dashboard-service.ps1')
$envCheck=Normalize-DeployPath (Join-Path $opsRoot 'check-dashboard-environment.ps1')
$taskName='GhostIslandRO-CanonicalDashboard'
$ps=(Get-Command powershell.exe).Source
if($Check -and $Execute){throw 'CHECK_ROLLBACK_IS_READ_ONLY'}
Assert-FixtureRoot
New-Item -ItemType Directory -Force -Path $run|Out-Null
$logPath=Join-Path $run $(if($Worker){'rollback.log'}else{"rollback-$($mode.ToLower()).log"})
function L([string]$m){$line="$([DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-ddTHH:mm:ss.fffzzz')) [ROLLBACK $mode] $m";Add-Content -LiteralPath $logPath -Encoding utf8 -Value $line;Write-Host $line}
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

function Get-Plan{
  $blockers=@();$uncertain=@();$files=@()
  $prodFull=(Normalize-DeployPath $ProductionRoot)
  $rec=$null
  if(Test-Path -LiteralPath $recordPath){$rec=Get-Content -LiteralPath $recordPath -Raw|ConvertFrom-Json}else{$blockers+='NO_DEPLOY_RECORD(runs\<id>\record.json missing)'}
  $already=0
  foreach($f in @(if($rec){$rec.files})){
    $target=(Normalize-DeployPath $f.target)
    if(-not (Test-DeployPathWithin $prodFull $target)){$blockers+="TARGET_OUTSIDE_PROD($($f.rel))";continue}
    $now=Sha $target
    $backup=if($f.prev_sha256 -ne 'ABSENT'){Normalize-DeployPath $f.backup}else{'ABSENT'}
    $bk=if($f.prev_sha256 -ne 'ABSENT'){Sha $backup}else{'ABSENT'}
    if($f.prev_sha256 -ne 'ABSENT' -and $bk -ne $f.prev_sha256){$blockers+="BACKUP_MISSING_OR_CHANGED($($f.rel) $bk)"}
    $act=if($now -eq $f.prev_sha256){$already++;'none(already previous)'}elseif($now -eq $f.new_sha256){if($f.prev_sha256 -eq 'ABSENT'){'delete'}else{'restore'}}else{$blockers+="PROD_IS_NEITHER_DEPLOYED_NOR_PREVIOUS($($f.rel) $now) - another change happened; stop and report";'?'}
    $files+=[ordered]@{rel=$f.rel;target=$target;scope=$f.scope;action=$act;prod_sha256=$now;deployed_sha256=$f.new_sha256;restore_sha256=$f.prev_sha256;backup=$backup;url=$f.url}
  }
  $dependencies=$null
  if($rec){
    if([string]$rec.fixture_root -ne $FixtureRoot){$blockers+='TARGET_KIND_DIFFERS_FROM_DEPLOY_RECORD'}
    try{$dependencies=Invoke-Dependencies 'check-rollback'}catch{$blockers+="DEPENDENCY_CHECK_ROLLBACK_FAILED($($_.Exception.Message))"}
  }
  if($rec -and $already -eq @($rec.files).Count -and (-not $dependencies -or $dependencies.tree -eq $dependencies.previous_tree)){$blockers+='PROD_ALREADY_PREVIOUS_VERSION_NOTHING_TO_ROLL_BACK'}
  elseif($already){$uncertain+="$already file(s) already at the previous bytes (partial earlier restore?); only the others are changed"}
  # An ops_lifecycle record goes back under the same checks and lock as its deploy (RUNBOOK "ops 項").
  if(@($files|Where-Object{$_.scope -eq 'ops_lifecycle'}).Count -and $mode -eq 'DRY_RUN'){
    $probe=Get-OpsLifecycleDryRunFindings;$blockers+=$probe.blockers;$uncertain+=$probe.uncertain
  }
  $restart=[bool]($rec -and $rec.restart_dashboard)
  if($restart -and -not $FixtureRoot){
    if(-not (Test-Path -LiteralPath $service)){$blockers+='DASHBOARD_SERVICE_PS1_MISSING'}
    try{$null=Get-ScheduledTask -TaskName $taskName -ErrorAction Stop}catch{$blockers+='DASHBOARD_TASK_MISSING'}
  }
  return [ordered]@{
    item='ROLLBACK Web PR #211 dashboard';deploy_id=$DeployId;mode=$mode;time_taiwan=Now8
    uncertain=$uncertain;blockers=$blockers;source_commit=if($rec){$rec.source_commit}else{$null}
    restart_dashboard=$restart;files=$files;dependencies=$dependencies;fixture_root=$FixtureRoot
    restart_command=if($restart){"powershell -NoProfile -File `"$service`" stop ; (wait task Ready) ; Start-ScheduledTask -TaskName $taskName"}else{'none (static only)'}
  }
}

if(-not $Worker){
  $plan=Get-Plan
  if($mode -eq 'DRY_RUN'){
    if($FixtureRoot){$plan.dryrun_verify='FILESYSTEM_ONLY_RUNTIME_NOT_CHECKED'}else{
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-rollback-dryrun" -OutFile (Join-Path $run 'rollback-dryrun-version.json')|Out-Null
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-rollback-dryrun" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'rollback-dryrun-verify.json')|Out-Null
    $plan.dryrun_verify=(Get-Content -LiteralPath (Join-Path $run 'rollback-dryrun-verify.json') -Raw|ConvertFrom-Json).result
    }
    Save 'rollback-plan.json' $plan
    L "DRY RUN ONLY - nothing written to PROD, nothing restarted. plan=$planPath"
    foreach($f in $plan.files){L "$($f.action) $($f.rel)  prod=$($f.prod_sha256) -> $($f.restore_sha256)"}
    L "restart    -> $($plan.restart_command)"
    L "verify now -> $($plan.dryrun_verify)"
    foreach($u in $plan.uncertain){L "UNCERTAIN: $u"}
    foreach($b in $plan.blockers){L "BLOCKER: $b"}
    L "To execute: .\rollback-211.ps1 -DeployId $DeployId -Execute"
    if($plan.blockers.Count){exit 2}else{exit 0}
  }
  if(-not (Test-Path -LiteralPath $planPath)){L 'REFUSED: no rollback dry-run plan for this DeployId. Run without -Execute first.';exit 3}
  $old=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($old.mode -ne 'DRY_RUN'){L 'REFUSED: rollback-plan.json is not a dry-run plan.';exit 3}
  if(@($old.blockers).Count){L "REFUSED: dry-run plan has blockers: $(@($old.blockers) -join '; ')";exit 3}
  if($plan.blockers.Count){L "REFUSED: blockers now: $($plan.blockers -join '; ')";exit 3}
  $a=(@($old.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)"}|Sort-Object) -join ';'
  $b=(@($plan.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)"}|Sort-Object) -join ';'
  if($a -ne $b){L 'REFUSED: PROD hashes changed since the rollback dry run.';exit 3}
  Assert-DependencyPlan $old $plan
  if($old.fixture_root -ne $FixtureRoot){throw 'TARGET_KIND_CHANGED_SINCE_DRY_RUN'}
  $args2=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-DeployId',$DeployId,'-Execute','-Worker','-ExpectedActive',$ExpectedActive,'-VerifyTimeoutSeconds',$VerifyTimeoutSeconds,'-Origin',$Origin,'-ProductionRoot',"`"$ProductionRoot`"",'-RunRoot',"`"$RunRoot`"")
  if($FixtureRoot){
    $args2+=@('-FixtureRoot',('"'+$FixtureRoot+'"'))
    & $ps @($args2|ForEach-Object{([string]$_).Trim('"')})
    exit $LASTEXITCODE
  }
  $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=("`"$ps`" "+($args2 -join ' '));CurrentDirectory=$here;ProcessStartupInformation=$si}
  if($r.ReturnValue -ne 0){L "DETACH_FAILED rv=$($r.ReturnValue)";exit 4}
  Set-Content -LiteralPath (Join-Path $run 'rollback-worker.pid') -Value $r.ProcessId
  L "DETACHED rollback worker pid=$($r.ProcessId). Progress: $(Join-Path $run 'rollback.log'); result: $(Join-Path $run 'rollback-result.json')"
  exit 0
}

# ------------------------------------------------------------------ worker (detached, -Execute)
function Stop-DashboardViaService([string]$tag){
  $old=@(Get-DashboardListen)|Select-Object -First 1 -ExpandProperty OwningProcess
  $info=[ordered]@{old_pid=$old;stop_at=Now8;confirmed=$false}
  $script:stopped=$info # Preserve stop-attempt ownership even if confirmation throws.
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

$lock=[IO.File]::Open((Join-Path $run 'rollback-worker.lock'),'CreateNew','Write','None')
$result=[ordered]@{deploy_id=$DeployId;item='ROLLBACK Web PR #211 dashboard';status='STARTED';uncertain=@();stages=[ordered]@{}}
$stopped=$null;$restoreStarted=$false;$restoreComplete=$false;$opsLock=$null
try{
  $plan=Get-Plan
  $result.uncertain=$plan.uncertain
  if($plan.blockers.Count){throw "BLOCKED: $($plan.blockers -join '; ')"}
  $dry=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($dry.mode -ne 'DRY_RUN' -or @($dry.blockers).Count){throw 'ROLLBACK_DRY_RUN_REQUIRED'}
  Assert-DependencyPlan $dry $plan
  $a=(@($dry.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)"}|Sort-Object) -join ';'
  $b=(@($plan.files)|ForEach-Object{"$($_.rel)|$($_.prod_sha256)"}|Sort-Object) -join ';'
  if($a -ne $b){throw 'HASH_CHANGED_SINCE_ROLLBACK_DRY_RUN'}
  if(-not $FixtureRoot){
  L 'record-version before'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-rollback-before" -OutFile (Join-Path $run 'rollback-version-before.json')|Out-Null
  L 'verify before (recorded only; a rollback runs because something is already wrong)'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-rollback-before" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'rollback-verify-before.json')|Out-Null
  $result.stages.verify_before=(Get-Content -LiteralPath (Join-Path $run 'rollback-verify-before.json') -Raw|ConvertFrom-Json).result
  $baseline=Join-Path $run 'verify-before.json'
  if(-not (Test-Path -LiteralPath $baseline)){$baseline=Join-Path $run 'rollback-verify-before.json'}

  }
  if($plan.restart_dashboard -and -not $FixtureRoot){$stopped=Stop-DashboardViaService 'runtime-rollback-stop';$result.stages.dependency_stop=$stopped}
  if(@($plan.files|Where-Object{$_.scope -eq 'ops_lifecycle'}).Count){Enter-OpsLifecycleSwap $result;L 'lifecycle.lock held'}
  $restoreStarted=$true
  $out=@()
  foreach($f in $plan.files){
    if($f.action -like 'none*'){$out+="$($f.rel)=already";continue}
    try{
      if($f.action -eq 'delete'){Remove-Item -LiteralPath $f.target -Force;$out+="$($f.rel)=removed";continue}
      $tmp=Normalize-DeployPath "$($f.target).g211rollback.tmp";Copy-Item -LiteralPath $f.backup -Destination $tmp -Force
      if((Sha $tmp) -ne $f.restore_sha256){Remove-Item -LiteralPath $tmp -Force;throw 'BACKUP_HASH_MISMATCH'}
      Move-Item -LiteralPath $tmp -Destination $f.target -Force
      if((Sha $f.target) -ne $f.restore_sha256){throw 'RESTORED_HASH_MISMATCH'}
      $out+="$($f.rel)=restored"
    }catch{$out+="$($f.rel)=RESTORE_FAILED($($_.Exception.Message))"}
  }
  $result.stages.dependency_restore=Invoke-Dependencies 'restore'
  $result.stages.restore=$out
  L "restore: $($out -join ', ')"
  if(@($out|Where-Object{$_ -like '*RESTORE_FAILED*'}).Count){throw 'FILE_RESTORE_INCOMPLETE'}
  foreach($f in $plan.files){if((Sha $f.target) -ne $f.restore_sha256){throw 'FILE_GROUP_RESTORE_INCOMPLETE'}}
  $restoreComplete=$true

  if($FixtureRoot){
    if($result.status -eq 'STARTED'){$result.status='ROLLED_BACK_FILESYSTEM_VERIFIED'}
    return
  }
  if($plan.restart_dashboard){
    L 'dashboard restart (dashboard-service.ps1 stop -> Start-ScheduledTask)'
    $rs=$null;try{$rs=Restart-DashboardViaService 'rollback' $stopped;$stopped=$null}catch{$rs=[ordered]@{error=$_.Exception.Message}}
    $result.stages.restart=$rs
    L "restart: old=$($rs.old_pid) new=$($rs.new_pid) error=$($rs.error)"
    if($rs.new_pid){
      $o=Join-Path $run 'rollback-env-check.out.json';$e=Join-Path $run 'rollback-env-check.err.txt'
      $code=Invoke-Child $envCheck @('-TargetPid',$rs.new_pid) $o $e
      $envRes=$null;try{$envRes=Get-Content -LiteralPath $o -Raw|ConvertFrom-Json}catch{}
      $result.stages.environment=[ordered]@{exit=$code;status=if($envRes){$envRes.status}else{$null};missing=if($envRes){$envRes.missing}else{$null}}
      if($code -ne 0 -or -not $envRes -or $envRes.status -ne 'PASS'){$result.not_pass=@('environment');throw 'ROLLBACK_REQUIRED_ENVIRONMENT_NOT_PASS'}
    }else{$result.not_pass=@('dashboard_up');throw 'ROLLBACK_DASHBOARD_NOT_UP'}
  }
  $served=[ordered]@{}
  foreach($f in $plan.files){
    if(-not $f.url -or $f.restore_sha256 -eq 'ABSENT'){continue}
    try{$x=Invoke-WebRequest -UseBasicParsing -Uri ($Origin+$f.url) -TimeoutSec 10;$s=BytesSha $x.RawContentStream.ToArray();$served[$f.url]=[ordered]@{status=[int]$x.StatusCode;sha256=$s;matches_previous=($s -eq $f.restore_sha256)}}
    catch{$served[$f.url]=[ordered]@{status='ERROR';error=$_.Exception.Message}}
  }
  $result.stages.served=$served

  L 'verify after (polled)'
  # Online character count is an environment number, not a rollback outcome (12/08 n32): warn only.
  $warnOnly=@('active_chars')
  $deadline=(Get-Date).AddSeconds($VerifyTimeoutSeconds)
  do{
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-rollback-after" -ExpectedActive $ExpectedActive -BaselineFile $baseline -OutFile (Join-Path $run 'rollback-verify-after.json')|Out-Null
    $va=Get-Content -LiteralPath (Join-Path $run 'rollback-verify-after.json') -Raw|ConvertFrom-Json
    if($va.result -eq 'PASS'){break}
    Start-Sleep -Seconds 10
  }while((Get-Date) -lt $deadline)
  # verify.ps1 sets FAIL exactly when not_pass is non-empty (verify.ps1 $bad); PS 5.1 writes an empty list as {}, so keep names only.
  $np=@(@($va.not_pass)|Where-Object{$_ -is [string]})
  $fail=@($np|Where-Object{$_ -notin $warnOnly});$warn=@($np|Where-Object{$_ -in $warnOnly})
  $result.stages.verify_after=[ordered]@{result=$va.result;not_pass=$fail;warnings=$warn;baseline=$baseline}
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-rollback-after" -OutFile (Join-Path $run 'rollback-version-after.json')|Out-Null
  if($fail.Count){$result.not_pass=$fail;throw 'ROLLBACK_POST_VERIFY_NOT_PASS'}
  $result.status='ROLLED_BACK_VERIFIED'
}catch{
  $result.status=if($result.status -eq 'STARTED'){'STOPPED'}else{$result.status};$result.error=$_.Exception.Message;L "ERROR $($_.Exception.Message)"
  # Restore complete = the pre-deploy group is in place; never stop it again (12/08 n32: a stop here caused a 502).
  # Only an incomplete restore keeps Dashboard stopped (finally, via $stopped from the pre-restore stop).
  if($restoreComplete){$result.status='ROLLED_BACK_VERIFY_NOT_PASS'}
}finally{
  if($stopped){
    if($restoreStarted){
      $result.status=if(-not $stopped.confirmed){'ROLLBACK_STOP_UNCONFIRMED'}elseif($restoreComplete){'ROLLBACK_VERIFICATION_FAILED_SERVICE_STOPPED'}else{'ROLLBACK_PARTIAL_SERVICE_STOPPED'}
      if(-not $result.recovery_error){$result.recovery_error='Inspect verified backup and finish rollback before starting Dashboard.'}
    }
    else{
      try{
        if(@(Get-DashboardListen).Count -or (Get-ScheduledTask -TaskName $taskName).State -ne 'Ready'){throw 'STOP_FAILED_RESTART_NOT_SAFE'}
        $result.stages.failure_restart=Restart-DashboardViaService 'failure' $stopped
      }catch{$result.status='FAILED_RESTART';$result.recovery_error=$_.Exception.Message}
    }
  }
  $result.finished=Now8
  Save 'rollback-result.json' $result
  L "RESULT $($result.status)"
  if($opsLock){$opsLock.Dispose()}
  $lock.Dispose()
}
if($FixtureRoot -and $result.status -ne 'ROLLED_BACK_FILESYSTEM_VERIFIED'){exit 2}
