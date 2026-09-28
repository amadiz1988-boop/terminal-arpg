param([Parameter(Mandatory=$true)][string]$EvidenceRoot)
$ErrorActionPreference='Stop'
$ops=Split-Path -Parent $PSScriptRoot
. (Join-Path $ops 'job-breakaway-launch.ps1')
New-Item -ItemType Directory -Path $EvidenceRoot -ErrorAction Stop | Out-Null
$EvidenceRoot=[IO.Path]::GetFullPath($EvidenceRoot)
$checks=@();$known=@();$completed=$false
function Check([bool]$Pass,[string]$Name) {
  $script:checks+=@{name=$Name;pass=$Pass}
  if(-not $Pass){throw ('FAIL '+$Name)}
}
function Read-TestRows([string]$Path) {
  if(-not (Test-Path -LiteralPath $Path -PathType Leaf)){return @()}
  $decoded=ConvertFrom-Json -InputObject (Get-Content -LiteralPath $Path -Raw)
  # Windows PowerShell 5.1 returns an array as one pipeline object. Explicit
  # enumeration makes the shape identical for one row and for three rows.
  foreach($row in $decoded){Write-Output $row}
}
function Get-ReadyIdentity([int]$TestPid,[DateTime]$ExpectedStart,[string]$ExpectedPath) {
  $deadline=[DateTime]::UtcNow.AddSeconds(5)
  $start=$ExpectedStart.ToUniversalTime()
  do {
    $process=Get-Process -Id $TestPid -ErrorAction SilentlyContinue
    $meta=Get-CimInstance Win32_Process -Filter ('ProcessId='+$TestPid) -ErrorAction SilentlyContinue
    if($process -and $meta -and $meta.ExecutablePath -and $process.StartTime.ToUniversalTime().Ticks -eq $start.Ticks -and
        $meta.ExecutablePath -ieq $ExpectedPath){return [pscustomobject]@{process=$process;meta=$meta}}
    if($process -and $process.StartTime.ToUniversalTime().Ticks -ne $start.Ticks){throw 'TEST_PID_REUSED'}
    if([DateTime]::UtcNow -ge $deadline){throw ('TEST_IDENTITY_NOT_READY:'+ $TestPid)}
    Start-Sleep -Milliseconds 50
  }while($true)
}
function Stop-ExactTestProcess([object]$Row,[string]$CommandProof) {
  $process=Get-Process -Id ([int]$Row.pid) -ErrorAction SilentlyContinue
  if(-not $process){return @{pid=$Row.pid;result='ALREADY_EXITED'}}
  $expected=([DateTime]$Row.started).ToUniversalTime()
  $meta=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$Row.pid) -ErrorAction Stop
  if($process.StartTime.ToUniversalTime().Ticks -ne $expected.Ticks -or $meta.ExecutablePath -ine $shell -or
      $meta.CommandLine -notlike ('*'+$CommandProof+'*')){throw ('TEST_CLEANUP_IDENTITY_CHANGED:'+ $Row.pid)}
  $process.Kill();$process.WaitForExit()
  return @{pid=$Row.pid;result='STOPPED_EXACT_TEST_PROCESS';started=$expected.ToString('o')}
}
function Load-Function([string]$File,[string]$Name) {
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile($File,[ref]$tokens,[ref]$errors)
  if($errors.Count){throw 'PARSE_FAILED'}
  $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $Name},$true)
  if(-not $fn){throw 'FUNCTION_NOT_FOUND'}
  return $fn.Extent.Text
}
Invoke-Expression (Load-Function (Join-Path $ops 'native-runtime-adapter.ps1') 'Invoke-BoundedLauncher')
Invoke-Expression (Load-Function (Join-Path $ops 'deploy-dashboard-manifest.ps1') 'Invoke-DashboardService')
$shell=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$config=Join-Path $EvidenceRoot 'config.json'
[IO.File]::WriteAllText($config,'{"login":6901,"char":6122,"map":5122,"marker":"exact"}')
$configHash=(Get-FileHash $config).Hash
$env:CI824_START_FIXTURE=$EvidenceRoot
$env:CI824_CONFIG_HASH=$configHash
$env:CI824_LAUNCH_SHELL=$shell
$env:CI824_LAUNCH_MODULE_PATH=$env:PSModulePath
$env:CI824_FAIL_START='0'
$fake=Join-Path $EvidenceRoot 'canonical-launcher-fixture.ps1'
# Representative process-ownership integration only: harmless shells, no game
# binaries, ports, production paths, SQL or fixture transport.
@'
param([string]$Action)
$ErrorActionPreference='Stop'
if($Action -cne 'start'){throw 'ACTION_CHANGED'}
$root=$env:CI824_START_FIXTURE
if((Get-FileHash (Join-Path $root 'config.json')).Hash -cne $env:CI824_CONFIG_HASH){throw 'CONFIG_CHANGED'}
if($env:PSModulePath -cne $env:CI824_LAUNCH_MODULE_PATH){throw 'ENVIRONMENT_CHANGED'}
$rows=@();$children=@()
try {
  foreach($name in @('login','char','map')) {
    $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes('Start-Sleep -Seconds 90'))
    $p=Start-Process -FilePath $env:CI824_LAUNCH_SHELL -ArgumentList @('-NoProfile','-EncodedCommand',$encoded) -WorkingDirectory $root -WindowStyle Hidden -PassThru
    $children+=,$p
    $rows+=@{name=$name;pid=$p.Id;started=$p.StartTime.ToUniversalTime().ToString('o');exe=$env:CI824_LAUNCH_SHELL;cwd=$root;arguments=@('-NoProfile','-EncodedCommand',$encoded);config=$env:CI824_CONFIG_HASH}
    $rows|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $root 'native-identities.json') -Encoding UTF8
    if($env:CI824_FAIL_START -ceq '1'){throw 'EXPECTED_START_FAILURE'}
  }
  Start-Sleep -Milliseconds 800
} catch {
  foreach($p in $children){if(-not $p.HasExited){$p.Kill();$p.WaitForExit()}}
  throw
}
'@ | Set-Content -LiteralPath $fake -Encoding UTF8
try {
  $start=Invoke-BoundedLauncher $fake 'start' (Join-Path $EvidenceRoot 'native-logs') 20
  Check ($start.exit_code -eq 0) 'ordinary_start_completes'
  Check ($start.job_independence.caller.in_any_job -eq $true) 'real_caller_inside_job'
  Check ($start.job_independence.worker.in_any_job -eq $false -and $start.job_independence.child.in_any_job -eq $false) 'ordinary_launcher_outside_jobs'
  $rows=@(Read-TestRows (Join-Path $EvidenceRoot 'native-identities.json'))
  $known+=@($rows | ForEach-Object { [pscustomobject]@{pid=$_.pid;started=$_.started;kind='native'} })
  Check (($rows.name -join ',') -ceq 'login,char,map') 'startup_order_unchanged'
  Check ($rows.Count -eq 3 -and @($rows.pid|Select-Object -Unique).Count -eq 3) 'single_trio_only'
  foreach($r in $rows) {
    $identity=Get-ReadyIdentity ([int]$r.pid) ([DateTime]$r.started) $shell
    $p=$identity.process
    Check ($p.StartTime.ToUniversalTime().Ticks -eq ([DateTime]$r.started).ToUniversalTime().Ticks -and (Test-ProcessInAnyJob $p.Id) -eq $false) ($r.name+'_survives_launcher_outside_jobs')
    Check ($identity.meta.ExecutablePath -ieq $shell -and $r.exe -ieq $shell -and $r.cwd -ieq $EvidenceRoot -and $r.config -ceq $configHash -and $r.arguments[0] -ceq '-NoProfile') ($r.name+'_canonical_identity')
  }
  Check ((Get-FileHash $config).Hash -ceq $configHash) 'config_bytes_unchanged'
  foreach($r in $rows){$null=Stop-ExactTestProcess $r ([string]$r.arguments[2])}
  $env:CI824_FAIL_START='1'
  $failed=Invoke-BoundedLauncher $fake 'start' (Join-Path $EvidenceRoot 'failed-logs') 20
  Check ($failed.exit_code -ne 0) 'launch_failure_propagates'
  $failedRow=@(Read-TestRows (Join-Path $EvidenceRoot 'native-identities.json'))[0]
  Check ($null -eq (Get-Process -Id $failedRow.pid -ErrorAction SilentlyContinue)) 'canonical_failure_cleanup_preserved'
  $KrmPhase='web';$runRoot=Join-Path $EvidenceRoot 'web-logs'
  New-Item -ItemType Directory $runRoot | Out-Null
  $plan=@{Production=(Join-Path $EvidenceRoot 'dashboard-fixture')}
  $service=Join-Path $plan.Production 'ops/ro-stack/dashboard-service.ps1'
  New-Item -ItemType Directory (Split-Path $service) -Force|Out-Null
  @'
param([string]$Action)
if($Action -cne 'start'){throw 'ACTION_CHANGED'}
$p=Start-Process -FilePath $env:CI824_LAUNCH_SHELL -ArgumentList @('-NoProfile','-Command','Start-Sleep -Seconds 90') -WorkingDirectory $env:CI824_START_FIXTURE -WindowStyle Hidden -PassThru
@{pid=$p.Id;started=$p.StartTime.ToUniversalTime().ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $env:CI824_START_FIXTURE 'dashboard-identity.json')
Start-Sleep -Milliseconds 800
'@ | Set-Content -LiteralPath $service -Encoding UTF8
  Invoke-DashboardService 'start'
  $d=Get-Content (Join-Path $EvidenceRoot 'dashboard-identity.json') -Raw|ConvertFrom-Json
  $known+=,[pscustomobject]@{pid=$d.pid;started=$d.started;kind='dashboard'}
  $identity=Get-ReadyIdentity ([int]$d.pid) ([DateTime]$d.started) $shell
  $p=$identity.process
  Check ($script:krmDashboardLaunch.mechanism -ceq 'LOCAL_CIM_WIN32_PROCESS_CREATE') 'dashboard_uses_same_proven_helper'
  Check ($p.StartTime.ToUniversalTime().Ticks -eq ([DateTime]$d.started).ToUniversalTime().Ticks -and (Test-ProcessInAnyJob $p.Id) -eq $false) 'dashboard_survives_launcher_outside_jobs'
  $completed=$true
} finally {
  $cleanup=@()
  $known+=@(Read-TestRows (Join-Path $EvidenceRoot 'native-identities.json') | ForEach-Object {
    [pscustomobject]@{pid=$_.pid;started=$_.started;kind='native'}})
  if(Test-Path -LiteralPath (Join-Path $EvidenceRoot 'dashboard-identity.json')){
    $d=Get-Content (Join-Path $EvidenceRoot 'dashboard-identity.json') -Raw|ConvertFrom-Json
    $known+=,[pscustomobject]@{pid=$d.pid;started=$d.started;kind='dashboard'}
  }
  foreach($row in @($known | Sort-Object -Property @{Expression={$_.pid}},@{Expression={([DateTime]$_.started).ToUniversalTime().Ticks}} -Unique)){
    $proof=if($row.kind -eq 'native'){'UwB0AGEAcgB0AC0AUwBsAGUAZQBwACAALQBTAGUAYwBvAG4AZABzACAAOQAwAA=='}else{'Start-Sleep -Seconds 90'}
    $cleanup+=,(Stop-ExactTestProcess $row $proof)
  }
  Write-LaunchEvidence (Join-Path $EvidenceRoot 'cleanup.json') @{results=$cleanup;exact_identity_required=$true}
  if($completed){
    Write-LaunchEvidence (Join-Path $EvidenceRoot 'proof.json') @{pass=$true;checks=$checks;native=$start;dashboard=$script:krmDashboardLaunch;production_touched=$false;cleanup=$cleanup}
    Write-Output ('ORDINARY_START_PASS checks='+$checks.Count)
  }
}
