[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('backup','verify-backup','rollback','status')][string]$Action,
  # No default on purpose: the operator names the root. Tests pass a fixture root; this script is never aimed at production by a test.
  [Parameter(Mandatory=$true)][string]$ProductionRoot,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$')][string]$Receipt,
  [string]$TaskName='GhostIslandRO-CanonicalMap'
)
# G8L-211 I-41 PR A install support (design 8.1): IN-0 backup of the eight V2 files (E9: restart-group.ps1 and char-lifecycle.lib.ps1 are V3-only after the change, so they roll back with the launcher), RB-1..RB-4 whole-set rollback to V2.
# It copies only those eight files inside <root>\ops\ro-stack and the backup folder. It never starts or stops a map, never touches
# policy, registration, audit, marker or any guard lock (RB-6), and never retries.
$ErrorActionPreference='Stop'
$FileNames=@('map-launcher.ps1','restart-map.ps1','restart-map.lib.ps1','ro-stack.ps1','demo-watchdog.ps1','map-console.lib.ps1','restart-group.ps1','char-lifecycle.lib.ps1')
$opsDir=Join-Path $ProductionRoot 'ops\ro-stack'
$runtime=Join-Path $ProductionRoot '.local\ro-stack'
$rollbackRoot=Join-Path $runtime 'rollback'
function Get-Sha([string]$Path){return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash}
function Get-LauncherContract([string]$Path){
  if(-not [IO.File]::Exists($Path)){return 'ABSENT'}
  $m=@([regex]::Matches([IO.File]::ReadAllText($Path),'(?m)^# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_(V[0-9]+)\r?$'))
  if($m.Count -ne 1){return 'UNKNOWN'}
  return $m[0].Groups[1].Value
}
function Resolve-BackupDir{
  if(-not $Receipt){throw 'INSTALL_RECEIPT_REQUIRED'}
  return Join-Path $rollbackRoot ('pr-a-'+$Receipt)
}
function Read-Manifest([string]$Dir){
  $p=Join-Path $Dir 'rollback-manifest.json'
  if(-not [IO.File]::Exists($p)){throw 'ROLLBACK_MANIFEST_MISSING'}
  $m=[IO.File]::ReadAllText($p)|ConvertFrom-Json
  if($m.schema -cne 'pr-a-rollback-v1' -or @($m.files).Count -ne $FileNames.Count){throw 'ROLLBACK_MANIFEST_INVALID'}
  foreach($n in $FileNames){if(@($m.files|Where-Object {$_.name -ceq $n}).Count -ne 1){throw ('ROLLBACK_MANIFEST_INVALID:'+$n)}}
  return $m
}
function Test-BackupFiles([string]$Dir,$Manifest){
  foreach($f in @($Manifest.files)){
    $p=Join-Path $Dir $f.name
    if(-not [IO.File]::Exists($p) -or (Get-Sha $p) -cne $f.sha256){throw ('ROLLBACK_BACKUP_MISMATCH:'+$f.name)}
  }
}
switch($Action){
  'backup' {
    # IN-0: all eight present, copied, re-hashed; the folder is new (a receipt is used once) and appears only when complete.
    $dir=Resolve-BackupDir
    if([IO.Directory]::Exists($dir)){throw 'BACKUP_EXISTS'}
    foreach($n in $FileNames){if(-not [IO.File]::Exists((Join-Path $opsDir $n))){throw ('BACKUP_SOURCE_MISSING:'+$n)}}
    $tmp=$dir+'.'+[guid]::NewGuid().ToString('N')+'.building'
    try{
      [IO.Directory]::CreateDirectory($tmp)|Out-Null
      $rows=@()
      foreach($n in $FileNames){
        $src=Join-Path $opsDir $n;$dst=Join-Path $tmp $n
        [IO.File]::Copy($src,$dst,$false)
        $h=Get-Sha $src
        if((Get-Sha $dst) -cne $h){throw ('BACKUP_COPY_MISMATCH:'+$n)}
        $rows+=[pscustomobject]@{name=$n;sha256=$h;bytes=([IO.FileInfo]$src).Length}
      }
      $manifest=[ordered]@{schema='pr-a-rollback-v1';receipt=$Receipt;created_utc=[DateTimeOffset]::UtcNow.ToString('o');root=$ProductionRoot;launcher_contract=(Get-LauncherContract (Join-Path $opsDir 'map-launcher.ps1'));files=$rows}
      [IO.File]::WriteAllText((Join-Path $tmp 'rollback-manifest.json'),($manifest|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
      [IO.Directory]::Move($tmp,$dir)
    }finally{if([IO.Directory]::Exists($tmp)){[IO.Directory]::Delete($tmp,$true)}}
    Write-Output ('BACKUP_OK n='+$FileNames.Count+' path='+$dir)
  }
  'verify-backup' {
    $dir=Resolve-BackupDir;$m=Read-Manifest $dir;Test-BackupFiles $dir $m
    Write-Output ('BACKUP_VERIFY_OK n='+$FileNames.Count)
  }
  'rollback' {
    $dir=Resolve-BackupDir
    # RB-1: nothing is running or holding the lifecycle lock. A held lock is never deleted or worked around.
    $task=Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    if([string]$task.State -cne 'Ready'){throw ('ROLLBACK_TASK_NOT_READY:'+$task.State)}
    $lockPath=Join-Path $runtime 'lifecycle.lock'
    if([IO.File]::Exists($lockPath)){
      $probe=$null
      try{$probe=[IO.File]::Open($lockPath,[IO.FileMode]::Open,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
      catch{throw 'ROLLBACK_LIFECYCLE_HELD'}
      finally{if($probe){$probe.Dispose()}}
    }
    # RB-2: the backup must still be exactly what IN-0 recorded. Nothing else is accepted in its place.
    $m=Read-Manifest $dir;Test-BackupFiles $dir $m
    # Only a V2 set can be rolled back to: a backup taken after V3 went in would just re-install V3.
    if([string]$m.launcher_contract -cne 'V2'){throw 'ROLLBACK_BACKUP_NOT_V2'}
    # RB-3: all eight back together, each swapped in atomically and re-hashed.
    foreach($f in @($m.files)){
      $target=Join-Path $opsDir $f.name;$stage=$target+'.'+[guid]::NewGuid().ToString('N')+'.rollback.pending'
      try{
        [IO.File]::Copy((Join-Path $dir $f.name),$stage,$false)
        if((Get-Sha $stage) -cne $f.sha256){throw ('ROLLBACK_STAGE_MISMATCH:'+$f.name)}
        if([IO.File]::Exists($target)){[IO.File]::Replace($stage,$target,[NullString]::Value)}else{[IO.File]::Move($stage,$target)}
      }finally{if([IO.File]::Exists($stage)){[IO.File]::Delete($stage)}}
    }
    foreach($f in @($m.files)){if((Get-Sha (Join-Path $opsDir $f.name)) -cne $f.sha256){throw ('ROLLBACK_VERIFY_FAILED:'+$f.name)}}
    Write-Output ('ROLLBACK_FILES_OK n='+$FileNames.Count)
    # RB-4: the launcher is V2 again (exactly one contract line).
    $contract=Get-LauncherContract (Join-Path $opsDir 'map-launcher.ps1')
    if($contract -cne 'V2'){throw ('ROLLBACK_LAUNCHER_CONTRACT:'+$contract)}
    Write-Output 'LAUNCHER_CONTRACT=V2'
    $receiptOut=[ordered]@{backup_path=$dir;files=@($m.files);launcher_contract=$contract;utc=[DateTimeOffset]::UtcNow.ToString('o')}
    [IO.File]::WriteAllText((Join-Path $dir ('rollback-done-'+[guid]::NewGuid().ToString('N')+'.json')),($receiptOut|ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
  }
  'status' {
    $rows=@();foreach($n in $FileNames){$p=Join-Path $opsDir $n;$rows+=[pscustomobject]@{name=$n;present=[IO.File]::Exists($p);sha256=$(if([IO.File]::Exists($p)){Get-Sha $p}else{$null})}}
    [pscustomobject]@{launcher_contract=(Get-LauncherContract (Join-Path $opsDir 'map-launcher.ps1'));files=$rows}|ConvertTo-Json -Depth 4
  }
}
