[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('snapshot','stop','start','recover','retire-known-buggy-map','stop-remaining')][string]$Action,
  [Parameter(Mandatory=$true)][string]$ProductionRoot,
  [string]$Owner, [string]$LeaseId,
  # retire-known-buggy-map only: exact pinned identity of the hung pre-fix map.
  [int]$TargetPid = 0, [string]$ExpectedSha256, [string]$ExpectedStartUtc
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
# Recovery alone uses the isolated-proven CIM worker outside caller jobs.
# Other lifecycle paths retain their existing launcher and stdio semantics.
function Invoke-BoundedLauncher([string]$Launcher, [string]$LauncherAction, [string]$LogRoot, [int]$TimeoutSeconds = 150, [bool]$MonitorRecovery = $false) {
  New-Item -ItemType Directory -Force -Path $LogRoot | Out-Null
  $stamp = [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
  $out = Join-Path $LogRoot ('native-adapter-{0}-{1}.out.log' -f $LauncherAction, $stamp)
  $err = Join-Path $LogRoot ('native-adapter-{0}-{1}.err.log' -f $LauncherAction, $stamp)
  $shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $args = @('-NoProfile','-ExecutionPolicy','Bypass','-File',$Launcher,'-Action',$LauncherAction)
  if ($MonitorRecovery) {
    $process = Start-CimDetachedLauncher -FilePath $shell -ArgumentList $args -WorkingDirectory (Get-Location).Path -StandardOutput $out -StandardError $err
  } else {
    $process = Start-Process -FilePath $shell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"' + $Launcher + '"'),'-Action',$LauncherAction) -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
    $null = $process.Handle
  }
  $callerInJob = Test-ProcessInAnyJob $PID
  $launcherInJob = $(try { Test-ProcessInAnyJob $process.Id } catch { $null })
  Write-Host ('KRM_LAUNCHER_PID={0}' -f $process.Id)
  Write-Host ('KRM_LAUNCHER_CALLER_IN_JOB={0}' -f $callerInJob)
  Write-Host ('KRM_LAUNCHER_IN_JOB={0}' -f $launcherInJob)
  if ($MonitorRecovery -and $launcherInJob -ne $false) { try { $process.Kill() } catch {}; throw 'KRM_LAUNCHER_JOB_BREAKAWAY_FAILED' }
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
  } elseif (-not $process.WaitForExit($TimeoutSeconds * 1000)) { throw 'LAUNCHER_TIMEOUT' }
  foreach ($log in @($out, $err)) {
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 40 -Encoding UTF8 | ForEach-Object { Write-Host $_ } }
  }
  $result=[pscustomobject]@{ exit_code = $process.ExitCode; stdout = $out; stderr = $err; launcher_pid = $process.Id; caller_in_job = $callerInJob; launcher_in_job = $launcherInJob; job_independence=$(if($MonitorRecovery){$process.Evidence}else{$null}) }
  $process.Close()
  return $result
}

# Durable evidence that the started services are outside every job the caller
# belongs to; the snapshot contract itself is unchanged.
function Write-NativeJobMembership([object]$Snapshot) {
  foreach ($name in @('login','char','map')) {
    $servicePid = [int]$Snapshot.pids[$name]
    $membership = $(try { Test-ProcessInAnyJob $servicePid } catch { $null })
    Write-Host ('KRM_NATIVE_JOB_MEMBERSHIP_{0}={1}:{2}' -f $name.ToUpperInvariant(), $servicePid, $membership)
  }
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
  $launchers = @($all | Where-Object { $_.Name -match '^(powershell|pwsh)\.exe$' -and
    ($_.CommandLine -match 'map-launcher\.ps1' -or ($_.CommandLine -match 'ro-stack\.ps1' -and $_.CommandLine -match '(?i)(-Action\s+|"-Action"\s+")(start|restart|stop)')) } |
    Select-Object -ExpandProperty ProcessId)
  $recoveryActors = @($all | Where-Object { $_.Name -eq 'node.exe' -and
    $_.CommandLine -match 'krm-release-executor\.mjs' -and $_.CommandLine -match '--action\s+(recover-runtime|apply|upgrade|resume|rollover)' } | Select-Object -ExpandProperty ProcessId)
  $mapTask=Get-ScheduledTask -TaskName 'GhostIslandRO-CanonicalMap' -ErrorAction Stop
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
    recovery_actor_pids=@($recoveryActors | ForEach-Object { [int]$_ }); canonical_map_task_state=[string]$mapTask.State;
    launcher_pids=@($launchers | ForEach-Object { [int]$_ }); lifecycle_lock_present=[bool](Test-Path -LiteralPath (Join-Path $runtime 'lifecycle.lock'));
    openkore_runtime_count=$openkore;
    dashboard_pid= $(if($dashboard.Count -eq 1){$dashboard[0]}else{0}); database_pid=$(if($db.Count -eq 1){$db[0]}else{0});
    procdump_receipt=$capture; procdump_process_identity=$identity; procdump_account=$dumpAccount; measured_at=[DateTime]::UtcNow.ToString('o')}
}

