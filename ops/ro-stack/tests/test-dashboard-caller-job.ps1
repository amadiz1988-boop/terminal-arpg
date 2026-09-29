param([Parameter(Mandatory=$true)][string]$EvidenceRoot,[Parameter(Mandatory=$true)][string]$ToolingRoot,[ValidateSet('ordinary','recovery')][string]$WebPath='ordinary')
$ErrorActionPreference='Stop'
$ops=Join-Path ([IO.Path]::GetFullPath($ToolingRoot)) 'ops/ro-stack'
. (Join-Path $ops 'dashboard-caller-job.ps1')
if(Test-Path -LiteralPath $EvidenceRoot){throw 'EVIDENCE_ALREADY_EXISTS'}
$root=[IO.Path]::GetFullPath($EvidenceRoot)
if($root -match 'ghost-island-production'){throw 'ISOLATED_ROOT_REQUIRED'}
$fixture=Join-Path $root 'fixture'
$serviceDir=Join-Path $fixture 'ops/ro-stack'
New-Item -ItemType Directory -Path $serviceDir -Force|Out-Null
foreach($name in @('dashboard-service.ps1','job-breakaway-launch.ps1')){
  [IO.File]::WriteAllBytes((Join-Path $serviceDir $name),[IO.File]::ReadAllBytes((Join-Path $ops $name)))
}
$listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start();$port=$listener.LocalEndpoint.Port;$listener.Stop()
$env:CI824_NODE_PROOF_PORT=[string]$port
$env:CI824_NODE_PROOF_ROOT=$root
$env:CI824_NODE_PROOF_MARKER=[guid]::NewGuid().ToString()
[IO.File]::WriteAllText((Join-Path $serviceDir 'stack.config.psd1'),"@{ WebNativeSupplyPolicyEnabled=`$true; WebM1AcceptanceFixtureEnabled=`$false }")
@'
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {execFile} from 'node:child_process';
const root=process.env.CI824_NODE_PROOF_ROOT;
fs.writeFileSync(path.join(root,`node-${process.pid}.json`),JSON.stringify({pid:process.pid,ppid:process.ppid,cwd:process.cwd(),argv:process.argv,execPath:process.execPath,environment:{host:process.env.RO_DASHBOARD_HOST,supply:process.env.PA_NATIVE_SUPPLY_POLICY_ENABLED,fixture:process.env.RO_M1_ACCEPTANCE_FIXTURE_ENABLED,marker:process.env.CI824_NODE_PROOF_MARKER}}));
console.log('NODE_STDOUT_IDENTITY '+process.pid);console.error('NODE_STDERR_IDENTITY '+process.pid);
http.createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,services:{database:true,login:true,character:true,map:true}}));}).listen(Number(process.env.CI824_NODE_PROOF_PORT),'127.0.0.1');
const timer=setInterval(()=>{if(fs.existsSync(path.join(root,'spawn-child.go'))){clearInterval(timer);execFile(process.execPath,['-e','process.exit(0)'],{windowsHide:true},error=>{fs.writeFileSync(path.join(root,'spawn-child.done.json'),JSON.stringify({error:error?.message??null}));});}},25);
'@ | Set-Content -LiteralPath (Join-Path $serviceDir 'dashboard.mjs') -Encoding utf8
# Only the health/listener transport is redirected to an isolated port.
# The complete dashboard-service.ps1 bytes and its actual Node spawn execute.
$wrapper=Join-Path $root 'invoke-service.ps1'
@'
param([string]$Service,[string]$Action)
$ErrorActionPreference='Stop'
function Invoke-RestMethod {
  param([string]$Uri,[int]$TimeoutSec)
  if($Uri -notmatch '^http://127\.0\.0\.1:8788/api/(health|internal/health|internal/probe)$'){throw 'UNEXPECTED_HEALTH_URI'}
  Microsoft.PowerShell.Utility\Invoke-RestMethod -Uri ($Uri.Replace(':8788/',(':'+$env:CI824_NODE_PROOF_PORT+'/'))) -TimeoutSec $TimeoutSec
}
function Get-NetTCPConnection {
  [CmdletBinding()]param([string]$State,[int]$LocalPort)
  if($LocalPort -ne 8788){throw 'UNEXPECTED_LISTENER_PORT'}
  NetTCPIP\Get-NetTCPConnection -State $State -LocalPort ([int]$env:CI824_NODE_PROOF_PORT)
}
. (Join-Path (Split-Path $Service) 'job-breakaway-launch.ps1')
Write-LaunchEvidence (Join-Path $env:CI824_NODE_PROOF_ROOT ('service-'+$Action+'-'+$PID+'.json')) (Get-LaunchProcessIdentity $PID)
& $Service -Action $Action
if($Action -eq 'start' -and (Test-Path -LiteralPath (Join-Path $env:CI824_NODE_PROOF_ROOT 'inject-service-failure'))){exit 23}
exit $LASTEXITCODE
'@ | Set-Content -LiteralPath $wrapper -Encoding utf8
$shell=(Get-Command pwsh -ErrorAction Stop).Source
$known=@();$checks=@();$launches=@();$nodeEvidence=@();$ok=$false
function Assert([bool]$Value,[string]$Name){$script:checks+=@{name=$Name;pass=$Value};if(-not $Value){throw $Name}}
function Invoke-Service([string]$Action){
  $id=[guid]::NewGuid().ToString('N')
  $p=Start-CimDetachedLauncher -FilePath $shell -ArgumentList @('-NoProfile','-File',$wrapper,'-Service',(Join-Path $serviceDir 'dashboard-service.ps1'),'-Action',$Action) -WorkingDirectory $fixture -StandardOutput (Join-Path $root ($id+'.out.log')) -StandardError (Join-Path $root ($id+'.err.log'))
  try {Assert ($p.WaitForExit(30000)) 'service_completed';$exit=$p.ExitCode;$script:launches+=,$p.Evidence;return $exit} finally {$p.Close()}
}
function Capture-Node {
  $state=Get-Content -LiteralPath (Join-Path $fixture '.local/ro-stack/dashboard/state.json') -Raw|ConvertFrom-Json
  $identity=Get-LaunchProcessIdentity ([int]$state.pid)
  $script:known+=,$identity
  $observed=Get-Content -LiteralPath (Join-Path $root ('node-'+$state.pid+'.json')) -Raw|ConvertFrom-Json
  $script:nodeEvidence+=,@{identity=$identity;observed=$observed;state=$state}
  Assert ($observed.cwd -ieq $fixture) 'node_cwd_exact'
  Assert ($observed.argv.Count -eq 2 -and $observed.argv[1] -ieq (Join-Path $serviceDir 'dashboard.mjs')) 'node_args_exact'
  Assert ($observed.environment.host -ceq '127.0.0.1' -and $observed.environment.supply -ceq '1' -and $observed.environment.fixture -ceq '0' -and $observed.environment.marker -ceq $env:CI824_NODE_PROOF_MARKER) 'node_environment_exact'
  Assert ((Get-Content $state.stdout -Raw) -match ('NODE_STDOUT_IDENTITY '+$state.pid)) 'stdout_identity'
  Assert ((Get-Content $state.stderr -Raw) -match ('NODE_STDERR_IDENTITY '+$state.pid)) 'stderr_identity'
  Assert (@(NetTCPIP\Get-NetTCPConnection -State Listen -LocalPort $port).Count -eq 1) 'single_isolated_listener'
  return $identity
}
function Start-ProvenDashboard {
  $argsForService=@('-NoProfile','-File',$wrapper,'-Service',(Join-Path $serviceDir 'dashboard-service.ps1'),'-Action','start')
  $activity={
    param($node)
    $script:known+=,$node
    [IO.File]::WriteAllText((Join-Path $root 'spawn-child.go'),'go')
    $deadline=[DateTime]::UtcNow.AddSeconds(10)
    while(-not (Test-Path -LiteralPath (Join-Path $root 'spawn-child.done.json'))){
      if([DateTime]::UtcNow -ge $deadline){throw 'NODE_CHILD_SPAWN_TIMEOUT'}
      Start-Sleep -Milliseconds 25
    }
    Assert ($null -eq (Read-LaunchEvidence (Join-Path $root 'spawn-child.done.json')).error) 'node_child_spawn_completed'
  }
  # Execute the exact shipping ordinary/recovery dispatcher. Only the isolated
  # listener transport and child-activity stimulus are bound by the harness.
  $tokens=$null;$errors=$null
  $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $ops 'deploy-dashboard-manifest.ps1'),[ref]$tokens,[ref]$errors)
  if($errors.Count){throw 'DEPLOY_SOURCE_PARSE_FAILED'}
  $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Invoke-DashboardService'},$true)
  # Extracted functions have no file-backed PSScriptRoot; bind only that path.
  Invoke-Expression ($fn.Extent.Text.Replace('$PSScriptRoot',("'"+$ops.Replace("'","''")+"'")))
  $plan=@{Production=$fixture};$runRoot=$root;$KrmPhase='web';$KrmWebRecovery=$WebPath -ceq 'recovery'
  $PSDefaultParameterValues=@{
    'Start-DashboardWithCallerJob:ServiceArguments'=$argsForService
    'Start-DashboardWithCallerJob:HealthUri'=('http://127.0.0.1:'+$port+'/api/health')
    # PowerShell evaluates scriptblock defaults. Return the callback itself.
    'Start-DashboardWithCallerJob:AfterStart'={ $activity }.GetNewClosure()
  }
  Invoke-DashboardService 'start'
  $proof=$script:krmCallerJobProof
  Assert ($null -ne $proof -and $proof.node.pid -gt 0) ($WebPath+'_shipping_web_dispatcher')
  Assert ($proof.caller_job.known_member -eq $true) 'known_caller_child_membership_detected'
  Assert ((Get-DashboardJobClass $true $true) -ceq 'CALLER_JOB_MEMBER') 'known_caller_child_rejected'
  Assert ((Get-DashboardJobClass $null $true) -ceq 'UNKNOWN') 'unknown_membership_rejected'
  $unknownRejected=$false
  try{[GhostIsland.CallerJob]::Member([IntPtr]::Zero,[int]$proof.node.pid)}catch{$unknownRejected=$true}
  Assert $unknownRejected 'unknown_exact_job_query_fails_closed'
  Assert ($proof.caller_job_member_before -eq $false) 'initial_exact_caller_job_exclusion'
  Assert ($proof.caller_job_member_after -eq $false) 'after_child_exact_caller_job_exclusion'
  Assert ($proof.before.in_any_job -eq $false) 'initial_any_job_observed_false'
  Assert ($proof.after_activity.in_any_job -eq $true) 'node_libuv_self_job_observed_true'
  Assert ($proof.ownership_state -ceq 'SELF_OWNED_JOB') 'self_owned_job_accepted'
  Assert ($proof.caller_job.closed -eq $true -and $proof.caller_job.owner_terminated -eq $true) 'caller_job_closed_and_owner_terminated'
  Assert ($proof.caller_end_survival -ceq 'PASS' -and $proof.node.pid -eq $proof.before.pid -and $proof.node.started_at -ceq $proof.before.started_at) 'same_node_survives_caller_termination'
  Assert ($proof.launcher.worker.in_any_job -eq $false -and $proof.launcher.child.in_any_job -eq $false) 'detached_launcher_job_independent'
  $script:launches+=,$proof
  return $proof
}
function Stop-ProvenDashboard($identity){
  $p=Assert-DashboardProcessIdentity $identity (Join-Path $serviceDir 'dashboard.mjs')
  try{Assert ((Invoke-Service 'stop') -eq 0) 'canonical_stop_pass';Assert ($p.WaitForExit(10000)) 'exact_node_stopped'}finally{$p.Dispose()}
}
try {
  Assert ((Get-FileHash (Join-Path $ops 'dashboard-service.ps1')).Hash -ceq (Get-FileHash (Join-Path $serviceDir 'dashboard-service.ps1')).Hash) 'service_exact_source_bytes'
  $proof=Start-ProvenDashboard
  $first=Capture-Node
  Assert ((Invoke-Service 'start') -eq 0) 'duplicate_start_pass'
  $same=Capture-Node
  Assert ($same.pid -eq $first.pid -and $same.started_at -ceq $first.started_at) 'duplicate_start_single_instance'
  Stop-ProvenDashboard $first
  Remove-Item -LiteralPath (Join-Path $root 'spawn-child.go'),(Join-Path $root 'spawn-child.done.json')
  $proof2=Start-ProvenDashboard
  $second=Capture-Node
  Assert ($second.started_at -cne $first.started_at) 'restart_new_process_identity'
  Stop-ProvenDashboard $second
  # Inject a post-start verification failure. The real service start has completed;
  # cleanup may target only the captured exact PID/start/executable identity.
  $failureNode=$null;$failed=$false
  try {
    $null=Start-DashboardWithCallerJob -ProductionRoot $fixture -OutputRoot $root -ServiceArguments @('-NoProfile','-File',$wrapper,'-Service',(Join-Path $serviceDir 'dashboard-service.ps1'),'-Action','start') -HealthUri ('http://127.0.0.1:'+$port+'/api/health') -AfterStart {
      param($node)
      $script:failureNode=$node;$script:known+=,$node
      throw 'ISOLATED_INJECTED_VERIFICATION_FAILURE'
    }
  } catch {Assert ($_.Exception.Message -match 'ISOLATED_INJECTED_VERIFICATION_FAILURE') 'failure_injection_exact';$failed=$true}
  Assert ($failed -and $null -ne $failureNode -and -not(Get-Process -Id $failureNode.pid -ErrorAction SilentlyContinue)) 'failure_cleanup_exact_identity'
  [IO.File]::WriteAllText((Join-Path $root 'inject-service-failure'),'true')
  $failed=$false
  try {
    $null=Start-DashboardWithCallerJob -ProductionRoot $fixture -OutputRoot $root -ServiceArguments @('-NoProfile','-File',$wrapper,'-Service',(Join-Path $serviceDir 'dashboard-service.ps1'),'-Action','start') -HealthUri ('http://127.0.0.1:'+$port+'/api/health')
  } catch {Assert ($_.Exception.Message -match 'DASHBOARD_SERVICE_START_FAILED') 'real_service_failure_detected';$failed=$true}
  $failedPid=[int](Read-LaunchEvidence (Join-Path $fixture '.local/ro-stack/dashboard/state.json')).pid
  Assert ($failed -and -not(Get-Process -Id $failedPid -ErrorAction SilentlyContinue)) 'real_service_failure_cleanup'
  $ok=$true
} finally {
  $cleanup=@()
  foreach($row in $known){
    if(Get-Process -Id ([int]$row.pid) -ErrorAction SilentlyContinue){
      Stop-IdentityBoundDashboard $row (Join-Path $serviceDir 'dashboard.mjs')
      $cleanup+=@{pid=$row.pid;started_at=$row.started_at;result='EXACT_IDENTITY_STOPPED'}
    }
  }
  Write-LaunchEvidence (Join-Path $root 'result.json') @{pass=$ok;web_path=$WebPath;checks=$checks;launches=$launches;nodes=$nodeEvidence;cleanup=$cleanup;service_sha256=(Get-FileHash (Join-Path $serviceDir 'dashboard-service.ps1')).Hash;helper_sha256=(Get-FileHash (Join-Path $ops 'dashboard-caller-job.ps1')).Hash;production_touched=$false}
}
Write-Output ('DASHBOARD_CALLER_JOB_PROOF_PASS checks='+$checks.Count)
