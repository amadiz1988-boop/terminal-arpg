[CmdletBinding()]
param([ValidateRange(1,3600)][int]$UpstreamWaitSeconds=300,[ValidateRange(1,600000)][int]$ReadyTimeoutMilliseconds=60000)
# MAP_LAUNCHER_CONTRACT=G8L231_SINGLE_CHILD_CONSOLE_V2
# G8L-211: GhostIslandRO-CanonicalLogin. Starts MariaDB, waits for its port, runs login-server in session 0. Never terminates a process.
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'boot-tasks.lib.ps1')
exit (Invoke-ServerLauncher -Server 'login' -OpsRoot $PSScriptRoot -UpstreamWaitSeconds $UpstreamWaitSeconds -ReadyTimeoutMilliseconds $ReadyTimeoutMilliseconds)
