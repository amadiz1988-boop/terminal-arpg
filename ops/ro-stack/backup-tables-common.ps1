# Shared helpers for backup-tables.ps1 and restore-tables.ps1 (dot-sourced; Windows PowerShell 5.1).
$CanonicalTarget = [ordered]@{ host = '127.0.0.1'; port = '3307'; database = 'ragnarok'; user = 'rathena_local' }
$DefaultSecretFile = 'C:\Users\Administrator\.ro-secrets\db-backup.json'

function New-PrivateDirectory([string]$Path) {
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetOwner($sid)
  $acl.SetAccessRuleProtection($true, $false)
  $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
  $acl.AddAccessRule($rule)
  # ACL is supplied at creation, before any credential or SQL bytes exist.
  [void][IO.Directory]::CreateDirectory($Path, $acl)
}

function Quote-Argument([string]$Value) {
  $quoted = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
  $quoted = [regex]::Replace($quoted, '(\\+)$', '$1$1')
  return '"' + $quoted + '"'
}

function Quote-Option([string]$Value) {
  return '"' + $Value.Replace('\', '\\').Replace('"', '\"').Replace("`r", '\r').Replace("`n", '\n').Replace("`t", '\t') + '"'
}

# Without -AllowOverride the target is the canonical constant: environment variables and the
# secret file may supply the password but never user, host, port or database.
function Resolve-DbSettings([string]$SecretFile, [bool]$AllowOverride) {
  $secrets = New-Object psobject
  if (-not $env:RO_DB_PASSWORD) { $secrets = [IO.File]::ReadAllText($SecretFile) | ConvertFrom-Json }
  function Pick([string]$EnvironmentName, [string]$Property, [string]$Fallback) {
    if (-not $AllowOverride) { return $Fallback }
    $value = [Environment]::GetEnvironmentVariable($EnvironmentName)
    if ($value) { return $value }
    if ($secrets.PSObject.Properties[$Property]) { return [string]$secrets.$Property }
    return $Fallback
  }
  $password = $env:RO_DB_PASSWORD
  if (-not $password -and $secrets.PSObject.Properties['databasePassword']) { $password = [string]$secrets.databasePassword }
  return [ordered]@{
    password = $password
    user     = (Pick 'RO_DB_USER' 'databaseUser' $CanonicalTarget.user)
    host     = (Pick 'RO_DB_HOST' 'databaseHost' $CanonicalTarget.host)
    port     = (Pick 'RO_DB_PORT' 'databasePort' $CanonicalTarget.port)
    database = (Pick 'RO_DB_NAME' 'databaseName' $CanonicalTarget.database)
  }
}

function Write-OptionFile([string]$Path, $Settings, $Encoding) {
  $options = "[client]`npassword=$(Quote-Option $Settings.password)`nuser=$(Quote-Option $Settings.user)`nhost=$(Quote-Option $Settings.host)`nport=$($Settings.port)`nprotocol=tcp`n"
  [IO.File]::WriteAllText($Path, $options, $Encoding)
}

# Returns the exit code, or $null after killing the child on timeout. Output is drained and discarded
# unless the caller passes [ref] variables, which then receive stdout and stderr text.
function Invoke-Client([string]$Executable, [string[]]$Arguments, [int]$TimeoutSeconds, [string]$InputPath = '', $StdoutText = $null, $StderrText = $null) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $Executable
  $info.Arguments = ($Arguments | ForEach-Object { Quote-Argument $_ }) -join ' '
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  if ($InputPath) { $info.RedirectStandardInput = $true }
  # The child receives credentials only through the private option file.
  foreach ($name in @('MYSQL_PWD', 'RO_DB_PASSWORD', 'RO_DB_USER', 'RO_DB_HOST', 'RO_DB_PORT', 'RO_DB_NAME', 'RO_BACKUP_MOCK_PASSWORD')) {
    $info.EnvironmentVariables.Remove($name)
  }
  $process = New-Object Diagnostics.Process
  $process.StartInfo = $info
  $inputStream = $null
  try {
    [void]$process.Start()
    # Drain both pipes concurrently. Never forward or persist client diagnostics.
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $copy = $null
    if ($InputPath) {
      $inputStream = [IO.File]::OpenRead($InputPath)
      $copy = $inputStream.CopyToAsync($process.StandardInput.BaseStream)
      try { [void]$copy.Wait($TimeoutSeconds * 1000) } catch {}
      try { $process.StandardInput.Close() } catch {}
    }
    $remaining = [Math]::Max(1, $TimeoutSeconds * 1000 - [int]$clock.ElapsedMilliseconds)
    if (-not $process.WaitForExit($remaining)) {
      try { $process.Kill() } catch {}
      [void]$process.WaitForExit(10000)
      return $null
    }
    [void]$process.WaitForExit()
    $outText = $stdout.GetAwaiter().GetResult()
    $errText = $stderr.GetAwaiter().GetResult()
    if ($null -ne $StdoutText) { $StdoutText.Value = $outText }
    if ($null -ne $StderrText) { $StderrText.Value = $errText }
    return $process.ExitCode
  } finally {
    if ($inputStream) { $inputStream.Dispose() }
    $process.Dispose()
  }
}
