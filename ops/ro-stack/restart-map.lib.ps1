# Side-effect-free on import. Production probes run only when explicitly called.
function Get-MapTcpConnection {
  param([string]$State,[int]$LocalPort)
  if(-not ('MapTcpTable' -as [type])){Add-Type -Path (Join-Path $PSScriptRoot 'map-tcp-table.cs')}
  # No suppressed errors: failed table reads must never mean that a port is vacant.
  foreach($row in [MapTcpTable]::Read()){
    if(( -not $State -or $row.State -eq $State) -and
        (-not $LocalPort -or $row.LocalPort -eq $LocalPort)){$row}
  }
}

function Read-MapSharedLog {
  param([Parameter(Mandatory=$true)][string]$Path)
  $stream=$null
  $reader=$null
  try {
    $stream=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,
      ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
    $reader=[IO.StreamReader]::new($stream,[Text.Encoding]::UTF8,$true)
    return $reader.ReadToEnd()
  } catch [IO.FileNotFoundException] {
    return ''
  } catch [IO.DirectoryNotFoundException] {
    return ''
  } finally {
    if($reader){$reader.Dispose()}
    if($stream){$stream.Dispose()}
  }
}

function Compare-MapProcessIdentity {
  param($Process,[string]$ExpectedPath,[long]$ExpectedCreationTicks,[switch]$Exiting)
  # Same requires an exact generation match. A partially unreadable exiting CIM
  # row may remain indeterminate within the tolerance, never positively Same.
  $hasPath=-not [string]::IsNullOrWhiteSpace([string]$Process.ExecutablePath)
  if($hasPath -and $Process.ExecutablePath -ine $ExpectedPath){return 'Different'}
  if($ExpectedCreationTicks -and $Process.CreationDate){
    $ticks=([datetime]$Process.CreationDate).ToUniversalTime().Ticks
    if($ticks -ne $ExpectedCreationTicks){
      if($Exiting -and -not $hasPath -and
          [Math]::Abs($ticks-$ExpectedCreationTicks) -le [TimeSpan]::TicksPerSecond){return 'Indeterminate'}
      return 'Different'
    }
  }
  if(-not $hasPath -or -not $Process.CreationDate){return 'Indeterminate'}
  return 'Same'
}

