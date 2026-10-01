param([switch]$Execute,[switch]$ManifestOnly)
$ErrorActionPreference='Stop'
if (!$Execute) { @{result='NOT_RUN';mode='DRY_RUN';authorization='Disposable GI_TEST_WINSW service only'}|ConvertTo-Json; exit }
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$id=[guid]::NewGuid().ToString('N')
$name='GI_TEST_WINSW_'+$id
if ($name -notmatch '^GI_TEST_WINSW_[0-9a-f]{32}$') { throw 'TEST_NAME_INVALID' }
$root=Join-Path $repo ('.local/observability/scm-'+$id)
$source=Join-Path $repo '.local/observability/winsw-nuget-20261001/package/lib/net461-full/WinSW.NET461.exe'
if ((Get-FileHash -LiteralPath $source).Hash -ne '31DCA0D9BD3C5AB7E119172BDB927B90C9DA935D0F4963335EAF60E7D8F7AABF') {throw 'ARTIFACT_DRIFT'}
if (Test-Path -LiteralPath $root) {throw 'SANDBOX_EXISTS'}
$rows=[Collections.Generic.List[object]]::new();$commands=[Collections.Generic.List[object]]::new()
function Check($test,[bool]$pass,$detail) { $rows.Add(@{name=$test;result=$(if($pass){'PASS'}else{'FAIL'});detail=$detail}); if(!$pass){throw "CHECK_FAILED:$test"} }
function Command($file,[string[]]$arguments) {
    $info=New-Object Diagnostics.ProcessStartInfo
    $info.FileName=$file; $info.Arguments=($arguments -join ' '); $info.UseShellExecute=$false;$info.CreateNoWindow=$true
    $info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
    $p=[Diagnostics.Process]::Start($info);$out=$p.StandardOutput.ReadToEndAsync();$err=$p.StandardError.ReadToEndAsync()
    if(!$p.WaitForExit(15000)){$p.Kill();throw 'OWNED_COMMAND_TIMEOUT'}
    $record=@{file=[IO.Path]::GetFileName($file);args=$arguments;exit=$p.ExitCode;stdout=$out.Result;stderr=$err.Result;time=[DateTime]::UtcNow.ToString('o')}
    $commands.Add($record);$p.Dispose();return $record
}
function InvokeTestSc([string]$op) {Command "$env:SystemRoot\System32\sc.exe" @($op,$name)}
function Service {Get-CimInstance Win32_Service -Filter "Name='$name'"}
function WaitState($wanted) { $watch=[Diagnostics.Stopwatch]::StartNew();do{$s=Service;if($s -and $s.State -eq $wanted){return $s};Start-Sleep -Milliseconds 100}while($watch.Elapsed.TotalSeconds -lt 12);throw "SERVICE_STATE_TIMEOUT:$wanted" }
function Observed($exclude=@()) { $watch=[Diagnostics.Stopwatch]::StartNew();do{foreach($f in @(Get-ChildItem -LiteralPath (Join-Path $root 'data') -Filter 'observed-*.json')){try{$v=Get-Content -LiteralPath $f.FullName -Raw|ConvertFrom-Json;if($v.pid -notin $exclude){return $v}}catch{}};Start-Sleep -Milliseconds 100}while($watch.Elapsed.TotalSeconds -lt 8);throw 'DUMMY_READBACK_TIMEOUT' }
function SetAclFor($path,$sid,$rights) {
    $acl=New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner([Security.Principal.SecurityIdentifier]'S-1-5-32-544');$acl.SetAccessRuleProtection($true,$false)
    foreach($s in @('S-1-5-18','S-1-5-32-544')) {$acl.AddAccessRule(([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]$s,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))}
    if($sid){$acl.AddAccessRule(([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]$sid,$rights,'ContainerInherit,ObjectInherit','None','Allow')))}
    Set-Acl -LiteralPath $path -AclObject $acl
}
New-Item -ItemType Directory -Path $root | Out-Null
$dirs=@($root)+@('app','data','logs','protected'|ForEach-Object{ $d=Join-Path $root $_;New-Item -ItemType Directory -Path $d | Out-Null;$d})
$aclBefore=@($dirs|ForEach-Object{@{path=$_;sddl=(Get-Acl -LiteralPath $_).Sddl}})
$eventPath='HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\'+$name
$usersBefore=@(Get-CimInstance Win32_UserAccount -Filter 'LocalAccount=True'|Select-Object -ExpandProperty SID|Sort-Object)
$portsBefore=@(Get-NetTCPConnection -State Listen|Select-Object LocalAddress,LocalPort,OwningProcess)
$pre=@{service=Service;sc=@(foreach($q in @('query','qc','qfailure','qsidtype','sdshow')){InvokeTestSc $q});eventSourceExists=(Test-Path -LiteralPath $eventPath);acl=$aclBefore;ports=$portsBefore;localUserSids=$usersBefore;rootCreated=$true;name=$name}
$pre|ConvertTo-Json -Depth 10|Set-Content -LiteralPath (Join-Path $root 'preimage.json') -Encoding utf8
if($pre.service -or $pre.eventSourceExists -or @($pre.sc|Where-Object exit -ne 1060).Count){throw 'PREEXISTING_SERVICE_OR_SOURCE_HARD_STOP'}
$exe=Join-Path $root 'app/wrapper.exe';$xmlPath=Join-Path $root 'app/wrapper.xml'
$created=$false;$aclChanged=$false;$observations=@();$scmPids=@();$failure=$null
try {
    Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'winsw-scm-readback.cs') -Raw)
    Add-Type -AssemblyName System.ServiceProcess
    Copy-Item -LiteralPath $source -Destination $exe
    Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'winsw-scm-dummy.cs') -Raw) -ReferencedAssemblies System.Web.Extensions -OutputAssembly (Join-Path $root 'app/dummy.exe') -OutputType ConsoleApplication
    [IO.File]::WriteAllText((Join-Path $root 'app/read-proof.txt'),'read-proof')
    $xml=@"
