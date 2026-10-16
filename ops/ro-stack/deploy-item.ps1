# Single-item dashboard deploy worker (G8L-154). Run detached; one item at a time; never overlap another deploy.
# Copies one whole staged file over prod, restarts the dashboard via restart-dashboard.ps1, checks, and rolls back on failure.
# G8L-154 fix (2026-10-16): the 07:48 G8L-112 itemA worker stopped silently after "copied" and never reached restart.
#  - ROOT CAUSE: the old helper was named `RD`, but `rd` is a built-in alias of Remove-Item and aliases win over
#    functions, so `RD` ran Remove-Item with no -Path, which prompts for input and hangs forever in a hidden window.
#    The helper is now Invoke-DashRestart;
#  - every step is logged BEFORE it runs, so a stall shows the exact step;
#  - restart-dashboard.ps1 runs via Start-Process + WaitForExit with file redirection instead of a captured pipe
#    (a pipe read can block on handles inherited by the restarted node process), with a hard timeout;
#  - result.txt is always written (finally), so a dead worker is distinguishable from a running one;
#  - review r1: no rollback when nothing was copied (PROD_CHANGED), a restart timeout never starts a second restart,
#    logging can't block rollback/result, rollback only counts as done when restart AND check pass, rollout flag is parsed as JSON;
#  - review r2: restart counts only with exit 0 AND first line ok=True; health needs body ok=true; rollout rule matches StateSseRollout
#    (r3: empty/null config = disabled, only boolean false disables).
param([Parameter(Mandatory)][string]$RunDir, [Parameter(Mandatory)][string]$Rel,
      [Parameter(Mandatory)][string]$StageHash, [Parameter(Mandatory)][string]$BackupHash,
      [string]$Root='C:\Users\Administrator\ghost-island-production\ro-stack',
      [string]$RestartScript='E:\codex-task-data\dash-restart\restart-dashboard.ps1',
      [int]$RestartTimeoutSec=180)
$ErrorActionPreference='Stop'; $D=$RunDir; $T=Join-Path $Root $Rel; $n=Split-Path $Rel -Leaf
$script:result = 'WORKER_EXITED_EARLY'
function Log($m){ try { "$((Get-Date).ToString('HH:mm:ss.fff')) $m" | Add-Content -Encoding UTF8 "$D\worker.log" } catch {} }
# Returns 'OK', 'FAIL' (helper exited non-zero) or 'TIMEOUT' (helper still running; never killed, never overlapped).
function Invoke-DashRestart($tag) {
  Log "restart begin ($tag)"
  $p = Start-Process powershell.exe -WindowStyle Hidden -PassThru `
        -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$RestartScript`"") `
        -RedirectStandardOutput "$D\restart-$tag.out.log" -RedirectStandardError "$D\restart-$tag.err.log"
  $null = $p.Handle  # cache handle so ExitCode is available
  if (-not $p.WaitForExit($RestartTimeoutSec * 1000)) { Log "restart TIMEOUT after ${RestartTimeoutSec}s pid=$($p.Id) (left running, not killed)"; return 'TIMEOUT' }
  $first = Get-Content "$D\restart-$tag.out.log" -TotalCount 1 -EA 0
  Log "restart exit=$($p.ExitCode) $first"
  # restart-dashboard.ps1 exits 0 even when it prints ok=False, so both must hold.
  if ($p.ExitCode -eq 0 -and "$first" -match '^ok=True\b') { return 'OK' } else { return 'FAIL' }
}
function Check {
  Start-Sleep 6; Log 'check begin'
  $u=(Get-NetUDPEndpoint -LocalPort 39111 -EA 0 | Select-Object -First 1).OwningProcess; $nm=if($u){(Get-Process -Id $u -EA 0).Name}else{$null}
  # /api/health answers 200 {"ok":false} when services are down, so require ok === true.
  $h=0; $ok=$false; try { $w=Invoke-WebRequest http://127.0.0.1:8788/api/health -UseBasicParsing -TimeoutSec 5; $h=$w.StatusCode; $ok=(($w.Content | ConvertFrom-Json).ok -eq $true) } catch {}
  # Same rule as StateSseRollout.settings(): missing file = enabled, unreadable/invalid = disabled, else enabled !== false.
  $rf=Join-Path $Root '.local\ro-stack\dashboard\state-sse-rollout.json'; $on=$true
  # JSON.parse failure (empty/whitespace/invalid) or null -> disabled; only boolean false disables.
  if (Test-Path -LiteralPath $rf) { try {
      $raw = Get-Content -LiteralPath $rf -Raw
      if ([string]::IsNullOrWhiteSpace($raw)) { $on=$false } else {
        $cfg = $raw | ConvertFrom-Json
        if ($null -eq $cfg) { $on=$false } else { $v = $cfg.enabled; $on = -not ($v -is [bool] -and -not $v) } }
  } catch { $on=$false } }
  Log "udp39111=$u($nm) health=$h ok=$ok rolloutEnabled=$on"; return ($nm -eq 'node' -and $h -eq 200 -and $ok -and $on)
}
$copied = $false
try {
  Log "worker start pid=$PID rel=$Rel"
  Log 'hash prod'; if((Get-FileHash $T).Hash -ne $BackupHash){ $script:result='PROD_CHANGED (nothing copied, no rollback, no restart)'; return }
  Log 'copy'; $copied = $true; Copy-Item "$D\stage\$n" $T -Force; $h=(Get-FileHash $T).Hash; Log "copied $h"; if($h -ne $StageHash){throw 'HASH_FAIL'}
  $r = Invoke-DashRestart 'deploy'
  if ($r -eq 'TIMEOUT') { $script:result='RESTART_TIMEOUT (staged file in place, restart still running; no rollback started to avoid overlap)'; return }
  if ($r -ne 'OK') { throw 'RESTART_FAIL' }
  if(-not (Check)){throw 'CHECK_FAIL'}
  $script:result = 'PASS'
} catch {
  $err=$_.Exception.Message; Log "ERROR $err"
  if (-not $copied) { $script:result="FAILED_BEFORE_COPY err=$err (no rollback)" }
  else {
    try {
      Log 'rollback copy'; Copy-Item "$D\backup\$n" $T -Force
      $rr = Invoke-DashRestart 'rollback'
      if ($rr -eq 'TIMEOUT') { $script:result="ROLLBACK_RESTART_TIMEOUT err=$err (backup in place, restart still running)" }
      elseif ($rr -eq 'OK' -and (Check)) { $script:result="ROLLED_BACK err=$err" }
      else { $script:result="ROLLBACK_FAILED restart=$rr err=$err" }
    } catch { $script:result="ROLLBACK_FAILED err=$err rb=$($_.Exception.Message)" }
  }
} finally {
  Log "result $script:result"
  try { $script:result | Set-Content -Encoding UTF8 "$D\result.txt" } catch { try { [IO.File]::WriteAllText("$D\result.txt", $script:result) } catch {} }
}
