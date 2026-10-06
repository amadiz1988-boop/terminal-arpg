import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../deploy-dashboard-manifest.ps1');
// Load only the named function from the real deploy script through the AST,
// then evaluate cases in Windows PowerShell 5.1 (the payload runtime).
function evaluate(t,cases){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krm-dash-gen-'));
  t.after(()=>{assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true});});
  const input=path.join(dir,'cases.json'),runner=path.join(dir,'run.ps1');fs.writeFileSync(input,JSON.stringify(cases));
  fs.writeFileSync(runner,[
    '$ErrorActionPreference="Stop"','$errors=$null',
    '$ast=[System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$null,[ref]$errors)',
    'if($errors.Count){throw "PARSE_ERRORS:$($errors.Count)"}',
    '$fn=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq "Test-DashboardStateGeneration"},$true)',
    'if(@($fn).Count -ne 1){throw "FUNCTION_NOT_FOUND"}','. ([scriptblock]::Create($fn[0].Extent.Text))',
    '$out=@();foreach($c in (Get-Content -Raw $args[1] | ConvertFrom-Json)){$out+=[bool](Test-DashboardStateGeneration $c.state $c.identity)}',
    'ConvertTo-Json -Compress @($out)'].join('\n'));
  const r=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',runner,script,input],{encoding:'utf8',windowsHide:true});
  assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout.trim());
}
const created='2026-10-06T00:57:51.6638887Z',createdMs=Date.parse('2026-10-06T00:57:51.663Z');
const id={pid:26540,started_at:created};
test('numeric Unix-ms startedAt within 0..5000 ms after creation and same PID passes',t=>{
  assert.deepEqual(evaluate(t,[{state:{pid:26540,startedAt:1791248271672},identity:id},
    {state:{pid:26540,startedAt:createdMs+1},identity:id},{state:{pid:26540,startedAt:createdMs+5000},identity:id}]),[true,true,true]);
});
test('out-of-range, negative delta, other PID or missing values reject',t=>{
  assert.deepEqual(evaluate(t,[{state:{pid:26540,startedAt:createdMs+5001},identity:id},
    {state:{pid:26540,startedAt:createdMs-1},identity:id},{state:{pid:26541,startedAt:1791248271672},identity:id},
    {state:{pid:26540},identity:id},{state:{pid:26540,startedAt:1791248271672},identity:{pid:26540}},
    {state:{pid:26540,startedAt:true},identity:id}]),[false,false,false,false,false,false]);
});
test('legacy date-string startedAt keeps exact equality semantics',t=>{
  assert.deepEqual(evaluate(t,[{state:{pid:26540,startedAt:created},identity:id},
    {state:{pid:26540,startedAt:'2026-10-06T00:57:51.6738887Z'},identity:id}]),[true,false]);
});
test('pre-fix expression misreads Unix ms as ticks (documents the G111 stop)',()=>{
  const r=spawnSync('powershell.exe',['-NoProfile','-Command','([DateTime]1791248271672).Year'],{encoding:'utf8',windowsHide:true});
  assert.equal(r.stdout.trim(),'1');
  assert.doesNotMatch(fs.readFileSync(script,'utf8'),/\[DateTime\]\$state\.startedAt/);
});