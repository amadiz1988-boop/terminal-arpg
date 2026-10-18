[CmdletBinding()]
param([string]$ScriptRoot,[string]$EvidencePath)
# I-41 deploy-55.ps1 / rollback-55.ps1 Get-Plan: item_db S1-S7 failures become blocker PROD_ITEMDB_NOT_HEALTHY(<codes>) (design 3.7, T9).
# The real Get-Plan (and the helpers it calls) are extracted from the scripts with the PowerShell AST and run in-process against a
# fixture production root. Win32_Process is mocked; -SkipPreflight is set so restart-map.ps1 is never started. Nothing leaves the fixture.
$ErrorActionPreference='Stop'
$libRoot=Split-Path -Parent $PSScriptRoot
if(-not $ScriptRoot){$ScriptRoot=$libRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
. (Join-Path $libRoot 'itemdb-guard.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-tools-fixture.lib.ps1')
$deployDir=Join-Path $ScriptRoot 'deploy-211'
$roots=[Collections.Generic.List[string]]::new()
$outDir=Join-Path ([IO.Path]::GetTempPath()) ('plan-tools-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($outDir)|Out-Null
function New-Root {$r=New-GuardFixtureRoot;$roots.Add($r);return $r}
function Invoke-PlanHarness {
  param([Parameter(Mandatory=$true)][string]$ScriptFile,[Parameter(Mandatory=$true)][hashtable]$Vars)
  $ast=[Management.Automation.Language.Parser]::ParseFile($ScriptFile,[ref]$null,[ref]$null)
  $fns=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in @('Sha','Rev','Get-Plan')},$true))
  Require ($fns.Count -ge 2 -and @($fns|Where-Object Name -eq 'Get-Plan').Count -eq 1) ('Get-Plan not found in '+$ScriptFile)
  foreach($k in $Vars.Keys){Set-Variable -Name $k -Value $Vars[$k]}
  foreach($f in $fns){Invoke-Expression $f.Extent.Text}
  function Get-CimInstance {
    param($ClassName,$Filter)
    return [pscustomobject]@{ProcessId=4242;SessionId=0;ExecutablePath=$script:mockMapPath;CreationDate=[datetime]::UtcNow}
  }
  return (Get-Plan)
}
function New-Deploy55Env([switch]$Isolated,[switch]$Protected,[switch]$Registered,[switch]$Unprotected) {
  $s=New-ToolsSlot (New-Root) -Isolated -Protected:$Protected -Registered:$Registered
  $cand=Join-Path $outDir ([guid]::NewGuid().ToString('N')+'.exe');[IO.File]::WriteAllText($cand,'candidate exe')
  $restartMap=Join-Path $s.root 'ops\ro-stack\restart-map.ps1';[IO.Directory]::CreateDirectory((Split-Path -Parent $restartMap))|Out-Null;[IO.File]::WriteAllText($restartMap,'# fixture')
  $script:mockMapPath=$s.exe
  return [pscustomobject]@{slot=$s;cand=$cand;restartMap=$restartMap}
}
function Deploy-Vars($e,[string]$Cand){
  $rel='.local\ro-stack\rathena\map-server.exe'
  return @{CandidateExe=$Cand;ProductionRoot=$e.slot.root;ExpectedCommit='abcdef1';SkipPreflight=$true;DeployId='plan-test';mode='DRY_RUN';here=$deployDir;run=$outDir
    rel=$rel;target=$e.slot.exe;restartMap=$e.restartMap;backupRoot=(Join-Path $e.slot.root 'deploy-backups\plan-test');backupFile=(Join-Path $e.slot.root 'deploy-backups\plan-test\prev\x')}
}
function Blockers($plan){return @($plan.blockers)}
function ItemDbBlockers($plan){return @(Blockers $plan|Where-Object {$_ -like 'PROD_ITEMDB_NOT_HEALTHY*'})}
try{
  $d55=Join-Path $deployDir 'deploy-55.ps1'
  Case 'deploy-55 Get-Plan: healthy protected registered item_db adds no blocker' {
    $e=New-Deploy55Env -Protected -Registered
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    Require ((Blockers $p).Count -eq 0) ('unexpected blockers: '+((Blockers $p) -join '; '))
  }
  Case 'deploy-55 Get-Plan: missing main item_db file -> PROD_ITEMDB_NOT_HEALTHY with the S code' {
    $e=New-Deploy55Env -Protected -Registered
    [IO.File]::Delete((Join-Path $e.slot.rathena 'db\re\item_db_etc.yml'))
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    $b=@(ItemDbBlockers $p)
    Require ($b.Count -eq 1 -and $b[0] -match 'ITEMDB_IMPORTS_MISSING:db/re/item_db_etc\.yml') ('blockers: '+((Blockers $p) -join '; '))
  }
  Case 'deploy-55 Get-Plan: chain not equal to the registration -> blocker carries ITEMDB_CHAIN_UNREGISTERED' {
    $e=New-Deploy55Env -Protected -Registered
    [IO.File]::AppendAllText((Join-Path $e.slot.rathena 'db\re\item_db_etc.yml'),"  - Id: 777`n    AegisName: Added_777`n    Name: Added 777`n")
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    $b=@(ItemDbBlockers $p)
    Require ($b.Count -eq 1 -and $b[0] -match 'ITEMDB_CHAIN_UNREGISTERED') ('blockers: '+((Blockers $p) -join '; '))
  }
  Case 'deploy-55 Get-Plan: protected slot with no registration -> blocker ITEMDB_NOT_REGISTERED' {
    $e=New-Deploy55Env -Protected
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    $b=@(ItemDbBlockers $p)
    Require ($b.Count -eq 1 -and $b[0] -match 'ITEMDB_NOT_REGISTERED') ('blockers: '+((Blockers $p) -join '; '))
  }
  Case 'deploy-55 Get-Plan: N1 conf mismatch (policy wants mode 2, conf says 0) -> blocker' {
    $e=New-Deploy55Env -Protected -Registered
    $pol=Join-Path $e.slot.runtime 'itemdb-guard-policy.json'
    $j=Read-ItemDbJson -Path $pol;$j.native_mode_required=2;Write-ItemDbJson -Path $pol -Value $j
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    $b=@(ItemDbBlockers $p)
    Require ($b.Count -eq 1 -and $b[0] -match 'ITEMDB_GUARD_CONF_MISMATCH') ('blockers: '+((Blockers $p) -join '; '))
  }
  Case 'deploy-55 Get-Plan: unprotected slot without registration is only a warning (no blocker)' {
    $e=New-Deploy55Env
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    Require ((ItemDbBlockers $p).Count -eq 0) ('unprotected S7 blocked: '+((Blockers $p) -join '; '))
  }
  Case 'deploy-55 Get-Plan: existing blockers are not relaxed (candidate missing, candidate equals PROD, PROD exe absent)' {
    $e=New-Deploy55Env -Protected -Registered
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e (Join-Path $outDir 'nope.exe'))
    Require ((Blockers $p) -contains 'CANDIDATE_MISSING') 'CANDIDATE_MISSING lost'
    $same=Join-Path $outDir 'same.exe';[IO.File]::Copy($e.slot.exe,$same,$true)
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $same)
    Require ((Blockers $p) -contains 'CANDIDATE_EQUALS_PROD_NOTHING_TO_DEPLOY') 'CANDIDATE_EQUALS_PROD lost'
    [IO.File]::Delete($e.slot.exe)
    $p=Invoke-PlanHarness $d55 (Deploy-Vars $e $e.cand)
    Require ((Blockers $p) -contains 'PROD_MAP_EXE_ABSENT') 'PROD_MAP_EXE_ABSENT lost'
  }
  $rb55=Join-Path $deployDir 'rollback-55.ps1'
  function Rollback-Vars($e){
    $backup=Join-Path $outDir ([guid]::NewGuid().ToString('N')+'.bak');[IO.File]::WriteAllText($backup,'previous exe')
    $sha=(Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash
    return @{BackupExe=$backup;BackupSha256=$sha;ProductionRoot=$e.slot.root;SkipPreflight=$true;DeployId='plan-test';mode='DRY_RUN';here=$deployDir;run=$outDir;recordPath=(Join-Path $outDir 'no-record.json')
      rel='.local\ro-stack\rathena\map-server.exe';target=$e.slot.exe;restartMap=$e.restartMap}
  }
  Case 'rollback-55 Get-Plan: healthy item_db adds no blocker' {
    $e=New-Deploy55Env -Protected -Registered
    $p=Invoke-PlanHarness $rb55 (Rollback-Vars $e)
    Require ((Blockers $p).Count -eq 0) ('unexpected blockers: '+((Blockers $p) -join '; '))
  }
  Case 'rollback-55 Get-Plan: missing main item_db file -> PROD_ITEMDB_NOT_HEALTHY with the S code' {
    $e=New-Deploy55Env -Protected -Registered
    [IO.File]::Delete((Join-Path $e.slot.rathena 'db\re\item_db_etc.yml'))
    $p=Invoke-PlanHarness $rb55 (Rollback-Vars $e)
    $b=@(ItemDbBlockers $p)
    Require ($b.Count -eq 1 -and $b[0] -match 'ITEMDB_IMPORTS_MISSING:db/re/item_db_etc\.yml') ('blockers: '+((Blockers $p) -join '; '))
  }
  Case 'rollback-55 Get-Plan: unregistered chain -> blocker; existing NO_DEPLOY_RECORD blocker is kept' {
    $e=New-Deploy55Env -Protected
    $v=Rollback-Vars $e
    $p=Invoke-PlanHarness $rb55 $v
    Require ((ItemDbBlockers $p).Count -eq 1) ('blockers: '+((Blockers $p) -join '; '))
    $v.Remove('BackupExe');$v.Remove('BackupSha256');$v.BackupExe=$null;$v.BackupSha256=$null
    $p=Invoke-PlanHarness $rb55 $v
    Require (@(Blockers $p|Where-Object {$_ -like 'NO_DEPLOY_RECORD*'}).Count -eq 1) 'NO_DEPLOY_RECORD lost'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  if([IO.Directory]::Exists($outDir)){[IO.Directory]::Delete($outDir,$true)}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $json=[ordered]@{suite='itemdb-tools-deploy-plan';scope='C: deploy-55/rollback-55 Get-Plan blocker PROD_ITEMDB_NOT_HEALTHY (T9), in-process AST harness';passed=($results.Count-$failed);failed=$failed;cases=@($results)}|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
