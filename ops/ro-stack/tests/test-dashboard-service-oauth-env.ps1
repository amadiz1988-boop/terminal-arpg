[CmdletBinding()]
param([string]$LauncherPath=(Join-Path $PSScriptRoot '..\dashboard-service.ps1'))
$ErrorActionPreference='Stop'
$oauthKeys=@('GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REDIRECT_URI','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI')
foreach($key in $oauthKeys){if(Test-Path "Env:$key"){throw 'TEST_REQUIRES_OAUTH_FREE_PROCESS'}}
$otherKeys=@('RO_DASHBOARD_HOST','PA_NATIVE_SUPPLY_POLICY_ENABLED','RO_M1_ACCEPTANCE_FIXTURE_ENABLED','OAUTH_UNKNOWN_KEY')
$original=@{};$originalPresence=@{};foreach($key in $otherKeys){$original[$key]=[Environment]::GetEnvironmentVariable($key,'Process');$originalPresence[$key]=Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key)}
if([string]::IsNullOrWhiteSpace($LauncherPath) -or -not [IO.File]::Exists($LauncherPath)){throw 'AUTHORIZED_LAUNCHER_PATH_MISSING'}
$source=[IO.File]::ReadAllText($LauncherPath)
$tokens=$null;$errors=$null;[void][Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'LAUNCHER_PARSE_FAILED'}
$start=$source.IndexOf('$previousHost=');$end=$source.IndexOf('@{pid=$process.Id;')
if($start -lt 0 -or $end -le $start){throw 'LAUNCH_SEAM_NOT_FOUND'}
$launch=[scriptblock]::Create($source.Substring($start,$end-$start))
$complete=@{};foreach($key in $oauthKeys){$complete[$key]='fixture-value-'+$key}
$full=$complete|ConvertTo-Json -Compress
$cases=@(
 @{Name='missing-file';Exists=$false;Text=''},
 @{Name='complete';Exists=$true;Text=$full},
 @{Name='launch-failure';Exists=$true;Text=$full;Fail=$true},
 @{Name='partial';Exists=$true;Text='{"GOOGLE_CLIENT_ID":"fixture-id"}'},
 @{Name='empty-object';Exists=$true;Text='{}'},
 @{Name='blank';Exists=$true;Text='{"GOOGLE_CLIENT_ID":""}'},
 @{Name='null-value';Exists=$true;Text='{"GOOGLE_CLIENT_ID":null}'},
 @{Name='whitespace';Exists=$true;Text='{"GOOGLE_CLIENT_ID":"  "}'},
 @{Name='unknown-keys';Exists=$true;Text='{"RO_DASHBOARD_HOST":"0.0.0.0","OAUTH_UNKNOWN_KEY":"poison","google_client_id":"poison"}'},
 @{Name='malformed-json';Exists=$true;Text='{"GOOGLE_CLIENT_SECRET":"LEAK_MARKER"';Invalid=$true},
 @{Name='array';Exists=$true;Text='[]';Invalid=$true},
 @{Name='single-object-array';Exists=$true;Text='[{"GOOGLE_CLIENT_ID":"fixture-id"}]';Invalid=$true},
 @{Name='null-root';Exists=$true;Text='null';Invalid=$true},
 @{Name='empty-file';Exists=$true;Text='';Invalid=$true},
 @{Name='wrong-field-type';Exists=$true;Text='{"GOOGLE_CLIENT_ID":42}';Invalid=$true},
 @{Name='partial-invalid';Exists=$true;Text='{"GOOGLE_CLIENT_ID":"fixture-id","GOOGLE_CLIENT_SECRET":42}';Invalid=$true},
 @{Name='read-failure';Exists=$true;Text='{}';ReadFail=$true;Invalid=$true}
)
$script:checks=0
function Assert-Test([bool]$ok,[string]$label){$script:checks++;if(-not $ok){throw "ASSERT_FAILED:$label"}}
function Test-Path {param([string]$LiteralPath);Assert-Test ($LiteralPath -ceq 'C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json') 'config-path';return $script:case.Exists}
function Get-Content {param([string]$LiteralPath,[switch]$Raw,[string]$Encoding);Assert-Test ($LiteralPath -ceq 'C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json') 'read-path';if($script:case.ReadFail){throw 'LEAK_MARKER'};return $script:case.Text}
function Import-PowerShellDataFile {param([string]$LiteralPath);return @{WebNativeSupplyPolicyEnabled=$script:supply;WebM1AcceptanceFixtureEnabled=(-not $script:supply)}}
function Join-Path {param([string]$Path,[string]$ChildPath);Assert-Test ($ChildPath -ceq 'stack.config.psd1') 'stack-config-path';return 'fixture-stack.config.psd1'}
function Write-Audit {param([string]$event,[string]$detail);$script:logs+=($event+':'+$detail)}
function Start-Process {
 param([string]$FilePath,[string[]]$ArgumentList,[string]$WorkingDirectory,[string]$WindowStyle,[string]$RedirectStandardInput,[string]$RedirectStandardOutput,[string]$RedirectStandardError,[switch]$PassThru)
 $script:calls++;Assert-Test ($FilePath -ceq 'fixture-node' -and $ArgumentList.Count -eq 1 -and $ArgumentList[0].Trim('"') -ceq 'fixture-dashboard.mjs') 'original-command'
 Assert-Test ($WorkingDirectory -ceq 'fixture-root' -and $WindowStyle -ceq 'Hidden' -and $PassThru) 'original-options'
 Assert-Test ($RedirectStandardInput -ceq 'fixture-in' -and $RedirectStandardOutput -ceq 'fixture-out' -and $RedirectStandardError -ceq 'fixture-err') 'original-redirection'
 $script:child=@{};foreach($key in ($oauthKeys+$otherKeys)){$script:child[$key]=[Environment]::GetEnvironmentVariable($key,'Process')}
 if($script:case.Fail){throw 'FIXTURE_LAUNCH_FAILED'};return [pscustomobject]@{Id=12345}
}
try{
 function Resolve-AuctionAssetRoot {param($relativeRoot,$baseRoot);return $null}
 $previousAuctionRoot=[Environment]::GetEnvironmentVariable('G8L_AUCTION_ASSET_ROOT','Process')
 $nodeExe='fixture-node';$scriptPath='fixture-dashboard.mjs';$projectRoot='fixture-root';$stdin='fixture-in';$stdout='fixture-out';$stderr='fixture-err';$index=0
 foreach($script:case in $cases){
  $script:supply=($index%2 -eq 0);$index++;$before=@{};$beforePresence=@{};$script:child=$null;$script:calls=0;$script:logs=@();$caught=$null
  for($i=0;$i -lt $oauthKeys.Count;$i++){if($i%3 -eq 1){Remove-Item -LiteralPath ('Env:'+$oauthKeys[$i]) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($oauthKeys[$i],$(if($i%3 -eq 0){'fixture-parent-'+$i}else{''}),'Process')}}
  foreach($key in $otherKeys){[Environment]::SetEnvironmentVariable($key,'fixture-parent-'+$key,'Process')}
  foreach($key in ($oauthKeys+$otherKeys)){$before[$key]=[Environment]::GetEnvironmentVariable($key,'Process');$beforePresence[$key]=Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key)}
  $expected=@{};foreach($key in $oauthKeys){$expected[$key]=$before[$key]}
  if($case.Exists -and -not $case.Invalid){$config=$case.Text|ConvertFrom-Json;foreach($key in $oauthKeys){$prop=$config.PSObject.Properties|Where-Object{$_.Name -ceq $key};if($null -ne $prop){$expected[$key]=$prop.Value}}}
  try{$output=@(& $launch *>&1)}catch{$caught=$_.Exception.Message;$output=@()}
  Assert-Test (($null -ne $caught) -eq [bool]($case.Invalid -or $case.Fail)) ($case.Name+'-failure-state')
  Assert-Test ($script:calls -eq $(if($case.Invalid){0}else{1})) ($case.Name+'-launch-count')
  foreach($key in ($oauthKeys+$otherKeys)){Assert-Test ([Environment]::GetEnvironmentVariable($key,'Process') -ceq $before[$key]) ($case.Name+'-restore-'+$key);Assert-Test ((Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key)) -eq $beforePresence[$key]) ($case.Name+'-restore-presence-'+$key)}
  if(-not $case.Invalid){
   foreach($key in $oauthKeys){$actual=$script:child[$key];Assert-Test (($actual -ceq $expected[$key]) -or ([string]::IsNullOrEmpty($actual) -and [string]::IsNullOrEmpty($expected[$key]))) ($case.Name+'-inherit-'+$key)}
   Assert-Test ($script:child.RO_DASHBOARD_HOST -ceq '127.0.0.1') 'loopback-host'
   Assert-Test ($script:child.PA_NATIVE_SUPPLY_POLICY_ENABLED -ceq $(if($supply){'1'}else{'0'})) 'supply-env'
   Assert-Test ($script:child.RO_M1_ACCEPTANCE_FIXTURE_ENABLED -ceq $(if($supply){'0'}else{'1'})) 'fixture-env'
   Assert-Test ($script:child.OAUTH_UNKNOWN_KEY -ceq $before.OAUTH_UNKNOWN_KEY) 'unknown-key-not-injected'
  }
  $visible=($output -join ' ')+($script:logs -join ' ')+$caught
  Assert-Test ($visible -notmatch 'LEAK_MARKER|fixture-value-|fixture-parent-|poison') ($case.Name+'-no-value-leak')
  if($caught){Assert-Test (($script:logs -join ' ') -ceq 'start_failed:reason=process_launch') 'generic-audit'}
 }
}finally{
 foreach($key in $oauthKeys){Remove-Item -LiteralPath ('Env:'+$key) -ErrorAction SilentlyContinue}
 foreach($key in $otherKeys){if($null -eq $original[$key]){Remove-Item -LiteralPath ('Env:'+$key) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($key,$original[$key],'Process')}}
 foreach($name in @('Test-Path','Get-Content','Import-PowerShellDataFile','Join-Path','Write-Audit','Start-Process','Resolve-AuctionAssetRoot')){Remove-Item -LiteralPath "Function:$name" -ErrorAction SilentlyContinue}
}
foreach($key in $oauthKeys){Assert-Test (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key))) ('cleanup-'+$key)}
foreach($key in $otherKeys){Assert-Test ([Environment]::GetEnvironmentVariable($key,'Process') -ceq $original[$key]) ('cleanup-value-'+$key);Assert-Test ((Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key)) -eq $originalPresence[$key]) ('cleanup-presence-'+$key)}
Write-Output ("DASHBOARD_OAUTH_ENV_TESTS=PASS cases=$($cases.Count) assertions=$script:checks mocked_launch_only=YES real_config_reads=NO runtime_start=NO cleanup=PASS")
