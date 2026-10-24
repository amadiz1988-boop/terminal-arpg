import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import cp from 'node:child_process';
import {EventEmitter} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../../krm-test-player-browser.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,{killThrows=false,descendantStuck=false,busy=false}={}){
  t.mock.timers.enable({apis:['setTimeout','Date']});t.mock.property(process,'platform','win32');
  let profile,alive=true,descendantAlive=true,inventoryCalls=0;
  const events=[],child=Object.assign(new EventEmitter(),{pid:2147483100,exitCode:null,signalCode:null});
  const exit=()=>{alive=false;child.exitCode=0;events.push('root-exit');child.emit('exit',0,null);};
  child.kill=()=>{events.push('root-kill');if(killThrows)throw Error('ROOT_KILL_DENIED');queueMicrotask(exit);return true;};
  const rows=()=>[
    ...(alive?[{ProcessId:child.pid,ParentProcessId:99,CommandLine:'chrome.exe "--user-data-dir='+profile+'"',Created:'2026-10-24T00:00:00.0000000Z'}]:[]),
    ...(descendantAlive?[{ProcessId:2147483101,ParentProcessId:child.pid,CommandLine:'chrome.exe --type=renderer',Created:'2026-10-24T00:00:01.0000000Z'}]:[]),
    {ProcessId:2147483102,ParentProcessId:99,CommandLine:'chrome.exe "--user-data-dir='+profile+'-someone-else"',Created:'2026-10-24T00:00:02.0000000Z'}];
  t.mock.method(cp,'spawn',(executable,args)=>{
    if(executable===process.execPath){profile=args.find(x=>x.startsWith('--user-data-dir=')).slice(16);
      fs.writeFileSync(profile+'/DevToolsActivePort','29996\n/devtools/browser/fixture\n');return child;}
    assert.equal(executable,'taskkill.exe');assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);events.push('taskkill-tree');
    const killer=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null,kill(){events.push('stop-taskkill');return true;}});
    queueMicrotask(()=>{killer.exitCode=1;killer.emit('exit',1,null);});return killer;
  });
  // Native process boundary: the production PowerShell performs discovery and handle-based kill/wait.
  t.mock.method(cp,'execFile',(executable,args,options,callback)=>{
    assert.equal(executable,'powershell.exe');inventoryCalls++;
    const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
    if(script.includes('FromBase64String')){
      const encoded=/FromBase64String\('([^']+)'\)/.exec(script)?.[1];
      const owned=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));
      assert.ok(owned.some(p=>p.ProcessId===2147483101));
      assert.equal(owned.some(p=>p.ProcessId===2147483102),false);
      events.push('descendant-kill-wait');if(!descendantStuck)descendantAlive=false;
    }
    queueMicrotask(()=>callback(null,JSON.stringify(rows()),''));return new EventEmitter();
  });
  syncBuiltinESMExports();
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const m=JSON.parse(bytes);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:m.id,result:{}})}));}
    close(){this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.method(globalThis,'fetch',async url=>{if(url.endsWith('/json/new?about:blank'))return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29996/page'})};
    if(!alive)throw Error('LISTENER_CLOSED');return {ok:true};});
  if(busy)t.mock.method(fs.promises,'rm',async()=>{throw Object.assign(Error('PROFILE_BUSY'),{code:'EBUSY'});});
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)fs.rmSync(profile,{recursive:true,force:true});});
  return {events,exit,get profile(){return profile;},get descendantAlive(){return descendantAlive;},get inventoryCalls(){return inventoryCalls;}};
}

test('taskkill failure reaps only profile-owned descendants before removing their profile',async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await turn();t.mock.timers.tick(5000);await turn();
  const result=await closing;
  assert.deepEqual(result,{browser:true,listener:true,profile_removed:true});
  assert.equal(f.descendantAlive,false);assert.ok(f.inventoryCalls>=2);
  assert.ok(f.events.indexOf('taskkill-tree')<f.events.indexOf('descendant-kill-wait'));
  assert.equal(fs.existsSync(f.profile),false);
});

test('a surviving descendant prevents profile removal and reports its failure',async t=>{
  const f=fixture(t,{descendantStuck:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await turn();t.mock.timers.tick(5000);await turn();
  const result=await closing;
  assert.equal(result.browser,false);assert.equal(result.profile_removed,false);
  assert.equal(result.cleanup_error,'BROWSER_CLEANUP_FAILED:descendants');
  assert.equal(f.descendantAlive,true);assert.equal(fs.existsSync(f.profile),true);
});

test('throwing root kill remains bounded, reaps descendants and never issues an unawaited late kill',async t=>{
  const f=fixture(t,{killThrows:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await turn();t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();
  const result=await closing;
  assert.equal(result.browser,false);assert.equal(result.profile_removed,false);
  assert.equal(result.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');assert.equal(fs.existsSync(f.profile),true);
  assert.equal(f.events.filter(e=>e==='root-kill').length,1);assert.equal(f.descendantAlive,false);
});

test('EBUSY is reported only after owned descendants have exited and retains the profile',async t=>{
  const f=fixture(t,{busy:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await turn();t.mock.timers.tick(5000);await turn();
  const result=await closing;
  assert.equal(result.browser,true);assert.equal(result.profile_removed,false);
  assert.equal(result.cleanup_error,'EBUSY');assert.equal(f.descendantAlive,false);
  assert.equal(fs.existsSync(f.profile),true);
});
