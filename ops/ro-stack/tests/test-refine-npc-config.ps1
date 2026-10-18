[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$scriptRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$launcherPath = Join-Path $scriptRoot 'ro-stack.ps1'
$configPath = Join-Path $scriptRoot 'stack.config.psd1'
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($launcherPath, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count) { throw 'LAUNCHER_PARSE_FAILED' }
$checks = [Collections.Generic.List[string]]::new()
function Check([bool]$Condition, [string]$Name) {
  if (-not $Condition) { throw "FAIL:$Name" }
  $checks.Add($Name)
}
# Evaluate only the launcher's existing trusted, script-relative config import.
# Do not dot-source the launcher or invoke Start-Stack, guard, services or Native.
$import = @($ast.EndBlock.Statements | Where-Object {
  $_ -is [System.Management.Automation.Language.AssignmentStatementAst] -and $_.Left.Extent.Text -eq '$config'
})
Check ($import.Count -eq 1 -and $import[0].Extent.Text.Contains("Join-Path `$scriptRoot 'stack.config.psd1'")) 'trusted-script-relative-config-import'
Invoke-Expression $import[0].Extent.Text
$trustedConfig = $config
$expectedNpcs = @('Tool Dealer#Extended_Prt','Tool Dealer#Extended_Prt1','Tool Dealer#Extended_Gef',
  'Tool Dealer#iz','Tool Dealer#pay3','Tool Dealer#Extended_Alb2','Tool Dealer#Extended_Cmd','Tool Dealer#Extended_Alde',
  'kaf_prontera2','kaf_geffen','Kafra Employee#iz','kaf_payon','kaf_alberta2','kaf_comodo','kaf_aldebaran','Hollgrehenn',
  'G8L_HubMerchant','G8L_HubRefine','#G8L_HubStorage','G8L_HubCardSynth','G8L_HubJobChange','G8L_HubAuction')
$expectedMaps = @('prt_fild05','prt_in','geffen_in','izlude_in','payon','alberta_in','cmd_in01','aldeba_in',
  'prontera','geffen','izlude','alberta','comodo','aldebaran','g8l_hub')
Check (($config.PersistentAgentServiceNpcAllowlist -join '|') -ceq ($expectedNpcs -join '|')) 'service-set-includes-Auction-with-existing-order-preserved'
Check (($config.PersistentAgentRefineNpcAllowlist -join '|') -ceq 'Hollgrehenn|G8L_HubRefine') 'refine-set-preserved'
Check (($config.PersistentAgentServiceMapAllowlist -join '|') -ceq ($expectedMaps -join '|')) 'service-maps-unchanged-prt_in-admitted'
Check ($config.PersistentAgentServiceEnabled -eq $true -and $config.PersistentAgentServiceItemAllowlist -contains 501 -and
  @($config.PersistentAgentServiceDestinationAllowlist).Count -eq 0 -and $config.PersistentAgentNpcEnabled -eq $false) 'unrelated-service-admission-unchanged'

$start = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Start-Stack' }, $true)
$loop = $start.Find({ param($node) $node -is [System.Management.Automation.Language.ForEachStatementAst] -and $node.Variable.Extent.Text -eq '$server' }, $true)
$capture = @($loop.Body.Statements | Where-Object {
  $_ -is [System.Management.Automation.Language.AssignmentStatementAst] -and $_.Left.Extent.Text -like '$previousAgent*'
})
$mapSetup = @($loop.Body.Statements | Where-Object {
  $_ -is [System.Management.Automation.Language.IfStatementAst] -and $_.Clauses[0].Item1.Extent.Text.Contains('$server.name')
})
$launch = @($loop.Body.Statements | Where-Object { $_ -is [System.Management.Automation.Language.TryStatementAst] -and $_.Extent.Text.Contains('Start-Process') })
Check ($mapSetup.Count -eq 1 -and $launch.Count -eq 1 -and $capture.Count -gt 0) 'exact-launch-environment-seam-extracted'
$captureText = ($capture | ForEach-Object { $_.Extent.Text }) -join "`n"
Check ($captureText.Contains('$previousAgentRefineNpcs = $env:PERSISTENT_AGENT_REFINE_NPCS') -and
  $launch[0].Finally.Extent.Text.Contains('Env:PERSISTENT_AGENT_REFINE_NPCS')) 'refine-environment-save-and-finally-restore'

$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('refine-config-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixtureRoot | Out-Null
$probe = Join-Path $fixtureRoot 'environment-probe.ps1'
[IO.File]::WriteAllText($probe, @'
[ordered]@{
  service_npcs = $env:PERSISTENT_AGENT_SERVICE_NPCS
  refine_npcs = $env:PERSISTENT_AGENT_REFINE_NPCS
  service_maps = $env:PERSISTENT_AGENT_SERVICE_MAPS
} | ConvertTo-Json -Compress
'@)
$shell = (Get-Process -Id $PID).Path
$rathenaRoot = $fixtureRoot
$path = Join-Path $fixtureRoot 'never-start-map-server.exe'
$out = Join-Path $fixtureRoot 'unused.out'
$err = Join-Path $fixtureRoot 'unused.err'
function Start-Process {
  param($FilePath, $WorkingDirectory, $WindowStyle, $RedirectStandardOutput, $RedirectStandardError, [switch]$PassThru)
  if ($FilePath -ne $path -or $WorkingDirectory -ne $fixtureRoot -or $WindowStyle -ne 'Hidden') { throw 'UNEXPECTED_LAUNCH_TARGET' }
  if ($script:failLaunch) { throw 'ISOLATED_START_FAILURE' }
  # Real child environment inheritance, with a tiny PS probe instead of any
  # game executable. Only these three non-secret allowlists are returned.
  $raw = & $shell -NoProfile -File $probe
  if ($LASTEXITCODE -ne 0) { throw 'ENVIRONMENT_PROBE_FAILED' }
  $script:observed = $raw | ConvertFrom-Json
  return [pscustomobject]@{ Id = 1 }
}
# G8L-211 I-41: the launcher now creates the map through Invoke-MapGuardedLaunch. This stand-in runs only the -Spawn block (the real
# child environment inheritance this test is about) and returns the shape the launcher reads; the guard itself is covered by
# test-itemdb-guard-ro-stack.ps1.
function Invoke-MapGuardedLaunch {
  param([scriptblock]$Spawn, $Runtime, $RathenaRoot, $ExePath, $StdoutPath, $StderrPath, $ProjectRoot, [scriptblock]$OnCreated, [scriptblock]$OnValidated)
  return [pscustomobject]@{ process = (& $Spawn) }
}
$priorRefine = [Environment]::GetEnvironmentVariable('PERSISTENT_AGENT_REFINE_NPCS', 'Process')
try {
  foreach ($case in @('unset','inherited','start-failure','missing-key','empty-list')) {
    $config = $trustedConfig.Clone()
    $env:PERSISTENT_AGENT_REFINE_NPCS = 'Untrusted Ambient NPC'
    if ($case -eq 'unset') { Remove-Item Env:PERSISTENT_AGENT_REFINE_NPCS -ErrorAction SilentlyContinue }
    if ($case -eq 'missing-key') { $config.Remove('PersistentAgentRefineNpcAllowlist') }
    if ($case -eq 'empty-list') { $config.PersistentAgentRefineNpcAllowlist = @() }
    $expectedPrior = [Environment]::GetEnvironmentVariable('PERSISTENT_AGENT_REFINE_NPCS', 'Process')
    $priorService = $env:PERSISTENT_AGENT_SERVICE_NPCS
    $priorMaps = $env:PERSISTENT_AGENT_SERVICE_MAPS
    $server = @{ name = 'map' }
    $script:observed = $null
    $script:failLaunch = $case -eq 'start-failure'
    Invoke-Expression $captureText
    Invoke-Expression $mapSetup[0].Extent.Text
    $failure = $null
    try { Invoke-Expression $launch[0].Extent.Text } catch { $failure = $_.Exception.Message }
    if ($script:failLaunch) { Check ($failure -eq 'ISOLATED_START_FAILURE') "$case-observed" }
    else {
      Check ($null -eq $failure) "$case-child-started"
      $expectedRefine = if ($case -in @('missing-key','empty-list')) { '' } else { 'Hollgrehenn,G8L_HubRefine' }
      Check ([string]$script:observed.refine_npcs -ceq $expectedRefine) "$case-exact-child-refine-no-ambient-fallback"
      Check ($script:observed.service_npcs -ceq ($expectedNpcs -join ',') -and
        $script:observed.service_maps -ceq ($expectedMaps -join ',')) "$case-general-service-gates-preserved"
    }
    Check ([Environment]::GetEnvironmentVariable('PERSISTENT_AGENT_REFINE_NPCS', 'Process') -ceq $expectedPrior) "$case-refine-parent-restored"
    Check ($env:PERSISTENT_AGENT_SERVICE_NPCS -ceq $priorService -and $env:PERSISTENT_AGENT_SERVICE_MAPS -ceq $priorMaps) "$case-service-parent-restored"
  }
} finally {
  if ($null -eq $priorRefine) { Remove-Item Env:PERSISTENT_AGENT_REFINE_NPCS -ErrorAction SilentlyContinue }
  else { $env:PERSISTENT_AGENT_REFINE_NPCS = $priorRefine }
}
[ordered]@{ result = 'PASS'; checks = $checks.Count; cases = $checks.ToArray();
  powershell_version = $PSVersionTable.PSVersion.ToString(); config_sha256 = (Get-FileHash -LiteralPath $configPath).Hash;
  launcher_sha256 = (Get-FileHash -LiteralPath $launcherPath).Hash; fixture = $fixtureRoot;
  native_started = $false; production_touched = $false; evidence = 'SOURCE_CONFIG_AND_REAL_POWERSHELL_CHILD_ENVIRONMENT' } | ConvertTo-Json -Depth 4
