# Single-item dashboard deploy worker (G8L-154). Run detached; one item at a time; never overlap another deploy.
# Copies one whole staged file over prod, restarts the dashboard via restart-dashboard.ps1, checks, and rolls back on failure.
# G8L-154 fix (2026-10-16): the 07:48 G8L-112 itemA worker stopped silently after "copied" and never reached restart.
#  - ROOT CAUSE: the old helper was named `RD`, but `rd` is a built-in alias of Remove-Item and aliases win over
#    functions, so `RD` ran Remove-Item with no -Path, which prompts for input and hangs forever in a hidden window.
#    The helper is now Invoke-DashRestart;
#  - every step is logged BEFORE it runs, so a stall shows the exact step;
#  - restart-dashboard.ps1 runs via Start-Process + WaitForExit with file redirection instead of a captured pipe
#    (a pipe read can block on handles inherited by the restarted node process), with a hard timeout;
#  - result.txt is always written (finally), so a dead worker is distinguishable from a running one.
param([Parameter(Mandatory)][string]$RunDir, [Parameter(Mandatory)][string]$Rel,
      [Parameter(Mandatory)][string]$StageHash, [Parameter(Mandatory)][string]$BackupHash,
      [string]$Root='C:\Users\Administrator\ghost-island-production\ro-stack',
      [string]$RestartScript='E:\codex-task-data\dash-restart\restart-dashboard.ps1',
      [int]$RestartTimeoutSec=180)
$ErrorActionPreference='Stop'; $D=$RunDir; $T=Join-Path $Root $Rel; $n=Split-Path $Rel -Leaf
$script:result = 'WORKER_EXITED_EARLY'
function Log($m){ "$((Get-Date).ToString('HH:mm:ss.fff')) $m" | Add-Content -Encoding UTF8 "$D\worker.log" }
function Invoke-DashRestart($tag) {
  Log "restart begin ($tag)"
  $p = Start-Process powershell.exe -WindowStyle Hidden -PassThru `
        -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',"`"$RestartScript`"") `
        -RedirectStandardOutput "$D\restart-$tag.out.log" -RedirectStandardError "$D\restart-$tag.err.log"
  $null = $p.Handle  # cache handle so ExitCode is available
  if (-not $p.WaitForExit($RestartTimeoutSec * 1000)) { Log "restart TIMEOUT after ${RestartTimeoutSec}s pid=$($p.Id) (left running, not killed)"; return $false }
  Log "restart exit=$($p.ExitCode) $((Get-Content "$D\restart-$tag.out.log" -TotalCount 1 -EA 0))"; return ($p.ExitCode -eq 0)
}
function Check {
  Start-Sleep 6; Log 'check begin'
  $u=(Get-NetUDPEndpoint -LocalPort 39111 -EA 0).OwningProcess; $nm=(Get-Process -Id $u -EA 0).Name
  $h=try{(Invoke-WebRequest http://127.0.0.1:8788/api/health -UseBasicParsing -TimeoutSec 5).StatusCode}catch{0}
  $f=Get-Content (Join-Path $Root '.local\ro-stack\dashboard\state-sse-rollout.json') -Raw -EA 0
  Log "udp39111=$u($nm) health=$h rollout=$f"; return ($nm -eq 'node' -and $h -eq 200 -and $f -match '"enabled":true')
}
Log "worker start pid=$PID rel=$Rel"
try {
  Log 'hash prod'; if((Get-FileHash $T).Hash -ne $BackupHash){throw 'PROD_CHANGED'}
  Log 'copy'; Copy-Item "$D\stage\$n" $T -Force; $h=(Get-FileHash $T).Hash; Log "copied $h"; if($h -ne $StageHash){throw 'HASH_FAIL'}
  if(-not (Invoke-DashRestart 'deploy')){throw 'RESTART_FAIL'}
  if(-not (Check)){throw 'CHECK_FAIL'}
  $script:result = 'PASS'
} catch {
  $err=$_.Exception.Message; Log "ERROR $err -> rollback"
  try { Copy-Item "$D\backup\$n" $T -Force; [void](Invoke-DashRestart 'rollback'); $c=Check; $script:result="ROLLED_BACK check=$c err=$err" }
  catch { $script:result="ROLLBACK_FAILED err=$err rb=$($_.Exception.Message)" }
} finally { Log "result $script:result"; $script:result | Set-Content -Encoding UTF8 "$D\result.txt" }
