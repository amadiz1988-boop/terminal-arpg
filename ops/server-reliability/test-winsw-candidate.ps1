param([switch]$Execute)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$sandbox = Join-Path $root '.local/observability/winsw-nuget-20261001'
if (!$Execute) {
    @{result='BLOCKED'; firstBrokenLayer='ADMISSION'; mode='DRY_RUN'; required='-Execute for verified candidate component tests only'; scm='NOT_AUTHORIZED'} | ConvertTo-Json
    exit 0
}
# This pin is a byte identity AFTER official NuGet verification, never a vendor trust root.
$package = Join-Path $sandbox 'winsw.2.11.0.nupkg'
$exe = Join-Path $sandbox 'package/lib/net461-full/WinSW.NET461.exe'
$verified = Get-Content -LiteralPath (Join-Path $sandbox 'verification-result.json') -Raw | ConvertFrom-Json
if ($verified.exitCode -ne 0 -or (Get-FileHash -LiteralPath $package).Hash -ne 'B73C6C10EE634A782CB74024A4D802A6214647E44C432A2CC34B360C64F84766' -or
    (Get-FileHash -LiteralPath $exe).Hash -ne '31DCA0D9BD3C5AB7E119172BDB927B90C9DA935D0F4963335EAF60E7D8F7AABF' -or
    (Get-FileHash -LiteralPath (Join-Path $sandbox 'nuget-verify.log')).Hash -ne $verified.logSHA256) { throw 'VERIFIED_INPUT_MISMATCH' }
