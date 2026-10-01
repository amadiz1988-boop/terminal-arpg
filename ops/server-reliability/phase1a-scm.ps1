param([ValidateSet('Prepare','Start','Snapshot','Probe','Cleanup')][string]$Action,[string]$Root)
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$base=[IO.Path]::GetFullPath((Join-Path $repo '.local/observability'))+'\'
$Root=[IO.Path]::GetFullPath($Root)
if(!$Root.StartsWith($base,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path $Root -Leaf) -notmatch '^phase1a-[0-9a-f]{32}$'){throw 'ROOT_FENCE'}
$m=Get-Content -LiteralPath (Join-Path $Root 'manifest.json') -Raw|ConvertFrom-Json
foreach($role in $m.roles){if($role.name -notmatch '^GI_TEST_(WINEXP|PROM|BLACKBOX)_[0-9a-f]{32}$'){throw 'SERVICE_NAME_FENCE'}}
function Service($name){Get-CimInstance Win32_Service -Filter "Name='$name'"}
function InvokeServiceQuery($op,$name){$out=& "$env:SystemRoot\System32\sc.exe" $op $name 2>&1;@{op=$op;name=$name;exit=$LASTEXITCODE;output=($out -join "`n")}}
function Save($name,$value){$value|ConvertTo-Json -Depth 16|Set-Content -LiteralPath (Join-Path $Root $name) -Encoding utf8}
function GroupSnapshot {
 $g=Get-LocalGroup -SID 'S-1-5-32-558'
 $members=@(Get-LocalGroupMember -SID $g.SID|ForEach-Object{@{name=$_.Name;sid=$_.SID.Value}}|Sort-Object { $_.sid })
 @{at=[DateTime]::UtcNow.ToString('o');name=$g.Name;sid=$g.SID.Value;members=$members;memberCount=$members.Count}
}
function SameSids($left,$right){(@($left|Sort-Object -Unique) -join ',') -eq (@($right|Sort-Object -Unique) -join ',')}
function GetGroupCleanupPlan($preSids,$currentSids,$ownSid){
 if($ownSid -notmatch '^S-1-5-80(?:-[0-9]+){5}$' -or $ownSid -in @($preSids)){throw 'GROUP_OWN_SID_FENCE'}
 @{removeSid=$(if($ownSid -in @($currentSids)){$ownSid}else{$null});concurrentDrift=!(SameSids @($currentSids) (@($preSids)+@($ownSid)));foreignAdded=@($currentSids|Where-Object {$_ -ne $ownSid -and $_ -notin @($preSids)});foreignMissing=@($preSids|Where-Object {$_ -notin @($currentSids)})}
}
function RemoveOwnPerfmonMembership {
 $planPath=Join-Path $Root 'group-add-intent.json'
 if(!(Test-Path -LiteralPath $planPath)){return $null}
 $plan=Get-Content -LiteralPath $planPath -Raw|ConvertFrom-Json
 $r=@($m.roles|Where-Object role -eq 'winexp')[0]
 $ownSid=([Security.Principal.NTAccount]::new('NT SERVICE',$r.name)).Translate([Security.Principal.SecurityIdentifier]).Value
 if($plan.authorization -ne '909d6f34-6120-407f-b6e6-f70649b12a4e' -or $plan.ownSid -ne $ownSid -or $plan.groupSid -ne 'S-1-5-32-558' -or $ownSid -in @($plan.preimage.members.sid)){throw 'GROUP_CLEANUP_OWNERSHIP_FENCE'}
 # Only this run's child tree may be stopped; membership removal follows PID absence.
 $ownProcesses=@(Processes|Where-Object {$_.ExecutablePath -in @($r.binary,$r.wrapper) -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -like "*$($r.root)*phase1a-service-probe.ps1*")})
 if($ownProcesses.Count){throw 'EXPORTER_PID_PRESENT_BEFORE_GROUP_REMOVE'}
 $before=GroupSnapshot;Save 'group-pre-remove.json' $before
 $expected=@($plan.preimage.members.sid)+@($ownSid)
 $cleanupPlan=GetGroupCleanupPlan @($plan.preimage.members.sid) @($before.members.sid) $ownSid
 $drift=$cleanupPlan.concurrentDrift
 if(Test-Path -LiteralPath (Join-Path $Root 'group-post-add.json')){
   $added=Get-Content -LiteralPath (Join-Path $Root 'group-post-add.json') -Raw|ConvertFrom-Json
   $drift=$drift -or !(SameSids @($added.members.sid) $expected)
 }
 if($cleanupPlan.removeSid){Remove-LocalGroupMember -SID 'S-1-5-32-558' -Member $cleanupPlan.removeSid -Confirm:$false}
 $after=GroupSnapshot;Save 'group-post-remove.json' $after
 $exact=SameSids @($after.members.sid) @($plan.preimage.members.sid)
 $result=@{ownSid=$ownSid;ownMembershipRemaining=($ownSid -in @($after.members.sid));concurrentDrift=($drift -or !$exact);exactRestored=$exact;removedOnlyOwnSid=$true}
 Save 'group-cleanup.json' $result
 if($result.ownMembershipRemaining){throw 'OWN_GROUP_MEMBERSHIP_RESIDUAL'}
 return $result
}
function Acl($path,$sids,$rights){
 $a=[Security.AccessControl.DirectorySecurity]::new();$a.SetOwner([Security.Principal.SecurityIdentifier]'S-1-5-32-544');$a.SetAccessRuleProtection($true,$false)
 foreach($s in @('S-1-5-18','S-1-5-32-544')){$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]$s,'FullControl','ContainerInherit,ObjectInherit','None','Allow'))}
 foreach($s in $sids){$a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]$s,$rights,'ContainerInherit,ObjectInherit','None','Allow'))}
 Set-Acl -LiteralPath $path -AclObject $a
}
function Processes { @(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -in @($m.roles.binary)+@($m.roles.wrapper) -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -like "*$Root*phase1a-service-probe.ps1*")}) }
if($Action -eq 'Prepare'){
 $pre=@{services=@();acl=@();users=@(Get-CimInstance Win32_UserAccount -Filter 'LocalAccount=True'|Select-Object -ExpandProperty SID|Sort-Object);ports=@(Get-NetTCPConnection -State Listen|Select-Object LocalAddress,LocalPort,OwningProcess)}
 foreach($role in $m.roles){$row=@{name=$role.name;exists=($null -ne (Service $role.name));eventSource=([Diagnostics.EventLog]::SourceExists($role.name));sc=@(foreach($op in @('query','qc','qfailure','qsidtype','sdshow')){InvokeServiceQuery $op $role.name})};$pre.services+=$row}
 foreach($p in $m.preimagePaths){if(!$p.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase) -and $p -ne $Root){throw 'ACL_PATH_FENCE'};$pre.acl+=@{path=$p;sddl=(Get-Acl -LiteralPath $p).Sddl}}
 Save 'preimage.json' $pre
 if(@($pre.services|Where-Object {$_.exists -or $_.eventSource -or @($_.sc|Where-Object exit -ne 1060).Count}).Count){throw 'PREEXISTING_SERVICE_HARD_STOP'}
 $sids=@();$installed=@()
 foreach($role in $m.roles){$out=& $role.wrapper install 2>&1;if($LASTEXITCODE){throw "INSTALL_FAIL:$($role.name):$out"};$sid=([Security.Principal.NTAccount]::new('NT SERVICE',$role.name)).Translate([Security.Principal.SecurityIdentifier]).Value;$sids+=$sid
   & "$env:SystemRoot\System32\sc.exe" sidtype $role.name unrestricted|Out-Null;if($LASTEXITCODE){throw 'SIDTYPE_FAIL'}
   $installed+=@{role=$role.role;sid=$sid;service=(Service $role.name)|Select-Object Name,StartName,StartMode,PathName,State}
 }
 Acl $Root $sids 'ReadAndExecute'
 Acl (Join-Path $Root 'operator') @() 'ReadAndExecute'
 foreach($r in $m.roles){$sid=($installed|Where-Object role -eq $r.role).sid;Acl $r.root @($sid) 'ReadAndExecute';Acl (Join-Path $r.root 'app') @($sid) 'ReadAndExecute';foreach($d in @('data','logs')){Acl (Join-Path $r.root $d) @($sid) 'Modify'}}
 Save 'installed.json' $installed
 if($m.perfmonAuthorization){
   if($m.perfmonAuthorization -ne '909d6f34-6120-407f-b6e6-f70649b12a4e'){throw 'PERFMON_AUTHORIZATION_FENCE'}
   $r=@($m.roles|Where-Object role -eq 'winexp')[0];$own=@($installed|Where-Object role -eq 'winexp')[0]
   $service=Service $r.name
   if($service.State -ne 'Stopped' -or $service.StartName -ne ('NT SERVICE\'+$r.name) -or $service.ProcessId -ne 0){throw 'EXPORTER_MUST_BE_STOPPED_BEFORE_GROUP_ADD'}
   $before=GroupSnapshot;Save 'group-preimage.json' $before
   if($own.sid -in @($before.members.sid)){throw 'OWN_SID_ALREADY_MEMBER'}
   Save 'exporter-before-group.json' @{name=$r.name;sid=$own.sid;service=$service|Select-Object Name,State,StartName,PathName,ProcessId;sc=@(foreach($op in @('query','qc','qsidtype')){InvokeServiceQuery $op $r.name});binaryHash=(Get-FileHash -LiteralPath $r.binary).Hash;configHash=(Get-FileHash -LiteralPath $r.config).Hash;wrapperConfigHash=(Get-FileHash -LiteralPath (Join-Path $r.root 'app/wrapper.xml')).Hash}
   $fresh=GroupSnapshot
   if(!(SameSids @($fresh.members.sid) @($before.members.sid))){Save 'group-concurrent-before-add.json' $fresh;throw 'GROUP_CONCURRENT_DRIFT_BEFORE_ADD'}
   Save 'group-add-intent.json' @{authorization=$m.perfmonAuthorization;groupSid='S-1-5-32-558';ownSid=$own.sid;preimage=$before}
   Add-LocalGroupMember -SID 'S-1-5-32-558' -Member $own.sid
   $after=GroupSnapshot;Save 'group-post-add.json' $after
   if(!(SameSids @($after.members.sid) (@($before.members.sid)+@($own.sid)))){throw 'GROUP_POST_ADD_DRIFT'}
 }
}
elseif($Action -eq 'Start'){
 foreach($r in $m.roles){$out=& $r.wrapper start 2>&1;if($LASTEXITCODE){throw "START_FAIL:$($r.role):$out"}
   if($r.role -eq 'winexp' -and $m.perfmonAuthorization){
     $ready=$false;$deadline=[DateTime]::UtcNow.AddSeconds(20)
     do {
       $payload=@(Processes|Where-Object ExecutablePath -eq $r.binary)
       $listen=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Where-Object {$_.OwningProcess -in $payload.ProcessId -and $_.LocalPort -eq $r.port -and $_.LocalAddress -eq '127.0.0.1'})
       if($listen.Count -eq 1){$ready=$true;break}
       if((Service $r.name).State -eq 'Stopped'){break}
       Start-Sleep -Milliseconds 250
     }while([DateTime]::UtcNow -lt $deadline)
     Save 'exporter-start.json' @{ready=$ready;service=(Service $r.name)|Select-Object Name,State,StartName,ProcessId;payload=@($payload|Select-Object Name,ProcessId,CreationDate);listener=@($listen|Select-Object LocalAddress,LocalPort,OwningProcess)}
     if(!$ready){throw 'PERFORMANCE_MONITOR_USERS_INSUFFICIENT_EXPORTER_START_HARD_STOP'}
   }
 }
}
elseif($Action -eq 'Snapshot'){
 $p=Processes
 $v=@{at=[DateTime]::UtcNow.ToString('o');processes=@($p|Select-Object Name,ProcessId,ParentProcessId,CreationDate,ExecutablePath,KernelModeTime,UserModeTime,PrivatePageCount,ReadTransferCount,WriteTransferCount,OtherTransferCount);services=@($m.roles|ForEach-Object{(Service $_.name)|Select-Object Name,State,StartName,ProcessId});tcp=@(Get-NetTCPConnection|Where-Object {$_.OwningProcess -in $p.ProcessId}|Select-Object State,LocalAddress,LocalPort,RemoteAddress,RemotePort,OwningProcess);hostNetwork=@(Get-NetAdapterStatistics|Select-Object Name,ReceivedBytes,SentBytes)}
 $v|ConvertTo-Json -Depth 10
}
elseif($Action -eq 'Probe'){
 Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'phase1a-token-probe.cs') -Raw)
 $p=Processes;$keys=@($m.roles|ForEach-Object {$_.serverKey})+@($m.promClientKey)+@(Get-ChildItem -LiteralPath (Join-Path $Root 'operator') -Filter '*.key'|Select-Object -ExpandProperty FullName);$probes=@()
 foreach($r in $m.roles){$process=@($p|Where-Object ExecutablePath -eq $r.binary);if($process.Count -ne 1){$tokenPath=Join-Path $r.root 'logs/service-token.json';$startupProbe=$null;if(Test-Path -LiteralPath $tokenPath){$startupProbe=Get-Content -LiteralPath $tokenPath -Raw|ConvertFrom-Json};$probes+=@{role=$r.role;status='PAYLOAD_ABSENT';processCount=$process.Count;probe=$startupProbe};continue}
   $writePaths=@($r.config,(Join-Path $r.root 'app/write-proof.txt'),(Join-Path $r.root 'data/write-proof.txt'),(Join-Path $r.root 'logs/write-proof.txt'))
   $probes+=@{role=$r.role;pid=$process[0].ProcessId;created=$process[0].CreationDate;payloadOwnerSid=(Invoke-CimMethod -InputObject $process[0] -MethodName GetOwnerSid).Sid;probe=(Get-Content -LiteralPath (Join-Path $r.root 'logs/service-token.json') -Raw|ConvertFrom-Json);payloadToken=(Get-Content -LiteralPath (Join-Path $r.root 'logs/payload-token.json') -Raw|ConvertFrom-Json)}
 }
 $ordinary=[Phase1TokenProbe]::Ordinary([string[]]$keys,[string[]]@($m.roles.config))
 Save 'token-probes.json' @{services=$probes;ordinary=$ordinary}
}
elseif($Action -eq 'Cleanup'){
 $pre=Get-Content -LiteralPath (Join-Path $Root 'preimage.json') -Raw|ConvertFrom-Json
 $commands=@();$groupCleanup=$null;$rs=@($m.roles|Sort-Object {if($_.role -eq 'winexp'){0}elseif($_.role -eq 'prom'){1}else{2}})
 foreach($r in $rs){$s=Service $r.name;$before=$pre.services|Where-Object name -eq $r.name
   if($s){if($before.exists -or $s.PathName -ne ('"'+$r.wrapper+'"')){throw 'CLEANUP_OWNERSHIP_MISMATCH'}
     if($s.State -ne 'Stopped'){$out=& $r.wrapper stopwait 2>&1;$commands+=@{role=$r.role;action='stopwait';exit=$LASTEXITCODE;output=($out -join "`n")}}
     if($r.role -eq 'winexp'){$groupCleanup=RemoveOwnPerfmonMembership}
     $out=& $r.wrapper uninstall 2>&1;$commands+=@{role=$r.role;action='uninstall';exit=$LASTEXITCODE;output=($out -join "`n")}
   }
   if(!(Service $r.name) -and !$before.eventSource -and [Diagnostics.EventLog]::SourceExists($r.name)){[Diagnostics.EventLog]::DeleteEventSource($r.name)}
 }
 foreach($a in $pre.acl){$acl=Get-Acl -LiteralPath $a.path;$acl.SetSecurityDescriptorSddlForm($a.sddl);Set-Acl -LiteralPath $a.path -AclObject $acl}
 # Managed propagation can reorder inherited ACEs. Restore original DACL order
 # and AUTO_INHERITED bits without changing the original access grants.
 Add-Type -TypeDefinition (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'phase1a-token-probe.cs') -Raw)
 foreach($a in $pre.acl){if((Get-Acl -LiteralPath $a.path).Sddl -ne $a.sddl){[Phase1TokenProbe]::RestoreDacl($a.path,$a.sddl)}}
 $aclMatch=@($pre.acl|Where-Object {(Get-Acl -LiteralPath $_.path).Sddl -ne $_.sddl}).Count -eq 0
 $post=@{at=[DateTime]::UtcNow.ToString('o');commands=$commands;queries=@($m.roles|ForEach-Object{InvokeServiceQuery 'query' $_.name});processes=@(Processes);ports=@(Get-NetTCPConnection -State Listen|Where-Object LocalPort -in $m.ports|Select-Object LocalAddress,LocalPort,OwningProcess);aclExact=$aclMatch;eventSources=@($m.roles|Where-Object{[Diagnostics.EventLog]::SourceExists($_.name)}|Select-Object -ExpandProperty name);tasks=@(Get-ScheduledTask|Where-Object{($_.Actions.Execute -join ' ') -like "*$($m.id)*"}|Select-Object TaskName);firewall=@(Get-NetFirewallRule|Where-Object{$_.Name -like "*$($m.id)*" -or $_.DisplayName -like "*$($m.id)*"}|Select-Object Name);usersUnchanged=(@(Compare-Object $pre.users @(Get-CimInstance Win32_UserAccount -Filter 'LocalAccount=True'|Select-Object -ExpandProperty SID|Sort-Object)).Count -eq 0)}
 $post.groupCleanup=$groupCleanup
 Save 'cleanup.json' $post
 if(@($post.queries|Where-Object exit -ne 1060).Count -or $post.processes.Count -or $post.ports.Count -or !$aclMatch -or $post.eventSources.Count -or $post.tasks.Count -or $post.firewall.Count -or !$post.usersUnchanged){throw 'RESIDUAL_OR_ACL_HARD_STOP'}
 if($groupCleanup -and ($groupCleanup.concurrentDrift -or !$groupCleanup.exactRestored)){throw 'GROUP_CONCURRENT_DRIFT_HARD_STOP_OWN_SID_REMOVED_FOREIGN_MEMBERS_PRESERVED'}
}
