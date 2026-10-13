$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '..\krm-dashboard-phase.ps1')
$fixture=Join-Path $PSScriptRoot 'krm-node-json-stderr-fixture.mjs'
$gate=Invoke-KrmNodeJson @($fixture,'ok') 'KRM_TEST_GATE_FAILED'
if($gate.eligible -ne $true -or $gate.phase -cne 'web'){throw 'STDERR_NOISE_BROKE_JSON'}
if($ErrorActionPreference -cne 'Stop'){throw 'ERROR_ACTION_NOT_RESTORED'}
$failed=$null
try{Invoke-KrmNodeJson @($fixture,'fail') 'KRM_TEST_GATE_FAILED'|Out-Null}catch{$failed=$_.Exception.Message}
if($failed -notmatch '^KRM_TEST_GATE_FAILED:exit=3:' -or $failed -notmatch 'gate refused'){throw "FAILURE_NOT_SURFACED:$failed"}
$invalid=$null
try{Invoke-KrmNodeJson @($fixture,'invalid') 'KRM_TEST_GATE_FAILED'|Out-Null}catch{$invalid=$_.Exception.Message}
if($invalid -notmatch '^KRM_TEST_GATE_FAILED:INVALID_JSON:'){throw "INVALID_JSON_NOT_SURFACED:$invalid"}
'KRM_NODE_JSON_STDERR_PASS checks=3'
