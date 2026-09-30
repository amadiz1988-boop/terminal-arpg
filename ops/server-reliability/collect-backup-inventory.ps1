# Read-only, bounded metadata inventory. No backup contents, secrets, restore or scheduler changes.
$ErrorActionPreference = 'Stop'
$at=[DateTimeOffset]::UtcNow.ToString('o')
$base='C:\Users\Administrator\ghost-island-production\ro-stack\.local\ro-stack'
$reliability='C:\ProgramData\GhostIsland\reliability'
function PathFact([string]$Path) {
  try {$item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop; [pscustomobject]@{path=$Path;status='EXISTS';size=$(if(!$item.PSIsContainer){$item.Length}else{$null});modified=$item.LastWriteTimeUtc}}
  catch { [pscustomobject]@{path=$Path;status=$(if($_.CategoryInfo.Category -eq 'ObjectNotFound'){'MISSING'}else{'UNKNOWN'});size=$null;modified=$null} }
}
$checks=@("$reliability\backup\staging","$reliability\textfile\backup.prom","$reliability\bin\restic.exe","C:\Program Files\MariaDB 12.3\bin\mariadb-backup.exe","C:\Program Files\MariaDB 12.3\bin\mariadb-dump.exe") | ForEach-Object {PathFact $_}
$pipelineMissing=@($checks | Select-Object -First 3 | Where-Object {$_.status -ne 'MISSING'}).Count -eq 0
$native=@()
$backupDir="$base\backups"
if(Test-Path -LiteralPath $backupDir) {
  $native=@(Get-ChildItem -LiteralPath $backupDir -File -Filter 'map-server.exe.bak-*' | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 10 | ForEach-Object {
    [pscustomobject]@{path=$_.FullName;size=$_.Length;fileModified=$_.LastWriteTimeUtc;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash;backupCompletedAt=$null;restoreTested='NOT_VERIFIED'}
  })
}
$web=@()
$receipts="$base\dashboard\deploy-receipts"
if(Test-Path -LiteralPath $receipts) {
  $latest=Get-ChildItem -LiteralPath $receipts -Directory -Filter 'manifest-*' | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
  if($latest) {
    $receiptPath=Join-Path $latest.FullName 'deploy-receipt.json'
    $receiptInfo=Get-Item -LiteralPath $receiptPath
    if($receiptInfo.Length -gt 1048576){throw 'RECEIPT_SIZE_LIMIT'}
    $receipt=Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json
    $web=@($receipt.files | Select-Object -First 100 | ForEach-Object {
      $relative=[string]$_.path
      if($relative -notmatch '^[A-Za-z0-9_./-]+$' -or $relative.Split('/') -contains '..'){throw 'RECEIPT_PATH_REJECTED'}
      $full=[IO.Path]::GetFullPath((Join-Path $latest.FullName ('backup\'+$relative)))
      $allowed=[IO.Path]::GetFullPath((Join-Path $latest.FullName 'backup'))+[IO.Path]::DirectorySeparatorChar
      if(!$full.StartsWith($allowed,[StringComparison]::OrdinalIgnoreCase)){throw 'RECEIPT_PATH_ESCAPE'}
      $cursor=$full
      while($cursor.Length -ge $latest.FullName.Length){if((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'REPARSE_PATH_REJECTED'};$cursor=Split-Path -Parent $cursor}
      $f=Get-Item -LiteralPath $full
      $digest=(Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash
      [pscustomobject]@{path=$full;size=$f.Length;sha256=$digest;matchesReceipt=($digest -eq $_.production_preimage_sha256);receiptTime=$receipt.timestamp;receiptResult=$receipt.result;restoreTested='NOT_VERIFIED'}
    })
  }
}
$targets=@('MariaDB','Web','Native','configs','private-asset-manifests','KRM-receipts','critical-local-state') | ForEach-Object {
  $name=$_
  $artifacts=@()
  if($name -eq 'Web'){$artifacts=$web}
  if($name -eq 'Native'){$artifacts=$native}
  [pscustomobject]@{
    BACKUP_TARGET=$name;STATUS=$(if($artifacts.Count){'PARTIAL_ROLLBACK_ARTIFACTS'}elseif($pipelineMissing){'MISSING'}else{'UNKNOWN'});
    STATUS_SCOPE='DECLARED_RELIABILITY_BACKUP_PIPELINE';GLOBAL_BACKUP_STATUS='UNKNOWN';
    LAST_BACKUP=$null;LAST_SUCCESS=$null;AGE=$null;SIZE=$(if($artifacts.Count){($artifacts | Measure-Object size -Sum).Sum}else{$null});
    HASH='SEE_ARTIFACTS_OR_UNAVAILABLE';DESTINATION=$(if($artifacts.Count){'SAME_HOST_C_DRIVE'}else{'UNCONFIGURED_IN_DECLARED_PIPELINE'});
    ENCRYPTED='UNKNOWN';RETENTION='UNKNOWN';RESTORE_TESTED='NOT_VERIFIED';artifacts=$artifacts
  }
}
$tasks=@(Get-ScheduledTask | Where-Object {$_.TaskName -match 'GhostIsland|restic|kopia|Maria.*backup'} | Select-Object TaskName,State)
$services=@(Get-CimInstance Win32_Service | Where-Object {$_.Name -match 'GhostIsland|restic|kopia|prometheus|grafana|loki|alloy|winsw|windows_exporter|blackbox'} | Select-Object Name,State,StartMode)
$environment=@('RESTIC_REPOSITORY','RESTIC_PASSWORD','RESTIC_PASSWORD_FILE','GI_RESTIC_EXE') | ForEach-Object {[pscustomobject]@{variable=$_;present=[bool][Environment]::GetEnvironmentVariable($_)}}
[pscustomobject]@{schema='backup-inventory-v1';observed_time=$at;checks=$checks;targets=$targets;tasks=$tasks;services=$services;currentProcessEnvironmentPresence=$environment;disks=@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,FreeSpace,Size);limits='Exact configured pipeline plus latest manifest rollback and <=10 map backups. Other locations, task names and service identities UNKNOWN. File time is not backup completion. No repository credentials read.'} | ConvertTo-Json -Depth 10
