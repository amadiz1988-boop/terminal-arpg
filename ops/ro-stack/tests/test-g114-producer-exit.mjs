import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('../deploy-dashboard-manifest.ps1',import.meta.url));
test('G114 opaque producer requires authoritative absence; live unknown and probe failure stay closed',()=>{
 const code=`$ErrorActionPreference='Stop';$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile('${script.replaceAll("'","''")}',[ref]$null,[ref]$errors)
if($errors.Count){throw 'PARSE_ERROR'}
$fn=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-DashboardProducerSnapshot'},$true)
. ([scriptblock]::Create($fn[0].Extent.Text))
$TestMode=$false;$plan=@{Production='C:\\fixture'};$script:mode='absent';$script:probes=0;$script:reauthExitedNodes=@()
function Get-CimInstance {param($ClassName,$Filter,$OperationTimeoutSec,$ErrorAction)
 if($Filter -like 'ProcessId=*'){$script:probes++;if($script:mode -eq 'probe-error'){throw 'CIM_FAILED'};if($script:mode -eq 'absent'){return};return @{ProcessId=77;CommandLine=$null;ExecutablePath=$null}}
 return @{ProcessId=77;ParentProcessId=1;CreationDate='2026-10-09';CommandLine=$null;ExecutablePath=$null}
}
function Get-NetTCPConnection {param($State,$ErrorAction) return}
$V2Transaction='G114_WORLD_TREE_SERVICE_UI_20261009';$r=Get-DashboardProducerSnapshot
if($r.pids.Count -ne 0 -or $script:probes -ne 1 -or $script:reauthExitedNodes.Count -ne 1){throw 'ABSENCE_NOT_PROVEN'}
foreach($m in @('alive','probe-error')){$script:mode=$m;try{Get-DashboardProducerSnapshot;throw 'MISSED'}catch{if($_.Exception.Message -notin @('REAUTH_NODE_IDENTITY_UNKNOWN','CIM_FAILED')){throw}}}
$V2Transaction='G106_WORLD_TREE_UI_20261008';$script:mode='absent';$before=$script:probes
try{Get-DashboardProducerSnapshot;throw 'MISSED'}catch{if($_.Exception.Message -ne 'REAUTH_NODE_IDENTITY_UNKNOWN'){throw}}
if($script:probes -ne $before){throw 'LEGACY_CHANGED'}
'G114_PRODUCER_CASES_PASS=4'`;
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{encoding:'utf8',windowsHide:true,timeout:15000});
 assert.equal(r.status,0,r.stderr||r.stdout);assert.match(r.stdout,/G114_PRODUCER_CASES_PASS=4/);
});
