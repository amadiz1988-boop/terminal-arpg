# G8L-211: registers GhostIslandRO-CanonicalLogin / -CanonicalChar (boot trigger, S4U, map's principal and settings) and adds
# the upstream gate to the map task's action. DRY-RUN unless -Execute. Starts and stops nothing; cutover-login-char-boot-tasks.ps1
# is the full switch and calls the same functions.
[CmdletBinding()]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [switch]$Execute,
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$MapTaskName='GhostIslandRO-CanonicalMap',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$LoginTaskName='GhostIslandRO-CanonicalLogin',
  [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$CharTaskName='GhostIslandRO-CanonicalChar'
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'boot-tasks.lib.ps1')
$ops=Join-Path ([IO.Path]::GetFullPath($ProductionRoot)) 'ops\ro-stack'
$launcher=Join-Path $ops 'map-launcher.ps1'
$map=Get-ScheduledTask -TaskName $MapTaskName -ErrorAction Stop
Assert-MapTask -Task $map -LauncherPath $launcher
Assert-BootPrincipal -Task $map
$action=Get-MapTaskUpstreamAction -MapTask $map -MapLauncherPath $launcher
if(-not $Execute){
  "DRY_RUN would register $LoginTaskName and $CharTaskName from ops=$ops principal=$($map.Principal.UserId)/$($map.Principal.LogonType)/$($map.Principal.RunLevel)"
  "DRY_RUN would set $MapTaskName arguments: $($action.Arguments)"
  return
}
Register-ServerBootTasks -OpsRoot $ops -MapTask $map -LoginTaskName $LoginTaskName -CharTaskName $CharTaskName
Set-ScheduledTask -TaskName $MapTaskName -Action $action -ErrorAction Stop|Out-Null
"REGISTERED $LoginTaskName $CharTaskName; $MapTaskName arguments: $($action.Arguments)"
