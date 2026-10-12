param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-emotion')
)

# Read-only extraction of the original RO emotion bubble sprite (data\sprite\<effect>\emotion.*).
$ErrorActionPreference = 'Stop'
$archive = Join-Path $ClientDir 'data0.grf'
$expectedHash = '913402ACE1D3C67818B4F070650A07EB157A6D62DF9E394D596D59B4C7E6678A'
if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw "official client missing $archive" }
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
  throw 'data0.grf hash mismatch; re-inventory assets before conversion'
}
if (-not (Test-Path -LiteralPath (Join-Path $GrfLibraryDir 'GRF.dll') -PathType Leaf)) {
  throw "GrfCL missing at $GrfLibraryDir"
}
Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() |
  ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } |
  Where-Object { $null -ne $_ } |
  Select-Object -First 1
if ($null -eq $encodingType) { throw 'cannot load GrfCL EncodingService' }
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').SetValue(
  $null, [Text.Encoding]::GetEncoding(949), $null
)

[void](New-Item -ItemType Directory -Force -Path $OutDir)
$effectDir = -join ([char[]](0xC774, 0xD329, 0xD2B8))
$grf = [GRF.Core.GrfHolder]::new($archive)
try {
  foreach ($extension in @('act', 'spr')) {
    $source = "data\sprite\$effectDir\emotion.$extension"
    $entry = $grf.FileTable[$source]
    if ($null -eq $entry) { throw "source missing $source" }
    [IO.File]::WriteAllBytes((Join-Path $OutDir "emotion.$extension"), [byte[]]$entry.GetDecompressedData())
  }
} finally {
  $grf.Close()
}
Write-Output "RO_EMOTION_EXTRACTED output=$OutDir"
