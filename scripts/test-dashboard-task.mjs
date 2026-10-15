import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const stack=fileURLToPath(new URL('../ops/ro-stack/',import.meta.url));
const windows={skip:process.platform!=='win32'};
const launch=(file,args=[],env=process.env)=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,...args],{env,windowsHide:true,timeout:20000,stdio:'pipe'});
function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),'g197-dashboard-launch-'));fs.mkdirSync(path.join(root,'ops/ro-stack'),{recursive:true});return {root,dir:path.join(root,'ops/ro-stack'),cleanup(){assert.ok(root.startsWith(os.tmpdir()+path.sep+'g197-dashboard-launch-'));fs.rmSync(root,{recursive:true,force:true});}};}
test('task delegates to canonical service start and preserves its exit code',windows,()=>{
 const f=fixture();try{
 fs.copyFileSync(path.join(stack,'dashboard-task.ps1'),path.join(f.dir,'dashboard-task.ps1'));
 fs.writeFileSync(path.join(f.dir,'dashboard-service.ps1'),"param([string]$Action)\nif($Action -ne 'start'){exit 2}\nexit 23\n");
 assert.throws(()=>launch(path.join(f.dir,'dashboard-task.ps1')),e=>e.status===23);
 }finally{f.cleanup();}
});
test('real canary launcher block retains empty allowlist names with unchanged effective lists',windows,()=>{
 const f=fixture();try{
 const source=fs.readFileSync(path.join(stack,'dashboard-service.ps1'),'utf8');
 const block=source.slice(source.indexOf('$canaryConfigPath='),source.indexOf("$stamp=Get-Date"));
 fs.writeFileSync(path.join(f.root,'web-experience-canary.json'),JSON.stringify({enabled:true,percentage:0,accounts:[],characters:[],users:[]}));
 const script=path.join(f.root,'canary.ps1');
 fs.writeFileSync(script,"$runtime=$PSScriptRoot\n"+block+"\n@{accounts=$env:WEB_EXPERIENCE_CANARY_ACCOUNTS;characters=$env:WEB_EXPERIENCE_CANARY_CHARACTERS;users=$env:WEB_EXPERIENCE_CANARY_USERS;enabled=$env:WEB_EXPERIENCE_CANARY_ENABLED}|ConvertTo-Json -Compress");
 const result=JSON.parse(launch(script).toString());
 assert.equal(result.enabled,'1');for(const key of ['accounts','characters','users']){assert.ok(result[key].length);assert.deepEqual(result[key].split(',').map(v=>v.trim()).filter(Boolean),[]);}
 }finally{f.cleanup();}
});
test('real process environment checker exposes names only and fails for missing names or wrong identity',windows,()=>{
 const f=fixture();let child;try{
 const script=path.join(f.root,'child.mjs');fs.writeFileSync(script,'setInterval(()=>{},1000);');
 const canonicalNames=JSON.parse(fs.readFileSync(path.join(stack,'dashboard-required-environment.json'),'utf8'));
 child=spawn(process.execPath,[script],{env:{...process.env,...Object.fromEntries(canonicalNames.map(name=>[name,'fixture-value'])),G197_PRESENT:'never-print-this-secret-value'},windowsHide:true,stdio:'ignore'});
 const required=path.join(f.root,'names.json');fs.writeFileSync(required,JSON.stringify(['G197_PRESENT']));
 const args=['-TargetPid',String(child.pid),'-ExpectedScriptPath',script,'-RequiredNamesPath',required];
 let out;try{out=launch(path.join(stack,'check-dashboard-environment.ps1'),args).toString();}catch(e){throw Error(e.stdout.toString());}
 assert.equal(out.includes('never-print-this-secret-value'),false);const receipt=JSON.parse(out);assert.equal(receipt.status,'PASS');assert.deepEqual(receipt.present,['G197_PRESENT']);
 const defaults=JSON.parse(launch(path.join(stack,'check-dashboard-environment.ps1'),args.slice(0,4)).toString());assert.equal(defaults.status,'PASS');assert.deepEqual(defaults.present,canonicalNames);
 fs.writeFileSync(required,JSON.stringify(['G197_PRESENT','G197_ABSENT']));
 assert.throws(()=>launch(path.join(stack,'check-dashboard-environment.ps1'),args),e=>{const r=JSON.parse(e.stdout);assert.deepEqual(r.missing,['G197_ABSENT']);assert.equal(e.stdout.includes('never-print-this-secret-value'),false);return e.status===1;});
 assert.throws(()=>launch(path.join(stack,'check-dashboard-environment.ps1'),args.map(v=>v===script?path.join(f.root,'other.mjs'):v)),e=>e.status===1);
 }finally{if(child)child.kill();f.cleanup();}
});
test('actual checkpoint restart uses service start and rejects a missing environment',windows,()=>{
 const f=fixture();try{
 const source=fs.readFileSync(path.join(stack,'deploy-dashboard-checkpoint.ps1'),'utf8');
 const start=source.indexOf('function Invoke-DashboardOnlyRestart {');
 const body=source.slice(start,source.indexOf('\nfunction Test-ReceiptCompleteness',start));
 fs.writeFileSync(path.join(f.dir,'dashboard-service.ps1'),'# offline placeholder');
 const script=path.join(f.root,'restart.ps1');
 fs.writeFileSync(script,`
$global:calls=@();$global:failCheck=$false
function pwsh {param([switch]$NoProfile,[string]$File,[string]$Action)
 $global:calls+=if($Action){$Action}else{'environment'}
 $global:LASTEXITCODE=if($File.EndsWith('check-dashboard-environment.ps1') -and $global:failCheck){1}else{0}
}
function Start-Sleep {param($Milliseconds)}
function Invoke-RestMethod {param($Uri,$TimeoutSec) return @{ok=$true}}
function Assert-RuntimeInvariant {return @{ok=$true}}
${body}
$passed=Invoke-DashboardOnlyRestart -Production $PSScriptRoot
$global:failCheck=$true;$failed=$false
try{Invoke-DashboardOnlyRestart -Production $PSScriptRoot|Out-Null}catch{$failed=$_.Exception.Message -eq 'DASHBOARD_ENVIRONMENT_FAILED'}
@{passed=$passed;failed=$failed;calls=$global:calls}|ConvertTo-Json -Compress
`);
 const result=JSON.parse(launch(script).toString());
 assert.equal(result.passed,'PASS');assert.equal(result.failed,true);
 assert.deepEqual(result.calls,['stop','start','environment','stop','start','environment']);
 }finally{f.cleanup();}
});
