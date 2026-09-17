[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet('setup', 'start', 'stop', 'health', 'probe', 'map-stop', 'map-start', 'map-restart')]
  [string]$Action,
  [string]$DatabaseRootPassword = $env:RO_DB_ROOT_PASSWORD,
  [switch]$StopDatabase
)

$ErrorActionPreference = 'Stop'
$scriptRoot = $PSScriptRoot
$projectRoot = (Resolve-Path (Join-Path $scriptRoot '..\..')).Path
$config = Invoke-Expression (Get-Content (Join-Path $scriptRoot 'stack.config.psd1') -Raw)
$runtimeRoot = Join-Path $projectRoot '.local\ro-stack'
$rathenaRoot = Join-Path $runtimeRoot 'rathena'
$openkoreRoot = Join-Path $runtimeRoot 'openkore'
$logsRoot = Join-Path $runtimeRoot 'logs'
$statePath = Join-Path $runtimeRoot 'state.json'
$secretsPath = Join-Path $runtimeRoot 'secrets.json'

# Map-only lifecycle bounds. Process control is always bounded: a stop or a
# start either reaches a verified terminal state inside these windows or fails
# loudly without touching login/char.
$mapStopTimeoutSeconds = 15
$mapStartTimeoutSeconds = 120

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
  $client = Find-MariaDbClient
  $previousPassword = $env:MYSQL_PWD
  $env:MYSQL_PWD = $Password
  try {
    $arguments = @('--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$config.MariaDbPort, '-u', 'root', '-N', '-e', $Sql)
    if ($Database) { $arguments = @('--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', [string]$config.MariaDbPort, '-u', 'root', '-N', $Database, '-e', $Sql) }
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
  $content = Get-Content (Join-Path $scriptRoot "templates\$TemplateName") -Raw
  $content = $content.Replace('{{DB_PORT}}', [string]$config.MariaDbPort)
  $content = $content.Replace('{{LOGIN_PORT}}', [string]$config.LoginPort)
  $content = $content.Replace('{{CHARACTER_PORT}}', [string]$config.CharacterPort)
  $content = $content.Replace('{{MAP_PORT}}', [string]$config.MapPort)
  $content = $content.Replace('{{DB_USER}}', [string]$config.DatabaseUser)
  $content = $content.Replace('{{DB_PASSWORD}}', [string]$Secrets.databasePassword)
  $content = $content.Replace('{{MAIN_DATABASE}}', [string]$config.MainDatabase)
  $content = $content.Replace('{{LOG_DATABASE}}', [string]$config.LogDatabase)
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

function Get-StackState {
  if (-not (Test-Path $statePath)) { return $null }
  return Get-Content $statePath -Raw | ConvertFrom-Json
}

function Save-StackState {
  param([object]$State)
  $payload = [pscustomobject]@{
    startedAt = [long]$State.startedAt
    processes = @($State.processes)
  }
  $payload | ConvertTo-Json -Depth 4 |
    ForEach-Object { [IO.File]::WriteAllText($statePath, $_, [Text.UTF8Encoding]::new($false)) }
}

function Get-TrackedEntry {
  param([object]$State, [string]$Name)
  if (-not $State) { return $null }
  return @(@($State.processes) | Where-Object { $_.name -eq $Name }) | Select-Object -First 1
}

function Remove-TrackedEntry {
  param([object]$State, [string]$Name)
  $State.processes = @(@($State.processes) | Where-Object { $_.name -ne $Name })
  Save-StackState $State
}

function Stop-TrackedProcesses {
  if (-not (Test-Path $statePath)) { return }
  $state = Get-Content $statePath -Raw | ConvertFrom-Json
  # Safe stop order: map (5122) -> char (6122) -> login (6901), so downstream
  # servers disconnect before their upstream. Any other tracked entry is
  # stopped afterwards. Each stop is bounded to 10 seconds.
  $shutdownOrder = @('map', 'char', 'login')
  $entries = @($state.processes)
  $ordered = @()
  foreach ($name in $shutdownOrder) {
    $ordered += @($entries | Where-Object { $_.name -eq $name })
  }
  $ordered += @($entries | Where-Object { $_.name -notin $shutdownOrder })
  foreach ($entry in $ordered) {
    $process = Get-TrackedProcess $entry ([long]$state.startedAt)
    if ($process) {
      Stop-Process -Id $process.Id -Force
      $deadline = [DateTime]::UtcNow.AddSeconds(10)
      while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $process.Id -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 200
      }
    }
  }
  Remove-Item -LiteralPath $statePath -Force
}

function Get-MapServerEnvironment {
  # The single canonical map-server environment. Full-stack start and
  # map-only start both consume this, so map-only restart can never drift
  # from the production configuration built by `start`.
  return [ordered]@{
    PERSISTENT_AGENT_ENABLED            = if ($config.PersistentAgentEnabled) { '1' } else { '0' }
    PERSISTENT_AGENT_ALLOWLIST          = (@($config.PersistentAgentAccountAllowlist) -join ',')
    PERSISTENT_AGENT_POLL_MS            = [string]$config.PersistentAgentPollMilliseconds
    PERSISTENT_AGENT_FARM_MAPS          = (@($config.PersistentAgentFarmMapAllowlist) -join ',')
    PERSISTENT_AGENT_FARM_MOBS          = (@($config.PersistentAgentFarmMobAllowlist) -join ',')
    PERSISTENT_AGENT_LOOT_ENABLED       = if ($config.PersistentAgentLootEnabled) { '1' } else { '0' }
    PERSISTENT_AGENT_SKILL_ENABLED      = if ($config.PersistentAgentSkillEnabled) { '1' } else { '0' }
    PERSISTENT_AGENT_SKILLS             = (@($config.PersistentAgentSkillAllowlist) -join ',')
    PERSISTENT_AGENT_SURVIVAL_ENABLED   = if ($config.PersistentAgentSurvivalEnabled) { '1' } else { '0' }
    PERSISTENT_AGENT_HP_THRESHOLD_PCT   = [string]$config.PersistentAgentHpThresholdPercent
    PERSISTENT_AGENT_HP_SAFE_PCT        = [string]$config.PersistentAgentHpSafePercent
    PERSISTENT_AGENT_SP_THRESHOLD_PCT   = [string]$config.PersistentAgentSpThresholdPercent
    PERSISTENT_AGENT_SP_SAFE_PCT        = [string]$config.PersistentAgentSpSafePercent
    PERSISTENT_AGENT_HP_ITEMS           = (@($config.PersistentAgentHpItemAllowlist) -join ',')
    PERSISTENT_AGENT_SP_ITEMS           = (@($config.PersistentAgentSpItemAllowlist) -join ',')
    PERSISTENT_AGENT_RECOVERY_SKILLS    = (@($config.PersistentAgentRecoverySkillAllowlist) -join ',')
    PERSISTENT_AGENT_DEATH_RECOVERY_ENABLED = if ($config.PersistentAgentDeathRecoveryEnabled) { '1' } else { '0' }
    PERSISTENT_AGENT_RESPAWN_DELAY_MS   = [string]$config.PersistentAgentRespawnDelayMilliseconds
    PERSISTENT_AGENT_RESPAWN_MAX_ATTEMPTS = [string]$config.PersistentAgentRespawnMaxAttempts
  }
}

function Start-StackServerProcess {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$FileName,
    [Parameter(Mandatory = $true)][string]$Stamp
  )
  $path = Join-Path $rathenaRoot $FileName
  $out = Join-Path $logsRoot "$Stamp-$Name.out.log"
  $err = Join-Path $logsRoot "$Stamp-$Name.err.log"
  $serverEnvironment = if ($Name -eq 'map') { Get-MapServerEnvironment } else { [ordered]@{} }
  $previous = [ordered]@{}
  foreach ($key in $serverEnvironment.Keys) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key)
    [Environment]::SetEnvironmentVariable($key, [string]$serverEnvironment[$key])
  }
  try {
    $process = Start-Process -FilePath $path -WorkingDirectory $rathenaRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  } finally {
    foreach ($key in $serverEnvironment.Keys) {
      [Environment]::SetEnvironmentVariable($key, $previous[$key])
    }
  }
  return [pscustomobject]@{ name=$Name; id=$process.Id; path=$path; stdout=$out; stderr=$err }
}

