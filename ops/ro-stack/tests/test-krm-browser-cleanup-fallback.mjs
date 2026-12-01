// Exercise Windows termination races through the real launcher, without starting OS processes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import {EventEmitter} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../krm-test-player-browser.mjs';
import {HANG_CEILING_MS} from '../../../scripts/lib/hang-ceiling.mjs';
import {installAutoClock} from '../../../tests/ops/helpers/auto-clock.mjs';
import {installControlledBoundaries} from '../../../tests/ops/helpers/krm-controlled-boundaries.mjs';

function fixture(t,{termination='nonzero',alreadyExited=false,fallback=true}={}){
  // Virtual time: this fixture starts no OS process, but the launcher's 5/10/15 s deadlines are wall-clock (load made them miss).
  installAutoClock(t);
  installControlledBoundaries(t);
  const events=[],child=new EventEmitter();let profile,alive=true;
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
    if(termination==='throw')throw Error('TASKKILL_SPAWN_FAILED');
    const killer=new EventEmitter();killer.exitCode=null;killer.signalCode=null;
    killer.kill=()=>{events.push('killer-stop');return true;};
    setImmediate(()=>{
      if(alreadyExited)exit();
      if(termination==='error')killer.emit('error',Error('TASKKILL_NOT_FOUND'));
      else{killer.exitCode=1;killer.emit('exit',1,null);}
    });return killer;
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
  return {events,get alive(){return alive;}};
}
const clean={browser:true,listener:true,profile_removed:true};

test('taskkill nonzero is successful when the owned child has already exited',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{alreadyExited:true}),browser=await launchChrome(process.execPath);
  assert.deepEqual(await browser.cleanup(),clean);assert.equal(f.alive,false);
  assert.equal(f.events.includes('node-kill'),false);
});
for(const termination of ['nonzero','error','throw']){
  test('taskkill '+termination+' falls back to Node kill and waits for exit',{timeout:HANG_CEILING_MS},async t=>{
    const f=fixture(t,{termination}),browser=await launchChrome(process.execPath);
    assert.deepEqual(await browser.cleanup(),clean);assert.equal(f.alive,false);
    assert.equal(f.events.filter(x=>x==='node-kill').length,1);
    assert.ok(f.events.indexOf('taskkill')<f.events.indexOf('node-kill'));
    assert.ok(f.events.indexOf('node-kill')<f.events.indexOf('exit'));
    assert.ok(f.events.indexOf('exit')<f.events.indexOf('cdp.close'));
  });
}
for(const fallback of [false,'throw']){
  test('failed Node fallback '+fallback+' remains bounded and never reports success',{timeout:HANG_CEILING_MS},async t=>{
    const f=fixture(t,{fallback}),browser=await launchChrome(process.execPath);
    const result=await browser.cleanup();assert.equal(result.browser,false);assert.equal(result.listener,false);
    assert.equal(result.profile_removed,false);assert.equal(fs.existsSync(result.retained_profile),true);
    assert.equal(result.cleanup_error,'BROWSER_CLEANUP_TIMEOUT:exit');assert.equal(f.alive,true);
    assert.equal(f.events.filter(x=>x==='node-kill').length,1);
  });
}
