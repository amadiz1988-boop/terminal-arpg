[CmdletBinding()]
param([string]$Scenario='group',[string]$Mutation='none',[switch]$CrLfSource)
$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Utility
$entryRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\ops\ro-stack'))
$entry=Join-Path $entryRoot 'restart-map.ps1'
$root=Join-Path ([IO.Path]::GetTempPath()) ('restart-conf-'+[guid]::NewGuid().ToString('N'))
$mock=@{alive=$true;started=$false;starts=0;tasks=@{};signals=0}
function Require([bool]$Value,[string]$Message){if(-not $Value){throw ('ASSERTION:'+ $Message)}}
function Hash([string]$Path){(Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash}
function Write-State([int]$Id,[string]$Out){
  @{processes=@(@{name='map';id=$Id;path=$mapExe;stdout=$Out})}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath $statePath -Encoding UTF8
}
function Assert-VacancyBytes {
  foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'conf changed before delayed vacancy'}
  Require ((Hash $mapExe) -eq $oldExeHash) 'exe changed before delayed vacancy'
}
function Invoke-FixtureConfReplace($Staged,$Target,$Backup){
  if($Target -eq $targets[1]){
    Require ((Hash $targets[0]) -eq $newConfHash[$targets[0]]) 'partial failure did not follow first replacement'
    [IO.File]::Move($Target,$Backup)
    $mock.partialInjected=$true;$mock.checkPartial=$true
    if($Scenario -eq 'inline-double-failure'){$mock.retryLock=[IO.File]::Open($targets[0],'Open','Read','Read')}
    throw [ComponentModel.Win32Exception]::new(1177,'ERROR_UNABLE_TO_MOVE_REPLACEMENT_2')
  }
  [IO.File]::Replace($Staged,$Target,$Backup)
}
function Get-CimInstance {
  param($ClassName,$Filter)
  Require ($ClassName -eq 'Win32_Process') 'unexpected CIM'
  if($mock.alive){return $oldProcess}
  if($mock.started -and $Filter -ne 'ProcessId=9001'){return $mock.process}
  if($Scenario -eq 'delayed-vacancy' -and $Filter -like 'Name=*' -and -not $mock.vacant){
    Assert-VacancyBytes
    if(++$mock.mapProbes -le 2){return [pscustomobject]@{ProcessId=9999;Name='map-server.exe'}}
    $mock.vacant=$true
  }
}
function Get-ScheduledTask {
  param($TaskName,$ErrorAction)
  if($mock.tasks.ContainsKey($TaskName)){
    if($mock.checkPartial){
      $mock.partialRestored=((Test-Path -LiteralPath $targets[1]) -and (Hash $targets[1]) -eq $oldConfHash[$targets[1]])
      $mock.checkPartial=$false
      if($mock.retryLock){$mock.retryLock.Dispose();$mock.retryLock=$null}
    }
    if($mock.checkImmediate){
      $mock.immediateRestored=((Hash $targets[0]) -eq $oldConfHash[$targets[0]])
      $mock.immediatePendingCleared=(@(Get-ChildItem -LiteralPath $conf -Filter 'first.json.*.pending').Count -eq 0)
      $mock.checkImmediate=$false;$mock.swapLock.Dispose();$mock.swapLock=$null
      if($mock.retryLock){$mock.retryLock.Dispose();$mock.retryLock=$null}
      if($mock.pendingLock){$mock.pendingLock.Dispose();$mock.pendingLock=$null}
    }
    return [pscustomobject]@{State='Ready'}
  }
  Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'unexpected task'
  $delayed=$false
  if($Scenario -eq 'delayed-vacancy' -and -not $mock.alive -and -not $mock.started -and -not $mock.vacant){
    Assert-VacancyBytes
    $delayed=(++$mock.taskProbes -le 2)
  }
  [pscustomobject]@{State=$(if($mock.alive -or $mock.started -or $delayed){'Running'}else{'Ready'});Principal=@{UserId='Administrator';LogonType='S4U'};Settings=@{MultipleInstances='IgnoreNew'};Actions=@(@{Execute='powershell.exe';Arguments=('-File "'+$launcher+'"')})}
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
    if($t.probe -and $Scenario -eq 'cleanup-failure'){
      $mock.cleanupPath=@(Get-ChildItem -LiteralPath $conf -Filter 'first.json.*.pending')[0].FullName
      $mock.cleanupLock=[IO.File]::Open($mock.cleanupPath,'Open','Read','Read')
      throw 'FIXTURE_PROBE_FAILED'
    }
    if(-not $t.probe){
      if($t.target -eq 9001){
        foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'conf changed while old map alive'}
        if($Scenario -eq 'old-hash-change'){[IO.File]::WriteAllText($targets[0],'external target change');$mock.tampered=$true}
        $mock.alive=$false;$mock.signals++
      }else{$mock.started=$false}
    }
    @{status=$(if($t.probe){'GRACEFUL_SIGNAL_PROBE_OK'}else{'GRACEFUL_SIGNAL_SENT'});pid=$t.target;creation_ticks=$t.ticks}|ConvertTo-Json|Set-Content -LiteralPath $t.result -Encoding UTF8
    return
  }
  Require ($TaskName -eq 'GhostIslandRO-CanonicalMap') 'unexpected start'
  Require (-not $mock.alive -and -not $mock.started) 'start before vacancy'
  if($Scenario -in @('group','conf-only')){
    foreach($p in $targets){Require ((Hash $p) -eq $newConfHash[$p]) 'incomplete candidate group reached start'}
  }
  $mock.starts++
  if($mock.failStart -and $mock.starts -eq 1){
    $mock.candidateComplete=((Hash $mapExe) -eq $newExeHash)
    foreach($p in $targets){$mock.candidateComplete=$mock.candidateComplete -and ((Hash $p) -eq $newConfHash[$p])}
    if($Scenario -eq 'restore-failure'){$mock.restoreLock=[IO.File]::Open($targets[3],'Open','Read','Read')}
    if($Scenario -eq 'backup-hash-change'){
      $backup=@(Get-ChildItem -LiteralPath $conf -Filter 'fourth.json.*.bak')[0].FullName
      [IO.File]::WriteAllText($backup,'external backup change');$mock.tampered=$true
    }
    throw 'FIXTURE_START_FAILED'
  }
  if($mock.failStart -or $mock.failReady -or $mock.failSecond){
    $mock.restoredBeforeStart=((Hash $mapExe) -eq $oldExeHash)
    foreach($p in $targets){$mock.restoredBeforeStart=$mock.restoredBeforeStart -and ((Hash $p) -eq $oldConfHash[$p])}
  }
  $mock.started=$true
  $mock.process=[pscustomobject]@{ProcessId=(9001+$mock.starts);Name='map-server.exe';ExecutablePath=$mapExe;SessionId=0;CreationDate=[datetime]::UtcNow}
  $out=Join-Path $logs ([guid]::NewGuid().ToString('N')+'.log')
  $text=if($mock.failReady -and $mock.starts -eq 1){'candidate not ready'}else{$ready}
  [IO.File]::WriteAllText($out,$text)
  Write-State $mock.process.ProcessId $out
}
function Unregister-ScheduledTask {param($TaskName,[switch]$Confirm,$ErrorAction)}
function Get-FileHash {
  param($LiteralPath,$Algorithm)
  if($Scenario -eq 'stage-hash-change' -and -not $mock.tampered -and $LiteralPath -like ($targets[0]+'.*.pending')){
    [IO.File]::WriteAllText($LiteralPath,'external staged change');$mock.tampered=$true
  }
  if($Scenario -eq 'receipt-journal' -and -not $mock.alive -and -not $mock.journalChecked -and $LiteralPath -eq $mapExe){
    $saved=@(Get-ChildItem -LiteralPath $logs -Filter 'map-restart-*.json')
    # This hook runs before exe Replace; require a durable plan before the first target changes.
    $mock.journalChecked=$true
    $mock.journalPresent=($saved.Count -eq 1)
    if($mock.journalPresent){$mock.journal=Get-Content -LiteralPath $saved[0].FullName -Raw|ConvertFrom-Json}
  }
  $value=Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $LiteralPath -Algorithm $Algorithm
  if($mock.failSecond -and -not $mock.alive -and -not $mock.lockInjected -and $LiteralPath -like ($targets[1]+'.*.pending')){
    Require ((Hash $targets[0]) -eq $newConfHash[$targets[0]]) 'first was not replaced before second failure'
    if($Scenario -eq 'group-hash-change'){[IO.File]::WriteAllText($targets[3],'external untouched change');$mock.tampered=$true}
    $mock.swapLock=[IO.File]::Open($targets[1],'Open','Read','Read')
    $mock.lockInjected=$true;$mock.checkImmediate=$true
  }
  if($Scenario -in @('restore-retry','restore-retry-cleanup') -and $mock.lockInjected -and -not $mock.retryInjected -and $LiteralPath -like ($targets[0]+'.*.pending')){
    $mock.retryLock=[IO.File]::Open($targets[0],'Open','Read','Read');$mock.retryInjected=$true
    if($Scenario -eq 'restore-retry-cleanup'){$mock.pendingLock=[IO.File]::Open($LiteralPath,'Open','Read','Read')}
  }
  return $value
}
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
  if($Scenario -eq 'delayed-vacancy' -and -not $mock.started -and -not $mock.vacant){
    Assert-VacancyBytes
    if(++$mock.portProbes -le 2){return @([pscustomobject]@{OwningProcess=9001;State='Listen';LocalPort=5122})}
  }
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
  $expectedError=$null
  switch($Scenario){
    'second-failure' {$mock.failSecond=$true}
    'group-hash-change' {$mock.failSecond=$true}
    'backup-hash-change' {$mock.failStart=$true}
    'start-failure' {$mock.failStart=$true}
    'ready-failure' {$mock.failReady=$true}
    'restore-failure' {$mock.failStart=$true}
    {$_ -in @('restore-retry','restore-retry-cleanup')} {$mock.failSecond=$true}
    'long-rollback' {
      $longName=('x'*(218-$conf.Length-6))+'.json'
      $longTarget=Join-Path $conf $longName
      [IO.File]::Copy($targets[0],$longTarget,$false)
      $oldConfHash[$longTarget]=$oldConfHash[$targets[0]];$newConfHash[$longTarget]=$newConfHash[$targets[0]]
      $targets[0]=$longTarget;$files[0].target='.local/ro-stack/rathena/conf/'+$longName;$mock.failStart=$true
    }
    {$_ -in @('readonly-preflight','readonly-group')} {
      foreach($name in @('first.json','fourth.json')){[IO.File]::SetAttributes((Join-Path $sources $name),[IO.FileAttributes]::ReadOnly)}
    }
    'mixed-paths' {$files[0].target='.LOCAL\ro-stack\rathena\conf\first.json'}
    'unc' {$files[0].target='\\server\conf\first.json';$expectedError='CONF_RELATIVE_PATH_REQUIRED'}
    'drive-relative' {$files[0].target='C:conf\first.json';$expectedError='CONF_RELATIVE_PATH_REQUIRED'}
    'root-relative' {$files[0].target='\conf\first.json';$expectedError='CONF_RELATIVE_PATH_REQUIRED'}
    'dot-segment' {$files[0].target='./.local/ro-stack/rathena/conf/first.json';$expectedError='CONF_PATH_SEGMENT_REJECTED'}
    'trailing-space' {$files[0].target='.local/ro-stack/rathena/conf/first.json ';$expectedError='CONF_PATH_SEGMENT_REJECTED'}
    'hash' {$files[1].sha256=('0'*64);$expectedError='CONF_CANDIDATE_HASH_MISMATCH'}
    'duplicate' {$files[1].target=$files[0].target.ToUpperInvariant();$expectedError='CONF_DUPLICATE_TARGET'}
    'escape' {$files[0].target='.local/ro-stack/rathena/outside.json';[IO.File]::WriteAllText((Join-Path $native 'outside.json'),'outside');$expectedError='CONF_TARGET_OUTSIDE_CONF'}
    'traversal' {$files[0].target='.local/ro-stack/rathena/conf/sub/../first.json';$expectedError='CONF_PATH_SEGMENT_REJECTED'}
    'absolute' {$files[0].target=$targets[0];$expectedError='CONF_RELATIVE_PATH_REQUIRED'}
    'ads' {$files[0].target='.local/ro-stack/rathena/conf/first.json:ads';$expectedError='CONF_RELATIVE_PATH_REQUIRED'}
    'trailing-dot' {$files[0].target='.local/ro-stack/rathena/conf/first.json.';$expectedError='CONF_PATH_SEGMENT_REJECTED'}
    'source-traversal' {$files[0].staged='../first.json';$expectedError='CONF_PATH_SEGMENT_REJECTED'}
    'source-absolute' {$files[0].staged=(Join-Path $sources 'first.json');$expectedError='CONF_RELATIVE_PATH_REQUIRED'}
    'symlink' {
      $link=Join-Path $conf 'linked';New-Item -ItemType Junction -Path $link -Target $sources|Out-Null
      $mock.link=$link;$files[0].target='.local/ro-stack/rathena/conf/linked/first.json';$expectedError='CONF_SYMLINK_REJECTED'
    }
    'source-symlink' {
      $link=Join-Path $sources 'linked';New-Item -ItemType Junction -Path $link -Target $conf|Out-Null
      $mock.link=$link;$files[0].staged='linked/first.json';$expectedError='CONF_SYMLINK_REJECTED'
    }
  }
  @{files=$files}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath $manifest -Encoding UTF8
  $arguments=@{Action='restart';ProductionRoot=$root;ReadyTimeoutSeconds=1;CandidatePath=$candidate;CandidateSha256=$newExeHash}
  if($Scenario -ne 'legacy'){$arguments.CandidateConfManifest=$manifest}
  if($Scenario -in @('preflight','readonly-preflight')){$arguments.Action='preflight'}
  if($Scenario -eq 'conf-only'){$arguments.Remove('CandidatePath');$arguments.Remove('CandidateSha256')}
  $invoke=$entry
  if($Mutation -ne 'none' -or $Scenario -in @('partial-replace','inline-double-failure')){
    $main=[IO.File]::ReadAllText($entry)
    $lib=[IO.File]::ReadAllText((Join-Path $entryRoot 'restart-map-conf.lib.ps1'))
    if($CrLfSource){$main=$main.Replace("`r`n","`n").Replace("`n","`r`n");$lib=$lib.Replace("`r`n","`n").Replace("`n","`r`n")}
    $main=$main.Replace("`r`n","`n");$lib=$lib.Replace("`r`n","`n")
    if($Mutation -in @('R-before-vacant','R-in-old-exit')){
      $main=$main.Replace('    if($CandidateConfManifest){Replace-MapConfFiles -Files $confFiles}', '')
    }
    if($Scenario -in @('partial-replace','inline-double-failure')){
      $lib=$lib.Replace('[IO.File]::Replace($file.staged_path,$file.target_path,$file.backup_path)', 'Invoke-FixtureConfReplace $file.staged_path $file.target_path $file.backup_path')
    }
    $change=switch($Mutation){
      'none' {@('lib','# Hash-only conf transaction,','# Hash-only conf transaction,')}
      'R-before-vacant' {@('main','    Wait-MapVacant $pw',"    Replace-MapConfFiles -Files `$confFiles`n    Wait-MapVacant `$pw")}
      'R-in-old-exit' {@('main',"    `$info.milestones.old_exit=[datetime]::UtcNow.ToString('o')","    Replace-MapConfFiles -Files `$confFiles`n    `$info.milestones.old_exit=[datetime]::UtcNow.ToString('o')")}
      'R-no-staged-hash' {@('lib',"    if((Get-FileHash -LiteralPath `$file.staged_path -Algorithm SHA256).Hash -ine `$file.new_sha256){throw 'CONF_STAGED_HASH_MISMATCH'}",'')}
      'R-no-old-hash' {@('lib',"if((Get-FileHash -LiteralPath `$file.target_path -Algorithm SHA256).Hash -ine `$file.old_sha256){throw 'CONF_OLD_HASH_CHANGED'}",'')}
      'R-no-backup-hash' {@('lib',"if((Get-FileHash -LiteralPath `$file.backup_path -Algorithm SHA256).Hash -ine `$file.old_sha256){throw 'CONF_RECOVERY_BACKUP_HASH_MISMATCH'}",'')}
      'R-no-group-check' {@('lib',"if((Get-FileHash -LiteralPath `$file.target_path -Algorithm SHA256).Hash -ine `$file.old_sha256){throw 'CONF_RECOVERY_GROUP_HASH_MISMATCH'}",'')}
      'R-flag-only-restore' {@('lib','if(-not $file.replaced -and -not (Test-Path -LiteralPath $file.backup_path)){continue}','if(-not $file.replaced){continue}')}
      'R-no-missing-restore' {@('lib','[IO.File]::Move($file.restore_pending,$file.target_path)','# mutated: missing target not restored')}
      'R-lose-original-error' {@('lib',"throw (`$failure.Exception.Message+';INLINE_RESTORE_FAILED:'+`$_.Exception.Message)",'throw')}
      'R-no-journal' {@('main','    [IO.File]::WriteAllText($receiptPath,($info|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))','    # mutated: omit durable plan')}

      'omit-group' {@('main','if($CandidateConfManifest){Replace-MapConfFiles -Files $confFiles}','')}
      'early-group' {@('main',"  # Real AttachConsole/isolation probe",'  Replace-MapConfFiles -Files $confFiles'+"`n  # Real AttachConsole/isolation probe")}
      'omit-inline-restore' {@('lib','    Restore-MapConfFiles -Files $Files','    # mutated: omit inline restore')}
      'omit-recovery-restore' {@('main','if($CandidateConfManifest){try{Restore-MapConfFiles -Files $confFiles}catch{$confRestoreError=$_}}','')}
      'omit-exe-restore' {@('main','[IO.File]::Replace($info.restore_pending,$mapExe,$info.failed_candidate_path)','# mutated: omit exe restore')}
      'legacy-receipt' {@('main',"  if(`$CandidateConfManifest){`n    `$info.conf_files=`$confFiles", "  `$info.conf_files=`$confFiles`n  if(`$CandidateConfManifest){`n    `$info.conf_files=`$confFiles")}
      'outside-conf' {@('lib',"if(-not `$target.StartsWith(`$confRoot,[StringComparison]::OrdinalIgnoreCase)){throw 'CONF_TARGET_OUTSIDE_CONF'}",'')}
      'allow-dot-segment' {@('lib',"if(-not `$part -or `$part -in @('.','..') -or `$part -match '[. ]`$' -or`n        `$part -match '^(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|`$)'){throw 'CONF_PATH_SEGMENT_REJECTED'}",'')}
      'allow-symlink' {@('lib',"if(`$item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'CONF_SYMLINK_REJECTED'}",'')}
      'omit-source-hash' {@('lib',"if((Get-FileHash -LiteralPath `$source -Algorithm SHA256).Hash -ine `$row.sha256){throw 'CONF_CANDIDATE_HASH_MISMATCH'}",'')}
      'omit-preflight-stage' {@('main','Initialize-MapConfFiles -ManifestPath $CandidateConfManifest -ProductionRoot $ProductionRoot -Files $confFiles','')}
      'omit-retry-preclean' {@('lib','      Clear-MapConfPending -Files @($file)','')}
      'omit-retry-cleanup' {@('lib','try{Clear-MapConfPending -Files @($file)}catch{$errors.Add($_.Exception.Message)}','')}
      'omit-owned-writable' {@('lib','[IO.File]::SetAttributes($file.staged_path,([IO.File]::GetAttributes($file.staged_path) -band (-bnot [IO.FileAttributes]::ReadOnly)))','')}
      'stop-conf-cleanup' {@('lib','        }catch{$errors.Add($_.Exception.Message)}','        }catch{throw}')}
      'skip-exe-cleanup' {@('main','if($CandidateConfManifest){try{Clear-MapConfPending -Files $confFiles}catch{$confCleanupError=$_}}','if($CandidateConfManifest){Clear-MapConfPending -Files $confFiles}')}
      default {throw 'UNKNOWN_MUTATION'}
    }
    $text=if($change[0] -eq 'main'){$main}else{$lib}
    Require ($text.Split([string[]]@($change[1]),[StringSplitOptions]::None).Count -eq 2) 'mutation anchor not unique'
    $text=$text.Replace($change[1],$change[2])
    if($change[0] -eq 'main'){$main=$text}else{$lib=$text}
    $main=$main.Replace(". (Join-Path `$PSScriptRoot 'restart-map-conf.lib.ps1')",$lib)
    $main=$main.Replace('$PSScriptRoot',("'"+$entryRoot.Replace("'","''")+"'"))
    $invoke=[scriptblock]::Create($main)
  }
  $failure=$null;$receipt=$null
  try{$receipt=& $invoke @arguments|ConvertFrom-Json}catch{$failure=$_.Exception.Message}
  if($failure){
    $saved=@(Get-ChildItem -LiteralPath $logs -Filter 'map-restart-*.json')
    if($saved.Count){$receipt=Get-Content -LiteralPath $saved[0].FullName -Raw|ConvertFrom-Json}
  }
  if($mock.restoreLock){$mock.restoreLock.Dispose();$mock.restoreLock=$null}
  if($expectedError){
    Require ($failure -eq $expectedError) ('wrong preflight rejection: '+$failure)
    Require ($mock.signals -eq 0 -and $mock.starts -eq 0) 'invalid manifest reached stop'
    Require ((Hash $mapExe) -eq $oldExeHash) 'invalid manifest changed exe'
    foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'invalid manifest changed conf'}
  }elseif($Scenario -in @('old-hash-change','backup-hash-change','group-hash-change','stage-hash-change')){
    Require $mock.tampered 'hash fault was not injected'
    $code=switch($Scenario){
      'old-hash-change' {'CONF_OLD_HASH_CHANGED'}
      'backup-hash-change' {'CONF_RECOVERY_BACKUP_HASH_MISMATCH'}
      'group-hash-change' {'CONF_RECOVERY_GROUP_HASH_MISMATCH'}
      'stage-hash-change' {'CONF_STAGED_HASH_MISMATCH'}
    }
    Require (($failure+';'+$receipt.recovery_error).Contains($code)) ('hash defense did not reject at expected boundary: '+$failure+';'+$receipt.recovery_error)
    if($Scenario -eq 'stage-hash-change'){
      Require ($mock.signals -eq 0 -and $mock.starts -eq 0) 'staged corruption reached downtime'
      foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'stage rejection changed target'}
    }else{
      $expectedStarts=if($Scenario -eq 'backup-hash-change'){1}else{0}
      Require ($receipt.recovery -eq 'FAILED' -and $mock.starts -eq $expectedStarts) 'inconsistent group reached recovery start'
    }
    Require ((Hash $mapExe) -eq $oldExeHash) 'hash rejection did not restore exe'
  }elseif($Scenario -in @('partial-replace','inline-double-failure')){
    Require $mock.partialInjected '1177 boundary not exercised'
    Require $mock.partialRestored 'missing target not restored before outer recovery'
    Require ($failure -like '*ERROR_UNABLE_TO_MOVE_REPLACEMENT_2*') ('original 1177 failure lost: '+$failure)
    Require ($receipt.recovery -eq 'OLD_VERSION_READY' -and $receipt.recovery_ready) '1177 recovery did not converge'
    Require ((Hash $mapExe) -eq $oldExeHash) '1177 exe not restored'
    foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) '1177 conf not restored'}
    foreach($r in $receipt.conf_files[0..1]){Require ((Hash $r.backup_path) -eq $r.old_sha256) '1177 backup consumed'}
    if($Scenario -eq 'inline-double-failure'){
      Require ($receipt.error -like '*ERROR_UNABLE_TO_MOVE_REPLACEMENT_2*INLINE_RESTORE_FAILED:*CONF_RESTORE_FAILED:*') 'receipt did not retain both causes'
      Require ($receipt.phases.replace.error -eq $receipt.error) 'replace phase lost combined causes'
    }
  }elseif($Scenario -eq 'cleanup-failure'){
    Require ($failure -like 'CONF_CLEANUP_FAILED:*' -and $receipt.cleanup_error -like 'CONF_CLEANUP_FAILED:*') 'cleanup error missing'
    Require ($mock.signals -eq 0 -and $mock.starts -eq 0) 'cleanup fixture reached stop'
    $left=@(Get-ChildItem -LiteralPath $native -Filter '*.pending' -Recurse)
    Require ($left.Count -eq 1 -and $left[0].FullName -eq $mock.cleanupPath) 'cleanup skipped other conf or exe pending'
    $mock.cleanupLock.Dispose();$mock.cleanupLock=$null
    Remove-Item -LiteralPath $mock.cleanupPath -Force
  }elseif($Scenario -eq 'restore-failure'){
    Require ($failure -eq 'FIXTURE_START_FAILED' -and $receipt.recovery -eq 'FAILED' -and $mock.starts -eq 1) 'mixed recovery did not fail closed'
    Require ((Hash $mapExe) -eq $oldExeHash) 'conf restore failure prevented exe restoration'
    foreach($p in $targets[0..2]){Require ((Hash $p) -eq $oldConfHash[$p]) 'restore stopped at first locked conf'}
    Require ((Hash $targets[3]) -eq $newConfHash[$targets[3]]) 'locked conf was not actually locked'
  }elseif($Scenario -in @('second-failure','start-failure','ready-failure','long-rollback','restore-retry','restore-retry-cleanup')){
    Require ([bool]$failure) 'expected failure missing'
    Require ($receipt.recovery -eq 'OLD_VERSION_READY' -and $receipt.recovery_ready) ('old recovery not ready: '+$failure)
    Require $mock.restoredBeforeStart 'mixed group reached recovery start'
    Require ((Hash $mapExe) -eq $oldExeHash) 'exe not restored'
    foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'conf not restored'}
    if($Scenario -eq 'second-failure'){
      Require ($mock.lockInjected -and $mock.immediateRestored) 'first conf not restored before outer recovery'
      Require ($receipt.conf_files[0].restored -and -not $receipt.conf_files[1].replaced) 'wrong partial rollback set'
    }
    if($Scenario -in @('restore-retry','restore-retry-cleanup')){
      Require ($mock.retryInjected -and -not $mock.immediateRestored) 'inline restore failure not exercised'
      Require ($mock.immediatePendingCleared -eq ($Scenario -eq 'restore-retry')) 'inline pending cleanup state incorrect'
    }
    if($Scenario -in @('start-failure','long-rollback')){Require ($failure -eq 'FIXTURE_START_FAILED' -and $mock.candidateComplete) 'candidate group not complete at first start'}
  }elseif($Scenario -in @('preflight','readonly-preflight','legacy')){
    Require (-not $failure) ('unexpected error: '+$failure)
    foreach($p in $targets){Require ((Hash $p) -eq $oldConfHash[$p]) 'conf changed without replace'}
    Require (@(Get-ChildItem -LiteralPath $conf -Filter '*.bak').Count -eq 0) 'unexpected conf backup'
    if($Scenario -eq 'legacy'){
      Require ($receipt.ready -and (Hash $mapExe) -eq $newExeHash) 'legacy exe behavior changed'
      Require (-not ($receipt.PSObject.Properties.Name -contains 'conf_files')) 'legacy receipt changed'
    }else{
      Require ($receipt.conf_files.Count -eq 4 -and $mock.signals -eq 0 -and $mock.starts -eq 0) 'preflight did not stage without stopping'
    }
  }else{
    Require (-not $failure) ('unexpected error: '+$failure)
    Require ($receipt.ready -and $mock.starts -eq 1) 'restart did not succeed'
    $expectedExe=if($Scenario -eq 'conf-only'){$oldExeHash}else{$newExeHash}
    Require ((Hash $mapExe) -eq $expectedExe) 'exe behavior changed'
    Require ($receipt.conf_files.Count -eq 4) 'missing conf receipt'
    foreach($p in $targets){
      Require ((Hash $p) -eq $newConfHash[$p]) 'group not replaced'
      $r=@($receipt.conf_files|Where-Object target_path -eq $p)
      Require ($r.Count -eq 1 -and $r[0].old_sha256 -eq $oldConfHash[$p] -and $r[0].new_sha256 -eq $newConfHash[$p]) 'conf hashes not recorded'
      Require ((Hash $r[0].backup_path) -eq $oldConfHash[$p]) 'backup missing or incorrect'
    }
  }
  if($Scenario -eq 'delayed-vacancy'){
    Require ($mock.vacant -and $mock.portProbes -ge 3 -and $mock.taskProbes -ge 3 -and $mock.mapProbes -eq 3) 'delayed vacancy probes not exercised'
  }
  if($Scenario -eq 'receipt-journal'){
    Require ($mock.journalChecked -and $mock.journalPresent) 'receipt plan missing before first replace'
    Require ($mock.journal.old_sha256 -eq $oldExeHash -and [bool]$mock.journal.backup_path -and $mock.journal.conf_files.Count -eq 4) 'incomplete durable group plan'
    Require ($mock.journal.backup_path -eq $receipt.backup_path) 'journal exe backup differs from action'
    for($i=0;$i -lt 4;$i++){
      $r=$mock.journal.conf_files[$i]
      Require ($r.old_sha256 -eq $oldConfHash[$targets[$i]] -and $r.new_sha256 -eq $newConfHash[$targets[$i]] -and $r.backup_path -eq $receipt.conf_files[$i].backup_path) 'journal conf plan differs from action'
    }
  }
  if($Scenario -in @('readonly-preflight','readonly-group')){
    foreach($name in @('first.json','fourth.json')){Require ([bool]([IO.File]::GetAttributes((Join-Path $sources $name)) -band [IO.FileAttributes]::ReadOnly)) 'source attributes changed'}
  }
  Require (@(Get-ChildItem -LiteralPath $native -Filter '*.pending' -Recurse).Count -eq 0) 'pending leak'
  @{result='PASS';scenario=$Scenario;mutation=$Mutation;production_touched=$false;runtime='MOCK_ONLY'}|ConvertTo-Json -Compress
}finally{
  if($mock.swapLock){$mock.swapLock.Dispose()}
  if($mock.retryLock){$mock.retryLock.Dispose()}
  if($mock.pendingLock){$mock.pendingLock.Dispose()}
  if($mock.cleanupLock){$mock.cleanupLock.Dispose()}
  if($mock.restoreLock){$mock.restoreLock.Dispose()}
  if($mock.link){[IO.Directory]::Delete($mock.link)}
  if(Test-Path -LiteralPath $root){Remove-Item -LiteralPath $root -Recurse -Force}
}
