import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHeimdallMedia, deferHeimdallPreload, HEIMDALL_ASSETS } from '../ops/ro-stack/dashboard/heimdall-media.mjs';
const tick = ms => new Promise(r => setTimeout(r,ms));
class Element extends EventTarget {
  dataset = {}; attrs = {}; textContent = ''; classes = new Set();
  classList = {add: c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c)};
  setAttribute(k,v){this.attrs[k]=v;}
}
function fixture({ready = true,reject = false,hang = false}={}) {
  const video = new Element(), overlay = new Element(), status = new Element(), body = new Element();
  let loads=0,plays=0;
  Object.assign(video,{readyState:ready?4:0,currentTime:0,paused:true,
    load(){loads++;}, pause(){this.paused=true;}, play(){plays++;this.paused=false;return reject?Promise.reject(Error('NotAllowedError')):hang?new Promise(()=>{}):Promise.resolve();}});
  const media=createHeimdallMedia({video,overlay,status,body,createImage:()=>({}),
    timing:{login:10,readiness:15,load:40,playback:50}});
  return {media,video,overlay,status,body,loads:()=>loads,plays:()=>plays};
}
test('one preload identity, priority escalation and repeated opens do not reload',async()=>{
  const f=fixture();assert.equal(f.media.state,'NOT_REQUESTED');
  await Promise.all([f.media.preload(),f.media.preload('high'),f.media.preload()]);
  assert.equal(f.loads(),1);assert.equal(f.media.state,'READY');
  assert.equal(f.video.src,HEIMDALL_ASSETS.video.url);assert.equal(f.video.attrs.fetchpriority,'high');f.media.dispose();
});
test('normal stable login defers preload; data saver and weak connections defer',async()=>{
  for(const connection of [{saveData:true},{effectiveType:'2g'},{effectiveType:'3g'}]) assert.equal(deferHeimdallPreload(connection),true);
  const f=fixture();f.media.scheduleLogin({saveData:true});await tick(15);assert.equal(f.loads(),0);
  f.media.scheduleLogin({});f.media.scheduleLogin({});await tick(15);assert.equal(f.loads(),1);f.media.dispose();
});
test('hidden login cancels preload opportunity',async()=>{
  const f=fixture();f.media.scheduleLogin({},()=>false);await tick(15);assert.equal(f.loads(),0);f.media.dispose();
});
test('not-ready tolerance resolves fallback, late canplay does not restart playback',async()=>{
  const f=fixture({ready:false});await f.media.play({name:'吉芬'});
  assert.equal(f.overlay.dataset.presentation,'waiting');assert.equal(f.plays(),0);
  f.video.dispatchEvent(new Event('canplay'));await tick(1);assert.equal(f.plays(),0);f.media.dispose();
});
test('404/decode error produces terminal failure without repeated download',async()=>{
  const f=fixture({ready:false});const p=f.media.preload();f.video.dispatchEvent(new Event('error'));await p;
  assert.equal(f.media.state,'FAILED');await f.media.play({mapId:'geffen'});assert.equal(f.loads(),1);assert.equal(f.plays(),0);f.media.dispose();
});
test('play rejection resolves fallback, not gameplay error',async()=>{
  const f=fixture({reject:true});assert.equal(await f.media.play({mapId:'geffen'}),'fallback');
  assert.equal(f.overlay.dataset.presentation,'waiting');f.media.dispose();
});
test('stalled play promise has bounded fallback',async()=>{
  const f=fixture({hang:true});assert.equal(await f.media.play({mapId:'geffen'}),'fallback');f.media.dispose();
});
test('unlock stays silent/hidden and does not rewind an accepted playing film',async()=>{
  const f=fixture();f.overlay.classList.add('hidden');f.media.unlock();
  assert.equal(f.video.muted,true);assert.equal(f.overlay.classList.contains('hidden'),true);
  const p=f.media.play({name:'吉芬'});await tick(1);assert.equal(f.video.paused,false);
  f.video.dispatchEvent(new Event('ended'));assert.equal(await p,'ended');assert.equal(f.overlay.dataset.presentation,'waiting');
  f.media.stop();assert.equal(f.body.classList.contains('heimdall-transfer-active'),false);
});
test('dispose during readiness wait cannot reveal a stale overlay',async()=>{
  const f=fixture({ready:false});const p=f.media.play({mapId:'geffen'});f.media.dispose();
  assert.equal(await p,'cancelled');assert.equal(f.overlay.classList.contains('hidden'),true);await tick(45);
});
