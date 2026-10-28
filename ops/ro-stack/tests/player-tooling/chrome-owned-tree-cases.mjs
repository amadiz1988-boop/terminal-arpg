import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import cp from 'node:child_process';
import net from 'node:net';
import {EventEmitter,once} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../../krm-test-player-browser.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
// Advance mocked time in small steps so timers scheduled by settled promises also run.
async function advance(t,ms,step=250){await turn();for(let at=0;at<ms;at+=step){t.mock.timers.tick(Math.min(step,ms-at));await turn();}}
function fixture(t,{killThrows=false,busy=false,taskkill={code:0},rootExitDelay=0,targetFails=false,
  pid=2147483100,externalPids=[2147483102],listenerDelay=0}={}){
  t.mock.timers.enable({apis:['setTimeout','Date']});t.mock.property(process,'platform','win32');
  let profile,alive=true,descendantAlive=true;
  const events=[],killTargets=[],profileAttempts=[],wmiCalls=[];
  const child=Object.assign(new EventEmitter(),{pid,exitCode:null,signalCode:null});
  const exit=()=>{if(!alive)return;alive=false;child.exitCode=0;events.push('root-exit');child.emit('exit',0,null);};
  child.kill=()=>{events.push('root-kill');if(killThrows)throw Error('ROOT_KILL_DENIED');
    if(rootExitDelay)setTimeout(exit,rootExitDelay);else queueMicrotask(exit);return true;};
  t.mock.method(cp,'spawn',(executable,args,options)=>{
    if(executable===process.execPath){profile=args.find(x=>x.startsWith('--user-data-dir=')).slice(16);
      fs.writeFileSync(profile+'/DevToolsActivePort','29996\n/devtools/browser/fixture\n');return child;}
    assert.equal(executable,'taskkill.exe');assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);
    assert.equal(options.windowsHide,true);assert.equal(alive,true,'never target an exited/reused root PID');
    assert.ok(Number.isSafeInteger(child.pid)&&child.pid>0);assert.equal(externalPids.includes(Number(args[1])),false);
    killTargets.push(Number(args[1]));events.push('taskkill-tree');
    if(taskkill.throws)throw Error('TASKKILL_SPAWN_FAILED');
    const killer=Object.assign(new EventEmitter(),{exitCode:null,signalCode:null,kill(){events.push('stop-taskkill');return true;}});
    const finish=()=>{
      if(taskkill.code===0){descendantAlive=false;if(taskkill.exitsRoot!==false)exit();}
      else if(!killThrows){if(taskkill.releasesDescendants)descendantAlive=false;exit();}
      if(taskkill.error){events.push('taskkill-error');killer.emit('error',Error('TASKKILL_NOT_FOUND'));return;}
      events.push('taskkill-exit');killer.exitCode=taskkill.code;killer.emit('exit',taskkill.code,null);
    };
    if(taskkill.exitAfter===Infinity)return killer;
    if(taskkill.exitAfter)setTimeout(finish,taskkill.exitAfter);else queueMicrotask(finish);return killer;
  });
  // Guard the obsolete OS boundary, rather than simulate any CIM inventory or reaper protocol.
  t.mock.method(cp,'execFile',(executable,_args,_options,callback)=>{
    wmiCalls.push(executable);queueMicrotask(()=>callback(Error('WMI_NOT_ALLOWED'),'',''));return new EventEmitter();
  });
  t.mock.method(net,'createConnection',()=>{
    const socket=Object.assign(new EventEmitter(),{destroy(){}});
    const closed=()=>socket.emit('error',Object.assign(Error('closed'),{code:'ECONNREFUSED'}));
    if(listenerDelay)setTimeout(closed,listenerDelay);else queueMicrotask(closed);return socket;
  });
  const remove=fs.rmSync.bind(fs);
  t.mock.method(fs.promises,'rm',async(file,options)=>{
    profileAttempts.push({alive,descendantAlive});assert.equal(alive,false,'root exit must precede profile removal');
    assert.deepEqual(options,{recursive:true,force:true,maxRetries:10});
    events.push('profile-remove');if(busy||descendantAlive)throw Object.assign(Error('PROFILE_BUSY_AFTER_MAX_RETRIES'),{code:'EBUSY'});
    return remove(file,options);
  });
  syncBuiltinESMExports();
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const m=JSON.parse(bytes);events.push(m.method);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:m.id,result:{}})}));}
    close(){events.push('cdp-close');this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/json/new?about:blank')){
      if(targetFails)throw Error('TARGET_CREATION_FAILED');
      return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29996/page'})};
    }
    if(!alive)throw Error('LISTENER_CLOSED');return {ok:true};
  });
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)fs.rmSync(profile,{recursive:true,force:true});});
  return {events,killTargets,profileAttempts,wmiCalls,exit,get profile(){return profile;},get alive(){return alive;},
    get descendantAlive(){return descendantAlive;}};
}
const clean={browser:true,listener:true,profile_removed:true};
function retained(f,result,error){
  assert.deepEqual(result,{browser:false,listener:true,profile_removed:false,retained_profile:f.profile,cleanup_error:error});
  assert.equal(fs.existsSync(f.profile),true);
  if(error!=='EBUSY')assert.deepEqual(f.profileAttempts,[]);
}

