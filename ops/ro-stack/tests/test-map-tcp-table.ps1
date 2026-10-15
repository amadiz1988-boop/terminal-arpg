[CmdletBinding()]
param([string]$EvidencePath)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\restart-map.lib.ps1')
$fixturePid=$PID
$sockets=[Collections.Generic.List[object]]::new()
$samples=[Collections.Generic.List[object]]::new()
$log=Join-Path ([IO.Path]::GetTempPath()) ('g231-tcp-'+[guid]::NewGuid().ToString('N')+'.log')
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Open-Fixture([string]$Address,[switch]$Dual){
  $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Parse($Address),0)
  $sockets.Add($listener)
  if($Dual){$listener.Server.DualMode=$true}
  $listener.Start()
  $port=$listener.LocalEndpoint.Port
  $client=[Net.Sockets.TcpClient]::new($(if($Dual){[Net.Sockets.AddressFamily]::InterNetwork}else{$listener.LocalEndpoint.AddressFamily}))
  $sockets.Add($client)
  $client.Connect($(if($Dual){'127.0.0.1'}else{$Address}),$port)
  $accepted=$listener.AcceptTcpClient();$sockets.Add($accepted)
  return [pscustomobject]@{port=$port;clientPort=$client.Client.LocalEndPoint.Port}
}
try{
  $cold=[Diagnostics.Stopwatch]::StartNew()
  @(Get-MapTcpConnection)|Out-Null
  $coldMs=$cold.Elapsed.TotalMilliseconds
  $ipv4=Open-Fixture '127.0.0.1'
  $ipv6=Open-Fixture '::1'
  $mapped=Open-Fixture '::' -Dual
  $rows=@(Get-MapTcpConnection)
  foreach($case in @(@{socket=$ipv4;address='127.0.0.1'},@{socket=$ipv6;address='::1'})){
    Require (@($rows|Where-Object {$_.State -eq 'Listen' -and $_.LocalPort -eq $case.socket.port -and $_.OwningProcess -eq $fixturePid}).Count -gt 0) 'FIXTURE_LISTENER_MISSING'
    Require (@($rows|Where-Object {$_.State -eq 'Established' -and $_.RemotePort -eq $case.socket.port -and $_.RemoteAddress -eq $case.address -and $_.OwningProcess -eq $fixturePid}).Count -gt 0) 'FIXTURE_CONNECTION_MISSING'
  }
  # Windows can expose a dual-mode IPv4 connection in the AF_INET table.
  $dualRows=@($rows|Where-Object {$_.State -eq 'Established' -and $_.LocalPort -eq $mapped.port -and $_.RemotePort -eq $mapped.clientPort -and $_.OwningProcess -eq $fixturePid})
  $dualReference=@(Get-NetTCPConnection -State Established -LocalPort $mapped.port -ErrorAction Stop)
  Require ($dualRows.Count -eq 1 -and $dualReference.Count -eq 1 -and $dualRows[0].RemoteAddress -eq $dualReference[0].RemoteAddress -and $dualRows[0].OwningProcess -eq $dualReference[0].OwningProcess) 'DUAL_MODE_SNAPSHOT_MISMATCH'
  Require (@(Get-MapTcpConnection -State Listen -LocalPort $ipv4.port).Count -eq 1) 'LISTENER_FILTER_FAILED'

  # Pin the old ready function, retaining real NetTCPIP probes. Only process identity
  # is synthetic; both versions observe this process's real ephemeral loopback TCP.
  $source=(& git -C (Join-Path $PSScriptRoot '..\..\..') show 'c51ba1cc76cb23fe422dcfd706a9470de3d1220d:ops/ro-stack/restart-map.lib.ps1') -join "`n"
  Require ($LASTEXITCODE -eq 0) 'BASELINE_SOURCE_UNAVAILABLE'
  $tokens=$null;$parseErrors=$null
  $ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$parseErrors)
  $function=$ast.EndBlock.Statements|Where-Object Name -eq 'Wait-MapReady'
  Require ($null -ne $function -and -not $parseErrors) 'BASELINE_FUNCTION_MISSING'
  . ([scriptblock]::Create(($function.Extent.Text -replace '^function Wait-MapReady','function Wait-MapReadyBaseline')))
  $created=[datetime]::UtcNow
  function Get-CimInstance {param($ClassName,$Filter);[pscustomobject]@{ProcessId=$fixturePid;Name='map-server.exe';ExecutablePath='fixture-map.exe';CreationDate=$created}}
  [IO.File]::WriteAllText($log,"Successfully logged on to Char Server`nServer is 'ready' and listening")
  $arguments=@{NewMapId=$fixturePid;OldMapId=0;ExpectedPath='fixture-map.exe';LogPath=$log;MapPort=$ipv4.port;CharPort=$ipv4.port;TimeoutMilliseconds=10000}
  for($index=0;$index -lt 3;$index++){
    foreach($version in @('baseline','candidate')){
      $watch=[Diagnostics.Stopwatch]::StartNew()
      $result=if($version -eq 'baseline'){Wait-MapReadyBaseline @arguments}else{Wait-MapReady @arguments}
      Require ($result.pid -eq $fixturePid -and $result.char_connected -and $result.listening) 'READY_RESULT_MISMATCH'
      $samples.Add([pscustomobject]@{version=$version;sample=$index+1;ready_ms=$watch.Elapsed.TotalMilliseconds})
    }
  }
  $baselineMedian=($samples|Where-Object version -eq 'baseline'|Sort-Object ready_ms)[1].ready_ms
  $candidateMedian=($samples|Where-Object version -eq 'candidate'|Sort-Object ready_ms)[1].ready_ms
  Require ($candidateMedian -lt $baselineMedian) 'PERFORMANCE_NOT_IMPROVED'
  $report=[ordered]@{result='PASS';runtime='LOCAL_TCP_FIXTURE';production_touched=$false;real_processes_started=0;ports='OS-assigned ephemeral IPv4, IPv6 and dual-mode loopback';identity='MOCK_ONLY';cold_compile_and_snapshot_ms=$coldMs;baseline_commit='c51ba1cc76cb23fe422dcfd706a9470de3d1220d';baseline_ready_median_ms=$baselineMedian;candidate_ready_median_ms=$candidateMedian;samples=@($samples);limits='Already-connected readiness detection only; excludes real map stop, Windows task scheduling, exe replacement and rAthena startup. Production stop-to-ready NOT_MEASURED.'}
  $json=$report|ConvertTo-Json -Depth 5
  if($EvidencePath){[IO.File]::WriteAllText([IO.Path]::GetFullPath($EvidencePath),$json,[Text.UTF8Encoding]::new($false))}
  $json
}finally{
  foreach($socket in $sockets){if($socket -is [Net.Sockets.TcpListener]){$socket.Stop()}else{$socket.Dispose()}}
  if(Test-Path -LiteralPath $log){Remove-Item -LiteralPath $log}
}
