param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-world-map')
)

$ErrorActionPreference = 'Stop'
$archive = Join-Path $ClientDir 'data.grf'
if (-not (Test-Path -LiteralPath $archive)) {
  throw "Official client data.grf was not found: $archive"
}
if (-not (Test-Path -LiteralPath (Join-Path $GrfLibraryDir 'GRF.dll'))) {
  throw "GrfCL library directory was not found: $GrfLibraryDir"
}

Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object {
  try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {}
}
[void](New-Item -ItemType Directory -Force -Path $OutDir)

$grf = [GRF.Core.GrfHolder]::new($archive, [GRF.Core.GrfLoadOptions]::OpenOrNew)
try {
  $imageEntry = $grf.FileTable | Where-Object { $_.FileName -ieq 'worldmap_mob.bmp' } | Select-Object -First 1
  $tableEntry = $grf.FileTable['data\luafiles514\lua files\worldviewdata\worldviewdata_table.lub']
  if ($null -eq $imageEntry) { throw 'Official worldmap_mob.bmp was not found in data.grf' }
  if ($null -eq $tableEntry) { throw 'Official worldviewdata_table.lub was not found in data.grf' }

  $imagePath = Join-Path $OutDir 'worldmap_mob.bmp'
  [IO.File]::WriteAllBytes($imagePath, [byte[]]$imageEntry.GetDecompressedData())
  Add-Type -AssemblyName System.Drawing
  $bitmap = [Drawing.Image]::FromFile($imagePath)
  try {
    $bitmap.Save(
      (Join-Path $OutDir 'worldmap_mob.png'),
      [Drawing.Imaging.ImageFormat]::Png
    )
  } finally {
    $bitmap.Dispose()
  }

  $multiType = [GRF.MultiType]::op_Implicit([byte[]]$tableEntry.GetDecompressedData())
  $lua = [GRF.FileFormats.LubFormat.Lub]::new($multiType).Decompile()
  $pattern = '\{\s*\d+,\s*"([^"]+)\.rsw",\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+),'
  $positions = foreach ($match in [regex]::Matches($lua, $pattern)) {
    [ordered]@{
      mapId = $match.Groups[1].Value
      x1 = [int]$match.Groups[2].Value
      y1 = [int]$match.Groups[3].Value
      x2 = [int]$match.Groups[4].Value
      y2 = [int]$match.Groups[5].Value
    }
  }
  if ($positions.Count -lt 100) {
    throw "Only $($positions.Count) official world-map positions were decoded"
  }
  $json = [ordered]@{
    source = 'data.grf:data/luafiles514/lua files/worldviewdata/worldviewdata_table.lub'
    canvas = [ordered]@{ width = 1280; height = 1024 }
    maps = $positions
  } | ConvertTo-Json -Depth 5
  [IO.File]::WriteAllText((Join-Path $OutDir 'positions.json'), $json, [Text.UTF8Encoding]::new($false))
} finally {
  $grf.Close()
}

Write-Output "RO_WORLD_MAP_EXTRACTED positions=$($positions.Count) output=$OutDir"
