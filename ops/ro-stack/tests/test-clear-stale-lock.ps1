# G8L-218: clear-stale-lock action, temp dirs only (script copied into a temp project tree).
$ErrorActionPreference = 'Stop'
$srcDir = Split-Path $PSScriptRoot -Parent
$temp = Join-Path ([IO.Path]::GetTempPath()) ("g218-" + [guid]::NewGuid().ToString('N'))
$stackDir = Join-Path $temp 'ops\ro-stack'
$lockDir = Join-Path $temp '.local\ro-stack'
$lock = Join-Path $lockDir 'lifecycle.lock'
$cases = New-Object System.Collections.Generic.List[string]
$failures = New-Object System.Collections.Generic.List[string]
try {
  New-Item -ItemType Directory -Force -Path $stackDir, $lockDir | Out-Null
  Copy-Item (Join-Path $srcDir 'ro-stack.ps1'), (Join-Path $srcDir 'stack.config.psd1') $stackDir
  $script = Join-Path $stackDir 'ro-stack.ps1'
  function Invoke-Clear {
    $out = & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $script clear-stale-lock
    $json = ($out | Where-Object { $_ -like '{*' } | Select-Object -Last 1) | ConvertFrom-Json
    [pscustomobject]@{ code = $LASTEXITCODE; ev = $json }
  }
  function Check($name, $cond) { if ($cond) { $cases.Add($name) } else { $failures.Add($name) } }
  $dead = Start-Process cmd.exe -ArgumentList '/c exit' -WindowStyle Hidden -PassThru -Wait

  Remove-Item $lock -Force -ErrorAction SilentlyContinue
  $r = Invoke-Clear
  Check 'no-lock' ($r.code -eq 0 -and -not $r.ev.existed -and -not $r.ev.deleted)

  [IO.File]::WriteAllBytes($lock, [byte[]]@())
  $r = Invoke-Clear
  Check 'empty-lock-deleted' ($r.code -eq 0 -and $r.ev.existed -and $r.ev.deleted -and $r.ev.size -eq 0 -and -not (Test-Path $lock))

  Set-Content $lock '{not json' -Encoding utf8
  $r = Invoke-Clear
  Check 'invalid-json-deleted' ($r.code -eq 0 -and $r.ev.deleted -and $null -eq $r.ev.owner_pid -and -not (Test-Path $lock))

  Set-Content $lock ("{`"mode`":`"STARTING`",`"pid`":$($dead.Id)}") -Encoding utf8
  $r = Invoke-Clear
  Check 'dead-pid-deleted' ($r.code -eq 0 -and $r.ev.deleted -and $r.ev.owner_pid -eq $dead.Id -and -not $r.ev.owner_alive -and -not (Test-Path $lock))

  Set-Content $lock ("{`"mode`":`"STARTING`",`"pid`":$PID}") -Encoding utf8
  $r = Invoke-Clear
  Check 'live-pid-busy' ($r.code -eq 3 -and $r.ev.owner_alive -and -not $r.ev.deleted -and $r.ev.action -eq 'LIFECYCLE_BUSY' -and (Test-Path $lock))
  Remove-Item $lock -Force

  Set-Content $lock '' -Encoding ascii
  $fs = [IO.File]::Open($lock, 'Open', 'ReadWrite', 'None')
  try { $r = Invoke-Clear } finally { $fs.Dispose() }
  Check 'held-open-not-deleted' ($r.code -ne 0 -and -not $r.ev.deleted -and $r.ev.action -eq 'LOCKED_BY_OTHER_HANDLE' -and (Test-Path $lock))
} finally {
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
[pscustomobject]@{
  result = $(if ($failures.Count -eq 0 -and $cases.Count -eq 6) { 'PASS' } else { 'FAIL' })
  tests = $cases.Count; cases = $cases; failures = $failures; production_touched = $false
} | ConvertTo-Json -Compress
if ($failures.Count -gt 0) { exit 1 }
