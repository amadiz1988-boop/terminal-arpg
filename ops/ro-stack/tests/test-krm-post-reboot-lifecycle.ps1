$ErrorActionPreference='Stop'
# Offline command fixture. Only the adapter's selection expression, the G95 v2
# lifecycle guard and the two bounded lifecycle functions are loaded from the
# real source with the PowerShell parser. Every process, port, file and launcher
# call below is an in-memory stand-in; nothing is started, stopped or written.
$file=Join-Path $PSScriptRoot '..\native-runtime-adapter.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'LIFECYCLE_PARSE_FAILED'}
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-BoundedLauncher'},$true)
$selection=$fn.Find({param($n) $n -is [Management.Automation.Language.AssignmentStatementAst] -and $n.Left.Extent.Text -ceq '$independent'},$true)
if(-not $selection){throw 'LIFECYCLE_SELECTION_MISSING'}
$expression=[scriptblock]::Create($selection.Right.Extent.Text)
$checks=0
foreach($case in @(@('start',$true),@('restart',$true),@('stop',$false))){
  $LauncherAction=[string]$case[0]
  if((& $expression) -ne [bool]$case[1]){throw ('LIFECYCLE_SELECTION_FAILED_'+$LauncherAction)}
  $checks++
}
if($fn.Extent.Text -notmatch 'if \(\$independent\) \{\s*\$process = Start-CimDetachedLauncher'){throw 'EXISTING_DETACHED_HELPER_NOT_REUSED'}
foreach($name in @('Assert-V2RebootLifecycleOwned','Invoke-PostRebootNative','Invoke-PostRebootDashboard')){
  $def=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true)
  if(-not $def){throw ('LIFECYCLE_FUNCTION_MISSING_'+$name)}
  Invoke-Expression $def.Extent.Text
}

