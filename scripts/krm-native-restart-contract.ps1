<#
.SYNOPSIS
  Focused canonical regression contract for Persistent Agent farm restore.

.DESCRIPTION
  Deterministic source-contract coverage. It does not start rAthena, touch the
  database, restart a server, or change persisted state. The suite locks the
  existing attach() restore transitions and the D/S/R source markers.
#>

param(
    [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)

$ErrorActionPreference = 'Stop'
$script:Failures = 0
$script:Checks = 0

function Expect {
    param([bool]$Ok, [string]$Name)
    $script:Checks++
    if ($Ok) {
        Write-Output "PASS $Name"
        return
    }
    Write-Output "FAIL $Name"
    $script:Failures++
}

function Read-Text {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { throw "MISSING_FILE $Path" }
    return [IO.File]::ReadAllText($Path)
}

function Get-FunctionBody {
    param([string]$Source, [string]$Signature, [string]$EndPattern)
    return [regex]::Match($Source, [regex]::Escape($Signature) + '[\s\S]*?' + $EndPattern).Value
}

$paPath = Join-Path $Root 'src\map\persistent_agent.cpp'
$statePath = Join-Path $Root 'src\map\persistent_agent_state.cpp'
$pa = Read-Text $paPath
$state = Read-Text $statePath

$attach = Get-FunctionBody $pa 'bool attach(PersistentAgentRuntime& runtime)' '\r?\n}\r?\n\r?\nvoid release\('
$defer = Get-FunctionBody $state 'bool persistent_agent_state_defer_farm(PersistentAgentRecord& record)' '\r?\n}\r?\n\r?\nbool persistent_agent_state_begin_release'
$stop = Get-FunctionBody $state 'bool persistent_agent_state_stop_farm' '\r?\n}\r?\n\r?\nbool persistent_agent_state_start_navigation'

Expect ($attach.Length -gt 0) 'attach_body_found'
Expect ($defer.Length -gt 0) 'defer_farm_body_found'
Expect ($stop.Length -gt 0) 'stop_farm_body_found'

$quarantineRecovery = [regex]::Match($attach, 'if \(runtime\.quarantine_recovery && supply_replenishment_required\(runtime\)\)[\s\S]*?\r?\n\t}').Value
$restoreTargetAt = $quarantineRecovery.IndexOf('runtime.target_map = recovered_target_map;')
$resolveRouteAt = $quarantineRecovery.IndexOf('parse_supply_route_field(runtime.record.target_rules, "supplyServiceRoute"')
Expect ($quarantineRecovery -match 'parse_farm_payload\(runtime\.record\.target_rules, recovered_target_map') 'quarantine_recovery_parses_persisted_farm_rules'
Expect ($restoreTargetAt -ge 0 -and $resolveRouteAt -gt $restoreTargetAt -and $quarantineRecovery -match 'supply_departure_feasible\(runtime\)') 'quarantine_recovery_restores_target_before_supply_route'
Expect ($quarantineRecovery -match 'RECOVERY_FARM_RULES_INVALID') 'quarantine_recovery_invalid_rules_fail_closed'

# 1. ON_TARGET_RESTORE: normal farm activation remains the first restore path.
$farmRestore = [regex]::Match($attach, 'if \(runtime\.record\.agent_mode == "AUTO_FARM"\)[\s\S]*?\r?\n\t}\r?\n\tif \(runtime\.record\.agent_mode == "NAVIGATING"\)').Value
Expect ($farmRestore -match 'activate_farm_runtime\(runtime, runtime\.record\.target_rules, true\)') 'on_target_restore_uses_normal_farm_restore'
Expect ($farmRestore -match 'if \(activate_farm_runtime[\s\S]*?return true;') 'on_target_restore_returns_active'
Expect ($farmRestore -match 'AUTO_FARM_RESTORE_INVALID') 'invalid_farm_intent_has_explicit_reason'

# 2. OFF_TARGET_VALID_INTENT: defer preserves the objective and avoids quarantine.
Expect ($farmRestore -match 'runtime\.record\.target_map\.empty\(\) \|\| restored_target_map != runtime\.record\.target_map') 'off_target_compares_persisted_target'
Expect ($farmRestore -match 'persistent_agent_state_defer_farm\(runtime\.record\)') 'off_target_uses_defer_transition'
Expect ($farmRestore -match 'runtime\.farm_active = false;[\s\S]*runtime\.supply_active = false;') 'off_target_holds_farm_idle'
Expect ($farmRestore -match 'AUTO_FARM_RESTORE_DEFERRED') 'off_target_emits_deferred_marker'
$deferBlock = [regex]::Match($farmRestore, 'if \(!persistent_agent_state_defer_farm[\s\S]*?\n\t\treturn true;').Value
Expect ($deferBlock -notmatch 'quarantine\(runtime, "AUTO_FARM_RESTORE_INVALID"\)') 'off_target_defer_block_no_invalid_quarantine'
Expect ($defer -match '`agent_mode`=''PERSISTENT_IDLE''' -and $defer -notmatch '`target_map`\s*=|`target_rules`\s*=') 'defer_preserves_target_fields'

# 3. INVALID / MISSING INTENT: malformed or mismatched intent is explicit safe failure.
Expect ($farmRestore -match 'nlohmann::json::parse\(runtime\.record\.target_rules\)') 'invalid_intent_parse_is_explicit'
Expect ($farmRestore -match 'quarantine\(runtime, "AUTO_FARM_RESTORE_INVALID"\)') 'invalid_intent_quarantines_with_reason'
Expect ($farmRestore -match 'runtime\.record\.target_map\.empty\(\) \|\| restored_target_map != runtime\.record\.target_map') 'invalid_intent_never_rewrites_target'

# 4. NAVIGATION_MODE: navigation restore remains a separate branch.
Expect ($attach -match 'if \(runtime\.record\.agent_mode == "NAVIGATING"\)') 'navigation_restore_branch_present'
Expect ($attach -match 'activate_navigation_runtime\(runtime, runtime\.record\.target_rules, true\)') 'navigation_restore_path_unchanged'
Expect ($attach -match 'NAVIGATION_RESTORE_INVALID') 'navigation_invalid_reason_unchanged'

# 5. STOPPED_FARM: ordinary Stop clears rules; supply Stop keeps a cancellation tombstone.
Expect ($stop.Contains('`target_map`=NULL,`target_rules`=%s')) 'stopped_farm_clears_target_map'
Expect ($stop.Contains('cancelled_rules.empty() ? "NULL"')) 'ordinary_stop_clears_target_rules'
Expect ($pa -match 'persistent_agent_state_stop_farm\(command, record, result,\s*cancelled_rules\)' -and
    $attach -match 'if \(m1_settle_cancelled_farm\(runtime\)\)[\s\S]*?if \(runtime\.record\.agent_mode == "PERSISTENT_IDLE"') 'cancelled_supply_stop_survives_restart'
Expect ($stop -match '`agent_mode`=''PERSISTENT_IDLE''') 'stopped_farm_returns_idle'
Expect ($pa -match 'runtime\.supply_route_out\.clear\(\);[\s\S]*runtime\.supply_route_back\.clear\(\);') 'stopped_farm_clears_supply_routes'

# D/S/R source integrity required by the production baseline lock.
$dMarkers = @(
    'supply_route_out', 'supply_route_back', 'slice_supply_route_to_current',
    'farm_map_has_map_exit', 'MAP_EXIT_PORTAL', 'HUNT_RELOC_MAP_EXIT'
)
foreach ($marker in $dMarkers) { Expect ($pa.Contains($marker)) "source_D_$marker" }

$sMarkers = @('FARM_SESSION_STARTED', 'FARM_SESSION_STOPPED', 'PLAYER_DEATH')
foreach ($marker in $sMarkers) { Expect ($pa.Contains($marker)) "source_S_$marker" }

$rMarkers = @('persistent_agent_state_defer_farm', 'AUTO_FARM_RESTORE_DEFERRED', 'target_map', 'target_rules')
foreach ($marker in $rMarkers) { Expect ($pa.Contains($marker) -or $state.Contains($marker)) "source_R_$marker" }

# OPENKORE compatibility ownership states remain part of the migration contract;
# the production runtime dependency check therefore targets process/executor
# coupling rather than those persisted compatibility labels.
Expect ($pa -notmatch '(?i)openkore\.exe|start[_-]?openkore|openkore\s*process') 'openkore_runtime_dependency_absent'
Expect ($state -notmatch '(?i)openkore\.exe|start[_-]?openkore|openkore\s*process') 'openkore_state_dependency_absent'

if ($script:Failures -ne 0) {
    Write-Output "PA_RESTART_RESTORE_FAIL $($script:Failures)/$($script:Checks)"
    exit 1
}

Write-Output "PA_RESTART_RESTORE_PASS checks=$($script:Checks)"
exit 0
