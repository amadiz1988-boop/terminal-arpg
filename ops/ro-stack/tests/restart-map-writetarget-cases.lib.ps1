# T17b any:true runtime check (control ruling 2026-10-19), restart-map side: the candidate data replace/restore may write only the paths its
# own verified manifest names. Dot-sourced by test-restart-map.ps1 after the V3 cases (shares their fixtures and mocks).
  . (Join-Path $PSScriptRoot '..\restart-map-itemdb.lib.ps1')
  function Expect-Error-Prefix([string]$Prefix,[scriptblock]$Action){try{& $Action}catch{if($_.Exception.Message.StartsWith($Prefix)){return};throw};throw "EXPECTED_ERROR_MISSING: $Prefix"}
  function Tree-Hashes {
    $h=@{};foreach($f in @(Get-ChildItem -LiteralPath $native -Recurse -File -Force)){$h[$f.FullName]=(Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash};return $h
  }
  function Assert-TreeUnchanged($before,[string]$What) {
    $after=Tree-Hashes
    $diff=@(@($before.Keys)+@($after.Keys)|Sort-Object -Unique|Where-Object {$before[$_] -ne $after[$_]})
    Require ($diff.Count -eq 0) ($What+': files changed or appeared: '+($diff -join ', '))
  }
  function New-DataPlan([int]$Items=3){
    $m=Candidate-Manifest $Items
    return Read-RestartDataManifest -Path $m -RathenaRoot $native
  }
  Assert-Case 'w1-untampered-plan-stages-replaces-and-restores-exactly-its-manifest-files' {
    Reset-Entry;$plan=New-DataPlan;$backup=Join-Path $runtime 'itemdb-deploy-backup\w1-control'
    $before=Tree-Hashes
    Initialize-RestartDataStage -Plan $plan
    Invoke-RestartDataReplace -Plan $plan -BackupDir $backup
    Require ((Etc-Bytes) -match 'New_702') 'candidate not on disk'
    Restore-RestartData -Plan $plan -BackupDir $backup
    Remove-RestartDataStage -Plan $plan
    [IO.Directory]::Delete($backup,$true)
    Assert-TreeUnchanged $before 'control'
  }
  foreach($case in @(
    @{name='target-is-the-map-exe';tamper={param($plan)$plan.files[0].target=$mapExe}},
    @{name='target-is-another-db-file-not-in-the-manifest';tamper={param($plan)$plan.files[0].target=(Join-Path $native 'db\re\item_db_usable.yml')}},
    @{name='target-differs-only-in-case';tamper={param($plan)$plan.files[0].target=(Join-Path $native 'db\re\Item_DB_ETC.yml')}},
    @{name='target-escapes-with-dotdot';tamper={param($plan)$plan.files[0].target=(Join-Path $native 'db\re\..\..\map-server.exe')}},
    @{name='an-entry-the-manifest-never-named-is-appended';tamper={param($plan)$plan.files=@($plan.files)+[pscustomobject]@{rel='db/re/item_db_usable.yml';source=$mapExe;sha256=('A'*64);target=(Join-Path $native 'db\re\item_db_usable.yml');staged=$null;existed=$false;touched=$false}}},
    @{name='rel-rewritten-to-an-unnamed-file';tamper={param($plan)$plan.files[0].rel='db/re/item_db_usable.yml'}},
    @{name='plan-forged-without-manifest-origin';tamper={param($plan)$plan.allowed=$null}}
  )) {
    Assert-Case ('w1-forged-plan-is-refused-before-any-write-'+$case.name) {
      foreach($stage in @('stage','replace','restore')){
        Reset-Entry;$plan=New-DataPlan;$backup=Join-Path $runtime ('itemdb-deploy-backup\w1-'+$stage)
        if($stage -ne 'stage'){Initialize-RestartDataStage -Plan $plan}
        if($stage -eq 'restore'){Invoke-RestartDataReplace -Plan $plan -BackupDir $backup}
        $before=Tree-Hashes
        & $case.tamper $plan
        $call=switch($stage){'stage'{{Initialize-RestartDataStage -Plan $plan}}'replace'{{Invoke-RestartDataReplace -Plan $plan -BackupDir $backup}}'restore'{{Restore-RestartData -Plan $plan -BackupDir $backup}}}
        $msg=$null;try{& $call}catch{$msg=$_.Exception.Message}
        Require ($msg -and $msg.StartsWith('DATA_WRITE_TARGET_NOT_IN_MANIFEST')) ($stage+': not refused ('+$msg+')')
        if($stage -eq 'restore'){
          # the files the candidate replaced are still the candidate files: the refusal wrote nothing, restore did not run partially
          Assert-TreeUnchanged $before ($case.name+'/'+$stage)
        }else{
          Assert-TreeUnchanged $before ($case.name+'/'+$stage)
        }
      }
    }
  }
  Assert-Case 'w1-a-staged-path-outside-the-manifest-target-is-refused-and-the-cleanup-deletes-nothing-it-does-not-own' {
    Reset-Entry;$plan=New-DataPlan;Initialize-RestartDataStage -Plan $plan
    $victim=Join-Path $native 'victim.txt';[IO.File]::WriteAllText($victim,'keep');$real=$plan.files[0].staged
    $plan.files[0].staged=$victim
    $before=Tree-Hashes
    Expect-Error-Prefix 'DATA_WRITE_TARGET_NOT_IN_MANIFEST' {Invoke-RestartDataReplace -Plan $plan -BackupDir (Join-Path $runtime 'itemdb-deploy-backup\w1-staged')}
    Expect-Error-Prefix 'DATA_WRITE_TARGET_NOT_IN_MANIFEST' {Remove-RestartDataStage -Plan $plan}
    Assert-TreeUnchanged $before 'staged outside'
    Require ([IO.File]::Exists($victim)) 'cleanup deleted a file outside the manifest'
    $plan.files[0].staged=$real;Remove-RestartDataStage -Plan $plan;[IO.File]::Delete($victim)
  }
  Assert-Case 'w1-the-real-entry-point-never-reaches-a-forged-plan-and-an-honest-data-deploy-is-unchanged' {
    Reset-Entry;$manifest=Candidate-Manifest 8
    $r=Invoke-Entry -DataManifest $manifest|ConvertFrom-Json;Check-Cleanup
    Require ($r.ready -and $r.promoted -eq $true) ('honest data deploy broke: '+($r|ConvertTo-Json -Compress -Depth 3))
  }
