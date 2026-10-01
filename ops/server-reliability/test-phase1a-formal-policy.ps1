param([switch]$Execute,[string]$Root)
$ErrorActionPreference='Stop'
if(!$Execute){@{mode='DRY_RUN';formalExecution=$false}|ConvertTo-Json;exit}
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
Import-Module (Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/Modules/CimCmdlets/CimCmdlets.psd1')
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$rootFull=[IO.Path]::GetFullPath($Root)
if((Split-Path $rootFull -Parent) -ne (Join-Path $repo '.local/observability') -or (Split-Path $rootFull -Leaf) -notmatch '^formal-[0-9a-f]{32}$'){throw 'ISOLATED_ROOT_FENCE'}
$fixture=Get-Content -Raw -LiteralPath (Join-Path $rootFull 'receipts/pki-test-result.json')|ConvertFrom-Json
$m=$fixture.manifest;$plan=$fixture.plan;$id=$fixture.testId
$rows=[Collections.Generic.List[object]]::new();$created=[Collections.Generic.List[object]]::new();$failure=$null
function Check($name,[bool]$pass,$detail){$rows.Add(@{name=$name;result=$(if($pass){'PASS'}else{'FAIL'});detail=$detail});if(!$pass){throw "CHECK_FAILED:$name"}}
function Command($file,[string[]]$arguments){
 $info=New-Object Diagnostics.ProcessStartInfo;$info.FileName=$file;$info.Arguments=($arguments -join ' ');$info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
 $p=[Diagnostics.Process]::Start($info);$a=$p.StandardOutput.ReadToEndAsync();$b=$p.StandardError.ReadToEndAsync();if(!$p.WaitForExit(15000)){$p.Kill();throw 'OWNED_COMMAND_TIMEOUT'}
 $result=@{exit=$p.ExitCode;stdout=$a.Result;stderr=$b.Result};$p.Dispose();return $result
}
function Service($s){Get-CimInstance Win32_Service -Filter "Name='$($s.name)'"}
function WaitState($s,$wanted){$watch=[Diagnostics.Stopwatch]::StartNew();do{$v=Service $s;if($v -and $v.State -eq $wanted){return $v};Start-Sleep -Milliseconds 100}while($watch.Elapsed.TotalSeconds -lt 12);throw "STATE_TIMEOUT:$wanted"}
function Observed($s){$watch=[Diagnostics.Stopwatch]::StartNew();do{foreach($file in @(Get-ChildItem -LiteralPath (Join-Path $s.root 'data') -Filter 'observed-*.json')){try{return Get-Content -Raw -LiteralPath $file.FullName|ConvertFrom-Json}catch{}};Start-Sleep -Milliseconds 100}while($watch.Elapsed.TotalSeconds -lt 8);throw 'TOKEN_READBACK_TIMEOUT'}
function AclRow($path,$sid,$rights){@{path=$path;grants=@(@{sid='S-1-5-18';rights='FullControl'},@{sid='S-1-5-32-544';rights='FullControl'})+@(@{sid=$sid;rights=$rights})}}
Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'winsw-scm-readback.cs'))
Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'phase1a-token-probe.cs'))
Add-Type -AssemblyName System.ServiceProcess
$wrapper=Join-Path $repo $m.wrapper.source
if((Get-FileHash -LiteralPath $wrapper).Hash.ToLowerInvariant() -ne $m.wrapper.sha256){throw 'ARTIFACT_DRIFT'}
$private=@('pki/ca-private/server-ca.key','pki/ca-private/prom-client-ca.key','pki/ca-private/operator-ca.key','pki/servers/winexp/server.key','pki/servers/blackbox/server.key','pki/servers/prom/server.key','pki/prom-client/client.key','operator/client.key'|ForEach-Object{Join-Path $rootFull $_})
$preimage=@{root=$rootFull;services=@();groupMutation=$false;formalMutation=$false}
foreach($s in $plan.services){
 if($s.name -ne ('GI_TEST_FORMAL_POLICY_'+$s.role.ToUpperInvariant()+'_'+$id)){throw 'TEST_SERVICE_NAME_FENCE'}
 $event='HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\'+$s.name
 if((Service $s) -or (Test-Path -LiteralPath $event)){throw 'PREEXISTING_SERVICE_HARD_STOP'}
 $preimage.services+=@{name=$s.name;present=$false;eventSourcePresent=$false;xmlSha=(Get-FileHash -LiteralPath (Join-Path $s.app 'wrapper.xml')).Hash}
}
$preimage|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $rootFull 'receipts/policy-preimage.json') -Encoding UTF8
try{
 foreach($s in $plan.services){
  $exe=Join-Path $s.app 'wrapper.exe';$xmlPath=Join-Path $s.app 'wrapper.xml'
  Copy-Item -LiteralPath $wrapper -Destination $exe
  $dummySource=(Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'phase1a-token-probe.cs'))+"`n"+(Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'phase1a-formal-policy-dummy.cs'))
  Add-Type -TypeDefinition $dummySource -ReferencedAssemblies System.Web.Extensions -OutputAssembly (Join-Path $s.app 'dummy.exe') -OutputType ConsoleApplication
  # Substitute only disposable payload/environment; all formal SCM policies remain rendered.
  [xml]$xml=Get-Content -Raw -LiteralPath $xmlPath
  $xml.SelectSingleNode('/service/executable').InnerText=[string](Join-Path $s.app 'dummy.exe');$xml.SelectSingleNode('/service/arguments').InnerText=''
  $envNode=$xml.CreateElement('env');$envNode.SetAttribute('name','GI_TEST_ROOT');$envNode.SetAttribute('value',$s.root);[void]$xml.service.AppendChild($envNode);$xml.Save($xmlPath)
  foreach($folder in @('data','logs')){[IO.File]::WriteAllText((Join-Path $s.root "$folder/write-proof.txt"),'probe')}
  @{reads=$private;writes=@($xmlPath,(Join-Path $s.root 'data/write-proof.txt'),(Join-Path $s.root 'logs/write-proof.txt'))}|ConvertTo-Json -Depth 5|Set-Content -LiteralPath (Join-Path $s.app 'probe.json') -Encoding UTF8
  $request=Join-Path $rootFull ('receipts/acl-'+$s.role+'.json')
  @{root=$rootFull;rows=@((AclRow $s.root $s.sid 'ReadAndExecute'),(AclRow $s.app $s.sid 'ReadAndExecute'),(AclRow (Join-Path $s.root 'data') $s.sid 'Modify'),(AclRow (Join-Path $s.root 'logs') $s.sid 'Modify'))}|ConvertTo-Json -Depth 8|Set-Content -LiteralPath $request -Encoding UTF8
  $acl=& (Join-Path $PSScriptRoot 'phase1a-formal-acl.ps1') -Request $request -Mode Apply -Execute|ConvertFrom-Json
  Check ($s.role+'_acl_contract') (@($acl|Where-Object {!$_.matches}).Count -eq 0) 'Protected exact service SID grants'
  Check ($s.role+'_install') ((Command $exe @('install')).exit -eq 0) 'WinSW install'
  $created.Add($s)
  Check ($s.role+'_sidtype') ((Command "$env:SystemRoot\System32\sc.exe" @('sidtype',$s.name,'unrestricted')).exit -eq 0) $s.sid
  $actualSid=([Security.Principal.NTAccount]::new('NT SERVICE',$s.name)).Translate([Security.Principal.SecurityIdentifier]).Value
  $v=Service $s
  Check ($s.role+'_Automatic_identity') ($v.StartMode -eq 'Auto' -and $v.StartName -ieq ('NT SERVICE\'+$s.name) -and $actualSid -eq $s.sid) ($v|Select-Object Name,StartMode,StartName)
  $actions=[ScmAdmissionReadback]::FailureActions($s.name)
  Check ($s.role+'_failure_none') ($actions.actions.Count -eq 1 -and $actions.actions[0].type -eq 0 -and !$actions.command -and !$actions.reboot) $actions
  $control=New-Object System.ServiceProcess.ServiceController($s.name);try{Check ($s.role+'_no_dependencies') ($control.ServicesDependedOn.Count -eq 0) 'SCM readback'}finally{$control.Dispose()}
  Check ($s.role+'_start') ((Command $exe @('start')).exit -eq 0) 'SCM start';WaitState $s 'Running'|Out-Null
  $observed=Observed $s
  $allowed=@(Join-Path $rootFull ('pki/servers/'+$s.role+'/server.key'));if($s.role -eq 'prom'){$allowed+=Join-Path $rootFull 'pki/prom-client/client.key'}
  $actualReads=@($observed.access.read.PSObject.Properties|Where-Object Value|Select-Object -ExpandProperty Name)
  Check ($s.role+'_real_token_key_roles') ($observed.access.sid -eq $s.sid -and @($actualReads).Count -eq $allowed.Count -and @($actualReads|Where-Object {$_ -notin $allowed}).Count -eq 0) @{sid=$observed.access.sid;readableKeys=$actualReads}
  Check ($s.role+'_config_deny_data_log_allow') (!$observed.access.write.$xmlPath -and $observed.access.write.(Join-Path $s.root 'data/write-proof.txt') -and $observed.access.write.(Join-Path $s.root 'logs/write-proof.txt')) 'Actual service token open-access proof'
  Check ($s.role+'_stop') ((Command $exe @('stopwait')).exit -eq 0) 'SCM stop';WaitState $s 'Stopped'|Out-Null
  Remove-Item -LiteralPath (Join-Path $s.root "data/observed-$($observed.pid).json")
  [IO.File]::WriteAllText((Join-Path $s.root 'data/fail.request'),'exit23')
  Check ($s.role+'_failure_episode_start') ((Command $exe @('start')).exit -eq 0) 'One explicit start'
  WaitState $s 'Stopped'|Out-Null
  Start-Sleep -Seconds 3
  $generations=@(Get-ChildItem -LiteralPath (Join-Path $s.root 'data') -Filter 'observed-*.json')
  Check ($s.role+'_exit23_no_restart') ($generations.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $s.root 'data/fail.observed')) -and (Service $s).State -eq 'Stopped') @{generationCount=$generations.Count;restartCount=$generations.Count-1;observationSeconds=3;exitCode=23}
 }
 $ordinary=[Phase1TokenProbe]::Ordinary([string[]]$private,[string[]]@())
 Check 'ordinary_restricted_private_keys_denied' (@($ordinary.read.Values|Where-Object {$_}).Count -eq 0) 'All eight private keys denied'
}catch{$failure=$_.Exception.Message;$rows.Add(@{name='harness';result='FAIL';detail=$failure})}
finally{
 for($i=$created.Count-1;$i -ge 0;$i--){$s=$created[$i];$exe=Join-Path $s.app 'wrapper.exe';try{
  $v=Service $s
  if($v -and $v.PathName -ne ('"'+$exe+'"')){throw 'OWNED_SERVICE_PATH_DRIFT'}
  if($v -and $v.State -ne 'Stopped'){Command $exe @('stopwait')|Out-Null}
  if($v){Check ($s.role+'_uninstall') ((Command $exe @('uninstall')).exit -eq 0) 'Reverse owned uninstall'}
  if(!(Service $s) -and (Test-Path -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\'+$s.name))){[Diagnostics.EventLog]::DeleteEventSource($s.name)}
 }catch{$failure=$_.Exception.Message;$rows.Add(@{name='cleanup';result='FAIL';detail=$failure})}}
}
$residual=@($plan.services|Where-Object {(Service $_) -or (Test-Path -LiteralPath ('HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\'+$_.name))})
$processResidual=@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -and $_.ExecutablePath.StartsWith($rootFull+'\',[StringComparison]::OrdinalIgnoreCase)})
Check 'SCM_process_event_source_residual_zero' ($residual.Count -eq 0 -and $processResidual.Count -eq 0) @{services=$residual.Count;processes=$processResidual.Count}
$result=@{result=$(if(!$failure){'PASS'}else{'FAIL'});root=$rootFull;checks=$rows;count=$rows.Count;scmResidual=$residual.Count;processResidual=$processResidual.Count;hostRebootBehavior='CONFIG_CONTRACT_ONLY';formalServicesCreated=0;perfmonMutation=$false;productionMutated=$false}
$result|ConvertTo-Json -Depth 12|Set-Content -LiteralPath (Join-Path $rootFull 'receipts/policy-test-result.json') -Encoding UTF8
$result|ConvertTo-Json -Depth 12
if($failure){exit 1}
