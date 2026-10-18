# G8L-211 I-41 harness for the real ro-stack.ps1 (design 6.1: T16 4, T17c, T18, T23, T27, T29 setup rows, T36 3).
# Importing performs no IO. Everything runs in a fixture project under <repo>\.local\ (never a production path):
#   * ops\ro-stack\ro-stack.ps1 is a COPY of the script under test with one line added before the action switch that
#     dot-sources itemdb-ro-stack-hook.ps1 (processes, services, ports, git, MSBuild, MariaDB client and host facts are recorders);
#   * the script runs as a real hidden powershell.exe -File child, so exit codes, $PID, lock files and output are real.
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')

function Get-RoStackSourceDir {return (Split-Path -Parent $PSScriptRoot)}

function Get-RoStackLibNames {
  return @('itemdb-guard.lib.ps1','itemdb-guard-state.lib.ps1','itemdb-guard-launch.lib.ps1','itemdb-guard-ledger.lib.ps1','itemdb-guard-ticket.lib.ps1',
    'itemdb-guard-register.lib.ps1','slot-identity.lib.ps1','rathena-conf.lib.ps1','io-failure.lib.ps1','graceful-console-signal.ps1')
}

function Get-RoStackIsolatedPsd1 {
  return @{MariaDbService="'test_ro_mariadb'";MariaDbPort='3308';MainDatabase="'test_main'";LogDatabase="'test_log'";DatabaseUser="'test_user'";LoginPort='49161';CharacterPort='49162';MapPort='49163'}
}

function Set-RoStackPsd1Values {
  param([string]$Text,[hashtable]$Values)
  foreach($k in $Values.Keys){
    $re=[regex]::new('(?m)^(\s*)'+[regex]::Escape($k)+' = .*$')
    if(-not $re.IsMatch($Text)){throw ('psd1 key not found: '+$k)}
    $Text=$re.Replace($Text,{param($m)$m.Groups[1].Value+$k+' = '+$Values[$k]},1)
  }
  return $Text
}

function Add-RoStackHookLine {
  # The single difference between the script under test and the fixture copy.
  param([string]$Text)
  $needle="`nswitch (`$Action) {"
  $i=$Text.LastIndexOf($needle)
  if($i -lt 0){throw 'HARNESS_SWITCH_NOT_FOUND'}
  return $Text.Substring(0,$i+1)+'if ($env:RO_TEST_HOOK) { . $env:RO_TEST_HOOK }'+"`n"+$Text.Substring($i+1)
}

function Write-RoStackFixtureFile {
  param([string]$Path,[string]$Text)
  [IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null
  [IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))
}

function New-RoStackFixture {
  param([string]$StackScript,[ValidateSet('Iso','NonIso')][string]$Place='Iso',[hashtable]$Psd1=(Get-RoStackIsolatedPsd1),[hashtable]$Scenario=@{},
    [switch]$Protected,[int]$NativeMode=0,[switch]$SetupAssets,[switch]$NoRathena)
  $src=Get-RoStackSourceDir
  if(-not $StackScript){$StackScript=Join-Path $src 'ro-stack.ps1'}
  if($Place -eq 'Iso'){$root=New-GuardFixtureRoot}
  else{
    $root=Join-Path (Get-GuardFixtureRepo) ('.local\itemdb-ro-stack-nonisolated\'+[guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($root)|Out-Null
  }
  $ops=Join-Path $root 'ops\ro-stack';$runtime=Join-Path $root '.local\ro-stack';$rathena=Join-Path $runtime 'rathena';$hookDir=Join-Path $root 'hook'
  [IO.Directory]::CreateDirectory($ops)|Out-Null;[IO.Directory]::CreateDirectory((Join-Path $runtime 'logs'))|Out-Null;[IO.Directory]::CreateDirectory($hookDir)|Out-Null
  $script=Join-Path $ops 'ro-stack.ps1'
  Write-RoStackFixtureFile $script (Add-RoStackHookLine ([IO.File]::ReadAllText($StackScript)))
  foreach($n in (Get-RoStackLibNames)){Copy-Item -LiteralPath (Join-Path $src $n) -Destination (Join-Path $ops $n)}
  Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'itemdb-ro-stack-hook.ps1') -Destination (Join-Path $hookDir 'hook.ps1')
  $guardStub=@'
param([string]$Slot,[string]$Action)
Add-Content -LiteralPath '@HOOK@\events.jsonl' -Value ('{"kind":"runtime_guard","ps_pid":' + $PID + ',"action":"' + $Action + '"}')
exit 0
'@
  Write-RoStackFixtureFile (Join-Path $ops 'runtime-guard.ps1') ($guardStub.Replace('@HOOK@',$hookDir))
  $psd1Text=Set-RoStackPsd1Values ([IO.File]::ReadAllText((Join-Path $src 'stack.config.psd1'))) $Psd1
  Write-RoStackFixtureFile (Join-Path $ops 'stack.config.psd1') $psd1Text
  Copy-Item -LiteralPath (Join-Path $src 'templates') -Destination (Join-Path $ops 'templates') -Recurse
  if($SetupAssets){foreach($d in @('patches','sql')){Copy-Item -LiteralPath (Join-Path $src $d) -Destination (Join-Path $ops $d) -Recurse}}
  $fx=[pscustomobject]@{Root=$root;Ops=$ops;Runtime=$runtime;Rathena=$rathena;HookDir=$hookDir;Script=$script;Place=$Place;StatePath=(Join-Path $runtime 'state.json');
    ResultPath=(Join-Path $runtime 'ro-stack-result.json');LockPath=(Join-Path $runtime 'lifecycle.lock');Logs=(Join-Path $runtime 'logs');MapExe=(Join-Path $rathena 'map-server.exe');Policy=$null}
  $base=@{service_name='test_ro_mariadb';map_mode='good';native_mode_required=$NativeMode;rathena_commit=('e985006171d2eb320ee512a653f4c83aea3d81b6')
    host_facts=@{root=$false;rathena_root=$false;task=$false;marker_state='ABSENT'}}
  foreach($k in $Scenario.Keys){$base[$k]=$Scenario[$k]}
  Set-RoStackScenario $fx $base -Replace
  if(-not $NoRathena){
    Write-GuardFixtureRathena $rathena -NativeMode $NativeMode
    foreach($n in @('login-server.exe','char-server.exe')){[IO.File]::WriteAllText((Join-Path $rathena $n),'fixture, not executable')}
    Write-RoStackIsolatedConf $fx $Psd1
    if($Protected){
      $fx.Policy=Get-GuardFixturePolicy -NativeMode $NativeMode
      Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') $fx.Policy
    }
  }
  return $fx
}

