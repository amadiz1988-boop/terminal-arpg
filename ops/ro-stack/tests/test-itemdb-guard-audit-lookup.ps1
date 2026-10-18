[CmdletBinding()]
param([string]$LibraryRoot,[string]$EvidencePath)
# I-41 audit provenance lookups survive rotation (v4 T28, m6): S7 pending provenance, override creation line, R2 proof line.
# Beyond the retention (active + 4 archives) the line is gone on purpose and every consumer fails closed.
$ErrorActionPreference='Stop'
if(-not $LibraryRoot){$LibraryRoot=Split-Path -Parent $PSScriptRoot}
$results=[Collections.Generic.List[object]]::new()
function Require([bool]$Condition,[string]$Message){if(-not $Condition){throw $Message}}
function Case([string]$Name,[scriptblock]$Check){
  try{& $Check;$results.Add([pscustomobject]@{name=$Name;passed=$true;error=$null})}
  catch{$results.Add([pscustomobject]@{name=$Name;passed=$false;error=$_.Exception.Message;at=$_.ScriptStackTrace})}
}
. (Join-Path $PSScriptRoot 'itemdb-guard-fixture.lib.ps1')
$roots=[Collections.Generic.List[string]]::new()
try{
  . (Join-Path $LibraryRoot 'itemdb-guard.lib.ps1')
  function New-Env {
    $root=New-GuardFixtureRoot;$roots.Add($root)
    $rathena=Join-Path $root 'rathena';$runtime=Join-Path $root 'state'
    Write-GuardFixtureRathena $rathena
    [IO.Directory]::CreateDirectory($runtime)|Out-Null
    Write-ItemDbJson (Join-Path $runtime 'itemdb-guard-policy.json') (Get-GuardFixturePolicy)
    $identity=New-GuardFixtureIdentity
    $slot=Get-MapItemDbSlot -Runtime $runtime -Identity $identity
    $exe=Join-Path $rathena 'map-server.exe'
    $check=Test-MapItemDbFiles -RathenaRoot $rathena -Slot $slot -ExePath $exe
    return [pscustomobject]@{root=$root;rathena=$rathena;runtime=$runtime;identity=$identity;slot=$slot;check=$check;exe=$exe}
  }
  # Each padded record is ~120 KB, so nine of them fill one 1 MB file and force one rotation.
  function Rotate([string]$Runtime,[int]$Times){
    for($i=0;$i -lt $Times*9;$i++){Write-MapItemDbAudit -Runtime $Runtime -Action 'ROTATION_FILL' -Data @{padding=('x'*120000)}|Out-Null}
  }
  function Archives([string]$Runtime){return @([IO.Directory]::GetFiles($Runtime,'itemdb-audit.*.jsonl')).Count}
  function Pending-For($e){
    return New-MapItemDbPendingRecord -Runtime $e.runtime -Check $e.check -Origin REGISTER -Receipt 'r' -ApprovedBy 'fixture' -Reason 'fixture' -ApprovalRef 'ref' -ExpiresUtc ([datetimeoffset]::UtcNow.AddHours(2))
  }
  Case 'T28 pending provenance (S7) is found after two rotations; the chain stays continuous with ROTATE lines' {
    $e=New-Env;$p=Pending-For $e
    Rotate $e.runtime 2
    Require ((Archives $e.runtime) -ge 2) ('rotation did not happen: '+(Archives $e.runtime))
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $e.identity
    Require ($null -ne $slot.pending -and $slot.pending.pending_id -ceq $p.pending_id -and -not $slot.pending_code) ('pending lost provenance: '+$slot.pending_code)
    $chain=Read-MapItemDbAuditChain -Runtime $e.runtime
    $rot=@($chain.records|Where-Object {$_.value.action -ceq 'ROTATE'}).Count
    Require ($rot -ge 2) ('ROTATE lines in chain: '+$rot)
    $seqs=@($chain.records|ForEach-Object {$_.value.seq});for($i=1;$i -lt $seqs.Count;$i++){Require ($seqs[$i] -eq $seqs[$i-1]+1) 'sequence gap across rotation'}
  }
  Case 'T28 override creation line is found after rotation, so the override still waives once' {
    $e=New-Env
    $o=New-MapItemDbOverride -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Check $e.check -Waive @('ITEMDB_TOTAL_DROP') -Reason 'fixture' -ApprovedBy 'fixture' -TtlMinutes 30
    Rotate $e.runtime 2
    $u=Use-MapItemDbOverride -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Check $e.check
    Require ($u.used -and $u.id -ceq $o.id) ('override not usable after rotation: '+$u.reason)
  }
  Case 'T28 R2 proof lookup (REGISTRATION_* action with chain) reads archived files' {
    $e=New-Env
    Write-MapItemDbAudit -Runtime $e.runtime -Action 'REGISTRATION_PROMOTED' -Key $e.check.key -Data @{chain_sha256=$e.check.chain.chain_sha256;expected_size=[int]$e.check.expected_size}|Out-Null
    Rotate $e.runtime 3
    $hit=@((Read-MapItemDbAuditChain -Runtime $e.runtime).records|Where-Object {$_.value.action -ceq 'REGISTRATION_PROMOTED' -and $_.value.chain_sha256 -ceq $e.check.chain.chain_sha256})
    Require ($hit.Count -eq 1) 'archived proof line not found'
  }
  Case 'T28 beyond the retention the line is gone and consumers fail closed (pending unverified, override rejected)' {
    $e=New-Env;$p=Pending-For $e
    $o=New-MapItemDbOverride -Runtime $e.runtime -Identity $e.identity -Slot $e.slot -Check $e.check -Waive @('ITEMDB_TOTAL_DROP') -Reason 'fixture' -ApprovedBy 'fixture' -TtlMinutes 30
    Rotate $e.runtime 6
    Require ((Archives $e.runtime) -le 4) ('retention exceeded: '+(Archives $e.runtime))
    $chain=Read-MapItemDbAuditChain -Runtime $e.runtime
    Require (@($chain.records|Where-Object {$_.value.action -ceq 'AUDIT_DROPPED'}).Count -ge 1) 'no AUDIT_DROPPED trace'
    $slot=Get-MapItemDbSlot -Runtime $e.runtime -Identity $e.identity
    Require ($null -eq $slot.pending -and $slot.pending_code -like 'ITEMDB_PENDING_UNVERIFIED*') ('pending still trusted: '+$slot.pending_code)
    $u=Use-MapItemDbOverride -Runtime $e.runtime -Identity $e.identity -Slot $slot -Check $e.check
    Require (-not $u.used -and @($u.waive).Count -eq 0) 'override waived without its creation line'
  }
}finally{
  foreach($r in $roots){try{Remove-GuardFixtureRoot $r}catch{}}
  $failed=@($results|Where-Object {-not $_.passed})
  $doc=[ordered]@{suite='itemdb-audit-lookup';scope='Component subset, not T1-T38 acceptance';passed=@($results|Where-Object passed).Count;failed=$failed.Count;cases=$results}
  if($EvidencePath){[IO.File]::WriteAllText($EvidencePath,($doc|ConvertTo-Json -Depth 6),[Text.UTF8Encoding]::new($false))}
  $doc|ConvertTo-Json -Depth 6
  if($failed.Count){exit 1}
}
