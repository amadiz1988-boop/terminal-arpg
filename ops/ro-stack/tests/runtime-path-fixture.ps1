# Real inert files for physical-path verification. No native executable is run.
function New-RuntimePathFixture {
  $root=Join-Path $env:TEMP ('runtime-path-' + [guid]::NewGuid().ToString('N'))
  foreach($dir in @('rathena','foreign','rathena-iso','rathena\iso','guard')) {
    $folder=Join-Path $root $dir
    [IO.Directory]::CreateDirectory($folder)|Out-Null
    foreach($file in @('login-server.exe','char-server.exe','map-server.exe')) {[IO.File]::WriteAllText((Join-Path $folder $file),'inert fixture')}
  }
  return $root
}
function New-FixtureGuard([string]$Root) {
  $ops=Split-Path $PSScriptRoot -Parent
  $dest=Join-Path $Root 'guard'
  foreach($file in @('runtime-guard.lib.ps1','runtime-identity.cs')){Copy-Item -LiteralPath (Join-Path $ops $file) -Destination $dest}
  $source=[IO.File]::ReadAllText((Join-Path $ops 'runtime-guard.ps1'))
  $source=$source.Replace("'C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack\rathena'",("'"+(Join-Path $Root 'rathena').Replace("'","''")+"'"))
  # The copy changes only fixture authority, never the validation implementation.
  $file=Join-Path $dest 'runtime-guard.ps1'
  [IO.File]::WriteAllText($file,$source,[Text.UTF8Encoding]::new($true))
  return $file
}