function Wait-MapReady {
  param(
    [Parameter(Mandatory=$true)][int]$NewMapId,
    [Parameter(Mandatory=$true)][int]$OldMapId,
    [Parameter(Mandatory=$true)][string]$ExpectedPath,
    [Parameter(Mandatory=$true)][string]$LogPath,
    [Parameter(Mandatory=$true)][ValidateRange(1,65535)][int]$MapPort,
    [ValidateRange(1,65535)][int]$CharPort=6122,
    [ValidateRange(1,600000)][int]$TimeoutMilliseconds=60000,
    [ValidateRange(1,5000)][int]$PollMilliseconds=100,
    [long]$ExpectedCreationTicks,
    [System.Collections.IDictionary]$Milestones
  )
  if($NewMapId -le 0 -or $NewMapId -eq $OldMapId){throw 'MAP_PID_NOT_NEW'}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  $generation=$null
  if($ExpectedCreationTicks){$generation=$ExpectedCreationTicks}
  while($watch.ElapsedMilliseconds -lt $TimeoutMilliseconds){
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$NewMapId"
    if(-not $process){throw 'REPLACEMENT_MAP_EXITED'}
    $identity=Compare-MapProcessIdentity -Process $process -ExpectedPath $ExpectedPath -ExpectedCreationTicks $generation
    if($process.ProcessId -ne $NewMapId -or $process.Name -ine 'map-server.exe' -or
        $identity -eq 'Different'){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
    if($process.CreationDate -and $null -eq $generation){
      # Pin the first generation so successive small deltas cannot accumulate.
      $generation=([datetime]$process.CreationDate).ToUniversalTime().Ticks
    }
    $tcp=@(Get-MapTcpConnection)
    # Read logs after the socket snapshot so a newly completed login is visible.
    $text=Read-MapSharedLog -Path $LogPath
    # A prior login message survives a disconnect; require the map's current socket.
    $charConnections=@($tcp|Where-Object {
      $_.OwningProcess -eq $NewMapId -and $_.State -eq 'Established' -and
      $_.RemotePort -eq $CharPort -and $_.RemoteAddress -in @('127.0.0.1','::1','::ffff:127.0.0.1')
    })
    $connected=$text.Contains('Successfully logged on to Char Server') -and $charConnections.Count -gt 0
    $announced=$text.Contains("Server is 'ready' and listening")
    $listeners=@($tcp|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $MapPort})
    if($Milestones){
      if($connected -and -not $Milestones.Contains('char_connected')){$Milestones.char_connected=[datetime]::UtcNow.ToString('o')}
      if($listeners.Count -gt 0 -and @($listeners|Where-Object OwningProcess -ne $NewMapId).Count -eq 0 -and -not $Milestones.Contains('listener_up')){$Milestones.listener_up=[datetime]::UtcNow.ToString('o')}
    }
    if($identity -eq 'Same' -and $connected -and $announced -and $listeners.Count -gt 0 -and
        @($listeners|Where-Object OwningProcess -ne $NewMapId).Count -eq 0){
      # Recheck identity after file/network probes before publishing success.
      $process=Get-CimInstance Win32_Process -Filter "ProcessId=$NewMapId"
      if(-not $process){throw 'REPLACEMENT_MAP_EXITED'}
      $identity=Compare-MapProcessIdentity -Process $process -ExpectedPath $ExpectedPath -ExpectedCreationTicks $generation
      if($process.ProcessId -ne $NewMapId -or $process.Name -ine 'map-server.exe' -or
          $identity -eq 'Different'){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
      if($watch.ElapsedMilliseconds -ge $TimeoutMilliseconds){throw 'MAP_READY_TIMEOUT'}
      if($identity -eq 'Same'){return [pscustomobject]@{pid=$NewMapId;port=$MapPort;char_connected=$true;listening=$true}}
    }
    $remaining=$TimeoutMilliseconds-$watch.ElapsedMilliseconds
    if($remaining -gt 0){Start-Sleep -Milliseconds ([int][Math]::Min($PollMilliseconds,$remaining))}
  }
  throw 'MAP_READY_TIMEOUT'
}

function Test-MapIoBusy {
  # .NET calls arrive wrapped in MethodInvocationException, cmdlets as the exception itself.
  # Get-Content right after Test-Path can also see the file gone for an instant during File.Replace: ItemNotFoundException.
  param($Exception)
  for($e=$Exception;$e;$e=$e.InnerException){if($e -is [IO.IOException] -or $e -is [UnauthorizedAccessException] -or $e -is [Management.Automation.ItemNotFoundException]){return $true}}
  return $false
}
function Invoke-MapIoRetry {
  # state.json publishers and pollers overlap (File.Replace against Get-Content): a short sharing violation is normal.
  # Bounded: a file that stays busy past the limit throws the real error.
  param([Parameter(Mandatory=$true)][scriptblock]$Body,[ValidateRange(1,600000)][int]$TimeoutMilliseconds=5000,[ValidateRange(1,5000)][int]$PollMilliseconds=50)
  $watch=[Diagnostics.Stopwatch]::StartNew()
  while($true){
    try{return (& $Body)}
    catch{
      if(-not (Test-MapIoBusy $_.Exception) -or $watch.ElapsedMilliseconds -ge $TimeoutMilliseconds){throw}
      Start-Sleep -Milliseconds $PollMilliseconds
    }
  }
}
function Wait-MapCondition {
  param([scriptblock]$Probe,[Diagnostics.Stopwatch]$Watch,[int]$TimeoutMilliseconds,
    [string]$ErrorCode,[int]$PollMilliseconds=100)
  while($Watch.ElapsedMilliseconds -lt $TimeoutMilliseconds){
    # A busy file (state.json being replaced under a reader) is "not yet", never the end of a bounded wait.
    try{$value=& $Probe}catch{if(-not (Test-MapIoBusy $_.Exception)){throw};$value=$false}
    if($Watch.ElapsedMilliseconds -ge $TimeoutMilliseconds){break}
    if($value){return $value}
    $remaining=$TimeoutMilliseconds-$Watch.ElapsedMilliseconds
    if($remaining -gt 0){Start-Sleep -Milliseconds ([int][Math]::Min($PollMilliseconds,$remaining))}
  }
  throw $ErrorCode
}

function Assert-MapTask {
  param($Task,[string]$LauncherPath)
  if($Task.Settings.MultipleInstances.ToString() -ne 'IgnoreNew'){throw 'MAP_TASK_REQUIRES_IGNORE_NEW'}
  if($Task.State -notin @('Running','Ready')){throw 'MAP_TASK_NOT_AVAILABLE'}
  if(-not $Task.Principal -or [string]::IsNullOrWhiteSpace([string]$Task.Principal.UserId) -or
      $Task.Principal.LogonType -notin @('S4U','ServiceAccount')){throw 'MAP_TASK_REQUIRES_NONINTERACTIVE_NO_PASSWORD'}
  $actions=@($Task.Actions)
  if($actions.Count -ne 1 -or (Split-Path $actions[0].Execute -Leaf) -ine 'powershell.exe' -or
      $actions[0].Arguments -notmatch ('(?i)-File\s+(?:"'+[regex]::Escape($LauncherPath)+'"|'+[regex]::Escape($LauncherPath)+')(?:\s|$)')){throw 'MAP_TASK_ACTION_MISMATCH'}
  if(-not (Test-Path -LiteralPath $LauncherPath) -or
      [IO.File]::ReadAllText($LauncherPath) -notmatch '(?m)^# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2\r?$'){throw 'MAP_LAUNCHER_VERSION_MISMATCH'}
}

function New-MapSignalTask {
  param([string]$HelperPath,[int]$TargetPid,[string]$ExpectedPath,[long]$CreationTicks,[string]$LogsRoot,
    [Parameter(Mandatory=$true)]$Principal,[switch]$ProbeOnly,[long]$DeadlineUtcTicks)
  $name='GhostIslandRO-MapSignal-'+[guid]::NewGuid().ToString('N')
  $result=Join-Path $LogsRoot ($name+'.json')
  $arguments='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -TargetPid {1} -ExpectedPath "{2}" -ExpectedCreationTicks {3} -ResultPath "{4}"' -f $HelperPath,$TargetPid,$ExpectedPath,$CreationTicks,$result
  if($ProbeOnly){$arguments+=' -ProbeOnly'}
  if($DeadlineUtcTicks){$arguments+=' -DeadlineUtcTicks '+$DeadlineUtcTicks}
  $action=New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Argument $arguments
  # Priority 4 = Normal. The default 7 runs the helper BelowNormal: on a busy machine (CPU 92 %, 2026-12-24) it took up to 34.5 s, over the 30 s budget; at 4 it took 2 s.
  $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -DisallowHardTerminate -ExecutionTimeLimit ([TimeSpan]::Zero) -Hidden -Priority 4
  # Register only this new GUID helper; reuse the canonical principal unchanged.
  Register-ScheduledTask -TaskName $name -Action $action -Principal $Principal -Settings $settings -ErrorAction Stop|Out-Null
  return [pscustomobject]@{name=$name;result=$result}
}

function Wait-MapSignalResult {
  param($SignalTask,[int]$TargetPid,[long]$CreationTicks,[switch]$ProbeOnly,
    [Diagnostics.Stopwatch]$Watch,[int]$TimeoutMilliseconds)
  $expected=if($ProbeOnly){'GRACEFUL_SIGNAL_PROBE_OK'}else{'GRACEFUL_SIGNAL_SENT'}
  Wait-MapCondition -Watch $Watch -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'GRACEFUL_SIGNAL_TIMEOUT' -Probe {
    if(Test-Path -LiteralPath $SignalTask.result){
      $signal=Read-MapSharedLog $SignalTask.result|ConvertFrom-Json
      if($signal.pid -ne $TargetPid -or $signal.creation_ticks -ne $CreationTicks){throw 'GRACEFUL_SIGNAL_FAILED'}
      if($signal.status -ne $expected){throw ('GRACEFUL_SIGNAL_FAILED:'+ $signal.error)}
      return $signal
    }
    $taskInfo=Get-ScheduledTaskInfo -TaskName $SignalTask.name -ErrorAction Stop
    # Running/queued/never-run are scheduler status codes, not helper failures.
    if($taskInfo.LastTaskResult -notin @(0,0x41300,0x41301,0x41303,0x41325)){throw ('GRACEFUL_HELPER_EXIT_FAILED:'+ $taskInfo.LastTaskResult)}
    if($taskInfo.LastRunTime -gt [datetime]::MinValue -and $taskInfo.LastTaskResult -eq 0 -and
        (Get-ScheduledTask -TaskName $SignalTask.name -ErrorAction Stop).State -eq 'Ready'){throw 'GRACEFUL_SIGNAL_RESULT_MISSING'}
    return $false
  }
}

function Invoke-MapSignalTask {
  # The map signal sequence (restart-group.ps1 Stop-Map) for any canonical console in session 0: the helper runs as a
  # one-shot task under the canonical principal, so the caller's own session does not matter. Returns the helper result.
  param([string]$HelperPath,[int]$TargetPid,[string]$ExpectedPath,[long]$CreationTicks,[string]$LogsRoot,
    [Parameter(Mandatory=$true)]$Principal,[switch]$ProbeOnly,[Parameter(Mandatory=$true)][int]$TimeoutMilliseconds)
  $deadline=if($ProbeOnly){0}else{[datetime]::UtcNow.AddMilliseconds($TimeoutMilliseconds).Ticks}
  $sig=New-MapSignalTask -HelperPath $HelperPath -TargetPid $TargetPid -ExpectedPath $ExpectedPath -CreationTicks $CreationTicks -LogsRoot $LogsRoot -Principal $Principal -ProbeOnly:$ProbeOnly -DeadlineUtcTicks $deadline
  try{
    Start-ScheduledTask -TaskName $sig.name -ErrorAction Stop
    return (Wait-MapSignalResult -SignalTask $sig -TargetPid $TargetPid -CreationTicks $CreationTicks -ProbeOnly:$ProbeOnly -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $TimeoutMilliseconds)
  }finally{
    Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'SIGNAL_TASK_BUSY' -Probe {(Get-ScheduledTask -TaskName $sig.name).State -eq 'Ready'}|Out-Null
    Unregister-ScheduledTask -TaskName $sig.name -Confirm:$false
    if(Test-Path -LiteralPath $sig.result){Remove-Item -LiteralPath $sig.result}
  }
}

function Get-ServerUpstreamGap {
  # Boot order MariaDB -> login -> char -> map. Empty string = this server's upstream is up, otherwise the first thing missing.
  # Port owners are compared with state.json, so a listener from anything else never opens the gate.
  param([ValidateSet('login','char','map')][string]$Server,[string]$StatePath,[int]$DatabasePort,[int]$LoginPort,[int]$CharPort)
  $tcp=@(Get-MapTcpConnection)
  if(-not @($tcp|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $DatabasePort}).Count){return 'mariadb_port'}
  if($Server -eq 'login'){return ''}
  $entries=if(Test-Path -LiteralPath $StatePath){@((Get-Content -LiteralPath $StatePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes)}else{@()}
  $loginId=@($entries|Where-Object name -eq 'login'|ForEach-Object {[int]$_.id})
  if(-not @($tcp|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $LoginPort -and $_.OwningProcess -in $loginId}).Count){return 'login_listener'}
  if($Server -eq 'char'){return ''}
  $charId=@($entries|Where-Object name -eq 'char'|ForEach-Object {[int]$_.id})
  if(-not @($tcp|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $CharPort -and $_.OwningProcess -in $charId}).Count){return 'char_listener'}
  if(-not @($tcp|Where-Object {$_.State -eq 'Established' -and $_.RemotePort -eq $LoginPort -and $_.OwningProcess -in $charId}).Count){return 'char_login_link'}
  return ''
}

