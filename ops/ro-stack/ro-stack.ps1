[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet('setup', 'start', 'stop', 'restart', 'health', 'probe', 'guard', 'inventory', 'clear-stale-lock', 'itemdb-identity')]
  [string]$Action,
  [string]$DatabaseRootPassword = $env:RO_DB_ROOT_PASSWORD,
  [switch]$StopDatabase,
  [switch]$ReinitializeSlot,
  [string]$Reason,
  [string]$ApprovedBy
)

$ErrorActionPreference = 'Stop'
$scriptRoot = $PSScriptRoot
$projectRoot = (Resolve-Path (Join-Path $scriptRoot '..\..')).Path
$config = Import-PowerShellDataFile -LiteralPath (Join-Path $scriptRoot 'stack.config.psd1')
$runtimeRoot = Join-Path $projectRoot '.local\ro-stack'
$rathenaRoot = Join-Path $runtimeRoot 'rathena'
$openkoreRoot = Join-Path $runtimeRoot 'openkore'
$logsRoot = Join-Path $runtimeRoot 'logs'
$statePath = Join-Path $runtimeRoot 'state.json'
$secretsPath = Join-Path $runtimeRoot 'secrets.json'
$lockPath = Join-Path $runtimeRoot 'lifecycle.lock'
$resultPath = Join-Path $runtimeRoot 'ro-stack-result.json'

# G8L-211 I-41 item_db guard (design 3.4). The libraries only define functions; they load for the actions that use them, so
# read-only actions such as clear-stale-lock keep working from a lone ro-stack.ps1 copy.
if ($Action -in @('start', 'stop', 'restart', 'setup', 'itemdb-identity')) {
  . (Join-Path $scriptRoot 'io-failure.lib.ps1')
}
if ($Action -in @('start', 'restart', 'setup', 'itemdb-identity')) {
  . (Join-Path $scriptRoot 'itemdb-guard.lib.ps1')
}
$script:StackRunId = [guid]::NewGuid().ToString('N')
$script:StackWarnings = [Collections.Generic.List[string]]::new()

function Find-MariaDbClient {
  $candidate = Get-ChildItem 'C:\Program Files\MariaDB *\bin\mariadb.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1 -ExpandProperty FullName
  if (-not $candidate) { throw 'MariaDB Client was not found. Install MariaDB Server first.' }
  return $candidate
}

function Find-MSBuild {
  $vswhere = 'C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe'
  if (-not (Test-Path $vswhere)) { throw 'Visual Studio Build Tools was not found.' }
  $candidate = & $vswhere -latest -products * -requires Microsoft.Component.MSBuild -find 'MSBuild\**\Bin\MSBuild.exe' |
    Select-Object -First 1
  if (-not $candidate) { throw 'MSBuild is missing from Visual Studio Build Tools.' }
  return $candidate
}

function New-RandomSecret {
  param([int]$ByteCount = 24)
  $bytes = New-Object byte[] $ByteCount
  $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
  } finally {
    $generator.Dispose()
  }
  return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

function Get-Secrets {
  if (-not (Test-Path $secretsPath)) { throw 'Run setup first. Local secrets were not found.' }
  return Get-Content $secretsPath -Raw | ConvertFrom-Json
}

