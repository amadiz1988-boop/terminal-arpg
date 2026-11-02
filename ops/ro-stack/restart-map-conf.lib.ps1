# Hash-only conf transaction, called by restart-map inside its existing lifecycle lock.
function Write-MapConfReceipt {
  param([string]$Path,$Receipt)
  $pending=$Path+'.pending'
  try{
    $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Receipt|ConvertTo-Json -Depth 8))
    $stream=[IO.File]::Open($pending,'CreateNew','Write','None')
    try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
    if(Test-Path -LiteralPath $Path){[IO.File]::Replace($pending,$Path,[NullString]::Value)}else{[IO.File]::Move($pending,$Path)}
  }finally{if(Test-Path -LiteralPath $pending){Remove-Item -LiteralPath $pending -Force}}
}

function Assert-MapConfPath {
  param([string]$Path,[switch]$AllowMissingLeaf)
  $full=[IO.Path]::GetFullPath($Path)
  $parts=[Collections.Generic.List[string]]::new()
  for($p=$full;$p;$p=[IO.Path]::GetDirectoryName($p)){$parts.Add($p)}
  for($i=$parts.Count-1;$i -ge 0;$i--){
    $p=$parts[$i]
    $item=Get-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
    if(-not $item){
      if($AllowMissingLeaf -and $i -eq 0){continue}
      throw 'CONF_PATH_MISSING'
    }
    if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'CONF_SYMLINK_REJECTED'}
  }
}

function Resolve-MapConfRelative {
  param([string]$Root,[string]$Relative)
  if([string]::IsNullOrWhiteSpace($Relative) -or [IO.Path]::IsPathRooted($Relative) -or
      $Relative -match '[:<>"|?*\x00-\x1f]'){throw 'CONF_RELATIVE_PATH_REQUIRED'}
  foreach($part in ($Relative -split '[\\/]')){
    if(-not $part -or $part -in @('.','..') -or $part -match '[. ]$' -or
        $part -match '^(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)'){throw 'CONF_PATH_SEGMENT_REJECTED'}
  }
  $base=[IO.Path]::GetFullPath($Root).TrimEnd('\','/')+[IO.Path]::DirectorySeparatorChar
  $full=[IO.Path]::GetFullPath((Join-Path $base $Relative))
  if(-not $full.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)){throw 'CONF_PATH_ESCAPE'}
  return $full
}

