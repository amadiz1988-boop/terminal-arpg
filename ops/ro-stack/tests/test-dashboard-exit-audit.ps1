[CmdletBinding()]
param()
# G8L-211 dash-exitlog: exits we did not initiate must leave UNEXPECTED_EXIT in lifecycle-audit.log.
# Real throwaway child processes (powershell, never node/dashboard); no 8788, no production runtime.
$ErrorActionPreference='Stop'
$sourceRoot=(Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$servicePath=Join-Path $sourceRoot 'ops\ro-stack\dashboard-service.ps1'
$source=[IO.File]::ReadAllText($servicePath)
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'SERVICE_PARSE_FAILED'}
function Get-FunctionText([string]$name){
  $node=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  if(-not $node){throw "FUNCTION_NOT_FOUND:$name"}
  return $node.Extent.Text
}
$start=$source.IndexOf('  $child=Get-DashboardProcess')
$end=$source.IndexOf('  exit 0',$start)
if($start -lt 0 -or $end -le $start){throw 'SUPERVISOR_LOOP_NOT_FOUND'}
$loop=[scriptblock]::Create($source.Substring($start,$end-$start))
$work=Join-Path ([IO.Path]::GetTempPath()) ('dash-exit-audit-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work|Out-Null
$auditPath=Join-Path $work 'lifecycle-audit.log'
Invoke-Expression (Get-FunctionText 'Write-Audit')
function Assert-Case([bool]$value,[string]$message){if(-not $value){throw $message}}
function Get-Audit {if([IO.File]::Exists($auditPath)){return [IO.File]::ReadAllText($auditPath)};return ''}
try{
  # Supervisor loop: model.Mode = 'self-exit' (child exits 3 by itself) | 'stop' (desired state removed, then child dies).
  $SupervisorId='owner';$supervisorPath='fixture-supervisor';$statePath='fixture-state';$scriptPath='fixture-dashboard'
  function Read-State {param($path);if($path -eq $supervisorPath){$model.Reads++;if($model.Mode -eq 'stop' -and $model.Reads -gt 2){return $null};if($model.Reads -gt 3){return @{id='successor'}};return @{id='owner'}};return @{pid=0}}
  function Test-Path {param($LiteralPath);return $true}
  function Get-DashboardProcess {return $null}
  function Get-OwnedProcess {param($processId,$startTicks,$name,$entry);return $null}
  function Remove-OldDashboardLogs {}
  function Remove-Item {param($LiteralPath,[switch]$Force,$ErrorAction)}
  function Start-Sleep {param([int]$Seconds,[int]$Milliseconds)}
  function Start-DashboardChild {
    $model.Starts++
    if($model.Starts -gt 1){return $null}
    $code=if($model.Mode -eq 'stop'){'Start-Sleep -Seconds 30'}else{'exit 3'}
    $p=Start-Process -FilePath (Get-Command powershell.exe).Source -ArgumentList @('-NoProfile','-Command',$code) -WindowStyle Hidden -PassThru
    if($model.Mode -eq 'stop'){Stop-Process -Id $p.Id -Force;[void]$p.WaitForExit(5000)}else{[void]$p.WaitForExit(15000)}
    return $p
  }
  $model=@{Mode='self-exit';Reads=0;Starts=0}
  & $loop
  $audit=Get-Audit
  Assert-Case ($audit -match 'UNEXPECTED_EXIT exit=3') ("SELF_EXIT_NOT_MARKED:`n"+$audit)
  Assert-Case ($audit -match 'pid=\d+') 'EXIT_PID_MISSING'
  Microsoft.PowerShell.Management\Remove-Item -LiteralPath $auditPath -Force -ErrorAction SilentlyContinue
  $model=@{Mode='stop';Reads=0;Starts=0}
  & $loop
  $audit=Get-Audit
  Assert-Case ($audit -match 'child_exit') ("STOP_EXIT_NOT_RECORDED:`n"+$audit)
  Assert-Case ($audit -notmatch 'UNEXPECTED') ("STOP_MARKED_UNEXPECTED:`n"+$audit)
  Write-Output 'EXIT_AUDIT_SUPERVISOR=PASS self_exit=UNEXPECTED_EXIT(exit=3) stop=not_unexpected real_child_processes=YES'

  # Start-time stale state: state.json left behind (stop always removes it) with a dead pid = exit we did not initiate.
  Invoke-Expression (Get-FunctionText 'Write-StaleExitAudit')
  $cases=@(
    @{Name='dead-child';Child=@{pid=4242};Alive=$false;Expect='UNEXPECTED_EXIT pid=4242'},
    @{Name='live-child';Child=@{pid=4242};Alive=$true;Expect=$null},
    @{Name='no-state';Child=$null;Alive=$false;Expect=$null}
  )
  foreach($case in $cases){
    Microsoft.PowerShell.Management\Remove-Item -LiteralPath $auditPath -Force -ErrorAction SilentlyContinue
    $model=@{Child=$case.Child;Alive=$case.Alive}
    function Read-State {param($path);return $model.Child}
    function Get-DashboardProcess {if($model.Alive){return [pscustomobject]@{Id=4242}};return $null}
    Write-StaleExitAudit
    $audit=Get-Audit
    if($case.Expect){Assert-Case ($audit -match [regex]::Escape($case.Expect)) ("STALE_NOT_MARKED:"+$case.Name)}
    else{Assert-Case ($audit -notmatch 'UNEXPECTED') ("STALE_FALSE_POSITIVE:"+$case.Name)}
  }
  Assert-Case ($source -match '(?m)^if\(-not\(Get-SupervisorProcess\)\)\{Write-StaleExitAudit\}?
\$supervisorEnabled|(?m)^if\(-not\(Get-SupervisorProcess\)\)\{Write-StaleExitAudit\}?
if\(\$supervisorEnabled\)') 'STALE_AUDIT_NOT_CALLED_AT_START'
  Write-Output 'EXIT_AUDIT_STALE_STATE=PASS cases=3 start_call_site=PASS'
}finally{Microsoft.PowerShell.Management\Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue}
