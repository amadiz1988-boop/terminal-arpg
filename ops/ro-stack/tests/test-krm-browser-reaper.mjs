// Exercise the public launcher at the OS/CDP boundary with a deterministic clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import childProcess from 'node:child_process';
import {EventEmitter} from 'node:events';
import {syncBuiltinESMExports} from 'node:module';
import {launchChrome} from '../krm-test-player-browser.mjs';

const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
function fixture(t,{reaperDelay=6000}={}){
  const events=[],child=new EventEmitter(),killer=new EventEmitter();
  let profile,alive=true,killerStopped=false;
  child.pid=2147483000;child.exitCode=null;child.signalCode=null;
  killer.pid=2147483001;killer.exitCode=null;killer.signalCode=null;
  child.kill=()=>{events.push('root-kill');alive=false;child.exitCode=0;child.emit('exit',0,null);return true;};
  killer.kill=()=>{killerStopped=true;events.push('killer-stop');return true;};
  t.mock.property(process,'platform','win32');
  t.mock.method(childProcess,'spawn',(file,args)=>{
    if(file===process.execPath){
      profile=args.find(x=>x.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
      fs.writeFileSync(profile+'/DevToolsActivePort','29999\n/devtools/browser/fixture\n');return child;
    }
    assert.equal(file,'taskkill.exe');assert.deepEqual(args,['/PID',String(child.pid),'/T','/F']);
    events.push('taskkill');
    if(Number.isFinite(reaperDelay))setTimeout(()=>{if(!killerStopped){events.push('taskkill-exit');killer.exitCode=0;killer.emit('exit',0,null);}},reaperDelay);
    return killer;
  });
  syncBuiltinESMExports();
  class Socket{
    constructor(){queueMicrotask(()=>this.onopen?.());}
    send(bytes){const message=JSON.parse(bytes);assert.equal(message.method,'Browser.close');
      queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:message.id,result:{}})}));}
    close(){events.push('cdp-close');this.onclose?.();}
  }
  t.mock.property(globalThis,'WebSocket',Socket);
  t.mock.property(globalThis,'fetch',async url=>{
    if(String(url).endsWith('/json/new?about:blank'))return {json:async()=>({webSocketDebuggerUrl:'ws://127.0.0.1:29999/page'})};
    assert.ok(String(url).endsWith('/json/version'));assert.equal(alive,false);throw Error('LISTENER_CLOSED');
  });
  t.after(()=>{t.mock.restoreAll();syncBuiltinESMExports();if(profile)fs.rmSync(profile,{recursive:true,force:true});});
  return {events,get profile(){return profile;},get alive(){return alive;},get killerStopped(){return killerStopped;}};
}

test('a slow Windows tree reaper is not cancelled and root fallback does not wait on its exit',
  {timeout:20000},async t=>{
    const f=fixture(t);t.mock.timers.enable({apis:['setTimeout','Date']});
    const browser=await launchChrome(process.execPath);
    let returned=false;const pending=browser.cleanup().then(result=>{returned=true;return result;});
    await flush();t.mock.timers.tick(5000);await flush();
    assert.deepEqual(f.events,['taskkill']);
    t.mock.timers.tick(5000);await flush();
    assert.equal(f.killerStopped,false,'must not cancel the owned tree reaper at its wait deadline');
    assert.equal(f.alive,false,'root fallback must run even while taskkill is still pending');
    assert.equal(returned,false,'completion must wait for the real reaper exit');
    assert.equal(fs.existsSync(f.profile),true,'do not remove the profile while reaping is pending');
    t.mock.timers.tick(1000);await flush();
    const result=await pending;
    assert.deepEqual(result,{browser:true,listener:true,profile_removed:true});
    assert.ok(f.events.indexOf('root-kill')<f.events.indexOf('taskkill-exit'));
    assert.ok(f.events.indexOf('taskkill-exit')<f.events.indexOf('cdp-close'));
    assert.equal(fs.existsSync(f.profile),false);
  });

test('a reaper that never exits stays bounded and cannot manufacture browser cleanup success',
  {timeout:20000},async t=>{
    const f=fixture(t,{reaperDelay:Infinity});t.mock.timers.enable({apis:['setTimeout','Date']});
    const browser=await launchChrome(process.execPath);
    let returned=false;const pending=browser.cleanup().then(result=>{returned=true;return result;});
    await flush();t.mock.timers.tick(5000);await flush();
    t.mock.timers.tick(5000);await flush();
    assert.equal(f.killerStopped,false);assert.equal(f.alive,false);assert.equal(returned,false);
    t.mock.timers.tick(5000);await flush();
    const result=await pending;
    assert.equal(result.browser,false);assert.equal(f.killerStopped,false);
    assert.equal(f.events.includes('taskkill-exit'),false);
  });
