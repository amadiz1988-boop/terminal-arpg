import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// G111_DASHBOARD_STOP_GENERATION_20261007: dashboard-service.ps1 writes
// state.startedAt as Unix milliseconds; the stop gate must parse that exact
// format and allow the few-ms write lag after process creation.
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const helper=path.join(root,'job-breakaway-launch.ps1').replaceAll("'","''");
const service=fs.readFileSync(path.join(root,'dashboard-service.ps1'),'utf8');
const producer=/startedAt=([^;]+);/.exec(service)?.[1];
const shells=['powershell.exe',...(spawnSync('pwsh',['-NoProfile','-Command','1'],{windowsHide:true}).status===0?['pwsh']:[])];
function ps(shell,body){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dashboard-started-at-')),file=path.join(dir,'case.ps1');
  try{fs.writeFileSync(file,"$ErrorActionPreference='Stop'\n. '"+helper+"'\n"+body);
    const r=spawnSync(shell,['-NoProfile','-ExecutionPolicy','Bypass','-File',file],{encoding:'utf8',windowsHide:true,timeout:30000});
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout.trim());}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
}
for(const shell of shells)test('dashboard state startedAt bounded generation check ('+shell+')',()=>{
  assert.ok(producer,'dashboard-service.ps1 startedAt producer expression');
  const r=ps(shell,`
$recorded = (@{startedAt=(${producer})} | ConvertTo-Json | ConvertFrom-Json).startedAt
$created = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$recorded)
function iso($o){ $o.UtcDateTime.ToString('o') }
function rejects($v){ try { [void](ConvertFrom-UnixMillisecondsUtc $v); return $false } catch { return $true } }
$legacyMismatch = ([DateTime]$recorded).ToUniversalTime() -ne ([DateTime](iso ($created.AddMilliseconds(-8)))).ToUniversalTime()
[ordered]@{
  producer_type = $recorded.GetType().Name
  lag8 = Test-LaunchStartedWithin $recorded (iso ($created.AddMilliseconds(-8)))
  lag0 = Test-LaunchStartedWithin $recorded (iso $created)
  lag5000 = Test-LaunchStartedWithin $recorded (iso ($created.AddMilliseconds(-5000)))
  lag5001 = Test-LaunchStartedWithin $recorded (iso ($created.AddMilliseconds(-5001)))
  recordedBeforeStart = Test-LaunchStartedWithin $recorded (iso ($created.AddMilliseconds(1)))
  stringMs = Test-LaunchStartedWithin ([string]$recorded) (iso ($created.AddMilliseconds(-8)))
  missing = rejects $null; fraction = rejects 1.5; text = rejects 'not-a-number'; zero = rejects 0; flag = rejects $true
  legacyMismatch = $legacyMismatch
} | ConvertTo-Json -Compress`);
  assert.match(r.producer_type,/^(Int64|Int32|Decimal|Double)$/);
  for(const k of ['lag8','lag0','lag5000','stringMs'])assert.equal(r[k],true,k);
  for(const k of ['lag5001','recordedBeforeStart'])assert.equal(r[k],false,k);
  for(const k of ['missing','fraction','text','zero','flag'])assert.equal(r[k],true,k+' must reject');
  assert.equal(r.legacyMismatch,true,'previous [DateTime] cast treated Unix ms as ticks and never matched');
});
test('stop gate uses the shared bounded parser',()=>{
  const deploy=fs.readFileSync(path.join(root,'deploy-dashboard-manifest.ps1'),'utf8');
  assert.match(deploy,/elseif \(-not \(Test-LaunchStartedWithin \$state\.startedAt \(\[string\]\$identity\.started_at\)\)\) \{ throw 'DASHBOARD_STOP_GENERATION_CHANGED' \}/);
  assert.doesNotMatch(deploy,/\[DateTime\]\$state\.startedAt/);
});
