# Shared builders for the I-41 ops-tool suites (runtime-guard ItemDb, verify, deploy/rollback plans, watchdog).
# Fixture-only: every tree lives under <repo>\.local\itemdb-guard-fixtures\<guid> (ISO_PATH_2). Nothing here touches
# production paths, ports, DB or processes. Dot-source after itemdb-guard-fixture.lib.ps1 and the guard libraries.

function New-ToolsSlot {
  # <root>\.local\ro-stack\rathena is the rathena tree, <root>\.local\ro-stack its runtime (same shape as production).
  param([Parameter(Mandatory=$true)][string]$Root,[switch]$Isolated,[switch]$Protected,[switch]$Registered,[int]$NativeMode=0,[int]$ExtraEtc=0)
  $runtime=Join-Path $Root '.local\ro-stack'
  $rathena=Join-Path $runtime 'rathena'
  Write-GuardFixtureRathena $rathena -NativeMode $NativeMode -ExtraEtc $ExtraEtc
  [IO.Directory]::CreateDirectory($runtime)|Out-Null
  if($Isolated){
    $inter="use_sql_db: no`n"
    foreach($g in (Get-SlotDbGroups)){$inter+="${g}_ip: 127.0.0.1`n${g}_port: 3308`n${g}_db: test_tools`n"}
    Write-GuardFixtureFile $rathena 'conf/inter_athena.conf' $inter
    Write-GuardFixtureFile $rathena 'conf/map_athena.conf' "map_port: 49161`nchar_port: 49162`nchar_ip: 127.0.0.1`nconsole_silent: 0`n"
  }
  $policy=$null
  if($Protected){
    $policy=Get-GuardFixturePolicy -NativeMode $NativeMode -Size (4+$ExtraEtc) -Unique (3+$ExtraEtc)
    Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $policy
    if($Registered){[void](Write-GuardFixtureRegistration -Runtime $runtime -RathenaRoot $rathena -Policy $policy -ExePath (Join-Path $rathena 'map-server.exe'))}
  }
  return [pscustomobject]@{root=$Root;runtime=$runtime;rathena=$rathena;exe=(Join-Path $rathena 'map-server.exe');policy=$policy}
}

function Invoke-ToolsChild {
  # Hidden child powershell.exe with a hard deadline. Returns exit code and captured streams.
  param([Parameter(Mandatory=$true)][string]$File,[string[]]$Arguments=@(),[int]$TimeoutSeconds=180,[string]$WorkDir)
  $tag=[guid]::NewGuid().ToString('N')
  $dir=if($WorkDir){$WorkDir}else{Split-Path -Parent $File}
  $out=Join-Path ([IO.Path]::GetTempPath()) ("tools-$tag.out");$err=Join-Path ([IO.Path]::GetTempPath()) ("tools-$tag.err")
  $argText=((@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$File+'"'))+@($Arguments|ForEach-Object {if($_ -match '[\s"]'){'"'+($_ -replace '"','\"')+'"'}else{$_}})) -join ' ')
  $p=Start-Process -FilePath (Get-Command powershell.exe).Source -ArgumentList $argText -WorkingDirectory $dir -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  $null=$p.Handle # keeps the handle so ExitCode is readable after WaitForExit
  try{
    if(-not $p.WaitForExit($TimeoutSeconds*1000)){try{$p.Kill()}catch{};throw ('CHILD_TIMEOUT:'+$File)}
    $p.WaitForExit()
    return [pscustomobject]@{exit=$p.ExitCode;out=[IO.File]::ReadAllText($out);err=[IO.File]::ReadAllText($err)}
  }finally{foreach($f in @($out,$err)){if([IO.File]::Exists($f)){[IO.File]::Delete($f)}}}
}
