param([ValidateSet('Open','Close','Watch')][string]$Action)
$ErrorActionPreference='Stop'
$config='C:\Users\Administrator\ghost-island-production\ro-stack\ops\ro-stack\stack.config.psd1'
$service='C:\Users\Administrator\ghost-island-production\ro-stack\ops\ro-stack\dashboard-service.ps1'
$dataDir=if($env:G211_DATA_DIR){$env:G211_DATA_DIR}else{'E:codex-task-datag211-latency'}
$null=New-Item -ItemType Directory -Force -Path $dataDir
$stateFile=Join-Path $dataDir 'fixture-window.json'
$backup=Join-Path $PSScriptRoot 'fixture-backup\stack.config.psd1'
$utf8=New-Object Text.UTF8Encoding $false
function Stamp { ([DateTimeOffset]::Now.ToOffset([TimeSpan]::FromHours(8))).ToString('o') }
function Save($s){[IO.File]::WriteAllText($stateFile,($s|ConvertTo-Json -Depth 8),$utf8)}
function Restart-Dashboard {
 foreach($verb in @('stop','start')){
  $p=Start-Process powershell.exe -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$service+'"'),$verb) -WindowStyle Hidden -PassThru
  if(-not $p.WaitForExit(55000)){throw 'DASHBOARD_LIFECYCLE_TIMEOUT'}
  if($p.ExitCode -ne 0){throw 'DASHBOARD_LIFECYCLE_FAILED'}
 }
}
function Verify {
 $ports=@(3307,5122,6122,6901,8788);$connections=@(Get-NetTCPConnection -State Listen -LocalPort $ports -ErrorAction Stop)
 foreach($port in $ports){if(-not @($connections|Where-Object LocalPort -eq $port).Count){throw "PORT_MISSING_$port"}}
 $r=Invoke-WebRequest 'http://127.0.0.1:8788/api/internal/health' -UseBasicParsing -TimeoutSec 10
 if($r.StatusCode -ne 200){throw 'HEALTH_FAILED'}
 $probe=(& node (Join-Path $PSScriptRoot 'fixture-probe.mjs')|Out-String).Trim()|ConvertFrom-Json
 return @{at=(Stamp);healthHttp=$r.StatusCode;ports=$ports;dashboardPid=[int](@($connections|Where-Object LocalPort -eq 8788)[0].OwningProcess);fixtureHttp=$probe.http;fixtureError=$probe.error}
}
if($Action -eq 'Watch'){
 while($true){$s=Get-Content $stateFile -Raw -Encoding UTF8|ConvertFrom-Json;if($s.closedAt){exit 0};if([DateTimeOffset]::Now -ge [DateTimeOffset]::Parse($s.restoreAt)){& $PSCommandPath Close;exit $LASTEXITCODE};Start-Sleep -Seconds 3}
}
$mtx=New-Object Threading.Mutex($false,'Global\G8L211-FixtureWindow');$held=$false
try{
 $held=$mtx.WaitOne(10000);if(-not $held){throw 'FIXTURE_LOCK_TIMEOUT'}
 if($Action -eq 'Open'){
  if(Test-Path $stateFile){throw 'EXISTING_FIXTURE_STATE'}
  New-Item -ItemType Directory (Split-Path $backup) -Force|Out-Null
  Copy-Item -LiteralPath $config -Destination $backup -ErrorAction Stop
  $s=@{openedAt=(Stamp);restoreAt=([DateTimeOffset]::Now.AddMinutes(26).ToString('o'));deadline=([DateTimeOffset]::Now.AddMinutes(30).ToString('o'));originalSha256=(Get-FileHash $backup -Algorithm SHA256).Hash;originalPid=41480;config=$config;backup=$backup;startClog='f8543a6f5';closedAt=$null}
  Save $s
  $watch=Start-Process powershell.exe -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',('"'+$PSCommandPath+'"'),'Watch') -WindowStyle Hidden -PassThru
  $s.watchdogPid=$watch.Id;Save $s
  $bytes=[IO.File]::ReadAllBytes($config);$text=$utf8.GetString($bytes)
  if($text -match 'WebTestFixtureCommandsEnabled'){throw 'CONFIG_KEY_ALREADY_PRESENT_REVIEW_REQUIRED'}
  $last=$text.LastIndexOf('}');if($last -lt 0){throw 'INVALID_CONFIG'}
  $text=$text.Insert($last,"  WebTestFixtureCommandsEnabled = `$true`r`n")
  [IO.File]::WriteAllBytes($config,$utf8.GetBytes($text))
  Restart-Dashboard
  $s.openVerification=Verify;Save $s
  if($s.openVerification.fixtureHttp -eq 503){throw 'FIXTURE_NOT_ENABLED'}
  $s|ConvertTo-Json -Depth 8
 }else{
  $s=Get-Content $stateFile -Raw -Encoding UTF8|ConvertFrom-Json
  if($s.closedAt){$s|ConvertTo-Json -Depth 8;exit 0}
  if((Get-FileHash $backup -Algorithm SHA256).Hash -ne $s.originalSha256){throw 'BACKUP_HASH_MISMATCH'}
  [IO.File]::WriteAllBytes($config,[IO.File]::ReadAllBytes($backup))
  if((Get-FileHash $config -Algorithm SHA256).Hash -ne $s.originalSha256){throw 'RESTORE_HASH_MISMATCH'}
  Restart-Dashboard
  $check=Verify;if($check.fixtureHttp -ne 503){throw 'FIXTURE_STILL_ENABLED'}
  $s|Add-Member -NotePropertyName closeVerification -NotePropertyValue $check -Force
  $s|Add-Member -NotePropertyName restoredSha256 -NotePropertyValue ((Get-FileHash $config -Algorithm SHA256).Hash) -Force
  $s.closedAt=Stamp;Save $s;$s|ConvertTo-Json -Depth 8
 }
}finally{if($held){$mtx.ReleaseMutex()};$mtx.Dispose()}
