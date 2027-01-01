# deploy-55.ps1 - single-item deploy of Native PR #55 (map-server.exe only).
#
# SAFE BY DEFAULT: without -Execute this is a DRY RUN. It writes only to <RunRoot>\<DeployId>\ (-RunRoot, outside the repo),
# never to PROD, and runs only read-only probes (record-version.ps1, verify.ps1, restart-map.ps1 -Action preflight).
#
#   Dry run :  .\deploy-55.ps1 -DeployId <id> -CandidateExe <built map-server.exe> [-ExpectedCommit <sha>]
#   Execute :  .\deploy-55.ps1 -DeployId <id> -CandidateExe <same exe> -Execute
#              (refuses unless the dry run for <id> exists, had no blockers, and PROD/candidate hashes are unchanged)
#
# -Execute does not do the work in the caller: it relaunches itself DETACHED (hidden, Win32_Process.Create)
# with -Worker and returns at once. The worker:
#   record-version (before) -> verify (before, must PASS) -> back up ONLY map-server.exe to
#   PROD\deploy-backups\<id>\prev\.local\ro-stack\rathena\map-server.exe (hash-checked) ->
#   ops\ro-stack\restart-map.ps1 -Action restart -CandidatePath -CandidateSha256 (graceful session-0 stop,
#   swap, Start-ScheduledTask GhostIslandRO-CanonicalMap, ready/char-connected; auto-restores old exe on failure)
#   -> verify (after, polled, item totals vs before) -> record-version (after) -> result.json.
# Follows docs/project-control/single-item-deploy-v2.md (see RUNBOOK.md for citations).
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DeployId,
  [Parameter(Mandatory=$true)][string]$CandidateExe,
  [ValidatePattern('^[0-9a-fA-F]{7,40}$')][string]$ExpectedCommit,
  [switch]$DryRun,
  [switch]$Execute,
  [switch]$Worker,
  [string]$NoticeHash,
  [int]$ExpectedActive=41,
  [ValidateRange(10,600)][int]$VerifyTimeoutSeconds=180,
  [switch]$SkipPreflight,
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [string]$RunRoot='E:\codex-task-data\g211-tools\i3-runbooks\runs'
)
$ErrorActionPreference='Stop'
if($DryRun -and $Execute){throw 'Use either -DryRun or -Execute, not both.'}
if($Worker -and -not $Execute){throw 'WORKER_REQUIRES_EXECUTE'}
$mode=if($Execute){'EXECUTE'}else{'DRY_RUN'}
$here=$PSScriptRoot
$run=Join-Path $RunRoot $DeployId
$planPath=Join-Path $run 'plan.json'
$rel='.local\ro-stack\rathena\map-server.exe'
$target=Join-Path $ProductionRoot $rel
$restartMap=Join-Path $ProductionRoot 'ops\ro-stack\restart-map.ps1'
$backupRoot=Join-Path $ProductionRoot "deploy-backups\$DeployId"
$backupFile=Join-Path $backupRoot "prev\$rel"
$ps=(Get-Command powershell.exe).Source
New-Item -ItemType Directory -Force -Path $run|Out-Null
$logPath=Join-Path $run $(if($Worker){'deploy.log'}else{"$($mode.ToLower()).log"})
function L([string]$m){$line="$([DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('yyyy-MM-ddTHH:mm:ss.fffzzz')) [$mode] $m";Add-Content -LiteralPath $logPath -Encoding utf8 -Value $line;Write-Host $line}
function Sha([string]$p){if(Test-Path -LiteralPath $p -PathType Leaf){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash}else{'ABSENT'}}
function Rev([string]$p){$t=[Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($p));$m=[regex]::Match($t,'git_[0-9a-f]{7,40}_dirty[01]_[0-9A-Za-z:\-]+');if($m.Success){$m.Value}else{'UNKNOWN'}}
function Save([string]$name,$obj){[IO.File]::WriteAllText((Join-Path $run $name),($obj|ConvertTo-Json -Depth 10),[Text.UTF8Encoding]::new($false))}
function Invoke-Child([string]$file,[string[]]$arguments,[string]$stdout,[string]$stderr){
  $p=Start-Process -FilePath $ps -ArgumentList (@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$file+'"'))+$arguments) -NoNewWindow -Wait -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  return $p.ExitCode
}

