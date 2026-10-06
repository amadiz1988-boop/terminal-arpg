# Focused, isolated presentation tests. No service, bridge, runner or Production reads.
[CmdletBinding()]
param([string]$EvidenceRoot = '')
$ErrorActionPreference = 'Stop'
$manager = Join-Path (Split-Path $PSScriptRoot -Parent) 'server-manager'
Import-Module (Join-Path $manager 'RoServerManager.Observability.psm1') -Force -DisableNameChecking
$script:checks = 0
function Check([string]$Name, [bool]$Condition) {
  if (-not $Condition) { throw ('FAIL ' + $Name) }
  $script:checks++; Write-Output ('PASS ' + $Name)
}
function Sample([int]$Complete = 2) {
  $ids = @('admission', 'seal', 'apply', 'health', 'acceptance', 'finalize')
  $phases = for ($i = 0; $i -lt $ids.Count; $i++) {
    $s = 'NOT_PROVEN'; if ($i -lt $Complete) { $s = 'HASH_BOUND_COMPLETE' }
    [pscustomobject]@{ id = $ids[$i]; status = $s }
  }
  return [pscustomobject]@{ observed_at = [datetimeoffset]::UtcNow.ToString('o'); errors = @(); phases = $phases; runners = @(); anchors = [pscustomobject]@{}; product_drift = 'CLOSED'; product_success = $false
    transaction = [pscustomobject]@{ id = 'G104_PROGRESS_FIXTURE'; status = 'APPLYING'; revision = 2; fence = 1; owner = 'FIXTURE'; lease_present = $true; pending_present = $true; recovery_required = $false; terminal_prefix = 0 }
    last_successful_product = [pscustomobject]@{ id = 'OLD'; verified = $true; receipt = $null }
  }
}
function View($Data) { ConvertTo-RsmDeploymentView ([pscustomobject]@{ Ok = $true; Data = $Data }) }
$d = Sample; $rows = @(Get-RsmDeploymentProgress $d)
Check '2 of 6 = 33 percent; seven transaction/phase rows' ($rows.Count -eq 7 -and $rows[0].Percent -eq 33 -and $rows[1].Percent -eq 100 -and $rows[3].Percent -eq 0)
Check 'zero completed remains zero' ((Get-RsmDeploymentProgress (Sample 0))[0].Percent -eq 0)
$d = Sample 3; Check 'three phases = 50 percent' ((Get-RsmDeploymentProgress $d)[0].Percent -eq 50)
$d.transaction.status = 'FAILED'; $d.transaction.recovery_required = $true
$rows = @(Get-RsmDeploymentProgress $d)
Check 'failure preserves observed progress and recovery label' ($rows[0].Percent -eq 50 -and $rows[0].Detail -match 'FAILED' -and $rows[0].Detail -match '復原')
$d = Sample 6; Check 'all phase flags without final receipt cannot produce 100' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d.transaction.status = 'FINALIZED'; $d.transaction.terminal_prefix = 7; $d.transaction.lease_present = $false; $d.transaction.pending_present = $false
$d.last_successful_product.id = $d.transaction.id; $d.product_success = $true
Check 'closed same transaction receipt produces 100' ((Get-RsmDeploymentProgress $d)[0].Percent -eq 100)
$d.transaction.pending_present = $true
Check 'pending closure cannot produce 100' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d = Sample; $d.phases[1].id = 'admission'
Check 'duplicate/missing phase denominator rejected' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d = Sample; $d.phases[1].status = 'PASS'
Check 'unverified status cannot count as complete' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d = Sample; $d.errors = @('PHASE_REFERENCE_CHANGED')
Check 'evidence errors clear numeric progress' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d = Sample; $d.observed_at = [datetimeoffset]::UtcNow.AddMinutes(-1).ToString('o')
Check 'stale snapshot has no current percentage' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d.observed_at = [datetimeoffset]::UtcNow.AddMinutes(1).ToString('o')
Check 'future snapshot has no current percentage' ($null -eq (Get-RsmDeploymentProgress $d)[0].Percent)
$d = Sample; $d.runners = @([pscustomobject]@{ run_id = 'running'; status = 'RUNNING' }, [pscustomobject]@{ run_id = 'ok'; status = 'EXITED'; exit_code = 0 }, [pscustomobject]@{ run_id = 'failed'; status = 'EXITED'; exit_code = 1 }, [pscustomobject]@{ run_id = 'interrupted'; status = 'INTERRUPTED' })
$rows = @(Get-RsmDeploymentProgress $d)
Check 'each runner has its own row' ($rows.Count -eq 11)
Check 'running without denominator never invents percentage' ($null -eq $rows[7].Percent -and $rows[7].Detail -match '步驟總數')
Check 'exit zero is only runner completion' ($rows[8].Percent -eq 100 -and $rows[0].Percent -eq 33 -and $rows[8].Detail -match '另見交易')
Check 'failure/interruption never show complete' ($null -eq $rows[9].Percent -and $null -eq $rows[10].Percent)
$v = View $d; Check 'existing view carries new progress rows' ($v.ProgressRows.Count -eq 11 -and $v.Level -eq 'RUNNING')
$bad = ConvertTo-RsmDeploymentView ([pscustomobject]@{ Ok = $false; Error = 'READ_ERROR' })
Check 'read failure discards prior numeric progress' ($bad.Level -eq 'UNKNOWN' -and $null -eq $bad.ProgressRows[0].Percent)

