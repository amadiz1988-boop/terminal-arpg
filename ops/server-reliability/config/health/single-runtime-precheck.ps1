#Requires -Version 5.1
param(
  [ValidateSet('PreStart','PostStart')]
  [string]$Mode = 'PreStart'
)
$ErrorActionPreference = 'Stop'
if ($env:GI_RELIABILITY_APPLY -ne 'YES') {
  Write-Output 'GI_RELIABILITY_APPLY is not YES. Phase 2 template only.'
  exit 2
}

$specs = @(
  @{ Name = 'login-server.exe'; Port = 6901 },
  @{ Name = 'char-server.exe'; Port = 6122 },
  @{ Name = 'map-server.exe'; Port = 5122 }
)

foreach ($spec in $specs) {
  $procs = @(Get-CimInstance Win32_Process -Filter ("Name='" + $spec.Name + "'"))
  $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $spec.Port -ErrorAction SilentlyContinue)
  Write-Output ($spec.Name + ' COUNT=' + $procs.Count + ' PORT=' + $spec.Port + ' LISTENERS=' + $listeners.Count)

  if ($procs.Count -gt 1) {
    Write-Error ('DUPLICATE_PROCESS ' + $spec.Name)
    exit 3
  }

  if ($Mode -eq 'PreStart') {
    if ($procs.Count -eq 1 -or $listeners.Count -gt 0) {
      Write-Error ('ALREADY_RUNNING ' + $spec.Name)
      exit 4
    }
  } else {
    if ($procs.Count -ne 1) {
      Write-Error ('POSTSTART_PROCESS_COUNT ' + $spec.Name)
      exit 6
    }
    if ($listeners.Count -lt 1) {
      Write-Error ('POSTSTART_PORT_CLOSED ' + $spec.Port)
      exit 7
    }
    $owner = $listeners[0].OwningProcess
    $ownerProc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $owner)
    if (-not $ownerProc -or $ownerProc.Name -ne $spec.Name) {
      Write-Error ('PORT_OWNED_BY_OTHER ' + $spec.Port)
      exit 5
    }
  }
}

Write-Output ('SINGLE_RUNTIME_PRECHECK_OK ' + $Mode)
exit 0