function Wait-MapServerReady {
  param(
    [Parameter(Mandatory = $true)][int]$ProcessId,
    [Parameter(Mandatory = $true)][string]$LogPath,
    [int]$Seconds = 120
  )
  # Bounded wait: succeeds only when the map port is listening AND the map
  # server logged its char-server link. If the process exits first, fail
  # immediately instead of waiting out the whole window.
  $deadline = [DateTime]::UtcNow.AddSeconds($Seconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (Test-Path $LogPath) {
      $ready = Select-String -LiteralPath $LogPath -SimpleMatch "Server is 'ready' and listening" -Quiet
      $linked = Select-String -LiteralPath $LogPath -SimpleMatch 'Successfully logged on to Char Server' -Quiet
      if ($ready -and $linked -and (Test-TcpPort $config.MapPort 500)) { return }
    }
    if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) {
      throw "map-server exited during startup (pid $ProcessId)."
    }
    Start-Sleep -Milliseconds 500
  }
  throw "map-server startup timed out after ${Seconds}s."
}

function Assert-MapStartPreconditions {
  $state = Get-StackState
  if (-not $state) {
    throw 'MAP_START_PRECONDITION_FAILED: no tracked stack state (state.json missing). Refusing map-only start into an untracked stack.'
  }
  foreach ($name in @('login', 'char')) {
    $entry = Get-TrackedEntry $state $name
    if (-not $entry) { throw "MAP_START_PRECONDITION_FAILED: $name is not tracked in state.json." }
    if (-not (Get-TrackedProcess $entry ([long]$state.startedAt))) {
      throw "MAP_START_PRECONDITION_FAILED: tracked $name process is not running."
    }
  }
  if (-not (Test-TcpPort $config.LoginPort)) {
    throw "MAP_START_PRECONDITION_FAILED: login port $($config.LoginPort) is not listening."
  }
  if (-not (Test-TcpPort $config.CharacterPort)) {
    throw "MAP_START_PRECONDITION_FAILED: char port $($config.CharacterPort) is not listening."
  }
  if (-not (Test-Path -LiteralPath (Join-Path $rathenaRoot 'map-server.exe'))) {
    throw 'MAP_START_PRECONDITION_FAILED: map-server.exe runtime file is missing.'
  }
  $existing = Get-TrackedEntry $state 'map'
  if ($existing) {
    $process = Get-TrackedProcess $existing ([long]$state.startedAt)
    if ($process) { throw "MAP_START_ALREADY_RUNNING: tracked map-server (pid $($process.Id)) is already running." }
  }
  if (Test-TcpPort $config.MapPort) {
    throw "MAP_START_PRECONDITION_FAILED: map port $($config.MapPort) is already listening."
  }
}

