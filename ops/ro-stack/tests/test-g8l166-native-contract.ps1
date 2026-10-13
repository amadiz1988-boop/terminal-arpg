param([string]$AdapterFile=(Join-Path $PSScriptRoot '../native-runtime-adapter.ps1'))
$ErrorActionPreference='Stop'
$fixtureRoot=Join-Path ([IO.Path]::GetTempPath()) ('g8l166-native-'+[Guid]::NewGuid().ToString('N'))
$runtime=Join-Path $fixtureRoot '.local/ro-stack'; $native=Join-Path $runtime 'rathena'
$ProductionRoot=$fixtureRoot; $launcher=Join-Path $fixtureRoot 'ro-stack.ps1'
$checks=0; $gateCalls=0; $script:job=$false; $script:noBoot=$false
function Check($ok,[string]$name){if(-not $ok){throw ('FAIL:'+ $name)}; $script:checks++}
function Reject([scriptblock]$exercise,[string]$code){
  try {& $exercise} catch {Check ($_.Exception.Message -match $code) $code; return}; throw ('NOT_REJECTED:'+ $code)
}
function Read-GovernanceJson($p){Get-Content -LiteralPath $p -Raw -Encoding utf8 | ConvertFrom-Json}
function Write-Fixture($p,$value){
  $null=New-Item -ItemType Directory -Force -Path ([IO.Path]::GetDirectoryName($p))
  [IO.File]::WriteAllText($p,($value|ConvertTo-Json -Depth 12),[Text.UTF8Encoding]::new($false))
}
try {
  $tokens=$null;$errors=$null
  $ast=[System.Management.Automation.Language.Parser]::ParseFile([IO.Path]::GetFullPath($AdapterFile),[ref]$tokens,[ref]$errors)
  Check ($errors.Count -eq 0) 'adapter parses'
  # Only function ASTs execute. Production root checks and all lifecycle code stay unevaluated.
  foreach($name in @('Get-Snapshot','Assert-NativeLeaseOwned','Invoke-KrmNativeGate')){
    $fn=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst]},$false)|Where-Object Name -eq $name
    Check (@($fn).Count -eq 1) ('function '+$name)
    . ([scriptblock]::Create($fn.Extent.Text))
  }
  $ports=@(@('login',6901),@('char',6122),@('map',5122),@('dashboard',8788),@('database',3307))
  $script:instances=@();$script:listeners=@();$i=2000
  foreach($spec in $ports){
    $i++;$name=$spec[0];$exe=if($name -in @('login','char','map')){Join-Path $native ($name+'-server.exe')}else{Join-Path $fixtureRoot ($name+'.exe')}
    $script:instances+= [pscustomobject]@{Name=$(if($name -eq 'dashboard'){'node.exe'}elseif($name -eq 'database'){'mariadbd.exe'}else{$name+'-server.exe'});ProcessId=$i;ExecutablePath=$exe;CreationDate=[datetime]'2026-10-12T12:00:00Z';CommandLine=$(if($name -eq 'dashboard'){'node dashboard.mjs'}else{'service'})}
    $script:listeners+= [pscustomobject]@{LocalPort=$spec[1];OwningProcess=$i}
  }
  function Get-CimInstance($ClassName){
    switch($ClassName){
      'Win32_Process' {return $script:instances}
      'Win32_OperatingSystem' {if($script:noBoot){throw 'NO_BOOT'}; return [pscustomobject]@{LastBootUpTime=[datetime]'2026-10-12T00:00:00Z'}}
      'Win32_ComputerSystemProduct' {return [pscustomobject]@{UUID='fixture-host'}}
      default {throw 'UNEXPECTED_CIM'}
    }
  }
  function Get-NetTCPConnection {return $script:listeners}
  function Test-ProcessInAnyJob {if($null -eq $script:job){throw 'UNKNOWN_JOB'};return $script:job}
  function Get-LaunchProcessIdentity($id){
    $p=$script:instances|Where-Object ProcessId -eq $id
    return @{pid=$id;executable_path=$p.ExecutablePath;started_at=$p.CreationDate.ToUniversalTime().ToString('o');in_any_job=$false;executable_sha256=('1'*64)}
  }
  $snap=Get-Snapshot
  Check ($snap.pass -eq $true) 'legal snapshot'
  foreach($name in @('login','char','map','dashboard','database')){Check ($snap.counts[$name] -eq 1) ('count '+$name)}
  foreach($name in @('login','char','map')){
    Check ($snap.processes[$name].in_any_job -eq $false) ('job '+$name)
    Check (@($snap.native_port_owners[$name]).Count -eq 1 -and $snap.native_port_owners[$name][0] -eq $snap.pids[$name]) ('port '+$name)
  }
  Check ($snap.host_boot.host_id -eq 'fixture-host' -and $snap.host_boot.boot_utc) 'host boot'
  Check ($snap.services.dashboard.pid -eq 2004 -and $snap.services.database.pid -eq 2005) 'service identity'
  Check ($snap.launcher_pids.Count -eq 0 -and $snap.lifecycle_lock_present -eq $false) 'idle lifecycle'
  $script:job=$true; Check ((Get-Snapshot).processes.map.in_any_job -eq $true) 'job preserved'
  $script:job=$null; Check ($null -eq (Get-Snapshot).processes.map.in_any_job) 'unknown job retained';$script:job=$false
  $script:noBoot=$true;Check ($null -eq (Get-Snapshot).host_boot) 'unknown boot retained';$script:noBoot=$false
  $script:listeners[2].OwningProcess=9000;Check ((Get-Snapshot).pass -eq $false) 'wrong port rejected';$script:listeners[2].OwningProcess=2003
  $script:instances+= $script:instances[2];Check ((Get-Snapshot).pass -eq $false) 'duplicate native rejected';$script:instances=$script:instances[0..4]
  $script:instances+= [pscustomobject]@{Name='powershell.exe';ProcessId=9001;CommandLine='ro-stack.ps1 -Action restart'}
  Check ((Get-Snapshot).launcher_pids[0] -eq 9001) 'launcher exposed';$script:instances=$script:instances[0..4]
  $lock=Join-Path $runtime 'lifecycle.lock';Write-Fixture $lock @{}
  Check ((Get-Snapshot).lifecycle_lock_present -eq $true) 'lock exposed';Remove-Item -LiteralPath $lock
  $script:instances+= [pscustomobject]@{Name='openkore.exe';ProcessId=9002;CommandLine='openkore'}
  Check ((Get-Snapshot).pass -eq $false) 'OpenKore rejected';$script:instances=$script:instances[0..4]
  $lease=@{promotion_mode='CI824_KRM_GOVERNED_SUCCESSOR_V1';transaction_id='PC10_G8L162_HP60_NATIVE_FORWARD_20261012';owner_task_id='HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1';lease_id='90a7785d-c967-40e0-963e-249b3ec2a6b9';status='ACTIVE';fencing_generation=41}
  $leaseFile=Join-Path $runtime 'production-deployment-lease/lease.json'; Write-Fixture $leaseFile $lease
  # The subprocess transport is tested separately below. This mock tests the actual lease function routing.
  $realGate=${function:Invoke-KrmNativeGate}
  function Invoke-KrmNativeGate($lease,$Owner,$LeaseId,$Action){$script:gateCalls++;return @{eligible=$true}}
  $Action='start';Assert-NativeLeaseOwned $runtime $lease.owner_task_id $lease.lease_id
  Check ($gateCalls -eq 1 -and $script:krmGovernedSuccessor -eq $true) 'owned successor uses KRM gate and owns its start proof'
  foreach($case in @(@('owner_task_id','other'),@('lease_id','other'),@('status','RELEASED'),@('transaction_id','../escape'))){
    $copy=$lease.Clone();$copy[$case[0]]=$case[1];Write-Fixture $leaseFile $copy
    Reject {Assert-NativeLeaseOwned $runtime $lease.owner_task_id $lease.lease_id} 'KRM_NATIVE_LEASE_NOT_OWNED'
  }
  Write-Fixture $leaseFile $lease;$Action='retire-known-buggy-map'
  Reject {Assert-NativeLeaseOwned $runtime $lease.owner_task_id $lease.lease_id} 'KRM_NATIVE_LEASE_NOT_OWNED'
  $Action='start';function Invoke-KrmNativeGate {return @{eligible=$false}}
  Reject {Assert-NativeLeaseOwned $runtime $lease.owner_task_id $lease.lease_id} 'KRM_NATIVE_GATE_INELIGIBLE'
  function Invoke-KrmNativeGate {throw 'KRM_NATIVE_GATE_FAILED'}
  Reject {Assert-NativeLeaseOwned $runtime $lease.owner_task_id $lease.lease_id} 'KRM_NATIVE_GATE_FAILED'
  # Actual subprocess/UTF-8/JSON result handling against an isolated transport double.
  # An AST-created scriptblock has no file-backed PSScriptRoot. Bind only that path to the fixture.
  Set-Item Function:Invoke-KrmNativeGate ([scriptblock]::Create($realGate.ToString().Replace('$PSScriptRoot',("'"+$fixtureRoot.Replace("'","''")+"'"))))
  $stub=Join-Path $fixtureRoot 'krm-release-executor.mjs'
  [IO.File]::WriteAllText($stub,'console.log(JSON.stringify({eligible:true}))',[Text.UTF8Encoding]::new($false))
  Check ((Invoke-KrmNativeGate $lease $lease.owner_task_id $lease.lease_id 'start').eligible -eq $true) 'gate transport success'
  [IO.File]::WriteAllText($stub,'console.log("invalid json")',[Text.UTF8Encoding]::new($false))
  Reject {Invoke-KrmNativeGate $lease $lease.owner_task_id $lease.lease_id 'start'} 'KRM_NATIVE_GATE_INVALID'
  [IO.File]::WriteAllText($stub,'process.exit(1)',[Text.UTF8Encoding]::new($false))
  Reject {Invoke-KrmNativeGate $lease $lease.owner_task_id $lease.lease_id 'start'} 'KRM_NATIVE_GATE_FAILED'
  Write-Output ('G8L166_NATIVE_CONTRACT_PASS checks='+$checks)
} finally {
  $resolved=[IO.Path]::GetFullPath($fixtureRoot)
  if(-not $resolved.StartsWith([IO.Path]::GetFullPath([IO.Path]::GetTempPath()),[StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($resolved) -notmatch '^g8l166-native-[a-f0-9]{32}$'){throw 'FIXTURE_CLEANUP_SCOPE'}
  if(Test-Path -LiteralPath $resolved){Remove-Item -LiteralPath $resolved -Recurse -Force}
}
