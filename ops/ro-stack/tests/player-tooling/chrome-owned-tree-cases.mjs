import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import cp from 'node:child_process';
import net from 'node:net';
import {EventEmitter} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../../krm-test-player-browser.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
// Advance mocked time in small steps so timers scheduled by settled promises also run.
async function advance(t,ms,step=250){for(let at=0;at<ms;at+=step){t.mock.timers.tick(Math.min(step,ms-at));await turn();}}
function fixture(t,{killThrows=false,descendantStuck=false,busy=false,taskkill={exitAfter:0,code:1},rootExitDelay=0,
  launchRows=[],cleanupRows=[],launchInventoryFails=false}={}){
  t.mock.timers.enable({apis:['setTimeout','Date']});t.mock.property(process,'platform','win32');
  let profile,alive=true,descendantAlive=true,inventoryCalls=0,launched=false,psMs=0;
  const events=[],killLists=[],child=Object.assign(new EventEmitter(),{pid:2147483100,exitCode:null,signalCode:null});
  const exit=()=>{if(!alive)return;alive=false;child.exitCode=0;events.push('root-exit');child.emit('exit',0,null);};
  child.kill=()=>{events.push('root-kill');if(killThrows)throw Error('ROOT_KILL_DENIED');
    if(rootExitDelay)setTimeout(exit,rootExitDelay);else queueMicrotask(exit);return true;};
  const rows=()=>[
    ...(alive?[{ProcessId:child.pid,ParentProcessId:99,CommandLine:'chrome.exe "--user-data-dir='+profile+'"',Created:'2026-10-24T00:00:00.0000000Z'}]:[]),
    ...(descendantAlive?[{ProcessId:2147483101,ParentProcessId:child.pid,CommandLine:'chrome.exe --type=renderer',Created:'2026-10-24T00:00:01.0000000Z'}]:[]),
    {ProcessId:2147483102,ParentProcessId:99,CommandLine:'chrome.exe "--user-data-dir='+profile+'-someone-else"',Created:'2026-10-24T00:00:02.0000000Z'},
    ...(launched?cleanupRows:launchRows)];
  t.mock.method(cp,'spawn',(executable,args)=>{
    if(executable===process.execPath){profile=args.find(x=>x.startsWith('--user-data-dir=')).slice(16);
      fs.writeFileSync(profile+'/DevToolsActivePort','29996\n/devtools/browser/fixture\n');return child;}
    assert.equal(executable,'taskkill.exe');assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);events.push('taskkill-tree');
    const killer=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null,kill(){events.push('stop-taskkill');return true;}});
    // taskkill /T /F: a successful run terminates the root and, unless told otherwise, its descendants.
    const finish=()=>{if(taskkill.code===0){exit();if(!taskkill.keepsDescendant)descendantAlive=false;}
      events.push('taskkill-exit');killer.exitCode=taskkill.code;killer.emit('exit',taskkill.code,null);};
    if(taskkill.exitAfter===Infinity)return killer;
    if(taskkill.exitAfter)setTimeout(finish,taskkill.exitAfter);else queueMicrotask(finish);return killer;
  });
  // Native process boundary: the production PowerShell performs discovery and handle-based kill/wait.
  // A slow PowerShell honours execFile's timeout the same way Node does: the call fails when it expires.
  t.mock.method(cp,'execFile',(executable,args,options,callback)=>{
    assert.equal(executable,'powershell.exe');inventoryCalls++;
    const script=Buffer.from(args.at(-1),'base64').toString('utf16le');
    const reply=()=>{
      if(launchInventoryFails&&!launched){callback(Error('Get-CimInstance failed'),'','');return;}
      if(script.includes('FromBase64String')){
        const encoded=/FromBase64String\('([^']+)'\)/.exec(script)?.[1];
        const owned=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));killLists.push(owned.map(p=>p.ProcessId));
        assert.equal(owned.some(p=>p.ProcessId===2147483102),false);
        events.push('descendant-kill-wait');if(!descendantStuck&&owned.some(p=>p.ProcessId===2147483101))descendantAlive=false;
      }
      callback(null,JSON.stringify(rows()),'');
    };
    if(!psMs)queueMicrotask(reply);
    else if(options.timeout<psMs)setTimeout(()=>callback(Object.assign(Error('spawnSync powershell.exe ETIMEDOUT'),{killed:true}),'',''),options.timeout);
    else setTimeout(reply,psMs);
    return new EventEmitter();
  });
  t.mock.method(net,'createConnection',()=>{
    const socket=Object.assign(new EventEmitter(),{destroy(){}});
    queueMicrotask(()=>socket.emit('error',Object.assign(Error('closed'),{code:'ECONNREFUSED'})));return socket;
  });
  syncBuiltinESMExports();
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const m=JSON.parse(bytes);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:m.id,result:{}})}));}
    close(){this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.method(globalThis,'fetch',async url=>{if(url.endsWith('/json/new?about:blank')){launched=true;return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29996/page'})};}
    if(!alive)throw Error('LISTENER_CLOSED');return {ok:true};});
  if(busy)t.mock.method(fs.promises,'rm',async()=>{throw Object.assign(Error('PROFILE_BUSY'),{code:'EBUSY'});});
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)fs.rmSync(profile,{recursive:true,force:true});});
  return {events,killLists,exit,releaseDescendants(){descendantStuck=false;},set psMs(ms){psMs=ms;},get profile(){return profile;},get alive(){return alive;},
    get descendantAlive(){return descendantAlive;},get inventoryCalls(){return inventoryCalls;}};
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

