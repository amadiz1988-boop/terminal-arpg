# G8L-211 I-41 read-only item_db health check shared by the ops tools (runtime-guard -Action ItemDb, deploy-55/rollback-55 plans,
# deploy-211/verify.ps1). Identity first (design 2.0), then S1-S7 (2.1). Writes nothing, takes no lock, starts nothing.
# Side-effect-free on import.
. (Join-Path $PSScriptRoot 'itemdb-guard.lib.ps1')

# S7 / policy codes: "is this chain the registered one". Everything else from Test-MapItemDbFiles is S1-S6 (file content).
function Test-MapItemDbRegistrationCode {
  param([string]$Code)
  $base=($Code -split ':|\|',2)[0]
  return $base -in @('ITEMDB_NOT_REGISTERED','ITEMDB_CHAIN_UNREGISTERED','ITEMDB_PENDING_UNVERIFIED','ITEMDB_POLICY_MISSING','ITEMDB_POLICY_INCOMPLETE')
}

function Get-MapItemDbHealth {
  # Never throws: any failure becomes a code, and a failure to evaluate is treated as protected (fail closed).
  param([Parameter(Mandatory=$true)][string]$RathenaRoot,[string]$ExePath)
  $codes=[Collections.Generic.List[string]]::new();$warnings=[Collections.Generic.List[string]]::new()
  $health=[ordered]@{ok=$false;protected=$true;identity=$null;identity_text=$null;codes=$codes;warnings=$warnings;static_codes=@();registration_codes=@()
    s7_basis=$null;chain=$null;guard=$null;registration=$null;pending=$null;expected_size=$null;runtime=$null}
  try{
    $full=[IO.Path]::GetFullPath($RathenaRoot).TrimEnd('\')
    $runtime=Split-Path -Parent $full;$health.runtime=$runtime
    $identity=Resolve-MapSlotIdentity -RathenaRoot $full
    $health.identity=$identity;$health.identity_text=Format-SlotIdentity -Identity $identity
    foreach($w in @($identity.warnings)){$warnings.Add([string]$w)}
    try{$slot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity}
    catch{
      # A protected slot whose records cannot be read: the registration is not trustworthy.
      $health.protected=$true;$codes.Add(([string]$_.Exception.Message -split "`r?`n")[0])
      $health.registration_codes=@($codes)
      $health.ok=$false;return [pscustomobject]$health
    }
    $health.protected=[bool]$slot.protected;$health.registration=$slot.registration;$health.pending=$slot.pending
    foreach($w in @($slot.warnings)){$warnings.Add([string]$w)}
    if(-not [IO.Directory]::Exists($full)){
      $codes.Add('ITEMDB_ROOT_MISSING');$health.ok=$false;return [pscustomobject]$health
    }
    $exe=if($ExePath){$ExePath}else{Join-Path $full 'map-server.exe'}
    $check=Test-MapItemDbFiles -RathenaRoot $full -Slot $slot -ExePath $exe
    foreach($c in $check.codes){if(-not $codes.Contains([string]$c)){$codes.Add([string]$c)}}
    foreach($w in $check.warnings){if(-not $warnings.Contains([string]$w)){$warnings.Add([string]$w)}}
    $health.static_codes=@($codes|Where-Object {-not (Test-MapItemDbRegistrationCode $_)})
    $health.registration_codes=@($codes|Where-Object {Test-MapItemDbRegistrationCode $_})
    $health.s7_basis=$check.s7_basis;$health.chain=$check.chain;$health.guard=$check.guard;$health.expected_size=$check.expected_size
    $health.ok=($codes.Count -eq 0)
  }catch{
    $health.protected=$true
    $codes.Add('ITEMDB_GUARD_ERROR:'+$_.Exception.GetType().Name+':'+(([string]$_.Exception.Message -split "`r?`n")[0]))
    $health.ok=$false
  }
  return [pscustomobject]$health
}