# ------------------------------------------------------------------ plan (both modes)
function Get-Plan{
  $blockers=@();$uncertain=@()
  $candFull=if(Test-Path -LiteralPath $CandidateExe -PathType Leaf){(Resolve-Path -LiteralPath $CandidateExe).Path}else{$null}
  if(-not $candFull){$blockers+='CANDIDATE_MISSING'}
  if($candFull -and $candFull.StartsWith([IO.Path]::GetFullPath($ProductionRoot),[StringComparison]::OrdinalIgnoreCase)){$blockers+='CANDIDATE_MUST_NOT_LIVE_UNDER_PROD'}
  $candSha=if($candFull){Sha $candFull}else{'ABSENT'}
  $candRev=if($candFull){Rev $candFull}else{'UNKNOWN'}
  $prodSha=Sha $target
  if($prodSha -eq 'ABSENT'){$blockers+='PROD_MAP_EXE_ABSENT'}
  if($candFull -and $candSha -eq $prodSha){$blockers+='CANDIDATE_EQUALS_PROD_NOTHING_TO_DEPLOY'}
  if($candRev -eq 'UNKNOWN'){$uncertain+='candidate has no embedded SVNVERSION (git_<commit>_dirty<0|1>_<UTC>); source of the exe cannot be confirmed from the binary'}
  elseif($ExpectedCommit -and $candRev -notlike "git_$($ExpectedCommit.ToLower())*"){$blockers+="CANDIDATE_REV_MISMATCH($candRev)"}
  elseif($candRev -like '*_dirty1_*'){$uncertain+="candidate built from a dirty tree ($candRev)"}
  if(-not $ExpectedCommit){$uncertain+='no -ExpectedCommit given; source commit not pinned'}
  $all=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  $live=@($all|Where-Object{$_.ExecutablePath -ieq $target})
  $other=@($all|Where-Object{$_.ExecutablePath -ine $target})
  if($other.Count){$uncertain+="non-PROD map-server.exe running (pid/session/path: $(($other|ForEach-Object{"$($_.ProcessId)/$($_.SessionId)/$($_.ExecutablePath)"}) -join '; ')). restart-map.ps1 counts map-server.exe by name and refuses (MAP_IDENTITY_MISMATCH) while it runs: wait for that test to end."}
  if($live.Count -ne 1){$blockers+="MAP_PROCESS_COUNT_$($live.Count)"}
  if(-not (Test-Path -LiteralPath $restartMap)){$blockers+='RESTART_MAP_PS1_MISSING'}
  if(Test-Path -LiteralPath $backupRoot){$blockers+='BACKUP_DIR_ALREADY_EXISTS(pick a new DeployId)'}
  $uncertain+='char-server.exe: PR #55 also changes src/char/char.cpp (notify_result(cid)); with PERSISTENT_AGENT_RESULT_WAKE_FORMAT unset (V1) the char wake is byte-identical, so char-server is NOT part of this item. Enabling V2 later needs a separate char-server item.'
  $pre=$null
  if(-not $SkipPreflight -and $candFull -and (Test-Path -LiteralPath $restartMap)){
    # Read-only: restart-map.ps1 preflight takes no lock, creates no task, sends no probe.
    $o=Join-Path $run 'preflight.out.json';$e=Join-Path $run 'preflight.err.txt'
    $code=Invoke-Child $restartMap @('-Action','preflight','-CandidatePath',('"'+$candFull+'"'),'-CandidateSha256',$candSha) $o $e
    $pre=[ordered]@{exit=$code;stdout=$o;stderr=$e}
    if($code -ne 0){$blockers+="RESTART_MAP_PREFLIGHT_FAILED($((Get-Content -LiteralPath $e -Raw -ErrorAction SilentlyContinue)|Select-Object -First 1))"}
  }
  return [ordered]@{
    item='Native PR #55 (ghost-island-rathena) map-server.exe';deploy_id=$DeployId;mode=$mode
    time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
    uncertain=$uncertain;blockers=$blockers
    files=@([ordered]@{rel=$rel;target=$target;action='modify';prod_sha256=$prodSha;candidate=$candFull;candidate_sha256=$candSha;candidate_rev=$candRev;load='map-server restart via restart-map.ps1'})
    expected_commit=$ExpectedCommit
    map_process=if($live.Count -eq 1){[ordered]@{pid=[int]$live[0].ProcessId;session=[int]$live[0].SessionId;start=([datetime]$live[0].CreationDate).ToString('o');path=$live[0].ExecutablePath}}else{$null}
    backup=$backupFile
    restart_command="powershell -NoProfile -File `"$restartMap`" -Action restart -EvidenceName $DeployId -CandidatePath `"$candFull`" -CandidateSha256 $candSha"
    preflight=$pre
  }
}