function Invoke-MariaDb {
  param(
    [Parameter(Mandatory = $true)][string]$Password,
    [Parameter(Mandatory = $true)][string]$Sql,
    [string]$Database
  )
  # Design 2.0.5: only the port frozen at the setup gate is ever used; a config that moved afterwards stops here with 0 statements.
  $target = $script:SetupTarget
  if ($null -eq $target) { throw 'SETUP_TARGET_MISSING' }
  if ([int]$config.MariaDbPort -ne [int]$target.MariaDbPort) { throw 'SETUP_TARGET_CHANGED' }
  $client = Find-MariaDbClient
  $previousPassword = $env:MYSQL_PWD
  $env:MYSQL_PWD = $Password
  try {
    # --no-defaults keeps option files from changing the connection target.
    $arguments = @('--no-defaults', '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$target.MariaDbPort, '-u', 'root', '-N', '-e', $Sql)
    if ($Database) { $arguments = @('--no-defaults', '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$target.MariaDbPort, '-u', 'root', '-N', $Database, '-e', $Sql) }
    & $client @arguments
    if ($LASTEXITCODE -ne 0) { throw "MariaDB command failed with exit code $LASTEXITCODE." }
  } finally {
    $env:MYSQL_PWD = $previousPassword
  }
}

function Checkout-PinnedRepository {
  param([string]$Url, [string]$Commit, [string]$Destination)
  if (Test-Path (Join-Path $Destination '.git')) {
    $currentCommit = git -C $Destination rev-parse HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and ([string]$currentCommit).Trim() -eq $Commit) { return }
  }
  if (-not (Test-Path (Join-Path $Destination '.git'))) {
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    git -C $Destination init --quiet
    git -C $Destination remote add origin $Url
  }
  git -C $Destination fetch --depth 1 origin $Commit
  if ($LASTEXITCODE -ne 0) { throw "Could not fetch pinned commit $Commit." }
  git -C $Destination checkout --force --detach $Commit
  if ($LASTEXITCODE -ne 0) { throw "Could not check out pinned commit $Commit." }
}

function Expand-Template {
  param([string]$TemplateName, [string]$Destination, [object]$Secrets)
  # Targets come from the snapshot frozen at the setup gate (design 2.0.5), never from the live config.
  $target = $script:SetupTarget
  if ($null -eq $target) { throw 'SETUP_TARGET_MISSING' }
  $content = Get-Content (Join-Path $scriptRoot "templates\$TemplateName") -Raw
  $content = $content.Replace('{{DB_PORT}}', [string]$target.MariaDbPort)
  $content = $content.Replace('{{LOGIN_PORT}}', [string]$target.LoginPort)
  $content = $content.Replace('{{CHARACTER_PORT}}', [string]$target.CharacterPort)
  $content = $content.Replace('{{MAP_PORT}}', [string]$target.MapPort)
  $content = $content.Replace('{{DB_USER}}', [string]$target.DatabaseUser)
  $content = $content.Replace('{{DB_PASSWORD}}', [string]$Secrets.databasePassword)
  $content = $content.Replace('{{MAIN_DATABASE}}', [string]$target.MainDatabase)
  $content = $content.Replace('{{LOG_DATABASE}}', [string]$target.LogDatabase)
  $content = $content.Replace('{{INTER_USER}}', [string]$Secrets.interServerUser)
  $content = $content.Replace('{{INTER_PASSWORD}}', [string]$Secrets.interServerPassword)
  [IO.File]::WriteAllText($Destination, $content, [Text.UTF8Encoding]::new($false))
}

function Wait-LogText {
  param([string]$Path, [string]$Text, [int]$Seconds = 45)
  $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ((Test-Path $Path) -and (Select-String -Path $Path -SimpleMatch $Text -Quiet)) { return }
    Start-Sleep -Milliseconds 500
  }
  throw "Service startup timed out: $Text"
}

function Test-TcpPort {
  param([int]$Port, [int]$TimeoutMilliseconds = 1000)
  $client = New-Object Net.Sockets.TcpClient
  try {
    $connect = $client.ConnectAsync('127.0.0.1', $Port)
    return ($connect.Wait($TimeoutMilliseconds) -and $client.Connected)
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Get-TrackedProcess {
  param([object]$Entry, [long]$StartedAt = 0)
  if (-not ([string]$Entry.path).StartsWith($runtimeRoot, [StringComparison]::OrdinalIgnoreCase)) { return $null }
  if (-not (Test-Path -LiteralPath ([string]$Entry.path))) { return $null }
  $process = Get-Process -Id ([int]$Entry.id) -ErrorAction SilentlyContinue
  if (-not $process) { return $null }
  $expectedName = [IO.Path]::GetFileNameWithoutExtension([string]$Entry.path)
  if ($process.ProcessName -ne $expectedName) { return $null }
  if ($StartedAt -gt 0) {
    $processStartedAt = ([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds()
    if ($processStartedAt -lt ($StartedAt - 10000)) { return $null }
  }
  return $process
}

function Stop-TrackedProcesses {
  if (-not (Test-Path $statePath)) { return }
  $state = Get-Content $statePath -Raw | ConvertFrom-Json
  # Safe stop order: map (5122) -> char (6122) -> login (6901), so downstream
  # servers disconnect before their upstream. Any other tracked entry is
  # stopped afterwards. Each stop waits for clean exit and port release.
  $shutdownOrder = @('map', 'char', 'login')
  $entries = @($state.processes)
  $ordered = @()
  foreach ($name in $shutdownOrder) {
    $ordered += @($entries | Where-Object { $_.name -eq $name })
  }
  $ordered += @($entries | Where-Object { $_.name -notin $shutdownOrder })
  foreach ($entry in $ordered) {
    $process = Get-TrackedProcess $entry ([long]$state.startedAt)
    # G8L-211 I-41 (design 3.4): a map whose item_db verdict never passed (itemdb_ok=false) may have loaded dummy items; it is
    # force-stopped, never given the graceful shutdown that saves characters. Older records without the field stay graceful.
    if ($process -and $entry.name -eq 'map' -and $entry.itemdb_ok -eq $false) {
      Stop-Process -Id $process.Id -Force
      $deadline = [DateTime]::UtcNow.AddSeconds(10)
      while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 200
      }
      if (Get-Process -Id $process.Id -ErrorAction SilentlyContinue) {
        throw ('FORCED_STOP_TIMEOUT name={0} pid={1}' -f $entry.name, $process.Id)
      }
      if ($config.MapPort -and @(Get-NetTCPConnection -State Listen -LocalPort $config.MapPort -ErrorAction SilentlyContinue).Count -ne 0) {
        throw ('FORCED_STOP_PORT_OCCUPIED name={0} port={1}' -f $entry.name, $config.MapPort)
      }
      Write-Host ('FORCED_STOP_CONFIRMED name={0} pid={1} port={2} reason=itemdb_not_validated' -f $entry.name, $process.Id, $config.MapPort)
      continue
    }
    if ($process) {
      $helper = Join-Path $scriptRoot 'graceful-console-signal.ps1'
      if (-not (Test-Path -LiteralPath $helper)) { throw 'GRACEFUL_SHUTDOWN_HELPER_MISSING' }
      $signalOut = Join-Path $logsRoot ('graceful-signal-{0}-{1}.out.log' -f $entry.name, $process.Id)
      $signalErr = Join-Path $logsRoot ('graceful-signal-{0}-{1}.err.log' -f $entry.name, $process.Id)
      $signalArgs = @{
        FilePath = (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe')
        ArgumentList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
          ('"{0}"' -f $helper), '-TargetPid', [string]$process.Id,
          '-ExpectedPath', ('"{0}"' -f [string]$entry.path))
        WindowStyle = 'Hidden'
        RedirectStandardOutput = $signalOut
        RedirectStandardError = $signalErr
        Wait = $true
        PassThru = $true
      }
      $signal = Start-Process @signalArgs
      if ($signal.ExitCode -ne 0) {
        throw ('GRACEFUL_SHUTDOWN_SIGNAL_FAILED name={0} pid={1}' -f $entry.name, $process.Id)
      }
      $timeout = if ($entry.name -eq 'map') { 40 } else { 20 }
      $deadline = [DateTime]::UtcNow.AddSeconds($timeout)
      while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 200
      }
      if (Get-Process -Id $process.Id -ErrorAction SilentlyContinue) {
        throw ('GRACEFUL_SHUTDOWN_TIMEOUT name={0} pid={1}' -f $entry.name, $process.Id)
      }
      $port = switch ($entry.name) {
        'map' { $config.MapPort }
        'char' { $config.CharacterPort }
        'login' { $config.LoginPort }
      }
      if ($port -and @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue).Count -ne 0) {
        throw ('GRACEFUL_SHUTDOWN_PORT_OCCUPIED name={0} port={1}' -f $entry.name, $port)
      }
      Write-Host ('GRACEFUL_SHUTDOWN_CONFIRMED name={0} pid={1} port={2}' -f $entry.name, $process.Id, $port)
    }
  }
  Remove-Item -LiteralPath $statePath -Force
}

# Stateless stop fallback. When state.json is absent (lost or never written),
# a canonical stop must still be possible without guessing. Identify exactly
# one listener per canonical production port, verify its image name AND its
# exact canonical ExecutablePath, then stop. Any ambiguity aborts (fail-closed).
function Get-CanonicalPortHolder {
  param([int]$Port, [string]$FileName)
  $conns = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
  if ($conns.Count -eq 0) { return [pscustomobject]@{ ok = $false; reason = 'listener_count_0' } }
  if ($conns.Count -gt 1) { return [pscustomobject]@{ ok = $false; reason = "listener_count_$($conns.Count)" } }
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conns[0].OwningProcess)" -ErrorAction SilentlyContinue
  if (-not $proc) { return [pscustomobject]@{ ok = $false; reason = 'process_missing' } }
  $expected = Join-Path $rathenaRoot $FileName
  if ($proc.Name -ne $FileName) { return [pscustomobject]@{ ok = $false; reason = 'name_mismatch' } }
  if ([string]$proc.ExecutablePath -ine $expected) { return [pscustomobject]@{ ok = $false; reason = 'path_mismatch' } }
  return [pscustomobject]@{ ok = $true; pid = [int]$proc.ProcessId; name = $FileName; path = $proc.ExecutablePath; port = $Port }
}

function Stop-CanonicalPortHolders {
  $spec = @(
    @{ file = 'map-server.exe'; port = $config.MapPort },
    @{ file = 'char-server.exe'; port = $config.CharacterPort },
    @{ file = 'login-server.exe'; port = $config.LoginPort }
  )
  $targets = @()
  foreach ($s in $spec) {
    $holder = Get-CanonicalPortHolder -Port $s.port -FileName $s.file
    if ($holder.ok) { $targets += $holder }
    elseif ($holder.reason -ne 'listener_count_0') { throw "STATELESS_STOP_ABORT $($s.file) port=$($s.port) reason=$($holder.reason)" }
  }
  if ($targets.Count -eq 0) { Write-Host 'STATELESS_STOP_NO_TARGETS'; return }
  foreach ($t in $targets) {
    Write-Host "STATELESS_STOP pid=$($t.pid) name=$($t.name) port=$($t.port) path=$($t.path)"
    Stop-Process -Id $t.pid -Force
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    while ([DateTime]::UtcNow -lt $deadline) {
      if (-not (Get-Process -Id $t.pid -ErrorAction SilentlyContinue)) { break }
      Start-Sleep -Milliseconds 200
    }
  }
}

# Lifecycle safety primitives (C3 / SERVER OPS CONTROL PLANE).
# Readiness deliberately mirrors Get-Probe: process + port + database signals,
# so "already running" cannot be satisfied by a half-started stack.
function Get-StackReadiness {
  $checks = [ordered]@{}
  $service = Get-Service -Name $config.MariaDbService -ErrorAction SilentlyContinue
  $checks.databaseService = [bool]($service -and $service.Status -eq 'Running')
  $checks.databasePort = Test-TcpPort $config.MariaDbPort
  $checks.loginPort = Test-TcpPort $config.LoginPort
  $checks.characterPort = Test-TcpPort $config.CharacterPort
  $checks.mapPort = Test-TcpPort $config.MapPort
  $checks.trackedProcesses = $false
  if (Test-Path $statePath) {
    $state = Get-Content $statePath -Raw | ConvertFrom-Json
    $tracked = @($state.processes)
    $validCount = @($tracked | Where-Object { Get-TrackedProcess $_ ([long]$state.startedAt) }).Count
    $checks.trackedProcesses = ($tracked.Count -eq 3 -and $validCount -eq 3)
  }
  $healthy = $checks.databaseService -and $checks.databasePort -and $checks.loginPort -and $checks.characterPort -and $checks.mapPort -and $checks.trackedProcesses
  return [pscustomobject]@{ checks = $checks; healthy = $healthy }
}

# Single lifecycle lock. STARTING / STOPPING / RESTARTING are mutually exclusive.
# A lock whose owner PID is dead is treated as stale and taken over.
function Enter-LifecycleLock {
  param([Parameter(Mandatory = $true)][string]$Mode)
  New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
  if (Test-Path $lockPath) {
    # G8L-211 I-41 (design 3.4): restart-map and the item_db guard writers hold this file open (FileShare None). A held file is
    # never removed or rewritten here. A file that vanished after Test-Path counts as no lock; anything else is a busy lock.
    $probe = $null
    try {
      $probe = [IO.File]::Open($lockPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None)
    } catch {
      # One plain catch plus the classifier: sibling typed catch clauses mis-match under Windows PowerShell 5.1 (io-failure.lib.ps1).
      if ((Get-IoFailureKind $_).kind -cne 'NOTFOUND') {
        Write-Host 'LIFECYCLE_BUSY reason=held_by_handle'
        exit 3
      }
    } finally {
      if ($probe) { $probe.Dispose() }
    }
    $existing = $null
    try { $existing = Get-Content $lockPath -Raw | ConvertFrom-Json } catch {}
    $ownerAlive = $false
    if ($existing -and $existing.pid) {
      $ownerAlive = [bool](Get-Process -Id ([int]$existing.pid) -ErrorAction SilentlyContinue)
    }
    if ($ownerAlive) {
      Write-Host "LIFECYCLE_BUSY mode=$([string]$existing.mode) pid=$([int]$existing.pid)"
      exit 3
    }
    Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue
  }
  try {
    [pscustomobject]@{
      mode      = $Mode
      pid       = $PID
      startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    } | ConvertTo-Json | Set-Content -LiteralPath $lockPath -Encoding utf8
  } catch {
    # The file was taken between the check and the write (a sharing violation or another IO error): the lock is busy.
    if ((Get-IoFailureKind $_).kind -cin @('SHARING', 'IO')) {
      Write-Host 'LIFECYCLE_BUSY reason=held_by_handle'
      exit 3
    }
    throw
  }
}

function Exit-LifecycleLock {
  Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue
}

# Standalone stale-lock cleanup. Deletes lifecycle.lock only when it is empty,
# invalid JSON or its owner pid is dead, and the file can be opened exclusively.
# Live owner -> LIFECYCLE_BUSY (exit 3); file held by another handle -> exit 4.
function Clear-StaleLifecycleLock {
  $evidence = [ordered]@{
    path = $lockPath; existed = $false; size = 0; owner_pid = $null
    owner_alive = $false; action = 'NONE'; deleted = $false
  }
  $code = 0
  if (Test-Path -LiteralPath $lockPath) {
    $evidence.existed = $true
    $text = $null
    $stream = $null
    try {
      $stream = [System.IO.File]::Open($lockPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
      $evidence.size = [int64]$stream.Length
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8, $true, 1024, $true)
      $text = $reader.ReadToEnd()
      $reader.Dispose()
    } catch [System.IO.IOException] {
      $evidence.action = 'LOCKED_BY_OTHER_HANDLE'
      $code = 4
    } finally { if ($stream) { $stream.Dispose() } }
    if ($code -eq 0) {
      $existing = $null
      try { if ($text -and $text.Trim()) { $existing = $text | ConvertFrom-Json } } catch {}
      if ($existing -and $existing.pid) {
        $evidence.owner_pid = [int]$existing.pid
        $evidence.owner_alive = [bool](Get-Process -Id ([int]$existing.pid) -ErrorAction SilentlyContinue)
      }
      if ($evidence.owner_alive) {
        $evidence.action = 'LIFECYCLE_BUSY'
        $code = 3
      } else {
        try {
          Remove-Item -LiteralPath $lockPath -Force -ErrorAction Stop
          $evidence.action = 'DELETED_STALE'
          $evidence.deleted = $true
        } catch {
          $evidence.action = 'DELETE_FAILED'
          $code = 4
        }
      }
    }
  }
  $evidence.exists_after = [bool](Test-Path -LiteralPath $lockPath)
  $evidence | ConvertTo-Json -Compress | Write-Output
  if ($evidence.action -eq 'LIFECYCLE_BUSY') { Write-Host "LIFECYCLE_BUSY pid=$($evidence.owner_pid)" }
  exit $code
}

# Wait until tracked state is gone and all canonical RO ports are released.
function Wait-StackStopped {
  param([int]$TimeoutSeconds = 30)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    $portsFree = -not ((Test-TcpPort $config.LoginPort) -or (Test-TcpPort $config.CharacterPort) -or (Test-TcpPort $config.MapPort))
    if ((-not (Test-Path $statePath)) -and $portsFree) { return $true }
    Start-Sleep -Milliseconds 300
  } while ((Get-Date) -lt $deadline)
  $portsFree = -not ((Test-TcpPort $config.LoginPort) -or (Test-TcpPort $config.CharacterPort) -or (Test-TcpPort $config.MapPort))
  return ((-not (Test-Path $statePath)) -and $portsFree)
}

function Write-StackState {
  param([object[]]$Processes, [long]$StartedAt)
  [pscustomobject]@{ startedAt=$StartedAt; processes=$Processes } |
    ConvertTo-Json -Depth 4 | ForEach-Object { [IO.File]::WriteAllText($statePath, $_, [Text.UTF8Encoding]::new($false)) }
}

