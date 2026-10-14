[CmdletBinding()]
param([Parameter(Mandatory=$true)][ValidateSet('preflight','restart')][string]$Action,
  [string]$EvidenceName='map-restart', [ValidateRange(1,600)][int]$ReadyTimeoutSeconds=60)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'restart-map.lib.ps1')
$run=$PSScriptRoot
$prod='C:\Users\Administrator\ghost-island-production\ro-stack'
$runtime=Join-Path $prod '.local\ro-stack'
$native=Join-Path $runtime 'rathena'
$statePath=Join-Path $runtime 'state.json'
$state=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw | ConvertFrom-Json
$map=@($state.processes | Where-Object name -eq 'map')
$live=@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'")
if($map.Count -ne 1 -or $live.Count -gt 1 -or ($Action -eq 'preflight' -and $live.Count -ne 1) -or ($live.Count -eq 1 -and ($live[0].ProcessId -ne $map[0].id -or $live[0].ExecutablePath -ine $map[0].path))){throw 'MAP_IDENTITY_MISMATCH'}
$oldMapId=[int]$map[0].id
$siblings=@($state.processes | Where-Object name -in @('login','char') | Select-Object name,id,path)
$config=Import-PowerShellDataFile -LiteralPath (Join-Path $prod 'ops\ro-stack\stack.config.psd1')
# Reuse only the deployed launcher's map environment assignments. No secret loader,
# other service start/stop, force fallback, KRM action, or product code modification.
$launcher=Join-Path $prod 'ops\ro-stack\ro-stack.ps1'
$lines=Get-Content -LiteralPath $launcher -Encoding UTF8
$start=-1;$end=-1
for($i=0;$i -lt $lines.Count;$i++){if($lines[$i] -ceq "      if (`$server.name -eq 'map') {"){$start=$i;break}}
if($start -lt 0){throw 'MAP_ENVIRONMENT_BLOCK_MISSING'}
for($i=$start+1;$i -lt $lines.Count;$i++){if($lines[$i] -ceq '      }'){$end=$i;break}}
if($end -le $start){throw 'MAP_ENVIRONMENT_BLOCK_INVALID'}
$assignments=($lines[($start+1)..($end-1)] -join "`n")
if($assignments -match 'Password|Secret|Token|Start-Process|Stop-Process|Invoke-MariaDb'){throw 'UNEXPECTED_MAP_ENVIRONMENT_CODE'}
$envScript=[scriptblock]::Create($assignments)
& $envScript
$helper=Join-Path $prod 'ops\ro-stack\graceful-console-signal.ps1'
if(-not (Test-Path -LiteralPath $helper)){throw 'GRACEFUL_HELPER_MISSING'}
$info=[ordered]@{time_taiwan=[DateTimeOffset]::Now.ToString('o');action=$Action;old_map_pid=$oldMapId;native_path=$map[0].path;preserved_services=$siblings;environment_source=$launcher;environment_lines=@(($start+2),$end);forced_termination=$false;secrets_read=$false}
if($Action -eq 'preflight'){$info | ConvertTo-Json -Depth 5;exit 0}
$lockPath=Join-Path $runtime 'lifecycle.lock'
$lock=[IO.File]::Open($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
try{
  $signalOut=Join-Path $run ($EvidenceName+'-signal.out.log')
  $signalErr=Join-Path $run ($EvidenceName+'-signal.err.log')
  if($live.Count -eq 1){
    $signal=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"{0}"' -f $helper),'-TargetPid',[string]$oldMapId,'-ExpectedPath',('"{0}"' -f [string]$map[0].path)) -WindowStyle Hidden -RedirectStandardOutput $signalOut -RedirectStandardError $signalErr -PassThru
    if(-not $signal.WaitForExit(20000)){throw 'GRACEFUL_SIGNAL_TIMEOUT'}
    $signal.Refresh()
    $signalExit=[int]$signal.ExitCode
    $signalHex='0x{0:X8}' -f ([BitConverter]::ToUInt32([BitConverter]::GetBytes($signalExit),0))
    $info.signal_helper_exit_code=$signalExit;$info.signal_helper_exit_hex=$signalHex
    if($signalExit -ne 0){Write-Output ("GRACEFUL_SIGNAL_HELPER_EXIT code={0} hex={1}" -f $signalExit,$signalHex)}
    if(-not (Read-MapSharedLog -Path $signalOut).Contains('GRACEFUL_SIGNAL_SENT')){throw 'GRACEFUL_SIGNAL_SENT_MISSING'}
    $deadline=[DateTime]::UtcNow.AddSeconds(40)
    while([DateTime]::UtcNow -lt $deadline -and (Get-Process -Id $oldMapId -ErrorAction SilentlyContinue)){Start-Sleep -Milliseconds 200}
    if(Get-Process -Id $oldMapId -ErrorAction SilentlyContinue){throw 'MAP_DID_NOT_EXIT_GRACEFULLY'}
  }
  foreach($entry in $siblings){$p=Get-CimInstance Win32_Process -Filter "ProcessId=$($entry.id)";if(-not $p -or $p.ExecutablePath -ine $entry.path){throw 'SIBLING_IDENTITY_CHANGED'}}
  if(@(Get-CimInstance Win32_Process -Filter "Name='map-server.exe'").Count){throw 'MAP_ALREADY_REPLACED'}
  # A unique log belongs only to this replacement; previous readiness is not reusable.
  $stamp=(Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[guid]::NewGuid().ToString('N')
  $out=Join-Path $runtime "logs\$stamp-g8l106-map.out.log"
  $err=Join-Path $runtime "logs\$stamp-g8l106-map.err.log"
  $newMap=Start-Process -FilePath ([string]$map[0].path) -WorkingDirectory $native -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
  $fresh=Get-Content -LiteralPath $statePath -Encoding UTF8 -Raw | ConvertFrom-Json
  $entry=@($fresh.processes | Where-Object name -eq 'map')
  if($entry.Count -ne 1 -or $entry[0].id -ne $oldMapId){throw 'TRACKED_STATE_CHANGED'}
  $entry[0].id=$newMap.Id;$entry[0].stdout=$out;$entry[0].stderr=$err
  [IO.File]::WriteAllText($statePath,($fresh | ConvertTo-Json -Depth 20),[Text.UTF8Encoding]::new($false))
  $info.new_map_pid=$newMap.Id;$info.stdout=$out;$info.stderr=$err
  $readiness=Wait-MapReady -NewMapId $newMap.Id -OldMapId $oldMapId -ExpectedPath ([string]$map[0].path) -LogPath $out -MapPort $config.MapPort -TimeoutMilliseconds ($ReadyTimeoutSeconds*1000)
  $info.map_port=$readiness.port;$info.char_connected=$readiness.char_connected;$info.listening=$readiness.listening
  $info.ready=$true;$info.completed_taiwan=[DateTimeOffset]::Now.ToString('o')
  [IO.File]::WriteAllText((Join-Path $run ($EvidenceName+'.json')),($info|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
  $info|ConvertTo-Json -Depth 8
}finally{$lock.Dispose()}
