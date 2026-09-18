[CmdletBinding()]
param([Parameter(Mandatory=$true,Position=0)][ValidateSet('start','stop','health')][string]$Action)

$ErrorActionPreference='Stop'
$projectRoot=(Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runtime=Join-Path $projectRoot '.local\ro-stack\dashboard'
$statePath=Join-Path $runtime 'tunnel-state.json'
$configPath=Join-Path $runtime 'tunnel-config.json'

function Get-TunnelConfig {
  if(-not(Test-Path -LiteralPath $configPath)){return $null}
  try {
    $config=Get-Content -LiteralPath $configPath -Raw|ConvertFrom-Json
    if(
      $config.mode -eq 'named' -and
      -not[string]::IsNullOrWhiteSpace([string]$config.tunnelId) -and
      -not[string]::IsNullOrWhiteSpace([string]$config.credentialsFile) -and
      -not[string]::IsNullOrWhiteSpace([string]$config.publicUrl) -and
      (Test-Path -LiteralPath ([string]$config.credentialsFile))
    ){return $config}
  } catch {}
  return $null
}

function Test-PublicHealth {
  param([Parameter(Mandatory=$true)][string]$PublicUrl)
  try {
    $response=Invoke-WebRequest -UseBasicParsing -Uri ($PublicUrl.TrimEnd('/')+'/api/probe') -TimeoutSec 8
    return ($response.StatusCode -eq 200 -and $response.Content -match '"ok"\s*:\s*true')
  } catch {return $false}
}

function Get-TunnelProcess {
  if(-not(Test-Path $statePath)){return $null}
  try{$state=Get-Content $statePath -Raw|ConvertFrom-Json;$process=Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue;if($process -and $process.ProcessName -eq 'cloudflared'){return $process}}catch{}
  return $null
}

if($Action -eq 'stop'){
  $process=Get-TunnelProcess;if($process){Stop-Process -Id $process.Id -Force}
  Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
  Write-Host 'Demo tunnel stopped.';exit 0
}
if($Action -eq 'health'){
  $process=Get-TunnelProcess;if(-not$process){Write-Host 'DEMO_TUNNEL_OFFLINE';exit 1}
  $state=Get-Content $statePath -Raw|ConvertFrom-Json
  if($state.mode -eq 'named' -and -not(Test-PublicHealth -PublicUrl ([string]$state.publicUrl))){Write-Host "DEMO_TUNNEL_UNREACHABLE $($state.publicUrl)";exit 1}
  Write-Host "DEMO_TUNNEL_HEALTHY $($state.publicUrl)";exit 0
}

$config=Get-TunnelConfig
if((Test-Path -LiteralPath $configPath) -and -not$config){throw "Named tunnel config is invalid: $configPath"}
$existing=Get-TunnelProcess
if($existing){
  $state=Get-Content $statePath -Raw|ConvertFrom-Json
  $requiresNamedSwitch=($config -and $state.mode -ne 'named')
  $namedUnreachable=($state.mode -eq 'named' -and -not(Test-PublicHealth -PublicUrl ([string]$state.publicUrl)))
  if(-not$requiresNamedSwitch -and -not$namedUnreachable){Write-Host $state.publicUrl;exit 0}
  Stop-Process -Id $existing.Id -Force
  Remove-Item -LiteralPath $statePath -Force -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Force -Path $runtime|Out-Null
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss';$stdout=Join-Path $runtime "$stamp-tunnel.out.log";$stderr=Join-Path $runtime "$stamp-tunnel.err.log"
$cloudflared=(Get-Command cloudflared -ErrorAction Stop).Source
$mode='quick'
if($config){
  $mode='named'
  $publicUrl=([string]$config.publicUrl).TrimEnd('/')
  $arguments=@('tunnel','--no-autoupdate','run','--credentials-file',([string]$config.credentialsFile),'--url','http://127.0.0.1:8788',([string]$config.tunnelId))
} else {
  $publicUrl=$null
  $arguments=@('tunnel','--url','http://127.0.0.1:8788','--no-autoupdate')
}
$process=Start-Process -FilePath $cloudflared -ArgumentList $arguments -WorkingDirectory $projectRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
$deadline=(Get-Date).AddSeconds(45)
do{
  Start-Sleep -Milliseconds 500
  if($process.HasExited){break}
  if($mode -eq 'named'){
    if(Test-PublicHealth -PublicUrl $publicUrl){break}
  } else {
    $content=((Get-Content $stdout,$stderr -Raw -ErrorAction SilentlyContinue)-join"`n")
    $match=[regex]::Match($content,'https://(?!api\.)[a-z0-9-]+\.trycloudflare\.com')
    if($match.Success){$publicUrl=$match.Value;break}
  }
}while((Get-Date)-lt$deadline)
if($mode -eq 'named' -and -not(Test-PublicHealth -PublicUrl $publicUrl)){$publicUrl=$null}
if(-not$publicUrl){Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue;throw "Tunnel startup timed out. See $stderr"}
@{pid=$process.Id;startedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();mode=$mode;publicUrl=$publicUrl;stdout=$stdout;stderr=$stderr}|ConvertTo-Json|Set-Content $statePath -Encoding utf8
Write-Host $publicUrl