function Stop-MapServer {
  $state = Get-StackState
  if (-not $state) {
    Write-Host 'MAP_STOPPED: map-server is not running (no tracked stack state).'
    return
  }
  $mapEntry = Get-TrackedEntry $state 'map'
  $mapProcess = if ($mapEntry) { Get-TrackedProcess $mapEntry ([long]$state.startedAt) } else { $null }
  if (-not $mapProcess) {
    # Intentionally idempotent: a stale or missing map entry is cleaned up and
    # the port is still verified closed before reporting success.
    if ($mapEntry) { Remove-TrackedEntry $state 'map' }
    if (Test-TcpPort $config.MapPort) {
      throw "MAP_STOP_FAILED: map port $($config.MapPort) is listening but no tracked map-server process exists."
    }
    Write-Host 'MAP_STOPPED: map-server already stopped; login/char left untouched.'
    return
  }
  # rAthena exposes no graceful shutdown channel here; the canonical stop
  # primitive used by full-stack stop is a bounded, PID-targeted force stop.
  Stop-Process -Id $mapProcess.Id -Force
  $deadline = [DateTime]::UtcNow.AddSeconds($mapStopTimeoutSeconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (-not (Get-Process -Id $mapProcess.Id -ErrorAction SilentlyContinue)) { break }
    Start-Sleep -Milliseconds 200
  }
  if (Get-Process -Id $mapProcess.Id -ErrorAction SilentlyContinue) {
    throw "MAP_STOP_TIMEOUT: map-server pid $($mapProcess.Id) did not exit within ${mapStopTimeoutSeconds}s."
  }
  $deadline = [DateTime]::UtcNow.AddSeconds($mapStopTimeoutSeconds)
  while ([DateTime]::UtcNow -lt $deadline) {
    if (-not (Test-TcpPort $config.MapPort 500)) { break }
    Start-Sleep -Milliseconds 250
  }
  if (Test-TcpPort $config.MapPort) {
    throw "MAP_STOP_PORT_OPEN: map port $($config.MapPort) is still listening after stopping pid $($mapProcess.Id)."
  }
  # Remove only the map entry: login/char PIDs and startedAt stay tracked.
  Remove-TrackedEntry $state 'map'
  foreach ($name in @('login', 'char')) {
    $entry = Get-TrackedEntry $state $name
    if (-not (Get-TrackedProcess $entry ([long]$state.startedAt))) {
      throw "MAP_STOP_UNEXPECTED: $name was not preserved by map-only stop."
    }
  }
  Write-Host "MAP_STOPPED: pid=$($mapProcess.Id) port=$($config.MapPort) closed; login/char preserved."
}

