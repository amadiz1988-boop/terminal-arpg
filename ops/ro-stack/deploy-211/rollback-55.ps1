# rollback-55.ps1 - put back the map-server.exe that deploy-55.ps1 replaced (Native PR #55 rollback).
#
# SAFE BY DEFAULT: without -Execute this is a DRY RUN. It writes only to <RunRoot>\<DeployId>\ (-RunRoot, outside the repo),
# never to PROD, and runs only read-only probes (record-version.ps1, verify.ps1, restart-map.ps1 -Action preflight).
#
#   Dry run :  .\rollback-55.ps1 -DeployId <id of the deploy to undo>
#   Execute :  .\rollback-55.ps1 -DeployId <id> -Execute
#              (refuses unless the rollback dry run for <id> exists, had no blockers, and hashes are unchanged)
#   Manual  :  -BackupExe <path> -BackupSha256 <sha> when runs\<id>\record.json is missing (e.g. restore from the
#              restart-map .bak); the backup must hash to the given value.
#
# Source of the old exe: PROD\deploy-backups\<id>\prev\.local\ro-stack\rathena\map-server.exe (written by deploy-55).
# The restore itself is the same tool as the deploy: ops\ro-stack\restart-map.ps1 -Action restart -CandidatePath
# <backup> -CandidateSha256 <prev sha> (graceful session-0 stop, swap, GhostIslandRO-CanonicalMap, ready check).
# -Execute relaunches itself DETACHED (hidden, Win32_Process.Create) with -Worker and returns at once.
# Rollback rule (single-item-deploy-v2): only when this item's service is down / cannot start; a failed monitor is
# verified first. Only map-server.exe is touched. The backup is kept.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DeployId,
  [string]$BackupExe,
  [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$BackupSha256,
  [switch]$DryRun,
  [switch]$Execute,
  [switch]$Worker,
  [int]$ExpectedActive=41,
  [ValidateRange(10,600)][int]$VerifyTimeoutSeconds=180,
  [switch]$SkipPreflight,
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [string]$RunRoot='E:\codex-task-data\g211-tools\i3-runbooks\runs'
)
$ErrorActionPreference='Stop'
if($DryRun -and $Execute){throw 'Use either -DryRun or -Execute, not both.'}
if($Worker -and -not $Execute){throw 'WORKER_REQUIRES_EXECUTE'}
if([bool]$BackupExe -ne [bool]$BackupSha256){throw 'BACKUP_EXE_AND_SHA_GO_TOGETHER'}
$mode=if($Execute){'EXECUTE'}else{'DRY_RUN'}
$here=$PSScriptRoot
$run=Join-Path $RunRoot $DeployId
$planPath=Join-Path $run 'rollback-plan.json'
$recordPath=Join-Path $run 'record.json'
$rel='.local\ro-stack\rathena\map-server.exe'
$target=Join-Path $ProductionRoot $rel
$restartMap=Join-Path $ProductionRoot 'ops\ro-stack\restart-map.ps1'
$ps=(Get-Command powershell.exe).Source
New-Item -ItemType Directory -Force -Path $run|Out-Null
$logPath=Join-Path $run $(if($Worker){'rollback.log'}else{"rollback-$($mode.ToLower()).log"})
function L([string]$m){$line="$([DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-ddTHH:mm:ss.fffzzz')) [ROLLBACK $mode] $m";Add-Content -LiteralPath $logPath -Encoding utf8 -Value $line;Write-Host $line}
function Sha([string]$p){if(Test-Path -LiteralPath $p -PathType Leaf){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash}else{'ABSENT'}}
function Save([string]$name,$obj){[IO.File]::WriteAllText((Join-Path $run $name),($obj|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false))}
function Invoke-Child([string]$file,[string[]]$arguments,[string]$stdout,[string]$stderr){
  $p=Start-Process -FilePath $ps -ArgumentList (@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$file+'"'))+$arguments) -NoNewWindow -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  return $p.ExitCode
}

