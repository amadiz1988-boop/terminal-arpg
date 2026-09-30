param(
  [string]$ClientDir = 'C:\Program Files (x86)\Gravity\RagnarokOnline',
  [string]$GrfLibraryDir = "$env:LOCALAPPDATA\Temp\GRFEditor-src\GrfCL\Files",
  [string]$OutDir = (Join-Path (Get-Location) 'tmp\ro-character-actions')
)

# Read-only extraction of first-job body, hair and weapon ACT/SPR pairs for
# the rift viewer combat actions. Resource names follow
# .agents/skills/ro-asset-index/references/dashboard-paper-doll-visual-mappings.json.
$ErrorActionPreference = 'Stop'
$archive = Join-Path $ClientDir 'data0.grf'
$expectedHash = '913402ACE1D3C67818B4F070650A07EB157A6D62DF9E394D596D59B4C7E6678A'
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) { throw 'data0.grf 版本雜湊不符' }
Get-ChildItem -LiteralPath $GrfLibraryDir -Filter '*.dll' | ForEach-Object { try { [void][Reflection.Assembly]::LoadFrom($_.FullName) } catch {} }
$encodingType = [AppDomain]::CurrentDomain.GetAssemblies() | ForEach-Object { $_.GetType('Utilities.Services.EncodingService', $false) } | Where-Object { $null -ne $_ } | Select-Object -First 1
$encodingType.GetProperty('DisplayEncoding', [Reflection.BindingFlags]'Public,Static').SetValue($null, [Text.Encoding]::GetEncoding(949), $null)

$map = Get-Content -Raw -Encoding UTF8 '.agents/skills/ro-asset-index/references/dashboard-paper-doll-visual-mappings.json' | ConvertFrom-Json
$human = '인간족'
$grf = [GRF.Core.GrfHolder]::new($archive)
$sha = [Security.Cryptography.SHA256]::Create()
$records = @()
function Save-Pair($source, $target) {
  foreach ($ext in 'act', 'spr') {
    $entry = $grf.FileTable["$source.$ext"]
    if ($null -eq $entry) { return $false }
    [byte[]]$bytes = $entry.GetDecompressedData()
    $dir = Split-Path $target -Parent
    [void](New-Item -ItemType Directory -Force -Path $dir)
    [IO.File]::WriteAllBytes("$target.$ext", $bytes)
    $script:records += [pscustomobject]@{ source = "data0.grf:$source.$ext"; target = "$target.$ext"; sha256 = ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLowerInvariant() }
  }
  return $true
}
try {
  $jobs = $map.jobs | Where-Object { $_.key -in 'novice','swordsman','mage','archer','acolyte','merchant','thief' }
  foreach ($sex in $map.sexes) {
    $s = $sex.clientResource
    foreach ($job in $jobs) {
      $j = $job.clientResource
      if (-not (Save-Pair "data\sprite\$human\몸통\$s\$($j)_$s" (Join-Path $OutDir "body\$($sex.key)\$($job.key)"))) { throw "缺少身體 $($job.key) $($sex.key)" }
      foreach ($weapon in $map.weaponVisuals) {
        if ($weapon.jobs -notcontains $job.key) { continue }
        [void](Save-Pair "data\sprite\$human\$j\$($j)_$($s)_$($weapon.clientResource)" (Join-Path $OutDir "weapon\$($sex.key)\$($job.key)-$($weapon.key)"))
      }
    }
    for ($style = 1; $style -le 42; $style++) {
      if (-not (Save-Pair "data\sprite\$human\머리통\$s\$($style)_$s" (Join-Path $OutDir "hair\$($sex.key)\$style"))) { throw "缺少髮型 $style $($sex.key)" }
    }
  }
} finally { $grf.Close() }
$records | ConvertTo-Json -Depth 3 | Set-Content -Encoding UTF8 (Join-Path $OutDir 'extract-manifest.json')
Write-Output "RO_CHARACTER_ACTIONS_EXTRACTED files=$($records.Count)"