function Wait-ServerUpstream {
  # Bounded: <SERVER>_UPSTREAM_TIMEOUT:<what was still missing>.
  param([ValidateSet('login','char','map')][string]$Server,[string]$StatePath,[int]$DatabasePort,[int]$LoginPort,[int]$CharPort,
    [Parameter(Mandatory=$true)][int]$TimeoutMilliseconds,[int]$PollMilliseconds=500)
  $seen=@{gap='not_checked'}
  try{
    Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'UPSTREAM_TIMEOUT' -PollMilliseconds $PollMilliseconds -Probe {
      # Stays "state_unreadable" when the read below finds state.json busy until the limit.
      $seen.gap='state_unreadable'
      $seen.gap=Get-ServerUpstreamGap -Server $Server -StatePath $StatePath -DatabasePort $DatabasePort -LoginPort $LoginPort -CharPort $CharPort
      return (-not $seen.gap)
    }|Out-Null
  }catch{
    if($_.Exception.Message -ne 'UPSTREAM_TIMEOUT'){throw}
    throw ($Server.ToUpperInvariant()+'_UPSTREAM_TIMEOUT:'+$seen.gap)
  }
}

function Write-ServerBootResult {
  # <logs>\boot-task-<server>.json: the latest launcher outcome, what a deployer reads after an on-demand or boot start.
  param([Parameter(Mandatory=$true)][string]$LogsRoot,[Parameter(Mandatory=$true)][string]$Server,[Parameter(Mandatory=$true)][System.Collections.IDictionary]$Result)
  $Result.updated_utc=[datetime]::UtcNow.ToString('o')
  $path=Join-Path $LogsRoot ("boot-task-$Server.json")
  $pending=$path+'.'+[guid]::NewGuid().ToString('N')+'.pending'
  [IO.File]::WriteAllText($pending,($Result|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))
  Invoke-MapIoRetry -Body {if(Test-Path -LiteralPath $path){[IO.File]::Replace($pending,$path,[NullString]::Value)}else{[IO.File]::Move($pending,$path)}}
}

