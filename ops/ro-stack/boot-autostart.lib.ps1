# One boot attempt, not a supervisor. All operations throw on failure.
# Wait-MapCondition is the existing bounded lifecycle dependency gate.
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')

function Assert-BootNotHeld {
  param([string]$HoldFile)
  if(Test-Path -LiteralPath $HoldFile){throw 'BOOT_HOLD'}
}

function Wait-BootDatabase {
  param([int]$Port,[string]$HoldFile,[ValidateRange(1,600000)][int]$TimeoutMilliseconds=180000)
  Assert-BootNotHeld -HoldFile $HoldFile
  Wait-MapCondition -Watch ([Diagnostics.Stopwatch]::StartNew()) -TimeoutMilliseconds $TimeoutMilliseconds -ErrorCode 'BOOT_DB_TIMEOUT' -Probe {
    Assert-BootNotHeld -HoldFile $HoldFile
    [bool]@(Get-MapTcpConnection -State Listen -LocalPort $Port).Count
  }|Out-Null
}

function Invoke-BootChild {
  param([string]$Script,[string[]]$Arguments,[hashtable]$Parameters=@{},[string]$LogPrefix,[ValidateRange(1,600000)][int]$TimeoutMilliseconds=180000)
  $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  # Encode arguments as PS literals, not command-line fragments (spaces/apostrophes stay data).
  $literals=@($Script)+@($Arguments)|Where-Object {$null -ne $_}|ForEach-Object {"'"+$_.Replace("'","''")+"'"}
  $named=foreach($key in $Parameters.Keys){
    if($key -notmatch '^[A-Za-z][A-Za-z0-9]*$'){throw 'BOOT_PARAMETER_NAME_INVALID'}
    if($Parameters[$key] -is [bool]){'-'+$key+':$'+([string]$Parameters[$key]).ToLowerInvariant()}
    else{'-'+$key+" '"+([string]$Parameters[$key]).Replace("'","''")+"'"}
  }
  $command="`$ErrorActionPreference='Stop';`$global:LASTEXITCODE=0;try{ & "+($literals -join ' ')+' '+($named -join ' ')+"; `$ok=`$?; if(-not `$ok -and `$LASTEXITCODE -eq 0){exit 1};exit `$LASTEXITCODE }catch{Write-Error 'BOOT_CHILD_INVOCATION_FAILED' -ErrorAction Continue;exit 1}"
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
  $p=Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand',$encoded) -WindowStyle Hidden -RedirectStandardOutput ($LogPrefix+'.out.log') -RedirectStandardError ($LogPrefix+'.err.log') -PassThru
  try{
    $null=$p.Handle
    if(-not $p.WaitForExit($TimeoutMilliseconds)){throw ('BOOT_CHILD_TIMEOUT:left_running_pid='+$p.Id)}
    if($p.ExitCode -ne 0){throw ('BOOT_CHILD_FAILED:'+$p.ExitCode)}
  }finally{$p.Dispose()}
}

function Invoke-BootAutostartFlow {
  param([Parameter(Mandatory=$true)][hashtable]$Ops)
  & $Ops.Audit 'boot' 'BEGIN'
  $step='boot'
  try{
    foreach($name in @('Database','Login','Group','Dashboard')){
      $step=$name.ToLowerInvariant()
      if(& $Ops.Hold){throw 'BOOT_HOLD'}
      & $Ops.Audit $step 'BEGIN'
      & $Ops[$name]
      & $Ops.Audit $step 'PASS'
    }
    & $Ops.Audit 'boot' 'PASS'
  }catch{
    & $Ops.Audit $step 'FAIL'
    & $Ops.Audit 'boot' 'FAIL'
    throw
  }
}
