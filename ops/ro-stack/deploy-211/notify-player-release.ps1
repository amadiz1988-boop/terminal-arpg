[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$DeployId,
  [Parameter(Mandatory=$true)][string]$RunRoot,
  [Parameter(Mandatory=$true)][string]$ProductionRoot,
  [switch]$Worker,
  [switch]$Activated,
  [string]$NoticeHash,
  [string]$WorkerFinished,
  [scriptblock]$MockChannel,
  [scriptblock]$MockPost,
  [scriptblock]$MockWait,
  [string]$TestStateRoot
)
$ErrorActionPreference='Stop'
$VerbosePreference='SilentlyContinue'
$DebugPreference='SilentlyContinue'
$ProgressPreference='SilentlyContinue'
$channel='1551956536715247647'
function Test-Channel($value){return ($value -is [string] -and $value -ceq $channel)}
function Done([string]$status,[string]$id='') {
  if($id){return [pscustomobject]@{status=$status;messageId=$id}}
  return [pscustomobject]@{status=$status}
}
function Parse-Json([string]$value) {
  if((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')) {
    return ConvertFrom-Json -InputObject $value -DateKind String -ErrorAction Stop
  }
  return ConvertFrom-Json -InputObject $value -ErrorAction Stop
}
function Write-Claim($stream,[string]$status,[string]$id='') {
  $record=if($id){@{status=$status;messageId=$id}}else{@{status=$status}}
  $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($record|ConvertTo-Json -Compress))
  $stream.SetLength(0);$stream.Position=0;$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)
}
function Live-Post([string]$content,[string]$secretPath) {
  $cipher=Get-Content -LiteralPath $secretPath -Raw -ErrorAction Stop
  $secure=ConvertTo-SecureString -String $cipher -ErrorAction Stop
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try{$url=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}
  try{
    $uri=[uri]$url
    if($uri.Scheme -ne 'https' -or $uri.Host -ne 'discord.com' -or $uri.Port -ne 443 -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or
       $uri.AbsolutePath -notmatch '^/api/webhooks/[0-9]{15,25}/[A-Za-z0-9_-]+$'){return @{code=0}}
    $builder=[UriBuilder]$uri
    $builder.Query='wait=true'
    $body=@{content=$content;allowed_mentions=@{parse=@()}}|ConvertTo-Json -Compress -Depth 4
    try{
      $request=@{Uri=$builder.Uri;Method='Post';ContentType='application/json; charset=utf-8';Body=[Text.Encoding]::UTF8.GetBytes($body);TimeoutSec=8;UseBasicParsing=$true;MaximumRedirection=0;ErrorAction='Stop'}
      if((Get-Command Invoke-WebRequest).Parameters.ContainsKey('MaximumRetryCount')){$request.MaximumRetryCount=0}
      $probe=@{Uri=$uri;Method='Get';TimeoutSec=8;UseBasicParsing=$true;MaximumRedirection=0;ErrorAction='Stop'}
      if($request.ContainsKey('MaximumRetryCount')){$probe.MaximumRetryCount=0}
      try{
        $meta=Invoke-WebRequest @probe
        if($meta.StatusCode -ne 200 -or -not (Test-Channel (Parse-Json $meta.Content).channel_id)){return @{code=403}}
      }catch{return @{code=0}}
      $response=Invoke-WebRequest @request
      $obj=Parse-Json $response.Content
      return @{code=[int]$response.StatusCode;id=$obj.id;channelId=$obj.channel_id}
    }catch{
      $webError=$_
      $response=$webError.Exception.Response
      if(-not $response -or [int]$response.StatusCode -ne 429){return @{code=0}}
      $retry=$null
      try{
        $text=[string]$webError.ErrorDetails.Message
        if(-not $text -and $response.PSObject.Methods.Name -contains 'GetResponseStream'){
          $reader=[IO.StreamReader]::new($response.GetResponseStream())
          try{$text=$reader.ReadToEnd()}finally{$reader.Dispose()}
        }
        if($text.Length -le 2048){$retry=(Parse-Json $text).retry_after}
      }catch{}
      return @{code=429;retryAfter=$retry}
    }
  }catch{return @{code=0}}finally{$url=$null;$cipher=$null}
}
try {
  $formalRoot=[IO.Path]::GetFullPath('C:\Users\Administrator\ghost-island-production\ro-stack').TrimEnd('\','/')
  if(-not $Worker -or [IO.Path]::GetFullPath($ProductionRoot).TrimEnd('\','/') -ine $formalRoot){return Done 'NOT_CURRENT_FORMAL_WORKER'}
  if($MockPost){
    if($Activated -or -not $TestStateRoot){return Done 'MOCK_ARGUMENTS_INVALID'}
    $stateRoot=$TestStateRoot
  }else{
    if(-not $Activated -or $TestStateRoot -or $MockWait){return Done 'DISABLED'}
    if($MockChannel -or [IO.Path]::GetFullPath($RunRoot).TrimEnd('\') -notmatch '^C:\\Users\\Administrator\\\.codex\\builds\\[A-Za-z0-9_.-]+\\runs$'){return Done 'NOT_CURRENT_FORMAL_WORKER'}
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$PID" -ErrorAction Stop
    if($process.CommandLine -notmatch '(?i)deploy-(211|55)\.ps1' -or
       $process.CommandLine -notmatch '(?i)(^|\s)-Worker(\s|$)'){return Done 'NOT_CURRENT_FORMAL_WORKER'}
    if(-not $env:LOCALAPPDATA){return Done 'LOCALAPPDATA_MISSING'}
    $stateRoot=Join-Path $env:LOCALAPPDATA 'GhostIsland/ReleaseNotifications'
  }
  $run=Join-Path $RunRoot $DeployId
  $workerFile=Join-Path $run 'worker.pid'
  if(-not (Test-Path -LiteralPath $workerFile)){return Done 'NOT_CURRENT_FORMAL_WORKER'}
  $workerPid=0
  if(-not [int]::TryParse((Get-Content -LiteralPath $workerFile -Raw).Trim(),[ref]$workerPid) -or
     $workerPid -ne $PID){return Done 'NOT_CURRENT_FORMAL_WORKER'}
  $resultPath=Join-Path $run 'result.json'
  $approvalPath=Join-Path $run 'player-notice.approved.json'
  if(-not (Test-Path -LiteralPath $resultPath)){return Done 'NO_RESULT'}
  if((Get-Item -LiteralPath $resultPath).Length -gt 1048576){return Done 'INVALID_RESULT'}
  $result=Parse-Json (Get-Content -LiteralPath $resultPath -Raw -Encoding UTF8)
  if($result.deploy_id -isnot [string] -or $result.status -isnot [string] -or
     $result.finished -isnot [string] -or $result.deploy_id -cne $DeployId -or
     $result.status -cne 'DEPLOYED_VERIFIED'){return Done 'NOT_VERIFIED'}
  if($result.finished -cne $WorkerFinished){return Done 'NOT_CURRENT_FORMAL_WORKER'}
  $finished=[DateTimeOffset]::Parse($result.finished).ToOffset([TimeSpan]::FromHours(8))
  $now=[DateTimeOffset]::UtcNow
  if($finished -lt $now.AddMinutes(-10) -or $finished -gt $now.AddMinutes(1)){return Done 'STALE_RESULT'}
  if(-not (Test-Path -LiteralPath $approvalPath)){return Done 'NO_APPROVED_SUMMARY'}
  if((Get-Item -LiteralPath $approvalPath).Length -gt 2048){return Done 'INVALID_APPROVAL'}
  $raw=[IO.File]::ReadAllBytes($approvalPath)
  $hash=[Security.Cryptography.SHA256]::Create()
  try{$actual=[BitConverter]::ToString($hash.ComputeHash($raw)).Replace('-','')}finally{$hash.Dispose()}
  if($actual -cne $NoticeHash){return Done 'INVALID_APPROVAL'}
  $approval=Parse-Json ([Text.Encoding]::UTF8.GetString($raw).TrimStart([char]0xfeff))
  $keys=@($approval.PSObject.Properties.Name|Sort-Object)
  if(($keys -join ',') -cne 'approved,approvedAtTaiwan,deployId,summaryZhTw' -or
     $approval.deployId -isnot [string] -or $approval.deployId -cne $DeployId -or
     $approval.approved -isnot [bool] -or $approval.approved -cne $true -or
     $approval.summaryZhTw -isnot [string] -or $approval.approvedAtTaiwan -isnot [string]){return Done 'INVALID_APPROVAL'}
  $summary=[string]$approval.summaryZhTw
  if([string]::IsNullOrWhiteSpace($summary) -or $summary.Length -gt 180 -or
     $summary -notmatch '\p{IsCJKUnifiedIdeographs}' -or
     $summary -match '[\r\n\x00-\x1f]' -or $summary -match '(?i)https?://|[A-Z]:[\\/]|\\\\|/api/|<@|@everyone|@here|```'){return Done 'INVALID_SUMMARY'}
  $approved=[DateTimeOffset]::Parse([string]$approval.approvedAtTaiwan)
  if($approved.Offset -ne [TimeSpan]::FromHours(8) -or
     $approved -lt $finished.AddHours(-24) -or $approved -gt $finished.AddMinutes(5)){return Done 'APPROVAL_NOT_CURRENT'}
  $content=$summary+"`n時間："+$finished.ToString('yyyy/MM/dd HH:mm zzz')
  $secretPath=Join-Path $stateRoot 'discord-webhook.dpapi'
  if(-not $MockPost -and -not (Test-Path -LiteralPath $secretPath)){return Done 'NOT_CONFIGURED'}
  New-Item -ItemType Directory -Path $stateRoot -Force|Out-Null
  $sha=[Security.Cryptography.SHA256]::Create()
  try{$key=([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($DeployId)))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
  $claim=Join-Path $stateRoot ($key+'.json')
  try{$stream=[IO.File]::Open($claim,[IO.FileMode]::CreateNew,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
  catch{return Done 'ALREADY_CLAIMED'}
  try{
    Write-Claim $stream 'CLAIMED'
    for($attempt=1;$attempt -le 3;$attempt++){
      try{$response=if($MockPost){if(Test-Channel (& $MockChannel)){& $MockPost $content}else{@{code=403}}}else{Live-Post $content $secretPath}}
      catch{$response=@{code=0}}
      if([int]$response.code -eq 429){
        $delay=0.0
        try{$delay=[double]::Parse([string]$response.retryAfter,[Globalization.CultureInfo]::InvariantCulture)}catch{}
        if($attempt -eq 3 -or $delay -le 0 -or $delay -gt 3){Write-Claim $stream 'RATE_LIMIT_STOP';return Done 'RATE_LIMIT_STOP'}
        $ms=[int][Math]::Ceiling($delay*1000)
        if($MockWait){& $MockWait $ms|Out-Null}else{Start-Sleep -Milliseconds $ms}
        continue
      }
      if([int]$response.code -ge 200 -and [int]$response.code -lt 300 -and
         (Test-Channel $response.channelId) -and $response.id -is [string] -and $response.id -match '^[0-9]{15,25}$'){
        Write-Claim $stream 'SENT' ([string]$response.id)
        return Done 'SENT' ([string]$response.id)
      }
      $state=if([int]$response.code -ge 400 -and [int]$response.code -lt 500){'REJECTED'}else{'OUTCOME_UNKNOWN'}
      Write-Claim $stream $state
      return Done $state
    }
  }catch{
    try{Write-Claim $stream 'OUTCOME_UNKNOWN'}catch{}
    return Done 'OUTCOME_UNKNOWN'
  }finally{$stream.Dispose()}
}catch{return Done 'LOCAL_ERROR'}
