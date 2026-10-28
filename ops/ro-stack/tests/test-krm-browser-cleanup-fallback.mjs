// Exercise Windows termination races through the real launcher, without starting OS processes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import net from 'node:net';
import {EventEmitter} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../krm-test-player-browser.mjs';

const turn=()=>new Promise(resolve=>setImmediate(resolve));
async function finish(t,promise){
  let done=false;const completed=promise.then(result=>{done=true;return result;});await turn();
  for(let at=0;at<15000;at+=250){t.mock.timers.tick(250);await turn();}
  assert.equal(done,true,'cleanup must report within the independent 15s total budget');return completed;
}
function fixture(t,{termination='nonzero',alreadyExited=false,fallback=true}={}){
  t.mock.timers.enable({apis:['setTimeout','Date']});
  const events=[],wmiCalls=[],child=new EventEmitter();let profile,alive=true;
  child.pid=2147483001;child.exitCode=null;child.signalCode=null;
  const exit=()=>{if(!alive)return;alive=false;child.exitCode=0;events.push('exit');child.emit('exit',0,null);};
  child.kill=()=>{events.push('node-kill');if(fallback==='throw')throw Error('KILL_FAILED');
    if(fallback)setImmediate(exit);return Boolean(fallback);};
  t.mock.property(process,'platform','win32');
  t.mock.method(childProcess,'spawn',(executable,args,options)=>{
    if(executable===process.execPath){
      profile=args.find(x=>x.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
      fs.writeFileSync(profile+'/DevToolsActivePort','29998\n/devtools/browser/fixture\n');return child;
    }
    assert.equal(executable,'taskkill.exe');
    assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);assert.equal(options.windowsHide,true);
    events.push('taskkill');
    // The owned process can exit naturally even when the best-effort tool fails.
    if(fallback===true)setImmediate(exit);
    if(termination==='throw')throw Error('TASKKILL_SPAWN_FAILED');
    const killer=new EventEmitter();killer.exitCode=null;killer.signalCode=null;
    killer.kill=()=>{events.push('killer-stop');return true;};
    setImmediate(()=>{
      if(alreadyExited)exit();
      if(termination==='error')killer.emit('error',Error('TASKKILL_NOT_FOUND'));
      else{killer.exitCode=1;killer.emit('exit',1,null);}
    });return killer;
  });
  t.mock.method(childProcess,'execFile',(executable,_args,_options,callback)=>{
    wmiCalls.push(executable);queueMicrotask(()=>callback(Error('WMI_NOT_ALLOWED'),'',''));return new EventEmitter();
  });
  t.mock.method(net,'createConnection',()=>{
    const socket=Object.assign(new EventEmitter(),{destroy(){}});
    queueMicrotask(()=>socket.emit(alive?'connect':'error',Object.assign(Error('closed'),{code:'ECONNREFUSED'})));return socket;
  });
  const remove=fs.rmSync.bind(fs);
  t.mock.method(fs.promises,'rm',async(file,options)=>{
    assert.equal(alive,false,'profile removal must wait for root exit');
    assert.deepEqual(options,{recursive:true,force:true,maxRetries:10});return remove(file,options);
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)fs.rmSync(profile,{recursive:true,force:true});});
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const message=JSON.parse(bytes);events.push(message.method);
      queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:message.id,result:{}})}));}
    close(){events.push('cdp.close');this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.property(globalThis,'fetch',async url=>{
    if(String(url).endsWith('/json/new?about:blank'))return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29998/page'})};
    assert.ok(String(url).endsWith('/json/version'));if(!alive)throw Error('LISTENER_CLOSED');return {ok:true};
  });
  return {events,wmiCalls,get profile(){return profile;},get alive(){return alive;}};
}
function clean(f,result){
  assert.deepEqual(result,{browser:true,listener:true,profile_removed:true});
  assert.equal(fs.existsSync(f.profile),false);assert.equal(f.alive,false);assert.deepEqual(f.wmiCalls,[]);
  assert.equal(f.events.filter(x=>x==='taskkill').length,1);
}

test('taskkill nonzero racing root exit reports the profile removal result',{timeout:16000},async t=>{
  const f=fixture(t,{alreadyExited:true}),browser=await launchChrome(process.execPath);
  clean(f,await finish(t,browser.cleanup()));
  assert.equal(f.events.includes('node-kill'),false);
});
for(const termination of ['nonzero','error','throw']){
  test('taskkill '+termination+' allows natural root exit then profile removal',{timeout:16000},async t=>{
    const f=fixture(t,{termination}),browser=await launchChrome(process.execPath);
    clean(f,await finish(t,browser.cleanup()));
    assert.equal(f.events.filter(x=>x==='node-kill').length,0);
    assert.ok(f.events.indexOf('taskkill')<f.events.indexOf('exit'));
    assert.ok(f.events.indexOf('exit')<f.events.indexOf('cdp.close'));
  });
}
for(const fallback of [false,'throw']){
  test('live root with unavailable Node fallback '+fallback+' remains bounded and never reports success',{timeout:16000},async t=>{
    const f=fixture(t,{fallback}),browser=await launchChrome(process.execPath);
    const result=await finish(t,browser.cleanup());assert.equal(result.browser,false);assert.equal(result.listener,false);
    assert.equal(result.profile_removed,false);assert.equal(fs.existsSync(result.retained_profile),true);
    assert.equal(result.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');assert.equal(f.alive,true);
    assert.equal(f.events.filter(x=>x==='node-kill').length,0);
  });
}
