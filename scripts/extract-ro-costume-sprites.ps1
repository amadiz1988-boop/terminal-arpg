param(
  [Parameter(Mandatory = $true)][string]$ListFile,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [Parameter(Mandatory = $true)][string]$ResultFile,
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [int]$MaxFiles = 4000,
  [long]$MaxBytes = 536870912
)

# G8L-211 W-ASSET: read-only GRF extraction for the costume paperdoll generator.
# Opens the official client GRFs through GrfCL (never writes to the client),
# copies exactly the listed entries into $OutDir and writes one TSV line per
# requested entry: <path> <grf|MISSING> <bytes> <sha256> <alsoIn>.
# Priority when the same entry is in several archives: data.grf > data0.grf >
# event.grf (data.grf is the patched archive; INFERENCE, recorded per entry).
# Caps: at most $MaxFiles entries and $MaxBytes extracted bytes per run.

$ErrorActionPreference = 'Stop'
$archives = @('data.grf', 'data0.grf', 'event.grf')
foreach ($name in $archives) {
  if (-not (Test-Path -LiteralPath (Join-Path $ClientDir $name))) {
    throw "Official client archive was not found: $name"
  }
}
if (-not (Test-Path -LiteralPath $GrfLibraryDir)) {
  throw "GrfCL library directory was not found: $GrfLibraryDir"
}
$utf8 = [Text.UTF8Encoding]::new($false)
$wanted = [IO.File]::ReadAllLines((Resolve-Path -LiteralPath $ListFile), $utf8) |
  Where-Object { $_.Trim().Length -gt 0 } |
  ForEach-Object { $_.Trim() } |
  Sort-Object -Unique
if ($wanted.Count -gt $MaxFiles) {
  throw "Requested $($wanted.Count) entries, over the cap of $MaxFiles"
}

Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() |
  ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } |
  Where-Object { $null -ne $_ } |
  Select-Object -First 1
if ($null -eq $encodingType) { throw 'GrfCL EncodingService could not be loaded' }
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').
  SetValue($null, [Text.Encoding]::GetEncoding(949), $null)

$sha = [Security.Cryptography.SHA256]::Create()
$found = @{}
$also = @{}
$holders = @()
try {
  foreach ($name in $archives) {
    $grf = [GRF.Core.GrfHolder]::new((Join-Path $ClientDir $name))
    $holders += $grf
    foreach ($path in $wanted) {
      $entry = $grf.FileTable.TryGet($path)
      if ($null -eq $entry) { continue }
      if ($found.ContainsKey($path)) { $also[$path] = ($also[$path] + $name + ';'); continue }
      $found[$path] = @{ Grf = $name; Entry = $entry }
    }
  }
  $total = 0L
  $lines = [Collections.Generic.List[string]]::new()
  foreach ($path in $wanted) {
    if (-not $found.ContainsKey($path)) {
      $lines.Add("$path`tMISSING`t0`t-`t-")
      continue
    }
    $bytes = [byte[]]$found[$path].Entry.GetDecompressedData()
    $total += $bytes.Length
    if ($total -gt $MaxBytes) { throw "Extracted bytes over the cap of $MaxBytes" }
    $target = Join-Path $OutDir ($path -replace '/', '\')
    [void](New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target))
    [IO.File]::WriteAllBytes($target, $bytes)
    $hex = -join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
    $alsoIn = if ($also.ContainsKey($path)) { $also[$path].TrimEnd(';') } else { '-' }
    $lines.Add("$path`t$($found[$path].Grf)`t$($bytes.Length)`t$hex`t$alsoIn")
  }
  [IO.File]::WriteAllLines($ResultFile, $lines, $utf8)
} finally {
  foreach ($grf in $holders) { $grf.Close() }
  $sha.Dispose()
}
Write-Output "RO_COSTUME_EXTRACT requested=$($wanted.Count) found=$($found.Count) bytes=$total"
