[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 restart-map human actions (design 3.2 last row, 3.9, 4.2-4.5; T32, T35 6, T36). Function level: identity, task and
# process queries are fixture stubs; nothing touches the host, DB, scheduler, ProgramData or rathena.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
function Expect-Code([string]$Code,[scriptblock]$Check){
  try{& $Check|Out-Null}catch{Require ($_.Exception.Message.StartsWith($Code)) ('wrong code: '+$_.Exception.Message+' (wanted '+$Code+')');return}
  throw ('missing error: '+$Code)
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
try{
  . (Join-Path $LibraryRoot 'restart-map.lib.ps1')
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  . (Join-Path $LibraryRoot 'restart-map-itemdb.lib.ps1')
  . (Join-Path $LibraryRoot 'restart-map-admin.lib.ps1')
  $script:identities=@{};$script:defaultIdentity=$null;$script:launcherArgs=$null;$script:fakeMap=$null;$script:markerCalls=@()
  # The marker action compares -ProductionRoot with the production anchor; tests name their fixture root as that anchor when they want the real flow.
  $script:anchorRoot=$null;$script:realAnchors=${function:Get-SlotAnchors}
  function Get-SlotAnchors {$x=& $script:realAnchors;if($script:anchorRoot){$x.ProductionRoot=$script:anchorRoot};return $x}
  function Resolve-MapSlotIdentity {param([string]$RathenaRoot)
    $k=([IO.Path]::GetFullPath($RathenaRoot)).TrimEnd('\').ToUpperInvariant()
    if($script:identities.ContainsKey($k)){return $script:identities[$k]}
    return $script:defaultIdentity}
  function Get-ScheduledTask {param($TaskName,$ErrorAction)
    return [pscustomobject]@{State='Ready';Principal=@{UserId='Administrator';LogonType='S4U'};Settings=@{MultipleInstances='IgnoreNew';RestartCount=3;RestartInterval='PT1M'}
      Triggers=@([pscustomobject]@{CimClass=[pscustomobject]@{CimClassName='MSFT_TaskBootTrigger'}});Actions=@(@{Execute='powershell.exe';Arguments=$script:launcherArgs})}}
  function Get-CimInstance {param($ClassName,$Filter)
    if($ClassName -ne 'Win32_Process'){throw 'UNEXPECTED_CIM_CLASS'}
    if($Filter -like "Name=*" -and $script:fakeMap){return $script:fakeMap}
    return $null}
  function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
  function New-Env {
    param([switch]$Registered,[switch]$NoPolicy,[string]$Contract='V3',[string]$Marker='OK',[string]$Reason='PRODUCTION')
    $root=New-GuardFixtureRoot;$roots.Add($root)
    $runtime=Join-Path $root '.local\ro-stack';$rathena=Join-Path $runtime 'rathena'
    Write-GuardFixtureRathena $rathena
    [IO.Directory]::CreateDirectory((Join-Path $runtime 'logs'))|Out-Null
    $policy=Get-GuardFixturePolicy
    if(-not $NoPolicy){Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $policy}
    $launcher=Join-Path $root 'ops\ro-stack\map-launcher.ps1'
    Put $launcher ("# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_$Contract`n")
    $script:launcherArgs='-NoProfile -File "'+$launcher+'"'
    $id=New-GuardFixtureIdentity -Marker $Marker -Reason $Reason
    $script:defaultIdentity=$id;$script:identities=@{};$script:fakeMap=$null
    $e=[pscustomobject]@{root=$root;runtime=$runtime;rathena=$rathena;policy=$policy;exe=(Join-Path $rathena 'map-server.exe');launcher=$launcher}
    if($Registered){Write-GuardFixtureRegistration -Runtime $runtime -RathenaRoot $rathena -Policy $policy -ExePath $e.exe -WithSnapshot|Out-Null}
    return $e
  }
  function Act($e,[string]$Action,[hashtable]$More=@{}){
    $a=@{Reason='fixture reason';ApprovedBy='fixture'}+$More
    return Invoke-RestartMapAdminAction -Action $Action -ProductionRoot $e.root -Arguments $a
  }
  function Listing($e){return (@([IO.Directory]::GetFiles($e.runtime,'*','AllDirectories')|Sort-Object|ForEach-Object {$_.Substring($e.runtime.Length)+'|'+([IO.FileInfo]$_).Length+'|'+([IO.FileInfo]$_).LastWriteTimeUtc.Ticks}) -join "`n")}
  function Audit-Actions($e){return @(@((Read-MapItemDbAuditChain -Runtime $e.runtime).records)|ForEach-Object {$_.value.action})}
  function Add-Items($e,[int]$Count){
    $body="Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 502`n    AegisName: Item_502`n    Name: Item 502`n"
    for($i=0;$i -lt $Count;$i++){$id=700+$i;$body+="  - Id: $id`n    AegisName: New_$id`n    Name: New $id`n"}
    Put (Join-Path $e.rathena 'db/re/item_db_etc.yml') $body
  }

  # ---- T36 itemdb-status
  Case 'T36-1 status with three production identities on one root: not diverged, exit 0, nothing written, no lock created' {
    $e=New-Env -Registered;$before=Listing $e
    $s=Act $e 'itemdb-status'
    Require (-not $s.diverged -and $s.exit_code -eq 0 -and $s.identity.restart_map.mode -ceq 'STRICT' -and $s.identity.restart_map.reason -ceq 'PRODUCTION' -and $s.baseline_writes -ceq 'ALLOWED' -and $s.marker_state -ceq 'OK') ('status: '+($s|ConvertTo-Json -Depth 3 -Compress))
    Require ($s.chain -ceq 'REGISTERED' -and $s.protected -eq $true -and $s.audit_head_sha256 -ceq ('0'*64)) ('chain/protected/audit: '+$s.chain+' '+$s.audit_head_sha256)
    Require ((Listing $e) -ceq $before -and -not [IO.File]::Exists((Join-Path $e.runtime 'lifecycle.lock')) -and -not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-guard.lock'))) 'status changed state or created a lock'
  }
  Case 'T36-2 status: launcher task pointing at another checkout is IDENTITY_DIVERGED with exit code 2' {
    $e=New-Env -Registered
    $other=New-GuardFixtureRoot;$roots.Add($other)
    $script:launcherArgs='-NoProfile -File "'+(Join-Path $other 'ops\ro-stack\map-launcher.ps1')+'"'
    $s=Act $e 'itemdb-status'
    Require ($s.diverged -and $s.code -ceq 'IDENTITY_DIVERGED' -and $s.exit_code -eq 2) 'divergence not reported'
  }
  Case 'T36-3 status: production identity with an unreadable marker still exits 0 and shows the frozen baseline' {
    $e=New-Env -Registered -Marker UNREADABLE
    $s=Act $e 'itemdb-status'
    Require (-not $s.diverged -and $s.exit_code -eq 0 -and $s.marker_state -ceq 'UNREADABLE' -and $s.baseline_writes -ceq 'FROZEN:marker_unreadable') ('status: '+($s|ConvertTo-Json -Depth 3 -Compress))
  }
  Case 'T36-4 status: IDENTITY_ERROR or a non-production identity counts as diverged' {
    $e=New-Env -Registered -Reason IDENTITY_ERROR
    Require ((Act $e 'itemdb-status').exit_code -eq 2) 'identity error not diverged'
    $f=New-Env -Registered -Reason UNCLASSIFIED
    Require ((Act $f 'itemdb-status').exit_code -eq 2) 'unclassified not diverged'
  }

  # ---- actions
  Case 'override action: creates the override, returns id and audit head, writes a receipt, releases both locks' {
    $e=New-Env -Registered
    $r=Act $e 'itemdb-override' @{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=20}
    Require ($r.code -ceq 'OVERRIDE_CREATED' -and $r.id -match '^[a-f0-9]{32}$' -and $r.audit_head_sha256 -match '^[A-F0-9]{64}$' -and $r.exit_code -eq 0) 'result fields'
    Require ([IO.File]::Exists($r.receipt_path) -and [IO.File]::Exists((Join-Path $e.runtime 'itemdb-override.json'))) 'receipt/override missing'
    $l=Enter-MapLifecycleLock -Runtime $e.runtime;$g=Enter-ItemDbGuardExclusive -Runtime $e.runtime;Exit-ItemDbGuard -Handle $g;Exit-MapLifecycleLock -Handle $l
    Expect-Code 'OVERRIDE_ALREADY_ACTIVE' {Act $e 'itemdb-override' @{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=20}}
  }
  Case 'n1-suspend and clear-refusal actions' {
    $e=New-Env -Registered
    $r=Act $e 'itemdb-n1-suspend' @{Hours=2};Require ($r.code -ceq 'N1_SUSPEND_CREATED' -and $r.id) 'suspend not created'
    Write-MapItemDbRefusal -Runtime $e.runtime -Key ('1'*64) -Code 'MAP_ITEMDB_CLEAR_SEEN:1'
    $c=Act $e 'itemdb-clear-refusal' @{Key=('1'*64)};Require ($c.code -ceq 'REFUSAL_CLEARED') 'refusal not cleared'
    Expect-Code 'REFUSAL_NOT_FOUND' {Act $e 'itemdb-clear-refusal' @{Key=('1'*64)}}
  }
  Case 'register FromCurrentFiles action creates a REGISTER pending that S7 accepts; both sources at once or none is refused' {
    $e=New-Env -Registered;Add-Items $e 3
    $r=Act $e 'itemdb-register' @{FromCurrentFiles=$true;ApprovalRef='CONTROL_LOG#7'}
    Require ($r.code -ceq 'PENDING_CREATED' -and $r.id) 'pending not created'
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $script:defaultIdentity
    Require ((Test-MapItemDbFiles -RathenaRoot $e.rathena -Slot $slot -ExePath $e.exe).s7_basis -ceq 'PENDING') 'S7 does not take the pending'
    Expect-Code 'REGISTER_INVALID:choose_one_source' {Act $e 'itemdb-register' @{FromCurrentFiles=$true;FromRunningMap=$true}}
    Expect-Code 'REGISTER_INVALID:source_required' {Act $e 'itemdb-register' @{}}
  }
  Case 'restore action reports map_running from the process table and never asks for a restart' {
    $e=New-Env -Registered;Add-Items $e 2
    $r=Act $e 'itemdb-restore-registered'
    Require ($r.code -ceq 'RESTORE_OK' -and -not $r.map_running -and -not $r.restart_needed) 'stopped-map restore wrong'
    Add-Items $e 2
    Put (Join-Path $e.runtime 'state.json') (@{processes=@(@{name='map';id=777;path=$e.exe;stdout=(Join-Path $e.runtime 'logs\o.log');stderr=(Join-Path $e.runtime 'logs\e.log')})}|ConvertTo-Json -Depth 4)
    $script:fakeMap=[pscustomobject]@{ProcessId=777;Name='map-server.exe';ExecutablePath=$e.exe;CreationDate=[datetime]::UtcNow.AddMinutes(-5)}
    $r2=Act $e 'itemdb-restore-registered'
    Require ($r2.map_running -and -not $r2.restart_needed) 'running-map restore must not need a restart'
  }
  Case 'register FromRunningMap action: first install from the running map log (BOOTSTRAP) and refuses when no map runs' {
    $e=New-Env;$script:fakeMap=$null
    Expect-Code 'REGISTER_SOURCE_UNVERIFIED:map_not_running' {Act $e 'itemdb-register' @{FromRunningMap=$true}}
    $chain=Get-MapItemDbChain -RathenaRoot $e.rathena
    foreach($f in $chain.files){[IO.File]::SetLastWriteTimeUtc((Join-Path $e.rathena ($f.rel.Replace('/','\'))),[datetime]::UtcNow.AddMinutes(-30))}
    $out=Join-Path $e.runtime 'logs\o.log';$err=Join-Path $e.runtime 'logs\e.log'
    Put $out (((@($chain.files|Where-Object has_body|ForEach-Object {"[Status]: Done reading '"+$_.static+"' entries in '"+$_.rel+"'"})+"[Status]: Loading '1' entries in 'db/re/item_noequip.txt'") -join "`n")+"`n")
    Put $err ''
    Put (Join-Path $e.runtime 'state.json') (@{processes=@(@{name='map';id=777;path=$e.exe;stdout=$out;stderr=$err})}|ConvertTo-Json -Depth 4)
    $script:fakeMap=[pscustomobject]@{ProcessId=777;Name='map-server.exe';ExecutablePath=$e.exe;CreationDate=[datetime]::UtcNow.AddMinutes(-10)}
    $manifest=Join-Path $e.root 'expected.json'
    Write-ItemDbJson $manifest ([pscustomobject]@{commit='0123456789abcdef0123456789abcdef01234567';files=@($chain.files|ForEach-Object {[pscustomobject]@{rel=$_.rel;sha256=$_.sha256}})})
    $r=Act $e 'itemdb-register' @{FromRunningMap=$true;ExpectedChainManifest=$manifest}
    Require ($r.code -ceq 'REGISTRATION_BOOTSTRAP' -and $r.origin -ceq 'BOOTSTRAP') ('bootstrap result: '+($r|ConvertTo-Json -Compress))
  }
  Case 'T35-6 policy-install accepts a V2 or V3 launcher, builds the initial policy, and refuses a launcher the task does not run' {
    foreach($contract in @('V2','V3')){
      $e=New-Env -NoPolicy -Contract $contract
      $r=Act $e 'itemdb-policy-install'
      Require ($r.code -ceq 'POLICY_INSTALLED') ($contract+' launcher refused')
      $p=Read-ItemDbJson (Join-Path $e.runtime 'itemdb-guard-policy.json')
      Require ((Test-ItemDbStatePolicy $p) -and $p.approved_baseline.size -eq 29358 -and $p.native_mode_required -eq 0) 'initial policy wrong'
    }
    $e=New-Env -NoPolicy;$script:launcherArgs='-NoProfile -File "C:\somewhere\else\map-launcher.ps1"'
    Expect-Code 'MAP_TASK_ACTION_MISMATCH' {Act $e 'itemdb-policy-install'}
    Require (-not [IO.File]::Exists((Join-Path $e.runtime 'itemdb-guard-policy.json'))) 'refused install wrote a policy'
    $g2=New-Env -NoPolicy -Contract 'V1'
    Expect-Code 'MAP_LAUNCHER_VERSION_MISMATCH' {Act $g2 'itemdb-policy-install'}
  }
  Case 'policy-install -PolicyFile accepts a file written by Windows PowerShell 5.1 (UTF-8 with BOM)' {
    $src=New-Env -NoPolicy
    $r0=Act $src 'itemdb-policy-install'
    $e=New-Env -NoPolicy
    $policyText=[IO.File]::ReadAllText((Join-Path $src.runtime 'itemdb-guard-policy.json'))
    $file=Join-Path $e.root 'policy-with-bom.json'
    [IO.File]::WriteAllText($file,$policyText,[Text.UTF8Encoding]::new($true))
    Require ([IO.File]::ReadAllBytes($file)[0] -eq 0xEF) 'fixture should start with a BOM'
    $r=Act $e 'itemdb-policy-install' @{PolicyFile=$file}
    Require ($r.code -ceq 'POLICY_INSTALLED') 'a BOM-prefixed policy file was rejected'
  }
  Case 'marker-install action is wired to Install-ProductionMarker for production identities only, without test-only parameters' {
    $e=New-Env -NoPolicy
    $script:markerCalls=@()
    function Install-ProductionMarker {param($Runtime,$Identity,$Reason,$ApprovedBy,$Receipt,[switch]$Repair,$TaskCheck,$MarkerPath,$Anchors)
      $script:markerCalls+=,[pscustomobject]@{runtime=$Runtime;repair=[bool]$Repair;marker_path=$MarkerPath;anchors=$Anchors;task_ok=[bool](& $TaskCheck);receipt=$Receipt}
      return [pscustomobject]@{code='PRODUCTION_MARKER_CREATED';path='stub';broken=$null;audit_head_sha256=('A'*64);seq=1}}
    try{
      $script:anchorRoot=$e.root
      $r=Act $e 'production-marker-install' @{Repair=$true}
      Require ($r.code -ceq 'PRODUCTION_MARKER_CREATED' -and $script:markerCalls.Count -eq 1) 'install not invoked once'
      $c=$script:markerCalls[0]
      Require ($c.repair -and $null -eq $c.marker_path -and $null -eq $c.anchors -and $c.task_ok -and $c.receipt -like 'admin-production-marker-install-*') 'call shape wrong'
      $script:defaultIdentity=New-GuardFixtureIdentity -Reason UNCLASSIFIED
      Expect-Code 'PRODUCTION_MARKER_PRECONDITION:identity' {Act $e 'production-marker-install'}
      $script:defaultIdentity=New-GuardFixtureIdentity -Reason IDENTITY_ERROR
      Expect-Code 'MAP_SLOT_IDENTITY_ERROR' {Act $e 'production-marker-install'}
      Require ($script:markerCalls.Count -eq 1) 'refused identity still called the installer'
    }finally{Remove-Item Function:\Install-ProductionMarker;$script:anchorRoot=$null}
  }
  Case 'marker-install refuses a -ProductionRoot that is not the production root, before touching anything' {
    $e=New-Env -NoPolicy
    $script:markerCalls=@()
    function Install-ProductionMarker {param($Runtime,$Identity,$Reason,$ApprovedBy,$Receipt,[switch]$Repair,$TaskCheck,$MarkerPath,$Anchors)
      $script:markerCalls+=,[pscustomobject]@{runtime=$Runtime};return [pscustomobject]@{code='PRODUCTION_MARKER_CREATED'}}
    try{
      $script:anchorRoot=$null
      Expect-Code 'PRODUCTION_MARKER_PRECONDITION:production_root' {Act $e 'production-marker-install'}
      $script:anchorRoot=Join-Path $e.root 'elsewhere'
      Expect-Code 'PRODUCTION_MARKER_PRECONDITION:production_root' {Act $e 'production-marker-install'}
      Require ($script:markerCalls.Count -eq 0 -and -not [IO.File]::Exists((Join-Path $e.runtime 'lifecycle.lock'))) 'a wrong root reached the installer or took a lock'
    }finally{Remove-Item Function:\Install-ProductionMarker;$script:anchorRoot=$null}
  }
  Case '2.0.8 matrix at action level: frozen baseline allows recovery actions only; impersonation and unprotected refuse everything' {
    $e=New-Env -Registered -Marker ABSENT
    Expect-Code 'ITEMDB_BASELINE_FROZEN:marker_absent' {Act $e 'itemdb-register' @{FromCurrentFiles=$true;ApprovalRef='r'}}
    Expect-Code 'ITEMDB_BASELINE_FROZEN:marker_absent' {Act $e 'itemdb-policy-install'}
    Require ((Act $e 'itemdb-n1-suspend' @{Hours=1}).code -ceq 'N1_SUSPEND_CREATED') 'waiver actions must work while the baseline is frozen'
    Write-MapItemDbRefusal -Runtime $e.runtime -Key ('2'*64) -Code 'MAP_ITEMDB_CLEAR_SEEN:1'
    Require ((Act $e 'itemdb-clear-refusal' @{Key=('2'*64)}).code -ceq 'REFUSAL_CLEARED') 'recovery actions must work while the baseline is frozen'
    $script:defaultIdentity=New-GuardFixtureIdentity -Reason IMPERSONATION
    foreach($a in @('itemdb-override','itemdb-n1-suspend','itemdb-register','itemdb-restore-registered','itemdb-clear-refusal','itemdb-policy-install')){
      Expect-Code 'MAP_SLOT_IMPERSONATES_PRODUCTION' {Act $e $a @{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=5;Hours=1;Key=('3'*64);FromCurrentFiles=$true;ApprovalRef='r'}}
    }
    $iso=New-GuardFixtureIdentity -Mode ISOLATED;$iso.protected=$false;$script:defaultIdentity=$iso
    Expect-Code 'ITEMDB_SLOT_UNPROTECTED' {Act $e 'itemdb-restore-registered'}
  }
  Case '2.0.8 matrix: identity error refuses waiver actions but still allows recovery; a frozen baseline refuses neither restore nor clear-refusal' {
    $e=New-Env -Registered
    $script:defaultIdentity=New-GuardFixtureIdentity -Reason IDENTITY_ERROR
    foreach($a in @('itemdb-override','itemdb-n1-suspend')){Expect-Code 'MAP_SLOT_IDENTITY_ERROR' {Act $e $a @{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=5;Hours=1}}}
    Require ((Act $e 'itemdb-restore-registered').code -ceq 'RESTORE_OK') 'restore must stay available while the identity is undetermined'
    Write-MapItemDbRefusal -Runtime $e.runtime -Key ('5'*64) -Code 'MAP_ITEMDB_CLEAR_SEEN:1'
    Require ((Act $e 'itemdb-clear-refusal' @{Key=('5'*64)}).code -ceq 'REFUSAL_CLEARED') 'clear-refusal must stay available while the identity is undetermined'
    Expect-Code 'ITEMDB_BASELINE_FROZEN:identity_error' {Act $e 'itemdb-register' @{FromCurrentFiles=$true;ApprovalRef='r'}}
    $f=New-Env -Registered -Marker ABSENT
    Require ((Act $f 'itemdb-restore-registered').code -ceq 'RESTORE_OK') 'restore is a recovery action and must work with a frozen baseline'
  }
  Case 'override action passes the requested TTL through and the policy maximum still applies' {
    $e=New-Env -Registered
    $r=Act $e 'itemdb-override' @{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=5}
    $doc=Get-Content -LiteralPath (Join-Path $e.runtime 'itemdb-override.json') -Raw|ConvertFrom-Json
    $span=([datetimeoffset]$doc.expires_utc-[datetimeoffset]$doc.created_utc).TotalMinutes
    Require ($span -ge 4.9 -and $span -le 5.1) ('override lifetime was '+$span+' minutes, wanted 5')
    $f=New-Env -Registered
    Expect-Code 'OVERRIDE_TTL_INVALID' {Act $f 'itemdb-override' @{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=([int]$f.policy.override_ttl_max_min+1)}}
  }
  Case 'a map that does not match state.json (pid, executable path, or start time) is not treated as the running map' {
    $e=New-Env -Registered
    Put (Join-Path $e.runtime 'state.json') (@{processes=@(@{name='map';id=777;path=$e.exe;stdout=(Join-Path $e.runtime 'logs\o.log');stderr=(Join-Path $e.runtime 'logs\e.log')})}|ConvertTo-Json -Depth 4)
    $shapes=@(
      [pscustomobject]@{ProcessId=778;Name='map-server.exe';ExecutablePath=$e.exe;CreationDate=[datetime]::UtcNow.AddMinutes(-5)},
      [pscustomobject]@{ProcessId=777;Name='map-server.exe';ExecutablePath=(Join-Path $e.root 'elsewhere\map-server.exe');CreationDate=[datetime]::UtcNow.AddMinutes(-5)},
      [pscustomobject]@{ProcessId=777;Name='map-server.exe';ExecutablePath=$e.exe;CreationDate=$null})
    foreach($shape in $shapes){
      $script:fakeMap=$shape
      Require ($null -eq (Get-RestartMapRunningMap -Runtime $e.runtime -ExePath $e.exe)) ('accepted a mismatching map: '+($shape|ConvertTo-Json -Compress))
    }
    $script:fakeMap=[pscustomobject]@{ProcessId=777;Name='map-server.exe';ExecutablePath=$e.exe;CreationDate=[datetime]::UtcNow.AddMinutes(-5)}
    Require ((Get-RestartMapRunningMap -Runtime $e.runtime -ExePath $e.exe).ProcessId -eq 777) 'the matching map was not recognised'
  }
  Case 'restart preflight: candidate data needs a writable baseline, a plain restart does not; policy and registration are required first' {
    $e=New-Env -Registered
    $pre={param($id,[switch]$Data)Test-RestartMapItemDbPreflight -Runtime $e.runtime -RathenaRoot $e.rathena -ExePath $e.exe -Identity $id -HasCandidateData:$Data}
    $frozen=New-GuardFixtureIdentity -Marker ABSENT
    Expect-Code 'ITEMDB_BASELINE_FROZEN:marker_absent' {& $pre $frozen -Data}
    Require ((& $pre $frozen).check.codes.Count -eq 0) 'a plain restart must still pass with a frozen baseline'
    Require ((& $pre (New-GuardFixtureIdentity) -Data).check.codes.Count -eq 0) 'candidate data must pass with a writable baseline'
    $imp=New-GuardFixtureIdentity -Reason IMPERSONATION
    Expect-Code 'ITEMDB_BASELINE_FROZEN:impersonation' {& $pre $imp -Data}
    [IO.File]::Delete((Join-Path $e.runtime 'itemdb-registered.json'))
    Expect-Code 'ITEMDB_NOT_REGISTERED' {& $pre (New-GuardFixtureIdentity)}
    $f=New-Env -Registered
    $policy=Get-Content -LiteralPath (Join-Path $f.runtime 'itemdb-guard-policy.json') -Raw|ConvertFrom-Json
    $policy.PSObject.Properties.Remove('approved_baseline')
    Write-ItemDbJson (Join-Path $f.runtime 'itemdb-guard-policy.json') $policy
    Expect-Code 'ITEMDB_POLICY_INCOMPLETE' {Test-RestartMapItemDbPreflight -Runtime $f.runtime -RathenaRoot $f.rathena -ExePath $f.exe -Identity (New-GuardFixtureIdentity)}
  }
  Case 'data deploy recovery: a replace that fails at the second of three files restores the first and leaves the untouched third alone (never deletes it)' {
    $e=New-Env -Registered
    $rels=@('db/re/item_db_usable.yml','db/re/item_db_equip.yml','db/re/item_db_etc.yml')
    $before=@{};foreach($rel in $rels){$before[$rel]=[IO.File]::ReadAllText((Join-Path $e.rathena ($rel.Replace('/','\')))) }
    $src=Join-Path $e.root 'candidate';$files=@()
    foreach($rel in $rels){
      $path=Join-Path $src ($rel.Replace('/','\'));Put $path ("Header:`n  Type: ITEM_DB`n  Version: 3`nBody:`n  - Id: 9"+$rels.IndexOf($rel)+"`n    AegisName: Cand_"+$rels.IndexOf($rel)+"`n    Name: Cand`n")
      $files+=@{rel=$rel;source=$path;sha256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash}
    }
    $manifest=Join-Path $e.root 'manifest.json'
    @{schema='itemdb-candidate-v1';receipt='r';approved_by='a';reason='x';approval_ref='r';files=$files}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $manifest -Encoding UTF8
    $plan=Read-RestartDataManifest -Path $manifest -RathenaRoot $e.rathena
    Initialize-RestartDataStage -Plan $plan
    # The second staged copy is damaged after verification (a disk or scanner problem): the replace loop throws at file 2.
    [IO.File]::WriteAllText($plan.files[1].staged,'damaged after staging')
    $backup=Join-Path $e.root 'backup'
    Expect-Code 'STAGED_DATA_HASH_MISMATCH' {Invoke-RestartDataReplace -Plan $plan -BackupDir $backup}
    Require ([IO.File]::ReadAllText($plan.files[0].target) -match 'Cand_0') 'the first file should have been replaced before the failure'
    Restore-RestartData -Plan $plan -BackupDir $backup
    Remove-RestartDataStage -Plan $plan
    foreach($rel in $rels){
      $target=Join-Path $e.rathena ($rel.Replace('/','\'))
      Require ([IO.File]::Exists($target)) ('recovery deleted a live item_db file: '+$rel)
      Require ([IO.File]::ReadAllText($target) -ceq $before[$rel]) ('recovery left '+$rel+' different from the original')
    }
  }
  Case 'T32 a busy lifecycle or guard lock refuses every writing action immediately and changes nothing' {
    $actions=@(
      @{a='itemdb-override';m=@{Waive=@('ITEMDB_TOTAL_DROP');TtlMinutes=5}},@{a='itemdb-n1-suspend';m=@{Hours=1}},@{a='itemdb-clear-refusal';m=@{Key=('4'*64)}},
      @{a='itemdb-restore-registered';m=@{}},@{a='itemdb-register';m=@{FromCurrentFiles=$true;ApprovalRef='r'}},@{a='itemdb-policy-install';m=@{}})
    foreach($case in $actions){
      $e=New-Env -Registered;Write-MapItemDbRefusal -Runtime $e.runtime -Key ('4'*64) -Code 'MAP_ITEMDB_CLEAR_SEEN:1'
      $before=Listing $e
      $hold=[IO.File]::Open((Join-Path $e.runtime 'lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
      try{Expect-Code 'LIFECYCLE_BUSY:handle' {Act $e $case.a $case.m}}finally{$hold.Dispose()}
      $guard=Enter-ItemDbGuardShared -Runtime $e.runtime
      try{Expect-Code 'LIFECYCLE_BUSY:guard' {Act $e $case.a $case.m}}finally{Exit-ItemDbGuard -Handle $guard}
      $l=Enter-MapLifecycleLock -Runtime $e.runtime;Exit-MapLifecycleLock -Handle $l
      $after=Listing $e
      $stripped={param($t)(($t -split "`n")|Where-Object {$_ -notmatch 'itemdb-guard.lock|lifecycle.lock'}) -join "`n"}
      Require ((& $stripped $after) -ceq (& $stripped $before)) ($case.a+' changed state while a lock was busy')
    }
  }
  Case 'actions need a reason and an approver before any lock is taken' {
    $e=New-Env -Registered
    Expect-Code 'ADMIN_ACTION_NEEDS_REASON_AND_APPROVER' {Invoke-RestartMapAdminAction -Action 'itemdb-n1-suspend' -ProductionRoot $e.root -Arguments @{Hours=1}}
    Require (-not [IO.File]::Exists((Join-Path $e.runtime 'lifecycle.lock'))) 'a lock was created before validation'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-admin';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
