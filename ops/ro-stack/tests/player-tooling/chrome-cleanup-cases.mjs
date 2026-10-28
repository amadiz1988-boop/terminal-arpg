import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import net from 'node:net';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../../krm-test-player-browser.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,{graceful=false,busyPortFile=false,portState='closed',inventoryFails=false}={}){
  t.mock.timers.enable({apis:['setTimeout','Date']});
  t.mock.property(process,'platform','win32');
  const child=Object.assign(new EventEmitter(),{pid:2147483002,exitCode:null,signalCode:null,stderr:new PassThrough(),kill:t.mock.fn()});
  const removedWhileAlive=[];let alive=true,profile='',kills=0;
  const exit=()=>{alive=false;child.emit('exit',0,null);};
  const remove=fs.rmSync.bind(fs),read=fs.readFileSync.bind(fs),removeAsync=fs.promises.rm.bind(fs.promises);
  t.mock.method(fs,'rmSync',(file,options)=>{if(alive)removedWhileAlive.push(String(file));return remove(file,options);});
  t.mock.method(fs.promises,'rm',async(file,options)=>{if(alive)removedWhileAlive.push(String(file));return removeAsync(file,options);});
  if(busyPortFile)t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(String(file).endsWith('DevToolsActivePort'))throw Object.assign(Error('Chrome is still writing the endpoint'),{code:'EBUSY'});
    return read(file,...args);
  });
  t.mock.method(childProcess,'spawn',(executable,args)=>{
    if(executable===process.execPath){
      profile=args.find(arg=>arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
      fs.writeFileSync(profile+'/DevToolsActivePort','29997\n/devtools/browser/fixture\n');
      queueMicrotask(()=>child.stderr.write('DevTools listening on ws://127.0.0.1:29997/devtools/browser/fixture\n'));
      return child;
    }
    assert.equal(executable,'taskkill.exe');assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);kills++;
    const killer=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null,kill:t.mock.fn()});
    queueMicrotask(()=>{if(graceful)exit();killer.emit('exit',0);});return killer;
  });
  // Native process boundary: the CIM inventory sees only the root while it is alive (no descendants here).
  t.mock.method(childProcess,'execFile',(executable,args,options,callback)=>{
    assert.equal(executable,'powershell.exe');
    if(inventoryFails){queueMicrotask(()=>callback(Error('CIM unavailable'),'',''));return new EventEmitter();}
    queueMicrotask(()=>callback(null,JSON.stringify(alive?[{ProcessId:child.pid,ParentProcessId:99,
      CommandLine:'chrome.exe "--user-data-dir='+profile+'"',Created:'2026-10-24T00:00:00.0000000Z'}]:[]),''));
    return new EventEmitter();
  });
  t.mock.method(net,'createConnection',()=>{
    const socket=Object.assign(new EventEmitter(),{destroy(){}});
    queueMicrotask(()=>{
      if(portState==='hung')return;
      if(alive||portState==='open')socket.emit('connect');
      else socket.emit('error',Object.assign(Error('socket failure'),{code:portState==='error'?'EACCES':'ECONNREFUSED'}));
    });
    return socket;
  });
  syncBuiltinESMExports();
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const message=JSON.parse(bytes);queueMicrotask(()=>{
      this.onmessage?.({data:JSON.stringify({id:message.id,result:{}})});
      if(message.method==='Browser.close'&&graceful)exit();
    });}
    close(){this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/json/new?about:blank'))return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29997/page'})};
    if(!alive)throw Error('LISTENER_CLOSED');return {ok:true};
  });
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)remove(profile,{recursive:true,force:true});});
  return {child,exit,removedWhileAlive,get profile(){return profile;},get kills(){return kills;}};
}

test('does not remove profile or finish before delayed exit',async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath);let completed=false;
  const closing=browser.cleanup().then(result=>{completed=true;return result;});
  t.mock.timers.tick(5000);await turn();t.mock.timers.tick(5000);await turn();
  assert.equal(f.kills,1);assert.deepEqual(f.removedWhileAlive,[]);assert.equal(completed,false);assert.equal(fs.existsSync(f.profile),true);
  f.exit();assert.deepEqual(await closing,{browser:true,listener:true,profile_removed:true});assert.equal(fs.existsSync(f.profile),false);
});

