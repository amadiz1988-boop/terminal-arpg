[CmdletBinding()]
param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-paper-doll-headgear'),
  [string]$MappingPath = (Join-Path (Get-Location) '.agents\skills\ro-asset-index\references\dashboard-headgear-view-mappings.json')
)

$ErrorActionPreference = 'Stop'
$archive = Join-Path $ClientDir 'data0.grf'
if (-not (Test-Path -LiteralPath $archive)) { throw "Missing authorized Client archive: $archive" }
if (-not (Test-Path -LiteralPath (Join-Path $GrfLibraryDir 'GRF.dll'))) { throw "Missing GRF library: $GrfLibraryDir" }

Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() |
  ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } |
  Where-Object { $_ } |
  Select-Object -First 1
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').SetValue(
  $null,
  [Text.Encoding]::GetEncoding(949),
  $null
)

if (-not (Test-Path -LiteralPath $MappingPath)) { throw "Missing headgear mapping: $MappingPath" }
$assets = @((Get-Content -LiteralPath $MappingPath -Raw -Encoding UTF8 | ConvertFrom-Json).entries)
$accessoryFolder = -join ([char]0xC545, [char]0xC138, [char]0xC0AC, [char]0xB9AC)
$sexes = [ordered]@{
  male = [string][char]0xB0A8
  female = [string][char]0xC5EC
}
[void](New-Item -ItemType Directory -Force -Path $OutDir)
$grf = [GRF.Core.GrfHolder]::new($archive)
$count = 0
try {
  foreach ($asset in $assets) {
    foreach ($sex in $sexes.GetEnumerator()) {
      $sourceStem = "data\sprite\$accessoryFolder\$($sex.Value)\$($sex.Value)_$($asset.resource)"
      $targetStem = "view-$($asset.viewId)-$($asset.slot)-$($sex.Key)"
      foreach ($extension in @('act', 'spr')) {
        $source = "$sourceStem.$extension"
        $entry = $grf.FileTable[$source]
        if ($null -eq $entry) { throw "Missing Client headgear asset: $source" }
        [IO.File]::WriteAllBytes(
          (Join-Path $OutDir "$targetStem.$extension"),
          [byte[]]$entry.GetDecompressedData()
        )
      }
      $count += 1
    }
  }
} finally {
  $grf.Close()
}

Write-Output "RO_DASHBOARD_HEADGEAR_EXTRACTED pairs=$count output=$OutDir"