test('taskkill nonzero with root exit and a released profile reports clean',async t=>{
  const f=fixture(t,{taskkill:{code:128,releasesDescendants:true}}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);const result=await closing;
  assert.deepEqual(result,clean);assert.equal(fs.existsSync(f.profile),false);
  assert.equal(f.alive,false);assert.equal(f.descendantAlive,false);assert.deepEqual(f.killTargets,[2147483100]);
  assert.deepEqual(f.wmiCalls,[]);
});

test('a surviving descendant that keeps the profile busy reports EBUSY after root exit',async t=>{
  const f=fixture(t,{taskkill:{error:true}}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);retained(f,await closing,'EBUSY');
  assert.deepEqual(f.profileAttempts,[{alive:false,descendantAlive:true}]);
  assert.equal(f.descendantAlive,true);assert.equal(f.alive,false);assert.deepEqual(f.wmiCalls,[]);
});

for(const released of [false,true]){
  test('settlement awaits the same owned-tree proof, late success='+released,{timeout:10000},async t=>{
    const f=fixture(t,{taskkill:{exitAfter:released?12500:Infinity,code:0}}),browser=await launchChrome(process.execPath);
    let initialDone=false;const closing=browser.cleanup().then(result=>{initialDone=true;return result;});
    await advance(t,10000);assert.equal(initialDone,true,'tree timeout must not delay the initial report');
    const initial=await closing;retained(f,initial,'BROWSER_CLEANUP_TIMEOUT:tree');
    const settling=browser.settleCleanup();assert.equal(browser.settleCleanup(),settling);
    await advance(t,5000);const final=await settling;
    if(released)assert.deepEqual(final,clean);else retained(f,final,'BROWSER_CLEANUP_TIMEOUT:tree');
    assert.equal(f.descendantAlive,!released);assert.equal(fs.existsSync(f.profile),!released);
    assert.equal(initial.browser,false);assert.equal(initial.profile_removed,false);
    assert.deepEqual(f.killTargets,[2147483100]);assert.equal(f.events.includes('stop-taskkill'),false);
    assert.deepEqual(f.wmiCalls,[]);
  });
}

test('failed taskkill with a live root stays bounded without a root-only kill fallback',async t=>{
  const f=fixture(t,{killThrows:true,taskkill:{code:1}}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);const result=await closing;
  retained(f,result,'BROWSER_CLEANUP_TIMEOUT:exit');
  assert.equal(f.events.filter(e=>e==='root-kill').length,0);assert.equal(f.descendantAlive,true);assert.deepEqual(f.profileAttempts,[]);
  assert.equal(f.alive,true);assert.deepEqual(f.wmiCalls,[]);
});

test('EBUSY after built-in retries and root exit reports browser and profile failure',async t=>{
  const f=fixture(t,{busy:true}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);const result=await closing;
  assert.deepEqual(result,{browser:false,listener:true,profile_removed:false,retained_profile:f.profile,cleanup_error:'EBUSY'});
  assert.equal(f.descendantAlive,false);assert.deepEqual(f.profileAttempts,[{alive:false,descendantAlive:false}]);
  assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.wmiCalls,[]);
});

test('hung taskkill stays in flight but cannot consume listener and profile stage deadlines',async t=>{
  const f=fixture(t,{taskkill:{exitAfter:Infinity},rootExitDelay:3000}),browser=await launchChrome(process.execPath);
  let done=false;const closing=browser.cleanup().then(result=>{done=true;return result;});
  await advance(t,15000);assert.equal(done,true,'initial cleanup must finish within 15s');
  retained(f,await closing,'BROWSER_CLEANUP_TIMEOUT:tree');
  assert.equal(f.events.includes('stop-taskkill'),false);assert.equal(f.descendantAlive,true);
  assert.deepEqual(f.killTargets,[2147483100]);assert.deepEqual(f.wmiCalls,[]);
});

