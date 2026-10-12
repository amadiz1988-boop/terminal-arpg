[CmdletBinding()]
param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$MapInfoDir = (Join-Path (Get-Location) 'public\ro\data\map-info'),
  [string]$JobnameMappingPath = (Join-Path (Get-Location) '.agents\skills\ro-asset-index\references\dashboard-monster-jobname-mappings.json'),
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-asset-index-monsters')
)

$ErrorActionPreference = 'Stop'
$archives = @('data.grf', 'data0.grf', 'event.grf') |
  ForEach-Object { Join-Path $ClientDir $_ } |
  Where-Object { Test-Path -LiteralPath $_ }
if ($archives.Count -eq 0) { throw "No authorized Client GRF found under: $ClientDir" }
if (-not (Test-Path -LiteralPath (Join-Path $GrfLibraryDir 'GRF.dll'))) { throw "Missing GRF library: $GrfLibraryDir" }
if (-not (Test-Path -LiteralPath $MapInfoDir)) { throw "Missing Dashboard map info: $MapInfoDir" }
if (-not (Test-Path -LiteralPath $JobnameMappingPath)) { throw "Missing verified Client jobname mappings: $JobnameMappingPath" }

Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() |
  ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } |
  Where-Object { $null -ne $_ } |
  Select-Object -First 1
if ($null -eq $encodingType) { throw 'Unable to load GrfCL EncodingService' }
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').SetValue(
  $null,
  [Text.Encoding]::GetEncoding(949),
  $null
)

[void](New-Item -ItemType Directory -Force -Path $OutDir)
$monsterFolder = [Text.Encoding]::GetEncoding(949).GetString([byte[]](0xB8, 0xF3, 0xBD, 0xBA, 0xC5, 0xCD))
$holders = [Collections.Generic.List[object]]::new()
try {
  $grfs = foreach ($archive in $archives) {
    $grf = [GRF.Core.GrfHolder]::new($archive)
    $holders.Add($grf)
    [pscustomobject]@{ Name = [IO.Path]::GetFileName($archive); Holder = $grf }
  }
  $clientNames = @{}
  $jobnameMappings = Get-Content -LiteralPath $JobnameMappingPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($mapping in $jobnameMappings.entries) {
    $clientNames[[string]$mapping.aegisName] = [pscustomobject]@{
      ResourceName = [string]$mapping.resourceName
      Line = [int]$mapping.clientMappingLine
    }
  }

  $required = [ordered]@{}
  foreach ($file in Get-ChildItem -LiteralPath $MapInfoDir -Filter '*.json') {
    $map = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($monster in $map.monsters) {
      $aegisName = [string]$monster.aegisName
      if (-not $aegisName -or $required.Contains($aegisName)) { continue }
      $required[$aegisName] = [ordered]@{
        key = $aegisName.ToLowerInvariant()
        mobId = [int]$monster.id
        aegisName = $aegisName
        resourceName = ''
        zhHantName = [string]$monster.name
        enName = (($aegisName.ToLowerInvariant().Split('_') | ForEach-Object {
          if ($_.Length) { $_.Substring(0, 1).ToUpperInvariant() + $_.Substring(1) }
        }) -join ' ')
        level = [int]$monster.level
        race = [string]$monster.race
        size = [string]$monster.size
        element = [string]$monster.element
        clientMappingLine = 0
      }
    }
  }

  $missingMappings = [Collections.Generic.List[string]]::new()
  $missingSprites = [Collections.Generic.List[string]]::new()
  foreach ($definition in $required.Values) {
    $mapping = $clientNames[$definition.aegisName]
    if ($null -eq $mapping) { $missingMappings.Add($definition.aegisName); continue }
    $definition.resourceName = $mapping.ResourceName
    $definition.clientMappingLine = $mapping.Line
    foreach ($extension in @('act', 'spr')) {
      $source = "data\sprite\$monsterFolder\$($mapping.ResourceName).$extension"
      $asset = $null
      $archiveName = ''
      foreach ($candidate in $grfs) {
        $entry = $candidate.Holder.FileTable[$source]
        if ($null -ne $entry) { $asset = $entry; $archiveName = $candidate.Name; break }
      }
      if ($null -eq $asset) { $missingSprites.Add("$($definition.aegisName):$source"); continue }
      [IO.File]::WriteAllBytes(
        (Join-Path $OutDir "$($definition.key).$extension"),
        [byte[]]$asset.GetDecompressedData()
      )
      $definition["${extension}Container"] = $archiveName
    }
  }
  if ($missingMappings.Count -or $missingSprites.Count) {
    throw "Monster asset sync incomplete. missingMappings=$($missingMappings -join ',') missingSprites=$($missingSprites -join ',')"
  }
  $required.Values | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $OutDir 'definitions.json') -Encoding UTF8
  Write-Output "RO_ASSET_INDEX_MONSTERS_EXTRACTED monsters=$($required.Count) output=$OutDir"
} finally {
  foreach ($holder in $holders) { $holder.Close() }
}