test('accepts endpoint event while unique DevToolsActivePort is locked',async t=>{
  fixture(t,{graceful:true,busyPortFile:true});
  const launch=launchChrome(process.execPath);await turn();t.mock.timers.tick(10000);await turn();
  const browser=await launch;assert.deepEqual(await browser.cleanup(),{browser:true,listener:true,profile_removed:true});
});

test('reports outer exit deadline and retains a profile still in use',async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();
  assert.deepEqual(await closing,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:exit'});
  assert.deepEqual(f.removedWhileAlive,[]);assert.deepEqual(f.child.kill.mock.calls.at(-1).arguments,['SIGKILL']);assert.equal(fs.existsSync(f.profile),true);
});

test('reports native profile-removal failure instead of success',async t=>{
  const f=fixture(t,{graceful:true}),browser=await launchChrome(process.execPath);
  t.mock.method(fs.promises,'rm',async()=>{throw Object.assign(Error('exclusive handle still open'),{code:'EBUSY'});});
  assert.deepEqual(await browser.cleanup(),{browser:true,listener:true,profile_removed:false,retained_profile:f.profile,cleanup_error:'EBUSY'});
  assert.equal(fs.existsSync(f.profile),true);
});

test('settlement retains a live root profile and clears all owned residue after its exit',{timeout:10000},async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();
  const initial=await closing;
  assert.equal(initial.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');
  const settled=browser.settleCleanup();let done=false;settled.then(()=>{done=true;});
  await turn();t.mock.timers.tick(1000);await turn();
  assert.equal(done,false);assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.removedWhileAlive,[]);
  f.exit();
  assert.deepEqual(await settled,{browser:true,listener:true,profile_removed:true});
  assert.equal(fs.existsSync(f.profile),false);assert.deepEqual(f.removedWhileAlive,[]);
  assert.equal(initial.profile_removed,false);assert.equal(initial.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');
  assert.equal(browser.settleCleanup(),settled);assert.equal(f.kills,1);
});

test('settlement has one bound when the root never exits',{timeout:10000},async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();await closing;
  const settled=browser.settleCleanup();await turn();t.mock.timers.tick(10000);await turn();
  assert.deepEqual(await settled,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:exit'});
  assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.removedWhileAlive,[]);
});

for(const portState of ['open','error','hung']){
  test('settlement cannot mistake '+portState+' listener for a closed port',{timeout:10000},async t=>{
    const f=fixture(t,{portState}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
    t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();await closing;f.exit();
    const settled=browser.settleCleanup();await turn();
    if(portState==='hung'){t.mock.timers.tick(10000);await turn();}
    assert.deepEqual(await settled,{browser:true,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:tree'});
    assert.equal(fs.existsSync(f.profile),true);
  });
}

for(const removal of ['error','hung']){
  test('settlement reports '+removal+' profile removal and stays bounded',{timeout:10000},async t=>{
    const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
    t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();await closing;f.exit();
    t.mock.method(fs.promises,'rm',()=>removal==='hung'?new Promise(()=>{}):Promise.reject(Object.assign(Error('busy'),{code:'EBUSY'})));
    const settled=browser.settleCleanup();await turn();
    if(removal==='hung'){t.mock.timers.tick(10000);await turn();}
    assert.deepEqual(await settled,{browser:true,listener:true,profile_removed:false,retained_profile:f.profile,
      cleanup_error:removal==='hung'?'BROWSER_CLEANUP_TIMEOUT:profile':'EBUSY'});
    assert.equal(fs.existsSync(f.profile),true);
  });
}

test('settlement fails closed when launch ownership capture failed',{timeout:10000},async t=>{
  const f=fixture(t,{inventoryFails:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  t.mock.timers.tick(5000);await turn();t.mock.timers.tick(10000);await turn();await closing;f.exit();
  assert.deepEqual(await browser.settleCleanup(),{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,
    cleanup_error:'BROWSER_CLEANUP_INVENTORY_EXEC_FAILED'});
  assert.equal(fs.existsSync(f.profile),true);
});

test('bounds profile removal with the same outer deadline',async t=>{
  const f=fixture(t,{graceful:true}),browser=await launchChrome(process.execPath);
  t.mock.method(fs.promises,'rm',()=>new Promise(()=>{}));
  const closing=browser.cleanup();await turn();t.mock.timers.tick(15000);await turn();
  assert.deepEqual(await closing,{browser:true,listener:true,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:profile'});
});