function Get-Plan{
  $blockers=@();$uncertain=@()
  $rec=$null
  if(Test-Path -LiteralPath $recordPath){$rec=Get-Content -LiteralPath $recordPath -Raw|ConvertFrom-Json}
  if($BackupExe){
    $src=$BackupExe;$prevSha=$BackupSha256.ToUpper();$newSha=$null
    $uncertain+='manual backup given (-BackupExe); deployed hash unknown, so PROD is only checked to differ from the backup'
  }elseif($rec){
    $f=@($rec.files)[0];$src=$f.backup;$prevSha=$f.prev_sha256;$newSha=$f.new_sha256
  }else{$src=$null;$prevSha=$null;$newSha=$null;$blockers+='NO_DEPLOY_RECORD(runs\<id>\record.json missing; pass -BackupExe/-BackupSha256)'}
  $srcSha=if($src){Sha $src}else{'ABSENT'}
  if($src -and $srcSha -eq 'ABSENT'){$blockers+='BACKUP_MISSING'}
  elseif($src -and $srcSha -ne $prevSha){$blockers+="BACKUP_HASH_MISMATCH($srcSha)"}
  $prodSha=Sha $target
  if($prodSha -eq 'ABSENT'){$blockers+='PROD_MAP_EXE_ABSENT'}
  elseif($prevSha -and $prodSha -eq $prevSha){$blockers+='PROD_ALREADY_PREVIOUS_VERSION_NOTHING_TO_ROLL_BACK'}
  elseif($newSha -and $prodSha -ne $newSha){$blockers+="PROD_IS_NEITHER_DEPLOYED_NOR_PREVIOUS($prodSha) - another change happened; stop and report"}
  $all=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  $live=@($all|Where-Object{$_.ExecutablePath -ieq $target})
  $other=@($all|Where-Object{$_.ExecutablePath -ine $target})
  if($other.Count){$uncertain+="non-PROD map-server.exe running (pid/session/path: $(($other|ForEach-Object{"$($_.ProcessId)/$($_.SessionId)/$($_.ExecutablePath)"}) -join '; ')). restart-map.ps1 counts map-server.exe by name and refuses (MAP_IDENTITY_MISMATCH) while it runs: wait for that test to end."}
  if($live.Count -gt 1){$blockers+="MAP_PROCESS_COUNT_$($live.Count)"}
  if($live.Count -eq 0){$uncertain+='map-server is not running; restart-map.ps1 requires a running canonical map (MAP_IDENTITY_MISMATCH). If the map is down, restore by hand: copy the backup over the exe, then Start-ScheduledTask GhostIslandRO-CanonicalMap (see RUNBOOK.md).'}
  if(-not (Test-Path -LiteralPath $restartMap)){$blockers+='RESTART_MAP_PS1_MISSING'}
  # I-41: the item_db chain on PROD must be healthy (identity + S1-S7, read-only) before this item touches the map.
  . (Join-Path (Split-Path -Parent $here) 'itemdb-health.lib.ps1')
  $itemDb=Get-MapItemDbHealth -RathenaRoot (Join-Path $ProductionRoot '.local\ro-stack\rathena') -ExePath $target
  if(-not $itemDb.ok){$blockers+="PROD_ITEMDB_NOT_HEALTHY($(@($itemDb.codes) -join ','))"}
  foreach($w in @($itemDb.warnings)){$uncertain+="item_db check warning: $w"}
  $pre=$null
  if(-not $SkipPreflight -and $src -and $srcSha -ne 'ABSENT' -and (Test-Path -LiteralPath $restartMap)){
    $o=Join-Path $run 'rollback-preflight.out.json';$e=Join-Path $run 'rollback-preflight.err.txt'
    $code=Invoke-Child $restartMap @('-Action','preflight','-CandidatePath',('"'+$src+'"'),'-CandidateSha256',$srcSha) $o $e
    $pre=[ordered]@{exit=$code;stdout=$o;stderr=$e}
    if($code -ne 0){$blockers+="RESTART_MAP_PREFLIGHT_FAILED($((Get-Content -LiteralPath $e -Raw -ErrorAction SilentlyContinue)|Select-Object -First 1))"}
  }
  return [ordered]@{
    item='ROLLBACK Native PR #55 map-server.exe';deploy_id=$DeployId;mode=$mode
    time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
    uncertain=$uncertain;blockers=$blockers
    files=@([ordered]@{rel=$rel;target=$target;action='restore';prod_sha256=$prodSha;deployed_sha256=$newSha;restore_from=$src;restore_sha256=$srcSha})
    map_process=if($live.Count -eq 1){[ordered]@{pid=[int]$live[0].ProcessId;session=[int]$live[0].SessionId;start=([datetime]$live[0].CreationDate).ToString('o')}}else{$null}
    restart_command="powershell -NoProfile -File `"$restartMap`" -Action restart -EvidenceName $DeployId-rollback -CandidatePath `"$src`" -CandidateSha256 $srcSha"
    preflight=$pre
  }
}

