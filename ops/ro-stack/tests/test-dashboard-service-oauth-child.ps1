[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$LauncherPath,
 [Parameter(Mandatory=$true)][string]$FixtureRoot
)
$ErrorActionPreference='Stop'
$oauthKeys=@('GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REDIRECT_URI','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI')
$otherKeys=@('RO_DASHBOARD_HOST','PA_NATIVE_SUPPLY_POLICY_ENABLED','RO_M1_ACCEPTANCE_FIXTURE_ENABLED')
foreach($key in $oauthKeys){if(Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key)){throw 'TEST_REQUIRES_OAUTH_FREE_PROCESS'}}
if((Get-Command Start-Process).CommandType -ne 'Cmdlet'){throw 'REAL_START_PROCESS_REQUIRED'}
function Assert-Child([bool]$ok,[string]$label){if(-not $ok){throw ('ASSERT_FAILED:'+ $label)}}
function Get-HexHash([byte[]]$bytes,[string]$kind){
 $hash=if($kind -eq 'SHA1'){[Security.Cryptography.SHA1]::Create()}else{[Security.Cryptography.SHA256]::Create()}
 try{return ([BitConverter]::ToString($hash.ComputeHash($bytes))).Replace('-','').ToLowerInvariant()}finally{$hash.Dispose()}
}
if(-not [IO.File]::Exists($LauncherPath)){throw 'AUTHORIZED_LAUNCHER_PATH_MISSING'}
$source=[IO.File]::ReadAllText($LauncherPath,[Text.Encoding]::UTF8)
$bytes=[Text.Encoding]::UTF8.GetBytes($source.Replace("`r`n","`n"))
[byte[]]$blobBytes=[Text.Encoding]::UTF8.GetBytes(('blob '+$bytes.Length+[char]0))+$bytes
Assert-Child ((Get-HexHash $bytes 'SHA256') -ceq 'edca7bd8ebe95af31d2266ff29669eb96203a2634bdfbc489fc8a8b3fa2be66c') 'accepted-lf-bytes'
Assert-Child ((Get-HexHash $blobBytes 'SHA1') -ceq '64c1e643f41317d0f62158f88697c35298234179') 'accepted-launcher-blob'
$tokens=$null;$errors=$null;[void][Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
Assert-Child ($errors.Count -eq 0) 'launcher-parse'
$start=$source.IndexOf('$previousHost=');$end=$source.IndexOf('@{pid=$process.Id;')
Assert-Child ($start -ge 0 -and $end -gt $start) 'launch-seam'
$launch=[scriptblock]::Create($source.Substring($start,$end-$start))
Assert-Child ([IO.Path]::IsPathRooted($FixtureRoot)) 'absolute-fixture'
$fixture=[IO.Path]::GetFullPath($FixtureRoot)
Assert-Child ([IO.Path]::GetFileName($fixture) -match '^g108-oauth-child-[a-z0-9-]+$') 'owned-fixture-name'
Assert-Child ($fixture -notmatch '(?i)[\\/]ghost-island-production[\\/]') 'non-production-fixture'
Assert-Child ([IO.Directory]::Exists([IO.Path]::GetDirectoryName($fixture))) 'fixture-parent'
Assert-Child (-not [IO.Directory]::Exists($fixture) -and -not [IO.File]::Exists($fixture)) 'fresh-fixture'
$ownedFiles=@('child.js','stdin.txt','stdout.json','stderr.txt')|ForEach-Object{[IO.Path]::Combine($fixture,$_)}
foreach($file in $ownedFiles){Assert-Child ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($file)) -ceq $fixture) 'owned-cleanup-path'}
$original=@{};$presence=@{}
foreach($key in $otherKeys){$original[$key]=[Environment]::GetEnvironmentVariable($key,'Process');$presence[$key]=Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key)}
$process=$null;$created=$false;$installed=$false;$verified=$false;$cleanup=$false
$script:configChecks=0;$script:configReads=0;$script:fakeConfig=@{}
for($i=0;$i -lt $oauthKeys.Count;$i++){$script:fakeConfig[$oauthKeys[$i]]='g108-fake-config-'+$i}
$script:fakeText=$script:fakeConfig|ConvertTo-Json -Compress
try{
 New-Item -ItemType Directory -Path $fixture|Out-Null;$created=$true
 $childCode=@'
const keys=['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REDIRECT_URI','DISCORD_CLIENT_ID','DISCORD_CLIENT_SECRET','DISCORD_REDIRECT_URI'];
const pass=keys.every((key,index)=>process.env[key]==='g108-fake-config-'+index);
process.stdout.write(JSON.stringify({pass,checkedKeys:keys.length,pid:process.pid}));process.exitCode=pass?0:1;
'@
 [IO.File]::WriteAllText($ownedFiles[0],$childCode+"`n",(New-Object Text.UTF8Encoding($false)))
 [IO.File]::WriteAllText($ownedFiles[1],'')
 $nodeExe=(Get-Command node -ErrorAction Stop).Source
 $scriptPath='"'+$ownedFiles[0]+'"';$projectRoot=$fixture
 $stdin=$ownedFiles[1];$stdout=$ownedFiles[2];$stderr=$ownedFiles[3]
 for($i=0;$i -lt $oauthKeys.Count;$i++){[Environment]::SetEnvironmentVariable($oauthKeys[$i],('g108-fake-parent-'+$i),'Process')}
 foreach($key in $otherKeys){[Environment]::SetEnvironmentVariable($key,'g108-fake-parent','Process')}
 function Test-Path {
  param([string]$LiteralPath)
  Assert-Child ($LiteralPath -ceq 'C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json') 'mock-config-check'
  $script:configChecks++;return $true
 }
 function Get-Content {
  param([string]$LiteralPath,[switch]$Raw,[string]$Encoding)
  Assert-Child ($LiteralPath -ceq 'C:\Users\Administrator\.codex\secrets\ghost-island-oauth.json') 'mock-config-read'
  $script:configReads++;return $script:fakeText
 }
 function Import-PowerShellDataFile {param([string]$LiteralPath);Assert-Child ($LiteralPath -ceq 'fixture-stack.config.psd1') 'mock-stack-read';return @{WebNativeSupplyPolicyEnabled=$false;WebM1AcceptanceFixtureEnabled=$false}}
 function Join-Path {param([string]$Path,[string]$ChildPath);Assert-Child ($ChildPath -ceq 'stack.config.psd1') 'mock-stack-path';return 'fixture-stack.config.psd1'}
 function Write-Audit {param([string]$event,[string]$detail);throw 'UNEXPECTED_LAUNCH_FAILURE'}
 $installed=$true;$timer=[Diagnostics.Stopwatch]::StartNew()
 $null = . $launch
 Assert-Child ($null -ne $process) 'real-child-handle'
 $childPid=$process.Id;$null=$process.Handle
 Assert-Child ($process.WaitForExit([int][Math]::Max(1,15000-$timer.ElapsedMilliseconds))) 'child-15s-deadline'
 $process.WaitForExit();$process.Refresh()
 Assert-Child ($process.ExitCode -eq 0) 'child-exit'
 $result=[IO.File]::ReadAllText($stdout)|ConvertFrom-Json
 Assert-Child ($result.pass -eq $true -and $result.checkedKeys -eq 6 -and $result.pid -eq $childPid -and $childPid -ne $PID) 'six-fake-keys-in-real-child'
 Assert-Child ([IO.File]::ReadAllText($stderr).Length -eq 0) 'child-stderr-empty'
 Assert-Child ($script:configChecks -eq 1 -and $script:configReads -eq 1) 'fake-config-only'
 for($i=0;$i -lt $oauthKeys.Count;$i++){Assert-Child ([Environment]::GetEnvironmentVariable($oauthKeys[$i],'Process') -ceq ('g108-fake-parent-'+$i)) 'parent-restored'}
 $verified=$true
}finally{
 if($null -ne $process){try{if(-not $process.HasExited){$process.Kill();Assert-Child ($process.WaitForExit(2000)) 'owned-child-stop'}}finally{$process.Dispose()}}
 foreach($key in $oauthKeys){Remove-Item -LiteralPath ('Env:'+$key) -ErrorAction SilentlyContinue}
 foreach($key in $otherKeys){if($presence[$key]){[Environment]::SetEnvironmentVariable($key,$original[$key],'Process')}else{Remove-Item -LiteralPath ('Env:'+$key) -ErrorAction SilentlyContinue}}
 if($installed){foreach($name in @('Test-Path','Get-Content','Import-PowerShellDataFile','Join-Path','Write-Audit')){Remove-Item -LiteralPath ('Function:'+$name) -ErrorAction SilentlyContinue}}
 if($created){
  Assert-Child (([IO.File]::GetAttributes($fixture) -band [IO.FileAttributes]::ReparsePoint) -eq 0) 'owned-directory-not-reparse'
  foreach($file in $ownedFiles){if([IO.File]::Exists($file)){Remove-Item -LiteralPath $file -Force}}
  Remove-Item -LiteralPath $fixture
 }
 $cleanup=-not [IO.Directory]::Exists($fixture)
 Assert-Child $cleanup 'fixture-cleanup'
}
foreach($key in $oauthKeys){Assert-Child (-not (Microsoft.PowerShell.Management\Test-Path -LiteralPath ('Env:'+$key))) 'oauth-env-cleanup'}
foreach($key in $otherKeys){Assert-Child ([Environment]::GetEnvironmentVariable($key,'Process') -ceq $original[$key]) 'other-env-cleanup'}
Assert-Child ($verified -and $cleanup) 'verified-and-clean'
Write-Output ("DASHBOARD_OAUTH_CHILD=PASS engine=$($PSVersionTable.PSVersion.Major) real_start_process=YES child_pid=$childPid checked_keys=6 accepted_blob=64c1e643f41317d0f62158f88697c35298234179 parent_restore=PASS fixture_cleanup=PASS network=NO dashboard=NO real_secret_reads=NO")
