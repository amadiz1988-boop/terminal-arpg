param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$Manifest = (Join-Path (Get-Location) 'public\ro\client\monsters\manifest.json'),
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-monster-actions')
)

# Read-only extraction of monster ACT/SPR pairs listed in the verified monster
# manifest. Every extracted file must match the SHA-256 already recorded there.
$ErrorActionPreference = 'Stop'
$archive = Join-Path $ClientDir 'data0.grf'
$expectedHash = '913402ACE1D3C67818B4F070650A07EB157A6D62DF9E394D596D59B4C7E6678A'
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw "官方 Client 缺少 $archive" }
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
  throw 'data0.grf 版本雜湊不符；請重新盤點素材後再轉換'
}
if (-not (Test-Path -LiteralPath (Join-Path $GrfLibraryDir 'GRF.dll') -PathType Leaf)) {
  throw "GrfCL 缺少 $GrfLibraryDir"
}
Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() |
  ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } |
  Where-Object { $null -ne $_ } |
  Select-Object -First 1
if ($null -eq $encodingType) { throw '無法載入 GrfCL EncodingService' }
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').SetValue(
  $null, [Text.Encoding]::GetEncoding(949), $null
)

$entries = (Get-Content -LiteralPath $Manifest -Raw -Encoding UTF8 | ConvertFrom-Json).PSObject.Properties |
  ForEach-Object { $_.Value } |
  Where-Object { $_.source.container -eq 'data0.grf' -and $_.source.act -and $_.source.spr }
[void](New-Item -ItemType Directory -Force -Path $OutDir)
$sha = [Security.Cryptography.SHA256]::Create()
$grf = [GRF.Core.GrfHolder]::new($archive)
$written = 0
try {
  foreach ($entry in $entries) {
    foreach ($kind in @('act', 'spr')) {
      $source = ($entry.source.$kind) -replace '/', '\'
      $file = $grf.FileTable[$source]
      if ($null -eq $file) { throw "來源缺少 $source" }
      [byte[]]$bytes = $file.GetDecompressedData()
      $hash = ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLowerInvariant()
      if ($hash -ne $entry.source."$($kind)Sha256") { throw "$($entry.key).$kind 雜湊與 manifest 不符" }
      [IO.File]::WriteAllBytes((Join-Path $OutDir "$($entry.key).$kind"), $bytes)
      $written += 1
    }
  }
} finally {
  $grf.Close()
}
Write-Output "RO_MONSTER_ACTIONS_EXTRACTED files=$written output=$OutDir"
