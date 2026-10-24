# Never stops a running task or its game servers. Default is a plan, not a mutation.
[CmdletBinding(SupportsShouldProcess=$true,ConfirmImpact='High')]
param([switch]$Execute)
$ErrorActionPreference='Stop'
if(-not $Execute){'PLAN_ONLY: remove GhostIslandRO-BootAutostart; old triggers/services are not changed.';return}
$task=Get-ScheduledTask -TaskName 'GhostIslandRO-BootAutostart' -ErrorAction Stop
if($task.State -eq 'Running'){throw 'BOOT_TASK_RUNNING_WAIT_AND_INSPECT_AUDIT'}
if($PSCmdlet.ShouldProcess('GhostIslandRO-BootAutostart','Unregister boot task only')){
  Unregister-ScheduledTask -TaskName 'GhostIslandRO-BootAutostart' -Confirm:$false -ErrorAction Stop
}
