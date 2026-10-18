[CmdletBinding()]
param([string]$ScriptRoot,[string]$EvidencePath)
# I-41 runtime-guard.ps1 -Action ItemDb (design 3.7, T14). Real child process per case; fixture trees only.
# -ScriptRoot lets the mutation runner point at a mutated copy of ops\ro-stack; libraries for fixture building always come from the repo.
$ErrorActionPreference='Stop'
$libRoot=Split-Path -Parent $PSScriptRoot
if(-not $ScriptRoot){$ScriptRoot=$libRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
. (Join-Path $libRoot 'itemdb-guard.lib.ps1')
. (Join-Path $PSScriptRoot 'itemdb-tools-fixture.lib.ps1')
$guard=Join-Path $ScriptRoot 'runtime-guard.ps1'
$roots=[Collections.Generic.List[string]]::new()
function New-Root {$r=New-GuardFixtureRoot;$roots.Add($r);return $r}
function Run-ItemDb($slot,[string]$Extra){
  $args2=@('-Action','ItemDb','-RathenaRoot',$slot.rathena)
  return Invoke-ToolsChild -File $guard -Arguments $args2 -TimeoutSeconds 120
}
try{
  Case 'T14 action ItemDb is declared and the file parses' {
    $e=$null;[void][Management.Automation.Language.Parser]::ParseFile($guard,[ref]$null,[ref]$e)
    Require (-not $e) ('parse errors: '+($e|ForEach-Object Message))
    $src=[IO.File]::ReadAllText($guard)
    Require ($src -match "ValidateSet\([^)]*'ItemDb'") 'ItemDb missing from ValidateSet'
  }
  Case 'T14 unprotected isolated root with a healthy chain: OK, exit 0, protected=0, no codes' {
    $s=New-ToolsSlot (New-Root) -Isolated
    $r=Run-ItemDb $s
    Require ($r.exit -eq 0) ("exit=$($r.exit) out=$($r.out) err=$($r.err)")
    Require ($r.out -match 'RUNTIME_GUARD_OK' -and $r.out -match 'protected=0') $r.out
    Require ($r.out -match 'SLOT_IDENTITY=ISOLATED') $r.out
    Require ($r.out -notmatch 'ITEMDB_GUARD_DENIED') $r.out
  }
  Case 'T14 unprotected isolated root with a broken chain: warnings only, exit 0 (not blocked)' {
    $s=New-ToolsSlot (New-Root) -Isolated
    [IO.File]::Delete((Join-Path $s.rathena 'db\re\item_db_etc.yml'))
    $r=Run-ItemDb $s
    Require ($r.exit -eq 0) ("blocked an unprotected slot: exit=$($r.exit) out=$($r.out)")
    Require ($r.out -match 'ITEMDB_GUARD_WARN code=ITEMDB_IMPORTS_MISSING') ('warning for the missing import not printed: '+$r.out)
    Require ($r.out -notmatch 'ITEMDB_GUARD_DENIED') $r.out
  }
  Case 'T14 unprotected root without registration or policy only warns about S7' {
    $s=New-ToolsSlot (New-Root) -Isolated
    $r=Run-ItemDb $s
    Require ($r.exit -eq 0 -and $r.out -match 'ITEMDB_GUARD_WARN code=ITEMDB_NOT_REGISTERED') ("exit=$($r.exit) out=$($r.out)")
  }
  Case 'T14 unprotected root writes no guard state file' {
    $s=New-ToolsSlot (New-Root) -Isolated
    $before=@(Get-ChildItem -LiteralPath $s.runtime -Force -File|ForEach-Object Name)
    $r=Run-ItemDb $s
    Require ($r.exit -eq 0) ('check did not run: exit='+$r.exit+' '+$r.out+$r.err)
    $after=@(Get-ChildItem -LiteralPath $s.runtime -Force -File|ForEach-Object Name)
    Require (($before -join ',') -ceq ($after -join ',')) ('state files changed: '+($after -join ','))
    Require (-not [IO.File]::Exists((Join-Path $s.runtime 'itemdb-guard.lock'))) 'guard lock created by a read-only check'
  }
  Case 'protected (opt-in policy) registered healthy root passes with protected=1' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    $r=Run-ItemDb $s
    Require ($r.exit -eq 0) ("exit=$($r.exit) out=$($r.out) err=$($r.err)")
    Require ($r.out -match 'RUNTIME_GUARD_OK' -and $r.out -match 'protected=1') $r.out
  }
  Case 'protected root with a missing main file fails with the S code, exit 2' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    [IO.File]::Delete((Join-Path $s.rathena 'db\re\item_db_etc.yml'))
    $r=Run-ItemDb $s
    Require ($r.exit -eq 2) ("exit=$($r.exit) out=$($r.out)")
    Require ($r.out -match 'ITEMDB_GUARD_DENIED' -and $r.out -match 'ITEMDB_IMPORTS_MISSING:db/re/item_db_etc\.yml') $r.out
  }
  Case 'protected root whose chain differs from the registration fails with S7, exit 2' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered
    $p=Join-Path $s.rathena 'db\re\item_db_etc.yml'
    [IO.File]::AppendAllText($p,"  - Id: 777`n    AegisName: Added_777`n    Name: Added 777`n")
    $r=Run-ItemDb $s
    Require ($r.exit -eq 2 -and $r.out -match 'ITEMDB_CHAIN_UNREGISTERED') ("exit=$($r.exit) out=$($r.out)")
  }
  Case 'protected root without registration fails ITEMDB_NOT_REGISTERED, exit 2' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected
    $r=Run-ItemDb $s
    Require ($r.exit -eq 2 -and $r.out -match 'ITEMDB_NOT_REGISTERED') ("exit=$($r.exit) out=$($r.out)")
  }
  Case 'STRICT slot (identity cannot be classified) without policy fails closed, exit 2' {
    # Default fixture confs name no isolated DB, so the identity is STRICT/UNCLASSIFIED: always protected, policy required.
    $s=New-ToolsSlot (New-Root)
    $r=Run-ItemDb $s
    Require ($r.exit -eq 2) ("exit=$($r.exit) out=$($r.out)")
    Require ($r.out -match 'SLOT_IDENTITY=STRICT' -and $r.out -match 'ITEMDB_POLICY_MISSING') $r.out
  }
  Case 'N1 setting mismatch on a protected root fails with GUARD_CONF_MISMATCH, exit 2' {
    $s=New-ToolsSlot (New-Root) -Isolated -Protected -Registered -NativeMode 2
    Write-GuardFixtureFile $s.rathena 'conf/battle_athena.conf' "item_db_health_mode: 0`n"
    $r=Run-ItemDb $s
    Require ($r.exit -eq 2 -and $r.out -match 'ITEMDB_GUARD_CONF_MISMATCH') ("exit=$($r.exit) out=$($r.out)")
  }
  Case 'a root that does not exist fails closed (exit 2), never OK' {
    $s=New-ToolsSlot (New-Root) -Isolated
    $s.rathena=Join-Path $s.root 'no-such-rathena'
    $r=Run-ItemDb $s
    Require ($r.exit -eq 2 -and $r.out -notmatch 'RUNTIME_GUARD_OK') ("exit=$($r.exit) out=$($r.out) err=$($r.err)")
  }
  Case 'existing actions keep their behaviour: retired slot Validate is still denied with exit 4' {
    $r=Invoke-ToolsChild -File $guard -Arguments @('-Slot','A','-Action','Validate') -TimeoutSeconds 120
    Require ($r.exit -eq 4 -and $r.out -match 'UNAUTHORIZED_RATHENA_RUNTIME') ("exit=$($r.exit) out=$($r.out)")
  }
  Case 'existing actions keep their behaviour: Validate with a foreign DB name is still denied with exit 2' {
    $r=Invoke-ToolsChild -File $guard -Arguments @('-Slot','Production','-Action','Validate','-DbName','test_x') -TimeoutSeconds 120
    Require ($r.exit -eq 2 -and $r.out -match 'production_slot_requires_ragnarok_db') ("exit=$($r.exit) out=$($r.out)")
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed}).Count
  $json=[ordered]@{suite='itemdb-tools-runtime-guard';scope='A: runtime-guard -Action ItemDb (T14), child process per case';passed=($results.Count-$failed);failed=$failed;cases=@($results)}|ConvertTo-Json -Depth 8
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,$json,[Text.UTF8Encoding]::new($false))}
  Write-Output $json
}
if($failed){exit 1}
