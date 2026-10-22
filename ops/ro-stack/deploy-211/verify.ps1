# verify.ps1 - READ-ONLY health gate used before and after every #55 / #211 deploy or rollback.
# Checks (each PASS/FAIL/UNKNOWN):
#   UDP 39110 bound; TCP 3307/5122/6122/6901/8788 listening (with OwningProcess);
#   GET /api/health -> 200 and ok:true;  persistent_agent_state runtime_state='ACTIVE' count == -ExpectedActive (41);
#   map-log item_db totals: current map stdout log total == -BaselineFile's total (when a baseline is given).
# DB access is a single SELECT; the password is read from <runtime>\secrets.json into MYSQL_PWD for the child
# only and is never printed. Nothing is written to PROD. Exit 0 = all PASS, 1 = any FAIL/UNKNOWN.
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [string]$Origin='http://127.0.0.1:8788',
  [int]$ExpectedActive=41,
  [string]$BaselineFile,          # a previous verify.ps1 / record-version.ps1 JSON (its map_log.total is the baseline)
  [string]$Label='verify',
  [string]$OutFile
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\runtime-guard.lib.ps1')
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$checks=[ordered]@{}
function Set-Check([string]$n,[string]$status,$detail){ $checks[$n]=[ordered]@{status=$status;detail=$detail} }

# ---- ports
$u=@(Get-NetUDPEndpoint -LocalPort 39110 -ErrorAction SilentlyContinue)
if($u.Count){
  $op=[int]$u[0].OwningProcess
  Set-Check 'udp_39110' 'PASS' ([ordered]@{owner_pid=$op;owner=(Get-Process -Id $op -ErrorAction SilentlyContinue).ProcessName;address=$u[0].LocalAddress})
}else{Set-Check 'udp_39110' 'FAIL' 'not bound'}
# D21: rAthena ports must be owned by the production exe path; a test runtime on them is a FAIL.
$rathena=Join-Path $runtime 'rathena'
$portExe=@{5122=(Join-Path $rathena 'map-server.exe');6122=(Join-Path $rathena 'char-server.exe');6901=(Join-Path $rathena 'login-server.exe')}
foreach($port in 3307,5122,6122,6901,8788){
  $l=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
  if($l.Count){
    $op=[int]$l[0].OwningProcess
    $detail=[ordered]@{owner_pid=$op;owner=(Get-Process -Id $op -ErrorAction SilentlyContinue).ProcessName;listeners=$l.Count}
    $status='PASS'
    if($portExe.ContainsKey($port)){
      $owners=@($l|ForEach-Object{[int]$_.OwningProcess}|Select-Object -Unique)
      $paths=@($owners|ForEach-Object{[string](Get-CimInstance Win32_Process -Filter "ProcessId=$_" -ErrorAction SilentlyContinue).ExecutablePath})
      $detail.owner_path=($paths -join ';')
      if($owners.Count -ne 1 -or -not (Test-RuntimeSamePath $paths[0] $portExe[$port])){$status='FAIL';$detail.reason='owner_not_production_exe'}
    }
    Set-Check "tcp_$port" $status $detail
  }else{Set-Check "tcp_$port" 'FAIL' 'not listening'}
}

# ---- health (/api/health; /health is 404 per single-item-deploy-v2)
try{
  $r=Invoke-WebRequest -UseBasicParsing -Uri "$Origin/api/health" -TimeoutSec 10
  $ok=$null; try{$ok=($r.Content|ConvertFrom-Json).ok}catch{}
  Set-Check 'health' $(if([int]$r.StatusCode -eq 200 -and $ok -eq $true){'PASS'}else{'FAIL'}) ([ordered]@{status=[int]$r.StatusCode;ok=$ok})
}catch{Set-Check 'health' 'FAIL' $_.Exception.Message}