for(const released of [false,true]){
  test('settlement rechecks owned descendants, released='+released,{timeout:10000},async t=>{
    const f=fixture(t,{descendantStuck:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
    await advance(t,5000);const initial=await closing;
    assert.equal(initial.cleanup_error,'BROWSER_CLEANUP_FAILED:descendants');assert.equal(fs.existsSync(f.profile),true);
    if(released)f.releaseDescendants();
    const final=await browser.settleCleanup();
    assert.equal(final.browser,released);assert.equal(final.profile_removed,released);
    assert.equal(f.descendantAlive,!released);assert.equal(fs.existsSync(f.profile),!released);
    assert.equal(initial.profile_removed,false);
    if(!released)assert.equal(final.cleanup_error,'BROWSER_CLEANUP_FAILED:descendants');
  });
}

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

test('taskkill still running at the deadline is never stopped; the root kill and owned reap that follow are awaited',async t=>{
  const f=fixture(t,{taskkill:{exitAfter:Infinity},rootExitDelay:3000}),browser=await launchChrome(process.execPath);f.psMs=1000;
  let done=false;const closing=browser.cleanup().then(result=>{done=true;return result;});
  await advance(t,17500);
  assert.equal(done,false);assert.equal(f.alive,true);
  await advance(t,1500);
  const result=await closing;
  assert.equal(f.events.includes('stop-taskkill'),false);
  assert.equal(f.alive,false);assert.equal(f.descendantAlive,false);
  assert.ok(f.events.indexOf('taskkill-tree')<f.events.indexOf('root-kill'));
  assert.ok(f.events.indexOf('root-kill')<f.events.indexOf('descendant-kill-wait'));
  assert.deepEqual(result,{browser:true,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:exit'});
  assert.equal(fs.existsSync(f.profile),true);
});

test('a descendant left by a late successful taskkill is confirmed and reaped even when that runs past the deadline',async t=>{
  const f=fixture(t,{taskkill:{exitAfter:9000,code:0,keepsDescendant:true}}),browser=await launchChrome(process.execPath);f.psMs=2000;
  const closing=browser.cleanup();
  await advance(t,20000);
  const result=await closing;
  assert.equal(f.alive,false);assert.equal(f.descendantAlive,false);
  assert.ok(f.events.indexOf('taskkill-exit')<f.events.indexOf('descendant-kill-wait'));
  assert.deepEqual(result,{browser:true,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:tree'});
  assert.equal(fs.existsSync(f.profile),true);
});

test('a reused PID under the root that predates the root is not treated as an owned descendant',async t=>{
  const reused={ProcessId:2147483103,ParentProcessId:2147483100,CommandLine:'other.exe',Created:'2026-10-23T23:59:59.0000000Z'};
  const f=fixture(t,{launchRows:[reused],cleanupRows:[reused]}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,5000);
  assert.deepEqual(await closing,{browser:true,listener:true,profile_removed:true});
  assert.ok(f.killLists.length>0);assert.ok(f.killLists.every(list=>list.includes(2147483101)&&!list.includes(2147483103)));
});

test('a captured PID that now belongs to another process is not reaped by PID alone',async t=>{
  const f=fixture(t,{launchRows:[{ProcessId:2147483104,ParentProcessId:2147483100,CommandLine:'chrome.exe --type=gpu-process',Created:'2026-10-24T00:00:03.0000000Z'}],
    cleanupRows:[{ProcessId:2147483104,ParentProcessId:77,CommandLine:'notepad.exe',Created:'2026-10-24T00:09:00.0000000Z'}]});
  const browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,5000);
  assert.deepEqual(await closing,{browser:true,listener:true,profile_removed:true});
  assert.ok(f.killLists.length>0);assert.ok(f.killLists.every(list=>!list.includes(2147483104)));
});

test('a failed launch-time ownership inventory never reports a clean teardown',async t=>{
  const f=fixture(t,{launchInventoryFails:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,5000);
  assert.deepEqual(await closing,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_INVENTORY_EXEC_FAILED'});
  assert.equal(f.alive,false);assert.equal(fs.existsSync(f.profile),true);
});

test('cleanup waits for the in-flight launch ownership capture before deciding which descendants it owns',async t=>{
  const f=fixture(t,{killThrows:true});f.psMs=6000;const browser=await launchChrome(process.execPath);f.psMs=0;
  const closing=browser.cleanup();
  await advance(t,15000);
  assert.deepEqual(await closing,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:exit'});
  assert.equal(f.descendantAlive,false);assert.ok(f.killLists.some(list=>list.includes(2147483101)));
});