function Write-RoStackIsolatedConf {
  # Expand the real templates with the fixture's isolated values: the same text setup would write, so identity sees real shapes.
  param($Fx,[hashtable]$Psd1)
  $v=@{}
  foreach($k in $Psd1.Keys){$v[$k]=([string]$Psd1[$k]).Trim("'")}
  $expand={
    param([string]$Name)
    $c=[IO.File]::ReadAllText((Join-Path $Fx.Ops "templates\$Name"))
    $c=$c.Replace('{{DB_PORT}}',$v.MariaDbPort).Replace('{{LOGIN_PORT}}',$v.LoginPort).Replace('{{CHARACTER_PORT}}',$v.CharacterPort).Replace('{{MAP_PORT}}',$v.MapPort)
    $c=$c.Replace('{{DB_USER}}',$v.DatabaseUser).Replace('{{MAIN_DATABASE}}',$v.MainDatabase).Replace('{{LOG_DATABASE}}',$v.LogDatabase)
    return $c.Replace('{{DB_PASSWORD}}','fixture').Replace('{{INTER_USER}}','fixture').Replace('{{INTER_PASSWORD}}','fixture')
  }
  Write-RoStackFixtureFile (Join-Path $Fx.Rathena 'conf\inter_athena.conf') ((& $expand 'inter_conf.txt')+"use_sql_db: no`n")
  Write-RoStackFixtureFile (Join-Path $Fx.Rathena 'conf\map_athena.conf') ((& $expand 'map_conf.txt')+"console_silent: 0`n")
  Write-RoStackFixtureFile (Join-Path $Fx.Rathena 'conf\char_athena.conf') (& $expand 'char_conf.txt')
  Write-RoStackFixtureFile (Join-Path $Fx.Rathena 'conf\login_athena.conf') (& $expand 'login_conf.txt')
}

function Set-RoStackScenario {
  param($Fx,[hashtable]$Values,[switch]$Replace)
  $path=Join-Path $Fx.HookDir 'scenario.json'
  $cur=@{}
  if(-not $Replace -and [IO.File]::Exists($path)){
    $o=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($path))
    foreach($p in $o.PSObject.Properties){$cur[$p.Name]=$p.Value}
  }
  foreach($k in $Values.Keys){$cur[$k]=$Values[$k]}
  [IO.File]::WriteAllText($path,(ConvertTo-Json -InputObject $cur -Depth 8),[Text.UTF8Encoding]::new($false))
}

