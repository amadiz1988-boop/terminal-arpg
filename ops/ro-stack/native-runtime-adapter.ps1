[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('attach-procdump','snapshot','stop','start','database-bootstrap','recover','retire-known-buggy-map','stop-remaining','post-reboot-native','post-reboot-dashboard')][string]$Action,
  [Parameter(Mandatory=$true)][string]$ProductionRoot,
  [string]$Owner, [string]$LeaseId,
  # retire-known-buggy-map only: exact pinned identity of the hung pre-fix map.
  [int]$TargetPid = 0, [string]$ExpectedSha256, [string]$ExpectedStartUtc,
  # post-reboot-* only: the executor's durable lifecycle attempt number.
  [int]$Attempt = 0,
  [ValidateSet('','Task','Worker')][string]$AttachMode = '', [string]$AttachIntentSha256
)
$ErrorActionPreference = 'Stop'
$expectedRoot = 'C:\Users\Administrator\ghost-island-production\ro-stack'
if ([IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\') -ine $expectedRoot) { throw 'CANONICAL_ROOT_REQUIRED' }
$runtime = Join-Path $ProductionRoot '.local\ro-stack'
$native = Join-Path $runtime 'rathena'
$launcher = Join-Path $ProductionRoot 'ops\ro-stack\ro-stack.ps1'
. (Join-Path $PSScriptRoot 'procdump-process-identity.ps1')
. (Join-Path $PSScriptRoot 'governance-json.ps1')
. (Join-Path $PSScriptRoot 'job-breakaway-launch.ps1')
# Windows PowerShell 5.1 started below pwsh 7 can inherit a PowerShell 7
# PSModulePath and load the wrong Utility module. Callers pass a normalized
# environment; a mismatch fails here instead of silently voiding hash gates.
if (-not (Get-Command Get-FileHash -ErrorAction SilentlyContinue)) { throw 'POWERSHELL_MODULE_PATH_INVALID' }

# The existing launcher starts long-lived services with Start-Process, which
# inherits every inheritable handle of its parent. A captured launcher pipe is
# therefore held open by the services and a synchronous reader never sees EOF.
# The launcher runs with file-backed stdio and the adapter waits only for the
# launcher process itself, bounded by TimeoutSeconds.
function Invoke-BoundedLauncher([string]$Launcher, [string]$LauncherAction, [string]$LogRoot, [int]$TimeoutSeconds = 150, [bool]$MonitorRecovery = $false) {
  New-Item -ItemType Directory -Force -Path $LogRoot | Out-Null
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
  $out = Join-Path $LogRoot ('native-adapter-{0}-{1}.out.log' -f $LauncherAction, $stamp)
  $err = Join-Path $LogRoot ('native-adapter-{0}-{1}.err.log' -f $LauncherAction, $stamp)
  $shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  # Only process ownership changes. The canonical launcher still owns all
  # server arguments/config/environment, startup order, locks and cleanup.
  $independent = $LauncherAction -cin @('start','restart')
  if ($independent) {
    $process = Start-CimDetachedLauncher -FilePath $shell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Launcher,'-Action',$LauncherAction) -WorkingDirectory (Get-Location).Path -StandardOutput $out -StandardError $err
  } else {
  $process = Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $Launcher + '"'),'-Action',$LauncherAction) -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  $null = $process.Handle
  }
  if ($MonitorRecovery) {
    Write-Host ('KRM_RECOVERY_LAUNCH_STDOUT={0}' -f $out)
    Write-Host ('KRM_RECOVERY_LAUNCH_STDERR={0}' -f $err)
  }
  if ($MonitorRecovery) {
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    $seen = @{}
    try {
      while (-not $process.WaitForExit(250)) {
        if ([DateTime]::UtcNow -ge $deadline) { throw 'LAUNCHER_TIMEOUT' }
        # Listener ownership is captured first; a service starting between
        # observations then appears in the later process snapshot.
        $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
          Where-Object LocalPort -in @(6901,6122,5122))
        $running = @(Get-CimInstance Win32_Process | Where-Object Name -in @('login-server.exe','char-server.exe','map-server.exe'))
        $counts = @{}
        foreach ($spec in @(@('login',6901),@('char',6122),@('map',5122))) {
          $name = [string]$spec[0]; $port = [int]$spec[1]
          $match = @($running | Where-Object Name -eq ($name + '-server.exe'))
          $owners = @($ports | Where-Object LocalPort -eq $port | Select-Object -ExpandProperty OwningProcess -Unique)
          $counts[$name] = $match.Count
          if ($seen.ContainsKey($name) -and ($match.Count -ne 1 -or [int]$match[0].ProcessId -ne [int]$seen[$name])) {
            throw ('KRM_RECOVERY_MONITOR_PID_DISAPPEARED_{0}' -f $name)
          }
          if ($match.Count -gt 1 -or $owners.Count -gt 1 -or
              ($match.Count -eq 1 -and [string]$match[0].ExecutablePath -ine (Join-Path $native ($name + '-server.exe'))) -or
              ($owners.Count -eq 1 -and ($match.Count -ne 1 -or $owners[0] -ne $match[0].ProcessId))) {
            throw ('KRM_RECOVERY_MONITOR_COLLISION_{0}' -f $name)
          }
          if ($match.Count -eq 1) { $seen[$name] = [int]$match[0].ProcessId }
        }
        if (($counts.char -eq 1 -and $counts.login -ne 1) -or
            ($counts.map -eq 1 -and ($counts.login -ne 1 -or $counts.char -ne 1))) {
          throw 'KRM_RECOVERY_MONITOR_ORDER_CHANGED'
        }
      }
    } catch {
      try { if (-not $process.HasExited) { $process.Kill() } } catch {}
      throw
    }
  } elseif (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
    try { $process.Kill() } finally { $process.Close() }
    throw 'LAUNCHER_TIMEOUT'
  }
  foreach ($log in @($out, $err)) {
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 40 -Encoding UTF8 | ForEach-Object { Write-Host $_ } }
  }
  try { return [pscustomobject]@{ exit_code = $process.ExitCode; stdout = $out; stderr = $err; job_independence=$(if($independent){$process.Evidence}else{$null}) } } finally { $process.Close() }
}