function Invoke-MapPhase {
  param([string]$Name,[System.Collections.IDictionary]$Receipt,[int]$TimeoutMilliseconds,[scriptblock]$Body)
  $phase=[ordered]@{started_utc=[datetime]::UtcNow.ToString('o');limit_seconds=$TimeoutMilliseconds/1000;status='RUNNING'}
  $Receipt.phases[$Name]=$phase
  $phaseWatch=[Diagnostics.Stopwatch]::StartNew()
  try {
    $value=& $Body $phaseWatch
    if($phaseWatch.ElapsedMilliseconds -ge $TimeoutMilliseconds){throw ('MAP_PHASE_TIMEOUT:'+ $Name)}
    $phase.status='PASS'
    return $value
  }catch{
    $phase.status='FAIL';$phase.error=$_.Exception.Message
    if($phaseWatch.ElapsedMilliseconds -ge $TimeoutMilliseconds){$Receipt.budget_exceeded=$true}
    throw
  }finally{
    $phase.elapsed_seconds=$phaseWatch.Elapsed.TotalSeconds
    $phase.finished_utc=[datetime]::UtcNow.ToString('o')
  }
}

function Get-MapReplacement {
  param([string]$StatePath,[string]$ExpectedPath,[int]$OldMapId,[datetime]$LaunchTime,[string]$LogsRoot,[string]$OldLog)
  $current=Get-Content -LiteralPath $StatePath -Encoding UTF8 -Raw|ConvertFrom-Json
  $entry=@($current.processes|Where-Object name -eq 'map')
  if($entry.Count -ne 1 -or $entry[0].id -eq $OldMapId){return $false}
  $all=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  if($all.Count -gt 1){throw 'DUPLICATE_MAP_PROCESS'}
  if($all.Count -ne 1){return $false}
  $process=$all[0]
  $identity=Compare-MapProcessIdentity -Process $process -ExpectedPath $ExpectedPath
  if($process.ProcessId -ne $entry[0].id -or $entry[0].path -ine $ExpectedPath -or $identity -eq 'Different' -or
      $process.SessionId -ne 0){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
  if($identity -eq 'Indeterminate'){return $false}
  if(([datetime]$process.CreationDate).ToUniversalTime().Ticks -lt ($LaunchTime.Ticks-[TimeSpan]::TicksPerSecond)){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
  if(-not $entry[0].stdout -or $entry[0].stdout -eq $OldLog -or
      [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($entry[0].stdout)) -ine $LogsRoot){throw 'REPLACEMENT_MAP_LOG_NOT_NEW'}
  if(-not (Test-Path -LiteralPath $entry[0].stdout)){return $false}
  if([IO.File]::GetCreationTimeUtc($entry[0].stdout) -lt $LaunchTime){throw 'REPLACEMENT_MAP_LOG_NOT_NEW'}
  return [pscustomobject]@{id=$entry[0].id;stdout=$entry[0].stdout;creation_ticks=([datetime]$process.CreationDate).ToUniversalTime().Ticks}
}
function Get-MapItemTotal {
  # Sum of item_db entries the map log reports (main + usable/equip/etc + import); $null when none were logged.
  param([Parameter(Mandatory=$true)][AllowEmptyString()][string]$Text)
  $found=$false;[long]$total=0
  foreach($m in [regex]::Matches($Text,"Done reading '(\d+)' entries in 'db/(?:re|pre-re|import)/item_db(?:_usable|_equip|_etc)?\.yml'")){$found=$true;$total+=[long]$m.Groups[1].Value}
  if($found){return $total};return $null
}

function Remove-OldMapBackups {
  # Keeps the newest -Keep `<exe>.<32hex>.bak` files (by LastWriteTime, which the entry stamps when it retires an exe) plus -Current; returns removed names.
  param([Parameter(Mandatory=$true)][string]$ExePath,[ValidateRange(1,20)][int]$Keep=2,[string]$Current)
  $dir=Split-Path -Parent $ExePath;$leaf=Split-Path -Leaf $ExePath
  $pattern='^'+[regex]::Escape($leaf)+'\.[0-9a-f]{32}\.bak$'
  $baks=@(Get-ChildItem -LiteralPath $dir -File|Where-Object {$_.Name -match $pattern}|Sort-Object LastWriteTimeUtc -Descending)
  $removed=@()
  foreach($file in @($baks|Select-Object -Skip $Keep)){
    if($Current -and $file.FullName -ieq $Current){continue}
    Remove-Item -LiteralPath $file.FullName;$removed+=$file.Name
  }
  return $removed
}
