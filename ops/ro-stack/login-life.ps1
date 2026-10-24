# login-server lifecycle promoted from boot-1024 / D42; parameterized root and configured port. restart-group.ps1 never touches login, so this reuses the
# production lifecycle primitives as-is: graceful-console-signal.ps1 (CTRL_C, same session, never kills; the same helper
# ro-stack.ps1 Stop-TrackedProcesses uses for login) and CharLifecycleNative.Start from char-lifecycle.lib.ps1 run in a
# CIM-created worker outside every job (the Start-CharDetached mechanism: own hidden console, file stdout/stderr,
# canonical command line = quoted exe path, cwd = rathena root). state.json: only the `login` entry is replaced.
# Actions: probe (read-only) | stop | start. Result JSON -> -OutFile.
param([Parameter(Mandatory=$true)][ValidateSet('probe','stop','start','worker','ready-check')][string]$Action,[string]$OutFile,[string]$RequestPath,[string]$ProductionRoot='C:/Users/Administrator/ghost-island-production/ro-stack')
$ErrorActionPreference='Stop'
$prod=[IO.Path]::GetFullPath($ProductionRoot)
$ops=Join-Path $prod 'ops\ro-stack'; $runtime=Join-Path $prod '.local\ro-stack'; $rathena=Join-Path $runtime 'rathena'
$logs=Join-Path $runtime 'logs'; $statePath=Join-Path $runtime 'state.json'
$exe=Join-Path $rathena 'login-server.exe'; $helper=Join-Path $ops 'graceful-console-signal.ps1'
$port=[int](Import-PowerShellDataFile -LiteralPath (Join-Path $ops 'stack.config.psd1')).LoginPort
. (Join-Path $ops 'char-lifecycle.lib.ps1')
function Out($o){$j=$o|ConvertTo-Json -Depth 6;if($OutFile){[IO.File]::WriteAllText($OutFile,$j,[Text.UTF8Encoding]::new($false))};$j}
# Ready = same process generation alive, its log says ready, and it is the only 6901 listener.
function Test-LoginReady([int]$LoginPid,[long]$Ticks,[string]$Stdout){
  $q=Get-CimInstance Win32_Process -Filter "ProcessId=$LoginPid"
  if(-not $q -or (Compare-MapProcessIdentity -Process $q -ExpectedPath $exe -ExpectedCreationTicks $Ticks) -eq 'Different'){throw 'LOGIN_EXITED'}
  $l=@(Get-MapTcpConnection -State Listen -LocalPort $port)
  return ((Read-MapSharedLog -Path $Stdout).Contains('The login-server is ready') -and $l.Count -gt 0 -and @($l|Where-Object {[int]$_.OwningProcess -ne $LoginPid}).Count -eq 0)
}
function Get-LoginEntry{@((Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw|ConvertFrom-Json).processes|Where-Object name -eq 'login')}

