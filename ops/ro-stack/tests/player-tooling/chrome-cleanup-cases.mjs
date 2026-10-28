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
async function advance(t,ms,step=250){await turn();for(let at=0;at<ms;at+=step){t.mock.timers.tick(Math.min(step,ms-at));await turn();}}
function fixture(t,{graceful=false,busyPortFile=false,portState='closed',taskkillFails=false}={}){
  t.mock.timers.enable({apis:['setTimeout','Date']});
  t.mock.property(process,'platform','win32');
  const child=Object.assign(new EventEmitter(),{pid:2147483002,exitCode:null,signalCode:null,stderr:new PassThrough(),kill:t.mock.fn()});
  const removedWhileAlive=[],wmiCalls=[];let alive=true,profile='',kills=0;
  const exit=()=>{if(!alive)return;alive=false;child.exitCode=0;child.emit('exit',0,null);};
  const remove=fs.rmSync.bind(fs),read=fs.readFileSync.bind(fs);
  t.mock.method(fs,'rmSync',(file,options)=>{if(alive)removedWhileAlive.push(String(file));return remove(file,options);});
  t.mock.method(fs.promises,'rm',async(file,options)=>{
    assert.deepEqual(options,{recursive:true,force:true,maxRetries:10});
    if(alive)removedWhileAlive.push(String(file));return remove(file,options);
  });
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
    assert.equal(executable,'taskkill.exe');assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);
    assert.equal(alive,true,'never kill an exited root PID');kills++;
    const killer=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null,kill:t.mock.fn()});
    queueMicrotask(()=>{if(graceful&&!taskkillFails)exit();killer.exitCode=taskkillFails?1:0;killer.emit('exit',killer.exitCode);});return killer;
  });
  // No retired CIM workflow: reject and record any attempt to cross that OS boundary.
  t.mock.method(childProcess,'execFile',(executable,_args,_options,callback)=>{
    wmiCalls.push(executable);queueMicrotask(()=>callback(Error('WMI_NOT_ALLOWED'),'',''));return new EventEmitter();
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
  return {child,exit,removedWhileAlive,wmiCalls,get profile(){return profile;},get kills(){return kills;}};
}

test('does not remove profile or finish before delayed exit',async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath);let completed=false;
  const closing=browser.cleanup().then(result=>{completed=true;return result;});
  await advance(t,7750);
  assert.equal(f.kills,1);assert.deepEqual(f.removedWhileAlive,[]);assert.equal(completed,false);assert.equal(fs.existsSync(f.profile),true);
  f.exit();assert.deepEqual(await closing,{browser:true,listener:true,profile_removed:true});assert.equal(fs.existsSync(f.profile),false);
  assert.deepEqual(f.wmiCalls,[]);
});

test('accepts endpoint event while unique DevToolsActivePort is locked',async t=>{
  const f=fixture(t,{graceful:true,busyPortFile:true});
  const launch=launchChrome(process.execPath);await turn();
  const browser=await launch;assert.deepEqual(await browser.cleanup(),{browser:true,listener:true,profile_removed:true});
  assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
});

test('reports independent root exit deadline and retains a profile still in use',async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);
  assert.deepEqual(await closing,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:exit'});
  assert.deepEqual(f.removedWhileAlive,[]);assert.equal(fs.existsSync(f.profile),true);assert.equal(f.kills,1);
  assert.deepEqual(f.wmiCalls,[]);
});

test('reports native profile-removal failure instead of success',async t=>{
  const f=fixture(t,{graceful:true}),browser=await launchChrome(process.execPath);
  t.mock.method(fs.promises,'rm',async(_file,options)=>{
    assert.deepEqual(options,{recursive:true,force:true,maxRetries:10});
    throw Object.assign(Error('exclusive handle still open after maxRetries'),{code:'EBUSY'});
  });
  assert.deepEqual(await browser.cleanup(),{browser:false,listener:true,profile_removed:false,retained_profile:f.profile,cleanup_error:'EBUSY'});
  assert.equal(fs.existsSync(f.profile),true);assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
});

