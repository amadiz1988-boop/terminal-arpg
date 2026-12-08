param([string]$Tool,[string]$Root,[ValidateSet('deploy','rollback')][string]$Action='deploy',[Alias('Plan')][switch]$PlanOnly,[string]$Fault,[string]$Mutation=$env:G211_RUNTIME_MUTATION)
$ErrorActionPreference='Stop'
$target=Join-Path $Root 'target'
if(-not (Test-Path -LiteralPath (Join-Path $Root 'fixture.json'))){throw 'OWNED_FIXTURE_REQUIRED'}
$script:fixture=Get-Content -LiteralPath (Join-Path $Root 'fixture.json') -Raw|ConvertFrom-Json
$script:live=$true;$script:pidValue=101;$script:moves=0;$script:restores=0;$script:starts=0
$script:clock=[datetime]'2026-11-02T10:00:00Z'
function Event([string]$kind){
  $bytes=[ordered]@{}
  foreach($rel in $script:fixture.files){
    $p=Join-Path $target $rel
    $bytes[$rel]=if(Test-Path -LiteralPath $p -PathType Leaf){[Convert]::ToBase64String([IO.File]::ReadAllBytes($p))}else{'ABSENT'}
  }
  [IO.File]::AppendAllText((Join-Path $Root 'events.jsonl'),(([ordered]@{kind=$kind;live=$script:live;bytes=$bytes}|ConvertTo-Json -Compress -Depth 5)+"`n"))
}
function Get-CimInstance { [pscustomobject]@{ProcessId=$script:pidValue;SessionId=0;CreationDate=$script:clock;CommandLine='fixture-dashboard'} }
function Get-NetTCPConnection { if($script:live){[pscustomobject]@{OwningProcess=$script:pidValue}} }
function Get-ScheduledTask { [pscustomobject]@{State=if($script:live){'Running'}else{'Ready'};Actions=@([pscustomobject]@{Arguments='dashboard-service.ps1 start'})} }
function Start-ScheduledTask {
  Event 'start';$script:starts++;$script:pidValue++
  $script:live=-not ($Fault -eq 'start' -and $script:starts -eq 1)
}
function Start-Sleep {}
function Get-Date { $script:clock=$script:clock.AddSeconds(100);return $script:clock }
function Invoke-WebRequest { [pscustomobject]@{StatusCode=200} }
function Invoke-Probe {
  $arguments=@($args);$out=$arguments[$arguments.IndexOf('-OutFile')+1]
  if($arguments -contains '-OutFile'){
    $verify=($arguments -join ' ') -match 'verify.ps1'
    if($verify){Event 'verify'}
    $result=if($verify -and (($Fault -in 'verify','active' -and $script:starts -eq 1) -or ($Fault -eq 'preverify' -and $script:starts -eq 0))){'FAIL'}else{'PASS'}
    $notPass=if($result -eq 'PASS'){@()}elseif($Fault -eq 'active'){@('active_chars')}else{@('health')}
    [IO.File]::WriteAllText($out,(@{result=$result;not_pass=$notPass;served_ok=$true}|ConvertTo-Json))
  }
}
function Start-Process {
  param($FilePath,$ArgumentList,[switch]$NoNewWindow,[switch]$Wait,[switch]$PassThru,$RedirectStandardOutput,$RedirectStandardError)
  if($ArgumentList -contains 'stop'){
    Event 'stop'
    if($Fault -eq 'stop' -or ($Fault -eq 'start' -and $script:starts -eq 1)){throw 'INJECTED_STOP_FAILURE'}
    $script:live=$false
  }else{
    $status=if($Fault -in 'environment','restore' -and $script:starts -eq 1){'FAIL'}else{'PASS'}
    [IO.File]::WriteAllText($RedirectStandardOutput,(@{status=$status;missing=@()}|ConvertTo-Json))
  }
  [pscustomobject]@{ExitCode=0}
}
function Move-Item {
  param($LiteralPath,$Destination,[switch]$Force)
  $restore=$LiteralPath -match '\.g211(?:restore|rollback)\.tmp$'
  if($restore){$script:restores++;Event 'restore'}else{$script:moves++;Event 'move'}
  if($Fault -eq 'move' -and -not $restore -and $script:moves -eq 2){throw 'INJECTED_MOVE_FAILURE'}
  if($Fault -eq 'restore' -and $restore -and $script:restores -eq 2){throw 'INJECTED_RESTORE_FAILURE'}
  Microsoft.PowerShell.Management\Move-Item -LiteralPath $LiteralPath -Destination $Destination -Force
}
$source=[IO.File]::ReadAllText((Join-Path $Tool "$Action-211.ps1"))
$source=$source.Replace('$here=$PSScriptRoot',('$here='''+$Tool.Replace("'","''")+''''))
$source=$source.Replace('$ps=(Get-Command powershell.exe).Source',"`$ps='Invoke-Probe'")
# Mutation operators stay in memory; no product files are written.
if($Mutation -eq 'late-stop'){
  $pattern='(?m)^  if\(\$plan.restart_dashboard -and -not \$FixtureRoot\)\{\$stopped=Stop-DashboardViaService[^\r\n]+'
  $match=[regex]::Match($source,$pattern)
  if(-not $match.Success){throw 'MUTATION_ANCHOR_MISSING'}
  $source=$source.Remove($match.Index,$match.Length)
  $source=$source.Replace("  `$result.stages.swap_done=Now8",($match.Value+"`n  `$result.stages.swap_done=Now8"))
}
if($Mutation -eq 'ungrouped-restore'){
  if(-not $source.Contains('Restore-Files $plan.files')){throw 'MUTATION_ANCHOR_MISSING'}
  $source=$source.Replace('Restore-Files $plan.files','Restore-Files @($plan.files | Select-Object -First 1)')
}
$args2=@{DeployId='runtime';ProductionRoot=$target;RunRoot=(Join-Path $Root 'runs');VerifyTimeoutSeconds=10}
if($Action -eq 'deploy'){
  $args2.CandidateDir=Join-Path $Root 'candidate';$args2.SourceCommit='a'*40
  if($script:fixture.remove){$args2.RemovePaths=@($script:fixture.remove)}
}
if($PlanOnly){$args2.DryRun=$true}else{$args2.Execute=$true;$args2.Worker=$true}
. ([scriptblock]::Create($source)) @args2
