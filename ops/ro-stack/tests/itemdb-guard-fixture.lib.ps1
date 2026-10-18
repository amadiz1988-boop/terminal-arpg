# Shared fixture builders for the I-41 item_db guard suites. Importing performs no IO.
# Every authority here is fixture-only: nothing queries the real host, tasks, DB or production paths.
# Fixture roots live under <repo>\.local\itemdb-guard-fixtures\<guid> (design 6.1, ISO_PATH_2).

function Get-GuardFixtureRepo {return (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))}

function New-GuardFixtureRoot {
  $root=Join-Path (Get-GuardFixtureRepo) ('.local\itemdb-guard-fixtures\'+[guid]::NewGuid().ToString('N'))
  [IO.Directory]::CreateDirectory($root)|Out-Null
  return $root
}

function Remove-GuardFixtureRoot {
  param([string]$Root)
  # Only ever removes a directory this helper made: exact fixture-root shape under the repo's .local.
  if(-not $Root){return}
  $full=[IO.Path]::GetFullPath($Root).TrimEnd('\')
  $base=[IO.Path]::GetFullPath((Join-Path (Get-GuardFixtureRepo) '.local\itemdb-guard-fixtures')).TrimEnd('\')+'\'
  if($full.StartsWith($base,[StringComparison]::OrdinalIgnoreCase) -and ($full.Substring($base.Length) -match '^[0-9a-f]{32}$') -and [IO.Directory]::Exists($full)){
    # Marker fixtures are written read-only with a protected ACL: clear attributes before the recursive delete.
    foreach($item in @(Get-ChildItem -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue)){try{$item.Attributes=[IO.FileAttributes]::Normal}catch{}}
    [IO.Directory]::Delete($full,$true)
  }
}

function Write-GuardFixtureFile {
  param([string]$Root,[string]$Rel,[string]$Text)
  $p=Join-Path $Root $Rel
  [IO.Directory]::CreateDirectory((Split-Path -Parent $p))|Out-Null
  [IO.File]::WriteAllText($p,$Text,[Text.UTF8Encoding]::new($false))
}

function Write-GuardFixtureRathena {
  # A minimal healthy rathena tree: item_db.yml importing the three main files (one entry each, ids 500..) plus isolated confs.
  param([Parameter(Mandatory=$true)][string]$Root,[int]$ExtraEtc=0,[int]$NativeMode=0,[switch]$RequiredFilesAnyway,[switch]$Isolated)
  $header="Header:`n  Type: ITEM_DB`n  Version: 3`n"
  Write-GuardFixtureFile $Root 'db/item_db.yml' ($header+"Footer:`n  Imports:`n    - Path: db/re/item_db_usable.yml`n    - Path: db/re/item_db_equip.yml`n    - Path: db/re/item_db_etc.yml`n")
  $index=500
  foreach($kind in @('usable','equip','etc')){
    $body="Body:`n  - Id: $index`n    AegisName: Item_$index`n    Name: Item $index`n"
    if($kind -eq 'etc'){for($i=0;$i -lt $ExtraEtc;$i++){$id=600+$i;$body+="  - Id: $id`n    AegisName: Extra_$id`n    Name: Extra $id`n"}}
    Write-GuardFixtureFile $Root ('db/re/item_db_'+$kind+'.yml') ($header+$body)
    $index++
  }
  if($Isolated){
    # Isolation conventions (design 2.0.4 I4): every DB group explicit 127.0.0.1 / 3308 / test_*, non-production map and char ports.
    $inter='';foreach($g in @('map_server','log_db','char_server','login_server','ipban_db','web_server')){$inter+=($g+"_ip: 127.0.0.1`n"+$g+"_port: 3308`n"+$g+"_db: test_fixture`n")}
    Write-GuardFixtureFile $Root 'conf/inter_athena.conf' ("use_sql_db: no`n"+$inter)
    Write-GuardFixtureFile $Root 'conf/map_athena.conf' "console_silent: 0`nmap_port: 49160`nchar_port: 49161`nchar_ip: 127.0.0.1`n"
  }else{
    Write-GuardFixtureFile $Root 'conf/inter_athena.conf' "use_sql_db: no`n"
    Write-GuardFixtureFile $Root 'conf/map_athena.conf' "console_silent: 0`n"
  }
  Write-GuardFixtureFile $Root 'conf/battle_athena.conf' ("item_db_health_mode: $NativeMode`n"+$(if($NativeMode -eq 2 -or $RequiredFilesAnyway){"item_db_required_files: db/re/item_db_usable.yml,db/re/item_db_equip.yml,db/re/item_db_etc.yml`n"}else{''}))
  Write-GuardFixtureFile $Root 'map-server.exe' 'fixture, not executable'
}

function Get-GuardFixturePolicy {
  # Baseline matches Write-GuardFixtureRathena with ExtraEtc=0: 3 unique ids, expected size 4 (dummy 499 counted).
  param([int]$NativeMode=0,[int]$Size=4,[int]$Unique=3)
  return [pscustomobject]@{protected_slot=$true;required_files=@('db/re/item_db_usable.yml','db/re/item_db_equip.yml','db/re/item_db_etc.yml');native_mode_required=$NativeMode
    approved_baseline=[pscustomobject]@{size=$Size;unique_ids=$Unique;per_file=[pscustomobject]@{'db/re/item_db_usable.yml'=1;'db/re/item_db_equip.yml'=1;'db/re/item_db_etc.yml'=1};receipt='fixture';approved_by='fixture';utc='2026-10-18T00:00:00Z'}
    bootstrap_err_max=0;verdict_timeout_ms=5000;override_ttl_max_min=60
    task_expect=[pscustomobject]@{triggers=@('Boot');restart_count_max=3;restart_interval='PT1M'};override_quota=[pscustomobject]@{per_key=3;window_days=7}}
}

function New-GuardFixtureIdentity {
  # Same shape as Complete-SlotIdentity output; no host is queried.
  param([ValidateSet('STRICT','ISOLATED','DEV')][string]$Mode='STRICT',[string]$Reason='PRODUCTION',[ValidateSet('OK','ABSENT','UNREADABLE','INVALID')][string]$Marker='OK',[string[]]$Warnings=@())
  $lost=($Marker -ne 'OK')
  $strict=($Mode -eq 'STRICT')
  $writable=($strict -and $Reason -in @('PRODUCTION','UNCLASSIFIED') -and -not $lost)
  $frozen=if($Reason -eq 'IDENTITY_ERROR' -and $strict){'identity_error'}elseif($Reason -eq 'IMPERSONATION' -and $strict){'impersonation'}elseif($strict -and $lost){'marker_'+$Marker.ToLowerInvariant()}elseif(-not $strict){'unprotected'}else{$null}
  return [pscustomobject]@{mode=$Mode;reason=$(if($strict){$Reason}else{$null});identity_error=$(if($Reason -eq 'IDENTITY_ERROR'){'FixtureException'}else{$null});warnings=@($Warnings)
    marker_state=$Marker;marker_lost=$lost;baseline_writable=$writable;baseline_frozen_reason=$frozen;protected=$strict;root='fixture';final_root='fixture'}
}

function Write-GuardFixtureRegistration {
  # Writes itemdb-registered.json plus the snapshot meta (with the Id set) the way the registration flows do.
  # Uses the library's own chain/guard readers so the record always matches the files on disk.
  param([Parameter(Mandatory=$true)][string]$Runtime,[Parameter(Mandatory=$true)][string]$RathenaRoot,[Parameter(Mandatory=$true)]$Policy,[Parameter(Mandatory=$true)][string]$ExePath,[string]$Origin='BOOTSTRAP',[switch]$WithSnapshot)
  $chain=Get-MapItemDbChain -RathenaRoot $RathenaRoot -RequiredFiles @($Policy.required_files)
  $guard=Get-MapItemDbGuardConf -RathenaRoot $RathenaRoot
  $exe=if([IO.File]::Exists($ExePath)){(Get-FileHash -LiteralPath $ExePath -Algorithm SHA256).Hash}else{'ABSENT'}
  $files=@();foreach($f in $chain.files){$files+=[pscustomobject]@{rel=$f.rel;sha256=$f.sha256;static=$f.static;loaded=$f.static}}
  $record=[ordered]@{written_utc=[datetime]::UtcNow.ToString('o');origin=$Origin;pending_id=$null;receipt='fixture';approved_by='fixture';reason='fixture'
    exe_sha256=$exe;chain_sha256=$chain.chain_sha256;guard_conf_sha256=$guard.guard_conf_sha256;guard_conf_files=@($guard.files)
    files=$files;id_set_sha256=$chain.id_set_sha256;expected_size=$chain.expected_size;native_size=$chain.expected_size;itemdb_err_lines=0
    approved_baseline=$Policy.approved_baseline;snapshot=$chain.chain_sha256}
  Write-ItemDbJson -Path (Join-Path $Runtime 'itemdb-registered.json') -Value ([pscustomobject]$record)
  $meta=[ordered]@{}+$record;$meta.ids=@($chain.ids)
  Write-ItemDbJson -Path (Join-Path $Runtime ('itemdb-registered\'+$chain.chain_sha256+'\meta.json')) -Value ([pscustomobject]$meta) -MaxBytes 4194304
  if($WithSnapshot){Save-MapItemDbSnapshot -Runtime $Runtime -RathenaRoot $RathenaRoot -Chain $chain -Record ([pscustomobject]$record)}
  return [pscustomobject]$record
}