function Initialize-MapConfFiles {
  param([string]$ManifestPath,[string]$ProductionRoot,[Collections.Generic.List[object]]$Files)
  $manifest=[IO.Path]::GetFullPath($ManifestPath)
  Assert-MapConfPath $manifest
  $doc=Get-Content -LiteralPath $manifest -Encoding UTF8 -Raw|ConvertFrom-Json
  if(-not $doc.files -or $doc.files -isnot [array]){throw 'CONF_MANIFEST_FILES_REQUIRED'}
  $confRoot=[IO.Path]::GetFullPath((Join-Path $ProductionRoot '.local\ro-stack\rathena\conf')).TrimEnd('\')+'\'
  $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach($row in $doc.files){
    if($row.target -isnot [string] -or $row.staged -isnot [string] -or
        $row.sha256 -isnot [string] -or $row.sha256 -notmatch '^[a-fA-F0-9]{64}$'){throw 'CONF_MANIFEST_ENTRY_INVALID'}
    $target=Resolve-MapConfRelative -Root $ProductionRoot -Relative $row.target
    if(-not $target.StartsWith($confRoot,[StringComparison]::OrdinalIgnoreCase)){throw 'CONF_TARGET_OUTSIDE_CONF'}
    if(-not $seen.Add($target)){throw 'CONF_DUPLICATE_TARGET'}
    $source=Resolve-MapConfRelative -Root ([IO.Path]::GetDirectoryName($manifest)) -Relative $row.staged
    Assert-MapConfPath $target;Assert-MapConfPath $source
    if((Get-Item -LiteralPath $target).PSIsContainer -or (Get-Item -LiteralPath $source).PSIsContainer){throw 'CONF_FILE_REQUIRED'}
    if((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash -ine $row.sha256){throw 'CONF_CANDIDATE_HASH_MISMATCH'}
    $file=[pscustomobject]@{target_path=$target;old_sha256=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash;new_sha256=$row.sha256;backup_path=($target+'.'+[guid]::NewGuid().ToString('N')+'.bak');staged_path=($target+'.'+[guid]::NewGuid().ToString('N')+'.pending');replaced=$false;restored=$false;restore_pending=$null;failed_candidate_path=$null}
    $Files.Add($file)
    Assert-MapConfPath $file.staged_path -AllowMissingLeaf
    [IO.File]::Copy($source,$file.staged_path,$false)
    [IO.File]::SetAttributes($file.staged_path,([IO.File]::GetAttributes($file.staged_path) -band (-bnot [IO.FileAttributes]::ReadOnly)))
    if((Get-FileHash -LiteralPath $file.staged_path -Algorithm SHA256).Hash -ine $file.new_sha256){throw 'CONF_STAGED_HASH_MISMATCH'}
  }
}

function Restore-MapConfFiles {
  param([Collections.Generic.List[object]]$Files)
  $errors=[Collections.Generic.List[string]]::new()
  for($i=$Files.Count-1;$i -ge 0;$i--){
    $file=$Files[$i]
    if($file.restored){continue}
    # ReplaceFile error 1177 can leave only the backup before replaced is set.
    if(-not $file.replaced -and -not (Test-Path -LiteralPath $file.backup_path)){continue}
    try{
      Assert-MapConfPath $file.target_path -AllowMissingLeaf;Assert-MapConfPath $file.backup_path
      if((Get-FileHash -LiteralPath $file.backup_path -Algorithm SHA256).Hash -ine $file.old_sha256){throw 'CONF_RECOVERY_BACKUP_HASH_MISMATCH'}
      # Replace consumed staging; reuse its preflight-proven path, not a longer name.
      $file.restore_pending=$file.staged_path
      Clear-MapConfPending -Files @($file)
      $file.failed_candidate_path=$file.target_path+'.'+[guid]::NewGuid().ToString('N')+'.failed'
      Assert-MapConfPath $file.restore_pending -AllowMissingLeaf
      Assert-MapConfPath $file.failed_candidate_path -AllowMissingLeaf
      [IO.File]::Copy($file.backup_path,$file.restore_pending,$false)
      if((Get-FileHash -LiteralPath $file.restore_pending -Algorithm SHA256).Hash -ine $file.old_sha256){throw 'CONF_RECOVERY_STAGED_HASH_MISMATCH'}
      if(Test-Path -LiteralPath $file.target_path){
        [IO.File]::Replace($file.restore_pending,$file.target_path,$file.failed_candidate_path)
      }else{
        [IO.File]::Move($file.restore_pending,$file.target_path)
      }
      if((Get-FileHash -LiteralPath $file.target_path -Algorithm SHA256).Hash -ine $file.old_sha256){throw 'CONF_RECOVERY_HASH_MISMATCH'}
      $file.restored=$true
    }catch{$errors.Add($_.Exception.Message)}finally{
      try{Clear-MapConfPending -Files @($file)}catch{$errors.Add($_.Exception.Message)}
    }
  }
  # Even an untouched or already-restored member must still match before old start.
  foreach($file in $Files){
    try{
      Assert-MapConfPath $file.target_path
      if((Get-FileHash -LiteralPath $file.target_path -Algorithm SHA256).Hash -ine $file.old_sha256){throw 'CONF_RECOVERY_GROUP_HASH_MISMATCH'}
    }catch{$errors.Add($_.Exception.Message)}
  }
  if($errors.Count){throw ('CONF_RESTORE_FAILED:'+($errors -join ';'))}
}

function Replace-MapConfFiles {
  param([Collections.Generic.List[object]]$Files)
  try{
    foreach($file in $Files){
      Assert-MapConfPath $file.target_path;Assert-MapConfPath $file.staged_path
      Assert-MapConfPath $file.backup_path -AllowMissingLeaf
      if((Get-FileHash -LiteralPath $file.target_path -Algorithm SHA256).Hash -ine $file.old_sha256){throw 'CONF_OLD_HASH_CHANGED'}
      if((Get-FileHash -LiteralPath $file.staged_path -Algorithm SHA256).Hash -ine $file.new_sha256){throw 'CONF_STAGED_HASH_MISMATCH'}
      [IO.File]::Replace($file.staged_path,$file.target_path,$file.backup_path)
      $file.replaced=$true
      if((Get-FileHash -LiteralPath $file.target_path -Algorithm SHA256).Hash -ine $file.new_sha256 -or
          (Get-FileHash -LiteralPath $file.backup_path -Algorithm SHA256).Hash -ine $file.old_sha256){throw 'CONF_REPLACED_HASH_MISMATCH'}
    }
  }catch{
    $failure=$_
    try{Restore-MapConfFiles -Files $Files}catch{
      throw ($failure.Exception.Message+';INLINE_RESTORE_FAILED:'+$_.Exception.Message)
    }
    throw $failure
  }
}

function Clear-MapConfPending {
  param([Collections.Generic.List[object]]$Files)
  $errors=[Collections.Generic.List[string]]::new()
  foreach($file in $Files){
    foreach($path in @($file.staged_path,$file.restore_pending)){
      if($path){
        try{
          Assert-MapConfPath $path -AllowMissingLeaf
          if(Test-Path -LiteralPath $path){Remove-Item -LiteralPath $path -Force}
        }catch{$errors.Add($_.Exception.Message)}
      }
    }
  }
  if($errors.Count){throw ('CONF_CLEANUP_FAILED:'+($errors -join ';'))}
}
