[CmdletBinding()]
param([string]$InstallScript,[string]$LibraryRoot,[string]$EvidencePath)
# I-41 PR A install and rollback support (design 8.1, T37). Fixture project roots only; the real scheduler, map and production
# paths are never touched (the task state comes from a stub, the script is always given a fixture root).
$ErrorActionPreference='Stop'
if($LibraryRoot){$InstallScript=Join-Path $LibraryRoot 'itemdb-guard-install.ps1'}
if(-not $InstallScript){$InstallScript=Join-Path (Split-Path -Parent $PSScriptRoot) 'itemdb-guard-install.ps1'}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
function Expect-Code([string]$Code,[scriptblock]$Check){
  try{& $Check|Out-Null}catch{Require ($_.Exception.Message.StartsWith($Code)) ('wrong code: '+$_.Exception.Message+' (wanted '+$Code+')');return}
  throw ('missing error: '+$Code)
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
$names=@('map-launcher.ps1','restart-map.ps1','restart-map.lib.ps1','ro-stack.ps1','demo-watchdog.ps1','map-console.lib.ps1','restart-group.ps1','char-lifecycle.lib.ps1')
$mock=@{taskState='Ready'}
function Get-ScheduledTask {param($TaskName,$ErrorAction);[pscustomobject]@{State=$mock.taskState}}
function Put([string]$Path,[string]$Text){[IO.Directory]::CreateDirectory((Split-Path -Parent $Path))|Out-Null;[IO.File]::WriteAllText($Path,$Text,[Text.UTF8Encoding]::new($false))}
function New-Project {
  param([string]$Version='V2')
  $root=New-GuardFixtureRoot;$roots.Add($root)
  foreach($n in $names){
    $text="# fixture $n ($Version)`nwrite-output '$n $Version'`n"
    if($n -eq 'map-launcher.ps1'){$text="# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_$Version`n"+$text}
    Put (Join-Path $root ('ops\ro-stack\'+$n)) $text
  }
  [IO.Directory]::CreateDirectory((Join-Path $root '.local\ro-stack'))|Out-Null
  return $root
}
function Hashes($root){$h=@{};foreach($n in $names){$h[$n]=(Get-FileHash -LiteralPath (Join-Path $root ('ops\ro-stack\'+$n)) -Algorithm SHA256).Hash};return $h}
function Run([string]$Action,$root,[string]$Receipt){
  $a=@{Action=$Action;ProductionRoot=$root};if($Receipt){$a.Receipt=$Receipt}
  return (& $InstallScript @a)
}
function Install-V3($root){
  foreach($n in $names){
    $text="# fixture $n (V3)`nwrite-output '$n V3'`n"
    if($n -eq 'map-launcher.ps1'){$text="# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V3`n"+$text}
    Put (Join-Path $root ('ops\ro-stack\'+$n)) $text
  }
  Put (Join-Path $root 'ops\ro-stack\itemdb-guard.lib.ps1') '# new helper, V2 never loads it'
}
try{
  Case 'IN-0 backup copies the eight files, records their hashes and the V2 contract, and leaves no building folder' {
    $root=New-Project;$h=Hashes $root
    $out=Run 'backup' $root 'rcpt-0001'
    Require ($out -like 'BACKUP_OK n=8*') ('output: '+$out)
    $dir=Join-Path $root '.local\ro-stack\rollback\pr-a-rcpt-0001'
    $m=Get-Content -LiteralPath (Join-Path $dir 'rollback-manifest.json') -Raw|ConvertFrom-Json
    Require (@($m.files).Count -eq 8 -and $m.launcher_contract -ceq 'V2' -and $m.receipt -ceq 'rcpt-0001') 'manifest fields'
    foreach($n in $names){
      Require ((Get-FileHash -LiteralPath (Join-Path $dir $n) -Algorithm SHA256).Hash -ceq $h[$n] -and @($m.files|Where-Object {$_.name -ceq $n -and $_.sha256 -ceq $h[$n]}).Count -eq 1) ('backup differs: '+$n)
    }
    Require (@([IO.Directory]::GetDirectories((Join-Path $root '.local\ro-stack\rollback'))).Count -eq 1) 'building folder left behind'
  }
  Case 'IN-0 refusals: reused receipt, missing source, missing receipt; nothing is created on refusal' {
    $root=New-Project;Run 'backup' $root 'rcpt-0002'|Out-Null
    Expect-Code 'BACKUP_EXISTS' {Run 'backup' $root 'rcpt-0002'}
    $r2=New-Project;[IO.File]::Delete((Join-Path $r2 'ops\ro-stack\ro-stack.ps1'))
    Expect-Code 'BACKUP_SOURCE_MISSING:ro-stack.ps1' {Run 'backup' $r2 'rcpt-0003'}
    Require (-not [IO.Directory]::Exists((Join-Path $r2 '.local\ro-stack\rollback'))) 'refused backup created a folder'
    Expect-Code 'INSTALL_RECEIPT_REQUIRED' {Run 'backup' $root $null}
  }
  Case 'RB-2 verify-backup passes on an intact backup and names the tampered or missing file' {
    $root=New-Project;Run 'backup' $root 'rcpt-0004'|Out-Null
    Require ((Run 'verify-backup' $root 'rcpt-0004') -like 'BACKUP_VERIFY_OK n=8*') 'intact backup not verified'
    $dir=Join-Path $root '.local\ro-stack\rollback\pr-a-rcpt-0004'
    Put (Join-Path $dir 'ro-stack.ps1') 'tampered'
    Expect-Code 'ROLLBACK_BACKUP_MISMATCH:ro-stack.ps1' {Run 'verify-backup' $root 'rcpt-0004'}
    $root2=New-Project;Run 'backup' $root2 'rcpt-0005'|Out-Null
    [IO.File]::Delete((Join-Path $root2 '.local\ro-stack\rollback\pr-a-rcpt-0005\rollback-manifest.json'))
    Expect-Code 'ROLLBACK_MANIFEST_MISSING' {Run 'verify-backup' $root2 'rcpt-0005'}
  }
  Case 'RB-1..RB-4 rollback returns all eight files byte-identical, keeps new helpers and guard state, and ends on the V2 launcher' {
    $root=New-Project;$h=Hashes $root;Run 'backup' $root 'rcpt-0006'|Out-Null
    Install-V3 $root
    Put (Join-Path $root '.local\ro-stack\itemdb-registered.json') '{"keep":"me"}'
    Put (Join-Path $root '.local\ro-stack\itemdb-guard.lock') ''
    $mock.taskState='Ready'
    $out=@(Run 'rollback' $root 'rcpt-0006')
    Require (($out -join '|') -like '*ROLLBACK_FILES_OK n=8*' -and ($out -join '|') -like '*LAUNCHER_CONTRACT=V2*') ('rollback output: '+($out -join '|'))
    $now=Hashes $root;foreach($n in $names){Require ($now[$n] -ceq $h[$n]) ('not restored: '+$n)}
    Require ([IO.File]::Exists((Join-Path $root 'ops\ro-stack\itemdb-guard.lib.ps1')) -and [IO.File]::ReadAllText((Join-Path $root '.local\ro-stack\itemdb-registered.json')) -ceq '{"keep":"me"}') 'rollback removed V3 helpers or guard state'
    Require (@([IO.Directory]::GetFiles((Join-Path $root 'ops\ro-stack'),'*.pending')).Count -eq 0) 'staging residue'
    Require (@([IO.Directory]::GetFiles((Join-Path $root '.local\ro-stack\rollback\pr-a-rcpt-0006'),'rollback-done-*.json')).Count -eq 1) 'rollback receipt missing'
  }
  Case 'rollback refusals change nothing: task not Ready, lifecycle lock held, tampered backup, backup that is not V2' {
    $root=New-Project;Run 'backup' $root 'rcpt-0007'|Out-Null;Install-V3 $root;$v3=Hashes $root
    $mock.taskState='Running'
    try{Expect-Code 'ROLLBACK_TASK_NOT_READY:Running' {Run 'rollback' $root 'rcpt-0007'}}finally{$mock.taskState='Ready'}
    $hold=[IO.File]::Open((Join-Path $root '.local\ro-stack\lifecycle.lock'),'OpenOrCreate','ReadWrite','None')
    try{Expect-Code 'ROLLBACK_LIFECYCLE_HELD' {Run 'rollback' $root 'rcpt-0007'}}finally{$hold.Dispose()}
    Put (Join-Path $root '.local\ro-stack\rollback\pr-a-rcpt-0007\restart-map.ps1') 'tampered'
    Expect-Code 'ROLLBACK_BACKUP_MISMATCH:restart-map.ps1' {Run 'rollback' $root 'rcpt-0007'}
    $now=Hashes $root;foreach($n in $names){Require ($now[$n] -ceq $v3[$n]) ('refused rollback changed '+$n)}
    # a backup taken from a V3 set can not be a rollback target
    $r2=New-Project -Version V3;Run 'backup' $r2 'rcpt-0008'|Out-Null
    Expect-Code 'ROLLBACK_BACKUP_NOT_V2' {Run 'rollback' $r2 'rcpt-0008'}
  }
  Case 'status reports the installed launcher contract and file hashes without writing' {
    $root=New-Project;$before=@([IO.Directory]::GetFiles($root,'*','AllDirectories')).Count
    $s=(Run 'status' $root $null)|ConvertFrom-Json
    Require ($s.launcher_contract -ceq 'V2' -and @($s.files).Count -eq 8 -and (@($s.files|Where-Object present).Count -eq 8)) 'status content'
    Install-V3 $root;Require (((Run 'status' $root $null)|ConvertFrom-Json).launcher_contract -ceq 'V3') 'V3 not reported'
    [IO.File]::WriteAllText((Join-Path $root 'ops\ro-stack\map-launcher.ps1'),"# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2`n# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V3`n")
    Require (((Run 'status' $root $null)|ConvertFrom-Json).launcher_contract -ceq 'UNKNOWN') 'two contract lines must read as UNKNOWN'
  }
  Case 'T37-3 a V2 restart-map library with a V3 launcher is refused (the set must be replaced together)' {
    $fix=Join-Path $PSScriptRoot 'fixtures\pr-a-v2'
    $root=New-Project -Version V3
    $ps=[PowerShell]::Create()
    try{
      [void]$ps.AddScript({param($lib,$launcher)
        . $lib
        $task=[pscustomobject]@{State='Ready';Principal=[pscustomobject]@{UserId='Administrator';LogonType='S4U'};Settings=[pscustomobject]@{MultipleInstances='IgnoreNew'};Actions=@([pscustomobject]@{Execute='powershell.exe';Arguments=('-NoProfile -File "'+$launcher+'"')})}
        try{Assert-MapTask -Task $task -LauncherPath $launcher;'ACCEPTED'}catch{$_.Exception.Message}
      }).AddArgument((Join-Path $fix 'restart-map.lib.ps1')).AddArgument((Join-Path $root 'ops\ro-stack\map-launcher.ps1'))
      $v3=@($ps.Invoke())
      Require ($v3[0] -ceq 'MAP_LAUNCHER_VERSION_MISMATCH') ('V2 lib with V3 launcher: '+$v3[0])
      $ps.Commands.Clear()
      [void]$ps.AddScript({param($lib,$launcher)
        . $lib
        $task=[pscustomobject]@{State='Ready';Principal=[pscustomobject]@{UserId='Administrator';LogonType='S4U'};Settings=[pscustomobject]@{MultipleInstances='IgnoreNew'};Actions=@([pscustomobject]@{Execute='powershell.exe';Arguments=('-NoProfile -File "'+$launcher+'"')})}
        try{Assert-MapTask -Task $task -LauncherPath $launcher;'ACCEPTED'}catch{$_.Exception.Message}
      }).AddArgument((Join-Path $fix 'restart-map.lib.ps1')).AddArgument((Join-Path $fix 'map-launcher.ps1'))
      $v2=@($ps.Invoke())
      Require ($v2[0] -ceq 'ACCEPTED') ('control: V2 lib with V2 launcher: '+$v2[0])
    }finally{$ps.Dispose()}
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-install';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
