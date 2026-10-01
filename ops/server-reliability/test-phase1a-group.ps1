# Load only pure SID-set functions from AST. No SCM/group mutations.
$ErrorActionPreference='Stop'
$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'phase1a-scm.ps1'),[ref]$null,[ref]$errors)
if($errors){throw ($errors|Out-String)}
foreach($name in @('SameSids','GetGroupCleanupPlan')){
 $fn=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$false)
 . ([scriptblock]::Create($fn.Extent.Text))
}
$own='S-1-5-80-1-2-3-4-5';$foreign='S-1-5-21-1-2-3-1001';$added='S-1-5-21-1-2-3-1002'
$p=GetGroupCleanupPlan @() @($own) $own
if($p.removeSid -ne $own -or $p.concurrentDrift){throw 'EMPTY_PREIMAGE'}
$p=GetGroupCleanupPlan @($foreign) @($own,$foreign) $own
if($p.removeSid -ne $own -or $p.concurrentDrift){throw 'PRESERVE_PREEXISTING'}
$p=GetGroupCleanupPlan @($foreign) @($foreign,$own,$added) $own
if($p.removeSid -ne $own -or !$p.concurrentDrift -or $p.foreignAdded -ne $added){throw 'FOREIGN_ADD_MUST_SURVIVE'}
$p=GetGroupCleanupPlan @($foreign) @($own) $own
if($p.removeSid -ne $own -or !$p.concurrentDrift -or $p.foreignMissing -ne $foreign){throw 'FOREIGN_REMOVAL_MUST_NOT_BE_RECREATED'}
$p=GetGroupCleanupPlan @($foreign) @($foreign,$added) $own
if($p.removeSid -or !$p.concurrentDrift){throw 'OWN_ABSENT_MUST_NOT_REMOVE_FOREIGN'}
$denied=$false;try{GetGroupCleanupPlan @($own) @($own) $own|Out-Null}catch{$denied=$_.Exception.Message -eq 'GROUP_OWN_SID_FENCE'}
if(!$denied){throw 'PREEXISTING_OWN_SID_MUST_DENY'}
$denied=$false;try{GetGroupCleanupPlan @() @('S-1-5-18') 'S-1-5-18'|Out-Null}catch{$denied=$_.Exception.Message -eq 'GROUP_OWN_SID_FENCE'}
if(!$denied){throw 'WELL_KNOWN_SYSTEM_SID_MUST_DENY'}
'GROUP_CLEANUP_CONTRACT_PASS checks=7 OS_MUTATIONS=0'
