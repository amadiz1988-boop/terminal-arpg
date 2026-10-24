# Default: write a reviewable XML file only. Execute is reserved for approved installation by control.
[CmdletBinding(SupportsShouldProcess=$true,ConfirmImpact='High')]
param(
  [string]$ProductionRoot='C:\Users\Administrator\ghost-island-production\ro-stack',
  [Parameter(Mandatory=$true)][string]$UserId,
  [Parameter(Mandatory=$true)][string]$XmlPath,
  [ValidateRange(0,600)][int]$DelaySeconds=30,
  [switch]$Execute
)
$ErrorActionPreference='Stop'
$ProductionRoot=[IO.Path]::GetFullPath($ProductionRoot)
$ops=Join-Path $ProductionRoot 'ops\ro-stack'
$shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $ops 'boot-autostart.ps1')+'" -ProductionRoot "'+$ProductionRoot+'"'
function Esc([string]$Value){[Security.SecurityElement]::Escape($Value)}
$xml=@"
<?xml version="1.0" encoding="UTF-8"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>G8L-211 one boot attempt: DB, login, char/map resume, Dashboard. No retry.</Description></RegistrationInfo>
  <Triggers><BootTrigger><Enabled>true</Enabled><Delay>PT${DelaySeconds}S</Delay></BootTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>$(Esc $UserId)</UserId><LogonType>S4U</LogonType><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>false</StartWhenAvailable><AllowStartOnDemand>true</AllowStartOnDemand><Enabled>true</Enabled>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author"><Exec><Command>$(Esc $shell)</Command><Arguments>$(Esc $arguments)</Arguments><WorkingDirectory>$(Esc $ops)</WorkingDirectory></Exec></Actions>
</Task>
"@
# Do not silently replace an earlier installation plan.
$stream=[IO.File]::Open([IO.Path]::GetFullPath($XmlPath),'CreateNew','Write','Read')
try{$bytes=[Text.UTF8Encoding]::new($false).GetBytes($xml);$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
if(-not $Execute){'PLAN_ONLY: XML written; no task or service changed.';return}
if($PSCmdlet.ShouldProcess('GhostIslandRO-BootAutostart','Register one boot task (no overwrite)')){
  if(Get-ScheduledTask -TaskName 'GhostIslandRO-BootAutostart' -ErrorAction SilentlyContinue){throw 'BOOT_TASK_ALREADY_EXISTS'}
  Register-ScheduledTask -TaskName 'GhostIslandRO-BootAutostart' -Xml $xml -ErrorAction Stop|Out-Null
}
