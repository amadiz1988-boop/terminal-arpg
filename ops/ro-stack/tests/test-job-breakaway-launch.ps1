param([string]$EvidenceRoot = (Join-Path $env:TEMP ('ci824-cim-test-'+[Guid]::NewGuid().ToString('N'))))
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\job-breakaway-launch.ps1')
New-Item -ItemType Directory -Path $EvidenceRoot -ErrorAction Stop | Out-Null
$EvidenceRoot=[IO.Path]::GetFullPath($EvidenceRoot)
$checks=@()
function Check([bool]$Condition,[string]$Name) {
  $script:checks+=@{name=$Name;pass=$Condition}
  if (-not $Condition) { throw ('FAIL '+$Name) }
}
$shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$env:CI824_PROBE_MARKER='CIM exact unicode value '+[char]0x4E2D
$target=Join-Path $EvidenceRoot 'harmless-target.ps1'
@'
param([string]$Text)
[Console]::OutputEncoding=[Text.Encoding]::UTF8
[pscustomobject]@{text=$Text;cwd=[Environment]::CurrentDirectory;marker=$env:CI824_PROBE_MARKER;module_path=$env:PSModulePath}|ConvertTo-Json -Compress|Write-Output
[Console]::Error.WriteLine('exact stderr')
Start-Sleep -Milliseconds 800
exit 7
'@ | Set-Content -LiteralPath $target -Encoding UTF8
$launch=$null;$survivor=$null
try {
  $out=Join-Path $EvidenceRoot 'target.out';$err=Join-Path $EvidenceRoot 'target.err'
  $launch=Start-CimDetachedLauncher -FilePath $shell -ArgumentList @('-NoProfile','-File',$target,'-Text','spaces "quoted" tail\') -WorkingDirectory $EvidenceRoot -StandardOutput $out -StandardError $err
  Check ($launch.Evidence.caller.in_any_job -eq $true) 'representative_caller_inside_job'
  Check ($launch.Evidence.worker.in_any_job -eq $false) 'worker_outside_every_job'
  Check ($launch.Evidence.child.in_any_job -eq $false) 'launcher_outside_every_job'
  Check ($launch.WaitForExit(15000)) 'bounded_completion'
  Check ($launch.ExitCode -eq 7) 'exit_code_preserved'
  $readback=Get-Content -LiteralPath $out -Raw -Encoding UTF8|ConvertFrom-Json
  Check ($readback.text -ceq 'spaces "quoted" tail\') 'exact_argument_quoting'
  Check ($readback.cwd -ieq $EvidenceRoot) 'working_directory_preserved'
  Check ($readback.marker -ceq $env:CI824_PROBE_MARKER -and $readback.module_path -ceq $env:PSModulePath) 'unicode_environment_preserved'
  Check ((Get-Content -LiteralPath $err -Raw).Trim() -ceq 'exact stderr') 'stdio_file_backed'
  $collision=$null
  try { Start-CimDetachedLauncher -FilePath $shell -WorkingDirectory $EvidenceRoot -StandardOutput $out -StandardError $err|Out-Null } catch {$collision=$_.Exception.Message}
  Check ($collision -eq 'CIM_LOG_ALREADY_EXISTS') 'duplicate_logs_fail_before_launch'
  $first=$launch.Evidence;$launch.Close();$launch=$null
  $descendantFile=Join-Path $EvidenceRoot 'descendant.json'
  $target2=Join-Path $EvidenceRoot 'descendant-target.ps1'
  $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes('Start-Sleep -Seconds 45'))
  $body="`$p=Start-Process -FilePath '$shell' -ArgumentList @('-NoProfile','-EncodedCommand','$encoded') -WindowStyle Hidden -PassThru; @{pid=`$p.Id;started=`$p.StartTime.ToUniversalTime().ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath '$descendantFile';Start-Sleep -Milliseconds 800"
  [IO.File]::WriteAllText($target2,$body)
  $launch=Start-CimDetachedLauncher -FilePath $shell -ArgumentList @('-NoProfile','-File',$target2) -WorkingDirectory $EvidenceRoot -StandardOutput (Join-Path $EvidenceRoot 'desc.out') -StandardError (Join-Path $EvidenceRoot 'desc.err')
  Check ($launch.WaitForExit(15000) -and $launch.ExitCode -eq 0) 'launcher_and_worker_exit'
  $identity=Get-Content $descendantFile -Raw|ConvertFrom-Json
  $survivor=Get-Process -Id $identity.pid
  Check ($survivor.StartTime.ToUniversalTime().ToString('o') -ceq $identity.started -and -not $survivor.HasExited) 'descendant_survives_launcher_exit'
  Check ((Test-ProcessInAnyJob $survivor.Id) -eq $false) 'descendant_outside_every_job'
  $desc=Get-LaunchProcessIdentity $survivor.Id
  $second=$launch.Evidence;$launch.Close();$launch=$null
  $failed=Join-Path $EvidenceRoot 'unsafe-worker.failed.json'
  $rejected=$null
  try { Invoke-CimLauncherWorker @{token='isolated';failed=$failed} } catch {$rejected=$_.Exception.Message}
  Check ($rejected -eq 'CIM_WORKER_STILL_IN_JOB' -and (Read-LaunchEvidence $failed).error -eq $rejected) 'worker_in_job_rejected_before_target'
  $tokens=$null;$errors=$null
  $adapterAst=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '..\native-runtime-adapter.ps1'),[ref]$tokens,[ref]$errors)
  Check ($errors.Count -eq 0) 'adapter_parse'
  $fn=$adapterAst.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-BoundedLauncher'},$true)
  Invoke-Expression $fn.Extent.Text
  # The monitor sees an empty isolated stack. Filtered process identity reads
  # remain real for the harmless worker/launcher; no Production API is called.
  function Get-NetTCPConnection { return @() }
  function Get-CimInstance { param($ClassName,$Filter) if($Filter){CimCmdlets\Get-CimInstance -ClassName $ClassName -Filter $Filter} }
  $fakeLauncher=Join-Path $EvidenceRoot 'harmless-canonical-launcher.ps1'
  [IO.File]::WriteAllText($fakeLauncher,"param([string]`$Action);if(`$Action -cne 'restart'){exit 9};Start-Sleep -Milliseconds 800;exit 0")
  $integrated=Invoke-BoundedLauncher $fakeLauncher 'restart' (Join-Path $EvidenceRoot 'adapter') 15 $true
  Check ($integrated.exit_code -eq 0 -and $integrated.job_independence.mechanism -eq 'LOCAL_CIM_WIN32_PROCESS_CREATE') 'adapter_recovery_integration'
  Write-LaunchEvidence (Join-Path $EvidenceRoot 'proof.json') @{pass=$true;checks=$checks;first=$first;second=$second;surviving_descendant=$desc;adapter=$integrated;production_touched=$false}
  Write-Output ('CIM_DETACHED_LAUNCH_PASS checks='+$checks.Count+' evidence='+$EvidenceRoot)
} finally {
  if ($survivor -and -not $survivor.HasExited) {$survivor.Kill();$survivor.WaitForExit()}
  if ($launch) {if(-not $launch.HasExited){$launch.Kill()};$launch.Close()}
}
