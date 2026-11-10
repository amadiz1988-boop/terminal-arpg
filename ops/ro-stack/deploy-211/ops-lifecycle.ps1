# ops_lifecycle items (RUNBOOK.md "ops 項"): scripts listed in ops-lifecycle-scripts.json are swapped while the stack
# runs. A lifecycle job that is already running dot-sources some of them later (ro-stack stop, the restart-group worker,
# launchers at start), so the swap must not overlap one. Same lock, same FileShare None as restart-map.ps1:48,
# restart-group.ps1:163 and cutover-login-char-boot-tasks.ps1:227. Callers define $ProductionRoot and $opsRoot.
# (b) entry scripts come from ops-lifecycle-scripts.json, the one list: every registered script except the ones marked
# notEntry there (dot-sourced libraries, each with its reason). Launchers are entries; Get-OpsLifecycleJobs tells resident ones.
$OpsLifecycleRegistry=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ops-lifecycle-scripts.json'))|ConvertFrom-Json
$OpsLifecycleNotEntry=@($OpsLifecycleRegistry.notEntry.PSObject.Properties|ForEach-Object{$_.Name})
$OpsLifecycleEntryScripts=@($OpsLifecycleRegistry.scripts|Where-Object{$_ -notin $OpsLifecycleNotEntry}|ForEach-Object{$_ -replace '\.ps1$',''})
function Get-OpsLifecycleLockPath{Join-Path $ProductionRoot '.local\ro-stack\lifecycle.lock'}
function Open-OpsLifecycleLock{[IO.File]::Open((Get-OpsLifecycleLockPath),'OpenOrCreate','ReadWrite','None')}
function Get-OpsLifecycleLockBusy{
  # Dry-run probe: opens without creating (PROD stays read-only). No lock file yet = nobody holds it; any other
  # failure (sharing violation, missing runtime folder) is what the worker's OpenOrCreate would hit too.
  try{$stream=[IO.File]::Open((Get-OpsLifecycleLockPath),'Open','ReadWrite','None')}
  catch{
    $e=$_.Exception.GetBaseException()
    if($e -is [IO.FileNotFoundException]){return $null}
    return "LIFECYCLE_BUSY($($e.Message.Trim()))"
  }
  try{Get-OpsLifecycleLockOwner $stream}finally{$stream.Dispose()}
}
function Get-OpsLifecycleLockOwner($stream){
  # ro-stack.ps1 Enter-LifecycleLock (280-301) holds no handle: it writes {mode,pid} (UTF-8 with BOM) into the same file.
  # Its own rule: busy while that pid is alive; empty, unreadable or dead-owner content is stale.
  $bytes=New-Object byte[] $stream.Length;[void]$stream.Read($bytes,0,$bytes.Length)
  try{$owner=[Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF)|ConvertFrom-Json;$ownerPid=[int]$owner.pid}catch{return $null}
  if($ownerPid -and (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue)){return "LIFECYCLE_BUSY(ro-stack $($owner.mode) pid=$ownerPid)"}
  return $null
}
function Get-OpsLifecycleJobs{
  # PowerShell running PROD's own copy of an entry script. A launcher with a live child (not conhost) is resident:
  # it loaded everything at start and only waits for its server, so it is reported, not blocked. A child is never older
  # than its parent: Windows keeps a dead parent's pid in its orphans, so an older process naming a reused pid is no child.
  $pattern='(?i)'+[regex]::Escape($opsRoot+'\')+'('+(($OpsLifecycleEntryScripts|ForEach-Object{[regex]::Escape($_)}) -join '|')+')\.ps1(?=["''\s]|$)'
  $all=@(Get-CimInstance Win32_Process)
  $jobs=[ordered]@{running=@();resident=@()}
  foreach($p in $all){
    if($p.Name -notin 'powershell.exe','pwsh.exe'){continue}
    $cmd=[string]$p.CommandLine
    # Fail closed: without rights to a process (another user, higher integrity) its command line reads empty. So does a
    # process that is exiting, for a moment: one more read of that pid, and only one still there and still empty counts.
    if(-not $cmd -and @(Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ProcessId)"|Where-Object{-not $_.CommandLine}).Count){
      $jobs.running+="$($p.Name) pid=$($p.ProcessId) command line unreadable path=$($p.ExecutablePath) created=$($p.CreationDate.ToString('o')) parent=$($p.ParentProcessId)";continue
    }
    $m=[regex]::Match(($cmd -replace '[\\/]+','\'),$pattern)
    if(-not $m.Success){continue}
    $label="$($m.Groups[1].Value).ps1 pid=$($p.ProcessId)"
    $child=@($all|Where-Object{$_.ParentProcessId -eq $p.ProcessId -and $_.Name -ne 'conhost.exe' -and $_.CreationDate -ge $p.CreationDate})|Select-Object -First 1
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
  # Worker: take the lock before the first backup (a live ro-stack owner written in it is busy too), then re-check jobs
  # under it. Held until the worker ends (swap, hash, re-parse and any restore); the caller disposes $script:opsLock.
  try{$script:opsLock=Open-OpsLifecycleLock}
  catch{$result.status='FAILED_NOTHING_CHANGED';throw "LIFECYCLE_BUSY($($_.Exception.GetBaseException().Message.Trim()))"}
  $owner=Get-OpsLifecycleLockOwner $script:opsLock
  if($owner){$result.status='FAILED_NOTHING_CHANGED';throw $owner}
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
