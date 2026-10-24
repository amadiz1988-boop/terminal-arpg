param([string]$Case='order')
$ErrorActionPreference='Stop'
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'boot-autostart.lib.ps1')
$events=[Collections.Generic.List[string]]::new()
$audit=[Collections.Generic.List[string]]::new()
$ops=@{
  Hold={ $false }
  Database={ $events.Add('db') }
  Login={ $events.Add('login') }
  Group={ $events.Add('group') }
  Dashboard={ $events.Add('dashboard') }
  Audit={param($step,$result) $audit.Add("${step}:${result}")}
}
Invoke-BootAutostartFlow -Ops $ops
if(($events -join ',') -ne 'db,login,group,dashboard'){throw ('ORDER: '+($events -join ','))}
if(($audit -join ',') -ne 'boot:BEGIN,database:BEGIN,database:PASS,login:BEGIN,login:PASS,group:BEGIN,group:PASS,dashboard:BEGIN,dashboard:PASS,boot:PASS'){throw ('AUDIT: '+($audit -join ','))}
'BOOT_CASE_PASS'
