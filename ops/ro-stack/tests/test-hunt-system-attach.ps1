$ErrorActionPreference='Stop'
$adapterSource=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\native-runtime-adapter.ps1'))
$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '..\native-runtime-adapter.ps1'),[ref]$null,[ref]$errors)
if($errors.Count){throw 'PARSE_FAILED'}
foreach($name in @('Assert-HuntAttachIntent','Assert-HuntAttachTask','Invoke-HuntAttach')) {
  $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  $code=$fn.Extent.Text.Replace('$PSCommandPath', ([string][char]39+$adapterSource+[char]39))
  $code=$code.Replace('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value','$script:callerSid').Replace('.AddSeconds(195)','.AddSeconds($script:waitSeconds)')
  $code=$code.Replace(". (Join-Path `$PSScriptRoot 'runtime-incident.lib.ps1')",'').Replace(". (Join-Path `$PSScriptRoot 'runtime-procdump-sidecar.lib.ps1')",'')
  Invoke-Expression $code
}
# Actual predicates and transport orchestration, with every OS/FS transport
# replaced. No scheduled task, process, or Production file is created.
$runtime='C:\fixture\.local\ro-stack';$ProductionRoot='C:\fixture';$Owner='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1'
$LeaseId='90a7785d-c967-40e0-963e-249b3ec2a6b9';$digest='A'*64;$AttachMode=''
$script:checks=0;$script:waitSeconds=195;$script:callerSid='S-1-5-18'
function Check($v,$label){if(-not $v){throw ('FAIL '+$label)};$script:checks++}
function MustFail([scriptblock]$fn,$label){$failed=$false;try{& $fn|Out-Null}catch{$failed=$true};Check $failed $label}
$script:i=[pscustomobject]@{authorization_id='PC9_HUNT_SINGLE_SYSTEM_ATTACH_IMPLEMENT_COMMIT_20261009';lease_id=$LeaseId;transaction_id='HUNT_SETTINGS_V3_R2_REPAIR_20261009';fencing_generation=32;deadline_ms=[DateTimeOffset]::UtcNow.AddMinutes(5).ToUnixTimeMilliseconds();refs=@([pscustomobject]@{path='ref';sha256=$digest});source_files=@([pscustomobject]@{path=$adapterSource;sha256=$digest});sentinel_source=[pscustomobject]@{path='sentinel';sha256=$digest};executor_claim=@{pid=42};host_boot=@{host_id='host';boot_utc='boot'};native=[pscustomobject]@{};database=[pscustomobject]@{pid=19;started_at='db';executable_path='dbexe';account='dbuser';in_any_job=$false}}
$script:r=@{host_boot=$i.host_boot;counts=@{dashboard=0;database=1};dashboard_pid=0;openkore_runtime_count=0;lifecycle_lock_present=$false;launcher_pids=@();processes=@{};native_port_owners=@{};services=@{database=@{pid=19;started_at='db';executable_path='dbexe';account='dbuser';in_any_job=$false}};procdump_process_identity=@{PROCESS_IDENTITY_MATCH='YES'};procdump_account='NT AUTHORITY\SYSTEM'}
foreach($n in @('login','char','map')){$v=@{pid=13;started_at=$n;in_any_job=$false;executable_path=$n};$i.native|Add-Member NoteProperty $n ([pscustomobject]$v);$r.processes[$n]=$v.Clone();$r.counts[$n]=1;$r.native_port_owners[$n]=@(13)}
function Get-FileHash {param($LiteralPath) @{Hash=$(if($script:badHash){'B'*64}else{$digest})}}
function Get-Process {param($Id) if($script:dead){throw 'DEAD'};@{Id=$Id}}
function Get-Snapshot {return $script:r}
function Read-GovernanceJson {param($Path) if($script:records.ContainsKey($Path)){return $script:records[$Path]};return $script:i}
$script:records=@{}
$null=Assert-HuntAttachIntent $digest;Check $true 'exact context accepted'
$script:badHash=$true;MustFail {Assert-HuntAttachIntent $digest} 'hash drift';$script:badHash=$false
$script:dead=$true;MustFail {Assert-HuntAttachIntent $digest} 'dead executor';$script:dead=$false
foreach($field in @('pid','started_at','executable_path','in_any_job')){$old=$r.processes.map[$field];$r.processes.map[$field]='changed';MustFail {Assert-HuntAttachIntent $digest} ('map '+$field);$r.processes.map[$field]=$old}
$r.services.database.pid=20;MustFail {Assert-HuntAttachIntent $digest} 'database drift';$r.services.database.pid=19
$r.counts.dashboard=1;MustFail {Assert-HuntAttachIntent $digest} 'Dashboard race';$r.counts.dashboard=0
$i.deadline_ms=0;MustFail {Assert-HuntAttachIntent $digest} 'deadline';$i.deadline_ms=[DateTimeOffset]::UtcNow.AddMinutes(5).ToUnixTimeMilliseconds()
function NewTask {param($shell,$arguments,$description) [pscustomobject]@{TaskPath='\';Actions=@([pscustomobject]@{Execute=$shell;Arguments=$arguments});Triggers=@();Description=$description;Principal=[pscustomobject]@{UserId='SYSTEM';LogonType='ServiceAccount';RunLevel='Highest'};Settings=[pscustomobject]@{ExecutionTimeLimit='PT3M';RestartCount=0;MultipleInstances='IgnoreNew'};State='Ready'}}
$base=NewTask 'shell' 'args' 'own'
$null=Assert-HuntAttachTask $base 'shell' 'args' 'own';Check $true 'exact task accepted'
foreach($edit in @({param($t)$t.Triggers=@(1)},{param($t)$t.Actions[0].Arguments='foreign'},{param($t)$t.Principal.UserId='other'},{param($t)$t.Principal.RunLevel='Limited'},{param($t)$t.Settings.RestartCount=1},{param($t)$t.Settings.ExecutionTimeLimit='PT0S'})){$t=NewTask 'shell' 'args' 'own';&$edit $t;MustFail {Assert-HuntAttachTask $t 'shell' 'args' 'own'} 'foreign task refused'}
function Write-LaunchEvidence {param($Path,$Value) if($script:records.ContainsKey($Path)){throw 'REPLAY'};$script:records[$Path]=$Value}
function ConvertTo-CommandLineArgument {param($Argument) '"'+$Argument+'"'}
function New-ScheduledTaskAction {param($Execute,$Argument) @{Execute=$Execute;Arguments=$Argument}}
function New-ScheduledTaskPrincipal {param($UserId,$LogonType,$RunLevel) @{UserId=$UserId;LogonType=$LogonType;RunLevel=$RunLevel}}
function New-ScheduledTaskSettingsSet {param($ExecutionTimeLimit,$MultipleInstances,[switch]$AllowStartIfOnBatteries,[switch]$DontStopIfGoingOnBatteries) Check ($ExecutionTimeLimit.TotalSeconds -eq 180) 'finite task';@{}}
function Register-ScheduledTask {param($TaskName,$TaskPath,$Action,$Principal,$Settings,$Description) $script:task=NewTask $Action.Execute $Action.Arguments $Description;$script:created++;return $script:task}
function Get-ScheduledTask {param($TaskName,$TaskPath) return $script:task}
function Get-ScheduledTaskInfo {param($TaskName,$TaskPath) @{LastTaskResult=0}}
function Unregister-ScheduledTask {param($TaskName,$TaskPath,$Confirm) $script:removed++;$script:task=$null}
function Test-Path {param($LiteralPath) return $script:records.ContainsKey($LiteralPath)}
function Start-Sleep {}
function Start-ScheduledTask {
 param($TaskName,$TaskPath)
 $script:starts++
 if($script:mode -eq 'startfail'){throw 'START_FAILED'}
 if($script:mode -eq 'foreign'){$script:task.Actions[0].Arguments='foreign';return}
 if($script:mode -eq 'tasktimeout'){$script:task.State='Running';return}
 if($script:mode -eq 'activefail'){$script:task.State='Running';throw 'RUNNING_FAILURE'}
 $dir=Join-Path $runtime 'krm-transactions\HUNT_SETTINGS_V3_R2_REPAIR_20261009\recovery'
 if($script:mode -eq 'workerfail'){$script:records[(Join-Path $dir 'hunt-attach-failed.json')]=@{error='timeout'};return}
 $script:records[(Join-Path $dir 'hunt-attach-result.json')]=@{intent=$digest;result='ATTACHED'}
}
foreach($mode in @('success','collision','startfail','foreign','activefail','workerfail','tasktimeout')) {
 $script:waitSeconds=$(if($mode -eq 'tasktimeout'){-1}else{195});$script:mode=$mode;$script:records=@{};$script:task=$null;$script:created=0;$script:starts=0;$script:removed=0
 if($mode -eq 'collision'){$script:task=NewTask 'foreign' 'foreign' 'foreign'}
 $errorText=$null;try{Invoke-HuntAttach $digest}catch{$errorText=$_.Exception.Message}
 if($mode -eq 'success') {Check (-not $errorText -and $starts -eq 1 -and $removed -eq 1) 'single task terminal cleanup';MustFail {Invoke-HuntAttach $digest} 'replay rejected';Check ($starts -eq 1) 'replay never starts again'}
 else {Check ([bool]$errorText) ('failure '+$mode);Check ($removed -eq $(if($mode -in @('startfail','workerfail')){1}else{0})) ('bounded cleanup '+$mode)}
}

function Test-ProcessInAnyJob {param($ProcessId) return ($script:mode -eq 'injob')}
function Invoke-MapProcDumpTick {param($runtimeRoot,$canonicalRoot,$servers,$guard,$enabled,$check) & $check; if($script:mode -eq 'attachtimeout'){throw 'TIMEOUT'};[pscustomobject]@{procdumpAttachStatus='ATTACHED';procdumpProcessId=123}}
function Start-CimDetachedLauncher {
 param($FilePath,$ArgumentList,$WorkingDirectory,$StandardOutput,$StandardError)
 Check ($ArgumentList[-1] -eq 'Worker' -and $ArgumentList -contains 'attach-procdump') 'CIM action bound'
 $w=[pscustomobject]@{ExitCode=0};$w|Add-Member ScriptMethod WaitForExit {param($ms) return ($script:mode -ne 'cimtimeout')};$w|Add-Member ScriptMethod Close {};return $w
}
foreach($mode in @('workerok','notSystem','injob','attachtimeout','taskok','cimtimeout')) {
 $script:mode=$mode;$script:records=@{};$AttachMode=$(if($mode -in @('taskok','cimtimeout')){'Task'}else{'Worker'})
 $script:callerSid=$(if($mode -eq 'notSystem'){'OTHER'}else{'S-1-5-18'})
 $dir=Join-Path $runtime 'krm-transactions\HUNT_SETTINGS_V3_R2_REPAIR_20261009\recovery'
 $script:records[(Join-Path $dir 'hunt-attach-task-claim.json')]=@{intent=$digest}
 $errorText=$null;try{Invoke-HuntAttach $digest}catch{$errorText=$_.Exception.Message}
 Check (($null -eq $errorText) -eq ($mode -in @('workerok','taskok'))) ('worker result '+$mode)
 if($mode -in @('injob','attachtimeout')){Check ($records.ContainsKey((Join-Path $dir 'hunt-attach-failed.json'))) 'worker failure durable'}
}
Write-Output "HUNT_SYSTEM_ATTACH_TEST_PASS count=$checks"