if(-not $Worker){
  $plan=Get-Plan
  if($mode -eq 'DRY_RUN'){
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-dryrun" -OutFile (Join-Path $run 'dryrun-version.json')|Out-Null
    & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-dryrun" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'dryrun-verify.json')|Out-Null
    $dv=Get-Content -LiteralPath (Join-Path $run 'dryrun-verify.json') -Raw|ConvertFrom-Json
    $plan.dryrun_verify=$dv.result
    # The worker requires verify PASS before touching anything; surface it now so -Execute refuses early.
    if($dv.result -ne 'PASS'){$plan.blockers=@($plan.blockers)+"VERIFY_NOT_PASS_NOW($(@($dv.not_pass) -join ','); see dryrun-verify.json)"}
    Save 'plan.json' $plan
    L "DRY RUN ONLY - nothing written to PROD, nothing restarted. plan=$planPath"
    L "target $target prod=$($plan.files[0].prod_sha256) candidate=$($plan.files[0].candidate_sha256) rev=$($plan.files[0].candidate_rev)"
    L "would back up -> $backupFile"
    L "would run   -> $($plan.restart_command)"
    L "verify now  -> $($plan.dryrun_verify)"
    foreach($u in $plan.uncertain){L "UNCERTAIN: $u"}
    foreach($b in $plan.blockers){L "BLOCKER: $b"}
    L "To execute: .\deploy-55.ps1 -DeployId $DeployId -CandidateExe `"$CandidateExe`" -Execute"
    if($plan.blockers.Count){exit 2}else{exit 0}
  }
  # -Execute (caller side): gate on the dry-run plan, then detach.
  if(-not (Test-Path -LiteralPath $planPath)){L 'REFUSED: no dry-run plan for this DeployId. Run without -Execute first.';exit 3}
  $old=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($old.mode -ne 'DRY_RUN'){L 'REFUSED: plan.json is not a dry-run plan.';exit 3}
  if(@($old.blockers).Count){L "REFUSED: dry-run plan has blockers: $(@($old.blockers) -join '; ')";exit 3}
  if($plan.blockers.Count){L "REFUSED: blockers now: $($plan.blockers -join '; ')";exit 3}
  if($old.files[0].prod_sha256 -ne $plan.files[0].prod_sha256){L 'REFUSED: PROD map-server.exe changed since the dry run.';exit 3}
  if($old.files[0].candidate_sha256 -ne $plan.files[0].candidate_sha256){L 'REFUSED: candidate changed since the dry run.';exit 3}
  $args2=@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',"`"$PSCommandPath`"",'-DeployId',$DeployId,'-CandidateExe',"`"$($plan.files[0].candidate)`"",'-Execute','-Worker','-ExpectedActive',$ExpectedActive,'-VerifyTimeoutSeconds',$VerifyTimeoutSeconds,'-ProductionRoot',"`"$ProductionRoot`"",'-RunRoot',"`"$RunRoot`"",'-SkipPreflight')
  if($ExpectedCommit){$args2+=@('-ExpectedCommit',$ExpectedCommit)}
  try{
    $notice=Get-Item -LiteralPath (Join-Path $run 'player-notice.approved.json') -ErrorAction Stop
    if($notice.Length -le 2048 -and $notice.LastWriteTimeUtc -gt (Get-Item -LiteralPath $planPath).LastWriteTimeUtc){
      $args2+=@('-NoticeHash',(Get-FileHash -LiteralPath $notice.FullName -Algorithm SHA256 -ErrorAction Stop).Hash)
    }
  }catch{}
  $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
  $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=("`"$ps`" "+($args2 -join ' '));CurrentDirectory=$here;ProcessStartupInformation=$si}
  if($r.ReturnValue -ne 0){L "DETACH_FAILED rv=$($r.ReturnValue)";exit 4}
  Set-Content -LiteralPath (Join-Path $run 'worker.pid') -Value $r.ProcessId
  L "DETACHED worker pid=$($r.ProcessId). Progress: $(Join-Path $run 'deploy.log'); result: $(Join-Path $run 'result.json')"
  exit 0
}

# ------------------------------------------------------------------ worker (detached, -Execute)
$lock=[IO.File]::Open((Join-Path $run 'worker.lock'),'CreateNew','Write','None')
$result=[ordered]@{deploy_id=$DeployId;item='Native PR #55 map-server.exe';status='STARTED';uncertain=@();stages=[ordered]@{}}
try{
  $plan=Get-Plan
  $result.uncertain=$plan.uncertain
  if($plan.blockers.Count){throw "BLOCKED: $($plan.blockers -join '; ')"}
  $dry=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
  if($dry.files[0].prod_sha256 -ne $plan.files[0].prod_sha256 -or $dry.files[0].candidate_sha256 -ne $plan.files[0].candidate_sha256){throw 'HASH_CHANGED_SINCE_DRY_RUN'}
  $candSha=$plan.files[0].candidate_sha256;$prevSha=$plan.files[0].prod_sha256

  L 'record-version before'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-before" -OutFile (Join-Path $run 'version-before.json')|Out-Null
  L 'verify before'
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'verify.ps1') -Label "$DeployId-before" -ExpectedActive $ExpectedActive -OutFile (Join-Path $run 'verify-before.json')|Out-Null
  $vb=Get-Content -LiteralPath (Join-Path $run 'verify-before.json') -Raw|ConvertFrom-Json
  $result.stages.verify_before=$vb.result
  if($vb.result -ne 'PASS'){throw "PRE_VERIFY_NOT_PASS($(@($vb.not_pass) -join ','))  - nothing touched"}

  L "backup $target -> $backupFile"
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupFile)|Out-Null
  Copy-Item -LiteralPath $target -Destination $backupFile
  if((Sha $backupFile) -ne $prevSha){throw 'BACKUP_HASH_MISMATCH - nothing swapped'}
  $result.stages.backup=[ordered]@{path=$backupFile;sha256=$prevSha}
  Save 'record.json' ([ordered]@{deploy_id=$DeployId;item=$result.item;files=@([ordered]@{rel=$rel;prev_sha256=$prevSha;new_sha256=$candSha;backup=$backupFile})})

  L 'restart-map.ps1 -Action restart (swap + graceful restart)'
  $result.stages.swap_started=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
  $o=Join-Path $run 'restart.out.json';$e=Join-Path $run 'restart.err.txt'
  $code=Invoke-Child $restartMap @('-Action','restart','-EvidenceName',$DeployId,'-CandidatePath',('"'+$plan.files[0].candidate+'"'),'-CandidateSha256',$candSha) $o $e
  $rm=$null;try{$rm=Get-Content -LiteralPath $o -Raw|ConvertFrom-Json}catch{}
  $result.stages.restart=[ordered]@{exit=$code;ready=if($rm){$rm.ready}else{$null};recovery=if($rm){$rm.recovery}else{$null};old_pid=if($rm){$rm.old_map_pid}else{$null};new_pid=if($rm){$rm.new_map_pid}else{$null};receipt=if($rm){$rm.receipt_path}else{$null};error=(Get-Content -LiteralPath $e -Raw -ErrorAction SilentlyContinue)}
  L "restart exit=$code ready=$($result.stages.restart.ready) recovery=$($result.stages.restart.recovery) new_pid=$($result.stages.restart.new_pid)"
  $nowSha=Sha $target
  $result.stages.prod_sha256_after=$nowSha
  if($code -ne 0 -or -not $rm -or -not $rm.ready){
    $result.status=if($nowSha -eq $prevSha){'FAILED_OLD_VERSION_RESTORED_BY_RESTART_MAP'}else{'FAILED_CHECK_STATE'}
  }elseif($nowSha -ne $candSha){$result.status='FAILED_EXE_HASH_NOT_CANDIDATE'}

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
  & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'record-version.ps1') -Label "$DeployId-after" -OutFile (Join-Path $run 'version-after.json')|Out-Null
  # Boot segment of the running map log: a fail-soft startup warning (*_SCHEMA_UNAVAILABLE ...) is a WARN (tools assist, never block).
  $bootJson=$null;try{$bootJson=(& node --max-old-space-size=256 (Join-Path $here 'boot-log-check.mjs') $ProductionRoot|ConvertFrom-Json)}catch{}
  $result.stages.boot_log=$bootJson
  if(-not $bootJson -or $bootJson.ok -ne $true){$w="WARN_BOOT_LOG: $(@($bootJson.findings|ForEach-Object{$_.text}) -join ' | ') $($bootJson.reason) (check by hand per DEPLOY-CHECKLIST 2; not a failure)";$result.uncertain=@($result.uncertain)+$w;L $w}
  if($result.status -eq 'STARTED'){$result.status=if($va.result -eq 'PASS'){'DEPLOYED_VERIFIED'}else{'DEPLOYED_VERIFY_NOT_PASS (check first; rollback only if the service is down: .\rollback-55.ps1 -DeployId '+$DeployId+')'}}
}catch{
  $result.status=if($result.status -eq 'STARTED'){'STOPPED'}else{$result.status};$result.error=$_.Exception.Message;L "ERROR $($_.Exception.Message)"
}finally{
  $result.finished=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
  Save 'result.json' $result
  L "RESULT $($result.status)"
  $lock.Dispose()
}
if($Worker -and $NoticeHash -and $result.status -eq 'DEPLOYED_VERIFIED'){
  try{& (Join-Path $here 'notify-player-release.ps1') -DeployId $DeployId -RunRoot $RunRoot -ProductionRoot $ProductionRoot -Worker -Activated -NoticeHash $NoticeHash -WorkerFinished $result.finished|Out-Null}catch{}
}
