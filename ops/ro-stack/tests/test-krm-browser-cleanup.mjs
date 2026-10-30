// Exercise the real launcher with controlled OS/CDP boundaries, without starting a browser or runtime.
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

function fixture(t,{graceful=true,force=true,spawnError=false,earlyExit=false,disconnected=false}={}){
  // Virtual time: this fixture starts no OS process, but the launcher's 5/10/15 s deadlines are wall-clock (load made them miss).
  installAutoClock(t);
  installControlledBoundaries(t);
  const events=[],child=new EventEmitter(),originalFetch=globalThis.fetch;
  let profile,alive=!spawnError&&!earlyExit,closeRequests=0,forceRequests=0;
  child.pid=spawnError?undefined:2147483000;child.exitCode=null;child.signalCode=null;
  const exit=()=>{if(!alive)return;alive=false;child.exitCode=0;events.push('exit');child.emit('exit',0,null);};
  child.kill=signal=>{events.push('kill:'+signal);if(process.platform!=='win32'&&signal==='SIGKILL'&&force)setImmediate(exit);return true;};
  t.mock.method(childProcess,'spawn',(executable,args,options)=>{
    if(executable===process.execPath){
      profile=args.find(x=>x.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
      if(spawnError)queueMicrotask(()=>child.emit('error',Error('SPAWN_FAILED')));
      else if(earlyExit)queueMicrotask(()=>{child.exitCode=1;child.emit('exit',1,null);});
      else fs.writeFileSync(profile+'/DevToolsActivePort','29999\n/devtools/browser/fixture\n');
      return child;
    }
    assert.equal(executable,'taskkill.exe');
    assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);assert.equal(options.windowsHide,true);
    events.push('taskkill');forceRequests++;
    const killer=new EventEmitter();killer.kill=()=>{events.push('killer-stop');return true;};
    setImmediate(()=>{if(force)exit();killer.emit('exit',force?0:1,null);});return killer;
  });
  syncBuiltinESMExports();
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)fs.rmSync(profile,{recursive:true,force:true});});
  class Socket{
    static OPEN=1;
    constructor(){this.readyState=1;queueMicrotask(()=>this.onopen?.());}
    send(bytes){
      const message=JSON.parse(bytes);events.push(message.method);
      if(disconnected)throw Error('SOCKET_CLOSED');
      if(message.method==='Browser.close'){
        closeRequests++;
        queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:message.id,result:{}})}));
        if(graceful)setImmediate(exit);
      }
    }
    close(){events.push('cdp.close');this.readyState=3;this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.property(globalThis,'fetch',async(url,...args)=>{
    if(String(url).endsWith('/json/new?about:blank'))return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29999/page'})};
    if(String(url).endsWith('/json/version')){if(!alive)throw Error('LISTENER_CLOSED');return {ok:true};}
    return originalFetch(url,...args);
  });
  return {events,child,get alive(){return alive;},get profile(){return profile;},get closeRequests(){return closeRequests;},
    get forceRequests(){return forceRequests;}};
}
const clean={browser:true,listener:true,profile_removed:true};

test('cleanup requests Browser.close before disconnecting and waits for actual exit',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath);
  const result=await browser.cleanup();assert.deepEqual(result,clean);
  assert.equal(f.alive,false);assert.equal(f.closeRequests,1);
  assert.ok(f.events.indexOf('Browser.close')<f.events.indexOf('exit'));
  assert.ok(f.events.indexOf('exit')<f.events.indexOf('cdp.close'));
  assert.equal(f.forceRequests,0);assert.equal(fs.existsSync(f.profile),false);
});
test('concurrent and repeated cleanup share one completed shutdown',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t),browser=await launchChrome(process.execPath);
  const [a,b]=await Promise.all([browser.cleanup(),browser.cleanup()]);
  assert.deepEqual(a,clean);assert.strictEqual(a,b);assert.strictEqual(await browser.cleanup(),a);assert.equal(f.closeRequests,1);
});
test('unresponsive CDP falls back to owned process tree termination and exit barrier',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{graceful:false}),browser=await launchChrome(process.execPath);
  assert.deepEqual(await browser.cleanup(),clean);assert.equal(f.alive,false);
  if(process.platform==='win32')assert.equal(f.forceRequests,1);
  else assert.ok(f.events.includes('kill:SIGKILL'));
});
test('disconnected CDP still tears down the owned browser',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{disconnected:true}),browser=await launchChrome(process.execPath);
  assert.deepEqual(await browser.cleanup(),clean);assert.equal(f.alive,false);
});
test('failed tree termination never manufactures successful browser cleanup',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{graceful:false,force:false}),browser=await launchChrome(process.execPath);
  const result=await browser.cleanup();assert.equal(result.browser,false);assert.equal(result.listener,false);assert.equal(f.alive,true);
  if(process.platform==='win32')assert.equal(f.forceRequests,1);
});
test('spawn error closes partial launch without killing an unowned PID',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{spawnError:true});
  await assert.rejects(launchChrome(process.execPath),error=>{
    assert.deepEqual(error.cleanup,clean);return true;
  });assert.equal(f.forceRequests,0);assert.equal(fs.existsSync(f.profile),false);
});
test('early browser exit cleans the profile without issuing a kill',{timeout:HANG_CEILING_MS},async t=>{
  const f=fixture(t,{earlyExit:true});
  await assert.rejects(launchChrome(process.execPath),error=>{
    assert.deepEqual(error.cleanup,clean);return true;
  });assert.equal(f.forceRequests,0);assert.equal(fs.existsSync(f.profile),false);
});
