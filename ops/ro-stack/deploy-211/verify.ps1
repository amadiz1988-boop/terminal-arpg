# verify.ps1 - READ-ONLY health gate used before and after every #55 / #211 deploy or rollback.
# Checks (each PASS/FAIL/UNKNOWN):
#   UDP 39110 bound; TCP 3307/5122/6122/6901/8788 listening (with OwningProcess);
#   GET /api/health -> 200 and ok:true;  persistent_agent_state runtime_state='ACTIVE' count == -ExpectedActive (41);
#   map item_db (I-41): map_item_totals = A/A2 (each file's 'Done reading' == its static count; with N1 on, ITEMDB_HEALTH size == S3),
#   map_itemdb_errors = C (stderr item_db error lines <= registered itemdb_err_lines, 0 without a record),
#   map_itemdb_registered = S7 (whole chain == registration or a valid pending; unprotected slot: warning only).
#   -BaselineFile is only echoed in detail now (a legitimate item addition changes the total).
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
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$checks=[ordered]@{}
function Set-Check([string]$n,[string]$status,$detail){ $checks[$n]=[ordered]@{status=$status;detail=$detail} }

# ---- ports
$u=@(Get-NetUDPEndpoint -LocalPort 39110 -ErrorAction SilentlyContinue)
if($u.Count){
  $op=[int]$u[0].OwningProcess
  Set-Check 'udp_39110' 'PASS' ([ordered]@{owner_pid=$op;owner=(Get-Process -Id $op -ErrorAction SilentlyContinue).ProcessName;address=$u[0].LocalAddress})
}else{Set-Check 'udp_39110' 'FAIL' 'not bound'}
foreach($port in 3307,5122,6122,6901,8788){
  $l=@(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
  if($l.Count){
    $op=[int]$l[0].OwningProcess
    Set-Check "tcp_$port" 'PASS' ([ordered]@{owner_pid=$op;owner=(Get-Process -Id $op -ErrorAction SilentlyContinue).ProcessName;listeners=$l.Count})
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

# ---- map item_db (I-41, design 3.7 / T9): A/A2 per-file load counts and N1 size, C error lines, S7 registration. Read-only.
# Shared with runtime-guard -Action ItemDb: identity first (2.0), then S1-S7 on the rathena tree of this production root.
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'itemdb-health.lib.ps1')
$rathenaRoot=Join-Path $runtime 'rathena'
$health=Get-MapItemDbHealth -RathenaRoot $rathenaRoot -ExePath (Join-Path $rathenaRoot 'map-server.exe')
$mapLog=$null;$mapErr=$null
try{$mapProc=@((Get-Content -LiteralPath (Join-Path $runtime 'state.json') -Raw -Encoding UTF8|ConvertFrom-Json).processes|Where-Object name -eq 'map')[0];$mapLog=$mapProc.stdout;$mapErr=$mapProc.stderr}catch{}
function Read-BoundedLog([string]$Path){
  # The map logs are append-only and still open in the map process: read shared, refuse absurd sizes (UNKNOWN, never a guess).
  if(-not $Path -or -not [IO.File]::Exists($Path)){return $null}
  $fs=[IO.File]::Open($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  try{
    if($fs.Length -gt 64MB){return $null}
    $sr=New-Object IO.StreamReader($fs,[Text.UTF8Encoding]::new($false));return $sr.ReadToEnd()
  }finally{$fs.Dispose()}
}
$outText=$null;$errText=$null
try{$outText=Read-BoundedLog $mapLog}catch{}
try{$errText=Read-BoundedLog $mapErr}catch{}
$baseTotal=$null
if($BaselineFile){
  try{$b=Get-Content -LiteralPath $BaselineFile -Raw -Encoding UTF8|ConvertFrom-Json; $baseTotal=if($b.map_log){$b.map_log.total}else{$null}}catch{}
}
# A: every chain file with a Body reported 'Done reading' exactly its static count. A2 (N1 on): ITEMDB_HEALTH size = S3 expectation.
$total=$null;$aCodes=@();$aState='UNKNOWN';$n1=$null
$aDetail=[ordered]@{log=$mapLog;total=$null;baseline_total=$baseTotal;baseline_file=$BaselineFile;n1=$null;codes=@();health_codes=@($health.codes)}
if($null -eq $outText -or $null -eq $health.chain){$aState='UNKNOWN'}
elseif(@($health.static_codes).Count){$aState='FAIL';$aCodes=@($health.static_codes)}
else{
  $loaded=@{};$sum=0
  foreach($m in [regex]::Matches($outText,"Done reading '(\d+)' entries in '([^']+)'")){$loaded[$m.Groups[2].Value]=[long]$m.Groups[1].Value}
  foreach($k in $loaded.Keys){if($k -like '*item_db*'){$sum+=$loaded[$k]}}
  if($loaded.Count){$total=$sum}
  foreach($f in $health.chain.files){
    if(-not $f.has_body){continue}
    if(-not $loaded.ContainsKey($f.rel)){$aCodes+=('MAP_ITEMDB_LINES_MISSING:'+$f.rel)}
    elseif($loaded[$f.rel] -ne [long]$f.static){$aCodes+=('MAP_ITEMDB_COUNT_MISMATCH:{0}:{1}:{2}' -f $f.rel,$f.static,$loaded[$f.rel])}
  }
  $n1=([int]$health.guard.mode -eq 2)
  if($n1){
    $rh=$null
    foreach($m in [regex]::Matches($outText,'ITEMDB_HEALTH ([^\r\n]+)')){$rh=$m.Groups[1].Value}
    if($null -eq $rh){$aCodes+='MAP_ITEMDB_HEALTH_LINE_MISSING'}
    else{
      $fields=@{};foreach($kv in ($rh -split '\s+')){$pair=$kv -split '=',2;if($pair.Count -eq 2){$fields[$pair[0]]=$pair[1]}}
      if([string]$fields['mode'] -ne '2'){$aCodes+=('MAP_ITEMDB_NATIVE_GUARD_OFF:mode='+$fields['mode'])}
      if([string]$fields['clear'] -ne '0'){$aCodes+=('MAP_ITEMDB_CLEAR_SEEN:'+$fields['clear'])}
      if([string]$fields['ok'] -ne '1'){$aCodes+='ITEMDB_HEALTH_FAIL'}
      if([string]$fields['size'] -ne [string]$health.expected_size){$aCodes+=('MAP_ITEMDB_SIZE_MISMATCH:{0}:{1}' -f $health.expected_size,$fields['size'])}
    }
  }
  $aState=if($aCodes.Count){'FAIL'}else{'PASS'}
}
$aDetail.total=$total;$aDetail.n1=$n1;$aDetail.codes=$aCodes
Set-Check 'map_item_totals' $aState $aDetail
# C: item_db error lines in the map's stderr never exceed the registered count (0 without a registration record).
$errAllowed=if($health.registration){[int]$health.registration.itemdb_err_lines}else{0}
if($null -eq $errText){Set-Check 'map_itemdb_errors' 'UNKNOWN' ([ordered]@{log=$mapErr;allowed=$errAllowed})}
else{
  $errCount=[regex]::Matches($errText,"Occurred in file '[^']*item_db[^']*'").Count
  Set-Check 'map_itemdb_errors' $(if($errCount -le $errAllowed){'PASS'}else{'FAIL'}) ([ordered]@{log=$mapErr;err_lines=$errCount;allowed=$errAllowed;basis=$(if($health.registration){'REGISTERED'}else{'BOOTSTRAP'})})
}
# S7: the whole chain equals the registration record or a valid pending. An unprotected slot only gets a warning.
if($null -eq $health.chain){Set-Check 'map_itemdb_registered' 'UNKNOWN' ([ordered]@{protected=$health.protected;codes=@($health.codes)})}
elseif($health.s7_basis -in @('REGISTERED','PENDING')){Set-Check 'map_itemdb_registered' 'PASS' ([ordered]@{protected=$health.protected;basis=$health.s7_basis;chain_sha256=$health.chain.chain_sha256})}
elseif($health.protected){Set-Check 'map_itemdb_registered' 'FAIL' ([ordered]@{protected=$true;basis=$null;codes=@($health.registration_codes);chain_sha256=$health.chain.chain_sha256})}
else{Set-Check 'map_itemdb_registered' 'PASS' ([ordered]@{protected=$false;basis=$null;warning=@($health.warnings|Where-Object {Test-MapItemDbRegistrationCode $_}) + @($health.codes|Where-Object {Test-MapItemDbRegistrationCode $_});chain_sha256=$health.chain.chain_sha256})}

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
