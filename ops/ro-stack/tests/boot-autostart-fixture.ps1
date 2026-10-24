param([string]$Case='order',[string]$Mutation)
$ErrorActionPreference='Stop'
$opsRoot=Split-Path -Parent $PSScriptRoot
. (Join-Path $opsRoot 'restart-map.lib.ps1')
. (Join-Path $opsRoot 'boot-autostart.lib.ps1')
# Mutation definitions are evaluated in memory; no product file is rewritten.
if($Mutation -and $Mutation -notlike 'entry-*'){
  $changes=@{
    'order'=@('Invoke-BootAutostartFlow',"@('Database','Login','Group','Dashboard')","@('Database','Group','Login','Dashboard')")
    'hold'=@('Invoke-BootAutostartFlow','if(& $Ops.Hold)','if($false)')
    'failure'=@('Invoke-BootAutostartFlow',"    throw`n","    return`n")
    'audit'=@('Invoke-BootAutostartFlow',"& `$Ops.Audit `$step 'PASS'","& `$Ops.Audit `$step 'BEGIN'")
    'database'=@('Wait-BootDatabase','  Wait-MapCondition','  return; Wait-MapCondition')
    'db-hold'=@('Assert-BootNotHeld','if(Test-Path -LiteralPath $HoldFile)','if($false)')
    'child-exit'=@('Invoke-BootChild','if($p.ExitCode -ne 0)','if($false)')
    'child-timeout'=@('Invoke-BootChild',"throw ('BOOT_CHILD_TIMEOUT:left_running_pid='+`$p.Id)",'$p.WaitForExit(10000)|Out-Null;return')
  }
  $change=$changes[$Mutation];if(-not $change){throw 'UNKNOWN_MUTATION'}
  $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $opsRoot 'boot-autostart.lib.ps1'),[ref]$null,[ref]$null)
  $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $change[0]},$true)
  $text=$fn.Extent.Text.Replace("`r`n","`n")
  if(-not $text.Contains($change[1])){throw 'MUTATION_TARGET_MISSING'}
  . ([scriptblock]::Create($text.Replace($change[1],$change[2])))
}
function Require([bool]$Ok,[string]$Message){if(-not $Ok){throw $Message}}
function Expect([string]$Message,[scriptblock]$Run){
  try{& $Run}catch{if($_.Exception.Message.StartsWith($Message)){return};throw}
  throw "MISSING_ERROR:$Message"
}
$events=[Collections.Generic.List[string]]::new()
$audit=[Collections.Generic.List[string]]::new()
$tempRoot=if($env:BOOT_AUTOSTART_TEST_ROOT){$env:BOOT_AUTOSTART_TEST_ROOT}else{[IO.Path]::GetTempPath()}
$root=Join-Path $tempRoot ('boot-fixture-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($root)|Out-Null
try{
  $ops=@{
    Hold={ $Case -eq 'hold' -or ($Case -eq 'hold-after-login' -and $events.Contains('login')) }
    Database={ $events.Add('db');if($Case -eq 'fail-database'){throw 'STEP_FAILED'} }
    Login={ $events.Add('login');if($Case -eq 'fail-login'){throw 'STEP_FAILED'} }
    Group={ $events.Add('group');if($Case -eq 'fail-group'){throw 'STEP_FAILED'} }
    Dashboard={ $events.Add('dashboard');if($Case -eq 'fail-dashboard'){throw 'STEP_FAILED'} }
    Audit={param($step,$result) $audit.Add("${step}:${result}");if($Case -eq 'audit-failure' -and $step -eq 'login' -and $result -eq 'BEGIN'){throw 'AUDIT_UNAVAILABLE'} }
  }
  switch -Wildcard ($Case){
    'parse' {
      foreach($name in @('boot-autostart.ps1','boot-autostart.lib.ps1','login-life.ps1','install-boot-autostart.ps1','remove-boot-autostart.ps1')){
        $errors=$null
        [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $opsRoot $name),[ref]$null,[ref]$errors)
        Require (-not $errors) ($name+':'+($errors -join ';'))
      }
    }
    'order' {
      Invoke-BootAutostartFlow -Ops $ops
      Require (($events -join ',') -eq 'db,login,group,dashboard') ('ORDER:'+($events -join ','))
      Require (($audit -join ',') -eq 'boot:BEGIN,database:BEGIN,database:PASS,login:BEGIN,login:PASS,group:BEGIN,group:PASS,dashboard:BEGIN,dashboard:PASS,boot:PASS') ('AUDIT:'+($audit -join ','))
    }
    'fail-*' {
      Expect 'STEP_FAILED' {Invoke-BootAutostartFlow -Ops $ops}
      $expected=@{'fail-database'='db';'fail-login'='db,login';'fail-group'='db,login,group';'fail-dashboard'='db,login,group,dashboard'}
      Require (($events -join ',') -eq $expected[$Case]) 'CONTINUED_AFTER_FAILURE'
      Require ($audit.Contains(($Case.Substring(5)+':FAIL')) -and $audit[$audit.Count-1] -eq 'boot:FAIL') 'FAILURE_NOT_AUDITED'
    }
    'hold*' {
      Expect 'BOOT_HOLD' {Invoke-BootAutostartFlow -Ops $ops}
      $expected=if($Case -eq 'hold'){''}else{'db,login'}
      Require (($events -join ',') -eq $expected) 'STARTED_DURING_HOLD'
      Require ($audit[$audit.Count-1] -eq 'boot:FAIL') 'HOLD_NOT_AUDITED'
    }
    'audit-failure' {
      Expect 'AUDIT_UNAVAILABLE' {Invoke-BootAutostartFlow -Ops $ops}
      Require (($events -join ',') -eq 'db') 'STARTED_WITHOUT_AUDIT'
    }
    'db-*' {
      $hold=Join-Path $root 'hold'
      function Get-MapTcpConnection { @() }
      if($Case -eq 'db-hold'){[IO.File]::WriteAllText($hold,'maintenance')}
      $errorCode=if($Case -eq 'db-hold'){'BOOT_HOLD'}else{'BOOT_DB_TIMEOUT'}
      Expect $errorCode {Wait-BootDatabase -Port 3307 -HoldFile $hold -TimeoutMilliseconds 1}
    }
    'child-*' {
      $child=Join-Path $root 'child.ps1'
      if($Case -eq 'child-failure'){
        [IO.File]::WriteAllText($child,'exit 7')
        Expect 'BOOT_CHILD_FAILED:7' {Invoke-BootChild -Script $child -Arguments @() -LogPrefix (Join-Path $root 'child') -TimeoutMilliseconds 5000}
      }elseif($Case -eq 'child-missing'){
        Expect 'BOOT_CHILD_FAILED:1' {Invoke-BootChild -Script $child -LogPrefix (Join-Path $root 'child') -TimeoutMilliseconds 5000}
      }else{
        # No sleep: a deterministic event wait; timeout must not kill this helper.
        [IO.File]::WriteAllText($child,'$e=[Threading.ManualResetEvent]::new($false);[void]$e.WaitOne(2000);exit 0')
        try{Invoke-BootChild -Script $child -Arguments @() -LogPrefix (Join-Path $root 'child') -TimeoutMilliseconds 1;throw 'MISSING_TIMEOUT'}catch{
          Require ($_.Exception.Message -match '^BOOT_CHILD_TIMEOUT:left_running_pid=(\d+)$') $_.Exception.Message
          $p=Get-Process -Id ([int]$Matches[1]) -ErrorAction Stop
          Require ($p.WaitForExit(10000)) 'FIXTURE_HELPER_NOT_EXITED'
          $p.Dispose()
        }
      }
    }
    'entry*' {
      $fakeOps=Join-Path $root 'ops\ro-stack'
      [IO.Directory]::CreateDirectory($fakeOps)|Out-Null
      $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$listener.Start()
      try{
        [IO.File]::WriteAllText((Join-Path $fakeOps 'stack.config.psd1'),('@{MariaDbPort='+$listener.LocalEndpoint.Port+'}'))
        $calls=Join-Path $root 'calls'
        $env:BOOT_FIXTURE_CALLS=$calls
        $env:BOOT_FIXTURE_CASE=$Case
        [IO.File]::WriteAllText((Join-Path $fakeOps 'login-life.ps1'),@'
param($Action,$ProductionRoot,$OutFile)
if($Action -ne 'start' -or -not (Test-Path -LiteralPath $ProductionRoot) -or -not $OutFile){exit 9}
Add-Content -LiteralPath $env:BOOT_FIXTURE_CALLS -Value 'login'
if($env:BOOT_FIXTURE_CASE -eq 'entry-login-fail'){exit 7}
exit 0
'@)
        [IO.File]::WriteAllText((Join-Path $fakeOps 'restart-group.ps1'),@'
param($Action,$ProductionRoot,$RunId,$RunRoot,$MapTaskName,[switch]$Foreground)
if($Action -ne 'resume' -or -not $Foreground -or $MapTaskName -ne 'FixtureMap' -or -not $RunId -or -not (Test-Path -LiteralPath $RunRoot)){exit 9}
Add-Content -LiteralPath $env:BOOT_FIXTURE_CALLS -Value 'group'
if($env:BOOT_FIXTURE_CASE -eq 'entry-group-fail'){exit 7}
exit 0
'@)
        [IO.File]::WriteAllText((Join-Path $fakeOps 'dashboard-service.ps1'),@'
param($Action)
if($Action -ne 'health'){exit 9}
Add-Content -LiteralPath $env:BOOT_FIXTURE_CALLS -Value 'health'
if($env:BOOT_FIXTURE_CASE -eq 'entry-health-fail'){exit 7}
exit 0
'@)
        function Get-ScheduledTask {param($TaskName) if($TaskName -ne 'FixtureDashboard'){throw 'WRONG_TASK'};[pscustomobject]@{State='Ready'}}
        function Get-ScheduledTaskInfo {param($TaskName)
          $ran=Test-Path -LiteralPath (Join-Path $root 'task-started')
          [pscustomobject]@{LastRunTime=([datetime]'2020-01-01').AddSeconds([int]$ran);LastTaskResult=$(if($Case -eq 'entry-dashboard-fail' -and $ran){7}else{0})}
        }
        function Start-ScheduledTask {param($TaskName)
          if($TaskName -ne 'FixtureDashboard'){throw 'WRONG_TASK'}
          Add-Content -LiteralPath $calls -Value 'dashboard'
          [IO.File]::WriteAllText((Join-Path $root 'task-started'),'1')
        }
        function Register-ScheduledTask {throw 'UNEXPECTED_TASK_MUTATION'}
        $hold=Join-Path $root 'hold'
        if($Case -eq 'entry-hold'){[IO.File]::WriteAllText($hold,'maintenance')}
        if($Case -eq 'entry-audit-fail'){
          # Directory in place of audit file: boot must not perform even the login step.
          [IO.Directory]::CreateDirectory((Join-Path $root '.local\ro-stack\logs\boot-autostart\lifecycle-audit.jsonl'))|Out-Null
        }
        $global:LASTEXITCODE=0
        try{& (Join-Path $opsRoot 'boot-autostart.ps1') -ProductionRoot $root -HoldFile $hold -MapTaskName FixtureMap -DashboardTaskName FixtureDashboard -DatabaseTimeoutSeconds 2 -StepTimeoutSeconds 5}catch{if($Case -ne 'entry-audit-fail'){throw}}
        $expected=@{'entry'='login,group,dashboard,health';'entry-login-fail'='login';'entry-group-fail'='login,group';'entry-dashboard-fail'='login,group,dashboard';'entry-health-fail'='login,group,dashboard,health';'entry-hold'='';'entry-audit-fail'=''}
        $actual=if(Test-Path -LiteralPath $calls){(@(Get-Content -LiteralPath $calls) -join ',')}else{''}
        Require ($actual -eq $expected[$Case]) ('ENTRY_CALLS:'+ $actual)
        if($Case -ne 'entry-audit-fail'){
          $rows=@(Get-Content -LiteralPath (Join-Path $root '.local\ro-stack\logs\boot-autostart\lifecycle-audit.jsonl')|ForEach-Object{$_|ConvertFrom-Json})
          Require ($rows[-1].result -eq $(if($Case -eq 'entry'){'PASS'}else{'FAIL'})) 'ENTRY_AUDIT'
          Require (($Case -eq 'entry' -and $LASTEXITCODE -eq 0) -or ($Case -ne 'entry' -and $LASTEXITCODE -ne 0)) 'ENTRY_EXIT_CODE'
        }
      }finally{$listener.Stop();Remove-Item Env:BOOT_FIXTURE_CALLS,Env:BOOT_FIXTURE_CASE}
    }
    'login-ready' {
      # Extract and invoke the real public gate, with only OS/log boundaries replaced.
      $ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $opsRoot 'login-life.ps1'),[ref]$null,[ref]$null)
      $definition=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-LoginReady'},$true)
      . ([scriptblock]::Create($definition.Extent.Text))
      $exe='C:\fixture\login-server.exe';$port=6901
      function Get-CimInstance { [pscustomobject]@{ProcessId=123;ExecutablePath=$exe;CreationDate=([datetime]'2020-01-01')} }
      function Get-MapTcpConnection { [pscustomobject]@{OwningProcess=$script:listenerOwner} }
      function Read-MapSharedLog { $script:loginText }
      $script:listenerOwner=123;$script:loginText='The login-server is ready'
      Require (Test-LoginReady 123 ([datetime]'2020-01-01').ToUniversalTime().Ticks 'fixture') 'LOGIN_READY_REJECTED'
      $script:listenerOwner=456
      Require (-not (Test-LoginReady 123 ([datetime]'2020-01-01').ToUniversalTime().Ticks 'fixture')) 'LOGIN_WRONG_OWNER_ACCEPTED'
      $script:listenerOwner=123;$script:loginText='starting'
      Require (-not (Test-LoginReady 123 ([datetime]'2020-01-01').ToUniversalTime().Ticks 'fixture')) 'LOGIN_WITHOUT_LOG_ACCEPTED'
      Expect 'LOGIN_EXITED' {Test-LoginReady 123 ([datetime]'2021-01-01').ToUniversalTime().Ticks 'fixture'}
    }
    'task-plan' {
      function Register-ScheduledTask {throw 'UNEXPECTED_REGISTER'}
      function Unregister-ScheduledTask {throw 'UNEXPECTED_UNREGISTER'}
      function Get-ScheduledTask {throw 'UNEXPECTED_TASK_QUERY'}
      function Start-Service {throw 'UNEXPECTED_SERVICE_START'}
      function Set-Service {throw 'UNEXPECTED_SERVICE_CHANGE'}
      $xml=Join-Path $root 'task.xml'
      & (Join-Path $opsRoot 'install-boot-autostart.ps1') -ProductionRoot 'C:\fixture & path' -UserId 'Fixture\User' -XmlPath $xml
      [xml]$doc=[IO.File]::ReadAllText($xml)
      $ns=[Xml.XmlNamespaceManager]::new($doc.NameTable);$ns.AddNamespace('t','http://schemas.microsoft.com/windows/2004/02/mit/task')
      Require ($doc.SelectNodes('//t:BootTrigger',$ns).Count -eq 1) 'NOT_ONE_BOOT_TRIGGER'
      Require ($doc.SelectSingleNode('//t:BootTrigger/t:Delay',$ns).InnerText -eq 'PT30S') 'BOOT_DELAY'
      Require ($doc.SelectSingleNode('//t:MultipleInstancesPolicy',$ns).InnerText -eq 'IgnoreNew') 'OVERLAP_POLICY'
      Require ($doc.SelectNodes('//t:RestartOnFailure|//t:Repetition',$ns).Count -eq 0) 'RETRY_PRESENT'
      Require ($doc.SelectSingleNode('//t:ExecutionTimeLimit',$ns).InnerText -eq 'PT0S') 'TASK_MUST_NOT_KILL_HELPER'
      Require ($doc.SelectSingleNode('//t:WorkingDirectory',$ns).InnerText -eq 'C:\fixture & path\ops\ro-stack') 'WORKING_DIRECTORY'
      & (Join-Path $opsRoot 'remove-boot-autostart.ps1')
      # Any accidental task/service mutation during the default plan is a failure.
    }
    default {throw "UNKNOWN_CASE:$Case"}
  }
  'BOOT_CASE_PASS'
}finally{Remove-Item -LiteralPath $root -Recurse -Force}
