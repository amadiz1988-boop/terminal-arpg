# record-version.ps1 - READ-ONLY. Records the version that is actually running right now:
#  - login/char/map-server.exe: PID, process start time, session, exe path, on-disk SHA256,
#    embedded SVNVERSION (git_<commit>_dirty<0|1>_<UTC>, UNKNOWN if absent), the revision the running
#    process printed in its stdout log ("SVN Revision: '...'"), and whether the exe changed after start
#  - Dashboard node: PID/start time (from listener 8788 + dashboard state.json), #211 backend files'
#    SHA256 and whether each changed after the process started (=> not what is running)
#  - Served bundles: SHA256 of the bytes GET http://127.0.0.1:8788/ actually serves (index.html and
#    every local .js/.css it references), plus the on-disk hash of the same file for comparison
#  - Current map stdout log and its item_db totals
# Never writes to PROD, never restarts anything. Output: JSON to stdout and (optionally) -OutFile.
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [string]$Origin='http://127.0.0.1:8788',
  [string]$Label='snapshot',
  [string]$OutFile
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\runtime-guard.lib.ps1')
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$rathena=Join-Path $runtime 'rathena'
$webRoot=Join-Path $ProductionRoot 'ops\ro-stack\dashboard'
$publicRoot=Join-Path $ProductionRoot 'public'
# #211 backend files (loaded once at node start).
$backend=@('ops\ro-stack\dashboard.mjs','ops\ro-stack\state-sse.mjs','ops\ro-stack\pa-notify-relay.mjs','ops\ro-stack\persistent-agent\command-wakeup.mjs')

