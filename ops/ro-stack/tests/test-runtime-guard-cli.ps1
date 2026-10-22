$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'runtime-path-fixture.ps1')
$root=New-RuntimePathFixture
$guard=New-FixtureGuard $root
$driver=Join-Path $root 'driver.ps1'
$checks=0
try {
  @'
param($Guard,$Action,$Failure)
$ErrorActionPreference='Stop'
function Get-CimInstance {
  [CmdletBinding()]param($ClassName,$Filter)
  if($Failure -eq 'CIM'){Write-Error 'FIXTURE_CIM_FAILURE';return}
  if($Failure -eq 'UNKNOWN'){[pscustomobject]@{Name='map-server.exe';ProcessId=7001;ExecutablePath='';ParentProcessId=0;CreationDate=[datetime]::UtcNow}}
}
function Get-NetTCPConnection {
  [CmdletBinding()]param($State,$LocalPort)
  if($Failure -eq 'TCP'){Write-Error 'FIXTURE_TCP_FAILURE';return}
  @()
}
& $Guard -Action $Action
exit $LASTEXITCODE
'@ | Set-Content -LiteralPath $driver -Encoding UTF8
  foreach($action in @('Inventory','Guard')) {
    foreach($failure in @('CIM','TCP','UNKNOWN')) {
      $out=Join-Path $root 'out.txt';$err=Join-Path $root 'err.txt'
      $child=Start-Process powershell.exe -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$driver+'"'),('"'+$guard+'"'),$action,$failure) -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
      try {
        if(-not $child.WaitForExit(15000)){$child.Kill();throw 'CLI_TEST_TIMEOUT'}
        $code=$child.ExitCode
        $output=[IO.File]::ReadAllText($out)+[IO.File]::ReadAllText($err)
      } finally {$child.Dispose()}
      if($code -eq 0 -or $output -match 'SINGLE_RUNTIME_OK|single_runtime_confirmed'){throw "FAIL_CLOSED_CLI_ACCEPTED action=$action failure=$failure"}
      $checks++
    }
  }
  Write-Output "RUNTIME_GUARD_CLI_PASS checks=$checks"
} finally {
  [IO.Directory]::Delete($root,$true)
}