# ro-stack-result.json: the outcome of the last start/restart. It belongs to ro-stack (every slot), not to the guard state, and
# demo-watchdog reads it. Written through a pending file so a reader never sees half a document.
function Write-StackResult {
  param([Parameter(Mandatory = $true)][ValidateSet('OK', 'REFUSED_ITEMDB', 'FAILED')][string]$Outcome, [string]$Code, [string]$Key)
  try {
    $document = [ordered]@{
      run_id   = $script:StackRunId
      action   = $Action
      utc      = [DateTimeOffset]::UtcNow.ToString('o')
      outcome  = $Outcome
      code     = $Code
      key      = $Key
      warnings = @($script:StackWarnings)
    }
    New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
    $pending = $resultPath + '.pending'
    [IO.File]::WriteAllText($pending, ($document | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath $pending -Destination $resultPath -Force
  } catch {
    Write-Host ('RO_STACK_RESULT_WRITE_FAILED {0}' -f $_.Exception.Message)
  }
}

# item_db refusals are the errors the guard throws (MAP_ITEMDB_*, ITEMDB_*, MAP_LAUNCH_*); anything else stays an ordinary failure.
function Get-StackItemDbRefusal {
  param($ErrorRecord)
  $message = [string]$ErrorRecord.Exception.Message
  if ($message -notmatch '^(MAP_ITEMDB_|ITEMDB_|MAP_LAUNCH_)') { return $null }
  $data = $ErrorRecord.Exception.Data
  if ($data.Contains('itemdb_warnings')) { foreach ($warning in @($data['itemdb_warnings'])) { $script:StackWarnings.Add([string]$warning) } }
  $key = $null
  if ($data.Contains('itemdb_key')) { $key = [string]$data['itemdb_key'] }
  return [pscustomobject]@{ code = ($message -split ':|\|', 2)[0]; key = $key; message = $message }
}

function Get-StackErrorCode {
  param($ErrorRecord)
  $match = [regex]::Match([string]$ErrorRecord.Exception.Message, '^[A-Z][A-Z0-9_]{2,}')
  if ($match.Success) { return $match.Value }
  return 'ERROR'
}

# G8L-211 I-41 (design 2.0.5, 3.8): the setup gate. Nothing below runs before Assert-SetupAllowed passes, and every DB, service and
# port value setup uses afterwards comes from the snapshot it freezes. A refusal writes nothing and starts no git, build, SQL or service.
function Get-SetupReinitHashes {
  $exeSha = 'ABSENT'
  $exePath = Join-Path $rathenaRoot 'map-server.exe'
  if ([IO.File]::Exists($exePath)) { $exeSha = (Get-FileHash -LiteralPath $exePath -Algorithm SHA256).Hash }
  $chainSha = 'UNAVAILABLE'
  try { $chainSha = [string](Get-MapItemDbChain -RathenaRoot $rathenaRoot).chain_sha256 } catch { $chainSha = 'UNAVAILABLE:' + $_.Exception.GetType().Name }
  $guardSha = 'UNAVAILABLE'
  try { $guardSha = [string](Get-MapItemDbGuardConf -RathenaRoot $rathenaRoot).guard_conf_sha256 } catch { $guardSha = 'UNAVAILABLE:' + $_.Exception.GetType().Name }
  return [pscustomobject]@{ exe_sha256 = $exeSha; chain_sha256 = $chainSha; guard_conf_sha256 = $guardSha }
}

function Test-SetupMapRunning {
  if (Test-Path $statePath) {
    $recorded = Get-Content $statePath -Raw | ConvertFrom-Json
    foreach ($entry in @($recorded.processes | Where-Object { $_.name -eq 'map' })) {
      if (Get-TrackedProcess $entry ([long]$recorded.startedAt)) { return $true }
    }
  }
  return [bool](Test-TcpPort ([int]$script:SetupTarget.MapPort))
}

function Setup-Stack {
  $script:SetupTarget = New-SetupTargetSnapshot -Config $config
  try {
    Assert-SetupAllowed -Snapshot $script:SetupTarget -ProjectRoot $projectRoot -RathenaRoot $rathenaRoot -TemplateRoot (Join-Path $scriptRoot 'templates') | Out-Null
  } catch {
    if ($_.Exception.Message -like 'SETUP_REFUSED_PRODUCTION*') {
      Write-Host $_.Exception.Message
      exit 5
    }
    throw
  }
  # Allowed (ISOLATED or DEV). A slot that opted in to the guard (policy protected_slot) is only ever rebuilt on purpose.
  $optIn = Get-SlotOptInPolicy $runtimeRoot
  $protectedSlot = [bool]($optIn -and $optIn.protected_slot -eq $true)
  if ($protectedSlot -and -not $ReinitializeSlot) {
    Write-Host ('SETUP_REFUSED_PROTECTED_SLOT root={0} db_port={1}' -f $projectRoot, $script:SetupTarget.MariaDbPort)
    exit 5
  }
  if ($protectedSlot -and ([string]::IsNullOrWhiteSpace($Reason) -or [string]::IsNullOrWhiteSpace($ApprovedBy))) {
    Write-Host ('SETUP_REFUSED_PROTECTED_SLOT reason=reinit_needs_reason_and_approver root={0} db_port={1}' -f $projectRoot, $script:SetupTarget.MariaDbPort)
    exit 5
  }
  if ([string]::IsNullOrWhiteSpace($DatabaseRootPassword)) {
    throw 'Set RO_DB_ROOT_PASSWORD before running setup.'
  }
  if (-not $protectedSlot) {
    Invoke-SetupSteps
    return
  }
  # -ReinitializeSlot on a protected isolated slot (3.8 step 4): both locks for the whole run, the map must be down, and the
  # exe / item_db chain / N1 configuration hashes are audited before and after. No registration or pending is written.
  $lifecycleHandle = $null
  $guardHandle = $null
  $lockExisted = [IO.File]::Exists($lockPath)
  try {
    try {
      $lifecycleHandle = Enter-MapLifecycleLock -Runtime $runtimeRoot
      $guardHandle = Enter-ItemDbGuardExclusive -Runtime $runtimeRoot
    } catch {
      Write-Host $_.Exception.Message
      exit 3
    }
    if (Test-SetupMapRunning) {
      Write-Host ('SETUP_MAP_RUNNING port={0}' -f $script:SetupTarget.MapPort)
      exit 5
    }
    $begin = Get-SetupReinitHashes
    Write-MapItemDbAudit -Runtime $runtimeRoot -Action 'SETUP_REINIT_BEGIN' -Key '' -Data @{
      reason = $Reason; approved_by = $ApprovedBy; exe_sha256 = $begin.exe_sha256; chain_sha256 = $begin.chain_sha256; guard_conf_sha256 = $begin.guard_conf_sha256
    } | Out-Null
    $completed = $false
    try {
      Invoke-SetupSteps
      $completed = $true
    } finally {
      $end = Get-SetupReinitHashes
      Write-MapItemDbAudit -Runtime $runtimeRoot -Action 'SETUP_REINIT_END' -Key '' -Data @{
        reason = $Reason; approved_by = $ApprovedBy; completed = $completed; exe_sha256 = $end.exe_sha256; chain_sha256 = $end.chain_sha256; guard_conf_sha256 = $end.guard_conf_sha256
      } | Out-Null
    }
  } finally {
    Exit-ItemDbGuard -Handle $guardHandle
    Exit-MapLifecycleLock -Handle $lifecycleHandle
    # The lock file only exists because this run created it; never delete one another process owns.
    if ($lifecycleHandle -and -not $lockExisted) { Remove-Item -LiteralPath $lockPath -Force -ErrorAction SilentlyContinue }
  }
}

function Invoke-SetupSteps {
  $target = $script:SetupTarget
  $service = Get-Service -Name $target.MariaDbService -ErrorAction SilentlyContinue
  if (-not $service) { throw "Dedicated MariaDB service $($target.MariaDbService) was not found." }
  if ($service.Status -ne 'Running') { Start-Service $target.MariaDbService }
  New-Item -ItemType Directory -Force -Path $runtimeRoot, $logsRoot | Out-Null

  Checkout-PinnedRepository $config.RAthenaRepository $config.RAthenaCommit $rathenaRoot
  Checkout-PinnedRepository $config.OpenKoreRepository $config.OpenKoreCommit $openkoreRoot

  $persistentAgentPatch = Join-Path $scriptRoot 'patches\persistent-agent.patch'
  if (-not (Test-Path $persistentAgentPatch)) { throw 'The Persistent Agent source patch was not found.' }
  if (Select-String -LiteralPath (Join-Path $rathenaRoot 'src\map\pc.hpp') -SimpleMatch 'server_ai' -Quiet) {
    throw 'Legacy server-ai-mvp patch detected. Restore the managed rAthena checkout to the pinned commit, then rerun setup.'
  }
  $patchCheck = & git -C $rathenaRoot apply --check --whitespace=nowarn $persistentAgentPatch 2>&1
  $patchCheckExit = $LASTEXITCODE
  if ($patchCheckExit -eq 0) {
    & git -C $rathenaRoot apply --whitespace=nowarn $persistentAgentPatch
    if ($LASTEXITCODE -ne 0) { throw 'The Persistent Agent source patch could not be applied.' }
  } else {
    $reverseCheck = & git -C $rathenaRoot apply --reverse --check --whitespace=nowarn $persistentAgentPatch 2>&1
    if ($LASTEXITCODE -ne 0) { throw "The Persistent Agent source patch is neither applicable nor already applied: $reverseCheck" }
  }

  $persistentAgentRolloutPatch = Join-Path $scriptRoot 'patches\persistent-agent-rollout.patch'
  if (-not (Test-Path $persistentAgentRolloutPatch)) { throw 'The Persistent Agent rollout patch was not found.' }
  $rolloutPatchCheck = & git -C $rathenaRoot apply --check --whitespace=nowarn $persistentAgentRolloutPatch 2>&1
  if ($LASTEXITCODE -eq 0) {
    & git -C $rathenaRoot apply --whitespace=nowarn $persistentAgentRolloutPatch
    if ($LASTEXITCODE -ne 0) { throw 'The Persistent Agent rollout patch could not be applied.' }
  } else {
    $rolloutPatchReverseCheck = & git -C $rathenaRoot apply --reverse --check --whitespace=nowarn $persistentAgentRolloutPatch 2>&1
    if ($LASTEXITCODE -ne 0) { throw "The Persistent Agent rollout patch is neither applicable nor already applied: $rolloutPatchReverseCheck" }
  }

  $edenEquipmentPatch = Join-Path $scriptRoot 'patches\eden-equipment-no-upper-level.patch'
  if (-not (Test-Path $edenEquipmentPatch)) { throw 'The Eden equipment level-rule patch was not found.' }
  $edenPatchCheck = & git -C $rathenaRoot apply --check --whitespace=nowarn $edenEquipmentPatch 2>&1
  if ($LASTEXITCODE -eq 0) {
    & git -C $rathenaRoot apply --whitespace=nowarn $edenEquipmentPatch
    if ($LASTEXITCODE -ne 0) { throw 'The Eden equipment level-rule patch could not be applied.' }
  } else {
    $edenPatchReverseCheck = & git -C $rathenaRoot apply --reverse --check --whitespace=nowarn $edenEquipmentPatch 2>&1
    if ($LASTEXITCODE -ne 0) { throw "The Eden equipment level-rule patch is neither applicable nor already applied: $edenPatchReverseCheck" }
  }

  $edenEquipment40Patch = Join-Path $scriptRoot 'patches\eden-equipment40-no-upper-level.patch'
  if (-not (Test-Path $edenEquipment40Patch)) { throw 'The Eden Lv.40 equipment level-rule patch was not found.' }
  $eden40PatchCheck = & git -C $rathenaRoot apply --check --whitespace=nowarn $edenEquipment40Patch 2>&1
  if ($LASTEXITCODE -eq 0) {
    & git -C $rathenaRoot apply --whitespace=nowarn $edenEquipment40Patch
    if ($LASTEXITCODE -ne 0) { throw 'The Eden Lv.40 equipment level-rule patch could not be applied.' }
  } else {
    $eden40PatchReverseCheck = & git -C $rathenaRoot apply --reverse --check --whitespace=nowarn $edenEquipment40Patch 2>&1
    if ($LASTEXITCODE -ne 0) { throw "The Eden Lv.40 equipment level-rule patch is neither applicable nor already applied: $eden40PatchReverseCheck" }
  }

  $firstJobQuestSkillNpcPatch = Join-Path $scriptRoot 'patches\first-job-quest-skill-npc-guards.patch'
  if (-not (Test-Path $firstJobQuestSkillNpcPatch)) { throw 'The first-job Quest Skill NPC guard patch was not found.' }
  $firstJobQuestSkillNpcPatchCheck = & git -C $rathenaRoot apply --check --whitespace=nowarn $firstJobQuestSkillNpcPatch 2>&1
  if ($LASTEXITCODE -eq 0) {
    & git -C $rathenaRoot apply --whitespace=nowarn $firstJobQuestSkillNpcPatch
    if ($LASTEXITCODE -ne 0) { throw 'The first-job Quest Skill NPC guard patch could not be applied.' }
  } else {
    $firstJobQuestSkillNpcPatchReverseCheck = & git -C $rathenaRoot apply --reverse --check --whitespace=nowarn $firstJobQuestSkillNpcPatch 2>&1
    if ($LASTEXITCODE -ne 0) { throw "The first-job Quest Skill NPC guard patch is neither applicable nor already applied: $firstJobQuestSkillNpcPatchReverseCheck" }
  }

  $allJobQuestSkillPatch = Join-Path $scriptRoot 'patches\all-job-quest-skill-autogrant.patch'
  if (-not (Test-Path $allJobQuestSkillPatch)) { throw 'The all-job Quest Skill auto-grant patch was not found.' }
  $allJobQuestSkillPatchCheck = & git -C $rathenaRoot apply --check --whitespace=nowarn $allJobQuestSkillPatch 2>&1
  if ($LASTEXITCODE -eq 0) {
    & git -C $rathenaRoot apply --whitespace=nowarn $allJobQuestSkillPatch
    if ($LASTEXITCODE -ne 0) { throw 'The all-job Quest Skill auto-grant patch could not be applied.' }
  } else {
    $allJobQuestSkillPatchReverseCheck = & git -C $rathenaRoot apply --reverse --check --whitespace=nowarn $allJobQuestSkillPatch 2>&1
    if ($LASTEXITCODE -ne 0) { throw "The all-job Quest Skill auto-grant patch is neither applicable nor already applied: $allJobQuestSkillPatchReverseCheck" }
  }

  $requiredBinaries = @('login-server.exe', 'char-server.exe', 'map-server.exe') |
    ForEach-Object { Join-Path $rathenaRoot $_ }
  $missingBinaries = @($requiredBinaries | Where-Object { -not (Test-Path -LiteralPath $_) })
  $buildStampPath = Join-Path $rathenaRoot '.persistent-agent-build-stamp'
  $patchHash = (@($persistentAgentPatch, $persistentAgentRolloutPatch) | ForEach-Object {
      (Get-FileHash -Algorithm SHA256 -LiteralPath $_).Hash.ToLowerInvariant()
    }) -join ':'
  $expectedBuildStamp = "$($config.RAthenaCommit):$patchHash"
  $actualBuildStamp = if (Test-Path $buildStampPath) { (Get-Content -LiteralPath $buildStampPath -Raw).Trim() } else { '' }
  if ($missingBinaries.Count -gt 0 -or $actualBuildStamp -ne $expectedBuildStamp) {
    $msbuild = Find-MSBuild
    & $msbuild (Join-Path $rathenaRoot 'rAthena.sln') /m /t:Build /p:Configuration=Release /p:Platform=x64 /v:minimal /nologo
    if ($LASTEXITCODE -ne 0) { throw 'rAthena build failed.' }
    [IO.File]::WriteAllText($buildStampPath, $expectedBuildStamp, [Text.UTF8Encoding]::new($false))
  }

  $secrets = if (Test-Path $secretsPath) {
    Get-Secrets
  } else {
    [pscustomobject]@{
      databasePassword = New-RandomSecret
      interServerUser = 'ghost_island_internal'
      interServerPassword = New-RandomSecret 11
    }
  }
  if ([string]$secrets.interServerPassword -notmatch '^[0-9a-f]{22}$') {
    $secrets.interServerPassword = New-RandomSecret 11
  }
  $secrets | ConvertTo-Json | ForEach-Object { [IO.File]::WriteAllText($secretsPath, $_, [Text.UTF8Encoding]::new($false)) }

  $importRoot = Join-Path $rathenaRoot 'conf\import'
  Expand-Template 'inter_conf.txt' (Join-Path $importRoot 'inter_conf.txt') $secrets
  Expand-Template 'login_conf.txt' (Join-Path $importRoot 'login_conf.txt') $secrets
  Expand-Template 'char_conf.txt' (Join-Path $importRoot 'char_conf.txt') $secrets
  Expand-Template 'map_conf.txt' (Join-Path $importRoot 'map_conf.txt') $secrets
  Expand-Template 'packet_conf.txt' (Join-Path $importRoot 'packet_conf.txt') $secrets
  Expand-Template 'battle_conf.txt' (Join-Path $importRoot 'battle_conf.txt') $secrets
  Copy-Item (Join-Path $scriptRoot 'templates\player-groups.yml') (Join-Path $importRoot 'groups.yml') -Force
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_item_db.yml') (Join-Path $rathenaRoot 'db\import\item_db.yml') -Force
  Expand-Template 'openkore-servers.txt' (Join-Path $openkoreRoot 'tables\ghost-island-servers.txt') $secrets
  Copy-Item (Join-Path $scriptRoot 'templates\Headless.pm') (Join-Path $openkoreRoot 'src\Interface\Headless.pm') -Force
  $academyNpc = Join-Path $rathenaRoot 'npc\custom\terminal_academy_job_change.txt'
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_academy_job_change.txt') $academyNpc -Force
  $assassinNpc = Join-Path $rathenaRoot 'npc\custom\terminal_assassin_web.txt'
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_assassin_web.txt') $assassinNpc -Force
  $rogueNpc = Join-Path $rathenaRoot 'npc\custom\terminal_rogue_web.txt'
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_rogue_web.txt') $rogueNpc -Force
  $knightNpc = Join-Path $rathenaRoot 'npc\custom\terminal_knight_web.txt'
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_knight_web.txt') $knightNpc -Force
  $crusaderNpc = Join-Path $rathenaRoot 'npc\custom\terminal_crusader_web.txt'
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_crusader_web.txt') $crusaderNpc -Force
  $customScripts = Join-Path $rathenaRoot 'npc\scripts_custom.conf'
  $academyNpcEntry = 'npc: npc/custom/terminal_academy_job_change.txt'
  if (-not (Select-String -LiteralPath $customScripts -SimpleMatch $academyNpcEntry -Quiet)) {
    Add-Content -LiteralPath $customScripts -Value "`r`n$academyNpcEntry" -Encoding utf8
  }
  $assassinNpcEntry = 'npc: npc/custom/terminal_assassin_web.txt'
  if (-not (Select-String -LiteralPath $customScripts -SimpleMatch $assassinNpcEntry -Quiet)) {
    Add-Content -LiteralPath $customScripts -Value "`r`n$assassinNpcEntry" -Encoding utf8
  }
  $rogueNpcEntry = 'npc: npc/custom/terminal_rogue_web.txt'
  if (-not (Select-String -LiteralPath $customScripts -SimpleMatch $rogueNpcEntry -Quiet)) {
    Add-Content -LiteralPath $customScripts -Value "`r`n$rogueNpcEntry" -Encoding utf8
  }
  $knightNpcEntry = 'npc: npc/custom/terminal_knight_web.txt'
  if (-not (Select-String -LiteralPath $customScripts -SimpleMatch $knightNpcEntry -Quiet)) {
    Add-Content -LiteralPath $customScripts -Value "`r`n$knightNpcEntry" -Encoding utf8
  }
  $crusaderNpcEntry = 'npc: npc/custom/terminal_crusader_web.txt'
  if (-not (Select-String -LiteralPath $customScripts -SimpleMatch $crusaderNpcEntry -Quiet)) {
    Add-Content -LiteralPath $customScripts -Value "`r`n$crusaderNpcEntry" -Encoding utf8
  }
  $dbPassword = [string]$secrets.databasePassword
  $createSql = "CREATE DATABASE IF NOT EXISTS $($target.MainDatabase) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; " +
    "CREATE DATABASE IF NOT EXISTS $($target.LogDatabase) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; " +
    "CREATE USER IF NOT EXISTS '$($target.DatabaseUser)'@'127.0.0.1' IDENTIFIED BY '$dbPassword'; " +
    "ALTER USER '$($target.DatabaseUser)'@'127.0.0.1' IDENTIFIED BY '$dbPassword'; " +
    "GRANT ALL PRIVILEGES ON $($target.MainDatabase).* TO '$($target.DatabaseUser)'@'127.0.0.1'; " +
    "GRANT ALL PRIVILEGES ON $($target.LogDatabase).* TO '$($target.DatabaseUser)'@'127.0.0.1'; FLUSH PRIVILEGES;"
  Invoke-MariaDb $DatabaseRootPassword $createSql

  $mainTables = Invoke-MariaDb $DatabaseRootPassword "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$($target.MainDatabase)';"
  if ([int]$mainTables -eq 0) {
    $sqlRoot = (Join-Path $rathenaRoot 'sql-files').Replace('\', '/')
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/main.sql" $target.MainDatabase
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/web.sql" $target.MainDatabase
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/roulette_default_data.sql" $target.MainDatabase
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/logs.sql" $target.LogDatabase
  }
  $persistentAgentMigration = (Join-Path $scriptRoot 'sql\001-persistent-agent.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $persistentAgentMigration" $target.MainDatabase
  $questRuntimeMigration = (Join-Path $scriptRoot 'sql\002-quest-runtime.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $questRuntimeMigration" $target.MainDatabase
  $persistentAgentRestartMigration = (Join-Path $scriptRoot 'sql\003-persistent-agent-restart-ownership.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $persistentAgentRestartMigration" $target.MainDatabase
  $persistentAgentRolloutMigration = (Join-Path $scriptRoot 'sql\004-persistent-agent-rollout.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $persistentAgentRolloutMigration" $target.MainDatabase
  $persistentLifeMigration = (Join-Path $scriptRoot 'sql\005-persistent-life.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $persistentLifeMigration" $target.MainDatabase
  $persistentAgentLiveStatusMigration = (Join-Path $scriptRoot 'sql\006-persistent-agent-live-status.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $persistentAgentLiveStatusMigration" $target.MainDatabase
  $m1SupplyLivePreflightMigration = (Join-Path $scriptRoot 'sql\012-m1-supply-live-preflight.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $m1SupplyLivePreflightMigration" $target.MainDatabase
  $readModelMigration = (Join-Path $scriptRoot 'sql\007-persistent-agent-read-model.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $readModelMigration" $target.MainDatabase
  $npcDialogMigration = (Join-Path $scriptRoot 'sql\008-persistent-agent-npc-dialog.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $npcDialogMigration" $target.MainDatabase
  $serviceConfigMigration = (Join-Path $scriptRoot 'sql\009-persistent-agent-service-config.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $serviceConfigMigration" $target.MainDatabase
  $opsControlPlaneMigration = (Join-Path $scriptRoot 'sql\010-ops-control-plane.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $opsControlPlaneMigration" $target.MainDatabase
  $rolloutGlobalEnabled = if ($config.PersistentAgentEnabled) { 1 } else { 0 }
  $rolloutCourseAEnabled = if ($config.PersistentAgentEdenCourseAEnabled) { 1 } else { 0 }
  Invoke-MariaDb $DatabaseRootPassword (
    "UPDATE persistent_agent_rollout_policy SET global_enabled=$rolloutGlobalEnabled," +
    "eden_course_a_enabled=$rolloutCourseAEnabled,revision=revision+1 WHERE policy_id=1; " +
    "DELETE FROM persistent_agent_rollout_allowlist WHERE course_key='eden_course_a_v1';"
  ) $target.MainDatabase
  foreach ($accountId in @($config.PersistentAgentAccountAllowlist)) {
    if ([uint32]$accountId -gt 0) {
      Invoke-MariaDb $DatabaseRootPassword "INSERT INTO persistent_agent_rollout_allowlist (account_id,char_id,course_key,enabled) VALUES ($([uint32]$accountId),0,'eden_course_a_v1',1) ON DUPLICATE KEY UPDATE enabled=1;" $target.MainDatabase
    }
  }
  foreach ($charId in @($config.PersistentAgentCharacterAllowlist)) {
    if ([uint32]$charId -gt 0) {
      Invoke-MariaDb $DatabaseRootPassword "INSERT INTO persistent_agent_rollout_allowlist (account_id,char_id,course_key,enabled) VALUES (0,$([uint32]$charId),'eden_course_a_v1',1) ON DUPLICATE KEY UPDATE enabled=1;" $target.MainDatabase
    }
  }
  $interUser = [string]$secrets.interServerUser
  $interPassword = [string]$secrets.interServerPassword
  $internalSql = "INSERT INTO login (account_id,userid,user_pass,sex,email) VALUES (1,'$interUser','$interPassword','S','server@local.invalid') " +
    "ON DUPLICATE KEY UPDATE userid=VALUES(userid),user_pass=VALUES(user_pass),sex='S';"
  Invoke-MariaDb $DatabaseRootPassword $internalSql $target.MainDatabase
  Write-Host "RO local stack setup completed. rAthena=$($config.RAthenaCommit) OpenKore=$($config.OpenKoreCommit)"
}

function Start-Stack {
  $guardOutput = & (Join-Path $scriptRoot 'runtime-guard.ps1') -Slot Production -Action Guard 2>&1
  if ($LASTEXITCODE -ne 0) { throw "SINGLE_RUNTIME_GUARD_BLOCKED: $guardOutput" }
  # G8L-211 I-41 (design 0.2, 3.4): identity only decides how strict the guard is, never whether the map may start. Its
  # warnings go to the output and to ro-stack-result.json; the item_db check below is what can refuse the map.
  $slotIdentity = Resolve-MapSlotIdentity -RathenaRoot $rathenaRoot
  foreach ($identityWarning in @($slotIdentity.warnings)) {
    $script:StackWarnings.Add([string]$identityWarning)
    Write-Host ('MAP_LAUNCH_IDENTITY_WARNING {0}' -f $identityWarning)
  }
  if (-not (Test-Path (Join-Path $rathenaRoot 'login-server.exe'))) { throw 'Run setup first.' }
  $readiness = Get-StackReadiness
  if ($readiness.healthy) {
    Write-Host 'ALREADY_RUNNING'
    return
  }
  if (Test-Path $statePath) { throw 'A runtime state already exists. Run health or stop first.' }
  $service = Get-Service -Name $config.MariaDbService
  if ($service.Status -ne 'Running') { Start-Service $config.MariaDbService }
  New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $processes = @()
  $mapState = @{ entry = $null; startedAt = $null }
  $guardedMap = $null
  try {
    foreach ($server in @(
      @{ name='login'; file='login-server.exe'; delay=2 },
      @{ name='char'; file='char-server.exe'; delay=3 },
      @{ name='map'; file='map-server.exe'; delay=0 }
    )) {
      $path = Join-Path $rathenaRoot $server.file
      $out = Join-Path $logsRoot "$stamp-$($server.name).out.log"
      $err = Join-Path $logsRoot "$stamp-$($server.name).err.log"
      $previousAgentEnabled = $env:PERSISTENT_AGENT_ENABLED
      $previousAgentAllowlist = $env:PERSISTENT_AGENT_ALLOWLIST
      $previousAgentServerCommands = $env:PERSISTENT_AGENT_SERVER_COMMANDS
      $previousAgentCharacterAllowlist = $env:PERSISTENT_AGENT_CID_ALLOWLIST
      $previousAgentPoll = $env:PERSISTENT_AGENT_POLL_MS
      $previousAgentFarmMaps = $env:PERSISTENT_AGENT_FARM_MAPS
      $previousAgentFarmMobs = $env:PERSISTENT_AGENT_FARM_MOBS
      $previousAgentLootEnabled = $env:PERSISTENT_AGENT_LOOT_ENABLED
      $previousAgentSkillEnabled = $env:PERSISTENT_AGENT_SKILL_ENABLED
      $previousAgentSkills = $env:PERSISTENT_AGENT_SKILLS
      $previousAgentSurvivalEnabled = $env:PERSISTENT_AGENT_SURVIVAL_ENABLED
      $previousAgentHpThreshold = $env:PERSISTENT_AGENT_HP_THRESHOLD_PCT
      $previousAgentHpSafe = $env:PERSISTENT_AGENT_HP_SAFE_PCT
      $previousAgentSpThreshold = $env:PERSISTENT_AGENT_SP_THRESHOLD_PCT
      $previousAgentSpSafe = $env:PERSISTENT_AGENT_SP_SAFE_PCT
      $previousAgentHpItems = $env:PERSISTENT_AGENT_HP_ITEMS
      $previousAgentSpItems = $env:PERSISTENT_AGENT_SP_ITEMS
      $previousAgentRecoverySkills = $env:PERSISTENT_AGENT_RECOVERY_SKILLS
      $previousAgentDeathRecoveryEnabled = $env:PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED
      $previousAgentRespawnDelay = $env:PERSISTENT_AGENT_RESPAWN_DELAY_MS
      $previousAgentRespawnAttempts = $env:PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS
      $previousAgentNavigationEnabled = $env:PERSISTENT_AGENT_NAVIGATION_ENABLED
      $previousAgentNavigationMaps = $env:PERSISTENT_AGENT_NAVIGATION_MAPS
      $previousAgentNavigationRetries = $env:PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES
      $previousAgentNavigationStuck = $env:PERSISTENT_AGENT_NAVIGATION_STUCK_MS
      $previousAgentNpcEnabled = $env:PERSISTENT_AGENT_NPC_ENABLED
      $previousAgentNpcMaps = $env:PERSISTENT_AGENT_NPC_MAPS
      $previousAgentNpcs = $env:PERSISTENT_AGENT_NPCS
      $previousAgentNpcTimeout = $env:PERSISTENT_AGENT_NPC_TIMEOUT_MS
      $previousAgentNpcRetries = $env:PERSISTENT_AGENT_NPC_MAX_RETRIES
      $previousAgentServiceEnabled = $env:PERSISTENT_AGENT_SERVICE_ENABLED
      $previousAgentServiceMaps = $env:PERSISTENT_AGENT_SERVICE_MAPS
      $previousAgentServiceNpcs = $env:PERSISTENT_AGENT_SERVICE_NPCS
      $previousAgentRefineNpcs = $env:PERSISTENT_AGENT_REFINE_NPCS
      $previousAgentServiceItems = $env:PERSISTENT_AGENT_SERVICE_ITEMS
      $previousAgentServiceDestinations = $env:PERSISTENT_AGENT_SERVICE_DESTINATIONS
      $previousAgentServiceTimeout = $env:PERSISTENT_AGENT_SERVICE_TIMEOUT_MS
      $previousAgentServiceRetries = $env:PERSISTENT_AGENT_SERVICE_MAX_RETRIES
      $previousAgentQuestEnabled = $env:PERSISTENT_AGENT_QUEST_ENABLED
      $previousAgentQuestIds = $env:PERSISTENT_AGENT_QUEST_IDS
      $previousAgentQuestTasks = $env:PERSISTENT_AGENT_QUEST_TASKS
      $previousAgentQuestSequences = $env:PERSISTENT_AGENT_QUEST_SEQUENCES
      $previousAgentQuestRewards = $env:PERSISTENT_AGENT_QUEST_REWARD_ITEMS
      $previousAgentQuestTimeout = $env:PERSISTENT_AGENT_QUEST_TIMEOUT_MS
      $previousAgentQuestRetries = $env:PERSISTENT_AGENT_QUEST_MAX_RETRIES
      $previousAgentSupplyEnabled = $env:PERSISTENT_AGENT_SUPPLY_ENABLED
      $previousAgentSupplyItem = $env:PERSISTENT_AGENT_SUPPLY_ITEM
      $previousAgentSupplyMin = $env:PERSISTENT_AGENT_SUPPLY_MIN
      $previousAgentSupplyTarget = $env:PERSISTENT_AGENT_SUPPLY_TARGET
      $previousAgentSupplyNpc = $env:PERSISTENT_AGENT_SUPPLY_NPC
      $previousAgentSupplyGrace = $env:PERSISTENT_AGENT_SUPPLY_GRACE_MS
      $previousAgentSupplyRetries = $env:PERSISTENT_AGENT_SUPPLY_MAX_RETRIES
      $previousAgentM1SupplyEnabled = $env:PERSISTENT_AGENT_M1_SUPPLY_ENABLED
      $previousAgentRouteDeath = $env:PERSISTENT_AGENT_ROUTE_DEATH
      $previousAgentRouteSupplyOut = $env:PERSISTENT_AGENT_ROUTE_SUPPLY_OUT
      $previousAgentRouteSupplyBack = $env:PERSISTENT_AGENT_ROUTE_SUPPLY_BACK
      $previousAgentLiveStatusEnabled = $env:PERSISTENT_AGENT_LIVE_STATUS_ENABLED
      $previousAgentLiveStatusExport = $env:PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS
      $previousAgentHuntRelocationItems = $env:PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS
      if ($server.name -eq 'map') {
        $env:PERSISTENT_AGENT_ENABLED = if ($config.PersistentAgentEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_ALLOWLIST = (@($config.PersistentAgentAccountAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SERVER_COMMANDS = (@($config.PersistentAgentServerCommandAllowlist) -join ',')
        $env:PERSISTENT_AGENT_CID_ALLOWLIST = (@($config.PersistentAgentCharacterAllowlist) -join ',')
        $env:PERSISTENT_AGENT_POLL_MS = [string]$config.PersistentAgentPollMilliseconds
        $env:PERSISTENT_AGENT_FARM_MAPS = (@($config.PersistentAgentFarmMapAllowlist) -join ',')
        $env:PERSISTENT_AGENT_FARM_MOBS = (@($config.PersistentAgentFarmMobAllowlist) -join ',')
        $env:PERSISTENT_AGENT_LOOT_ENABLED = if ($config.PersistentAgentLootEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_SKILL_ENABLED = if ($config.PersistentAgentSkillEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_SKILLS = (@($config.PersistentAgentSkillAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SURVIVAL_ENABLED = if ($config.PersistentAgentSurvivalEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_HP_THRESHOLD_PCT = [string]$config.PersistentAgentHpThresholdPercent
        $env:PERSISTENT_AGENT_HP_SAFE_PCT = [string]$config.PersistentAgentHpSafePercent
        $env:PERSISTENT_AGENT_SP_THRESHOLD_PCT = [string]$config.PersistentAgentSpThresholdPercent
        $env:PERSISTENT_AGENT_SP_SAFE_PCT = [string]$config.PersistentAgentSpSafePercent
        $env:PERSISTENT_AGENT_HP_ITEMS = (@($config.PersistentAgentHpItemAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SP_ITEMS = (@($config.PersistentAgentSpItemAllowlist) -join ',')
        $env:PERSISTENT_AGENT_RECOVERY_SKILLS = (@($config.PersistentAgentRecoverySkillAllowlist) -join ',')
        $env:PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED = if ($config.PersistentAgentDeathRecoveryEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_RESPAWN_DELAY_MS = [string]$config.PersistentAgentRespawnDelayMilliseconds
        $env:PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS = [string]$config.PersistentAgentRespawnMaxAttempts
        $env:PERSISTENT_AGENT_NAVIGATION_ENABLED = if ($config.PersistentAgentNavigationEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_NAVIGATION_MAPS = (@($config.PersistentAgentNavigationMapAllowlist) -join ',')
        $env:PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES = [string]$config.PersistentAgentNavigationMaxRetries
        $env:PERSISTENT_AGENT_NAVIGATION_STUCK_MS = [string]$config.PersistentAgentNavigationStuckMilliseconds
        $env:PERSISTENT_AGENT_NPC_ENABLED = if ($config.PersistentAgentNpcEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_NPC_MAPS = (@($config.PersistentAgentNpcMapAllowlist) -join ',')
        $env:PERSISTENT_AGENT_NPCS = (@($config.PersistentAgentNpcAllowlist) -join ',')
        $env:PERSISTENT_AGENT_NPC_TIMEOUT_MS = [string]$config.PersistentAgentNpcTimeoutMilliseconds
        $env:PERSISTENT_AGENT_NPC_MAX_RETRIES = [string]$config.PersistentAgentNpcMaxRetries
        $env:PERSISTENT_AGENT_SERVICE_ENABLED = if ($config.PersistentAgentServiceEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_SERVICE_MAPS = (@($config.PersistentAgentServiceMapAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SERVICE_NPCS = (@($config.PersistentAgentServiceNpcAllowlist) -join ',')
        $env:PERSISTENT_AGENT_REFINE_NPCS = (@($config.PersistentAgentRefineNpcAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SERVICE_ITEMS = (@($config.PersistentAgentServiceItemAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SERVICE_DESTINATIONS = (@($config.PersistentAgentServiceDestinationAllowlist) -join ',')
        $env:PERSISTENT_AGENT_SERVICE_TIMEOUT_MS = [string]$config.PersistentAgentServiceTimeoutMilliseconds
        $env:PERSISTENT_AGENT_SERVICE_MAX_RETRIES = [string]$config.PersistentAgentServiceMaxRetries
        $env:PERSISTENT_AGENT_QUEST_ENABLED = if ($config.PersistentAgentQuestEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_QUEST_IDS = (@($config.PersistentAgentQuestIdAllowlist) -join ',')
        $env:PERSISTENT_AGENT_QUEST_TASKS = (@($config.PersistentAgentQuestTaskAllowlist) -join ',')
        $env:PERSISTENT_AGENT_QUEST_SEQUENCES = (@($config.PersistentAgentQuestSequenceAllowlist) -join ',')
        $env:PERSISTENT_AGENT_QUEST_REWARD_ITEMS = (@($config.PersistentAgentQuestRewardItemAllowlist) -join ',')
        $env:PERSISTENT_AGENT_QUEST_TIMEOUT_MS = [string]$config.PersistentAgentQuestTimeoutMilliseconds
        $env:PERSISTENT_AGENT_QUEST_MAX_RETRIES = [string]$config.PersistentAgentQuestMaxRetries
        $env:PERSISTENT_AGENT_SUPPLY_ENABLED = if ($config.PersistentAgentSupplyEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_SUPPLY_ITEM = [string]$config.PersistentAgentSupplyItem
        $env:PERSISTENT_AGENT_SUPPLY_MIN = [string]$config.PersistentAgentSupplyMin
        $env:PERSISTENT_AGENT_SUPPLY_TARGET = [string]$config.PersistentAgentSupplyTarget
        $env:PERSISTENT_AGENT_SUPPLY_NPC = [string]$config.PersistentAgentSupplyNpc
        $env:PERSISTENT_AGENT_SUPPLY_GRACE_MS = [string]$config.PersistentAgentSupplyGraceMilliseconds
        $env:PERSISTENT_AGENT_SUPPLY_MAX_RETRIES = [string]$config.PersistentAgentSupplyMaxRetries
        if ($config.ContainsKey('PersistentAgentM1SupplyEnabled') -and $config.PersistentAgentM1SupplyEnabled -isnot [bool]) { throw 'PERSISTENT_AGENT_M1_SUPPLY_CONFIG_INVALID' }
        $env:PERSISTENT_AGENT_M1_SUPPLY_ENABLED = if ($config.PersistentAgentM1SupplyEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_ROUTE_DEATH = [string]$config.PersistentAgentRouteDeath
        $env:PERSISTENT_AGENT_ROUTE_SUPPLY_OUT = [string]$config.PersistentAgentRouteSupplyOut
        $env:PERSISTENT_AGENT_ROUTE_SUPPLY_BACK = [string]$config.PersistentAgentRouteSupplyBack
        $env:PERSISTENT_AGENT_LIVE_STATUS_ENABLED = if ($config.PersistentAgentLiveStatusEnabled) { '1' } else { '0' }
        $env:PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS = [string]$config.PersistentAgentLiveStatusExportMilliseconds
        $env:PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS = (@($config.PersistentAgentHuntRelocationItems) -join ',')
      }
      try {
        if ($server.name -eq 'map') {
          # G8L-211 I-41 (design 3.3, 3.4): the map is created only by Invoke-MapGuardedLaunch. state.json lists it with
          # itemdb_ok=false from the moment it exists and flips to true only after the item_db verdict passed. Own variable names:
          # the guarded launch runs this block inside its own scope, where $path / $out / $err would mean other things.
          $mapSpawnExe = $path
          $mapSpawnOut = $out
          $mapSpawnErr = $err
          $guardedMap = Invoke-MapGuardedLaunch -Runtime $runtimeRoot -RathenaRoot $rathenaRoot -ExePath $mapSpawnExe -StdoutPath $mapSpawnOut -StderrPath $mapSpawnErr -ProjectRoot $projectRoot `
            -Spawn { Start-Process -FilePath $mapSpawnExe -WorkingDirectory $rathenaRoot -WindowStyle Hidden -RedirectStandardOutput $mapSpawnOut -RedirectStandardError $mapSpawnErr -PassThru } `
            -OnCreated {
              param($child)
              $mapState.entry = [pscustomobject]@{ name='map'; id=$child.Id; path=$mapSpawnExe; stdout=$mapSpawnOut; stderr=$mapSpawnErr; itemdb_ok=$false }
              $mapState.startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
              Write-StackState -Processes (@($processes) + $mapState.entry) -StartedAt $mapState.startedAt
            } `
            -OnValidated {
              param($child)
              $mapState.entry.itemdb_ok = $true
              Write-StackState -Processes (@($processes) + $mapState.entry) -StartedAt $mapState.startedAt
            }
          $process = $guardedMap.process
        } else {
          $process = Start-Process -FilePath $path -WorkingDirectory $rathenaRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
        }
      } finally {
        if ($server.name -eq 'map') {
          if ($null -eq $previousAgentEnabled) { Remove-Item Env:PERSISTENT_AGENT_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_ENABLED = $previousAgentEnabled }
          if ($null -eq $previousAgentAllowlist) { Remove-Item Env:PERSISTENT_AGENT_ALLOWLIST -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_ALLOWLIST = $previousAgentAllowlist }
          if ($null -eq $previousAgentServerCommands) { Remove-Item Env:PERSISTENT_AGENT_SERVER_COMMANDS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVER_COMMANDS = $previousAgentServerCommands }
          if ($null -eq $previousAgentCharacterAllowlist) { Remove-Item Env:PERSISTENT_AGENT_CID_ALLOWLIST -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_CID_ALLOWLIST = $previousAgentCharacterAllowlist }
          if ($null -eq $previousAgentPoll) { Remove-Item Env:PERSISTENT_AGENT_POLL_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_POLL_MS = $previousAgentPoll }
          if ($null -eq $previousAgentFarmMaps) { Remove-Item Env:PERSISTENT_AGENT_FARM_MAPS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_FARM_MAPS = $previousAgentFarmMaps }
          if ($null -eq $previousAgentFarmMobs) { Remove-Item Env:PERSISTENT_AGENT_FARM_MOBS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_FARM_MOBS = $previousAgentFarmMobs }
          if ($null -eq $previousAgentLootEnabled) { Remove-Item Env:PERSISTENT_AGENT_LOOT_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_LOOT_ENABLED = $previousAgentLootEnabled }
          if ($null -eq $previousAgentSkillEnabled) { Remove-Item Env:PERSISTENT_AGENT_SKILL_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SKILL_ENABLED = $previousAgentSkillEnabled }
          if ($null -eq $previousAgentSkills) { Remove-Item Env:PERSISTENT_AGENT_SKILLS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SKILLS = $previousAgentSkills }
          if ($null -eq $previousAgentSurvivalEnabled) { Remove-Item Env:PERSISTENT_AGENT_SURVIVAL_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SURVIVAL_ENABLED = $previousAgentSurvivalEnabled }
          if ($null -eq $previousAgentHpThreshold) { Remove-Item Env:PERSISTENT_AGENT_HP_THRESHOLD_PCT -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_HP_THRESHOLD_PCT = $previousAgentHpThreshold }
          if ($null -eq $previousAgentHpSafe) { Remove-Item Env:PERSISTENT_AGENT_HP_SAFE_PCT -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_HP_SAFE_PCT = $previousAgentHpSafe }
          if ($null -eq $previousAgentSpThreshold) { Remove-Item Env:PERSISTENT_AGENT_SP_THRESHOLD_PCT -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SP_THRESHOLD_PCT = $previousAgentSpThreshold }
          if ($null -eq $previousAgentSpSafe) { Remove-Item Env:PERSISTENT_AGENT_SP_SAFE_PCT -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SP_SAFE_PCT = $previousAgentSpSafe }
          if ($null -eq $previousAgentHpItems) { Remove-Item Env:PERSISTENT_AGENT_HP_ITEMS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_HP_ITEMS = $previousAgentHpItems }
          if ($null -eq $previousAgentSpItems) { Remove-Item Env:PERSISTENT_AGENT_SP_ITEMS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SP_ITEMS = $previousAgentSpItems }
          if ($null -eq $previousAgentRecoverySkills) { Remove-Item Env:PERSISTENT_AGENT_RECOVERY_SKILLS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_RECOVERY_SKILLS = $previousAgentRecoverySkills }
          if ($null -eq $previousAgentDeathRecoveryEnabled) { Remove-Item Env:PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED = $previousAgentDeathRecoveryEnabled }
          if ($null -eq $previousAgentRespawnDelay) { Remove-Item Env:PERSISTENT_AGENT_RESPAWN_DELAY_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_RESPAWN_DELAY_MS = $previousAgentRespawnDelay }
          if ($null -eq $previousAgentRespawnAttempts) { Remove-Item Env:PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS = $previousAgentRespawnAttempts }
          if ($null -eq $previousAgentNavigationEnabled) { Remove-Item Env:PERSISTENT_AGENT_NAVIGATION_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NAVIGATION_ENABLED = $previousAgentNavigationEnabled }
          if ($null -eq $previousAgentNavigationMaps) { Remove-Item Env:PERSISTENT_AGENT_NAVIGATION_MAPS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NAVIGATION_MAPS = $previousAgentNavigationMaps }
          if ($null -eq $previousAgentNavigationRetries) { Remove-Item Env:PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NAVIGATION_MAX_RETRIES = $previousAgentNavigationRetries }
          if ($null -eq $previousAgentNavigationStuck) { Remove-Item Env:PERSISTENT_AGENT_NAVIGATION_STUCK_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NAVIGATION_STUCK_MS = $previousAgentNavigationStuck }
          if ($null -eq $previousAgentNpcEnabled) { Remove-Item Env:PERSISTENT_AGENT_NPC_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NPC_ENABLED = $previousAgentNpcEnabled }
          if ($null -eq $previousAgentNpcMaps) { Remove-Item Env:PERSISTENT_AGENT_NPC_MAPS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NPC_MAPS = $previousAgentNpcMaps }
          if ($null -eq $previousAgentNpcs) { Remove-Item Env:PERSISTENT_AGENT_NPCS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NPCS = $previousAgentNpcs }
          if ($null -eq $previousAgentNpcTimeout) { Remove-Item Env:PERSISTENT_AGENT_NPC_TIMEOUT_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NPC_TIMEOUT_MS = $previousAgentNpcTimeout }
          if ($null -eq $previousAgentNpcRetries) { Remove-Item Env:PERSISTENT_AGENT_NPC_MAX_RETRIES -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_NPC_MAX_RETRIES = $previousAgentNpcRetries }
          if ($null -eq $previousAgentServiceEnabled) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_ENABLED = $previousAgentServiceEnabled }
          if ($null -eq $previousAgentServiceMaps) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_MAPS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_MAPS = $previousAgentServiceMaps }
          if ($null -eq $previousAgentServiceNpcs) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_NPCS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_NPCS = $previousAgentServiceNpcs }
          if ($null -eq $previousAgentRefineNpcs) { Remove-Item Env:PERSISTENT_AGENT_REFINE_NPCS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_REFINE_NPCS = $previousAgentRefineNpcs }
          if ($null -eq $previousAgentServiceItems) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_ITEMS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_ITEMS = $previousAgentServiceItems }
          if ($null -eq $previousAgentServiceDestinations) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_DESTINATIONS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_DESTINATIONS = $previousAgentServiceDestinations }
          if ($null -eq $previousAgentServiceTimeout) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_TIMEOUT_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_TIMEOUT_MS = $previousAgentServiceTimeout }
          if ($null -eq $previousAgentServiceRetries) { Remove-Item Env:PERSISTENT_AGENT_SERVICE_MAX_RETRIES -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SERVICE_MAX_RETRIES = $previousAgentServiceRetries }
          if ($null -eq $previousAgentQuestEnabled) { Remove-Item Env:PERSISTENT_AGENT_QUEST_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_ENABLED = $previousAgentQuestEnabled }
          if ($null -eq $previousAgentQuestIds) { Remove-Item Env:PERSISTENT_AGENT_QUEST_IDS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_IDS = $previousAgentQuestIds }
          if ($null -eq $previousAgentQuestTasks) { Remove-Item Env:PERSISTENT_AGENT_QUEST_TASKS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_TASKS = $previousAgentQuestTasks }
          if ($null -eq $previousAgentQuestSequences) { Remove-Item Env:PERSISTENT_AGENT_QUEST_SEQUENCES -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_SEQUENCES = $previousAgentQuestSequences }
          if ($null -eq $previousAgentQuestRewards) { Remove-Item Env:PERSISTENT_AGENT_QUEST_REWARD_ITEMS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_REWARD_ITEMS = $previousAgentQuestRewards }
          if ($null -eq $previousAgentQuestTimeout) { Remove-Item Env:PERSISTENT_AGENT_QUEST_TIMEOUT_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_TIMEOUT_MS = $previousAgentQuestTimeout }
          if ($null -eq $previousAgentQuestRetries) { Remove-Item Env:PERSISTENT_AGENT_QUEST_MAX_RETRIES -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_QUEST_MAX_RETRIES = $previousAgentQuestRetries }
          if ($null -eq $previousAgentSupplyEnabled) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_ENABLED = $previousAgentSupplyEnabled }
          if ($null -eq $previousAgentSupplyItem) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_ITEM -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_ITEM = $previousAgentSupplyItem }
          if ($null -eq $previousAgentSupplyMin) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_MIN -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_MIN = $previousAgentSupplyMin }
          if ($null -eq $previousAgentSupplyTarget) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_TARGET -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_TARGET = $previousAgentSupplyTarget }
          if ($null -eq $previousAgentSupplyNpc) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_NPC -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_NPC = $previousAgentSupplyNpc }
          if ($null -eq $previousAgentSupplyGrace) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_GRACE_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_GRACE_MS = $previousAgentSupplyGrace }
          if ($null -eq $previousAgentSupplyRetries) { Remove-Item Env:PERSISTENT_AGENT_SUPPLY_MAX_RETRIES -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_SUPPLY_MAX_RETRIES = $previousAgentSupplyRetries }
          if ($null -eq $previousAgentM1SupplyEnabled) { Remove-Item Env:PERSISTENT_AGENT_M1_SUPPLY_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_M1_SUPPLY_ENABLED = $previousAgentM1SupplyEnabled }
          if ($null -eq $previousAgentRouteDeath) { Remove-Item Env:PERSISTENT_AGENT_ROUTE_DEATH -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_ROUTE_DEATH = $previousAgentRouteDeath }
          if ($null -eq $previousAgentRouteSupplyOut) { Remove-Item Env:PERSISTENT_AGENT_ROUTE_SUPPLY_OUT -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_ROUTE_SUPPLY_OUT = $previousAgentRouteSupplyOut }
          if ($null -eq $previousAgentRouteSupplyBack) { Remove-Item Env:PERSISTENT_AGENT_ROUTE_SUPPLY_BACK -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_ROUTE_SUPPLY_BACK = $previousAgentRouteSupplyBack }
          if ($null -eq $previousAgentLiveStatusEnabled) { Remove-Item Env:PERSISTENT_AGENT_LIVE_STATUS_ENABLED -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_LIVE_STATUS_ENABLED = $previousAgentLiveStatusEnabled }
          if ($null -eq $previousAgentLiveStatusExport) { Remove-Item Env:PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS = $previousAgentLiveStatusExport }
          if ($null -eq $previousAgentHuntRelocationItems) { Remove-Item Env:PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS -ErrorAction SilentlyContinue } else { $env:PERSISTENT_AGENT_HUNT_RELOCATION_ITEMS = $previousAgentHuntRelocationItems }
        }
      }
      $guardedMapTracked = ($server.name -eq 'map' -and $null -ne $mapState.entry)
      if ($guardedMapTracked) {
        # Keep the map's startedAt from the moment it was created: the verdict wait must not make login/char look older than 10 s.
        $processes += $mapState.entry
        Write-StackState -Processes $processes -StartedAt $mapState.startedAt
      } else {
        $processes += [pscustomobject]@{ name=$server.name; id=$process.Id; path=$path; stdout=$out; stderr=$err }
        Write-StackState -Processes $processes -StartedAt ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
      }
      if ($server.delay -gt 0) { Start-Sleep -Seconds $server.delay }
    }
    foreach ($entry in $processes) {
      $ready = switch ($entry.name) { login {'The login-server is ready'} char {'The char-server is ready'} map {"Server is 'ready' and listening"} }
      Wait-LogText $entry.stdout $ready
    }
    $character = $processes | Where-Object name -eq 'char'
    $map = $processes | Where-Object name -eq 'map'
    Wait-LogText $character.stdout 'Connected to login-server'
    Wait-LogText $map.stdout 'Successfully logged on to Char Server'
    # The map is ready and no guard handle is held (design 3.3 fixed order): REGISTER promotion first, lastlaunch last.
    # A failure here must not take down a map whose item_db verdict already passed; it is reported as a warning.
    if ($guardedMap) {
      try {
        $creationTicks = [long]0
        if ($guardedMap.slot.protected) {
          $cim = Get-CimInstance Win32_Process -Filter ('ProcessId={0}' -f $guardedMap.process.Id) -ErrorAction SilentlyContinue
          if ($cim -and $cim.CreationDate) { $creationTicks = ([datetime]$cim.CreationDate).ToUniversalTime().Ticks }
        }
        $completion = Complete-MapGuardedLaunch -Launch $guardedMap -Runtime $runtimeRoot -RathenaRoot $rathenaRoot -ExePath $mapSpawnExe -CreationTicks $creationTicks
        if ($completion.promotion -and -not $completion.promotion.promoted) {
          $script:StackWarnings.Add([string]$completion.promotion.code)
          Write-Host ('MAP_LAUNCH_PROMOTION {0}' -f $completion.promotion.code)
        }
        if ($completion.lastlaunch_error) {
          $script:StackWarnings.Add([string]$completion.lastlaunch_error)
          Write-Host ('MAP_LAUNCH_WARNING {0}' -f $completion.lastlaunch_error)
        }
      } catch {
        $script:StackWarnings.Add('ITEMDB_COMPLETE_FAILED:' + $_.Exception.Message)
        Write-Host ('MAP_LAUNCH_WARNING ITEMDB_COMPLETE_FAILED:{0}' -f $_.Exception.Message)
      }
      foreach ($launchWarning in @($guardedMap.warnings)) { $script:StackWarnings.Add([string]$launchWarning) }
    }
  } catch {
    Stop-TrackedProcesses
    throw
  }
  Write-Host "RO local services started: DB $($config.MariaDbPort), login $($config.LoginPort), character $($config.CharacterPort), map $($config.MapPort)."
}

function Get-Probe {
  $checks = [ordered]@{}
  $service = Get-Service -Name $config.MariaDbService -ErrorAction SilentlyContinue
  $checks.databaseService = [bool]($service -and $service.Status -eq 'Running')
  foreach ($pair in @(@('database', $config.MariaDbPort), @('login', $config.LoginPort), @('character', $config.CharacterPort), @('map', $config.MapPort))) {
    $checks["$($pair[0])Port"] = Test-TcpPort $pair[1]
  }
  $checks.trackedProcesses = $false
  if (Test-Path $statePath) {
    $state = Get-Content $statePath -Raw | ConvertFrom-Json
    $tracked = @($state.processes)
    $validCount = @($tracked | Where-Object { Get-TrackedProcess $_ ([long]$state.startedAt) }).Count
    $checks.trackedProcesses = ($tracked.Count -eq 3 -and $validCount -eq 3)
  }
  [pscustomobject]$checks | Format-List
  $healthy = $checks.databaseService -and $checks.databasePort -and $checks.loginPort -and $checks.characterPort -and $checks.mapPort -and $checks.trackedProcesses
  if (-not $healthy) { exit 1 }
}

function Get-Health {
  $checks = [ordered]@{}
  $service = Get-Service -Name $config.MariaDbService -ErrorAction SilentlyContinue
  $checks.databaseService = [bool]($service -and $service.Status -eq 'Running')
  $checks.databasePort = Test-TcpPort $config.MariaDbPort
  $databaseListeners = @(Get-NetTCPConnection -State Listen -LocalPort $config.MariaDbPort -ErrorAction SilentlyContinue)
  $checks.databaseLoopbackOnly = [bool]($databaseListeners.Count -gt 0 -and @($databaseListeners | Where-Object { $_.LocalAddress -notin @('127.0.0.1', '::1') }).Count -eq 0)
  foreach ($pair in @(@('login', $config.LoginPort), @('character', $config.CharacterPort), @('map', $config.MapPort))) {
    $checks["$($pair[0])Port"] = Test-TcpPort $pair[1]
  }
  $checks.trackedProcesses = $false
  $checks.serverLinks = $false
  if (Test-Path $statePath) {
    $state = Get-Content $statePath -Raw | ConvertFrom-Json
    $tracked = @($state.processes)
    $validCount = 0
    foreach ($entry in $tracked) {
      if (Get-TrackedProcess $entry ([long]$state.startedAt)) { $validCount++ }
    }
    $checks.trackedProcesses = ($tracked.Count -eq 3 -and $validCount -eq 3)
    $character = $tracked | Where-Object name -eq 'char'
    $map = $tracked | Where-Object name -eq 'map'
    $characterLinked = $character -and (Test-Path $character.stdout) -and (Select-String -LiteralPath $character.stdout -SimpleMatch 'Connected to login-server' -Quiet)
    $mapLinked = $map -and (Test-Path $map.stdout) -and (Select-String -LiteralPath $map.stdout -SimpleMatch 'Successfully logged on to Char Server' -Quiet)
    $checks.serverLinks = [bool]($characterLinked -and $mapLinked)
  }
  if ($checks.databaseService) {
    $secrets = Get-Secrets
    $client = Find-MariaDbClient
    $previousPassword = $env:MYSQL_PWD
    $env:MYSQL_PWD = [string]$secrets.databasePassword
    try {
      $tableCount = & $client --ssl=OFF --protocol=tcp -h 127.0.0.1 -P $config.MariaDbPort -u $config.DatabaseUser -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$($config.MainDatabase)';"
      $checks.mainTables = [int]$tableCount
      $logTableCount = & $client --ssl=OFF --protocol=tcp -h 127.0.0.1 -P $config.MariaDbPort -u $config.DatabaseUser -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$($config.LogDatabase)';"
      $checks.logTables = [int]$logTableCount
    } finally { $env:MYSQL_PWD = $previousPassword }
  } else {
    $checks.mainTables = 0
    $checks.logTables = 0
  }
  [pscustomobject]$checks | Format-List
  $healthy = $checks.databaseService -and $checks.databasePort -and $checks.databaseLoopbackOnly -and $checks.loginPort -and $checks.characterPort -and $checks.mapPort -and $checks.trackedProcesses -and $checks.serverLinks -and $checks.mainTables -ge 60 -and $checks.logTables -ge 10
  if (-not $healthy) { exit 1 }
}

switch ($Action) {
  'setup' { Setup-Stack }
  'start' {
    Enter-LifecycleLock 'STARTING'
    $itemDbRefusal = $null
    try {
      try {
        Start-Stack
        Write-StackResult 'OK'
      } catch {
        # G8L-211 I-41 (design 3.4): only item_db refusals are turned into exit code 42; every other failure keeps its error.
        $itemDbRefusal = Get-StackItemDbRefusal $_
        if ($null -eq $itemDbRefusal) {
          Write-StackResult 'FAILED' (Get-StackErrorCode $_)
          throw
        }
        Write-StackResult 'REFUSED_ITEMDB' $itemDbRefusal.code $itemDbRefusal.key
        Write-Host ('MAP_LAUNCH_REFUSED_ITEMDB code={0}' -f $itemDbRefusal.code)
        Write-Host ('MAP_LAUNCH_REFUSED_DETAIL {0}' -f $itemDbRefusal.message)
      }
    } finally { Exit-LifecycleLock }
    # exit stays outside finally: the lock is released before the process ends with 42.
    if ($itemDbRefusal) { exit 42 }
  }
  'stop' {
    Enter-LifecycleLock 'STOPPING'
    try {
      if (-not (Test-Path $statePath)) {
        Write-Host 'STATE_JSON_ABSENT using stateless canonical-port discovery.'
        Stop-CanonicalPortHolders
        if (-not (Wait-StackStopped)) { Write-Host 'STOP_FAILED reason=stop_timeout'; exit 1 }
      } else {
        Stop-TrackedProcesses
        if (-not (Wait-StackStopped)) { Write-Host 'STOP_FAILED reason=stop_timeout'; exit 1 }
        if ($StopDatabase) {
          $service = Get-Service -Name $config.MariaDbService -ErrorAction SilentlyContinue
          if ($service -and $service.Status -ne 'Stopped') { Stop-Service $config.MariaDbService }
        }
      }
      Write-Host 'STOPPED'
      # Canonical RO game services only. MariaDB and the Dashboard control plane
      # are intentionally preserved so the Web Admin does not stop itself.
      Write-Host 'RO game services stopped. MariaDB remains available unless -StopDatabase is supplied.'
    } finally { Exit-LifecycleLock }
  }
  'restart' {
    Enter-LifecycleLock 'RESTARTING'
    $itemDbRefusal = $null
    try {
      try {
        if (Test-Path $statePath) {
          Stop-TrackedProcesses
          if (-not (Wait-StackStopped)) { Write-Host 'RESTART_FAILED reason=stop_timeout'; Write-StackResult 'FAILED' 'RESTART_STOP_TIMEOUT'; exit 1 }
        }
        Start-Stack
        if ((Get-StackReadiness).healthy) {
          Write-Host 'RESTART_SUCCESS'
          Write-StackResult 'OK'
        } else {
          Write-Host 'RESTART_FAILED reason=health_gate'
          Write-StackResult 'FAILED' 'RESTART_HEALTH_GATE'
          exit 1
        }
      } catch {
        $itemDbRefusal = Get-StackItemDbRefusal $_
        if ($null -eq $itemDbRefusal) {
          Write-StackResult 'FAILED' (Get-StackErrorCode $_)
          throw
        }
        Write-StackResult 'REFUSED_ITEMDB' $itemDbRefusal.code $itemDbRefusal.key
        Write-Host ('MAP_LAUNCH_REFUSED_ITEMDB code={0}' -f $itemDbRefusal.code)
        Write-Host ('MAP_LAUNCH_REFUSED_DETAIL {0}' -f $itemDbRefusal.message)
      }
    } finally { Exit-LifecycleLock }
    if ($itemDbRefusal) { exit 42 }
  }
  'itemdb-identity' {
    # Read-only (design 3.3 / T36): no lock, no file, no DB. Exit 0 only for STRICT/PRODUCTION, 2 for every other identity.
    $slotIdentity = Resolve-MapSlotIdentity -RathenaRoot $rathenaRoot
    Write-Output (Format-SlotIdentity -Identity $slotIdentity)
    if ($slotIdentity.mode -eq 'STRICT' -and $slotIdentity.reason -eq 'PRODUCTION') { exit 0 }
    exit 2
  }
  'clear-stale-lock' { Clear-StaleLifecycleLock }
  'health' { Get-Health }
  'probe' { Get-Probe }
  'guard' { & (Join-Path $scriptRoot 'runtime-guard.ps1') -Slot Production -Action Guard; exit $LASTEXITCODE }
  'inventory' { & (Join-Path $scriptRoot 'runtime-guard.ps1') -Slot Production -Action Inventory; exit $LASTEXITCODE }
}