function Get-Sha([string]$p){ if(Test-Path -LiteralPath $p -PathType Leaf){(Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash}else{'ABSENT'} }
function Get-BytesSha([byte[]]$b){ $s=[Security.Cryptography.SHA256]::Create(); try{([BitConverter]::ToString($s.ComputeHash($b))).Replace('-','')}finally{$s.Dispose()} }
function Get-Rev([string]$p){
  # SVNVERSION is embedded as ASCII by the v2 build (/p:DefineConstants=SVNVERSION=git_<commit>_dirty<0|1>_<UTC>).
  if(-not (Test-Path -LiteralPath $p)){return $null}
  $text=[Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($p))
  $m=[regex]::Match($text,'git_[0-9a-f]{7,40}_dirty[01]_[0-9A-Za-z:\-]+')
  if($m.Success){$m.Value}else{'UNKNOWN'}
}
function Get-LogRev([string]$log){
  # The running process prints "SVN Revision: '<rev>'" at boot into its own stdout log.
  if(-not $log -or -not (Test-Path -LiteralPath $log)){return $null}
  $m=Select-String -LiteralPath $log -Pattern "SVN Revision: '([^']*)'" | Select-Object -First 1
  if($m){$m.Matches[0].Groups[1].Value}else{'UNKNOWN'}
}
function Get-ItemTotals([string]$log){
  # "Done reading 'N' entries in 'db/.../item_db*.yml'" lines written by map-server at boot.
  $r=[ordered]@{log=$log;files=[ordered]@{};total=$null}
  if(-not $log -or -not (Test-Path -LiteralPath $log)){return $r}
  $sum=0
  foreach($m in (Select-String -LiteralPath $log -Pattern "Done reading '(\d+)' entries in '([^']*item_db[^']*)'" -AllMatches)){
    foreach($x in $m.Matches){ $r.files[$x.Groups[2].Value]=[int]$x.Groups[1].Value; $sum+=[int]$x.Groups[1].Value }
  }
  if($r.files.Count){$r.total=$sum}
  return $r
}

$out=[ordered]@{
  label=$Label
  time_taiwan=[DateTimeOffset]::UtcNow.ToOffset([TimeSpan]::FromHours(8)).ToString('o')
  read_only=$true
  native=[ordered]@{}
  dashboard=[ordered]@{}
  served=[ordered]@{}
  map_log=$null
}

# ---- Native processes
$state=$null
try{$state=Get-Content -LiteralPath (Join-Path $runtime 'state.json') -Raw -Encoding UTF8|ConvertFrom-Json}catch{}
foreach($name in 'login','char','map'){
  $exe=Join-Path $rathena "$name-server.exe"
  $all=@(Get-CimInstance Win32_Process -Filter "Name='$name-server.exe'")
  $procs=@($all|Where-Object{Test-RuntimeSamePath $_.ExecutablePath $exe})   # PROD copy only; test copies listed separately
  $others=@($all|Where-Object{-not (Test-RuntimeSamePath $_.ExecutablePath $exe)}|ForEach-Object{[ordered]@{pid=[int]$_.ProcessId;session=[int]$_.SessionId;path=$_.ExecutablePath}})
  $exeInfo=if(Test-Path -LiteralPath $exe){Get-Item -LiteralPath $exe}else{$null}
  $list=@()
  foreach($p in $procs){
    $start=if($p.CreationDate){([datetime]$p.CreationDate)}else{$null}
    $list+=[ordered]@{
      pid=[int]$p.ProcessId; session=[int]$p.SessionId; path=$p.ExecutablePath
      start_local=if($start){$start.ToString('o')}else{$null}
      exe_modified_after_start=if($start -and $exeInfo){$exeInfo.LastWriteTime -gt $start}else{$null}
    }
  }
  $tracked=$null; if($state){$tracked=@($state.processes|Where-Object name -eq $name)|Select-Object -First 1}
  $out.native[$name]=[ordered]@{
    exe=$exe; sha256=Get-Sha $exe; svnversion=Get-Rev $exe
    exe_last_write=if($exeInfo){$exeInfo.LastWriteTime.ToString('o')}else{$null}
    processes=$list; process_count=$list.Count; non_prod_processes=$others
    state_pid=if($tracked){[int]$tracked.id}else{$null}; stdout=if($tracked){$tracked.stdout}else{$null}
    running_revision=if($tracked){Get-LogRev $tracked.stdout}else{$null}
  }
}
$out.map_log=Get-ItemTotals $out.native.map.stdout

# ---- Dashboard process
$dashState=$null
try{$dashState=Get-Content -LiteralPath (Join-Path $runtime 'dashboard\state.json') -Raw -Encoding UTF8|ConvertFrom-Json}catch{}
$listen=@(Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue)
$ownerPid=if($listen.Count){[int]$listen[0].OwningProcess}else{$null}
$dp=if($ownerPid){Get-CimInstance Win32_Process -Filter "ProcessId=$ownerPid"}else{$null}
$dStart=if($dp -and $dp.CreationDate){[datetime]$dp.CreationDate}else{$null}
$files=[ordered]@{}
foreach($rel in $backend){
  $p=Join-Path $ProductionRoot $rel
  $i=if(Test-Path -LiteralPath $p){Get-Item -LiteralPath $p}else{$null}
  $files[$rel]=[ordered]@{sha256=Get-Sha $p; last_write=if($i){$i.LastWriteTime.ToString('o')}else{$null}; modified_after_start=if($i -and $dStart){$i.LastWriteTime -gt $dStart}else{$null}}
}
$out.dashboard=[ordered]@{
  listener_pid=$ownerPid; state_pid=if($dashState){[int]$dashState.pid}else{$null}
  process_name=if($dp){$dp.Name}else{$null}; command_line=if($dp){$dp.CommandLine}else{$null}
  start_local=if($dStart){$dStart.ToString('o')}else{$null}
  backend_files=$files
}

# ---- Served bundles (what the browser actually receives)
try{
  $r=Invoke-WebRequest -UseBasicParsing -Uri "$Origin/" -TimeoutSec 10
  $bytes=$r.RawContentStream.ToArray()
  $out.served['/']=[ordered]@{status=[int]$r.StatusCode; sha256=Get-BytesSha $bytes; disk=Get-Sha (Join-Path $webRoot 'index.html')}
  $html=[Text.Encoding]::UTF8.GetString($bytes)
  $refs=[regex]::Matches($html,'(?:src|href)="(/[^"?#]+\.(?:js|css))(\?[^"]*)?"')|ForEach-Object{$_.Groups[1].Value+$_.Groups[2].Value}|Select-Object -Unique
  foreach($u in $refs){
    $path=($u -split '\?')[0]
    $disk=if($path -like '/ro/*'){Join-Path $publicRoot ($path.Substring(4) -replace '/','\')}else{Join-Path $webRoot ($path.TrimStart('/') -replace '/','\')}
    try{
      $x=Invoke-WebRequest -UseBasicParsing -Uri ($Origin+$u) -TimeoutSec 10
      $out.served[$u]=[ordered]@{status=[int]$x.StatusCode; sha256=Get-BytesSha $x.RawContentStream.ToArray(); disk=Get-Sha $disk}
    }catch{$out.served[$u]=[ordered]@{status='ERROR'; error=$_.Exception.Message; disk=Get-Sha $disk}}
  }
}catch{$out.served['/']=[ordered]@{status='ERROR'; error=$_.Exception.Message}}

$json=$out|ConvertTo-Json -Depth 8
if($OutFile){
  if([IO.Path]::GetFullPath($OutFile).StartsWith([IO.Path]::GetFullPath($ProductionRoot),[StringComparison]::OrdinalIgnoreCase)){throw 'OUTFILE_UNDER_PROD_REFUSED'}
  $dir=Split-Path -Parent $OutFile; if($dir -and -not (Test-Path $dir)){New-Item -ItemType Directory -Path $dir|Out-Null}
  [IO.File]::WriteAllText($OutFile,$json,[Text.UTF8Encoding]::new($false))
}
$json
