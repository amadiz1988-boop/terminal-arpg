# Side-effect-free on import. Production probes run only when explicitly called.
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

function Wait-MapReady {
  param(
    [Parameter(Mandatory=$true)][int]$NewMapId,
    [Parameter(Mandatory=$true)][int]$OldMapId,
    [Parameter(Mandatory=$true)][string]$ExpectedPath,
    [Parameter(Mandatory=$true)][string]$LogPath,
    [Parameter(Mandatory=$true)][ValidateRange(1,65535)][int]$MapPort,
    [ValidateRange(1,600000)][int]$TimeoutMilliseconds=60000,
    [ValidateRange(1,5000)][int]$PollMilliseconds=100,
    [long]$ExpectedCreationTicks
  )
  if($NewMapId -le 0 -or $NewMapId -eq $OldMapId){throw 'MAP_PID_NOT_NEW'}
  $watch=[Diagnostics.Stopwatch]::StartNew()
  $generation=$null
  if($ExpectedCreationTicks){$generation=$ExpectedCreationTicks}
  while($watch.ElapsedMilliseconds -lt $TimeoutMilliseconds){
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$NewMapId"
    if(-not $process){throw 'REPLACEMENT_MAP_EXITED'}
    if($process.ProcessId -ne $NewMapId -or $process.Name -ine 'map-server.exe' -or
        $process.ExecutablePath -ine $ExpectedPath){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
    if($process.CreationDate){
      $ticks=([datetime]$process.CreationDate).ToUniversalTime().Ticks
      if($null -ne $generation -and $ticks -ne $generation){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
      $generation=$ticks
    }
    $text=Read-MapSharedLog -Path $LogPath
    $connected=$text.Contains('Successfully logged on to Char Server')
    $announced=$text.Contains("Server is 'ready' and listening")
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $MapPort -ErrorAction SilentlyContinue)
    if($connected -and $announced -and $listeners.Count -gt 0 -and
        @($listeners|Where-Object OwningProcess -ne $NewMapId).Count -eq 0){
      # Recheck identity after file/network probes before publishing success.
      $process=Get-CimInstance Win32_Process -Filter "ProcessId=$NewMapId"
      if(-not $process){throw 'REPLACEMENT_MAP_EXITED'}
      if($process.ProcessId -ne $NewMapId -or $process.Name -ine 'map-server.exe' -or
          $process.ExecutablePath -ine $ExpectedPath){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
      if($null -ne $generation -and ([datetime]$process.CreationDate).ToUniversalTime().Ticks -ne $generation){throw 'REPLACEMENT_MAP_IDENTITY_MISMATCH'}
      if($watch.ElapsedMilliseconds -ge $TimeoutMilliseconds){throw 'MAP_READY_TIMEOUT'}
      return [pscustomobject]@{pid=$NewMapId;port=$MapPort;char_connected=$true;listening=$true}
    }
    $remaining=$TimeoutMilliseconds-$watch.ElapsedMilliseconds
    if($remaining -gt 0){Start-Sleep -Milliseconds ([int][Math]::Min($PollMilliseconds,$remaining))}
  }
  throw 'MAP_READY_TIMEOUT'
}

function Wait-MapCondition {
  param([scriptblock]$Probe,[Diagnostics.Stopwatch]$Watch,[int]$TimeoutMilliseconds,
    [string]$ErrorCode,[int]$PollMilliseconds=100)
  while($Watch.ElapsedMilliseconds -lt $TimeoutMilliseconds){
    $value=& $Probe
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
  $actions=@($Task.Actions)
  if($actions.Count -ne 1 -or (Split-Path $actions[0].Execute -Leaf) -ine 'powershell.exe' -or
      $actions[0].Arguments -notmatch ('(?i)-File\s+(?:"'+[regex]::Escape($LauncherPath)+'"|'+[regex]::Escape($LauncherPath)+')(?:\s|$)')){throw 'MAP_TASK_ACTION_MISMATCH'}
}

function New-MapSignalTask {
  param([string]$HelperPath,[int]$TargetPid,[string]$ExpectedPath,[long]$CreationTicks,[string]$LogsRoot)
  $name='GhostIslandRO-MapSignal-'+[guid]::NewGuid().ToString('N')
  $result=Join-Path $LogsRoot ($name+'.json')
  $arguments='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -TargetPid {1} -ExpectedPath "{2}" -ExpectedCreationTicks {3} -ResultPath "{4}"' -f $HelperPath,$TargetPid,$ExpectedPath,$CreationTicks,$result
  $action=New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -Argument $arguments
  $principal=New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -DisallowHardTerminate -ExecutionTimeLimit ([TimeSpan]::Zero) -Hidden
  Register-ScheduledTask -TaskName $name -Action $action -Principal $principal -Settings $settings -ErrorAction Stop|Out-Null
  return [pscustomobject]@{name=$name;result=$result}
}