function Get-Snapshot {
  $all = @(Get-CimInstance Win32_Process)
  $listeners = @(Get-NetTCPConnection -State Listen)
  $counts = [ordered]@{}
  $pids = [ordered]@{}
  $processes = [ordered]@{}
  $nativePortOwners = [ordered]@{}
  $pass = $true
  foreach ($entry in @(@('login',6901),@('char',6122),@('map',5122))) {
    $name = [string]$entry[0]; $port = [int]$entry[1]
    $matches = @($all | Where-Object Name -eq ($name + '-server.exe'))
    $counts[$name] = $matches.Count
    $holders = @($listeners | Where-Object LocalPort -eq $port | Select-Object -ExpandProperty OwningProcess -Unique)
    $nativePortOwners[$name] = @($holders | ForEach-Object { [int]$_ })
    if ($matches.Count -ne 1 -or $holders.Count -ne 1) { $pass = $false; continue }
    $pids[$name] = [int]$matches[0].ProcessId
    $processes[$name] = [ordered]@{ pid = [int]$matches[0].ProcessId; executable_path = [string]$matches[0].ExecutablePath;
      started_at = $(if ($matches[0].CreationDate) { ([DateTime]$matches[0].CreationDate).ToUniversalTime().ToString('o') } else { $null });
      in_any_job = $(try { Test-ProcessInAnyJob ([int]$matches[0].ProcessId) } catch { $null }) }
    if ([string]$matches[0].ExecutablePath -ine (Join-Path $native ($name + '-server.exe')) -or
        $holders[0] -ne $matches[0].ProcessId) { $pass = $false }
  }
  $openkore = @($all | Where-Object { $_.Name -match '^(openkore|start)\.exe$' -or
    ($_.Name -match '^(perl|wxperl|python|pythonw)\.exe$' -and
      (-not $_.CommandLine -or $_.CommandLine -match 'openkore|\bkore\.pl')) }).Count
  $dashboard = @($listeners | Where-Object LocalPort -eq 8788 | Select-Object -ExpandProperty OwningProcess -Unique)
  $db = @($listeners | Where-Object LocalPort -eq 3307 | Select-Object -ExpandProperty OwningProcess -Unique)
  # Read-only host/service facts support a separately authorized reboot bridge.
  $counts.dashboard = @($all | Where-Object { $_.Name -ieq 'node.exe' -and $_.CommandLine -match 'dashboard\.mjs' }).Count
  $counts.database = @($all | Where-Object Name -match '^(mariadbd|mysqld)\.exe$').Count
  $services = [ordered]@{}
  foreach ($entry in @(@('dashboard',$dashboard),@('database',$db))) {
    $ids = @($entry[1]); $name = [string]$entry[0]
    if ($ids.Count -eq 1) {
      try {
        $identity = Get-LaunchProcessIdentity ([int]$ids[0])
        $identity.sha256 = $identity.executable_sha256
        $services[$name] = $identity
      } catch { $services[$name] = $null }
    }
  }
  $hostBoot = $null
  try {
    $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    $machine = Get-CimInstance Win32_ComputerSystemProduct -ErrorAction Stop
    if ($machine.UUID -and $os.LastBootUpTime) {
      $hostBoot = [ordered]@{ source='Win32_OperatingSystem.LastBootUpTime'; host_id=[string]$machine.UUID;
        boot_utc=([DateTime]$os.LastBootUpTime).ToUniversalTime().ToString('o') }
    }
  } catch { $hostBoot = $null }
  $launchers = @($all | Where-Object { $_.Name -match '^(powershell|pwsh)\.exe$' -and
    $_.CommandLine -match 'ro-stack\.ps1' -and $_.CommandLine -match '(?i)(-Action\s+|"-Action"\s+")(start|restart|stop)' } |
    Select-Object -ExpandProperty ProcessId)
  if ($dashboard.Count -ne 1 -or $db.Count -ne 1 -or $openkore -ne 0) { $pass = $false }
  $capture = $null
  $identity = $null
  $dumpAccount = $null
  $captureFile = Join-Path $runtime 'procdump-attachment-state.json'
  if (Test-Path -LiteralPath $captureFile) {
    $capture = Read-GovernanceJson $captureFile
    $sidecars = @($all | Where-Object Name -match '^procdump(64|64a)?\.exe$')
    $mapEntry = @($all | Where-Object Name -eq 'map-server.exe')
    $mapProcess = if ($pids.map) { Get-Process -Id $pids.map -ErrorAction SilentlyContinue } else { $null }
    $approved = 'C:\Users\Administrator\AppData\Local\Microsoft\Sysinternals\ProcDump-12.01\procdump64.exe'
    $filter = '*C0000005*,*C000008D*,*C000008E*,*C000008F*,*C0000090*,*C0000091*,*C0000092*,*C0000093*,*C0000094*,*C0000095*'
    $identity = Compare-ProcDumpProcessIdentity $capture ([int]$pids.map) $(if ($mapEntry.Count -eq 1) { $mapEntry[0] } else { $null }) $mapProcess $sidecars (Join-Path $native 'map-server.exe') $approved $filter
    $approvedHash = try {
      (Get-FileHash -LiteralPath $approved -Algorithm SHA256 -ErrorAction Stop).Hash -eq 'D1FC99AE304BD1D2BF28ABEB62531DA959E2431916194981B88C958FD713A8E6'
    } catch { $false }
    if (-not $approvedHash) {
      $identity.PROCESS_IDENTITY_MATCH = 'NO'
      $identity.reason = 'PROCDUMP_HASH_MISMATCH'
    }
    if ($identity.PROCESS_IDENTITY_MATCH -eq 'YES') {
      $matchedSidecar = @($sidecars | Where-Object { $_.ProcessId -eq [int]$identity.procdump_pid })
      if ($matchedSidecar.Count -eq 1) {
        try {
          $owner = Invoke-CimMethod -InputObject $matchedSidecar[0] -MethodName GetOwner -ErrorAction Stop
          if ($owner.ReturnValue -eq 0) { $dumpAccount = '{0}\{1}' -f $owner.Domain, $owner.User }
        } catch { $dumpAccount = $null }
      }
      if ($dumpAccount -cne 'NT AUTHORITY\SYSTEM') {
        $identity.PROCESS_IDENTITY_MATCH = 'NO'
        $identity.reason = 'PROCDUMP_NOT_SYSTEM'
      }
    }
    if ($identity.PROCESS_IDENTITY_MATCH -ne 'YES') { $capture = $null }
  }
  return [pscustomobject]@{pass=$pass; counts=$counts; pids=$pids; processes=$processes; native_port_owners=$nativePortOwners;
    launcher_pids=@($launchers | ForEach-Object { [int]$_ }); lifecycle_lock_present=[bool](Test-Path -LiteralPath (Join-Path $runtime 'lifecycle.lock'));
    openkore_runtime_count=$openkore;
    dashboard_pid= $(if($dashboard.Count -eq 1){$dashboard[0]}else{0}); database_pid=$(if($db.Count -eq 1){$db[0]}else{0});
    procdump_receipt=$capture; procdump_process_identity=$identity; procdump_account=$dumpAccount;
    host_boot=$hostBoot;services=$services;measured_at=[DateTime]::UtcNow.ToString('o')}
}

