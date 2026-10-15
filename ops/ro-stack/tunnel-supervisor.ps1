[CmdletBinding()]
param()
# CLOUDFLARE TUNNEL SUPERVISOR. Ensures the two canonical tunnels exist and point
# at the canonical Dashboard (127.0.0.1:8788). Does NOT change Cloudflare
# Access/DNS, does NOT touch RO, does NOT touch A/B fixtures.
$ErrorActionPreference = 'SilentlyContinue'
$cloudflared = 'C:\Users\Administrator\AppData\Local\Microsoft\WinGet\Links\cloudflared.exe'
$credDir = 'C:\Users\Administrator\.cloudflared'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$log = Join-Path $projectRoot '.local\ro-stack\tunnel-supervisor.log'
function Log([string]$m) { try { Add-Content -LiteralPath $log -Encoding utf8 -Value ("{0} {1}" -f ([DateTimeOffset]::UtcNow.ToString('o')), $m) } catch {} }
$want = @(
  @{ tunnel = '03a490ed-2cf9-4329-94f8-0005f812b142'; cred = '03a490ed-2cf9-4329-94f8-0005f812b142.json' },
  @{ tunnel = '7d853a9a-683d-4eac-b5cc-4451d666d5d8'; cred = '7d853a9a-683d-4eac-b5cc-4451d666d5d8.json' }
)
$procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'cloudflared' -and $_.CommandLine })
foreach ($w in $want) {
  $alive = @($procs | Where-Object { $_.CommandLine -match $w.tunnel }).Count -gt 0
  if (-not $alive) {
    Log "recover: starting tunnel $($w.tunnel) -> http://127.0.0.1:8788"
    # Launch cloudflared DIRECTLY — no cmd.exe / no visible console parent.
    try {
      $logFile = Join-Path $projectRoot (".local\ro-stack\tunnel-" + $w.tunnel + ".log")
      Start-Process -FilePath $cloudflared -ArgumentList @(
        'tunnel', '--no-autoupdate', '--logfile', $logFile, 'run',
        '--credentials-file', (Join-Path $credDir $w.cred),
        '--url', 'http://127.0.0.1:8788', $w.tunnel
      ) -WorkingDirectory $PSScriptRoot -WindowStyle Hidden | Out-Null
    } catch { Log "start failed: $($_.Exception.Message)" }
  }
}