<service><id>$name</id><name>$name</name><description>G8L31 disposable SCM validation $id</description>
<executable>$root\app\dummy.exe</executable><arguments>dummy &quot;two words&quot;</arguments><workingdirectory>$root\data</workingdirectory>
<env name="GI_TEST_ROOT" value="$root"/><env name="GI_TEST_ENV" value="isolated-only"/>
<serviceaccount><domain>NT SERVICE</domain><user>$name</user><allowservicelogon>false</allowservicelogon></serviceaccount>
<startmode>Manual</startmode><stoptimeout>5 sec</stoptimeout><onfailure action="restart" delay="2 sec"/><onfailure action="none"/><resetfailure>1 hour</resetfailure>
<logpath>$root\logs</logpath><log mode="roll-by-size"><sizeThreshold>256</sizeThreshold><keepFiles>3</keepFiles></log>
<securityDescriptor>D:(A;;FA;;;SY)(A;;FA;;;BA)</securityDescriptor></service>
"@
    [IO.File]::WriteAllText($xmlPath,$xml,[Text.UTF8Encoding]::new($false))
    $configHash=(Get-FileHash -LiteralPath $xmlPath).Hash
    $manifest=@{name=$name;account='NT SERVICE\'+$name;startMode='Manual';dependencies=@();description="G8L31 disposable SCM validation $id";binaryPath='"'+$exe+'"';binaryHash=(Get-FileHash -LiteralPath $exe).Hash;configHash=$configHash;sidType='UNRESTRICTED after explicit test-only sc sidtype';sddl='D:(A;;FA;;;SY)(A;;FA;;;BA)';root=$root}
    $manifest|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $root 'manifest.json') -Encoding utf8
    $install=Command $exe @('install');$created=($null -ne (Service));Check 'install' ($install.exit -eq 0 -and $created) $install
    $sid=([Security.Principal.NTAccount]::new('NT SERVICE',$name)).Translate([Security.Principal.SecurityIdentifier]).Value
    $sidCommand=Command "$env:SystemRoot\System32\sc.exe" @('sidtype',$name,'unrestricted');Check 'sidtype_set' ($sidCommand.exit -eq 0) $sidCommand
    $aclChanged=$true
    SetAclFor $root $sid 'ReadAndExecute'
    SetAclFor (Join-Path $root 'app') $sid 'ReadAndExecute'
    foreach($d in @('data','logs')) {SetAclFor (Join-Path $root $d) $sid 'Modify'}
    SetAclFor (Join-Path $root 'protected') $null $null
    $s=Service;$readback=@{service=$s|Select-Object Name,State,StartMode,StartName,PathName,Description,ProcessId;sc=@(foreach($q in @('qc','qfailure','qsidtype','sdshow')){InvokeTestSc $q});sid=$sid;acl=@($dirs|ForEach-Object{@{path=$_;sddl=(Get-Acl -LiteralPath $_).Sddl}})}
    $readback|ConvertTo-Json -Depth 10|Set-Content -LiteralPath (Join-Path $root 'installed.json') -Encoding utf8
    Check 'service_manifest' ($s.PathName -eq $manifest.binaryPath -and $s.StartName -eq $manifest.account -and $s.StartMode -eq 'Manual' -and $s.Description -eq $manifest.description) $readback.service
    $failureReadback=[ScmAdmissionReadback]::FailureActions($name)
    Check 'failure_actions_readback' ($failureReadback.resetSeconds -eq 3600 -and $failureReadback.actions.Count -eq 2 -and $failureReadback.actions[0].type -eq 1 -and $failureReadback.actions[0].delayMs -eq 2000 -and $failureReadback.actions[1].type -eq 0 -and !$failureReadback.command -and !$failureReadback.reboot) $failureReadback
    $controller=New-Object System.ServiceProcess.ServiceController($name)
    try {Check 'dependencies_empty' ($controller.ServicesDependedOn.Count -eq 0) @($controller.ServicesDependedOn.ServiceName)} finally {$controller.Dispose()}
    Check 'sidtype_readback' ($readback.sc[2].exit -eq 0 -and $readback.sc[2].stdout -match 'UNRESTRICTED') $readback.sc[2]
    $actualSddl=($readback.sc[3].stdout.Trim() -split "`r?`n"|Where-Object {$_ -match '^D:'}) -join ''
    $descriptor=[Security.AccessControl.RawSecurityDescriptor]::new($actualSddl)
    $aces=@($descriptor.DiscretionaryAcl)
    Check 'sddl_dacl' ($aces.Count -eq 2 -and @($aces|Where-Object {$_.AceType -ne 'AccessAllowed' -or $_.SecurityIdentifier.Value -notin @('S-1-5-18','S-1-5-32-544') -or $_.AccessMask -ne 983551}).Count -eq 0) $actualSddl
    $ordinary=[ScmAdmissionReadback]::OrdinaryAccess($root)
    Check 'ordinary_restricted_token_no_access' (!$ordinary.appRead -and @($ordinary.writes.Values|Where-Object {$_}).Count -eq 0) $ordinary
    $duplicate=Command $exe @('install');Check 'duplicate_reject' ($duplicate.exit -ne 0 -and $duplicate.stdout -match 'already exists') $duplicate
    Check 'duplicate_no_overwrite' ((Service).PathName -eq $manifest.binaryPath -and (Get-FileHash -LiteralPath $xmlPath).Hash -eq $configHash) 'Binary path/config unchanged'
    if(!$ManifestOnly){
    Check 'start_command' ((Command $exe @('start')).exit -eq 0) 'WinSW start'
    $s=WaitState 'Running';$scmPids+=@{pid=$s.ProcessId;created=(Get-Process -Id $s.ProcessId).StartTime.ToUniversalTime().ToString('o')}
    $first=Observed;$observations+=$first
    Check 'runtime_readback' ($first.cwd -eq (Join-Path $root 'data') -and ($first.args -join '|') -eq 'dummy|two words' -and $first.env -eq 'isolated-only') $first
    Check 'service_sid_token' ($first.sid -eq $sid -and $first.identity -ieq ('NT SERVICE\'+$name)) $first.sid
    Check 'effective_acl' ($first.appRead -and !$first.appWrite -and $first.dataWrite -and $first.logWrite -and !$first.protectedWrite) $first
    $stopBegin=[DateTime]::UtcNow;Check 'stop_command' ((Command $exe @('stopwait')).exit -eq 0) 'WinSW stopwait';WaitState 'Stopped'|Out-Null
    $stopEnd=[DateTime]::UtcNow
    $stopEvidence=@{start=$stopBegin.ToString('o');end=$stopEnd.ToString('o');seconds=($stopEnd-$stopBegin).TotalSeconds;graceful=(Test-Path -LiteralPath (Join-Path $root "data/graceful-$($first.pid).txt"))}
    Check 'normal_stop' (!(Get-Process -Id $first.pid -ErrorAction SilentlyContinue) -and $stopEvidence.seconds -le 5 -and $stopEvidence.graceful) $stopEvidence
    $logs=(Get-ChildItem -LiteralPath (Join-Path $root 'logs') -Filter '*.log'|ForEach-Object{Get-Content -LiteralPath $_.FullName -Raw}) -join "`n"
    Check 'stdout_stderr' ($logs.Contains("GI_STDOUT_$($first.pid)") -and $logs.Contains("GI_STDERR_$($first.pid)")) 'actual wrapper log files'
    Check 'failure_start' ((Command $exe @('start')).exit -eq 0) 'Second bounded start'
    $s=WaitState 'Running';$scmPids+=@{pid=$s.ProcessId;created=(Get-Process -Id $s.ProcessId).StartTime.ToUniversalTime().ToString('o')}
    $second=Observed @($first.pid);$observations+=$second
    [IO.File]::WriteAllText((Join-Path $root 'data/fail.request'),'one abnormal exit')
    $third=Observed @($first.pid,$second.pid);$observations+=$third
    $s=WaitState 'Running';$scmPids+=@{pid=$s.ProcessId;created=(Get-Process -Id $s.ProcessId).StartTime.ToUniversalTime().ToString('o')}
    Check 'one_failure_restart' ($third.pid -ne $second.pid -and !(Get-Process -Id $second.pid -ErrorAction SilentlyContinue) -and (Get-Content -LiteralPath (Join-Path $root 'data/fail.observed')) -eq [string]$second.pid) 'One abnormal exit23 and one new dummy'
    Check 'final_stop' ((Command $exe @('stopwait')).exit -eq 0) 'Stop after one restart';WaitState 'Stopped'|Out-Null
    }
} catch {$failure=$_.Exception.Message;$rows.Add(@{name='harness';result='FAIL';detail=$failure})}
finally {
    # Only the unique preimage-absent service owned by this run is eligible.
    $ownedService=Service
    if($ownedService -and $ownedService.PathName -eq ('"'+$exe+'"')){$created=$true}
    if($created){try{if((Service).State -ne 'Stopped'){Command $exe @('stopwait')|Out-Null};Command $exe @('uninstall')|Out-Null}catch{$rows.Add(@{name='uninstall';result='FAIL';detail=$_.Exception.Message})}}
    # WinSW 2.11 uninstall leaves its EventLog source; remove only this proven-new exact source.
    if(!$pre.eventSourceExists -and (Test-Path -LiteralPath $eventPath) -and !(Service)){[Diagnostics.EventLog]::DeleteEventSource($name)}
    if($aclChanged){foreach($old in $aclBefore){$acl=Get-Acl -LiteralPath $old.path;$acl.SetSecurityDescriptorSddlForm($old.sddl);Set-Acl -LiteralPath $old.path -AclObject $acl}}
}
$absent=InvokeTestSc 'query';$residual=@(Get-CimInstance Win32_Process|Where-Object{$_.ExecutablePath -in @($exe,(Join-Path $root 'app/dummy.exe'))}|Select-Object ProcessId,ExecutablePath,CreationDate)
$aclAfter=@($dirs|ForEach-Object{@{path=$_;sddl=(Get-Acl -LiteralPath $_).Sddl}})
$aclMatch=@(for($i=0;$i -lt $aclBefore.Count;$i++){ $aclBefore[$i].sddl -eq $aclAfter[$i].sddl }) -notcontains $false
$usersAfter=@(Get-CimInstance Win32_UserAccount -Filter 'LocalAccount=True'|Select-Object -ExpandProperty SID|Sort-Object)
$tasks=@(Get-ScheduledTask|Where-Object{$_.TaskName -like "*$name*" -or ($_.Actions.Execute -join ' ') -like "*$id*"}|Select-Object TaskName,TaskPath)
$firewall=@(Get-NetFirewallRule|Where-Object{$_.Name -like "*$name*" -or $_.DisplayName -like "*$name*"}|Select-Object Name,DisplayName)
$post=@{serviceQuery=$absent;processes=$residual;eventSourceExists=(Test-Path -LiteralPath $eventPath);acl=$aclAfter;aclExact=$aclMatch;configUnchanged=($configHash -and (Get-FileHash -LiteralPath $xmlPath).Hash -eq $configHash);tasks=$tasks;firewall=$firewall;userSetUnchanged=(@(Compare-Object $usersBefore $usersAfter).Count -eq 0);listeners=@(Get-NetTCPConnection -State Listen|Where-Object{$_.OwningProcess -in @($observations.pid)+@($scmPids.pid)}|Select-Object LocalAddress,LocalPort,OwningProcess)}
$zero=$absent.exit -eq 1060 -and !$residual.Count -and !$post.eventSourceExists -and !$tasks.Count -and !$firewall.Count -and $post.userSetUnchanged -and !$post.listeners.Count
$noFailedChecks=@($rows|Where-Object result -eq 'FAIL').Count -eq 0
$result=@{result=$(if(!$failure -and $noFailedChecks -and $zero -and $aclMatch -and $post.configUnchanged){'PASS'}else{'FAIL'});firstBrokenLayer=$failure;manifestOnly=[bool]$ManifestOnly;name=$name;root=$root;checks=$rows;commands=$commands;observations=$observations;wrapperProcesses=$scmPids;post=$post;scmResidual=$(if($zero){0}else{'UNRESOLVED'});eventLogRecords='Historical test events retained as evidence; source removed';formalServicesInstalled=0;testServicesCreated=[int]$created}
$result|ConvertTo-Json -Depth 14|Set-Content -LiteralPath (Join-Path $root 'result.json') -Encoding utf8
@{result=$result.result;root=$root;name=$name;checks=$rows;scmResidual=$result.scmResidual;aclRollback=$aclMatch}|ConvertTo-Json -Depth 8
if($result.result -ne 'PASS'){exit 1}