if(-not $Worker){
  $plan=Get-Plan
  if($mode -eq 'DRY_RUN'){
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-rollback-dryrun" -OutFile (Join-Path $run 'rollback-dryrun-version.json')|Out-Null
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-rollback-dryrun" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'rollback-dryrun-verify.json')|Out-Null
    $plan.dryrun_verify=(Get-Content -LiteralPath (Join-Path $run 'rollback-dryrun-verify.json') -Raw|ConvertFrom-Json).result
    Save 'rollback-plan.json' $plan
    L "DRY RUN ONLY - nothing written to PROD, nothing restarted. plan=$planPath"
    L "target $target prod=$($plan.files[0].prod_sha256) -> restore $($plan.files[0].restore_sha256) from $($plan.files[0].restore_from)"
    L "would run  -> $($plan.restart_command)"
    L "verify now -> $($plan.dryrun_verify)"
    foreach($u in $plan.uncertain){L "UNCERTAIN: $u"}
    foreach($b in $plan.blockers){L "BLOCKER: $b"}
    L "To execute: .\rollback-55.ps1 -DeployId $DeployId -Execute"
    if($plan.blockers.Count){exit 2}else{exit 0}
  }
  if(-not (Test-Path -LiteralPath $planPath)){L 'REFUSED: no rollback dry-run plan for this DeployId. Run without -Execute first.';exit 3}
  $old=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($old.mode -ne 'DRY_RUN'){L 'REFUSED: rollback-plan.json is not a dry-run plan.';exit 3}
  if(@($old.blockers).Count){L "REFUSED: dry-run plan has blockers: $(@($old.blockers) -join '; ')";exit 3}
  if($plan.blockers.Count){L "REFUSED: blockers now: $($plan.blockers -join '; ')";exit 3}
  if($old.files[0].prod_sha256 -ne $plan.files[0].prod_sha256 -or $old.files[0].restore_sha256 -ne $plan.files[0].restore_sha256){L 'REFUSED: hashes changed since the dry run.';exit 3}
  $args2=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-DeployId',$DeployId,'-Execute','-Worker','-ExpectedActive',$ExpectedActive,'-VerifyTimeoutSeconds',$VerifyTimeoutSeconds,'-ProductionRoot',"`"$ProductionRoot`"",'-RunRoot',"`"$RunRoot`"",'-SkipPreflight')
  if($BackupExe){$args2+=@('-BackupExe',"`"$BackupExe`"",'-BackupSha256',$BackupSha256)}
  $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=("`"$ps`" "+($args2 -join ' '));CurrentDirectory=$here;ProcessStartupInformation=$si}
  if($r.ReturnValue -ne 0){L "DETACH_FAILED rv=$($r.ReturnValue)";exit 4}
  Set-Content -LiteralPath (Join-Path $run 'rollback-worker.pid') -Value $r.ProcessId
  L "DETACHED rollback worker pid=$($r.ProcessId). Progress: $(Join-Path $run 'rollback.log'); result: $(Join-Path $run 'rollback-result.json')"
  exit 0
}

# ------------------------------------------------------------------ worker (detached, -Execute)
$lock=[IO.File]::Open((Join-Path $run 'rollback-worker.lock'),'CreateNew','Write','None')
$result=[ordered]@{deploy_id=$DeployId;item='ROLLBACK Native PR #55 map-server.exe';status='STARTED';uncertain=@();stages=[ordered]@{}}
try{
  $plan=Get-Plan
  $result.uncertain=$plan.uncertain
  if($plan.blockers.Count){throw "BLOCKED: $($plan.blockers -join '; ')"}
  $src=$plan.files[0].restore_from;$srcSha=$plan.files[0].restore_sha256
  L 'record-version before'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-rollback-before" -OutFile (Join-Path $run 'rollback-version-before.json')|Out-Null
  L 'verify before (recorded only; a rollback runs because something is already wrong)'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-rollback-before" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'rollback-verify-before.json')|Out-Null
  $result.stages.verify_before=(Get-Content -LiteralPath (Join-Path $run 'rollback-verify-before.json') -Raw|ConvertFrom-Json).result
  # Item-total baseline = the map log from BEFORE the deploy (deploy's verify-before.json), when available.
  $baseline=Join-Path $run 'verify-before.json'
  if(-not (Test-Path -LiteralPath $baseline)){$baseline=Join-Path $run 'rollback-verify-before.json'}
  L "restart-map.ps1 -Action restart with backup $src"
  $o=Join-Path $run 'rollback-restart.out.json';$e=Join-Path $run 'rollback-restart.err.txt'
  $code=Invoke-Child $restartMap @('-Action','restart','-EvidenceName',"$DeployId-rollback",'-CandidatePath',('"'+$src+'"'),'-CandidateSha256',$srcSha) $o $e
  $rm=$null;try{$rm=Get-Content -LiteralPath $o -Raw|ConvertFrom-Json}catch{}
  $result.stages.restart=[ordered]@{exit=$code;ready=if($rm){$rm.ready}else{$null};recovery=if($rm){$rm.recovery}else{$null};old_pid=if($rm){$rm.old_map_pid}else{$null};new_pid=if($rm){$rm.new_map_pid}else{$null};receipt=if($rm){$rm.receipt_path}else{$null};error=(Get-Content -LiteralPath $e -Raw -ErrorAction SilentlyContinue)}
  $nowSha=Sha $target
  $result.stages.prod_sha256_after=$nowSha
  L "restart exit=$code ready=$($result.stages.restart.ready) prod=$nowSha"
  if($code -ne 0 -or -not $rm -or -not $rm.ready){$result.status='ROLLBACK_RESTART_NOT_READY (backup kept; check restart-map receipt)'}
  elseif($nowSha -ne $srcSha){$result.status='ROLLBACK_EXE_HASH_NOT_PREVIOUS'}
  L 'verify after (polled; item totals vs pre-deploy baseline)'
  $deadline=(Get-Date).AddSeconds($VerifyTimeoutSeconds)
  do{
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-rollback-after" -ExpectedActive $ExpectedActive -BaselineFile $baseline -OutFile (Join-Path $run 'rollback-verify-after.json')|Out-Null
    $va=Get-Content -LiteralPath (Join-Path $run 'rollback-verify-after.json') -Raw|ConvertFrom-Json
    if($va.result -eq 'PASS'){break}
    Start-Sleep -Seconds 10
  }while((Get-Date) -lt $deadline)
  $result.stages.verify_after=[ordered]@{result=$va.result;not_pass=$va.not_pass;baseline=$baseline}
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-rollback-after" -OutFile (Join-Path $run 'rollback-version-after.json')|Out-Null
  if($result.status -eq 'STARTED'){$result.status=if($va.result -eq 'PASS'){'ROLLED_BACK_VERIFIED'}else{'ROLLED_BACK_VERIFY_NOT_PASS'}}
}catch{
  $result.status=if($result.status -eq 'STARTED'){'STOPPED'}else{$result.status};$result.error=$_.Exception.Message;L "ERROR $($_.Exception.Message)"
}finally{
  $result.finished=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
  Save 'rollback-result.json' $result
  L "RESULT $($result.status)"
  $lock.Dispose()
}
