param(
 [ValidateSet('Install','Rollback')][string]$Action='Install',
 [switch]$Execute,[string]$Authorization,[string]$Receipt,
 [string]$FormatterSha256
)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$contractPath=Join-Path $PSScriptRoot 'phase1a-formal-contract.json'
$m=Get-Content -LiteralPath $contractPath -Raw|ConvertFrom-Json
$root=$m.formalRoot
# Authorization is checked before any guard, directory, receipt, group or SCM write.
if($Execute -and $Authorization -cne $m.policy.executionFlag){throw 'PC_INSTALL_AUTHORIZATION_REQUIRED'}
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
$contractHash=(Get-FileHash -LiteralPath $contractPath).Hash.ToLowerInvariant()
function Python([string[]]$arguments){
 $out=& $m.python.path -B (Join-Path $PSScriptRoot 'phase1a-formal.py') @arguments
 if($LASTEXITCODE){throw ('FORMAL_HELPER_REJECTED:'+($out -join ''))}
 return ($out -join "`n")|ConvertFrom-Json
}
function FreshGuard {
 $args=@('guard');if($FormatterSha256){$args+=@('--formatter-sha256',$FormatterSha256)}
 Python $args
}
if(!$Execute){
 if($Action -eq 'Rollback' -and $Receipt){
  @{mode='DRY_RUN';action='Rollback';receipt=$Receipt;executionRequired=$true}|ConvertTo-Json -Depth 5
 }else{
  @{mode='DRY_RUN';guard=(FreshGuard);plan=(Python @('plan'));formalMutation=$false;installAuthorized=$false}|ConvertTo-Json -Depth 30
 }
 exit
}
# All operations below require a future PC-authorized invocation. This worker
# validates only the default/denial path and disposable policy counterparts.
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/CimCmdlets/CimCmdlets.psd1')
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/Microsoft.PowerShell.LocalAccounts/Microsoft.PowerShell.LocalAccounts.psd1')
Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'winsw-scm-readback.cs') -Raw)
Add-Type -AssemblyName System.ServiceProcess
function SameSids($a,$b){(@($a|Sort-Object -Unique) -join ',') -eq (@($b|Sort-Object -Unique) -join ',')}
function GroupPlan($pre,$current,$own){
 if($own -notmatch '^S-1-5-80(?:-[0-9]+){5}$' -or $own -in @($pre)){throw 'GROUP_OWNERSHIP_FENCE'}
 @{removeOwn=($own -in @($current));drift=!(SameSids $current (@($pre)+@($own)));foreignAdded=@($current|Where-Object {$_ -ne $own -and $_ -notin @($pre)});foreignMissing=@($pre|Where-Object {$_ -notin @($current)})}
}
function Group { @(Get-LocalGroupMember -SID $m.perfmon.groupSid|ForEach-Object {$_.SID.Value}|Sort-Object) }
function Service($s){Get-CimInstance Win32_Service -Filter "Name='$($s.name)'"}
function Wrapper($s){Join-Path $s.app $m.layout.wrapper}
function Command($file,[string[]]$arguments){
 $p=New-Object Diagnostics.ProcessStartInfo;$p.FileName=$file;$p.Arguments=($arguments -join ' ');$p.UseShellExecute=$false;$p.CreateNoWindow=$true;$p.RedirectStandardOutput=$true;$p.RedirectStandardError=$true
 $child=[Diagnostics.Process]::Start($p);$a=$child.StandardOutput.ReadToEndAsync();$b=$child.StandardError.ReadToEndAsync()
 if(!$child.WaitForExit(30000)){$child.Kill();throw 'OWN_COMMAND_TIMEOUT'}
 $code=$child.ExitCode;$child.Dispose();if($code){throw 'OWN_COMMAND_FAILED'}
}
function ReadPolicy($s){
 $v=Service $s;if(!$v){throw 'OWN_SERVICE_MISSING'}
 $expected='"'+(Wrapper $s)+'"'
 $sid=([Security.Principal.NTAccount]::new('NT SERVICE',$s.name)).Translate([Security.Principal.SecurityIdentifier]).Value
 $failure=[ScmAdmissionReadback]::FailureActions($s.name)
 $sc=New-Object System.ServiceProcess.ServiceController($s.name)
 try{
  if($v.PathName -cne $expected -or $v.StartName -ine ('NT SERVICE\'+$s.name) -or $v.StartMode -ne 'Auto' -or $sid -ne $s.sid -or $sc.ServicesDependedOn.Count -ne $m.policy.dependencies.Count -or $failure.actions.Count -ne 1 -or $failure.actions[0].type -ne 0 -or $failure.command -or $failure.reboot){throw 'SCM_POLICY_DRIFT'}
 }finally{$sc.Dispose()}
 @{name=$s.name;sid=$sid;path=$v.PathName;account=$v.StartName;startMode=$v.StartMode;state=$v.State;pid=$v.ProcessId;failure=$failure;dependencies=@()}
}
function ReadOwnedService($s){
 $v=Service $s
 if($v -and ($v.PathName -cne ('"'+(Wrapper $s)+'"') -or $v.StartName -ine ('NT SERVICE\'+$s.name))){throw 'ROLLBACK_SERVICE_IDENTITY_DRIFT'}
 return $v
}
function SafePath($path){
 $full=[IO.Path]::GetFullPath($path)
 if($full -ne $root -and !$full.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'OWN_PATH_FENCE'}
 $p=$full
 while($p){if(Test-Path -LiteralPath $p){if((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'OWN_REPARSE_FENCE'}};$parent=Split-Path $p -Parent;if($parent -eq $p){break};$p=$parent}
 return $full
}
function Save($path,$value){
 $path=SafePath $path
 $content=$value|ConvertTo-Json -Depth 40
 $stream=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes($content+"`n");$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
}
function AclMaintenance($path){
 $a=[Security.AccessControl.DirectorySecurity]::new();$a.SetOwner([Security.Principal.SecurityIdentifier]$m.acl.owner);$a.SetAccessRuleProtection($m.acl.protectedDacl,$false)
 foreach($sid in $m.acl.maintenanceSids){$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]$sid,$m.acl.maintenanceRights,'ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $path -AclObject $a
}
function SourceIdentity {
 $origin=(& git -C $repo remote get-url origin).Trim();if($LASTEXITCODE -or $origin -cne $m.policy.sourceOrigin){throw 'SOURCE_ORIGIN_DRIFT'}
 $head=(& git -C $repo rev-parse HEAD).Trim();if($LASTEXITCODE -or $head -notmatch '^[0-9a-f]{40}$'){throw 'SOURCE_HEAD_UNKNOWN'}
 if(@(& git -C $repo status --porcelain).Count){throw 'SOURCE_NOT_CLEAN'}
 $ref=(& git -C $repo symbolic-ref HEAD).Trim();if($ref -ne $m.policy.sourceRef){throw 'SOURCE_REF_DRIFT'}
 $remote=@(& git -C $repo ls-remote --exit-code origin $m.policy.sourceRef)
 if($LASTEXITCODE -or $remote.Count -ne 1 -or (($remote[0] -split '\s+')[0]) -ne $head){throw 'REMOTE_EXACT_REQUIRED'}
 return $head
}
function VerifyOwnedFiles($receipts){
 $request=Join-Path $transaction ('rollback-request-'+[guid]::NewGuid().ToString('N')+'.json')
 Save $request @{receipts=$receipts;accepted=$false}
 Python @('rollback-plan','--request',$request)|Out-Null
 return $request
}
function ValidateRollbackOwnership($state){
 if($state.contractSha256 -ne $contractHash -or $state.root -ne $root -or $state.accepted){throw 'ROLLBACK_CONTRACT_OR_ACCEPTANCE_FENCE'}
 $seen=@()
 foreach($s in $state.services){
  $expected=@($plan.services|Where-Object role -eq $s.role)
  if($expected.Count -ne 1 -or $s.role -in $seen -or !$s.eventSourceWasAbsent){throw 'ROLLBACK_SERVICE_OWNERSHIP_FENCE'}
  foreach($field in @('name','sid','root','app','executable')){if($s.$field -cne $expected[0].$field){throw 'ROLLBACK_SERVICE_OWNERSHIP_FENCE'}}
  SafePath $s.app|Out-Null
  $seen+=$s.role
 }
 if($state.group){
  $own=@($m.services|Where-Object role -eq $m.perfmon.role)[0].sid
  if($state.group.ownSid -cne $own -or $state.group.added -ne $true -or $own -in @($state.group.preimage)){throw 'ROLLBACK_GROUP_OWNERSHIP_FENCE'}
 }
 return $true
}
function OwnedRollback($state){
 ValidateRollbackOwnership $state|Out-Null
 $request=VerifyOwnedFiles @($state.fileReceipts)
 # Check every service identity before touching the first one.
 foreach($s in $state.services){ReadOwnedService $s|Out-Null}
 $errors=@();$stopped=@();$removed=@()
 foreach($role in $m.policy.stopOrder){
  $s=@($state.services|Where-Object role -eq $role);if(!$s.Count){continue};$s=$s[0]
  if(Service $s){Command (Wrapper $s) @('stopwait');$v=Service $s;if($v.State -ne 'Stopped' -or $v.ProcessId -ne 0){throw 'OWN_PID_NOT_STOPPED'};$stopped+=$s.name}
 }
 $paths=@($state.services|ForEach-Object {(Wrapper $_);(Join-Path $_.app $_.executable)})
 if(@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -in $paths}).Count){throw 'OWN_PROCESS_RESIDUAL'}
 if($state.group -and $state.group.added){
  $before=Group;$g=GroupPlan @($state.group.preimage) $before $state.group.ownSid
  if($g.removeOwn){Remove-LocalGroupMember -SID $m.perfmon.groupSid -Member $state.group.ownSid -Confirm:$false}
  $after=Group;if($state.group.ownSid -in $after){throw 'OWN_GROUP_RESIDUAL'}
  if($g.drift -or !(SameSids $after @($state.group.preimage))){$errors+='GROUP_FOREIGN_DRIFT_PRESERVED'}
 }
 foreach($role in $m.policy.stopOrder){
  $s=@($state.services|Where-Object role -eq $role);if(!$s.Count){continue};$s=$s[0]
  if(Service $s){Command (Wrapper $s) @('uninstall')}
  if(Service $s){throw 'OWN_SCM_RESIDUAL'}
  if($s.eventSourceWasAbsent -and [Diagnostics.EventLog]::SourceExists($s.name)){[Diagnostics.EventLog]::DeleteEventSource($s.name)}
  $removed+=$s.name
 }
 # Repeat exact file verification after shutdown. Any drift leaves all bytes.
 Python @('rollback-files','--execute','--authorization',$Authorization,'--request',$request)|Out-Null
 $result=@{schema='ghost-island.phase1a-rollback-receipt.v1';result=$(if($errors.Count){'HARD_STOP_FOREIGN_DRIFT'}else{'PASS'});root=$root;contractSha256=$contractHash;stopped=$stopped;removedServices=$removed;errors=$errors;preserveData=$true;preserveEvidence=$true;accepted=$false}
 Save (Join-Path $transaction 'rollback.json') $result
 if($errors.Count){throw 'ROLLBACK_FOREIGN_DRIFT_PRESERVED'}
 return $result
}
$guard=FreshGuard
$source=SourceIdentity
$plan=Python @('plan')
Python @('capability')|Out-Null
SafePath $root|Out-Null
if($Action -eq 'Rollback'){
 $receiptPath=SafePath $Receipt
 if((Split-Path $receiptPath -Leaf) -ne 'installed.json' -or (Split-Path (Split-Path $receiptPath -Parent) -Leaf) -notmatch '^install-[0-9a-f]{32}$'){throw 'ROLLBACK_RECEIPT_PATH_FENCE'}
 $transaction=Split-Path $receiptPath -Parent
 if(Test-Path -LiteralPath (Join-Path $transaction 'acceptance.json')){throw 'ACCEPTED_INSTALL_PRESERVE_REQUIRES_FUTURE_DECISION'}
 OwnedRollback (Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json)|ConvertTo-Json -Depth 15
 exit
}
$pre=@{schema='ghost-island.phase1a-preimage.v1';root=$root;contractSha256=$contractHash;source=$source;guard=$guard;rootExisted=(Test-Path -LiteralPath $root);services=@();group=(Group);ports=@()}
foreach($s in $plan.services){$pre.services+=@{name=$s.name;present=($null -ne (Service $s));eventSourcePresent=[Diagnostics.EventLog]::SourceExists($s.name)}}
$existing=@($pre.services|Where-Object present)
if($existing.Count){
 # Whole-install reuse is read only and requires all three exact services plus a
 # successful owned acceptance receipt. No adoption of unreceipted SCM objects.
 if($existing.Count -ne $plan.services.Count){throw 'PARTIAL_FORMAL_SERVICES_HARD_STOP'}
 $acceptedPath=Join-Path $root ($m.paths.receipts+'/phase1a-accepted-install.json')
 if(!(Test-Path -LiteralPath $acceptedPath)){throw 'UNOWNED_FORMAL_SERVICES_HARD_STOP'}
 $accepted=Get-Content -LiteralPath $acceptedPath -Raw|ConvertFrom-Json
 if($accepted.contractSha256 -ne $contractHash -or $accepted.root -ne $root -or $accepted.result -ne 'PASS'){throw 'ACCEPTED_RECEIPT_DRIFT'}
 $acceptedReceipt=SafePath (Join-Path $accepted.transaction 'acceptance.json')
 if(!(Test-Path -LiteralPath $acceptedReceipt) -or (Get-FileHash -LiteralPath $acceptedReceipt).Hash.ToLowerInvariant() -ne $accepted.acceptanceSha256){throw 'ACCEPTANCE_RECEIPT_HASH_DRIFT'}
 foreach($s in $plan.services){ReadPolicy $s|Out-Null}
 Python @('verify-pki','--root',$root)|Out-Null
 Python @('verify-stage','--root',$root,'--authorization',$Authorization)|Out-Null
 $own=@($m.services|Where-Object role -eq $m.perfmon.role)[0].sid
 if($own -notin (Group)){throw 'REUSE_PERFMON_DRIFT'}
 $fresh=Python @('acceptance','--root',$root)
 @{mode='REUSE_EXISTING_EXACT';acceptance=$fresh;formalMutations=0}|ConvertTo-Json -Depth 8
 exit
}
if(@($pre.services|Where-Object eventSourcePresent).Count){throw 'PREEXISTING_EVENT_SOURCE_HARD_STOP'}
foreach($s in $plan.services){$listeners=@(Get-NetTCPConnection -State Listen -LocalPort $s.port -ErrorAction SilentlyContinue);if($listeners.Count){throw 'FORMAL_PORT_OCCUPIED'};$pre.ports+=@{port=$s.port;listeners=0}}
$receiptsRoot=Join-Path $root $m.paths.receipts
$partialPreimage=@{}
foreach($name in @('pki','stage')){$p=Join-Path $receiptsRoot ('phase1a-'+$name+'-failure.json');$partialPreimage[$name]=(Test-Path -LiteralPath $p)}
if(@($partialPreimage.Values|Where-Object {$_}).Count){throw 'PREEXISTING_PARTIAL_FAILURE_REQUIRES_PC_REVIEW'}
$own=@($m.services|Where-Object role -eq $m.perfmon.role)[0].sid
if($own -in @($pre.group)){throw 'PREEXISTING_UNOWNED_PERFMON_MEMBER'}
if($pre.rootExisted){
 $allowed=@($m.paths.pki,$m.paths.operator,$m.paths.receipts)+@($m.services.name)
 if(@(Get-ChildItem -LiteralPath $root -Force|Where-Object {$_.Name -notin $allowed -or $_.Attributes -band [IO.FileAttributes]::ReparsePoint}).Count){throw 'FOREIGN_FORMAL_ROOT_HARD_STOP'}
 # An existing root needs durable ownership and exact ACLs before any write.
 # Empty or interrupted unreceipted roots require a separate PC recovery decision.
 Python @('verify-pki','--root',$root)|Out-Null
 if((Test-Path -LiteralPath (Join-Path $receiptsRoot 'phase1a-stage-receipt.json')) -or @($m.services|Where-Object {Test-Path -LiteralPath (Join-Path $root $_.name)}).Count){Python @('verify-stage','--root',$root,'--authorization',$Authorization)|Out-Null}
}else{[void](New-Item -ItemType Directory -Path $root);AclMaintenance $root}
if(!(Test-Path -LiteralPath $receiptsRoot)){[void](New-Item -ItemType Directory -Path $receiptsRoot);AclMaintenance $receiptsRoot}
$transaction=Join-Path $receiptsRoot ('install-'+[guid]::NewGuid().ToString('N'))
[void](New-Item -ItemType Directory -Path $transaction);AclMaintenance $transaction
Save (Join-Path $transaction 'preimage.json') $pre
Save (Join-Path $transaction 'plan.json') $plan
$state=@{schema='ghost-island.phase1a-installed-receipt.v1';root=$root;contractSha256=$contractHash;source=$source;transaction=$transaction;services=@();fileReceipts=@();group=$null;accepted=$false}
try{
 FreshGuard|Out-Null
 $pki=Python @('pki','--root',$root,'--execute','--authorization',$Authorization)
 $state.fileReceipts+=,$pki;Save (Join-Path $transaction 'pki.json') $pki
 $staged=Python @('stage','--root',$root,'--execute','--authorization',$Authorization)
 $state.fileReceipts+=,$staged;Save (Join-Path $transaction 'staged.json') $staged
 foreach($s in $plan.services){
  FreshGuard|Out-Null
  if((Service $s) -or [Diagnostics.EventLog]::SourceExists($s.name)){throw 'CONCURRENT_FORMAL_SERVICE_DRIFT'}
  $s|Add-Member -NotePropertyName eventSourceWasAbsent -NotePropertyValue $true
  Save (Join-Path $transaction ('service-intent-'+$s.role+'.json')) @{service=$s;absentBefore=$true}
  # Own name/path enters state before WinSW install, including a partial failure.
  $state.services+=,$s
  Command (Wrapper $s) @('install')
  Command "$env:SystemRoot\System32\sc.exe" @('sidtype',$s.name,'unrestricted')
  Save (Join-Path $transaction ('service-installed-'+$s.role+'.json')) (ReadPolicy $s)
 }
 $own=@($m.services|Where-Object role -eq $m.perfmon.role)[0].sid
 $before=Group;if($own -in $before -or !(SameSids $before @($pre.group))){throw 'PERFMON_PREIMAGE_DRIFT'}
 $state.group=@{ownSid=$own;preimage=$before;added=$true}
 Save (Join-Path $transaction 'group-add-intent.json') $state.group
 Add-LocalGroupMember -SID $m.perfmon.groupSid -Member $own
 $after=Group;Save (Join-Path $transaction 'group-post-add.json') @{members=$after}
 if(!(SameSids $after (@($before)+@($own)))){throw 'PERFMON_POST_ADD_DRIFT'}
 Save (Join-Path $transaction 'installed.json') $state
 foreach($s in $plan.services){FreshGuard|Out-Null;Command (Wrapper $s) @('start');ReadPolicy $s|Out-Null}
 $accept=Python @('acceptance','--root',$root)
 # Live listener/PID readback is exact and has no public binding exception.
 foreach($s in $plan.services){
  $payload=@(Get-CimInstance Win32_Process|Where-Object ExecutablePath -eq (Join-Path $s.app $s.executable))
  $listen=@(Get-NetTCPConnection -State Listen -LocalPort $s.port -ErrorAction Stop)
  if($payload.Count -ne 1 -or $listen.Count -ne 1 -or $listen[0].LocalAddress -ne '127.0.0.1' -or $listen[0].OwningProcess -ne $payload[0].ProcessId){throw 'LOOPBACK_PAYLOAD_IDENTITY_FAILED'}
 }
 Save (Join-Path $transaction 'acceptance.json') @{schema='ghost-island.phase1a-acceptance-receipt.v1';root=$root;contractSha256=$contractHash;source=$source;result='PASS';acceptance=$accept;services=@($plan.services|ForEach-Object {ReadPolicy $_})}
 $state.accepted=$true
 Save (Join-Path $receiptsRoot 'phase1a-accepted-install.json') @{result='PASS';root=$root;contractSha256=$contractHash;source=$source;transaction=$transaction;acceptanceSha256=(Get-FileHash -LiteralPath (Join-Path $transaction 'acceptance.json')).Hash.ToLowerInvariant()}
 @{result='PASS';receipt=$transaction;formalServices=3;shadow=$m.policy.shadow}|ConvertTo-Json -Depth 10
}catch{
 $reason=$_.Exception.Message
 # Only this invocation's new failure receipt may enter owned rollback.
 foreach($name in @('pki','stage')){
  $partial=Join-Path $receiptsRoot ('phase1a-'+$name+'-failure.json')
  if(!$partialPreimage[$name] -and (Test-Path -LiteralPath $partial)){$state.fileReceipts+=,(Get-Content -LiteralPath $partial -Raw|ConvertFrom-Json)}
 }
 Save (Join-Path $transaction 'failure.json') @{reason=$reason;state=$state;noSecretBytes=$true}
 if(!$state.accepted){try{OwnedRollback $state|Out-Null}catch{throw ('HARD_STOP_ROLLBACK:'+ $_.Exception.Message)}}
 throw ('FORMAL_INSTALL_FAILED:'+ $reason)
}
