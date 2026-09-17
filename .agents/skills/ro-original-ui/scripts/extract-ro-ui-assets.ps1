[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$RequestPath,
  [Parameter(Mandatory = $true)][string]$OutDir,
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files"
)

$ErrorActionPreference = 'Stop'
$archives = @('data.grf', 'data0.grf', 'event.grf') |
  ForEach-Object { Join-Path $ClientDir $_ } |
  Where-Object { Test-Path -LiteralPath $_ }
if ($archives.Count -eq 0) { throw "找不到原廠 GRF：$ClientDir" }
if (-not (Test-Path -LiteralPath (Join-Path $GrfLibraryDir 'GRF.dll'))) {
  throw "找不到唯讀 GRF 函式庫：$GrfLibraryDir"
}

Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() |
  ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } |
  Where-Object { $null -ne $_ } |
  Select-Object -First 1
$displayEncoding = $encodingType.GetProperty(
  'DisplayEncoding',
  [Reflection.BindingFlags]'Public,Static'
)
$displayEncoding.SetValue($null, [Text.Encoding]::GetEncoding(949), $null)

[void](New-Item -ItemType Directory -Force -Path $OutDir)
$requests = Get-Content -LiteralPath $RequestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$holders = [Collections.Generic.List[object]]::new()
$entries = [Collections.Generic.List[object]]::new()
$results = [Collections.Generic.List[object]]::new()

function Get-Sha256([byte[]]$Bytes) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    return ([BitConverter]::ToString($sha.ComputeHash($Bytes))).Replace('-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

try {
  foreach ($archive in $archives) {
    $holder = [GRF.Core.GrfHolder]::new($archive, [GRF.Core.GrfLoadOptions]::OpenOrNew)
    $holders.Add($holder)
    foreach ($entry in $holder.FileTable) {
      $entries.Add([pscustomobject]@{
        Archive = [IO.Path]::GetFileName($archive)
        Entry = $entry
        NormalizedPath = ([string]$entry.RelativePath).Replace('/', '\')
      })
    }
  }

  foreach ($request in $requests) {
    $suffix = ([string]$request.pathSuffix).Replace('/', '\')
    $matches = @($entries | Where-Object {
      ($null -eq $request.archive -or $_.Archive -eq [string]$request.archive) -and
      $_.NormalizedPath.EndsWith($suffix, [StringComparison]::OrdinalIgnoreCase)
    })
    if ($matches.Count -ne 1) {
      $results.Add([ordered]@{
        id = [string]$request.id
        status = if ($matches.Count -eq 0) { 'missing' } else { 'ambiguous' }
        pathSuffix = $suffix
        matchCount = $matches.Count
      })
      continue
    }

    $match = $matches[0]
    $bytes = [byte[]]$match.Entry.GetDecompressedData()
    $target = Join-Path $OutDir ([string]$request.outputName)
    [IO.File]::WriteAllBytes($target, $bytes)
    $width = if ($bytes.Length -ge 26) { [BitConverter]::ToInt32($bytes, 18) } else { $null }
    $height = if ($bytes.Length -ge 26) { [Math]::Abs([BitConverter]::ToInt32($bytes, 22)) } else { $null }
    $results.Add([ordered]@{
      id = [string]$request.id
      status = 'extracted'
      sourceArchive = $match.Archive
      sourcePath = $match.NormalizedPath
      output = [IO.Path]::GetFullPath($target)
      bytes = $bytes.Length
      width = $width
      height = $height
      sha256 = Get-Sha256 $bytes
    })
  }
} finally {
  foreach ($holder in $holders) { $holder.Close() }
}

$results | ConvertTo-Json -Depth 5
