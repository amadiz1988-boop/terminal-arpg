# record-version.ps1 - READ-ONLY. Records the version that is actually running right now:
#  - login/char/map-server.exe: PID, process start time, session, exe path, on-disk SHA256,
#    embedded SVNVERSION (git_<commit>_dirty<0|1>_<UTC>, UNKNOWN if absent), the revision the running
#    process printed in its stdout log ("SVN Revision: '...'"), and whether the exe changed after start
#  - Dashboard node: PID/start time (from listener 8788 + dashboard state.json), #211 backend files'
#    SHA256 and whether each changed after the process started (=> not what is running)
#  - Served bundles: SHA256 of the bytes GET http://127.0.0.1:8788/ actually serves (player index.html
#    and admin /admin/server-ops.html, plus every local .js/.css each page references, including the
#    ES modules those pages load). A ?v= token is checked only when it is 16 hex (the content
#    hash the asset-version generator stamps, including import-map targets). A non-hash token
#    is recorded as version_checked=false and does not fail the snapshot: the generator maps
#    those aliases in HTML and cannot rewrite them inside module bodies. Any HTTP 404 fails
#    the snapshot. On-disk hash of the same file is kept for comparison.
#    /admin/* is fetched on the local-admin channel (loopback + x-ro-local-admin-token).
#    The token is never printed.
#  - Current map stdout log and its item_db totals
# Never writes to PROD, never restarts anything. Output: JSON to stdout and (optionally) -OutFile.
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [string]$Origin='http://127.0.0.1:8788',
  [string]$Label='snapshot',
  [string]$OutFile,
  # Same local-admin channel as dashboard.mjs /admin/* (loopback + x-ro-local-admin-token).
  # Never written to the snapshot, the log, or stdout. Empty = the player channel only.
  [string]$AdminToken
)
$ErrorActionPreference='Stop'
# Local-admin token: parameter, or the env the detached worker sets. Never a log line.
if(-not $AdminToken -and $env:RO_DEPLOY_ADMIN_TOKEN){$AdminToken=$env:RO_DEPLOY_ADMIN_TOKEN}
. (Join-Path $PSScriptRoot 'governance-json.ps1')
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
  served_ok=$true
  map_log=$null
}

# ---- Native processes
$state=$null
try{$state=Read-GovernanceJson (Join-Path $runtime 'state.json')}catch{}
foreach($name in 'login','char','map'){
  $exe=Join-Path $rathena "$name-server.exe"
  $all=@(Get-CimInstance Win32_Process -Filter "Name='$name-server.exe'")
  $procs=@($all|Where-Object{$_.ExecutablePath -ieq $exe})   # PROD copy only; test copies listed separately
  $others=@($all|Where-Object{$_.ExecutablePath -ine $exe}|ForEach-Object{[ordered]@{pid=[int]$_.ProcessId;session=[int]$_.SessionId;path=$_.ExecutablePath}})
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
try{$dashState=Read-GovernanceJson (Join-Path $runtime 'dashboard\state.json')}catch{}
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
# One walk for both channels. Player starts at /. Admin starts at /admin/server-ops.html.
# Relative refs resolve against the page that named them. ES module bodies are walked the same way.
function Add-ServedPage([string]$url,[string]$diskHtml){
  $queue=New-Object System.Collections.Generic.Queue[string]
  $queue.Enqueue($url)
  $seen=New-Object 'System.Collections.Generic.HashSet[string]'
  while($queue.Count){
    $u=$queue.Dequeue()
    if(-not $seen.Add($u)){continue}
    $path=(($u -split '\?')[0] -split '#')[0]
    $disk=if($path -eq '/'){$diskHtml}elseif($path -like '/ro/*'){Join-Path $publicRoot ($path.Substring(4) -replace '/','\')}else{Join-Path $webRoot ($path.TrimStart('/') -replace '/','\')}
    try{
      $headers=@{}
      # /admin/* is the admin channel. The token stays in this request header only.
      if($path -like '/admin/*' -and $AdminToken){$headers['x-ro-local-admin-token']=$AdminToken}
      $x=Invoke-WebRequest -UseBasicParsing -Uri ($Origin+$u) -Headers $headers -TimeoutSec 10
      $bytes=$x.RawContentStream.ToArray()
      $sha=Get-BytesSha $bytes
      $row=[ordered]@{status=[int]$x.StatusCode; sha256=$sha; disk=Get-Sha $disk}
      if($u -match '(?:^|[?&])v=([^&#]*)'){
        $want=[Uri]::UnescapeDataString($Matches[1])
        # 16 hex is the generator's content hash. Anything else is an alias the import map resolves.
        if($want -match '^[0-9a-fA-F]{16}$'){
          $row.version_checked=$true
          $row.version_ok=($want.ToLower() -eq $sha.Substring(0,16).ToLower())
          if(-not $row.version_ok){$script:servedFailed=$true}
        }else{
          $row.version_checked=$false
        }
      }
      if([int]$x.StatusCode -eq 404){$script:servedFailed=$true}
      $out.served[$u]=$row
      if($path -notmatch '\.(?:m?js|css)$' -and $path -notmatch '\.html$' -and $path -ne '/'){continue}
      $text=[Text.Encoding]::UTF8.GetString($bytes)
      $base=if($path -eq '/'){'/'}else{($path.Substring(0,$path.LastIndexOf('/')+1))}
      function Resolve-ServedRef([string]$ref){
        if($ref -match '^(?:[a-z][a-z0-9+.-]*:|//)'){return}
        $abs=if($ref.StartsWith('/')){$ref}else{$base+$ref}
        $parts=New-Object System.Collections.Generic.List[string]
        foreach($part in ($abs -split '/')){
          if($part -eq '' -or $part -eq '.'){continue}
          if($part -eq '..'){if($parts.Count){$parts.RemoveAt($parts.Count-1)};continue}
          $parts.Add($part)
        }
        $queue.Enqueue('/'+($parts -join '/'))
      }
      foreach($m in [regex]::Matches($text,'(?:src|href)="([^"]+\.(?:m?js|css))(\?[^"]*)?"')){Resolve-ServedRef ($m.Groups[1].Value+$m.Groups[2].Value)}
      if($path -match '\.m?js$'){
        foreach($m in [regex]::Matches($text,'(?:import|export)[\s\S]{0,400}?[''"](\.[^''"]+\.m?js)(\?[^''"]*)?[''"]')){Resolve-ServedRef ($m.Groups[1].Value+$m.Groups[2].Value)}
      }
    }catch{
      $out.served[$u]=[ordered]@{status='ERROR'; error=$_.Exception.Message; disk=Get-Sha $disk}
      $script:servedFailed=$true
    }
  }
}
$script:servedFailed=$false
Add-ServedPage '/' (Join-Path $webRoot 'index.html')
Add-ServedPage '/admin/server-ops.html' (Join-Path $webRoot 'admin\server-ops.html')
$out.served_ok=-not $script:servedFailed

$json=$out|ConvertTo-Json -Depth 8
if($OutFile){
  if([IO.Path]::GetFullPath($OutFile).StartsWith([IO.Path]::GetFullPath($ProductionRoot),[StringComparison]::OrdinalIgnoreCase)){throw 'OUTFILE_UNDER_PROD_REFUSED'}
  $dir=Split-Path -Parent $OutFile; if($dir -and -not (Test-Path $dir)){New-Item -ItemType Directory -Path $dir|Out-Null}
  [IO.File]::WriteAllText($OutFile,$json,[Text.UTF8Encoding]::new($false))
}
$json
