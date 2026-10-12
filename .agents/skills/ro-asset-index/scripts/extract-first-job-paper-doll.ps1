[CmdletBinding()]
param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-paper-doll-equipment'),
  [string]$MappingPath = (Join-Path (Get-Location) '.agents\skills\ro-asset-index\references\dashboard-paper-doll-visual-mappings.json')
)
$ErrorActionPreference = 'Stop'
$archive = Join-Path $ClientDir 'data0.grf'
if (-not (Test-Path -LiteralPath $archive)) { throw "Missing authorized Client archive: $archive" }
if (-not (Test-Path -LiteralPath $MappingPath)) { throw "Missing paper-doll visual mapping: $MappingPath" }
Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object { try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {} }
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() | ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } | Where-Object { $_ } | Select-Object -First 1
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').SetValue($null, [Text.Encoding]::GetEncoding(949), $null)
function Decode-Cp949([string]$hex) {
  $bytes = [byte[]]::new($hex.Length / 2)
  for ($index = 0; $index -lt $bytes.Length; $index += 1) {
    $bytes[$index] = [Convert]::ToByte($hex.Substring($index * 2, 2), 16)
  }
  return [Text.Encoding]::GetEncoding(949).GetString($bytes)
}
$human = Decode-Cp949 'c0ceb0a3c1b7'
$shieldRoot = Decode-Cp949 'b9e6c6d0'
$mapping = Get-Content -LiteralPath $MappingPath -Raw -Encoding UTF8 | ConvertFrom-Json
$jobs = $mapping.jobs
$sexes = $mapping.sexes
$weapons = $mapping.weaponVisuals
$shields = $mapping.shieldVisuals
[void](New-Item -ItemType Directory -Force -Path $OutDir)
$grf = [GRF.Core.GrfHolder]::new($archive)
$count = 0
try {
  foreach ($job in $jobs) {
    foreach ($sex in $sexes) {
      foreach ($weapon in $weapons) {
        if ($weapon.jobs -and $job.key -notin $weapon.jobs) { continue }
        $stem = "$($job.clientResource)_$($sex.clientResource)_$($weapon.clientResource)"
        $actSource = "data\sprite\$human\$($job.clientResource)\$stem.act"
        if ($null -eq $grf.FileTable[$actSource]) { continue }
        foreach ($extension in @('act', 'spr')) {
          $source = "data\sprite\$human\$($job.clientResource)\$stem.$extension"
          $entry = $grf.FileTable[$source]
          if ($null -eq $entry) { throw "Incomplete Client paper doll pair: $source" }
          [IO.File]::WriteAllBytes((Join-Path $OutDir "$($job.key)-$($sex.key)-$($weapon.key).$extension"), [byte[]]$entry.GetDecompressedData())
        }
        $count += 1
      }
      foreach ($itemId in $mapping.weaponItemOverrides) {
        $itemStem = "$($job.clientResource)_$($sex.clientResource)_$itemId"
        $actSource = "data\sprite\$human\$($job.clientResource)\$itemStem.act"
        if ($null -eq $grf.FileTable[$actSource]) { continue }
        foreach ($extension in @('act', 'spr')) {
          $source = "data\sprite\$human\$($job.clientResource)\$itemStem.$extension"
          $entry = $grf.FileTable[$source]
          if ($null -eq $entry) { throw "Incomplete Client item-specific paper doll pair: $source" }
          [IO.File]::WriteAllBytes((Join-Path $OutDir "$($job.key)-$($sex.key)-item$itemId.$extension"), [byte[]]$entry.GetDecompressedData())
        }
        $count += 1
      }
      foreach ($shield in $shields) {
        $shieldStem = "$($job.clientResource)_$($sex.clientResource)_$($shield.clientResource)"
        $actSource = "data\sprite\$shieldRoot\$($job.clientResource)\$shieldStem.act"
        if ($null -eq $grf.FileTable[$actSource]) { continue }
        foreach ($extension in @('act', 'spr')) {
          $source = "data\sprite\$shieldRoot\$($job.clientResource)\$shieldStem.$extension"
          $entry = $grf.FileTable[$source]
          if ($null -eq $entry) { throw "Incomplete Client shield paper doll pair: $source" }
          [IO.File]::WriteAllBytes((Join-Path $OutDir "$($job.key)-$($sex.key)-$($shield.key).$extension"), [byte[]]$entry.GetDecompressedData())
        }
        $count += 1
      }
    }
  }
} finally { $grf.Close() }
Write-Output "RO_PAPER_DOLL_EQUIPMENT_EXTRACTED pairs=$count output=$OutDir"