function Remove-RoStackFixture {
  param($Fx)
  if(-not $Fx){return}
  if($Fx.Place -eq 'Iso'){Remove-GuardFixtureRoot $Fx.Root;return}
  $full=[IO.Path]::GetFullPath($Fx.Root).TrimEnd('\')
  $base=[IO.Path]::GetFullPath((Join-Path (Get-GuardFixtureRepo) '.local\itemdb-ro-stack-nonisolated')).TrimEnd('\')+'\'
  if($full.StartsWith($base,[StringComparison]::OrdinalIgnoreCase) -and ($full.Substring($base.Length) -match '^[0-9a-f]{32}$') -and [IO.Directory]::Exists($full)){
    foreach($item in @(Get-ChildItem -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue)){try{$item.Attributes=[IO.FileAttributes]::Normal}catch{}}
    [IO.Directory]::Delete($full,$true)
  }
}

function Invoke-RoStack {
  # Runs the fixture's ro-stack.ps1 as a real hidden child; returns exit code and captured output. Bounded: killed after TimeoutSeconds.
  param($Fx,[string[]]$Arguments,[int]$TimeoutSeconds=120,[hashtable]$Env=@{},[switch]$NoHook)
  $psi=[Diagnostics.ProcessStartInfo]::new('powershell.exe')
  $psi.UseShellExecute=$false;$psi.CreateNoWindow=$true;$psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
  $quoted=($Arguments|ForEach-Object {if($_ -match '\s'){'"'+$_+'"'}else{$_}}) -join ' '
  $psi.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$Fx.Script+'" '+$quoted
  $psi.EnvironmentVariables.Remove('RO_DB_ROOT_PASSWORD')
  $psi.EnvironmentVariables['RO_TEST_HOOK_DIR']=$Fx.HookDir
  if($NoHook){$psi.EnvironmentVariables.Remove('RO_TEST_HOOK')}else{$psi.EnvironmentVariables['RO_TEST_HOOK']=(Join-Path $Fx.HookDir 'hook.ps1')}
  foreach($k in $Env.Keys){$psi.EnvironmentVariables[$k]=[string]$Env[$k]}
  $w=[Diagnostics.Stopwatch]::StartNew()
  $p=[Diagnostics.Process]::Start($psi)
  $so=$p.StandardOutput.ReadToEndAsync();$se=$p.StandardError.ReadToEndAsync()
  $timedOut=$false
  if(-not $p.WaitForExit($TimeoutSeconds*1000)){$timedOut=$true;try{$p.Kill()}catch{}; $p.WaitForExit(5000)|Out-Null}
  $so.Wait(5000)|Out-Null;$se.Wait(5000)|Out-Null
  return [pscustomobject]@{exit=$p.ExitCode;out=[string]$so.Result;err=[string]$se.Result;ms=$w.ElapsedMilliseconds;timed_out=$timedOut}
}

function Get-RoStackEvents {
  param($Fx,[string]$Kind)
  $path=Join-Path $Fx.HookDir 'events.jsonl'
  if(-not [IO.File]::Exists($path)){return @()}
  $all=@([IO.File]::ReadAllLines($path)|Where-Object {$_.Trim()}|ForEach-Object {ConvertFrom-Json -InputObject $_})
  if($Kind){return @($all|Where-Object {$_.kind -ceq $Kind})}
  return $all
}

function Clear-RoStackEvents {param($Fx);$p=Join-Path $Fx.HookDir 'events.jsonl';if([IO.File]::Exists($p)){[IO.File]::Delete($p)}}

function Get-RoStackProcs {
  param($Fx)
  $p=Join-Path $Fx.HookDir 'procs.jsonl'
  if(-not [IO.File]::Exists($p)){return @()}
  $out=@();foreach($line in [IO.File]::ReadAllLines($p)){if($line.Trim()){$out+=ConvertFrom-Json -InputObject $line}}
  return $out
}

function Get-RoStackTree {
  # relative path -> sha256 for every file under the fixture except the hook directory (events, fake processes).
  param($Fx)
  $tree=@{}
  $base=$Fx.Root.TrimEnd('\')+'\'
  foreach($f in (Get-ChildItem -LiteralPath $Fx.Root -Recurse -File -Force)){
    $rel=$f.FullName.Substring($base.Length)
    if($rel.StartsWith('hook\',[StringComparison]::OrdinalIgnoreCase)){continue}
    $tree[$rel]=(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash
  }
  return $tree
}

function Compare-RoStackTree {
  param($Before,$After)
  $diff=@()
  foreach($k in $Before.Keys){if(-not $After.ContainsKey($k)){$diff+=('removed:'+$k)}elseif($After[$k] -cne $Before[$k]){$diff+=('changed:'+$k)}}
  foreach($k in $After.Keys){if(-not $Before.ContainsKey($k)){$diff+=('added:'+$k)}}
  return $diff
}

function Get-RoStackStateFileNames {
  # Guard state files in the runtime directory (design 2.4), including itemdb-guard.lock and tickets.
  param($Fx)
  return @(Get-ChildItem -LiteralPath $Fx.Runtime -Force|Where-Object {$_.Name -match '^(itemdb-|map-launch-ticket)'}|ForEach-Object Name)
}

function Read-RoStackJson {param([string]$Path);if(-not [IO.File]::Exists($Path)){return $null};return ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($Path))}