$rt='C:\fixture-g95\runtime';$nat=Join-Path $rt 'rathena';$tx='G95_FIXTURE_TX';$owner='owner-1';$leaseId='lease-1'
$txRoot=Join-Path $rt ('krm-transactions\'+$tx);$life=Join-Path $txRoot 'post-reboot-lifecycle'
function Read-GovernanceJson([string]$Path){ if(-not $script:docs.ContainsKey($Path)){throw ('FIXTURE_MISSING:'+$Path)}; return ($script:docs[$Path] | ConvertTo-Json -Depth 8 | ConvertFrom-Json) }
function Read-LaunchEvidence([string]$Path){ Read-GovernanceJson $Path }
function Test-Path { param([string]$LiteralPath,[string]$Path,[string]$PathType) return $script:present.ContainsKey($(if($LiteralPath){$LiteralPath}else{$Path})) }
function Write-LaunchEvidence([string]$Path,$Value){ $script:written[$Path]=$Value }
function Get-Snapshot { if($script:snaps.Count -eq 0){throw 'FIXTURE_SNAPSHOT_EXHAUSTED'}; $s=$script:snaps[0]; $script:snaps=@($script:snaps | Select-Object -Skip 1); return $s }
function Invoke-BoundedLauncher([string]$Launcher,[string]$LauncherAction,[string]$LogRoot,[int]$TimeoutSeconds=150,[bool]$MonitorRecovery=$false){
  $script:commands+=$LauncherAction; return [pscustomobject]@{exit_code=$(if($script:fail -contains $LauncherAction){1}else{0});job_independence=@{mechanism='FIXTURE'}} }
function Stop-IdentityBoundDashboard($Expected,[string]$ScriptPath){ $script:commands+=('dashboard-stop:'+$Expected.pid) }
function Start-DashboardWithCallerJob { param([string]$ProductionRoot,[string]$OutputRoot) $script:commands+='dashboard-start'; return $script:proof }
function Get-NetTCPConnection { param([string]$State,[int]$LocalPort,$ErrorAction) return @($script:port8788) }
function New-Item { param([string]$ItemType,[switch]$Force,[string]$Path) }
function Start-Sleep { param([int]$Milliseconds) }

function Proc([int]$id,[string]$name,$job){ [pscustomobject]@{pid=$id;executable_path=(Join-Path $nat ($name+'-server.exe'));started_at=('2026-10-01T15:2{0}:00.0000000Z' -f ($id % 10));in_any_job=$job} }
function Snap($native,$dashJob=$true,[int]$dashPid=1612,[int]$dashCount=1,[int]$openkore=0){
  $counts=@{dashboard=$dashCount;database=1};$pids=@{};$procs=@{};$owners=@{}
  foreach($n in @('login','char','map')){
    if($native.ContainsKey($n)){ $p=Proc $native[$n][0] $n $native[$n][1]; $counts[$n]=1;$pids[$n]=$p.pid;$procs[$n]=$p;$owners[$n]=@($p.pid) }
    else{ $counts[$n]=0;$owners[$n]=@() }
  }
  $dash=if($dashCount -eq 1){[pscustomobject]@{pid=$dashPid;started_at='2026-10-01T15:26:23.8639976Z';executable_path='C:\Program Files\nodejs\node.exe';in_any_job=$dashJob}}else{$null}
  [pscustomobject]@{counts=$counts;pids=$pids;processes=$procs;native_port_owners=$owners;launcher_pids=@();lifecycle_lock_present=$false;
    openkore_runtime_count=$openkore;dashboard_pid=$(if($dashCount -eq 1){$dashPid}else{0});database_pid=14928;
    services=@{dashboard=$dash;database=[pscustomobject]@{pid=14928;in_any_job=$false}}}
}
$jobOwned=@{login=@(4952,$true);char=@(12432,$true);map=@(5836,$true)}
$fresh=@{login=@(7001,$false);char=@(7002,$false);map=@(7003,$false)}
function Reset {
  $script:commands=@();$script:written=@{};$script:fail=@();$script:port8788=@();$script:snaps=@()
  $script:present=@{};$script:present[(Join-Path $life 'attempt-1.intent.json')]=$true
  $script:lease=[pscustomobject]@{lease_id=$leaseId;owner_task_id=$owner;transaction_id=$tx;status='ACTIVE';promotion_mode='KRM_DECLARATIVE_WEB_V2';fencing_generation=17}
  $script:docs=@{
    (Join-Path $rt 'production-deployment-state.json')=@{pending_krm_transaction=$tx;deployment_lease='ACTIVE';production_drift='OPEN';fencing_generation=17};
    (Join-Path $rt 'krm-successor.pending.json')=@{transaction_id=$tx;lease_id=$leaseId;owner_task_id=$owner;status='READY';fencing_generation=17};
    (Join-Path $txRoot 'journal.json')=@{status='APPLIED';revision=2;transaction_id=$tx;lease=@{lease_id=$leaseId;fencing_generation=17}};
    (Join-Path $life 'attempt-1.intent.json')=@{schema_version='krm-post-reboot-lifecycle-v1';attempt=1;fence=17;transaction_id=$tx;owner_task_id=$owner;lease_id=$leaseId};
    (Join-Path $rt 'state.json')=@{processes=@(@{name='login';id=4952;path=(Join-Path $nat 'login-server.exe')},@{name='char';id=12432;path=(Join-Path $nat 'char-server.exe')},@{name='map';id=5836;path=(Join-Path $nat 'map-server.exe')})};
    (Join-Path $rt 'dashboard\state.json')=@{pid=1612}
  }
}
function Expect-Throw([string]$Label,[scriptblock]$Body,[string]$Pattern){
  try{ & $Body }catch{ if($_.Exception.Message -notmatch $Pattern){throw ($Label+'_WRONG_ERROR:'+$_.Exception.Message)}; $script:checks++; return }
  throw ($Label+'_ACCEPTED')
}
$guard={ param($action='post-reboot-native',$o=$owner,$l=$leaseId,$a=1) Assert-V2RebootLifecycleOwned $rt $script:lease $action $o $l $a }

# Lease guard: valid G95 v2 continuation is accepted for both bounded actions only.
Reset; & $guard; & $guard 'post-reboot-dashboard'; $checks++
foreach($bad in @('stop','start','recover','snapshot')){ Reset; Expect-Throw ('GUARD_ACTION_'+$bad) { & $guard $bad } 'KRM_V2_LIFECYCLE_ACTION_FORBIDDEN' }
Reset; Expect-Throw 'GUARD_OWNER' { & $guard 'post-reboot-native' 'other-owner' } 'LEASE_NOT_OWNED'
Reset; Expect-Throw 'GUARD_LEASE_ID' { & $guard 'post-reboot-native' $owner 'lease-2' } 'LEASE_NOT_OWNED'
Reset; $script:lease.status='RELEASED'; Expect-Throw 'GUARD_LEASE_STATUS' { & $guard } 'LEASE_NOT_OWNED'
foreach($a in @(0,4)){ Reset; Expect-Throw ('GUARD_ATTEMPT_'+$a) { & $guard 'post-reboot-native' $owner $leaseId $a } 'LEASE_NOT_OWNED' }
$mutations=@(
  @('STALE_FENCE_STATE',{ $script:docs[(Join-Path $rt 'production-deployment-state.json')].fencing_generation=18 }),
  @('STATE_OTHER_TX',{ $script:docs[(Join-Path $rt 'production-deployment-state.json')].pending_krm_transaction='OTHER' }),
  @('STATE_DRIFT_CLOSED',{ $script:docs[(Join-Path $rt 'production-deployment-state.json')].production_drift='CLOSED' }),
  @('PENDING_COMPETING_LEASE',{ $script:docs[(Join-Path $rt 'krm-successor.pending.json')].lease_id='lease-2' }),
  @('JOURNAL_REV3',{ $script:docs[(Join-Path $txRoot 'journal.json')].revision=3 }),
  @('JOURNAL_NOT_APPLIED',{ $script:docs[(Join-Path $txRoot 'journal.json')].status='FINALIZED' }),
  @('JOURNAL_STALE_FENCE',{ $script:docs[(Join-Path $txRoot 'journal.json')].lease.fencing_generation=16 }),
  @('INTENT_STALE_FENCE',{ $script:docs[(Join-Path $life 'attempt-1.intent.json')].fence=16 }),
  @('INTENT_OTHER_OWNER',{ $script:docs[(Join-Path $life 'attempt-1.intent.json')].owner_task_id='other' }))
foreach($m in $mutations){ Reset; & $m[1]; Expect-Throw ('GUARD_'+$m[0]) { & $guard } 'KRM_V2_LIFECYCLE_STATE_CHANGED' }
Reset; $script:present.Remove((Join-Path $life 'attempt-1.intent.json')); Expect-Throw 'GUARD_INTENT_MISSING' { & $guard } 'INTENT_REQUIRED'
foreach($done in @((Join-Path $txRoot 'post-reboot-reconciliation.json'),(Join-Path $txRoot 'terminal.intent.json'),(Join-Path $life 'attempt-1.receipt.json'),(Join-Path $life 'attempt-1.failed.json'),(Join-Path $life 'attempt-1.native.json'))){
  Reset; $script:present[$done]=$true; Expect-Throw ('GUARD_PAST_'+(Split-Path $done -Leaf)) { & $guard } 'ALREADY_PAST_STAGE'
}

$res=Join-Path $life 'attempt-1.native.json'
$runNative={ Invoke-PostRebootNative 'C:\fixture-g95\ro-stack.ps1' $rt $nat $res 1 }
# Native: job-owned healthy runtime -> tracked graceful stop, then detached restart.
Reset; $script:snaps=@((Snap $jobOwned),(Snap @{}),(Snap $fresh)); & $runNative
if(($script:commands -join ',') -cne 'stop,restart' -or $script:written[$res].result -cne 'DETACHED'){throw 'NATIVE_JOB_OWNED_SEQUENCE'}; $checks++
# Resume after an interrupted stop or failed start: all Native already down -> restart only.
Reset; $script:snaps=@((Snap @{}),(Snap $fresh)); & $runNative
if(($script:commands -join ',') -cne 'restart'){throw 'NATIVE_RESUME_SEQUENCE'}; $checks++
# Partial runtime with tracked identity -> stop then restart.
Reset; $script:snaps=@((Snap @{login=@(4952,$true)}),(Snap @{}),(Snap $fresh)); & $runNative
if(($script:commands -join ',') -cne 'stop,restart'){throw 'NATIVE_PARTIAL_SEQUENCE'}; $checks++
# Already detached -> no command, explicit receipt.
Reset; $script:snaps=@((Snap $fresh)); & $runNative
if($script:commands.Count -ne 0 -or $script:written[$res].result -cne 'ALREADY_DETACHED'){throw 'NATIVE_IDEMPOTENT'}; $checks++
$nativeFails=@(
  @('UNTRACKED_PID',{ $script:docs[(Join-Path $rt 'state.json')].processes[2].id=9999; $script:snaps=@((Snap $jobOwned)) },'TRACKED_IDENTITY_CHANGED_map'),
  @('DUPLICATE_MAP',{ $s=Snap $jobOwned; $s.counts.map=2; $script:snaps=@($s) },'NATIVE_DUPLICATE_map'),
  @('OPENKORE',{ $script:snaps=@((Snap $jobOwned $true 1612 1 1)) },'DEPENDENCY_OR_LAUNCHER'),
  @('LAUNCHER_RUNNING',{ $s=Snap $jobOwned; $s.launcher_pids=@(42); $script:snaps=@($s) },'DEPENDENCY_OR_LAUNCHER'),
  @('WRONG_BINARY_PATH',{ $s=Snap $jobOwned; $s.processes.map.executable_path='C:\other\map-server.exe'; $script:snaps=@($s) },'NATIVE_IDENTITY_CHANGED_map'),
  @('PORT_COLLISION',{ $s=Snap @{}; $s.native_port_owners.map=@(77); $script:snaps=@($s) },'PORT_COLLISION_map'),
  @('STOP_FAILED',{ $script:fail=@('stop'); $script:snaps=@((Snap $jobOwned)) },'NATIVE_STOP_FAILED'),
  @('STOP_UNPROVEN',{ $script:snaps=@((Snap $jobOwned),(Snap @{map=@(5836,$true)})) },'STOP_UNPROVEN_map'),
  @('RESTART_FAILED',{ $script:fail=@('restart'); $script:snaps=@((Snap @{})) },'NATIVE_RESTART_FAILED'),
  @('RESTART_STILL_IN_JOB',{ $script:snaps=@((Snap @{}),(Snap @{login=@(7001,$false);char=@(7002,$false);map=@(7003,$true)})) },'RESTART_UNPROVEN_map'),
  @('RESTART_REUSED_OLD_PID',{ $script:snaps=@((Snap @{login=@(4952,$true)}),(Snap @{}),(Snap @{login=@(4952,$false);char=@(7002,$false);map=@(7003,$false)})) },'RESTART_UNPROVEN_login'),
  @('RESTART_PARTIAL',{ $script:snaps=@((Snap @{}),(Snap @{login=@(7001,$false);char=@(7002,$false)})) },'RESTART_UNPROVEN_map'))
foreach($c in $nativeFails){ Reset; & $c[1]; Expect-Throw ('NATIVE_'+$c[0]) $runNative $c[2]; if($script:written.ContainsKey($res)){throw ('NATIVE_FAILURE_WROTE_RECEIPT_'+$c[0])} }
Reset; $script:docs[(Join-Path $rt 'state.json')].processes[2].id=9999; $script:snaps=@((Snap $jobOwned)); try{& $runNative}catch{}
if($script:commands.Count -ne 0){throw 'NATIVE_COMMAND_BEFORE_IDENTITY_PROOF'}; $checks++

$dres=Join-Path $life 'attempt-1.dashboard.json'
$runDash={ Invoke-PostRebootDashboard 'C:\fixture-g95' $rt $dres (Join-Path $life 'attempt-1-dashboard') 1 }
# The real classifier from the accepted caller-job helper decides NO_JOB / SELF_OWNED_JOB.
$cjTokens=$null;$cjErrors=$null
$cj=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '..\dashboard-caller-job.ps1'),[ref]$cjTokens,[ref]$cjErrors)
Invoke-Expression ($cj.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Get-DashboardJobClass'},$true).Extent.Text)
function Proof([string]$class,$job,$memberAfter=$false,[string]$survival='PASS',$memberBefore=$false){ [pscustomobject]@{ownership_state=$class;caller_job_member=$memberAfter;caller_job_member_before=$memberBefore;caller_job_member_after=$memberAfter;caller_end_survival=$survival;node=[pscustomobject]@{pid=2222;started_at='2026-10-02T01:00:00.0000000Z';executable_path='C:\Program Files\nodejs\node.exe';in_any_job=$job};after_activity=[pscustomobject]@{in_any_job=$job}} }
function DashAfter([bool]$job=$false,[int]$id=2222){ $s=Snap $fresh $job $id; $s.services.dashboard.started_at='2026-10-02T01:00:00.0000000Z'; $s }
# Dashboard: identity-bound stop, accepted caller-job start; NO_JOB with exact proof passes.
Reset; $script:proof=Proof 'NO_JOB' $false; $script:snaps=@((Snap $fresh $true),(DashAfter)); & $runDash
if(($script:commands -join ',') -cne 'dashboard-stop:1612,dashboard-start' -or $script:written[$dres].result -cne 'DETACHED'){throw 'DASHBOARD_SEQUENCE'}; $checks++
# Resume with Dashboard already stopped -> start only.
Reset; $script:proof=Proof 'NO_JOB' $false; $script:snaps=@((Snap $fresh $true 0 0),(DashAfter)); & $runDash
if(($script:commands -join ',') -cne 'dashboard-start'){throw 'DASHBOARD_RESUME_SEQUENCE'}; $checks++
# The job bit is not authority: a NO_JOB Dashboard without caller proof is still restarted.
Reset; $script:proof=Proof 'NO_JOB' $false; $script:snaps=@((Snap $fresh $false),(DashAfter)); & $runDash
if(($script:commands -join ',') -cne 'dashboard-stop:1612,dashboard-start' -or $script:written[$dres].result -cne 'DETACHED'){throw 'DASHBOARD_NO_PROOF_NOT_RESTARTED'}; $checks++
# G8L-69: SELF_OWNED_JOB with exact caller exclusion and survival passes; the new node is kept.
Reset; $script:proof=Proof 'SELF_OWNED_JOB' $true; $script:snaps=@((Snap $fresh $true),(DashAfter $true)); & $runDash
if(($script:commands -join ',') -cne 'dashboard-stop:1612,dashboard-start' -or $script:written[$dres].result -cne 'DETACHED' -or
  $script:written[$dres].proof.ownership_state -cne 'SELF_OWNED_JOB'){throw 'DASHBOARD_SELF_OWNED_REJECTED'}; $checks++
$dashFails=@(
  @('CALLER_JOB_MEMBER',{ $script:proof=Proof 'CALLER_JOB_MEMBER' $true $true; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_OWNERSHIP_UNPROVEN'),
  @('MEMBER_BEFORE',{ $script:proof=Proof 'SELF_OWNED_JOB' $true $false 'PASS' $true; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_OWNERSHIP_UNPROVEN'),
  @('UNKNOWN',{ $script:proof=Proof 'UNKNOWN' $null; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_OWNERSHIP_UNPROVEN'),
  @('SELF_OWNED_BUT_NO_JOB',{ $script:proof=Proof 'SELF_OWNED_JOB' $false; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_OWNERSHIP_UNPROVEN'),
  @('NO_JOB_BUT_IN_JOB',{ $script:proof=Proof 'NO_JOB' $true; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_OWNERSHIP_UNPROVEN'),
  @('SURVIVAL_NOT_PROVEN',{ $script:proof=Proof 'SELF_OWNED_JOB' $true $false 'FAIL'; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_OWNERSHIP_UNPROVEN'),
  @('AFTER_JOB_BIT_CHANGED',{ $script:proof=Proof 'NO_JOB' $false; $script:snaps=@((Snap $fresh $true),(DashAfter $true)) },'DASHBOARD_START_UNPROVEN'),
  @('NATIVE_STILL_JOB',{ $script:snaps=@((Snap $jobOwned $true)) },'DASHBOARD_DEPENDENCY_CHANGED'),
  @('NATIVE_DOWN',{ $script:snaps=@((Snap @{} $true)) },'DASHBOARD_DEPENDENCY_CHANGED'),
  @('STATE_PID_CHANGED',{ $script:docs[(Join-Path $rt 'dashboard\state.json')].pid=3333; $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_STATE_CHANGED'),
  @('PORT_STILL_OWNED',{ $script:port8788=@([pscustomobject]@{OwningProcess=1612}); $script:snaps=@((Snap $fresh $true)) },'DASHBOARD_PORT_OCCUPIED'),
  @('DUPLICATE',{ $script:snaps=@((Snap $fresh $true 1612 2)) },'DASHBOARD_DEPENDENCY_CHANGED'),
  @('AFTER_MISMATCH',{ $script:proof=Proof 'NO_JOB' $false; $script:snaps=@((Snap $fresh $true),(DashAfter $false 4444)) },'DASHBOARD_START_UNPROVEN'))
foreach($c in $dashFails){ Reset; & $c[1]; Expect-Throw ('DASHBOARD_'+$c[0]) $runDash $c[2]; if($script:written.ContainsKey($dres)){throw ('DASHBOARD_FAILURE_WROTE_RECEIPT_'+$c[0])} }
Reset; $script:proof=Proof 'CALLER_JOB_MEMBER' $true $true; $script:snaps=@((Snap $fresh $true)); try{& $runDash}catch{}
if(($script:commands -join ',') -cne 'dashboard-stop:1612,dashboard-start,dashboard-stop:2222'){throw 'DASHBOARD_UNPROVEN_NODE_NOT_REMOVED'}; $checks++

# The Dashboard-owned state file is read with the BOM-tolerant reader; governance JSON stays strict.
$dashFn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-PostRebootDashboard'},$true).Extent.Text
if(-not $dashFn.Contains('Read-LaunchEvidence (Join-Path $RuntimeRoot ''dashboard\state.json'')') -or $dashFn.Contains('Read-GovernanceJson')){throw 'DASHBOARD_STATE_READER_CHANGED'}; $checks++
# Real bytes: Production dashboard-service.ps1 (Windows PowerShell 5.1 Set-Content -Encoding utf8) writes a UTF-8 BOM.
$bomFile=Join-Path ([IO.Path]::GetTempPath()) ('krm-dashboard-state-bom-'+[guid]::NewGuid().ToString('N')+'.json')
# Real file checks use the real cmdlet, not the in-memory stand-in.
Remove-Item Function:\Test-Path
try{
  [IO.File]::WriteAllBytes($bomFile,[byte[]](@(0xEF,0xBB,0xBF)+[Text.Encoding]::UTF8.GetBytes('{"pid":1612}')))
  $jbTokens=$null;$jbErrors=$null
  $jb=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '..\job-breakaway-launch.ps1'),[ref]$jbTokens,[ref]$jbErrors)
  $realReader=$jb.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Read-LaunchEvidence'},$true)
  Invoke-Expression $realReader.Extent.Text
  if([int](Read-LaunchEvidence $bomFile).pid -ne 1612){throw 'DASHBOARD_STATE_BOM_UNREADABLE'}; $checks++
  . (Join-Path $PSScriptRoot '..\governance-json.ps1')
  $strict=$false;try{ $null=Read-GovernanceJson $bomFile }catch{ if($_.Exception.Message -match 'BOM_FORBIDDEN'){$strict=$true}else{throw} }
  if(-not $strict){throw 'GOVERNANCE_BOM_ACCEPTED'}; $checks++
} finally { [IO.File]::Delete($bomFile) }
Write-Output ('LIFECYCLE_REBOOT_COMMAND_FIXTURE_PASS checks={0}' -f $checks)
