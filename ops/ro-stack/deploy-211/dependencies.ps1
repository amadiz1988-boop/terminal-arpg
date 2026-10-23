# Shared adapter; the existing deploy/rollback plans remain the authority.
. (Join-Path $PSScriptRoot 'paths.ps1')
function Invoke-Dependencies([string]$action){
  $out=& node --max-old-space-size=512 (Join-Path $here 'dependencies.mjs') $action $ProductionRoot $run $CandidateDir $StoragePlan
  if($LASTEXITCODE -ne 0){throw "DEPENDENCY_$($action.ToUpper())_FAILED"}
  return ($out|ConvertFrom-Json)
}
function Assert-FixtureRoot{
  if(-not $FixtureRoot){return}
  $out=& node --max-old-space-size=512 (Join-Path $here 'dependencies.mjs') fixture $FixtureRoot $ProductionRoot $run $CandidateDir
  if($LASTEXITCODE -ne 0){throw 'UNSAFE_FIXTURE_ROOT'}
}
function Assert-DependencyPlan($old,$current){
  if($old.dependencies.fingerprint -ne $current.dependencies.fingerprint){throw 'DEPENDENCY_HASH_CHANGED_SINCE_DRY_RUN'}
}