# Lease identity is exact: explicit UTF-8 JSON and ordinal comparison. Unicode
# owner names are compared as written, with no case folding or normalization.
function Assert-NativeLeaseOwned([string]$RuntimeRoot, [string]$Owner, [string]$LeaseId) {
  $lease = Read-GovernanceJson (Join-Path $RuntimeRoot 'production-deployment-lease\lease.json')
  if ([string]$lease.promotion_mode -ceq 'CI824_KRM_GOVERNED_SUCCESSOR_V1') {
    $ordinal = [StringComparison]::Ordinal
    if ($Action -cnotin @('stop','start','recover') -or [string]::IsNullOrEmpty($Owner) -or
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
      if (-not $process.WaitForExit(30000)) { $process.Kill(); throw 'KRM_NATIVE_GATE_TIMEOUT' }
      if ($process.ExitCode -ne 0) { throw 'KRM_NATIVE_GATE_FAILED' }
      if (-not $stdoutTask.Wait(1000) -or -not $stderrTask.Wait(1000)) { throw 'KRM_NATIVE_GATE_OUTPUT_TIMEOUT' }
      try { $gate = $stdoutTask.Result | ConvertFrom-Json -ErrorAction Stop } catch { throw 'KRM_NATIVE_GATE_INVALID' }
    } finally { $process.Dispose() }
    if ($gate.eligible -isnot [bool] -or $gate.eligible -ne $true) { throw 'KRM_NATIVE_GATE_INELIGIBLE' }
    return
  }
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

if ($Action -eq 'snapshot') { Write-GovernanceJsonStdout (Get-Snapshot); exit 0 }
Assert-NativeLeaseOwned $runtime $Owner $LeaseId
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
        $after.native_port_owners[$name][0] -ne $after.pids[$name]) { throw 'KRM_RECOVERY_PARTIAL_START' }
  }
  Write-NativeJobMembership $after
  foreach ($name in @('login','char','map')) {
    if ($after.processes[$name].in_any_job -ne $false) { throw ('KRM_NATIVE_JOB_INDEPENDENCE_UNPROVEN_'+$name) }
  }
  $lease=Read-GovernanceJson (Join-Path $runtime 'production-deployment-lease\lease.json')
  $proofPath=Join-Path $runtime ('krm-transactions\'+$lease.transaction_id+'\operational-recovery\job-independence.json')
  Write-LaunchEvidence $proofPath @{transaction_id=$lease.transaction_id;lease_id=$lease.lease_id;fencing_generation=$lease.fencing_generation;
    bundle_sha256=$lease.bundle_sha256;launcher=$launch.job_independence;services=$after.processes;
    launcher_script=@{path=$launcher;sha256=(Get-FileHash -LiteralPath $launcher -Algorithm SHA256).Hash};
    config_identity=$lease.config_identity_sha256;observed_at=[DateTime]::UtcNow.ToString('o')}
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
  if ($all.Count -ne 0 -or $ports.Count -ne 0 -or (Test-Path -LiteralPath (Join-Path $runtime 'state.json'))) { throw 'SECOND_STACK_FORBIDDEN' }
  $snapshot=Get-Snapshot
  if ($snapshot.openkore_runtime_count -ne 0 -or $snapshot.dashboard_pid -le 0 -or $snapshot.database_pid -le 0) { throw 'PRESTART_DEPENDENCY_CHANGED' }
}
# Existing Production procedure owns graceful stop, lifecycle lock, configured
# environment, guard and exactly one replacement. No replacement runtime engine.
$launch = Invoke-BoundedLauncher $launcher $Action (Join-Path $runtime 'logs')
if ($launch.exit_code -ne 0) { throw 'EXISTING_LIFECYCLE_FAILED' }
if ($Action -eq 'stop') {
  $left = @(Get-CimInstance Win32_Process | Where-Object Name -in @('login-server.exe','char-server.exe','map-server.exe'))
  $ports = @(Get-NetTCPConnection -State Listen | Where-Object LocalPort -in @(6901,6122,5122))
  if ($left.Count -or $ports.Count) { throw 'OLD_RUNTIME_NOT_STOPPED' }
}