# ---- ACTIVE characters (read-only SELECT)
try{
  $cfg=Import-PowerShellDataFile -LiteralPath (Join-Path $ProductionRoot 'ops\ro-stack\stack.config.psd1')
  $client=Get-ChildItem 'C:\Program Files\MariaDB *\bin\mariadb.exe' -ErrorAction SilentlyContinue|Sort-Object FullName -Descending|Select-Object -First 1 -ExpandProperty FullName
  if(-not $client){throw 'MARIADB_CLIENT_NOT_FOUND'}
  $secrets=Get-Content -LiteralPath (Join-Path $runtime 'secrets.json') -Raw|ConvertFrom-Json
  $prev=$env:MYSQL_PWD; $env:MYSQL_PWD=[string]$secrets.databasePassword
  try{
    $sql="SELECT COUNT(*), SUM(ownership_state='SERVER_AGENT') FROM persistent_agent_state WHERE runtime_state='ACTIVE';"
    $row=& $client --ssl=OFF --protocol=tcp -h 127.0.0.1 -P ([string]$cfg.MariaDbPort) -u $cfg.DatabaseUser -N -B $cfg.MainDatabase -e $sql
    if($LASTEXITCODE -ne 0){throw "MARIADB_EXIT_$LASTEXITCODE"}
  }finally{$env:MYSQL_PWD=$prev; $secrets=$null}
  $parts=([string]$row).Trim() -split '\s+'
  $n=[int]$parts[0]
  Set-Check 'active_chars' $(if($n -eq $ExpectedActive){'PASS'}else{'FAIL'}) ([ordered]@{active=$n;active_server_agent=$parts[1];expected=$ExpectedActive})
}catch{Set-Check 'active_chars' 'UNKNOWN' $_.Exception.Message}

# ---- map-log item totals (current map stdout)
$mapLog=$null
try{$mapLog=@((Get-Content -LiteralPath (Join-Path $runtime 'state.json') -Raw -Encoding UTF8|ConvertFrom-Json).processes|Where-Object name -eq 'map')[0].stdout}catch{}
$total=$null
if($mapLog -and (Test-Path -LiteralPath $mapLog)){
  $sum=0;$seen=0
  foreach($m in (Select-String -LiteralPath $mapLog -Pattern "Done reading '(\d+)' entries in '[^']*item_db[^']*'" -AllMatches)){foreach($x in $m.Matches){$sum+=[int]$x.Groups[1].Value;$seen++}}
  if($seen){$total=$sum}
}
$base=$null
if($BaselineFile){
  try{$b=Get-Content -LiteralPath $BaselineFile -Raw -Encoding UTF8|ConvertFrom-Json; $base=if($b.map_log){$b.map_log.total}else{$null}}catch{}
}
$detail=[ordered]@{log=$mapLog;total=$total;baseline_total=$base;baseline_file=$BaselineFile}
if($null -eq $total){Set-Check 'map_item_totals' 'UNKNOWN' $detail}
elseif(-not $BaselineFile){Set-Check 'map_item_totals' 'PASS' $detail}   # recorded; nothing to compare yet
elseif($null -eq $base){Set-Check 'map_item_totals' 'UNKNOWN' $detail}
else{Set-Check 'map_item_totals' $(if($total -eq $base){'PASS'}else{'FAIL'}) $detail}

$bad=@($checks.Keys|Where-Object{$checks[$_].status -ne 'PASS'})
$out=[ordered]@{
  label=$Label
  time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
  read_only=$true
  result=if($bad.Count){'FAIL'}else{'PASS'}
  not_pass=$bad
  checks=$checks
  map_log=[ordered]@{log=$mapLog;total=$total}
}
$json=$out|ConvertTo-Json -Depth 6
if($OutFile){
  if([IO.Path]::GetFullPath($OutFile).StartsWith([IO.Path]::GetFullPath($ProductionRoot),[StringComparison]::OrdinalIgnoreCase)){throw 'OUTFILE_UNDER_PROD_REFUSED'}
  $dir=Split-Path -Parent $OutFile; if($dir -and -not (Test-Path $dir)){New-Item -ItemType Directory -Path $dir|Out-Null}
  [IO.File]::WriteAllText($OutFile,$json,[Text.UTF8Encoding]::new($false))
}
$json
if($bad.Count){exit 1}else{exit 0}
