#Requires -Version 5.1
param([string]$Plan, [switch]$Execute, [string]$Ack)
$ErrorActionPreference = 'Stop'
# Compatibility entry only. No schedule, retention or service changes.
$taskRunner = Join-Path $PSScriptRoot 'backup-runner.mjs'
if ([string]::IsNullOrWhiteSpace($Plan)) {
  & node $taskRunner
  exit $LASTEXITCODE
}
$taskArgs = @($taskRunner, '--plan', $Plan)
if ($Execute) { $taskArgs += @('--execute', '--ack', $Ack) }
& node @taskArgs
exit $LASTEXITCODE
