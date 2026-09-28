param(
  [Parameter(Mandatory=$true)][string]$SourceRoot,
  [Parameter(Mandatory=$true)][string]$OutputDirectory,
  [string]$PromotionMode
)
$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $SourceRoot).Path
$output = (Resolve-Path -LiteralPath $OutputDirectory).Path
if ($source -match '[&|<>^%!"]' -or $output -match '[&|<>^%!"]' -or
    $source -match 'ghost-island-production' -or $output -match 'ghost-island-production') {
  throw 'ISOLATED_NATIVE_PATH_REQUIRED'
}
$head = (& git -C $source rev-parse HEAD | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'NATIVE_SOURCE_GIT_REQUIRED' }
$legacySha = '8382039d762786ede1cbfef4a46297c2042aaf60'
$expectedSha = $legacySha
if ($PromotionMode) {
  $contract = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../docs/project-control/ci824-krm-release-contract.json') | ConvertFrom-Json
  if ($PromotionMode -cne $contract.mode -or $contract.native.repository -cne 'https://github.com/amadiz1988-boop/ghost-island-rathena.git') { throw 'PROMOTION_MODE_INVALID' }
  $expectedSha = $contract.native.accepted_source_sha
  if ($expectedSha -cne $legacySha -and (
      $contract.native_build.profile -cne 'NATIVE_SOURCE_DIRECT_PASS' -or
      $contract.native_build.source_sha -cne $expectedSha -or
      $contract.native_build.release_ref -cne $contract.native.release_ref)) { throw 'KRM_NATIVE_BUILD_PROFILE_REQUIRED' }
}
if ($expectedSha -cnotmatch '^[a-f0-9]{40}$' -or $head -cne $expectedSha) { throw 'EXACT_NATIVE_SHA_REQUIRED' }
$results = @()
Push-Location $source
try {
  foreach ($name in @('merchant-source-harness.mjs','refine-source-harness.mjs','kafra-source-harness.mjs','test-merchant-command-cas.mjs')) {
    $test = 'tools/pa-command-contract/' + $name
    $log = Join-Path $output ($name + '.log')
    $process = Start-Process -FilePath (Get-Command node).Source -ArgumentList @($test) -WorkingDirectory $source -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput $log -RedirectStandardError ($log + '.stderr')
    $results += [pscustomobject]@{ test=$test; exitCode=$process.ExitCode }
    if ($process.ExitCode -ne 0) { throw "KRM_SOURCE_TEST_FAILED:$name" }
  }
  $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
  $vsRoot = & $vswhere -latest -products * -property installationPath
  $vcvars = Join-Path $vsRoot 'VC/Auxiliary/Build/vcvars64.bat'
  if ($vcvars -match '[&|<>^%!"]') { throw 'TOOLCHAIN_PATH_INVALID' }
  foreach ($domain in @('merchant','refine','kafra')) {
    $name = 'test-' + $domain + '-native.cpp'
    $test = 'tools/pa-command-contract/' + $name
    $exe = Join-Path $output ($domain + '.exe')
    $obj = Join-Path $output ($domain + '.obj')
    $include = Join-Path $source '3rdparty/json/include'
    $nativeInclude = Join-Path $source 'src'
    $build = "call `"$vcvars`" >nul 2>&1 && cl /nologo /std:c++17 /EHsc /I `"$include`" /I `"$nativeInclude`" /Fo`"$obj`" /Fe`"$exe`" $test && `"$exe`""
    & cmd.exe /d /c $build *> (Join-Path $output ($name + '.log'))
    $results += [pscustomobject]@{ test=$test; exitCode=$LASTEXITCODE }
    if ($LASTEXITCODE -ne 0) { throw "KRM_NATIVE_TEST_FAILED:$domain" }
  }
  $results | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $output 'krm-results.json') -Encoding UTF8
} finally { Pop-Location }
