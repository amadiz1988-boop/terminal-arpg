# G8L-211: login/char run like map: S4U boot tasks in session 0 (no logon session to lose). Side-effect-free on import.
# Boot order MariaDB -> login -> char -> map. All three tasks fire at boot; each launcher waits (bounded) for its upstream
# (Wait-ServerUpstream), writes <logs>\boot-task-<server>.json and exits non-zero on timeout.
. (Join-Path $PSScriptRoot 'char-lifecycle.lib.ps1')
. (Join-Path $PSScriptRoot 'map-console.lib.ps1')

$BootTaskUpstreamWaitSeconds=300

function Initialize-ServerState {
  # state.json is removed by a clean ro-stack stop, and launchers publish by re-reading it.
  param([Parameter(Mandatory=$true)][string]$StatePath)
  if(Test-Path -LiteralPath $StatePath){return}
  $value=[ordered]@{startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();processes=@()}
  # Whole file or nothing: the other launchers are already polling this path.
  $pending=$StatePath+'.'+[guid]::NewGuid().ToString('N')+'.pending'
  [IO.File]::WriteAllText($pending,($value|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
  [IO.File]::Move($pending,$StatePath)
}

function Invoke-ServerLauncher {
  # Body of login-launcher.ps1 / char-launcher.ps1, same contract as map-launcher.ps1: one child with its own hidden console,
  # state.json published right after creation, this process stays until the child exits (the task is Running exactly
  # as long as the server, IgnoreNew drops a second start). Never kills. Returns the exit code for the task.
  param(
    [Parameter(Mandatory=$true)][ValidateSet('login','char')][string]$Server,[Parameter(Mandatory=$true)][string]$OpsRoot,
    [ValidateRange(1,3600)][int]$UpstreamWaitSeconds=$BootTaskUpstreamWaitSeconds,[ValidateRange(1,600000)][int]$ReadyTimeoutMilliseconds=60000
  )
  $tag=$Server.ToUpperInvariant()
  $config=Import-PowerShellDataFile -LiteralPath (Join-Path $OpsRoot 'stack.config.psd1')
  $runtime=Join-Path ([IO.Path]::GetFullPath((Join-Path $OpsRoot '..\..'))) '.local\ro-stack'
  $rathena=Join-Path $runtime 'rathena'
  $logs=Join-Path $runtime 'logs'
  $state=Join-Path $runtime 'state.json'
  $exe=Join-Path $rathena "$Server-server.exe"
  $port=if($Server -eq 'login'){[int]$config.LoginPort}else{[int]$config.CharacterPort}
  $runId=[guid]::NewGuid().ToString('N')
  [IO.Directory]::CreateDirectory($logs)|Out-Null
  $telemetry=Join-Path $logs "$Server-launch-telemetry.log"
  $log={param([string]$Message)Add-Content -LiteralPath $telemetry -Encoding UTF8 -Value ('{0} run={1} {2}' -f [DateTimeOffset]::UtcNow.ToString('o'),$runId,$Message)}
  $result=[ordered]@{server=$Server;run=$runId;status='RUNNING'}
  try{
    if($Server -eq 'login'){
      # Start only: the service's start type stays Manual. Non-blocking, the bounded wait below decides.
      $service=Get-Service -Name $config.MariaDbService -ErrorAction Stop
      if($service.Status -eq 'Stopped'){$service.Start()}
    }
    Wait-ServerUpstream -Server $Server -StatePath $state -DatabasePort ([int]$config.MariaDbPort) -LoginPort ([int]$config.LoginPort) -CharPort ([int]$config.CharacterPort) -TimeoutMilliseconds ($UpstreamWaitSeconds*1000)
    if(@(Get-RuntimeProcess -ExePath $exe).Count -or @(Get-MapTcpConnection -State Listen -LocalPort $port).Count){throw "${tag}_ALREADY_RUNNING_OR_PORT_BUSY"}
    Initialize-ServerState -StatePath $state
    # Only map gets PERSISTENT_AGENT_* (map-launcher.ps1, ro-stack.ps1 Start-Stack).
    Get-ChildItem Env:|Where-Object {$_.Name -like 'PERSISTENT_AGENT_*'}|ForEach-Object {Remove-Item -LiteralPath ('Env:'+$_.Name)}
    $stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+$runId
    $out=Join-Path $logs "$stamp-$Server.out.log"
    $err=Join-Path $logs "$stamp-$Server.err.log"
    $process=New-MapConsoleProcess -FilePath $exe -WorkingDirectory $rathena -StandardOutput $out -StandardError $err
  }catch{
    & $log "${tag}_LAUNCH_FAILED reason=$($_.Exception.Message)"
    $result.status='FAILED';$result.error=$_.Exception.Message
    Write-ServerBootResult -LogsRoot $logs -Server $Server -Result $result
    return 1
  }
  $code=0
  try{
    & $log "PROCESS_CREATED=YES pid=$($process.Id) stdout=$out stderr=$err"
    Publish-CharState -Name $Server -StatePath $state -CharId $process.Id -ExePath $exe -Stdout $out -Stderr $err
    $result.pid=[int]$process.Id;$result.stdout=$out;$result.stderr=$err
    if($Server -eq 'login'){Wait-LoginGate -LoginPid $process.Id -ExePath $exe -StdoutPath $out -LoginPort $port -TimeoutMilliseconds $ReadyTimeoutMilliseconds|Out-Null}
    else{Wait-CharGate -CharPid $process.Id -ExePath $exe -StdoutPath $out -StderrPath $err -CharPort $port -LoginPort ([int]$config.LoginPort) -TimeoutMilliseconds $ReadyTimeoutMilliseconds|Out-Null}
    & $log "${tag}_READY pid=$($process.Id) port=$port"
    $result.status='READY'
  }catch{
    # Keep owning a live child even after a failed ready probe. No kill or retry.
    & $log "${tag}_READY_FAILED pid=$($process.Id) reason=$($_.Exception.Message)"
    $result.status='READY_FAILED';$result.error=$_.Exception.Message;$code=1
  }
  Write-ServerBootResult -LogsRoot $logs -Server $Server -Result $result
  while(-not $process.HasExited){Start-Sleep -Milliseconds 100;$process.Refresh()}
  & $log "${tag}_CHILD_EXITED child_pid=$($process.Id) exit_code=$($process.ExitCode)"
  return $code
}

function Assert-BootPrincipal {
  # The principal the new tasks copy from the canonical map task: S4U, Administrator, highest.
  param([Parameter(Mandatory=$true)]$Task)
  $p=$Task.Principal
  if(-not $p -or [string]$p.LogonType -ne 'S4U' -or [string]$p.RunLevel -ne 'Highest' -or [string]$p.UserId -notmatch '(?i)(^|\\)Administrator$|^S-1-5-21-.*-500$'){throw 'BOOT_TASK_PRINCIPAL_NOT_S4U_ADMIN_HIGHEST'}
}

function Get-MapTaskUpstreamAction {
  # The canonical map action with the boot gate added; already-gated actions come back unchanged.
  param([Parameter(Mandatory=$true)]$MapTask,[Parameter(Mandatory=$true)][string]$MapLauncherPath,[ValidateRange(1,3600)][int]$Seconds=$BootTaskUpstreamWaitSeconds)
  if([IO.File]::ReadAllText($MapLauncherPath) -notmatch '\$UpstreamWaitSeconds'){throw 'BOOT_MAP_LAUNCHER_TOO_OLD'}
  $action=@($MapTask.Actions)[0]
  $arguments=[string]$action.Arguments
  if($arguments -notmatch '-UpstreamWaitSeconds\b'){$arguments+=" -UpstreamWaitSeconds $Seconds"}
  return (New-ScheduledTaskAction -Execute $action.Execute -Argument $arguments -WorkingDirectory $action.WorkingDirectory)
}

function Register-ServerBootTasks {
  # Copies the map task's principal and settings object unchanged; only the action and the (boot) trigger are its own.
  param([Parameter(Mandatory=$true)][string]$OpsRoot,[Parameter(Mandatory=$true)]$MapTask,
    [Parameter(Mandatory=$true)][string]$LoginTaskName,[Parameter(Mandatory=$true)][string]$CharTaskName)
  Assert-BootPrincipal -Task $MapTask
  $shell=@($MapTask.Actions)[0].Execute
  foreach($t in @(@{name=$LoginTaskName;file='login-launcher.ps1'},@{name=$CharTaskName;file='char-launcher.ps1'})){
    $arguments='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f (Join-Path $OpsRoot $t.file)
    $action=New-ScheduledTaskAction -Execute $shell -Argument $arguments -WorkingDirectory $OpsRoot
    Register-ScheduledTask -TaskName $t.name -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $MapTask.Principal -Settings $MapTask.Settings -Force -ErrorAction Stop|Out-Null
  }
}

function Start-CanonicalServerTasks {
  # login -> char -> map, each through its task, in session 0 and past its gate before the next one starts.
  param([Parameter(Mandatory=$true)][string]$OpsRoot,[Parameter(Mandatory=$true)]$Config,
    [string]$LoginTaskName='GhostIslandRO-CanonicalLogin',[string]$CharTaskName='GhostIslandRO-CanonicalChar',[string]$MapTaskName='GhostIslandRO-CanonicalMap',
    [ValidateRange(1,600000)][int]$TimeoutMilliseconds=120000)
  $runtime=Join-Path ([IO.Path]::GetFullPath((Join-Path $OpsRoot '..\..'))) '.local\ro-stack'
  $rathena=Join-Path $runtime 'rathena'
  $logs=Join-Path $runtime 'logs'
  $state=Join-Path $runtime 'state.json'
  $loginExe=Join-Path $rathena 'login-server.exe';$charExe=Join-Path $rathena 'char-server.exe';$mapExe=Join-Path $rathena 'map-server.exe'
  $login=Start-ServerTask -Name 'login' -TaskName $LoginTaskName -ExePath $loginExe -StatePath $state -LogsRoot $logs -TimeoutMilliseconds $TimeoutMilliseconds
  Wait-LoginGate -LoginPid $login.pid -CreationTicks $login.creation_ticks -ExePath $loginExe -StdoutPath $login.stdout -LoginPort ([int]$Config.LoginPort) -TimeoutMilliseconds $TimeoutMilliseconds|Out-Null
  $char=Start-ServerTask -Name 'char' -TaskName $CharTaskName -ExePath $charExe -StatePath $state -LogsRoot $logs -TimeoutMilliseconds $TimeoutMilliseconds
  Wait-CharGate -CharPid $char.pid -CreationTicks $char.creation_ticks -ExePath $charExe -StdoutPath $char.stdout -StderrPath $char.stderr -CharPort ([int]$Config.CharacterPort) -LoginPort ([int]$Config.LoginPort) -TimeoutMilliseconds $TimeoutMilliseconds|Out-Null
  $map=Start-ServerTask -Name 'map' -TaskName $MapTaskName -ExePath $mapExe -StatePath $state -LogsRoot $logs -TimeoutMilliseconds $TimeoutMilliseconds
  Wait-MapReady -NewMapId $map.pid -OldMapId 0 -ExpectedPath $mapExe -LogPath $map.stdout -MapPort ([int]$Config.MapPort) -CharPort ([int]$Config.CharacterPort) -TimeoutMilliseconds $TimeoutMilliseconds -ExpectedCreationTicks $map.creation_ticks|Out-Null
  return [ordered]@{login=$login;char=$char;map=$map}
}