if($Action -eq 'worker'){
  # CIM worker: never waits for login; publishes state first, then evidence.
  $r=[IO.File]::ReadAllText($RequestPath)|ConvertFrom-Json
  try{
    if(Test-CharProcessInJob $PID){throw 'LOGIN_LAUNCHER_IN_JOB'}
    if(@(Get-RuntimeProcess -ExePath $r.exe).Count){throw 'LOGIN_ALREADY_RUNNING'}
    foreach($f in @($r.stdout,$r.stderr)){if(Test-Path -LiteralPath $f){throw 'LOGIN_LOG_ALREADY_EXISTS'}}
    Initialize-CharLifecycleNative
    $id=[CharLifecycleNative]::Start($r.exe,$r.command_line,$r.cwd,$r.stdout,$r.stderr)
    $state=Get-Content -LiteralPath $r.state -Encoding UTF8 -Raw|ConvertFrom-Json
    $entries=@($state.processes|Where-Object name -ne 'login')
    $state.processes=@([pscustomobject]@{name='login';id=$id;path=$r.exe;stdout=$r.stdout;stderr=$r.stderr})+$entries
    $pending=$r.state+'.'+[guid]::NewGuid().ToString('N')+'.pending'
    [IO.File]::WriteAllText($pending,($state|ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
    [IO.File]::Replace($pending,$r.state,[NullString]::Value)
    $p=Get-CimInstance Win32_Process -Filter "ProcessId=$id"
    $inJob=$false;try{if($p){$inJob=Test-CharProcessInJob $id}}catch{}
    [IO.File]::WriteAllText($r.started,([ordered]@{token=$r.token;pid=$id;creation_ticks=$(if($p){([datetime]$p.CreationDate).ToUniversalTime().Ticks}else{0});
      session=$(if($p){[int]$p.SessionId}else{-1});command_line=$(if($p){[string]$p.CommandLine}else{''});worker_pid=$PID;login_in_job=$inJob}|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
  }catch{[IO.File]::WriteAllText($r.failed,([ordered]@{token=$r.token;error=$_.Exception.Message}|ConvertTo-Json),[Text.UTF8Encoding]::new($false));exit 1}
  exit 0
}

$res=[ordered]@{action=$Action;at=(Get-Date).ToString('o');exe=$exe;exe_sha256=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash}
try{
  $live=@(Get-RuntimeProcess -ExePath $exe)
  $res.live=@($live|ForEach-Object{[ordered]@{pid=$_.ProcessId;session=$_.SessionId;start=([datetime]$_.CreationDate).ToString('o');cmd=[string]$_.CommandLine}})
  $res.state_login=Get-LoginEntry
  $res.listen_6901=@(Get-MapTcpConnection -State Listen -LocalPort $port|ForEach-Object{$_.OwningProcess})
  if($Action -eq 'ready-check'){
    # read-only: the start gate evaluated against the running login (state.json entry)
    $p=$live[0];$e=@($res.state_login)[0]
    $res.ready=Test-LoginReady ([int]$p.ProcessId) (([datetime]$p.CreationDate).ToUniversalTime().Ticks) ([string]$e.stdout)
    $res.ready_wrong_pid=Test-LoginReady ([int]$p.ProcessId) (([datetime]$p.CreationDate).ToUniversalTime().Ticks) ([string]$e.stderr)
    $res.result='PASS'
  }
  elseif($Action -eq 'probe'){
    if($live.Count -eq 1){
      $p=$live[0];$probe=Join-Path $env:TEMP ('d42-login-probe-'+[guid]::NewGuid().ToString('N')+'.json')
      & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -TargetPid $p.ProcessId -ExpectedPath $exe -ExpectedCreationTicks (([datetime]$p.CreationDate).ToUniversalTime().Ticks) -ResultPath $probe -ProbeOnly 2>&1|Out-Null
      $res.console_probe=if(Test-Path -LiteralPath $probe){([IO.File]::ReadAllText($probe)|ConvertFrom-Json).status}else{'NO_RESULT'}
      if(Test-Path -LiteralPath $probe){Remove-Item -LiteralPath $probe}
    }
    $res.result='PASS'
  }
  elseif($Action -eq 'stop'){
    if($live.Count -ne 1){throw "LOGIN_LIVE_COUNT_$($live.Count)"}
    $p=$live[0];$ticks=([datetime]$p.CreationDate).ToUniversalTime().Ticks
    if(@($res.state_login).Count -ne 1 -or [int]$res.state_login[0].id -ne [int]$p.ProcessId){throw 'LOGIN_STATE_IDENTITY_MISMATCH'}
    if(-not (Test-CharCommandLine -CommandLine $p.CommandLine -ExePath $exe)){throw 'LOGIN_COMMAND_LINE_NOT_CANONICAL'}
    $res.old_pid=[int]$p.ProcessId;$res.old_command_line=[string]$p.CommandLine;$res.old_stdout=$res.state_login[0].stdout
    $sig=Join-Path $env:TEMP ('d42-login-signal-'+[guid]::NewGuid().ToString('N')+'.json')
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $helper -TargetPid $p.ProcessId -ExpectedPath $exe -ExpectedCreationTicks $ticks -ResultPath $sig 2>&1|Out-Null
    try{$s=if(Test-Path -LiteralPath $sig){[IO.File]::ReadAllText($sig)|ConvertFrom-Json}else{$null}}finally{if(Test-Path -LiteralPath $sig){Remove-Item -LiteralPath $sig}}
    if(-not $s -or $s.status -ne 'GRACEFUL_SIGNAL_SENT'){throw ('LOGIN_SIGNAL_FAILED:'+$(if($s){$s.error}else{'NO_RESULT'}))}
    $res.signal_sent_utc=$s.signal_sent_utc
    $w=[Diagnostics.Stopwatch]::StartNew()
    Wait-MapCondition -Watch $w -TimeoutMilliseconds 30000 -ErrorCode 'LOGIN_DID_NOT_EXIT' -Probe {$q=Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ProcessId)";(-not $q -or (Compare-MapProcessIdentity -Process $q -ExpectedPath $exe -ExpectedCreationTicks $ticks -Exiting) -eq 'Different')}|Out-Null
    $res.exit_utc=[datetime]::UtcNow.ToString('o')
    Wait-MapCondition -Watch $w -TimeoutMilliseconds 30000 -ErrorCode 'LOGIN_PORT_NOT_RELEASED' -Probe {-not @(Get-MapTcpConnection -State Listen -LocalPort $port).Count}|Out-Null
    $res.seconds=[math]::Round($w.Elapsed.TotalSeconds,2);$res.result='PASS'
  }
  elseif($Action -eq 'start'){
    if($live.Count){throw 'LOGIN_ALREADY_RUNNING'}
    if(@(Get-MapTcpConnection -State Listen -LocalPort $port).Count){throw 'LOGIN_PORT_BUSY'}
    $token=[guid]::NewGuid().ToString('N');$stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+$token.Substring(0,8)
    $base=Join-Path $logs ('login-launch-'+$token)
    $req=[ordered]@{token=$token;exe=$exe;command_line=('"'+$exe+'"');cwd=$rathena;stdout=(Join-Path $logs ($stamp+'-login.out.log'));
      stderr=(Join-Path $logs ($stamp+'-login.err.log'));state=$statePath;started=$base+'.started.json';failed=$base+'.failed.json'}
    $reqPath=$base+'.request.json';[IO.File]::WriteAllText($reqPath,($req|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
    try{
      $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      $cmd='"'+$shell+'" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Action worker -RequestPath "'+$reqPath+'" -ProductionRoot "'+$prod+'"'
      $envv=[string[]]@(Get-ChildItem Env:|Where-Object {$_.Name -notlike 'PERSISTENT_AGENT_*' -and $_.Name -notin 'RO_DB_PASSWORD','MYSQL_PWD'}|ForEach-Object {$_.Name+'='+$_.Value})
      $si=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0;CreateFlags=[uint32]0x08000400;EnvironmentVariables=$envv}
      $c=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$cmd;CurrentDirectory=$rathena;ProcessStartupInformation=$si}
      if($c.ReturnValue -ne 0){throw ('LOGIN_LAUNCHER_CREATE_FAILED:'+$c.ReturnValue)}
      $wk=$null;try{$wk=Get-Process -Id $c.ProcessId -ErrorAction Stop}catch{}
      if($wk){if(-not $wk.WaitForExit(20000)){throw 'LOGIN_LAUNCHER_TIMEOUT'};$wk.Dispose()}
      if(Test-Path -LiteralPath $req.failed){throw ('LOGIN_LAUNCH_FAILED:'+([IO.File]::ReadAllText($req.failed)|ConvertFrom-Json).error)}
      if(-not (Test-Path -LiteralPath $req.started)){throw 'LOGIN_LAUNCH_RESULT_MISSING'}
      $ev=[IO.File]::ReadAllText($req.started)|ConvertFrom-Json
    }finally{foreach($f in @($reqPath,$req.started,$req.failed)){if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f}}}
    $res.launch=$ev;$res.stdout=$req.stdout
    if($ev.login_in_job){throw 'LOGIN_NOT_INDEPENDENT'}
    $w=[Diagnostics.Stopwatch]::StartNew()
    $lpid=[int]$ev.pid;$lticks=[long]$ev.creation_ticks;$lout=[string]$req.stdout
    Wait-MapCondition -Watch $w -TimeoutMilliseconds 60000 -ErrorCode 'LOGIN_READY_TIMEOUT' -Probe {Test-LoginReady $lpid $lticks $lout}|Out-Null
    $res.ready_seconds=[math]::Round($w.Elapsed.TotalSeconds,2);$res.ready_utc=[datetime]::UtcNow.ToString('o')
    $res.state_login_after=Get-LoginEntry;$res.result='PASS'
  }
}catch{$res.result='FAIL';$res.error=$_.Exception.Message;Out $res;exit 1}
Out $res
