# ops_lifecycle items (RUNBOOK.md "ops 項"): scripts listed in ops-lifecycle-scripts.json are swapped while the stack
# runs. A lifecycle job that is already running dot-sources some of them later (ro-stack stop, the restart-group worker,
# launchers at start), so the swap must not overlap one. Same lock, same FileShare None as restart-map.ps1:48,
# restart-group.ps1:163 and cutover-login-char-boot-tasks.ps1:227. Callers define $ProductionRoot and $opsRoot.
$OpsLifecycleEntryScripts=@('ro-stack','restart-map','restart-group','cutover-login-char-boot-tasks','register-boot-tasks','login-launcher','char-launcher')
function Get-OpsLifecycleLockPath{Join-Path $ProductionRoot '.local\ro-stack\lifecycle.lock'}
function Open-OpsLifecycleLock{[IO.File]::Open((Get-OpsLifecycleLockPath),'OpenOrCreate','ReadWrite','None')}
function Get-OpsLifecycleLockBusy{
  # Dry-run probe: opens without creating (PROD stays read-only). No lock file yet = nobody holds it; any other
  # failure (sharing violation, missing runtime folder) is what the worker's OpenOrCreate would hit too.
  try{([IO.File]::Open((Get-OpsLifecycleLockPath),'Open','ReadWrite','None')).Dispose();return $null}
  catch{
    $e=$_.Exception.GetBaseException()
    if($e -is [IO.FileNotFoundException]){return $null}
    return "LIFECYCLE_BUSY($($e.Message.Trim()))"
  }
}
function Get-OpsLifecycleJobs{
  # PowerShell running PROD's own copy of an entry script. A launcher with a live child (not conhost) is resident:
  # it loaded everything at start and only waits for its server, so it is reported, not blocked.
  $pattern='(?i)'+[regex]::Escape($opsRoot+'\')+'('+(($OpsLifecycleEntryScripts|ForEach-Object{[regex]::Escape($_)}) -join '|')+')\.ps1(?=["''\s]|$)'
  $all=@(Get-CimInstance Win32_Process)
  $jobs=[ordered]@{running=@();resident=@()}
  foreach($p in $all){
    if($p.Name -notin 'powershell.exe','pwsh.exe'){continue}
    $m=[regex]::Match(([string]$p.CommandLine -replace '[\\/]+','\'),$pattern)
    if(-not $m.Success){continue}
    $label="$($m.Groups[1].Value).ps1 pid=$($p.ProcessId)"
    $child=@($all|Where-Object{$_.ParentProcessId -eq $p.ProcessId -and $_.Name -ne 'conhost.exe'})|Select-Object -First 1
    if($m.Groups[1].Value -like '*-launcher' -and $child){$jobs.resident+="$label child=$($child.ProcessId)"}else{$jobs.running+=$label}
  }
  return $jobs
}
function Get-OpsLifecycleDryRunFindings{
  # Dry run (b) and (c); the worker repeats (b) under the lock, so -Execute does not probe here.
  $findings=[ordered]@{blockers=@();uncertain=@()}
  $busy=Get-OpsLifecycleLockBusy;if($busy){$findings.blockers+=$busy}
  $jobs=Get-OpsLifecycleJobs
  foreach($job in $jobs.running){$findings.blockers+="OPS_SCRIPT_RUNNING($job)"}
  foreach($job in $jobs.resident){$findings.uncertain+="resident launcher keeps the copy it loaded until its next start: $job"}
  return $findings
}
function Enter-OpsLifecycleSwap($result){
  # Worker: take the lock before the first backup, then re-check jobs under it. Held until the worker ends
  # (swap, hash, re-parse and any restore); the caller disposes $script:opsLock.
  try{$script:opsLock=Open-OpsLifecycleLock}
  catch{$result.status='FAILED_NOTHING_CHANGED';throw "LIFECYCLE_BUSY($($_.Exception.GetBaseException().Message.Trim()))"}
  $jobs=Get-OpsLifecycleJobs
  $result.stages.ops_jobs=$jobs
  if($jobs.running.Count){$result.status='FAILED_NOTHING_CHANGED';throw "OPS_SCRIPT_RUNNING($($jobs.running -join '; '))"}
}
function Get-OpsScriptSyntaxError([string]$path){
  $errors=$null;[void][Management.Automation.Language.Parser]::ParseFile($path,[ref]$null,[ref]$errors)
  if(@($errors).Count){return "line $($errors[0].Extent.StartLineNumber): $($errors[0].Message)"}
  return $null
}
function Test-BareLineFeed([string]$path){
  # PROD's ops scripts are CRLF; a candidate keeps PROD's line endings (a new file is CRLF).
  if(-not (Test-Path -LiteralPath $path -PathType Leaf)){return $false}
  $text=[Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($path))
  return [regex]::IsMatch($text,'(?<!\r)\n')
}
