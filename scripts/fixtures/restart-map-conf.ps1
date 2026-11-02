[CmdletBinding()]
param([string]$Scenario='group',[string]$Mutation='none')
$ErrorActionPreference='Stop'
$entryRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\ops\ro-stack'))
$entry=Join-Path $entryRoot 'restart-map.ps1'
$root=Join-Path ([IO.Path]::GetTempPath()) ('restart-conf-'+[guid]::NewGuid().ToString('N'))
$mock=@{alive=$true;started=$false;starts=0;tasks=@{};signals=0}
function Require([bool]$Value,[string]$Message){if(-not $Value){throw ('ASSERTION:'+ $Message)}}
function Hash([string]$Path){(Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash}
function Write-State([int]$Id,[string]$Out){
  @{processes=@(@{name='map';id=$Id;path=$mapExe;stdout=$Out})}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath $statePath -Encoding UTF8
}
function Get-CimInstance {
  param($ClassName,$Filter)
  Require ($ClassName -eq 'Win32_Process') 'unexpected CIM'
  if($mock.alive){return $oldProcess}
  if($mock.started -and $Filter -ne 'ProcessId=9001'){return $mock.process}
}
function Get-ScheduledTask {
  param($TaskName,$ErrorAction)
  if($mock.tasks.ContainsKey($TaskName)){return [pscustomobject]@{State='Ready'}}
  Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'unexpected task'
  [pscustomobject]@{State=$(if($mock.alive -or $mock.started){'Running'}else{'Ready'});Principal=@{UserId='Administrator';LogonType='S4U'};Settings=@{MultipleInstances='IgnoreNew'};Actions=@(@{Execute='powershell.exe';Arguments=('-File "'+$launcher+'"')})}
}
function New-ScheduledTaskAction {param($Execute,$Argument);@{Arguments=$Argument}}
function New-ScheduledTaskSettingsSet {param($MultipleInstances,[switch]$DisallowHardTerminate,$ExecutionTimeLimit,[switch]$Hidden);@{}}
function Register-ScheduledTask {
  param($TaskName,$Action,$Principal,$Settings,$ErrorAction)
  Require ($TaskName -like 'GhostIslandRO-MapSignal-*') 'canonical task modified'
  Require ($Action.Arguments -match '-ResultPath "([^"]+)"') 'missing signal receipt'
  $result=$Matches[1]
  Require ($Action.Arguments -match '-TargetPid (\d+)') 'missing target'
  $target=[int]$Matches[1]
  Require ($Action.Arguments -match '-ExpectedCreationTicks (\d+)') 'missing generation'
  $mock.tasks[$TaskName]=@{result=$result;target=$target;ticks=[long]$Matches[1];probe=($Action.Arguments -match '-ProbeOnly')}
}
function Start-ScheduledTask {
  param($TaskName,$ErrorAction)
  if($mock.tasks.ContainsKey($TaskName)){
    $t=$mock.tasks[$TaskName]
    if(-not $t.probe){
      if($t.target -eq 9001){
        foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'conf changed while old map alive'}
        $mock.alive=$false;$mock.signals++
      }else{$mock.started=$false}
    }
    @{status=$(if($t.probe){'GRACEFUL_SIGNAL_PROBE_OK'}else{'GRACEFUL_SIGNAL_SENT'});pid=$t.target;creation_ticks=$t.ticks}|ConvertTo-Json|Set-Content -LiteralPath $t.result -Encoding UTF8
    return
  }
  Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'unexpected start'
  Require (-not $mock.alive -and -not $mock.started) 'start before vacancy'
  $mock.starts++
  if($mock.failStart -and $mock.starts -eq 1){throw 'FIXTURE_START_FAILED'}
  $mock.started=$true
  $mock.process=[pscustomobject]@{ProcessId=(9001+$mock.starts);Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::UtcNow}
  $out=Join-Path $logs ([guid]::NewGuid().ToString('N')+'.log')
  [IO.File]::WriteAllText($out,$ready)
  Write-State $mock.process.ProcessId $out
}
function Unregister-ScheduledTask {param($TaskName,[switch]$Confirm,$ErrorAction)}
function Start-Process {throw 'FORBIDDEN_REAL_PROCESS'}
function Stop-Process {throw 'FORBIDDEN_KILL'}
function Stop-ScheduledTask {throw 'FORBIDDEN_TASK_STOP'}
Add-Type -TypeDefinition @'
using System;
public static class MapTcpTable {
  public static Func<object[]> Reader;
  public static object[] Read() { return Reader(); }
}
'@
[MapTcpTable]::Reader=[Func[object[]]]{
  if($mock.alive){return @([pscustomobject]@{OwningProcess=9001;State='Listen';LocalPort=5122})}
  if($mock.started){return @([pscustomobject]@{OwningProcess=$mock.process.ProcessId;State='Listen';LocalPort=5122},[pscustomobject]@{OwningProcess=$mock.process.ProcessId;State='Established';RemotePort=6122;RemoteAddress='127.0.0.1'})}
  return @()
}
try{
  $runtime=Join-Path $root '.local\ro-stack';$native=Join-Path $runtime 'rathena';$logs=Join-Path $runtime 'logs'
  $conf=Join-Path $native 'conf';$sources=Join-Path $root 'candidate files'
  $launcher=Join-Path $root 'ops\ro-stack\map-launcher.ps1'
  foreach($dir in @($conf,$logs,$sources,(Split-Path $launcher))){[IO.Directory]::CreateDirectory($dir)|Out-Null}
  Copy-Item -LiteralPath (Join-Path $entryRoot 'map-launcher.ps1') -Destination $launcher
  [IO.File]::WriteAllText((Join-Path (Split-Path $launcher) 'graceful-console-signal.ps1'),'# fixture')
  $mapExe=Join-Path $native 'map-server.exe';$statePath=Join-Path $runtime 'state.json'
  [IO.File]::WriteAllText($mapExe,'old exe');$oldExeHash=Hash $mapExe
  $candidate=Join-Path $sources 'map.exe';[IO.File]::WriteAllText($candidate,'new exe');$newExeHash=Hash $candidate
  $ready="Done reading '3' entries in 'db/re/item_db.yml'`nSuccessfully logged on to Char Server`nServer is 'ready' and listening`n"
  $oldLog=Join-Path $logs 'old.log';[IO.File]::WriteAllText($oldLog,$ready);Write-State 9001 $oldLog
  $oldProcess=[pscustomobject]@{ProcessId=9001;Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::UtcNow.AddMinutes(-1)}
  $targets=@();$oldConfHash=@{};$newConfHash=@{};$files=@()
  foreach($name in @('first.json','second.json','third.json','fourth.json')){
    $target=Join-Path $conf $name;$source=Join-Path $sources $name
    [IO.File]::WriteAllText($target,('old '+$name));[IO.File]::WriteAllText($source,('new '+$name))
    $targets+=$target;$oldConfHash[$target]=Hash $target;$newConfHash[$target]=Hash $source
    $files+=@{target=('.local/ro-stack/rathena/conf/'+$name);staged=$name;sha256=(Hash $source)}
  }
  $manifest=Join-Path $sources 'manifest.json'
  @{files=$files}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath $manifest -Encoding UTF8
  $arguments=@{Action='restart';ProductionRoot=$root;ReadyTimeoutSeconds=5;CandidatePath=$candidate;CandidateSha256=$newExeHash;CandidateConfManifest=$manifest}
  $receipt=& $entry @arguments|ConvertFrom-Json
  Require ($receipt.ready -and $mock.starts -eq 1) 'restart did not succeed'
  Require ((Hash $mapExe) -eq $newExeHash) 'exe not replaced'
  Require ($receipt.conf_files.Count -eq 4) 'missing conf receipt'
  foreach($p in $targets){
    Require ((Hash $p) -eq $newConfHash[$p]) 'group not replaced'
    $r=@($receipt.conf_files|Where-Object target_path -eq $p)
    Require ($r.Count -eq 1 -and $r[0].old_sha256 -eq $oldConfHash[$p] -and $r[0].new_sha256 -eq $newConfHash[$p]) 'conf hashes not recorded'
    Require ((Hash $r[0].backup_path) -eq $oldConfHash[$p]) 'backup missing or incorrect'
  }
  Require (@(Get-ChildItem -LiteralPath $conf -Filter '*.pending').Count -eq 0) 'pending leak'
  @{result='PASS';scenario=$Scenario;mutation=$Mutation;production_touched=$false;runtime='MOCK_ONLY'}|ConvertTo-Json -Compress
}finally{
  if($mock.swapLock){$mock.swapLock.Dispose()}
  if(Test-Path -LiteralPath $root){Remove-Item -LiteralPath $root -Recurse -Force}
}