# Lease identity is exact: explicit UTF-8 JSON and ordinal comparison. Unicode
# owner names are compared as written, with no case folding or normalization.
function Assert-NativeLeaseOwned([string]$RuntimeRoot, [string]$Owner, [string]$LeaseId) {
  $lease = Read-GovernanceJson (Join-Path $RuntimeRoot 'production-deployment-lease\lease.json')
  if ([string]$lease.promotion_mode -ceq 'CI824_KRM_GOVERNED_SUCCESSOR_V1') {
    $ordinal = [StringComparison]::Ordinal
    if ($Action -cnotin @('stop','start','database-bootstrap','recover','attach-procdump') -or [string]::IsNullOrEmpty($Owner) -or
        [string]::IsNullOrEmpty($LeaseId) -or [string]::IsNullOrEmpty([string]$lease.transaction_id) -or
        -not [string]::Equals([string]$lease.owner_task_id, $Owner, $ordinal) -or
        -not [string]::Equals([string]$lease.lease_id, $LeaseId, $ordinal) -or
        -not [string]::Equals([string]$lease.status, 'ACTIVE', $ordinal)) { throw 'KRM_NATIVE_LEASE_NOT_OWNED' }
    # The parent validates the sealed bundle, durable intent and owned state.
    # This entry grants only stop/start through the existing sole lifecycle.
    $gateScript = Join-Path $PSScriptRoot 'krm-release-executor.mjs'
    $gateArgs = @($gateScript,'--action','native-gate','--production-root',$ProductionRoot.TrimEnd('\'),
      '--transaction',[string]$lease.transaction_id,'--owner',$Owner,'--lease-id',$LeaseId,'--native-action',$Action)
    if (@($gateArgs | Where-Object { $_ -match '["\r\n]' -or $_.EndsWith('\') }).Count) { throw 'KRM_NATIVE_GATE_ARGUMENT_INVALID' }
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $startInfo.Arguments = ($gateArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    try {
      if (-not $process.Start()) { throw 'KRM_NATIVE_GATE_FAILED' }
      $stdoutTask = $process.StandardOutput.ReadToEndAsync()
      $stderrTask = $process.StandardError.ReadToEndAsync()
      # The gate re-verifies every sealed payload byte; 6,000+ files need more than 30 s on a cold cache.
      $gateTimeoutMs = 300000
      # One exact proof-bound f32 recovery; full gate stays mandatory before stop/start.
      if ($Action -cin @('stop','start','database-bootstrap','attach-procdump') -and $Owner -ceq 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1' -and
          $LeaseId -ceq '90a7785d-c967-40e0-963e-249b3ec2a6b9' -and
          [string]$lease.transaction_id -ceq 'HUNT_SETTINGS_V3_R2_REPAIR_20261009' -and
          [string]$lease.owner_task_id -ceq $Owner -and [string]$lease.lease_id -ceq $LeaseId -and
          [int]$lease.fencing_generation -eq 32 -and [string]$lease.status -ceq 'ACTIVE' -and
          [string]$lease.bundle_sha256 -ceq '2708C3C7BECA8C73A078906F41F4C750579E31BB6D211BE92808D3DB72BEE576') { $gateTimeoutMs = 1800000 }
      # One readonly gate precedes the unchanged 150 s lifecycle. The held G108
      # validation exceeded 300 s; the outer caller reserves 1500 s in total.
      if ($Action -cin @('stop','start') -and $Owner -ceq 'G8L-108' -and
          $LeaseId -ceq '90a7785d-c967-40e0-963e-249b3ec2a6b9' -and
          [string]$lease.transaction_id -ceq 'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2' -and
          [int]$lease.fencing_generation -eq 18 -and
          [string]$lease.bundle_sha256 -ceq '9599C3F0B52C913AC903D225D84CF1DFDA3F725099EA28A593A05FA2E6F026FA') { $gateTimeoutMs = 1200000 }
      # G108 service index gate re-verifies the same ~18 min bundle; 300 s timed out.
      if ($Action -cin @('stop','start') -and $Owner -ceq 'G8L-108' -and
          $LeaseId -ceq '90a7785d-c967-40e0-963e-249b3ec2a6b9' -and
          [string]$lease.transaction_id -ceq 'G108_SERVICE_INDEX_20261006_bfd4c1a' -and
          [int]$lease.fencing_generation -eq 19 -and
          [string]$lease.bundle_sha256 -ceq '5950449BE2C79E5DC3E03A04FFA5A375563EFC5BEA294F05F46B08CE7B670CC0') { $gateTimeoutMs = 1800000 }
      if (-not $process.WaitForExit($gateTimeoutMs)) { $process.Kill(); throw 'KRM_NATIVE_GATE_TIMEOUT' }
      if ($process.ExitCode -ne 0) { throw 'KRM_NATIVE_GATE_FAILED' }
      if (-not $stdoutTask.Wait(1000) -or -not $stderrTask.Wait(1000)) { throw 'KRM_NATIVE_GATE_OUTPUT_TIMEOUT' }
      try { $gate = $stdoutTask.Result | ConvertFrom-Json -ErrorAction Stop } catch { throw 'KRM_NATIVE_GATE_INVALID' }
    } finally { $process.Dispose() }
    if ($gate.eligible -isnot [bool] -or $gate.eligible -ne $true) { throw 'KRM_NATIVE_GATE_INELIGIBLE' }
    $script:huntAttach = $gate.hunt_attach
    $script:huntBoot = $gate.hunt_boot
    $script:krmAbort = $gate.abort -eq $true
    $script:g108OriginalRuntime = $gate.g108_original_runtime
    $script:g108HubCorrection = $gate.g108_hub_correction
    return
  }
  if ([string]$lease.promotion_mode -ceq 'KRM_DECLARATIVE_WEB_V2') {
    Assert-V2RebootLifecycleOwned $RuntimeRoot $lease $Action $Owner $LeaseId $Attempt
    return
  }
  throw 'V2_LEGACY_ENTRY_NOT_DEPLOYABLE'
  $state = Read-GovernanceJson (Join-Path $RuntimeRoot 'production-deployment-state.json')
  $postDebt = [string]$lease.promotion_mode -ceq 'POST_DEBT_GOVERNED_SUCCESSOR_V1'
  $pendingPath = if ($postDebt) { 'post-debt-successor.pending.json' } else { 'first-github-first-promotion.pending.json' }
  $pending = Read-GovernanceJson (Join-Path $RuntimeRoot $pendingPath)
  $ordinal = [StringComparison]::Ordinal
  $modeValid = if ($postDebt) {
    $postDebtOwner = [string]::Concat([char[]]@(0x46,0xFF5C,0x4D,0x31,0x20,0x6700,0x7D42,0x6574,0x5408))
    [string]$lease.generation -ceq 'POST_DEBT_SUCCESSOR' -and
    [string]$lease.owner_task_id -ceq $postDebtOwner -and
    [string]$lease.native_deploy_git_sha -ceq 'ac00001cb53bb013e52712329bbfae4539739380' -and
    [string]$pending.project_control_decision_id -ceq 'CI-824-TW:M1_FINAL_UI_ACCEPTANCE_CLOSURE_V1:POST_DEBT_SUCCESSOR_DEPLOY' -and
    [string]$state.production_drift -ceq 'OPEN' -and
    [string]$state.drift_reason -ceq 'POST_DEBT_SUCCESSOR_PENDING'
  } else {
    [string]$lease.promotion_mode -ceq 'FIRST_GITHUB_FIRST_PROMOTION' -and
    [string]$state.production_drift -ceq 'OPEN' -and
    [string]$state.drift_reason -ceq 'FIRST_PROMOTION_PENDING_FINAL_RECEIPT'
  }
  if ([string]::IsNullOrEmpty($LeaseId) -or [string]::IsNullOrEmpty($Owner) -or
      -not [string]::Equals([string]$lease.lease_id, $LeaseId, $ordinal) -or
      -not [string]::Equals([string]$lease.owner_task_id, $Owner, $ordinal) -or
      -not [string]::Equals([string]$lease.status, 'ACTIVE', $ordinal) -or
      -not $modeValid -or
      -not [string]::Equals([string]$pending.lease_id, $LeaseId, $ordinal) -or
      -not [string]::Equals([string]$pending.owner_task_id, $Owner, $ordinal)) {
    throw 'NATIVE_LEASE_NOT_OWNED'
  }
}

# G95 post-reboot continuation only. The KRM executor has already verified every
# sealed byte under its lock and published the attempt intent. This guard
# re-reads the same durable lease, pending, state, journal and intent so the
# adapter cannot be driven by a stale fence, another owner or a finished bridge.
function Assert-V2RebootLifecycleOwned([string]$RuntimeRoot, $Lease, [string]$RequestedAction, [string]$Owner, [string]$LeaseId, [int]$Attempt) {
  $ordinal = [StringComparison]::Ordinal
  if ($RequestedAction -cnotin @('post-reboot-native','post-reboot-dashboard')) { throw 'KRM_V2_LIFECYCLE_ACTION_FORBIDDEN' }
  $tx = [string]$Lease.transaction_id
  if ($Attempt -lt 1 -or $Attempt -gt 3 -or [string]::IsNullOrEmpty($Owner) -or [string]::IsNullOrEmpty($LeaseId) -or
      $tx -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$' -or
      -not [string]::Equals([string]$Lease.owner_task_id, $Owner, $ordinal) -or
      -not [string]::Equals([string]$Lease.lease_id, $LeaseId, $ordinal) -or
      -not [string]::Equals([string]$Lease.status, 'ACTIVE', $ordinal) -or
      [int64]$Lease.fencing_generation -le 0) { throw 'KRM_V2_LIFECYCLE_LEASE_NOT_OWNED' }
  $fence = [int64]$Lease.fencing_generation
  $txRoot = Join-Path $RuntimeRoot ('krm-transactions\' + $tx)
  $lifecycle = Join-Path $txRoot 'post-reboot-lifecycle'
  $state = Read-GovernanceJson (Join-Path $RuntimeRoot 'production-deployment-state.json')
  $pending = Read-GovernanceJson (Join-Path $RuntimeRoot 'krm-successor.pending.json')
  $journal = Read-GovernanceJson (Join-Path $txRoot 'journal.json')
  $intentPath = Join-Path $lifecycle ('attempt-{0}.intent.json' -f $Attempt)
  if (-not (Test-Path -LiteralPath $intentPath)) { throw 'KRM_V2_LIFECYCLE_INTENT_REQUIRED' }
  $intent = Read-GovernanceJson $intentPath
  if (-not [string]::Equals([string]$state.pending_krm_transaction, $tx, $ordinal) -or
      -not [string]::Equals([string]$state.deployment_lease, 'ACTIVE', $ordinal) -or
      -not [string]::Equals([string]$state.production_drift, 'OPEN', $ordinal) -or [int64]$state.fencing_generation -ne $fence -or
      -not [string]::Equals([string]$pending.transaction_id, $tx, $ordinal) -or
      -not [string]::Equals([string]$pending.lease_id, $LeaseId, $ordinal) -or
      -not [string]::Equals([string]$pending.owner_task_id, $Owner, $ordinal) -or
      -not [string]::Equals([string]$pending.status, 'READY', $ordinal) -or [int64]$pending.fencing_generation -ne $fence -or
      -not [string]::Equals([string]$journal.status, 'APPLIED', $ordinal) -or [int64]$journal.revision -ne 2 -or
      -not [string]::Equals([string]$journal.transaction_id, $tx, $ordinal) -or
      -not [string]::Equals([string]$journal.lease.lease_id, $LeaseId, $ordinal) -or [int64]$journal.lease.fencing_generation -ne $fence -or
      -not [string]::Equals([string]$intent.schema_version, 'krm-post-reboot-lifecycle-v1', $ordinal) -or
      [int64]$intent.attempt -ne $Attempt -or [int64]$intent.fence -ne $fence -or
      -not [string]::Equals([string]$intent.transaction_id, $tx, $ordinal) -or
      -not [string]::Equals([string]$intent.owner_task_id, $Owner, $ordinal) -or
      -not [string]::Equals([string]$intent.lease_id, $LeaseId, $ordinal)) { throw 'KRM_V2_LIFECYCLE_STATE_CHANGED' }
  $result = if ($RequestedAction -ceq 'post-reboot-native') { 'native' } else { 'dashboard' }
  foreach ($done in @((Join-Path $txRoot 'terminal.intent.json'),(Join-Path $txRoot 'post-reboot.intent.json'),
      (Join-Path $txRoot 'post-reboot-reconciliation.json'),(Join-Path $lifecycle ('attempt-{0}.receipt.json' -f $Attempt)),
      (Join-Path $lifecycle ('attempt-{0}.failed.json' -f $Attempt)),(Join-Path $lifecycle ('attempt-{0}.{1}.json' -f $Attempt,$result)))) {
    if (Test-Path -LiteralPath $done) { throw 'KRM_V2_LIFECYCLE_ALREADY_PAST_STAGE' }
  }
}

# Bounded Native continuation: graceful tracked stop, then the canonical
# restart through the existing detached launcher. Only canonical binaries on
# canonical ports are touched; any other shape fails closed before a command.
function Invoke-PostRebootNative([string]$Launcher, [string]$RuntimeRoot, [string]$NativeRoot, [string]$ResultPath, [int]$Attempt) {
  $before = Get-Snapshot
  if ($before.openkore_runtime_count -ne 0 -or $before.database_pid -le 0 -or $before.dashboard_pid -le 0 -or
      $before.lifecycle_lock_present -or @($before.launcher_pids).Count -ne 0) { throw 'KRM_V2_NATIVE_DEPENDENCY_OR_LAUNCHER_CHANGED' }
  $running = @()
  foreach ($name in @('login','char','map')) {
    $owners = @($before.native_port_owners[$name])
    if ($before.counts[$name] -gt 1 -or $owners.Count -gt 1) { throw ('KRM_V2_NATIVE_DUPLICATE_' + $name) }
    if ($before.counts[$name] -eq 0) { if ($owners.Count -ne 0) { throw ('KRM_V2_NATIVE_PORT_COLLISION_' + $name) }; continue }
    $p = $before.processes[$name]
    if (-not $p -or $owners.Count -ne 1 -or [int]$owners[0] -ne [int]$p.pid -or
        [string]$p.executable_path -ine (Join-Path $NativeRoot ($name + '-server.exe'))) { throw ('KRM_V2_NATIVE_IDENTITY_CHANGED_' + $name) }
    $running += $name
  }
  $detached = $running.Count -eq 3 -and @($running | Where-Object { $before.processes[$_].in_any_job -ne $false }).Count -eq 0
  $commands = @()
  if (-not $detached) {
    if ($running.Count -gt 0) {
      # Graceful stop only through the tracked identities; never force-stop unknown PIDs.
      $tracked = Read-GovernanceJson (Join-Path $RuntimeRoot 'state.json')
      foreach ($name in $running) {
        $entry = @($tracked.processes | Where-Object name -eq $name)
        if ($entry.Count -ne 1 -or [int]$entry[0].id -ne [int]$before.pids[$name] -or
            [string]$entry[0].path -ine (Join-Path $NativeRoot ($name + '-server.exe'))) { throw ('KRM_V2_TRACKED_IDENTITY_CHANGED_' + $name) }
      }
      $stop = Invoke-BoundedLauncher $Launcher 'stop' (Join-Path $RuntimeRoot 'logs')
      $commands += 'stop'
      if ($stop.exit_code -ne 0) { throw 'KRM_V2_NATIVE_STOP_FAILED' }
      $stopped = Get-Snapshot
      foreach ($name in @('login','char','map')) {
        if ($stopped.counts[$name] -ne 0 -or @($stopped.native_port_owners[$name]).Count -ne 0) { throw ('KRM_V2_NATIVE_STOP_UNPROVEN_' + $name) }
      }
    }
    # restart owns lifecycle.lock, stale tracked-state cleanup and the validated start order.
    $launch = Invoke-BoundedLauncher $Launcher 'restart' (Join-Path $RuntimeRoot 'logs') 150 $true
    $commands += 'restart'
    if ($launch.exit_code -ne 0) { throw 'KRM_V2_NATIVE_RESTART_FAILED' }
    $after = Get-Snapshot
    foreach ($name in @('login','char','map')) {
      $p = $after.processes[$name]
      if ($after.counts[$name] -ne 1 -or -not $p -or $p.in_any_job -ne $false -or
          @($after.native_port_owners[$name]).Count -ne 1 -or [int]$after.native_port_owners[$name][0] -ne [int]$p.pid -or
          [string]$p.executable_path -ine (Join-Path $NativeRoot ($name + '-server.exe')) -or
          @($before.pids.Values) -contains [int]$p.pid) { throw ('KRM_V2_NATIVE_RESTART_UNPROVEN_' + $name) }
    }
  } else { $after = $before; $launch = $null }
  Write-LaunchEvidence $ResultPath @{ schema_version='krm-post-reboot-lifecycle-native-v1'; attempt=$Attempt;
    result=$(if ($detached) { 'ALREADY_DETACHED' } else { 'DETACHED' }); commands=$commands;
    before=$before.processes; after=$after.processes; launcher=$(if ($launch) { $launch.job_independence } else { $null });
    observed_at=[DateTime]::UtcNow.ToString('o') }
}

# Bounded Dashboard continuation through the accepted caller-job helper. The
# Production dashboard-service.ps1 bytes stay unchanged. Ownership follows the
# accepted G8L-69 caller-job contract: exact caller exclusion plus caller-end
# survival, classified by Get-DashboardJobClass as NO_JOB or SELF_OWNED_JOB. The
# KRM executor re-verifies the full proof; any other class stops the new node.
function Invoke-PostRebootDashboard([string]$ProductionRootPath, [string]$RuntimeRoot, [string]$ResultPath, [string]$OutputRoot, [int]$Attempt) {
  $script = Join-Path $ProductionRootPath 'ops\ro-stack\dashboard.mjs'
  $before = Get-Snapshot
  if ($before.openkore_runtime_count -ne 0 -or $before.database_pid -le 0 -or $before.counts.dashboard -gt 1 -or
      @('login','char','map' | Where-Object { $before.counts[$_] -ne 1 -or $before.processes[$_].in_any_job -ne $false }).Count) {
    throw 'KRM_V2_DASHBOARD_DEPENDENCY_CHANGED'
  }
  $commands = @()
  $old = $null
  if ($before.counts.dashboard -eq 1) {
    $old = $before.services.dashboard
    if (-not $old -or [int]$old.pid -ne [int]$before.dashboard_pid) { throw 'KRM_V2_DASHBOARD_IDENTITY_UNPROVEN' }
    # dashboard-service.ps1 writes this Dashboard-owned file with a UTF-8 BOM under
    # Windows PowerShell 5.1. Governance JSON stays strict; this file uses the same
    # BOM-tolerant reader as the accepted caller-job helper.
    $tracked = Read-LaunchEvidence (Join-Path $RuntimeRoot 'dashboard\state.json')
    if ([int]$tracked.pid -ne [int]$old.pid) { throw 'KRM_V2_DASHBOARD_STATE_CHANGED' }
    Stop-IdentityBoundDashboard @{ pid=[int]$old.pid; started_at=[string]$old.started_at; executable_path=[string]$old.executable_path } $script
    $commands += 'stop-identity-bound'
  } elseif ([int]$before.dashboard_pid -ne 0) { throw 'KRM_V2_DASHBOARD_PORT_COLLISION' }
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  while (@(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue).Count) {
    if ([DateTime]::UtcNow -ge $deadline) { throw 'KRM_V2_DASHBOARD_PORT_OCCUPIED' }
    Start-Sleep -Milliseconds 200
  }
  New-Item -ItemType Directory -Force -Path $OutputRoot | Out-Null
  $proof = Start-DashboardWithCallerJob -ProductionRoot $ProductionRootPath -OutputRoot $OutputRoot
  $commands += 'start-caller-job-detached'
  $class = Get-DashboardJobClass $proof.caller_job_member_after $proof.after_activity.in_any_job
  if ($class -cnotin @('NO_JOB','SELF_OWNED_JOB') -or [string]$proof.ownership_state -cne $class -or
      $proof.caller_job_member -ne $false -or $proof.caller_job_member_before -ne $false -or
      [string]$proof.caller_end_survival -cne 'PASS' -or $proof.node.in_any_job -ne $proof.after_activity.in_any_job) {
    Stop-IdentityBoundDashboard $proof.node $script
    throw 'KRM_V2_DASHBOARD_OWNERSHIP_UNPROVEN'
  }
  $after = Get-Snapshot
  $node = $after.services.dashboard
  if ($after.counts.dashboard -ne 1 -or -not $node -or [int]$node.pid -ne [int]$proof.node.pid -or $node.in_any_job -ne $proof.node.in_any_job -or
      [string]$node.started_at -cne [string]$proof.node.started_at) { throw 'KRM_V2_DASHBOARD_START_UNPROVEN' }
  Write-LaunchEvidence $ResultPath @{ schema_version='krm-post-reboot-lifecycle-dashboard-v1'; attempt=$Attempt; result='DETACHED';
    commands=$commands; before=$old; after=$node; proof=$proof; observed_at=[DateTime]::UtcNow.ToString('o') }
}


# Exact HUNT one-shot transport. A task only confers SYSTEM; a bounded existing
# CIM worker keeps the diagnostic sidecar independent of Task Scheduler jobs.
function Assert-HuntAttachIntent([string]$Digest) {
  $file = Join-Path $runtime 'krm-transactions\HUNT_SETTINGS_V3_R2_REPAIR_20261009\recovery\hunt-attach-successor-v1\hunt-attach-intent.json'
  if ($Digest -cnotmatch '^[A-Fa-f0-9]{64}$' -or (Get-FileHash -LiteralPath $file).Hash -ine $Digest) { throw 'HUNT_ATTACH_INTENT_HASH' }
  $i = Read-GovernanceJson $file
  if ($Owner -cne 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1' -or $LeaseId -cne '90a7785d-c967-40e0-963e-249b3ec2a6b9' -or
      $i.authorization_id -cne 'PC9_HUNT_SINGLE_SYSTEM_ATTACH_IMPLEMENT_COMMIT_20261009' -or $i.lease_id -cne $LeaseId -or
      $i.transaction_id -cne 'HUNT_SETTINGS_V3_R2_REPAIR_20261009' -or $i.fencing_generation -ne 32 -or
      [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt $i.deadline_ms) { throw 'HUNT_ATTACH_BINDING' }
  foreach ($r in @($i.refs)) {
    if ((Get-FileHash -LiteralPath (Join-Path $ProductionRoot $r.path)).Hash -ine $r.sha256) { throw 'HUNT_ATTACH_RETAINED_CHANGED' }
  }
  foreach ($r in @($i.source_files) + @($i.sentinel_source)) {
    if ((Get-FileHash -LiteralPath $r.path).Hash -ine $r.sha256) { throw 'HUNT_ATTACH_SOURCE_CHANGED' }
  }
  $scriptRef = @($i.source_files | Where-Object { $_.path.Replace('/','\') -ieq $PSCommandPath })
  if ($scriptRef.Count -ne 1) { throw 'HUNT_ATTACH_SOURCE_UNBOUND' }
  $null = Get-Process -Id $i.executor_claim.pid -ErrorAction Stop
  $r = Get-Snapshot
  if ($r.host_boot.host_id -cne $i.host_boot.host_id -or $r.host_boot.boot_utc -cne $i.host_boot.boot_utc -or
      $r.counts.dashboard -ne 0 -or $r.dashboard_pid -ne 0 -or $r.counts.database -ne 1 -or
      $r.openkore_runtime_count -ne 0 -or $r.lifecycle_lock_present -or @($r.launcher_pids).Count) { throw 'HUNT_ATTACH_BOUNDARY' }
  foreach ($n in @('login','char','map')) {
    $a=$r.processes[$n]; $b=$i.native.$n
    if ($r.counts[$n] -ne 1 -or $a.pid -ne $b.pid -or $a.started_at -cne $b.started_at -or $a.in_any_job -ne $false -or
        $a.executable_path -ine $b.executable_path -or @($r.native_port_owners[$n]).Count -ne 1 -or $r.native_port_owners[$n][0] -ne $b.pid) { throw 'HUNT_ATTACH_GENERATION' }
  }
  foreach ($key in @('pid','started_at','executable_path','account','in_any_job')) {
    if ($r.services.database[$key] -cne $i.database.$key) { throw 'HUNT_ATTACH_DATABASE' }
  }
  return $i
}
function Assert-HuntAttachTask($Task, [string]$Shell, [string]$Arguments, [string]$Description) {
  if (-not $Task -or $Task.TaskPath -cne '\' -or @($Task.Actions).Count -ne 1 -or @($Task.Triggers | Where-Object { $null -ne $_ }).Count -ne 0 -or
      $Task.Actions[0].Execute -ine $Shell -or $Task.Actions[0].Arguments -cne $Arguments -or
      $Task.Description -cne $Description -or $Task.Principal.UserId -notin @('SYSTEM','S-1-5-18') -or
      $Task.Principal.LogonType -ne 'ServiceAccount' -or $Task.Principal.RunLevel -ne 'Highest' -or
      $Task.Settings.ExecutionTimeLimit -ne 'PT3M' -or $Task.Settings.RestartCount -ne 0 -or $Task.Settings.MultipleInstances -ne 'IgnoreNew') { throw 'HUNT_ATTACH_TASK_CHANGED' }
}
function Invoke-HuntAttach([string]$Digest) {
  $i=Assert-HuntAttachIntent $Digest
  $dir=Join-Path $runtime 'krm-transactions\HUNT_SETTINGS_V3_R2_REPAIR_20261009\recovery\hunt-attach-successor-v1'
  $start=Join-Path $dir 'hunt-attach-start.json'; $result=Join-Path $dir 'hunt-attach-result.json'
  $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $common=@('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File',$PSCommandPath,'-Action','attach-procdump','-ProductionRoot',$ProductionRoot,'-Owner',$Owner,'-LeaseId',$LeaseId,'-AttachIntentSha256',$Digest)
  if ($AttachMode) {
    $taskClaim=Read-GovernanceJson (Join-Path $dir 'hunt-attach-task-claim.json')
    if ($taskClaim.intent -cne $Digest) { throw 'HUNT_ATTACH_TASK_CLAIM' }
    if ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -cne 'S-1-5-18') { throw 'HUNT_ATTACH_SYSTEM_REQUIRED' }
    if ($AttachMode -ceq 'Task') {
      Write-LaunchEvidence (Join-Path $dir 'hunt-attach-task-started.json') @{intent=$Digest;pid=$PID}
      $worker=Start-CimDetachedLauncher -FilePath $shell -ArgumentList ($common+@('-AttachMode','Worker')) -WorkingDirectory $PSScriptRoot -StandardOutput (Join-Path $dir 'hunt-attach-worker.out.log') -StandardError (Join-Path $dir 'hunt-attach-worker.err.log')
      try { if (-not $worker.WaitForExit(150000)) { throw 'HUNT_ATTACH_WORKER_TIMEOUT' }; if ($worker.ExitCode -ne 0) { throw 'HUNT_ATTACH_WORKER_FAILED' } } finally { $worker.Close() }
      return
    }
    Write-LaunchEvidence $start @{intent=$Digest;pid=$PID;at=[DateTime]::UtcNow.ToString('o')}
    try {
      if (Test-ProcessInAnyJob $PID) { throw 'HUNT_ATTACH_WORKER_IN_JOB' }
      . (Join-Path $PSScriptRoot 'runtime-incident.lib.ps1')
      . (Join-Path $PSScriptRoot 'runtime-procdump-sidecar.lib.ps1')
      # The installed sentinel has a 2 s health-before-start gate. Drain it while
      # Dashboard remains absent under the same lease, then check again at launch.
      $null=Assert-HuntAttachIntent $Digest
      Start-Sleep -Milliseconds 2500
      $null=Assert-HuntAttachIntent $Digest
      $servers=@($i.native.PSObject.Properties | ForEach-Object { [pscustomobject]@{name=($_.Name+'-server.exe');pid=$_.Value.pid;path=$_.Value.executable_path;start=$_.Value.started_at;ports=@(@{login=6901;char=6122;map=5122}[$_.Name])} })
      $guard=[pscustomobject]@{unauthorized=@();survivors=@($servers|ForEach-Object pid)}
      $check={ $null=Assert-HuntAttachIntent $Digest }
      $capture=Invoke-MapProcDumpTick $runtime $native $servers $guard $true $check
      $null=Assert-HuntAttachIntent $Digest
      $after=Get-Snapshot
      if ($capture.procdumpAttachStatus -cne 'ATTACHED' -or $after.procdump_process_identity.PROCESS_IDENTITY_MATCH -cne 'YES' -or
          $after.procdump_account -cne 'NT AUTHORITY\SYSTEM' -or (Test-ProcessInAnyJob $capture.procdumpProcessId)) { throw 'HUNT_ATTACH_UNPROVEN' }
      Write-LaunchEvidence $result @{intent=$Digest;result='ATTACHED';capture=$capture;after=$after}
    } catch {
      Write-LaunchEvidence (Join-Path $dir 'hunt-attach-failed.json') @{intent=$Digest;error=$_.Exception.Message;at=[DateTime]::UtcNow.ToString('o')}
      throw
    }
    return
  }
  $name='GhostIslandRO-HUNT-Attach-'+$Digest.Substring(0,16)
  $arguments=($common+@('-AttachMode','Task') | ForEach-Object { ConvertTo-CommandLineArgument $_ }) -join ' '
  $description='HUNT attach-only '+$Digest
  if (Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue) { throw 'HUNT_ATTACH_TASK_COLLISION' }
  # Retire only the pinned task created before the null-trigger failure. Keep
  # its intent/claim/failure immutable; a fresh task receives the fresh digest.
  $oldDir=Split-Path -Parent $dir
  $oldClaim=Read-GovernanceJson (Join-Path $oldDir 'hunt-attach-task-claim.json')
  $oldName='GhostIslandRO-HUNT-Attach-7111B1806372C8BF'
  if ($oldClaim.task -cne $oldName -or $oldClaim.intent -cne '7111B1806372C8BFAF55558E7574353E07A59408C806C064F4F0A7695E593B68') { throw 'HUNT_ATTACH_PREDECESSOR_CHANGED' }
  $old=Get-ScheduledTask -TaskName $oldName -TaskPath '\' -ErrorAction Stop
  Assert-HuntAttachTask $old $shell $oldClaim.arguments ('HUNT attach-only '+$oldClaim.intent)
  $info=Get-ScheduledTaskInfo -TaskName $oldName -TaskPath '\'
  if ($old.State -ne 'Ready' -or $info.LastTaskResult -ne 267011 -or $info.LastRunTime.ToUniversalTime().ToString('o') -cne '1999-11-29T16:00:00.0000000Z') { throw 'HUNT_ATTACH_PREDECESSOR_RAN' }
  foreach ($leaf in @('hunt-attach-task-started.json','hunt-attach-start.json','hunt-attach-result.json','hunt-attach-failed.json','hunt-running-claim.json')) {
    if (Test-Path -LiteralPath (Join-Path $oldDir $leaf)) { throw 'HUNT_ATTACH_PREDECESSOR_RAN' }
  }
  Write-LaunchEvidence (Join-Path $dir 'predecessor-retirement-intent.json') @{intent=$Digest;task=$oldName;claim=$oldClaim;info=$info;xml=(Export-ScheduledTask -TaskName $oldName -TaskPath '\')}
  $null=Assert-HuntAttachIntent $Digest
  $old=Get-ScheduledTask -TaskName $oldName -TaskPath '\' -ErrorAction Stop
  Assert-HuntAttachTask $old $shell $oldClaim.arguments ('HUNT attach-only '+$oldClaim.intent)
  $info=Get-ScheduledTaskInfo -TaskName $oldName -TaskPath '\'
  if ($old.State -ne 'Ready' -or $info.LastTaskResult -ne 267011 -or $info.LastRunTime.ToUniversalTime().ToString('o') -cne '1999-11-29T16:00:00.0000000Z') { throw 'HUNT_ATTACH_PREDECESSOR_RAN' }
  Unregister-ScheduledTask -TaskName $oldName -TaskPath '\' -Confirm:$false -ErrorAction Stop
  if (Get-ScheduledTask -TaskName $oldName -TaskPath '\' -ErrorAction SilentlyContinue) { throw 'HUNT_ATTACH_PREDECESSOR_REMAINS' }
  Write-LaunchEvidence (Join-Path $dir 'predecessor-retired.json') @{intent=$Digest;task=$oldName;removed=$true;at=[DateTime]::UtcNow.ToString('o')}

  Write-LaunchEvidence (Join-Path $dir 'hunt-attach-task-claim.json') @{intent=$Digest;task=$name;arguments=$arguments;at=[DateTime]::UtcNow.ToString('o')}
  $created=$false
  try {
    $action=New-ScheduledTaskAction -Execute $shell -Argument $arguments
    $principal=New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $task=Register-ScheduledTask -TaskName $name -TaskPath '\' -Action $action -Principal $principal -Settings $settings -Description $description -ErrorAction Stop
    $created=$true
    Assert-HuntAttachTask $task $shell $arguments $description
    $null=Assert-HuntAttachIntent $Digest
    Start-ScheduledTask -TaskName $name -TaskPath '\'
    $end=[DateTime]::UtcNow.AddSeconds(195)
    do {
      Start-Sleep -Milliseconds 500
      $task=Get-ScheduledTask -TaskName $name -TaskPath '\'
      Assert-HuntAttachTask $task $shell $arguments $description
      if ((Test-Path -LiteralPath $result) -and $task.State -notin @('Running','Queued')) { break }
      if ((Test-Path -LiteralPath (Join-Path $dir 'hunt-attach-failed.json')) -and $task.State -notin @('Running','Queued')) { throw 'HUNT_ATTACH_WORKER_FAILED' }
      if ([DateTime]::UtcNow -ge $end) { throw 'HUNT_ATTACH_TASK_TIMEOUT' }
    } while ($true)
    $done=Read-GovernanceJson $result
    if ($done.intent -cne $Digest -or $done.result -cne 'ATTACHED') { throw 'HUNT_ATTACH_RESULT_CHANGED' }
    $null=Assert-HuntAttachIntent $Digest
    if ((Get-ScheduledTaskInfo -TaskName $name -TaskPath '\').LastTaskResult -ne 0) { throw 'HUNT_ATTACH_TASK_EXIT_FAILED' }
    $r=Get-Snapshot
    if ($r.procdump_process_identity.PROCESS_IDENTITY_MATCH -cne 'YES' -or $r.procdump_account -cne 'NT AUTHORITY\SYSTEM') { throw 'HUNT_ATTACH_NOT_SURVIVING' }
  } catch {
    Write-LaunchEvidence (Join-Path $dir 'hunt-attach-transport-failed.json') @{intent=$Digest;error=$_.Exception.Message;at=[DateTime]::UtcNow.ToString('o')}
    throw
  } finally {
    if ($created) {
      $task=Get-ScheduledTask -TaskName $name -TaskPath '\'
      Assert-HuntAttachTask $task $shell $arguments $description
      if ($task.State -notin @('Running','Queued')) {
        Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false
        Write-LaunchEvidence (Join-Path $dir 'hunt-attach-task-cleanup.json') @{intent=$Digest;task=$name;removed=$true;at=[DateTime]::UtcNow.ToString('o')}
      } else { Write-LaunchEvidence (Join-Path $dir 'hunt-attach-task-cleanup-held.json') @{intent=$Digest;task=$name;reason='STILL_ACTIVE_NO_FORCED_REMOVAL'} }
    }
  }
}
if ($Action -ceq 'attach-procdump') {
  if (-not $AttachMode) { Assert-NativeLeaseOwned $runtime $Owner $LeaseId; $AttachIntentSha256=$script:huntAttach.sha256 }
  Invoke-HuntAttach $AttachIntentSha256
  Write-GovernanceJsonStdout (Get-Snapshot)
  exit 0
}

if ($Action -eq 'snapshot') { Write-GovernanceJsonStdout (Get-Snapshot); exit 0 }
Assert-NativeLeaseOwned $runtime $Owner $LeaseId
if ($script:huntBoot) {
  if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -gt $script:huntBoot.deadline_ms) { throw 'KRM_HUNT_BOOT_BUDGET_EXHAUSTED' }
  $boot = Get-Snapshot
  $watchdog = @(Get-ScheduledTask -TaskName 'GhostIslandRO-WebInfraWatchdog' -ErrorAction Stop)
  if ($watchdog.Count -ne 1 -or $watchdog[0].Settings.Enabled -or $watchdog[0].State -cne 'Disabled') { throw 'KRM_HUNT_BOOT_WATCHDOG_ACTIVE' }
  if ($boot.host_boot.host_id -cne $script:huntBoot.host_id -or $boot.host_boot.boot_utc -cne $script:huntBoot.boot_utc -or
      $boot.openkore_runtime_count -ne 0 -or $boot.launcher_pids.Count -ne 0 -or $boot.lifecycle_lock_present -or
      $boot.counts.dashboard -ne 0 -or $boot.dashboard_pid -ne 0) { throw 'KRM_HUNT_BOOT_BOUNDARY_CHANGED' }
  foreach ($n in @('login','char','map')) {
    if ($boot.counts[$n] -ne 0 -or @($boot.native_port_owners[$n]).Count -ne 0) { throw 'KRM_HUNT_BOOT_NATIVE_PRESENT' }
  }
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -in @(6901,6122,5122,8788))
  if ($ports.Count) { throw 'KRM_HUNT_BOOT_PORT_COLLISION' }
}
if ($Action -ceq 'database-bootstrap') {
  if (-not $script:huntBoot -or $boot.counts.database -ne 0 -or $boot.database_pid -ne 0) { throw 'KRM_HUNT_BOOT_DB_NOT_STOPPED' }
  $service = Get-CimInstance Win32_Service -Filter "Name='GhostIslandROMariaDB'"
  $expectedImage = '"C:\Program Files\MariaDB 12.3\bin\mysqld.exe" "--defaults-file=C:\Program Files\MariaDB 12.3\data\my.ini" "GhostIslandROMariaDB"'
  $ini = 'C:\Program Files\MariaDB 12.3\data\my.ini'
  if (-not $service -or $service.State -cne 'Stopped' -or $service.ProcessId -ne 0 -or
      $service.StartName -cne 'NT SERVICE\GhostIslandROMariaDB' -or $service.PathName -cne $expectedImage -or
      (Get-FileHash -LiteralPath $ini -Algorithm SHA256).Hash -cne $script:huntBoot.ini_sha256 -or
      @(Get-NetTCPConnection -State Listen -LocalPort 3307 -ErrorAction SilentlyContinue).Count) { throw 'KRM_HUNT_BOOT_SCM_CHANGED' }
  $config = Import-PowerShellDataFile (Join-Path $ProductionRoot 'ops/ro-stack/stack.config.psd1')
  if ($config.MariaDbService -cne 'GhostIslandROMariaDB' -or $config.MariaDbPort -ne 3307) { throw 'KRM_HUNT_BOOT_DB_CONFIG_CHANGED' }
  Start-Service -Name GhostIslandROMariaDB
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    $service = Get-CimInstance Win32_Service -Filter "Name='GhostIslandROMariaDB'"
    $after = Get-Snapshot
    if ($service.State -ceq 'Running' -and $service.ProcessId -gt 0 -and $after.counts.database -eq 1 -and
        $after.database_pid -eq $service.ProcessId) { break }
    if ([DateTime]::UtcNow -ge $deadline) { throw 'KRM_HUNT_BOOT_DB_TIMEOUT' }
    Start-Sleep -Milliseconds 250
  } while ($true)
  Write-GovernanceJsonStdout $after
  exit 0
}
if ($Action -cin @('post-reboot-native','post-reboot-dashboard')) {
  $lifecycleLease = Read-GovernanceJson (Join-Path $runtime 'production-deployment-lease\lease.json')
  $lifecycleRoot = Join-Path $runtime ('krm-transactions\' + [string]$lifecycleLease.transaction_id + '\post-reboot-lifecycle')
  if ($Action -ceq 'post-reboot-native') {
    Invoke-PostRebootNative $launcher $runtime $native (Join-Path $lifecycleRoot ('attempt-{0}.native.json' -f $Attempt)) $Attempt
  } else {
    . (Join-Path $PSScriptRoot 'dashboard-caller-job.ps1')
    Invoke-PostRebootDashboard $ProductionRoot $runtime (Join-Path $lifecycleRoot ('attempt-{0}.dashboard.json' -f $Attempt)) (Join-Path $lifecycleRoot ('attempt-{0}-dashboard' -f $Attempt)) $Attempt
  }
  exit 0
}
if ($Action -eq 'recover') {
  $before = Get-Snapshot
  if ($before.openkore_runtime_count -ne 0 -or $before.dashboard_pid -le 0 -or $before.database_pid -le 0 -or
      $before.lifecycle_lock_present -or @($before.launcher_pids).Count -ne 0) { throw 'KRM_RECOVERY_DEPENDENCY_OR_LAUNCHER_CHANGED' }
  foreach ($name in @('login','char','map')) {
    if ($before.counts[$name] -ne 0 -or @($before.native_port_owners[$name]).Count -ne 0) { throw 'KRM_RECOVERY_NATIVE_COLLISION' }
  }
  # The sealed Production launcher owns lifecycle.lock, stale tracked-state
  # cleanup, the validated start order, and all map environment arguments.
  $launch = Invoke-BoundedLauncher $launcher 'restart' (Join-Path $runtime 'logs') 150 $true
  Write-Host ('KRM_RECOVERY_LAUNCH_EXIT_CODE={0}' -f $launch.exit_code)
  Write-Host ('KRM_RECOVERY_LAUNCH_STDOUT={0}' -f $launch.stdout)
  Write-Host ('KRM_RECOVERY_LAUNCH_STDERR={0}' -f $launch.stderr)
  if ($launch.exit_code -ne 0) { throw 'KRM_RECOVERY_LAUNCH_FAILED' }
  $after = Get-Snapshot
  foreach ($name in @('login','char','map')) {
    if ($after.counts[$name] -ne 1 -or @($after.native_port_owners[$name]).Count -ne 1 -or
        $after.native_port_owners[$name][0] -ne $after.pids[$name] -or
        $after.processes[$name].in_any_job -ne $false) { throw 'KRM_RECOVERY_PARTIAL_OR_JOB_OWNED_START' }
  }
  Write-GovernanceJsonStdout $after
  exit 0
}
# KNOWN_BUGGY_OLD_RUNTIME_RETIREMENT. The caller (native-candidate-amendment.mjs)
# decides eligibility; this action re-proves the exact process identity at the
# termination boundary and terminates that one PID only. It never targets
# login/char and never starts anything.
if ($Action -eq 'retire-known-buggy-map') {
  $mapPath = Join-Path $native 'map-server.exe'
  $maps = @(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  if ($TargetPid -le 0 -or $maps.Count -ne 1 -or [int]$maps[0].ProcessId -ne $TargetPid) { throw 'RETIRE_TARGET_PID_MISMATCH' }
  if ([string]$maps[0].ExecutablePath -ine $mapPath) { throw 'RETIRE_TARGET_PATH_MISMATCH' }
  $started = ([DateTime]$maps[0].CreationDate).ToUniversalTime()
  if (-not $ExpectedStartUtc -or [Math]::Abs(($started - ([DateTime]::Parse($ExpectedStartUtc)).ToUniversalTime()).TotalMilliseconds) -gt 1) { throw 'RETIRE_TARGET_START_MISMATCH' }
  if (-not $ExpectedSha256 -or (Get-FileHash -LiteralPath $mapPath -Algorithm SHA256).Hash -ne $ExpectedSha256.ToUpperInvariant()) { throw 'RETIRE_TARGET_HASH_MISMATCH' }
  Stop-Process -Id $TargetPid -Force -ErrorAction Stop
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  while ([DateTime]::UtcNow -lt $deadline -and (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue)) { Start-Sleep -Milliseconds 200 }
  if (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue) { throw 'RETIRE_TARGET_STILL_ALIVE' }
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  while ([DateTime]::UtcNow -lt $deadline -and @(Get-NetTCPConnection -State Listen -LocalPort 5122 -ErrorAction SilentlyContinue).Count) { Start-Sleep -Milliseconds 200 }
  if (@(Get-NetTCPConnection -State Listen -LocalPort 5122 -ErrorAction SilentlyContinue).Count) { throw 'RETIRE_MAP_PORT_OCCUPIED' }
  Write-GovernanceJsonStdout ([pscustomobject]@{ retired_pid = $TargetPid; retired_start_utc = $started.ToString('o'); terminated = $true })
  exit 0
}
if ($Action -eq 'stop-remaining') {
  # After a retired map: login/char are stopped by the existing launcher's
  # graceful path. The tracked map entry resolves to no process and is skipped.
  $maps = @(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
  if ($maps.Count -ne 0 -or @(Get-NetTCPConnection -State Listen -LocalPort 5122 -ErrorAction SilentlyContinue).Count) { throw 'MAP_STILL_RUNNING' }
  $tracked = Read-GovernanceJson (Join-Path $runtime 'state.json')
  foreach ($name in @('login','char')) {
    $entry = @($tracked.processes | Where-Object name -eq $name)
    $live = @(Get-CimInstance Win32_Process -Filter "Name='$name-server.exe'")
    if ($entry.Count -ne 1 -or $live.Count -ne 1 -or [int]$live[0].ProcessId -ne [int]$entry[0].id -or
        [string]$live[0].ExecutablePath -ine (Join-Path $native ($name + '-server.exe'))) { throw 'TRACKED_IDENTITY_CHANGED' }
  }
  $Action = 'stop'
} elseif ($Action -eq 'stop') {
  $before = Get-Snapshot
  if (-not $before.pass -or -not $before.procdump_receipt) { throw 'PRESTOP_RUNTIME_INVALID' }
  if ($script:g108OriginalRuntime) {
    if ($Owner -ceq 'HUNT_SETTINGS_V3_COMBAT_SUPPLY_REFACTOR_V1' -and
        ($before.dashboard_pid -ne $script:g108OriginalRuntime.dashboard_pid -or
         $before.database_pid -ne $script:g108OriginalRuntime.database_pid)) { throw 'KRM_HUNT_PRESTOP_DEPENDENCY_CHANGED' }
    foreach ($name in @('login','char','map')) {
      $original = $script:g108OriginalRuntime.processes.$name
      $current = $before.processes[$name]
      if ($original.pid -ne $current.pid -or $original.started_at -cne $current.started_at -or
          $original.executable_path -ine $current.executable_path -or $current.in_any_job -ne $false) { throw 'KRM_G108_PRESTOP_GENERATION_CHANGED' }
    }
    if ($before.launcher_pids.Count -ne 0 -or $before.lifecycle_lock_present) { throw 'KRM_G108_PRESTOP_LIFECYCLE_CHANGED' }
  }
  # Require the tracked state path to prevent the launcher's force-stop fallback.
  $tracked = Read-GovernanceJson (Join-Path $runtime 'state.json')
  if (@($tracked.processes).Count -ne 3) { throw 'TRACKED_RUNTIME_REQUIRED' }
  foreach ($name in @('login','char','map')) {
    $entry = @($tracked.processes | Where-Object name -eq $name)
    if ($entry.Count -ne 1 -or $entry[0].id -ne $before.pids[$name] -or
        [string]$entry[0].path -ine (Join-Path $native ($name+'-server.exe'))) { throw 'TRACKED_IDENTITY_CHANGED' }
  }
} else {
  $all = @(Get-CimInstance Win32_Process | Where-Object Name -in @('login-server.exe','char-server.exe','map-server.exe'))
  $ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -in @(6901,6122,5122))
  if ($all.Count -ne 0 -or $ports.Count -ne 0 -or (-not $script:huntBoot -and (Test-Path -LiteralPath (Join-Path $runtime 'state.json')))) { throw 'SECOND_STACK_FORBIDDEN' }
  $snapshot=Get-Snapshot
  if ($snapshot.openkore_runtime_count -ne 0 -or (-not $script:huntBoot -and $snapshot.dashboard_pid -le 0) -or $snapshot.database_pid -le 0) { throw 'PRESTART_DEPENDENCY_CHANGED' }
  if ($script:huntBoot.database_pid -and ($snapshot.database_pid -ne $script:huntBoot.database_pid -or
      $snapshot.services.database.started_at -cne $script:huntBoot.database_started_at)) { throw 'KRM_HUNT_POSTCOPY_DATABASE_CHANGED' }
}
# Existing Production procedure owns graceful stop, lifecycle lock, configured
# environment, guard and exactly one replacement. No replacement runtime engine.
$launcherAction = $Action
if ($script:huntBoot -and $Action -ceq 'start' -and (Test-Path -LiteralPath (Join-Path $runtime 'state.json'))) {
  # Legacy launcher state alone permits a leading UTF-8 BOM. Governance stays strict.
  $bytes = [IO.File]::ReadAllBytes((Join-Path $runtime 'state.json'))
  $offset = 0
  if ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191) { $offset = 3 }
  $decoder = New-Object Text.UTF8Encoding($false,$true)
  $tracked = $decoder.GetString($bytes,$offset,$bytes.Length-$offset) | ConvertFrom-Json -ErrorAction Stop
  if (-not $tracked -or @($tracked.processes).Count -ne 3 -or
      @($tracked.processes.name | Sort-Object -Unique).Count -ne 3) { throw 'KRM_HUNT_BOOT_TRACKED_STATE_INVALID' }
  foreach ($entry in @($tracked.processes)) {
    if ($entry.name -cnotin @('login','char','map') -or
        $entry.path -ine (Join-Path $runtime ('rathena/'+$entry.name+'-server.exe')) -or
        $entry.id -isnot [ValueType] -or [double]$entry.id -ne [int]$entry.id) { throw 'KRM_HUNT_BOOT_TRACKED_STATE_INVALID' }
    if ([int]$entry.id -le 0 -or (Get-Process -Id ([int]$entry.id) -ErrorAction SilentlyContinue)) { throw 'KRM_HUNT_BOOT_STALE_PID_REUSED' }
  }
  $launcherAction = 'restart'
}
$launch = Invoke-BoundedLauncher $launcher $launcherAction (Join-Path $runtime 'logs')
if ($launch.exit_code -ne 0) { throw 'EXISTING_LIFECYCLE_FAILED' }
if ($Action -ceq 'start') {
  $after = Get-Snapshot
  foreach ($name in @('login','char','map')) {
    if ($after.counts[$name] -ne 1 -or $after.processes[$name].in_any_job -ne $false -or
        @($after.native_port_owners[$name]).Count -ne 1 -or $after.native_port_owners[$name][0] -ne $after.pids[$name]) {
      throw ('KRM_ORDINARY_START_IDENTITY_UNPROVEN_'+$name)
    }
  }
  $lease=Read-GovernanceJson (Join-Path $runtime 'production-deployment-lease/lease.json')
  $proofSuffix = if ($script:krmAbort) { '/abort/authority' } else { '/authority' }
  if ($script:g108HubCorrection) {
    if ($script:krmAbort -or [string]$lease.transaction_id -cne 'G108_NATIVE_20261005_ed57c4af_0695955e_0014a0b2' -or
        [string]$script:g108HubCorrection.directory -cne 'recovery/g108-hub-config-v1' -or
        [string]$script:g108HubCorrection.effective_config_identity -cnotmatch '^[A-Fa-f0-9]{64}$') { throw 'KRM_G108_HUB_OWNERSHIP_PATH' }
    $proofSuffix = '/recovery/g108-hub-config-v1'
  }
  $proofRoot=Join-Path $runtime ('krm-transactions/'+$lease.transaction_id+$proofSuffix)
  New-Item -ItemType Directory -Force -Path $proofRoot | Out-Null
  $startProof = @{
    schema_version='krm-start-ownership-v1';role='native';transaction_id=$lease.transaction_id;
    lease_id=$lease.lease_id;fencing_generation=$lease.fencing_generation;bundle_sha256=$lease.bundle_sha256;
    config_identity_sha256=$lease.config_identity_sha256;launcher=$launch.job_independence;
    services=$after.processes;launcher_script=@{path=$launcher;sha256=(Get-FileHash -LiteralPath $launcher -Algorithm SHA256).Hash};
    observed_at=[DateTime]::UtcNow.ToString('o')}
  if ($script:g108HubCorrection) { $startProof.effective_config_identity=$script:g108HubCorrection.effective_config_identity }
  Write-LaunchEvidence (Join-Path $proofRoot 'native-start-ownership.json') $startProof
}
if ($Action -eq 'stop') {
  $left = @(Get-CimInstance Win32_Process | Where-Object Name -in @('login-server.exe','char-server.exe','map-server.exe'))
  $ports = @(Get-NetTCPConnection -State Listen | Where-Object LocalPort -in @(6901,6122,5122))
  if ($left.Count -or $ports.Count) { throw 'OLD_RUNTIME_NOT_STOPPED' }
}