# Compile and render the actual E-tab controls and Show-Deployment function in
# an isolated form. Do not execute the app initialization, timers or control actions.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$source = Get-Content -LiteralPath (Join-Path $manager 'RoServerManager.ps1') -Raw -Encoding UTF8
$tokens = $null; $parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput($source, [ref]$tokens, [ref]$parseErrors)
Check 'GUI source parses' ($parseErrors.Count -eq 0)
foreach ($name in @('New-Label', 'New-Grid', 'New-ConsoleBox', 'Show-Deployment', 'Update-DeploymentProgressFreshness')) {
  $fn = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true) | Where-Object Name -eq $name | Select-Object -First 1
  . ([scriptblock]::Create($fn.Extent.Text))
}
$colorsStart = $source.IndexOf('$C = @{'); $colorsEnd = $source.IndexOf('$stateText = @{')
. ([scriptblock]::Create($source.Substring($colorsStart, $colorsEnd - $colorsStart)))
$form = New-Object System.Windows.Forms.Form
$form.Text = 'G104 progress UI / ISOLATED FIXTURE'; $form.Font = $fontUi; $form.BackColor = $C.Bg; $form.ForeColor = $C.Text
$form.StartPosition = 'Manual'; $form.Location = New-Object System.Drawing.Point(-32000, -32000); $form.ShowInTaskbar = $false
$tabDeploy = New-Object System.Windows.Forms.Panel; $tabDeploy.Dock = 'Fill'; $form.Controls.Add($tabDeploy)
try {
  $start = $source.IndexOf('# ---- E. Deployment monitor'); $end = $source.IndexOf('# ---- F. Backup.')
  . ([scriptblock]::Create($source.Substring($start, $end - $start)))
  foreach ($width in @(1024, 920)) {
    $form.ClientSize = New-Object System.Drawing.Size($width, 680)
    Show-Deployment (View $d); $form.Show(); [System.Windows.Forms.Application]::DoEvents(); $form.PerformLayout(); $tabDeploy.PerformLayout(); $deployLayout.PerformLayout()
    $grid = $deployProgressHost.Controls[0]; $grid.PerformLayout()
    $bars = @($grid.Controls | Where-Object { $_ -is [System.Windows.Forms.ProgressBar] })
    Check ('native progress values at width ' + $width) ($bars.Count -eq 11 -and $bars[0].Value -eq 33 -and -not $bars[7].Enabled -and $bars[8].Value -eq 100)
    Check ('progress panel fits width ' + $width) ($grid.Width -le $deployProgressHost.ClientSize.Width -and $bars[0].Width -gt 50)
    if ($EvidenceRoot) {
      $bitmap = New-Object System.Drawing.Bitmap($form.Width, $form.Height)
      try { $form.DrawToBitmap($bitmap, (New-Object System.Drawing.Rectangle(0, 0, $form.Width, $form.Height))); $bitmap.Save((Join-Path $EvidenceRoot ('progress-' + $width + '.png'))) } finally { $bitmap.Dispose() }
    }
  }
  $script:refreshCalls = 0
  $btnDeployRefresh.Add_Click({ $script:refreshCalls++; Show-Deployment (View (Sample 3)) })
  # Invoke the actual control's Click event without running the live reader.
  $clickMethod = [System.Windows.Forms.Button].GetMethod('OnClick', [Reflection.BindingFlags]'Instance,NonPublic')
  [void]$clickMethod.Invoke($btnDeployRefresh, @([EventArgs]::Empty))
  Check 'refresh replaces controls with updated 50 percent' ($script:refreshCalls -eq 1 -and $deployProgressHost.Controls.Count -eq 1 -and $deployProgressHost.Controls[0].Controls['Progress-transaction'].Value -eq 50)
  $script:DeploymentView.ProgressObservedAt = [datetimeoffset]::UtcNow.AddSeconds(-31).ToString('o')
  Update-DeploymentProgressFreshness
  Check 'stalled reader expiry clears displayed percentage without another read' (-not $deployProgressHost.Controls[0].Controls['Progress-transaction'].Enabled -and $deployHeadline.Text -match '過期')
  Show-Deployment (View $d)
  Show-Deployment $bad
  Check 'read failure removes old displayed progress' (-not $deployProgressHost.Controls[0].Controls['Progress-transaction'].Enabled -and $deployProgressHost.Controls[0].Controls['Progress-transaction'].Value -eq 0)
} finally {
  $form.Dispose()
  foreach ($font in @($fontUi, $fontBold, $fontTitle, $fontBanner, $fontMono)) { $font.Dispose() }
}
Write-Output ('RESULT = PASS; CHECKS = ' + $script:checks + '; EVIDENCE = ISOLATED_NATIVE_CONTROLS; PRODUCTION_TOUCHED = NO')