function Start-MapServer {
  Assert-MapStartPreconditions
  $state = Get-StackState
  $stale = Get-TrackedEntry $state 'map'
  if ($stale) { Remove-TrackedEntry $state 'map' }
  New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $entry = Start-StackServerProcess -Name 'map' -FileName 'map-server.exe' -Stamp $stamp
  $state.processes = @(@($state.processes)) + $entry
  Save-StackState $state
  try {
    Wait-MapServerReady -ProcessId $entry.id -LogPath $entry.stdout -Seconds $mapStartTimeoutSeconds
  } catch {
    $failure = $_.Exception.Message
    # Failure containment: stop only the map process this action started and
    # drop its tracking entry. login/char are never restarted or killed.
    $failed = Get-Process -Id $entry.id -ErrorAction SilentlyContinue
    if ($failed) {
      Stop-Process -Id $entry.id -Force
      $deadline = [DateTime]::UtcNow.AddSeconds($mapStopTimeoutSeconds)
      while ([DateTime]::UtcNow -lt $deadline) {
        if (-not (Get-Process -Id $entry.id -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 200
      }
    }
    $current = Get-StackState
    if ($current) { Remove-TrackedEntry $current 'map' }
    throw "MAP_START_FAILED: $failure"
  }
  Write-Host "MAP_STARTED: pid=$($entry.id) port=$($config.MapPort) listening; login/char preserved."
}

function Restart-MapServer {
  Stop-MapServer
  Start-MapServer
}

function Get-StackLifecycleState {
  # Distinguishes an intentional map-only stop from corruption so operator
  # flows do not read a deliberate map stop as a broken stack.
  if (-not (Test-Path $statePath)) { return 'UNTRACKED' }
  $state = Get-StackState
  $loginEntry = Get-TrackedEntry $state 'login'
  $charEntry = Get-TrackedEntry $state 'char'
  $loginUp = $loginEntry -and (Get-TrackedProcess $loginEntry ([long]$state.startedAt)) -and (Test-TcpPort $config.LoginPort)
  $charUp = $charEntry -and (Get-TrackedProcess $charEntry ([long]$state.startedAt)) -and (Test-TcpPort $config.CharacterPort)
  if (-not ($loginUp -and $charUp)) { return 'MAP_UNHEALTHY' }
  $mapEntry = Get-TrackedEntry $state 'map'
  $mapPort = Test-TcpPort $config.MapPort
  if (-not $mapEntry) {
    if ($mapPort) { return 'MAP_UNHEALTHY' }
    return 'MAP_STOPPED_INTENTIONALLY'
  }
  $mapProcess = Get-TrackedProcess $mapEntry ([long]$state.startedAt)
  if (-not $mapProcess) { return 'MAP_UNHEALTHY' }
  $mapLinked = (Test-Path $mapEntry.stdout) -and (Select-String -LiteralPath $mapEntry.stdout -SimpleMatch 'Successfully logged on to Char Server' -Quiet)
  if ($mapPort -and $mapLinked) { return 'FULL_STACK_HEALTHY' }
  $mapAgeSeconds = ((Get-Date) - $mapProcess.StartTime).TotalSeconds
  if ($mapAgeSeconds -le $mapStartTimeoutSeconds) { return 'MAP_STARTING' }
  return 'MAP_UNHEALTHY'
}

function Setup-Stack {
  if ([string]::IsNullOrWhiteSpace($DatabaseRootPassword)) {
    throw 'Set RO_DB_ROOT_PASSWORD before running setup.'
  }
  $service = Get-Service -Name $config.MariaDbService -ErrorAction SilentlyContinue
  if (-not $service) { throw "Dedicated MariaDB service $($config.MariaDbService) was not found." }
  if ($service.Status -ne 'Running') { Start-Service $config.MariaDbService }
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
  $patchHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $persistentAgentPatch).Hash.ToLowerInvariant()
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
  Expand-Template 'openkore-servers.txt' (Join-Path $openkoreRoot 'tables\ghost-island-servers.txt') $secrets
  Copy-Item (Join-Path $scriptRoot 'templates\Headless.pm') (Join-Path $openkoreRoot 'src\Interface\Headless.pm') -Force
  $academyNpc = Join-Path $rathenaRoot 'npc\custom\terminal_academy_job_change.txt'
  Copy-Item (Join-Path $scriptRoot 'templates\terminal_academy_job_change.txt') $academyNpc -Force
  $customScripts = Join-Path $rathenaRoot 'npc\scripts_custom.conf'
  $academyNpcEntry = 'npc: npc/custom/terminal_academy_job_change.txt'
  if (-not (Select-String -LiteralPath $customScripts -SimpleMatch $academyNpcEntry -Quiet)) {
    Add-Content -LiteralPath $customScripts -Value "`r`n$academyNpcEntry" -Encoding utf8
  }
  $dbPassword = [string]$secrets.databasePassword
  $createSql = "CREATE DATABASE IF NOT EXISTS $($config.MainDatabase) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; " +
    "CREATE DATABASE IF NOT EXISTS $($config.LogDatabase) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; " +
    "CREATE USER IF NOT EXISTS '$($config.DatabaseUser)'@'127.0.0.1' IDENTIFIED BY '$dbPassword'; " +
    "ALTER USER '$($config.DatabaseUser)'@'127.0.0.1' IDENTIFIED BY '$dbPassword'; " +
    "GRANT ALL PRIVILEGES ON $($config.MainDatabase).* TO '$($config.DatabaseUser)'@'127.0.0.1'; " +
    "GRANT ALL PRIVILEGES ON $($config.LogDatabase).* TO '$($config.DatabaseUser)'@'127.0.0.1'; FLUSH PRIVILEGES;"
  Invoke-MariaDb $DatabaseRootPassword $createSql

  $mainTables = Invoke-MariaDb $DatabaseRootPassword "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='$($config.MainDatabase)';"
  if ([int]$mainTables -eq 0) {
    $sqlRoot = (Join-Path $rathenaRoot 'sql-files').Replace('\', '/')
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/main.sql" $config.MainDatabase
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/web.sql" $config.MainDatabase
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/roulette_default_data.sql" $config.MainDatabase
    Invoke-MariaDb $DatabaseRootPassword "source $sqlRoot/logs.sql" $config.LogDatabase
  }
  $persistentAgentMigration = (Join-Path $scriptRoot 'sql\001-persistent-agent.sql').Replace('\', '/')
  Invoke-MariaDb $DatabaseRootPassword "source $persistentAgentMigration" $config.MainDatabase
  $interUser = [string]$secrets.interServerUser
  $interPassword = [string]$secrets.interServerPassword
  $internalSql = "INSERT INTO login (account_id,userid,user_pass,sex,email) VALUES (1,'$interUser','$interPassword','S','server@local.invalid') " +
    "ON DUPLICATE KEY UPDATE userid=VALUES(userid),user_pass=VALUES(user_pass),sex='S';"
  Invoke-MariaDb $DatabaseRootPassword $internalSql $config.MainDatabase
  Write-Host "RO local stack setup completed. rAthena=$($config.RAthenaCommit) OpenKore=$($config.OpenKoreCommit)"
}

function Start-Stack {
  if (-not (Test-Path (Join-Path $rathenaRoot 'login-server.exe'))) { throw 'Run setup first.' }
  if (Test-Path $statePath) { throw 'A runtime state already exists. Run health or stop first.' }
  $service = Get-Service -Name $config.MariaDbService
  if ($service.Status -ne 'Running') { Start-Service $config.MariaDbService }
  New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $processes = @()
  try {
    foreach ($server in @(
      @{ name='login'; file='login-server.exe'; delay=2 },
      @{ name='char'; file='char-server.exe'; delay=3 },
      @{ name='map'; file='map-server.exe'; delay=0 }
    )) {
      $entry = Start-StackServerProcess -Name $server.name -FileName $server.file -Stamp $stamp
      $processes += $entry
      [pscustomobject]@{ startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); processes=$processes } |
        ConvertTo-Json -Depth 4 | ForEach-Object { [IO.File]::WriteAllText($statePath, $_, [Text.UTF8Encoding]::new($false)) }
      if ($server.delay -gt 0) { Start-Sleep -Seconds $server.delay }
    }
    foreach ($entry in $processes) {
      if ($entry.name -eq 'map') { continue }
      $ready = switch ($entry.name) { login {'The login-server is ready'} char {'The char-server is ready'} }
      Wait-LogText $entry.stdout $ready
    }
    $character = $processes | Where-Object name -eq 'char'
    $map = $processes | Where-Object name -eq 'map'
    Wait-LogText $character.stdout 'Connected to login-server'
    # The map server readiness/link wait is the SAME primitive used by
    # map-start, so full start and map-only start cannot drift apart.
    Wait-MapServerReady -ProcessId $map.id -LogPath $map.stdout -Seconds $mapStartTimeoutSeconds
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
  $checks.stackState = Get-StackLifecycleState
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
  $checks.stackState = Get-StackLifecycleState
  [pscustomobject]$checks | Format-List
  $healthy = $checks.databaseService -and $checks.databasePort -and $checks.databaseLoopbackOnly -and $checks.loginPort -and $checks.characterPort -and $checks.mapPort -and $checks.trackedProcesses -and $checks.serverLinks -and $checks.mainTables -ge 60 -and $checks.logTables -ge 10
  if (-not $healthy) { exit 1 }
}

switch ($Action) {
  'setup' { Setup-Stack }
  'start' { Start-Stack }
  'stop' {
    Stop-TrackedProcesses
    if ($StopDatabase) {
      $service = Get-Service -Name $config.MariaDbService -ErrorAction SilentlyContinue
      if ($service -and $service.Status -ne 'Stopped') { Stop-Service $config.MariaDbService }
    }
    Write-Host 'RO game services stopped. MariaDB remains available unless -StopDatabase is supplied.'
  }
  'health' { Get-Health }
  'probe' { Get-Probe }
  'map-stop' { Stop-MapServer }
  'map-start' { Start-MapServer }
  'map-restart' { Restart-MapServer }
}