test('late successful taskkill permits truthful profile removal without rewriting initial browser timeout',async t=>{
  // Listener closes at 10.75s, after tree proof at 10.5s but inside its independent 1s budget.
  const f=fixture(t,{taskkill:{exitAfter:10500,code:0},listenerDelay:750}),browser=await launchChrome(process.execPath);
  let done=false;const closing=browser.cleanup().then(result=>{done=true;return result;});
  await advance(t,15000);assert.equal(done,true,'late completion cannot extend the initial 15s budget');const result=await closing;
  assert.equal(result.browser,false);assert.equal(result.listener,true);assert.equal(result.profile_removed,true);
  assert.equal(f.alive,false);assert.equal(f.descendantAlive,false);assert.equal(fs.existsSync(f.profile),false);
  assert.ok(f.events.indexOf('taskkill-exit')<f.events.indexOf('profile-remove'));
  const settling=browser.settleCleanup();await advance(t,5000);assert.deepEqual(await settling,clean);
  assert.equal(result.browser,false);assert.deepEqual(f.killTargets,[2147483100]);assert.deepEqual(f.wmiCalls,[]);
});

test('a pre-existing external PID is never a separate taskkill target',async t=>{
  // Former CIM predates-root case: OS /T owns tree selection; the caller supplies only its live root.
  const f=fixture(t,{externalPids:[2147483102,2147483103]}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
  await advance(t,15000);assert.deepEqual(await closing,clean);
  assert.deepEqual(f.killTargets,[2147483100]);assert.equal(f.descendantAlive,false);assert.deepEqual(f.wmiCalls,[]);
  assert.equal(f.events.includes('Browser.close'),false,'Windows must retain the live taskkill /T root');
});

test('an exited root that may have been reused is never targeted and a busy profile is retained',async t=>{
  // Former captured/reused-descendant case: no stale PID inventory or kill is allowed after root exit.
  const f=fixture(t,{externalPids:[2147483104]}),browser=await launchChrome(process.execPath);f.exit();
  const closing=browser.cleanup();await advance(t,15000);const result=await closing;
  assert.equal(result.browser,false);assert.equal(result.listener,true);assert.equal(result.profile_removed,false);
  assert.equal(fs.existsSync(f.profile),true);assert.equal(f.descendantAlive,true);
  assert.equal(result.cleanup_error,'EBUSY');assert.deepEqual(f.killTargets,[]);
  assert.deepEqual(f.profileAttempts,[{alive:false,descendantAlive:true}]);assert.deepEqual(f.wmiCalls,[]);
});

test('a partial launch with a busy profile never reports a clean teardown',async t=>{
  // No inventory: root exit alone does not override a failed profile removal.
  const f=fixture(t,{targetFails:true,taskkill:{code:1}});
  const rejected=assert.rejects(launchChrome(process.execPath),error=>{
    assert.equal(error.message,'TARGET_CREATION_FAILED');retained(f,error.cleanup,'EBUSY');
    retained(f,error.cleanup_tail,'EBUSY');return true;
  }).catch(error=>error);
  await advance(t,25000);const failure=await rejected;if(failure)throw failure;
  assert.equal(f.alive,false);assert.equal(f.descendantAlive,true);assert.deepEqual(f.killTargets,[2147483100]);
  assert.deepEqual(f.wmiCalls,[]);
});

test('cleanup waits for in-flight OS tree proof before deciding that profile removal is safe',async t=>{
  const f=fixture(t,{taskkill:{exitAfter:6000,code:0}}),browser=await launchChrome(process.execPath);
  let done=false;const closing=browser.cleanup().then(result=>{done=true;return result;});
  await advance(t,5750);assert.equal(done,false);assert.equal(fs.existsSync(f.profile),true);assert.deepEqual(f.profileAttempts,[]);
  await advance(t,250);assert.equal(done,true,'tree proof should release the profile stage at 6s');assert.deepEqual(await closing,clean);
  assert.equal(f.descendantAlive,false);assert.deepEqual(f.killTargets,[2147483100]);assert.deepEqual(f.wmiCalls,[]);
});

test('taskkill exit zero alone does not replace the root exit barrier',async t=>{
  const f=fixture(t,{taskkill:{code:0,exitsRoot:false},killThrows:true}),browser=await launchChrome(process.execPath);
  const closing=browser.cleanup();await advance(t,15000);retained(f,await closing,'BROWSER_CLEANUP_TIMEOUT:exit');
  assert.equal(f.alive,true);assert.deepEqual(f.killTargets,[2147483100]);assert.deepEqual(f.wmiCalls,[]);
});

// This uses real OS processes and the real tree-termination boundary, not a simulated CIM graph.
// A 9s test bound fits the existing wrapper; every child also has a 9s orphan fail-safe.
test('real OS tree cleanup exits root and descendant but leaves an external process alive',{timeout:9000},async t=>{
  const nativeSpawn=cp.spawn.bind(cp),wmiCalls=[],targets=[];let root,profile,rootReady;
  const external=nativeSpawn(process.execPath,['-e',"process.send('ready');setTimeout(()=>process.exit(),9000)"],
    {windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
  const externalExit=once(external,'exit');
  let rootExit;
  t.after(async()=>{
    t.mock.restoreAll();syncBuiltinESMExports();
    if(root&&root.exitCode===null&&root.signalCode===null){
      if(process.platform==='win32'){
        const rescue=nativeSpawn('taskkill.exe',['/PID',String(root.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});
        await once(rescue,'exit');
      }else{try{process.kill(-root.pid,'SIGKILL');}catch{root.kill('SIGKILL');}}
      await rootExit;
    }
    if(external.exitCode===null&&external.signalCode===null)external.kill();await externalExit;
    if(profile)fs.rmSync(profile,{recursive:true,force:true});
  });
  await once(external,'message');
  const source=`const fs=require('node:fs'),net=require('node:net'),cp=require('node:child_process');
    const profile=process.argv[1],descendant=cp.spawn(process.execPath,['-e',
      "process.send('ready');setTimeout(()=>process.exit(),9000)"],{windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});
    descendant.once('message',()=>{const server=net.createServer(socket=>socket.end());server.listen(0,'127.0.0.1',()=>{
      const port=server.address().port;process.send({descendantPid:descendant.pid,port});
      fs.writeFileSync(profile+'/DevToolsActivePort',port+'\\n/devtools/browser/fixture\\n');
      process.stderr.write('DevTools listening on ws://127.0.0.1:'+port+'/devtools/browser/fixture\\n');
    });});setTimeout(()=>process.exit(),9000);`;
  t.mock.method(cp,'spawn',(executable,args,options)=>{
    if(executable===process.execPath&&args.includes('--headless=new')){
      profile=args.find(arg=>arg.startsWith('--user-data-dir=')).slice(16);
      root=nativeSpawn(process.execPath,['-e',source,profile],{...options,stdio:['ignore','ignore','pipe','ipc']});
      rootReady=once(root,'message');rootExit=once(root,'exit');return root;
    }
    assert.equal(executable,'taskkill.exe');assert.deepEqual(args,['/PID',String(root.pid),'/T','/F']);
    assert.equal(root.exitCode,null);assert.equal(root.signalCode,null);assert.notEqual(root.pid,external.pid);
    targets.push(root.pid);return nativeSpawn(executable,args,options);
  });
  t.mock.method(cp,'execFile',(executable,_args,_options,callback)=>{
    wmiCalls.push(executable);queueMicrotask(()=>callback(Error('WMI_NOT_ALLOWED'),'',''));return new EventEmitter();
  });
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const m=JSON.parse(bytes);queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:m.id,result:{}})}));}
    close(){this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.method(globalThis,'fetch',async url=>{
    assert.ok(url.endsWith('/json/new?about:blank')||url.endsWith('/json/version'));
    if(url.endsWith('/json/new?about:blank'))return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1/page'})};
    if(root.exitCode!==null||root.signalCode!==null)throw Error('LISTENER_CLOSED');return {ok:true};
  });
  syncBuiltinESMExports();
  const browser=await launchChrome(process.execPath),[{descendantPid}]=await rootReady;
  const result=await browser.cleanup();await rootExit;
  assert.throws(()=>process.kill(root.pid,0),{code:'ESRCH'});assert.throws(()=>process.kill(descendantPid,0),{code:'ESRCH'});
  assert.equal(external.exitCode,null);assert.equal(external.signalCode,null);assert.equal(process.kill(external.pid,0),true);
  if(process.platform==='win32')assert.deepEqual(targets,[root.pid]);
  t.diagnostic('OS proof: root='+root.pid+' exited; descendant='+descendantPid+' exited; external='+external.pid+' still alive; taskkill targets='+JSON.stringify(targets));
  assert.deepEqual(result,clean);assert.equal(fs.existsSync(profile),false);assert.deepEqual(wmiCalls,[]);
});

for(const pid of [0,-1,1.5,NaN,Infinity]){
  test('invalid owned root PID '+String(pid)+' never becomes a taskkill target',async t=>{
    const f=fixture(t,{pid}),browser=await launchChrome(process.execPath),closing=browser.cleanup();
    await advance(t,15000);const result=await closing;
    assert.equal(result.browser,false);assert.equal(result.profile_removed,false);assert.equal(fs.existsSync(f.profile),true);
    assert.deepEqual(f.killTargets,[]);assert.deepEqual(f.profileAttempts,[]);assert.deepEqual(f.wmiCalls,[]);
  });
}
