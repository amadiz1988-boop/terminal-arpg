import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {nativeGateBudget,runtimeAdapter,NATIVE_GATE_MIN_MS,NATIVE_GATE_MAX_MS} from '../deploy-native-candidate.mjs';

// The readonly gate repeats the executor's measured full verification.
test('gate budget follows measured verification within fixed bounds',()=>{
  assert.equal(nativeGateBudget(0),NATIVE_GATE_MIN_MS);
  assert.equal(nativeGateBudget(18*60000),2*18*60000+60000); // G108 executor admission ~18 min
  assert.equal(nativeGateBudget(10*3600000),NATIVE_GATE_MAX_MS);
  for(const bad of [undefined,null,NaN,-1])assert.equal(nativeGateBudget(bad),null);
});

function probe(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'native-gate-budget-'));
  t.after(()=>{assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(root,{recursive:true,force:true});});
  const script=path.join(root,'probe.ps1');
  fs.writeFileSync(script,['param([string]$Action,[string]$ProductionRoot,[string]$Owner,[string]$LeaseId,[int]$NativeGateBudgetMs = 0)',
    "Add-Content -LiteralPath (Join-Path $ProductionRoot 'calls.txt') -Value ($Action + '=' + $NativeGateBudgetMs)",
    "if ($Action -eq 'snapshot') { '{}' }"].join('\r\n'));
  const calls=()=>fs.readFileSync(path.join(root,'calls.txt'),'utf8').trim().split(/\r?\n/);
  return {root,script,calls};
}
test('only stop and start receive the derived gate budget',async t=>{
  const p=probe(t),budget=nativeGateBudget(18*60000);
  const a=runtimeAdapter(p.root,'owner','lease',{logRoot:path.join(p.root,'logs'),script:p.script,gateTimeoutMs:budget});
  for(const action of ['stop','start','snapshot','recover'])await a(action);
  assert.deepEqual(p.calls(),['stop='+budget,'start='+budget,'snapshot=0','recover=0']);
});
test('no budget keeps the historical adapter arguments',async t=>{
  const p=probe(t),a=runtimeAdapter(p.root,'owner','lease',{logRoot:path.join(p.root,'logs'),script:p.script});
  await a('stop');assert.deepEqual(p.calls(),['stop=0']);
});
test('out-of-range budgets are rejected before any adapter call',()=>{
  for(const bad of [NATIVE_GATE_MIN_MS-1,NATIVE_GATE_MAX_MS+1,1.5e6+0.5])
    assert.throws(()=>runtimeAdapter('C:/unused','owner','lease',{gateTimeoutMs:bad}),/NATIVE_GATE_BUDGET_INVALID/);
});
// Windows PowerShell names are case-insensitive: the function-local
// $gateTimeoutMs would hide a parameter named $GateTimeoutMs.
test('PowerShell gate reads the script parameter despite the local timeout variable',t=>{
  const p=probe(t),file=path.join(p.root,'scope.ps1');
  fs.writeFileSync(file,['param([int]$NativeGateBudgetMs = 0)','function Gate {','  $gateTimeoutMs = 300000',
    '  $nativeGateBudget = [int]$script:NativeGateBudgetMs',
    '  if ($nativeGateBudget -ne 0) { $gateTimeoutMs = [Math]::Max($gateTimeoutMs, $nativeGateBudget) }',
    '  $gateTimeoutMs','}','Gate'].join('\r\n'));
  const run=args=>spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',file,...args],{encoding:'utf8',windowsHide:true});
  let r=run(['-NativeGateBudgetMs','2220000']);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'2220000');
  r=run([]);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'300000');
  const source=fs.readFileSync(new URL('../native-runtime-adapter.ps1',import.meta.url),'utf8');
  assert.match(source,/\[int\]\$NativeGateBudgetMs = 0/);
  assert.match(source,/\$nativeGateBudget = \[int\]\$script:NativeGateBudgetMs/);
  assert.match(source,/\$gateTimeoutMs = \[Math\]::Max\(\$gateTimeoutMs, \$nativeGateBudget\)/);
});