$run = Join-Path $sandbox ('component-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
$logs = Join-Path $run 'logs'
New-Item -ItemType Directory -Path $logs | Out-Null
$rows = [Collections.Generic.List[object]]::new()
function Check($name, [bool]$pass, $detail) {
    $rows.Add(@{name=$name;result=$(if($pass){'PASS'}else{'FAIL'});detail=$detail})
    if (!$pass) { throw "CHECK_FAILED: $name" }
}
$proc = $null
try {
    Add-Type -AssemblyName System.ServiceProcess
    [Reflection.Assembly]::LoadFrom($exe) | Out-Null
    $dummy = Join-Path $run 'dummy.exe'
    Add-Type -OutputAssembly $dummy -OutputType ConsoleApplication -TypeDefinition @'
using System; using System.IO; using System.Threading;
public class CandidateDummy {
  public static int Main(string[] args) {
    File.WriteAllLines("observed.txt", new[]{Environment.CurrentDirectory, string.Join("|",args), Environment.GetEnvironmentVariable("GI_WRAPPER_TEST")});
    Console.WriteLine("GI_STDOUT"); Console.Error.WriteLine("GI_STDERR");
    if(args.Length>0 && args[0]=="fail") return 23;
    Thread.Sleep(30000); return 0;
  }
}
'@
    $xml = @"
<service><id>G8L31CandidateDummy</id><name>G8L31CandidateDummy</name><description>Isolated component test, never installed</description>
<executable>$dummy</executable><arguments>hello &quot;two words&quot;</arguments><workingdirectory>$run</workingdirectory>
<env name="GI_WRAPPER_TEST" value="isolated-only"/><logpath>$logs</logpath><log mode="roll-by-size"><sizeThreshold>1024</sizeThreshold><keepFiles>3</keepFiles></log>
<serviceaccount><domain>NT SERVICE</domain><user>G8L31CandidateDummy</user><allowservicelogon>false</allowservicelogon></serviceaccount>
<startmode>Manual</startmode><stoptimeout>2 sec</stoptimeout><onfailure action="restart" delay="10 sec"/><onfailure action="none"/><resetfailure>1 hour</resetfailure></service>
"@
    $xml | Set-Content -LiteralPath (Join-Path $run 'fixture.xml') -Encoding utf8
    $config = [WinSW.XmlServiceConfig]::FromXML($xml)
    $config.BaseName = 'candidate'; $config.BasePath = Join-Path $run 'candidate'
    Check 'config_parse' ($config.Name -eq 'G8L31CandidateDummy') 'Actual verified assembly XmlServiceConfig'
    $bad = $false; try { [WinSW.XmlServiceConfig]::FromXML('<service>') | Out-Null } catch { $bad=$true }
    Check 'wrong_config_rejected' $bad 'Malformed XML rejected by actual parser'
    Check 'restart_policy_parse' ($config.FailureActions.Count -eq 2 -and [int]$config.FailureActions[0].Delay -eq 10000) 'Actual parser; SCM restart NOT_RUN'
    Check 'identity_config' ($config.ServiceAccount.FullUser -eq 'NT SERVICE\G8L31CandidateDummy' -and !$config.ServiceAccount.AllowServiceLogonRight -and $null -eq $config.ServiceAccount.Password) 'Configuration only; virtual account token NOT_RUN'
    Check 'stop_timeout_parse' ($config.StopTimeout.TotalSeconds -eq 2) 'SCM stop NOT_RUN'
    Check 'log_rotation_parse' ($config.Log.KeepFiles -eq 3 -and $config.Log.SizeThreshold -eq 1024) 'Rotation threshold parse only; rollover NOT_RUN'
    $proc = [Diagnostics.Process]::new()
    $handler = $config.Log.CreateLogHandler()
    [WinSW.Util.ProcessHelper]::StartProcessAndCallbackForExit($proc,$config.Executable,$config.Arguments,$config.EnvironmentVariables,$config.WorkingDirectory,$null,$null,$handler,$true)
    $clock = [Diagnostics.Stopwatch]::StartNew()
    while (!(Test-Path -LiteralPath (Join-Path $run 'observed.txt')) -and $clock.Elapsed.TotalSeconds -lt 5) { Start-Sleep -Milliseconds 50 }
    $observed = Get-Content -LiteralPath (Join-Path $run 'observed.txt')
    Check 'working_directory' ($observed[0] -eq $run) 'Real dummy launched by WinSW ProcessHelper'
    Check 'arguments' ($observed[1] -eq 'hello|two words') 'Real dummy readback'
    Check 'environment' ($observed[2] -eq 'isolated-only') 'Real dummy readback'
    # Private leaf stop avoids system-wide child enumeration and touches this owned Process only.
    $stop = [WinSW.Util.ProcessHelper].GetMethod('StopProcess',[Reflection.BindingFlags]'NonPublic,Static')
    $clock.Restart(); $stop.Invoke($null,@($proc,$config.StopTimeout)) | Out-Null
    Check 'stop_no_console_fallback' ($proc.HasExited -and $clock.Elapsed.TotalSeconds -lt 5) 'Actual WinSW leaf stop; hidden no-console termination only, graceful Ctrl+C/SCM untested'
    $proc.Dispose(); $proc=$null
    Start-Sleep -Milliseconds 200
    $logText = (Get-ChildItem -LiteralPath $logs -File | ForEach-Object {Get-Content -LiteralPath $_.FullName -Raw}) -join "`n"
    Check 'stdout_stderr_log_path' ($logText.Contains('GI_STDOUT') -and $logText.Contains('GI_STDERR')) 'Actual WinSW log handler in isolated directory'
    $bad=$false; $proc=[Diagnostics.Process]::new()
    try { [WinSW.Util.ProcessHelper]::StartProcessAndCallbackForExit($proc,(Join-Path $run 'absent.exe'),'',$null,$run,$null,$null,$null,$true) } catch { $bad=$true }
    Check 'wrong_executable_rejected' $bad 'Actual WinSW start helper rejects nonexistent executable'
    $proc.Dispose(); $proc=[Diagnostics.Process]::new()
    [WinSW.Util.ProcessHelper]::StartProcessAndCallbackForExit($proc,$dummy,'fail',$null,$run,$null,$null,$null,$true)
    Check 'nonzero_child_exit' ($proc.WaitForExit(5000) -and $proc.ExitCode -eq 23) 'Actual child failure code; wrapper exit propagation and SCM recovery NOT_RUN'
    $proc.Dispose(); $proc=$null
} catch {
    $rows.Add(@{name='harness';result='FAIL';detail=$_.Exception.Message})
} finally {
    if ($null -ne $proc) { try { if (!$proc.HasExited) { $proc.Kill(); $proc.WaitForExit(5000) | Out-Null } } catch {} ; $proc.Dispose() }
}
$failed=@($rows | Where-Object result -eq 'FAIL').Count
$result=@{result=$(if($failed){'FAIL'}else{'PASS'});firstBrokenLayer=$(if($failed){'RUNTIME_HEALTH'}else{'NONE'});time=[DateTime]::UtcNow.ToString('o');checks=$rows;run=$run;scm='NOT_AUTHORIZED';testLayer='VERIFIED_BINARY_COMPONENT';testAcceleration='NONE';limitations=@('SCM install/start/stop/uninstall and duplicate rejection NOT_RUN','Service token and ACL NOT_RUN','Graceful stop and SCM restart NOT_RUN')}
$result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $run 'result.json') -Encoding utf8
$result | ConvertTo-Json -Depth 8
if($failed){exit 1}