test('settlement retains a live root profile and clears all owned residue after its exit',{timeout:10000},async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);const initial=await closing;
  assert.equal(initial.browser,false);assert.equal(initial.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');
  const settled=browser.settleCleanup();let done=false;settled.then(()=>{done=true;});
  await advance(t,1000);
  assert.equal(done,false);assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.removedWhileAlive,[]);
  f.exit();assert.deepEqual(await settled,{browser:true,listener:true,profile_removed:true});
  assert.equal(fs.existsSync(f.profile),false);assert.deepEqual(f.removedWhileAlive,[]);
  assert.equal(initial.browser,false);assert.equal(initial.profile_removed,false);assert.equal(initial.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');
  assert.equal(browser.settleCleanup(),settled);assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
});

test('settlement has independent stage bounds when the root never exits',{timeout:10000},async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);await closing;
  let done=false;const settled=browser.settleCleanup().then(result=>{done=true;return result;});
  await advance(t,10000);assert.equal(done,true,'settlement must finish within 10s');
  assert.deepEqual(await settled,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:exit'});
  assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.removedWhileAlive,[]);assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
});

for(const portState of ['open','error','hung']){
  test('settlement cannot mistake '+portState+' listener for a closed port',{timeout:10000},async t=>{
    const f=fixture(t,{portState}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
    await advance(t,15000);await closing;f.exit();
    const settled=browser.settleCleanup();await advance(t,1000);
    assert.deepEqual(await settled,{browser:false,listener:false,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:listener'});
    assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.removedWhileAlive,[]);assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
  });
}

for(const removal of ['error','hung']){
  test('settlement reports '+removal+' profile removal and stays bounded',{timeout:10000},async t=>{
    const f=fixture(t),browser=await launchChrome(process.execPath),closing=browser.cleanup();
    await advance(t,15000);await closing;f.exit();
    t.mock.method(fs.promises,'rm',()=>removal==='hung'?new Promise(()=>{}):Promise.reject(Object.assign(Error('busy'),{code:'EBUSY'})));
    const settled=browser.settleCleanup();await advance(t,6000);
    assert.deepEqual(await settled,{browser:false,listener:true,profile_removed:false,retained_profile:f.profile,
      cleanup_error:removal==='hung'?'BROWSER_CLEANUP_TIMEOUT:profile':'EBUSY'});
    assert.equal(fs.existsSync(f.profile),true);assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
  });
}

test('settlement reports root exit and profile removal despite a prior taskkill failure',{timeout:10000},async t=>{
  const f=fixture(t,{taskkillFails:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);const initial=await closing;f.exit();
  assert.deepEqual(await browser.settleCleanup(),{browser:true,listener:true,profile_removed:true});
  assert.equal(initial.browser,false);assert.equal(initial.profile_removed,false);
  assert.equal(fs.existsSync(f.profile),false);assert.deepEqual(f.removedWhileAlive,[]);assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
});

test('allows Node built-in rm backoff within the unchanged total cleanup budget',async t=>{
  const f=fixture(t,{graceful:true}),browser=await launchChrome(process.execPath),remove=fs.rmSync.bind(fs);
  t.mock.method(fs.promises,'rm',(file,options)=>{
    assert.deepEqual(options,{recursive:true,force:true,maxRetries:10});
    // Node's documented default linear backoff totals 100+200+...+1000 = 5500ms.
    return new Promise(resolve=>setTimeout(()=>{remove(file,options);resolve();},5500));
  });
  let done=false;const closing=browser.cleanup().then(result=>{done=true;return result;});
  await advance(t,5250);assert.equal(done,false);assert.equal(fs.existsSync(f.profile),true);
  await advance(t,250);assert.deepEqual(await closing,{browser:true,listener:true,profile_removed:true});
  assert.deepEqual(f.removedWhileAlive,[]);assert.equal(f.kills,1);
});

test('bounds profile removal with its independent six-second deadline',async t=>{
  const f=fixture(t,{graceful:true}),browser=await launchChrome(process.execPath);
  t.mock.method(fs.promises,'rm',()=>new Promise(()=>{}));
  let done=false;const closing=browser.cleanup().then(result=>{done=true;return result;});
  await turn();await advance(t,5750);assert.equal(done,false);
  await advance(t,250);assert.equal(done,true);
  assert.deepEqual(await closing,{browser:false,listener:true,profile_removed:false,retained_profile:f.profile,cleanup_error:'BROWSER_CLEANUP_TIMEOUT:profile'});
  assert.equal(f.kills,1);assert.deepEqual(f.wmiCalls,[]);
});
