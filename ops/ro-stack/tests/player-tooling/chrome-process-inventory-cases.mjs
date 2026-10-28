import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp, {spawn} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {captureBrowserTree} from '../../krm-browser-process-tree.mjs';

// Real Windows processes and the production PowerShell. 乗 (U+4E57) is cp936 81 5C: a trailing 0x5C byte, which breaks JSON
// escaping when PowerShell writes the console code page and Node decodes utf8.
const CJK='\u4E57';
const keepAlive='setInterval(()=>{},1000)';
function start(t,args,{script=keepAlive,stdio='ignore'}={}){
  const child=spawn(process.execPath,['-e',script,'--',...args],{windowsHide:true,stdio});
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();});
  return child;
}
function profileDir(t,name='krm-inventory-'){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),name));
  t.after(()=>fs.rmSync(profile,{recursive:true,force:true}));return profile;
}
const flag=profile=>'--user-data-dir='+profile;
const pids=rows=>rows.map(p=>p.ProcessId);
const capture=profile=>captureBrowserTree(profile,Date.now()+20000);
// Records exactly what PowerShell wrote to stdout, i.e. what leaves the process boundary.
function spyStdout(t){
  const seen=[],real=cp.execFile;
  t.mock.method(cp,'execFile',(...a)=>{
    const callback=a.at(-1);
    return real(...a.slice(0,-1),(error,stdout,stderr)=>{seen.push(String(stdout));callback(error,stdout,stderr);});
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
  return seen;
}

test('an owned browser is found when its profile path contains a GBK trailing-0x5C character',{timeout:60000},async t=>{
  // The inventory only compares command lines, so the path need not exist on disk.
  const profile=path.join(os.tmpdir(),'krm-inventory-'+CJK+'-'+process.pid+'-'+Date.now()),child=start(t,[flag(profile)]);
  assert.ok(pids(await capture(profile)).includes(child.pid));
});

test('a bystander whose command line contains a GBK trailing-0x5C character does not break the inventory',{timeout:60000},async t=>{
  const profile=profileDir(t),owner=start(t,[flag(profile)]);
  start(t,['bystander-'+CJK+'-\u5861\u596C']);
  assert.ok(pids(await capture(profile)).includes(owner.pid));
});

test('only the owned tree leaves PowerShell, matched by exact profile path',{timeout:60000},async t=>{
  const profile=profileDir(t),marker='krm-marker-'+process.pid+'-'+Date.now();
  const owner=start(t,[flag(profile)],{stdio:['ignore','pipe','ignore'],
    script:`const c=require('child_process').spawn(process.execPath,['-e','${keepAlive}'],{stdio:'ignore'});console.log(c.pid);${keepAlive}`});
  const descendant=Number(await new Promise(resolve=>owner.stdout.once('data',d=>resolve(String(d).trim()))));
  t.after(()=>{try{process.kill(descendant);}catch{}});
  const same=start(t,['--other',flag(profile)]);
  const bystanders=[start(t,[marker+'-plain']),start(t,[flag(profile+'-decoy'),marker+'-prefix']),
    start(t,[flag(path.join(profile,'sub')),marker+'-child-dir']),start(t,[flag(path.dirname(profile)),marker+'-parent'])];
  const seen=spyStdout(t),rows=await capture(profile);
  for(const p of [owner,same])assert.ok(pids(rows).includes(p.pid));assert.ok(pids(rows).includes(descendant));
  assert.equal(seen.length,1);assert.equal(seen[0].includes(marker),false);
  for(const b of bystanders)assert.equal(pids(rows).includes(b.pid),false);
});

for(const [name,form] of [['upper case',p=>p.toUpperCase()],['forward slashes',p=>p.replaceAll('\\','/')],['trailing backslash',p=>p+'\\']]){
  test(`the profile is matched as a normalized path: ${name}`,{timeout:60000},async t=>{
    const profile=profileDir(t),child=start(t,[flag(form(profile))]);
    assert.ok(pids(await capture(profile)).includes(child.pid));
  });
}

// Native process boundary replaced: the reason code says which stage of the inventory failed.
for(const [name,reply,code] of [['PowerShell fails to run',[Error('CIM unavailable'),'',''],'BROWSER_CLEANUP_INVENTORY_EXEC_FAILED'],
  ['its output is not a process list',[null,'{"truncated":','' ],'BROWSER_CLEANUP_INVENTORY_PARSE_FAILED']]){
  test(`inventory failure reports its own reason code: ${name}`,{timeout:10000},async t=>{
    t.mock.method(cp,'execFile',(...a)=>{queueMicrotask(()=>a.at(-1)(...reply));return {};});
    syncBuiltinESMExports();t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();});
    await assert.rejects(captureBrowserTree(path.join(os.tmpdir(),'krm-none'),Date.now()+20000),{message:code});
  });
}
